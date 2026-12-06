import type { MicMode } from "../types/jarvis";

const TARGET_INPUT_SAMPLE_RATE = 16000;
const OUTPUT_SAMPLE_RATE = 24000;

/**
 * Downsamples Float32 PCM audio from sourceSampleRate to 16000Hz using linear interpolation.
 * Ensures Chromebook hardware running at 44.1kHz or 48kHz produces exact 16kHz PCM for Gemini Live.
 */
export function downsampleTo16k(input: Float32Array, sourceSampleRate: number): Float32Array {
  if (sourceSampleRate === TARGET_INPUT_SAMPLE_RATE) {
    return input;
  }
  const ratio = sourceSampleRate / TARGET_INPUT_SAMPLE_RATE;
  const outputLength = Math.max(1, Math.floor(input.length / ratio));
  const output = new Float32Array(outputLength);
  for (let i = 0; i < outputLength; i++) {
    const srcIndex = i * ratio;
    const index0 = Math.floor(srcIndex);
    const index1 = Math.min(index0 + 1, input.length - 1);
    const frac = srcIndex - index0;
    output[i] = input[index0] * (1 - frac) + input[index1] * frac;
  }
  return output;
}

/**
 * Converts Float32 PCM (-1..1) to 16-bit signed little-endian PCM base64 string.
 */
export function float32ToInt16Base64(float32: Float32Array): string {
  const bytes = new Uint8Array(float32.length * 2);
  const view = new DataView(bytes.buffer);
  for (let i = 0; i < float32.length; i++) {
    const clamped = Math.max(-1, Math.min(1, float32[i]));
    const int16 = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;
    view.setInt16(i * 2, int16, true);
  }
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

/**
 * Decodes 16-bit little-endian PCM base64 into Float32Array for Web Audio API playback.
 */
export function base64Int16ToFloat32(base64: string): Float32Array {
  const binary = atob(base64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  const sampleCount = Math.floor(len / 2);
  const float32 = new Float32Array(sampleCount);
  const view = new DataView(bytes.buffer);
  for (let i = 0; i < sampleCount; i++) {
    const int16 = view.getInt16(i * 2, true);
    float32[i] = int16 / 32768;
  }
  return float32;
}

/**
 * Gapless 24kHz PCM audio output scheduler with instant barge-in interruption.
 */
export class AudioPlaybackQueue {
  private ctx: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private nextStartTime = 0;
  private activeSources = new Set<AudioBufferSourceNode>();
  private onPlayingChange: (playing: boolean) => void;

  constructor(onPlayingChange: (playing: boolean) => void) {
    this.onPlayingChange = onPlayingChange;
  }

  private ensureContext(): { ctx: AudioContext; analyser: AnalyserNode } {
    if (!this.ctx || this.ctx.state === "closed") {
      this.ctx = new AudioContext({ sampleRate: OUTPUT_SAMPLE_RATE });
      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = 256;
      this.analyser.smoothingTimeConstant = 0.72;
      this.analyser.connect(this.ctx.destination);
    }
    if (this.ctx.state === "suspended") {
      void this.ctx.resume();
    }
    return { ctx: this.ctx, analyser: this.analyser! };
  }

  public getAnalyser(): AnalyserNode | null {
    return this.analyser;
  }

  public isPlaying(): boolean {
    return this.activeSources.size > 0;
  }

  public enqueuePcmBase64(base64: string): void {
    const { ctx, analyser } = this.ensureContext();
    const samples = base64Int16ToFloat32(base64);
    if (samples.length === 0) return;

    const buffer = ctx.createBuffer(1, samples.length, OUTPUT_SAMPLE_RATE);
    buffer.getChannelData(0).set(samples);

    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(analyser);

    const now = ctx.currentTime;
    const startAt = Math.max(now + 0.015, this.nextStartTime);
    this.nextStartTime = startAt + buffer.duration;

    this.activeSources.add(source);
    if (this.activeSources.size === 1) {
      this.onPlayingChange(true);
    }

    source.onended = () => {
      this.activeSources.delete(source);
      if (this.activeSources.size === 0) {
        this.nextStartTime = 0;
        this.onPlayingChange(false);
      }
    };

    source.start(startAt);
  }

  public interrupt(): void {
    for (const source of this.activeSources) {
      try {
        source.onended = null;
        source.stop();
        source.disconnect();
      } catch {
        // Ignore already-stopped source
      }
    }
    this.activeSources.clear();
    this.nextStartTime = 0;
    this.onPlayingChange(false);
  }

  public async dispose(): Promise<void> {
    this.interrupt();
    if (this.ctx && this.ctx.state !== "closed") {
      await this.ctx.close();
    }
    this.ctx = null;
    this.analyser = null;
  }
}

const WORKLET_CODE = `
class JarvisPcmProcessor extends AudioWorkletProcessor {
  process(inputs) {
    const input = inputs[0];
    if (input && input[0] && input[0].length > 0) {
      this.port.postMessage(input[0]);
    }
    return true;
  }
}
registerProcessor('jarvis-pcm-processor', JarvisPcmProcessor);
`;

export interface MicCaptureCallbacks {
  onAudioChunk: (base64Pcm16k: string) => void;
  onVoiceActivityChange: (speaking: boolean, rms: number) => void;
  onError: (message: string) => void;
}

/**
 * Real-time microphone capture engine supporting Continuous, VAD Gate, and Push-to-Talk modes.
 */
export class MicCaptureEngine {
  private stream: MediaStream | null = null;
  private ctx: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private workletNode: AudioWorkletNode | null = null;
  private scriptNode: ScriptProcessorNode | null = null;
  private sourceNode: MediaStreamAudioSourceNode | null = null;

  private micMode: MicMode = "continuous";
  private vadSensitivity = 0.02;
  private pttPressed = false;
  private lastVoiceMs = 0;
  private isVadOpen = false;
  private accumBuffer: number[] = [];
  private callbacks: MicCaptureCallbacks;

  constructor(callbacks: MicCaptureCallbacks) {
    this.callbacks = callbacks;
  }

  public updateConfig(micMode: MicMode, vadSensitivity: number, pttPressed: boolean): void {
    this.micMode = micMode;
    this.vadSensitivity = vadSensitivity;
    this.pttPressed = pttPressed;
  }

  public getAnalyser(): AnalyserNode | null {
    return this.analyser;
  }

  public isActive(): boolean {
    return Boolean(this.stream && this.ctx && this.ctx.state !== "closed");
  }

  public async start(): Promise<void> {
    if (this.isActive()) return;

    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error("Microphone capture is not supported in this browser.");
    }

    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
        channelCount: 1,
      },
    });

    this.ctx = new AudioContext({ sampleRate: TARGET_INPUT_SAMPLE_RATE });
    if (this.ctx.state === "suspended") {
      await this.ctx.resume();
    }

    this.sourceNode = this.ctx.createMediaStreamSource(this.stream);
    this.analyser = this.ctx.createAnalyser();
    this.analyser.fftSize = 256;
    this.analyser.smoothingTimeConstant = 0.7;
    this.sourceNode.connect(this.analyser);

    const handleFrame = (samples: Float32Array) => {
      let sumSquares = 0;
      for (let i = 0; i < samples.length; i++) {
        sumSquares += samples[i] * samples[i];
      }
      const rms = Math.sqrt(sumSquares / samples.length);
      const now = performance.now();

      let shouldTransmit = false;
      if (this.micMode === "continuous") {
        shouldTransmit = true;
        const activeSpeech = rms >= this.vadSensitivity;
        if (activeSpeech !== this.isVadOpen) {
          this.isVadOpen = activeSpeech;
        }
        this.callbacks.onVoiceActivityChange(activeSpeech, rms);
      } else if (this.micMode === "voice_activation") {
        if (rms >= this.vadSensitivity) {
          this.lastVoiceMs = now;
          this.isVadOpen = true;
        } else if (now - this.lastVoiceMs > 900) {
          this.isVadOpen = false;
        }
        shouldTransmit = this.isVadOpen;
        this.callbacks.onVoiceActivityChange(this.isVadOpen, rms);
      } else if (this.micMode === "push_to_talk") {
        shouldTransmit = this.pttPressed;
        this.callbacks.onVoiceActivityChange(this.pttPressed, rms);
      }

      if (!shouldTransmit) {
        this.accumBuffer = [];
        return;
      }

      const downsampled = downsampleTo16k(samples, this.ctx?.sampleRate || TARGET_INPUT_SAMPLE_RATE);
      for (let i = 0; i < downsampled.length; i++) {
        this.accumBuffer.push(downsampled[i]);
      }

      // Send ~100ms chunks (1600 samples @ 16kHz) for responsive streaming
      if (this.accumBuffer.length >= 1600) {
        const chunk = new Float32Array(this.accumBuffer.splice(0, 1600));
        this.callbacks.onAudioChunk(float32ToInt16Base64(chunk));
      }
    };

    try {
      if (this.ctx.audioWorklet) {
        const blob = new Blob([WORKLET_CODE], { type: "application/javascript" });
        const workletUrl = URL.createObjectURL(blob);
        try {
          await this.ctx.audioWorklet.addModule(workletUrl);
        } finally {
          URL.revokeObjectURL(workletUrl);
        }
        this.workletNode = new AudioWorkletNode(this.ctx, "jarvis-pcm-processor");
        this.workletNode.port.onmessage = (event) => {
          if (event.data instanceof Float32Array) {
            handleFrame(event.data);
          }
        };
        this.sourceNode.connect(this.workletNode);
        this.workletNode.connect(this.ctx.destination);
        return;
      }
    } catch {
      // Fall back to ScriptProcessorNode if AudioWorklet is restricted
    }

    this.scriptNode = this.ctx.createScriptProcessor(2048, 1, 1);
    this.scriptNode.onaudioprocess = (event) => {
      handleFrame(event.inputBuffer.getChannelData(0));
    };
    this.sourceNode.connect(this.scriptNode);
    this.scriptNode.connect(this.ctx.destination);
  }

  public async stop(): Promise<void> {
    this.accumBuffer = [];
    this.isVadOpen = false;
    this.callbacks.onVoiceActivityChange(false, 0);

    if (this.workletNode) {
      this.workletNode.port.onmessage = null;
      this.workletNode.disconnect();
      this.workletNode = null;
    }
    if (this.scriptNode) {
      this.scriptNode.onaudioprocess = null;
      this.scriptNode.disconnect();
      this.scriptNode = null;
    }
    if (this.sourceNode) {
      this.sourceNode.disconnect();
      this.sourceNode = null;
    }
    if (this.analyser) {
      this.analyser.disconnect();
      this.analyser = null;
    }
    if (this.stream) {
      for (const track of this.stream.getTracks()) {
        track.stop();
      }
      this.stream = null;
    }
    if (this.ctx && this.ctx.state !== "closed") {
      await this.ctx.close();
    }
    this.ctx = null;
  }
}

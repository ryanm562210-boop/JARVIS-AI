import { useEffect, useRef } from "react";
import type { JarvisStatus } from "../types/jarvis";

interface AudioWaveformProps {
  status: JarvisStatus;
  micActive: boolean;
  micAnalyser: AnalyserNode | null;
  outputAnalyser: AnalyserNode | null;
}

export function AudioWaveform({
  status,
  micActive,
  micAnalyser,
  outputAnalyser,
}: AudioWaveformProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const cssWidth = canvas.clientWidth || 440;
    const cssHeight = canvas.clientHeight || 64;
    canvas.width = cssWidth * dpr;
    canvas.height = cssHeight * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const barCount = 44;
    const barGap = 4;
    const barWidth = Math.max(2, (cssWidth - barGap * (barCount - 1)) / barCount);
    const centerY = cssHeight / 2;

    const drawFlatIdle = () => {
      ctx.clearRect(0, 0, cssWidth, cssHeight);
      ctx.fillStyle = "rgba(56, 189, 248, 0.22)";
      for (let i = 0; i < barCount; i++) {
        const x = i * (barWidth + barGap);
        ctx.fillRect(x, centerY - 1, barWidth, 2);
      }
    };

    const isSpeaking = status === "speaking" && Boolean(outputAnalyser);
    const isListening = micActive && Boolean(micAnalyser);

    if (!isSpeaking && !isListening) {
      drawFlatIdle();
      return;
    }

    const activeAnalyser = isSpeaking ? outputAnalyser! : micAnalyser!;
    const data = new Uint8Array(activeAnalyser.frequencyBinCount);
    let rafId = 0;

    const render = () => {
      activeAnalyser.getByteFrequencyData(data);
      ctx.clearRect(0, 0, cssWidth, cssHeight);

      for (let i = 0; i < barCount; i++) {
        // Mirror around center for sleek symmetric Iron Man HUD waveform
        const distFromCenter = Math.abs(i - (barCount - 1) / 2) / (barCount / 2);
        const binIndex = Math.min(
          data.length - 1,
          Math.floor(distFromCenter * Math.min(48, data.length * 0.65))
        );
        const amplitude = data[binIndex] / 255;
        const barHeight = Math.max(3, amplitude * (cssHeight - 8));
        const x = i * (barWidth + barGap);
        const y = centerY - barHeight / 2;

        ctx.fillStyle = isSpeaking
          ? `rgba(56, 189, 248, ${0.35 + amplitude * 0.65})`
          : `rgba(34, 211, 238, ${0.3 + amplitude * 0.7})`;
        ctx.beginPath();
        ctx.roundRect(x, y, barWidth, barHeight, 2);
        ctx.fill();
      }

      rafId = requestAnimationFrame(render);
    };

    rafId = requestAnimationFrame(render);
    return () => cancelAnimationFrame(rafId);
  }, [status, micActive, micAnalyser, outputAnalyser]);

  const channelText =
    status === "speaking"
      ? "J.A.R.V.I.S. Audio Output"
      : micActive
        ? "Microphone Input Active"
        : "Microphone Inactive";

  return (
    <div className="w-full max-w-md mx-auto">
      <div className="flex items-center justify-between mb-1.5 px-1">
        <span className="text-[11px] font-mono text-slate-400">{channelText}</span>
        <span className="text-[11px] font-mono tabular-nums text-cyan-400/80">
          {status === "speaking" ? "24 kHz PCM" : micActive ? "16 kHz PCM" : "Muted"}
        </span>
      </div>
      <div className="h-16 w-full rounded-xl bg-[#070E1D]/80 border border-cyan-500/20 px-3 flex items-center">
        <canvas
          ref={canvasRef}
          className="w-full h-14 block"
          aria-label={channelText}
        />
      </div>
    </div>
  );
}

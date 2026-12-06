import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import {
  Mic,
  MicOff,
  Settings,
  Power,
  Globe,
  Hand,
  Send,
  AlertTriangle,
  ExternalLink,
  Trash2,
  Radio,
  Box,
} from "lucide-react";
import { StartupSequence } from "./components/StartupSequence";
import { JarvisHead3D } from "./components/JarvisHead3D";
import { AudioWaveform } from "./components/AudioWaveform";
import { BrowserWorkspaceModal } from "./components/BrowserWorkspaceModal";
import { FormApprovalModal } from "./components/FormApprovalModal";
import { SettingsModal } from "./components/SettingsModal";
import { AudioPlaybackQueue, MicCaptureEngine } from "./lib/audio";
import { executeAssistantCommand } from "./lib/commands";
import type {
  BrowserPageData,
  CommandLogItem,
  ConversationMessage,
  FormApprovalRequest,
  FormFieldProposal,
  GroundingSource,
  JarvisSettings,
  JarvisStatus,
  SearchResultData,
  VoiceOption,
} from "./types/jarvis";

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}

interface SpeechRecognitionResultLike {
  0: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike {
  resultIndex?: number;
  results: ArrayLike<SpeechRecognitionResultLike>;
}

interface SpeechRecognitionInstance {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionInstance;

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  const win = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return win.SpeechRecognition || win.webkitSpeechRecognition || null;
}

function formatTime(): string {
  return new Date().toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

function makeId(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

const DEFAULT_SETTINGS: JarvisSettings = {
  operatorName: "Operator",
  voiceName: "Charon",
  micMode: "continuous",
  vadSensitivity: 0.022,
  wakeWordEnabled: false,
  deepReasoning: false,
};

export default function App() {
  const [showStartup, setShowStartup] = useState(true);
  const [settings, setSettings] = useState<JarvisSettings>(DEFAULT_SETTINGS);
  const [voices, setVoices] = useState<VoiceOption[]>([
    { id: "Charon", display_name: "Charon", gender: "male", language_code: "en-US" },
    { id: "Fenrir", display_name: "Fenrir", gender: "male", language_code: "en-US" },
    { id: "Puck", display_name: "Puck", gender: "male", language_code: "en-US" },
    { id: "Zephyr", display_name: "Zephyr", gender: "female", language_code: "en-US" },
  ]);

  const [status, setStatus] = useState<JarvisStatus>("offline");
  const [liveConnected, setLiveConnected] = useState(false);
  const [micActive, setMicActive] = useState(false);
  const [micSpeechDetected, setMicSpeechDetected] = useState(false);
  const [pttPressed, setPttPressed] = useState(false);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [reconnectNotice, setReconnectNotice] = useState(false);

  const [messages, setMessages] = useState<ConversationMessage[]>([
    {
      id: "welcome-1",
      role: "jarvis",
      text: "Good evening, Operator. All core modules are standing by. Activate the link or type a directive whenever you are ready.",
      timestamp: formatTime(),
    },
  ]);
  const [commandLogs, setCommandLogs] = useState<CommandLogItem[]>([]);
  const [textInput, setTextInput] = useState("");
  const [sendingText, setSendingText] = useState(false);

  const [settingsOpen, setSettingsOpen] = useState(false);
  const [browserOpen, setBrowserOpen] = useState(false);
  const [preview3DHead, setPreview3DHead] = useState(false);
  const [pageData, setPageData] = useState<BrowserPageData | null>(null);
  const [searchData, setSearchData] = useState<SearchResultData | null>(null);
  const [approvalRequest, setApprovalRequest] = useState<FormApprovalRequest | null>(null);

  const wsRef = useRef<WebSocket | null>(null);
  const micEngineRef = useRef<MicCaptureEngine | null>(null);
  const playbackRef = useRef<AudioPlaybackQueue | null>(null);
  const wakeRecognizerRef = useRef<SpeechRecognitionInstance | null>(null);
  const conversationEndRef = useRef<HTMLDivElement | null>(null);

  // Refs to avoid stale closures inside callbacks & intervals
  const settingsRef = useRef(settings);
  const liveConnectedRef = useRef(liveConnected);
  const micActiveRef = useRef(micActive);
  const statusRef = useRef(status);
  const streamingOperatorIdRef = useRef<string | null>(null);
  const streamingJarvisIdRef = useRef<string | null>(null);
  const pendingSourcesRef = useRef<GroundingSource[] | null>(null);

  settingsRef.current = settings;
  liveConnectedRef.current = liveConnected;
  micActiveRef.current = micActive;
  statusRef.current = status;

  const wakeWordSupported = typeof window !== "undefined" && Boolean(getSpeechRecognitionCtor());

  const appendMessage = useCallback(
    (msg: Omit<ConversationMessage, "id" | "timestamp">) => {
      setMessages((prev) => [
        ...prev,
        {
          id: makeId(),
          timestamp: formatTime(),
          ...msg,
        },
      ]);
    },
    []
  );

  const upsertStreamingMessage = useCallback(
    (role: "operator" | "jarvis", deltaText: string, finished: boolean) => {
      const refObj = role === "operator" ? streamingOperatorIdRef : streamingJarvisIdRef;
      const trimmed = deltaText;
      if (!trimmed) {
        if (finished) refObj.current = null;
        return;
      }

      setMessages((prev) => {
        const activeId = refObj.current;
        const attachedSources =
          role === "jarvis" && pendingSourcesRef.current?.length ? pendingSourcesRef.current : undefined;
        if (attachedSources) {
          pendingSourcesRef.current = null;
        }

        if (activeId) {
          const idx = prev.findIndex((m) => m.id === activeId);
          if (idx !== -1) {
            const updated = [...prev];
            updated[idx] = {
              ...updated[idx],
              text: updated[idx].text + trimmed,
              isStreaming: !finished,
              sources: attachedSources ?? updated[idx].sources,
            };
            if (finished) refObj.current = null;
            return updated;
          }
        }
        const newId = makeId();
        if (!finished) {
          refObj.current = newId;
        }
        return [
          ...prev,
          {
            id: newId,
            role,
            text: trimmed,
            timestamp: formatTime(),
            isStreaming: !finished,
            sources: attachedSources,
          },
        ];
      });
    },
    []
  );

  const logCommand = useCallback(
    (entry: {
      name: string;
      summary: string;
      status: "pending_approval" | "executed" | "denied" | "failed";
      url?: string;
    }) => {
      setCommandLogs((prev) => [
        {
          id: makeId(),
          timestamp: formatTime(),
          ...entry,
        },
        ...prev.slice(0, 24),
      ]);
    },
    []
  );

  const requestFormApproval = useCallback(
    (formTitle: string, fields: FormFieldProposal[]): Promise<boolean> => {
      return new Promise((resolve) => {
        setApprovalRequest({
          id: makeId(),
          formTitle,
          fields,
          resolve,
        });
      });
    },
    []
  );

  const handleApprovalDecision = useCallback(
    (approved: boolean) => {
      if (approvalRequest) {
        approvalRequest.resolve(approved);
        setApprovalRequest(null);
      }
    },
    [approvalRequest]
  );

  const executeCommandWithContext = useCallback(
    (name: string, args: Record<string, unknown>) =>
      executeAssistantCommand(name, args, {
        onOpenBrowserWorkspace: () => setBrowserOpen(true),
        onSetPageData: (p) => setPageData(p),
        onSetSearchData: (s) => setSearchData(s),
        onRequestFormApproval: requestFormApproval,
        onLogCommand: logCommand,
      }),
    [logCommand, requestFormApproval]
  );

  // Load health & available voices on mount
  useEffect(() => {
    fetch("/api/health")
      .then((r) => r.json())
      .then((data) => {
        if (!data.apiKeyConfigured) {
          setErrorBanner(
            "GEMINI_API_KEY is not configured yet. Set it in Settings > Secrets to enable Gemini Live and AI responses."
          );
        }
      })
      .catch(() => {
        // ignore network hiccup on boot
      });

    fetch("/api/voices")
      .then((r) => r.json())
      .then((data) => {
        if (Array.isArray(data.voices) && data.voices.length > 0) {
          setVoices(data.voices);
        }
      })
      .catch(() => {
        // keep curated fallback voices
      });
  }, []);

  // Auto-scroll conversation panel
  useEffect(() => {
    conversationEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  // Initialize playback queue once
  useEffect(() => {
    const queue = new AudioPlaybackQueue((playing) => {
      if (playing) {
        setStatus("speaking");
      } else if (liveConnectedRef.current) {
        setStatus(micActiveRef.current ? "listening" : "standby");
      } else {
        setStatus("offline");
      }
    });
    playbackRef.current = queue;
    return () => {
      void queue.dispose();
    };
  }, []);

  // Sync mic config updates to running engine
  useEffect(() => {
    micEngineRef.current?.updateConfig(
      settings.micMode,
      settings.vadSensitivity,
      pttPressed
    );
  }, [settings.micMode, settings.vadSensitivity, pttPressed]);

  const interruptJarvis = useCallback(() => {
    playbackRef.current?.interrupt();
    streamingJarvisIdRef.current = null;
    if (liveConnectedRef.current) {
      setStatus(micActiveRef.current ? "listening" : "standby");
    }
  }, []);

  const stopMicrophone = useCallback(async () => {
    if (micEngineRef.current) {
      await micEngineRef.current.stop();
      micEngineRef.current = null;
    }
    setMicActive(false);
    setMicSpeechDetected(false);
    if (liveConnectedRef.current && statusRef.current !== "speaking") {
      setStatus("standby");
    }
  }, []);

  const disconnectLiveSession = useCallback(async () => {
    await stopMicrophone();
    playbackRef.current?.interrupt();
    if (wsRef.current) {
      try {
        if (wsRef.current.readyState === WebSocket.OPEN) {
          wsRef.current.send(JSON.stringify({ type: "stop" }));
        }
        wsRef.current.close();
      } catch {
        // ignore
      }
      wsRef.current = null;
    }
    setLiveConnected(false);
    setStatus("offline");
    setReconnectNotice(false);
  }, [stopMicrophone]);

  const connectLiveSession = useCallback((): Promise<boolean> => {
    return new Promise((resolve) => {
      if (wsRef.current?.readyState === WebSocket.OPEN && liveConnectedRef.current) {
        resolve(true);
        return;
      }

      if (wsRef.current) {
        try {
          wsRef.current.close();
        } catch {
          // ignore
        }
      }

      setErrorBanner(null);
      setReconnectNotice(false);
      setStatus("connecting");

      const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
      const ws = new WebSocket(`${protocol}//${window.location.host}/ws/live`);
      wsRef.current = ws;

      let settled = false;

      ws.onopen = () => {
        ws.send(
          JSON.stringify({
            type: "start",
            config: {
              voiceName: settingsRef.current.voiceName,
              deepReasoning: settingsRef.current.deepReasoning,
              operatorName: settingsRef.current.operatorName,
            },
          })
        );
      };

      ws.onmessage = async (event) => {
        let msg: Record<string, unknown>;
        try {
          msg = JSON.parse(event.data as string) as Record<string, unknown>;
        } catch {
          return;
        }

        if (msg.type === "connected") {
          setLiveConnected(true);
          setStatus(micActiveRef.current ? "listening" : "standby");
          if (!settled) {
            settled = true;
            resolve(true);
          }
          return;
        }

        if (msg.type === "audio" && typeof msg.data === "string") {
          playbackRef.current?.enqueuePcmBase64(msg.data);
          return;
        }

        if (msg.type === "inputTranscript" && typeof msg.text === "string") {
          upsertStreamingMessage("operator", msg.text, Boolean(msg.finished));
          return;
        }

        if (msg.type === "outputTranscript" && typeof msg.text === "string") {
          upsertStreamingMessage("jarvis", msg.text, Boolean(msg.finished));
          return;
        }

        if (msg.type === "modelText" && typeof msg.text === "string") {
          upsertStreamingMessage("jarvis", msg.text, false);
          return;
        }

        if (msg.type === "interrupted") {
          playbackRef.current?.interrupt();
          streamingJarvisIdRef.current = null;
          setStatus(micActiveRef.current ? "listening" : "standby");
          return;
        }

        if (msg.type === "turnComplete") {
          streamingOperatorIdRef.current = null;
          streamingJarvisIdRef.current = null;
          if (!playbackRef.current?.isPlaying()) {
            setStatus(micActiveRef.current ? "listening" : "standby");
          }
          return;
        }

        if (msg.type === "interactionStatus") {
          if (msg.status === "IN_PROGRESS" && !playbackRef.current?.isPlaying()) {
            setStatus("thinking");
          } else if (msg.status === "IDLE" && !playbackRef.current?.isPlaying()) {
            setStatus(micActiveRef.current ? "listening" : "standby");
          }
          return;
        }

        if (msg.type === "webLookup") {
          const query = typeof msg.query === "string" ? msg.query : "internet lookup";
          const sources = Array.isArray(msg.sources) ? (msg.sources as GroundingSource[]) : [];
          if (sources.length > 0) {
            pendingSourcesRef.current = sources;
          }
          logCommand({
            name: "web_lookup",
            summary: `Live internet lookup: "${query}"`,
            status: "executed",
          });
          return;
        }

        if (msg.type === "toolCall" && Array.isArray(msg.calls)) {
          setStatus("thinking");
          const responses: Array<{ id?: string; name: string; response: Record<string, unknown> }> = [];

          for (const call of msg.calls as Array<{ id?: string; name?: string; args?: Record<string, unknown> }>) {
            const fnName = call.name || "";
            const result = await executeCommandWithContext(fnName, call.args || {});
            responses.push({
              id: call.id,
              name: fnName,
              response: result,
            });
          }

          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: "toolResponse", responses }));
          }
          return;
        }

        if (msg.type === "error") {
          const errMsg = typeof msg.message === "string" ? msg.message : "Gemini Live session error.";
          setErrorBanner(errMsg);
          setStatus("error");
          setLiveConnected(false);
          if (!settled) {
            settled = true;
            resolve(false);
          }
          return;
        }

        if (msg.type === "disconnected") {
          setLiveConnected(false);
          if (statusRef.current !== "error") {
            setStatus("offline");
          }
          if (!settled) {
            settled = true;
            resolve(false);
          }
        }
      };

      ws.onerror = () => {
        setErrorBanner("WebSocket connection to J.A.R.V.I.S. core failed.");
        setStatus("error");
        setLiveConnected(false);
        if (!settled) {
          settled = true;
          resolve(false);
        }
      };

      ws.onclose = () => {
        setLiveConnected(false);
        if (statusRef.current !== "error") {
          setStatus("offline");
        }
        if (!settled) {
          settled = true;
          resolve(false);
        }
      };
    });
  }, [executeCommandWithContext, logCommand, upsertStreamingMessage]);

  const startMicrophone = useCallback(async () => {
    setErrorBanner(null);
    if (!liveConnectedRef.current) {
      const ok = await connectLiveSession();
      if (!ok) return;
    }

    try {
      const engine = new MicCaptureEngine({
        onAudioChunk: (base64Pcm) => {
          if (wsRef.current?.readyState === WebSocket.OPEN && liveConnectedRef.current) {
            wsRef.current.send(JSON.stringify({ type: "audio", data: base64Pcm }));
          }
        },
        onVoiceActivityChange: (speaking) => {
          setMicSpeechDetected(speaking);
        },
        onError: (errMsg) => {
          setErrorBanner(errMsg);
        },
      });
      engine.updateConfig(
        settingsRef.current.micMode,
        settingsRef.current.vadSensitivity,
        pttPressed
      );
      await engine.start();
      micEngineRef.current = engine;
      setMicActive(true);
      if (statusRef.current !== "speaking") {
        setStatus("listening");
      }
    } catch (err) {
      const msg =
        err instanceof DOMException && err.name === "NotAllowedError"
          ? "Microphone permission was denied. Allow microphone access in Chrome site settings and try again."
          : err instanceof Error
            ? err.message
            : "Unable to access microphone.";
      setErrorBanner(msg);
      setMicActive(false);
    }
  }, [connectLiveSession, pttPressed]);

  const toggleMicrophone = useCallback(async () => {
    if (micActiveRef.current) {
      await stopMicrophone();
    } else {
      await startMicrophone();
    }
  }, [startMicrophone, stopMicrophone]);

  // Wake-word ("Hey Jarvis" / "Jarvis") standby listener when mic is muted & live is connected
  useEffect(() => {
    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor || !settings.wakeWordEnabled || !liveConnected || micActive) {
      if (wakeRecognizerRef.current) {
        try {
          wakeRecognizerRef.current.stop();
        } catch {
          // ignore
        }
        wakeRecognizerRef.current = null;
      }
      return;
    }

    let cancelled = false;
    const recognition = new Ctor();
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.lang = "en-US";

    let triggered = false;
    recognition.onresult = (event) => {
      if (triggered) return;
      const startIndex = typeof event.resultIndex === "number" ? event.resultIndex : 0;
      for (let i = startIndex; i < event.results.length; i++) {
        const rawTranscript = event.results[i]?.[0]?.transcript || "";
        const normalized = rawTranscript
          .toLowerCase()
          .replace(/[^a-z\s]/g, " ")
          .replace(/\s+/g, " ")
          .trim();
        if (normalized === "hey jarvis") {
          triggered = true;
          recognition.stop();
          void startMicrophone();
          break;
        }
      }
    };

    recognition.onerror = () => {
      // Ignore transient speech recognition errors
    };

    recognition.onend = () => {
      if (!cancelled && settingsRef.current.wakeWordEnabled && liveConnectedRef.current && !micActiveRef.current) {
        try {
          recognition.start();
        } catch {
          // ignore restart error
        }
      }
    };

    try {
      recognition.start();
      wakeRecognizerRef.current = recognition;
    } catch {
      // ignore start error
    }

    return () => {
      cancelled = true;
      try {
        recognition.stop();
      } catch {
        // ignore
      }
      wakeRecognizerRef.current = null;
    };
  }, [settings.wakeWordEnabled, liveConnected, micActive, startMicrophone]);

  // Push-to-Talk Spacebar shortcut when PTT mode is active and not typing in an input
  useEffect(() => {
    if (settings.micMode !== "push_to_talk") {
      setPttPressed(false);
      return;
    }

    const isEditable = (target: EventTarget | null) =>
      target instanceof HTMLInputElement ||
      target instanceof HTMLTextAreaElement ||
      target instanceof HTMLSelectElement;

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code === "Space" && !e.repeat && !isEditable(e.target)) {
        e.preventDefault();
        setPttPressed(true);
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === "Space" && !isEditable(e.target)) {
        e.preventDefault();
        setPttPressed(false);
      }
    };

    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
    };
  }, [settings.micMode]);

  const sendPromptToJarvis = async (rawPrompt: string) => {
    const prompt = rawPrompt.trim();
    if (!prompt || sendingText) return;
    setErrorBanner(null);
    appendMessage({ role: "operator", text: prompt });

    if (liveConnectedRef.current && wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: "text", text: prompt }));
      setStatus("thinking");
      return;
    }

    // Text fallback via Gemini 4 Hydrogen + live Google Search, URL Context & browser tools
    setSendingText(true);
    setStatus("thinking");
    try {
      const historyPayload = messages
        .filter((m) => m.role === "operator" || m.role === "jarvis")
        .slice(-10)
        .map((m) => ({
          role: m.role === "operator" ? "user" : "model",
          text: m.text,
        }));

      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          message: prompt,
          operatorName: settings.operatorName,
          history: historyPayload,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Unable to get response from J.A.R.V.I.S.");

      const chatSources =
        Array.isArray(data.sources) && data.sources.length > 0
          ? (data.sources as GroundingSource[])
          : undefined;

      if (data.text) {
        appendMessage({
          role: "jarvis",
          text: data.text,
          sources: chatSources,
        });
      }

      if (Array.isArray(data.functionCalls) && data.functionCalls.length > 0) {
        for (const call of data.functionCalls as Array<{ name: string; args?: Record<string, unknown> }>) {
          const result = await executeCommandWithContext(call.name, call.args || {});
          const resultSummary =
            typeof result.summary === "string"
              ? result.summary
              : typeof result.message === "string"
                ? result.message
                : typeof result.content === "string"
                  ? result.content.slice(0, 600)
                  : result.ok
                    ? `Executed ${call.name} successfully.`
                    : String(result.error || `${call.name} did not complete.`);

          appendMessage({
            role: "jarvis",
            text: resultSummary,
            actionUrl: typeof result.url === "string" ? result.url : typeof result.searchUrl === "string" ? result.searchUrl : undefined,
            actionLabel: typeof result.searchUrl === "string" ? "Open Google Search" : typeof result.url === "string" ? "Open Website" : undefined,
            sources: Array.isArray(result.sources) ? result.sources : undefined,
          });
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to reach J.A.R.V.I.S.";
      setErrorBanner(msg);
      appendMessage({
        role: "system",
        text: `Error: ${msg}`,
      });
    } finally {
      setSendingText(false);
      setStatus(liveConnectedRef.current ? (micActiveRef.current ? "listening" : "standby") : "offline");
    }
  };

  const handleSendText = async (e: FormEvent) => {
    e.preventDefault();
    const prompt = textInput.trim();
    if (!prompt || sendingText) return;
    setTextInput("");
    await sendPromptToJarvis(prompt);
  };

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      void stopMicrophone();
      wsRef.current?.close();
    };
  }, [stopMicrophone]);

  const handleReactorClick = () => {
    if (status === "speaking") {
      interruptJarvis();
    } else if (!liveConnected) {
      void startMicrophone();
    } else {
      void toggleMicrophone();
    }
  };

  const handleUpdateSettings = (patch: Partial<JarvisSettings>) => {
    setSettings((prev) => {
      const next = { ...prev, ...patch };
      if (patch.operatorName !== undefined && wsRef.current?.readyState === WebSocket.OPEN && liveConnectedRef.current) {
        wsRef.current.send(
          JSON.stringify({
            type: "contextUpdate",
            operatorName: next.operatorName,
          })
        );
      }
      return next;
    });
  };

  const headActive = status !== "offline" || preview3DHead;

  return (
    <div className="min-h-screen lg:h-screen flex flex-col bg-[#04070D] text-slate-100 relative overflow-x-hidden lg:overflow-hidden">
      {showStartup && <StartupSequence onComplete={() => setShowStartup(false)} />}

      {/* Tactical micro-grid & holographic radial backdrop */}
      <div className="pointer-events-none fixed inset-0 z-0 hud-grid-bg" />
      <div
        className="pointer-events-none fixed inset-0 z-0"
        style={{
          background:
            "radial-gradient(circle at 50% 42%, rgba(14, 165, 233, 0.14) 0%, rgba(7, 17, 38, 0.68) 46%, rgba(4, 7, 13, 0.98) 86%)",
        }}
      />

      {/* Top HUD Bar (3 clean zones) */}
      <header className="relative z-10 flex items-center justify-between gap-6 px-4 sm:px-6 py-3 border-b border-cyan-500/25 bg-[#060D1C]/95 shrink-0">
        <div className="flex items-center gap-3 whitespace-nowrap shrink-0">
          <div className="w-2 h-2 rotate-45 bg-cyan-400 shadow-[0_0_10px_rgba(34,211,238,0.9)]" />
          <span
            className="text-lg sm:text-xl font-bold tracking-[0.24em] text-cyan-100 drop-shadow-[0_0_10px_rgba(34,211,238,0.4)]"
            style={{ fontFamily: "var(--font-display)" }}
          >
            J.A.R.V.I.S.
          </span>
        </div>

        <nav className="hidden md:flex items-center gap-6 text-xs font-medium text-slate-300">
          <button
            type="button"
            onClick={() => setBrowserOpen(true)}
            className="hover:text-cyan-200 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            Browser Assist
          </button>
          <button
            type="button"
            onClick={() => setSettingsOpen(true)}
            className="hover:text-cyan-200 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            Voice Settings
          </button>
        </nav>

        <div className="flex items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() =>
              liveConnected ? void disconnectLiveSession() : void connectLiveSession()
            }
            className={`px-3.5 py-2 text-xs font-semibold rounded-lg border transition-all whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 cursor-pointer ${
              liveConnected
                ? "bg-cyan-500/15 text-cyan-200 border-cyan-400/55 hover:bg-cyan-500/25 shadow-[0_0_18px_rgba(34,211,238,0.18)]"
                : "bg-cyan-500 text-slate-950 border-cyan-300 hover:bg-cyan-400 shadow-[0_0_20px_rgba(6,182,212,0.3)]"
            }`}
          >
            <Power className="w-3.5 h-3.5" />
            {liveConnected ? "Disconnect Live" : "Connect Live"}
          </button>
        </div>
      </header>

      {/* Real Error / Reconnect Banner */}
      {(errorBanner || reconnectNotice) && (
        <div className="relative z-10 px-4 sm:px-6 pt-2.5 shrink-0">
          {errorBanner && (
            <div className="flex items-center justify-between gap-3 px-4 py-2 rounded-xl bg-rose-500/12 border border-rose-500/35 text-xs text-rose-200">
              <div className="flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
                <span>{errorBanner}</span>
              </div>
              <button
                type="button"
                onClick={() => setErrorBanner(null)}
                className="text-rose-300 hover:text-white text-xs underline shrink-0"
              >
                Dismiss
              </button>
            </div>
          )}
          {reconnectNotice && liveConnected && (
            <div className="mt-2 flex items-center justify-between gap-3 px-4 py-2 rounded-xl bg-cyan-500/10 border border-cyan-400/35 text-xs text-cyan-200">
              <span>Voice or reasoning settings updated. Reconnect Live to apply them.</span>
              <button
                type="button"
                onClick={async () => {
                  await disconnectLiveSession();
                  await connectLiveSession();
                }}
                className="px-3 py-1 bg-cyan-500 text-slate-950 font-semibold rounded-md hover:bg-cyan-400 shrink-0"
              >
                Reconnect Now
              </button>
            </div>
          )}
        </div>
      )}

      {/* Main 3-Column Tactical HUD Grid (optimized for Chromebook 1280x720 - 1440x900) */}
      <main className="relative z-10 flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12 gap-4 p-4 sm:p-5">
        {/* Left Column: System Status & Command Log */}
        <aside className="lg:col-span-3 flex flex-col gap-4 min-h-0">
          {/* System Status Panel */}
          <section className="rounded-2xl holo-panel border border-cyan-500/25 p-4 space-y-2.5 shrink-0">
            <h2
              className="text-xs font-semibold uppercase tracking-[0.16em] text-cyan-300"
              style={{ fontFamily: "var(--font-display)" }}
            >
              System Telemetry
            </h2>

            <div className="space-y-2 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-400">Live Link</span>
                <span
                  className={`font-mono flex items-center gap-1.5 ${
                    liveConnected ? "text-emerald-300" : status === "connecting" ? "text-amber-300" : "text-slate-400"
                  }`}
                >
                  <span
                    className={`w-1.5 h-1.5 rounded-full ${
                      liveConnected ? "bg-emerald-400" : status === "connecting" ? "bg-amber-400" : "bg-slate-600"
                    }`}
                  />
                  {liveConnected ? "Connected" : status === "connecting" ? "Connecting" : "Offline"}
                </span>
              </div>

              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-400">Holo-Matrix</span>
                <span className={`font-mono ${headActive ? "text-cyan-200" : "text-slate-500"}`}>
                  {status !== "offline" ? "3D Active" : preview3DHead ? "3D Preview" : "Dormant"}
                </span>
              </div>

              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-400">Microphone</span>
                <span
                  className={`font-mono ${
                    micActive
                      ? micSpeechDetected
                        ? "text-cyan-200"
                        : "text-cyan-400"
                      : "text-slate-500"
                  }`}
                >
                  {micActive ? (micSpeechDetected ? "Active · Voice" : "Active · Quiet") : "Inactive"}
                </span>
              </div>

              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-400">Voice Mode</span>
                <span className="font-mono text-slate-200">
                  {settings.micMode === "continuous"
                    ? "Continuous"
                    : settings.micMode === "voice_activation"
                      ? "VAD Gate"
                      : "Push-to-Talk"}
                </span>
              </div>

              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-400">Internet Access</span>
                <span className="font-mono text-cyan-300">Live Grounded</span>
              </div>
            </div>
          </section>

          {/* Browser Assistant Command Log */}
          <section className="flex-1 min-h-[140px] rounded-2xl holo-panel border border-cyan-500/25 p-4 flex flex-col overflow-hidden">
            <div className="flex items-center justify-between mb-2.5 shrink-0">
              <h2
                className="text-xs font-semibold uppercase tracking-[0.16em] text-cyan-300"
                style={{ fontFamily: "var(--font-display)" }}
              >
                Assistant Commands
              </h2>
              <button
                type="button"
                onClick={() => setBrowserOpen(true)}
                className="text-[11px] text-cyan-300 hover:text-cyan-100 underline cursor-pointer"
              >
                Workspace
              </button>
            </div>

            <div className="flex-1 overflow-y-auto hud-scroll space-y-2 pr-1">
              {commandLogs.length === 0 ? (
                <p className="text-xs text-slate-500 leading-relaxed">
                  Ask J.A.R.V.I.S. to search Google, open a site, scroll, read a webpage, click a control, or fill the dispatch form.
                </p>
              ) : (
                commandLogs.map((item) => (
                  <div
                    key={item.id}
                    className="p-2.5 rounded-xl bg-[#050B18]/90 border border-cyan-500/15 text-xs space-y-1"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-[11px] text-cyan-300 truncate">
                        {item.name}
                      </span>
                      <span
                        className={`text-[10px] font-mono ${
                          item.status === "executed"
                            ? "text-emerald-300"
                            : item.status === "denied"
                              ? "text-amber-300"
                              : "text-rose-300"
                        }`}
                      >
                        {item.status}
                      </span>
                    </div>
                    <p className="text-slate-300 leading-snug">{item.summary}</p>
                    {item.url && (
                      <a
                        href={item.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-[11px] text-sky-300 hover:text-sky-100 underline"
                      >
                        Open link <ExternalLink className="w-3 h-3" />
                      </a>
                    )}
                  </div>
                ))
              )}
            </div>
          </section>
        </aside>

        {/* Center Stage: Floating 3D Holographic Head, Emitter Pedestal, Waveform & Core Controls */}
        <section
          className={`lg:col-span-5 flex flex-col items-center justify-between rounded-2xl holo-stage border transition-colors duration-300 p-4 sm:p-5 min-h-[460px] lg:min-h-0 relative overflow-hidden ${
            status === "error"
              ? "border-rose-500/45"
              : headActive
                ? "border-cyan-400/45"
                : "border-cyan-500/25"
          }`}
        >
          {/* Top operator readout & offline 3D Hologram preview toggle */}
          <div className="w-full flex items-center justify-between gap-2 text-xs text-slate-400 shrink-0 z-10">
            <span className="font-mono">
              Operator: <strong className="text-cyan-200 font-medium">{settings.operatorName}</strong>
            </span>
            <div className="flex items-center gap-3">
              {status === "offline" && (
                <button
                  type="button"
                  onClick={() => setPreview3DHead((p) => !p)}
                  className={`px-2.5 py-1 rounded-md text-[11px] font-mono border transition-colors inline-flex items-center gap-1.5 cursor-pointer ${
                    preview3DHead
                      ? "bg-cyan-500/20 text-cyan-200 border-cyan-400/50"
                      : "bg-[#081226] text-slate-300 border-cyan-500/25 hover:border-cyan-400/60"
                  }`}
                >
                  <Box className="w-3 h-3 text-cyan-400" />
                  {preview3DHead ? "Hide 3D Head" : "Preview 3D Head"}
                </button>
              )}
              <span className="font-mono text-cyan-400/85">Voice: {settings.voiceName}</span>
            </div>
          </div>

          {/* 3D Holographic Viewport with Precision Corner Reticles */}
          <div className="relative flex-1 w-full min-h-[250px] my-2 flex items-center justify-center">
            <span className="pointer-events-none absolute top-1 left-1 w-4 h-4 border-t-2 border-l-2 border-cyan-400/50 rounded-tl-sm" />
            <span className="pointer-events-none absolute top-1 right-1 w-4 h-4 border-t-2 border-r-2 border-cyan-400/50 rounded-tr-sm" />
            <span className="pointer-events-none absolute bottom-1 left-1 w-4 h-4 border-b-2 border-l-2 border-cyan-400/50 rounded-bl-sm" />
            <span className="pointer-events-none absolute bottom-1 right-1 w-4 h-4 border-b-2 border-r-2 border-cyan-400/50 rounded-br-sm" />

            <JarvisHead3D
              status={status}
              micActive={micActive}
              headActive={headActive}
              micAnalyser={micEngineRef.current?.getAnalyser() ?? null}
              outputAnalyser={playbackRef.current?.getAnalyser() ?? null}
              onPrimaryClick={handleReactorClick}
            />
          </div>

          <div className="w-full shrink-0 mb-2">
            <AudioWaveform
              status={status}
              micActive={micActive}
              micAnalyser={micEngineRef.current?.getAnalyser() ?? null}
              outputAnalyser={playbackRef.current?.getAnalyser() ?? null}
            />
          </div>

          {/* Primary Hardware & Assistant Controls */}
          <div className="w-full flex flex-wrap items-center justify-center gap-2.5 pt-1 shrink-0">
            <button
              type="button"
              onClick={() => void toggleMicrophone()}
              className={`px-4 py-2.5 text-xs font-semibold rounded-xl border transition-all inline-flex items-center gap-2 whitespace-nowrap cursor-pointer ${
                micActive
                  ? "bg-cyan-500 text-slate-950 border-cyan-300 hover:bg-cyan-400 shadow-[0_0_20px_rgba(34,211,238,0.28)]"
                  : "bg-[#0B162E] text-cyan-200 border-cyan-500/35 hover:border-cyan-400/70"
              }`}
            >
              {micActive ? <Mic className="w-4 h-4" /> : <MicOff className="w-4 h-4" />}
              {micActive ? "Mute Mic" : "Start Voice"}
            </button>

            {settings.micMode === "push_to_talk" && micActive && (
              <button
                type="button"
                onMouseDown={() => setPttPressed(true)}
                onMouseUp={() => setPttPressed(false)}
                onMouseLeave={() => setPttPressed(false)}
                onTouchStart={() => setPttPressed(true)}
                onTouchEnd={() => setPttPressed(false)}
                className={`px-4 py-2.5 text-xs font-semibold rounded-xl border transition-colors whitespace-nowrap cursor-pointer ${
                  pttPressed
                    ? "bg-sky-400 text-slate-950 border-sky-200"
                    : "bg-[#0B162E] text-sky-200 border-sky-500/40"
                }`}
              >
                {pttPressed ? "Transmitting..." : "Hold to Talk (Space)"}
              </button>
            )}

            {status === "speaking" && (
              <button
                type="button"
                onClick={interruptJarvis}
                className="px-4 py-2.5 text-xs font-semibold rounded-xl bg-amber-500/20 hover:bg-amber-500/30 text-amber-200 border border-amber-400/45 transition-colors inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
              >
                <Hand className="w-4 h-4" />
                Interrupt
              </button>
            )}

            <button
              type="button"
              onClick={() => setBrowserOpen(true)}
              className="px-3.5 py-2.5 text-xs font-medium rounded-xl bg-[#0B162E] text-slate-200 border border-cyan-500/25 hover:border-cyan-400/60 transition-colors inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              <Globe className="w-4 h-4 text-cyan-400" />
              Browser Assist
            </button>

            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              aria-label="Open Settings"
              className="px-3.5 py-2.5 text-xs font-medium rounded-xl bg-[#0B162E] text-slate-200 border border-cyan-500/25 hover:border-cyan-400/60 transition-colors inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              <Settings className="w-4 h-4 text-cyan-400" />
              Settings
            </button>
          </div>
        </section>

        {/* Right Column: Conversation Panel */}
        <section className="lg:col-span-4 flex flex-col rounded-2xl holo-panel border border-cyan-500/25 overflow-hidden min-h-[340px] lg:min-h-0">
          <div className="flex items-center justify-between gap-2 px-4 py-3 border-b border-cyan-500/15 bg-[#0B152B]/80 shrink-0">
            <h2
              className="text-xs font-semibold uppercase tracking-[0.14em] text-cyan-300"
              style={{ fontFamily: "var(--font-display)" }}
            >
              Conversation Log
            </h2>
            <div className="flex items-center gap-3">
              <button
                type="button"
                disabled={sendingText}
                onClick={() =>
                  void sendPromptToJarvis(
                    "Check the internet and give me a concise briefing of today's top breaking news and major updates."
                  )
                }
                className="text-xs text-cyan-300 hover:text-cyan-100 inline-flex items-center gap-1 cursor-pointer disabled:opacity-40 whitespace-nowrap"
              >
                <Radio className="w-3.5 h-3.5" />
                Live Updates
              </button>
              <button
                type="button"
                onClick={() =>
                  setMessages([
                    {
                      id: makeId(),
                      role: "jarvis",
                      text: `Conversation cleared, ${settings.operatorName}. Standing by.`,
                      timestamp: formatTime(),
                    },
                  ])
                }
                aria-label="Clear conversation history"
                className="text-xs text-slate-400 hover:text-slate-200 inline-flex items-center gap-1 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Clear
              </button>
            </div>
          </div>

          <div
            id="jarvis-conversation-scroll"
            className="flex-1 overflow-y-auto hud-scroll p-4 space-y-3"
          >
            {messages.map((msg) => {
              const isOperator = msg.role === "operator";
              const isSystem = msg.role === "system";
              return (
                <div
                  key={msg.id}
                  className={`flex flex-col ${isOperator ? "items-end" : "items-start"}`}
                >
                  <div className="flex items-center gap-2 text-[10px] font-mono text-slate-400 mb-1 px-1">
                    <span>
                      {isOperator
                        ? settings.operatorName
                        : isSystem
                          ? "System"
                          : "J.A.R.V.I.S."}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="tabular-nums">{msg.timestamp}</span>
                  </div>
                  <div
                    className={`max-w-[92%] rounded-xl px-3.5 py-2.5 text-sm leading-relaxed ${
                      isOperator
                        ? "bg-cyan-500/15 border border-cyan-400/35 text-cyan-50"
                        : isSystem
                          ? "bg-rose-500/10 border border-rose-500/30 text-rose-200 text-xs"
                          : "bg-[#0B162D] border border-cyan-500/20 text-slate-200"
                    }`}
                  >
                    <p className="whitespace-pre-wrap">{msg.text}</p>

                    {msg.actionUrl && (
                      <a
                        href={msg.actionUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="mt-2 inline-flex items-center gap-1.5 text-xs font-medium text-cyan-300 hover:text-cyan-100 underline"
                      >
                        {msg.actionLabel || "Open Link"}
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    )}

                    {msg.sources && msg.sources.length > 0 && (
                      <div className="mt-2.5 pt-2 border-t border-cyan-500/15 space-y-1">
                        <div className="text-[10px] font-mono text-slate-400">Sources</div>
                        <div className="flex flex-col gap-1">
                          {msg.sources.map((src, idx) => (
                            <a
                              key={`${src.uri}-${idx}`}
                              href={src.uri}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="text-xs text-sky-300 hover:text-sky-100 underline truncate"
                            >
                              {src.title}
                            </a>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
            <div ref={conversationEndRef} />
          </div>

          {/* Direct Text Command Input */}
          <form
            onSubmit={handleSendText}
            className="p-3 border-t border-cyan-500/15 bg-[#060C19] flex items-center gap-2 shrink-0"
          >
            <input
              type="text"
              value={textInput}
              onChange={(e) => setTextInput(e.target.value)}
              placeholder={
                liveConnected
                  ? "Type a message or command to J.A.R.V.I.S..."
                  : "Type a directive or connect live voice..."
              }
              className="flex-1 bg-[#0B1426] border border-cyan-500/25 rounded-xl px-3.5 py-2.5 text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-cyan-400"
            />
            <button
              type="submit"
              disabled={sendingText || !textInput.trim()}
              aria-label="Send message"
              className="p-2.5 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-slate-950 transition-colors disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
            >
              <Send className="w-4 h-4" />
            </button>
          </form>
        </section>
      </main>

      {/* Modals */}
      <SettingsModal
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        settings={settings}
        onUpdateSettings={handleUpdateSettings}
        voices={voices}
        wakeWordSupported={wakeWordSupported}
        liveConnected={liveConnected}
        onReconnectRequired={() => setReconnectNotice(true)}
      />

      <BrowserWorkspaceModal
        open={browserOpen}
        onClose={() => setBrowserOpen(false)}
        pageData={pageData}
        searchData={searchData}
        onSetPageData={(p) => setPageData(p)}
        onFormSubmitted={(summary) => {
          logCommand({
            name: "submit_dispatch_form",
            summary,
            status: "executed",
          });
          appendMessage({
            role: "jarvis",
            text: `Confirmed, ${settings.operatorName}. ${summary}`,
          });
        }}
      />

      <FormApprovalModal
        request={approvalRequest}
        onDecision={handleApprovalDecision}
      />
    </div>
  );
}

import { useEffect, useRef, useState } from "react";
import type { JarvisStatus } from "../types/jarvis";

interface ArcReactorProps {
  status: JarvisStatus;
  micActive: boolean;
  micAnalyser: AnalyserNode | null;
  outputAnalyser: AnalyserNode | null;
  onPrimaryClick: () => void;
}

const STATUS_LABELS: Record<JarvisStatus, string> = {
  offline: "System Offline",
  connecting: "Linking Core",
  standby: "Standby · Mic Off",
  listening: "Listening",
  thinking: "Processing",
  speaking: "Speaking",
  error: "Link Fault",
};

export function ArcReactor({
  status,
  micActive,
  micAnalyser,
  outputAnalyser,
  onPrimaryClick,
}: ArcReactorProps) {
  const [energy, setEnergy] = useState(0);
  const rafRef = useRef<number | null>(null);

  useEffect(() => {
    const activeAnalyser =
      status === "speaking" && outputAnalyser
        ? outputAnalyser
        : micActive && micAnalyser
          ? micAnalyser
          : null;

    if (!activeAnalyser) {
      setEnergy(0);
      return;
    }

    const buffer = new Uint8Array(activeAnalyser.frequencyBinCount);
    let lastUpdate = 0;

    const tick = (now: number) => {
      if (now - lastUpdate >= 33) {
        activeAnalyser.getByteFrequencyData(buffer);
        let sum = 0;
        const count = Math.min(32, buffer.length);
        for (let i = 0; i < count; i++) {
          sum += buffer[i];
        }
        const normalized = Math.min(1, sum / (count * 150));
        setEnergy(normalized);
        lastUpdate = now;
      }
      rafRef.current = requestAnimationFrame(tick);
    };

    rafRef.current = requestAnimationFrame(tick);
    return () => {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, [status, micActive, micAnalyser, outputAnalyser]);

  const isError = status === "error";
  const isSpeaking = status === "speaking";
  const isListening = status === "listening";
  const isThinking = status === "thinking" || status === "connecting";

  const coreScale = 1 + energy * 0.14;
  const ringGlowOpacity =
    status === "offline"
      ? 0.14
      : isSpeaking || isListening
        ? 0.45 + energy * 0.45
        : isThinking
          ? 0.5
          : 0.25;

  const primaryStroke = isError
    ? "rgba(248, 113, 113, 0.85)"
    : isSpeaking
      ? "rgba(56, 189, 248, 0.95)"
      : isListening
        ? "rgba(34, 211, 238, 0.95)"
        : isThinking
          ? "rgba(14, 165, 233, 0.85)"
          : "rgba(56, 189, 248, 0.42)";

  return (
    <div className="relative flex flex-col items-center justify-center select-none">
      {/* Ambient holographic glow */}
      <div
        className="pointer-events-none absolute w-64 h-64 sm:w-72 sm:h-72 rounded-full blur-3xl transition-opacity duration-300"
        style={{
          background: isError
            ? "radial-gradient(circle, rgba(239,68,68,0.35) 0%, transparent 70%)"
            : "radial-gradient(circle, rgba(6,182,212,0.38) 0%, rgba(14,165,233,0.12) 48%, transparent 72%)",
          opacity: ringGlowOpacity,
        }}
      />

      <button
        type="button"
        onClick={onPrimaryClick}
        aria-label={
          status === "speaking"
            ? "Interrupt J.A.R.V.I.S."
            : status === "offline"
              ? "Connect J.A.R.V.I.S. Live Voice"
              : micActive
                ? "Mute Microphone"
                : "Activate Microphone"
        }
        className="group relative w-52 h-52 sm:w-60 sm:h-60 xl:w-68 xl:h-68 rounded-full flex items-center justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400 cursor-pointer"
      >
        <svg viewBox="0 0 280 280" className="w-full h-full overflow-visible">
          <defs>
            <radialGradient id="jarvisCoreGrad" cx="50%" cy="50%" r="50%">
              <stop
                offset="0%"
                stopColor={isError ? "#fca5a5" : "#e0f2fe"}
                stopOpacity={status === "offline" ? "0.35" : "0.95"}
              />
              <stop
                offset="52%"
                stopColor={isError ? "#ef4444" : "#06b6d4"}
                stopOpacity={status === "offline" ? "0.2" : "0.65"}
              />
              <stop offset="100%" stopColor="#0284c7" stopOpacity="0" />
            </radialGradient>
          </defs>

          {/* Outer precision degree ring */}
          <circle
            cx="140"
            cy="140"
            r="132"
            fill="none"
            stroke="rgba(34, 211, 238, 0.16)"
            strokeWidth="1"
          />
          <circle
            cx="140"
            cy="140"
            r="125"
            fill="none"
            stroke={primaryStroke}
            strokeWidth="2"
            strokeDasharray="16 10 4 10"
            className={`origin-center ${
              status === "offline" ? "" : isThinking ? "animate-reactor-fast-cw" : "animate-reactor-cw"
            }`}
          />

          {/* Secondary counter-rotating stator arcs */}
          <circle
            cx="140"
            cy="140"
            r="104"
            fill="none"
            stroke="rgba(56, 189, 248, 0.22)"
            strokeWidth="6"
            strokeDasharray="46 18"
            className={`origin-center ${status === "offline" ? "" : "animate-reactor-ccw"}`}
          />

          {/* Inner calibrated tick ring */}
          <circle
            cx="140"
            cy="140"
            r="84"
            fill="none"
            stroke={primaryStroke}
            strokeWidth="1.5"
            strokeDasharray="2 6"
            className={`origin-center ${status === "offline" ? "" : "animate-reactor-cw"}`}
          />

          {/* Audio-reactive plasma ring */}
          <circle
            cx="140"
            cy="140"
            r="64"
            fill="rgba(7, 15, 32, 0.78)"
            stroke={primaryStroke}
            strokeWidth={isSpeaking || isListening ? 2.5 + energy * 3 : 2}
            style={{
              transform: `scale(${coreScale})`,
              transformOrigin: "140px 140px",
              transition: "transform 60ms linear",
            }}
          />

          {/* Core energy bloom */}
          <circle
            cx="140"
            cy="140"
            r="52"
            fill="url(#jarvisCoreGrad)"
            style={{
              transform: `scale(${coreScale})`,
              transformOrigin: "140px 140px",
              transition: "transform 60ms linear",
            }}
          />
        </svg>

        {/* Center interactive readout inside reactor */}
        <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none px-6 text-center">
          <span
            className="text-lg sm:text-xl font-bold tracking-[0.22em] text-cyan-50 drop-shadow-[0_0_10px_rgba(34,211,238,0.55)]"
            style={{ fontFamily: "var(--font-display)" }}
          >
            J.A.R.V.I.S.
          </span>
          <span
            className={`mt-1.5 text-[11px] font-mono uppercase tracking-[0.14em] ${
              isError
                ? "text-rose-300"
                : isSpeaking
                  ? "text-sky-200"
                  : isListening
                    ? "text-cyan-200"
                    : "text-cyan-400/80"
            }`}
          >
            {STATUS_LABELS[status]}
          </span>
          <span className="mt-2 text-[10px] text-slate-400 opacity-0 group-hover:opacity-100 transition-opacity">
            {status === "speaking"
              ? "Click to interrupt"
              : status === "offline"
                ? "Click to initialize link"
                : micActive
                  ? "Click to mute mic"
                  : "Click to unmute mic"}
          </span>
        </div>
      </button>
    </div>
  );
}

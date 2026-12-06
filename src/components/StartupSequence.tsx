import { useEffect, useState } from "react";
import { ShieldCheck, Cpu, Radio } from "lucide-react";

interface StartupSequenceProps {
  onComplete: () => void;
}

export function StartupSequence({ onComplete }: StartupSequenceProps) {
  const [phase, setPhase] = useState(0);

  useEffect(() => {
    const prefersReduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (prefersReduced) {
      const quickTimer = window.setTimeout(onComplete, 250);
      return () => window.clearTimeout(quickTimer);
    }

    const t1 = window.setTimeout(() => setPhase(1), 350);
    const t2 = window.setTimeout(() => setPhase(2), 900);
    const t3 = window.setTimeout(() => setPhase(3), 1350);
    const t4 = window.setTimeout(onComplete, 1850);

    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
      window.clearTimeout(t3);
      window.clearTimeout(t4);
    };
  }, [onComplete]);

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-[#03060C] text-slate-100 select-none overflow-hidden"
      role="dialog"
      aria-label="J.A.R.V.I.S. system initialization"
    >
      {/* Subtle radial navy glow */}
      <div
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            "radial-gradient(circle at 50% 46%, rgba(6, 182, 212, 0.16) 0%, rgba(10, 22, 48, 0.45) 38%, rgba(3, 6, 12, 1) 75%)",
        }}
      />

      {/* Horizontal scan beam */}
      <div className="pointer-events-none absolute inset-x-0 h-px bg-gradient-to-r from-transparent via-cyan-400/70 to-transparent animate-boot-scan" />

      <div className="relative z-10 flex flex-col items-center px-6 text-center max-w-md w-full">
        {/* Calibrating Reactor Emblem */}
        <div className="relative w-36 h-36 mb-8 flex items-center justify-center">
          <svg viewBox="0 0 160 160" className="w-full h-full">
            <circle
              cx="80"
              cy="80"
              r="72"
              fill="none"
              stroke="rgba(34, 211, 238, 0.2)"
              strokeWidth="1.5"
              strokeDasharray="10 6"
              className="origin-center animate-reactor-cw"
            />
            <circle
              cx="80"
              cy="80"
              r="56"
              fill="none"
              stroke="rgba(56, 189, 248, 0.5)"
              strokeWidth="2"
              strokeDasharray="28 14"
              className="origin-center animate-reactor-ccw"
            />
            <circle
              cx="80"
              cy="80"
              r="34"
              fill="rgba(6, 182, 212, 0.12)"
              stroke="rgba(34, 211, 238, 0.85)"
              strokeWidth="2"
            />
            <circle
              cx="80"
              cy="80"
              r="14"
              fill="#38bdf8"
              className="transition-opacity duration-500"
              style={{ opacity: phase >= 1 ? 0.95 : 0.35 }}
            />
          </svg>
        </div>

        <h1
          className="text-3xl sm:text-4xl font-bold tracking-[0.28em] text-cyan-100 mb-2"
          style={{ fontFamily: "var(--font-display)" }}
        >
          J.A.R.V.I.S.
        </h1>
        <p className="text-xs tracking-[0.18em] uppercase text-cyan-400/80 mb-8 font-mono">
          Just A Rather Very Intelligent System
        </p>

        {/* Real subsystem readiness steps */}
        <div className="w-full space-y-2.5 text-left bg-[#081021]/80 border border-cyan-500/20 rounded-xl p-4 backdrop-blur-md">
          <div className="flex items-center justify-between text-xs">
            <span className="flex items-center gap-2 text-slate-300">
              <Cpu className="w-3.5 h-3.5 text-cyan-400" />
              Core Interface & Reactor HUD
            </span>
            <span className="font-mono text-cyan-300">
              {phase >= 1 ? "Ready" : "Calibrating"}
            </span>
          </div>
          <div className="flex items-center justify-between text-xs">
            <span className="flex items-center gap-2 text-slate-300">
              <Radio className="w-3.5 h-3.5 text-cyan-400" />
              Gemini Live Audio Bridge
            </span>
            <span className="font-mono text-cyan-300">
              {phase >= 2 ? "Armed" : "Standby"}
            </span>
          </div>
          <div className="flex items-center justify-between text-xs">
            <span className="flex items-center gap-2 text-slate-300">
              <ShieldCheck className="w-3.5 h-3.5 text-cyan-400" />
              Browser Command Safety Gate
            </span>
            <span className="font-mono text-cyan-300">
              {phase >= 3 ? "Verified" : "Checking"}
            </span>
          </div>
        </div>

        <button
          type="button"
          onClick={onComplete}
          className="mt-6 px-4 py-2 text-xs font-medium text-cyan-300 hover:text-cyan-100 border border-cyan-500/30 hover:border-cyan-400/60 rounded-lg transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400 whitespace-nowrap"
        >
          Skip Initialization
        </button>
      </div>
    </div>
  );
}

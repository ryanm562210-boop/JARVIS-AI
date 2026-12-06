import { X, Volume2, Mic, Cpu, User } from "lucide-react";
import type { JarvisSettings, MicMode, VoiceOption } from "../types/jarvis";

interface SettingsModalProps {
  open: boolean;
  onClose: () => void;
  settings: JarvisSettings;
  onUpdateSettings: (patch: Partial<JarvisSettings>) => void;
  voices: VoiceOption[];
  wakeWordSupported: boolean;
  liveConnected: boolean;
  onReconnectRequired: () => void;
}

export function SettingsModal({
  open,
  onClose,
  settings,
  onUpdateSettings,
  voices,
  wakeWordSupported,
  liveConnected,
  onReconnectRequired,
}: SettingsModalProps) {
  if (!open) return null;

  const micModes: Array<{ value: MicMode; label: string; desc: string }> = [
    {
      value: "continuous",
      label: "Continuous Live Mic",
      desc: "Streams microphone directly while unmuted; natural barge-in supported.",
    },
    {
      value: "voice_activation",
      label: "Voice Activation Gate",
      desc: "Transmits audio only when your voice crosses the sensitivity threshold.",
    },
    {
      value: "push_to_talk",
      label: "Push-to-Talk",
      desc: "Hold Spacebar or the Talk button to transmit audio.",
    },
  ];

  return (
    <div
      className="fixed inset-0 z-40 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4"
      role="dialog"
      aria-modal="true"
      aria-label="J.A.R.V.I.S. Settings"
    >
      <div className="w-full max-w-xl max-h-[86vh] flex flex-col bg-[#081021] border border-cyan-500/30 rounded-2xl shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-cyan-500/20 bg-[#0B152B]">
          <h2
            className="text-base font-semibold text-slate-100 tracking-wide"
            style={{ fontFamily: "var(--font-display)" }}
          >
            System & Voice Activation Settings
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Settings"
            className="p-2 text-slate-400 hover:text-slate-100 rounded-lg hover:bg-white/5 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto hud-scroll p-5 space-y-6">
          {/* Operator Identity */}
          <section className="space-y-2">
            <label
              htmlFor="operator-name-input"
              className="flex items-center gap-2 text-xs font-semibold text-cyan-300"
            >
              <User className="w-3.5 h-3.5" />
              Operator Address Name
            </label>
            <input
              id="operator-name-input"
              type="text"
              value={settings.operatorName}
              onChange={(e) => onUpdateSettings({ operatorName: e.target.value })}
              placeholder="Operator"
              className="w-full bg-[#050A14] border border-cyan-500/25 rounded-lg px-3.5 py-2 text-sm text-slate-100 focus:outline-none focus:border-cyan-400"
            />
            <p className="text-[11px] text-slate-400">
              J.A.R.V.I.S. addresses you using this name during live voice and text sessions.
            </p>
          </section>

          {/* Voice Selection */}
          <section className="space-y-2">
            <label
              htmlFor="jarvis-voice-select"
              className="flex items-center gap-2 text-xs font-semibold text-cyan-300"
            >
              <Volume2 className="w-3.5 h-3.5" />
              J.A.R.V.I.S. Voice Profile
            </label>
            <select
              id="jarvis-voice-select"
              value={settings.voiceName}
              onChange={(e) => {
                onUpdateSettings({ voiceName: e.target.value });
                if (liveConnected) onReconnectRequired();
              }}
              className="w-full bg-[#050A14] border border-cyan-500/25 rounded-lg px-3.5 py-2 text-sm text-slate-100 focus:outline-none focus:border-cyan-400"
            >
              {voices.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.display_name || v.id}
                  {v.gender ? ` · ${v.gender}` : ""}
                  {v.language_code ? ` (${v.language_code})` : ""}
                </option>
              ))}
            </select>
            {liveConnected && (
              <p className="text-[11px] text-cyan-300/80">
                Voice profile changes apply on next connection or reconnect.
              </p>
            )}
          </section>

          {/* Voice Activation & Mic Mode */}
          <section className="space-y-3">
            <div className="flex items-center gap-2 text-xs font-semibold text-cyan-300">
              <Mic className="w-3.5 h-3.5" />
              Voice Activation & Microphone Mode
            </div>
            <div className="space-y-2">
              {micModes.map((mode) => (
                <label
                  key={mode.value}
                  className={`flex items-start gap-3 p-3 rounded-xl border cursor-pointer transition-colors ${
                    settings.micMode === mode.value
                      ? "bg-cyan-500/10 border-cyan-400/50"
                      : "bg-[#050A14] border-cyan-500/15 hover:border-cyan-500/30"
                  }`}
                >
                  <input
                    type="radio"
                    name="micMode"
                    value={mode.value}
                    checked={settings.micMode === mode.value}
                    onChange={() => onUpdateSettings({ micMode: mode.value })}
                    className="mt-1 accent-cyan-400"
                  />
                  <div>
                    <div className="text-xs font-semibold text-slate-100">{mode.label}</div>
                    <div className="text-[11px] text-slate-400 mt-0.5">{mode.desc}</div>
                  </div>
                </label>
              ))}
            </div>

            <div className="pt-1 space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <span className="text-slate-300">Voice Activation Sensitivity</span>
                <span className="font-mono tabular-nums text-cyan-300">
                  {Math.round((1 - settings.vadSensitivity / 0.08) * 100)}%
                </span>
              </div>
              <input
                type="range"
                min={0.008}
                max={0.075}
                step={0.002}
                value={settings.vadSensitivity}
                onChange={(e) =>
                  onUpdateSettings({ vadSensitivity: parseFloat(e.target.value) })
                }
                className="w-full accent-cyan-400"
              />
              <div className="flex justify-between text-[10px] text-slate-500">
                <span>More Sensitive</span>
                <span>Noise Resistant</span>
              </div>
            </div>

            <label className="flex items-center justify-between gap-3 p-3 rounded-xl bg-[#050A14] border border-cyan-500/15 cursor-pointer">
              <div>
                <div className="text-xs font-semibold text-slate-100">
                  Wake-Word Standby (&ldquo;Hey Jarvis&rdquo;)
                </div>
                <div className="text-[11px] text-slate-400 mt-0.5">
                  {wakeWordSupported
                    ? "Listens locally strictly for the exact phrase 'Hey Jarvis' when connected in standby to unmute your mic."
                    : "Browser speech recognition is unavailable in this environment."}
                </div>
              </div>
              <input
                type="checkbox"
                disabled={!wakeWordSupported}
                checked={settings.wakeWordEnabled && wakeWordSupported}
                onChange={(e) => onUpdateSettings({ wakeWordEnabled: e.target.checked })}
                className="w-4 h-4 accent-cyan-400 disabled:opacity-40"
              />
            </label>
          </section>

          {/* Reasoning Behavior */}
          <section className="space-y-3">
            <div className="flex items-center gap-2 text-xs font-semibold text-cyan-300">
              <Cpu className="w-3.5 h-3.5" />
              Intelligence Behavior
            </div>

            <label className="flex items-center justify-between gap-3 p-3 rounded-xl bg-[#050A14] border border-cyan-500/15 cursor-pointer">
              <div>
                <div className="text-xs font-semibold text-slate-100">
                  Deep Reasoning Mode
                </div>
                <div className="text-[11px] text-slate-400 mt-0.5">
                  Uses extended background reasoning with non-blocking tools; disable for fastest conversational latency.
                </div>
              </div>
              <input
                type="checkbox"
                checked={settings.deepReasoning}
                onChange={(e) => {
                  onUpdateSettings({ deepReasoning: e.target.checked });
                  if (liveConnected) onReconnectRequired();
                }}
                className="w-4 h-4 accent-cyan-400"
              />
            </label>
          </section>
        </div>

        <div className="px-5 py-3.5 border-t border-cyan-500/15 bg-[#060C18] flex items-center justify-end">
          <button
            type="button"
            onClick={onClose}
            className="px-5 py-2 text-xs font-semibold bg-cyan-500 hover:bg-cyan-400 text-slate-950 rounded-lg transition-colors"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}

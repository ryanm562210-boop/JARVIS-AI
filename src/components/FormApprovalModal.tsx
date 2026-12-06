import { ShieldAlert, Check, X } from "lucide-react";
import type { FormApprovalRequest } from "../types/jarvis";

interface FormApprovalModalProps {
  request: FormApprovalRequest | null;
  onDecision: (approved: boolean) => void;
}

export function FormApprovalModal({ request, onDecision }: FormApprovalModalProps) {
  if (!request) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Form fill approval required"
    >
      <div className="w-full max-w-lg bg-[#081021] border border-amber-400/40 rounded-2xl shadow-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-amber-400/20 bg-amber-500/10 flex items-center gap-3">
          <ShieldAlert className="w-5 h-5 text-amber-300 shrink-0" />
          <div>
            <h2
              className="text-base font-semibold text-amber-100"
              style={{ fontFamily: "var(--font-display)" }}
            >
              Operator Approval Required
            </h2>
            <p className="text-xs text-amber-200/80">
              J.A.R.V.I.S. requests permission to fill &ldquo;{request.formTitle}&rdquo;
            </p>
          </div>
        </div>

        <div className="p-5 space-y-3 max-h-72 overflow-y-auto hud-scroll">
          {request.fields.map((field, index) => (
            <div
              key={`${field.label}-${index}`}
              className="p-3 rounded-xl bg-[#050A14] border border-cyan-500/20 flex flex-col gap-1"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-cyan-300">{field.label}</span>
                {field.selector && (
                  <span className="text-[11px] font-mono text-slate-500">{field.selector}</span>
                )}
              </div>
              <div className="text-sm text-slate-100 font-mono break-all">
                {field.value}
              </div>
            </div>
          ))}
        </div>

        <div className="px-5 py-3.5 border-t border-cyan-500/15 bg-[#060C18] flex items-center justify-end gap-3">
          <button
            type="button"
            onClick={() => onDecision(false)}
            className="px-4 py-2 text-xs font-medium text-slate-300 hover:text-white border border-slate-700 hover:border-slate-500 rounded-lg transition-colors inline-flex items-center gap-1.5"
          >
            <X className="w-3.5 h-3.5" />
            Deny
          </button>
          <button
            type="button"
            onClick={() => onDecision(true)}
            className="px-4 py-2 text-xs font-semibold bg-cyan-500 hover:bg-cyan-400 text-slate-950 rounded-lg transition-colors inline-flex items-center gap-1.5"
          >
            <Check className="w-3.5 h-3.5" />
            Approve & Fill
          </button>
        </div>
      </div>
    </div>
  );
}

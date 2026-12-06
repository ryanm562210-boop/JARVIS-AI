import { useState, type FormEvent } from "react";
import {
  X,
  Globe,
  ExternalLink,
  FileText,
  Search,
  Send,
  CheckCircle2,
  Loader2,
} from "lucide-react";
import type { BrowserPageData, SearchResultData } from "../types/jarvis";
import { sanitizeExternalUrl } from "../lib/commands";

interface BrowserWorkspaceModalProps {
  open: boolean;
  onClose: () => void;
  pageData: BrowserPageData | null;
  searchData: SearchResultData | null;
  onSetPageData: (page: BrowserPageData) => void;
  onFormSubmitted: (summary: string) => void;
}

export function BrowserWorkspaceModal({
  open,
  onClose,
  pageData,
  searchData,
  onSetPageData,
  onFormSubmitted,
}: BrowserWorkspaceModalProps) {
  const [activeTab, setActiveTab] = useState<"reader" | "form">("reader");
  const [urlInput, setUrlInput] = useState("");
  const [loadingUrl, setLoadingUrl] = useState(false);
  const [fetchError, setFetchError] = useState<string | null>(null);

  // Interactive target form state so click_element and fill_form work reliably on real DOM controls
  const [recipientName, setRecipientName] = useState("");
  const [recipientEmail, setRecipientEmail] = useState("");
  const [destinationUrl, setDestinationUrl] = useState("");
  const [priority, setPriority] = useState("Standard");
  const [brief, setBrief] = useState("");
  const [submittedNotice, setSubmittedNotice] = useState<string | null>(null);

  if (!open) return null;

  const handleLoadUrl = async (e: FormEvent) => {
    e.preventDefault();
    const safe = sanitizeExternalUrl(urlInput);
    if (!safe) {
      setFetchError("Enter a valid website URL.");
      return;
    }
    setLoadingUrl(true);
    setFetchError(null);
    try {
      const res = await fetch("/api/web-extract", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: safe }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Unable to load webpage content.");
      }
      onSetPageData(data);
      setActiveTab("reader");
    } catch (err) {
      setFetchError(err instanceof Error ? err.message : "Failed to extract page.");
    } finally {
      setLoadingUrl(false);
    }
  };

  const handleDispatchSubmit = (e: FormEvent) => {
    e.preventDefault();
    const summary = `Dispatch prepared for ${recipientName || "Operator"} (${recipientEmail || "no email"}) · Priority: ${priority}`;
    setSubmittedNotice(summary);
    onFormSubmitted(summary);
  };

  return (
    <div
      className="fixed inset-0 z-40 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Browser Assist Workspace"
    >
      <div className="w-full max-w-3xl max-h-[86vh] flex flex-col bg-[#081021] border border-cyan-500/30 rounded-2xl shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between gap-4 px-5 py-3.5 border-b border-cyan-500/20 bg-[#0B152B]">
          <div className="flex items-center gap-2.5">
            <Globe className="w-4 h-4 text-cyan-400" />
            <h2
              className="text-base font-semibold text-slate-100 tracking-wide"
              style={{ fontFamily: "var(--font-display)" }}
            >
              Browser Assist Workspace
            </h2>
          </div>

          <div className="flex items-center gap-2">
            <div className="flex items-center bg-[#060C18] border border-cyan-500/20 rounded-lg p-0.5">
              <button
                type="button"
                onClick={() => setActiveTab("reader")}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  activeTab === "reader"
                    ? "bg-cyan-500/20 text-cyan-200"
                    : "text-slate-400 hover:text-slate-200"
                }`}
              >
                Page Reader & Search
              </button>
              <button
                type="button"
                onClick={() => setActiveTab("form")}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  activeTab === "form"
                    ? "bg-cyan-500/20 text-cyan-200"
                    : "text-slate-400 hover:text-slate-200"
                }`}
              >
                Target Dispatch Form
              </button>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close Browser Workspace"
              className="p-2 text-slate-400 hover:text-slate-100 rounded-lg hover:bg-white/5 transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Content */}
        <div
          id="jarvis-browser-scroll"
          className="flex-1 overflow-y-auto hud-scroll p-5 space-y-5"
        >
          <div id="jarvis-browser-content" className="space-y-5">
            {activeTab === "reader" ? (
              <>
                <form onSubmit={handleLoadUrl} className="flex gap-2">
                  <input
                    type="text"
                    value={urlInput}
                    onChange={(e) => setUrlInput(e.target.value)}
                    placeholder="Enter any website URL to look up and read (e.g. en.wikipedia.org/wiki/Iron_Man)"
                    className="flex-1 bg-[#050A14] border border-cyan-500/25 rounded-lg px-3.5 py-2 text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-cyan-400"
                  />
                  <button
                    type="submit"
                    disabled={loadingUrl}
                    className="px-4 py-2 text-xs font-semibold bg-cyan-500/20 hover:bg-cyan-500/30 text-cyan-200 border border-cyan-400/40 rounded-lg transition-colors flex items-center gap-1.5 whitespace-nowrap disabled:opacity-50"
                  >
                    {loadingUrl ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <FileText className="w-3.5 h-3.5" />
                    )}
                    Fetch & Read
                  </button>
                </form>

                {fetchError && (
                  <div className="p-3 rounded-lg bg-rose-500/10 border border-rose-500/30 text-xs text-rose-200">
                    {fetchError}
                  </div>
                )}

                {searchData && (
                  <div className="rounded-xl bg-[#0B152A] border border-cyan-500/25 p-4 space-y-3">
                    <div className="flex items-center justify-between gap-3">
                      <div className="flex items-center gap-2 text-xs font-medium text-cyan-300">
                        <Search className="w-3.5 h-3.5" />
                        <span>Google Search · {searchData.query}</span>
                      </div>
                      <a
                        href={searchData.searchUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-xs text-cyan-300 hover:text-cyan-100 underline"
                      >
                        Open Google Tab <ExternalLink className="w-3 h-3" />
                      </a>
                    </div>
                    <p className="text-sm text-slate-200 leading-relaxed whitespace-pre-wrap">
                      {searchData.summary}
                    </p>
                    {searchData.sources.length > 0 && (
                      <div className="pt-2 border-t border-cyan-500/15 space-y-1">
                        <div className="text-[11px] font-mono text-slate-400">Sources</div>
                        <div className="flex flex-wrap gap-x-4 gap-y-1">
                          {searchData.sources.map((src, idx) => (
                            <a
                              key={`${src.uri}-${idx}`}
                              href={src.uri}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="text-xs text-sky-300 hover:text-sky-100 underline truncate max-w-xs"
                            >
                              {src.title}
                            </a>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {pageData ? (
                  <div className="rounded-xl bg-[#0B152A] border border-cyan-500/20 p-4 space-y-3">
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <h3 className="text-sm font-semibold text-slate-100">
                          {pageData.title}
                        </h3>
                        <p className="text-xs font-mono text-cyan-400/80 break-all mt-0.5">
                          {pageData.url}
                        </p>
                      </div>
                      <a
                        href={pageData.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="px-3 py-1.5 text-xs bg-cyan-500/15 hover:bg-cyan-500/25 text-cyan-200 border border-cyan-500/30 rounded-lg inline-flex items-center gap-1.5 shrink-0"
                      >
                        Visit Site <ExternalLink className="w-3 h-3" />
                      </a>
                    </div>
                    <div className="text-sm text-slate-300 leading-relaxed max-h-64 overflow-y-auto hud-scroll pr-1 whitespace-pre-wrap">
                      {pageData.textContent || "No readable body text extracted."}
                    </div>
                  </div>
                ) : (
                  !searchData && (
                    <div className="rounded-xl bg-[#070E1F] border border-cyan-500/15 p-6 text-center space-y-2">
                      <p className="text-sm text-slate-300">
                        Ask J.A.R.V.I.S. to search Google, open a website, or read a webpage URL—or load any public URL above to inspect it here.
                      </p>
                    </div>
                  )
                )}
              </>
            ) : (
              <form onSubmit={handleDispatchSubmit} className="space-y-4">
                <p className="text-xs text-slate-400 leading-relaxed">
                  J.A.R.V.I.S. can populate this target form when you ask (e.g., &ldquo;Fill out the dispatch form for Pepper Potts&rdquo;). Every form-fill proposal pauses for your explicit approval before modifying fields.
                </p>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label
                      htmlFor="jarvis-field-recipient"
                      className="block text-xs font-medium text-slate-300 mb-1.5"
                    >
                      Recipient Name
                    </label>
                    <input
                      id="jarvis-field-recipient"
                      name="recipientName"
                      type="text"
                      value={recipientName}
                      onChange={(e) => setRecipientName(e.target.value)}
                      placeholder="e.g. Pepper Potts"
                      className="w-full bg-[#050A14] border border-cyan-500/25 rounded-lg px-3 py-2 text-sm text-slate-100 focus:outline-none focus:border-cyan-400"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="jarvis-field-email"
                      className="block text-xs font-medium text-slate-300 mb-1.5"
                    >
                      Email Address
                    </label>
                    <input
                      id="jarvis-field-email"
                      name="recipientEmail"
                      type="email"
                      value={recipientEmail}
                      onChange={(e) => setRecipientEmail(e.target.value)}
                      placeholder="e.g. operator@stark.local"
                      className="w-full bg-[#050A14] border border-cyan-500/25 rounded-lg px-3 py-2 text-sm text-slate-100 focus:outline-none focus:border-cyan-400"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="jarvis-field-url"
                      className="block text-xs font-medium text-slate-300 mb-1.5"
                    >
                      Reference URL
                    </label>
                    <input
                      id="jarvis-field-url"
                      name="destinationUrl"
                      type="text"
                      value={destinationUrl}
                      onChange={(e) => setDestinationUrl(e.target.value)}
                      placeholder="https://..."
                      className="w-full bg-[#050A14] border border-cyan-500/25 rounded-lg px-3 py-2 text-sm text-slate-100 focus:outline-none focus:border-cyan-400"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="jarvis-field-priority"
                      className="block text-xs font-medium text-slate-300 mb-1.5"
                    >
                      Priority Level
                    </label>
                    <select
                      id="jarvis-field-priority"
                      name="priority"
                      value={priority}
                      onChange={(e) => setPriority(e.target.value)}
                      className="w-full bg-[#050A14] border border-cyan-500/25 rounded-lg px-3 py-2 text-sm text-slate-100 focus:outline-none focus:border-cyan-400"
                    >
                      <option value="Standard">Standard</option>
                      <option value="Elevated">Elevated</option>
                      <option value="Critical">Critical</option>
                    </select>
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="jarvis-field-brief"
                    className="block text-xs font-medium text-slate-300 mb-1.5"
                  >
                    Message Brief
                  </label>
                  <textarea
                    id="jarvis-field-brief"
                    name="brief"
                    rows={3}
                    value={brief}
                    onChange={(e) => setBrief(e.target.value)}
                    placeholder="Notes or instructions..."
                    className="w-full bg-[#050A14] border border-cyan-500/25 rounded-lg px-3 py-2 text-sm text-slate-100 focus:outline-none focus:border-cyan-400"
                  />
                </div>

                <div className="flex items-center justify-between gap-3 pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      setRecipientName("");
                      setRecipientEmail("");
                      setDestinationUrl("");
                      setPriority("Standard");
                      setBrief("");
                      setSubmittedNotice(null);
                    }}
                    className="px-3.5 py-2 text-xs font-medium text-slate-300 hover:text-slate-100 border border-slate-700 rounded-lg transition-colors"
                  >
                    Clear Form
                  </button>
                  <button
                    type="submit"
                    data-jarvis-target="Submit Dispatch"
                    className="px-4 py-2 text-xs font-semibold bg-cyan-500 hover:bg-cyan-400 text-slate-950 rounded-lg transition-colors inline-flex items-center gap-1.5"
                  >
                    <Send className="w-3.5 h-3.5" />
                    Submit Dispatch
                  </button>
                </div>

                {submittedNotice && (
                  <div className="p-3 rounded-lg bg-emerald-500/10 border border-emerald-500/30 text-xs text-emerald-200 flex items-center gap-2">
                    <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-400" />
                    <span>{submittedNotice}</span>
                  </div>
                )}
              </form>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

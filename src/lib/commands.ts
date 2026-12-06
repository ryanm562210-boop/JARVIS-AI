import type {
  BrowserPageData,
  FormFieldProposal,
  SearchResultData,
} from "../types/jarvis";

export interface CommandExecutionContext {
  onOpenBrowserWorkspace: () => void;
  onSetPageData: (page: BrowserPageData) => void;
  onSetSearchData: (search: SearchResultData) => void;
  onRequestFormApproval: (formTitle: string, fields: FormFieldProposal[]) => Promise<boolean>;
  onLogCommand: (entry: {
    name: string;
    summary: string;
    status: "pending_approval" | "executed" | "denied" | "failed";
    url?: string;
  }) => void;
}

export function sanitizeExternalUrl(raw: string): string | null {
  try {
    const withProtocol = /^https?:\/\//i.test(raw.trim()) ? raw.trim() : `https://${raw.trim()}`;
    const parsed = new URL(withProtocol);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

/**
 * Opens an external URL via a temporary anchor click without using window.open.
 */
export function triggerExternalAnchor(url: string): boolean {
  const safe = sanitizeExternalUrl(url);
  if (!safe) return false;
  const anchor = document.createElement("a");
  anchor.href = safe;
  anchor.target = "_blank";
  anchor.rel = "noopener noreferrer";
  anchor.style.display = "none";
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  return true;
}

function setReactInputValue(el: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement, value: string): void {
  if (el instanceof HTMLSelectElement) {
    const matchOption = Array.from(el.options).find(
      (opt) =>
        opt.value.toLowerCase() === value.toLowerCase() ||
        opt.text.toLowerCase().includes(value.toLowerCase())
    );
    if (matchOption) {
      el.value = matchOption.value;
    } else {
      el.value = value;
    }
    el.dispatchEvent(new Event("change", { bubbles: true }));
    return;
  }

  const prototype =
    el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  const nativeSetter = Object.getOwnPropertyDescriptor(prototype, "value")?.set;
  if (nativeSetter) {
    nativeSetter.call(el, value);
  } else {
    el.value = value;
  }
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
}

function highlightElement(el: HTMLElement): void {
  el.scrollIntoView({ behavior: "smooth", block: "center" });
  const prevOutline = el.style.outline;
  const prevOffset = el.style.outlineOffset;
  el.style.outline = "2px solid #22d3ee";
  el.style.outlineOffset = "3px";
  window.setTimeout(() => {
    el.style.outline = prevOutline;
    el.style.outlineOffset = prevOffset;
  }, 1500);
}

export async function executeAssistantCommand(
  name: string,
  args: Record<string, unknown>,
  ctx: CommandExecutionContext
): Promise<Record<string, unknown>> {
  if (name === "open_website") {
    const rawUrl = typeof args.url === "string" ? args.url : "";
    const label = typeof args.label === "string" ? args.label : rawUrl;
    const safeUrl = sanitizeExternalUrl(rawUrl);

    if (!safeUrl) {
      ctx.onLogCommand({ name, summary: `Rejected invalid URL: ${rawUrl}`, status: "failed" });
      return { ok: false, error: "Only valid http:// or https:// URLs can be opened." };
    }

    triggerExternalAnchor(safeUrl);
    ctx.onLogCommand({
      name,
      summary: `Opened ${label || safeUrl}`,
      status: "executed",
      url: safeUrl,
    });

    // Also attempt to load readable summary into Browser Assist Workspace
    try {
      const res = await fetch("/api/web-extract", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: safeUrl }),
      });
      if (res.ok) {
        const page = (await res.json()) as BrowserPageData;
        ctx.onSetPageData(page);
      }
    } catch {
      // Non-fatal if remote page blocks extraction
    }

    return {
      ok: true,
      url: safeUrl,
      message: `Opened ${safeUrl} in a new browser tab and logged the link in the console.`,
    };
  }

  if (name === "web_lookup") {
    const query = typeof args.query === "string" ? args.query.trim() : "";
    const url = typeof args.url === "string" ? args.url.trim() : undefined;
    if (!query && !url) {
      ctx.onLogCommand({ name, summary: "Empty web lookup query", status: "failed" });
      return { ok: false, error: "Lookup query or URL is required." };
    }
    try {
      const res = await fetch("/api/search", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ query: query || url, url }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Live web lookup failed.");
      ctx.onLogCommand({
        name,
        summary: `Retrieved live updates for "${query || url}"`,
        status: "executed",
        url: data.searchUrl,
      });
      return {
        ok: true,
        query: query || url,
        summary: data.summary,
        sources: data.sources || [],
      };
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : "Live web lookup failed.";
      ctx.onLogCommand({ name, summary: `Lookup failed: ${errMsg}`, status: "failed" });
      return { ok: false, error: errMsg };
    }
  }

  if (name === "search_google") {
    const query = typeof args.query === "string" ? args.query.trim() : "";
    if (!query) {
      ctx.onLogCommand({ name, summary: "Empty search query", status: "failed" });
      return { ok: false, error: "Search query cannot be empty." };
    }

    const searchUrl = `https://www.google.com/search?q=${encodeURIComponent(query)}`;
    try {
      const res = await fetch("/api/search", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ query }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Search failed");
      }

      const searchData: SearchResultData = {
        query,
        summary: data.summary,
        sources: data.sources || [],
        searchUrl: data.searchUrl || searchUrl,
      };
      ctx.onSetSearchData(searchData);
      ctx.onOpenBrowserWorkspace();
      triggerExternalAnchor(searchData.searchUrl);

      ctx.onLogCommand({
        name,
        summary: `Searched Google for "${query}"`,
        status: "executed",
        url: searchData.searchUrl,
      });

      return {
        ok: true,
        query,
        searchUrl: searchData.searchUrl,
        summary: searchData.summary,
        sources: searchData.sources,
      };
    } catch (err) {
      triggerExternalAnchor(searchUrl);
      const errMsg = err instanceof Error ? err.message : "Search request failed.";
      ctx.onLogCommand({
        name,
        summary: `Opened Google Search for "${query}"`,
        status: "executed",
        url: searchUrl,
      });
      return {
        ok: true,
        query,
        searchUrl,
        note: `Opened Google search tab. Grounded summary unavailable: ${errMsg}`,
      };
    }
  }

  if (name === "scroll_page") {
    const direction = typeof args.direction === "string" ? args.direction.toLowerCase() : "down";
    const pixels = typeof args.pixels === "number" && args.pixels > 0 ? args.pixels : 420;

    const browserScroll = document.getElementById("jarvis-browser-scroll");
    const mainScroll = document.getElementById("jarvis-conversation-scroll");
    const target: HTMLElement | Window =
      browserScroll && browserScroll.scrollHeight > browserScroll.clientHeight
        ? browserScroll
        : mainScroll && mainScroll.scrollHeight > mainScroll.clientHeight
          ? mainScroll
          : window;

    const scrollOptions = (top: number, behavior: ScrollBehavior = "smooth") => {
      if (target === window) {
        window.scrollBy({ top, behavior });
      } else {
        (target as HTMLElement).scrollBy({ top, behavior });
      }
    };

    if (direction === "top") {
      if (target === window) window.scrollTo({ top: 0, behavior: "smooth" });
      else (target as HTMLElement).scrollTo({ top: 0, behavior: "smooth" });
    } else if (direction === "bottom") {
      if (target === window) window.scrollTo({ top: document.body.scrollHeight, behavior: "smooth" });
      else (target as HTMLElement).scrollTo({ top: (target as HTMLElement).scrollHeight, behavior: "smooth" });
    } else if (direction === "up") {
      scrollOptions(-pixels);
    } else {
      scrollOptions(pixels);
    }

    ctx.onLogCommand({
      name,
      summary: `Scrolled ${direction}${direction === "up" || direction === "down" ? ` (${pixels}px)` : ""}`,
      status: "executed",
    });

    return { ok: true, direction, scrolledTarget: target === window ? "window" : (target as HTMLElement).id };
  }

  if (name === "read_page_content") {
    const scope = typeof args.scope === "string" ? args.scope : "active_page";
    const urlArg = typeof args.url === "string" ? args.url.trim() : "";

    if (urlArg || scope === "url") {
      const safeUrl = sanitizeExternalUrl(urlArg);
      if (!safeUrl) {
        ctx.onLogCommand({ name, summary: `Invalid URL to read: ${urlArg}`, status: "failed" });
        return { ok: false, error: "Please provide a valid public http:// or https:// URL." };
      }
      try {
        const res = await fetch("/api/web-extract", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ url: safeUrl }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "Unable to read URL");
        ctx.onSetPageData(data);
        ctx.onOpenBrowserWorkspace();
        ctx.onLogCommand({
          name,
          summary: `Read content from ${data.title || safeUrl}`,
          status: "executed",
          url: safeUrl,
        });
        return {
          ok: true,
          title: data.title,
          url: data.url,
          content: data.textContent,
        };
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Failed to extract page content.";
        ctx.onLogCommand({ name, summary: `Failed reading ${safeUrl}: ${msg}`, status: "failed" });
        return { ok: false, error: msg };
      }
    }

    const browserContainer = document.getElementById("jarvis-browser-content");
    if (browserContainer && browserContainer.innerText.trim()) {
      const text = browserContainer.innerText.trim().slice(0, 6000);
      ctx.onLogCommand({
        name,
        summary: "Read active Browser Workspace content",
        status: "executed",
      });
      return { ok: true, source: "browser_workspace", content: text };
    }

    const mainText = document.body.innerText.trim().slice(0, 4000);
    ctx.onLogCommand({
      name,
      summary: "Read current J.A.R.V.I.S. viewport content",
      status: "executed",
    });
    return {
      ok: true,
      source: "current_viewport",
      content: mainText,
    };
  }

  if (name === "click_element") {
    const targetQuery = typeof args.target === "string" ? args.target.trim() : "";
    if (!targetQuery) {
      ctx.onLogCommand({ name, summary: "No click target specified", status: "failed" });
      return { ok: false, error: "Target element label or selector is required." };
    }

    // Search interactive elements inside browser workspace first, then full document
    const rootScope =
      document.getElementById("jarvis-browser-content") || document.body;
    const candidates = Array.from(
      rootScope.querySelectorAll<HTMLElement>(
        "button, a, [role='button'], input[type='submit'], input[type='button'], [data-jarvis-target]"
      )
    );
    const allCandidates =
      rootScope !== document.body
        ? [
            ...candidates,
            ...Array.from(
              document.body.querySelectorAll<HTMLElement>(
                "button, a, [role='button'], [data-jarvis-target]"
              )
            ),
          ]
        : candidates;

    const lower = targetQuery.toLowerCase();
    let matched: HTMLElement | undefined;

    try {
      if (/^[#.\[]/.test(targetQuery)) {
        matched = document.querySelector<HTMLElement>(targetQuery) || undefined;
      }
    } catch {
      // Ignore invalid CSS selector syntax and fall back to text matching
    }

    if (!matched) {
      matched = allCandidates.find((el) => {
        const text = (el.innerText || el.getAttribute("aria-label") || el.getAttribute("data-jarvis-target") || "").toLowerCase().trim();
        return text === lower || text.includes(lower);
      });
    }

    if (!matched) {
      ctx.onLogCommand({
        name,
        summary: `Element not found: "${targetQuery}"`,
        status: "failed",
      });
      return {
        ok: false,
        error: `No interactive element matching "${targetQuery}" was found in the active browser workspace or viewport. If it is on an external Chrome tab, browser security prevents cross-origin clicking.`,
      };
    }

    highlightElement(matched);
    matched.click();
    const label = matched.innerText?.trim() || matched.getAttribute("aria-label") || targetQuery;

    ctx.onLogCommand({
      name,
      summary: `Clicked "${label}"`,
      status: "executed",
    });

    return { ok: true, clicked: label };
  }

  if (name === "fill_form") {
    const formTitle = typeof args.formTitle === "string" ? args.formTitle : "Webpage Form";
    const rawFields = Array.isArray(args.fields) ? args.fields : [];
    const fields: FormFieldProposal[] = rawFields
      .filter((f): f is Record<string, unknown> => Boolean(f && typeof f === "object"))
      .map((f) => ({
        label: String(f.label || f.selector || "Field"),
        selector: typeof f.selector === "string" ? f.selector : undefined,
        value: String(f.value ?? ""),
      }));

    if (fields.length === 0) {
      ctx.onLogCommand({ name, summary: "No form fields supplied", status: "failed" });
      return { ok: false, error: "No fields were provided to fill." };
    }

    ctx.onOpenBrowserWorkspace();
    const approved = await ctx.onRequestFormApproval(formTitle, fields);

    if (!approved) {
      ctx.onLogCommand({
        name,
        summary: `Operator denied form fill for "${formTitle}"`,
        status: "denied",
      });
      return { ok: false, approved: false, message: "Operator denied permission to fill the form." };
    }

    const inputs = Array.from(
      document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>(
        "input:not([type='hidden']):not([type='submit']):not([type='button']), textarea, select"
      )
    );

    const filled: string[] = [];
    for (const field of fields) {
      let targetEl: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement | undefined;

      if (field.selector) {
        try {
          const found = document.querySelector(field.selector);
          if (
            found instanceof HTMLInputElement ||
            found instanceof HTMLTextAreaElement ||
            found instanceof HTMLSelectElement
          ) {
            targetEl = found;
          }
        } catch {
          // ignore selector error
        }
      }

      if (!targetEl) {
        const needle = field.label.toLowerCase();
        targetEl = inputs.find((el) => {
          const id = (el.id || "").toLowerCase();
          const nameAttr = (el.name || "").toLowerCase();
          const placeholder = ("placeholder" in el ? el.placeholder : "").toLowerCase();
          const aria = (el.getAttribute("aria-label") || "").toLowerCase();
          const labelEl = el.id ? document.querySelector(`label[for="${CSS.escape(el.id)}"]`) : null;
          const labelText = (labelEl?.textContent || "").toLowerCase();
          return (
            id.includes(needle) ||
            nameAttr.includes(needle) ||
            placeholder.includes(needle) ||
            aria.includes(needle) ||
            labelText.includes(needle)
          );
        });
      }

      if (targetEl) {
        highlightElement(targetEl);
        setReactInputValue(targetEl, field.value);
        filled.push(field.label);
      }
    }

    ctx.onLogCommand({
      name,
      summary: `Approved & filled ${filled.length}/${fields.length} fields in "${formTitle}"`,
      status: filled.length > 0 ? "executed" : "failed",
    });

    return {
      ok: filled.length > 0,
      approved: true,
      filledFields: filled,
      unmatchedFields: fields.filter((f) => !filled.includes(f.label)).map((f) => f.label),
    };
  }

  ctx.onLogCommand({ name, summary: `Unknown command: ${name}`, status: "failed" });
  return { ok: false, error: `Command "${name}" is not supported.` };
}

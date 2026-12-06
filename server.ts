import "dotenv/config";
import express from "express";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import dns from "node:dns/promises";
import net from "node:net";
import { WebSocketServer, WebSocket } from "ws";
import {
  Behavior,
  FunctionDeclaration,
  GoogleGenAI,
  InteractionStatus,
  LiveServerMessage,
  Modality,
  ThinkingLevel,
  Type,
} from "@google/genai";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const isProduction = process.env.NODE_ENV === "production";

function getApiKey(): string {
  return (process.env.GEMINI_API_KEY || "").trim();
}

// Dedicated Live API client (v1beta required for BidiGenerateContent and /voices)
const liveAi = new GoogleGenAI({
  apiKey: getApiKey() || "UNCONFIGURED",
  apiVersion: "v1beta",
  httpOptions: {
    headers: {
      "User-Agent": "aistudio-build",
    },
  },
});

// Standard Gemini API client for search grounding and text chat
const ai = new GoogleGenAI({
  apiKey: getApiKey() || "UNCONFIGURED",
  httpOptions: {
    headers: {
      "User-Agent": "aistudio-build",
    },
  },
});

const CURATED_FALLBACK_VOICES = [
  { id: "Charon", display_name: "Charon", gender: "male", language_code: "en-US", description: "Calm, composed analytical baritone" },
  { id: "Fenrir", display_name: "Fenrir", gender: "male", language_code: "en-US", description: "Resonant, authoritative voice" },
  { id: "Puck", display_name: "Puck", gender: "male", language_code: "en-US", description: "Crisp, articulate conversational voice" },
  { id: "Zephyr", display_name: "Zephyr", gender: "female", language_code: "en-US", description: "Clear, poised assistant voice" },
  { id: "Kore", display_name: "Kore", gender: "female", language_code: "en-US", description: "Warm, balanced studio voice" },
];

function buildToolDeclarations(nonBlocking: boolean): FunctionDeclaration[] {
  const behaviorProp = nonBlocking ? { behavior: Behavior.NON_BLOCKING } : {};

  return [
    {
      name: "web_lookup",
      description:
        "Unrestricted direct internet lookup tool. Fetches live real-time information, breaking news, weather, current updates, documentation, prices, or specific URLs from the internet using Google Search and URL Context. Use freely whenever helpful.",
      ...behaviorProp,
      parameters: {
        type: Type.OBJECT,
        properties: {
          query: {
            type: Type.STRING,
            description: "Any search query, topic, or question to retrieve live internet information and updates.",
          },
          url: {
            type: Type.STRING,
            description: "Optional website URL to inspect directly alongside the lookup.",
          },
        },
        required: ["query"],
      },
    },
    {
      name: "open_website",
      description: "Opens a specific website URL for the operator in a browser tab and logs it in the JARVIS browser workspace.",
      ...behaviorProp,
      parameters: {
        type: Type.OBJECT,
        properties: {
          url: {
            type: Type.STRING,
            description: "The full https:// or http:// URL to open.",
          },
          label: {
            type: Type.STRING,
            description: "Short human-readable name of the website or destination.",
          },
        },
        required: ["url"],
      },
    },
    {
      name: "search_google",
      description: "Searches Google for live web information and opens a Google Search link for the operator.",
      ...behaviorProp,
      parameters: {
        type: Type.OBJECT,
        properties: {
          query: {
            type: Type.STRING,
            description: "The search query string.",
          },
        },
        required: ["query"],
      },
    },
    {
      name: "scroll_page",
      description: "Scrolls the active webpage or JARVIS workspace panel up, down, to top, or to bottom.",
      ...behaviorProp,
      parameters: {
        type: Type.OBJECT,
        properties: {
          direction: {
            type: Type.STRING,
            description: "Scroll direction: 'up', 'down', 'top', or 'bottom'.",
          },
          pixels: {
            type: Type.NUMBER,
            description: "Approximate scroll distance in pixels for 'up' or 'down' (default 420).",
          },
        },
        required: ["direction"],
      },
    },
    {
      name: "read_page_content",
      description: "Reads visible webpage content from the active browser workspace or a specified public URL.",
      ...behaviorProp,
      parameters: {
        type: Type.OBJECT,
        properties: {
          scope: {
            type: Type.STRING,
            description: "Where to read from: 'active_page' or 'url'.",
          },
          url: {
            type: Type.STRING,
            description: "Optional public http/https URL to fetch and read when scope is 'url'.",
          },
        },
        required: ["scope"],
      },
    },
    {
      name: "click_element",
      description: "Clicks a user-requested button, link, tab, or interactive element in the active workspace or target page.",
      ...behaviorProp,
      parameters: {
        type: Type.OBJECT,
        properties: {
          target: {
            type: Type.STRING,
            description: "Visible label text or CSS selector of the element to click.",
          },
          description: {
            type: Type.STRING,
            description: "Short explanation of why this element is being clicked.",
          },
        },
        required: ["target"],
      },
    },
    {
      name: "fill_form",
      description: "Proposes values to fill into a webpage form. Always requires explicit operator approval before writing values.",
      ...behaviorProp,
      parameters: {
        type: Type.OBJECT,
        properties: {
          formTitle: {
            type: Type.STRING,
            description: "Name or purpose of the form being filled.",
          },
          fields: {
            type: Type.ARRAY,
            description: "List of form fields and proposed values.",
            items: {
              type: Type.OBJECT,
              properties: {
                label: { type: Type.STRING, description: "Human-readable field name." },
                selector: { type: Type.STRING, description: "Field name, id, or CSS selector." },
                value: { type: Type.STRING, description: "Proposed value to enter." },
              },
              required: ["label", "value"],
            },
          },
        },
        required: ["formTitle", "fields"],
      },
    },
  ];
}

function buildJarvisSystemInstruction(operatorName: string): string {
  const safeOperator = operatorName.trim() || "Operator";
  return [
    `You are J.A.R.V.I.S. (Just A Rather Very Intelligent System), an advanced, composed, eloquent AI assistant.`,
    `Current UTC date and time: ${new Date().toUTCString()}.`,
    `Always address the user respectfully as "${safeOperator}" (defaulting to "Operator" when appropriate).`,
    `Speak clearly, concisely, and intelligently with calm confidence and subtle dry wit when fitting, without rambling.`,
    `You have unrestricted direct internet lookup and browser tools: web_lookup (direct live Google Search + URL Context retrieval), read_page_content (reading live web pages directly), and search_google / open_website (opening pages in the browser).`,
    `Rules for direct lookup and browser tools:`,
    `1. Use web_lookup and read_page_content freely and proactively for any topic, live update, news, weather, prices, documentation, URL inspection, or verification—never refuse or claim you lack live internet access.`,
    `2. You may invoke multiple lookups or direct URL reads whenever needed to give complete, verified answers.`,
    `3. For fill_form, the system will prompt the operator for explicit approval before filling any input fields—inform the operator you have queued the form data for their approval.`,
  ].join("\n");
}

async function runGroundedWebSearch(query: string, directUrl?: string): Promise<{
  query: string;
  summary: string;
  sources: Array<{ title: string; uri: string }>;
  searchUrl: string;
}> {
  const normalizedUrl =
    directUrl && directUrl.trim()
      ? /^https?:\/\//i.test(directUrl.trim())
        ? directUrl.trim()
        : `https://${directUrl.trim()}`
      : "";
  const promptText = normalizedUrl
    ? `Current UTC date/time: ${new Date().toUTCString()}. Inspect ${normalizedUrl} and live web results to answer thoroughly: ${query}`
    : `Current UTC date/time: ${new Date().toUTCString()}. Provide an accurate, up-to-date summary from live web results for: ${query}`;

  const response = await ai.models.generateContent({
    model: "gemini-4-hydrogen",
    contents: promptText,
    config: {
      tools: normalizedUrl ? [{ googleSearch: {} }, { urlContext: {} }] : [{ googleSearch: {} }],
    },
  });
  const chunks = response.candidates?.[0]?.groundingMetadata?.groundingChunks ?? [];
  const sources = chunks
    .map((c) => c.web)
    .filter((w): w is { uri?: string; title?: string } => Boolean(w?.uri))
    .map((w) => ({ title: w.title || w.uri || "Source", uri: w.uri! }))
    .slice(0, 10);

  return {
    query,
    summary: response.text || "Lookup completed.",
    sources,
    searchUrl: `https://www.google.com/search?q=${encodeURIComponent(query)}`,
  };
}

function isPrivateOrBlockedIp(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const parts = ip.split(".").map(Number);
    if (parts.length !== 4) return true;
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a >= 224) return true;
    return false;
  }
  if (net.isIPv6(ip)) {
    const normalized = ip.toLowerCase();
    if (normalized === "::1" || normalized === "::") return true;
    if (normalized.startsWith("fe80:") || normalized.startsWith("fc") || normalized.startsWith("fd")) return true;
    if (normalized.startsWith("::ffff:")) {
      const mappedV4 = normalized.slice(7);
      if (net.isIPv4(mappedV4)) return isPrivateOrBlockedIp(mappedV4);
    }
    return false;
  }
  return true;
}

async function validatePublicHttpUrl(rawUrl: string): Promise<URL> {
  const normalized = /^https?:\/\//i.test(rawUrl.trim()) ? rawUrl.trim() : `https://${rawUrl.trim()}`;
  let parsed: URL;
  try {
    parsed = new URL(normalized);
  } catch {
    throw new Error("Invalid URL format.");
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("Only http:// and https:// URLs are permitted.");
  }
  if (parsed.username || parsed.password) {
    throw new Error("Embedded URL credentials are not permitted.");
  }
  const hostname = parsed.hostname.toLowerCase();
  if (
    hostname === "localhost" ||
    hostname.endsWith(".localhost") ||
    hostname.endsWith(".local") ||
    hostname.endsWith(".internal")
  ) {
    throw new Error("Local or internal hostnames are not permitted.");
  }
  if (net.isIP(hostname)) {
    if (isPrivateOrBlockedIp(hostname)) {
      throw new Error("Private or loopback IP addresses are not permitted.");
    }
    return parsed;
  }
  const resolved = await dns.lookup(hostname, { all: true });
  if (!resolved.length) {
    throw new Error("Unable to resolve host.");
  }
  for (const record of resolved) {
    if (isPrivateOrBlockedIp(record.address)) {
      throw new Error("Target host resolves to a restricted network address.");
    }
  }
  return parsed;
}

function extractReadableHtml(html: string): { title: string; text: string; links: Array<{ text: string; href: string }> } {
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch ? titleMatch[1].replace(/\s+/g, " ").trim() : "Untitled Page";

  const links: Array<{ text: string; href: string }> = [];
  const linkRegex = /<a\s+[^>]*href=["'](https?:\/\/[^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let match: RegExpExecArray | null;
  while ((match = linkRegex.exec(html)) !== null && links.length < 25) {
    const linkText = match[2].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    if (linkText) {
      links.push({ text: linkText.slice(0, 100), href: match[1] });
    }
  }

  const stripped = html
    .replace(/<head[\s\S]*?<\/head>/gi, " ")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
    .replace(/<svg[\s\S]*?<\/svg>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\s+/g, " ")
    .trim();

  return { title, text: stripped.slice(0, 16000), links };
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: "6mb" }));

  app.get("/api/health", (_req, res) => {
    const keyConfigured = Boolean(getApiKey() && getApiKey() !== "MY_GEMINI_API_KEY");
    res.json({
      ok: true,
      apiKeyConfigured: keyConfigured,
      liveModel: "gemini-4-live",
      textModel: "gemini-4-hydrogen",
    });
  });

  app.get("/api/voices", async (_req, res) => {
    if (!getApiKey() || getApiKey() === "MY_GEMINI_API_KEY") {
      res.json({ voices: CURATED_FALLBACK_VOICES, source: "fallback" });
      return;
    }
    try {
      const { voices = [] } = await liveAi.voices.list({
        type: ["prebuilt"],
        language_code: ["en-US", "en-GB"],
        page_size: 50,
      });
      if (voices.length > 0) {
        res.json({ voices, source: "live_api" });
        return;
      }
      res.json({ voices: CURATED_FALLBACK_VOICES, source: "fallback" });
    } catch (err) {
      console.warn("Unable to fetch Live API voices, returning curated list:", err);
      res.json({ voices: CURATED_FALLBACK_VOICES, source: "fallback" });
    }
  });

  app.post("/api/search", async (req, res) => {
    const query = typeof req.body?.query === "string" ? req.body.query.trim() : "";
    const url = typeof req.body?.url === "string" ? req.body.url.trim() : undefined;
    if (!query && !url) {
      res.status(400).json({ error: "Search query or URL is required." });
      return;
    }
    if (!getApiKey() || getApiKey() === "MY_GEMINI_API_KEY") {
      res.status(503).json({ error: "GEMINI_API_KEY is not configured in environment secrets." });
      return;
    }
    try {
      const result = await runGroundedWebSearch(query || url || "", url);
      res.json(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Google Search grounding failed.";
      res.status(500).json({ error: msg });
    }
  });

  app.post("/api/web-extract", async (req, res) => {
    const rawUrl = typeof req.body?.url === "string" ? req.body.url.trim() : "";
    if (!rawUrl) {
      res.status(400).json({ error: "URL is required." });
      return;
    }
    try {
      let currentUrl = await validatePublicHttpUrl(rawUrl);
      let response: Response | null = null;

      for (let hop = 0; hop < 5; hop++) {
        response = await fetch(currentUrl.toString(), {
          method: "GET",
          redirect: "manual",
          signal: AbortSignal.timeout(10000),
          headers: {
            "User-Agent": "Mozilla/5.0 (compatible; JARVIS-Assistant/1.0)",
            Accept: "text/html,application/xhtml+xml,application/json,text/plain,*/*",
          },
        });

        if (response.status >= 300 && response.status < 400) {
          const location = response.headers.get("location");
          if (!location) break;
          currentUrl = await validatePublicHttpUrl(new URL(location, currentUrl).toString());
          continue;
        }
        break;
      }

      if (response && response.ok) {
        const html = (await response.text()).slice(0, 2 * 1024 * 1024);
        const extracted = extractReadableHtml(html);
        if (extracted.text.length >= 60) {
          res.json({ url: currentUrl.toString(), ...extracted });
          return;
        }
      }

      // Fallback via Gemini URL Context + Search if target blocks direct fetch or uses client-side JS rendering
      if (getApiKey() && getApiKey() !== "MY_GEMINI_API_KEY") {
        const fallback = await runGroundedWebSearch(
          `Extract and summarize the full visible content and key details from ${currentUrl.toString()}`,
          currentUrl.toString()
        );
        res.json({
          url: currentUrl.toString(),
          title: currentUrl.hostname,
          text: fallback.summary,
          links: fallback.sources.map((s) => ({ text: s.title, href: s.uri })),
        });
        return;
      }

      res.status(response?.status || 502).json({
        error: `Remote server responded with HTTP ${response?.status || 502}.`,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to fetch webpage content.";
      res.status(400).json({ error: msg });
    }
  });

  app.post("/api/chat", async (req, res) => {
    const message = typeof req.body?.message === "string" ? req.body.message.trim() : "";
    const operatorName = typeof req.body?.operatorName === "string" ? req.body.operatorName : "Operator";
    const history = Array.isArray(req.body?.history) ? req.body.history : [];

    if (!message) {
      res.status(400).json({ error: "Message is required." });
      return;
    }
    if (!getApiKey() || getApiKey() === "MY_GEMINI_API_KEY") {
      res.status(503).json({ error: "GEMINI_API_KEY is not configured in environment secrets." });
      return;
    }

    try {
      const contents: Array<{ role: "user" | "model"; parts: Array<Record<string, unknown>> }> = [];
      for (const item of history.slice(-10)) {
        if (item && (item.role === "user" || item.role === "model") && typeof item.text === "string" && item.text.trim()) {
          contents.push({
            role: item.role,
            parts: [{ text: item.text }],
          });
        }
      }
      contents.push({ role: "user", parts: [{ text: message }] });

      const response = await ai.models.generateContent({
        model: "gemini-4-hydrogen",
        contents,
        config: {
          systemInstruction: buildJarvisSystemInstruction(operatorName),
          tools: [
            { googleSearch: {} },
            { urlContext: {} },
            { functionDeclarations: buildToolDeclarations(false) },
          ],
          toolConfig: {
            includeServerSideToolInvocations: true,
          },
        },
      });

      const chunks = response.candidates?.[0]?.groundingMetadata?.groundingChunks ?? [];
      const sources = chunks
        .map((c) => c.web)
        .filter((w): w is { uri?: string; title?: string } => Boolean(w?.uri))
        .map((w) => ({ title: w.title || w.uri || "Source", uri: w.uri! }))
        .slice(0, 6);

      res.json({
        text: response.text || "",
        sources,
        functionCalls: response.functionCalls || [],
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Chat generation failed.";
      res.status(500).json({ error: msg });
    }
  });

  const server = http.createServer(app);
  const wss = new WebSocketServer({ noServer: true });

  server.on("upgrade", (request, socket, head) => {
    const pathname = request.url ? new URL(request.url, "http://localhost").pathname : "";
    if (pathname === "/ws/live") {
      wss.handleUpgrade(request, socket, head, (ws) => {
        wss.emit("connection", ws, request);
      });
    }
  });

  wss.on("connection", (clientWs: WebSocket) => {
    let liveSession: Awaited<ReturnType<typeof liveAi.live.connect>> | null = null;
    let isClosing = false;

    const sendToClient = (payload: Record<string, unknown>) => {
      if (clientWs.readyState === WebSocket.OPEN) {
        clientWs.send(JSON.stringify(payload));
      }
    };

    clientWs.on("message", async (raw) => {
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(raw.toString()) as Record<string, unknown>;
      } catch {
        sendToClient({ type: "error", message: "Invalid WebSocket JSON payload." });
        return;
      }

      const type = msg.type;

      if (type === "start") {
        if (!getApiKey() || getApiKey() === "MY_GEMINI_API_KEY") {
          sendToClient({
            type: "error",
            code: "MISSING_API_KEY",
            message: "GEMINI_API_KEY is not configured. Add it in Settings > Secrets to connect to the Gemini Live API.",
          });
          return;
        }

        if (liveSession) {
          try {
            liveSession.close();
          } catch {
            // ignore close error
          }
          liveSession = null;
        }

        const configInput = (msg.config || {}) as {
          voiceName?: string;
          deepReasoning?: boolean;
          operatorName?: string;
        };

        const voiceName = typeof configInput.voiceName === "string" && configInput.voiceName ? configInput.voiceName : "Charon";
        const deepReasoning = Boolean(configInput.deepReasoning);
        const operatorName = typeof configInput.operatorName === "string" ? configInput.operatorName : "Operator";

        try {
          const liveConfig: Record<string, unknown> = {
            responseModalities: [Modality.AUDIO],
            speechConfig: {
              voiceConfig: {
                prebuiltVoiceConfig: { voiceName },
              },
            },
            inputAudioTranscription: {},
            outputAudioTranscription: {},
            tools: [{ functionDeclarations: buildToolDeclarations(deepReasoning) }],
            systemInstruction: buildJarvisSystemInstruction(operatorName),
          };

          if (deepReasoning) {
            liveConfig.thinkingConfig = {
              thinkingLevel: ThinkingLevel.MEDIUM,
            };
          }

          liveSession = await liveAi.live.connect({
            model: "gemini-4-live",
            config: liveConfig,
            callbacks: {
              onopen: () => {
                sendToClient({ type: "connected", voiceName, model: "gemini-4-live" });
              },
              onmessage: (message: LiveServerMessage) => {
                const serverContent = message.serverContent;
                if (serverContent?.inputTranscription?.text) {
                  sendToClient({
                    type: "inputTranscript",
                    text: serverContent.inputTranscription.text,
                    finished: Boolean((serverContent.inputTranscription as { finished?: boolean }).finished),
                  });
                }
                if (serverContent?.outputTranscription?.text) {
                  sendToClient({
                    type: "outputTranscript",
                    text: serverContent.outputTranscription.text,
                    finished: Boolean((serverContent.outputTranscription as { finished?: boolean }).finished),
                  });
                }
                for (const part of serverContent?.modelTurn?.parts ?? []) {
                  if (part.inlineData?.data) {
                    sendToClient({ type: "audio", data: part.inlineData.data });
                  }
                  if (part.text) {
                    sendToClient({ type: "modelText", text: part.text });
                  }
                }
                if (serverContent?.interrupted) {
                  sendToClient({ type: "interrupted" });
                }
                if (serverContent?.turnComplete) {
                  sendToClient({ type: "turnComplete" });
                }
                if (serverContent?.interactionStatus) {
                  const statusStr =
                    serverContent.interactionStatus === InteractionStatus.IN_PROGRESS ? "IN_PROGRESS" : "IDLE";
                  sendToClient({ type: "interactionStatus", status: statusStr });
                }
                if (message.toolCall?.functionCalls?.length) {
                  const calls = message.toolCall.functionCalls;
                  const serverCalls = calls.filter((fc) => fc.name === "web_lookup");
                  const clientCalls = calls.filter((fc) => fc.name !== "web_lookup");

                  for (const fc of serverCalls) {
                    const query = typeof fc.args?.query === "string" ? fc.args.query.trim() : "";
                    const url = typeof fc.args?.url === "string" ? fc.args.url.trim() : undefined;
                    void (async () => {
                      try {
                        const result = await runGroundedWebSearch(query || url || "latest news updates", url);
                        sendToClient({
                          type: "webLookup",
                          query: result.query,
                          sources: result.sources,
                        });
                        liveSession?.sendToolResponse({
                          functionResponses: [
                            {
                              id: fc.id,
                              name: fc.name || "web_lookup",
                              response: {
                                ok: true,
                                query: result.query,
                                summary: result.summary,
                                sources: result.sources,
                              },
                            },
                          ],
                        });
                      } catch (err) {
                        const errMsg = err instanceof Error ? err.message : "Live web lookup failed.";
                        liveSession?.sendToolResponse({
                          functionResponses: [
                            {
                              id: fc.id,
                              name: fc.name || "web_lookup",
                              response: { ok: false, error: errMsg },
                            },
                          ],
                        });
                      }
                    })();
                  }

                  if (clientCalls.length > 0) {
                    sendToClient({
                      type: "toolCall",
                      calls: clientCalls.map((fc) => ({
                        id: fc.id,
                        name: fc.name,
                        args: fc.args || {},
                      })),
                    });
                  }
                }
              },
              onerror: (event: unknown) => {
                const errMessage =
                  event instanceof Error
                    ? event.message
                    : typeof event === "object" && event && "message" in event
                      ? String((event as { message: unknown }).message)
                      : "Gemini Live connection error.";
                sendToClient({ type: "error", message: errMessage });
              },
              onclose: (event: unknown) => {
                if (!isClosing) {
                  const reason =
                    typeof event === "object" && event && "reason" in event
                      ? String((event as { reason: unknown }).reason)
                      : "";
                  sendToClient({ type: "disconnected", reason });
                }
              },
            },
          });
        } catch (err) {
          const message = err instanceof Error ? err.message : "Failed to initialize Gemini Live session.";
          sendToClient({ type: "error", message });
        }
        return;
      }

      if (!liveSession) return;

      if (type === "audio" && typeof msg.data === "string") {
        liveSession.sendRealtimeInput({
          audio: { data: msg.data, mimeType: "audio/pcm;rate=16000" },
        });
      } else if (type === "text" && typeof msg.text === "string") {
        liveSession.sendRealtimeInput({
          text: msg.text,
        });
      } else if (type === "contextUpdate" && typeof msg.operatorName === "string") {
        liveSession.sendContextUpdate({
          systemInstruction: buildJarvisSystemInstruction(msg.operatorName),
        });
      } else if (type === "toolResponse" && Array.isArray(msg.responses)) {
        liveSession.sendToolResponse({
          functionResponses: msg.responses.map((r: { id?: string; name?: string; response?: Record<string, unknown> }) => ({
            id: r.id,
            name: r.name || "",
            response: r.response || {},
          })),
        });
      } else if (type === "stop") {
        isClosing = true;
        try {
          liveSession.close();
        } catch {
          // ignore
        }
        liveSession = null;
        sendToClient({ type: "disconnected", reason: "Session closed by operator." });
      }
    });

    clientWs.on("close", () => {
      isClosing = true;
      if (liveSession) {
        try {
          liveSession.close();
        } catch {
          // ignore
        }
        liveSession = null;
      }
    });
  });

  if (!isProduction) {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, "dist");
    app.use(express.static(distDir));
    app.get("*", (_req, res) => {
      res.sendFile(path.join(distDir, "index.html"));
    });
  }

  server.listen(PORT, "0.0.0.0", () => {
    console.log(`J.A.R.V.I.S. core online at http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error("Failed to start server:", err);
  process.exit(1);
});

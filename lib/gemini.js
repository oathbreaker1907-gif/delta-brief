// Minimal Gemini REST client shared by the pipeline and the live API.
// Uses the REST endpoint directly (no SDK) so model names can change without code changes.

const BASE = "https://generativelanguage.googleapis.com/v1beta/models";

// Tried in order. Flash-Lite first: it has the most generous free-tier daily quota.
// Override with GEMINI_MODEL (comma-separated list allowed).
const DEFAULT_MODELS = [
  "gemini-flash-lite-latest",
  "gemini-3.5-flash-lite",
  "gemini-3.1-flash-lite",
  "gemini-2.5-flash-lite",
  "gemini-flash-latest",
];

export function modelList() {
  const env = (process.env.GEMINI_MODEL || "").trim();
  return env ? env.split(",").map((s) => s.trim()).filter(Boolean) : DEFAULT_MODELS;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...a) => console.log("[gemini]", ...a);

export function parseJson(text) {
  if (!text) throw new Error("Empty model response");
  let t = text.trim().replace(/^```(?:json)?/i, "").replace(/```$/, "").trim();
  try {
    return JSON.parse(t);
  } catch {
    const start = t.search(/[\[{]/);
    const end = Math.max(t.lastIndexOf("}"), t.lastIndexOf("]"));
    if (start >= 0 && end > start) return JSON.parse(t.slice(start, end + 1));
    throw new Error("Model did not return valid JSON");
  }
}

// Models that failed for good (retired, no free quota, daily quota used) are skipped
// for the rest of the run instead of being retried on every call.
const deadModels = new Set();

/**
 * Ask Gemini for JSON. Returns { data, model, usage }.
 * Moves to the next model on 404/400/403, on daily-quota 429s and on timeouts;
 * waits once and retries on per-minute 429s and 5xx.
 */
export async function geminiJson(prompt, { system, temperature = 0.3, maxRetries = 1, timeoutMs = 60000, search = false } = {}) {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new Error("GEMINI_API_KEY is not set");

  const body = {
    contents: [{ role: "user", parts: [{ text: prompt }] }],
    // JSON mode and the Google Search tool can't be combined on every model, so search calls parse JSON from text
    generationConfig: search ? { temperature } : { temperature, responseMimeType: "application/json" },
  };
  if (search) body.tools = [{ google_search: {} }];
  if (system) body.systemInstruction = { parts: [{ text: system }] };

  let lastErr;
  for (const model of modelList()) {
    if (deadModels.has(model)) continue;
    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), timeoutMs);
      const t0 = Date.now();
      try {
        const res = await fetch(`${BASE}/${model}:generateContent`, {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-goog-api-key": key },
          body: JSON.stringify(body),
          signal: ctrl.signal,
        });
        clearTimeout(timer);
        if (!res.ok) {
          const txt = (await res.text()).slice(0, 400).replace(/\s+/g, " ");
          lastErr = new Error(`${model}: ${res.status} ${txt}`);
          log(`${model} -> ${res.status} after ${Date.now() - t0} ms: ${txt.slice(0, 200)}`);
          const dailyOrNone = /PerDay|per day|limit: 0|quota exceeded for metric.*day/i.test(txt);
          if ([400, 403, 404].includes(res.status) || (res.status === 429 && dailyOrNone)) {
            if (search) throw Object.assign(lastErr, { searchFatal: true }); // search unavailable: caller falls back
            deadModels.add(model);
            break; // next model
          }
          if (res.status === 429 || res.status >= 500) {
            if (attempt < maxRetries) await sleep(20000); // per-minute limit: wait it out once
            continue;
          }
          break;
        }
        const json = await res.json();
        const text = json?.candidates?.[0]?.content?.parts?.map((p) => p.text || "").join("") || "";
        const u = json.usageMetadata || {};
        log(`${model} ok in ${Date.now() - t0} ms`);
        const web = (json?.candidates?.[0]?.groundingMetadata?.groundingChunks || [])
          .map((c) => c.web)
          .filter((w) => w && w.uri)
          .map((w) => ({ title: w.title || "", uri: w.uri }));
        return {
          data: parseJson(text),
          web,
          model,
          usage: { input: u.promptTokenCount || 0, output: (u.candidatesTokenCount || 0) + (u.thoughtsTokenCount || 0) },
        };
      } catch (e) {
        clearTimeout(timer);
        if (e.searchFatal) throw e;
        lastErr = e.name === "AbortError" ? new Error(`${model}: timed out after ${timeoutMs / 1000}s`) : e;
        log(`${model} -> ${lastErr.message}`);
        if (e.name === "AbortError") break; // slow model: try the next one
      }
    }
  }
  throw lastErr || new Error("Gemini request failed");
}

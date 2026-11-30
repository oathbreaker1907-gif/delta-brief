// Minimal Gemini REST client shared by the pipeline and the live API.
// Uses the REST endpoint directly (no SDK) so model names can change without code changes.

const BASE = "https://generativelanguage.googleapis.com/v1beta/models";

// Tried in order. Override with GEMINI_MODEL (comma-separated list allowed).
const DEFAULT_MODELS = [
  "gemini-flash-latest",
  "gemini-2.5-flash",
  "gemini-flash-lite-latest",
  "gemini-2.5-flash-lite",
];

export function modelList() {
  const env = (process.env.GEMINI_MODEL || "").trim();
  return env ? env.split(",").map((s) => s.trim()).filter(Boolean) : DEFAULT_MODELS;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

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

/**
 * Ask Gemini for JSON. Returns { data, model, usage }.
 * Falls back across models on 404 (model retired) and retries on 429/5xx.
 */
export async function geminiJson(prompt, { system, temperature = 0.3, maxRetries = 3, timeoutMs = 90000 } = {}) {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new Error("GEMINI_API_KEY is not set");

  const body = {
    contents: [{ role: "user", parts: [{ text: prompt }] }],
    generationConfig: { temperature, responseMimeType: "application/json" },
  };
  if (system) body.systemInstruction = { parts: [{ text: system }] };

  let lastErr;
  for (const model of modelList()) {
    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), timeoutMs);
      try {
        const res = await fetch(`${BASE}/${model}:generateContent`, {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-goog-api-key": key },
          body: JSON.stringify(body),
          signal: ctrl.signal,
        });
        clearTimeout(timer);
        if (res.status === 404 || res.status === 400) {
          const txt = await res.text();
          lastErr = new Error(`${model}: ${res.status} ${txt.slice(0, 200)}`);
          break; // try next model
        }
        if (res.status === 429 || res.status >= 500) {
          lastErr = new Error(`${model}: ${res.status}`);
          await sleep(Math.min(60000, 8000 * 2 ** attempt));
          continue;
        }
        if (!res.ok) throw new Error(`${model}: ${res.status} ${(await res.text()).slice(0, 200)}`);
        const json = await res.json();
        const text = json?.candidates?.[0]?.content?.parts?.map((p) => p.text || "").join("") || "";
        const u = json.usageMetadata || {};
        return {
          data: parseJson(text),
          model,
          usage: { input: u.promptTokenCount || 0, output: (u.candidatesTokenCount || 0) + (u.thoughtsTokenCount || 0) },
        };
      } catch (e) {
        clearTimeout(timer);
        lastErr = e;
        if (attempt < maxRetries) await sleep(3000 * (attempt + 1));
      }
    }
  }
  throw lastErr || new Error("Gemini request failed");
}

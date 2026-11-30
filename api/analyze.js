// Vercel serverless function: POST /api/analyze
// Body: { url?: string, text?: string, headlines?: string[] }
// Runs one article through the same Gemini logic the pipeline uses.

import { geminiJson } from "../lib/gemini.js";

const MAX_CHARS = 12000;

function htmlToText(html) {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<(nav|header|footer|aside)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, " ")
    .trim();
}

async function fetchArticle(url) {
  let u;
  try {
    u = new URL(url);
  } catch {
    throw Object.assign(new Error("That link isn't a valid URL."), { status: 400 });
  }
  if (!/^https?:$/.test(u.protocol) || /^(localhost|127\.|10\.|192\.168\.|169\.254\.)/.test(u.hostname)) {
    throw Object.assign(new Error("Only public http(s) links can be analysed."), { status: 400 });
  }
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 12000);
  try {
    const res = await fetch(u, { signal: ctrl.signal, headers: { "User-Agent": "Mozilla/5.0 (SpilldBrief prototype)" } });
    if (!res.ok) throw new Error(String(res.status));
    const html = await res.text();
    const title = (html.match(/<title[^>]*>([^<]*)<\/title>/i) || [])[1] || "";
    return `${title}\n\n${htmlToText(html)}`.slice(0, MAX_CHARS);
  } catch {
    throw Object.assign(new Error("Couldn't read that page (it may be paywalled or block bots). Paste the article text instead."), { status: 422 });
  } finally {
    clearTimeout(t);
  }
}

export default async function handler(req, res) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ error: "Use POST." });
  }
  const t0 = Date.now();
  try {
    const body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : req.body || {};
    const { url = "", text = "", headlines = [] } = body;
    let article = String(text).slice(0, MAX_CHARS);
    if (!article && url) article = await fetchArticle(url);
    if (article.length < 120) return res.status(400).json({ error: "There isn't enough text to analyse. Paste at least a paragraph." });

    const heads = (Array.isArray(headlines) ? headlines : []).slice(0, 25).map((h, i) => `${i}: ${String(h).slice(0, 160)}`).join("\n");

    const system = `You are the editor of "Spilld", a decision brief for the leadership team of Media.net, a global contextual-advertising company (contextual ads, search ads via the Yahoo/Bing network, publisher monetization, programmatic ad tech).
Personas: ceo (strategy, competition, regulation), sales (advertisers, agencies, publishers, budgets), cfo (revenue risk, markets, rates, costs).
Use only the article. Never invent facts or numbers. Output JSON only.`;

    const prompt = `Analyse this article.
Return {
 "headline":"factual, <=12 words",
 "tldr":"<=30 words",
 "topic":"1-3 word tag",
 "iab":"IAB Content Taxonomy tier-1 category",
 "sentiment":"positive|negative|neutral|mixed",
 "entities":["up to 6"],
 "relevance":{"ceo":0-100,"sales":0-100,"cfo":0-100},
 "so_what":{"ceo":"<=25 words for Media.net","sales":"...","cfo":"..."},
 "ask_team":{"ceo":"one question <=20 words","sales":"...","cfo":"..."},
 "matched_index": <index of the headline below that covers the SAME event, or null>
}

TODAY'S BRIEF HEADLINES:
${heads || "(none)"}

ARTICLE:
${article}`;

    const r = await geminiJson(prompt, { system, temperature: 0.2, maxRetries: 1, timeoutMs: 45000 });
    const d = r.data || {};
    if (!Number.isInteger(d.matched_index)) d.matched_index = null;
    return res.status(200).json({ ...d, model: r.model, ms: Date.now() - t0 });
  } catch (e) {
    const status = e.status || (/GEMINI_API_KEY/.test(e.message) ? 500 : /429/.test(e.message) ? 429 : 502);
    const msg =
      status === 429
        ? "Gemini's free-tier limit was hit. Wait a minute and try again."
        : /GEMINI_API_KEY/.test(e.message)
          ? "The server has no Gemini key yet. Add GEMINI_API_KEY in the hosting settings."
          : e.status
            ? e.message
            : "Gemini didn't return a usable answer. Try again.";
    return res.status(status).json({ error: msg });
  }
}

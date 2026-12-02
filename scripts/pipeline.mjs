#!/usr/bin/env node
// Spilld pipeline: fetch 1,000+ articles -> dedupe -> cluster into stories (local, free)
// -> Gemini triage (one call) -> Gemini deep summaries on ~15 stories (a few calls)
// -> story memory vs previous runs -> data/brief-latest.json
//
// Run:  GEMINI_API_KEY=... node scripts/pipeline.mjs
// Mock: MOCK=1 node scripts/pipeline.mjs   (uses fixtures, no network, no AI)

import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { XMLParser } from "fast-xml-parser";
import { allFeedUrls } from "./feeds.mjs";
import { buildVectors, clusterArticles, topTerms, termOverlap, tokenize } from "./cluster.mjs";
import { geminiJson } from "../lib/gemini.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DATA = path.join(ROOT, "data");
const MOCK = process.env.MOCK === "1";
const WINDOW_HOURS = 36;
const PERSONAS = ["ceo", "sales", "cfo"];
// Paid-tier list price used only to illustrate cost (free tier costs nothing).
const PRICE = { in: 0.3 / 1e6, out: 2.5 / 1e6 };

const log = (...a) => console.log("[spilld]", ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const istDate = (d = new Date()) => new Date(d.getTime() + 5.5 * 3600e3).toISOString().slice(0, 10);

// Words that make a story more likely to matter to an ad-tech leadership team.
const DOMAIN = [
  "ad", "ads", "advert", "advertising", "advertiser", "advertisers", "adtech", "programmatic", "publisher", "publishers",
  "cookie", "cookies", "privacy", "sandbox", "contextual", "ctv", "streaming", "retail", "media", "dsp", "ssp",
  "antitrust", "doj", "ftc", "search", "bing", "yahoo", "google", "microsoft", "meta", "amazon", "openai", "chatgpt",
  "perplexity", "trade", "desk", "criteo", "magnite", "pubmatic", "applovin", "taboola", "outbrain", "teads",
  "brand", "safety", "fraud", "cpm", "revenue", "earnings", "marketing", "agency", "agencies", "wpp", "publicis",
  "omnicom", "dpdp", "gdpr", "dma", "regulation", "ai",
];
const DOMAIN_SET = new Set(DOMAIN);

// ---------------------------------------------------------------- fetch
const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: "@_", textNodeName: "#text" });
const txt = (v) => (v == null ? "" : typeof v === "object" ? v["#text"] ?? "" : String(v));
const stripHtml = (s) =>
  txt(s).replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&#39;|&apos;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, " ").trim();

async function fetchFeed({ url, label }) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 20000);
  try {
    const res = await fetch(url, { signal: ctrl.signal, headers: { "User-Agent": "Mozilla/5.0 (SpilldBrief prototype; RSS reader)" } });
    if (!res.ok) throw new Error(String(res.status));
    const xml = await res.text();
    const doc = parser.parse(xml);
    const items = doc?.rss?.channel?.item ?? doc?.feed?.entry ?? [];
    const arr = Array.isArray(items) ? items : [items];
    const host = new URL(url).hostname.replace("www.", "");
    return arr.map((it) => {
      let title = stripHtml(it.title);
      let outlet = txt(it.source) || "";
      if (host === "news.google.com") {
        const m = title.match(/^(.*) - ([^-]{2,60})$/);
        if (m) {
          title = m[1].trim();
          outlet = outlet || m[2].trim();
        }
      }
      const link = typeof it.link === "object" ? it.link["@_href"] || txt(it.link) : txt(it.link);
      if (/^https?:\/\//.test(outlet)) {
        try { outlet = new URL(outlet).hostname.replace(/^www\./, ""); } catch { /* keep */ }
      }
      return {
        title,
        outlet: outlet || host,
        url: link,
        published: new Date(txt(it.pubDate) || txt(it.published) || txt(it.updated) || Date.now()).toISOString(),
        snippet: host === "news.google.com" ? "" : stripHtml(it.description || it.summary || it["content:encoded"] || "").slice(0, 400),
        feed: label,
      };
    });
  } finally {
    clearTimeout(t);
  }
}

async function fetchAll() {
  const feeds = allFeedUrls();
  const out = [];
  let ok = 0;
  const queue = [...feeds];
  async function worker() {
    while (queue.length) {
      const f = queue.shift();
      try {
        const items = await fetchFeed(f);
        out.push(...items);
        ok++;
      } catch (e) {
        log("feed failed:", f.label, e.message);
      }
    }
  }
  await Promise.all(Array.from({ length: 6 }, worker));
  return { articles: out, feedsOk: ok, feedsTotal: feeds.length };
}

// ---------------------------------------------------------------- helpers
function normTitle(t) {
  return t.toLowerCase().replace(/[^a-z0-9 ]/g, "").replace(/\s+/g, " ").trim();
}
function domainHits(text) {
  return tokenize(text).filter((w) => DOMAIN_SET.has(w)).length;
}

async function readJson(p, fallback) {
  try {
    return JSON.parse(await fs.readFile(p, "utf8"));
  } catch {
    return fallback;
  }
}

// ---------------------------------------------------------------- AI steps
const TOPICS = ["Regulation", "AI & search", "Competitors", "Ad tech", "CTV & video", "Privacy", "Markets", "Macro", "Big Tech", "Other"];

const SYSTEM = `You are the editor of "Spilld", a decision brief for the leadership team of Media.net, a global contextual-advertising company (contextual ads, search ads syndicated through the Yahoo/Bing network, publisher monetization, programmatic ad tech).
Personas:
- ceo: strategy, competition, regulation, platform shifts, M&A.
- sales: advertisers, agencies, publishers, budgets, deals, client conversations.
- cfo: revenue risk, margins, markets, interest rates, FX, funding, costs.
House style, for every field you write:
- Lead with who did what: "Google cut its ad-tech take rate to 15%", not "A significant development in ad tech".
- Use the concrete detail: a name, a number, a date, a product. If the sources have no number, don't invent one.
- Plain verbs, active voice, present tense for news. No hype and no hedging.
- Never use: underscores, highlights, signals, landscape, navigate, pivotal, crucial, robust, leverage, amid, mounting, evolving, game-changer, paradigm, delve, showcase, "it remains to be seen".
- Never start a sentence with "This", "It" or "In a move".
- Media.net's lines of business are: search ads syndicated through Yahoo and Bing; contextual display ads; the publisher network it monetizes; programmatic ad tech. Name the line that is affected.
Be factual and terse. Never invent facts or numbers that are not in the sources. Output JSON only.`;

async function triage(cands) {
  const lines = cands
    .map((c) => `${c.cid} | outlets=${c.outlets} articles=${c.articles} | ${c.titles.slice(0, 3).join(" || ")}`)
    .join("\n");
  const prompt = `Score each candidate story for the brief.
Return {"items":[{"id":"<cid>","topic":"exactly one of: ${TOPICS.join(" | ")}","iab":"IAB Content Taxonomy tier-1 category name","importance":0-100,"relevance":{"ceo":0-100,"sales":0-100,"cfo":0-100},"noise":true|false,"duplicate_of":"<cid of another candidate about the SAME event, or null>"}]}
importance = general business significance. relevance = significance for that persona at Media.net.
noise = true for listicles, promos, deals/coupons, sports, celebrity, stock-tip spam, or unclear items.

Candidates:
${lines}`;
  return geminiJson(prompt, { system: SYSTEM, temperature: 0.2 });
}

const USE_SEARCH = process.env.GEMINI_SEARCH !== "0";

// "2 Dec" style dates in IST, for timelines
function shortDate(d) {
  return new Date(d).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" });
}
// Merge remembered events with the model's dated events; one line per date, oldest first.
function mergeTimeline(prev = [], next = []) {
  const MONTHS = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
  const key = (d) => { const m = String(d || "").match(/(\d{1,2})\s*([A-Za-z]{3})/); return m ? MONTHS.indexOf(m[2][0].toUpperCase() + m[2].slice(1, 3).toLowerCase()) * 40 + +m[1] : 999; };
  const byDate = new Map();
  for (const e of [...(prev || []), ...(next || [])]) {
    if (!e?.date || !e?.text) continue;
    byDate.set(e.date, { date: e.date, text: e.text, cites: e.cites || [] });
  }
  // a timeline that runs over New Year sorts Dec before Jan
  const nowM = new Date().getMonth();
  const k = (e) => { const v = key(e.date); return v > (nowM + 1) * 40 + 31 ? v - 12 * 40 : v; };
  return [...byDate.values()].sort((a, b) => k(a) - k(b)).slice(-6);
}
// Rising if more outlets carry it than on its last day, fading if fewer, otherwise steady.
function trendOf(c) {
  const hist = (c.memory?.outlets || []).filter((o) => o.date !== istDate(new Date()));
  const last = hist[hist.length - 1];
  if (!c.memory || !last) return c.outlets >= 3 ? "rising" : "new";
  if (c.outlets > last.n) return "rising";
  if (c.outlets < last.n) return "fading";
  return "steady";
}

async function deepSummaries(batch) {
  const blocks = batch
    .map((s) => {
      const hist = (s.memory?.events || []).slice(-4).map((e) => `  ${e.date}: ${e.text}`).join("\n");
      const prev = s.memory
        ? `PREVIOUSLY (tracked ${s.memory.day} day(s), last seen ${s.memory.last_seen}): ${s.memory.headline}. ${s.memory.tldr || ""}${hist ? `\nEARLIER EVENTS:\n${hist}` : ""}`
        : "PREVIOUSLY: none (new story)";
      const src = s.sources
        .map((a, i) => `[${i + 1}] ${a.outlet}${a.published ? ` (${String(a.published).slice(0, 10)})` : ""}: ${a.title}${a.snippet ? " | " + a.snippet.slice(0, 420) : ""}`)
        .join("\n");
      const more = s.arts.slice(0, 16).map((a) => `- ${a.title}`).join("\n");
      return `### id=${s.cid}\n${prev}\nNUMBERED SOURCES:\n${src}\nOTHER HEADLINES IN THIS CLUSTER:\n${more}`;
    })
    .join("\n\n");
  const prompt = `You are the editor of a morning brief for Media.net's leaders. For each story below, write the full story page a busy executive reads instead of opening eight tabs.
1. Work out what actually happened. ${USE_SEARCH ? "Use Google Search to read the latest reporting on it, so you have the facts, numbers and dates, not just headlines." : "Use the sources and headlines given."}
2. Write tight, specific copy in the house style. Every fact bullet cites the numbered sources that support it. Never invent a figure, a date or a quote.
3. Fill every field you can support from the sources. Leave a field empty ([] or null) only if the sources truly have nothing for it.

Example of the depth wanted (a different topic):
 headline: "RBI set for a second rate hike on 4 Dec; the fight is over how big"
 dek: "The RBI is widely expected to raise rates again on 4 Dec. The live debate is now 25 or 50 basis points, and that choice sets borrowing costs into 2027."
 facts: "SBI Research says 25 bp is enough and warns that a 50 bp 'jumbo' hike could trigger capital outflows." / "A Reuters poll shows 56 of 61 economists expect 25 bp now."
 why: "Borrowing costs rise again. Revisit capex timing and working-capital lines now; a 50 bp surprise would hit rate-sensitive demand first."

Return ONLY JSON: {"stories":[{
 "id":"<id>",
 "headline":"<=14 words. The news plus what is at stake or open, with a name and a number or date. Not a label.",
 "dek":"2 sentences, <=45 words: what is happening, and what it changes",
 "one_liner":"<=18 words: who did what, with the key number or date. Facts only",
 "what_happened":[{"text":"<=32 words, one concrete fact with names and numbers","cites":[numbers]}],   // 3-5 bullets, each a different fact
 "before":"<=30 words: what a reader knew before today (from PREVIOUSLY, or the background if new)",
 "new_today":"<=26 words: what is new in this edition versus PREVIOUSLY, or null if the story is new",
 "timeline":[{"date":"e.g. 7 Oct","text":"<=16 words","cites":[numbers]}],   // 2-5 dated events, oldest first, only dates you found
 "numbers":[{"value":"e.g. $2.15B, 18%, 3 Dec","label":"<=5 words"}],   // 0-4
 "sides":[{"cite":number,"claim":"<=22 words"}],   // exactly 2 if sources disagree on a fact or forecast, else []
 "perspectives":[{"stance":"for"|"against"|"nuanced","who":"person, firm or outlet","text":"<=24 words","cite":number}],   // 0-3 views or opinions in the sources
 "context":"<=50 words of background a busy reader needs",
 "watch_next":"<=22 words: the next dated event, decision or filing. Name it; don't write 'monitor' or 'watch for'",
 "terms":[{"term":"jargon word from this story","meaning":"<=18 words, plain English"}],   // 0-3
 "opinion_cites":[numbers],   // which numbered sources are opinion or analysis, not reporting
 "consensus":"consistent" | "contested",
 "consensus_note":"<=18 words; if contested, who disagrees about what",
 "entities":["up to 5"],
 "sentiment":"positive" | "negative" | "neutral" | "mixed",
 "so_what":{"ceo":"<=16 words: the consequence for Media.net in this role's terms, naming the affected line of business","sales":"... in client and revenue terms","cfo":"... in revenue, margin or cash terms"},
 "why":{"ceo":"2-3 sentences, <=60 words: the mechanism (how this reaches Media.net's revenue, partners, costs or rules), then one concrete thing to do","sales":"... for the Head of Sales","cfo":"... for the CFO"},
 "ask_team":{"ceo":"one meeting-ready question, <=18 words","sales":"...","cfo":"..."}
}]}

${blocks}`;
  if (USE_SEARCH) {
    try {
      return await geminiJson(prompt, { system: SYSTEM, temperature: 0.3, search: true, timeoutMs: 120000 });
    } catch (e) {
      log("search-grounded call failed, falling back to sources only:", e.message.slice(0, 160));
    }
  }
  return geminiJson(prompt.replace("Use Google Search to read the latest reporting on it, so you have the facts, not just headlines.", "Use the sources and headlines given."), { system: SYSTEM, temperature: 0.3 });
}

// One call writes each role's digest: the day's through-line, themes, three moves and the quick lines.
const BANNED = /\b(underscor\w*|highlight\w*|signal(s|ing)?|landscape|navigat\w*|pivotal|crucial|robust|leverag\w*|amid|mounting|evolving|game[- ]chang\w*|paradigm|delv\w*|showcas\w*|remains to be seen)\b/i;
const words = (t) => String(t || "").trim().split(/\s+/).filter(Boolean).length;

function digestInput(stories) {
  return stories
    .map((s) => {
      const nums = (s.numbers || []).map((n) => `${n.value} ${n.label}`).join("; ");
      return [
        `id=${s.id} | ${s.topic} | outlets=${s.outlet_count} | ${s.day > 1 ? `day ${s.day}` : "new today"}`,
        `  fact: ${s.one_liner}`,
        nums ? `  numbers: ${nums}` : "",
        `  relevance: ceo=${s.relevance?.ceo} sales=${s.relevance?.sales} cfo=${s.relevance?.cfo}`,
        `  so-what: ceo: ${s.so_what?.ceo} | sales: ${s.so_what?.sales} | cfo: ${s.so_what?.cfo}`,
        s.watch_next ? `  watch: ${s.watch_next}` : "",
      ].filter(Boolean).join("\n");
    })
    .join("\n");
}

async function digest(stories, feedback = "") {
  const prompt = `Today's stories for Media.net's leadership:
${digestInput(stories)}

For EACH role (ceo, sales, cfo) write the 2-minute version of today for that person. Each role gets its own picks and its own words; don't copy one role's text into another.

Rules:
- tea: the 5 stories that matter most to THIS role, best first. Rank by the role's relevance score, then by how many outlets carry it, then by new over old. Five different stories; no two about the same event.
  - "line" is the fact: who did what, with the number or date if there is one. <=18 words. No opinion.
  - "so_what" is what it means for Media.net in this role's terms, naming the line of business. <=14 words.
  Good: {"line":"Google must open its ad exchange to rivals by March, a US judge ruled.","so_what":"Opens room for our programmatic stack with publishers who wanted out of AdX."}
  Bad:  {"line":"A landmark ruling highlights the evolving ad-tech landscape.","so_what":"This could have significant implications for the industry."}
- big_picture: 2 sentences, <=45 words. Sentence 1 names the pattern and two stories that show it. Sentence 2 says what it means for Media.net and this role.
- themes: 2 or 3, covering the role's 6-7 most relevant stories. "name" 2-4 words, "take" <=16 words and says something, not a label.
- moves: 3 actions for this week. Start with a verb, name who does it or with whom, and say by when. <=16 words each. Never "monitor", "explore", "consider", "keep an eye on". Each move points at one story id.
  Good: "Brief the top 10 agencies on the AdX ruling before Friday's QBRs."
  Bad: "Monitor regulatory developments closely."
${feedback ? `\nYour last draft broke these rules; fix them:\n${feedback}\n` : ""}
Return ONLY JSON: {"ceo":{"big_picture":"...","themes":[{"name":"...","take":"...","ids":["id"]}],"moves":[{"text":"...","id":"story id"}],"tea":[{"id":"story id","line":"...","so_what":"..."}]},"sales":{...},"cfo":{...}}`;
  return geminiJson(prompt, { system: SYSTEM, temperature: 0.3 });
}

// Checks a role digest against the house rules. Returns a list of problems.
function digestProblems(d, p) {
  const out = [];
  const tea = d?.tea || [];
  if (tea.length < 5) out.push(`${p}: tea has ${tea.length} items, needs 5`);
  if (new Set(tea.map((t) => t.id)).size !== tea.length) out.push(`${p}: tea repeats a story`);
  tea.forEach((t, i) => {
    if (words(t.line) > 22) out.push(`${p}: tea ${i + 1} line is ${words(t.line)} words`);
    if (words(t.so_what) > 18) out.push(`${p}: tea ${i + 1} so_what is ${words(t.so_what)} words`);
    if (!t.so_what) out.push(`${p}: tea ${i + 1} has no so_what`);
    const bad = `${t.line} ${t.so_what}`.match(BANNED);
    if (bad) out.push(`${p}: tea ${i + 1} uses "${bad[0]}"`);
  });
  (d?.moves || []).forEach((m, i) => {
    const t = typeof m === "string" ? m : m?.text;
    if (/^(monitor|explore|consider|keep an eye)/i.test(t || "")) out.push(`${p}: move ${i + 1} starts with "${(t || "").split(" ")[0]}"`);
    if (words(t) > 18) out.push(`${p}: move ${i + 1} is ${words(t)} words`);
  });
  const bp = d?.big_picture || "";
  if (words(bp) > 55) out.push(`${p}: big_picture is ${words(bp)} words`);
  if (BANNED.test(bp)) out.push(`${p}: big_picture uses "${bp.match(BANNED)[0]}"`);
  return out;
}

// Makes a role digest safe to show: known ids only, five distinct stories, clean lines.
function polishDigest(d, p, stories) {
  const byId = new Map(stories.map((s) => [s.id, s]));
  const clean = (t, max) => (t && words(t) <= max && !BANNED.test(t) ? String(t).trim() : null);
  const seen = new Set();
  const tea = [];
  for (const t of d?.tea || []) {
    const s = byId.get(t.id);
    if (!s || seen.has(t.id)) continue;
    seen.add(t.id);
    tea.push({ id: t.id, line: clean(t.line, 24) || s.one_liner || s.tldr || s.headline, so_what: clean(t.so_what, 20) || s.so_what?.[p] || "" });
  }
  // fill up to five from the role's ranking
  const ranked = [...stories].filter((s) => !s.is_bubble_candidate).sort((a, b) => (b.relevance?.[p] ?? 0) - (a.relevance?.[p] ?? 0) || (b.outlet_count || 0) - (a.outlet_count || 0));
  for (const s of ranked) {
    if (tea.length >= 5) break;
    if (seen.has(s.id)) continue;
    seen.add(s.id);
    tea.push({ id: s.id, line: s.one_liner || s.tldr || s.headline, so_what: s.so_what?.[p] || "" });
  }
  const moves = (d?.moves || [])
    .map((m) => (typeof m === "string" ? { text: m } : m))
    .filter((m) => m?.text && !/^(monitor|explore|consider|keep an eye)/i.test(m.text))
    .slice(0, 3)
    .map((m) => ({ text: m.text.trim(), id: byId.has(m.id) ? m.id : null }));
  return {
    big_picture: d?.big_picture || "",
    themes: (d?.themes || [])
      .filter((t) => t?.name && t?.take)
      .map((t) => ({ name: t.name, take: t.take, ids: (t.ids || t.story_ids || []).map((x) => (byId.has(x) ? x : stories.find((s) => x && (s.id.endsWith(String(x)) || s.headline === x))?.id)).filter(Boolean) }))
      .slice(0, 3),
    moves: moves.map((m) => m.text),
    move_ids: moves.map((m) => m.id),
    tea: tea.slice(0, 5),
  };
}

// Mock AI so the whole pipeline can be tested offline.
function mockTriage(cands) {
  const kw = (t, words) => words.some((w) => t.toLowerCase().includes(w));
  return {
    data: {
      items: cands.map((c) => {
        const t = c.titles.join(" ");
        const ad = domainHits(t);
        const fin = kw(t, ["rate", "stock", "earnings", "revenue", "fed", "rbi", "funding", "ipo", "shares"]) ? 30 : 0;
        const sales = kw(t, ["advertiser", "agency", "budget", "publisher", "retail media", "ctv", "brand"]) ? 25 : 0;
        const base = Math.min(90, 25 + ad * 9);
        return {
          id: c.cid,
          topic: kw(t, ["antitrust", "doj", "ftc", "regulat", "dpdp", "dma"]) ? "Regulation" : kw(t, ["ai", "openai", "chatgpt", "perplexity"]) ? "AI & search" : fin ? "Markets" : kw(t, ["ctv", "stream"]) ? "CTV" : kw(t, ["cookie", "privacy"]) ? "Privacy" : "Ad tech",
          iab: "Business and Finance",
          importance: Math.min(95, 30 + c.outlets * 8),
          relevance: { ceo: base, sales: Math.min(95, base - 10 + sales), cfo: Math.min(95, base - 20 + fin * 1.5) },
          noise: false,
        };
      }),
    },
    model: "mock",
    usage: { input: 0, output: 0 },
  };
}
function mockDeep(batch) {
  return {
    data: {
      stories: batch.map((s) => ({
        id: s.cid,
        headline: s.sources[0].title,
        one_liner: s.sources[0].title,
        what_happened: s.sources.slice(0, 3).map((a, i) => ({ text: a.title, cites: [i + 1] })),
        numbers: [],
        watch_next: "Sample: the next decision to watch.",
        why: { ceo: "Sample reasoning for the CEO.", sales: "Sample reasoning for sales.", cfo: "Sample reasoning for the CFO." },
        context: "Sample data. Run the live pipeline with a Gemini key to generate real context.",
        consensus: s.sources.length > 1 ? "consistent" : "single-source",
        consensus_note: `${new Set(s.sources.map((a) => a.outlet)).size} outlets report the same core facts.`,
        new_today: s.memory ? "Sample: follow-up coverage since the previous brief." : null,
        entities: [],
        sentiment: "neutral",
        so_what: { ceo: "Sample implication for strategy.", sales: "Sample implication for client conversations.", cfo: "Sample implication for revenue risk." },
        ask_team: { ceo: "Sample question for the leadership team?", sales: "Sample question for sales?", cfo: "Sample question for finance?" },
      })),
    },
    model: "mock",
    usage: { input: 0, output: 0 },
  };
}

function mockDigest(stories) {
  const one = (p) => {
    const top = [...stories].sort((a, b) => (b.relevance?.[p] ?? 0) - (a.relevance?.[p] ?? 0));
    return {
      big_picture: "Sample edition. The live digest is written by Gemini on each run.",
      themes: [{ name: "Top stories", take: "Sample theme.", ids: top.slice(0, 6).map((s) => s.id) }],
      moves: ["Sample move one", "Sample move two", "Sample move three"],
      tea: top.slice(0, 5).map((s) => ({ id: s.id, line: s.one_liner })),
    };
  };
  return { data: { ceo: one("ceo"), sales: one("sales"), cfo: one("cfo") }, model: "mock", usage: { input: 0, output: 0 } };
}

// ---------------------------------------------------------------- main
async function main() {
  const t0 = Date.now();
  const today = istDate();

  // 1. Ingest
  let raw, feedsOk, feedsTotal;
  if (MOCK) {
    raw = await readJson(path.join(ROOT, "fixtures", "sample-articles.json"), []);
    const now = Date.now();
    raw = raw.map((a, i) => ({ ...a, published: new Date(now - (i % 30) * 3600e3).toISOString() }));
    feedsOk = feedsTotal = new Set(raw.map((a) => a.feed)).size;
  } else {
    ({ articles: raw, feedsOk, feedsTotal } = await fetchAll());
  }
  log(`fetched ${raw.length} articles from ${feedsOk}/${feedsTotal} feeds`);
  if (raw.length < 20 && !MOCK) throw new Error("Too few articles fetched; keeping previous brief.");

  // 2. Window + exact dedupe
  const cutoff = Date.now() - WINDOW_HOURS * 3600e3;
  let inWindow = raw.filter((a) => a.title && new Date(a.published).getTime() >= cutoff);
  if (inWindow.length < 50) inWindow = raw.filter((a) => a.title);
  const seen = new Set();
  const unique = [];
  for (const a of inWindow) {
    const k = normTitle(a.title);
    const u = (a.url || "").split("?")[0];
    if (seen.has(k) || (u && seen.has(u))) continue;
    seen.add(k);
    if (u) seen.add(u);
    unique.push(a);
  }
  log(`${inWindow.length} in window, ${unique.length} after exact dedupe`);

  // 3. Cluster (local, free)
  const vecs = buildVectors(unique);
  const clusters = clusterArticles(vecs).map((c, i) => {
    const arts = c.members.map((m) => unique[m]).sort((a, b) => new Date(b.published) - new Date(a.published));
    const outlets = new Set(arts.map((a) => a.outlet.toLowerCase())).size;
    const titles = arts.map((a) => a.title);
    const dh = domainHits(titles.slice(0, 5).join(" "));
    const newest = new Date(arts[0].published).getTime();
    const recency = Math.max(0, 1 - (Date.now() - newest) / (WINDOW_HOURS * 3600e3));
    return {
      cid: `c${i}`,
      arts,
      outlets,
      articles: arts.length,
      titles,
      terms: topTerms(c.centroid),
      domain: dh,
      prior: Math.log2(1 + arts.length) * 2 + outlets * 1.5 + Math.min(dh, 6) * 2 + recency * 3,
    };
  });
  const multi = clusters.filter((c) => c.outlets > 1).length;
  log(`${clusters.length} story clusters (${multi} multi-outlet)`);

  // 4. Candidate set for AI triage: biggest stories + low-coverage, on-domain ones (quiet signals)
  const byPrior = [...clusters].sort((a, b) => b.prior - a.prior);
  const top = byPrior.slice(0, 45);
  const quiet = clusters
    .filter((c) => c.outlets <= 2 && c.domain >= 3 && !top.includes(c))
    .sort((a, b) => b.domain - a.domain)
    .slice(0, 12);
  const cands = [...top, ...quiet];

  let usage = { input: 0, output: 0 };
  let modelUsed = "mock";
  const addUsage = (r) => {
    usage.input += r.usage.input;
    usage.output += r.usage.output;
    modelUsed = r.model;
  };

  // 5. Triage (1 Gemini call)
  const tri = MOCK ? mockTriage(cands) : await triage(cands);
  addUsage(tri);
  const triMap = new Map((tri.data.items || []).map((x) => [x.id, x]));
  // AI-assisted dedupe: fold candidates Gemini marks as the same event into one story
  const byCid = new Map(cands.map((c) => [c.cid, c]));
  for (const x of tri.data.items || []) {
    const target = x.duplicate_of && byCid.get(x.duplicate_of);
    const src = byCid.get(x.id);
    if (target && src && target !== src && !triMap.get(target.cid)?.duplicate_of) {
      target.arts = [...target.arts, ...src.arts];
      target.articles = target.arts.length;
      target.outlets = new Set(target.arts.map((a) => a.outlet.toLowerCase())).size;
      target.titles = [...target.titles, ...src.titles];
      x.noise = true; // drop the duplicate
    }
  }
  const scored = cands
    .map((c) => ({ ...c, ai: triMap.get(c.cid) }))
    .filter((c) => c.ai && !c.ai.noise);
  const maxOutlets = Math.max(...scored.map((c) => c.outlets), 1);
  const combined = (c, p) => 0.55 * (c.ai.relevance?.[p] ?? 0) + 0.3 * (c.ai.importance ?? 0) + 15 * (c.outlets / maxOutlets);

  // 6. Pick stories worth a deep summary: union of each persona's top 8, plus quiet + bubble picks
  const pick = new Set();
  for (const p of PERSONAS) {
    [...scored].sort((a, b) => combined(b, p) - combined(a, p)).slice(0, 8).forEach((c) => pick.add(c));
    const q = scored.filter((c) => c.outlets <= 3 && (c.ai.relevance?.[p] ?? 0) >= 55 && !pick.has(c)).sort((a, b) => b.ai.relevance[p] - a.ai.relevance[p])[0];
    if (q) pick.add(q);
  }
  const bubble = scored
    .filter((c) => !pick.has(c) && PERSONAS.every((p) => (c.ai.relevance?.[p] ?? 0) < 45))
    .sort((a, b) => b.ai.importance - a.ai.importance || b.outlets - a.outlets)[0];
  if (bubble) pick.add(bubble);
  const chosen = [...pick].slice(0, 20);

  // 7. Story memory: match against stories from previous runs
  const memory = await readJson(path.join(DATA, "stories-memory.json"), []);
  const fiveDaysAgo = istDate(new Date(Date.now() - 5 * 864e5));
  for (const c of chosen) {
    let best = null,
      bestScore = 0;
    for (const m of memory) {
      if (m.last_seen < fiveDaysAgo) continue;
      const s = termOverlap(c.terms, m.terms);
      if (s > bestScore) {
        bestScore = s;
        best = m;
      }
    }
    if (best && bestScore >= 0.4) {
      const isSameDay = best.dates.includes(today);
      c.memory = { ...best, day: best.dates.length };
      c.storyId = best.id;
      c.day = isSameDay ? best.dates.length : best.dates.length + 1;
      c.continuing = !(isSameDay && best.dates.length === 1);
    } else {
      c.storyId = `s-${today}-${c.cid}`;
      c.day = 1;
    }
    // sources: prefer distinct outlets, up to 8
    const byOutlet = new Map();
    for (const a of c.arts) if (!byOutlet.has(a.outlet)) byOutlet.set(a.outlet, a);
    c.sources = [...byOutlet.values()].slice(0, 8);
  }

  // 8. Deep summaries (batches of 4 -> ~5 Gemini calls)
  const deep = new Map();
  for (let i = 0; i < chosen.length; i += 4) {
    const batch = chosen.slice(i, i + 4);
    try {
      const r = MOCK ? mockDeep(batch) : await deepSummaries(batch);
      addUsage(r);
      (r.data.stories || []).forEach((s) => deep.set(s.id, s));
    } catch (e) {
      log("deep summary batch failed:", e.message);
    }
    if (!MOCK) await sleep(4000); // stay inside free-tier RPM
  }

  // 9. Assemble output
  const stories = chosen
    .filter((c) => deep.has(c.cid))
    .map((c) => {
      const d = deep.get(c.cid);
      return {
        id: c.storyId,
        headline: d.headline,
        one_liner: d.one_liner || d.tldr,
        tldr: d.one_liner || d.tldr,
        dek: d.dek || null,
        what_happened: (d.what_happened || d.bullets || []).filter((x) => x?.text).slice(0, 5),
        bullets: (d.what_happened || d.bullets || []).filter((x) => x?.text).slice(0, 5),
        numbers: (d.numbers || []).filter((n) => n && n.value).slice(0, 4),
        context: d.context,
        before: d.before || c.memory?.tldr || null,
        watch_next: /^(monitor|watch for)/i.test(d.watch_next || "") ? null : d.watch_next || null,
        timeline: mergeTimeline(c.memory?.events, d.timeline),
        sides: Array.isArray(d.sides) && d.sides.length === 2 && d.sides.every((x) => x?.claim) ? d.sides : [],
        perspectives: (d.perspectives || []).filter((x) => x?.text).slice(0, 3),
        terms: (d.terms || []).filter((x) => x?.term && x?.meaning).slice(0, 3),
        opinion_cites: d.opinion_cites || [],
        trend: trendOf(c),
        why: d.why || null,
        topic: TOPICS.includes(c.ai.topic) ? c.ai.topic : "Other",
        iab: c.ai.iab,
        importance: c.ai.importance,
        relevance: c.ai.relevance,
        novelty: c.day === 1 ? 100 : c.memory && c.day > c.memory.day ? 65 : 40,
        day: c.day,
        new_today: c.day > 1 ? d.new_today || null : null,
        consensus: c.outlets <= 1 ? "single-source" : d.consensus === "contested" ? "contested" : "consistent",
        consensus_note: d.consensus_note,
        entities: d.entities || [],
        sentiment: d.sentiment,
        so_what: d.so_what,
        ask_team: d.ask_team,
        outlet_count: c.outlets,
        article_count: c.articles,
        sources: c.sources.map((a) => ({ outlet: a.outlet, title: a.title, url: a.url, published: a.published })),
        is_bubble_candidate: c === bubble,
      };
    });

  if (!stories.length) throw new Error("No stories produced; keeping previous brief.");

  // 9b. Role digests for "The tea" mode
  let digests = null;
  let digestCalls = 1;
  try {
    let r = MOCK ? mockDigest(stories) : await digest(stories);
    addUsage(r);
    let problems = PERSONAS.flatMap((p) => digestProblems(r.data?.[p], p));
    if (problems.length > 2 && !MOCK) {
      log(`digest: ${problems.length} rule breaks, asking for one rewrite`);
      try {
        digestCalls++;
        const r2 = await digest(stories, problems.slice(0, 12).map((x) => `- ${x}`).join("\n"));
        addUsage(r2);
        const p2 = PERSONAS.flatMap((p) => digestProblems(r2.data?.[p], p));
        if (p2.length < problems.length) { r = r2; problems = p2; }
      } catch (e) {
        log("digest rewrite failed:", e.message);
      }
    }
    log(`digest: ${problems.length} rule breaks left, fixed in code`);
    digests = {};
    for (const p of PERSONAS) if (r.data?.[p]) digests[p] = polishDigest(r.data[p], p, stories);
  } catch (e) {
    log("digest failed:", e.message);
  }

  const naiveIn = inWindow.length * 900,
    naiveOut = inWindow.length * 150;
  const brief = {
    generated_at: new Date().toISOString(),
    edition_date: today,
    sample: MOCK,
    model: modelUsed,
    refresh_hours: 6,
    funnel: {
      feeds_ok: feedsOk,
      feeds_total: feedsTotal,
      fetched: raw.length,
      in_window: inWindow.length,
      unique: unique.length,
      clusters: clusters.length,
      multi_outlet_clusters: multi,
      triaged: cands.length,
      summarized: stories.length,
      outlets: new Set(unique.map((a) => a.outlet.toLowerCase())).size,
    },
    cost: {
      gemini_calls: 2 + Math.ceil(chosen.length / 4) + digestCalls - 1,
      naive_calls: inWindow.length,
      actual_tokens: usage.input + usage.output,
      naive_tokens: naiveIn + naiveOut,
      actual_usd: +(usage.input * PRICE.in + usage.output * PRICE.out).toFixed(4),
      naive_usd: +(naiveIn * PRICE.in + naiveOut * PRICE.out).toFixed(4),
      price_note: "Illustrative at Gemini Flash paid-tier list price; this prototype runs on the free tier.",
    },
    runtime_seconds: Math.round((Date.now() - t0) / 1000),
    grounded: USE_SEARCH && !MOCK,
    digests,
    stories,
  };

  // 10. Persist: latest brief, daily archive, story memory (14-day rolling)
  await fs.mkdir(path.join(DATA, "archive"), { recursive: true });
  await fs.writeFile(path.join(DATA, "brief-latest.json"), JSON.stringify(brief, null, 1));
  if (!MOCK) await fs.writeFile(path.join(DATA, "archive", `${today}.json`), JSON.stringify(brief));
  const memMap = new Map(memory.map((m) => [m.id, m]));
  for (const c of chosen) {
    const d = deep.get(c.cid);
    if (!d) continue;
    const prev = memMap.get(c.storyId);
    memMap.set(c.storyId, {
      id: c.storyId,
      headline: d.headline,
      tldr: d.one_liner || d.tldr,
      terms: c.terms,
      events: mergeTimeline(prev?.events, [{ date: shortDate(new Date()), text: (c.day > 1 && d.new_today) || d.one_liner || d.headline }]).slice(-8),
      outlets: [...(prev?.outlets || []).filter((o) => o.date !== today), { date: today, n: c.outlets }].slice(-7),
      dates: [...new Set([...(prev?.dates || []), today])],
      first_seen: prev?.first_seen || today,
      last_seen: today,
    });
  }
  const cutoffMem = istDate(new Date(Date.now() - 14 * 864e5));
  const memOut = [...memMap.values()].filter((m) => m.last_seen >= cutoffMem);
  if (!MOCK) await fs.writeFile(path.join(DATA, "stories-memory.json"), JSON.stringify(memOut, null, 1));

  // prune archive older than 10 days
  for (const f of await fs.readdir(path.join(DATA, "archive"))) {
    if (f.slice(0, 10) < istDate(new Date(Date.now() - 10 * 864e5))) await fs.unlink(path.join(DATA, "archive", f));
  }
  log(`done: ${stories.length} stories, ${brief.cost.gemini_calls} Gemini calls, ${brief.runtime_seconds}s`);
}

main().catch((e) => {
  console.error("[spilld] FAILED:", e.message);
  process.exit(1);
});

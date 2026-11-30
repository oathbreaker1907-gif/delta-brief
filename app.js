// Delta front end. No framework, no build step.

const PERSONA_NOTES = {
  ceo: "Ranked for strategy, competition, regulation and platform shifts.",
  sales: "Ranked for advertisers, agencies, publishers and budgets.",
  cfo: "Ranked for revenue risk, markets, rates and costs.",
};
const PERSONA_LABEL = { ceo: "CEO", sales: "Head of Sales", cfo: "CFO" };
const BUDGET = { 2: 3, 5: 5, 15: 7 }; // minutes -> stories in the main brief

const store = {
  get(k, d) {
    try { const v = localStorage.getItem("delta." + k); return v == null ? d : JSON.parse(v); } catch { return d; }
  },
  set(k, v) {
    try { localStorage.setItem("delta." + k, JSON.stringify(v)); } catch { /* storage unavailable */ }
  },
};

const state = {
  brief: null,
  persona: store.get("persona", "ceo"),
  minutes: store.get("minutes", 5),
  weights: store.get("weights", {}), // topic -> multiplier
  hidden: new Set(store.get("hidden", [])), // story ids dismissed this edition
  expanded: new Set(), // story ids opened to full depth
};

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const fmt = (n) => Number(n || 0).toLocaleString("en-US");
const plural = (n, w) => `${fmt(n)} ${w}${Number(n) === 1 ? "" : "s"}`;

function toast(msg) {
  const t = $("#toast");
  t.textContent = msg;
  t.classList.add("show");
  clearTimeout(toast._t);
  toast._t = setTimeout(() => t.classList.remove("show"), 2200);
}

function timeAgo(iso) {
  const m = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (m < 1) return "just now";
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  return h < 24 ? `${h} h ago` : `${Math.round(h / 24)} d ago`;
}

// ---------------------------------------------------------------- ranking
function score(s, p) {
  const w = state.weights[s.topic] ?? 1;
  const rel = s.relevance?.[p] ?? 0;
  return (0.55 * rel + 0.3 * (s.importance ?? 0) + 0.15 * (s.novelty ?? 50)) * w;
}

function arrange() {
  const p = state.persona;
  const all = state.brief.stories.filter((s) => !state.hidden.has(s.id));
  const ranked = [...all].sort((a, b) => score(b, p) - score(a, p));
  const n = BUDGET[state.minutes];
  // keep the bubble pick out of the main list
  const main = ranked.filter((s) => !s.is_bubble_candidate).slice(0, n);
  const rest = ranked.filter((s) => !main.includes(s));
  const quiet = rest
    .filter((s) => s.outlet_count <= 3 && (s.relevance?.[p] ?? 0) >= 55 && !s.is_bubble_candidate)
    .sort((a, b) => b.relevance[p] - a.relevance[p])[0];
  const bubble =
    rest.find((s) => s.is_bubble_candidate) ||
    rest.filter((s) => s !== quiet && (s.relevance?.[p] ?? 0) < 45).sort((a, b) => b.importance - a.importance)[0];
  return { main, quiet, bubble };
}

// ---------------------------------------------------------------- render
function consensusHtml(s) {
  const n = Math.min(s.outlet_count || 1, 12);
  const bars = Array.from({ length: 12 }, (_, i) => `<i class="${i < n ? "on" : ""}"></i>`).join("");
  const label =
    s.consensus === "contested" ? "Contested" : s.consensus === "single-source" ? "Single source" : "Consistent";
  return `<span class="consensus ${esc(s.consensus || "consistent")}">
      <span class="meter" aria-hidden="true">${bars}</span>
      <span class="clabel">${label}</span>
      <span class="cnote">${plural(s.outlet_count, "outlet")}, ${plural(s.article_count, "article")}${s.consensus_note ? ". " + esc(s.consensus_note) : ""}</span>
    </span>`;
}

function storyHtml(s, rank, depthOverride) {
  const p = state.persona;
  const full = state.expanded.has(s.id);
  const depth = full ? 15 : depthOverride ?? state.minutes;
  const day =
    s.day > 1
      ? `<span class="day cont" title="This story has run for ${s.day} days">Day ${s.day}</span>`
      : `<span class="day new">New</span>`;
  const cites = (arr) =>
    (arr || [])
      .filter((n) => s.sources?.[n - 1])
      .map((n) => `<a class="cite" href="${esc(s.sources[n - 1].url)}" target="_blank" rel="noopener" title="${esc(s.sources[n - 1].outlet)}: ${esc(s.sources[n - 1].title)}">[${n}]</a>`)
      .join("");

  let body = "";
  if (depth >= 5) body += `<p class="tldr">${esc(s.tldr)}</p>`;
  if (s.new_today && depth >= 2) body += `<p class="new-today"><strong>New today:</strong> <mark>${esc(s.new_today)}</mark></p>`;
  body += `<p class="sowhat"><span class="lbl">So what for the ${PERSONA_LABEL[p]}:</span>${esc(s.so_what?.[p])}</p>`;
  if (depth >= 5 && s.bullets?.length)
    body += `<ul class="bullets">${s.bullets.map((b) => `<li>${esc(b.text)}${cites(b.cites)}</li>`).join("")}</ul>`;
  if (depth >= 15) {
    if (s.context) body += `<p class="context">${esc(s.context)}</p>`;
    if (s.ask_team?.[p]) body += `<p class="ask"><span class="lbl">Ask your team:</span> ${esc(s.ask_team[p])}</p>`;
    if (s.sources?.length)
      body += `<ol class="sources">${s.sources
        .map((a) => `<li><a href="${esc(a.url)}" target="_blank" rel="noopener">${esc(a.title)}</a>, ${esc(a.outlet)}</li>`)
        .join("")}</ol>`;
  }

  const topicLine = [s.topic, s.entities?.slice(0, 3).join(", ")].filter(Boolean).map(esc).join(". ");

  return `<li class="story" data-id="${esc(s.id)}">
    <div class="gutter"><span class="rank">${rank ?? ""}</span>${day}</div>
    <article>
      <h3>${esc(s.headline)}</h3>
      <p class="topic">${topicLine}</p>
      ${body}
      <div class="meta-row">${consensusHtml(s)}</div>
      <div class="actions">
        ${full || depth >= 15 ? "" : `<button data-act="deeper">Dig deeper</button>`}
        <button data-act="hide">Not relevant</button>
        <button data-act="share">Copy for my team</button>
      </div>
    </article>
  </li>`;
}

function renderEdition() {
  const b = state.brief;
  const next = new Date(new Date(b.generated_at).getTime() + (b.refresh_hours || 6) * 3600e3);
  const nextIn = Math.max(0, Math.round((next - Date.now()) / 60000));
  const nextTxt = nextIn > 0 ? `next refresh in ${nextIn >= 60 ? Math.round(nextIn / 60) + " h" : nextIn + " min"}` : "refresh due";
  const d = new Date(b.generated_at).toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long" });
  $("#edition").innerHTML = `<strong>${d}</strong><br>Updated ${timeAgo(b.generated_at)}, ${nextTxt}`;
  $("#sampleBanner").hidden = !b.sample;
}

function renderFunnel() {
  const f = state.brief.funnel;
  const c = state.brief.cost;
  const steps = [
    [f.fetched, `articles fetched from ${f.feeds_ok} feeds`],
    [f.in_window, "published in the last 36 hours"],
    [f.unique, `unique articles from ${fmt(f.outlets)} outlets`],
    [f.clusters, "stories after clustering"],
    [f.triaged, "stories scored by Gemini"],
    [BUDGET[state.minutes], "in your brief"],
  ];
  const max = Math.log10(Math.max(f.fetched, 10));
  $("#funnel").innerHTML = steps
    .map(([n, label]) => {
      const w = Math.max(4, (Math.log10(Math.max(n, 1)) / max) * 100);
      return `<li><div class="bar" style="width:${w}%"></div><b>${fmt(n)}</b>${esc(label)}</li>`;
    })
    .join("");
  const saved = c.naive_calls ? +((1 - c.gemini_calls / c.naive_calls) * 100).toFixed(1) : 0;
  $("#cost").innerHTML = `Clustering runs locally for free, so Gemini only sees stories, not articles: <b>${fmt(c.gemini_calls)}</b> Gemini calls instead of <b>${fmt(c.naive_calls)}</b> (${saved}% fewer). At paid rates that is about <b>$${c.actual_usd}</b> per run instead of <b>$${c.naive_usd}</b>.`;
}

function renderTuning() {
  const entries = Object.entries(state.weights).filter(([, w]) => w !== 1);
  $("#tuningBlock").hidden = entries.length === 0 && state.hidden.size === 0;
  $("#tuning").innerHTML =
    entries.map(([t, w]) => `<li>${esc(t)} ${w > 1 ? "more" : "less"}</li>`).join("") +
    (state.hidden.size ? `<li>${state.hidden.size} hidden</li>` : "");
}

function render({ animate = false } = {}) {
  const { main, quiet, bubble } = arrange();
  const list = $("#stories");
  list.innerHTML = main.map((s, i) => storyHtml(s, i + 1)).join("");
  if (animate) {
    list.classList.remove("reflow");
    void list.offsetWidth;
    list.classList.add("reflow");
  }
  $("#quietBlock").hidden = !quiet || state.minutes < 5;
  $("#quiet").innerHTML = quiet ? `<ol class="stories">${storyHtml(quiet, null, 5)}</ol>` : "";
  $("#bubbleBlock").hidden = !bubble || state.minutes < 5;
  $("#bubble").innerHTML = bubble ? `<ol class="stories">${storyHtml(bubble, null, 2)}</ol>` : "";

  const continuing = main.filter((s) => s.day > 1).length;
  const words = main.length;
  $("#budgetSummary").textContent =
    `${words} ${words === 1 ? "story" : "stories"} ranked for the ${PERSONA_LABEL[state.persona]}` +
    (continuing ? `, ${continuing} continuing from earlier days, so you only read what is new.` : ".");
  $("#personaNote").textContent = PERSONA_NOTES[state.persona];
  document.querySelectorAll("#persona button").forEach((b) => b.setAttribute("aria-checked", String(b.dataset.p === state.persona)));
  document.querySelectorAll("#budget button").forEach((b) => b.setAttribute("aria-checked", String(Number(b.dataset.m) === state.minutes)));
  renderFunnel();
  renderTuning();
}

// ---------------------------------------------------------------- interactions
function findStory(id) {
  return state.brief.stories.find((s) => s.id === id);
}

function bumpTopic(topic, factor) {
  if (!topic) return;
  const w = (state.weights[topic] ?? 1) * factor;
  state.weights[topic] = Math.min(2, Math.max(0.4, +w.toFixed(2)));
  store.set("weights", state.weights);
}

document.addEventListener("click", async (e) => {
  const btn = e.target.closest("[data-act]");
  if (!btn) return;
  const id = btn.closest(".story")?.dataset.id;
  const s = findStory(id);
  if (!s) return;
  const act = btn.dataset.act;
  if (act === "deeper") {
    state.expanded.add(id);
    bumpTopic(s.topic, 1.15);
    render();
    toast(`Opened in full. You'll see more ${s.topic} stories.`);
  } else if (act === "hide") {
    state.hidden.add(id);
    store.set("hidden", [...state.hidden]);
    bumpTopic(s.topic, 0.8);
    render({ animate: true });
    toast(`Hidden. You'll see fewer ${s.topic} stories.`);
  } else if (act === "share") {
    const p = state.persona;
    const text = `${s.headline}\n${s.tldr}\n${s.new_today ? "New today: " + s.new_today + "\n" : ""}So what: ${s.so_what?.[p]}\nQuestion: ${s.ask_team?.[p]}\nSource: ${s.sources?.[0]?.url || ""}`;
    try {
      await navigator.clipboard.writeText(text);
      toast("Copied. Paste it into Slack or email.");
    } catch {
      toast("Copy isn't available in this browser.");
    }
  }
});

$("#persona").addEventListener("click", (e) => {
  const b = e.target.closest("button[data-p]");
  if (!b || b.dataset.p === state.persona) return;
  state.persona = b.dataset.p;
  store.set("persona", state.persona);
  render({ animate: true });
});
$("#budget").addEventListener("click", (e) => {
  const b = e.target.closest("button[data-m]");
  if (!b) return;
  state.minutes = Number(b.dataset.m);
  state.expanded.clear();
  store.set("minutes", state.minutes);
  render({ animate: true });
});
// arrow keys inside radio groups
for (const sel of ["#persona", "#budget"]) {
  $(sel).addEventListener("keydown", (e) => {
    if (!["ArrowRight", "ArrowLeft", "ArrowDown", "ArrowUp"].includes(e.key)) return;
    const btns = [...$(sel).querySelectorAll("button")];
    const i = btns.indexOf(document.activeElement);
    const n = btns[(i + (e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : -1) + btns.length) % btns.length];
    n.focus();
    n.click();
    e.preventDefault();
  });
}
$("#resetTuning").addEventListener("click", () => {
  state.weights = {};
  state.hidden.clear();
  store.set("weights", {});
  store.set("hidden", []);
  render({ animate: true });
  toast("Tuning reset.");
});

// ---------------------------------------------------------------- listen mode
const synth = window.speechSynthesis;
let speaking = false;
function stopListening() {
  speaking = false;
  synth?.cancel();
  $("#listenBtn").setAttribute("aria-pressed", "false");
  $("#listenBtn span").textContent = "Listen to brief";
  document.querySelectorAll(".story.reading").forEach((el) => el.classList.remove("reading"));
}
$("#listenBtn").addEventListener("click", () => {
  if (!synth) return toast("Your browser doesn't support read-aloud.");
  if (speaking) return stopListening();
  const { main } = arrange();
  const p = state.persona;
  speaking = true;
  $("#listenBtn").setAttribute("aria-pressed", "true");
  $("#listenBtn span").textContent = "Stop";
  const voice = synth.getVoices().find((v) => /en-(IN|GB|US)/.test(v.lang));
  const intro = new SpeechSynthesisUtterance(`Your ${state.minutes} minute brief, for the ${PERSONA_LABEL[p]}. ${main.length} stories.`);
  if (voice) intro.voice = voice;
  synth.speak(intro);
  main.forEach((s, i) => {
    const parts = [`Story ${i + 1}. ${s.headline}.`];
    if (s.new_today) parts.push(`New today: ${s.new_today}`);
    if (state.minutes >= 5) parts.push(s.tldr);
    parts.push(`So what: ${s.so_what?.[p] || ""}`);
    const u = new SpeechSynthesisUtterance(parts.join(" "));
    if (voice) u.voice = voice;
    u.rate = 1.05;
    u.onstart = () => {
      document.querySelectorAll(".story.reading").forEach((el) => el.classList.remove("reading"));
      document.querySelector(`#stories .story[data-id="${CSS.escape(s.id)}"]`)?.classList.add("reading");
    };
    if (i === main.length - 1) u.onend = stopListening;
    synth.speak(u);
  });
});

// ---------------------------------------------------------------- live lab
$("#labForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const url = $("#labUrl").value.trim();
  const text = $("#labText").value.trim();
  const out = $("#labOut");
  if (!url && !text) {
    out.innerHTML = `<p class="err">Add an article link or paste some text, then try again.</p>`;
    return;
  }
  const btn = $("#labBtn");
  btn.disabled = true;
  btn.innerHTML = `<span class="spinner" aria-hidden="true"></span>Analysing`;
  out.innerHTML = "";
  try {
    const res = await fetch("/api/analyze", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url, text, headlines: state.brief.stories.map((s) => s.headline) }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `The analysis service returned ${res.status}.`);
    const p = state.persona;
    const match = Number.isInteger(data.matched_index) && state.brief.stories[data.matched_index];
    const sc = (k) => `<div class="score">${PERSONA_LABEL[k]}<b>${data.relevance?.[k] ?? "–"}</b><div class="track"><div class="fill" style="width:${data.relevance?.[k] ?? 0}%"></div></div></div>`;
    out.innerHTML = `<div class="lab-card">
      <h3>${esc(data.headline)}</h3>
      <p class="topic">${esc(data.topic)}. ${esc(data.iab)}. Sentiment: ${esc(data.sentiment)}</p>
      <p class="tldr">${esc(data.tldr)}</p>
      ${match ? `<p class="match">Same story as <strong>${esc(match.headline)}</strong> in today's brief, so Delta would fold it in as another source rather than add a new item.</p>` : `<p class="match">Not in today's brief. Delta would treat this as a new story.</p>`}
      <div class="scores">${sc("ceo")}${sc("sales")}${sc("cfo")}</div>
      <p class="sowhat"><span class="lbl">So what for the ${PERSONA_LABEL[p]}:</span>${esc(data.so_what?.[p])}</p>
      <p class="ask"><span class="lbl">Ask your team:</span> ${esc(data.ask_team?.[p])}</p>
      ${data.entities?.length ? `<p class="topic">Mentions: ${data.entities.map(esc).join(", ")}</p>` : ""}
      <p class="topic">Analysed by ${esc(data.model)} in ${esc(data.ms)} ms</p>
    </div>`;
  } catch (err) {
    out.innerHTML = `<p class="err">${esc(err.message)}</p>`;
  } finally {
    btn.disabled = false;
    btn.textContent = "Analyse with Gemini";
  }
});

// ---------------------------------------------------------------- boot
async function boot() {
  let brief;
  try {
    const res = await fetch(`/data/brief-latest.json?t=${Date.now()}`, { cache: "no-store" });
    brief = await res.json();
  } catch {
    const res = await fetch("/data/sample-brief.json");
    brief = await res.json();
  }
  // dismissed stories only apply to the edition they were dismissed in
  if (store.get("edition", null) !== brief.generated_at) {
    state.hidden.clear();
    store.set("hidden", []);
    store.set("edition", brief.generated_at);
  }
  state.brief = brief;
  if (!BUDGET[state.minutes]) state.minutes = 5;
  renderEdition();
  render({ animate: true });
  setInterval(renderEdition, 60000);
}
boot();

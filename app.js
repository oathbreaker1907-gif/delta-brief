// Delta front end. Plain modules, no build step.

// ---------------------------------------------------------------- config
const PERSONAS = {
  ceo: {
    role: "CEO",
    title: "Chief Executive Officer",
    icon: "i-compass",
    owns: "Owns strategy, partnerships and the company's big bets. Thinks about competitors, platform shifts and regulators.",
    watch: ["Regulation", "AI & search", "Competitors", "Big Tech"],
  },
  sales: {
    role: "Head of Sales",
    title: "Head of Sales",
    icon: "i-target",
    owns: "Owns advertiser, agency and publisher revenue. Needs talking points for this week's client calls.",
    watch: ["Ad tech", "CTV & video", "AI & search", "Privacy"],
  },
  cfo: {
    role: "CFO",
    title: "Chief Financial Officer",
    icon: "i-trend",
    owns: "Owns forecasts, margins and cash. Watches rates, currency and anything that moves ad budgets.",
    watch: ["Markets", "Macro", "Regulation", "Competitors"],
  },
};
const PERSONA_COLOR = { ceo: "var(--cobalt)", sales: "var(--teal)", cfo: "var(--amber)" };
const BUDGET = { 2: 3, 5: 5, 15: 7 }; // minutes -> stories

// ---------------------------------------------------------------- utils
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const fmt = (n) => Number(n || 0).toLocaleString("en-US");
const plural = (n, w) => `${fmt(n)} ${w}${Number(n) === 1 ? "" : "s"}`;
const outletName = (o) => { try { return /^https?:/.test(o) ? new URL(o).hostname.replace(/^www\./, "") : o; } catch { return o; } };
const usd = (n) => "$" + (Number(n) < 0.01 ? Number(n).toFixed(3) : Number(n).toFixed(2));
const icon = (id, cls = "i") => `<svg class="${cls}" aria-hidden="true"><use href="#${id}"/></svg>`;
const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const store = {
  get(k, d) { try { const v = localStorage.getItem("delta." + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem("delta." + k, JSON.stringify(v)); } catch { /* storage off */ } },
};

function timeAgo(iso) {
  const m = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (m < 1) return "just now";
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  return h < 24 ? `${h} h ago` : `${Math.round(h / 24)} d ago`;
}

function toast(html, ms = 2600) {
  const t = $("#toast");
  t.innerHTML = html;
  t.classList.add("show");
  clearTimeout(toast._t);
  toast._t = setTimeout(() => t.classList.remove("show"), ms);
}

function countUp(el, to, ms = 700) {
  const from = Number(el.dataset.v || 0);
  el.dataset.v = to;
  if (reduced || from === to) { el.textContent = fmt(to); return; }
  const t0 = performance.now();
  const step = (t) => {
    const p = Math.min(1, (t - t0) / ms);
    const e = 1 - Math.pow(1 - p, 3);
    el.textContent = fmt(Math.round(from + (to - from) * e));
    if (p < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

// ---------------------------------------------------------------- state
const state = {
  brief: null,
  persona: store.get("persona", null),
  minutes: store.get("minutes", 5),
  weights: store.get("weights", {}),
  hidden: new Set(store.get("hidden", [])),
  open: new Set(),
};
if (!BUDGET[state.minutes]) state.minutes = 5;

// ---------------------------------------------------------------- ranking
function score(s, p) {
  const w = state.weights[s.topic] ?? 1;
  return (0.55 * (s.relevance?.[p] ?? 0) + 0.3 * (s.importance ?? 0) + 0.15 * (s.novelty ?? 50)) * w;
}
function arrange() {
  const p = state.persona || "ceo";
  const all = state.brief.stories.filter((s) => !state.hidden.has(s.id));
  const ranked = [...all].sort((a, b) => score(b, p) - score(a, p));
  const main = ranked.filter((s) => !s.is_bubble_candidate).slice(0, BUDGET[state.minutes]);
  const rest = ranked.filter((s) => !main.includes(s));
  const quiet = rest
    .filter((s) => !s.is_bubble_candidate && s.outlet_count <= 3 && (s.relevance?.[p] ?? 0) >= 55)
    .sort((a, b) => b.relevance[p] - a.relevance[p])[0];
  const bubble =
    rest.find((s) => s.is_bubble_candidate) ||
    rest.filter((s) => s !== quiet && (s.relevance?.[p] ?? 0) < 45).sort((a, b) => b.importance - a.importance)[0];
  return { main, quiet, bubble };
}

// ---------------------------------------------------------------- pieces
function consHtml(s) {
  const n = Math.min(s.outlet_count || 1, 8);
  const bars = Array.from({ length: 8 }, (_, i) => `<i class="${i < n ? "on" : ""}"></i>`).join("");
  const k = s.outlet_count <= 1 ? "single-source" : s.consensus === "contested" ? "contested" : "consistent";
  const label = k === "contested" ? `Contested across ${s.outlet_count} outlets` : k === "single-source" ? "1 outlet so far" : `${s.outlet_count} outlets agree`;
  const title = s.consensus_note ? ` title="${esc(s.consensus_note)}"` : "";
  return `<span class="cons ${k}"${title}><span class="meter" aria-hidden="true">${bars}</span><span class="cl">${label}</span></span>`;
}
function dayTag(s) {
  return s.day > 1 ? `<span class="tag day">Day ${s.day}</span>` : `<span class="tag new">New</span>`;
}
function metaHtml(s) {
  return `<div class="card-meta">${dayTag(s)}<span class="tag">${esc(s.topic)}</span>${consHtml(s)}</div>`;
}

function cardHtml(s, i) {
  const p = state.persona || "ceo";
  const depth = state.minutes;
  const open = depth >= 15 || state.open.has(s.id);
  const did = `d-${i}`;
  const cites = (arr) =>
    (arr || [])
      .filter((n) => s.sources?.[n - 1])
      .map((n) => `<a class="cite" href="${esc(s.sources[n - 1].url)}" target="_blank" rel="noopener" title="${esc(outletName(s.sources[n - 1].outlet))}">[${n}]</a>`)
      .join("");

  let top = `<p class="sowhat"><b>So what:</b> ${esc(s.so_what?.[p])}</p>`;
  if (depth >= 5 && s.new_today) top += `<p class="newtoday"><b>New today:</b> <mark>${esc(s.new_today)}</mark></p>`;
  if (depth >= 5) top += `<p class="tldr">${esc(s.tldr)}</p>`;

  let detail = "";
  if (depth < 5 && s.new_today) detail += `<p class="newtoday" style="margin:0 0 12px"><b>New today:</b> <mark>${esc(s.new_today)}</mark></p>`;
  if (depth < 5) detail += `<p class="context" style="color:var(--ink-2)">${esc(s.tldr)}</p>`;
  if (s.bullets?.length) detail += `<ul class="bullets">${s.bullets.map((b) => `<li>${esc(b.text)}${cites(b.cites)}</li>`).join("")}</ul>`;
  if (s.context) detail += `<p class="context">${esc(s.context)}</p>`;
  if (s.ask_team?.[p])
    detail += `<div class="ask"><p><span class="k">Ask your team</span>${esc(s.ask_team[p])}</p><button class="mini" type="button" data-act="copy-q" aria-label="Copy question">${icon("i-copy")}</button></div>`;
  if (s.sources?.length)
    detail += `<ul class="sources">${s.sources
      .map((a, k) => `<li><a href="${esc(a.url)}" target="_blank" rel="noopener"><span class="n">${k + 1}</span><span>${esc(outletName(a.outlet))}</span>${icon("i-arrow")}</a></li>`)
      .join("")}</ul>`;
  detail += `<div class="actions">
      <button class="btn sm" type="button" data-act="more">${icon("i-up")}More like this</button>
      <button class="btn sm" type="button" data-act="hide">${icon("i-hide")}Not relevant</button>
      <button class="btn sm" type="button" data-act="share">${icon("i-copy")}Copy for my team</button>
    </div>`;

  return `<li class="card${open ? " open" : ""}" data-id="${esc(s.id)}" style="--i:${i};--pc:${PERSONA_COLOR[p]}">
    <div class="card-main">
      <span class="rank">${String(i + 1).padStart(2, "0")}</span>
      <h3><button class="toggle" type="button" aria-expanded="${open}" aria-controls="${did}">${esc(s.headline)}</button></h3>
      <span class="chev" aria-hidden="true">${icon("i-chev")}</span>
      ${metaHtml(s)}
      ${top}
    </div>
    <div class="detail" id="${did}" ${open ? "" : "hidden"}>${detail}</div>
  </li>`;
}

function miniHtml(s) {
  const p = state.persona || "ceo";
  const src = s.sources?.[0];
  return `<article class="mini-story">
    <h3>${src ? `<a href="${esc(src.url)}" target="_blank" rel="noopener">${esc(s.headline)}</a>` : esc(s.headline)}</h3>
    <p>${esc(s.so_what?.[p])}</p>
    ${metaHtml(s)}
  </article>`;
}

// ---------------------------------------------------------------- hero visual
function buildFlow(outCount) {
  const svg = $("#flowViz");
  const W = 440, H = 200;
  // deterministic pseudo-random so the picture is stable between renders
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const outs = Array.from({ length: outCount }, (_, i) => ({ x: 404, y: H / 2 + (i - (outCount - 1) / 2) * 24 }));
  let g = "";
  // faint lanes into each output
  outs.forEach((o) => {
    g += `<path class="lane" d="M150 ${o.y + (rnd() - 0.5) * 60} C 260 ${H / 2 + (rnd() - 0.5) * 80}, 320 ${o.y}, ${o.x - 12} ${o.y}"/>`;
  });
  // the article cloud
  for (let i = 0; i < 90; i++) {
    const x = 12 + rnd() * 150, y = 16 + rnd() * (H - 32);
    g += `<circle class="d" cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${(1.2 + rnd() * 1.3).toFixed(1)}"/>`;
  }
  // a few dots travel from the cloud to the outputs
  for (let i = 0; i < 26; i++) {
    const x = 60 + rnd() * 100, y = 20 + rnd() * (H - 40);
    const o = outs[i % outs.length];
    const dur = 2.6 + rnd() * 1.4;
    g += `<circle class="d mover" cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="2" style="--tx:${(o.x - x).toFixed(1)}px;--ty:${(o.y - y).toFixed(1)}px;--dur:${dur.toFixed(2)}s;--delay:${(-rnd() * dur).toFixed(2)}s"/>`;
  }
  outs.forEach((o) => {
    g += `<circle class="out-ring" cx="${o.x}" cy="${o.y}" r="9"/><circle class="out" cx="${o.x}" cy="${o.y}" r="5"/>`;
  });
  svg.innerHTML = g;
}

// ---------------------------------------------------------------- render
function greeting() {
  const h = new Date().getHours();
  const part = h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
  const d = new Date(state.brief.generated_at).toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long" });
  return `${part}. Here is ${d}'s edition.`;
}

function renderHero(animate) {
  const p = PERSONAS[state.persona || "ceo"];
  const n = arrange().main.length;
  $("#greet").textContent = greeting();
  const line = $("#heroLine");
  const html = `<span class="count">${n}</span> ${n === 1 ? "thing" : "things"} changed for the ${esc(p.role)}.`;
  if (animate && !reduced && line.innerHTML) {
    line.animate([{ transform: "translateY(0)" }, { transform: "translateY(-105%)" }], { duration: 160, easing: "cubic-bezier(.2,.8,.2,1)", fill: "forwards" }).onfinish = () => {
      line.innerHTML = html;
      line.animate([{ transform: "translateY(105%)" }, { transform: "translateY(0)" }], { duration: 420, easing: "cubic-bezier(.22,1,.36,1)", fill: "forwards" });
    };
  } else line.innerHTML = html;

  const f = state.brief.funnel;
  $("#flowNums").innerHTML = `<b>${fmt(f.fetched)}</b> articles <span class="sep"></span> <b>${fmt(f.clusters)}</b> stories <span class="sep"></span> <b>${n}</b> for you <span class="how">How it works${icon("i-arrow")}</span>`;
  buildFlow(n);
}

function renderStatus() {
  const b = state.brief;
  const el = $("#status");
  if (refreshing.on) return;
  el.classList.remove("busy");
  const next = new Date(new Date(b.generated_at).getTime() + (b.refresh_hours || 6) * 3600e3);
  const mins = Math.max(0, Math.round((next - Date.now()) / 60000));
  const nextTxt = mins > 0 ? `Next automatic refresh in ${mins >= 60 ? Math.round(mins / 60) + " h" : mins + " min"}.` : "Automatic refresh due.";
  el.innerHTML = `<span class="dot" aria-hidden="true"></span><span><b>Updated ${timeAgo(b.generated_at)}.</b> <span class="hide-sm">${nextTxt}</span></span>`;
}

function renderPersona() {
  const key = state.persona || "ceo";
  const p = PERSONAS[key];
  for (const el of [$("#pillAvatar"), $("#whoAvatar")]) {
    el.dataset.p = key;
    el.innerHTML = icon(p.icon);
  }
  $("#pillRole").textContent = p.role;
  $("#whoH").textContent = p.title;
  $("#whoOwns").textContent = p.owns;
  $("#whoWatch").innerHTML = p.watch.map((t) => `<li>${esc(t)}</li>`).join("");
}

function renderFeed(animate) {
  const { main, quiet, bubble } = arrange();
  const list = $("#cards");
  list.innerHTML = main.map(cardHtml).join("");
  $("#empty").hidden = main.length > 0;
  if (animate && !reduced) {
    list.classList.remove("swap");
    void list.offsetWidth;
    list.classList.add("swap");
  }
  const cont = main.filter((s) => s.day > 1).length;
  const p = PERSONAS[state.persona || "ceo"];
  $("#feedSub").textContent = `Ranked for the ${p.role}.` + (cont ? ` ${cont} ${cont === 1 ? "story continues" : "stories continue"} from earlier days.` : "");
  $("#quietTile").hidden = !quiet;
  $("#quiet").innerHTML = quiet ? miniHtml(quiet) : "";
  $("#bubbleTile").hidden = !bubble;
  $("#bubble").innerHTML = bubble ? miniHtml(bubble) : "";
  renderTuning();
}

function renderTuning() {
  const entries = Object.entries(state.weights).filter(([, w]) => w !== 1);
  $("#tuningTile").hidden = !entries.length && !state.hidden.size;
  $("#tuning").innerHTML =
    entries.map(([t, w]) => `<li>${w > 1 ? "More" : "Less"} ${esc(t)}</li>`).join("") + (state.hidden.size ? `<li>${state.hidden.size} hidden</li>` : "");
}

function renderSeg() {
  const btns = $$("#seg button");
  const i = btns.findIndex((b) => Number(b.dataset.m) === state.minutes);
  btns.forEach((b, k) => b.setAttribute("aria-checked", String(k === i)));
  $(".seg-ind").style.transform = `translateX(${i * 100}%)`;
}

function renderAll({ animate = false } = {}) {
  $("#sampleBanner").hidden = !state.brief.sample;
  renderPersona();
  renderSeg();
  renderHero(animate);
  renderFeed(animate);
  renderStatus();
}

// ---------------------------------------------------------------- dialogs
let lastFocus = null;
function openDialog(id) {
  const ov = $("#" + id);
  lastFocus = document.activeElement;
  ov.hidden = false;
  ov.classList.remove("closing");
  document.body.classList.add("locked");
  const first = $("[aria-checked='true'], input, button:not(.close)", ov) || $("button", ov);
  setTimeout(() => first?.focus(), 30);
}
function closeDialog(id) {
  const ov = $("#" + id);
  if (ov.hidden) return;
  ov.classList.add("closing");
  setTimeout(() => {
    ov.hidden = true;
    ov.classList.remove("closing");
    if ($$(".overlay").every((o) => o.hidden)) document.body.classList.remove("locked");
    lastFocus?.focus?.();
  }, reduced ? 0 : 120);
}
document.addEventListener("keydown", (e) => {
  const open = $$(".overlay").find((o) => !o.hidden);
  if (!open) return;
  if (e.key === "Escape") return closeDialog(open.id);
  if (e.key === "Tab") {
    const f = $$("button, a[href], input, textarea, summary, [tabindex]:not([tabindex='-1'])", open).filter((x) => !x.disabled && x.offsetParent !== null);
    if (!f.length) return;
    const a = f[0], z = f[f.length - 1];
    if (e.shiftKey && document.activeElement === a) { z.focus(); e.preventDefault(); }
    else if (!e.shiftKey && document.activeElement === z) { a.focus(); e.preventDefault(); }
  }
});
$$(".overlay").forEach((ov) => {
  ov.addEventListener("click", (e) => {
    if (e.target === ov || e.target.closest("[data-close]")) closeDialog(ov.id);
  });
});

// persona chooser
function renderRoles() {
  const cur = state.persona || "ceo";
  $("#roles").innerHTML = Object.entries(PERSONAS)
    .map(
      ([k, p]) => `<button class="role" type="button" role="radio" aria-checked="${k === cur && !!state.persona}" data-p="${k}">
        <span class="avatar lg" data-p="${k}">${icon(p.icon)}</span>
        <h3>${esc(p.title)}</h3>
        <p>${esc(p.owns)}</p>
        <span class="watch">Ranks higher</span>
        <ul class="chips">${p.watch.map((t) => `<li>${esc(t)}</li>`).join("")}</ul>
      </button>`
    )
    .join("");
}
$("#roles").setAttribute("role", "radiogroup");
$("#roles").setAttribute("aria-label", "Role");
$("#roles").addEventListener("click", (e) => {
  const b = e.target.closest(".role");
  if (!b) return;
  const changed = b.dataset.p !== state.persona;
  state.persona = b.dataset.p;
  store.set("persona", state.persona);
  $$(".role").forEach((r) => r.setAttribute("aria-checked", String(r === b)));
  setTimeout(() => {
    closeDialog("chooser");
    if (changed) {
      state.open.clear();
      renderAll({ animate: true });
      toast(`${icon("i-check")} Brief re-ranked for the ${esc(PERSONAS[state.persona].role)}.`);
    }
  }, reduced ? 0 : 140);
});
function openChooser() {
  renderRoles();
  openDialog("chooser");
}
$("#personaPill").addEventListener("click", openChooser);
$("#switchBtn").addEventListener("click", openChooser);
$("#chooserClose").addEventListener("click", () => {
  if (!state.persona) { state.persona = "ceo"; store.set("persona", "ceo"); renderAll(); }
  closeDialog("chooser");
});

// pipeline drawer
$("#flowBtn").addEventListener("click", () => {
  const b = state.brief, f = b.funnel, c = b.cost;
  const n = arrange().main.length;
  const steps = [
    [f.fetched, `articles fetched from ${f.feeds_ok} news feeds`],
    [f.in_window, "published in the last 36 hours"],
    [f.unique, `unique articles from ${fmt(f.outlets)} outlets`],
    [f.clusters, "stories after grouping similar articles"],
    [f.triaged, "stories scored by Gemini for each role"],
    [n, "in your brief"],
  ];
  const max = Math.log10(Math.max(f.fetched, 10));
  $("#steps").innerHTML = steps
    .map(([v, l], i) => `<li><span class="num" data-to="${v}">0</span><span class="lbl">${esc(l)}</span><span class="bar"><i style="--w:${Math.max(0.03, Math.log10(Math.max(v, 1)) / max).toFixed(3)};--dl:${i * 60}ms"></i></span></li>`)
    .join("");
  const when = new Date(b.generated_at).toLocaleString("en-IN", { hour: "numeric", minute: "2-digit", day: "numeric", month: "short" });
  $("#drawerSub").textContent = `Built ${when} in ${b.runtime_seconds || "under 60"} seconds using ${b.model}.`;
  const usW = Math.max(0.015, c.gemini_calls / c.naive_calls);
  $("#costBars").innerHTML = `
    <div class="cost-row"><div class="top"><span>Summarise every article</span><b>${fmt(c.naive_calls)} calls, ${usd(c.naive_usd)}</b></div><div class="bar"><i style="--w:1"></i></div></div>
    <div class="cost-row us"><div class="top"><span>Delta</span><b>${fmt(c.gemini_calls)} calls, ${usd(c.actual_usd)}</b></div><div class="bar"><i style="--w:${usW.toFixed(3)}"></i></div></div>
    <p class="cost-note">${esc(c.price_note)}</p>`;
  openDialog("drawer");
  $$("#steps .num").forEach((el) => countUp(el, Number(el.dataset.to), 800));
});

// ---------------------------------------------------------------- feed interactions
function bumpTopic(topic, f) {
  if (!topic) return;
  state.weights[topic] = Math.min(2, Math.max(0.4, +((state.weights[topic] ?? 1) * f).toFixed(2)));
  store.set("weights", state.weights);
}
const findStory = (id) => state.brief.stories.find((s) => s.id === id);

$("#cards").addEventListener("click", async (e) => {
  const card = e.target.closest(".card");
  if (!card) return;
  const s = findStory(card.dataset.id);
  const act = e.target.closest("[data-act]")?.dataset.act;
  const p = state.persona || "ceo";
  if (!act) {
    // anywhere on the card's top area toggles it (links keep working)
    if (e.target.closest("a") || !e.target.closest(".card-main")) return;
    const open = !card.classList.contains("open");
    card.classList.toggle("open", open);
    $(".detail", card).hidden = !open;
    $(".toggle", card).setAttribute("aria-expanded", String(open));
    open ? state.open.add(s.id) : state.open.delete(s.id);
    return;
  }
  if (act === "more") {
    bumpTopic(s.topic, 1.2);
    renderFeed(true);
    renderHero(false);
    toast(`${icon("i-check")} You'll see more ${esc(s.topic)}.`);
  } else if (act === "hide") {
    state.hidden.add(s.id);
    store.set("hidden", [...state.hidden]);
    bumpTopic(s.topic, 0.8);
    renderFeed(true);
    renderHero(false);
    toast(`${icon("i-check")} Hidden. You'll see less ${esc(s.topic)}.`);
  } else if (act === "share" || act === "copy-q") {
    const text =
      act === "copy-q"
        ? s.ask_team?.[p]
        : `${s.headline}\n${s.tldr}\n${s.new_today ? "New today: " + s.new_today + "\n" : ""}So what: ${s.so_what?.[p]}\nQuestion for the team: ${s.ask_team?.[p]}\nSource: ${s.sources?.[0]?.url || ""}`;
    try {
      await navigator.clipboard.writeText(text);
      toast(`${icon("i-check")} Copied. Paste it into Slack or email.`);
    } catch {
      toast("This browser blocked copying.");
    }
  }
});

$("#seg").addEventListener("click", (e) => {
  const b = e.target.closest("button[data-m]");
  if (!b || Number(b.dataset.m) === state.minutes) return;
  state.minutes = Number(b.dataset.m);
  store.set("minutes", state.minutes);
  state.open.clear();
  renderSeg();
  renderHero(true);
  renderFeed(true);
});
$("#seg").addEventListener("keydown", (e) => {
  if (!["ArrowRight", "ArrowLeft"].includes(e.key)) return;
  const btns = $$("#seg button");
  const i = btns.indexOf(document.activeElement);
  const n = btns[(i + (e.key === "ArrowRight" ? 1 : -1) + 3) % 3];
  n.focus();
  n.click();
  e.preventDefault();
});
$("#resetTuning").addEventListener("click", () => {
  state.weights = {};
  state.hidden.clear();
  store.set("weights", {});
  store.set("hidden", []);
  renderFeed(true);
  renderHero(false);
  toast(`${icon("i-check")} Tuning reset.`);
});
$("#unhide").addEventListener("click", () => $("#resetTuning").click());

// ---------------------------------------------------------------- listen
const synth = window.speechSynthesis;
let speaking = false;
function stopListening() {
  speaking = false;
  synth?.cancel();
  const b = $("#listenBtn");
  b.setAttribute("aria-pressed", "false");
  $(".lbl", b).textContent = "Listen";
  $$(".card.reading").forEach((c) => c.classList.remove("reading"));
}
$("#listenBtn").addEventListener("click", () => {
  if (!synth) return toast("This browser can't read aloud.");
  if (speaking) return stopListening();
  const { main } = arrange();
  const p = state.persona || "ceo";
  speaking = true;
  const b = $("#listenBtn");
  b.setAttribute("aria-pressed", "true");
  $(".lbl", b).textContent = "Stop";
  const voice = synth.getVoices().find((v) => /en-(IN|GB|US)/.test(v.lang));
  const say = (text, onstart, onend) => {
    const u = new SpeechSynthesisUtterance(text);
    if (voice) u.voice = voice;
    u.rate = 1.05;
    if (onstart) u.onstart = onstart;
    if (onend) u.onend = onend;
    synth.speak(u);
  };
  say(`Your ${state.minutes} minute brief for the ${PERSONAS[p].role}. ${main.length} stories.`);
  main.forEach((s, i) => {
    const parts = [`Story ${i + 1}. ${s.headline}.`];
    if (s.new_today) parts.push(`New today: ${s.new_today}`);
    if (state.minutes >= 5) parts.push(s.tldr);
    parts.push(`So what: ${s.so_what?.[p] || ""}`);
    say(
      parts.join(" "),
      () => {
        $$(".card.reading").forEach((c) => c.classList.remove("reading"));
        const el = $(`#cards .card[data-id="${CSS.escape(s.id)}"]`);
        el?.classList.add("reading");
        el?.scrollIntoView({ block: "nearest", behavior: reduced ? "auto" : "smooth" });
      },
      i === main.length - 1 ? stopListening : null
    );
  });
});

// ---------------------------------------------------------------- on-demand refresh
const refreshing = { on: false };
function setBusy(text, url) {
  const el = $("#status");
  el.classList.add("busy");
  el.innerHTML = `<span class="dot" aria-hidden="true"></span><span><b>${esc(text)}</b>${url ? ` <a class="run-link hide-sm" href="${esc(url)}" target="_blank" rel="noopener">View run</a>` : ""}</span>`;
}
function applyBrief(next) {
  const oldIds = new Set(state.brief.stories.map((s) => s.id));
  const fresh = next.stories.filter((s) => !oldIds.has(s.id)).length;
  state.brief = next;
  state.hidden.clear();
  store.set("hidden", []);
  store.set("edition", next.generated_at);
  renderAll({ animate: true });
  return fresh;
}
async function refreshNow() {
  if (refreshing.on) return;
  const btn = $("#refreshBtn");
  refreshing.on = true;
  btn.classList.add("spinning");
  btn.disabled = true;
  setBusy("Starting a fresh run");
  try {
    const r = await fetch("/api/refresh", { method: "POST" });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || `Refresh service returned ${r.status}.`);
    if (d.state === "fresh") {
      refreshing.on = false;
      renderStatus();
      toast(`${icon("i-check")} Already fresh. The last run finished ${timeAgo(d.run.updated_at)}.`);
      return;
    }
    const prevId = d.state === "running" ? null : d.previous;
    const t0 = Date.now();
    let run = d.run || null;
    while (Date.now() - t0 < 10 * 60e3) {
      await sleep(5000);
      const s = await fetch("/api/refresh", { cache: "no-store" }).then((x) => x.json());
      run = s.run;
      if (!run || run.id === prevId) { setBusy("Starting a fresh run"); continue; }
      const secs = Math.round((Date.now() - new Date(run.started_at).getTime()) / 1000);
      const clock = `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, "0")}`;
      if (run.status === "queued") setBusy("Queued on GitHub", run.url);
      else if (run.status === "in_progress") setBusy(`${secs < 25 ? "Reading 1,000+ articles" : "Gemini is writing your brief"} ${clock}`, run.url);
      else break;
    }
    if (!run || run.status !== "completed") throw new Error("The refresh is taking longer than usual. It will appear when it finishes.");
    if (run.conclusion !== "success") throw new Error("The refresh run failed, so you're still seeing the last brief.");
    setBusy("Publishing");
    const next = await fetch("/api/refresh?brief=1", { cache: "no-store" }).then((x) => x.json());
    refreshing.on = false;
    const fresh = applyBrief(next);
    toast(`${icon("i-check")} Brief updated. ${fresh ? plural(fresh, "new story") : "No new stories"} since the last run.`, 3600);
  } catch (err) {
    refreshing.on = false;
    renderStatus();
    toast(esc(err.message), 4200);
  } finally {
    refreshing.on = false;
    btn.classList.remove("spinning");
    btn.disabled = false;
  }
}
$("#refreshBtn").addEventListener("click", refreshNow);

// ---------------------------------------------------------------- article lab
$("#labOpen").addEventListener("click", () => openDialog("lab"));
$("#labForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const url = $("#labUrl").value.trim();
  const text = $("#labText").value.trim();
  const out = $("#labOut");
  if (!url && !text) {
    out.innerHTML = `<p class="err">Add a link or paste the article text, then try again.</p>`;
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
    const d = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(d.error || `The analysis service returned ${res.status}.`);
    const p = state.persona || "ceo";
    const match = Number.isInteger(d.matched_index) && state.brief.stories[d.matched_index];
    const sc = (k) =>
      `<div class="score">${esc(PERSONAS[k].role)}<b>${d.relevance?.[k] ?? "-"}</b><span class="track"><i style="--w:${(d.relevance?.[k] ?? 0) / 100}"></i></span></div>`;
    out.innerHTML = `<div class="lab-res">
      <h3>${esc(d.headline)}</h3>
      <div class="card-meta" style="margin:0"><span class="tag">${esc(d.topic)}</span><span class="tag">${esc(d.sentiment)}</span></div>
      <p class="tldr">${esc(d.tldr)}</p>
      <p class="match">${match ? `Same story as <b>${esc(match.headline)}</b>, so Delta would add it as another source.` : "Not in today's brief. Delta would treat it as a new story."}</p>
      <div class="scores">${sc("ceo")}${sc("sales")}${sc("cfo")}</div>
      <p class="sowhat" style="--pc:${PERSONA_COLOR[p]};margin:0 0 12px"><b>So what for the ${esc(PERSONAS[p].role)}:</b> ${esc(d.so_what?.[p])}</p>
      <div class="ask"><p><span class="k">Ask your team</span>${esc(d.ask_team?.[p])}</p></div>
      <p class="cost-note">Analysed by ${esc(d.model)} in ${(d.ms / 1000).toFixed(1)} s</p>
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
    brief = await fetch(`/data/brief-latest.json?t=${Date.now()}`, { cache: "no-store" }).then((r) => r.json());
  } catch {
    brief = await fetch("/data/sample-brief.json").then((r) => r.json());
  }
  if (store.get("edition", null) !== brief.generated_at) {
    state.hidden.clear();
    store.set("hidden", []);
    store.set("edition", brief.generated_at);
  }
  state.brief = brief;
  renderAll();
  // hero entrance, once
  requestAnimationFrame(() => requestAnimationFrame(() => $(".hero").classList.add("entered")));
  setInterval(() => { if (!refreshing.on) renderStatus(); }, 60000);
  if (!state.persona) setTimeout(openChooser, reduced ? 0 : 650);
}
boot();

// Spilld front end. Renders the brief, then loads the taste kit's scripts (system, motion, layout,
// diagrams), so the kit finds finished markup: tabs, the hero entrance, the window loop, the moment.

const ROLES = {
  ceo: { name: "CEO", long: "Chief Executive Officer" },
  sales: { name: "Head of Sales", long: "Head of Sales" },
  cfo: { name: "CFO", long: "Chief Financial Officer" },
};

// ---------------------------------------------------------------- utils
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const fmt = (n) => Number(n || 0).toLocaleString("en-US");
const plural = (n, w) => `${fmt(n)} ${w}${Number(n) === 1 ? "" : "s"}`;
const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const outletName = (o) => { try { return /^https?:/.test(o) ? new URL(o).hostname.replace(/^www\./, "") : o; } catch { return o; } };
const usd = (n) => "$" + (Number(n) < 0.01 ? Number(n).toFixed(3) : Number(n).toFixed(2));
const store = {
  get(k, d) { try { const v = localStorage.getItem("spilld." + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem("spilld." + k, JSON.stringify(v)); } catch { /* storage off */ } },
};
function timeAgo(iso) {
  const m = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (m < 1) return "just now";
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  return h < 24 ? `${h} h ago` : `${Math.round(h / 24)} d ago`;
}
function toast(text, ms = 2800) {
  const t = $("#toast");
  t.textContent = text;
  t.classList.add("show");
  clearTimeout(toast._t);
  toast._t = setTimeout(() => t.classList.remove("show"), ms);
}

// ---------------------------------------------------------------- state
const state = {
  brief: null,
  role: ROLES[store.get("role", "")] ? store.get("role") : "ceo",
  mode: store.get("mode", "tea") === "full" ? "full" : "tea",
  weights: store.get("weights", {}),
  hidden: new Set(store.get("hidden", [])),
  done: new Set(store.get("done", [])),
};

// ---------------------------------------------------------------- data helpers (work with old and new brief formats)
const S = (id) => state.brief.stories.find((s) => s.id === id);
const one = (s) => s.one_liner || s.tldr || s.headline;
const why = (s, r) => s.why?.[r] || s.so_what?.[r] || "";
const facts = (s) => s.what_happened || s.bullets || [];
function score(s, r) {
  return (0.55 * (s.relevance?.[r] ?? 0) + 0.3 * (s.importance ?? 0) + 0.15 * (s.novelty ?? 50)) * (state.weights[s.topic] ?? 1);
}
function ranked(r = state.role) {
  return state.brief.stories.filter((s) => !state.hidden.has(s.id)).sort((a, b) => score(b, r) - score(a, r));
}
function digest(r = state.role) {
  const d = state.brief.digests?.[r];
  const top = ranked(r).filter((s) => !s.is_bubble_candidate);
  const okIds = (ids) => ids.filter((id) => S(id) && !state.hidden.has(id));
  let tea = (d?.tea || []).filter((t) => S(t.id) && !state.hidden.has(t.id));
  if (tea.length < 3) tea = top.slice(0, 5).map((s) => ({ id: s.id, line: one(s), so_what: s.so_what?.[r] || "" }));
  let themes = (d?.themes || []).map((t) => ({ ...t, ids: okIds(t.ids || []) })).filter((t) => t.ids.length);
  if (!themes.length) {
    const by = {};
    top.slice(0, 7).forEach((s) => (by[s.topic] ||= []).push(s.id));
    themes = Object.entries(by).map(([name, ids]) => ({ name, take: "", ids }));
  }
  const moves = d?.moves?.length ? d.moves : top.slice(0, 3).map((s) => s.ask_team?.[r]).filter(Boolean);
  const picture = d?.big_picture || `${top.slice(0, 2).map((s) => s.so_what?.[r]).filter(Boolean).join(" ")}`;
  return { tea, themes, moves, picture };
}
function consensus(s) {
  const n = s.outlet_count || 1;
  const k = n <= 1 ? "single" : s.consensus === "contested" ? "contested" : "agree";
  const bars = Array.from({ length: 6 }, (_, i) => `<i class="${i < Math.min(n, 6) ? "on" : ""}"></i>`).join("");
  const label = k === "contested" ? `Contested across ${n} outlets` : k === "single" ? "1 outlet so far" : `${n} outlets agree`;
  return `<span class="${k === "contested" ? "is-contested" : ""}" title="${esc(s.consensus_note || "")}"><span class="meter" aria-hidden="true">${bars}</span>${label}</span>`;
}

// ---------------------------------------------------------------- render: hero, statement
function renderHero() {
  const b = state.brief, f = b.funnel, r = state.role;
  const d = new Date(b.generated_at).toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short" });
  $("#pillEdition").textContent = `Edition of ${d}`;
  $("#pillUpdated").textContent = `Updated ${timeAgo(b.generated_at)}`;
  $("#heroLead").textContent = `Spilld reads ${fmt(f.fetched)} articles from ${fmt(f.outlets)} outlets every six hours, then tells the CEO, Head of Sales and CFO what changed and what to do next, with every source.`;
  const dg = digest(r);
  $("#winRole").textContent = `${ROLES[r].name}, Media.net`;
  $("#winPicture").textContent = dg.picture.split(/(?<=\.)\s/)[0] || "";
  const list = $("#winList");
  const items = dg.tea.slice(0, 3);
  if (list.children.length !== 3) {
    list.innerHTML = items.map(() => `<li data-step><span class="n"></span><span class="t"></span><span class="src"></span></li>`).join("");
  }
  [...list.children].forEach((li, i) => {
    const t = items[i], s = t && S(t.id);
    $(".n", li).textContent = i + 1;
    const h = s ? s.headline : "";
    $(".t", li).textContent = h.length > 72 ? h.slice(0, h.lastIndexOf(" ", 70)) + "…" : h;
    $(".src", li).textContent = s ? plural(s.outlet_count, "outlet") : "";
  });
  $("#menuPicture").textContent = dg.picture.split(/(?<=\.)\s/)[0] || "The one thread through today's news.";
}

let momentsMod = null;
async function renderStatement() {
  const r = state.role;
  $("#picRole").textContent = ROLES[r].name;
  const text = digest(r).picture || "Today's overview is being written.";
  const sec = $("#picture");
  const html = esc(text).replace(/Media\.net/, "<strong>Media.net</strong>");
  if (momentsMod && sec.hasAttribute("data-moment-mounted")) {
    momentsMod.unmountAll(sec.parentElement);
    $("#pictureText").innerHTML = html;
    momentsMod.mount(sec);
  } else {
    $("#pictureText").innerHTML = html;
  }
}

// ---------------------------------------------------------------- render: reader
// The GitHub timer runs at :17 past 00, 06, 12 and 18 UTC. Works out when the next brief lands.
const SLOTS_UTC = [0, 6, 12, 18], SLOT_MIN = 17;
function schedule() {
  const now = Date.now(), gen = new Date(state.brief.generated_at).getTime();
  const d0 = new Date(); d0.setUTCHours(0, SLOT_MIN, 0, 0);
  const slots = [];
  for (let day = -1; day <= 1; day++) for (const h of SLOTS_UTC) slots.push(d0.getTime() + day * 864e5 + h * 3600e3);
  const next = slots.find((t) => t > now);
  const prev = [...slots].reverse().find((t) => t <= now);
  // a run takes ~6 minutes and GitHub can start it late, so treat the first 45 minutes after a slot as "on its way"
  const due = gen < prev - 60e3 && now - prev < 45 * 60e3;
  return { now, gen, next, prev, due, span: 6 * 3600e3 };
}
const dur = (ms) => {
  const m = Math.max(0, Math.round(ms / 60000)), h = Math.floor(m / 60);
  return h ? `${h}h ${String(m % 60).padStart(2, "0")}m` : `${m}m`;
};
function renderStatus() {
  if (refreshing) return;
  const b = state.brief, k = schedule();
  const at = new Date(k.next).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  $("#status").textContent = `Updated ${timeAgo(b.generated_at)}. ${k.due ? "The next brief is being written now." : `Next brief in ${dur(k.next - k.now)}, around ${at}.`}${b.grounded ? " Facts checked against live Google Search results." : ""}`;
}
function tickNavTimer() {
  if (!state.brief) return;
  const k = schedule();
  const left = k.next - k.now;
  $("#navTimerNext").textContent = refreshing ? "Refreshing now" : k.due ? "New brief on its way" : `Next brief in ${left < 3600e3 ? `${Math.floor(left / 60e3)}m ${String(Math.floor((left % 60e3) / 1000)).padStart(2, "0")}s` : dur(left)}`;
  $("#navTimerAgo").textContent = `Updated ${timeAgo(state.brief.generated_at)}`;
  const C = 2 * Math.PI * 15;
  $("#navTimerFill").style.strokeDasharray = String(C);
  $("#navTimerFill").style.strokeDashoffset = String(C * Math.min(1, left / k.span));
  $("#navTimer").classList.toggle("is-due", k.due || refreshing);
  $("#navTimer").title = k.due ? "A new brief is being written" : `Next brief around ${new Date(k.next).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}. Updated ${timeAgo(state.brief.generated_at)}.`;
}

// small pieces shared by the cards and the full story
const TREND = { rising: ["▲", "Rising"], steady: ["●", "Steady"], fading: ["▼", "Fading"], new: ["✦", "New"] };
function trendChip(s) {
  const t = s.trend || (s.day > 1 ? "steady" : "new");
  const [ic, label] = TREND[t] || TREND.steady;
  return `<span class="trend trend--${t}"><i aria-hidden="true">${ic}</i>${label}</span>`;
}
function readMins(s) {
  const txt = [s.dek, s.before, s.new_today, s.context, s.watch_next, ...facts(s).map((x) => x.text), ...(s.timeline || []).map((x) => x.text), why(s, state.role)].filter(Boolean).join(" ");
  return Math.max(1, Math.round(txt.split(/\s+/).length / 200));
}
function citeLinks(s, arr) {
  return (arr || []).filter((n) => s.sources?.[n - 1]).map((n) => `<a class="cite" href="${esc(s.sources[n - 1].url)}" target="_blank" rel="noopener" title="${esc(outletName(s.sources[n - 1].outlet))}">${n}</a>`).join("");
}
function storyMeta(s) {
  return `<div class="st-meta"><span>${plural(s.outlet_count || (s.sources || []).length || 1, "source")}</span><span>${readMins(s)} min read</span>${trendChip(s)}${s.consensus === "contested" ? `<span class="st-flag">Contested</span>` : ""}${s.day > 1 ? `<span class="st-day">Day ${s.day}</span>` : ""}</div>`;
}

function renderTea(animate) {
  const r = state.role, dg = digest(r);
  const list = $("#teaList");
  list.innerHTML = dg.tea
    .map((t, i) => {
      const s = S(t.id);
      if (!s) return "";
      const open = `<a class="st-open" href="#st-${esc(s.id)}" data-open="${esc(s.id)}">Read the full story<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M1 6h8"/><path d="M4.5 2.5 8 6l-3.5 3.5"/></svg></a>`;
      const sw = t.so_what || s.so_what?.[r];
      if (i === 0) {
        const pts = facts(s).slice(0, 3);
        return `<article class="tcard tcard--lead" style="--i:${i}">
          <p class="tcard__kick"><span class="tcard__n">The one thing</span><span>${esc(s.topic)}</span></p>
          <h3>${esc(s.headline || t.line)}</h3>
          <p class="tcard__dek">${esc(s.dek || t.line)}</p>
          ${pts.length ? `<ul class="tcard__pts">${pts.map((x) => `<li>${esc(x.text)}${citeLinks(s, x.cites)}</li>`).join("")}</ul>` : ""}
          ${sw ? `<div class="tcard__why"><b>Why it matters to the ${esc(ROLES[r].name)}</b><p>${esc(sw)}</p></div>` : ""}
          <div class="tcard__foot">${storyMeta(s)}${open}</div>
        </article>`;
      }
      return `<article class="tcard" style="--i:${i}">
        <p class="tcard__kick"><span class="tcard__n">${i + 1}</span><span>${esc(s.topic)}</span>${trendChip(s)}</p>
        <h4>${esc(t.line)}</h4>
        ${sw ? `<p class="tcard__sw"><b>For Media.net</b>${esc(sw)}</p>` : ""}
        <div class="tcard__foot">${consensus(s)}${open}</div>
      </article>`;
    })
    .join("");
  $("#moves").innerHTML = dg.moves
    .map((m, i) => {
      const key = `${state.brief.generated_at}:${r}:${i}`;
      return `<li><label><input type="checkbox" data-move="${esc(key)}" ${state.done.has(key) ? "checked" : ""}><span>${esc(m)}</span></label></li>`;
    })
    .join("");
  $("#themes").innerHTML = dg.themes.map((t) => `<li><b>${esc(t.name)}</b>${t.take ? `<span>${esc(t.take)}</span>` : ""}</li>`).join("");
  if (animate && !reduced) { list.classList.remove("swap"); void list.offsetWidth; list.classList.add("swap"); }
}

function dossierHtml(s, i) {
  const r = state.role;
  const nums = (s.numbers || []).filter((n) => n.value);
  const tl = (s.timeline || []).filter((e) => e.date && e.text);
  const sides = (s.sides || []).filter((x) => x.claim);
  const persp = (s.perspectives || []).filter((x) => x.text);
  const terms = (s.terms || []).filter((x) => x.term);
  const opin = new Set(s.opinion_cites || []);
  const src = (n) => s.sources?.[n - 1];
  const STANCE = { for: "For", against: "Against", nuanced: "Nuanced" };
  return `<article class="card dossier" id="st-${esc(s.id)}" data-id="${esc(s.id)}" style="--i:${i}">
    <header class="dossier__head">
      <p class="tcard__kick"><span>${esc(s.topic)}</span>${trendChip(s)}${s.day > 1 ? `<span class="st-day">Day ${s.day} of this story</span>` : `<span class="st-day">New today</span>`}</p>
      <h4>${esc(s.headline)}</h4>
      ${s.dek ? `<p class="dek">${esc(s.dek)}</p>` : `<p class="dek">${esc(one(s))}</p>`}
      ${storyMeta(s)}
    </header>
    <div class="dossier__grid">
      <div class="dossier__main">
        ${s.before || s.new_today ? `<div class="knew">
          <div><h5>What you knew before</h5><p>${esc(s.before || s.context || "This is a new story today.")}</p></div>
          <div class="knew__new"><h5>What's new today</h5><p>${esc(s.new_today || one(s))}</p></div>
        </div>` : ""}
        <div><h5>The facts</h5><ul class="facts-list">${facts(s).map((b) => `<li>${esc(b.text)}${citeLinks(s, b.cites)}</li>`).join("")}</ul></div>
        ${tl.length >= 2 ? `<div><h5>How the story developed</h5><ol class="tline">${tl.map((e) => `<li><time>${esc(e.date)}</time><span>${esc(e.text)}${citeLinks(s, e.cites)}</span></li>`).join("")}</ol></div>` : ""}
        ${sides.length === 2 ? `<div><h5>Sources disagree</h5><div class="sides">${sides.map((x, k) => `<div><b>Version ${"AB"[k]}${src(x.cite) ? ` · ${esc(outletName(src(x.cite).outlet))}` : ""}</b><p>${esc(x.claim)}</p></div>`).join("")}</div></div>` : s.consensus === "contested" && s.consensus_note ? `<div><h5>Sources disagree</h5><p>${esc(s.consensus_note)}</p></div>` : ""}
        ${persp.length ? `<div><h5>Perspectives</h5><ul class="persp">${persp.map((x) => `<li><span class="stance stance--${esc(x.stance)}">${STANCE[x.stance] || "View"}</span><p><b>${esc(x.who || "")}</b> ${esc(x.text)}${citeLinks(s, [x.cite])}</p></li>`).join("")}</ul></div>` : ""}
        ${s.context && s.before ? `<div><h5>Background</h5><p>${esc(s.context)}</p></div>` : !s.before && !s.new_today && s.context ? `<div><h5>Background</h5><p>${esc(s.context)}</p></div>` : ""}
      </div>
      <aside class="dossier__side">
        <div class="why-box"><h5>Why it matters to Media.net's ${esc(ROLES[r].name)}</h5><p>${esc(why(s, r))}</p>${s.ask_team?.[r] ? `<p class="ask"><b>Ask your team:</b> ${esc(s.ask_team[r])}</p>` : ""}</div>
        ${nums.length ? `<dl class="facts">${nums.map((n) => `<div><dt>${esc(n.label)}</dt><dd>${esc(n.value)}</dd></div>`).join("")}</dl>` : ""}
        ${s.watch_next ? `<div class="watch"><h5>Watch next</h5><p>${esc(s.watch_next)}</p></div>` : ""}
        ${terms.length ? `<div><h5>Key terms</h5><dl class="terms">${terms.map((x) => `<div><dt>${esc(x.term)}</dt><dd>${esc(x.meaning)}</dd></div>`).join("")}</dl></div>` : ""}
        <div><h5>Sources (${(s.sources || []).length})</h5><ol class="receipts">${(s.sources || []).map((a, k) => `<li><span class="k">${k + 1}</span><a href="${esc(a.url)}" target="_blank" rel="noopener">${esc(a.title)}<span>${esc(outletName(a.outlet))}${a.published ? ` · ${esc(new Date(a.published).toLocaleDateString("en-GB", { day: "numeric", month: "short" }))}` : ""}${opin.has(k + 1) ? ` · <em>opinion</em>` : ""}</span></a></li>`).join("")}</ol></div>
      </aside>
    </div>
    <div class="dossier__acts">
      <button class="btn btn--secondary btn--sm" type="button" data-act="more">More like this</button>
      <button class="btn btn--secondary btn--sm" type="button" data-act="hide">Not relevant</button>
      <button class="btn btn--secondary btn--sm" type="button" data-act="share">Copy for my team</button>
    </div>
  </article>`;
}

function renderFull(animate) {
  const r = state.role, dg = digest(r);
  const top = ranked(r).filter((s) => !s.is_bubble_candidate).slice(0, 7).map((s) => s.id);
  const used = new Set();
  const blocks = dg.themes
    .map((t) => {
      const ids = t.ids.filter((id) => !used.has(id));
      ids.forEach((id) => used.add(id));
      return ids.length ? { ...t, ids } : null;
    })
    .filter(Boolean);
  const rest = top.filter((id) => !used.has(id));
  if (rest.length) blocks.push({ name: "Also today", take: "", ids: rest });
  let i = 0;
  const box = $("#dossiers");
  box.innerHTML = blocks
    .map((t) => `<div class="theme-block"><h3>${esc(t.name)}</h3>${t.take ? `<p class="take">${esc(t.take)}</p>` : ""}<div class="dossiers">${t.ids.map((id) => dossierHtml(S(id), i++)).join("")}</div></div>`)
    .join("");
  if (animate && !reduced) $$(".dossiers", box).forEach((d) => { d.classList.remove("swap"); void d.offsetWidth; d.classList.add("swap"); });
}

function renderReader(animate) {
  const r = state.role;
  $("#brief").classList.toggle("is-full", state.mode === "full");
  $("#briefRole").textContent = ROLES[r].name;
  const n = digest(r).tea.length;
  $("#briefSub").textContent = state.mode === "tea" ? `${n} lines, three moves, two minutes.` : "Every story in full, with its sources.";
  $$("#roles [data-role], #roleCards [data-role]").forEach((b) => b.setAttribute("aria-checked", String(b.dataset.role === r)));
  $("#asRole").textContent = `the ${ROLES[r].name} of Media.net`;
  $("#dockRole span").textContent = ROLES[r].name;
  renderTea(animate);
  renderFull(animate);
  renderStatus();
}

// ---------------------------------------------------------------- render: signals, pipeline
function miniHtml(s) {
  const r = state.role, src = s.sources?.[0];
  return `<div class="mini"><h3>${src ? `<a href="${esc(src.url)}" target="_blank" rel="noopener">${esc(s.headline)}</a>` : esc(s.headline)}</h3>
    <p>${esc(s.so_what?.[r] || one(s))}</p><div class="tea-meta"><span>${esc(s.topic)}</span>${consensus(s)}</div></div>`;
}
function renderSignals() {
  const r = state.role, all = ranked(r);
  const main = new Set(all.filter((s) => !s.is_bubble_candidate).slice(0, 7).map((s) => s.id));
  const rest = all.filter((s) => !main.has(s.id));
  const quiet = rest.filter((s) => !s.is_bubble_candidate && s.outlet_count <= 3 && (s.relevance?.[r] ?? 0) >= 55)[0] || rest.find((s) => !s.is_bubble_candidate);
  const bubble = rest.find((s) => s.is_bubble_candidate) || rest.filter((s) => s !== quiet && (s.relevance?.[r] ?? 0) < 45).sort((a, b) => b.importance - a.importance)[0];
  $("#quiet").innerHTML = quiet ? miniHtml(quiet) : `<p>Nothing quiet today.</p>`;
  $("#bubble").innerHTML = bubble ? miniHtml(bubble) : `<p>Nothing outside your usual topics today.</p>`;
  const outlets = state.brief.funnel.outlets || 300;
  // quiet: of all the outlets read today, only a few carry this story
  const lit = quiet?.outlet_count || 1;
  let dots = "";
  for (let i = 0; i < 96; i++) dots += `<circle cx="${8 + (i % 16) * 19}" cy="${10 + Math.floor(i / 16) * 19}" r="4.5" fill="${i < lit ? "var(--ground-accent)" : "var(--ground-muted)"}" opacity="${i < lit ? 1 : 0.28}"/>`;
  $("#quietViz").innerHTML = `<svg viewBox="0 0 300 116" role="img" aria-label="${lit} of ${fmt(outlets)} outlets carry this story">${dots}</svg>`;
  // bubble: low score for every role, high importance overall
  if (bubble) {
    const bars = [["CEO", bubble.relevance?.ceo], ["Sales", bubble.relevance?.sales], ["CFO", bubble.relevance?.cfo], ["All news", bubble.importance]];
    $("#bubbleViz").innerHTML = `<svg viewBox="0 0 300 116" role="img" aria-label="Scores: ${bars.map(([k, v]) => `${k} ${v ?? 0}`).join(", ")}">${bars
      .map(([k, v], i) => `<text x="0" y="${20 + i * 28}" font-size="13" fill="var(--ground-ink)">${k}</text><rect x="74" y="${9 + i * 28}" width="220" height="14" rx="7" fill="var(--ground-muted)" opacity=".22"/><rect x="74" y="${9 + i * 28}" width="${(2.2 * (v ?? 0)).toFixed(0)}" height="14" rx="7" fill="${i === 3 ? "var(--ground-accent)" : "var(--ground-muted)"}"/>`)
      .join("")}</svg>`;
  }
}
function renderPipeline() {
  const b = state.brief, f = b.funnel, c = b.cost;
  const n = digest().tea.length;
  $("#howSub").textContent = `Today's run took ${b.runtime_seconds || 60} seconds.`;
  const steps = [
    [f.fetched, `articles from ${f.feeds_ok} news feeds`],
    [f.unique, `unique, from ${fmt(f.outlets)} outlets`],
    [f.clusters, "stories after grouping"],
    [f.triaged, "scored by Gemini for each role"],
    [n, "in your tea"],
  ];
  const max = Math.log10(Math.max(f.fetched, 10));
  $("#funnel").innerHTML = steps
    .map(([v, l]) => `<li><b>${fmt(v)}</b><span>${esc(l)}</span><span class="bar"><i style="--w:${Math.max(0.03, Math.log10(Math.max(v, 1)) / max).toFixed(3)}"></i></span></li>`)
    .join("");
  $("#cost").textContent = `${fmt(c.gemini_calls)} Gemini calls instead of ${fmt(c.naive_calls)}: about ${usd(c.actual_usd)} a run at paid prices, against ${usd(c.naive_usd)} for summarising every article. This prototype runs on the free tier.`;
  const spec = {
    layout: "lanes",
    alt: `${fmt(f.fetched)} articles go through Gemini once and come out as three briefs: CEO, Head of Sales and CFO.`,
    curve: "curve",
    input: { label: "Feeds", icon: "ui:rss", meta: `${fmt(f.fetched)} articles` },
    core: { label: "Gemini", icon: "gemini" },
    lanes: [
      { label: "CEO", icon: "ui:compass", meta: "Strategy" },
      { label: "Sales", icon: "ui:target", meta: "Clients" },
      { label: "CFO", icon: "ui:trending-up", meta: "Money" },
    ],
    output: { label: "Brief", icon: "ui:check", done: true },
  };
  $("#pipeDiagram").dataset.diagram = JSON.stringify(spec);
}

function renderAll(animate = false) {
  renderRerank();
  renderStream();
  renderHero();
  renderReader(animate);
  renderSignals();
  renderPipeline();
}

// ---------------------------------------------------------------- interactions
function setMode(mode, scroll) {
  state.mode = mode;
  store.set("mode", mode);
  const tab = $(`#tab-${mode}`);
  if (tab.getAttribute("aria-selected") !== "true") tab.click();
  renderReader(true);
  rebuild();
  if (scroll) $("#brief").scrollIntoView({ behavior: reduced ? "auto" : "smooth" });
}
async function setRole(role) {
  if (!ROLES[role] || role === state.role) return;
  state.role = role;
  store.set("role", role);
  renderAll(true);
  await renderStatement();
  rebuild();
  toast(`Now reading as Media.net's ${ROLES[role].name}. Everything is re-ranked for this role.`);
}

document.addEventListener("click", (e) => {
  const m = e.target.closest("[data-set-mode]");
  if (m) { e.preventDefault(); setMode(m.dataset.setMode, true); return; }
  const r = e.target.closest("[data-set-role]");
  if (r) { e.preventDefault(); setRole(r.dataset.setRole); $("#brief").scrollIntoView({ behavior: reduced ? "auto" : "smooth" }); return; }
  const o = e.target.closest("[data-open]");
  if (o) {
    e.preventDefault();
    setMode("full", false);
    const el = document.getElementById(`st-${o.dataset.open}`);
    el?.scrollIntoView({ behavior: reduced ? "auto" : "smooth", block: "start" });
    el?.querySelector("h4")?.setAttribute("tabindex", "-1");
    setTimeout(() => el?.querySelector("h4")?.focus({ preventScroll: true }), reduced ? 0 : 500);
  }
});
$$("#brief [role=tab]").forEach((t) => t.addEventListener("click", () => {
  if (state.mode === t.dataset.mode) return;
  state.mode = t.dataset.mode;
  store.set("mode", state.mode);
  renderReader(true);
}));
$("#roles").addEventListener("click", (e) => { const b = e.target.closest("[data-role]"); if (b) setRole(b.dataset.role); });
$("#roleCards").addEventListener("click", (e) => { const b = e.target.closest("[data-role]"); if (b) setRole(b.dataset.role); });
$("#roles").addEventListener("keydown", (e) => {
  if (!["ArrowRight", "ArrowLeft"].includes(e.key)) return;
  const btns = $$("#roles [data-role]");
  const i = btns.indexOf(document.activeElement);
  const n = btns[(i + (e.key === "ArrowRight" ? 1 : -1) + btns.length) % btns.length];
  n.focus(); n.click(); e.preventDefault();
});
$("#moves").addEventListener("change", (e) => {
  const k = e.target.dataset.move;
  if (!k) return;
  e.target.checked ? state.done.add(k) : state.done.delete(k);
  store.set("done", [...state.done].slice(-60));
});
function bump(topic, f) {
  state.weights[topic] = Math.min(2, Math.max(0.4, +((state.weights[topic] ?? 1) * f).toFixed(2)));
  store.set("weights", state.weights);
}
$("#dossiers").addEventListener("click", async (e) => {
  const act = e.target.closest("[data-act]")?.dataset.act;
  if (!act) return;
  const s = S(e.target.closest(".dossier").dataset.id), r = state.role;
  if (act === "more") { bump(s.topic, 1.2); renderAll(true); toast(`You'll see more ${s.topic}.`); }
  if (act === "hide") { state.hidden.add(s.id); store.set("hidden", [...state.hidden]); bump(s.topic, 0.8); renderAll(true); toast(`Hidden. Less ${s.topic} from now on.`); }
  if (act === "share") {
    const text = `${s.headline}\n${one(s)}\nWhy it matters to Media.net: ${why(s, r)}\nQuestion for the team: ${s.ask_team?.[r] || ""}\nSource: ${s.sources?.[0]?.url || ""}`;
    try { await navigator.clipboard.writeText(text); toast("Copied. Paste it into Slack or email."); } catch { toast("This browser blocked copying."); }
  }
});

// ---------------------------------------------------------------- listen
const synth = window.speechSynthesis;
let speaking = false;
function stopListening() {
  speaking = false;
  synth?.cancel();
  const b = $("#listenBtn");
  b.setAttribute("aria-pressed", "false");
  $(".lbl", b).textContent = "Listen";
  $$(".is-reading").forEach((x) => x.classList.remove("is-reading"));
}
$("#listenBtn").addEventListener("click", () => {
  if (!synth) return toast("This browser can't read aloud.");
  if (speaking) return stopListening();
  const r = state.role, dg = digest(r);
  speaking = true;
  $("#listenBtn").setAttribute("aria-pressed", "true");
  $("#listenBtn .lbl").textContent = "Stop";
  const voice = synth.getVoices().find((v) => /en-(IN|GB|US)/.test(v.lang));
  const say = (t, end) => { const u = new SpeechSynthesisUtterance(t); if (voice) u.voice = voice; u.rate = 1.05; if (end) u.onend = end; synth.speak(u); };
  say(`The tea for Media.net's ${ROLES[r].name}. ${dg.picture}`);
  dg.tea.forEach((t, i) => say(`${i + 1}. ${t.line}${t.so_what ? ` For us: ${t.so_what}` : ""}`));
  say(`Your moves this week. ${dg.moves.join(". ")}.`, stopListening);
});

// ---------------------------------------------------------------- on-demand refresh
let refreshing = false;
function busy(text, url) {
  $("#status").innerHTML = `${esc(text)}${url ? ` <a href="${esc(url)}" target="_blank" rel="noopener">View the run</a>` : ""}`;
}
async function refreshNow(auto = false) {
  auto = auto === true;
  if (refreshing) return;
  const btn = $("#refreshBtn");
  refreshing = true;
  btn.classList.add("is-busy");
  $(".lbl", btn).textContent = "Refreshing";
  busy("Starting a fresh run.");
  try {
    const r = await fetch("/api/refresh", { method: "POST" });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || `The refresh service returned ${r.status}.`);
    if (d.state === "fresh") { if (!auto) toast(`Already fresh: the last run finished ${timeAgo(d.run.updated_at)}.`); await syncLatest(); return; }
    const prev = d.state === "running" ? null : d.previous;
    const t0 = Date.now();
    let run = d.run || null;
    while (Date.now() - t0 < 10 * 60e3) {
      await sleep(5000);
      run = (await fetch("/api/refresh", { cache: "no-store" }).then((x) => x.json())).run;
      if (!run || run.id === prev) { busy("Starting a fresh run."); continue; }
      const secs = Math.round((Date.now() - new Date(run.started_at).getTime()) / 1000);
      const clock = `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, "0")}`;
      if (run.status === "queued") busy("Queued on GitHub.", run.url);
      else if (run.status === "in_progress") busy(`${secs < 25 ? "Reading over a thousand articles" : "Gemini is writing the briefs"}, ${clock}.`, run.url);
      else break;
    }
    if (!run || run.status !== "completed") throw new Error("The refresh is taking longer than usual. It will show up when it finishes.");
    if (run.conclusion !== "success") throw new Error("The refresh run failed, so this is still the last brief.");
    busy("Publishing.");
    const next = await fetch("/api/refresh?brief=1", { cache: "no-store" }).then((x) => x.json());
    const old = new Set(state.brief.stories.map((s) => s.id));
    const fresh = next.stories.filter((s) => !old.has(s.id)).length;
    state.brief = next;
    state.hidden.clear();
    store.set("hidden", []);
    refreshing = false;
    renderAll(true);
    await renderStatement();
    toast(`Brief updated: ${fresh ? plural(fresh, "new story") : "no new stories"} since the last run.`, 3600);
  } catch (err) {
    if (auto) console.warn("[spilld] auto refresh:", err.message);
    else toast(err.message, 7000);
  } finally {
    refreshing = false;
    btn.classList.remove("is-busy");
    $(".lbl", btn).textContent = "Refresh";
    renderStatus();
  }
}
$("#refreshBtn").addEventListener("click", () => refreshNow());

// The deployed copy of the brief can lag the repo by a minute or two after a run,
// so on load we ask GitHub for the newest one and swap it in if it is newer.
async function syncLatest() {
  try {
    const r = await fetch("/api/refresh?brief=1", { cache: "no-store" });
    if (!r.ok) return false;
    const next = await r.json();
    if (!next?.stories?.length || new Date(next.generated_at) <= new Date(state.brief.generated_at)) return false;
    state.brief = next;
    renderAll(true);
    await renderStatement();
    rebuild();
    return true;
  } catch { return false; }
}
// If the brief is older than its schedule (GitHub's timer can run late), start a run once per visit.
async function keepFresh() {
  const synced = await syncLatest();
  if (synced) toast("Loaded the newest brief.");
  const ageH = (Date.now() - new Date(state.brief.generated_at).getTime()) / 36e5;
  const due = (state.brief.refresh_hours || 6) + 0.5;
  let tried = false;
  try { tried = sessionStorage.getItem("spilld:auto") === state.brief.generated_at; } catch {}
  if (ageH > due && !tried) {
    try { sessionStorage.setItem("spilld:auto", state.brief.generated_at); } catch {}
    refreshNow(true);
  }
}

// ---------------------------------------------------------------- article checker
$("#labForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const input = $("#labUrl"), err = $("#labErr"), out = $("#labOut"), btn = $("#labBtn");
  const url = input.value.trim();
  err.textContent = "";
  input.removeAttribute("aria-invalid");
  if (!/^https?:\/\/\S+\.\S+/.test(url)) {
    input.setAttribute("aria-invalid", "true");
    err.textContent = "Write a full link that starts with https://";
    input.focus();
    return;
  }
  btn.disabled = true;
  btn.textContent = "Analysing";
  out.innerHTML = "";
  try {
    const res = await fetch("/api/analyze", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ url, headlines: state.brief.stories.map((s) => s.headline) }) });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(d.error || `The checker returned ${res.status}.`);
    const r = state.role;
    const match = Number.isInteger(d.matched_index) && state.brief.stories[d.matched_index];
    out.innerHTML = `<article class="card lab-res">
      <p class="t-label">${esc(d.topic)}. Checked by ${esc(d.model)} in ${(d.ms / 1000).toFixed(1)} s</p>
      <h3>${esc(d.headline)}</h3>
      <p>${esc(d.tldr)}</p>
      <dl class="facts scores">${Object.keys(ROLES).map((k) => `<div><dt>Score for the ${esc(ROLES[k].name)}</dt><dd>${d.relevance?.[k] ?? "-"}</dd></div>`).join("")}</dl>
      <p>${match ? `Same story as <b>${esc(match.headline)}</b> in today's brief, so Spilld would add it there as another source.` : "Not in today's brief, so Spilld would treat it as a new story."}</p>
      <p><b>Why it matters to Media.net's ${esc(ROLES[r].name)}:</b> ${esc(d.so_what?.[r])}</p>
      <div class="ask"><p><b>Ask your team:</b> ${esc(d.ask_team?.[r])}</p></div>
    </article>`;
  } catch (x) {
    err.textContent = x.message;
  } finally {
    btn.disabled = false;
    btn.textContent = "Analyse the article";
  }
});

// ---------------------------------------------------------------- live re-rank widget (beside the role heading)
const RK_H = 26;
function renderRerank(role = state.role) {
  const list = $("#rerank");
  if (!list || !state.brief) return;
  $("#rerankRole").textContent = ROLES[role].name;
  const pool = [...new Set(Object.keys(ROLES).flatMap((r) => ranked(r).filter((s) => !s.is_bubble_candidate).slice(0, 4).map((s) => s.id)))];
  if (list.dataset.edition !== state.brief.generated_at) {
    list.dataset.edition = state.brief.generated_at;
    list.innerHTML = pool.map((id) => `<li data-id="${esc(id)}"><span class="rk"></span><span class="tt">${esc(S(id).headline)}</span><span class="bar"><i></i></span></li>`).join("");
  }
  const order = ranked(role).filter((s) => pool.includes(s.id)).slice(0, 4).map((s) => s.id);
  $$("li", list).forEach((li) => {
    const i = order.indexOf(li.dataset.id);
    const prev = li.dataset.pos;
    li.style.transform = `translateY(${(i < 0 ? 4 : i) * RK_H}px)`;
    li.style.opacity = i < 0 ? "0" : "1";
    $(".rk", li).textContent = i < 0 ? "" : i + 1;
    $(".bar i", li).style.transform = `scaleX(${((S(li.dataset.id).relevance?.[role] ?? 0) / 100).toFixed(2)})`;
    if (prev !== undefined && String(i) !== prev && i >= 0 && !reduced) { li.classList.remove("flash"); void li.offsetWidth; li.classList.add("flash"); }
    li.dataset.pos = String(i);
  });
}
$$("#roleCards [data-role]").forEach((c) => {
  c.addEventListener("mouseenter", () => renderRerank(c.dataset.role));
  c.addEventListener("focus", () => renderRerank(c.dataset.role));
  c.addEventListener("mouseleave", () => renderRerank());
});

// ---------------------------------------------------------------- headline stream (beside the big picture)
function renderStream() {
  const ul = $("#stream");
  if (!ul || !state.brief) return;
  const hot = new Set(digest().tea.map((t) => t.id));
  const items = state.brief.stories
    .map((s) => `<li class="${hot.has(s.id) ? "hot" : ""}"><span>${esc(s.headline)}</span><span class="o">${plural(s.outlet_count, "outlet")}</span></li>`)
    .join("");
  ul.innerHTML = items + items; // doubled so the upward loop is seamless
  $("#streamCount").textContent = fmt(state.brief.funnel.fetched);
}

// ---------------------------------------------------------------- the thread: a path that flows through the page
// Two layers share one path. The back layer sits under the text (faint); the front layer is cut out wherever
// there is text or a card, so the thread seems to slip behind words and surface again in open space.
// Signposts sit on the thread in the gaps between sections and say what comes next.
const SECTIONS = [["top", "Top"], ["start", "Roles"], ["picture", "Big picture"], ["brief", "Your brief"], ["signals", "Signals"], ["how", "Pipeline"], ["contact", "The end"]];
const SIGN = {
  start: ["Next: pick your role", "The whole brief re-ranks for it"],
  picture: ["Next: the big picture", "Today, in one sentence"],
  brief: ["Next: your brief", "Five lines and three moves"],
  signals: ["Next: signals", "What your ranking would miss"],
  how: ["Next: how it works", "1,000+ articles, a handful of AI calls"],
  contact: ["That's today's brief", "Read the tea again any time"],
};
let thread = null;
const NS = "http://www.w3.org/2000/svg";
const svgTop = () => $("#trail").getBoundingClientRect().top + scrollY;
function contentBox(sec) {
  const wrap = sec.querySelector(".wrap") || sec;
  let top = Infinity, bottom = -Infinity;
  [...wrap.children].forEach((c) => {
    const r = c.getBoundingClientRect();
    if (!r.height || getComputedStyle(c).display === "none") return;
    top = Math.min(top, r.top); bottom = Math.max(bottom, r.bottom);
  });
  const o = scrollY - svgTop();
  return { top: top + o, bottom: bottom + o };
}
function buildTrail() {
  const back = $("#trail"), front = $("#trailF");
  if (!back || !front || !state.brief) return;
  const off = svgTop();
  const docH = document.documentElement.scrollHeight - off;
  const W = document.documentElement.clientWidth;
  for (const svg of [back, front]) { svg.setAttribute("viewBox", `0 0 ${W} ${docH}`); svg.style.height = docH + "px"; }
  const secs = [$(".hero"), ...SECTIONS.slice(1).map(([id]) => document.getElementById(id))].filter(Boolean);
  const boxes = secs.map(contentBox);
  // waypoints: the thread keeps to the page's side margin inside each section and only
  // crosses to the other margin in the gap between two sections, where nothing is written
  const wrap = document.querySelector("main .wrap");
  const wl = wrap ? wrap.getBoundingClientRect().left : 40;
  const gutter = Math.max(10, Math.min(48, wl * 0.5));
  const X = (side) => (side ? W - gutter : gutter);
  let side = 0;
  const pts = [{ x: X(0), y: boxes[0].top + 40 }];
  const signs = [];
  secs.forEach((sec, i) => {
    const b = boxes[i];
    if (i > 0) {
      const gapTop = boxes[i - 1].bottom, gapBot = b.top, gh = gapBot - gapTop;
      const gy = (gapTop + gapBot) / 2;
      pts.push({ x: X(side), y: gapTop + Math.min(30, gh * 0.15) });
      side = 1 - side;
      const sx = W * 0.5;
      pts.push({ x: sx, y: gy });
      if (gh > 120 && SIGN[sec.id]) signs.push({ x: sx, y: gy, id: sec.id });
      pts.push({ x: X(side), y: gapBot - Math.min(30, gh * 0.15) });
    }
    pts.push({ x: X(side), y: b.top + (b.bottom - b.top) * 0.5 });
  });
  pts.push({ x: X(side), y: docH - 40 });
  for (let i = 1; i < pts.length; i++) if (pts[i].y < pts[i - 1].y + 40) pts[i].y = pts[i - 1].y + 40;
  // Catmull-Rom through the waypoints, as cubic Béziers
  let d = `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] || pts[i], p1 = pts[i], p2 = pts[i + 1], p3 = pts[i + 2] || p2;
    const cx = (x) => Math.min(W - 6, Math.max(6, x));
    const c1 = { x: cx(p1.x + (p2.x - p0.x) / 6), y: p1.y + (p2.y - p0.y) / 6 };
    const c2 = { x: cx(p2.x - (p3.x - p1.x) / 6), y: p2.y - (p3.y - p1.y) / 6 };
    d += ` C ${c1.x.toFixed(1)} ${c1.y.toFixed(1)}, ${c2.x.toFixed(1)} ${c2.y.toFixed(1)}, ${p2.x.toFixed(1)} ${p2.y.toFixed(1)}`;
  }
  $$(".th-base, .th-done").forEach((p) => p.setAttribute("d", d));
  // the cut-outs: every block of text and every card, padded a little, so the thread passes behind them
  const holes = $("#tmaskHoles");
  holes.innerHTML = "";
  const o = scrollY - off;
  const blocks = $$("main h1, main h2, main h3, main h4, main p, main li, main dl, main label, main input, main .btn, main .tab, main .pill, main .card, main .panel, main .rerank, main .stream__win, main .radar, main .hero__window, footer.closing .wrap > *")
    .filter((el) => !el.closest(".card, .rerank, .stream__win, .hero__window") || el.matches(".card, .rerank, .stream__win, .hero__window"));
  const frag = document.createDocumentFragment();
  for (const el of blocks) {
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) continue;
    const rect = document.createElementNS(NS, "rect");
    const pad = 10;
    rect.setAttribute("x", (r.left - pad).toFixed(1)); rect.setAttribute("y", (r.top + o - pad).toFixed(1));
    rect.setAttribute("width", (r.width + pad * 2).toFixed(1)); rect.setAttribute("height", (r.height + pad * 2).toFixed(1));
    rect.setAttribute("rx", "14");
    frag.appendChild(rect);
  }
  holes.appendChild(frag);
  $("#tmaskAll").setAttribute("width", W); $("#tmaskAll").setAttribute("height", docH);
  // samples along the path: length, x, y (y made monotonic for the scroll lookup)
  const path = $("#trailF .th-done");
  const len = path.getTotalLength();
  const N = 1600, S = new Float32Array((N + 1) * 3);
  let maxY = -Infinity;
  for (let i = 0; i <= N; i++) {
    const l = (len * i) / N, p = path.getPointAtLength(l);
    maxY = Math.max(maxY, p.y);
    S[i * 3] = l; S[i * 3 + 1] = p.x; S[i * 3 + 2] = maxY;
  }
  $$(".th-done").forEach((p) => { p.style.strokeDasharray = `${len} ${len}`; });
  // section nodes where the thread crosses each section's top, and the signposts in the gaps
  const nodes = $("#trailNodes");
  nodes.innerHTML = signs.map((g) => `<circle class="trail__node" cx="${g.x}" cy="${g.y}" r="5"/>`).join("");
  const box = $("#signs");
  box.style.height = docH + "px";
  box.innerHTML = signs
    .map((g) => `<a class="sign" href="#${g.id}" style="left:${g.x}px;top:${g.y}px" data-y="${g.y}"><b>${esc(SIGN[g.id][0])}</b><span>${esc(SIGN[g.id][1])}</span></a>`)
    .join("");
  thread = { len, S, N, signs };
  tgtL = lengthAtY(readingY());
  curL = tgtL;
  paint(curL);
}
const readingY = () => scrollY + innerHeight * 0.55 - svgTop();
function lengthAtY(y) {
  const { S, N } = thread;
  if (y <= S[2]) return 0;
  let lo = 0, hi = N;
  while (lo < hi) { const m = (lo + hi) >> 1; if (S[m * 3 + 2] < y) lo = m + 1; else hi = m; }
  const i = Math.max(1, lo), y0 = S[(i - 1) * 3 + 2], y1 = S[i * 3 + 2];
  const t = y1 > y0 ? (y - y0) / (y1 - y0) : 1;
  return S[(i - 1) * 3] + (S[i * 3] - S[(i - 1) * 3]) * Math.min(1, Math.max(0, t));
}
let curL = 0, tgtL = 0, running = false, lastT = 0;
function paint(l) {
  if (!thread) return;
  const off = String(thread.len - l);
  $$(".th-done").forEach((p) => (p.style.strokeDashoffset = off));
  const p = thread.path || (thread.path = $("#trailF .th-done"));
  const pt = p.getPointAtLength(l);
  $("#trailDot").setAttribute("transform", `translate(${pt.x.toFixed(2)} ${pt.y.toFixed(2)})`);
  const y = pt.y;
  $$("#signs .sign").forEach((s) => s.classList.toggle("is-on", Math.abs(+s.dataset.y - y) < innerHeight * 0.45 || +s.dataset.y < y));
  $$("#trailNodes circle").forEach((c) => c.classList.toggle("is-on", +c.getAttribute("cy") <= y + 2));
}
function frame(now) {
  const dt = Math.min(0.05, (now - lastT) / 1000);
  lastT = now;
  curL += (tgtL - curL) * (1 - Math.exp(-dt * 10));   // frame-rate independent easing: smooth at 60 or 120 Hz
  if (Math.abs(tgtL - curL) < 0.4) curL = tgtL;
  paint(curL);
  if (curL !== tgtL) requestAnimationFrame(frame);
  else running = false;
}
function onScrollThread() {
  if (!thread) return;
  tgtL = lengthAtY(readingY());
  if (reduced) { curL = tgtL; paint(curL); return; }
  if (!running) { running = true; lastT = performance.now(); requestAnimationFrame(frame); }
}
function updateDock() {
  const dock = $("#dock");
  dock.classList.toggle("is-on", scrollY > innerHeight * 0.6);
  const pageTarget = scrollY + innerHeight * 0.55;
  let cur = 0;
  SECTIONS.forEach(([id], i) => { const el = id === "top" ? $(".hero") : document.getElementById(id); if (el && el.getBoundingClientRect().top + scrollY <= pageTarget) cur = i; });
  $("#dockSec").textContent = SECTIONS[cur][1];
  $("#dockStep").textContent = `${cur + 1} of ${SECTIONS.length} sections`;
  const frac = Math.min(1, scrollY / Math.max(1, document.documentElement.scrollHeight - innerHeight));
  $("#dockFill").style.strokeDashoffset = String(94.25 * (1 - frac));
}
let movingT = 0;
addEventListener("scroll", () => {
  onScrollThread();
  updateDock();
  const dock = $("#dock");
  if (!dock.contains(document.activeElement)) dock.classList.add("is-moving");
  clearTimeout(movingT);
  movingT = setTimeout(() => dock.classList.remove("is-moving"), 450);
}, { passive: true });
let trailT = 0, lastH = 0, lastW = 0;
const rebuild = () => { clearTimeout(trailT); trailT = setTimeout(() => { thread = null; buildTrail(); updateDock(); }, 150); };
addEventListener("resize", rebuild);
new ResizeObserver(() => {
  const h = document.documentElement.scrollHeight, w = document.documentElement.clientWidth;
  if (h !== lastH || w !== lastW) { lastH = h; lastW = w; rebuild(); }
}).observe(document.body);

// dock buttons drive the same controls as the toolbar, and mirror their state
$("#dockListen").addEventListener("click", () => $("#listenBtn").click());
$("#dockRefresh").addEventListener("click", () => $("#refreshBtn").click());
new MutationObserver(() => {
  $("#dockListen").setAttribute("aria-pressed", $("#listenBtn").getAttribute("aria-pressed"));
  $("#dockListen span").textContent = $("#listenBtn").getAttribute("aria-pressed") === "true" ? "Stop" : "Listen";
  $("#dockRefresh").classList.toggle("is-busy", $("#refreshBtn").classList.contains("is-busy"));
  $("#dockRefresh span").textContent = $("#refreshBtn").classList.contains("is-busy") ? "Refreshing" : "Refresh";
}).observe($(".nav__actions"), { subtree: true, attributes: true, childList: true, characterData: true });
$("#dockPause").addEventListener("click", (e) => {
  const on = !document.documentElement.classList.contains("calm");
  document.documentElement.classList.toggle("calm", on);
  e.currentTarget.setAttribute("aria-pressed", String(on));
  e.currentTarget.setAttribute("aria-label", on ? "Play animations" : "Pause animations");
});

// ---------------------------------------------------------------- refresh countdown (beside the pipeline heading)
function tickClock() {
  if (!state.brief) return;
  tickNavTimer();
  const k = schedule(), span = k.span;
  const left = Math.max(0, k.next - k.now);
  const h = Math.floor(left / 3600e3), m = Math.floor((left % 3600e3) / 60e3), sec = Math.floor((left % 60e3) / 1000);
  $("#clockT").textContent = k.due ? "being written" : `${h} h ${String(m).padStart(2, "0")} m ${String(sec).padStart(2, "0")} s`;
  $("#clockFill").style.strokeDashoffset = String(326.7 * (left / span));
  const ticks = $("#clockTicks");
  if (!ticks.childElementCount) {
    ticks.innerHTML = Array.from({ length: 60 }, (_, i) => {
      const a = (i / 60) * Math.PI * 2, r1 = 40, r2 = i % 5 ? 43 : 45;
      return `<line x1="${60 + r1 * Math.cos(a)}" y1="${60 + r1 * Math.sin(a)}" x2="${60 + r2 * Math.cos(a)}" y2="${60 + r2 * Math.sin(a)}"/>`;
    }).join("");
  }
  const sNow = new Date().getSeconds();
  [...ticks.children].forEach((l, i) => l.classList.toggle("on", i <= sNow));
}
setInterval(tickClock, 1000);

// ---------------------------------------------------------------- boot
async function boot() {
  let brief;
  try { brief = await fetch(`data/brief-latest.json?t=${Date.now()}`, { cache: "no-store" }).then((r) => r.json()); }
  catch { brief = await fetch("data/sample-brief.json").then((r) => r.json()); }
  if (store.get("edition", null) !== brief.generated_at) {
    state.hidden.clear();
    store.set("hidden", []);
    store.set("edition", brief.generated_at);
  }
  state.brief = brief;
  // the mode shown at load is there on the first frame
  $("#tab-tea").setAttribute("aria-selected", String(state.mode === "tea"));
  $("#tab-full").setAttribute("aria-selected", String(state.mode === "full"));
  $("#panel-tea").hidden = state.mode !== "tea";
  $("#panel-full").hidden = state.mode !== "full";
  renderAll();
  tickClock();
  await renderStatement();
  // the kit, on finished markup
  await import("./assets/system.js");
  await Promise.all([import("./assets/motion/motion.js"), import("./assets/layout/layout.js"), import("./assets/diagrams/mount.js")]);
  momentsMod = await import("./assets/moments/moments.js");
  buildTrail();
  updateDock();
  setInterval(() => { renderStatus(); $("#pillUpdated").textContent = `Updated ${timeAgo(state.brief.generated_at)}`; }, 60000);
  if (location.hostname !== "localhost") keepFresh();
}
boot();

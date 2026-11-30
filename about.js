// About page interactions: spotlight, name weight wave, parallax card, magnetic buttons,
// glow cards, count-ups, timeline progress, reveals. All rAF-driven, reduced-motion aware.
const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
const fine = matchMedia("(hover: hover) and (pointer: fine)").matches;
document.documentElement.classList.add("js");

// split the name into letters, keeping words together
const nameEl = document.getElementById("abName");
let chars = [];
if (nameEl) {
  const words = nameEl.textContent.trim().split(/\s+/);
  let i = 0;
  nameEl.innerHTML = words.map(w =>
    `<span class="w" aria-hidden="true">${[...w].map(c => `<span class="ch" style="--i:${i++}">${c}</span>`).join("")}</span>`
  ).join(" ");
  chars = [...nameEl.querySelectorAll(".ch")];
}

// pointer state, smoothed in one loop
let mx = innerWidth * 0.7, my = innerHeight * 0.3, sx = mx, sy = my, raf = 0, last = 0;
const spot = document.getElementById("spot");
const card = document.getElementById("abCard");
const layers = card ? [...card.querySelectorAll(".layer")] : [];

function loop(now) {
  const dt = Math.min(0.05, (now - (last || now)) / 1000); last = now;
  const k = 1 - Math.exp(-dt * 12);
  sx += (mx - sx) * k; sy += (my - sy) * k;
  if (spot) { spot.style.setProperty("--mx", sx + "px"); spot.style.setProperty("--my", sy + "px"); }

  // name: letters near the cursor get heavier and lift slightly
  if (chars.length) {
    for (const c of chars) {
      const r = c.getBoundingClientRect();
      const d = Math.hypot(sx - (r.left + r.width / 2), sy - (r.top + r.height / 2));
      const t = Math.max(0, 1 - d / 260);
      c.style.setProperty("--w", Math.round(420 + t * 280));
      c.style.setProperty("--ty", (-t * 6).toFixed(2) + "px");
      c.classList.toggle("hot", t > 0.72);
    }
  }

  // photo card parallax around its centre
  if (card) {
    const r = card.getBoundingClientRect();
    const nx = Math.max(-1, Math.min(1, (sx - (r.left + r.width / 2)) / (innerWidth / 2)));
    const ny = Math.max(-1, Math.min(1, (sy - (r.top + r.height / 2)) / (innerHeight / 2)));
    for (const l of layers) {
      const d = +l.dataset.depth || 1;
      l.style.transform = `translate3d(${(nx * d * 8).toFixed(2)}px, ${(ny * d * 8).toFixed(2)}px, 0)`;
    }
  }
  if (Math.abs(mx - sx) + Math.abs(my - sy) > 0.4) raf = requestAnimationFrame(loop);
  else { raf = 0; last = 0; }
}
function kick() { if (!raf) raf = requestAnimationFrame(loop); }

if (fine && !reduce) {
  addEventListener("pointermove", e => { mx = e.clientX; my = e.clientY; kick(); }, { passive: true });
  addEventListener("scroll", kick, { passive: true });

  // magnetic buttons
  document.querySelectorAll(".magnet").forEach(b => {
    b.addEventListener("pointermove", e => {
      const r = b.getBoundingClientRect();
      const x = (e.clientX - r.left - r.width / 2) * 0.25, y = (e.clientY - r.top - r.height / 2) * 0.35;
      b.style.transform = `translate(${x}px, ${y}px)`;
    });
    b.addEventListener("pointerleave", () => { b.style.transform = ""; });
  });

  // glow that follows the cursor inside cards
  document.querySelectorAll(".glow").forEach(g => {
    g.addEventListener("pointermove", e => {
      const r = g.getBoundingClientRect();
      g.style.setProperty("--gx", e.clientX - r.left + "px");
      g.style.setProperty("--gy", e.clientY - r.top + "px");
    });
  });

  // closing band light
  const close = document.querySelector(".ab-close");
  close?.addEventListener("pointermove", e => {
    const r = close.getBoundingClientRect();
    close.style.setProperty("--cx", e.clientX - r.left + "px");
    close.style.setProperty("--cy", e.clientY - r.top + "px");
  });
} else if (!reduce && chars.length) {
  // touch: a slow weight wave across the name instead of the cursor
  let t0 = performance.now();
  const wave = now => {
    const t = (now - t0) / 1000;
    chars.forEach((c, i) => {
      const v = (Math.sin(t * 1.6 - i * 0.45) + 1) / 2;
      c.style.setProperty("--w", Math.round(420 + v * 300));
    });
    requestAnimationFrame(wave);
  };
  setTimeout(() => requestAnimationFrame(wave), 1200);
}

// reveals
const rvTargets = document.querySelectorAll(".ab-h2, .stat, .tl__item, .way, .ab-big, .ab-close .ab-ctas");
rvTargets.forEach((el, i) => { el.classList.add("rv"); el.style.setProperty("--d", (i % 4) * 80 + "ms"); });
const io = new IntersectionObserver(es => es.forEach(e => {
  if (!e.isIntersecting) return;
  e.target.classList.add("in");
  io.unobserve(e.target);
  e.target.querySelectorAll?.("[data-count]").forEach(countUp);
  if (e.target.matches("[data-count]")) countUp(e.target);
}), { threshold: 0.2, rootMargin: "0px 0px -8% 0px" });
rvTargets.forEach(el => reduce ? el.classList.add("in") : io.observe(el));

// count-ups
function countUp(b) {
  if (b.dataset.done) return; b.dataset.done = 1;
  const to = +b.dataset.count, suf = b.dataset.suffix || "", sep = b.dataset.sep;
  const fmt = n => (sep ? n.toLocaleString("en-IN") : n) + suf;
  if (reduce) { b.textContent = fmt(to); return; }
  const t0 = performance.now(), dur = 1400;
  const step = now => {
    const p = Math.min(1, (now - t0) / dur), e = 1 - Math.pow(1 - p, 4);
    b.textContent = fmt(Math.round(to * e));
    if (p < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}
document.querySelectorAll(".stat b[data-count]").forEach(b => {
  const io2 = new IntersectionObserver(es => { if (es[0].isIntersecting) { countUp(b); io2.disconnect(); } }, { threshold: 0.5 });
  io2.observe(b);
});

// timeline progress line + active dots
const tl = document.getElementById("tl");
const items = tl ? [...tl.querySelectorAll(".tl__item")] : [];
let tlTick = false;
function tlUpdate() {
  tlTick = false;
  if (!tl) return;
  const r = tl.getBoundingClientRect(), line = innerHeight * 0.6;
  const p = Math.max(0, Math.min(1, (line - r.top) / r.height));
  tl.style.setProperty("--tl", p.toFixed(4));
  let cur = null;
  items.forEach(it => { const on = it.getBoundingClientRect().top + 30 < line; it.classList.toggle("on", on); if (on) cur = it; });
  const lbl = document.getElementById("jrStep"), txt = (cur || items[0])?.dataset.short;
  if (lbl && txt && lbl.textContent !== txt) {
    if (reduce) lbl.textContent = txt;
    else { lbl.classList.add("swap"); clearTimeout(lbl._t); lbl._t = setTimeout(() => { lbl.textContent = txt; lbl.classList.remove("swap"); }, 200); }
    document.querySelectorAll("#jrStage .jr__logo").forEach(l => {
      const on = l.dataset.k === txt;
      if (l.classList.contains("is-on") && !on) { l.classList.add("is-out"); setTimeout(() => l.classList.remove("is-out"), 500); }
      l.classList.toggle("is-on", on);
    });
  }
}
addEventListener("scroll", () => { if (!tlTick) { tlTick = true; requestAnimationFrame(tlUpdate); } }, { passive: true });
addEventListener("resize", tlUpdate);
tlUpdate();

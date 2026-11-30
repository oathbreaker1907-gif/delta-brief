// Free, local story clustering (no API calls). TF-IDF over headline + snippet,
// single-pass "leader" clustering on cosine similarity. Good enough to collapse
// ~1,000 articles into ~100 stories in well under a second.

const STOP = new Set(
  `a an the and or but if of to in on at by for with from as is are was were be been being this that these those it its into over after before about than then so such not no new says say said will would could can may might has have had do does did up out more most less very just also how why what who when where which while amid via vs per your our their his her they them we you i he she us news report reports update live latest today week year years day days inc ltd co company companies`.split(/\s+/)
);

export function tokenize(text) {
  return (text || "")
    .toLowerCase()
    .replace(/&[a-z]+;/g, " ")
    .replace(/[^a-z0-9$%.\- ]/g, " ")
    .split(/\s+/)
    .map((w) => w.replace(/^[.\-]+|[.\-]+$/g, ""))
    .filter((w) => w.length > 2 && !STOP.has(w) && !/^\d+$/.test(w));
}

function bigrams(tokens) {
  const out = [];
  for (let i = 0; i < tokens.length - 1; i++) out.push(tokens[i] + "_" + tokens[i + 1]);
  return out;
}

export function buildVectors(docs) {
  // docs: [{ title, snippet }]
  const tf = docs.map((d) => {
    const t = tokenize(d.title);
    const s = tokenize(d.snippet).slice(0, 40);
    const m = new Map();
    const add = (w, wt) => m.set(w, (m.get(w) || 0) + wt);
    t.forEach((w) => add(w, 2)); // headline words count double
    bigrams(t).forEach((w) => add(w, 2.5));
    s.forEach((w) => add(w, 0.5));
    return m;
  });
  const df = new Map();
  tf.forEach((m) => m.forEach((_, w) => df.set(w, (df.get(w) || 0) + 1)));
  const N = docs.length;
  return tf.map((m) => {
    const v = new Map();
    let norm = 0;
    m.forEach((c, w) => {
      const idf = Math.log((N + 1) / ((df.get(w) || 0) + 1)) + 1;
      const x = c * idf;
      v.set(w, x);
      norm += x * x;
    });
    norm = Math.sqrt(norm) || 1;
    v.forEach((x, w) => v.set(w, x / norm));
    return v;
  });
}

export function cosine(a, b) {
  if (a.size > b.size) [a, b] = [b, a];
  let s = 0;
  a.forEach((x, w) => {
    const y = b.get(w);
    if (y) s += x * y;
  });
  return s;
}

function normalize(v) {
  let n = 0;
  v.forEach((x) => (n += x * x));
  n = Math.sqrt(n) || 1;
  const out = new Map();
  v.forEach((x, w) => out.set(w, x / n));
  return out;
}

/** Returns array of clusters: { members: [idx], centroid: Map } */
export function clusterArticles(vectors, threshold = 0.2, mergeThreshold = 0.3) {
  const clusters = [];
  // inverted index from term -> cluster ids, keeps this ~O(n * avg candidates)
  const inv = new Map();
  vectors.forEach((v, i) => {
    const cand = new Set();
    v.forEach((_, w) => (inv.get(w) || []).forEach((c) => cand.add(c)));
    let best = -1,
      bestSim = 0;
    cand.forEach((c) => {
      const sim = cosine(v, clusters[c].centroid);
      if (sim > bestSim) {
        bestSim = sim;
        best = c;
      }
    });
    if (best >= 0 && bestSim >= threshold) {
      const cl = clusters[best];
      cl.members.push(i);
      const sum = new Map(cl.sum);
      v.forEach((x, w) => sum.set(w, (sum.get(w) || 0) + x));
      cl.sum = sum;
      cl.centroid = normalize(sum);
      v.forEach((_, w) => {
        const arr = inv.get(w) || [];
        if (!arr.includes(best)) arr.push(best);
        inv.set(w, arr);
      });
    } else {
      const id = clusters.length;
      clusters.push({ members: [i], sum: new Map(v), centroid: v });
      v.forEach((_, w) => {
        const arr = inv.get(w) || [];
        arr.push(id);
        inv.set(w, arr);
      });
    }
  });
  // second pass: merge clusters whose centroids are close (catches order effects)
  let merged = true;
  while (merged) {
    merged = false;
    outer: for (let i = 0; i < clusters.length; i++) {
      for (let j = i + 1; j < clusters.length; j++) {
        if (cosine(clusters[i].centroid, clusters[j].centroid) >= mergeThreshold) {
          const a = clusters[i], b = clusters[j];
          a.members.push(...b.members);
          b.sum.forEach((x, w) => a.sum.set(w, (a.sum.get(w) || 0) + x));
          a.centroid = normalize(a.sum);
          clusters.splice(j, 1);
          merged = true;
          break outer;
        }
      }
    }
  }
  return clusters;
}

export function topTerms(centroid, n = 12) {
  return [...centroid.entries()].sort((a, b) => b[1] - a[1]).slice(0, n).map(([w]) => w);
}

export function termOverlap(a, b) {
  const A = new Set(a),
    B = new Set(b);
  let inter = 0;
  A.forEach((w) => B.has(w) && inter++);
  return inter / Math.max(1, Math.min(A.size, B.size));
}

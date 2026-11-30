// Vercel serverless function: on-demand refresh via the GitHub Actions workflow.
//   POST /api/refresh            -> starts a run (unless one is running or one just finished)
//   GET  /api/refresh            -> status of the latest run
//   GET  /api/refresh?brief=1    -> the latest brief straight from the repo (no redeploy wait)
// Needs GH_TOKEN (fine-grained token: Actions read & write, Contents read on this repo).
// The repo comes from GH_REPO ("owner/name") or Vercel's automatic git env vars.

const WORKFLOW = "refresh.yml";
const COOLDOWN_MIN = 5;

function repo() {
  if (process.env.GH_REPO) return process.env.GH_REPO;
  const o = process.env.VERCEL_GIT_REPO_OWNER, s = process.env.VERCEL_GIT_REPO_SLUG;
  return o && s ? `${o}/${s}` : null;
}

async function gh(path, init = {}) {
  const res = await fetch(`https://api.github.com/repos/${repo()}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${process.env.GH_TOKEN}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "delta-brief",
      ...(init.headers || {}),
    },
  });
  return res;
}

async function latestRun() {
  const res = await gh(`/actions/workflows/${WORKFLOW}/runs?per_page=1`);
  if (!res.ok) throw Object.assign(new Error(`GitHub said ${res.status} when reading runs.`), { status: res.status });
  const run = (await res.json()).workflow_runs?.[0];
  if (!run) return null;
  return {
    id: run.id,
    status: run.status, // queued | in_progress | completed
    conclusion: run.conclusion, // success | failure | cancelled | null
    started_at: run.run_started_at || run.created_at,
    updated_at: run.updated_at,
    url: run.html_url,
  };
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (!process.env.GH_TOKEN || !repo()) {
    return res.status(501).json({ error: "On-demand refresh isn't connected yet. Add GH_TOKEN in the hosting settings.", code: "not_configured" });
  }
  try {
    if (req.method === "GET") {
      const q = req.query || Object.fromEntries(new URL(req.url, "http://x").searchParams);
      if (q.brief) {
        const r = await gh(`/contents/data/brief-latest.json?ref=main`, { headers: { Accept: "application/vnd.github.raw+json" } });
        if (!r.ok) return res.status(502).json({ error: "Couldn't read the latest brief from GitHub." });
        res.setHeader("Content-Type", "application/json");
        return res.status(200).send(await r.text());
      }
      return res.status(200).json({ run: await latestRun() });
    }

    if (req.method !== "POST") {
      res.setHeader("Allow", "GET, POST");
      return res.status(405).json({ error: "Use GET or POST." });
    }

    const run = await latestRun();
    if (run && run.status !== "completed") return res.status(200).json({ state: "running", run });
    if (run && run.conclusion === "success" && Date.now() - new Date(run.updated_at).getTime() < COOLDOWN_MIN * 60e3) {
      return res.status(200).json({ state: "fresh", run });
    }
    const d = await gh(`/actions/workflows/${WORKFLOW}/dispatches`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ref: "main" }),
    });
    if (d.status !== 204) {
      const t = await d.text();
      return res.status(502).json({ error: `GitHub refused to start the refresh (${d.status}). Check the token's Actions permission.`, detail: t.slice(0, 200) });
    }
    return res.status(202).json({ state: "started", previous: run?.id || null });
  } catch (e) {
    return res.status(502).json({ error: e.message || "Couldn't reach GitHub." });
  }
}

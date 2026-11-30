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
      "User-Agent": "spilld",
      ...(init.headers || {}),
    },
  });
  return res;
}

// Turns a GitHub error into a sentence that says what to fix.
function explain(status, body, doing) {
  const r = repo();
  let msg = "";
  try { msg = JSON.parse(body).message || ""; } catch {}
  if (status === 401) return { error: `GitHub rejected the token, so it couldn't ${doing}. It has expired or was copied wrong: make a new one, paste it into GH_TOKEN on Vercel, then redeploy.`, code: "bad_token" };
  if (status === 404) return { error: `GitHub can't see ${r} with this token, so it couldn't ${doing}. Give the token access to ${r}, or set GH_REPO on Vercel to the right owner/name.`, code: "no_repo" };
  if (status === 403 || /not accessible/i.test(msg)) return { error: `The token can read ${r} but isn't allowed to ${doing}. On GitHub, edit the token and set Actions to "Read and write" for ${r}.`, code: "no_actions_write" };
  if (status === 422) return { error: `GitHub couldn't ${doing}: ${msg || "the workflow file or branch name doesn't match"}.`, code: "bad_workflow" };
  return { error: `GitHub said ${status} when trying to ${doing}${msg ? `: ${msg}` : ""}.`, code: "github" };
}

async function latestRun() {
  const res = await gh(`/actions/workflows/${WORKFLOW}/runs?per_page=1`);
  if (!res.ok) { const e = explain(res.status, await res.text(), "read the refresh runs"); throw Object.assign(new Error(e.error), { status: res.status, code: e.code }); }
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
      if (q.check) {
        // GET /api/refresh?check=1 : checks each permission the refresh needs, without starting anything
        const out = { repo: repo(), token: "set" };
        const rr = await gh("");
        out.repo_access = rr.ok ? "ok" : explain(rr.status, await rr.text(), "read the repo").error;
        const ra = await gh(`/actions/workflows/${WORKFLOW}`);
        out.actions_read = ra.ok ? "ok" : explain(ra.status, await ra.text(), "read the workflow").error;
        const rc = await gh(`/contents/data/brief-latest.json?ref=main`, { method: "HEAD" });
        out.contents_read = rc.ok ? "ok" : `GitHub said ${rc.status}`;
        out.note = "Actions write can only be tested by starting a run: press Refresh on the site.";
        return res.status(200).json(out);
      }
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
      return res.status(502).json({ ...explain(d.status, t, "start the refresh"), detail: t.slice(0, 300) });
    }
    return res.status(202).json({ state: "started", previous: run?.id || null });
  } catch (e) {
    return res.status(502).json({ error: e.message || "Couldn't reach GitHub.", code: e.code || "network" });
  }
}

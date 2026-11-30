# Spilld: the daily news brief for Media.net's leaders

Prototype for the Media.net APM case study (topic 2: summarise 1,000+ daily news articles for executives).

Spilld turns 1,000+ articles a day into what changed for Media.net's CEO, Head of Sales and CFO, in two modes: **The tea** (a 2-minute digest: the big picture, five lines, three moves) and **Full receipts** (a 10-minute read: every story with what happened, why it matters to that role, what to watch and every source).

The design follows the taste skill's system (`assets/`, dealt palette green-black-bone, Geist, centred hero, word-highlight moment). Gemini runs with Google Search grounding when the model allows it (`GEMINI_SEARCH=0` turns it off) and falls back to the RSS sources otherwise.

## What it does

| Feature | Where |
|---|---|
| 1,000+ articles a day from ~50 RSS feeds (Google News queries plus ad-tech trade press) | `scripts/feeds.mjs` |
| Local TF-IDF clustering into stories, so Gemini sees ~60 stories, not 1,000 articles (about 99% fewer calls) | `scripts/cluster.mjs` |
| One Gemini triage call: topic, IAB category, importance, relevance per persona, noise and duplicate flags | `scripts/pipeline.mjs` |
| Deep summaries with numbered citations, consensus check (consistent / contested / single source), so-what and a team question per persona | `scripts/pipeline.mjs` |
| Story memory across runs: "Day 4" badges and "New today" deltas | `data/stories-memory.json` |
| Persona switch (CEO / Head of Sales / CFO) re-ranks the brief | `app.js` |
| Time budget (2 / 5 / 15 min) re-flows depth and story count | `app.js` |
| Quiet signal (low coverage, high relevance) and Outside your bubble (anti filter-bubble) | `app.js` |
| Listen mode (browser text-to-speech), Dig deeper / Not relevant feedback that tunes topic weights | `app.js` |
| Live lab: run any article URL or text through Gemini, matched against today's stories | `api/analyze.js` |
| Persona chooser with role context (first visit, switch any time) | `app.js` |
| Refresh button: starts the GitHub workflow on demand and swaps in the new brief | `api/refresh.js` |

## How it stays fresh

A GitHub Actions workflow (`.github/workflows/refresh.yml`) runs the pipeline every 6 hours, commits the new `data/brief-latest.json`, and Vercel redeploys automatically. No server or database is needed, and everything runs on free tiers.

```
GitHub Actions (cron, every 6 h)
  └─ fetch RSS → dedupe → cluster → Gemini triage → Gemini summaries → story memory
       └─ commit data/*.json ──► Vercel redeploys ──► static site + /api/analyze
```

## Deploy (free)

1. **Gemini key.** Create one at https://aistudio.google.com/apikey.
2. **GitHub.** Create a new repository and push this folder to it (include the hidden `.github` folder).
3. **Secret for the scheduler.** In the repo, go to Settings → Secrets and variables → Actions → New repository secret and add `GEMINI_API_KEY`.
4. **Let the bot commit.** Settings → Actions → General → Workflow permissions → Read and write.
5. **First live run.** On the Actions tab, open *Refresh brief* → Run workflow. In about 2 minutes a "Brief refresh" commit appears.
6. **Vercel.** At https://vercel.com, sign in with GitHub → Add New → Project → import the repo. Use framework preset "Other". Add an environment variable `GEMINI_API_KEY`, then Deploy.

**On-demand refresh (optional).** Create a fine-grained GitHub token limited to this repo with *Actions: Read and write* and *Contents: Read-only*, then add it in Vercel as `GH_TOKEN` and redeploy. Without it, the Refresh button explains that it isn't connected.

To pin a model, add a repository variable `GEMINI_MODEL` (and the same Vercel env var), e.g. `gemini-2.5-flash`. The default tries `gemini-flash-latest`, then falls back to other Flash models.

## Run locally

```bash
npm install
npm run pipeline:mock        # offline test with fixtures, no key needed
GEMINI_API_KEY=... npm run pipeline   # real run
GEMINI_API_KEY=... npm run dev        # http://localhost:3000
```

Until the first live run, the site shows a clearly labelled sample edition (`data/sample-brief.json`).

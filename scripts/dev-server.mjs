// Local preview: node scripts/dev-server.mjs  ->  http://localhost:3000
// Serves the static site and /api/analyze (needs GEMINI_API_KEY for real answers).
import http from "node:http";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import analyze from "../api/analyze.js";
import refresh from "../api/refresh.js";
const API = { "/api/analyze": analyze, "/api/refresh": refresh };

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TYPES = { ".html": "text/html", ".css": "text/css", ".js": "text/javascript", ".json": "application/json", ".svg": "image/svg+xml" };

http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://x");
  if (API[url.pathname]) {
    let body = "";
    for await (const c of req) body += c;
    const r = {
      status(c) { res.statusCode = c; return r; },
      setHeader: (k, v) => res.setHeader(k, v),
      json(o) { res.setHeader("Content-Type", "application/json"); res.end(JSON.stringify(o)); },
      send(t) { res.end(t); },
    };
    return API[url.pathname]({ method: req.method, body, url: req.url, query: Object.fromEntries(url.searchParams) }, r);
  }
  const p = path.join(ROOT, url.pathname === "/" ? "index.html" : decodeURIComponent(url.pathname));
  if (!p.startsWith(ROOT)) { res.statusCode = 403; return res.end(); }
  try {
    const data = await fs.readFile(p);
    res.setHeader("Content-Type", TYPES[path.extname(p)] || "application/octet-stream");
    res.end(data);
  } catch { res.statusCode = 404; res.end("Not found"); }
}).listen(process.env.PORT || 3000, () => console.log("Spilld preview on http://localhost:" + (process.env.PORT || 3000)));

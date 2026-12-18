import { createServer } from "node:http";
import { createReadStream, mkdirSync, readFileSync, statSync } from "node:fs";
import { networkInterfaces } from "node:os";
import { dirname, extname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { roomApi, purgeExpired } from "./lib/room-api.mjs";
import { musicSearch } from "./lib/music-search.mjs";

const projectRoot = dirname(fileURLToPath(import.meta.url));
const localSettings = resolve(projectRoot, ".env.local");
if (statSync(localSettings, {throwIfNoEntry:false})?.isFile()) process.loadEnvFile(localSettings);
const publicRoot = resolve(projectRoot, "public");
const catalog = JSON.parse(readFileSync(resolve(publicRoot, "tracks.json"), "utf8"));
const durations = catalog.map(track => track.duration);
const sqlitePath = process.env.DUET_DB || ":memory:";
if (sqlitePath !== ":memory:") mkdirSync(dirname(sqlitePath), { recursive: true });
const sqlite = new DatabaseSync(sqlitePath);
const migrationDirectory = resolve(projectRoot, "drizzle");
const journal = JSON.parse(readFileSync(resolve(migrationDirectory, "meta/_journal.json"), "utf8"));
sqlite.exec("CREATE TABLE IF NOT EXISTS local_migrations (tag TEXT PRIMARY KEY)");
for (const entry of journal.entries) {
  if (sqlite.prepare("SELECT 1 FROM local_migrations WHERE tag=?").get(entry.tag)) continue;
  sqlite.exec("BEGIN IMMEDIATE");
  try {
    sqlite.exec(readFileSync(resolve(migrationDirectory, entry.tag + ".sql"), "utf8"));
    sqlite.prepare("INSERT INTO local_migrations (tag) VALUES (?)").run(entry.tag);
    sqlite.exec("COMMIT");
  } catch (error) {
    sqlite.exec("ROLLBACK");
    throw error;
  }
}
const db = { first: (sql, params) => sqlite.prepare(sql).get(...params) };
setInterval(()=>purgeExpired(db).catch(()=>console.warn("Room cleanup pending")),5000).unref();
const types = {
  ".apk": "application/vnd.android.package-archive",
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".json": "application/json", ".webmanifest": "application/manifest+json",
  ".svg": "image/svg+xml", ".flac": "audio/flac", ".m4a": "audio/mp4", ".mp3": "audio/mpeg",
  ".webp": "image/webp", ".png": "image/png", ".jpg": "image/jpeg", ".ico": "image/x-icon", ".woff2": "font/woff2",
};

async function api(req, url, res) {
  const chunks = [];
  let length = 0;
  for await (const chunk of req) {
    length += chunk.length;
    if (length > 524288) {
      res.writeHead(413).end();
      return;
    }
    chunks.push(chunk);
  }
  const controller = new AbortController();
  res.on("close", () => controller.abort());
  const request = new Request(url, { method: req.method, signal: controller.signal, headers: { "X-Duet-Key":req.headers["x-duet-key"]||"", "Content-Type": req.headers["content-type"] || "" },
    body: req.method === "POST" ? Buffer.concat(chunks) : undefined });
  const response = await roomApi(request, db, durations);
  res.writeHead(response.status, Object.fromEntries(response.headers)).end(await response.text());
}

function rangeBounds(header, size) {
  const matches = /^bytes=(\d*)-(\d*)$/.exec(header);
  if (!matches || (!matches[1] && !matches[2])) return null;
  const from = matches[1] ? Number(matches[1]) : Math.max(0, size - Number(matches[2]));
  const to = matches[1] && matches[2] ? Math.min(size - 1, Number(matches[2])) : size - 1;
  return Number.isSafeInteger(from) && from <= to ? { start: from, end: to } : null;
}

function inviteOrigin(port) {
  const adapters = Object.entries(networkInterfaces());
  // Prefer the physical wireless or wired adapter on PCs with VPN or VM adapters.
  const networks = adapters.sort(([first], [second]) =>
    Number(/^(wi-?fi|wlan|en\d|ethernet)/i.test(second)) -
    Number(/^(wi-?fi|wlan|en\d|ethernet)/i.test(first)));
  const addresses = networks.flatMap(([, entries]) => entries || [])
    .filter(net => net.family === "IPv4" && !net.internal);
  const lan = addresses.find(net => /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(net.address)) || addresses[0];
  return lan ? "http://" + lan.address + ":" + port : null;
}

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url || "/", "http://localhost");
    if (url.pathname === "/api/search" && req.method === "GET") {
      const response = await musicSearch(url, process.env.JAMENDO_CLIENT_ID,catalog,process.env.YOUTUBE_API_KEY);
      res.writeHead(response.status, Object.fromEntries(response.headers)).end(await response.text());
      return;
    }
    if (url.pathname === "/api/rooms") return await api(req, url, res);
    if (url.pathname === "/api/invite-origin" && req.method === "GET") {
      const origin = host === "0.0.0.0" ? inviteOrigin(server.address().port) : null;
      return res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" })
        .end(JSON.stringify({ origin }));
    }
    if (req.method !== "GET" && req.method !== "HEAD") return res.writeHead(405).end();
    let pathname;
    try { pathname = decodeURIComponent(url.pathname); }
    catch { return res.writeHead(400).end(); }
    if (/[\\:\0]/.test(pathname)) return res.writeHead(400).end();
    const file = resolve(publicRoot, "." + (pathname === "/" ? "/index.html" : pathname));
    if (!file.startsWith(publicRoot + sep)) return res.writeHead(404).end();
    const stat = statSync(file, { throwIfNoEntry: false });
    if (!stat?.isFile()) return res.writeHead(404).end();
    const headers = { "Content-Type": types[extname(file)] || "application/octet-stream", "Accept-Ranges": "bytes", "Content-Length": stat.size };
    let bounds;
    if (req.headers.range) {
      bounds = rangeBounds(req.headers.range, stat.size);
      if (!bounds) return res.writeHead(416, { "Content-Range": "bytes */" + stat.size }).end();
      headers["Content-Range"] = "bytes " + bounds.start + "-" + bounds.end + "/" + stat.size;
      headers["Content-Length"] = bounds.end - bounds.start + 1;
    }
    res.writeHead(bounds ? 206 : 200, headers);
    if (req.method === "HEAD") return res.end();
    const stream = createReadStream(file, bounds);
    res.on("close", () => stream.destroy());
    stream.on("error", () => res.destroy()).pipe(res);
  } catch (error) {
    console.error("Request failed");
    if (!res.headersSent) res.writeHead(500, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ error: "Could not complete the request." }));
  }
});

const port = Number(process.env.PORT || 4173);
const host = process.env.HOST || "127.0.0.1";
server.listen(port, host, () => {
  const address = server.address();
  console.log("Duet FM · http://localhost:" + address.port);
  if (host === "0.0.0.0") {
    for (const net of Object.values(networkInterfaces()).flat()) {
      if (net?.family === "IPv4" && !net.internal) console.log("LAN · http://" + net.address + ":" + address.port);
    }
  }
});

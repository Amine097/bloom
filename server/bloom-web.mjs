#!/usr/bin/env node
// Bloom on the web: the exam preparation, from any device, behind a password.
//
// Serves the interface (ui/, public code) and a small API whose data never leaves this server
// except to a signed-in device:
//   POST /api/login {password}      → sets the session cookie (HttpOnly, Secure, 180 days)
//   POST /api/logout
//   GET  /api/me                    → { ok: true } when signed in
//   GET  /api/prep/bank             → the question bank (exams, courses, questions)
//   GET  /api/prep/state            → her progress
//   PUT  /api/prep/state  {prep}    → merged with what the server has (nothing is ever lost), returned
// The Mac app signs in with `Authorization: Bearer <app token>` instead of the cookie.
//
// Configuration (environment): BLOOM_WEB_DATA (data folder), BLOOM_WEB_PORT (default 3190),
// BLOOM_WEB_UI (the ui/ folder). In the data folder: config.json { passwordHash, appTokenHash },
// bank.json, state.json, sessions.json, backups/. Make config.json with `node bloom-web.mjs --set-password`.

import { createServer } from "node:http";
import { readFileSync, writeFileSync, existsSync, mkdirSync, renameSync, readdirSync, unlinkSync, statSync } from "node:fs";
import { join, normalize, extname, dirname } from "node:path";
import { randomBytes, scryptSync, timingSafeEqual, createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { mergePrep, normPrep } from "../ui/js/prep-mastery.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const DATA = process.env.BLOOM_WEB_DATA || join(HERE, "data");
const UI = process.env.BLOOM_WEB_UI || join(HERE, "..", "ui");
const PORT = Number(process.env.BLOOM_WEB_PORT || 3190);
const HOST = process.env.BLOOM_WEB_HOST || "127.0.0.1";
const SESSION_DAYS = 180;
const MAX_BODY = 8 * 1024 * 1024;

mkdirSync(join(DATA, "backups"), { recursive: true });
const file = name => join(DATA, name);
const readJson = (name, dflt) => { try { return JSON.parse(readFileSync(file(name), "utf8")); } catch { return dflt; } };
/** Writes through a temporary file, so a crash never leaves half a file. */
function writeJson(name, value) {
  const tmp = file(`${name}.tmp`);
  writeFileSync(tmp, JSON.stringify(value));
  renameSync(tmp, file(name));
}

// ---- password and tokens

const hashPw = (pw, salt = randomBytes(16).toString("hex")) => `${salt}:${scryptSync(pw, salt, 64).toString("hex")}`;
function checkPw(pw, stored) {
  if (!stored || typeof pw !== "string" || pw.length > 200) return false;
  const [salt, hex] = stored.split(":");
  const a = scryptSync(pw, salt, 64), b = Buffer.from(hex, "hex");
  return a.length === b.length && timingSafeEqual(a, b);
}
const sha = s => createHash("sha256").update(s).digest("hex");

if (process.argv.includes("--set-password")) {
  // usage: --set-password <password> [--app-token <token>]
  const i = process.argv.indexOf("--set-password");
  const pw = process.argv[i + 1];
  if (!pw || pw.length < 8) { console.error("The password needs at least 8 characters."); process.exit(2); }
  const cfg = readJson("config.json", {});
  cfg.passwordHash = hashPw(pw);
  const t = process.argv.indexOf("--app-token");
  if (t !== -1 && process.argv[t + 1]) cfg.appTokenHash = sha(process.argv[t + 1]);
  writeJson("config.json", cfg);
  writeJson("sessions.json", {}); // a new password signs every device out
  console.log("Saved. Every device has to sign in again.");
  process.exit(0);
}

const config = () => readJson("config.json", {});
let sessions = readJson("sessions.json", {});
function newSession() {
  const token = randomBytes(32).toString("base64url");
  sessions[sha(token)] = { created: Date.now(), expires: Date.now() + SESSION_DAYS * 86_400_000 };
  writeJson("sessions.json", sessions);
  return token;
}
function cookieToken(req) {
  const m = String(req.headers.cookie || "").match(/(?:^|;\s*)bloom_s=([A-Za-z0-9_-]{20,})/);
  return m ? m[1] : null;
}
function signedIn(req) {
  const auth = String(req.headers.authorization || "");
  if (auth.startsWith("Bearer ")) {
    const h = config().appTokenHash;
    const got = sha(auth.slice(7).trim());
    return !!h && h.length === got.length && timingSafeEqual(Buffer.from(h), Buffer.from(got));
  }
  const t = cookieToken(req);
  if (!t) return false;
  const s = sessions[sha(t)];
  if (!s) return false;
  if (s.expires < Date.now()) { delete sessions[sha(t)]; writeJson("sessions.json", sessions); return false; }
  return true;
}

// ---- slowing down password guessing: per address, and overall

const tries = new Map();     // ip → [times of failed attempts]
let allFails = [];
function blocked(ip) {
  const now = Date.now();
  const mine = (tries.get(ip) || []).filter(t => now - t < 15 * 60_000);
  tries.set(ip, mine);
  allFails = allFails.filter(t => now - t < 60 * 60_000);
  return mine.length >= 5 || allFails.length >= 30;
}
function failed(ip) {
  tries.set(ip, [...(tries.get(ip) || []), Date.now()]);
  allFails.push(Date.now());
}
// the proxy (Tailscale Funnel) appends the real address last; earlier entries could be forged
const clientIp = req => String(req.headers["x-forwarded-for"] || req.socket.remoteAddress || "").split(",").pop().trim();

// ---- her progress, with a backup copy each day (the last 30 kept)

function saveState(prep) {
  writeJson("state.json", prep);
  const day = new Date().toISOString().slice(0, 10);
  const b = join(DATA, "backups", `state-${day}.json`);
  writeFileSync(b, JSON.stringify(prep));
  const all = readdirSync(join(DATA, "backups")).filter(f => f.startsWith("state-")).sort();
  for (const f of all.slice(0, Math.max(0, all.length - 30))) unlinkSync(join(DATA, "backups", f));
}

// ---- HTTP

const TYPES = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg",
  ".woff2": "font/woff2", ".woff": "font/woff", ".ttf": "font/ttf", ".json": "application/json", ".webmanifest": "application/manifest+json",
};
const SECURITY = {
  "Content-Security-Policy": "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "X-Frame-Options": "DENY",
  "Strict-Transport-Security": "max-age=31536000",
  "X-Robots-Tag": "noindex, nofollow",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
};
// only what the web page needs is served; the rest of ui/ (the desktop app) stays out of reach
const PUBLIC = [/^\/prep\.html$/, /^\/styles\.css$/, /^\/prep\.css$/, /^\/js\/[\w-]+\.js$/, /^\/js\/views\/exams\.js$/, /^\/fonts\/[\w.-]+$/, /^\/icons\/[\w.-]+$/, /^\/manifest\.webmanifest$/];
const NEVER = /media-defaults|media|picks/;

function send(res, status, body, headers = {}) {
  res.writeHead(status, { ...SECURITY, "Cache-Control": "no-store", ...headers });
  res.end(body);
}
const json = (res, status, value, headers = {}) => send(res, status, JSON.stringify(value), { "Content-Type": "application/json; charset=utf-8", ...headers });

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0; const parts = [];
    req.on("data", d => {
      size += d.length;
      if (size > MAX_BODY) { reject(Object.assign(new Error("too big"), { status: 413 })); req.destroy(); return; }
      parts.push(d);
    });
    req.on("end", () => {
      try { resolve(JSON.parse(Buffer.concat(parts).toString("utf8") || "{}")); }
      catch { reject(Object.assign(new Error("bad json"), { status: 400 })); }
    });
    req.on("error", reject);
  });
}

/** Changing requests must come from this site (the cookie is SameSite=Strict too). */
function sameOrigin(req) {
  if (String(req.headers.authorization || "").startsWith("Bearer ")) return true;
  const origin = req.headers.origin;
  if (!origin) return req.headers["sec-fetch-site"] === "same-origin" || !req.headers["sec-fetch-site"];
  try { return new URL(origin).host === req.headers.host; } catch { return false; }
}

const cookie = (token, maxAge) => `bloom_s=${token}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${maxAge}`;

async function api(req, res, path) {
  if (req.method !== "GET" && !sameOrigin(req)) return json(res, 403, { error: "Forbidden" });
  if (path === "/api/login" && req.method === "POST") {
    const ip = clientIp(req);
    if (blocked(ip)) return json(res, 429, { error: "Too many tries. Wait 15 minutes, then try again." });
    const { password } = await readBody(req);
    if (!checkPw(password, config().passwordHash)) {
      failed(ip);
      await new Promise(r => setTimeout(r, 600));
      return json(res, 401, { error: "That password is not right." });
    }
    return json(res, 200, { ok: true }, { "Set-Cookie": cookie(newSession(), SESSION_DAYS * 86_400) });
  }
  if (path === "/api/logout" && req.method === "POST") {
    const t = cookieToken(req);
    if (t && sessions[sha(t)]) { delete sessions[sha(t)]; writeJson("sessions.json", sessions); }
    return json(res, 200, { ok: true }, { "Set-Cookie": cookie("x".repeat(20), 0) });
  }
  if (!signedIn(req)) return json(res, 401, { error: "Sign in first." });
  if (path === "/api/me") return json(res, 200, { ok: true });
  if (path === "/api/prep/bank" && req.method === "GET") {
    if (!existsSync(file("bank.json"))) return json(res, 404, { error: "No question bank yet." });
    const etag = `"${statSync(file("bank.json")).mtimeMs.toString(36)}"`;
    if (req.headers["if-none-match"] === etag) return send(res, 304, "", { ETag: etag });
    return send(res, 200, readFileSync(file("bank.json")), { "Content-Type": "application/json; charset=utf-8", ETag: etag, "Cache-Control": "private, no-cache" });
  }
  if (path === "/api/prep/state" && req.method === "GET") return json(res, 200, normPrep(readJson("state.json", null)));
  if (path === "/api/prep/state" && req.method === "PUT") {
    const body = await readBody(req);
    const merged = mergePrep(readJson("state.json", null), body.prep);
    merged.updatedAt = Date.now();
    saveState(merged);
    return json(res, 200, merged);
  }
  return json(res, 404, { error: "Not found" });
}

function serveFile(req, res, path) {
  if (path === "/" || path === "/index.html") path = "/prep.html";
  if (!PUBLIC.some(r => r.test(path)) || NEVER.test(path)) return send(res, 404, "Not found", { "Content-Type": "text/plain" });
  const full = normalize(join(UI, path));
  if (!full.startsWith(normalize(UI)) || !existsSync(full)) return send(res, 404, "Not found", { "Content-Type": "text/plain" });
  const type = TYPES[extname(full)] || "application/octet-stream";
  const cache = type.startsWith("text/html") ? "no-cache" : "no-cache";
  send(res, 200, readFileSync(full), { "Content-Type": type, "Cache-Control": cache });
}

const server = createServer(async (req, res) => {
  try {
    const path = decodeURIComponent(new URL(req.url, "http://x").pathname);
    if (path.startsWith("/api/")) return await api(req, res, path);
    if (req.method !== "GET" && req.method !== "HEAD") return send(res, 405, "");
    return serveFile(req, res, path);
  } catch (e) {
    json(res, e.status || 500, { error: e.status ? e.message : "Something went wrong." });
    if (!e.status) console.error(e);
  }
});
server.listen(PORT, HOST, () => console.log(`bloom-web on http://${HOST}:${PORT} (data in ${DATA})`));

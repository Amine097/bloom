// Exam preparation: where the bank and her progress come from and go to.
//
// The server (server/bloom-web.mjs) keeps the canonical copy; each device keeps its own copy in
// localStorage, so an answer is never lost when the connection drops: it is saved here at once and
// sent as soon as the server can be reached. The server merges (mergePrep), so two devices used in
// turn, or even at once, never overwrite each other.
//
// `transport(method, path, body)` → { status, json }. In the browser it is fetch on this site; the
// desktop app plugs in its own (through the native shell) with setTransport.

import { emptyPrep, normPrep, mergePrep } from "./prep-mastery.js";

const KEY_STATE = "bloom_prep_state";
const KEY_BANK = "bloom_prep_bank";
const KEY_DIRTY = "bloom_prep_dirty";

let transport = async (method, path, body) => {
  const r = await fetch(path, {
    method, credentials: "same-origin",
    headers: body ? { "Content-Type": "application/json" } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  let json = null;
  try { json = await r.json(); } catch { /* empty */ }
  return { status: r.status, json };
};
export const setTransport = t => { transport = t; };

const local = {
  get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; } },
};

export const P = {
  bank: local.get(KEY_BANK),
  prep: normPrep(local.get(KEY_STATE) || emptyPrep()),
  online: true,
  syncing: false,
  lastSync: 0,
};
const listeners = new Set();
export const onChange = f => listeners.add(f);
const changed = () => listeners.forEach(f => { try { f(); } catch { /* a view's problem */ } });

/** → "ok" | "signin" | "offline". Fetches the bank and merges her progress with the server's. */
export async function loadAll() {
  try {
    const me = await transport("GET", "/api/me");
    if (me.status === 401) return "signin";
    const bank = await transport("GET", "/api/prep/bank");
    if (bank.status === 200 && bank.json) { P.bank = bank.json; local.set(KEY_BANK, bank.json); }
    await sync();
    return "ok";
  } catch {
    P.online = false;
    return P.bank ? "offline" : "offline-empty";
  }
}

export async function signIn(password) {
  const r = await transport("POST", "/api/login", { password });
  if (r.status === 200) return null;
  return r.json?.error || "Could not sign in. Try again.";
}
export async function signOut() {
  try { await transport("POST", "/api/logout", {}); } catch { /* signed out locally anyway */ }
}

/** Saves her progress on this device at once, then on the server. */
let saver = null;
/** The desktop app keeps her progress in its own data file: it saves there instead. */
export const setSaver = f => { saver = f; };

export function savePrep() {
  P.prep.updatedAt = Date.now();
  if (saver) { saver(); return; }
  local.set(KEY_STATE, P.prep);
  local.set(KEY_DIRTY, true);
  scheduleSync();
}

let timer = 0;
function scheduleSync(ms = 800) {
  if (saver) return;
  clearTimeout(timer);
  timer = setTimeout(() => { sync().catch(() => {}); }, ms);
}

/** Sends this device's copy, takes back the merged one. Retries later when offline. */
export async function sync() {
  if (saver) return;
  if (P.syncing) return scheduleSync(1500);
  P.syncing = true;
  try {
    const r = await transport("PUT", "/api/prep/state", { prep: P.prep });
    if (r.status === 200 && r.json) {
      // keep anything answered while the request was on its way
      P.prep = mergePrep(r.json, P.prep);
      local.set(KEY_STATE, P.prep);
      local.set(KEY_DIRTY, false);
      P.online = true;
      P.lastSync = Date.now();
      changed();
    } else if (r.status === 401) {
      P.online = true;
      changed();
      throw Object.assign(new Error("signin"), { signin: true });
    } else throw new Error(`status ${r.status}`);
  } catch (e) {
    if (e.signin) throw e;
    P.online = false;
    changed();
    scheduleSync(15_000);
  } finally {
    P.syncing = false;
  }
}

export const pendingSync = () => !!local.get(KEY_DIRTY);

// back online, or back to the page after a while: send and fetch
if (typeof window !== "undefined") {
  window.addEventListener("online", () => scheduleSync(200));
  document.addEventListener("visibilitychange", () => { if (!document.hidden) scheduleSync(200); });
}

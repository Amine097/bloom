// Asks the assistant on this Mac, with her own account: ChatGPT (OpenAI's `codex` CLI) or Claude Code
// (the `claude` CLI). Only one ready → that one; both → ChatGPT, and Claude when it fails or while its
// usage limit lasts (see assistant-core.js). What has to be seen (figures, scans) goes to ChatGPT as
// pictures of the pages (page-images.js). Also sets them up: status, install, sign-in. In the app the
// native shell runs the CLIs; in the browser preview, scripts/preview.mjs answers the status and
// the questions, and setting up is app-only.
import { pdfBlob } from "./files.js";
import { toast } from "./ui.js";
import {
  NAMES, adaptPrompt, checkAnswer, isUsageLimit, limitResetsAt, mergeStatus, runnerFor, isReady, fakeStatus,
} from "./assistant-core.js";
import { inlinePdfText, INLINED } from "./pdftext-core.js";
import { pdfSheets } from "./page-images.js";

const tauri = window.__TAURI__;

const NO_ASSISTANT = "No assistant is set up on this Mac yet. Set up ChatGPT or Claude in Settings, then try again.";
const NO_CODEX = "ChatGPT is not set up on this Mac yet. Set it up in Settings, then try again.";
const APP_ONLY = "This only works in the installed app.";
const NO_SERVER = "Could not reach the preview server. Is `npm run preview` still running?";

/** Until when (ms) ChatGPT's usage limit lasts; Bloom goes straight to Claude meanwhile. Not saved. */
let limitedUntil = 0;
// ChatGPT stays first: after it hits its limit, Claude answers, but ChatGPT is asked again every
// RETRY_MS (and as soon as its announced reset time passes) and takes over again when it answers.
const RETRY_MS = 10 * 60 * 1000;
let retryAt = 0;
const gate = () => Math.min(limitedUntil, retryAt);
function codexLimited(message) {
  limitedUntil = limitResetsAt(message, new Date());
  retryAt = Date.now() + RETRY_MS;
}
/** The last merged status and when it was taken, so a run does not check it again at once. */
let last = null, lastAt = 0;
const FRESH_MS = 60_000;

function failure(message) {
  const text = String(message || "Something went wrong with the assistant.");
  if (text === "no-claude") return Object.assign(new Error(NO_ASSISTANT), { code: "no-claude" });
  if (text === "no-codex") return Object.assign(new Error(NO_CODEX), { code: "no-codex" });
  return new Error(text);
}

async function previewJson(url, init) {
  let res;
  try { res = await fetch(url, init); } catch { throw new Error(NO_SERVER); }
  let reply;
  try { reply = await res.json(); } catch { throw new Error(`The preview server gave no answer (HTTP ${res.status}).`); }
  return { res, reply };
}

/**
 * Runs `prompt` (already adapted) on `who`, with the PDF `pdfId` or none. Returns the final text.
 * `schemas`: the assistant gets more steps, more effort and more time (see claudeArgs() in notebook-core.js).
 * `pictures`: the PDF's pages are sent along as pictures (ChatGPT only), made by sheetsFor() before.
 */
async function runOn(who, pdfId, prompt, schemas, pictures) {
  if (tauri) {
    try { return await tauri.core.invoke(who === "codex" ? "ask_codex" : "ask_claude", { pdfId, prompt, schemas, ...(who === "codex" ? { pictures } : {}) }); }
    catch (e) { throw failure(e?.message ?? e); }
  }
  // body = the prompt (UTF-8), the PDF, then the pictures; `n` says where the prompt ends (equal to
  // the body length: no PDF), `sheets` the size of each picture
  const head = new TextEncoder().encode(prompt);
  let body = head;
  const sheets = pictures ? await sheetsFor(pdfId) : [];
  if (pdfId) {
    try { body = new Blob([head, await pdfBlob(pdfId), ...sheets]); }
    catch { throw new Error("The PDF of this lecture is missing. Attach it again from Courses."); }
  }
  const { res, reply } = await previewJson(`/api/ask?n=${head.length}&via=${who}${schemas ? "&schemas=1" : ""}${sheets.length ? `&sheets=${sheets.map(b => b.size).join(",")}` : ""}`, {
    method: "POST",
    headers: { "Content-Type": "application/octet-stream", "X-Bloom-Ask": "1" },
    body,
  });
  if (!res.ok || typeof reply.result !== "string") throw failure(reply.error || `HTTP ${res.status}`);
  return reply.result;
}

/** The text of each PDF already extracted, by id (see pdfText()). Not saved; a few at most. */
const texts = new Map();
const TEXTS_KEPT = 12;

/**
 * The text of the PDF `pdfId`, page by page ("--- Page n ---" starts page n), extracted by the
 * native shell (pdf_text) or the preview server (/api/pdf-text). "" when it cannot be had: the
 * prompt is then sent as it is and the assistant reads the PDF itself. Never throws.
 */
async function pdfText(pdfId) {
  if (texts.has(pdfId)) return texts.get(pdfId);
  let text = "";
  try {
    if (tauri) text = await tauri.core.invoke("pdf_text", { id: pdfId });
    else {
      const res = await fetch("/api/pdf-text", {
        method: "POST",
        headers: { "Content-Type": "application/pdf", "X-Bloom-Ask": "1" },
        body: await pdfBlob(pdfId),
      });
      if (res.ok) text = (await res.json()).text;
      else if (res.status !== 501) return ""; // worth trying again next time
    }
  } catch {
    return "";
  }
  text = typeof text === "string" ? text : "";
  texts.set(pdfId, text);
  if (texts.size > TEXTS_KEPT) texts.delete(texts.keys().next().value);
  return text;
}

/** The pictures of each PDF's pages, by id: promises. One or two at most, as they are large. */
const sheetSets = new Map();

/**
 * The pages of the PDF `pdfId` as pictures for ChatGPT, in order; null when they cannot be made. In
 * the app they are handed to the native shell (a temporary folder, see save_sheet), which keeps them,
 * and only their number matters here.
 */
function sheetsFor(pdfId) {
  if (sheetSets.has(pdfId)) return sheetSets.get(pdfId);
  const made = (async () => {
    if (tauri && await tauri.core.invoke("sheets_ready", { id: pdfId })) return [];
    const sheets = await pdfSheets(await pdfBlob(pdfId));
    if (!sheets || !tauri) return sheets;
    for (const [i, blob] of sheets.entries()) {
      await tauri.core.invoke("save_sheet", new Uint8Array(await new Response(blob).arrayBuffer()),
        { headers: { "x-pdf-id": pdfId, "x-sheet": String(i + 1), "x-sheets": String(sheets.length) } });
    }
    return [];
  })().catch(e => { console.warn(e); return null; });
  sheetSets.set(pdfId, made);
  const forget = () => { if (sheetSets.get(pdfId) === made) sheetSets.delete(pdfId); };
  if (tauri) made.then(forget); // the shell has them
  else {
    made.then(x => { if (!x) forget(); });
    if (sheetSets.size > 2) sheetSets.delete(sheetSets.keys().next().value);
  }
  return made;
}

/** The last status if it is recent, else a new one; null when it cannot be checked. */
async function statusForRun() {
  if (last && Date.now() - lastAt < FRESH_MS) return mergeStatus(last.claude, last.codex, gate());
  return assistantStatus().catch(() => null);
}

/** A long run (a fiche) met ChatGPT's usage limit: the next requests go straight to Claude. */
export function noteLimit(message) {
  if (isUsageLimit(message)) codexLimited(message);
}

async function ask(pdfId, prompt, schemas = false) {
  const status = await statusForRun();
  let who = runnerFor(status);
  if (!who) throw failure("no-claude");
  schemas = Boolean(pdfId && schemas);
  // the PDF's text goes in the prompt, so the assistant need not read the PDF first (with schemas
  // it still looks at every page, for the figures)
  if (pdfId) prompt = inlinePdfText(prompt, await pdfText(pdfId), { schemas });
  // figures ("With schemas") and PDFs without text (scanned pages) have to be seen: Claude opens the
  // PDF itself, ChatGPT gets the pages as pictures. Without them (a very long PDF) Claude goes first.
  const toSee = Boolean(pdfId && (schemas || !prompt.includes(INLINED)));
  if (toSee && who === "codex" && isReady(status?.claude) && !await sheetsFor(pdfId)) who = "claude";
  const run = async name => {
    const pictures = toSee && name === "codex" && Boolean(await sheetsFor(pdfId));
    const text = await runOn(name, pdfId, adaptPrompt(prompt, name, Boolean(pdfId), { schemas, pictures }), schemas, pictures);
    const answer = checkAnswer(text, name);
    if (name === "codex") { limitedUntil = 0; retryAt = 0; } // ChatGPT is back: it leads again
    return answer;
  };
  try {
    return await run(who);
  } catch (e) {
    // ChatGPT's limit is reached: remember it, so the next requests go straight to Claude
    const limit = isUsageLimit(e?.message);
    if (who === "codex" && limit) codexLimited(e.message);
    // whatever went wrong, the other one answers instead when it is ready (Claude also when that is
    // not known), unless it is ChatGPT and its limit is not over
    const other = who === "codex" ? "claude" : "codex";
    if (status ? !isReady(status[other]) : other === "codex") throw e;
    if (other === "codex" && gate() > Date.now()) throw e;
    console.warn(e);
    if (status) toast(limit ? `${NAMES[who]} has reached its limit: using ${NAMES[other]} for now` : `${NAMES[who]} could not answer: asking ${NAMES[other]}`);
    return await run(other);
  }
}

/**
 * Sends `prompt` to the assistant with the PDF readable by it, and returns its final text.
 * The prompt holds the token {{PDF}}, which is replaced by the absolute path of the PDF. Its
 * instruction to read the PDF is replaced by the PDF's text when it can be extracted (pdftext-core.js).
 * `schemas`: the prompt was written with schemas (notebook-core.js); the assistant then also looks
 * at every page of the PDF, with more steps, effort and time.
 * Throws an Error she can read; `error.code` is "no-claude" when no assistant is installed.
 */
export const askAboutPdf = (pdfId, prompt, { schemas = false } = {}) => ask(pdfId, prompt, schemas);

/** Sends `prompt` to the assistant with no file attached, and returns its final text. Throws like askAboutPdf(). */
export const askAssistant = prompt => ask(null, prompt);

/** One assistant's raw status from the shell or the preview server; `{ error }` when the check failed. */
async function rawStatus(who) {
  try {
    if (tauri) return await tauri.core.invoke(`${who}_status`);
    const { res, reply } = await previewJson(`/api/${who}-status`, { headers: { "X-Bloom-Ask": "1" } });
    if (!res.ok) throw new Error(reply.error || `HTTP ${res.status}`);
    return reply;
  } catch (e) {
    return { error: failure(e?.message ?? e).message };
  }
}

/**
 * Whether an assistant is ready. `installed` / `loggedIn`: at least one is installed / signed in;
 * `email` and `plan`: those of the one that will be used (Claude only). Also `use` ("claude",
 * "codex" or null), `reason` ("both", "only", "limit", "none"), `limitedUntil` (ms or null) and
 * per assistant `claude: { installed, loggedIn, email, plan }`, `codex: { installed, loggedIn,
 * method }`. Throws only when neither could be checked.
 */
export async function assistantStatus() {
  // Dev aid for the preview, see fakeStatus() in assistant-core.js: e.g.
  // localStorage.bloom_fake_assistant = "ready/limited" shows that state without asking the server
  // (and runs then go where that state sends them).
  let fake = null;
  if (!tauri) {
    try { fake = fakeStatus(localStorage.getItem("bloom_fake_assistant")); } catch { /* storage blocked */ }
  }
  if (fake) {
    if (fake.limited && limitedUntil <= Date.now()) { limitedUntil = Date.now() + 60 * 60 * 1000; retryAt = Date.now() + RETRY_MS; }
    if (!fake.limited && last?.fake) { limitedUntil = 0; retryAt = 0; }
    last = { claude: fake.claude, codex: fake.codex, fake: true };
  } else {
    const [claude, codex] = await Promise.all([rawStatus("claude"), rawStatus("codex")]);
    if (claude.error && codex.error) throw new Error(claude.error);
    last = { claude, codex };
  }
  lastAt = Date.now();
  return mergeStatus(last.claude, last.codex, gate());
}

async function runNative(command) {
  if (!tauri) throw new Error(APP_ONLY);
  try { await tauri.core.invoke(command); }
  catch (e) { throw failure(e?.message ?? e); }
  last = null; // the status changed
}

/** Installs Claude Code with Anthropic's installer. Takes a minute or more. */
export const installClaude = () => runNative("claude_install");
/** Signs in with her Claude subscription in the browser; resolves once the CLI says it is done. */
export const signIn = () => runNative("claude_login");
/** Stops a sign-in started by signIn(). Never fails when none is running. */
export const cancelSignIn = () => runNative("claude_login_cancel");
/** The fallback: opens Terminal, which runs the CLI's own sign-in. */
export const signInWithTerminal = () => runNative("claude_login_terminal");

/** The same four for Codex, by name: `setup.codex.install()` etc.; `setup.claude` is the above. */
export const setup = {
  claude: { install: installClaude, signIn, cancel: cancelSignIn, terminal: signInWithTerminal },
  codex: {
    install: () => runNative("codex_install"),
    signIn: () => runNative("codex_login"),
    cancel: () => runNative("codex_login_cancel"),
    terminal: () => runNative("codex_login_terminal"),
  },
};

// ---- for the Exams page (prep-local.js): one given assistant, no relay, and a lecture's text

/** The text of a lecture's PDF, page by page ("--- Page n ---"), or "" when it cannot be had. */
export const lectureText = pdfId => pdfText(pdfId);

/** Which assistants are ready, and which one goes first (ChatGPT when it can). */
export async function readyAssistants() {
  const s = await statusForRun();
  return { first: runnerFor(s), claude: isReady(s?.claude), codex: isReady(s?.codex) && gate() <= Date.now() };
}

/** Runs `who` ("codex" or "claude") on a prompt that already holds everything it needs. */
export async function askWith(who, prompt) {
  try {
    const text = checkAnswer(await runOn(who, null, adaptPrompt(prompt, who, false), false, false), who);
    if (who === "codex") { limitedUntil = 0; retryAt = 0; }
    return text;
  } catch (e) {
    if (who === "codex" && isUsageLimit(e?.message)) codexLimited(e.message);
    throw e;
  }
}

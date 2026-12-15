// Exams in the app: everything comes from her own data. Her exams are her modules' exam dates, the
// courses are her lectures, and the questions are written by her own assistants from her lecture
// PDFs (ChatGPT first, Claude when ChatGPT cannot), each checked by the other one when it is ready.
//
// D.prep (v11) = {
//   questions: [question of prep-core.js, with course = the lecture's item id, subject = its module id],
//   courses: { [itemId]: { weight: 1..3, concepts: [{ key, label, weight }] } },   set by the first generation
//   split: { [moduleId]: questions of that module in its exam },                    the exam's split (editable)
//   progress: prep of prep-mastery.js (answers, sessions, flags),
// }

import { D, save, isLecture } from "./store.js";
import { prepPrompt, reviewPrompt, parsePrep, parseReview, applyReview, hash } from "./prep-core.js";
import { lectureText, readyAssistants, askWith } from "./assistant.js";

/** How many questions a lecture's first generation writes, by the share its module has in the exam. */
const COUNT = 14;

const lectures = () => Object.entries(D.items).filter(([, it]) => isLecture(it)).map(([id, it]) => ({ id, ...it }));

/**
 * The bank prep-mastery.js expects, built from her data: one exam per exam date of her modules
 * (named after the matching deadline when there is one), its subjects the modules of that date.
 */
export function bankFromData() {
  const p = D.prep;
  const byDate = new Map();
  for (const [id, m] of Object.entries(D.modules)) {
    if (!m.exam) continue;
    if (!byDate.has(m.exam)) byDate.set(m.exam, []);
    byDate.get(m.exam).push({ id, ...m });
  }
  const lect = lectures();
  const exams = [...byDate.entries()].map(([date, mods]) => {
    mods.sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
    const deadline = Object.values(D.deadlines || {}).find(d => d.type === "Exam" && String(d.due).slice(0, 10) === date);
    const subjects = mods.map(m => ({
      id: m.id, name: m.name,
      questions: p.split[m.id] ?? Math.max(4, lect.filter(l => l.module === m.id).length),
    }));
    return {
      id: `exam-${date}`, date, subjects,
      name: deadline?.title || `${mods.map(m => m.name).join(", ")} exam`,
      questions: subjects.reduce((t, s) => t + s.questions, 0),
      format: "Questions of type A (one best answer of five) and K′ (four statements, each true or false). The split between subjects follows the exam's; the mix of types is an estimate.",
    };
  });
  const courses = {};
  for (const l of lect) {
    if (!l.module || !D.modules[l.module]?.exam) continue;
    const c = p.courses[l.id] || {};
    courses[l.id] = { id: l.id, subject: l.module, title: l.title, doc: l.pdf?.name || null, hasPdf: Boolean(l.pdf), weight: c.weight || 2, concepts: c.concepts || [] };
  }
  return { exams, courses, questions: p.questions.filter(q => courses[q.course]) };
}

// ---- making questions, one lecture at a time, in the background

const queue = [];
let running = null;               // item id being worked on
const status = new Map();         // item id → "queued" | "working" | "done" | "error: …"
let listener = () => {};
export const onJobs = f => { listener = f; };
export const jobState = id => status.get(id) || null;
export const jobsLeft = () => queue.length + (running ? 1 : 0);

/** Queues lectures (item ids) for questions; those already queued or without a PDF are skipped. */
export function makeQuestions(ids) {
  for (const id of ids) {
    if (!D.items[id]?.pdf || queue.includes(id) || running === id) continue;
    queue.push(id);
    status.set(id, "queued");
  }
  listener();
  pump();
}

async function pump() {
  if (running || !queue.length) return;
  running = queue.shift();
  status.set(running, "working");
  listener();
  try {
    const added = await makeOne(running);
    status.set(running, `done:${added}`);
  } catch (e) {
    status.set(running, `error:${e?.message || e}`);
  }
  running = null;
  listener();
  pump();
}

/** Writes questions for one lecture, has the other assistant check them, keeps the good ones. → how many were added. */
async function makeOne(id) {
  const it = D.items[id];
  const raw = await lectureText(it.pdf.id);
  if (!raw || raw.length < 300) throw new Error("Bloom could not read the text of this PDF.");
  const doc = it.pdf.name || "slides";
  const pages = (raw.match(/--- Page \d+ ---/g) || []).length;
  const text = raw.replace(/--- Page (\d+) ---/g, (_, n) => `=== ${doc} — slide ${n} ===`);
  const p = D.prep;
  const known = p.courses[id]?.concepts?.length ? p.courses[id].concepts : null;
  const have = p.questions.filter(q => q.course === id);
  const ready = await readyAssistants();
  const writer = ready.codex ? "codex" : ready.claude ? "claude" : null;
  if (!writer) throw new Error("Neither ChatGPT nor Claude is ready. Set them up in Settings.");
  const prompt = prepPrompt({ subject: D.modules[it.module]?.name || "", title: it.title, text, count: COUNT, avoid: have.map(q => q.stem), concepts: known });
  let who = writer, parsed;
  try { parsed = parsePrep(await askWith(who, prompt), { pages, concepts: known }); }
  catch (e) {
    // ChatGPT could not (its limit, an error): Claude writes them instead, if it can
    if (who !== "codex" || !ready.claude) throw e;
    who = "claude";
    parsed = parsePrep(await askWith(who, prompt), { pages, concepts: known });
  }
  const today = new Date().toISOString().slice(0, 10);
  let qs = parsed.questions.map(q => ({
    id: `q_${id}_${hash(q.stem + (q.options || q.statements).join("|"))}`,
    course: id, subject: it.module, ...q, by: who, checkedBy: null, addedAt: today,
  }));
  // the other one checks them against the slides; if it cannot, they are kept unchecked
  const reviewer = who === "codex" ? "claude" : "codex";
  const can = reviewer === "claude" ? ready.claude : ready.codex;
  if (can) {
    try {
      const reviews = parseReview(await askWith(reviewer, reviewPrompt({ title: it.title, text, questions: qs })), qs.length);
      qs = qs.map((q, i) => applyReview(q, reviews.get(i), reviewer)).filter(Boolean);
    } catch { /* kept unchecked */ }
  }
  if (!p.courses[id]) p.courses[id] = { weight: parsed.courseWeight, concepts: parsed.concepts };
  const ids = new Set(p.questions.map(q => q.id));
  const fresh = qs.filter(q => !ids.has(q.id));
  p.questions.push(...fresh);
  await save();
  return fresh.length;
}

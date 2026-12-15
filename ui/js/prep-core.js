// Exam preparation: the question format of the real exam, the one prompt both assistants get,
// and the checks every generated question must pass. Pure, shared by the bank builder
// (scripts/prep-build.mjs, which runs Claude Code or Codex), the app and the tests.
//
// A prepared question (bank.questions[]):
// {
//   id: "q_<course>_<hash>",
//   course: "heart-14", subject: "heart",
//   type: "A" | "K",
//   stem: "...",
//   options: [5 strings]  + answer: 0..4            (type A: one best answer)
//   statements: [4 strings] + truth: [4 booleans]   (type K′: each statement true or false)
//   why: "..." (A)  |  whys: [4 strings] (K)        the explanation shown after answering
//   concept: "key", difficulty: 1 | 2 | 3,
//   source: { doc: "file name", slides: [n, …] },
//   by: "claude" | "codex", checkedBy: "claude" | "codex" | null, addedAt: "YYYY-MM-DD"
// }

export const TYPES = ["A", "K"];
export const OPTIONS_A = 5;
export const STATEMENTS_K = 4;

// ---- the exam's style, abstracted from the professors' sample questions. The samples themselves
// are never given to the assistants, so that no exam question can be copied or reworded.

export const STYLE = `How this exam asks (University of Bern, MSc Biomedical Sciences, written multiple-choice exam, about 2 minutes per question, in English):
- Two formats. Type A: a stem and five options A to E, exactly one best answer. Type K′: a stem and four statements, each judged true or false on its own; any pattern is possible, all true and all false included.
- Some type A stems ask for the one statement that is NOT correct, or the feature that is NOT a hallmark of something. Use this for about one type A question in six, and write NOT in capitals.
- Stems are short and precise. Many open on a concrete setting: an isolated cell or organ, a recording technique, a patient with findings, an experiment and its result, a plot described in words, a drug given at a dose.
- What is tested: mechanisms and causal chains (what leads to what, and in which direction), what sets two neighbouring things apart (two channels, two diseases, two drug classes, two phases, two techniques), the named molecules, genes, receptors, drugs and cell types that carry a mechanism, what a technique can and cannot measure, and the numbers and thresholds a lecture stresses.
- Each lecturer writes questions on their own lecture, so a question stays inside one lecture.
- Usual traps: a direction reversed (increase vs decrease, influx vs efflux, gain vs loss of function); a property moved to the neighbouring class, phase, subtype or structure; acute vs chronic effects; cause vs consequence; necessary vs sufficient; what a technique measures vs what it infers; a correct fact that does not answer the question asked.
- Wrong options are true of something else nearby, so that a student who half knows the lecture hesitates; they are never absurd and never from another topic.`;

const LEVELS = {
  1: "1 = knowing a precise fact the lecture stresses",
  2: "2 = understanding a mechanism, or telling two neighbouring things apart",
  3: "3 = applying the lecture to a new concrete case (a patient, a recording, an experiment, a calculation) that does not name the idea tested",
};

/**
 * The prompt for one course. `text`: the course's slides as "=== doc — slide n ===" blocks.
 * `count` questions; `kShare` the share of type K′; `avoid` the stems already in the bank;
 * `concepts` the course's concepts when they already exist (then they are reused).
 */
export function prepPrompt({ subject, title, text, count = 16, kShare = 0.35, avoid = [], concepts = null, focus = null }) {
  const k = Math.round(count * kShare);
  const known = avoid.map(s => `- ${oneLine(s)}`).join("\n");
  const keep = concepts?.length
    ? `The course's concepts are already set; use only these keys:\n${concepts.map(c => `- ${c.key}: ${c.label}`).join("\n")}`
    : `First list the course's concepts: 6 to 14 ideas an examiner could test, each with a short kebab-case "key", a "label" in a few words, and a "weight" of 3 (central: a take-home message, a learning objective, something the lecture keeps returning to), 2 (important) or 1 (detail). Give "course_weight": 3 if this lecture carries core exam content, 2 if average, 1 if it is mostly introductory or organisational.`;
  return `You are an examiner for the ${subject} module of the course below. Write ${count} new multiple-choice questions for students preparing the written exam.

${STYLE}

Rules for every question:
- It can be answered from the slides below alone, and its answer is correct without any doubt according to them. If a point is ambiguous or only hinted at, do not test it.
- It is new. When the slides contain quiz questions, self-test questions or exam examples, never reuse one, not even reworded; you may test the same idea from a clearly different angle.
- It never needs a picture: when you build on a figure, describe what matters in words.
- Calculations are welcome where the lecture uses them; give every number needed, and choose numbers that give a clean answer.
- Never mention "the lecture", "the slides" or "the lecturer" in the stem, the options or the statements.
- Options and statements are of similar length and form, so that length or wording does not give the answer away. Never "all of the above", "none of the above", or an option combining others.
- Spread the questions over the whole lecture, its last part included, weighted by what each part carries; no two questions test the same fact.
- Difficulty: ${LEVELS[1]}; ${LEVELS[2]}; ${LEVELS[3]}. Aim for about a quarter at 1, half at 2, a quarter at 3.
- Exactly ${k} questions are type K′ and ${count - k} are type A. In type A, vary the position of the right answer. In type K′, vary how many statements are true (from 0 to 4).
- "why" (type A) first gives the reason the right option is right (the mechanism, not the option repeated), then says what the most tempting wrong option really is. "whys" (type K′) gives, for each statement, one sentence saying why it is true or false.
- Never build a question on what only a figure, a photo, a plot or a cited paper's title shows: the student will not see it, and its words may be missing from the text below. Describe it in words only when the text says what it shows.
- State every assumption the answer depends on (linear kinetics, the cardiac isoform, the adult heart, a healthy subject at rest), so that a careful student never has two defensible answers.
- Do not test an isolated number or a detail mentioned once in passing; a number is worth asking only when the lecture uses it to explain or decide something.
- A statement or option that common sense alone settles is wasted: each one should need the lecture.
- In type K′, most questions have one, two or three true statements; at most one question in six has all four true or all four false.
- Explanations are two or three sentences (about 40 to 70 words for "why"; one sentence of 12 to 30 words per statement in "whys"), in plain words, with the mechanism, never only the answer repeated.
- "source" names the document and the slide numbers the answer comes from, as written in the "=== document — slide n ===" headers.
${focus ? `- Focus: ${focus}\n` : ""}
${keep}
${known ? `\nThe bank already has the questions below. Write questions on other facts, or on the same concept from a clearly different angle; never repeat or reword these:\n${known}\n` : ""}
Reply with only this JSON, nothing before or after it:
{"course_weight": 2, "concepts": [{"key": "...", "label": "...", "weight": 2}], "questions": [
 {"type": "A", "stem": "...", "options": ["...", "...", "...", "...", "..."], "answer": 0, "why": "...", "concept": "key", "difficulty": 2, "source": {"doc": "...", "slides": [3]}},
 {"type": "K", "stem": "...", "statements": ["...", "...", "...", "..."], "truth": [true, false, true, false], "whys": ["...", "...", "...", "..."], "concept": "key", "difficulty": 2, "source": {"doc": "...", "slides": [7, 8]}}
]}
${concepts?.length ? `("course_weight" and "concepts" may be left out.)\n` : ""}
Course: ${title}

${text}`;
}

/**
 * The cross-check: the other assistant reads the slides and the questions, and says for each one
 * whether it is right. → prompt text.
 */
export function reviewPrompt({ title, text, questions }) {
  const list = questions.map((q, i) => `${i}. ${renderQuestion(q)}`).join("\n\n");
  return `You check exam questions written for the course "${title}" against its slides (below). For each question decide:
- "ok": correct according to the slides, exactly one defensible answer (type A) or every statement clearly true or clearly false (type K′), fair, not trivial, and the explanation is right.
- "fix": the question is good but its key is wrong, or one statement's truth is wrong. Give the corrected "answer" (type A, index 0 to 4) or "truth" (type K′, four booleans).
- "drop": wrong, ambiguous, not supported by the slides, testing a trivial detail, giving its answer away, or needing a picture.
Be strict: a student will trust these questions before the exam.

Reply with only this JSON:
{"reviews": [{"i": 0, "verdict": "ok"}, {"i": 1, "verdict": "fix", "answer": 2, "issue": "..."}, {"i": 2, "verdict": "drop", "issue": "..."}]}

Questions:
${list}

Slides of "${title}":
${text}`;
}

/** A question as plain text (for the cross-check and for similarity checks). */
export function renderQuestion(q) {
  if (q.type === "K") {
    return `[K′] ${q.stem}\n${q.statements.map((s, i) => `  ${"ABCD"[i]}) ${s}  → ${q.truth[i] ? "true" : "false"}`).join("\n")}`;
  }
  return `[A] ${q.stem}\n${q.options.map((o, i) => `  ${"ABCDE"[i]}) ${o}${i === q.answer ? "  ← key" : ""}`).join("\n")}`;
}

// ---- reading the answers

const oneLine = s => String(s ?? "").replace(/\s+/g, " ").trim();
const fail = msg => { throw new Error(msg); };

/** The JSON object in a reply, even wrapped in a code fence or in text. */
export function extractJson(text) {
  const s = String(text ?? "").trim();
  if (!s) fail("The answer was empty.");
  const tries = [s];
  const fence = s.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) tries.push(fence[1].trim());
  const a = s.indexOf("{"), b = s.lastIndexOf("}");
  if (a !== -1 && b > a) tries.push(s.slice(a, b + 1));
  for (const t of balancedObjects(s)) tries.push(t);
  for (const t of tries) {
    try {
      const v = JSON.parse(t);
      if (v && typeof v === "object" && !Array.isArray(v)) return v;
    } catch { /* next */ }
  }
  return fail("The answer could not be read as JSON.");
}

/** Every top-level {…} in a text, strings respected: a reply with text around its JSON, or two objects. */
function balancedObjects(s) {
  const out = [];
  let depth = 0, start = -1, inStr = false, esc = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (inStr) { if (esc) esc = false; else if (ch === "\\") esc = true; else if (ch === '"') inStr = false; continue; }
    if (ch === '"') { if (depth) inStr = true; continue; }
    if (ch === "{") { if (!depth) start = i; depth++; }
    else if (ch === "}" && depth) { depth--; if (!depth) out.push(s.slice(start, i + 1)); }
  }
  return out.sort((x, y) => y.length - x.length);
}

export const normText = s => String(s ?? "").normalize("NFKD").replace(/[̀-ͯ]/g, "")
  .toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

const CATCH_ALL = /\b(all|none|both|neither) of the (above|other options|statements)\b|^(all|none) of these\b/i;
const COMBINED = /^\(?[a-e]\)? (and|&|or) \(?[a-e]\)?$/i;
const LABEL = /^\s*(?:\(?[A-Ea-e1-5][).:]|[A-Ea-e][)]?\s*[-–:])\s+/;
const META = /\b(the|this) (lecture|slides?|lecturer|document)\b/i;

const str = (v, what) => (typeof v === "string" && oneLine(v) ? oneLine(v) : fail(`${what} is missing.`));
const cleanItem = s => s.replace(LABEL, "").trim();
const bool = v => (v === true || v === "true" || v === "+" || v === 1 ? true : v === false || v === "false" || v === "-" || v === "−" || v === 0 ? false : null);

/**
 * One question from an assistant's reply, checked and normalised. `ctx`: { pages (most slide
 * number, or 0 when unknown), concepts (the keys allowed) }. Throws a readable Error.
 */
export function checkQuestion(x, ctx = {}) {
  if (!x || typeof x !== "object") fail("Not a question.");
  const type = String(x.type ?? "").toUpperCase().replace(/[′']/g, "");
  if (!TYPES.includes(type)) fail(`Unknown type "${x.type}".`);
  const stem = str(x.stem, "The stem");
  if (stem.length < 15) fail("The stem is too short.");
  if (META.test(stem)) fail("The stem mentions the lecture or the slides.");
  const out = { type, stem };
  if (type === "A") {
    if (!Array.isArray(x.options) || x.options.length !== OPTIONS_A) fail(`A type A question needs ${OPTIONS_A} options.`);
    const options = x.options.map((o, i) => cleanItem(str(o, `Option ${i + 1}`)));
    if (new Set(options.map(normText)).size !== OPTIONS_A) fail("Two options are the same.");
    if (options.some(o => CATCH_ALL.test(o) || COMBINED.test(o))) fail("An option is of the \"all of the above\" kind.");
    if (options.some(o => META.test(o))) fail("An option mentions the lecture or the slides.");
    const answer = typeof x.answer === "string" ? "ABCDE".indexOf(x.answer.trim().toUpperCase()) !== -1 && x.answer.trim().length === 1
      ? "ABCDE".indexOf(x.answer.trim().toUpperCase()) : Number(x.answer) : x.answer;
    if (!Number.isInteger(answer) || answer < 0 || answer >= OPTIONS_A) fail("The right option is not given.");
    Object.assign(out, { options, answer, why: str(x.why, "The explanation") });
  } else {
    if (!Array.isArray(x.statements) || x.statements.length !== STATEMENTS_K) fail(`A type K′ question needs ${STATEMENTS_K} statements.`);
    const statements = x.statements.map((o, i) => cleanItem(str(o, `Statement ${i + 1}`)));
    if (new Set(statements.map(normText)).size !== STATEMENTS_K) fail("Two statements are the same.");
    if (statements.some(o => META.test(o))) fail("A statement mentions the lecture or the slides.");
    const truth = Array.isArray(x.truth) ? x.truth.map(bool) : [];
    if (truth.length !== STATEMENTS_K || truth.some(t => t === null)) fail("The statements' truth is not given.");
    const whys = Array.isArray(x.whys) && x.whys.length === STATEMENTS_K
      ? x.whys.map((w, i) => str(w, `The explanation of statement ${i + 1}`))
      : fail("Each statement needs its explanation.");
    Object.assign(out, { statements, truth, whys });
  }
  const difficulty = Number(x.difficulty);
  out.difficulty = [1, 2, 3].includes(difficulty) ? difficulty : 2;
  const concept = typeof x.concept === "string" ? x.concept.trim() : "";
  out.concept = ctx.concepts?.length ? (ctx.concepts.includes(concept) ? concept : fail(`Unknown concept "${concept}".`)) : (concept || "general");
  const src = x.source && typeof x.source === "object" ? x.source : {};
  const slides = (Array.isArray(src.slides) ? src.slides : [src.slides ?? src.slide])
    .map(n => Number(String(n ?? "").replace(/[^\d]/g, "")))
    .filter(n => Number.isInteger(n) && n >= 1 && (!ctx.pages || n <= ctx.pages));
  out.source = { doc: typeof src.doc === "string" ? oneLine(src.doc) : "", slides: [...new Set(slides)].slice(0, 4) };
  return out;
}

/** Concepts from a reply: [{ key, label, weight }], keys unique and kebab-case. */
export function checkConcepts(list) {
  if (!Array.isArray(list)) return [];
  const seen = new Set();
  return list.map(c => ({
    key: String(c?.key ?? "").trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, ""),
    label: oneLine(c?.label),
    weight: [1, 2, 3].includes(Number(c?.weight)) ? Number(c.weight) : 2,
  })).filter(c => c.key && c.label && !seen.has(c.key) && seen.add(c.key));
}

/**
 * A whole generation reply → { courseWeight, concepts, questions, skipped: [messages] }.
 * The keys the questions use are corrected to the closest concept when possible.
 */
export function parsePrep(text, { pages = 0, concepts = null } = {}) {
  const z = extractJson(text);
  const cons = concepts?.length ? concepts : checkConcepts(z.concepts);
  const keys = cons.map(c => c.key);
  const all = Array.isArray(z.questions) ? z.questions : fail("The questions are missing.");
  const questions = [], skipped = [];
  for (const [i, x] of all.entries()) {
    try {
      if (x && typeof x.concept === "string" && keys.length && !keys.includes(x.concept)) {
        const k = x.concept.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-");
        x.concept = keys.find(key => key === k || key.includes(k) || k.includes(key)) || keys[0];
      }
      questions.push(checkQuestion(x, { pages, concepts: keys }));
    } catch (e) { skipped.push(`Question ${i + 1}: ${e.message}`); }
  }
  if (!questions.length) fail(`No question could be used. ${skipped[0] || ""}`);
  const w = Number(z.course_weight);
  return { courseWeight: [1, 2, 3].includes(w) ? w : 2, concepts: cons, questions, skipped };
}

/** The cross-check's reply → Map(index → { verdict, answer?, truth?, issue }). */
export function parseReview(text, count) {
  const z = extractJson(text);
  const out = new Map();
  for (const r of Array.isArray(z.reviews) ? z.reviews : []) {
    const i = Number(r?.i);
    if (!Number.isInteger(i) || i < 0 || i >= count) continue;
    const verdict = ["ok", "fix", "drop"].includes(r.verdict) ? r.verdict : "drop";
    out.set(i, { verdict, answer: r.answer, truth: r.truth, issue: oneLine(r.issue) });
  }
  return out;
}

/**
 * Applies a review to a question: → the question (fixed if needed) or null when dropped. A
 * question the reviewer did not mention is kept unchecked (checkedBy stays null).
 */
export function applyReview(q, r, reviewer) {
  if (!r) return { ...q, checkedBy: null };
  if (r.verdict === "drop") return null;
  if (r.verdict === "fix") {
    if (q.type === "A") {
      const a = Number(r.answer);
      if (!Number.isInteger(a) || a < 0 || a >= OPTIONS_A) return null;
      // the explanation was written for the old key: keep the question only when the key is unchanged
      return a === q.answer ? { ...q, checkedBy: reviewer } : null;
    }
    const t = Array.isArray(r.truth) ? r.truth.map(bool) : [];
    if (t.length !== STATEMENTS_K || t.some(v => v === null)) return null;
    const changed = t.map((v, i) => v !== q.truth[i]);
    if (changed.filter(Boolean).length > 1) return null;
    if (!changed.some(Boolean)) return { ...q, checkedBy: reviewer };
    return null; // one statement's explanation would now be wrong; safer to drop
  }
  return { ...q, checkedBy: reviewer };
}

// ---- similarity: no generated question may be close to a sample exam question

const STOP = new Set("the a an of in to and or is are was were be by for with on at as that which this from its it their than into not".split(" "));
const words = s => normText(s).split(" ").filter(w => w.length > 2 && !STOP.has(w));
const shingles = (s, n = 3) => {
  const w = words(s), out = new Set();
  for (let i = 0; i + n <= w.length; i++) out.add(w.slice(i, i + n).join(" "));
  return out;
};

/** How much of `a`'s three-word sequences also appear in `b` (0..1), and plain word overlap. */
export function similarity(a, b) {
  const A = shingles(a), B = shingles(b);
  let common = 0;
  for (const x of A) if (B.has(x)) common++;
  const wa = new Set(words(a)), wb = new Set(words(b));
  let cw = 0;
  for (const x of wa) if (wb.has(x)) cw++;
  return {
    shingles: A.size ? common / Math.min(A.size, B.size || 1) : 0,
    words: wa.size && wb.size ? cw / Math.min(wa.size, wb.size) : 0,
  };
}

/** True when a question is too close to one of the `samples` (texts of protected exam questions). */
export function tooClose(q, samples) {
  const text = renderQuestion(q).replace(/←.*|→.*/g, "");
  return samples.some(s => {
    const m = similarity(text, s);
    return m.shingles >= 0.35 || m.words >= 0.75;
  });
}

/** A short stable hash for question ids. */
export function hash(s) {
  let h = 2166136261;
  for (const ch of String(s)) { h ^= ch.codePointAt(0); h = Math.imul(h, 16777619); }
  return (h >>> 0).toString(36);
}

/** Quality figures of a set of questions, for comparing the two assistants. */
export function qualityStats(questions) {
  const n = questions.length || 1;
  const a = questions.filter(q => q.type === "A");
  const k = questions.filter(q => q.type === "K");
  const pos = [0, 0, 0, 0, 0];
  a.forEach(q => pos[q.answer]++);
  // a giveaway: the right option is clearly the longest
  const longest = a.filter(q => {
    const lens = q.options.map(o => o.length);
    const others = lens.filter((_, i) => i !== q.answer);
    return lens[q.answer] > 1.4 * Math.max(...others);
  }).length;
  const trues = k.map(q => q.truth.filter(Boolean).length);
  const whyLen = questions.map(q => (q.type === "A" ? q.why.length : q.whys.join(" ").length));
  return {
    n: questions.length,
    typeK: +(k.length / n).toFixed(2),
    notStems: a.filter(q => /\bNOT\b|\bEXCEPT\b|\bincorrect\b/.test(q.stem)).length,
    difficulty: [1, 2, 3].map(d => questions.filter(q => q.difficulty === d).length),
    answerPositions: pos,
    longestIsRight: longest,
    kTrueCounts: [0, 1, 2, 3, 4].map(c => trues.filter(t => t === c).length),
    withSlides: questions.filter(q => q.source?.slides?.length).length,
    concepts: new Set(questions.map(q => q.concept)).size,
    stemLen: Math.round(questions.reduce((s, q) => s + q.stem.length, 0) / n),
    whyLen: Math.round(whyLen.reduce((s, x) => s + x, 0) / n),
  };
}

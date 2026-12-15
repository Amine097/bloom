// Exam preparation: what she knows, what to do next, and how a session is drawn. Pure.
//
// The bank (server side, never in the repo):
//   { exams: [exam], courses: { [id]: { id, subject, title, doc, pages, weight: 1..3,
//     concepts: [{ key, label, weight: 1..3 }] } }, questions: [question of prep-core.js] }
// An exam:
//   { id, name, date: "YYYY-MM-DD", questions: 120, minutes: 240, format: "...",
//     subjects: [{ id, name, ects, questions }], estimated?: ["what is an estimate"] }
//
// Her progress (synced between her devices, merged by mergePrep):
//   prep = { version: 1,
//     answers: { [answerId]: { q, c, at, s, sess } },   at: ms; s: 0..1 (K′: share of statements right)
//     sessions: { [id]: session },                       see newSession
//     flags: { [questionId]: { at, note } },             questions she reported as wrong
//     updatedAt: ms }

export const LEVEL_NAMES = { none: "Not tested", red: "Insufficient", yellow: "To consolidate", green: "Ready" };
const DAY = 86_400_000;

export const emptyPrep = () => ({ version: 1, answers: {}, sessions: {}, flags: {}, updatedAt: 0 });

/** The split of the 21 December 2026 exam (120 questions, by ECTS), as the course gave it. */
export const COMBINED_SPLIT = { heart: 25, pkpd: 22, tumor: 13, blood: 13, kidney: 13, modelling: 13, cns: 11, pharma: 10 };

/** D.prep of the app (shape at the top of prep-local.js). */
export const emptyPrepData = () => ({ questions: [], courses: {}, split: {}, progress: emptyPrep() });

/** Brings D.prep to its shape without losing anything; the 21 December split is set for her modules once. */
export function migratePrepData(data) {
  const p = data.prep && typeof data.prep === "object" ? data.prep : { split: null };
  if (!Array.isArray(p.questions)) p.questions = [];
  if (!p.courses || typeof p.courses !== "object") p.courses = {};
  if (!p.split || typeof p.split !== "object") {
    p.split = {};
    for (const [id, m] of Object.entries(data.modules || {})) if (m?.exam === "2026-12-21" && COMBINED_SPLIT[id]) p.split[id] = COMBINED_SPLIT[id];
  }
  p.progress = normPrep(p.progress);
  data.prep = p;
  return data;
}

/** Brings anything to the prep shape without losing what is there. */
export function normPrep(p) {
  const o = p && typeof p === "object" ? p : {};
  const obj = v => (v && typeof v === "object" && !Array.isArray(v) ? v : {});
  return { version: 1, answers: obj(o.answers), sessions: obj(o.sessions), flags: obj(o.flags), updatedAt: Number(o.updatedAt) || 0 };
}

/**
 * Two copies of her progress → one. Answers and flags are only ever added, so the union keeps
 * everything; a session present in both keeps the copy changed last. Nothing is ever lost.
 */
export function mergePrep(a, b) {
  const x = normPrep(a), y = normPrep(b);
  const sessions = { ...x.sessions };
  for (const [id, s] of Object.entries(y.sessions)) {
    const mine = sessions[id];
    if (!mine || (Number(s.updatedAt) || 0) > (Number(mine.updatedAt) || 0)) sessions[id] = s;
  }
  return {
    version: 1,
    answers: { ...x.answers, ...y.answers },
    sessions,
    flags: { ...x.flags, ...y.flags },
    updatedAt: Math.max(x.updatedAt, y.updatedAt),
  };
}

// ---- scoring one answer

/** Type A: `pick` is the stored option index. Type K′: `pick` is 4 booleans (or null for unanswered). */
export function scoreAnswer(q, pick) {
  if (q.type === "K") {
    const right = q.truth.filter((t, i) => Array.isArray(pick) && pick[i] === t).length;
    return { s: right / q.truth.length, right, points: right === 4 ? 1 : right === 3 ? 0.5 : 0 };
  }
  const ok = pick === q.answer;
  return { s: ok ? 1 : 0, right: ok ? 1 : 0, points: ok ? 1 : 0 };
}

// ---- mastery of a course

const PRIOR_N = 1.5;      // a gentle start: one wrong answer does not make a course red
const PRIOR_S = 0.55;
const HALF_LIFE = 21;     // days: older answers count less
const GREEN = { acc: 0.72, n: 4, coverage: 0.4 };
const RED = { acc: 0.5, n: 3 };

/** Her answers grouped by course: Map(course → [answer]), oldest first. */
export function answersByCourse(prep) {
  const m = new Map();
  for (const a of Object.values(normPrep(prep).answers)) {
    if (!a || !a.c) continue;
    if (!m.has(a.c)) m.set(a.c, []);
    m.get(a.c).push(a);
  }
  for (const list of m.values()) list.sort((a, b) => a.at - b.at);
  return m;
}

/**
 * → { level: none|red|yellow|green, acc, n, coverage, score, answered, missedConcepts, why }
 * acc: her recent accuracy, smoothed (recent answers weigh more, a repeat of the same question
 * less); coverage: the share of the course's concepts (by weight) she has answered well at least
 * once; score: 0..1 used for readiness. Green asks for a good accuracy on a few questions that
 * cover a fair part of the course, not perfection.
 */
export function courseMastery(course, answers = [], questions = [], now = Date.now()) {
  const byQ = new Map(questions.map(q => [q.id, q]));
  if (!answers.length) return { level: "none", acc: null, n: 0, coverage: 0, score: null, answered: 0, missedConcepts: [], why: "Not tested yet" };
  const seenQ = new Map();
  let sw = 0, ss = 0;
  for (const a of answers) {
    const age = Math.max(0, (now - a.at) / DAY);
    const repeat = seenQ.get(a.q) || 0;
    const w = Math.pow(0.5, age / HALF_LIFE) * (repeat ? 0.6 : 1);
    sw += w; ss += w * a.s;
    seenQ.set(a.q, repeat + 1);
  }
  const acc = (ss + PRIOR_N * PRIOR_S) / (sw + PRIOR_N);
  const n = seenQ.size;
  // concepts: the latest answer on each concept decides whether it is known
  const concepts = course?.concepts || [];
  const last = new Map();
  for (const a of answers) {
    const c = byQ.get(a.q)?.concept;
    if (c) last.set(c, a.s);
  }
  const total = concepts.reduce((s, c) => s + c.weight, 0) || 1;
  const known = concepts.filter(c => (last.get(c.key) ?? 0) >= 0.75).reduce((s, c) => s + c.weight, 0);
  const coverage = concepts.length ? known / total : Math.min(1, n / 8);
  const missedConcepts = concepts.filter(c => last.has(c.key) && last.get(c.key) < 0.75).map(c => c.key);
  let level = "yellow";
  if (acc >= GREEN.acc && n >= GREEN.n && coverage >= GREEN.coverage) level = "green";
  else if (acc < RED.acc && n >= RED.n) level = "red";
  const score = acc * (0.6 + 0.4 * coverage);
  const pct = Math.round(acc * 100);
  const why = level === "green" ? `${pct}% on ${n} questions, ${Math.round(coverage * 100)}% of the key ideas`
    : level === "red" ? `${pct}% on ${n} questions`
    : n < GREEN.n ? `${n} question${n === 1 ? "" : "s"} so far: a few more to know`
    : acc < GREEN.acc ? `${pct}% on ${n} questions: almost there`
    : `${pct}%, but only ${Math.round(coverage * 100)}% of the key ideas tried`;
  return { level, acc, n, coverage, score, answered: n, missedConcepts, why };
}

/** Mastery of every course of the bank: Map(course id → mastery). */
export function allMastery(bank, prep, now = Date.now()) {
  const by = answersByCourse(prep);
  const qs = new Map();
  for (const q of bank.questions) {
    if (!qs.has(q.course)) qs.set(q.course, []);
    qs.get(q.course).push(q);
  }
  const out = new Map();
  for (const c of Object.values(bank.courses)) out.set(c.id, courseMastery(c, by.get(c.id) || [], qs.get(c.id) || [], now));
  return out;
}

// ---- an exam: its courses, their weight, her readiness

export const daysLeft = (exam, now = Date.now()) => Math.ceil((Date.parse(`${exam.date}T08:00:00`) - now) / DAY);

/** The courses of an exam's subjects, each with `share`: the exam questions it is expected to carry. */
export function examCourses(exam, bank) {
  const out = [];
  for (const s of exam.subjects) {
    const list = Object.values(bank.courses).filter(c => c.subject === s.id).sort((a, b) => a.id.localeCompare(b.id));
    const wsum = list.reduce((t, c) => t + (c.weight || 2), 0) || 1;
    for (const c of list) out.push({ ...c, share: s.questions * (c.weight || 2) / wsum });
  }
  return out;
}

/**
 * → { subjects: [{ id, name, questions, level, counts, courses: [...], hasMaterial }], counts,
 *     coverage, estimate, tested, total }
 * estimate: her expected share of the exam's points if it were today, from her accuracy per course
 * (a course never tested counts at 40%, about what partial knowledge and guessing give); only an
 * estimate, and said so wherever it is shown.
 */
export function readiness(exam, bank, prep, now = Date.now()) {
  const m = allMastery(bank, prep, now);
  const courses = examCourses(exam, bank);
  const counts = { none: 0, red: 0, yellow: 0, green: 0 };
  let covered = 0, expected = 0, servable = 0;
  const subjects = exam.subjects.map(s => {
    const list = courses.filter(c => c.subject === s.id).map(c => ({ ...c, mastery: m.get(c.id) }));
    const sc = { none: 0, red: 0, yellow: 0, green: 0 };
    for (const c of list) { sc[c.mastery.level]++; counts[c.mastery.level]++; }
    for (const c of list) {
      const mm = c.mastery;
      const p = mm.level === "none" ? 0.4 : 0.4 + (mm.acc - 0.4) * Math.min(1, 0.4 + mm.coverage);
      expected += c.share * p;
      servable += c.share;
      if (mm.level !== "none") covered += c.share;
    }
    const tested = list.filter(c => c.mastery.level !== "none");
    const level = !list.length ? "none" : !tested.length ? "none"
      : sc.green >= list.length * 0.6 && !sc.red ? "green"
      : sc.red > list.length / 3 ? "red" : "yellow";
    return { id: s.id, name: s.name, questions: s.questions, ects: s.ects, level, counts: sc, courses: list, hasMaterial: list.length > 0 };
  });
  return {
    subjects, counts,
    coverage: servable ? covered / servable : 0,
    estimate: servable ? expected / servable : null,
    total: courses.length,
    tested: courses.length - counts.none,
  };
}

// ---- choosing what to practise

const NEED = { none: 1, red: 0.9, yellow: 0.6, green: 0.15 };

/**
 * The courses to work on now, best first: [{ course, gain, reason }]. The gain is the exam
 * questions a course carries times how much she still has to win on it. Close to the exam (3 days
 * or fewer), courses nearly ready count more and small untested ones less: securing points beats
 * covering everything.
 */
export function priorities(exam, bank, prep, now = Date.now()) {
  const m = allMastery(bank, prep, now);
  const d = daysLeft(exam, now);
  const courses = examCourses(exam, bank).filter(c => bank.questions.some(q => q.course === c.id));
  const shares = courses.map(c => c.share).sort((a, b) => a - b);
  const median = shares[Math.floor(shares.length / 2)] || 0;
  const recent = recentlyPractised(prep, now);
  return courses.map(c => {
    const mm = m.get(c.id);
    let gain = c.share * NEED[mm.level];
    if (d <= 3) {
      if (mm.level === "yellow") gain *= 1.3;
      if (mm.level === "none" && c.share < median) gain *= 0.6;
    }
    if (recent.has(c.id)) gain *= 0.7;           // practised in the last hours: let it rest a little
    const q = c.share >= 1.5 ? `about ${Math.round(c.share)} exam questions` : c.share >= 0.75 ? "about one exam question" : "a small part of the exam";
    const reason = mm.level === "none" ? `Never practised · ${q}`
      : mm.level === "red" ? `Weak (${Math.round(mm.acc * 100)}%) · ${q}`
      : mm.level === "yellow" ? `${mm.why} · ${q}`
      : `Ready: a quick check keeps it fresh`;
    return { course: c, mastery: mm, gain, reason };
  }).sort((a, b) => b.gain - a.gain);
}

function recentlyPractised(prep, now) {
  const s = new Set();
  for (const a of Object.values(normPrep(prep).answers)) if (now - a.at < 6 * 3600_000) s.add(a.c);
  return s;
}

/** What she answered last on each question: Map(q → { at, s, times }). */
export function questionHistory(prep) {
  const h = new Map();
  for (const a of Object.values(normPrep(prep).answers)) {
    const o = h.get(a.q);
    if (!o) h.set(a.q, { at: a.at, s: a.s, times: 1 });
    else { o.times++; if (a.at >= o.at) { o.at = a.at; o.s = a.s; } }
  }
  return h;
}

/**
 * `n` questions of one course, best first for her now: missed ones whose rest is over (a day),
 * then new ones on concepts she has not met (the course's central concepts first), then other new
 * ones, then the right ones seen longest ago. Difficulty follows her level: easier questions first
 * while a course is weak, harder ones once it is good. Flagged questions and those answered right
 * in the last 2 days are left out. `exclude`: ids already chosen.
 */
export function pickFromCourse(course, questions, prep, mastery, n, { now = Date.now(), exclude = new Set(), rand = Math.random } = {}) {
  const hist = questionHistory(prep);
  const flags = normPrep(prep).flags;
  const metConcepts = new Set();
  for (const q of questions) if (hist.has(q.id)) metConcepts.add(q.concept);
  const cw = new Map((course.concepts || []).map(c => [c.key, c.weight]));
  const want = mastery.level === "none" || mastery.level === "red" || (mastery.acc ?? 0.6) < 0.55 ? 1.6
    : (mastery.acc ?? 0) >= 0.75 ? 2.6 : 2.1;
  const scored = [];
  for (const q of questions) {
    if (exclude.has(q.id) || flags[q.id]) continue;
    const h = hist.get(q.id);
    let tier, sub = 0;
    if (h && h.s < 0.75) {
      if (now - h.at < DAY) continue;
      tier = 0; sub = -(now - h.at) / DAY;
    } else if (!h) {
      tier = metConcepts.has(q.concept) ? 2 : 1;
      sub = -(cw.get(q.concept) || 1) + Math.abs(q.difficulty - want) * 0.8;
    } else {
      if (now - h.at < 2 * DAY) continue;
      tier = 3; sub = -(now - h.at) / DAY;
    }
    scored.push({ q, key: tier * 100 + sub + rand() * 0.5 });
  }
  scored.sort((a, b) => a.key - b.key);
  // one question per concept first, so a short session touches several ideas
  const out = [], used = new Set();
  for (const { q } of scored) if (out.length < n && !used.has(q.concept)) { out.push(q); used.add(q.concept); }
  for (const { q } of scored) if (out.length < n && !out.includes(q)) out.push(q);
  return out;
}

/** Splits `n` over items by weight, at least `min` each when possible (largest remainders). */
export function apportion(n, weights, min = 0) {
  const k = weights.length;
  if (!k || n <= 0) return weights.map(() => 0);
  const base = weights.map(() => (min * k <= n ? min : 0));
  const rest = n - base.reduce((a, b) => a + b, 0);
  const sum = weights.reduce((a, b) => a + b, 0) || 1;
  const raw = weights.map(w => (rest * w) / sum);
  const out = raw.map((r, i) => base[i] + Math.floor(r));
  let left = n - out.reduce((a, b) => a + b, 0);
  raw.map((r, i) => [r - Math.floor(r), i]).sort((a, b) => b[0] - a[0]).forEach(([, i]) => { if (left > 0) { out[i]++; left--; } });
  return out;
}

/** Interleaves lists so the session does not run one course after another. */
function interleave(groups, rand) {
  const out = [];
  const g = groups.map(x => [...x]).filter(x => x.length);
  while (g.length) {
    g.sort((a, b) => b.length - a.length || rand() - 0.5);
    out.push(g[0].shift());
    if (g.length > 1) out.push(g[1].shift());
    for (let i = g.length - 1; i >= 0; i--) if (!g[i].length) g.splice(i, 1);
  }
  return out;
}

const byCourse = bank => {
  const m = new Map();
  for (const q of bank.questions) { if (!m.has(q.course)) m.set(q.course, []); m.get(q.course).push(q); }
  return m;
};

/**
 * Smart training: `n` questions chosen for her. → { questions, plan: [{ course, count, reason }] }.
 * Two to four questions per course, on the courses with the best gain.
 */
export function smartSession(exam, bank, prep, n = 15, { now = Date.now(), rand = Math.random } = {}) {
  const pr = priorities(exam, bank, prep, now).filter(p => p.gain > 0);
  const m = byCourse(bank);
  const per = n <= 10 ? 2 : 3;
  const plan = [], groups = [], taken = new Set();
  let left = n;
  for (const p of pr) {
    if (left <= 0) break;
    const k = Math.min(left, p.mastery.level === "green" ? 2 : per + (p.mastery.level === "red" ? 1 : 0));
    const qs = pickFromCourse(p.course, m.get(p.course.id) || [], prep, p.mastery, k, { now, exclude: taken, rand });
    if (!qs.length) continue;
    qs.forEach(q => taken.add(q.id));
    groups.push(qs);
    plan.push({ course: p.course.id, title: p.course.title, count: qs.length, reason: p.reason });
    left -= qs.length;
  }
  // few courses left to work on: top up from the same ones, best first
  for (let round = 0; left > 0 && round < 3; round++) {
    let added = 0;
    for (const p of pr) {
      if (left <= 0) break;
      const qs = pickFromCourse(p.course, m.get(p.course.id) || [], prep, p.mastery, Math.min(left, 2), { now, exclude: taken, rand });
      if (!qs.length) continue;
      qs.forEach(q => taken.add(q.id));
      const at = plan.findIndex(x => x.course === p.course.id);
      if (at === -1) { groups.push(qs); plan.push({ course: p.course.id, title: p.course.title, count: qs.length, reason: p.reason }); }
      else { groups[at].push(...qs); plan[at].count += qs.length; }
      left -= qs.length; added += qs.length;
    }
    if (!added) break;
  }
  return { questions: interleave(groups, rand), plan };
}

/**
 * The whole programme, as the exam is built: each subject its share of the `n` questions (the
 * exam's own split), each course its share within the subject. Subjects with no material are
 * skipped and named in `missing`. → { questions, plan, missing }
 */
export function fullSession(exam, bank, prep, n = exam.questions, { now = Date.now(), rand = Math.random } = {}) {
  const m = byCourse(bank);
  const mastery = allMastery(bank, prep, now);
  const scale = n / exam.questions;
  const subjects = exam.subjects.map(s => ({ ...s, courses: examCourses({ subjects: [s] }, bank).filter(c => (m.get(c.id) || []).length) }));
  const missing = subjects.filter(s => !s.courses.length).map(s => ({ id: s.id, name: s.name, questions: Math.round(s.questions * scale) }));
  const served = subjects.filter(s => s.courses.length);
  const counts = apportion(Math.round(served.reduce((t, s) => t + s.questions, 0) * scale), served.map(s => s.questions));
  const groups = [], plan = [];
  served.forEach((s, i) => {
    const per = apportion(counts[i], s.courses.map(c => c.weight || 2));
    s.courses.forEach((c, j) => {
      if (!per[j]) return;
      const qs = pickFromCourse(c, m.get(c.id), prep, mastery.get(c.id), per[j], { now, rand });
      if (qs.length) { groups.push(qs); plan.push({ course: c.id, title: c.title, count: qs.length }); }
    });
  });
  // the real exam mixes formats inside each subject; keep subjects together as a paper does
  return { questions: groups.flat(), plan, missing };
}

/**
 * Her own selection: `courseIds`, `n` questions split by each course's importance (at least one
 * each when n allows). → { questions, plan }
 */
export function customSession(bank, prep, courseIds, n, { now = Date.now(), rand = Math.random } = {}) {
  const m = byCourse(bank);
  const mastery = allMastery(bank, prep, now);
  const list = courseIds.map(id => bank.courses[id]).filter(c => c && (m.get(c.id) || []).length);
  const per = apportion(n, list.map(c => c.weight || 2), n >= list.length ? 1 : 0);
  const groups = [], plan = [];
  list.forEach((c, i) => {
    if (!per[i]) return;
    const qs = pickFromCourse(c, m.get(c.id), prep, mastery.get(c.id), per[i], { now, rand });
    if (qs.length) { groups.push(qs); plan.push({ course: c.id, title: c.title, count: qs.length }); }
  });
  return { questions: interleave(groups, rand), plan };
}

// ---- a session: saved after every answer, so it survives closing the app or changing device

/**
 * kind: "smart" | "full" | "custom"; `qids` in order. answers: [{ pick, s, points } | null] by index.
 */
export function newSession({ id, kind, exam, qids, plan = [], label = "", now = Date.now() }) {
  return { id, kind, exam, label, qids, plan, answers: qids.map(() => null), pos: 0, startedAt: now, updatedAt: now, done: false, endedAt: null, before: null };
}

/** The summary after a session: points, what she knows, what to revisit, levels before → after. */
export function sessionSummary(session, bank, prepBefore, prepAfter, now = Date.now()) {
  const qs = new Map(bank.questions.map(q => [q.id, q]));
  let points = 0, answered = 0;
  const good = new Map(), bad = new Map();
  session.qids.forEach((id, i) => {
    const a = session.answers[i], q = qs.get(id);
    if (!a || !q) return;
    answered++; points += a.points;
    const key = `${q.course}:${q.concept}`;
    (a.s >= 0.75 ? good : bad).set(key, q);
  });
  for (const k of bad.keys()) good.delete(k);
  const label = q => bank.courses[q.course]?.concepts?.find(c => c.key === q.concept)?.label || q.concept;
  const courses = [...new Set(session.qids.filter((_, i) => session.answers[i]).map(id => qs.get(id)?.course).filter(Boolean))];
  const before = allMastery(bank, prepBefore, now), after = allMastery(bank, prepAfter, now);
  return {
    points, answered, total: session.qids.length,
    known: [...good.values()].map(q => ({ course: q.course, concept: label(q) })),
    revisit: [...bad.values()].map(q => ({ course: q.course, concept: label(q), qid: q.id })),
    changes: courses.map(c => ({ course: c, title: bank.courses[c]?.title || c, from: before.get(c)?.level || "none", to: after.get(c)?.level || "none" })),
  };
}

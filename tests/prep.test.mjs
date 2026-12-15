import { test } from "node:test";
import assert from "node:assert/strict";
import {
  checkQuestion, parsePrep, parseReview, applyReview, tooClose, similarity, prepPrompt, reviewPrompt, extractJson, qualityStats, STYLE,
} from "../ui/js/prep-core.js";
import {
  emptyPrep, mergePrep, scoreAnswer, courseMastery, readiness, priorities, smartSession, fullSession, customSession,
  apportion, sessionSummary, newSession, pickFromCourse, daysLeft,
} from "../ui/js/prep-mastery.js";

const A = (over = {}) => ({ type: "A", stem: "Which channel carries the upstroke of the ventricular action potential?", options: ["Nav1.5", "Cav1.2", "Kv11.1", "Kir2.1", "HCN4"], answer: 0, why: "Fast sodium current through Nav1.5 drives phase 0.", concept: "upstroke", difficulty: 2, source: { doc: "x.pdf", slides: [3] }, ...over });
const K = (over = {}) => ({ type: "K", stem: "Judge each statement about the L-type calcium channel in ventricular myocytes.", statements: ["It triggers calcium release from the SR.", "It is blocked by nanomolar tetrodotoxin.", "It is enhanced by beta-adrenergic stimulation.", "It sits in the SR membrane."], truth: [true, false, true, false], whys: ["a", "b", "c", "d"], concept: "ltcc", difficulty: 2, source: { doc: "x.pdf", slides: [5] }, ...over });

// ---- checking generated questions

test("checkQuestion accepts a good type A and type K′ question", () => {
  assert.equal(checkQuestion(A()).answer, 0);
  assert.deepEqual(checkQuestion(K()).truth, [true, false, true, false]);
});

test("checkQuestion rejects broken questions", () => {
  assert.throws(() => checkQuestion(A({ options: ["a", "b", "c", "d"] })), /5 options/);
  assert.throws(() => checkQuestion(A({ options: ["a", "b", "c", "d", "All of the above"] })), /all of the above/);
  assert.throws(() => checkQuestion(A({ options: ["a", "a", "c", "d", "e"] })), /same/);
  assert.throws(() => checkQuestion(A({ answer: 7 })), /right option/);
  assert.throws(() => checkQuestion(A({ stem: "According to the lecture, which channel opens first in phase 0?" })), /lecture/);
  assert.throws(() => checkQuestion(K({ truth: [true, false] })), /truth/);
  assert.throws(() => checkQuestion(K({ whys: ["a"] })), /explanation/);
  assert.throws(() => checkQuestion(A({ type: "X" })), /type/);
});

test("checkQuestion normalises labels, letters and slide numbers", () => {
  const q = checkQuestion(A({ options: ["A) Nav1.5", "B) Cav1.2", "C) Kv11.1", "D) Kir2.1", "E) HCN4"], answer: "A", source: { doc: "x.pdf", slides: ["3", 999, "slide 4"] } }), { pages: 50 });
  assert.equal(q.options[0], "Nav1.5");
  assert.equal(q.answer, 0);
  assert.deepEqual(q.source.slides, [3, 4]);
  assert.deepEqual(checkQuestion(K({ truth: ["+", "-", "true", "false"] })).truth, [true, false, true, false]);
});

test("parsePrep keeps the good questions, maps loose concept keys, reports the rest", () => {
  const reply = `Here you go:\n\`\`\`json\n${JSON.stringify({ course_weight: 3, concepts: [{ key: "upstroke", label: "Upstroke", weight: 3 }, { key: "ltcc", label: "L-type channel", weight: 2 }], questions: [A(), K({ concept: "LTCC" }), A({ options: [] })] })}\n\`\`\``;
  const r = parsePrep(reply);
  assert.equal(r.courseWeight, 3);
  assert.equal(r.questions.length, 2);
  assert.equal(r.questions[1].concept, "ltcc");
  assert.equal(r.skipped.length, 1);
  assert.throws(() => parsePrep('{"questions": []}'), /No question/);
});

test("extractJson finds an object among text and braces inside strings", () => {
  assert.equal(extractJson('ok {"a": "x}"} and {"b":1}').a, "x}");
});

test("the review drops, keeps, and only accepts a fix that changes nothing", () => {
  const q = checkQuestion(A());
  const reviews = parseReview('{"reviews":[{"i":0,"verdict":"ok"},{"i":1,"verdict":"drop","issue":"ambiguous"},{"i":2,"verdict":"fix","answer":1}]}', 3);
  assert.equal(applyReview(q, reviews.get(0), "codex").checkedBy, "codex");
  assert.equal(applyReview(q, reviews.get(1), "codex"), null);
  assert.equal(applyReview(q, reviews.get(2), "codex"), null); // the explanation was for the old key
  assert.equal(applyReview(q, undefined, "codex").checkedBy, null);
});

test("a question close to a protected sample is caught, a different one is not", () => {
  const sample = "Isolated single cardiomyocyte: the maximal upstroke velocity of an action potential depends on the equilibrium potential of Ca2+ ions, the density of Na+ channels, the degree of gap junctional coupling";
  const copy = checkQuestion(A({ stem: "In an isolated single cardiomyocyte, the maximal upstroke velocity of an action potential depends on", options: ["the density of Na+ channels", "the equilibrium potential of Ca2+ ions", "the degree of gap junctional coupling", "RyR inactivation", "Cl- channels"] }));
  assert.equal(tooClose(copy, [sample]), true);
  assert.equal(tooClose(checkQuestion(K()), [sample]), false);
  assert.ok(similarity("a b c", "x y z").shingles === 0);
});

test("both engines get one and the same prompt, with the style but never the samples", () => {
  const p = prepPrompt({ subject: "Heart", title: "EC coupling", text: "=== x.pdf — slide 1 ===\nhello", count: 10 });
  assert.ok(p.includes(STYLE));
  assert.ok(p.includes("Exactly 4 questions are type K′"));
  assert.ok(reviewPrompt({ title: "t", text: "s", questions: [checkQuestion(A())] }).includes("← key"));
  assert.equal(qualityStats([checkQuestion(A()), checkQuestion(K())]).typeK, 0.5);
});

// ---- progress, mastery and sessions

const DAY = 86_400_000;
const NOW = Date.parse("2026-12-14T10:00:00");
const course = (id, subject, concepts = ["a", "b", "c", "d"], weight = 2) => ({ id, subject, title: id, weight, concepts: concepts.map(k => ({ key: k, label: k.toUpperCase(), weight: 2 })) });
function makeBank() {
  const courses = { h1: course("h1", "heart"), h2: course("h2", "heart"), h3: course("h3", "heart", ["a", "b"], 1), b1: course("b1", "blood") };
  const questions = [];
  for (const c of Object.values(courses)) {
    c.concepts.forEach((k, i) => {
      for (let j = 0; j < 3; j++) questions.push({ id: `${c.id}-${k.key}-${j}`, course: c.id, subject: c.subject, type: "A", stem: "s", options: ["1", "2", "3", "4", "5"], answer: 0, why: "w", concept: k.key, difficulty: (i + j) % 3 + 1 });
    });
  }
  const exam = { id: "x", name: "X", date: "2026-12-21", questions: 40, subjects: [{ id: "heart", name: "Heart", questions: 25 }, { id: "blood", name: "Blood", questions: 13 }, { id: "kidney", name: "Kidney", questions: 2 }] };
  return { exams: [exam], courses, questions };
}
const answer = (prep, q, s, at = NOW - DAY, sess = "s1") => { prep.answers[`${sess}:${q}:${at}`] = { q, c: q.split("-")[0], at, s, sess }; };

test("a course is grey until tested, and one mistake does not make it red", () => {
  const b = makeBank(), c = b.courses.h1, qs = b.questions.filter(q => q.course === "h1");
  assert.equal(courseMastery(c, [], qs, NOW).level, "none");
  const p = emptyPrep();
  answer(p, "h1-a-0", 0);
  const m = courseMastery(c, Object.values(p.answers), qs, NOW);
  assert.equal(m.level, "yellow");
});

test("green needs a good share right on a few questions covering part of the course, not perfection", () => {
  const b = makeBank(), c = b.courses.h1, qs = b.questions.filter(q => q.course === "h1");
  const p = emptyPrep();
  ["h1-a-0", "h1-b-0", "h1-c-0", "h1-d-0"].forEach(q => answer(p, q, 1));
  answer(p, "h1-a-1", 0); // one miss among five
  answer(p, "h1-a-2", 1, NOW - DAY / 2);
  const m = courseMastery(c, Object.values(p.answers).sort((x, y) => x.at - y.at), qs, NOW);
  assert.equal(m.level, "green", m.why);
  const bad = emptyPrep();
  ["h1-a-0", "h1-b-0", "h1-c-0", "h1-d-0"].forEach(q => answer(bad, q, 0));
  assert.equal(courseMastery(c, Object.values(bad.answers), qs, NOW).level, "red");
});

test("K′ is scored like the exam: all four 1 point, three ½, and mastery counts each statement", () => {
  const q = checkQuestion(K());
  assert.deepEqual(scoreAnswer(q, [true, false, true, false]), { s: 1, right: 4, points: 1 });
  assert.equal(scoreAnswer(q, [true, false, true, true]).points, 0.5);
  assert.equal(scoreAnswer(q, [false, true, true, true]).points, 0);
  assert.equal(scoreAnswer(checkQuestion(A()), 0).points, 1);
});

test("merging two devices' progress never loses an answer, and keeps the newer session", () => {
  const a = emptyPrep(), b = emptyPrep();
  a.answers.x = { q: "q1", c: "h1", at: 1, s: 1 };
  b.answers.y = { q: "q2", c: "h1", at: 2, s: 0 };
  a.sessions.s = { id: "s", updatedAt: 5, pos: 1 };
  b.sessions.s = { id: "s", updatedAt: 9, pos: 4 };
  b.flags.q3 = { at: 3 };
  const m = mergePrep(a, b);
  assert.deepEqual(Object.keys(m.answers).sort(), ["x", "y"]);
  assert.equal(m.sessions.s.pos, 4);
  assert.ok(m.flags.q3);
  assert.deepEqual(mergePrep(m, a), mergePrep(a, m));
  assert.deepEqual(mergePrep(null, undefined).answers, {});
});

test("readiness: courses per level, subjects without material named, estimate between 0 and 1", () => {
  const b = makeBank();
  const p = emptyPrep();
  answer(p, "h1-a-0", 1);
  const r = readiness(b.exams[0], b, p, NOW);
  assert.equal(r.total, 4);
  assert.equal(r.tested, 1);
  assert.equal(r.subjects.find(s => s.id === "kidney").hasMaterial, false);
  assert.ok(r.estimate > 0.3 && r.estimate < 1);
  assert.equal(daysLeft(b.exams[0], NOW), 7);
});

test("priorities favour heavy untested courses, and close to the exam the nearly ready ones", () => {
  const b = makeBank();
  const p = emptyPrep();
  const pr = priorities(b.exams[0], b, p, NOW);
  assert.equal(pr[pr.length - 1].course.id, "h3"); // lightest course last
  ["b1-a-0", "b1-b-0", "b1-c-0", "b1-d-0"].forEach(q => answer(p, q, 1, NOW - 3 * DAY));
  const late = priorities(b.exams[0], b, p, Date.parse("2026-12-19T10:00:00"));
  assert.notEqual(late[0].course.id, "b1"); // b1 is green now: other courses come first
});

test("pickFromCourse: missed ones after a day's rest, new concepts before seen ones, no fresh repeats", () => {
  const b = makeBank(), c = b.courses.h1, qs = b.questions.filter(q => q.course === "h1");
  const p = emptyPrep();
  answer(p, "h1-a-0", 0, NOW - 2 * DAY);       // missed, rested: comes first
  answer(p, "h1-b-0", 0, NOW - 3600_000);      // missed an hour ago: not now
  answer(p, "h1-c-0", 1, NOW - 3600_000);      // right an hour ago: not now
  const m = courseMastery(c, Object.values(p.answers), qs, NOW);
  const got = pickFromCourse(c, qs, p, m, 4, { now: NOW, rand: () => 0.5 }).map(q => q.id);
  assert.equal(got[0], "h1-a-0");
  assert.ok(!got.includes("h1-b-0") && !got.includes("h1-c-0"));
  assert.ok(got.some(id => id.startsWith("h1-d")), "an untouched concept is drawn");
});

test("smart, full and custom sessions", () => {
  const b = makeBank();
  const p = emptyPrep();
  const s = smartSession(b.exams[0], b, p, 10, { now: NOW, rand: () => 0.3 });
  assert.equal(s.questions.length, 10);
  assert.equal(new Set(s.questions.map(q => q.id)).size, 10);
  assert.ok(s.plan.length >= 3);
  const f = fullSession(b.exams[0], b, p, 40, { now: NOW, rand: () => 0.3 });
  assert.deepEqual(f.missing.map(x => x.id), ["kidney"]);
  const heart = f.questions.filter(q => q.subject === "heart").length, blood = f.questions.filter(q => q.subject === "blood").length;
  assert.equal(heart, 25); assert.equal(blood, 12); // blood has 12 questions in this bank
  const c = customSession(b, p, ["h1", "b1"], 6, { now: NOW, rand: () => 0.3 });
  assert.equal(c.questions.length, 6);
  assert.equal(apportion(10, [1, 1, 2]).reduce((x, y) => x + y), 10);
  assert.deepEqual(apportion(2, [1, 1, 1], 1), [1, 1, 0]);
});

test("the summary after a session: points, concepts known and to revisit, levels before and after", () => {
  const b = makeBank();
  const before = emptyPrep();
  const ids = ["h1-a-0", "h1-b-0", "h1-c-0", "h1-d-0"];
  const s = newSession({ id: "s9", kind: "custom", exam: "x", qids: ids, now: NOW });
  const after = emptyPrep();
  ids.forEach((q, i) => { const ok = i < 3; s.answers[i] = { pick: ok ? 0 : 1, s: ok ? 1 : 0, points: ok ? 1 : 0 }; answer(after, q, ok ? 1 : 0, NOW, "s9"); });
  const sm = sessionSummary(s, b, before, after, NOW);
  assert.equal(sm.points, 3);
  assert.deepEqual(sm.revisit.map(r => r.concept), ["D"]);
  assert.equal(sm.known.length, 3);
  assert.deepEqual(sm.changes[0], { course: "h1", title: "h1", from: "none", to: "yellow" });
});

test("migratePrepData: v10 data gets an empty Exams part with the 21 December split, and keeps what is there", async () => {
  const { migratePrepData } = await import("../ui/js/prep-mastery.js");
  const d = migratePrepData({ modules: { heart: { exam: "2026-12-21" }, kidney: { exam: "2026-12-21" }, patho: { exam: "2027-01-08" } } });
  assert.deepEqual(d.prep.split, { heart: 25, kidney: 13 });
  assert.deepEqual(d.prep.questions, []);
  d.prep.split.heart = 30; d.prep.questions.push({ id: "q1" }); d.prep.progress.answers.x = { q: "q1", c: "heart-01", at: 1, s: 1 };
  const again = migratePrepData(JSON.parse(JSON.stringify(d)));
  assert.equal(again.prep.split.heart, 30);
  assert.equal(again.prep.questions.length, 1);
  assert.ok(again.prep.progress.answers.x);
});

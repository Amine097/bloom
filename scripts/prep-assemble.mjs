#!/usr/bin/env node
// Puts together the bank the web server hands out: exams.json (the exams and how their questions
// split between subjects) + one or more bank parts built by prep-build.mjs. Questions are merged by
// id; a course keeps the first concepts it was given, so her mastery stays comparable.
//   node scripts/prep-assemble.mjs --exams exams.json --out bank.json part1.json [part2.json …]
import { readFileSync, writeFileSync } from "node:fs";
const arg = n => { const i = process.argv.indexOf(`--${n}`); return i === -1 ? null : process.argv[i + 1]; };
const exams = JSON.parse(readFileSync(arg("exams"), "utf8"));
const skip = new Set(["--exams", arg("exams"), "--out", arg("out"), "--checked-only"]);
const parts = process.argv.slice(2).filter(a => !skip.has(a));
const out = { version: 1, builtAt: new Date().toISOString(), exams, courses: {}, questions: [] };
const seen = new Set();
for (const p of parts) {
  const b = JSON.parse(readFileSync(p, "utf8"));
  for (const [id, c] of Object.entries(b.courses)) if (!out.courses[id]) out.courses[id] = c;
  for (const q of b.questions) {
    if (process.argv.includes("--checked-only") && !q.checkedBy) continue;
    if (!seen.has(q.id)) { seen.add(q.id); out.questions.push(q); }
  }
}
writeFileSync(arg("out"), JSON.stringify(out));
console.log(`${out.questions.length} questions, ${Object.keys(out.courses).length} courses, ${exams.length} exams`);

#!/usr/bin/env node
// Builds or grows the exam-preparation question bank, outside the repo (course content is private).
//
//   node scripts/prep-build.mjs --dir <work dir> [--courses heart-01,blood-04] [--engine claude|codex|alt]
//        [--count 16] [--review] [--parallel 4] [--out bank-part.json]
//
// <work dir> holds courses.json ([{ id, subject, title, pages }]) and corpus/<id>.txt (the slides'
// text in "=== doc — slide n ===" blocks), plus samples.txt: the protected sample exam questions,
// one per blank-line-separated block, that no generated question may come close to.
// Every course goes through the same prompt (prep-core.js) whatever the engine; with --review the
// other engine checks each question against the slides, and the wrong ones are dropped.
// The result is merged into <work dir>/bank.json (questions and concepts per course).

import { spawn } from "node:child_process";
import { readFileSync, writeFileSync, existsSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { prepPrompt, reviewPrompt, parsePrep, parseReview, applyReview, tooClose, hash } from "../ui/js/prep-core.js";

const arg = (name, dflt) => {
  const i = process.argv.indexOf(`--${name}`);
  return i === -1 ? dflt : process.argv[i + 1] ?? true;
};
const flag = name => process.argv.includes(`--${name}`);

const DIR = arg("dir");
if (!DIR) { console.error("--dir is required"); process.exit(2); }
const ENGINE = arg("engine", "alt");
const COUNT = Number(arg("count", 16));
// per subject: --count-by heart=14,pkpd=24
const COUNT_BY = Object.fromEntries(String(arg("count-by", "")).split(",").filter(Boolean).map(x => x.split("=")).map(([k, v]) => [k, Number(v)]));
const PARALLEL = Number(arg("parallel", 4));
const REVIEW = flag("review");
const OUT = arg("out", join(DIR, "bank.json"));
const SUBJECTS = { heart: "Heart", cns: "CNS", blood: "Blood", tumor: "Tumor Biology", pkpd: "PK/PD", pharma: "Pharmacology", kidney: "Kidney", modelling: "Modelling II" };

const courses = JSON.parse(readFileSync(join(DIR, "courses.json"), "utf8"));
const wanted = arg("courses") ? String(arg("courses")).split(",") : courses.map(c => c.id);
const samples = existsSync(join(DIR, "samples.txt"))
  ? readFileSync(join(DIR, "samples.txt"), "utf8").split(/\n\s*\n/).map(s => s.trim()).filter(Boolean) : [];
const bank = existsSync(OUT) ? JSON.parse(readFileSync(OUT, "utf8")) : { courses: {}, questions: [] };
const today = new Date().toISOString().slice(0, 10);

/** Runs one CLI with the prompt on stdin, no tools; resolves with its final text. */
function run(who, prompt, timeoutMs = 20 * 60_000) {
  const dir = mkdtempSync(join(tmpdir(), "prep-"));
  const last = join(dir, "last.txt");
  const [cmd, args] = who === "claude"
    ? ["claude", ["-p", "--model", "opus", "--effort", "high", "--output-format", "text", "--disallowedTools", "Bash,Read,Write,Edit,Glob,Grep,WebFetch,WebSearch,Task"]]
    : ["codex", ["exec", "--skip-git-repo-check", "--ephemeral", "-s", "read-only", "-c", "model_reasoning_effort=high", "-o", last, "-"]];
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { cwd: dir, stdio: ["pipe", "pipe", "pipe"] });
    let out = "", err = "";
    const t = setTimeout(() => { p.kill("SIGTERM"); reject(new Error(`${who} timed out`)); }, timeoutMs);
    p.stdout.on("data", d => { out += d; });
    p.stderr.on("data", d => { err += d; });
    p.on("error", e => { clearTimeout(t); reject(e); });
    p.on("close", code => {
      clearTimeout(t);
      let text = out;
      if (who === "codex" && existsSync(last)) text = readFileSync(last, "utf8");
      rmSync(dir, { recursive: true, force: true });
      if (code !== 0 && !text.trim()) return reject(new Error(`${who} exited ${code}: ${err.slice(-400)}`));
      if (/hit your .{0,20}limit|usage limit|rate limit/i.test(text.slice(0, 300)) && text.length < 400) {
        limited.add(who);
        return reject(new Error(`${who} reached its usage limit`));
      }
      resolve(text);
    });
    p.stdin.end(prompt);
  });
}

const limited = new Set();
const other = who => (who === "claude" ? "codex" : "claude");

async function buildCourse(c, idx) {
  let who = ENGINE === "alt" ? (idx % 2 ? "codex" : "claude") : ENGINE;
  if (limited.has(who)) who = other(who);
  if (limited.has(who)) throw new Error(`${c.id}: both assistants are at their usage limit`);
  const text = readFileSync(join(DIR, "corpus", `${c.id}.txt`), "utf8");
  const have = bank.questions.filter(q => q.course === c.id);
  const known = bank.courses[c.id]?.concepts;
  const t0 = Date.now();
  const prompt = prepPrompt({ subject: SUBJECTS[c.subject] || c.subject, title: c.title, text, count: COUNT_BY[c.subject] || COUNT, avoid: have.map(q => q.stem), concepts: known });
  let parsed;
  for (let attempt = 1; ; attempt++) {
    let raw = "";
    try { raw = await run(who, prompt); parsed = parsePrep(raw, { pages: c.pages || 0, concepts: known }); break; }
    catch (e) {
      if (raw) writeFileSync(join(DIR, `raw-${c.id}-${who}-${attempt}.txt`), raw);
      if (attempt >= 2) throw new Error(`${c.id} (${who}): ${e.message}`);
      console.log(`  ${c.id}: ${who} failed (${e.message}); retrying`);
    }
  }
  let qs = parsed.questions.map(q => ({
    id: `q_${c.id}_${hash(q.stem + (q.options || q.statements).join("|"))}`,
    course: c.id, subject: c.subject, ...q, by: who, checkedBy: null, addedAt: today,
  }));
  const close = qs.filter(q => tooClose(q, samples));
  qs = qs.filter(q => !close.includes(q));
  let dropped = [];
  if (REVIEW && qs.length) {
    const reviewer = other(who);
    try {
      const reviews = parseReview(await run(reviewer, reviewPrompt({ title: c.title, text, questions: qs })), qs.length);
      const kept = [];
      qs.forEach((q, i) => {
        const r = applyReview(q, reviews.get(i), reviewer);
        if (r) kept.push(r); else dropped.push({ stem: q.stem, issue: reviews.get(i)?.issue || "" });
      });
      qs = kept;
    } catch (e) { console.log(`  ${c.id}: review by ${reviewer} failed (${e.message}); questions kept unchecked`); }
  }
  return { c, who, parsed, qs, close: close.length, dropped, secs: Math.round((Date.now() - t0) / 1000) };
}

function save() { writeFileSync(OUT, JSON.stringify(bank, null, 1)); }

if (flag("review-only")) {
  // checks the questions nobody has checked yet, each by the engine that did not write it
  const todo = courses.filter(c => wanted.includes(c.id) && bank.questions.some(q => q.course === c.id && !q.checkedBy));
  const q2 = [...todo];
  const one = async () => {
    while (q2.length) {
      const c = q2.shift();
      const text = readFileSync(join(DIR, "corpus", `${c.id}.txt`), "utf8");
      for (const writer of ["claude", "codex"]) {
        const qs = bank.questions.filter(q => q.course === c.id && !q.checkedBy && q.by === writer);
        const reviewer = other(writer);
        if (!qs.length || limited.has(reviewer)) continue;
        try {
          const reviews = parseReview(await run(reviewer, reviewPrompt({ title: c.title, text, questions: qs })), qs.length);
          let dropped = 0;
          qs.forEach((q, i) => {
            const r = applyReview(q, reviews.get(i), reviewer);
            const at = bank.questions.indexOf(q);
            if (r) bank.questions[at] = r; else { bank.questions.splice(at, 1); dropped++; }
          });
          save();
          console.log(`${c.id}: ${qs.length} checked by ${reviewer}, ${dropped} dropped`);
        } catch (e) { console.log(`${c.id}: review by ${reviewer} failed (${e.message})`); }
      }
    }
  };
  await Promise.all(Array.from({ length: PARALLEL }, one));
  console.log(`unchecked left: ${bank.questions.filter(q => !q.checkedBy).length}`);
  process.exit(0);
}

const queue = courses.filter(c => wanted.includes(c.id)).map((c, i) => [c, i]);
const report = [];
async function worker() {
  while (queue.length) {
    const [c, i] = queue.shift();
    try {
      const r = await buildCourse(c, i);
      const ids = new Set(bank.questions.map(q => q.id));
      bank.courses[c.id] = {
        id: c.id, subject: c.subject, title: c.title, doc: (c.src?.[0]?.[1]) || null, pages: c.pages || 0,
        weight: bank.courses[c.id]?.weight ?? r.parsed.courseWeight,
        concepts: bank.courses[c.id]?.concepts ?? r.parsed.concepts,
      };
      bank.questions.push(...r.qs.filter(q => !ids.has(q.id)));
      save();
      const line = `${c.id} ${r.who}: ${r.qs.length} kept, ${r.parsed.skipped.length} invalid, ${r.close} too close to a sample, ${r.dropped.length} dropped by review (${r.secs}s)`;
      console.log(line);
      report.push({ id: c.id, who: r.who, kept: r.qs.length, invalid: r.parsed.skipped, close: r.close, dropped: r.dropped, secs: r.secs });
    } catch (e) {
      console.log(`FAILED ${e.message}`);
      report.push({ id: c.id, error: e.message });
    }
  }
}
await Promise.all(Array.from({ length: PARALLEL }, worker));
writeFileSync(join(DIR, `report-${Date.now()}.json`), JSON.stringify(report, null, 1));
console.log(`bank: ${bank.questions.length} questions in ${Object.keys(bank.courses).length} courses`);

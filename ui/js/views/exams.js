// Exams: her coming exams, how ready she is, and training in three modes (Smart training, Full
// preparation, Custom). Every mode is practice: each answer is corrected and explained at once.
// Logic in prep-mastery.js (pure), data in prep-store.js (this device + the server).

import { esc, icon, toast } from "../ui.js";
import { P, savePrep, sync, pendingSync } from "../prep-store.js";
import {
  LEVEL_NAMES, readiness, priorities, daysLeft, smartSession, fullSession, customSession,
  newSession, scoreAnswer, sessionSummary, allMastery, normPrep,
} from "../prep-mastery.js";

// ---- view state (not saved)
const V = {
  screen: "home",       // home | exam | custom | full | quiz | summary | subject
  exam: null,           // exam id
  subject: null,        // subject id opened in the exam page
  pick: new Set(),      // custom selection: course ids
  n: 20,                // custom: number of questions
  smartN: 15,
  fullN: null,
  sess: null,           // session id in progress
  kPick: [null, null, null, null],
  shown: false,         // the current question's correction is shown
  summary: null,
  confirmStop: false,
};

let rerender = () => {};
// the desktop app writes questions with her assistants: { state(id) → null|"queued"|"working"|"done:n"|"error:…", make(ids), left() }
let maker = null;
export const setMaker = m => { maker = m; };
const counts = () => { const m = new Map(); for (const q of bank().questions) m.set(q.course, (m.get(q.course) || 0) + 1); return m; };
export const setRerender = f => { rerender = f; };
const go = (screen, extra = {}) => { Object.assign(V, { screen }, extra); rerender(true); };

const bank = () => P.bank;
const exams = () => (bank()?.exams || []).slice().sort((a, b) => a.date.localeCompare(b.date));
const examOf = id => exams().find(e => e.id === id);
const qById = () => new Map(bank().questions.map(q => [q.id, q]));
const courseOf = id => bank().courses[id];
const subjectName = (exam, sid) => exam?.subjects.find(s => s.id === sid)?.name || sid;
const rid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36);

const dot = (level, title = LEVEL_NAMES[level]) => `<span class="pdot ${level}" title="${esc(title)}" aria-label="${esc(title)}"></span>`;
const days = n => (n > 1 ? `${n} days left` : n === 1 ? "Tomorrow" : n === 0 ? "Today" : "Past");
const pct = x => `${Math.round(x * 100)}%`;
const fmtDate = iso => new Date(`${iso}T12:00:00`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "long" });

function openSessions() {
  return Object.values(normPrep(P.prep).sessions).filter(s => !s.done && s.answers.some(a => a) && s.answers.some(a => !a))
    .sort((a, b) => b.updatedAt - a.updatedAt);
}

// ---- screens

export function render() {
  if (!bank()) return `<div class="empty">${icon("book", 28)}<p>The questions are not here yet. Check your connection and reload.</p></div>`;
  const screens = { home, exam: examPage, custom: customPage, full: fullPage, quiz, summary };
  return (screens[V.screen] || home)();
}

function syncNote() {
  if (!P.online) return `<span class="pill" title="Your answers are kept on this device and sent when you are back online">Offline · saved here</span>`;
  if (pendingSync()) return `<span class="pill">Saving…</span>`;
  return "";
}

function legend() {
  return `<div class="plegend">${["none", "red", "yellow", "green"].map(l => `<span>${dot(l)} ${LEVEL_NAMES[l]}</span>`).join("")}</div>`;
}

function home() {
  const list = exams().filter(e => daysLeft(e) >= 0);
  const past = exams().filter(e => daysLeft(e) < 0);
  const open = openSessions();
  return `
    <header class="phead"><div><h1>Exams</h1><p class="muted">${list.length ? `${list.length} coming` : "No exam coming"}</p></div>${syncNote()}</header>
    ${open.length ? `<section class="card pcard"><div class="card-h"><h2>Pick up where you stopped</h2></div><div class="card-b">${open.slice(0, 2).map(s => {
      const done = s.answers.filter(Boolean).length;
      return `<button class="prow" data-act="resume" data-id="${s.id}"><span class="prow-main"><b>${esc(s.label || "Training")}</b><small class="muted">${done} of ${s.qids.length} answered</small></span>${icon("chev")}</button>`;
    }).join("")}</div></section>` : ""}
    ${list.map(examCard).join("")}
    ${past.length ? `<details class="more pastx"><summary>Past exams</summary>${past.map(e => `<button class="prow" data-act="open-exam" data-id="${e.id}"><span class="prow-main"><b>${esc(e.name)}</b><small class="muted">${fmtDate(e.date)}</small></span></button>`).join("")}</details>` : ""}`;
}

function examCard(e) {
  const r = readiness(e, bank(), P.prep);
  const d = daysLeft(e);
  const top = priorities(e, bank(), P.prep).slice(0, 3);
  return `
    <section class="card pcard pexam">
      <button class="pexam-h" data-act="open-exam" data-id="${e.id}">
        <span class="pexam-days ${d <= 3 ? "soon" : ""}"><b>${d}</b><small>${d === 1 ? "day" : "days"}</small></span>
        <span class="prow-main"><b class="pexam-name">${esc(e.name)}</b><small class="muted">${fmtDate(e.date)} · ${e.questions} questions</small></span>
        ${icon("chev")}
      </button>
      ${bar(r)}
      <div class="pstats">
        <div><b>${r.tested}<small>/${r.total}</small></b><span>courses practised</span></div>
        <div><b>${!r.tested ? "–" : pct(r.estimate)}</b><span>estimated score</span></div>
        <div><b>${r.counts.green}</b><span>ready</span></div>
      </div>
      ${top.length ? `<div class="ptoday"><h3>Today</h3>${top.map(p => `<div class="ptodo">${dot(p.mastery.level)}<span><b>${esc(p.course.title)}</b><small class="muted">${esc(p.reason)}</small></span></div>`).join("")}</div>` : ""}
      <div class="pactions">
        ${bank().questions.some(q => e.subjects.some(sj => sj.id === q.subject))
          ? `<button class="btn primary big" data-act="smart" data-id="${e.id}">${icon("spark")} Smart training</button>`
          : `<button class="btn primary big" data-act="open-exam" data-id="${e.id}">${icon("spark")} Get the questions ready</button>`}
        <button class="btn ghost" data-act="open-exam" data-id="${e.id}">All courses</button>
      </div>
    </section>`;
}

/** The colour bar: how many of the exam's courses are at each level. */
function bar(r) {
  const t = r.total || 1;
  return `<div class="pbar" role="img" aria-label="${r.counts.green} ready, ${r.counts.yellow} to consolidate, ${r.counts.red} insufficient, ${r.counts.none} not tested">${["green", "yellow", "red", "none"].map(l => r.counts[l] ? `<span class="${l}" style="flex:${r.counts[l] / t}"></span>` : "").join("")}</div>`;
}

function examPage() {
  const e = examOf(V.exam);
  if (!e) return home();
  const r = readiness(e, bank(), P.prep);
  const d = daysLeft(e);
  const pr = priorities(e, bank(), P.prep);
  const rank = new Map(pr.slice(0, 5).map((p, i) => [p.course.id, i + 1]));
  const missing = r.subjects.filter(s => !s.hasMaterial);
  const n = counts();
  return `
    <header class="phead"><button class="iconbtn back" data-act="home" aria-label="Back">${icon("chev")}</button><div><h1>${esc(e.name)}</h1><p class="muted">${fmtDate(e.date)} · ${days(d)}</p></div>${syncNote()}</header>
    <section class="card pcard">
      ${bar(r)}
      <div class="pstats">
        <div><b>${r.tested}<small>/${r.total}</small></b><span>courses practised</span></div>
        <div><b>${!r.tested ? "–" : pct(r.estimate)}</b><span>estimated score</span></div>
        <div><b>${pct(r.coverage)}</b><span>of the exam covered</span></div>
      </div>
      <p class="small muted pnote">Estimated score: a rough guess from your answers so far, where a course not practised yet counts as 40%.</p>
      <div class="pmodes">
        <button class="pmode" data-act="smart" data-id="${e.id}">${icon("spark", 22)}<b>Smart training</b><small>Bloom picks what pays off most today</small></button>
        <button class="pmode" data-act="full-setup">${icon("file", 22)}<b>Full preparation</b><small>The whole programme, split like the exam</small></button>
        <button class="pmode" data-act="custom-setup">${icon("todo", 22)}<b>Custom</b><small>Choose courses or subjects</small></button>
      </div>
    </section>
    ${legend()}
    ${r.subjects.map(s => `
      <section class="card pcard psubj">
        <button class="psubj-h" data-act="toggle-subject" data-id="${s.id}" aria-expanded="${V.subject === s.id}">
          ${dot(s.level)}<span class="prow-main"><b>${esc(s.name)}</b><small class="muted">${s.questions} exam questions · ${s.hasMaterial ? `${s.counts.green} of ${s.courses.length} ready` : "no course material yet"}</small></span>
          <span class="pmini">${["green", "yellow", "red", "none"].map(l => s.counts[l] ? `<i class="${l}">${s.counts[l]}</i>` : "").join("")}</span>
        </button>
        ${V.subject === s.id ? `<div class="pcourses">${s.courses.map(c => `
          <div class="pcourse">${dot(c.mastery.level)}<span class="prow-main"><b>${esc(c.title)}</b><small class="muted">${esc(c.mastery.why)}${n.get(c.id) ? ` · ${n.get(c.id)} questions` : ""}${rank.has(c.id) ? ` · <span class="pprio">priority ${rank.get(c.id)}</span>` : ""}</small></span>
            ${courseButton(c, n.get(c.id) || 0)}</div>`).join("") || `<p class="muted small pnote">No lectures in this module yet.</p>`}
          ${makeAll(s.courses, n)}</div>` : ""}
      </section>`).join("")}
    ${missing.length ? `<p class="small muted pnote">${missing.map(s => esc(s.name)).join(" and ")}: no lectures yet, so ${missing.reduce((t, s) => t + s.questions, 0)} exam questions cannot be practised here.</p>` : ""}
    ${maker ? `<section class="card pcard"><div class="card-b"><p class="small muted">Bloom writes the questions from your lecture PDFs with ChatGPT (Claude when ChatGPT cannot), and has the other one check each question against the slides. About 3 to 6 minutes a lecture; you can keep using Bloom meanwhile.</p>${makeAll(r.subjects.flatMap(s => s.courses), n, "Make questions for every lecture of this exam")}</div></section>` : ""}`;
}

function fullPage() {
  const e = examOf(V.exam);
  const servable = e.subjects.filter(s => bank().questions.some(q => q.subject === s.id)).reduce((t, s) => t + s.questions, 0);
  const sizes = [[e.questions, "Whole paper"], [Math.round(e.questions / 2), "Half paper"], [Math.round(e.questions / 4), "Quarter paper"]];
  const n = V.fullN ?? sizes[2][0];
  return `
    <header class="phead"><button class="iconbtn back" data-act="exam" aria-label="Back">${icon("chev")}</button><div><h1>Full preparation</h1><p class="muted">${esc(e.name)}</p></div></header>
    <section class="card pcard"><div class="card-b">
      <p>Questions from the whole programme, split between subjects as the exam is (${e.subjects.map(s => `${esc(s.name)} ${s.questions}`).join(", ")}), with both question types of the exam.</p>
      <p class="small muted">${esc(e.format || "")} Each answer is corrected straight away: this is practice, not a timed exam. You can stop at any time and pick up later, on any device.</p>
      <div class="pchoices">${sizes.map(([k, label]) => `<button class="chip ${n === k ? "on" : ""}" data-act="full-n" data-n="${k}">${label} · ${Math.round(k * servable / e.questions)} q</button>`).join("")}</div>
      ${servable < e.questions ? `<p class="small muted">Subjects without slides (${e.subjects.filter(s => !bank().questions.some(q => q.subject === s.id)).map(s => esc(s.name)).join(", ")}) are left out, so a whole paper here has ${servable} questions.</p>` : ""}
      <button class="btn primary big" data-act="full-start">Start</button>
    </div></section>`;
}

function customPage() {
  const e = examOf(V.exam);
  const r = readiness(e, bank(), P.prep);
  const has = new Set(bank().questions.map(q => q.course));
  const chosen = [...V.pick].filter(id => has.has(id));
  return `
    <header class="phead"><button class="iconbtn back" data-act="exam" aria-label="Back">${icon("chev")}</button><div><h1>Custom training</h1><p class="muted">Pick one course, several, or whole subjects</p></div></header>
    ${r.subjects.filter(s => s.hasMaterial).map(s => {
      const ids = s.courses.filter(c => has.has(c.id)).map(c => c.id);
      const all = ids.length && ids.every(id => V.pick.has(id));
      return `<section class="card pcard psubj">
        <label class="psubj-h pcheck"><input type="checkbox" data-change="pick-subject" data-id="${s.id}" ${all ? "checked" : ""}><span class="prow-main"><b>${esc(s.name)}</b><small class="muted">whole subject · ${ids.length} course${ids.length === 1 ? "" : "s"}</small></span></label>
        <div class="pcourses">${s.courses.filter(c => has.has(c.id)).map(c => `
          <label class="pcourse pcheck"><input type="checkbox" data-change="pick-course" data-id="${c.id}" ${V.pick.has(c.id) ? "checked" : ""}>${dot(c.mastery.level)}<span class="prow-main"><b>${esc(c.title)}</b><small class="muted">${esc(c.mastery.why)}</small></span></label>`).join("")}</div>
      </section>`;
    }).join("")}
    <div class="psticky">
      <div class="pchoices">${[5, 10, 20, 30, 50].map(k => `<button class="chip ${V.n === k ? "on" : ""}" data-act="custom-n" data-n="${k}">${k}</button>`).join("")}<span class="muted small">questions</span></div>
      <button class="btn primary big" data-act="custom-start" ${chosen.length ? "" : "disabled"}>Start${chosen.length ? ` · ${chosen.length} course${chosen.length > 1 ? "s" : ""}` : ""}</button>
    </div>`;
}

/** Practise, or (desktop app) make the questions of a lecture that has none yet. */
function courseButton(c, count) {
  if (count) return `<button class="btn soft small" data-act="course-go" data-id="${c.id}">Practise</button>`;
  if (!maker) return "";
  const st = maker.state(c.id);
  if (!c.hasPdf) return `<span class="muted small">No PDF</span>`;
  if (st === "queued") return `<span class="pill">Waiting</span>`;
  if (st === "working") return `<span class="pill accent">Writing…</span>`;
  if (st?.startsWith("error:")) return `<button class="btn ghost small" data-act="make" data-id="${c.id}" title="${esc(st.slice(6))}">Try again</button>`;
  return `<button class="btn soft small" data-act="make" data-id="${c.id}">Make questions</button>`;
}
function makeAll(courses, n, label = "") {
  if (!maker) return "";
  const todo = courses.filter(c => c.hasPdf && !n.get(c.id) && !["queued", "working"].includes(maker.state(c.id)));
  const left = maker.left();
  if (!todo.length) return left ? `<p class="small muted pnote">Writing questions: ${left} lecture${left > 1 ? "s" : ""} to go.</p>` : "";
  return `<div class="btns pnote"><button class="btn soft small" data-act="make" data-ids="${todo.map(c => c.id).join(",")}">${icon("spark")} ${esc(label || `Make questions for ${todo.length} lecture${todo.length > 1 ? "s" : ""}`)}</button>${left ? `<span class="small muted">${left} on the way</span>` : ""}</div>`;
}

// ---- the quiz

const session = () => P.prep.sessions[V.sess];

function quiz() {
  const s = session();
  if (!s) return home();
  const qs = qById();
  const i = s.pos;
  const q = qs.get(s.qids[i]);
  if (!q) { // a question no longer in the bank: skip it (and end the session if none is left)
    const next = s.qids.findIndex((id, k) => k > i && !s.answers[k] && qs.has(id));
    if (next === -1) { setTimeout(finish); return `<div class="empty">…</div>`; }
    s.pos = next;
    return quiz();
  }
  const a = s.answers[i];
  const shown = !!a;
  const c = courseOf(q.course);
  const right = s.answers.filter(Boolean).reduce((t, x) => t + x.points, 0);
  const answered = s.answers.filter(Boolean).length;
  return `
    <header class="phead pquiz-h">
      <button class="iconbtn" data-act="stop" aria-label="Stop">${icon("close")}</button>
      <div class="pprogress"><span style="width:${(100 * answered) / s.qids.length}%"></span></div>
      <span class="mono">${i + 1}/${s.qids.length}</span>
    </header>
    ${V.confirmStop ? `<section class="card pcard pconfirm"><div class="card-b"><p><b>Stop here?</b> Your ${answered} answers are saved; you can pick up later from the Exams page.</p><div class="btns"><button class="btn primary" data-act="stop-yes">Stop and see my results</button><button class="btn ghost" data-act="stop-later">Leave for later</button><button class="btn ghost" data-act="stop-no">Keep going</button></div></div></section>` : ""}
    <section class="card pcard pq">
      <div class="pq-meta"><span class="pill">${esc(c?.title || "")}</span><span class="pill">${q.type === "K" ? "Type K′ · true or false" : "Type A · one answer"}</span></div>
      <p class="pq-stem">${esc(q.stem)}</p>
      ${q.type === "K" ? kBlock(q, a) : aBlock(q, a, s, i)}
      ${shown ? correction(q, a) : ""}
    </section>
    <div class="psticky">
      ${shown
        ? `<span class="muted small">${right % 1 ? right.toFixed(1) : right} point${right === 1 ? "" : "s"} of ${answered}</span><button class="btn primary big" data-act="next">${i + 1 < s.qids.length ? "Next question" : "See my results"}</button>`
        : q.type === "K" ? `<span class="muted small">Mark each statement</span><button class="btn primary big" data-act="check-k" ${V.kPick.every(x => x !== null) ? "" : "disabled"}>Check</button>` : `<span class="muted small">Tap an answer</span>`}
    </div>`;
}

function aBlock(q, a, s, i) {
  const order = s.orders?.[i] || q.options.map((_, k) => k);
  return `<div class="popts">${order.map((k, pos) => {
    const cls = a ? (k === q.answer ? "right" : k === a.pick ? "wrong" : "") : "";
    return `<button class="popt ${cls}" data-act="answer" data-k="${k}" ${a ? "disabled" : ""}><span class="pletter">${"ABCDE"[pos]}</span><span>${esc(q.options[k])}</span></button>`;
  }).join("")}</div>`;
}

function kBlock(q, a) {
  return `<div class="pstmts">${q.statements.map((st, k) => {
    const mine = a ? a.pick[k] : V.kPick[k];
    const res = a ? (mine === q.truth[k] ? "right" : "wrong") : "";
    return `<div class="pstmt ${res}"><p><span class="pletter">${"ABCD"[k]}</span>${esc(st)}</p>
      <div class="ptf">${[true, false].map(v => `<button class="ptf-b ${mine === v ? "on" : ""} ${a && q.truth[k] === v ? "truth" : ""}" data-act="k-pick" data-k="${k}" data-v="${v}" ${a ? "disabled" : ""}>${v ? "True" : "False"}</button>`).join("")}</div>
      ${a ? `<p class="pwhy small">${q.truth[k] ? "True" : "False"}: ${esc(q.whys[k])}</p>` : ""}</div>`;
  }).join("")}</div>`;
}

function correction(q, a) {
  const src = q.source?.doc ? `${esc(q.source.doc)}${q.source.slides?.length ? `, slide${q.source.slides.length > 1 ? "s" : ""} ${q.source.slides.join(", ")}` : ""}` : "";
  const verdict = q.type === "K"
    ? (a.right === 4 ? "All four right · 1 point" : a.right === 3 ? "Three of four right · ½ point" : `${a.right} of four right · 0 points`)
    : (a.s === 1 ? "Right" : `Not quite: the answer is ${esc(q.options[q.answer])}`);
  return `<div class="pcorr ${a.s >= 0.75 ? "ok" : "no"}">
    <b>${verdict}</b>
    ${q.type === "A" ? `<p>${esc(q.why)}</p>` : ""}
    <p class="small muted">${src ? `Source: ${src}` : ""}<button class="link pflag" data-act="flag">${P.prep.flags[q.id] ? "Reported, thank you" : "Report a problem with this question"}</button></p>
  </div>`;
}

function summary() {
  const sm = V.summary;
  if (!sm) return home();
  const e = examOf(V.exam);
  const next = e ? priorities(e, bank(), P.prep)[0] : null;
  const share = sm.answered ? sm.points / sm.answered : 0;
  const up = sm.changes.filter(c => order(c.to) > order(c.from));
  return `
    <header class="phead"><div><h1>${share >= 0.75 ? "Well done 🌸" : share >= 0.5 ? "Good work" : "Every question counts"}</h1><p class="muted">${sm.answered} questions answered</p></div></header>
    <section class="card pcard"><div class="card-b">
      <div class="pscore"><b>${Math.round(share * 100)}%</b><span>${sm.points % 1 ? sm.points.toFixed(1) : sm.points} of ${sm.answered} points</span></div>
      ${sm.changes.length ? `<h3>Your courses</h3><div class="pchanges">${sm.changes.map(c => `<div class="pcourse">${dot(c.from)}<span class="parrow">→</span>${dot(c.to)}<span class="prow-main"><b>${esc(c.title)}</b><small class="muted">${c.from === c.to ? LEVEL_NAMES[c.to] : `${LEVEL_NAMES[c.from]} → ${LEVEL_NAMES[c.to]}`}</small></span></div>`).join("")}</div>` : ""}
      ${up.length ? `<p class="small">${up.length} course${up.length > 1 ? "s" : ""} moved up.</p>` : ""}
      ${sm.known.length ? `<h3>You know</h3><ul class="plist">${sm.known.slice(0, 8).map(k => `<li>${esc(k.concept)}</li>`).join("")}</ul>` : ""}
      ${sm.revisit.length ? `<h3>To look at again</h3><ul class="plist warn">${sm.revisit.slice(0, 8).map(k => `<li>${esc(k.concept)} <span class="muted small">· ${esc(courseOf(k.course)?.title || "")}</span></li>`).join("")}</ul><p class="small muted">Bloom brings these back in a later session, after a day's rest.</p>` : ""}
      ${next ? `<h3>Next time</h3><p>${esc(next.course.title)}: <span class="muted">${esc(next.reason)}</span></p>` : ""}
      <div class="btns">${e ? `<button class="btn primary big" data-act="smart" data-id="${e.id}">${icon("spark")} Another smart session</button>` : ""}<button class="btn ghost" data-act="home">Back to my exams</button></div>
    </div></section>`;
}
const order = l => ["none", "red", "yellow", "green"].indexOf(l);

// ---- starting a session

function start(kind, picked, label) {
  if (!picked.questions.length) { toast("No questions left to draw here right now. Try another selection, or come back tomorrow."); return; }
  const id = rid();
  const s = newSession({ id, kind, exam: V.exam, qids: picked.questions.map(q => q.id), plan: picked.plan, label });
  // positions of the options change from one session to the next
  s.orders = picked.questions.map(q => (q.type === "A" ? shuffle(q.options.map((_, k) => k)) : null));
  P.prep.sessions[id] = s;
  savePrep();
  go("quiz", { sess: id, kPick: [null, null, null, null], confirmStop: false });
}
function shuffle(a) { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }

function record(pick) {
  const s = session();
  const i = s.pos;
  const q = qById().get(s.qids[i]);
  const sc = scoreAnswer(q, pick);
  s.answers[i] = { pick, s: sc.s, right: sc.right, points: sc.points };
  s.updatedAt = Date.now();
  P.prep.answers[`${s.id}:${i}`] = { q: q.id, c: q.course, at: Date.now(), s: sc.s, sess: s.id };
  savePrep();
  rerender();
}

function finish() {
  const s = session();
  if (!s) return go("home");
  s.done = true; s.endedAt = Date.now(); s.updatedAt = Date.now();
  const before = normPrep(P.prep);
  const prepBefore = { ...before, answers: Object.fromEntries(Object.entries(before.answers).filter(([, a]) => a.sess !== s.id)) };
  savePrep();
  go("summary", { summary: sessionSummary(s, bank(), prepBefore, P.prep), exam: s.exam || V.exam, confirmStop: false });
}

// ---- actions

export const actions = {
  make: el => { maker?.make(el.dataset.ids ? el.dataset.ids.split(",") : [el.dataset.id]); rerender(); },
  home: () => go("home", { subject: null }),
  exam: () => go("exam"),
  "open-exam": el => go("exam", { exam: el.dataset.id, subject: null }),
  "toggle-subject": el => { V.subject = V.subject === el.dataset.id ? null : el.dataset.id; rerender(); },
  smart: el => {
    V.exam = el.dataset.id || V.exam;
    const e = examOf(V.exam);
    start("smart", smartSession(e, bank(), P.prep, V.smartN), `Smart training · ${e.name}`);
  },
  "full-setup": () => go("full"),
  "full-n": el => { V.fullN = Number(el.dataset.n); rerender(); },
  "full-start": () => {
    const e = examOf(V.exam);
    const n = V.fullN ?? Math.round(e.questions / 4);
    start("full", fullSession(e, bank(), P.prep, n), `Full preparation · ${n} of ${e.questions}`);
  },
  "custom-setup": () => go("custom"),
  "custom-n": el => { V.n = Number(el.dataset.n); rerender(); },
  "pick-course": el => { el.checked ? V.pick.add(el.dataset.id) : V.pick.delete(el.dataset.id); rerender(); },
  "pick-subject": el => {
    const ids = Object.values(bank().courses).filter(c => c.subject === el.dataset.id).map(c => c.id);
    ids.forEach(id => (el.checked ? V.pick.add(id) : V.pick.delete(id)));
    rerender();
  },
  "custom-start": () => {
    const ids = [...V.pick];
    const label = ids.length === 1 ? courseOf(ids[0]).title : `${ids.length} courses`;
    start("custom", customSession(bank(), P.prep, ids, V.n), `Custom · ${label}`);
  },
  "course-go": el => {
    const c = courseOf(el.dataset.id);
    start("custom", customSession(bank(), P.prep, [c.id], 8), c.title);
  },
  resume: el => {
    const s = P.prep.sessions[el.dataset.id];
    if (!s) return;
    s.pos = Math.max(0, s.answers.findIndex(a => !a));
    go("quiz", { sess: s.id, exam: s.exam, kPick: [null, null, null, null], confirmStop: false });
  },
  answer: el => { if (!session().answers[session().pos]) record(Number(el.dataset.k)); },
  "k-pick": el => { V.kPick[Number(el.dataset.k)] = el.dataset.v === "true"; rerender(); },
  "check-k": () => { if (V.kPick.every(x => x !== null)) record([...V.kPick]); },
  next: () => {
    const s = session();
    V.kPick = [null, null, null, null];
    const nextOpen = s.answers.findIndex((a, k) => !a && k > s.pos);
    if (nextOpen === -1) return finish();
    s.pos = nextOpen; s.updatedAt = Date.now();
    savePrep();
    rerender(true);
  },
  stop: () => {
    if (!session().answers.some(Boolean)) { delete P.prep.sessions[V.sess]; savePrep(); return go("exam"); }
    V.confirmStop = true; rerender(true);
  },
  "stop-no": () => { V.confirmStop = false; rerender(); },
  "stop-later": () => go(V.exam ? "exam" : "home", { confirmStop: false }),
  "stop-yes": () => finish(),
  flag: () => {
    const s = session();
    const id = s.qids[s.pos];
    if (P.prep.flags[id]) return;
    P.prep.flags[id] = { at: Date.now() };
    savePrep();
    toast("Thanks. This question will not come back.");
    rerender();
  },
};

/** Keys on a computer: 1-5 or A-E answer, Enter goes on. */
export function onKey(e) {
  if (V.screen !== "quiz") return;
  const s = session();
  if (!s) return;
  const q = qById().get(s.qids[s.pos]);
  if (e.key === "Enter" && s.answers[s.pos]) return actions.next();
  if (q?.type === "A" && !s.answers[s.pos]) {
    const k = "12345".indexOf(e.key) !== -1 ? "12345".indexOf(e.key) : "abcde".indexOf(e.key.toLowerCase());
    if (k >= 0 && k < 5) record((s.orders?.[s.pos] || [0, 1, 2, 3, 4])[k]);
  }
}

export { allMastery, sync };

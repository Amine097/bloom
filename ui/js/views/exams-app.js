// The Exams page inside the app: the shared view (views/exams.js) on her own data. The exams come
// from her modules' exam dates, the courses are her lectures, the questions are written by her
// assistants from her PDFs (prep-local.js), and her answers are saved in her data file (D.prep).

import { D, save } from "../store.js";
import { app } from "../ui.js";
import { P, setSaver } from "../prep-store.js";
import { bankFromData, makeQuestions, jobState, jobsLeft, onJobs } from "../prep-local.js";
import * as view from "./exams.js";

setSaver(() => { D.prep.progress = P.prep; save(); });
view.setRerender(() => app.refresh());
view.setMaker({ state: jobState, make: makeQuestions, left: jobsLeft });
onJobs(() => { if (document.querySelector('#main[data-view="exams"]')) app.refresh(); });

export function render() {
  P.bank = bankFromData();
  P.prep = D.prep.progress;
  P.online = true;
  return `<div class="pwrap">${view.render()}</div>`;
}

export const actions = view.actions;
export const onKey = view.onKey;

# Bloom on the web: exam preparation

The Exams page (`ui/js/views/exams.js`) runs in two places with the same code and the same progress:

- **On the web**, for her phone and any browser: `ui/prep.html`, served by `server/bloom-web.mjs`
  on the home server, published over HTTPS by Tailscale Funnel.
- **In the desktop app**, as the "Exams" tab (`ui/js/views/exams-app.js`), which talks to the same
  server through the native shell, signed in with an app token.

## What lives where

| What | Where | Public? |
|---|---|---|
| Code (this repo) | GitHub, `Amine097/bloom` | yes, code only |
| Question bank (`bank.json`: exams, courses, questions) | home server, `~/docker/bloom-web/data/` | no: served only after sign-in |
| Her progress (`state.json`) + 30 daily backups | same folder, `backups/` | no |
| Password hash, app token hash (`config.json`), sessions | same folder | no |
| Course PDFs | never on the server | no |

Only `prep.html`, the stylesheets, `js/*.js`, `js/views/exams.js`, icons and the manifest are
served. The server listens on `127.0.0.1:3190` only; nothing else on the home server is exposed by
this. Funnel: `tailscale funnel --bg --https=10000 http://127.0.0.1:3190` (off:
`tailscale funnel --https=10000 off`).

## Sign-in

- One password, shared by her devices; each device stays signed in 180 days (HttpOnly, Secure,
  SameSite=Strict cookie). Wrong passwords: 5 per address per 15 minutes, 30 per hour overall.
- Change it (signs every device out):
  `ssh serv 'cd docker/bloom-web && docker compose exec -T bloom-web node server/bloom-web.mjs --set-password "<new password>" --app-token "<app token>"'`
  The app token is what the desktop app sends (repo secret `BLOOM_PREP`); keep the same one unless
  you also update the secret and release the app.

## Deploying

    export BLOOM_SERVER=user@host BLOOM_SERVER_KEY=~/.ssh/key   # the home server (not in this repo)
    server/deploy.sh                 # code only; her progress and the bank stay
    server/deploy.sh path/bank.json  # also replaces the question bank

The container is `node:22-alpine`, read-only, no capabilities, 256 MB, restarted automatically.

## The question bank

Built on a computer with the Claude Code and Codex CLIs, from the course slides (kept out of git):

1. A work folder with `courses.json` (`[{id, subject, title, pages}]`), `corpus/<id>.txt` (the
   slides' text as `=== file — slide n ===` blocks, e.g. from `pdftotext -layout`) and
   `samples.txt` (the professors' sample/mock questions, blank-line separated: they are never
   given to the assistants; generated questions too close to them are dropped).
2. `node scripts/prep-build.mjs --dir <work> --engine alt --review --count-by heart=14,pkpd=24 …`
   Claude and Codex take courses in turn with the same prompt (`prepPrompt` in `prep-core.js`);
   the other one checks every question against the slides (`reviewPrompt`), wrong ones are dropped.
   Running it again on a course adds new questions and keeps the old ones (and her history).
3. `node scripts/prep-assemble.mjs --exams exams.json --out bank.json <work>/bank.json`
4. `server/deploy.sh bank.json`

A new exam: add it to `exams.json` (`id, name, date, questions, minutes, format, subjects:
[{id, name, ects, questions}]`), build the courses of any new subject, assemble, deploy. Course ids
stay stable: they key her progress.

Questions she reports ("Report a problem") are in `state.json` under `flags` and never shown again;
look at them and drop or fix them in the bank.

## How mastery works (`ui/js/prep-mastery.js`)

Per course, from all her answers: recent ones weigh more (half-life 21 days), a repeated question
less; a gentle prior (1.5 answers at 55%) so one mistake does not make a course red. K′ questions
count the share of statements right.

- grey: never tested
- green: about 72% or more, on at least 4 different questions, covering 40% of the course's key ideas
- red: under 50% on at least 3 questions
- yellow: everything in between

Smart training ranks courses by (exam questions the course carries) × (what is left to win), and
in the last three days favours courses that are nearly ready. Within a course: missed questions
after a day's rest, then concepts never met (central ones first), then the rest; difficulty follows
her level; a question answered right is not asked again for two days.

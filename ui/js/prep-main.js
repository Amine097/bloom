// Bloom on the web (prep.html): signing in, then the Exams view, made for a phone first.
import { $, esc, icon, toast, bindModal, FLOWER } from "./ui.js";
import { P, loadAll, signIn, signOut, onChange } from "./prep-store.js";
import * as exams from "./views/exams.js";

function theme() {
  const dark = matchMedia("(prefers-color-scheme: dark)").matches;
  document.documentElement.dataset.theme = dark ? "dark" : "light";
}

function refresh(top = false) {
  const main = $("#main");
  const y = window.scrollY;
  main.innerHTML = `<div class="pwrap">${exams.render()}<footer class="pfoot"><span class="plogo">${FLOWER}</span><span>Bloom</span><button class="link" data-act="signout">Sign out</button></footer></div>`;
  window.scrollTo(0, top ? 0 : y);
}

function loginScreen(message = "") {
  $("#main").innerHTML = `
    <form class="plogin" id="login">
      <span class="plogo big">${FLOWER}</span>
      <h1>Bloom</h1>
      <p class="muted">Your exam preparation</p>
      <label class="field"><span>Password</span><input type="password" name="password" autocomplete="current-password" required autofocus></label>
      ${message ? `<p class="perr">${esc(message)}</p>` : ""}
      <button class="btn primary big" type="submit">Sign in</button>
      <p class="small muted">You stay signed in on this device.</p>
    </form>`;
  $("#login").addEventListener("submit", async e => {
    e.preventDefault();
    const btn = e.target.querySelector("button");
    btn.disabled = true;
    const err = await signIn(e.target.password.value);
    if (err) return loginScreen(err);
    boot();
  });
}

async function boot() {
  $("#main").innerHTML = `<div class="pload"><span class="plogo big spin">${FLOWER}</span></div>`;
  const state = await loadAll();
  if (state === "signin") return loginScreen();
  if (state === "offline-empty") {
    $("#main").innerHTML = `<div class="empty">${icon("book", 28)}<p>Bloom cannot reach the server. Check your connection, then reload.</p></div>`;
    return;
  }
  if (state === "offline") toast("Offline: your answers are kept here and sent later.");
  refresh(true);
}

function bind() {
  document.addEventListener("click", async e => {
    const el = e.target.closest("[data-act]");
    if (!el) return;
    if (el.dataset.act === "signout") { await signOut(); return loginScreen(); }
    exams.actions[el.dataset.act]?.(el, e);
  });
  document.addEventListener("change", e => {
    const el = e.target.closest("[data-change]");
    if (el) exams.actions[el.dataset.change]?.(el, e);
  });
  document.addEventListener("keydown", e => {
    if (e.ctrlKey || e.metaKey || e.altKey || e.target.closest?.("input, textarea")) return;
    exams.onKey(e);
  });
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", theme);
}

theme();
bindModal();
bind();
exams.setRerender(refresh);
onChange(() => { if (P.bank && !document.querySelector(".plogin")) refresh(); });
boot();

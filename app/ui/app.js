// Bahussuta learner UI: language > target text > path > lesson (notes, words, matching) > exercises.
// Lesson data comes from Saṅgīti (Supabase REST, public read). Answers are graded by the
// Rust core through Tauri; in a plain browser (development) a small JS port stands in.
"use strict";

const CFG = window.STYLUS_CONFIG || {};
// Store builds ask Saṅgīti only for courses marked store-ready (curricula.store_ready), so
// unfinished courses are never downloaded; preview builds show the whole library.
const STORE = CFG.channel === "store";
const app = document.getElementById("app");
const SESSION_LENGTH = 12;
const PAGE = 30;
// Phase-two unit n keeps its passage exercises in lesson UNIT + n (Saṅgīti's UNIT_LESSON_BASE).
const UNIT = 1000;

// ------------------------------------------------------------------ data
const store = {
  get(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; } },
};

// Network first (with a timeout), falling back to the last copy saved on the device, so
// lessons already opened once work offline.
let offline = false;
async function api(path) {
  if (!CFG.url || !CFG.key) throw new Error("This build has no Saṅgīti connection configured.");
  const key = "cache:" + path;
  try {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 8000);
    const r = await fetch(`${CFG.url}/rest/v1/${path}`, { headers: { apikey: CFG.key }, signal: ctl.signal });
    clearTimeout(t);
    if (!r.ok) throw new Error(`Saṅgīti answered ${r.status}`);
    const data = await r.json();
    store.set(key, data);
    offline = false;
    return data;
  } catch (e) {
    const cached = store.get(key, null);
    if (cached) { offline = true; return cached; }
    throw e;
  }
}

// ------------------------------------------------------------------ navigation
// Every screen is a step in the browser history, so Android's back button walks back
// through them (exercise > lesson > path > text > language) and only leaves the app from
// the language list. A screen can claim the back press (a session asks before quitting;
// the lesson notes step back a page) by setting onBack and returning true.
const nav = { stack: [] };
function home(render) { nav.stack = [{ render }]; history.replaceState({ d: 1 }, ""); render(); }
function go(render) { nav.stack.push({ render }); history.pushState({ d: nav.stack.length }, ""); render(); }
function swap(render) { nav.stack[nav.stack.length - 1] = { render }; render(); }
function back() { history.back(); }
function onBack(fn) { nav.stack[nav.stack.length - 1].onBack = fn; }
window.addEventListener("popstate", (e) => {
  const d = Math.max(1, (e.state && e.state.d) || 1);
  const top = nav.stack[nav.stack.length - 1];
  if (d < nav.stack.length && top && top.onBack && top.onBack()) {
    history.pushState({ d: nav.stack.length }, "");
    return;
  }
  document.querySelectorAll(".scrim, .alts").forEach((el) => el.remove());
  nav.stack.length = Math.max(1, Math.min(d, nav.stack.length));
  nav.stack[nav.stack.length - 1].render();
});

// ------------------------------------------------------------------ spaced repetition
// One record per item, kept on the device: SM-2 style ease and interval. A correct answer
// pushes the next review out (1 day, 3 days, then interval × ease); a wrong one brings the
// item back in 10 minutes and lowers its ease.
const DAY = 864e5;
const srsKey = (cur) => `srs:${cur}`;
function srsLoad(cur) { return store.get(srsKey(cur), {}); }
function srsRecord(cur, item, lesson, correct) {
  const all = srsLoad(cur);
  const r = all[item.id] || { ease: 2.5, interval: 0, reps: 0, lapses: 0, lesson };
  const now = Date.now();
  if (correct) {
    r.reps += 1;
    r.interval = r.reps === 1 ? 1 : r.reps === 2 ? 3 : Math.round(r.interval * r.ease);
    r.ease = Math.min(2.8, r.ease + 0.05);
    r.due = now + r.interval * DAY;
  } else {
    r.reps = 0;
    r.lapses += 1;
    r.interval = 0;
    r.ease = Math.max(1.3, r.ease - 0.2);
    r.due = now + 10 * 60e3;
  }
  r.seen = now;
  r.lesson = lesson;
  all[item.id] = r;
  store.set(srsKey(cur), all);
}
// Items due now, from lessons that come before position `before` on the path.
function dueIds(cur, order, before = Infinity) {
  const now = Date.now();
  return Object.entries(srsLoad(cur))
    .filter(([, r]) => r.due <= now && (order.get(r.lesson) ?? -1) < before)
    .sort((a, b) => a[1].due - b[1].due).map(([id]) => id);
}

// A lesson counts as passed (and unlocks the next) at 80% in one session.
const PASS = 80;
function bestScores() { return store.get("done", {}); }

// ------------------------------------------------------------------ grading
async function grade(item, response, rules) {
  const tauri = window.__TAURI__ && window.__TAURI__.core;
  if (tauri) return tauri.invoke("grade", { item, response, rules });
  return gradeJs(item, response, rules);
}

// Browser-only stand-in for bahussuta-core::grade (same rules, kept deliberately small).
function normalise(s, rules) {
  let t = s.normalize("NFC").toLowerCase();
  for (const [a, b] of Object.entries((rules && rules.fold) || {})) t = t.split(a).join(b);
  return t.replace(/[^\p{L}\p{N}\p{M}'\-\s]/gu, " ").split(/\s+/).filter(Boolean).join(" ");
}
// A native-script keyboard's text, romanised with the language pack's to_roman table so it
// is graded like the roman keyboard. Brahmic scripts: a consonant carries the inherent
// vowel unless a vowel sign or the virama follows it.
function toRoman(text, t) {
  if (!t) return text;
  const C = t.consonants || {}, V = t.vowels || {}, S = t.signs || {}, M = t.marks || {};
  const chars = [...text.normalize("NFC")];
  let out = "";
  for (let i = 0; i < chars.length; i++) {
    const c = chars[i];
    if (c in C) {
      out += C[c];
      let n = chars[i + 1];
      if (n === "\u093C") n = chars[++i + 1]; // nukta
      if (n === t.virama) i++;
      else if (n in S) { out += S[n]; i++; }
      else out += t.inherent || "";
    } else if (c in V) out += V[c];
    else if (c in S) out += S[c];
    else if (c in M) out += M[c];
    else if (c === t.virama) continue;
    else out += c;
  }
  return out;
}

// The reverse: romanised text written in the native script, from the same table. Used to
// teach in the script (input.display_script) while items and grading stay romanised.
function toNative(text, t) {
  if (!t || !text) return text;
  // Inverted table; where two letters romanise the same (। and ॥ both "."), the first wins.
  const inv = (m) => { const o = {}; for (const [n, r] of Object.entries(m || {})) if (r && !(r in o)) o[r] = n; return o; };
  const C = inv(t.consonants), V = inv(t.vowels), S = inv(t.signs), M = inv(t.marks);
  const keys = [...new Set([...Object.keys(C), ...Object.keys(V), ...Object.keys(M)])].sort((a, b) => b.length - a.length);
  const src = text.normalize("NFC").toLowerCase();
  let out = "", afterC = false, start = true;
  for (let i = 0; i < src.length;) {
    const k = keys.find((x) => src.startsWith(x, i));
    if (k && k in C) { if (afterC) out += t.virama; out += C[k]; afterC = true; start = false; }
    else if (k && k in V) {
      // A vowel after a consonant, or opening an ending (-āmi), is written as a vowel sign.
      if (afterC || (start && out.endsWith("-"))) out += k === t.inherent ? "" : (S[k] || V[k]); else out += V[k];
      afterC = false; start = false;
    } else if (k && k in M) { if (afterC) out += t.virama; out += M[k]; afterC = false; start = false; }
    else {
      if (afterC) out += t.virama;
      out += src[i]; afterC = false; start = /[\s\-(]/.test(src[i]);
      i += 1; continue;
    }
    i += k.length;
  }
  if (afterC) out += t.virama;
  return out;
}
// Target-language text as the learner should see it: in the script, with the romanisation
// beneath as a helper, when the language pack asks for it; otherwise as is.
let SCRIPT = null; // to_roman table of the current language, when it teaches in its script
// Languages whose items are stored in their own script (input.native_items: Tibetan,
// Chinese): text is shown as is, with a romanisation from input.romanise beneath.
let NATIVE = null; // { keys: romanise keys, longest first, table }
function useLanguage(lang) {
  const i = (lang && lang.input) || {};
  SCRIPT = i.display_script && i.script_keyboard ? i.script_keyboard.to_roman : null;
  NATIVE = i.native_items ? {
    table: i.romanise || {},
    keys: Object.keys(i.romanise || {}).sort((a, b) => b.length - a.length),
    // Where the romanisation shows: by default on teaching screens (notes, tables,
    // flashcards) but not in exercises, so practice is in the script alone.
    where: i.romanise_in || ["teach"],
  } : null;
  // Scripts that read small at the Latin text size (Tibetan) set a scale for their glyphs.
  document.documentElement.style.setProperty("--nat-scale", String(i.font_scale || 1));
}
let IN_EXERCISE = false; // set while an exercise screen is drawn
// Romanisation of native-script text by longest match in the romanise table (keys may be
// syllables, characters or whole words). Separators (tsheg, spaces) become spaces; a
// shad/full stop becomes "/"; anything unknown is left out.
function romanise(text) {
  if (!NATIVE || !text) return "";
  const src = [...text.normalize("NFC")].join("");
  const out = [];
  for (let i = 0; i < src.length;) {
    const k = NATIVE.keys.find((x) => src.startsWith(x, i));
    if (k) { out.push(NATIVE.table[k]); i += k.length; continue; }
    const c = src[i];
    if (c === "\u0F0D" || c === "\u0F0E" || c === "。") out.push("/");
    i += c.length;
  }
  return out.join(" ").replace(/ \//g, "/");
}
const native = (roman) => (SCRIPT ? toNative(roman, SCRIPT) : roman);
function tgt(roman, cls = "tgt") {
  if (NATIVE && roman) {
    const r = !IN_EXERCISE || NATIVE.where.includes("exercises") ? romanise(roman) : "";
    return h("span", { class: cls }, h("span", { class: "nat" }, roman), r ? h("span", { class: "rom" }, r) : null);
  }
  if (!SCRIPT || !roman) return roman;
  return h("span", { class: cls }, h("span", { class: "nat" }, toNative(roman, SCRIPT)), h("span", { class: "rom" }, roman));
}

function gradeJs(item, response, rules) {
  if (!item.direction.startsWith("en->")) {
    const r = normalise(response, rules);
    const ok = [...item.accepted_answers, item.answer].some((a) => normalise(a, rules) === r);
    return { correct: ok, answer: item.answer, words: [], extra: [] };
  }
  // Same rules as bahussuta-core: a slot's form may span several tokens (Tibetan
  // syllables), matched as a contiguous run; word_order "fixed" checks the order.
  const toks = (f) => normalise(f, rules).split(" ").filter(Boolean);
  const given = toks(response);
  const used = given.map(() => false);
  const find = (want) => {
    for (let p = 0; want.length && p + want.length <= given.length; p++) if (want.every((w, k) => !used[p + k] && given[p + k] === w)) return p;
    return -1;
  };
  const taken = item.slots.map((s) => {
    const ok = [...(s.accepted_forms || []), s.form].map(toks).sort((a, b) => b.length - a.length);
    for (const want of ok) {
      const p = find(want);
      if (p >= 0) { for (let k = p; k < p + want.length; k++) used[k] = true; return [p, want.length]; }
    }
    return null;
  });
  const run = (p, n) => given.slice(p, p + n).join(" ");
  const answer = toks(item.answer);
  const placed = [];
  const words = item.slots.map((s, i) => {
    const grammar = Object.values(s.features || {}).join(" ");
    const form = toks(s.form);
    if (taken[i]) {
      const at = answer.findIndex((_, a) => form.every((f, k) => answer[a + k] === f));
      placed.push([at < 0 ? i : at, taken[i][0]]);
      return { expected: s.form, given: run(...taken[i]), ok: true, note: null, grammar };
    }
    const stem = form.length > 1 ? null : [...(form[0] || "")].slice(0, 3).join("");
    const p = given.findIndex((g, k) => !used[k] && (stem === null ? g === form[0] : g.startsWith(stem)));
    if (p >= 0) {
      let n = 0;
      while (n < Math.max(1, form.length) && p + n < given.length && !used[p + n]) { used[p + n] = true; n++; }
      return { expected: s.form, given: run(p, n), ok: false, note: "right word, wrong form", grammar };
    }
    return { expected: s.form, given: null, ok: false, note: "missing", grammar };
  });
  if (rules && rules.word_order === "fixed" && words.every((w) => w.ok)) {
    const order = [...placed].sort((a, b) => a[0] - b[0]);
    if (order.some((x, k) => k && order[k - 1][1] > x[1])) words.forEach((w) => { w.ok = false; w.note = "word order"; });
  }
  const extra = given.filter((_, k) => !used[k]);
  return { correct: words.every((w) => w.ok) && extra.length === 0, answer: item.answer, words, extra };
}

// ------------------------------------------------------------------ helpers
function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (v === true) el.setAttribute(k, "");
    else if (v !== false && v != null) el.setAttribute(k, v);
  }
  for (const k of kids.flat()) if (k != null) el.append(k.nodeType ? k : document.createTextNode(k));
  return el;
}
function screen(...kids) { app.classList.remove("fixed"); app.replaceChildren(...kids.flat().filter((k) => k != null)); window.scrollTo(0, 0); }
function topBar(canGoBack, label) {
  return h("div", { class: "top" },
    canGoBack ? h("button", { class: "back", onclick: back }, "‹ Back") : null,
    h("span", { class: "badge" }, label || "Preview"),
    reportButton());
}
// The first load keeps the static splash from index.html (logo and name).
function loading() { if (!app.querySelector(".splash")) screen(h("p", { class: "loading" }, "Loading…")); }
function failed(e, retry) {
  screen(topBar(nav.stack.length > 1), h("h1", {}, "Can't reach Saṅgīti"), h("p", { class: "error" }, String(e.message || e)),
    h("button", { class: "primary", onclick: retry }, "Try again"));
}
// ------------------------------------------------------------------ problem reports
// "Report a problem" on every screen. A report holds what the learner types plus what they
// were looking at (language, text, lesson, exercise, their answer); no account, device id
// or address. It is queued on the device and sent to Saṅgīti's write-only reports table
// when online; a GitHub Action later files it as an issue (sangiti docs/reports.md).
// `here` is what the current screen shows; each screen sets the parts it knows.
let here = { screen: "languages" };
function at(screen, more = {}) { here = { ...here, ...more, screen, answer: undefined }; }
const REPORT_QUEUE = "reports:queue";
const uuid = () => (crypto.randomUUID ? crypto.randomUUID()
  : "10000000-1000-4000-8000-100000000000".replace(/[018]/g, (c) => (c ^ (crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> (c / 4)))).toString(16)));
let appVersion = "dev";
(async () => { try { const a = window.__TAURI__ && window.__TAURI__.app; if (a) appVersion = await a.getVersion(); } catch { /* browser */ } })();
const platform = () => (!window.__TAURI__ ? "web" : /Android/i.test(navigator.userAgent) ? "android" : "desktop");

let flushing = false;
async function flushReports() {
  if (flushing || !CFG.url || !CFG.key) return;
  flushing = true;
  try {
    let queue = store.get(REPORT_QUEUE, []);
    while (queue.length) {
      const r = await fetch(`${CFG.url}/rest/v1/reports`, {
        method: "POST",
        headers: { apikey: CFG.key, "Content-Type": "application/json", Prefer: "return=minimal" },
        body: JSON.stringify(queue[0]),
      });
      // 409: already stored by an earlier attempt. 400: Saṅgīti refuses it (too long, or
      // the table changed); retrying won't help, so drop it rather than block the queue.
      if (!(r.ok || r.status === 409 || r.status === 400)) break;
      queue = store.get(REPORT_QUEUE, []).filter((x) => x.id !== queue[0].id);
      store.set(REPORT_QUEUE, queue);
    }
  } catch { /* offline: try again later */ }
  flushing = false;
}
window.addEventListener("online", flushReports);
setTimeout(flushReports, 3000);

function reportButton() {
  return h("button", { class: "report", "aria-label": "Report a problem", title: "Report a problem", onclick: openReport }, "⚑");
}
function openReport() {
  const snap = { ...here, answer: typeof here.answer === "function" ? here.answer() : here.answer };
  const onItem = snap.screen === "exercise";
  const kinds = [
    ["content", onItem ? "This exercise or its answer is wrong" : "Something in the lesson is wrong"],
    ["app", "The app isn't working properly"],
    ["other", "Something else"],
  ];
  let kind = snap.curriculum_id ? "content" : "app";
  const box = h("textarea", { class: "reportbox", rows: 5, maxlength: 2000, placeholder: "What's wrong? For a wrong answer, say what you expected." });
  const send = h("button", { class: "primary", disabled: true }, "Send report");
  box.oninput = () => { send.disabled = !box.value.trim(); };
  const close = () => { dlg.remove(); document.removeEventListener("keydown", esc); };
  const esc = (e) => { if (e.key === "Escape") close(); };
  document.addEventListener("keydown", esc);
  const choices = h("div", { class: "kinds", role: "radiogroup", "aria-label": "What kind of problem" },
    kinds.map(([k, text]) => h("label", {}, h("input", { type: "radio", name: "kind", value: k, checked: k === kind, onchange: () => { kind = k; } }), text)));
  send.onclick = () => {
    const report = {
      id: uuid(), app: "bahussuta", app_version: appVersion, platform: platform(), kind,
      language_id: snap.language_id, text_id: snap.text_id, curriculum_id: snap.curriculum_id,
      lesson: snap.lesson, item_id: snap.item_id, screen: snap.screen,
      answer: snap.answer ? String(snap.answer).slice(0, 500) : undefined,
      message: box.value.trim().slice(0, 2000),
      context: snap.context || {},
    };
    const queue = store.get(REPORT_QUEUE, []);
    queue.push(report);
    store.set(REPORT_QUEUE, queue.slice(-50));
    send.disabled = true;
    send.textContent = "Sending…";
    flushReports().then(() => {
      const sent = !store.get(REPORT_QUEUE, []).some((x) => x.id === report.id);
      dialog.replaceChildren(h("div", { class: "t" }, "Thank you"),
        h("p", {}, sent ? "Sent. The team will look at it." : "Saved on this device. It will be sent next time you're online."),
        h("button", { class: "primary", onclick: close }, "Close"));
    });
  };
  const shown = [snap.lesson != null ? `lesson ${snap.lesson}` : null, onItem ? "this exercise" : snap.screen === "reading" ? "this passage" : null, snap.answer ? "your answer" : null].filter(Boolean);
  const dialog = h("div", { class: "dialog", role: "dialog", "aria-label": "Report a problem" },
    h("div", { class: "t" }, "Report a problem"),
    choices, box,
    h("p", { class: "note" }, `Sent anonymously${shown.length ? `, with ${shown.join(", ")}` : ""}. Please don't include personal details.`),
    send,
    h("button", { class: "more", onclick: close }, "Cancel"));
  const dlg = h("div", { class: "scrim", onclick: (e) => { if (e.target === dlg) close(); } }, dialog);
  document.body.append(dlg);
  setTimeout(() => box.focus(), 50);
}

// Icons are text (an emoji or a letter) or an SVG drawing from Saṅgīti. SVG goes through
// an <img> so it can never run script; currentColor becomes the theme's accent.
function icon(v, fallback) {
  if (typeof v === "string" && v.trim().startsWith("<svg")) {
    const accent = getComputedStyle(document.documentElement).getPropertyValue("--accent").trim() || "#b9862f";
    const svg = v.replace(/currentColor/g, accent);
    return h("img", { src: "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg), alt: "", width: 40, height: 40 });
  }
  return v || fallback;
}
function shuffle(a) {
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}
const langName = (code, lang) => (code === "en" ? "English" : lang.name);
// Search ignores case and diacritics: "nikaya" finds "Nikāya".
const fold = (s) => (s || "").normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
const cap = (s) => (s ? s[0].toUpperCase() + s.slice(1) : "");
const stripNumber = (w) => (w || "").replace(/ \d+$/, "");

// Lesson notes are written in a small Markdown subset: paragraphs, "- " lists, **bold**
// and *italic*. Built as DOM nodes, never as HTML, so the text can't inject markup.
function inline(text) {
  const out = [];
  const re = /\*\*([^*]+)\*\*|\*([^*]+)\*|\{([^}]+)\}/g;
  let last = 0, m;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    // {word}: target-language text, shown in the script when the language teaches in it.
    out.push(m[1] != null ? h("b", {}, m[1]) : m[2] != null ? h("i", {}, m[2]) : (SCRIPT || NATIVE ? tgt(m[3], "tgt inline") : h("i", {}, m[3])));
    last = re.lastIndex;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}
function prose(md) {
  return h("div", { class: "prose" }, (md || "").trim().split(/\n\s*\n/).filter(Boolean).map((block) => {
    const lines = block.split("\n");
    if (lines.every((l) => /^\s*- /.test(l))) return h("ul", {}, lines.map((l) => h("li", {}, inline(l.replace(/^\s*- /, "")))));
    return h("p", {}, inline(lines.join(" ")));
  }));
}

const LABELS = {
  nom: "Nominative", voc: "Vocative", acc: "Accusative", ins: "Instrumental", instr: "Instrumental",
  dat: "Dative", abl: "Ablative", gen: "Genitive", loc: "Locative",
  "1st": "1st person", "2nd": "2nd person", "3rd": "3rd person",
  sg: "Singular", du: "Dual", pl: "Plural",
  masc: "Masculine", fem: "Feminine", neut: "Neuter", common: "Common",
  pres: "Present", impf: "Imperfect", fut: "Future", aor: "Aorist", perf: "Perfect", plup: "Pluperfect", futp: "Future perfect",
  act: "Active", mid: "Middle", midpass: "Middle-passive", pass: "Passive", dep: "Deponent",
  ind: "Indicative", subj: "Subjunctive", opt: "Optative", imp: "Imperative", inf: "Infinitive",
  pr: "Present", nt: "Neuter", abs: "Absolutive", ger: "Gerund", prp: "Present participle",
  pp: "Past participle", ptp: "Future passive participle", cond: "Conditional", imperf: "Imperfect", reflx: "Reflexive",
  // Classical Tibetan case particles and verb stems.
  agn: "Agentive", ter: "Terminative", all: "La-case", ela: "Elative", com: "Comitative", past: "Past", vnoun: "Verbal noun",
};
const label = (v) => LABELS[v] || v;

// ------------------------------------------------------------------ language list
let langQuery = ""; // kept while the app is open, so back from a text returns to the same search
// The catalogue lives in Saṅgīti, so new languages and texts appear without an app update.
// It loads a page at a time; search covers language names and their texts' titles.
async function showLanguages() {
  here = { screen: "languages" };
  const state = { langs: [], more: true, q: langQuery };
  async function loadMore() {
    const page = await api(`languages?select=id,name,native_name,icon,input,${STORE ? "texts!inner(id,title,subtitle,curricula!inner(id))&texts.curricula.store_ready=is.true" : "texts(id,title,subtitle)"}&order=sort,name&limit=${PAGE}&offset=${state.langs.length}`);
    state.langs.push(...page);
    state.more = page.length === PAGE;
  }
  loading();
  try { await loadMore(); } catch (e) { return failed(e, showLanguages); }

  const list = h("div", { class: "cards" });
  const search = h("input", { class: "search", type: "search", placeholder: "Search languages and texts", value: state.q, "aria-label": "Search languages and texts" });
  const moreBtn = h("button", { class: "more", onclick: async () => { moreBtn.disabled = true; try { await loadMore(); } catch {} draw(); } }, "Show more");

  async function draw() {
    const q = fold(state.q.trim());
    // A search should see the whole catalogue, so fetch the remaining pages first.
    while (q && state.more) { try { await loadMore(); } catch { break; } }
    const hits = state.langs.map((l) => {
      if (!q || fold(l.name).includes(q) || fold(l.native_name).includes(q)) return { l };
      const t = l.texts.find((t) => fold(t.title).includes(q) || fold(t.subtitle).includes(q));
      return t ? { l, text: t } : null;
    }).filter(Boolean);
    const soon = q ? [] : [["Sanskrit", "स"], ["Classical Chinese", "文"], ["Classical Tibetan", "ཀ"]].filter(([n]) => !state.langs.some((l) => l.name === n));
    list.replaceChildren(
      ...hits.map(({ l, text }) => h("button", { class: "card", onclick: () => go(() => showTexts(l, text ? text.title : "")) },
        h("span", { class: "icon", "aria-hidden": "true" }, icon(l.icon, l.name[0])),
        h("span", {}, h("div", { class: "t" }, l.name),
          h("div", { class: "s" }, text ? `Text: ${text.title}` : `${l.texts.length} text${l.texts.length === 1 ? "" : "s"}`)))),
      ...soon.map(([n, i]) => h("div", { class: "card soon" },
        h("span", { class: "icon", "aria-hidden": "true" }, i),
        h("span", {}, h("div", { class: "t" }, n), h("div", { class: "s" }, "Coming soon")))),
    );
    if (!hits.length) list.append(h("p", { class: "lead" }, "Nothing matches that yet."));
    moreBtn.disabled = false;
    moreBtn.hidden = !state.more || !!q;
  }
  let timer;
  search.addEventListener("input", () => { clearTimeout(timer); timer = setTimeout(() => { state.q = langQuery = search.value; draw(); }, 200); });

  screen(
    topBar(false, offline ? "Offline copy" : null),
    h("div", { class: "brand-logo", role: "img", "aria-label": "Dhammadāna" }),
    h("h1", {}, "What are you learning?"),
    h("p", { class: "lead" }, "Pick a language, then the text you want to read. Every lesson is free, given as Dhammadāna."),
    search, list, moreBtn,
    aiNote(),
  );
  draw();
}

// ------------------------------------------------------------------ text list
async function showTexts(lang, query = "") {
  here = { screen: "texts", language_id: lang.id };
  const state = { texts: [], more: true, q: query };
  async function loadMore() {
    const page = await api(`texts?language_id=eq.${encodeURIComponent(lang.id)}&select=id,title,subtitle,icon,${STORE ? "curricula!inner(id)&curricula.store_ready=is.true" : "curricula(id)"}&order=title&limit=${PAGE}&offset=${state.texts.length}`);
    state.texts.push(...page);
    state.more = page.length === PAGE;
  }
  loading();
  try { await loadMore(); } catch (e) { return failed(e, () => showTexts(lang, query)); }

  const list = h("div", { class: "cards" });
  const moreBtn = h("button", { class: "more", onclick: async () => { moreBtn.disabled = true; try { await loadMore(); } catch {} draw(); } }, "Show more");
  const search = h("input", { class: "search", type: "search", placeholder: `Search ${lang.name} texts`, value: state.q, "aria-label": "Search texts" });

  async function draw() {
    const q = fold(state.q.trim());
    while (q && state.more) { try { await loadMore(); } catch { break; } }
    const hits = state.texts.filter((t) => !q || fold(t.title).includes(q) || fold(t.subtitle).includes(q));
    list.replaceChildren(...hits.map((t) => h("button", { class: "card", onclick: () => go(() => showLessons(lang, t)) },
      h("span", { class: "icon", "aria-hidden": "true" }, icon(t.icon, "📜")),
      h("span", {}, h("div", { class: "t" }, t.title), h("div", { class: "s" }, t.curricula.length ? t.subtitle || "" : "Lessons in preparation")))));
    if (!hits.length) list.append(h("p", { class: "lead" }, "No text matches that."));
    moreBtn.disabled = false;
    moreBtn.hidden = !state.more || !!q;
  }
  let timer;
  search.addEventListener("input", () => { clearTimeout(timer); timer = setTimeout(() => { state.q = search.value; draw(); }, 200); });

  screen(
    topBar(true, lang.name),
    h("h1", {}, "Which text?"),
    h("p", { class: "lead" }, "Lessons teach the words you'll meet most in this text, most frequent first."),
    state.texts.length > 6 || query ? search : null,
    list, moreBtn,
  );
  draw();
}

// ------------------------------------------------------------------ learning path
// A text can have more than one course: the full course, and bridges for learners who
// finished a course on another text of the same language (no grammar lessons, only the
// new words and readings). The learner picks; a text with one course goes straight to it.
async function showLessons(lang, text, curId = null) {
  here = { screen: "path", language_id: lang.id, text_id: text.id };
  loading();
  let cur, items;
  try {
    if (!curId) {
      const all = await api(`curricula?text_id=eq.${encodeURIComponent(text.id)}${STORE ? "&store_ready=is.true" : ""}&select=id,title,credit,lessons(number,kind)&order=id`);
      if (all.length > 1) {
        // Full courses (with lessons) first.
        const taught = (c) => c.lessons.filter((l) => l.kind !== "script").length;
        all.sort((a, b) => taught(b) - taught(a));
        return screen(
          topBar(true, text.title),
          h("h1", {}, "Where are you starting from?"),
          h("p", { class: "lead" }, "Start from the beginning, or, if you have finished another course, go straight to the new words and readings of this text."),
          h("div", { class: "cards" }, all.map((c) => h("button", { class: "card", onclick: () => go(() => showLessons(lang, text, c.id)) },
            h("span", { class: "icon", "aria-hidden": "true" }, taught(c) ? "☸" : "❦"),
            h("span", {}, h("div", { class: "t" }, c.title), h("div", { class: "s" }, taught(c) ? "Full course: grammar lessons, then readings" : "Readings only: you know the grammar already"))))));
      }
      curId = all[0] && all[0].id;
    }
    const rows = curId ? await api(`curricula?id=eq.${encodeURIComponent(curId)}&select=id,title,credit,order_source,lessons(number,topic,kind,sort,intro,intro_status)&limit=1`) : [];
    try {
      const extra = await api(`curricula?id=eq.${encodeURIComponent(rows[0].id)}&select=reading_order_source`);
      if (rows[0] && extra[0]) rows[0].reading_order_source = extra[0].reading_order_source;
    } catch { /* column not there yet */ }
    cur = rows[0];
    if (!cur) return screen(topBar(true), h("h1", {}, text.title), h("p", { class: "lead" }, "No lessons yet."));
    // The whole curriculum at once: one request, and every lesson is then cached offline.
    items = await api(`items?curriculum_id=eq.${encodeURIComponent(cur.id)}&select=id,lesson,direction,template,prompt,answer,accepted_answers,tiles,slots,verification,status`);
  } catch (e) { return failed(e, () => showLessons(lang, text, curId)); }
  // Reading phase: real passages of the text, reading stages and coverage. Optional, so a
  // Saṅgīti without the reading tables still shows the path.
  const reading = { extracts: [], stages: [], coverage: [] };
  try {
    const id = encodeURIComponent(cur.id);
    [reading.extracts, reading.stages, reading.coverage] = await Promise.all([
      api(`readings?curriculum_id=eq.${id}&select=id,phase,unit,position,citation,url,pieces,tokens,known,glossed,occurrences&order=phase,unit,position`),
      api(`reading_stages?curriculum_id=eq.${id}&select=number,title,explain,follows,words,intro_status&order=number`),
      api(`coverage?curriculum_id=eq.${id}&select=phase,unit,lemmas_known,token_share,readable_segments,segments`),
    ]);
  } catch { /* no reading phase for this course yet */ }
  // Lessons of kind "reading" hold a phase-two unit's passage exercises (number UNIT +
  // unit); they sit on the path as the unit's reading node, not as lessons of their own.
  const every = [...cur.lessons].sort((a, b) => (a.sort ?? a.number) - (b.sort ?? b.number));
  const lessons = every.filter((l) => l.kind !== "reading");
  // Learners see grammar lessons numbered by their place on the path (scholars can reorder
  // and add lessons in the studio, so the stored number is only an id).
  let g = 0;
  for (const l of lessons) if (l.kind !== "script") l.pos = ++g;
  const order = new Map(every.map((l, k) => [l.number, k]));
  const ctx = { lang, text, cur, items, lessons, order, reading };
  here.curriculum_id = cur.id;
  useLanguage(lang);
  const best = bestScores();
  const passed = (n) => (best[`${cur.id}/${n}`] || 0) >= PASS;
  const unlocked = (k) => k === 0 || passed(lessons[k - 1].number);
  const due = dueIds(cur.id, order).filter((id) => items.some((i) => i.id === id)).length;
  const seen = Object.keys(srsLoad(cur.id)).length;
  // The path sits in a fixed window that scrolls on its own; tapping a node docks its
  // summary at the bottom of the screen. Nothing is docked until a node is tapped, and
  // Android's back button closes the summary before it leaves the path.
  const dock = h("div", { class: "dock", hidden: true });
  let selected = null;
  function closeDock() {
    if (selected) selected.classList.remove("sel");
    selected = null;
    dock.hidden = true;
    dock.replaceChildren();
  }
  function showDock(node, ...kids) {
    if (selected === node) return closeDock();
    if (selected) selected.classList.remove("sel");
    selected = node;
    node.classList.add("sel");
    dock.replaceChildren(h("div", { class: "panel", role: "region", "aria-label": "Selected step" },
      h("button", { class: "close", "aria-label": "Close", onclick: closeDock }, "×"), ...kids));
    dock.hidden = false;
    requestAnimationFrame(() => node.scrollIntoView({ behavior: "smooth", block: "center" }));
  }
  onBack(() => { if (!selected) return false; closeDock(); return true; });
  const plural = (n, one, many = one + "s") => `${n} ${n === 1 ? one : many}`;
  const MAX_CHIPS = 12;
  const chips = (xs) => h("div", { class: "words" }, xs.slice(0, MAX_CHIPS), xs.length > MAX_CHIPS ? h("span", { class: "more-n" }, `+${xs.length - MAX_CHIPS} more`) : null);

  function openSheet(node, l, k) {
    const intro = l.intro || {};
    const score = best[`${cur.id}/${l.number}`];
    const script = l.kind === "script";
    const list = script ? intro.letters || [] : intro.words || [];
    const words = script
      ? list.map((x) => h("span", {}, h("b", {}, x.glyph), ` ${x.roman}`))
      : list.map((w) => h("span", {}, h("b", {}, stripNumber(w.headword)), ` ${w.gloss || ""}`));
    const exercises = items.filter((i) => i.lesson === l.number).length;
    const open = unlocked(k);
    const status = !open ? `Locked: score ${PASS}% in the step before to open it`
      : score == null ? "Not started"
      : score >= PASS ? `Passed, best score ${score}%` : `Best score ${score}%, ${PASS}% to pass`;
    showDock(node,
      h("div", { class: "kicker" }, lessonName(l)),
      h("div", { class: "t" }, cap(l.topic)),
      h("div", { class: "facts" },
        h("span", {}, plural(list.length, script ? "letter" : "new word")),
        exercises ? h("span", {}, plural(exercises, "exercise")) : null),
      list.length ? chips(words) : null,
      h("div", { class: `status${score != null && score >= PASS ? " good" : ""}` }, status,
        score != null ? h("div", { class: "bar" }, h("span", { style: `width:${Math.min(100, score)}%` })) : null),
      open
        ? h("div", { class: "actions" },
            h("button", { class: "primary", onclick: () => go(() => teach(ctx, l)) }, score != null ? "Go through it again" : "Start"),
            score != null && exercises ? h("button", { class: "more", onclick: () => go(() => startLesson(ctx, l)) }, "Straight to practice") : null)
        : null);
  }

  // Reading nodes: after a grammar lesson, the text's sentences that lesson made readable
  // (open once the lesson is passed); after the last lesson, the reading stages in order.
  const extractsFor = (phase, unit) => reading.extracts.filter((e) => e.phase === phase && e.unit === unit);
  const readAll = (phase, unit) => { const xs = extractsFor(phase, unit); return xs.length > 0 && xs.every((e) => hasRead(cur.id, e.id)); };
  const grammar = lessons.filter((l) => l.kind !== "script");
  // A bridge course has no grammar lessons: its reading stages open in order from the start.
  const allPassed = grammar.every((l) => passed(l.number));
  // A unit with exercises is done when they are passed; one without, when its passages are read.
  const unitItems = (n) => items.filter((i) => i.lesson === UNIT + n).length;
  const stageDone = (n) => (unitItems(n) ? passed(UNIT + n) : readAll(2, n));
  const stageOpen = (k) => allPassed && (k === 0 || stageDone(reading.stages[k - 1].number));
  ctx.stageDone = stageDone;
  function openReadingSheet(node, phase, unit, open, title, sub) {
    const xs = extractsFor(phase, unit);
    const done = xs.filter((e) => hasRead(cur.id, e.id)).length;
    const stage = phase === 2 ? reading.stages.find((s) => s.number === unit) : null;
    const words = stage ? stage.words : [];
    const nEx = stage ? unitItems(unit) : 0;
    const score = stage ? best[`${cur.id}/${UNIT + unit}`] : null;
    const unitLesson = stage ? { kind: "reading", number: UNIT + unit, topic: stage.title } : null;
    const practise = () => startLesson(ctx, unitLesson);
    const status = !open ? (phase === 1 ? `Locked: opens when you pass lesson ${unit}` : "Locked: opens after the last lesson and the unit before")
      : nEx && score != null ? (score >= PASS ? `Passed, best score ${score}%` : `Best score ${score}%, ${PASS}% to pass`)
      : done ? `${done} of ${xs.length} read` : "Not started";
    const pct = nEx && score != null ? Math.min(100, score) : Math.round((done / Math.max(1, xs.length)) * 100);
    showDock(node,
      h("div", { class: "kicker" }, title),
      h("div", { class: "t" }, sub),
      h("div", { class: "facts" },
        h("span", {}, plural(xs.length, "passage")),
        words.length ? h("span", {}, plural(words.length, "new word")) : null,
        nEx ? h("span", {}, plural(nEx, "exercise")) : null),
      words.length ? chips(words.map((w) => h("span", {}, h("b", {}, tgt(stripNumber(w.headword))), ` ${w.gloss || ""}`))) : null,
      h("div", { class: `status${(stage ? stageDone(unit) : done === xs.length) ? " good" : ""}` }, status,
        pct ? h("div", { class: "bar" }, h("span", { style: `width:${pct}%` })) : null),
      open
        ? h("div", { class: "actions" },
            // A unit: its notes and new words, then its passages, then exercises on them.
            h("button", { class: "primary", onclick: () => go(() => (stage ? teach(ctx, stageLesson(stage), () => readExtracts(ctx, phase, unit, title, nEx ? practise : null)) : readExtracts(ctx, phase, unit, title))) },
              stage ? (done || score != null ? "Go through it again" : "Start") : done ? "Read again" : "Start reading"),
            nEx && done ? h("button", { class: "more", onclick: () => go(practise) }, "Straight to practice") : null)
        : null);
  }
  const nodes = [];
  lessons.forEach((l, k) => {
    nodes.push({ kind: "lesson", l, k });
    if (l.kind !== "script" && extractsFor(1, l.number).length) nodes.push({ kind: "read", phase: 1, unit: l.number, open: passed(l.number) });
  });
  reading.stages.forEach((st, k) => { if (extractsFor(2, st.number).length) nodes.push({ kind: "read", phase: 2, unit: st.number, open: stageOpen(k), title: st.title }); });

  const src = cur.order_source;
  const rsrc = cur.reading_order_source;
  const offsets = [0, 52, 72, 52, 0, -52, -72, -52];
  // Where the learner is: the first open lesson not yet passed; once every lesson is
  // passed, the first open reading not yet read; failing both, the end of the path.
  let here_ = -1;
  const buttons = nodes.map((n, i) => {
    const shift = `transform:translateX(${offsets[i % offsets.length]}px)`;
    if (n.kind === "read") {
      const state = (n.phase === 2 ? stageDone(n.unit) : readAll(n.phase, n.unit)) ? "done" : n.open ? "open" : "locked";
      const title = n.phase === 1 ? `Reading after lesson ${n.unit}` : `Reading unit ${n.unit}`;
      const sub = n.phase === 1 ? `Sentences from ${text.title} you can read now` : n.title;
      const b = h("button", {
        class: `node read ${state}`, style: shift, "aria-label": `${title}, ${state === "locked" ? "locked" : state === "done" ? "read" : "open"}`,
        onclick: () => openReadingSheet(b, n.phase, n.unit, n.open, title, sub),
      }, state === "locked" ? "🔒" : state === "done" ? "✓" : "❦");
      n.state = state;
      return b;
    }
    const { l, k } = n;
    const state = passed(l.number) ? "done" : unlocked(k) ? "open" : "locked";
    const script = l.kind === "script";
    const b = h("button", {
      class: `node ${state}${script ? " script" : ""}`, style: shift,
      "aria-label": `${script ? "Script lesson" : lessonName(l)}, ${state === "locked" ? "locked" : state === "done" ? "passed" : "open"}`,
      onclick: () => openSheet(b, l, k),
    }, state === "locked" ? "🔒" : state === "done" ? "✓" : script ? scriptMark(l) : String(l.pos ?? l.number));
    n.state = state;
    return b;
  });
  here_ = nodes.findIndex((n) => n.kind === "lesson" && n.state === "open");
  if (here_ < 0) here_ = nodes.findIndex((n) => n.state === "open");
  if (here_ < 0) here_ = nodes.length - 1;
  const win = h("div", { class: "pathwin" },
    coverageCard(ctx, passed),
    h("div", { class: "path" }, buttons),
    cur.credit ? h("p", { class: "credit" }, cur.credit) : null,
    rsrc ? h("p", { class: "credit" }, `Reading stages follow the order of ${rsrc.title}${rsrc.author ? ` by ${rsrc.author}` : ""}. ${rsrc.note || ""}`) : null,
    reading.extracts.length ? h("p", { class: "credit" }, "Passages are from the source text as published (see the course credits); glosses are dictionary first senses, awaiting a scholar's review.") : null,
    src ? h("p", { class: "credit" },
      `Lesson order follows ${src.title}${src.author ? ` by ${src.author}` : ""}${src.edition ? ` (${src.edition})` : ""}. `,
      src.note ? `${src.note} ` : "", "Explanations, word lists and exercises are Saṅgīti's own.") : null,
    aiNote(),
  );
  screen(
    topBar(true, offline ? "Offline copy" : text.title),
    h("h1", { class: "path-title" }, cur.title),
    h("button", { class: "card review" + (due ? "" : " quiet"), disabled: !seen, onclick: () => go(() => startReview(ctx)) },
      h("span", { class: "icon" }, "↻"),
      h("span", {}, h("div", { class: "t" }, "Review"),
        h("div", { class: "s" }, !seen ? "Exercises you've answered come back here" : due ? `${due} exercise${due === 1 ? "" : "s"} due` : "Nothing due: practise your weakest"))),
    win,
    dock,
  );
  app.classList.add("fixed");
  // Centre the current step in the window, without animating on open.
  const target = buttons[here_];
  if (target) requestAnimationFrame(() => {
    const w = win.getBoundingClientRect(), t = target.getBoundingClientRect();
    win.scrollTop += t.top - w.top - (win.clientHeight - t.height) / 2;
  });
}
// Script nodes show the first letter they teach.
function scriptMark(l) { const x = ((l.intro || {}).letters || [])[0]; return x ? x.glyph : "A"; }

// ------------------------------------------------------------------ reading
// Passages of the real text. Each word is tappable: its dictionary form, gloss and grammar.
// Words the learner hasn't been taught carry a dotted underline; words new in this lesson
// are highlighted. The translation link opens SuttaCentral (or the text's own source).
const readKey = (cur) => `read:${cur}`;
function hasRead(cur, id) { return !!store.get(readKey(cur), {})[id]; }
function markRead(cur, id) { const r = store.get(readKey(cur), {}); r[id] = Date.now(); store.set(readKey(cur), r); }

// The learner's coverage of the text: after the last grammar lesson passed, or the last
// reading stage fully read.
function coverageCard(ctx, passed) {
  const cov = ctx.reading.coverage;
  if (!cov.length) return null;
  const byKey = (p, u) => cov.find((c) => c.phase === p && c.unit === u);
  // Phase 2, unit 0: where a bridge course starts (what the prior course already reads).
  let now = byKey(2, 0) || null, next = null;
  for (const l of ctx.lessons.filter((x) => x.kind !== "script")) {
    const c = byKey(1, l.number);
    if (!c) continue;
    if (passed(l.number)) now = c; else { next = next || c; }
  }
  for (const st of ctx.reading.stages) {
    const c = byKey(2, st.number);
    if (!c) continue;
    if (ctx.stageDone(st.number)) now = c; else { next = next || c; }
  }
  const pct = (c) => `${Math.round(c.token_share * 100)}%`;
  const n = (x) => x.toLocaleString();
  return h("div", { class: "card coverage" },
    h("span", { class: "icon" }, "❦"),
    h("span", {},
      h("div", { class: "t" }, now ? `You can read ${pct(now)} of the words in ${ctx.text.title}` : `Start reading ${ctx.text.title}`),
      h("div", { class: "s" }, now ? `${n(now.readable_segments)} of its ${n(now.segments)} sentences, with at most a word or two glossed.` : "Each lesson opens real sentences of the text."),
      next ? h("div", { class: "s" }, `Next step: ${pct(next)} of the words, ${n(next.readable_segments)} sentences.`) : null,
      h("div", { class: "bar" }, h("span", { style: `width:${now ? Math.round(now.token_share * 100) : 0}%` }))));
}

function stageLesson(st) {
  return { kind: "reading", number: st.number, topic: st.title, intro_status: st.intro_status,
    intro: { explain: [st.explain, st.follows ? `*Stage order: ${st.follows}.*` : ""].filter(Boolean).join("\n\n"), tables: [], words: st.words } };
}

// Some learners have moral concerns about AI, so say plainly how it was and wasn't used.
const AI_USE_URL = "https://github.com/dhammadana-commons/sangiti/blob/main/AI-USE.md";
function aiNote() {
  return h("p", { class: "credit" },
    "This app was built with the help of an AI coding assistant, and some lesson notes were drafted with it for scholar review. Exercises are computed from dictionaries and the texts by fixed rules, and no AI runs in the app. ",
    h("a", { href: AI_USE_URL, onclick: (e) => { e.preventDefault(); openLink(AI_USE_URL); } }, "How AI was and wasn't used"));
}

function openLink(url) {
  const opener = window.__TAURI__ && window.__TAURI__.opener;
  if (opener && opener.openUrl) opener.openUrl(url); else window.open(url, "_blank", "noopener");
}

// `after`: what follows the last passage (a unit's exercises); without it, back to the path.
function readExtracts(ctx, phase, unit, title, after = null) {
  const xs = ctx.reading.extracts.filter((e) => e.phase === phase && e.unit === unit);
  let k = Math.max(0, xs.findIndex((e) => !hasRead(ctx.cur.id, e.id)));
  const detail = h("div", { class: "worddetail", "aria-live": "polite" });
  function draw() {
    const e = xs[k];
    at("reading", { lesson: phase === 1 ? unit : undefined, item_id: undefined, context: { reading: (e && e.id) || "", phase, unit, citation: (e && e.citation) || "" } });
    let picked = null;
    const show = (p, b) => {
      if (picked) picked.classList.remove("picked");
      picked = b; b.classList.add("picked");
      detail.replaceChildren(
        h("div", { class: "hw" }, tgt(stripNumber(p.headword || p.form)), p.gloss && !(p.senses && p.senses.length > 1) ? ` "${p.gloss}"` : ""),
        // A spelling with several dictionary readings: every sense, main one first, since
        // only the context can say which this is.
        p.senses && p.senses.length > 1 ? h("ol", { class: "senses" }, p.senses.map((g) => h("li", {}, g))) : null,
        p.grammar ? h("div", { class: "gr" }, p.grammar) : null,
        h("div", { class: "st" }, p.status === "gloss" ? "Not taught yet: glossed for you." : p.status === "name" ? "A name." : p.new ? "New in this lesson." : "You know this word."));
    };
    const words = e.pieces.filter((p) => p.text).map((p) => {
      if (p.status === "none") return h("span", { class: "punct" }, p.text, " ");
      const b = h("button", { class: `w ${p.status}${p.new ? " new" : ""}`, lang: ctx.lang.id }, tgt(p.text));
      b.onclick = () => show(p, b);
      return [b, " "];
    });
    detail.replaceChildren(h("div", { class: "st" }, "Read it through first. Tap a word for its meaning and grammar."));
    const repeats = e.occurrences > 1 ? h("p", { class: "note" }, `This wording occurs ${e.occurrences} times in ${ctx.text.title}.`) : null;
    const last = k === xs.length - 1;
    screen(
      topBar(true, title),
      h("div", { class: "count" }, `Passage ${k + 1} of ${xs.length} · ${e.citation}`),
      h("div", { class: "passage" }, words.flat()),
      detail,
      repeats,
      h("p", { class: "note" }, `${e.known} of ${e.tokens} words taught${e.glossed ? `, ${e.glossed} glossed` : ""}.`),
      e.url ? h("button", { class: "more", onclick: () => openLink(e.url) }, "Check with a translation ↗") : null,
      h("div", { class: "spacer" }),
      h("button", { class: "primary", onclick: () => { markRead(ctx.cur.id, e.id); if (last) { if (after) swap(after); else back(); } else { k++; draw(); } } }, last ? (after ? "I've read it: exercises" : "I've read it: done") : "I've read it: next"),
      k > 0 ? h("button", { class: "more", onclick: () => { k--; draw(); } }, "‹ Previous passage") : null);
  }
  if (!xs.length) return screen(topBar(true, title), h("p", { class: "lead" }, "No passages yet."));
  draw();
}

// ------------------------------------------------------------------ teaching
function lessonName(l) { return l.kind === "script" ? "Script" : `Lesson ${l.pos ?? l.number}`; }

// Before the exercises, the lesson's sections in the order Saṅgīti gives them: notes and
// tables, then new words (or letters) as flashcards and a matching round. Each step can be
// skipped; back steps to the previous one. Lessons without sections use the flat fields.
function lessonSections(intro) {
  if (Array.isArray(intro.sections)) return intro.sections;
  const out = [];
  if (intro.explain || (intro.tables || []).length) out.push({ type: "explain", explain: intro.explain, tables: intro.tables });
  if ((intro.letters || []).length) out.push({ type: "letters", letters: intro.letters });
  if ((intro.words || []).length) out.push({ type: "words", words: intro.words });
  return out;
}

function teachSteps(intro, reading) {
  const steps = [];
  for (const s of lessonSections(intro)) {
    if (s.type === "explain") steps.push({ kind: "notes", explain: s.explain || "", tables: s.tables || [], letters: [] });
    else if (s.type === "letters" || s.type === "words") {
      const letters = s.type === "letters";
      const cards = letters
        // A romanised alphabet (Pāli): the letter is its own romanisation, so the card's
        // back is how it sounds.
        ? (s.letters || []).map((x) => (x.glyph === x.roman && !x.meaning
          ? { front: x.glyph, back: x.sound, note: "" }
          : { front: x.glyph, back: x.meaning || x.roman, note: x.meaning ? `${x.roman} · ${x.sound}` : x.sound }))
        : (s.words || []).map((w) => ({ front: native(stripNumber(w.headword)), back: w.gloss || "", note: [SCRIPT ? stripNumber(w.headword) : typeof w.reading === "string" ? w.reading : NATIVE ? romanise(w.headword) : "", w.pos, w.count ? `${Math.round(w.count)}× in the text` : "", w.reading === true && !reading ? "for reading" : ""].filter(Boolean).join(" · ") }));
      if (!cards.length) continue;
      // Letters are shown as a grid on the notes before their cards.
      if (letters) {
        const prev = steps[steps.length - 1];
        if (prev && prev.kind === "notes") prev.letters.push(...s.letters);
        else steps.push({ kind: "notes", explain: "", tables: [], letters: [...s.letters] });
      }
      steps.push({ kind: "cards", cards, letters });
      // No matching round for letters written as their own romanisation (it would match
      // "ā" to "ā").
      const sameScript = letters && (s.letters || []).every((x) => x.glyph === x.roman && !x.meaning);
      if (cards.length >= 3 && !sameScript) steps.push({ kind: "match", cards, letters });
    }
  }
  if (!steps.length || steps[0].kind !== "notes") steps.unshift({ kind: "notes", explain: "", tables: [], letters: [] });
  return steps;
}

function teach(ctx, lesson, onDone) {
  at("lesson notes", { lesson: lesson.number, item_id: undefined, context: { topic: lesson.topic || "" } });
  IN_EXERCISE = false;
  const intro = lesson.intro || {};
  const reading = lesson.kind === "reading";
  const steps = teachSteps(intro, reading);
  let step = 0;
  // The flashcard and matching screens read these for the step on screen.
  let cards = [], script = false;
  onBack(() => { if (step > 0) { step--; draw(); return true; } return false; });
  // A lesson without exercises (a script lesson for a romanised alphabet) is done once
  // it has been gone through: it counts as passed and opens the next step.
  const noExercises = !onDone && !ctx.items.some((i) => i.lesson === lesson.number);
  const begin = () => {
    if (noExercises) {
      const done = bestScores();
      done[`${ctx.cur.id}/${lesson.number}`] = 100;
      store.set("done", done);
      nav.stack[nav.stack.length - 1].onBack = null;
      return back(); // the path redraws with this step passed
    }
    swap(onDone || (() => startLesson(ctx, lesson)));
  };
  const nextLabel = () => {
    const n = steps[step + 1];
    if (!n) return reading ? "Start reading" : noExercises ? "Done: next step" : "Start the exercises";
    return n.kind === "cards" ? (n.letters ? "Meet the letters" : "Meet the words") : n.kind === "match" ? "Match them" : "Continue";
  };
  function nextStep() { if (step < steps.length - 1) { step++; draw(); } else begin(); }

  function header() {
    return [
      h("div", { class: "top" }, h("button", { class: "back", onclick: back }, "‹ Back"),
        h("div", { class: "steps", "aria-label": `Step ${step + 1} of ${steps.length}` }, steps.map((s, i) => h("span", { class: i <= step ? "on" : "" }))),
        h("button", { class: "skip", onclick: begin }, "Skip")),
      h("div", { class: "kind" }, lesson.kind === "script" ? "Script" : reading ? `Reading stage ${lesson.number}` : lessonName(lesson)),
    ];
  }

  function draw() {
    const s = steps[step];
    cards = s.cards || [];
    script = s.letters === true;
    if (s.kind === "notes") {
      screen(...header(),
        step === 0 ? h("h2", { class: "topic" }, cap(lesson.topic)) : null,
        prose(s.explain),
        s.tables.map(table),
        s.letters.length ? letterGrid(s.letters, ctx.lang.id) : null,
        lesson.intro_status === "approved" || lesson.intro_status === "corrected" ? null : h("p", { class: "draft" }, "Draft notes, awaiting a scholar's review."),
        h("div", { class: "spacer" }),
        h("button", { class: "primary", onclick: nextStep }, nextLabel()));
    } else if (s.kind === "cards") flashcards();
    else matching();
  }

  function flashcards() {
    let k = 0, open = false;
    const card = h("button", { class: "flash", "aria-live": "polite" });
    const pos = h("div", { class: "count" });
    const prev = h("button", { class: "more" }, "‹ Previous");
    const nxt = h("button", { class: "primary" });
    function drawCard() {
      const c = cards[k];
      card.replaceChildren(
        h("div", { class: "front", lang: ctx.lang.id }, c.front),
        open ? h("div", { class: "backside" }, h("div", { class: "gloss" }, c.back), c.note ? h("div", { class: "note" }, c.note) : null)
             : h("div", { class: "hint" }, "Tap to turn over"));
      pos.textContent = `${k + 1} of ${cards.length}`;
      prev.disabled = k === 0;
      nxt.textContent = k < cards.length - 1 ? "Next" : nextLabel();
    }
    card.onclick = () => { open = !open; drawCard(); };
    prev.onclick = () => { if (k > 0) { k--; open = false; drawCard(); } };
    nxt.onclick = () => { if (k < cards.length - 1) { k++; open = false; drawCard(); } else nextStep(); };
    screen(...header(), h("h2", {}, script ? "Meet the letters" : "Meet the words"),
      h("p", { class: "lead" }, script ? "Each letter, its romanisation and how it sounds." : reading ? "Words that open up the most passages of the text, the most useful first." : "This lesson's new words, the most frequent in the text first."),
      card, pos, h("div", { class: "spacer" }), prev, nxt);
    drawCard();
  }

  // Tap a word, then its meaning. Five pairs a round; a wrong pair shakes.
  function matching() {
    const rounds = [];
    for (let i = 0; i < cards.length; i += 5) rounds.push(cards.slice(i, i + 5));
    if (rounds.length > 1 && rounds[rounds.length - 1].length < 3) rounds[rounds.length - 2].push(...rounds.pop());
    let r = 0;
    const board = h("div", { class: "match" });
    const status = h("p", { class: "lead" });
    const cont = h("button", { class: "primary", disabled: true });
    function drawRound() {
      const pairs = rounds[r];
      const left = shuffle(pairs.map((c, i) => ({ i, text: c.front, side: "l" })));
      const right = shuffle(pairs.map((c, i) => ({ i, text: c.back, side: "r" })));
      let pick = null, done = 0;
      const btn = (x) => {
        const b = h("button", { class: "tile", lang: x.side === "l" ? ctx.lang.id : "en" }, x.text);
        b.onclick = () => {
          if (b.classList.contains("matched")) return;
          if (!pick || pick.x.side === x.side) { if (pick) pick.b.classList.remove("picked"); pick = { x, b }; b.classList.add("picked"); return; }
          if (pick.x.i === x.i) {
            pick.b.classList.replace("picked", "matched"); b.classList.add("matched");
            if (++done === pairs.length) { cont.disabled = false; status.textContent = "All matched."; }
          } else {
            for (const el of [pick.b, b]) { el.classList.remove("picked"); el.classList.add("wrong"); setTimeout(() => el.classList.remove("wrong"), 450); }
          }
          pick = null;
        };
        return b;
      };
      board.replaceChildren(h("div", { class: "col" }, left.map(btn)), h("div", { class: "col" }, right.map(btn)));
      status.textContent = script ? "Tap a letter, then its romanisation." : "Tap a word, then its meaning.";
      cont.disabled = true;
      cont.textContent = r < rounds.length - 1 ? "Next round" : nextLabel();
    }
    cont.onclick = () => { if (r < rounds.length - 1) { r++; drawRound(); } else nextStep(); };
    screen(...header(), h("h2", {}, "Match them"), status, board, h("div", { class: "spacer" }), cont);
    drawRound();
  }

  draw();
}

function table(t) {
  return h("figure", { class: "paradigm" },
    h("figcaption", {}, h("b", {}, cap(t.title)), t.headword ? [" · ", h("i", {}, tgt(stripNumber(t.headword))), t.gloss ? ` "${t.gloss}"` : ""] : null),
    h("div", { class: "tablewrap" }, h("table", {},
      h("thead", {}, h("tr", {}, h("th", {}), t.cols.map((c) => h("th", { scope: "col" }, label(c))))),
      h("tbody", {}, t.rows.map((r, i) => h("tr", {}, h("th", { scope: "row" }, label(r)),
        t.cells[i].map((cell) => h("td", {}, cell ? cell.split(" / ").flatMap((c, j) => (j ? [" / ", tgt(c)] : [tgt(c)])) : "–"))))))));
}
function letterGrid(letters, lang) {
  return h("div", { class: "letters" }, letters.map((x) => h("div", { class: "letter" },
    h("div", { class: "glyph", lang }, x.glyph), x.meaning ? h("div", { class: "meaning" }, x.meaning) : null, h("div", { class: "roman" }, x.roman), h("div", { class: "sound" }, x.sound))));
}

// ------------------------------------------------------------------ sessions
// A lesson session: due reviews from earlier lessons first (up to a third), then this
// lesson's exercises, least-practised first, alternating between two groups (into and out
// of the language, or the two directions of a script drill).
function startLesson(ctx, lesson) {
  const srs = srsLoad(ctx.cur.id);
  const byId = new Map(ctx.items.map((i) => [i.id, i]));
  const reviews = dueIds(ctx.cur.id, ctx.order, ctx.order.get(lesson.number)).map((id) => byId.get(id)).filter(Boolean).slice(0, Math.floor(SESSION_LENGTH / 3));
  const own = ctx.items.filter((i) => i.lesson === lesson.number);
  if (!own.length) return screen(topBar(true), h("h1", {}, "No exercises yet"), h("p", { class: "lead" }, "This lesson's exercises haven't been published."));
  const rank = (i) => (srs[i.id] ? srs[i.id].reps * 10 + Math.random() : Math.random() - 10);
  const firstDir = own[0].direction;
  const inA = (i) => (lesson.kind === "script" ? i.direction === firstDir : i.direction.startsWith("en->"));
  const a = own.filter(inA).sort((x, y) => rank(y) - rank(x));
  const b = own.filter((i) => !inA(i)).sort((x, y) => rank(y) - rank(x));
  const fresh = [];
  while (fresh.length < SESSION_LENGTH - reviews.length && (a.length || b.length)) {
    if (b.length) fresh.push(b.pop());
    if (a.length && fresh.length < SESSION_LENGTH - reviews.length) fresh.push(a.pop());
  }
  // Spread reviews through the session rather than front-loading them.
  const queue = [...fresh];
  reviews.forEach((r, n) => queue.splice(Math.min(queue.length, 2 + n * 3), 0, r));
  run(ctx, { lesson, queue, review: new Set(reviews.map((r) => r.id)) });
}

// Review: everything due, else the weakest exercises seen so far.
function startReview(ctx) {
  const srs = srsLoad(ctx.cur.id);
  const byId = new Map(ctx.items.map((i) => [i.id, i]));
  let ids = dueIds(ctx.cur.id, ctx.order);
  if (!ids.length) ids = Object.entries(srs).sort((a, b) => a[1].ease - b[1].ease || a[1].due - b[1].due).map(([id]) => id);
  const queue = ids.map((id) => byId.get(id)).filter(Boolean).slice(0, SESSION_LENGTH);
  if (!queue.length) return screen(topBar(true), h("h1", {}, "Nothing to review"), h("p", { class: "lead" }, "Answer some exercises first."));
  run(ctx, { lesson: null, queue, review: new Set(queue.map((i) => i.id)) });
}

function run(ctx, session) {
  const st = { ...ctx, ...session, i: 0, right: 0, answered: 0, retried: new Set(), mode: store.get("mode", "tiles") };
  // Back mid-session asks first, so a stray press doesn't throw the session away.
  onBack(() => { if (st.answered > 0 && !st.confirming) { confirmLeave(st); return true; } return false; });
  exercise(st);
}

function confirmLeave(st) {
  st.confirming = true;
  const close = () => { st.confirming = false; dlg.remove(); };
  const dlg = h("div", { class: "scrim", onclick: (e) => { if (e.target === dlg) close(); } },
    h("div", { class: "dialog", role: "alertdialog", "aria-label": "Leave this lesson?" },
      h("div", { class: "t" }, st.lesson ? "Leave this lesson?" : "Stop reviewing?"),
      h("p", {}, "Your answers so far are kept for review, but this session's score won't count towards opening the next lesson."),
      h("button", { class: "primary", onclick: close }, "Keep going"),
      h("button", { class: "more", onclick: () => { close(); nav.stack[nav.stack.length - 1].onBack = null; back(); } }, "Leave")));
  document.body.append(dlg);
}

const SCRIPT_ASK = {
  "glyph->roman": "How is this letter romanised?",
  "roman->glyph": "Which letter is romanised like this?",
  "sound->glyph": "Which spelling makes this sound?",
  // Scripts whose signs carry meaning (Chinese radicals and characters).
  "glyph->meaning": "What does this sign mean?",
  "meaning->glyph": "Which sign means this?",
};

// Pure grammar drills (engine and studio items share these template names).
const GRAMMAR_ASK = { "grammar:produce": "Write this form", "grammar:parse": "Identify this form" };

// Exercises on a real passage of the text (phase-two units). `w` is the word asked about.
const PASSAGE_ASK = {
  parse: (w) => `What form is ${w} here?`,
  gloss: (w) => `What does ${w} mean here?`,
  lemma: (w) => `What is the dictionary form of ${w}?`,
  cloze: () => "Which form fills the gap?",
  decode: () => "Decode it: the meanings in the passage's word order",
  translate: () => "Translate the passage, then compare",
};
const CHOICE = new Set(["parse", "gloss", "lemma", "cloze"]);
// A passage with **the word asked about** or a gap (＿＿＿), in the target script.
function passageText(text) {
  const out = [];
  const re = /\*\*([^*]+)\*\*/g;
  let last = 0, m;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(native(text.slice(last, m.index)));
    out.push(h("b", { class: "mark" }, native(m[1])));
    last = re.lastIndex;
  }
  if (last < text.length) out.push(native(text.slice(last)));
  return out;
}

function exercise(st) {
  IN_EXERCISE = true;
  const item = st.queue[st.i];
  at("exercise", {
    lesson: item.lesson, item_id: item.id,
    context: { prompt: item.prompt, expected: item.answer, direction: item.direction, template: item.template || "", status: item.status || "" },
  });
  const script = !!SCRIPT_ASK[item.direction];
  const pk = (item.template || "").startsWith("passage:") ? item.template.slice(8) : null;
  const choice = CHOICE.has(pk);
  const intoTarget = item.direction.startsWith("en->");
  const target = item.direction.split("->")[1];
  const rules = st.lang.input || {};
  const nativeKbd = rules.script_keyboard;
  // "script" mode types in the native script; fall back to the roman keyboard elsewhere.
  // A language taught in its own script types in that script unless the learner picks
  // the romanised keyboard themselves.
  const teachScript = !!(rules.display_script && nativeKbd && intoTarget);
  const wanted = teachScript && st.mode === "keyboard" && !store.get("roman", false) ? "script" : st.mode;
  const mode = script || (pk && pk !== "translate") ? "tiles" : pk ? "free" : wanted === "script" && !(nativeKbd && intoTarget) ? "keyboard" : wanted;
  const kbd = mode === "script" ? nativeKbd : rules.keyboard;
  let answer = []; // tile indices, in tiles mode
  let typed = "";
  let checked = false;

  const progress = h("div", { class: "progress" }, h("div", { style: `width:${(st.i / st.queue.length) * 100}%` }));
  const answerBox = h("div", { class: "answer" });
  const bank = h("div", { class: script ? "bank glyphs" : "bank" });
  const input = pk === "translate"
    ? h("textarea", { class: "native free", rows: 3, placeholder: "Your translation, in English", autocomplete: "off", spellcheck: "false" })
    : h("input", { class: "native", placeholder: "Type in English", autocomplete: "off", autocapitalize: "off", spellcheck: "false" });
  const pad = h("div", { class: "kb" });
  const area = h("div");
  const fb = h("div");
  const check = h("button", { class: "primary", disabled: true }, "Check");

  const response = () => (mode === "tiles" ? answer.map((k) => item.tiles[k]).join(" ")
    : !intoTarget ? input.value : mode === "script" ? toRoman(typed, kbd.to_roman) : typed);
  const refresh = () => { if (!checked) check.disabled = !response().trim(); };
  here.answer = () => response();

  function drawTiles() {
    const face = (t) => (pk === "cloze" || pk === "lemma" ? tgt(t) : script || !intoTarget ? t : tgt(t));
    const single = script || choice;
    answerBox.replaceChildren(...answer.map((k, n) => h("button", { class: "tile", onclick: () => { if (checked) return; answer.splice(n, 1); drawTiles(); } }, face(item.tiles[k]))));
    bank.replaceChildren(...item.tiles.map((t, k) => h("button", {
      class: "tile" + (answer.includes(k) ? " used" : ""),
      onclick: () => { if (checked || answer.includes(k)) return; if (single) answer = []; answer.push(k); drawTiles(); },
    }, face(t))));
    refresh();
  }
  function drawTyped() {
    answerBox.replaceChildren(h("div", { class: "typed" }, typed, h("span", { class: "caret" })),
      mode === "script" && typed.trim() ? h("div", { class: "roman" }, toRoman(typed, kbd.to_roman))
        : SCRIPT && typed.trim() ? h("div", { class: "roman" }, native(typed))
        : NATIVE && typed.trim() ? h("div", { class: "roman" }, romanise(typed)) : "");
    refresh();
  }
  function key(s) { if (checked) return; typed += s; drawTyped(); }
  function drawKeyboard() {
    if (kbd.picker) return drawPicker();
    const alts = kbd.long_press || {};
    pad.replaceChildren(
      ...kbd.rows.map((row) => h("div", { class: "row" }, row.split(" ").map((k) => keyButton(k, alts[k])))),
      h("div", { class: "row" },
        h("button", { class: "fn", onclick: () => { if (!checked) { typed = typed.replace(/\S*\s*$/, ""); drawTyped(); } } }, "⌫ word"),
        h("button", { class: "wide", onclick: () => key(" ") }, "space"),
        h("button", { class: "fn", onclick: () => { if (!checked) { typed = [...typed].slice(0, -1).join(""); drawTyped(); } } }, "⌫")));
  }
  // Picker keyboard (input.keyboard.picker), for scripts typed by sound: the learner
  // types romanisation without tones, and taps the word or character from a candidate
  // bar drawn from the language pack's romanise table (keys may be whole words).
  let spelled = "";
  function drawPicker() {
    const fold = (r) => r.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[\s'’-]/g, "").toLowerCase().replace(/v/g, "u");
    const table = Object.entries(rules.romanise || {});
    const want = fold(spelled);
    const cands = want ? table.filter(([, r]) => fold(r).startsWith(want))
      .sort((a, b) => (fold(a[1]) === want ? 0 : 1) - (fold(b[1]) === want ? 0 : 1) || fold(a[1]).length - fold(b[1]).length).slice(0, 12) : [];
    const pick = (w) => { if (checked) return; typed = typed ? typed + " " + w : w; spelled = ""; drawPicker(); drawTyped(); };
    const letter = (k) => { if (checked) return; spelled += k; drawPicker(); };
    pad.replaceChildren(
      h("div", { class: "candidates", "aria-live": "polite" }, spelled ? h("span", { class: "spelled" }, spelled) : null,
        cands.map(([w, r]) => h("button", { class: "cand", onclick: () => pick(w) }, h("span", { class: "nat" }, w), h("span", { class: "rom" }, r)))),
      ...kbd.rows.map((row) => h("div", { class: "row" }, row.split(" ").map((k) => h("button", { onclick: () => letter(k) }, k)))),
      h("div", { class: "row" },
        h("button", { class: "fn", onclick: () => { if (checked) return; if (spelled) spelled = ""; else typed = typed.replace(/\s*\S*$/, ""); drawPicker(); drawTyped(); } }, "⌫ word"),
        h("button", { class: "fn", onclick: () => { if (checked) return; if (spelled) spelled = spelled.slice(0, -1); else typed = typed.replace(/\s*\S$/, ""); drawPicker(); drawTyped(); } }, "⌫")));
  }
  function keyButton(k, alt) {
    // A combining sign (a vowel sign, virama) is shown on a dotted circle.
    const b = h("button", { class: alt ? "has-alt" : "" }, /^\p{M}/u.test(k) ? "\u25CC" + k : k);
    let timer = null, long = false;
    const start = () => { long = false; if (alt) timer = setTimeout(() => { long = true; popAlts(b, alt.split(" ")); }, 380); };
    const end = (e) => { clearTimeout(timer); if (!long) key(k); e.preventDefault(); };
    b.addEventListener("pointerdown", start);
    b.addEventListener("pointerup", end);
    b.addEventListener("pointerleave", () => clearTimeout(timer));
    b.addEventListener("contextmenu", (e) => e.preventDefault());
    return b;
  }
  function popAlts(anchor, list) {
    const r = anchor.getBoundingClientRect();
    const pop = h("div", { class: "alts", style: `left:${Math.max(8, r.left - 10)}px;top:${r.top - 62}px` },
      list.map((a) => h("button", { onclick: () => { key(a); pop.remove(); } }, /^\p{M}/u.test(a) ? "\u25CC" + a : a)));
    const away = (e) => { if (!pop.contains(e.target)) { pop.remove(); document.removeEventListener("pointerdown", away, true); } };
    document.addEventListener("pointerdown", away, true);
    document.body.append(pop);
  }
  function drawArea() {
    if (pk === "translate") { area.replaceChildren(input); input.oninput = refresh; refresh(); return; }
    if (script || pk) { area.replaceChildren(answerBox, bank); drawTiles(); return; }
    const canType = intoTarget ? !!rules.keyboard : true;
    const choices = teachScript ? ["tiles", "script", "keyboard"] : ["tiles", "keyboard", ...(intoTarget && nativeKbd ? ["script"] : [])];
    const modes = h("div", { class: "mode", role: "group", "aria-label": "Answer with" },
      choices.map((m) => h("button", {
        "aria-pressed": String(mode === m), disabled: m === "keyboard" && !canType,
        onclick: () => { if (checked) return; st.mode = m; store.set("mode", m); if (teachScript && m !== "tiles") store.set("roman", m === "keyboard"); exercise(st); },
      }, m === "tiles" ? "Word tiles" : m === "script" ? nativeKbd.name : intoTarget && rules.keyboard ? rules.keyboard.name : "Keyboard")));
    if (mode === "tiles" && item.tiles.length) {
      area.replaceChildren(modes, answerBox, bank); drawTiles();
    } else if (intoTarget && kbd) {
      area.replaceChildren(modes, answerBox, pad); drawKeyboard(); drawTyped();
    } else {
      area.replaceChildren(modes, input); input.oninput = refresh; refresh();
      setTimeout(() => input.focus(), 50);
    }
  }

  // A free translation has no reference to grade against (none is used): the learner
  // compares it with the word-by-word decoding and grades themselves.
  function selfGrade() {
    checked = true;
    input.readOnly = true;
    const mark = (ok) => {
      const first = !st.retried.has(item.id);
      if (first) { st.answered++; if (ok) st.right++; }
      srsRecord(st.cur.id, item, item.lesson, ok);
      if (!ok && first) { st.retried.add(item.id); st.queue.push(item); }
      next();
    };
    fb.replaceChildren(h("div", { class: "feedback" },
      h("div", { class: "h" }, "Word by word"),
      // One line per word: "form = gloss (every grammar the form can have)".
      h("ul", { class: "interlinear" }, item.answer.split("\n").map((line) => {
        const m = line.match(/^(.*?) = (.*?)(?: \((.*)\))?$/);
        return m ? h("li", {}, h("b", {}, tgt(m[1])), ` ${m[2]}`, m[3] ? h("span", { class: "gr" }, ` ${m[3]}`) : null) : h("li", {}, line);
      })),
      h("div", { class: "n" }, "Did your translation get every word's meaning and role?"),
      h("div", { class: "actions" },
        h("button", { class: "primary", onclick: () => mark(true) }, "Yes, I had it"),
        h("button", { class: "more", onclick: () => mark(false) }, "Not quite: show it again later"))));
    check.hidden = true;
  }
  check.onclick = async () => {
    if (checked) return next();
    if (pk === "translate") return selfGrade();
    checked = true;
    const g = await grade(item, response(), rules);
    const first = !st.retried.has(item.id);
    if (first) { st.answered++; if (g.correct) st.right++; }
    srsRecord(st.cur.id, item, item.lesson, g.correct);
    // A miss comes back once at the end of the session.
    if (!g.correct && first) { st.retried.add(item.id); st.queue.push(item); }
    // The grader compares folded forms (no diacritics); show the learner's own spelling.
    const typed = response().split(/\s+/).filter(Boolean);
    const said = (f) => typed.find((t) => normalise(t, rules) === f) || f;
    // Uninflected words carry no grammar label, so skip the empty brackets; a fixed-order
    // miss is one note about the whole sentence, not one per word.
    const why = (...xs) => { const t = xs.filter(Boolean).join(", "); return t ? ` (${t})` : ""; };
    const wrong = (g.words || []).filter((w) => !w.ok);
    const moved = wrong.filter((w) => w.note === "word order");
    const notes = wrong.filter((w) => w.note !== "word order").map((w) =>
      h("li", {}, w.note === "missing" ? `Missing: ${native(w.expected)}${why(w.grammar)}` : `${native(said(w.given))} → ${native(w.expected)}${why(w.note, w.grammar)}`));
    if (moved.length) notes.unshift(h("li", {}, `Word order: the words are right, but the order should be ${moved.map((w) => native(w.expected)).join(" ")}`));
    if (g.extra && g.extra.length) notes.push(h("li", {}, `Not needed: ${g.extra.map((f) => native(said(f))).join(", ")}`));
    const sound = script && item.direction !== "sound->glyph" && item.verification && item.verification.note;
    fb.replaceChildren(h("div", { class: `feedback ${g.correct ? "good" : "bad"}` },
      h("div", { class: "h" }, g.correct ? "Correct" : "Not quite"),
      g.correct ? null : h("div", { class: "a" }, intoTarget && !script ? tgt(g.answer) : g.answer),
      sound ? h("div", { class: "n" }, sound) : null,
      notes.length ? h("ul", {}, notes) : null));
    check.textContent = "Continue";
    check.disabled = false;
  };
  const next = () => {
    st.i++;
    if (st.i < st.queue.length) exercise(st); else finish(st);
  };

  const flagged = item.verification && item.verification.status === "flag";
  const origin = sentenceOrigin(item, script, st.lang);
  const word = pk && item.slots && item.slots.length === 1 ? item.slots[0] : null;
  const ask = pk ? PASSAGE_ASK[pk](word ? `“${native(word.form)}”` : "") : null;
  if (pk === "translate") check.textContent = "Compare";
  const promptLang = intoTarget || item.direction === "sound->glyph" ? "en" : st.lang.id;
  screen(
    h("div", { class: "top" }, h("button", { class: "back", onclick: back, "aria-label": "Leave" }, "✕"), progress, reportButton()),
    h("div", { class: "kind" }, pk ? ask : script ? SCRIPT_ASK[item.direction] : GRAMMAR_ASK[item.template] || `Translate into ${langName(target, st.lang)}`),
    pk ? h("p", { class: "prompt passage-q", lang: st.lang.id }, passageText(item.prompt)) :
    h("p", { class: "prompt" + (script && item.direction !== "sound->glyph" ? " glyph" : ""), lang: promptLang }, !script && !intoTarget ? tgt(item.prompt) : inline(item.prompt)),
    origin,
    pk === "cloze" && word ? h("p", { class: "hint" }, h("i", {}, tgt(stripNumber(word.headword))), ` “${word.english}”`) : null,
    st.review.has(item.id) && !st.retried.has(item.id) ? h("div", { class: "draft" }, "Review") : null,
    script ? null : h("div", { class: "draft" }, flagged ? "Draft exercise, flagged for a scholar's check" : "Draft exercise, not yet reviewed"),
    area,
    h("div", { class: "spacer" }),
    fb,
    check,
  );
  drawArea();
}

// Learners should know which sentences are real Pāli (or Sanskrit…) and which were made
// up to drill a lesson's grammar: real ones carry their reference (verification.citation,
// set by the engine on quotations of the text); template sentences are practice sentences.
// Single-word grammar drills and script items get no label.
function sentenceOrigin(item, script, lang) {
  if (script) return null;
  const v = item.verification || {};
  if (v.citation) {
    const name = (lang && lang.name) || "text";
    return h("div", { class: "origin real" },
      h("span", { class: "tag" }, `Real ${name}`), " · ",
      v.url ? h("a", { href: v.url, onclick: (e) => { e.preventDefault(); openLink(v.url); } }, v.citation) : v.citation);
  }
  if ((item.template || "").startsWith("grammar:") || (item.template || "").startsWith("passage:")) return null;
  return h("div", { class: "origin practice" },
    h("span", { class: "tag" }, "Practice sentence"), " · made up to drill this lesson's grammar, not a quotation");
}

function finish(st) {
  at("results", { item_id: undefined, context: {} });
  const pct = Math.round((st.right / Math.max(1, st.answered)) * 100);
  let unlockedNext = false;
  if (st.lesson) {
    const done = bestScores();
    const k = `${st.cur.id}/${st.lesson.number}`;
    unlockedNext = (done[k] || 0) < PASS && pct >= PASS;
    done[k] = Math.max(done[k] || 0, pct);
    store.set("done", done);
  }
  // The result replaces the session, so back goes straight to the path.
  swap(() => screen(
    topBar(false, st.lesson ? (st.lesson.kind === "script" ? "Script" : st.lesson.kind === "reading" ? `Reading unit ${st.lesson.number - UNIT}` : lessonName(st.lesson)) : "Review"),
    h("p", { class: "big" }, `${st.right} / ${st.answered}`),
    h("p", { class: "lead" }, unlockedNext ? "Passed: the next lesson is open." : pct >= PASS ? "Well done." : `Keep going: ${PASS}% opens the next lesson, and missed exercises come back in reviews.`),
    h("div", { class: "spacer" }),
    h("button", { class: "primary", onclick: () => swap(() => (st.lesson ? startLesson(st, st.lesson) : startReview(st))) }, "Practise again"),
    h("p", {}),
    h("button", { class: "more", onclick: back }, "Back to the path"),
  ));
}

home(showLanguages);

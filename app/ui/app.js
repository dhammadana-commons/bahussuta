// Stylus learner UI: language > target text > lesson > exercises.
// Lesson data comes from Colophon (Supabase REST, public read). Answers are graded by the
// Rust core through Tauri; in a plain browser (development) a small JS port stands in.
"use strict";

const CFG = window.STYLUS_CONFIG || {};
const app = document.getElementById("app");
const SESSION_LENGTH = 12;
const LANG_NAMES = { en: "English" };

// ------------------------------------------------------------------ data
const store = {
  get(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; } },
};

// Network first (with a timeout), falling back to the last copy saved on the device, so
// lessons already opened once work offline. Every successful answer refreshes the copy.
let offline = false;
async function api(path) {
  if (!CFG.url || !CFG.key) throw new Error("This build has no Colophon connection configured.");
  const key = "cache:" + path;
  try {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 8000);
    const r = await fetch(`${CFG.url}/rest/v1/${path}`, { headers: { apikey: CFG.key }, signal: ctl.signal });
    clearTimeout(t);
    if (!r.ok) throw new Error(`Colophon answered ${r.status}`);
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
function dueIds(cur, beforeLesson = Infinity) {
  const now = Date.now();
  return Object.entries(srsLoad(cur)).filter(([, r]) => r.due <= now && r.lesson < beforeLesson).sort((a, b) => a[1].due - b[1].due).map(([id]) => id);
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

// Browser-only stand-in for stylus-core::grade (same rules, kept deliberately small).
function normalise(s, rules) {
  let t = s.normalize("NFC").toLowerCase();
  for (const [a, b] of Object.entries((rules && rules.fold) || {})) t = t.split(a).join(b);
  return t.replace(/[^\p{L}\p{N}\p{M}'\-\s]/gu, " ").split(/\s+/).filter(Boolean).join(" ");
}
function gradeJs(item, response, rules) {
  if (!item.direction.startsWith("en->")) {
    const r = normalise(response, rules);
    const ok = [...item.accepted_answers, item.answer].some((a) => normalise(a, rules) === r);
    return { correct: ok, answer: item.answer, words: [], extra: [] };
  }
  const given = normalise(response, rules).split(" ").filter(Boolean);
  const taken = item.slots.map((s) => {
    const ok = [...s.accepted_forms, s.form].map((f) => normalise(f, rules));
    const p = given.findIndex((g) => ok.includes(g));
    return p >= 0 ? given.splice(p, 1)[0] : null;
  });
  const words = item.slots.map((s, i) => {
    const grammar = Object.values(s.features || {}).join(" ");
    if (taken[i]) return { expected: s.form, given: taken[i], ok: true, note: null, grammar };
    const stem = [...normalise(s.form, rules)].slice(0, 3).join("");
    const p = given.findIndex((g) => g.startsWith(stem));
    if (p >= 0) return { expected: s.form, given: given.splice(p, 1)[0], ok: false, note: "right word, wrong form", grammar };
    return { expected: s.form, given: null, ok: false, note: "missing", grammar };
  });
  return { correct: words.every((w) => w.ok) && given.length === 0, answer: item.answer, words, extra: given };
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
function screen(...kids) { app.replaceChildren(...kids.flat().filter((k) => k != null)); window.scrollTo(0, 0); }
function topBar(back, label) {
  return h("div", { class: "top" },
    back ? h("button", { class: "back", onclick: back }, "‹ Back") : null,
    h("span", { class: "badge" }, label || "Preview"));
}
function loading() { screen(h("p", { class: "loading" }, "Loading…")); }
function failed(e, retry) {
  screen(topBar(null), h("h1", {}, "Can't reach Colophon"), h("p", { class: "error" }, String(e.message || e)),
    h("button", { class: "primary", onclick: retry }, "Try again"));
}
// Icons are text (an emoji or a letter) or an SVG drawing from Colophon. SVG goes through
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

// ------------------------------------------------------------------ screens
async function showLanguages() {
  loading();
  let langs;
  try { langs = await api("languages?select=id,name,native_name,icon,input,texts(id)&order=sort"); }
  catch (e) { return failed(e, showLanguages); }
  const planned = [["Sanskrit", "स"], ["Ancient Egyptian", "𓂀"], ["Sumerian", "𒀭"]]
    .filter(([n]) => !langs.some((l) => l.name === n));
  screen(
    topBar(null),
    h("h1", {}, "What are you learning?"),
    h("p", { class: "lead" }, "Pick a language, then the text you want to read."),
    h("div", { class: "cards" },
      langs.map((l) => h("button", { class: "card", onclick: () => showTexts(l) },
        h("span", { class: "icon", "aria-hidden": "true" }, icon(l.icon, l.name[0])),
        h("span", {}, h("div", { class: "t" }, l.name), h("div", { class: "s" }, `${l.texts.length} text${l.texts.length === 1 ? "" : "s"}`)))),
      planned.map(([n, i]) => h("div", { class: "card soon" },
        h("span", { class: "icon", "aria-hidden": "true" }, i),
        h("span", {}, h("div", { class: "t" }, n), h("div", { class: "s" }, "Coming soon"))))),
  );
}

async function showTexts(lang) {
  loading();
  let texts;
  try { texts = await api(`texts?language_id=eq.${encodeURIComponent(lang.id)}&select=*,curricula(id,title,credit,lessons(number,topic))`); }
  catch (e) { return failed(e, () => showTexts(lang)); }
  screen(
    topBar(showLanguages, lang.name),
    h("h1", {}, "Which text?"),
    h("p", { class: "lead" }, "Lessons teach the words you'll meet most in this text, most frequent first."),
    h("div", { class: "cards" },
      texts.map((t) => h("button", { class: "card", onclick: () => showLessons(lang, t) },
        h("span", { class: "icon", "aria-hidden": "true" }, icon(t.icon, "📜")),
        h("span", {}, h("div", { class: "t" }, t.title), h("div", { class: "s" }, t.subtitle || ""))))),
  );
}

async function showLessons(lang, text) {
  const cur = text.curricula[0];
  if (!cur) return screen(topBar(() => showTexts(lang)), h("h1", {}, text.title), h("p", {}, "No lessons yet."));
  loading();
  let vocab, items;
  try {
    vocab = await api(`vocabulary?curriculum_id=eq.${encodeURIComponent(cur.id)}&select=lesson,headword,gloss,pos&order=lesson,frequency.desc`);
    // The whole curriculum at once: one request, and every lesson is then cached offline.
    items = await api(`items?curriculum_id=eq.${encodeURIComponent(cur.id)}&select=id,lesson,direction,prompt,answer,accepted_answers,tiles,slots,verification,status`);
  } catch (e) { return failed(e, () => showLessons(lang, text)); }
  const ctx = { lang, text, cur, items };
  const best = bestScores();
  const lessons = [...cur.lessons].sort((a, b) => a.number - b.number);
  const passed = (n) => (best[`${cur.id}/${n}`] || 0) >= PASS;
  const unlocked = (k) => k === 0 || passed(lessons[k - 1].number);
  const due = dueIds(cur.id).filter((id) => items.some((i) => i.id === id)).length;
  const seen = Object.keys(srsLoad(cur.id)).length;
  const sheet = h("div");

  function openSheet(l, k) {
    const words = vocab.filter((v) => v.lesson === l.number);
    const score = best[`${cur.id}/${l.number}`];
    sheet.replaceChildren(h("div", { class: "sheet" },
      h("div", { class: "t" }, `Lesson ${l.number}`),
      h("div", { class: "s" }, l.topic),
      unlocked(k)
        ? [h("div", { class: "words" }, words.map((w) => h("span", {}, h("b", {}, w.headword.replace(/ \d+$/, "")), ` ${w.gloss}`))),
           h("button", { class: "primary", onclick: () => startLesson(ctx, l) }, score != null ? `Practise (best ${score}%)` : "Start")]
        : h("p", { class: "s" }, `Locked. Score ${PASS}% in lesson ${lessons[k - 1].number} to open it.`)));
    sheet.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }

  const offsets = [0, 52, 72, 52, 0, -52, -72, -52];
  screen(
    topBar(() => showTexts(lang), offline ? "Offline copy" : text.title),
    h("h1", {}, cur.title),
    h("p", { class: "lead" }, cur.credit || ""),
    h("button", { class: "card review" + (due ? "" : " quiet"), disabled: !seen, onclick: () => startReview(ctx) },
      h("span", { class: "icon" }, "↻"),
      h("span", {}, h("div", { class: "t" }, "Review"),
        h("div", { class: "s" }, !seen ? "Exercises you've answered come back here" : due ? `${due} exercise${due === 1 ? "" : "s"} due` : "Nothing due: practise your weakest"))),
    h("div", { class: "path" },
      lessons.map((l, k) => {
        const state = passed(l.number) ? "done" : unlocked(k) ? "open" : "locked";
        return h("button", {
          class: `node ${state}`, style: `transform:translateX(${offsets[k % offsets.length]}px)`,
          "aria-label": `Lesson ${l.number}, ${state === "locked" ? "locked" : state === "done" ? "passed" : "open"}`,
          onclick: () => openSheet(l, k),
        }, state === "locked" ? "🔒" : state === "done" ? "✓" : String(l.number));
      })),
    sheet,
  );
  const current = lessons.findIndex((l, k) => unlocked(k) && !passed(l.number));
  if (current >= 0) openSheet(lessons[current], current);
}

// A lesson session: due reviews from earlier lessons first (up to a third), then this
// lesson's exercises, least-practised first, alternating directions.
function startLesson(ctx, lesson) {
  const srs = srsLoad(ctx.cur.id);
  const byId = new Map(ctx.items.map((i) => [i.id, i]));
  const reviews = dueIds(ctx.cur.id, lesson.number).map((id) => byId.get(id)).filter(Boolean).slice(0, Math.floor(SESSION_LENGTH / 3));
  const own = ctx.items.filter((i) => i.lesson === lesson.number);
  const rank = (i) => (srs[i.id] ? srs[i.id].reps * 10 + Math.random() : Math.random() - 10);
  const into = own.filter((i) => i.direction.startsWith("en->")).sort((a, b) => rank(b) - rank(a));
  const from = own.filter((i) => !i.direction.startsWith("en->")).sort((a, b) => rank(b) - rank(a));
  const fresh = [];
  while (fresh.length < SESSION_LENGTH - reviews.length && (into.length || from.length)) {
    if (from.length) fresh.push(from.pop());
    if (into.length && fresh.length < SESSION_LENGTH - reviews.length) fresh.push(into.pop());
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
  let ids = dueIds(ctx.cur.id);
  if (!ids.length) ids = Object.entries(srs).sort((a, b) => a[1].ease - b[1].ease || a[1].due - b[1].due).map(([id]) => id);
  const queue = ids.map((id) => byId.get(id)).filter(Boolean).slice(0, SESSION_LENGTH);
  if (!queue.length) return;
  run(ctx, { lesson: null, queue, review: new Set(queue.map((i) => i.id)) });
}

function run(ctx, session) {
  const st = { ...ctx, ...session, i: 0, right: 0, answered: 0, retried: new Set(), mode: store.get("mode", "tiles") };
  exercise(st);
}

function exercise(st) {
  const item = st.queue[st.i];
  const intoTarget = item.direction.startsWith("en->");
  const target = item.direction.split("->")[1];
  const rules = st.lang.input || {};
  const kbd = rules.keyboard;
  let answer = []; // tile indices, in tiles mode
  let typed = "";
  let checked = false;

  const progress = h("div", { class: "progress" }, h("div", { style: `width:${(st.i / st.queue.length) * 100}%` }));
  const answerBox = h("div", { class: "answer" });
  const bank = h("div", { class: "bank" });
  const input = h("input", { class: "native", placeholder: "Type in English", autocomplete: "off", autocapitalize: "off", spellcheck: "false" });
  const pad = h("div", { class: "kb" });
  const area = h("div");
  const fb = h("div");
  const check = h("button", { class: "primary", disabled: true }, "Check");

  const response = () => (st.mode === "tiles" ? answer.map((k) => item.tiles[k]).join(" ") : (intoTarget ? typed : input.value));
  const refresh = () => { if (!checked) check.disabled = !response().trim(); };

  function drawTiles() {
    answerBox.replaceChildren(...answer.map((k, n) => h("button", { class: "tile", onclick: () => { if (checked) return; answer.splice(n, 1); drawTiles(); } }, item.tiles[k])));
    bank.replaceChildren(...item.tiles.map((t, k) => h("button", {
      class: "tile" + (answer.includes(k) ? " used" : ""),
      onclick: () => { if (checked || answer.includes(k)) return; answer.push(k); drawTiles(); },
    }, t)));
    refresh();
  }
  function drawTyped() {
    answerBox.replaceChildren(h("div", { class: "typed" }, typed, h("span", { class: "caret" })));
    refresh();
  }
  function key(s) { if (checked) return; typed += s; drawTyped(); }
  function drawKeyboard() {
    const alts = kbd.long_press || {};
    pad.replaceChildren(
      ...kbd.rows.map((row) => h("div", { class: "row" }, row.split(" ").map((k) => keyButton(k, alts[k])))),
      h("div", { class: "row" },
        h("button", { class: "fn", onclick: () => { if (!checked) { typed = typed.replace(/\S*\s*$/, ""); drawTyped(); } } }, "⌫ word"),
        h("button", { class: "wide", onclick: () => key(" ") }, "space"),
        h("button", { class: "fn", onclick: () => { if (!checked) { typed = [...typed].slice(0, -1).join(""); drawTyped(); } } }, "⌫")));
  }
  function keyButton(k, alt) {
    const b = h("button", { class: alt ? "has-alt" : "" }, k);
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
      list.map((a) => h("button", { onclick: () => { key(a); pop.remove(); } }, a)));
    const away = (e) => { if (!pop.contains(e.target)) { pop.remove(); document.removeEventListener("pointerdown", away, true); } };
    document.addEventListener("pointerdown", away, true);
    document.body.append(pop);
  }
  function drawArea() {
    const canType = intoTarget ? !!kbd : true;
    const modes = h("div", { class: "mode", role: "group", "aria-label": "Answer with" },
      ["tiles", "keyboard"].map((m) => h("button", {
        "aria-pressed": String(st.mode === m), disabled: m === "keyboard" && !canType,
        onclick: () => { st.mode = m; store.set("mode", m); drawArea(); },
      }, m === "tiles" ? "Word tiles" : intoTarget ? (kbd ? kbd.name : "Keyboard") : "Keyboard")));
    if (st.mode === "tiles" && item.tiles.length) {
      area.replaceChildren(modes, answerBox, bank); drawTiles();
    } else if (intoTarget) {
      area.replaceChildren(modes, answerBox, pad); drawKeyboard(); drawTyped();
    } else {
      area.replaceChildren(modes, input); input.oninput = refresh; refresh();
      setTimeout(() => input.focus(), 50);
    }
  }

  check.onclick = async () => {
    if (checked) return next();
    checked = true;
    const g = await grade(item, response(), rules);
    const first = !st.retried.has(item.id);
    if (first) { st.answered++; if (g.correct) st.right++; }
    srsRecord(st.cur.id, item, item.lesson, g.correct);
    // A miss comes back once at the end of the session.
    if (!g.correct && first) { st.retried.add(item.id); st.queue.push(item); }
    const notes = (g.words || []).filter((w) => !w.ok).map((w) =>
      h("li", {}, w.note === "missing" ? `Missing: ${w.expected} (${w.grammar})` : `${w.given} → ${w.expected}: ${w.note} (${w.grammar})`));
    if (g.extra && g.extra.length) notes.push(h("li", {}, `Not needed: ${g.extra.join(", ")}`));
    fb.replaceChildren(h("div", { class: `feedback ${g.correct ? "good" : "bad"}` },
      h("div", { class: "h" }, g.correct ? "Correct" : "Not quite"),
      g.correct ? null : h("div", { class: "a" }, g.answer),
      notes.length ? h("ul", {}, notes) : null));
    check.textContent = "Continue";
    check.disabled = false;
  };
  const next = () => {
    st.i++;
    if (st.i < st.queue.length) exercise(st); else finish(st);
  };

  const flagged = item.verification && item.verification.status === "flag";
  screen(
    h("div", { class: "top" }, h("button", { class: "back", onclick: () => showLessons(st.lang, st.text) }, "✕"), progress),
    h("div", { class: "kind" }, `Translate into ${langName(target, st.lang)}`),
    h("p", { class: "prompt", lang: intoTarget ? "en" : st.lang.id }, item.prompt),
    st.review.has(item.id) && !st.retried.has(item.id) ? h("div", { class: "draft" }, "Review") : null,
    h("div", { class: "draft" }, flagged ? "Draft exercise, flagged for a scholar's check" : "Draft exercise, not yet reviewed"),
    area,
    h("div", { class: "spacer" }),
    fb,
    check,
  );
  drawArea();
}

function finish(st) {
  const pct = Math.round((st.right / Math.max(1, st.answered)) * 100);
  let unlockedNext = false;
  if (st.lesson) {
    const done = bestScores();
    const k = `${st.cur.id}/${st.lesson.number}`;
    unlockedNext = (done[k] || 0) < PASS && pct >= PASS;
    done[k] = Math.max(done[k] || 0, pct);
    store.set("done", done);
  }
  screen(
    topBar(null, st.lesson ? `Lesson ${st.lesson.number}` : "Review"),
    h("p", { class: "big" }, `${st.right} / ${st.answered}`),
    h("p", { class: "lead" }, unlockedNext ? "Passed: the next lesson is open." : pct >= PASS ? "Well done." : `Keep going: ${PASS}% opens the next lesson, and missed exercises come back in reviews.`),
    h("div", { class: "spacer" }),
    h("button", { class: "primary", onclick: () => (st.lesson ? startLesson(st, st.lesson) : startReview(st)) }, "Practise again"),
    h("p", {}),
    h("button", { class: "primary", style: "background:none;border:1px solid var(--line);color:var(--ink)", onclick: () => showLessons(st.lang, st.text) }, "Back to the path"),
  );
}

showLanguages();

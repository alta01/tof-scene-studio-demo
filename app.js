// Scene Studio mock-up. Plain JS, no build step. The scene document (docs/SPEC.md) is the only state that matters;
// everything on screen is drawn from it. Edits go through commit(), which keeps undo history and re-checks.
"use strict";

const $ = (s) => document.querySelector(s);
const el = (tag, attrs = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === "class") e.className = v; else if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
    else if (v !== undefined && v !== null) e.setAttribute(k, v);
  }
  for (const k of kids.flat()) if (k !== null && k !== undefined) e.append(k.nodeType ? k : String(k));
  return e;
};
// Static demo (GitHub Pages): no server, so GETs read pre-built JSON from api/ and checks are skipped.
const STATIC_DEMO = !/^(127\.0\.0\.1|localhost|\[::1\])$/.test(location.hostname);
async function api(path, body) {
  if (!STATIC_DEMO) {
    const r = await fetch("/api/" + path, body === undefined ? {} : { method: "POST", body: JSON.stringify(body) });
    return body === undefined && r.status === 404 ? null : r.json();
  }
  if (path === "check") return { errors: [], warnings: [], estimates: [], demo: true, readonly: body && body.readonly };
  if (body !== undefined) return { error: "not available in the demo site" };
  const r = await fetch("api/" + path.replace(/\//g, "_") + ".json", { cache: "no-cache" });
  return r.ok ? r.json() : null;
}
const SVG = "http://www.w3.org/2000/svg";
const svg = (tag, attrs = {}) => { const e = document.createElementNS(SVG, tag); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v); return e; };

const KINDS = {
  cut:      { label: "Camera cut",  track: "Camera", blank: () => ({ op: "cut", shot: Object.keys(S.scene.shots)[0] || "opening" }) },
  wait:     { label: "Wait",        track: null,     blank: () => ({ op: "wait", frames: 30 }) },
  fade:     { label: "Fade",        track: "Screen", blank: () => ({ op: "fade", dir: "out", time: 16 }) },
  flash:    { label: "Flash",       track: "Screen", blank: () => ({ op: "flash", time: 16 }) },
  place:    { label: "Place",       track: "who",    blank: () => ({ op: "place", who: S.scene.cast[0], x: 1200, z: -1800 }) },
  face:     { label: "Face",        track: "who",    blank: () => ({ op: "face", who: S.scene.cast[0], toward: S.scene.cast[1] }) },
  walk:     { label: "Walk",        track: "who",    blank: () => ({ op: "walk", who: S.scene.cast[0], x: 1300, z: -1800 }) },
  say:      { label: "Say",         track: "Text",   blank: () => ({ op: "say", who: S.scene.cast[0], text: "New line." }) },
  together: { label: "At the same time", track: "multi",  blank: () => ({ op: "together", steps: [
    { op: "walk", who: S.scene.cast[0], x: 1300, z: -1800 }, { op: "walk", who: S.scene.cast[1], x: 1500, z: -1600 }] }) },
  restore:  { label: "Restore",     track: "multi",  blank: () => ({ op: "restore", who: [...S.scene.cast] }) },
  call:     { label: "Game call",   track: "Game",   blank: null },   // recorded game scenes only: a native not read yet
  // Compiled scenes (tof-re tools/scene, from the user's own disc): read only for now, so none of these can be added.
  native:   { label: "Native call", track: "Game",   blank: null },
  script:   { label: "Script line", track: "Game",   blank: null },
  label:    { label: "Label",       track: "Game",   blank: null },
  start:    { label: "Start handler", track: "Game", blank: null },
};
const GAME_OPS = ["call", "native", "script", "label", "start"];      // game-only kinds: the Game row, dropped by copyScene
// A step on the Game row: a game-only kind, or an action on a handler entity (E6) that is not in a cast.
const isGameStep = (st) => GAME_OPS.includes(st.op) || (KINDS[st.op] && KINDS[st.op].track === "who" && !S.scene.cast.includes(st.who));
const ADDABLE = Object.keys(KINDS).filter((k) => KINDS[k].blank);
const WINDOW = 39;   // characters per message line (window cap 40 cells, minus the quote or indent)

const S = { scene: null, cat: null, maps: [], sel: 0, sub: null, undo: [], redo: [], check: null, playing: null,
  view: "stage", insp: "props", pick: null, runs: [], mockRuns: [], gameMode: "still", crashSeen: false,
  arm: null, armWalk: null, drag: null, viewport: null, sceneId: "demo", scenes: [], allMaps: null };
const readonly = () => !!(S.scene && S.scene.readonly);

// ---------- model helpers ----------
const clone = (o) => JSON.parse(JSON.stringify(o));
const castInfo = (name) => S.cat.cast[name] || { name, color: "#888" };
const shotOf = (name) => S.scene.shots[name] || (S.cat.shots[name] ? { game: true, ...S.cat.shots[name] } : null);
const cur = () => S.scene.steps[S.sel];
const editTarget = () => { const st = cur(); return st && st.op === "together" && S.sub !== null ? st.steps[S.sub] : st; };

function summary(st) {
  const n = (w) => castInfo(w).name;
  switch (st.op) {
    case "cut":
      if (st.shot === undefined && (st.look || st.eye)) return "Cut: " + [st.look ? "look " + st.look.join(", ") : null, st.eye ? "eye " + st.eye.join(", ") : null].filter(Boolean).join(" / ");
      return "Cut to " + st.shot;
    case "wait": return "Wait " + st.frames + "f";
    case "fade":
      if (st.mode !== undefined) return "Fade n70 mode " + st.mode + " (" + st.time + ")" + (st.wait ? " + wait" : "");
      return "Fade " + st.dir + (st.colour ? " " + (st.dir === "out" ? "to " : "from ") + st.colour : "") + (st.game ? "" : " (" + st.time + ")");
    case "flash": return "Flash (" + st.time + ")";
    case "place": return "Place " + n(st.who);
    case "face": return n(st.who) + " faces " + (st.toward ? n(st.toward) : st.angle);
    case "walk": return n(st.who) + " walks";
    case "say": return st.who ? n(st.who) + ": " + (st.text ? st.text.replace(/\|/g, " ") : "line " + st.line + " (game text not shown)")
      : "Line " + st.line + " (window " + st.window + ", game text not shown)";
    case "call": return st.text;
    case "native": return st.id + "(" + (st.args || []).join(", ") + ")" + (st.flags ? " " + st.flags : "");
    case "script": return st.src;
    case "label": return st.name + ":";
    case "start": return "Start " + st.track + " (" + st.via + ")";
    case "together": return "At the same time: " + st.steps.map(summary).join(" + ");
    case "restore": return "Restore " + st.who.map(n).join(", ");
  }
  return st.op;
}

// Poses and camera after step i (walks are shown at their end point).
function simulate(upto) {
  const pose = {};
  for (const c of S.scene.cast) { const s = castInfo(c).start || { x: 0, z: 0 }; pose[c] = { x: s.x, z: s.z, from: null, faces: null }; }
  let shot = "opening", screen = "normal";
  const apply = (st, isLast) => {
    if (st.op === "cut") shot = st.shot === undefined ? "inline cut" : st.shot;
    else if (st.op === "fade") screen = st.dir === "out" ? "black" : "normal";
    else if (st.op === "flash") screen = "black";
    else if (st.op === "place" && pose[st.who]) Object.assign(pose[st.who], { x: st.x, z: st.z, from: null });
    else if (st.op === "walk" && pose[st.who]) {
      const p = pose[st.who];
      Object.assign(p, { from: isLast ? { x: p.x, z: p.z } : null, x: st.x, z: st.z });
    } else if (st.op === "face" && pose[st.who]) pose[st.who].faces = st.toward || null;
    else if (st.op === "restore") {
      for (const w of st.who) {
        if (pose[w]) { const s = castInfo(w).start; Object.assign(pose[w], { x: s.x, z: s.z, from: null, faces: null }); }
      }
    } else if (st.op === "together") st.steps.forEach((s) => apply(s, isLast));
  };
  S.scene.steps.slice(0, upto + 1).forEach((st, i) => {
    for (const p of Object.values(pose)) p.from = null;
    apply(st, i === upto);
  });
  return { pose, shot, screen };
}

// Time view of the timeline: a ruler in frames (m:ss labels), one row per track, each step a clip as wide as it lasts;
// instant steps are diamonds, stacked with a count where several share a frame. A red playhead marks S.time.
function renderTimeTimeline(grid) {
  const tm = timing(), steps = S.scene.steps, rows = trackRows();
  const scroll = $("#tlScroll"), avail = Math.max(200, (scroll.clientWidth || 900) - 120);
  const fit = avail / Math.max(tm.total, 1);
  const ppf = fit * (S.tlZoom || 1), x = (f) => 90 + f * ppf;
  grid.className = "tlTime"; grid.style.gridTemplateColumns = ""; grid.style.width = (x(tm.total) + 40) + "px";
  const ruler = el("div", { class: "ruler" });
  const nice = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1200, 1800, 3600, 7200];
  const stepF = nice.find((n) => n * ppf >= 14) || 7200, major = nice.find((n) => n >= stepF * 5 && n * ppf >= 70) || stepF * 5;
  for (let f = 0; f <= tm.total; f += stepF) {
    const t = el("div", { class: "tick" + (f % major === 0 ? " major" : ""), style: "left:" + x(f) + "px" });
    if (f % major === 0) t.append(el("span", {}, clock(f)));
    ruler.append(t);
  }
  const toFrame = (ev) => (ev.clientX - ruler.getBoundingClientRect().left - 90) / ppf;
  ruler.addEventListener("pointerdown", (ev) => {
    try { ruler.setPointerCapture(ev.pointerId); } catch (e) { /* harness */ }
    setTime(toFrame(ev), tm);
    const mv = (e) => setTime(toFrame(e), tm);
    const upp = () => { ruler.removeEventListener("pointermove", mv); ruler.removeEventListener("pointerup", upp); };
    ruler.addEventListener("pointermove", mv); ruler.addEventListener("pointerup", upp);
  });
  grid.append(ruler);
  for (const r of rows) {
    const isCast = S.scene.cast.includes(r);
    const row = el("div", { class: "row" }, el("div", { class: "tlhead" }, isCast ? el("span", { class: "dot", style: "background:" + castInfo(r).color }) : null, isCast ? castInfo(r).name : r));
    const color = isCast ? castInfo(r).color : r === "Camera" ? "#7aa2f7" : r === "Screen" ? "#8b919b" : r === "Game" ? "#5d636d" : "#b48ead";
    const stacks = {};
    steps.forEach((st, i) => {
      if (!tracksOf(st).includes(r)) return;
      const sub = st.op === "together" ? st.steps.findIndex((s) => s.who === r) : -1;
      const label = sub >= 0 ? summary(st.steps[sub]) : summary(st);
      const w = tm.lens[i] * ppf, bad = sub >= 0 ? problemsFor(i, sub).length : problemsFor(i).length;
      const tip = label + "\n@" + clock(tm.starts[i]) + (tm.lens[i] ? ", " + (tm.lens[i] / FPS).toFixed(2) + " s (" + tm.lens[i] + " frames" + (tm.est[i] ? ", estimated" : "") + ")" : ", instant")
        + (st.game ? "\nvideo frame " + st.game.at + ", " + st.game.status + ", " + st.game.calls : "");
      const sel = i === S.sel;
      let node;
      if (w >= 8) {
        node = el("div", { class: "clip" + (sel ? " sel" : "") + (tm.est[i] ? " est" : "") + (st.game && st.game.status === "inferred" ? " inferred" : "") + (isGameStep(st) ? " call" : "") + (bad ? " bad" : ""),
          style: "left:" + x(tm.starts[i]) + "px;width:" + Math.max(8, w - 2) + "px;border-left:3px solid " + color, title: tip }, label);
      } else {
        const key = Math.round(x(tm.starts[i]) / 8);
        if (stacks[key]) { stacks[key].n++; stacks[key].b.textContent = "×" + stacks[key].n; stacks[key].node.title += "\n\n" + tip; if (sel) stacks[key].node.classList.add("sel"); return; }
        const b = el("b", {});
        node = el("div", { class: "mark" + (sel ? " sel" : ""), style: "left:" + (x(tm.starts[i]) - 6) + "px;background:" + color, title: tip }, b);
        stacks[key] = { n: 1, b, node };
      }
      node.addEventListener("click", () => select(i, sub >= 0 ? sub : null));
      stepMenuOn(node, i);
      row.append(node);
    });
    grid.append(row);
  }
  grid.append(el("div", { class: "playhead", style: "left:" + x(S.time) + "px" }));
  // Keep the playhead in view while playing or scrubbing.
  const px = x(S.time);
  if (px < scroll.scrollLeft + 90 || px > scroll.scrollLeft + scroll.clientWidth - 30) scroll.scrollLeft = Math.max(0, px - scroll.clientWidth / 2);
}
function renderClock() {
  const tm = timing();
  const f = Math.round(S.time);
  const rec = readonly() && traced();
  $("#stepInfo").textContent = clock(f) + " / " + clock(tm.total) + "  (frame " + f + " of " + tm.total + (rec ? ", video frame " + (tm.t0 + f) : "") + ")  step " + (S.sel + 1) + " of " + S.scene.steps.length;
  const sc = $("#scrub"); sc.max = tm.total; sc.value = f;
  $("#scrubTime").textContent = clock(f) + " / " + clock(tm.total);
  const pip = $("#pip"), fr = rec ? recordedFrame(tm.t0 + f) : null;
  pip.hidden = !(fr && V.layers.pip !== false && S.view === "stage");
  if (fr) { const src = "/frames/v" + fr + ".png"; if (pip.getAttribute("src") !== src) pip.src = src; }
  if (S.view === "game") renderGame();
}
// The nearest recorded frame at or before video frame v (the local --frames-dir), or null.
function recordedFrame(v) {
  const fs = S.frames || [];
  let lo = 0, hi = fs.length - 1, best = null;
  while (lo <= hi) { const m = (lo + hi) >> 1; if (fs[m] <= v) { best = fs[m]; lo = m + 1; } else hi = m - 1; }
  return best;
}

// ---------- time: when each step runs and what the scene looks like at frame t ----------
// Recorded scenes carry the real video frame of every step (60 per second). User scenes are estimated: wait/fade/flash
// from their frames, a walk from its distance and an assumed speed, a line from its pages and an assumed reading time
// (as if the player presses at once). The two assumptions live in the browser (Timing popover), not in the scene.
const FPS = 60;
const TIMING = Object.assign({ walk: 12, line: 60 }, JSON.parse(localStorage.getItem("sceneStudio.timing") || "{}"));
const traced = () => S.scene.steps.length > 0 && S.scene.steps.every((s) => s.game);     // every step has a video frame
const pages = (text) => Math.max(1, Math.ceil(((text || "").split("|").length) / 2));

function timing() {
  const steps = S.scene.steps;
  if (readonly() && traced()) {
    const t0 = steps[0].game.at;
    const starts = steps.map((s) => s.game.at - t0);
    const lens = steps.map((s, i) => (i + 1 < steps.length ? steps[i + 1].game.at - s.game.at : 30));
    return { starts, lens, est: steps.map(() => false), total: starts[starts.length - 1] + lens[lens.length - 1], t0 };
  }
  const pos = {};
  for (const c of S.scene.cast) { const s = castInfo(c).start; if (s) pos[c] = { x: s.x, z: s.z }; }
  const lenOf = (st) => {
    switch (st.op) {
      case "wait": return [st.frames || 0, false];
      case "fade": case "flash": return [st.time || 0, false];
      case "say": return [pages(st.text) * TIMING.line, true];
      case "walk": {
        const p = pos[st.who], d = p ? Math.hypot(st.x - p.x, st.z - p.z) : 0;
        pos[st.who] = { x: st.x, z: st.z };
        return [Math.max(1, Math.round(d / TIMING.walk)), true];
      }
      case "place": pos[st.who] = { x: st.x, z: st.z }; return [0, false];
      case "restore":
        for (const w of st.who) { const s = castInfo(w).start; if (s) pos[w] = { x: s.x, z: s.z }; }
        return [0, false];
      case "together": {
        const parts = st.steps.map(lenOf);
        return [Math.max(0, ...parts.map((p) => p[0])), parts.some((p) => p[1])];
      }
      default: return [0, false];
    }
  };
  const starts = [], lens = [], est = [];
  let t = 0;
  for (const st of steps) { const [len, e] = lenOf(st); starts.push(t); lens.push(len); est.push(e); t += len; }
  return { starts, lens, est, total: t, t0: 0 };
}
// Index of the step running at frame t: the last one that has started.
function stepAt(t, tm = timing()) {
  let i = 0;
  for (let j = 0; j < tm.starts.length; j++) if (tm.starts[j] <= t) i = j;
  return i;
}
// The scene at frame t: actors (part-way along walks), camera, screen fade level, the line on screen.
function poseAt(t, tm = timing()) {
  const pose = {};
  for (const c of S.scene.cast) { const s = castInfo(c).start; if (s) pose[c] = { x: s.x, z: s.z, faces: null }; }
  let shot = "opening", screen = { colour: "black", level: 0 }, line = null, move = null, cam = null;
  const at = (who) => (pose[who] = pose[who] || { x: 0, z: 0, faces: null });
  const apply = (st, f) => {               // f: fraction of the step done, 0..1
    if (st.op === "cut" && st.shot === undefined) { shot = "inline cut"; cam = { ...(cam || {}), ...(st.look ? { look: st.look } : {}), ...(st.eye ? { eye: st.eye } : {}) }; move = null; }
    else if (st.op === "cut") { shot = st.shot; cam = null; move = null; }
    else if (st.op === "call" && st.move) move = st.move;
    else if (st.op === "fade" && st.mode !== undefined) screen = { colour: "black", level: 0 };      // n70 mode not decoded: no veil
    else if (st.op === "fade") screen = { colour: st.colour || "black", level: st.dir === "out" ? f : 1 - f };
    else if (st.op === "flash") screen = { colour: f < .5 ? "white" : "black", level: 1 };
    else if (st.op === "place") Object.assign(at(st.who), { x: st.x, z: st.z });
    else if (st.op === "walk" && pose[st.who]) {
      const p = pose[st.who];
      if (f >= 1) Object.assign(p, { x: st.x, z: st.z });
      else Object.assign(p, { x: p.x + (st.x - p.x) * f, z: p.z + (st.z - p.z) * f, walking: { x: st.x, z: st.z } });
    } else if (st.op === "face" && pose[st.who]) pose[st.who].faces = st.toward || null;
    else if (st.op === "restore") for (const w of st.who) { const s = castInfo(w).start; if (s && pose[w]) Object.assign(pose[w], { x: s.x, z: s.z, faces: null }); }
    else if (st.op === "together") st.steps.forEach((s) => apply(s, f));
  };
  S.scene.steps.forEach((st, i) => {
    const s0 = tm.starts[i], len = tm.lens[i];
    if (s0 > t) return;
    const f = len > 0 ? Math.min(1, (t - s0) / len) : 1;
    if (st.op === "say") { if (t < s0 + len) line = st; else if (line === st) line = null; return; }
    apply(st, f);
  });
  return { pose, shot, screen, line, move, cam };
}
const clock = (f) => { const s = f / FPS, m = Math.floor(s / 60); return m + ":" + (s - m * 60).toFixed(1).padStart(4, "0"); };

// ---------- persistence, undo, check ----------
function commit(mutator) {
  if (readonly()) { toast("This scene was recorded from the game and is read only. Copy it to a new scene to edit."); return renderStage(); }
  S.undo.push(JSON.stringify(S.scene)); if (S.undo.length > 200) S.undo.shift();
  S.redo = [];
  mutator(S.scene);
  changed();
}
function changed() {
  if (S.time === undefined) S.time = 0;
  if (!readonly()) localStorage.setItem("sceneStudio.scene", JSON.stringify(S.scene));
  S.sel = Math.max(0, Math.min(S.sel, S.scene.steps.length - 1));
  render();
  renderClock();
  scheduleCheck();
}
function undo() { if (!S.undo.length) return; S.redo.push(JSON.stringify(S.scene)); S.scene = JSON.parse(S.undo.pop()); changed(); }
function redo() { if (!S.redo.length) return; S.undo.push(JSON.stringify(S.scene)); S.scene = JSON.parse(S.redo.pop()); changed(); }

let checkTimer = null;
function scheduleCheck() { clearTimeout(checkTimer); checkTimer = setTimeout(runCheck, 250); }
async function runCheck() {
  try {
    S.check = await api("check", S.scene);
  } catch (e) { S.check = { errors: [{ step: null, message: "server not reachable", fix: "start server.py" }], warnings: [] }; }
  renderStatus(); renderTimeline(); renderProps(); renderStage();
}
const problemsFor = (i, sub) => (S.check ? S.check.errors : []).filter((e) => e.step && e.step[0] === i && (sub === undefined || e.step[1] === sub));
const warningsFor = (i) => (S.check ? S.check.warnings : []).filter((w) => w.step && w.step[0] === i);

function toast(msg) { const t = $("#toast"); t.textContent = msg; t.hidden = false; clearTimeout(t._h); t._h = setTimeout(() => (t.hidden = true), 3500); }

// ---------- rendering ----------
function render() {
  $("#sceneTitle").value = S.scene.title;
  const hook = (S.cat.hooks || {})[S.scene.hook];
  $("#mapHook").textContent = "map " + S.scene.map + " - " + (readonly() ? "recorded game cutscene" : hook ? hook.label : S.scene.hook || "no hook yet");
  $("#roBanner").hidden = !readonly();
  let note = $("#roNote");                  // compiled scenes show only the entry handler for now
  if (!note) { note = el("span", { id: "roNote", class: "muted" }); $("#roBanner").insertBefore(note, $("#copyScene")); }
  $("#roBanner > span:first-child").textContent = S.scene.base ? "From your disc: read only." : "Recorded from the game: read only.";
  $("#copyScene").hidden = !!S.scene.base;   // a copy would keep only the entry handler of a compiled scene
  note.textContent = S.scene.tracks ? "Handler " + S.scene.entry + "; " + Object.keys(S.scene.tracks).length + " more handler tracks are not shown yet." : "";
  $("#nextPart").hidden = !S.scene.next;
  $("#sceneTitle").readOnly = readonly();
  renderLibrary(); renderStage(); renderTimeline(); renderProps(); renderScript(); renderStatus();
}

function renderStatus() {
  const st = $("#status"); st.textContent = "";
  if (!S.check) return st.append(el("span", { class: "muted" }, "checking..."));
  const n = S.check.errors.length, w = S.check.warnings.length;
  if (readonly()) {
    st.append(el("span", { class: "muted" }, "Recorded game scene (" + S.scene.steps.length + " steps)"));
  } else if (S.check.demo) {
    st.append(el("span", { class: "muted", title: "Checks and collider warnings run with the local server only" }, "Demo: checks off"));
  } else if (n) {
    const first = S.check.errors[0];
    st.append(el("span", { class: "err" }, n + " problem" + (n > 1 ? "s" : "") + ": " + first.message));
  } else {
    st.append(el("span", { class: "ok" }, "Ready to build"));
    if (w) st.append(el("span", { class: "warn" }, " - " + w + " warning" + (w > 1 ? "s" : "")));
  }
}

function renderLibrary() {
  const sl0 = $("#sceneList"); sl0.textContent = "";
  for (const sc of S.scenes) sl0.append(el("li", { class: sc.id === S.sceneId ? "on" : "", onclick: () => openScene(sc.id) },
    sc.readonly ? "Game: " + sc.title.replace(/^Game: /, "") : "My scene", el("span", { class: "sub" }, sc.readonly ? "recorded" : "editable")));
  const ml = $("#mapList"); ml.textContent = "";
  ml.append(el("li", { class: "on", onclick: openMapDialog, title: "Choose another map" }, el("span", {}, S.scene.map),
    el("span", { class: "sub" }, S.cat.stub ? "no catalogue yet" : S.cat.title)));
  const cl = $("#castList"); cl.textContent = "";
  for (const c of S.scene.cast) {
    const i = castInfo(c);
    cl.append(el("li", {}, el("span", { class: "dot", style: "background:" + i.color }), i.name,
      el("span", { class: "sub" }, i.verified ? "verified" : "unverified")));
  }
  // Shots: the scene's own cameras first, then the game's folded away. Each shows where it is used on the clock.
  // Hover: drawn ghosted on the stage. Click: with a camera cut selected, use it there; otherwise jump to its first use.
  const sl = $("#shotList"); sl.textContent = "";
  const tm = timing(), uses = {};
  S.scene.steps.forEach((st, i) => { if (st.op === "cut") (uses[st.shot] = uses[st.shot] || []).push(i); });
  const shotRow = (name) => {
    const editCut = cur() && cur().op === "cut" && !readonly();
    const u = uses[name] || [];
    return el("li", { class: cur() && cur().op === "cut" && cur().shot === name ? "on" : "",
      title: editCut ? "Use this shot in the selected camera cut" : u.length ? "Jump to where it is used" : "Not used in this scene",
      onmouseenter: () => { S.hoverShot = name; renderStage(); }, onmouseleave: () => { S.hoverShot = null; renderStage(); },
      onclick: () => {
        if (editCut) { if (cur().shot !== name) commit(() => { cur().shot = name; }); }
        else if (u.length) select(u[0]);
      } },
      name, el("span", { class: "uses" }, u.length ? u.slice(0, 3).map((i) => clock(tm.starts[i])).join(", ") + (u.length > 3 ? " +" + (u.length - 3) : "") : "unused"));
  };
  for (const name of Object.keys(S.scene.shots)) sl.append(shotRow(name));
  const game = Object.keys(S.cat.shots || {});
  if (game.length) {
    const box = el("details", { open: readonly() || !Object.keys(S.scene.shots).length ? "" : null },
      el("summary", {}, "Game cameras (" + game.length + ")"));
    const inner = el("ul", { class: "list" });
    for (const name of game) inner.append(shotRow(name));
    box.append(inner);
    sl.append(el("li", { style: "display:block;padding:0" }, box));
  }
  castPlaceButtons();
}

// ---------- stage: isometric or top-down view of world (x, z), rotatable, with drag and drop ----------
const V = { rot: 0, iso: true, zoom: 1, pan: [0, 0], layers: { map: true, grid: true, colliders: true, paths: true, camera: true, snap: true } };

function bounds() {
  const b = S.cat.bounds; let [x0, x1] = b.x, [z0, z1] = b.z;
  const grow = (x, z) => { x0 = Math.min(x0, x - 100); x1 = Math.max(x1, x + 100); z0 = Math.min(z0, z - 100); z1 = Math.max(z1, z + 100); };
  for (const st of S.scene.steps) for (const s of st.op === "together" ? st.steps : [st]) if ("x" in s) grow(s.x, s.z);
  for (const sh of Object.values(S.scene.shots)) { grow(sh.eye[0], sh.eye[2]); grow(sh.look[0], sh.look[2]); }
  return { x0, x1, z0, z1 };
}

// World (x, z) -> screen is an affine map; height (y, negative up) lifts a point on screen in iso view.
function makeView(W, H) {
  const r = V.rot * Math.PI / 180, c = Math.cos(r), s = Math.sin(r);
  const lin = (x, z) => {                       // u = x, v = -z (north up), rotate, then project
    const u = x * c + z * s, v = x * s - z * c;
    return V.iso ? [(u - v) * Math.SQRT1_2, (u + v) * Math.SQRT1_2 / 2] : [u, v];
  };
  const b = bounds();
  const pts = [[b.x0, b.z0], [b.x1, b.z0], [b.x0, b.z1], [b.x1, b.z1]].map(([x, z]) => lin(x, z));
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  const pad = 40, k = Math.min((W - 2 * pad) / (Math.max(...xs) - Math.min(...xs)), (H - 2 * pad) / (Math.max(...ys) - Math.min(...ys))) * V.zoom;
  const tx = W / 2 - k * (Math.max(...xs) + Math.min(...xs)) / 2 + V.pan[0], ty = H / 2 - k * (Math.max(...ys) + Math.min(...ys)) / 2 + V.pan[1];
  const [a, bb] = lin(1, 0), [cc, d] = lin(0, 1);
  const M = [k * a, k * bb, k * cc, k * d, tx, ty];          // svg matrix(a b c d e f) for (x, z)
  const lift = V.iso ? k * 0.55 : 0;
  const P = (x, z, y = 0) => [M[0] * x + M[2] * z + M[4], M[1] * x + M[3] * z + M[5] + y * lift];
  const det = M[0] * M[3] - M[1] * M[2];
  const unP = (sx, sy) => { const X = sx - M[4], Y = sy - M[5]; return [(M[3] * X - M[2] * Y) / det, (-M[1] * X + M[0] * Y) / det]; };
  return { M, P, unP, k, b };
}

function snapPt(x, z) {
  if (!V.layers.snap) return [Math.round(x), Math.round(z)];
  return [Math.round(x / 50) * 50, Math.round(z / 50) * 50];
}

function renderStage() {
  const g = $("#stage"); if (!g || S.view !== "stage") return;
  g.textContent = "";
  const W = g.clientWidth || 800, H = g.clientHeight || 500;
  g.setAttribute("viewBox", "0 0 " + W + " " + H);
  const view = makeView(W, H); S.viewport = view;
  const { M, P, b } = view;
  const geo = S.cat.geometry || {};
  const world = svg("g", { transform: "matrix(" + M.join(" ") + ")" });
  g.append(world);
  const ns = { "vector-effect": "non-scaling-stroke" };
  const poly = (pts, attrs) => svg("polygon", { points: pts.map((p) => p.join(",")).join(" "), ...ns, ...attrs });

  if (V.layers.map) {
    if (geo.underlay) {
      // A top-down capture: an image covering the world rectangle, z up the picture (flip it into z-down user space).
      const u = geo.underlay;
      const im = svg("image", { href: u.href, x: u.x0, y: -u.z1, width: u.x1 - u.x0, height: u.z1 - u.z0, transform: "scale(1,-1)", preserveAspectRatio: "none" });
      world.append(im);
    } else if (geo.floor) world.append(poly(geo.floor, { fill: "#20242b", stroke: "#3a404a", "stroke-width": 1 }));
  }
  // Grid: labels every `major` units (about ten across the map), lines every major / 5.
  const span = Math.max(b.x1 - b.x0, b.z1 - b.z0);
  const major = [500, 1000, 2000, 5000, 10000].find((m) => span / m <= 12) || 10000, minor = major / 5;
  if (V.layers.grid) {
    for (let x = Math.ceil(b.x0 / minor) * minor; x <= b.x1; x += minor) world.append(svg("line", { x1: x, y1: b.z0, x2: x, y2: b.z1, stroke: x % major ? "#262a31" : "#353b45", ...ns }));
    for (let z = Math.ceil(b.z0 / minor) * minor; z <= b.z1; z += minor) world.append(svg("line", { x1: b.x0, y1: z, x2: b.x1, y2: z, stroke: z % major ? "#262a31" : "#353b45", ...ns }));
  }
  // Labels and everything upright are drawn in screen space so text never skews.
  const label = (x, y, text, attrs = {}) => { const t = svg("text", { x, y, fill: "#d7dae0", "font-size": 12, ...attrs }); t.textContent = text; g.append(t); return t; };
  if (V.layers.grid) {
    for (let x = Math.ceil(b.x0 / major) * major; x <= b.x1; x += major) { const [sx, sy] = P(x, b.z0); label(sx, sy + 14, "x " + x, { fill: "#5d636d", "font-size": 10, "text-anchor": "middle" }); }
    for (let z = Math.ceil(b.z0 / major) * major; z <= b.z1; z += major) { const [sx, sy] = P(b.x0, z); label(sx - 4, sy, "z " + z, { fill: "#5d636d", "font-size": 10, "text-anchor": "end" }); }
  }
  // Colliders: footprint plus raised outline in iso, so their height reads.
  const hitBy = new Set((S.check ? S.check.warnings : []).filter((w) => w.collider).map((w) => w.collider));
  if (V.layers.colliders) for (const c of geo.colliders || []) {
    const hot = hitBy.has(c.name);
    const base = c.poly.map(([x, z]) => P(x, z)), top = c.poly.map(([x, z]) => P(x, z, -(c.height || 0)));
    const col = hot ? "#e5534b" : "#c6773a";
    if (V.iso) for (let i = 0; i < base.length; i++) {
      const j = (i + 1) % base.length;
      g.append(svg("polygon", { points: [base[i], base[j], top[j], top[i]].map((p) => p.join(",")).join(" "), fill: col, "fill-opacity": .12, stroke: col, "stroke-opacity": .5 }));
    }
    g.append(svg("polygon", { points: (V.iso ? top : base).map((p) => p.join(",")).join(" "), fill: col, "fill-opacity": hot ? .45 : .25, stroke: col }));
    const cx = top.reduce((s, p) => s + p[0], 0) / top.length, cy = Math.min(...top.map((p) => p[1]));
    label(cx, cy - 4, c.name, { fill: col, "font-size": 10, "text-anchor": "middle" });
  }

  // The scene at the playhead; the selected step's walk paths come from the step view (start -> target).
  const sim = poseAt(S.time), selSim = simulate(S.sel);
  for (const [n, p] of Object.entries(sim.pose)) {
    const q = selSim.pose[n];
    if (q && q.from) { p.from = q.from; p.target = { x: q.x, z: q.z }; }
  }
  const dragging = S.drag && S.drag.moved ? S.drag : null;
  // Paths of the selected step (walks), red when they run into a collider.
  const badWho = new Set((S.check ? S.check.warnings : []).filter((w) => w.collider && w.step && w.step[0] === S.sel).map((w) => w.who));
  if (V.layers.paths) for (const [name, p] of Object.entries(sim.pose)) if (p.from) {
    const info = castInfo(name), [fx, fy] = P(p.from.x, p.from.z);
    const end = dragging && dragging.kind === "actor" && dragging.who === name ? dragging : (p.target || p);
    const [x, y] = P(end.x, end.z);
    g.append(svg("line", { x1: fx, y1: fy, x2: x, y2: y, stroke: badWho.has(name) ? "#e5534b" : info.color, "stroke-width": 2.5, "stroke-dasharray": "7 5" }));
    g.append(svg("circle", { cx: fx, cy: fy, r: 4, fill: "none", stroke: info.color }));
  }
  // Camera: eye raised to its height with a stem, line to the look-at point. A recorded camera move shows its target.
  const base = sim.cam ? (sim.cam.eye && sim.cam.look ? { game: true, ...sim.cam } : null) : shotOf(sim.shot);
  const sh = base && sim.move ? { ...base, eye: sim.move.eye || base.eye, look: sim.move.look || base.look } : base;
  if (V.layers.camera && S.hoverShot && S.hoverShot !== sim.shot) {     // a shot hovered in the library, ghosted
    const gs = shotOf(S.hoverShot);
    if (gs && gs.eye) {
      const [ex, ey] = P(gs.eye[0], gs.eye[2], gs.eye[1]), [lx, ly] = P(gs.look[0], gs.look[2], gs.look[1]);
      g.append(svg("line", { x1: ex, y1: ey, x2: lx, y2: ly, stroke: "#7aa2f7", "stroke-opacity": .5, "stroke-dasharray": "2 3" }),
        svg("circle", { cx: ex, cy: ey, r: 8, fill: "none", stroke: "#7aa2f7", "stroke-opacity": .7 }));
      label(ex + 10, ey - 8, S.hoverShot, { fill: "#7aa2f7", "fill-opacity": .7, "font-size": 11 });
    }
  }
  if (V.layers.camera) {
    if (sh && sh.eye) {
      const eye = dragging && dragging.kind === "eye" ? [dragging.x, sh.eye[1], dragging.z] : sh.eye;
      const look = dragging && dragging.kind === "look" ? [dragging.x, sh.look[1], dragging.z] : sh.look;
      const [eg, egy] = P(eye[0], eye[2]), [ex, ey] = P(eye[0], eye[2], eye[1]);
      const [lx, ly] = P(look[0], look[2], look[1]), [lg, lgy] = P(look[0], look[2]);
      g.append(svg("line", { x1: eg, y1: egy, x2: ex, y2: ey, stroke: "#7aa2f7", "stroke-opacity": .5 }));
      g.append(svg("line", { x1: lg, y1: lgy, x2: lx, y2: ly, stroke: "#7aa2f7", "stroke-opacity": .3 }));
      g.append(svg("line", { x1: ex, y1: ey, x2: lx, y2: ly, stroke: "#7aa2f7", "stroke-width": 1.5, "stroke-dasharray": "2 3" }));
      const editable = !!S.scene.shots[sim.shot] && !readonly();
      // A camera glyph at the eye, its lens turned toward the look-at point on screen.
      const deg = Math.atan2(ly - ey, lx - ex) * 180 / Math.PI;
      const eyeEl = svg("g", { transform: "translate(" + ex + " " + ey + ") rotate(" + deg + ")", class: editable ? "drag" : "" });
      eyeEl.append(svg("rect", { x: -12, y: -8, width: 17, height: 16, rx: 3, fill: "#7aa2f7", stroke: "#0d1117", "stroke-width": 1.5 }),
        svg("polygon", { points: "5,-4 13,-9 13,9 5,4", fill: "#7aa2f7", stroke: "#0d1117", "stroke-width": 1.5 }),
        svg("circle", { cx: -4, cy: 0, r: 3.5, fill: "#0d1117" }));
      const lookEl = svg("circle", { cx: lx, cy: ly, r: 6, fill: "#15171b", stroke: "#7aa2f7", "stroke-width": 2, class: editable ? "drag" : "" });
      if (editable) { eyeEl.dataset.drag = "eye"; lookEl.dataset.drag = "look"; }
      g.append(eyeEl, lookEl);
      label(ex + 14, ey - 12, "camera: " + sim.shot + (sh.game ? " (game)" : "") + (sim.move ? " moving" : ""), { fill: "#7aa2f7", "font-size": 11 });
    } else label(12, H - 12, "camera: " + sim.shot + " (game shot; position unknown)", { fill: "#7aa2f7", "font-size": 11 });
  }
  // Actors, sorted back to front by screen y, as upright markers with a ground shadow.
  const actors = Object.entries(sim.pose).map(([name, p]) => {
    const at = dragging && dragging.kind === "actor" && dragging.who === name ? dragging : p;
    return [name, at, P(at.x, at.z)];
  }).sort((a, b2) => a[2][1] - b2[2][1]);
  for (const [name, p, [x, y]] of actors) {
    const info = castInfo(name);
    if (p.faces && sim.pose[p.faces]) {
      const [tx, ty] = P(sim.pose[p.faces].x, sim.pose[p.faces].z), d = Math.hypot(tx - x, ty - y) || 1;
      g.append(svg("line", { x1: x, y1: y, x2: x + (tx - x) / d * 24, y2: y + (ty - y) / d * 24, stroke: info.color, "stroke-width": 3 }));
    }
    g.append(svg("ellipse", { cx: x, cy: y, rx: 11, ry: V.iso ? 5.5 : 11, fill: "#000", "fill-opacity": .45 }));
    const body = svg("g", { class: "drag" }); body.dataset.drag = "actor:" + name;
    const h = V.iso ? 26 : 0;
    if (h) body.append(svg("rect", { x: x - 5, y: y - h, width: 10, height: h, rx: 5, fill: info.color, "fill-opacity": .85 }));
    body.append(svg("circle", { cx: x, cy: y - h, r: 9, fill: info.color, stroke: "#0d1117", "stroke-width": 2 }));
    g.append(body);
    label(x + 13, y - h + 4, info.name);
  }
  // Screen fade: a veil over the stage at the fade level, and a note.
  if (sim.screen.level > 0.01) {
    g.append(svg("rect", { x: 0, y: 0, width: W, height: H, fill: sim.screen.colour === "white" ? "#fff" : "#000", "fill-opacity": (sim.screen.level * 0.55).toFixed(2), "pointer-events": "none" }));
    label(W - 12, 20, "screen: " + sim.screen.colour + " " + Math.round(sim.screen.level * 100) + "%", { fill: "#d7dae0", "font-size": 11, "text-anchor": "end" });
  }
  // The line on screen at the playhead, as a message box.
  if (sim.line) {
    const who = sim.line.who ? castInfo(sim.line.who).name : null;
    const text = sim.line.text ? sim.line.text.split("|") : ["line " + sim.line.line + " (game text not shown)"];
    const bw = Math.min(W - 40, 420), bh = 22 + 16 * (text.length + (who ? 1 : 0)), bx = (W - bw) / 2, by = H - bh - 54;
    g.append(svg("rect", { x: bx, y: by, width: bw, height: bh, rx: 6, fill: "#1b2a4a", "fill-opacity": .92, stroke: "#7aa2f7", "pointer-events": "none" }));
    let ty = by + 22;
    if (who) { label(bx + 14, ty, who, { fill: sim.line.who ? castInfo(sim.line.who).color : "#d7dae0", "font-weight": 600, "font-size": 13 }); ty += 16; }
    text.forEach((l, k) => { label(bx + 14, ty, (who && sim.line.text ? (k ? " " : "“") : "") + l, { "font-size": 13 }); ty += 16; });
  }
  // compass
  const [n0x, n0y] = P(b.x0, b.z0), [n1x, n1y] = P(b.x0, b.z0 + 300), dl = Math.hypot(n1x - n0x, n1y - n0y) || 1;
  const cxp = W - 34, cyp = H - 34;
  g.append(svg("circle", { cx: cxp, cy: cyp, r: 18, fill: "#1d2026", stroke: "#2e333b" }));
  g.append(svg("line", { x1: cxp, y1: cyp, x2: cxp + (n1x - n0x) / dl * 14, y2: cyp + (n1y - n0y) / dl * 14, stroke: "#d7dae0", "stroke-width": 2 }));
  label(cxp + (n1x - n0x) / dl * 24, cyp + (n1y - n0y) / dl * 24 + 4, "+z", { "font-size": 10, "text-anchor": "middle", fill: "#8b919b" });

  $("#mockTag").hidden = !(geo.mock);
  const tgt = editTarget();
  $("#stageHint").textContent = S.arm ? "Tap the stage to place " + castInfo(S.arm).name
    : tgt && ("x" in tgt) ? "Drag " + castInfo(tgt.who).name + " or tap the stage to set the point"
    : S.armWalk ? "Tap the stage where " + castInfo(S.armWalk).name + " should walk"
    : readonly() ? "Recorded game scene: step through it, or copy it to edit"
    : tgt && tgt.op === "cut" && S.scene.shots[tgt.shot] ? "Drag the camera or its look-at point" : "Drag an actor to add a walk; right-click for more";
}

// Pointer handling. One pointer: drag a marker, pan the background, tap to set a point; long-press (touch) opens the
// context menu. Right-button or Shift drag: orbit. Two pointers (touch): pinch to zoom, twist to rotate. Wheel: zoom
// toward the cursor.
function stagePointer() {
  const g = $("#stage");
  const toLocal = (ev) => { const r = g.getBoundingClientRect(), vb = g.viewBox.baseVal;
    return [(ev.clientX - r.left) * vb.width / r.width, (ev.clientY - r.top) * vb.height / r.height]; };
  const pts = new Map();               // pointerId -> [x, y] in stage units
  let pinch = null, longPress = null, swallowMenu = false;
  const cancelLong = () => { clearTimeout(longPress); longPress = null; };
  const twoFinger = () => {
    const [a, b] = [...pts.values()];
    return { d: Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, ang: Math.atan2(b[1] - a[1], b[0] - a[0]), mid: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] };
  };
  g.addEventListener("pointerdown", (ev) => {
    hideMenu();
    const p = toLocal(ev); pts.set(ev.pointerId, p);
    try { g.setPointerCapture(ev.pointerId); } catch (e) { /* synthetic events in the dev harness */ }
    if (pts.size === 2) {               // second finger: drop any single-pointer gesture, start pinch/twist
      cancelLong(); S.drag = null; g.classList.remove("panning");
      const t = twoFinger(); pinch = { ...t, zoom: V.zoom, rot: V.rot, pan: [...V.pan] };
      return;
    }
    if (pts.size > 2) return;
    const hit = ev.target.closest("[data-drag]");
    const orbit = ev.button === 2 || ev.shiftKey;
    S.drag = { kind: null, start: p, pan0: [...V.pan], rot0: V.rot, moved: false, orbit, target: hit ? hit.dataset.drag : null };
    if (hit && !orbit) { const d = hit.dataset.drag; S.drag.kind = d.startsWith("actor:") ? "actor" : d; S.drag.who = d.startsWith("actor:") ? d.slice(6) : null; }
    if (ev.pointerType === "touch") longPress = setTimeout(() => {
      const d = S.drag; if (!d || d.moved) return;
      S.drag = null; swallowMenu = true; openStageMenu(ev.clientX, ev.clientY, d.start, d.who);
    }, 500);
  });
  g.addEventListener("pointermove", (ev) => {
    if (!pts.has(ev.pointerId)) return;
    const p = toLocal(ev); pts.set(ev.pointerId, p);
    if (pinch && pts.size === 2) {
      const t = twoFinger(), f = t.d / pinch.d;
      V.zoom = Math.max(.3, Math.min(8, pinch.zoom * f));
      V.rot = pinch.rot - (t.ang - pinch.ang) * 180 / Math.PI;
      V.pan = [pinch.pan[0] + t.mid[0] - pinch.mid[0], pinch.pan[1] + t.mid[1] - pinch.mid[1]];
      return renderStage();
    }
    if (!S.drag) return;
    if (!S.drag.moved && Math.hypot(p[0] - S.drag.start[0], p[1] - S.drag.start[1]) < 6) return;
    S.drag.moved = true; cancelLong();
    if (S.drag.orbit) { V.rot = S.drag.rot0 + (p[0] - S.drag.start[0]) * 0.4; g.classList.add("panning"); }
    else if (!S.drag.kind) { V.pan = [S.drag.pan0[0] + p[0] - S.drag.start[0], S.drag.pan0[1] + p[1] - S.drag.start[1]]; g.classList.add("panning"); }
    else { const [x, z] = snapPt(...S.viewport.unP(...p)); S.drag.x = x; S.drag.z = z; }
    renderStage();
  });
  const up = (ev) => {
    pts.delete(ev.pointerId); cancelLong();
    if (pinch) { if (pts.size < 2) pinch = null; S.drag = null; return; }
    const d = S.drag; S.drag = null; g.classList.remove("panning");
    if (!d || ev.type === "pointercancel") return renderStage();
    if (d.orbit) { if (d.moved) swallowMenu = true; return renderStage(); }
    const [x, z] = snapPt(...S.viewport.unP(...toLocal(ev)));
    if (!d.moved) { if (!d.kind) tapAt(x, z); return renderStage(); }
    if (d.kind === "actor") dropActor(d.who, d.x, d.z);
    else if (d.kind === "eye" || d.kind === "look") {
      const name = simulate(S.sel).shot;
      commit((sc) => { const q = sc.shots[name][d.kind]; q[0] = d.x; q[2] = d.z; });
    } else renderStage();
  };
  g.addEventListener("pointerup", up);
  g.addEventListener("pointercancel", up);
  g.addEventListener("contextmenu", (ev) => {
    ev.preventDefault();
    if (swallowMenu) { swallowMenu = false; return; }
    const hit = ev.target.closest('[data-drag^="actor:"]');
    openStageMenu(ev.clientX, ev.clientY, toLocal(ev), hit ? hit.dataset.drag.slice(6) : null);
  });
  g.addEventListener("wheel", (ev) => { ev.preventDefault(); zoomAt(ev.deltaY < 0 ? 1.15 : 1 / 1.15, toLocal(ev)); }, { passive: false });
  // Drag a cast member from the library onto the stage: adds a Place step there.
  g.addEventListener("dragover", (ev) => ev.preventDefault());
  g.addEventListener("drop", (ev) => {
    ev.preventDefault(); const who = ev.dataTransfer.getData("text/actor"); if (!who) return;
    const [x, z] = snapPt(...S.viewport.unP(...toLocal(ev))); insertPlace(who, x, z);
  });
}
// Zoom by factor f keeping the stage point p (stage units) still; with no point, the centre stays.
function zoomAt(f, p) {
  const g = $("#stage"), W = g.clientWidth || 800, H = g.clientHeight || 500;
  const z = Math.max(.3, Math.min(8, V.zoom * f)); f = z / V.zoom; V.zoom = z;
  const [sx, sy] = p || [W / 2, H / 2];
  V.pan = [sx - W / 2 - f * (sx - W / 2 - V.pan[0]), sy - H / 2 - f * (sy - H / 2 - V.pan[1])];
  renderStage();
}
// Smooth turns: each call adds to the target angle and restarts a 220 ms ease-out from the current angle, so a held
// key keeps turning. Timed by the clock, stepped by a 16 ms timer (requestAnimationFrame stalls in the headless checks).
let rotAnim = null;
function turn(deg) {
  const from = V.rot, to = (rotAnim ? V.rotTarget : V.rot) + deg, t0 = performance.now();
  V.rotTarget = to;
  clearInterval(rotAnim);
  rotAnim = setInterval(() => {
    const u = Math.min(1, (performance.now() - t0) / 220);
    V.rot = from + (to - from) * (1 - Math.pow(1 - u, 3));
    if (u >= 1) { clearInterval(rotAnim); rotAnim = null; }
    renderStage();
  }, 16);
}
function tapAt(x, z) {
  if (S.arm) { const who = S.arm; S.arm = null; $("#stage").classList.remove("arming"); return insertPlace(who, x, z); }
  if (S.armWalk) { const who = S.armWalk; S.armWalk = null; $("#stage").classList.remove("arming"); return addWalk(who, x, z); }
  const t = editTarget(); if (!t || readonly()) return;
  if ("x" in t) commit(() => { t.x = x; t.z = z; });
}
function dropActor(who, x, z) {
  const t = editTarget();
  if (t && (t.op === "walk" || t.op === "place") && t.who === who) return commit(() => { t.x = x; t.z = z; });
  addWalk(who, x, z);
}
function insertPlace(who, x, z) {
  if (!S.scene.cast.includes(who)) return toast(castInfo(who).name + " is not in this scene's cast.");
  commit((sc) => sc.steps.splice(S.sel + 1, 0, { op: "place", who, x, z }));
  select(S.sel + 1); toast("Added step " + (S.sel + 1) + ": place " + castInfo(who).name + ".");
}

function trackRows() { return ["Camera", "Screen", "Text", ...S.scene.cast, ...(S.scene.steps.some(isGameStep) ? ["Game"] : [])]; }
function tracksOf(st) {
  const k = KINDS[st.op];
  if (!k) return [];
  if (k.track === "who") return [S.scene.cast.includes(st.who) ? st.who : "Game"];
  if (st.op === "together") return st.steps.map((s) => s.who);
  if (st.op === "restore") return st.who;
  if (st.op === "say") return st.who ? ["Text", st.who] : ["Text"];
  return k.track ? [k.track] : [];
}

function renderTimeline() {
  const grid = $("#tlGrid"); grid.textContent = "";
  const narrow = matchMedia("(max-width: 900px)").matches;
  $("#tlZoom").hidden = narrow || S.tlMode === "steps";
  if (!narrow && S.tlMode !== "steps") return renderTimeTimeline(grid);
  grid.className = "";
  grid.classList.toggle("cards", narrow);
  const steps = S.scene.steps;
  if (narrow) {
    const tmc = timing();
    steps.forEach((st, i) => {
      const bad = problemsFor(i).length;
      const card = el("div", { class: "card" + (i === S.sel ? " sel" : "") + (bad ? " bad" : "") + (crashRun() && crashRun().step[0] === i ? " crashed" : ""), onclick: () => select(i) },
        el("span", { class: "at" }, "@" + clock(tmc.starts[i]) + " · " + (tmc.lens[i] / FPS).toFixed(1) + " s" + (st.game && st.game.status === "inferred" ? " inferred" : "")),
        el("div", {}, (i + 1) + ". " + summary(st)), el("div", { class: "meta" }, KINDS[st.op].label + " - " + estText(i)));
      stepMenuOn(card, i); grid.append(card);
    });
  } else {
    const rows = trackRows();
    const widths = steps.map((st, i) => { const e = est(i); return e === null ? 130 : Math.max(70, Math.min(220, 40 + e * 2)); });
    grid.style.gridTemplateColumns = "90px " + widths.map((w) => w + "px").join(" ");
    grid.append(el("div", { class: "tlhead" }, "step"));
    const crashed = crashRun() ? crashRun().step[0] : -1;
    steps.forEach((st, i) => { const col = el("div", { class: "tlcol" + (i === S.sel ? " sel cur" : "") + (i === crashed ? " crashed" : ""), onclick: () => select(i), title: estText(i) },
      (i + 1) + " " + KINDS[st.op].label, st.game ? el("span", { class: "at" }, "@" + st.game.at) : null);
      stepMenuOn(col, i); grid.append(col); });
    for (const r of rows) {
      const isCast = S.scene.cast.includes(r);
      grid.append(el("div", { class: "tlhead" }, isCast ? el("span", { class: "dot", style: "background:" + castInfo(r).color }) : null, isCast ? castInfo(r).name : r));
      steps.forEach((st, i) => {
        const hit = tracksOf(st).includes(r);
        const sub = st.op === "together" ? st.steps.findIndex((s) => s.who === r) : -1;
        const bad = hit && (sub >= 0 ? problemsFor(i, sub).length : problemsFor(i).length);
        const label = !hit ? "" : sub >= 0 ? summary(st.steps[sub]) : (st.op === "say" && r === "Text" && st.text) ? st.text.replace(/\|/g, " ") : summary(st);
        const color = isCast ? castInfo(r).color : r === "Camera" ? "#7aa2f7" : r === "Screen" ? "#8b919b" : r === "Game" ? "#5d636d" : "#b48ead";
        const cell = el("div", {
          class: "tlcell" + (hit ? " fill" : "") + (i === S.sel && (S.sub === null || sub === S.sub || sub < 0) ? " sel" : "") + (bad ? " bad" : "")
            + (hit && st.game && st.game.status === "inferred" ? " inferred" : "") + (hit && isGameStep(st) ? " call" : ""),
          style: hit ? "border-left: 3px solid " + color : "", title: label + (st.game ? "  (@" + st.game.at + ", " + st.game.status + ", " + st.game.calls + ")" : ""),
          onclick: () => select(i, sub >= 0 ? sub : null) }, label);
        stepMenuOn(cell, i); grid.append(cell);
      });
    }
  }
  $("#stepInfo").textContent = steps.length ? "step " + (S.sel + 1) + " of " + steps.length : "no steps";
  const selCol = grid.querySelector(".tlcol.sel, .card.sel"); if (selCol) selCol.scrollIntoView({ block: "nearest", inline: "nearest" });
}
const est = (i) => (S.check && S.check.estimates ? S.check.estimates[i] : null);
function estText(i) {
  const st = S.scene.steps[i], e = est(i);
  if (GAME_OPS.includes(st.op)) return "game call, not editable";
  if (st.game && st.op === "wait") return st.frames + " video frames between calls in the trace";
  if (st.game) return "recorded";
  if (st.op === "walk" || st.op === "together") return "until arrived";
  if (st.op === "say") return "until the player confirms";
  if (e === null || e === undefined) return "";
  return e === 1 ? "instant" : "about " + e + " frames (estimate)";
}

function field(label, input, help) { return [el("label", {}, label), input, help ? el("div", { class: "help" }, help) : null]; }
function num(v, on, attrs = {}) { return el("input", { type: "number", value: v, ...attrs, onchange: (e) => on(parseInt(e.target.value, 10)) }); }
function pick(v, options, on) {
  const s = el("select", { onchange: (e) => on(e.target.value) });
  for (const [val, lab] of options) { const o = el("option", { value: val }, lab); if (val === v) o.selected = true; s.append(o); }
  return s;
}
const castOptions = () => S.scene.cast.map((c) => [c, castInfo(c).name]);

function renderProps() {
  const box = $("#props"); box.textContent = "";
  const st = cur();
  if (!st) return box.append(el("p", { class: "muted" }, "No steps yet. Add one from the timeline."));
  const t = editTarget();
  if (readonly()) return renderGameProps(box, st);
  const set = (k, v) => commit(() => { t[k] = v; });
  box.append(el("div", { class: "kind" }, (S.sel + 1) + ". " + KINDS[st.op].label + (t !== st ? " > " + KINDS[t.op].label : "")));
  const add = (...xs) => box.append(...xs.flat().filter(Boolean));
  switch (t.op) {
    case "cut": {
      const names = [...Object.keys(S.cat.shots), ...Object.keys(S.scene.shots)];
      add(field("Shot", pick(t.shot, names.map((n) => [n, n]), (v) => set("shot", v))));
      const sh = S.scene.shots[t.shot];
      if (sh) {
        const setv = (which, i, v) => commit((sc) => { sc.shots[t.shot][which][i] = v; });
        add(field("Camera position (eye) x, height, z", el("div", { class: "pair", style: "grid-template-columns:1fr 1fr 1fr" },
          num(sh.eye[0], (v) => setv("eye", 0, v)), num(sh.eye[1], (v) => setv("eye", 1, v)), num(sh.eye[2], (v) => setv("eye", 2, v)))));
        add(field("Looks at x, height, z", el("div", { class: "pair", style: "grid-template-columns:1fr 1fr 1fr" },
          num(sh.look[0], (v) => setv("look", 0, v)), num(sh.look[1], (v) => setv("look", 1, v)), num(sh.look[2], (v) => setv("look", 2, v)))));
        add(el("div", { class: "help" }, "Drag the camera or the ring it looks at on the stage. Height is negative upward (game units). A cut is instant; camera moves are not supported yet."));
      } else {
        const g2 = shotOf(t.shot);
        add(el("div", { class: "help" }, g2 && g2.eye ? "The game's own shot (" + g2.label + "): eye " + g2.eye.join(", ") + ", looks at " + g2.look.join(", ") + ". Read only; make a new camera to change it."
          : "A shot from the game's own script. Its position is unknown."));
      }
      break;
    }
    case "wait": add(field("Frames", num(t.frames, (v) => set("frames", v), { min: 1 }), "Unit not checked yet (video frames or 30 Hz ticks).")); break;
    case "fade": add(field("Direction", pick(t.dir, [["out", "to black"], ["in", "from black"]], (v) => set("dir", v))),
      field("Time", num(t.time, (v) => set("time", v), { min: 1, max: 255 }), "The game uses 10 and 16. Unit not checked.")); break;
    case "flash": add(field("Time", num(t.time, (v) => set("time", v), { min: 1, max: 255 }), "White flash, then the screen stays black: follow with a fade in.")); break;
    case "place": case "walk":
      add(field("Who", pick(t.who, castOptions(), (v) => set("who", v))),
        field("Point (x, z)", el("div", { class: "pair" }, num(t.x, (v) => set("x", v)), num(t.z, (v) => set("z", v))), "Or click the stage."));
      if (t.op === "walk") add(el("div", { class: "help" }, "The step lasts until they arrive. Speed and collision are not checked yet."));
      break;
    case "face": {
      const mode = "toward" in t ? "toward" : "angle";
      add(field("Who", pick(t.who, castOptions(), (v) => set("who", v))),
        field("Face", pick(mode, [["toward", "another actor"], ["angle", "an angle"]], (v) => commit(() => {
          if (v === "toward") { delete t.angle; t.toward = S.scene.cast.find((c) => c !== t.who); } else { delete t.toward; t.angle = 0; } }))));
      if (mode === "toward") add(field("Toward", pick(t.toward, castOptions(), (v) => set("toward", v))));
      else add(field("Angle (0-4095)", num(t.angle, (v) => set("angle", v), { min: 0, max: 4095 }), "4096 is a full turn."));
      break;
    }
    case "say": {
      add(field("Speaker", pick(t.who, castOptions(), (v) => set("who", v))));
      const ta = el("textarea", { oninput: (e) => { ruler.textContent = rulerText(e.target.value.replace(/\n/g, "|")); },
        onchange: (e) => set("text", e.target.value.replace(/\n/g, "|")) });
      ta.value = t.text.replace(/\|/g, "\n");
      const ruler = el("div", { class: "ruler" }, rulerText(t.text));
      add(field("Line (Enter = new line)", ta), ruler,
        el("div", { class: "help" }, "The speaker's name, quote marks and page breaks are added for you."));
      break;
    }
    case "together":
      add(el("div", { class: "help" }, "These run at the same time; the scene waits for all of them."));
      t.steps.forEach((s, j) => add(el("button", { class: "small", style: "display:block;margin-top:6px;width:100%;text-align:left",
        onclick: () => select(S.sel, j) }, (j + 1) + ". " + summary(s))));
      add(el("div", { class: "row", style: "margin-top:8px" },
        el("button", { class: "small", onclick: () => commit(() => t.steps.push({ op: "walk", who: S.scene.cast[0], x: 1300, z: -1800 })) }, "+ walk"),
        el("button", { class: "small", onclick: () => commit(() => t.steps.push({ op: "face", who: S.scene.cast[0], toward: S.scene.cast[1] })) }, "+ face")));
      break;
    case "restore":
      add(el("div", { class: "help" }, "Puts actors back where and how the hook found them, so the original story carries on."));
      for (const c of S.scene.cast) {
        const cb = el("input", { type: "checkbox", style: "width:auto", onchange: (e) => commit(() => {
          t.who = e.target.checked ? [...new Set([...t.who, c])] : t.who.filter((w) => w !== c); }) });
        cb.checked = t.who.includes(c);
        add(el("label", { style: "display:flex;gap:8px;align-items:center;color:var(--text)" }, cb, castInfo(c).name));
      }
      break;
  }
  if (t !== st) add(el("button", { class: "small", style: "margin-top:12px", onclick: () => select(S.sel, null) }, "Back to the whole step"),
    el("button", { class: "small danger", style: "margin:12px 0 0 6px", onclick: () => commit(() => { st.steps.splice(S.sub, 1); S.sub = null; }) }, "Remove from together"));
  for (const e of problemsFor(S.sel, t !== st ? S.sub : undefined)) add(el("div", { class: "problem" }, e.message + " - " + e.fix));
  for (const w of warningsFor(S.sel)) add(el("div", { class: "warning" }, w.message + (w.fix ? " - " + w.fix : "")));
}
// A step of a recorded game scene: what the game did, when, and how sure we are.
function renderGameProps(box, st) {
  const add = (...xs) => box.append(...xs.flat().filter(Boolean));
  add(el("div", { class: "kind" }, (S.sel + 1) + ". " + KINDS[st.op].label), el("p", {}, summary(st)));
  const g = st.game || {};
  const kv = (k, v) => [el("label", {}, k), el("div", {}, v)];
  add(kv("Video frame", g.at !== undefined ? String(g.at) : "-"),
    kv("Status", g.status === "observed" ? "observed: seen in the trace with these values" : g.status === "inferred" ? "inferred: the reading of the call is not confirmed" : "-"),
    kv(S.scene.base ? "Calls in the trace" : "Natives", g.calls || "-"));
  if (st.op === "cut") {
    const sh = st.shot === undefined ? st : shotOf(st.shot);
    if (sh && sh.eye) add(kv("Eye (n038)", sh.eye.join(", ")));
    if (sh && sh.look) add(kv("Looks at (n036)", sh.look.join(", ")));
  }
  if (st.op === "wait") add(el("div", { class: "help" }, S.scene.base ? "A wait node in the script: " + st.frames + " (unit not checked)."
    : "A gap of " + st.frames + " video frames between calls in the trace, not a wait call."));
  if (st.op === "say") add(el("div", { class: "help" }, (st.who ? "Speaker read from the window's name label in the recorded frames (window " + st.window + ")."
    : "One message window (" + st.window + "); its speaker is not identified yet.") + " The game text is not copied here."));
  add(el("div", { class: "help", style: "margin-top:12px" }, S.scene.base
    ? "Extracted from the map's event script on your disc; read only. Timing, where shown, is from a native-call trace."
    : "Recorded from the game (native-call trace of the Rue opening). Copy it to a new scene to edit."));
}
function rulerText(text) {
  return text.split("|").map((l, i) => {
    const n = l.length, over = n > WINDOW;
    return "line " + (i + 1) + ": " + "#".repeat(Math.min(n, WINDOW) >> 1).padEnd(WINDOW >> 1, ".") + " " + n + "/" + WINDOW + (over ? "  too long" : "");
  }).join("\n");
}

// The same scene as the planned .scene text (docs/SPEC.md); read-only here.
function sceneText() {
  const sc = S.scene, L = [];
  L.push('scene "' + sc.title + '"', "map " + sc.map.replace(/^0x/, ""), "hook " + sc.hook, "");
  for (const c of sc.cast) L.push("cast " + c.padEnd(8) + castInfo(c).name);
  L.push("");
  for (const [n, s] of Object.entries(sc.shots)) L.push("shot " + n.padEnd(10) + "eye " + s.eye.join(" ") + "  look " + s.look.join(" "));
  L.push("", "steps");
  const line = (st, ind) => {
    switch (st.op) {
      case "cut": return ind + (st.shot === undefined ? "cut look " + (st.look || []).join(" ") + " eye " + (st.eye || []).join(" ") : "cut " + st.shot);
      case "wait": return ind + "wait " + st.frames;
      case "fade": return st.mode !== undefined ? ind + "fade n70 " + [st.mode, ...st.colour, st.time].join(" ") + (st.wait ? " wait" : "") : ind + "fade " + st.dir + " " + st.time;
      case "native": return ind + st.id + " " + (st.args || []).join(" ");
      case "script": return ind + st.src;
      case "label": return ind + st.name + ":";
      case "start": return ind + "start " + st.track + " via " + st.via;
      case "flash": return ind + "flash " + st.time;
      case "place": return ind + "place " + st.who + " " + st.x + " " + st.z;
      case "walk": return ind + "walk " + st.who + " to " + st.x + " " + st.z;
      case "face": return ind + "face " + st.who + " " + (st.toward || st.angle);
      case "say": return ind + "say " + st.who + ' "' + st.text + '"';
      case "restore": return ind + "restore " + st.who.join(" ");
      case "together": return [ind + "together", ...st.steps.map((s) => line(s, ind + "  ")), ind + "end"].join("\n");
    }
  };
  for (const st of sc.steps) L.push(line(st, "  "));
  L.push("end");
  return L.join("\n");
}
function renderScript() { $("#script").textContent = sceneText(); }

// ---------- game view (still frame or live), run log with crash capture, scene type ----------
function renderGame() {
  const v = $("#gameView"); v.textContent = "";
  const st = cur();
  const tm = timing(), rec = readonly() && traced();
  $("#modeRec").hidden = !rec;
  if (S.gameMode === "rec" && rec) {
    const vf = tm.t0 + Math.round(S.time), fr = recordedFrame(vf);
    $("#gameNote").textContent = "The game's own picture, recorded every half second and after every camera cut. Scrub the timeline to move through it.";
    if (fr === null) return v.append(el("div", { class: "screen" }, el("div", {}, "No recorded frames here: start server.py with --frames-dir (local only; game pictures are never published).")));
    return v.append(el("div", {}, el("img", { src: "/frames/v" + fr + ".png", alt: "recorded frame " + fr }),
      el("div", { class: "muted", style: "font-size:12px;margin-top:6px" }, "video frame " + fr + " (playhead at " + vf + ", " + clock(Math.round(S.time)) + " into this part)")));
  }
  if (S.gameMode === "still") {
    $("#gameNote").textContent = "One game frame at the end of the selected step, rendered by r3 from the hook save state.";
    v.append(el("div", { class: "screen" }, el("div", {},
      el("div", { style: "font-size:15px;color:var(--text)" }, "Frame after step " + (S.sel + 1) + (st ? ": " + summary(st) : "")),
      el("div", { style: "margin-top:8px" }, "Not connected: needs the tof-re scene compiler and hook save states (S3-S4)."),
      el("div", { style: "margin-top:12px" }, el("button", { onclick: () => toast("Render frame: not built yet") }, "Render this frame"))),
      el("div", { class: "cap" }, "map " + S.scene.map + " - hook " + S.scene.hook)));
  } else {
    $("#gameNote").textContent = "The game running from the hook in an r3 window, streamed here. Crashes stop it and open the run log.";
    v.append(el("div", { class: "screen" }, el("div", {},
      el("div", { style: "font-size:15px;color:var(--text)" }, "Live game"),
      el("div", { style: "margin-top:8px" }, "Not connected: needs r3 started with the scene (S4) and a frame stream."),
      el("div", { style: "margin-top:12px" }, el("button", { class: "primary", onclick: () => toast("Play live: not built yet") }, "Play from the hook"))),
      el("div", { class: "cap" }, "Controls in the window: F5 replays the scene, F12 marks a moment")));
  }
}

function renderRuns() {
  const box = $("#runList"); box.textContent = "";
  box.append(el("div", { class: "row" }, el("span", { class: "muted", style: "flex:1" },
    "Every preview run is listed here. If the game aborts, crashes or hangs, the run stops and its record opens here."),
  el("button", { class: "small", onclick: () => { S.runs = S.mockRuns; S.crashSeen = false; renderCrash(); renderRuns(); } }, "Load sample runs (mock)")));
  if (!S.runs.length) return box.append(el("p", { class: "muted" }, "No runs yet."));
  for (const r of S.runs) {
    if (r.result !== "crash") {
      box.append(el("div", { class: "run" }, el("h4", {}, "Run " + r.id + ": played to the end"),
        el("div", { class: "kv" }, el("span", {}, "frames"), el("span", {}, r.frames), el("span", {}, "note"), el("span", {}, r.note))));
      continue;
    }
    const stepName = r.step ? (r.step[0] + 1) + (r.step.length > 1 ? "." + (r.step[1] + 1) : "") : "?";
    const top = S.scene.steps[r.step[0]];
    box.append(el("div", { class: "run crash" },
      el("h4", {}, "Run " + r.id + ": the game stopped (" + r.kind + ") during step " + stepName + (top ? ", " + summary(top) : "")),
      el("div", { class: "kv" },
        el("span", {}, "kind"), el("span", {}, r.kind + " (" + ({ ABORT: "the runtime refused something", EXCEPTION: "a crash", HANG: "no frame for 10 s" }[r.kind] || "") + ")"),
        el("span", {}, "video frame"), el("span", {}, r.frame),
        el("span", {}, "scene step"), el("span", {}, stepName + " (from the step markers)"),
        el("span", {}, "function"), el("span", {}, r.function),
        el("span", {}, "reason"), el("span", {}, r.reason),
        el("span", {}, "saved"), el("span", {}, r.files.join(", "))),
      el("pre", {}, r.tail.join("\n")),
      el("div", { class: "row" },
        el("button", { class: "small", onclick: () => { setView("stage"); select(r.step[0], r.step.length > 1 ? r.step[1] : null); } }, "Go to the step"),
        el("button", { class: "small", onclick: () => toast("Open frame: not built yet") }, "Show the last frame"),
        el("button", { class: "small", onclick: () => { navigator.clipboard && navigator.clipboard.writeText(JSON.stringify(r, null, 2)); toast("Report copied"); } }, "Copy report"),
        el("button", { class: "small", onclick: () => toast("Re-run to the step before: not built yet") }, "Re-run up to the step before"))));
  }
}

function crashRun() { return S.runs.find((r) => r.result === "crash"); }
function renderCrash() {
  const r = crashRun(), b = $("#crashBanner");
  b.hidden = !r || S.crashSeen; $("#runBadge").hidden = !r;
  if (r) b.textContent = "Game " + (r.kind === "HANG" ? "hung" : "crashed") + " at step " + (r.step[0] + 1) + " - open the log";
  renderTimeline();
}

function setView(v) {
  S.view = v;
  document.querySelectorAll("#center .tabs button[data-view]").forEach((x) => x.classList.toggle("on", x.dataset.view === v));
  $("#stageWrap").hidden = v !== "stage"; $("#gameWrap").hidden = v !== "game"; $("#runsWrap").hidden = v !== "runs";
  $("#sceneWrap").hidden = v !== "scene"; document.body.dataset.view = v;
  if (v === "stage") renderStage(); else if (v === "game") renderGame(); else if (v === "scene") renderFlow();
  else { S.crashSeen = true; renderCrash(); renderRuns(); }
  renderClock();
}

function openHookDialog() {
  const d = $("#hookDialog"), list = $("#triggerList"); list.textContent = "";
  for (const t of S.cat.triggers) {
    const r = el("input", { type: "radio", name: "trig", value: t.kind, style: "width:auto;margin-top:3px" });
    if (!t.available) r.disabled = true;
    if (t.kind === (S.cat.hooks[S.scene.hook] || {}).kind) r.checked = true;
    list.append(el("label", { class: t.available ? "" : "off" }, r,
      el("span", {}, t.label, t.available ? null : el("span", { class: "needs" }, "Planned: " + t.needs))));
  }
  const pick = $("#hookPick"); pick.textContent = "";
  for (const [k, h] of Object.entries(S.cat.hooks)) { const o = el("option", { value: k }, h.label); if (k === S.scene.hook) o.selected = true; pick.append(o); }
  d.showModal();
}

function castPlaceButtons() {
  document.querySelectorAll("#castList li").forEach((li, i) => {
    const who = S.scene.cast[i]; if (!who || !castInfo(who).start && who === "narration") return;
    li.draggable = true;
    li.addEventListener("dragstart", (e) => e.dataTransfer.setData("text/actor", who));
    li.title = "Drag onto the stage, or press Place and tap the stage";
    li.append(el("button", { class: "small castbtn", onclick: () => { S.arm = who; setView("stage"); $("#stage").classList.add("arming"); renderStage();
      if (document.body.dataset.tab !== "stage" && matchMedia("(max-width: 900px)").matches) setMobileTab("stage"); } }, "Place"));
  });
}

// ---------- actions ----------
function select(i, sub = null) {
  S.sel = i; S.sub = sub;
  const tm = timing();
  if (tm.starts.length) S.time = tm.starts[Math.max(0, Math.min(i, tm.starts.length - 1))];
  renderLibrary(); renderStage(); renderTimeline(); renderProps(); renderClock();
}
// Move the playhead to frame t: the step running then becomes the selected one.
function setTime(t, tm = timing()) {
  S.time = Math.max(0, Math.min(Math.round(t), tm.total));
  const i = stepAt(S.time, tm);
  if (i !== S.sel) { S.sel = i; S.sub = null; renderLibrary(); renderProps(); }
  renderStage(); renderTimeline(); renderClock();
}
function addAt(at, kind) {
  if (readonly()) return commit(() => {});
  commit((sc) => { sc.steps.splice(at, 0, KINDS[kind].blank()); });
  select(Math.min(at, S.scene.steps.length - 1));
}
function addWalk(who, x, z) {
  commit((sc) => sc.steps.splice(S.sel + 1, 0, { op: "walk", who, x, z }));
  select(S.sel + 1); toast("Added step " + (S.sel + 1) + ": " + castInfo(who).name + " walks there.");
}
function duplicate(i) { commit((sc) => sc.steps.splice(i + 1, 0, clone(sc.steps[i]))); select(i + 1); }
function move(d) {
  const j = S.sel + d; if (j < 0 || j >= S.scene.steps.length) return;
  commit((sc) => { const [x] = sc.steps.splice(S.sel, 1); sc.steps.splice(j, 0, x); });
  select(j);
}
function del() { if (!S.scene.steps.length) return; commit((sc) => sc.steps.splice(S.sel, 1)); select(Math.min(S.sel, S.scene.steps.length - 1)); }
// Play in real time (60 frames a second, times the speed) from the playhead; stops at the end.
function play() {
  if (S.playing) { clearInterval(S.playing); S.playing = null; document.querySelectorAll(".playBtn").forEach((b) => (b.textContent = "Play")); return; }
  const tm = timing();
  if (S.time >= tm.total) S.time = 0;
  document.querySelectorAll(".playBtn").forEach((b) => (b.textContent = "Stop"));
  const t0 = performance.now(), f0 = S.time, speed = S.speed || 1;
  S.playing = setInterval(() => {
    const t = f0 + (performance.now() - t0) / 1000 * FPS * speed;
    if (t >= tm.total) { setTime(tm.total, tm); return play(); }
    setTime(t, tm);
  }, 33);
}
// A new camera: eye at the point (default: over the first actor), looking at the middle of the map, at the game's
// usual height (the 0x114 shots sit at 600-950 up).
function newShot(at) {
  if (readonly()) return commit(() => {});
  let n = 1; while (S.scene.shots["Camera " + n]) n++;
  const name = "Camera " + n, b = bounds();
  const mid = [Math.round((b.x0 + b.x1) / 2), -750, Math.round((b.z0 + b.z1) / 2)];
  const first = simulate(S.sel).pose[S.scene.cast[0]];
  const eye = at ? [at[0], -750, at[1]] : first ? [first.x - 400, -750, first.z + 400] : [mid[0] - 500, -750, mid[2]];
  commit((sc) => { sc.shots[name] = { eye, look: mid }; sc.steps.splice(S.sel + 1, 0, { op: "cut", shot: name }); });
  select(S.sel + 1); toast(name + ": drag the camera and the ring it looks at.");
}

// ---------- context menu (right-click; long-press on touch) ----------
function hideMenu() { $("#ctxMenu").hidden = true; }
function showMenu(x, y, items) {
  const m = $("#ctxMenu"); m.textContent = "";
  for (const it of items) {
    if (it === "-") { m.append(el("hr")); continue; }
    if (it.head) { m.append(el("div", { class: "head" }, it.head)); continue; }
    const b = el("button", { class: "item" + (it.danger ? " danger" : ""), role: "menuitem",
      onclick: (e) => { e.stopPropagation(); if (it.sub) return showMenu(x, y, [{ head: it.label }, ...it.sub(), "-", { label: "< Back", run: () => showMenu(x, y, items) }]); hideMenu(); it.run(); } },
      it.label + (it.sub ? "  >" : ""));
    if (it.disabled) b.disabled = true;
    m.append(b);
  }
  m.hidden = false;
  const r = m.getBoundingClientRect();
  m.style.left = Math.max(4, Math.min(x, innerWidth - r.width - 4)) + "px";
  m.style.top = Math.max(4, Math.min(y, innerHeight - r.height - 4)) + "px";
}
const kindItems = (at) => () => ADDABLE.map((k) => ({ label: KINDS[k].label, run: () => addAt(at(), k) }));
function stepMenu(i) {
  if (readonly()) return [{ head: "Step " + (i + 1) + " (recorded)" }, { label: "Copy this scene to edit it", run: copyScene }];
  const n = S.scene.steps.length;
  return [{ head: "Step " + (i + 1) + ": " + KINDS[S.scene.steps[i].op].label },
    { label: "Add before", sub: kindItems(() => i) }, { label: "Add after", sub: kindItems(() => i + 1) },
    { label: "Duplicate", run: () => duplicate(i) }, "-",
    { label: "Move earlier", disabled: i === 0, run: () => { select(i); move(-1); } },
    { label: "Move later", disabled: i >= n - 1, run: () => { select(i); move(1); } }, "-",
    { label: "Delete", danger: true, run: () => { select(i); del(); } }];
}
function stepMenuOn(node, i) {
  node.addEventListener("contextmenu", (e) => { e.preventDefault(); select(i); showMenu(e.clientX, e.clientY, stepMenu(i)); });
  let t = null;
  node.addEventListener("pointerdown", (e) => { if (e.pointerType !== "touch") return; t = setTimeout(() => { t = null; select(i); showMenu(e.clientX, e.clientY, stepMenu(i)); }, 500); });
  for (const ev of ["pointerup", "pointercancel", "pointermove"]) node.addEventListener(ev, () => { if (t) { clearTimeout(t); t = null; } });
}
function openStageMenu(cx, cy, local, who) {
  if (readonly()) return showMenu(cx, cy, [{ head: "Recorded game scene" }, { label: "Copy this scene to edit it", run: copyScene }]);
  const [x, z] = snapPt(...S.viewport.unP(...local));
  const others = (w) => S.scene.cast.filter((c) => c !== w);
  if (who) return showMenu(cx, cy, [{ head: castInfo(who).name },
    { label: "Walk to... (tap the stage)", run: () => { S.armWalk = who; $("#stage").classList.add("arming"); renderStage(); } },
    { label: "Face", sub: () => others(who).map((o) => ({ label: castInfo(o).name, run: () => {
      commit((sc) => sc.steps.splice(S.sel + 1, 0, { op: "face", who, toward: o })); select(S.sel + 1); } })) },
    { label: "Place... (tap the stage)", run: () => { S.arm = who; $("#stage").classList.add("arming"); renderStage(); } }]);
  showMenu(cx, cy, [{ head: "Here: " + x + ", " + z },
    { label: "Place here", sub: () => S.scene.cast.map((c) => ({ label: castInfo(c).name, run: () => insertPlace(c, x, z) })) },
    { label: "Walk here", sub: () => S.scene.cast.map((c) => ({ label: castInfo(c).name, run: () => addWalk(c, x, z) })) },
    { label: "New camera here", run: () => newShot([x, z]) }]);
}

// ---------- scenes and maps ----------
async function openScene(id) {
  if (id === S.sceneId) return;
  const sc = id === "demo" && localStorage.getItem("sceneStudio.scene") ? JSON.parse(localStorage.getItem("sceneStudio.scene")) : await api("scene/" + id);
  if (!sc) return toast("Scene " + id + " not found");
  await loadScene(sc, id);
}
async function loadScene(sc, id) {
  if (sc.base) { sc.cast = sc.cast || []; sc.shots = sc.shots || {}; sc.readonly = true; }      // compiled scene: read only
  S.sceneId = id; S.scene = sc; S.undo = []; S.redo = []; S.sel = 0; S.sub = null; S.check = null; S.time = 0; S.tlZoom = 1;
  S.cat = (await api("catalog/" + sc.map)) || stubCatalog(sc.map);
  V.pan = [0, 0]; V.zoom = 1;
  changed();
}
function stubCatalog(map) {
  return { map, title: "map " + map, stub: true, cast: {}, shots: {}, hooks: {}, triggers: [], bounds: { x: [-2000, 2000], z: [-2000, 2000] }, geometry: {} };
}
function copyScene() {
  const sc = clone(S.scene);
  sc.title = "Copy of " + sc.title.replace(/^Game: /, ""); sc.readonly = false; delete sc.source; delete sc.base; delete sc.entry; delete sc.tracks;   // a compiled scene becomes a plain one
  sc.hook = Object.keys(S.cat.hooks || {})[0] || null;
  sc.steps = sc.steps.filter((s) => !GAME_OPS.includes(s.op)).map((s) => { delete s.game; return s; });
  S.scene = sc; S.sceneId = "demo"; S.undo = []; S.redo = [];
  toast("Copied. Game calls were left out; lines need a speaker and your own text.");
  changed();
}
async function openMapDialog() {
  if (!S.allMaps) S.allMaps = (await api("maps")) || [];
  await editLoadStatus();          // edit.js: which maps your projects changed (the rings); a failure just means no rings
  const d = $("#mapDialog"), grid = $("#mapGrid");
  const draw = () => {
    grid.textContent = "";
    const q = $("#mapFilter").value.trim().toLowerCase(), catOnly = $("#mapCatOnly").checked;
    const areas = S.allMaps.some((m) => m.area);          // tof-re names: group under area headings (the demo has none)
    const list = S.allMaps.filter((m) => (!catOnly || m.catalogue) &&
      (!q || (m.map + " " + (m.class || "") + " " + (m.title || "") + " " + (m.name || "") + " " + (m.area || "") + " " + (m.place || "")).toLowerCase().includes(q)));
    if (areas) {
      const ord = (m) => (typeof m.area_order === "number" ? m.area_order : 1e9);          // unnamed maps last
      list.sort((a, b) => ord(a) - ord(b) || a.map.localeCompare(b.map));
    }
    const perArea = {};
    if (areas) for (const m of list) perArea[m.area || ""] = (perArea[m.area || ""] || 0) + 1;
    let lastArea = null;
    for (const m of list) {
      if (areas && (m.area || "") !== lastArea) {
        lastArea = m.area || "";
        grid.append(el("h3", { class: "mapArea" }, el("span", {}, lastArea || "Other maps"),
          el("span", { class: "n" }, " · " + perArea[lastArea] + (perArea[lastArea] === 1 ? " map" : " maps"))));
      }
      const thumb = el("div", { class: "thumb" }, m.thumb ? el("img", { src: m.thumb, loading: "lazy", alt: "" }) : el("div", { class: "none" }, "no picture"));
      const guess = m.named === "proposed", label = (areas && m.place) || m.name;
      const tip = (areas ? m.name || m.title || "" : m.title || "") + (guess ? ". Proposed name, not yet confirmed." : "");
      const ring = mapRing(m);          // edit.js: amber edited, green new, red conflict (conflict wins the colour)
      if (ring) thumb.append(el("div", { class: "ringtags" }, ring.flags.map((f) => el("span", { class: "ringtag ring-" + f }, f))));
      grid.append(el("button", { class: "mapTile" + (m.map === S.scene.map ? " on" : "") + (ring ? " ring ring-" + ring.colour : ""), title: tip + (ring ? " (" + ring.flags.join(", ") + ")" : ""), onclick: () => pickMap(m) },
        thumb, el("div", { class: "cap" }, el("span", {}, m.map), m.combat ? el("span", { class: "badge2 combat" }, "combat") : null,
          m.catalogue ? el("span", { class: "badge2" }, "catalogue") : null, el("span", { class: "sub" }, m.class || "")),
        label ? el("div", { class: "nm" + (guess ? " guess" : "") }, label + (guess ? " ?" : "")) : null));
    }
    const disc = S.allMaps.some((m) => m.disc);
    $("#mapNote").textContent = list.length + " of " + S.allMaps.length + " maps." + (disc ? " Click a map to see its scene flow." : "") +
      (areas ? " Names come from tof-re docs/MAPS.md; a name ending in ? is a proposal not yet confirmed." : "") +
      (S.allMaps.some((m) => m.thumb) ? (disc ? " Pictures: each map's contact sheet from your disc, made by tof-re." : " Pictures: the map's contact sheet, last tile (tof-re assets/maps).")
        : " No pictures here: start the local server with --maps-dir (or --disc) to see them.");
  };
  $("#mapFilter").oninput = draw; $("#mapCatOnly").onchange = draw;
  draw(); d.showModal();
}
async function pickMap(m, newScene) {
  $("#mapDialog").close();
  if (m.disc && !newScene) return openFlow(m);          // --disc: a map opens its Scene view (flow diagram)
  if (m.map === S.scene.map) return;
  if (!confirm("Start a new scene on map " + m.map + "? Your current scene stays saved only if you Export it.")) return;
  const cat = await api("catalog/" + m.map);
  const sc = { format: "tof-scene 0", title: "New scene on " + m.map, map: m.map, hook: cat ? Object.keys(cat.hooks)[0] || null : null,
    cast: cat ? Object.keys(cat.cast) : [], shots: {}, steps: [] };
  await loadScene(sc, "demo");
  if (!cat) toast("Map " + m.map + " has no catalogue yet: no cast, shots or hooks, and Build will refuse it.");
}
function exportScene() {
  const a = el("a", { href: URL.createObjectURL(new Blob([JSON.stringify(S.scene, null, 2)], { type: "application/json" })),
    download: (S.scene.title || "scene").replace(/[^\w-]+/g, "_") + ".scene.json" });
  a.click();
}
async function importScene(file) {
  try { const sc = JSON.parse(await file.text()); if (sc.format !== "tof-scene 0") throw new Error("not a tof-scene 0 document");
    commit(() => {}); S.scene = sc; S.sel = 0; changed(); } catch (e) { toast("Import failed: " + e.message); }
}
async function postStub(path, what) {
  const j = await api(path, S.scene); toast(what + ": " + (j.error || "ok"));
}

function setMobileTab(tab) {
  document.body.dataset.tab = tab;
  document.querySelectorAll("#mobileTabs button").forEach((b) => b.classList.toggle("on", b.dataset.go === tab));
  render();
}

async function init() {
  const saved = localStorage.getItem("sceneStudio.scene");
  S.scene = saved ? JSON.parse(saved) : await api("demo");
  S.cat = (await api("catalog/" + S.scene.map)) || stubCatalog(S.scene.map);
  S.scenes = (await api("scenes")) || [];
  $("#sceneTitle").addEventListener("change", (e) => commit((sc) => (sc.title = e.target.value)));
  $("#undoBtn").onclick = undo; $("#redoBtn").onclick = redo;
  $("#buildBtn").onclick = () => postStub("build", "Build");
  $("#previewBtn").onclick = () => postStub("preview", "Preview");
  $("#prevStep").onclick = () => select(Math.max(0, S.sel - 1));
  $("#nextStep").onclick = () => select(Math.min(S.scene.steps.length - 1, S.sel + 1));
  $("#playBtn").onclick = play;
  $("#addStep").onclick = (e) => { const r = e.currentTarget.getBoundingClientRect();
    if (readonly()) return showMenu(r.left, r.top, stepMenu(S.sel));
    showMenu(r.left, r.bottom + 4, [{ head: "Add after step " + (S.sel + 1) }, ...kindItems(() => S.sel + 1)()]); };
  $("#copyScene").onclick = copyScene;
  $("#pickMap").onclick = openMapDialog; $("#mapClose").onclick = () => $("#mapDialog").close();
  document.addEventListener("pointerdown", (e) => { if (!e.target.closest("#ctxMenu")) hideMenu(); });
  stagePointer();
  $("#newShot").onclick = newShot; $("#exportBtn").onclick = exportScene;
  $("#importFile").onchange = (e) => e.target.files[0] && importScene(e.target.files[0]);
  $("#resetBtn").onclick = async () => { localStorage.removeItem("sceneStudio.scene"); await loadScene(await api("demo"), "demo"); };
  document.querySelectorAll("#center .tabs button[data-view]").forEach((b) => b.onclick = () => setView(b.dataset.view));
  $("#rotL").onclick = () => turn(-45);
  $("#rotR").onclick = () => turn(45);
  $("#isoBtn").onclick = () => { V.iso = true; $("#isoBtn").classList.add("on"); $("#topBtn").classList.remove("on"); renderStage(); };
  $("#topBtn").onclick = () => { V.iso = false; $("#topBtn").classList.add("on"); $("#isoBtn").classList.remove("on"); renderStage(); };
  $("#zoomIn").onclick = () => zoomAt(1.25);
  $("#zoomOut").onclick = () => zoomAt(1 / 1.25);
  $("#fitBtn").onclick = () => { V.zoom = 1; V.pan = [0, 0]; renderStage(); };
  document.querySelectorAll("#layers input[data-layer]").forEach((c) => c.onchange = () => { V.layers[c.dataset.layer] = c.checked; renderStage(); renderClock(); });
  $("#modeStill").onclick = () => { S.gameMode = "still"; $("#modeStill").classList.add("on"); $("#modeLive").classList.remove("on"); $("#modeRec").classList.remove("on"); renderGame(); };
  $("#modeLive").onclick = () => { S.gameMode = "live"; $("#modeLive").classList.add("on"); $("#modeStill").classList.remove("on"); $("#modeRec").classList.remove("on"); renderGame(); };
  $("#modeRec").onclick = () => { S.gameMode = "rec"; $("#modeRec").classList.add("on"); $("#modeStill").classList.remove("on"); $("#modeLive").classList.remove("on"); renderGame(); };
  $("#nextPart").onclick = () => S.scene.next && openScene(S.scene.next);
  S.frames = (await api("frames")) || [];
  $("#speedSel").onchange = (e) => { S.speed = +e.target.value; if (S.playing) { play(); play(); } };
  const tlMode = (m) => { S.tlMode = m; $("#tlTime").classList.toggle("on", m === "time"); $("#tlSteps").classList.toggle("on", m === "steps"); renderTimeline(); };
  $("#tlTime").onclick = () => tlMode("time"); $("#tlSteps").onclick = () => tlMode("steps");
  $("#tlZoomIn").onclick = () => { S.tlZoom = Math.min(400, (S.tlZoom || 1) * 1.6); renderTimeline(); };
  $("#tlZoomOut").onclick = () => { S.tlZoom = Math.max(1, (S.tlZoom || 1) / 1.6); renderTimeline(); };
  $("#tlFit").onclick = () => { S.tlZoom = 1; renderTimeline(); };
  $("#tlScroll").addEventListener("wheel", (e) => { if (!e.ctrlKey) return; e.preventDefault();
    S.tlZoom = Math.max(1, Math.min(400, (S.tlZoom || 1) * (e.deltaY < 0 ? 1.25 : 1 / 1.25))); renderTimeline(); }, { passive: false });
  $("#tWalk").value = TIMING.walk; $("#tLine").value = TIMING.line;
  const saveTiming = () => { TIMING.walk = Math.max(1, +$("#tWalk").value || 12); TIMING.line = Math.max(1, +$("#tLine").value || 60);
    localStorage.setItem("sceneStudio.timing", JSON.stringify(TIMING)); render(); renderClock(); };
  $("#tWalk").onchange = saveTiming; $("#tLine").onchange = saveTiming;
  $("#scrub").oninput = (e) => setTime(+e.target.value);
  document.querySelectorAll("#scrubBar .playBtn").forEach((b) => (b.onclick = play));
  $("#crashBanner").onclick = () => { if (matchMedia("(max-width: 900px)").matches) setMobileTab("stage"); setView("runs"); };
  $("#mapHook").onclick = openHookDialog;
  $("#hookCancel").onclick = () => $("#hookDialog").close();
  $("#hookOk").onclick = () => { const v = $("#hookPick").value; $("#hookDialog").close(); if (v !== S.scene.hook) commit((sc) => (sc.hook = v)); };
  S.mockRuns = await api("runs");
  document.querySelectorAll("#inspector .tabs button").forEach((b) => b.onclick = () => {
    document.querySelectorAll("#inspector .tabs button").forEach((x) => x.classList.toggle("on", x === b));
    $("#props").hidden = b.dataset.insp !== "props"; $("#script").hidden = b.dataset.insp !== "script"; });
  document.querySelectorAll("#mobileTabs button").forEach((b) => b.onclick = () => setMobileTab(b.dataset.go));
  document.addEventListener("keydown", (e) => {
    if (e.target.matches && e.target.matches("input, textarea, select")) return;
    if (S.view === "scene") return;          // the Scene view has its own keys (flow.js): Enter selects a card, Escape clears
    if (e.key === "Escape") { hideMenu(); S.arm = S.armWalk = null; $("#stage").classList.remove("arming"); return renderStage(); }
    if (e.ctrlKey && e.key === "z") { e.preventDefault(); undo(); }
    else if (e.ctrlKey && (e.key === "y" || (e.shiftKey && e.key === "Z"))) { e.preventDefault(); redo(); }
    else if (e.key === "ArrowRight" || e.key === "ArrowLeft") { e.preventDefault(); turn((e.key === "ArrowRight" ? 1 : -1) * (e.repeat ? 15 : 45)); }
    else if (e.key === "ArrowUp" || e.key === "ArrowDown") { e.preventDefault(); zoomAt(e.key === "ArrowUp" ? 1.15 : 1 / 1.15); }
    else if (e.key === " ") { e.preventDefault(); play(); }
    else if (e.key === "," || e.key === ".") setTime(S.time + (e.key === "." ? 1 : -1));
    else if (e.key === "]") select(Math.min(S.scene.steps.length - 1, S.sel + 1));
    else if (e.key === "[") select(Math.max(0, S.sel - 1));
    else if (e.key === "Delete" && !readonly()) del();
  });
  window.addEventListener("resize", () => { renderStage(); renderTimeline(); });
  document.body.dataset.tab = "stage";
  S.time = 0;
  render(); renderClock(); runCheck(); renderCrash();
}
init().catch((e) => { document.body.prepend(el("pre", { id: "fatal", style: "color:#e5534b;padding:12px" }, "Scene Studio failed to start: " + e.stack)); });

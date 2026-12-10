// Editing a disc scene (plan 011 item 5.4): small step edits in the Scene view, Save with a tagline, History with Restore,
// "Show original", change marks and the map picker's rings. Loaded after flow.js, which calls the hooks below
// (editOpenMap, editEntries, editRowText, editWire, editProps, editBarEl, editActorMarked, editPlayInfo) and which owns F, el, toast.
// The studio computes no anchor and parses no game format: every list, anchor and hash comes from tof-re through
// /api/edited, /api/projects/<name>/save|restore|history and /api/mapstatus (docs/SPEC.md, "Editing a disc scene").
// The one exception is the static demo, which has no server: there demo.js answers these calls for the invented Demo square.
"use strict";

const E = { on: false, ready: null, projects: [], enabled: [], project: null, map: null, view: null, error: null, original: false,
  edits: [], sel: null, busy: 0, seq: 0, status: null, naming: false, nameErr: "" };
const EDIT_STORE = "sceneStudio.edits", PROJECT_STORE = "sceneStudio.project";
const PROJECT_OK = /^[A-Za-z0-9_ -]{1,64}$/, PROJECT_DEVICE = /^(CON|PRN|AUX|NUL|COM[0-9]|LPT[0-9])$/i;
const MARK_WORD = { edited: "edited", new: "new" };
const WAIT_MAX = 3600, TEXT_MAX = 200, TAGLINE_MAX = 60;
// The server takes what Python's str.isprintable() takes: no control, format or unassigned characters and no
// separator but the ASCII space (a pasted no-break space would otherwise pass here and fail there).
const NOT_PRINTABLE = /[\p{C}\p{Zl}\p{Zp}]|(?! )\p{Zs}/u;

const mapKey = (id) => (String(id) === "demo" ? "demo" : "0x" + parseInt(String(id), 16).toString(16));          // "demo": the static demo's invented map
const projectNameOk = (n) => typeof n === "string" && PROJECT_OK.test(n) && n.trim() === n && !PROJECT_DEVICE.test(n);
const isMessageStep = (st) => !!st && st.op === "script" && /^x15 \d+ \w+ 0$/.test(st.src || "");
const hasSaved = (name) => E.projects.some((p) => p.name === name);

async function editFetch(path, body) {
  if (STATIC_DEMO) return demoFetch(path, body);          // demo.js: no server on the static demo
  try {
    const r = await fetch("/api/" + path, body === undefined ? {} : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    return { ok: r.ok, status: r.status, body: await r.json().catch(() => ({})) };
  } catch (e) { return { ok: false, status: 0, body: { error: "the studio server did not answer: " + e.message } }; }
}

// ---------- unsaved edits: in the browser, per (project, map), until Save ----------
const editsKey = () => E.project + "\n" + E.map;
function readStore() { try { return JSON.parse(localStorage.getItem(EDIT_STORE) || "{}") || {}; } catch (e) { return {}; } }
function loadEdits() { const l = E.project && E.map ? readStore()[editsKey()] : null; return Array.isArray(l) ? l : []; }
function persistEdits() {
  const all = readStore();
  if (E.edits.length) all[editsKey()] = E.edits; else delete all[editsKey()];
  localStorage.setItem(EDIT_STORE, JSON.stringify(all));
}
function dropProjectEdits(name) {          // after a Restore: the saved list under them changed
  const all = readStore();
  for (const k of Object.keys(all)) if (k.startsWith(name + "\n")) delete all[k];
  localStorage.setItem(EDIT_STORE, JSON.stringify(all));
}

// ---------- the edited view (what the server's /api/edited answered) ----------
const viewDoc = () => E.view && E.view.doc;
// Editing is offered only on the script file tof-re's change lists use (doc.base.s5); other views stay read only.
const sameScript = () => { const v = typeof flowView === "function" ? flowView() : null, d = viewDoc(); return !!(v && d && d.base && Number(v.s5) === Number(d.base.s5)); };
const editActive = () => E.on && !E.original && !!E.view && sameScript();
const trackKey = (h) => (h.name === "entry" ? viewDoc().entry : h.name);
const docSteps = (track) => { const d = viewDoc(); return track === d.entry ? d.steps : (d.tracks || {})[track]; };
const marksOf = (track) => (E.view.report.marks || {})[track] || null;
const changeAt = (track, idx) => (E.view.changes || []).find((c) => c.at && c.at.track === track && c.at.index === idx);
const actorId = (track) => (viewDoc() && track === viewDoc().entry ? "entry" : String(track).split(".")[0]);
function editActorMarked(id) {
  if (!editActive()) return false;
  return Object.entries(E.view.report.marks || {}).some(([t, m]) => actorId(t) === id && (m.deleted.length || m.steps.some((r) => r.mark)));
}

function describeStep(st) {
  if (!st) return "";
  if (st.op === "wait") return "wait " + st.frames + " frames";
  if (st.op === "script") return st.src;
  if (st.op === "native") return st.id + "(" + (st.args || []).join(", ") + ")";
  return st.op;
}

// The entries of one handler's step list, in order: {s: timeline step, orig, track, doc, mark, by, deleted}. Without the edited view
// this is just the extracted steps; with it, changed steps carry their mark and deleted ones stay in place.
function editEntries(h) {
  if (!editActive()) return h.steps.map((s) => ({ s, orig: s.i }));
  const track = trackKey(h), steps = docSteps(track) || [], mk = marksOf(track);
  if (!mk) return h.steps.map((s) => ({ s, orig: s.i, track, doc: steps[s.i] }));
  const byOrig = new Map(h.steps.map((s) => [s.i, s])), items = [];
  let last = -1;
  mk.steps.forEach((row, k) => {
    if (row.orig === null || row.orig === undefined) {          // a step a project added (not offered here yet, but a saved project may have one)
      items.push({ key: last + 0.5, en: { s: { i: null, op: steps[k].op, class: "unclassified", text: describeStep(steps[k]) }, orig: null, track, doc: steps[k], mark: "new", by: row.by } });
      return;
    }
    last = row.orig;
    items.push({ key: row.orig, en: { s: byOrig.get(row.orig) || { i: row.orig, op: "?", class: "unclassified", text: "step " + row.orig }, orig: row.orig, track, doc: steps[k], mark: row.mark, by: row.by } });
  });
  for (const d of mk.deleted) items.push({ key: d.orig, en: { s: byOrig.get(d.orig) || { i: d.orig, op: "?", class: "unclassified", text: "step " + d.orig }, orig: d.orig, track, deleted: true, by: d.by } });
  return items.sort((a, b) => a.key - b.key).map((x) => x.en);
}

// What a step the user changed now says (null for an untouched step).
function editRowText(en) {
  if (!en.mark || en.deleted) return null;
  if (en.mark === "new") return { reading: "new: " + describeStep(en.doc), raw: describeStep(en.doc) };
  const ch = changeAt(en.track, en.orig);
  if (ch && ch.op === "message") return { reading: "“" + String(ch.text).split("|").join(" / ") + "”", raw: "was: " + en.s.text };
  if (ch && ch.op === "replace") return { reading: describeStep(en.doc), raw: "was: " + (en.s.reading || en.s.text) };
  return { reading: "window resized to fit the new text", raw: en.s.text };          // the n13 window step before a reworded message
}

// A row of the step list becomes selectable (click or Enter) when editing is on; marks are drawn by flow.js from en.mark / en.deleted.
function editWire(li, en) {
  if (en.mark) li.classList.add("mk-" + en.mark);
  if (en.deleted) li.classList.add("mk-deleted");
  if (en.by) li.dataset.by = String(en.by).replace(/\.json$/, "");
  if (!editActive() || en.orig === null || en.orig === undefined) return;
  li.classList.add("pick"); li.tabIndex = 0; li.dataset.track = en.track; li.dataset.orig = en.orig;
  if (E.sel && E.sel.track === en.track && E.sel.orig === en.orig) li.classList.add("cur");
  const go = (e) => { if (e.target.closest && e.target.closest("button, a, input, textarea")) return; editSelect(en.track, en.orig); };
  li.addEventListener("click", go);
  li.addEventListener("keydown", (e) => { if ((e.key === "Enter" || e.key === " ") && e.target === li) { e.preventDefault(); editSelect(en.track, en.orig); } });
}

function editRerender() {          // redraw the Scene view and keep both scroll positions
  const sc = $("#flowScroll"), sd = $("#flowSide"), a = sc ? [sc.scrollLeft, sc.scrollTop] : [0, 0], b = sd ? sd.scrollTop : 0;
  renderFlow();
  const sc2 = $("#flowScroll"), sd2 = $("#flowSide");
  if (sc2) { sc2.scrollLeft = a[0]; sc2.scrollTop = a[1]; }
  if (sd2) sd2.scrollTop = b;
}

function editSelect(track, orig) {
  E.sel = E.sel && E.sel.track === track && E.sel.orig === orig ? null : { track, orig };
  if (F.all) renderFlowSide(); else renderActorPanel();
  const li = document.querySelector('#flowSide li.pick[data-track="' + track + '"][data-orig="' + orig + '"]');
  if (li) li.classList.toggle("cur", !!E.sel);
}

// ---------- loading ----------
async function editInit() {
  const r = await editFetch("projects");
  if (!r.ok) return;
  E.on = true; E.projects = r.body.projects || []; E.enabled = r.body.enabled || [];
  const stored = localStorage.getItem(PROJECT_STORE);
  E.project = projectNameOk(stored) ? stored : null;
}
E.ready = editInit();

async function editOpenMap(m) {
  await E.ready;
  if (!E.on) return;
  Object.assign(E, { map: mapKey(m.map), view: null, error: null, original: false, sel: null, naming: false, nameErr: "" });
  E.edits = loadEdits();
  await editReload(true);
}

async function editReload(quiet) {
  const seq = ++E.seq;
  if (!E.project || !F.data) { E.view = null; E.error = null; if (!quiet) editRerender(); return; }
  E.busy++; if (!quiet) editRerender();
  const r = await editFetch("edited", { map: E.map, project: E.project, edits: E.edits });
  E.busy--;
  if (seq !== E.seq) return;
  E.view = r.ok ? r.body : null; E.error = r.ok ? null : (r.body.error || "tof-re could not make the edited view");
  if (!quiet) editRerender();
}

async function editRefreshProjects() {
  const r = await editFetch("projects");
  if (r.ok) { E.projects = r.body.projects || []; E.enabled = r.body.enabled || []; }
  E.status = null;
}

function setProject(name) {
  E.project = name; E.sel = null; E.naming = false; E.nameErr = "";
  if (name) localStorage.setItem(PROJECT_STORE, name); else localStorage.removeItem(PROJECT_STORE);
  E.edits = loadEdits();
  return editReload();
}

async function editPush(op) {
  E.edits = E.edits.filter((e) => !(e.track === op.track && e.index === op.index));          // a later edit on a step supersedes the earlier one
  E.edits.push(op); persistEdits();
  await editReload();
}

// ---------- the step panel: what can be done to the selected step ----------
function stepInfo(track, orig) {
  const mk = marksOf(track), steps = docSteps(track) || [];
  if (!mk) return steps[orig] ? { doc: steps[orig], mark: null } : null;
  const gone = mk.deleted.find((d) => d.orig === orig);
  if (gone) return { deleted: true, by: gone.by };
  const k = mk.steps.findIndex((r) => r.orig === orig);
  return k < 0 ? null : { doc: steps[k], mark: mk.steps[k].mark, by: mk.steps[k].by };
}

function editProps() {
  if (!editActive()) return null;
  const box = el("section", { class: "eprops", "aria-label": "Edit a step" });
  if (!E.sel) { box.append(el("p", { class: "psub" }, "Click a step to reword a message, change a wait or delete it.")); return box; }
  const { track, orig } = E.sel, info = stepInfo(track, orig), v = flowView(), h = v.handlers.find((x) => trackKey(x) === track);
  const ts = h && h.steps.find((s) => s.i === orig);
  if (!info || !ts) { E.sel = null; return null; }
  box.append(el("div", { class: "phead" }, el("h3", {}, "Step " + (orig + 1) + " of " + (h ? h.name : track)),
    el("button", { class: "pclose", type: "button", "aria-label": "Close", title: "Close", onclick: () => editSelect(track, orig) }, icon("close"))));
  box.append(el("p", { class: "psub" }, ts.reading || ts.text));
  const busy = !!E.busy, done = (op) => () => { E.sel = { track, orig }; return editPush(op); };
  const act = (label, op, attrs = {}) => el("button", { class: "small", type: "button", disabled: busy || attrs.disabled ? "" : null, title: attrs.title || null, onclick: done(op) }, label);
  const revert = () => act("Revert this step", { op: "revert", track, index: orig });
  if (!E.project) { box.append(el("p", { class: "psub" }, "Choose or start a project above to make changes.")); return box; }
  if (info.deleted) {
    box.append(el("p", { class: "psub mkline mk-deleted" }, "Deleted by your project."), el("div", { class: "erow" }, revert()));
    return box;
  }
  const doc = info.doc;
  if (info.mark) box.append(el("p", { class: "psub mkline mk-" + info.mark }, info.mark === "edited" ? "You changed this step." : "A project added this step."));
  if (doc.op === "wait") {
    const inp = el("input", { type: "number", min: 1, max: WAIT_MAX, step: 1, value: doc.frames, "aria-label": "Frames to wait" });
    const msg = el("span", { class: "emsg" });
    const go = el("button", { class: "small primary", type: "button", onclick: () => {
      const n = Number(inp.value);
      if (!Number.isInteger(n) || n < 1 || n > WAIT_MAX) { msg.textContent = "Use a whole number from 1 to " + WAIT_MAX + "."; return; }
      if (n === doc.frames) { msg.textContent = "That is the wait already."; return; }
      done({ op: "replace", track, index: orig, steps: [{ op: "wait", frames: n }] })();
    } }, "Change wait");
    if (busy) go.disabled = true;
    box.append(el("label", { class: "elabel" }, "Wait (frames, 60 a second)"), el("div", { class: "erow" }, inp, go), msg);
  } else if (isMessageStep(doc)) {
    const ch = changeAt(track, orig), ta = el("textarea", { rows: 3, maxlength: TEXT_MAX, "aria-label": "New text for this message" }, "");
    ta.value = ch && ch.op === "message" ? ch.text : "";
    const msg = el("span", { class: "emsg" });
    const go = el("button", { class: "small primary", type: "button", onclick: () => {
      const t = ta.value;
      if (!t.trim() || t.length > TEXT_MAX || NOT_PRINTABLE.test(t)) { msg.textContent = "Write 1 to " + TEXT_MAX + " characters on one line (| starts a new line)."; return; }
      done({ op: "message", track, index: orig, text: t })();
    } }, "Reword");
    if (busy) go.disabled = true;
    box.append(el("label", { class: "elabel" }, "New text"), ta,
      el("p", { class: "help" }, "| starts a new line, quotes are fine. The game's own text is not shown here; tof-re sizes the window."),
      el("div", { class: "erow" }, go), msg);
  }
  const isLabel = doc.op === "label";
  box.append(el("div", { class: "erow" },
    act("Delete step", { op: "delete", track, index: orig }, { disabled: isLabel, title: isLabel ? "A label is a jump target: deleting it would break the script." : null }),
    info.mark === "edited" ? revert() : null));
  if (isLabel) box.append(el("p", { class: "help" }, "A label is a jump target, so it cannot be deleted."));
  return box;
}

// ---------- the project bar under the Scene view's summary ----------
function editBarEl() {
  if (!E.on) return null;
  const bar = el("div", { class: "sbproj", id: "editBar" });
  const sel = el("select", { id: "projSel", "aria-label": "Project" });
  sel.append(el("option", { value: "" }, "No project"));
  const names = E.projects.map((p) => p.name);
  if (E.project && !names.includes(E.project)) names.push(E.project);
  for (const n of names) sel.append(el("option", { value: n }, n + (hasSaved(n) ? "" : " (new, not saved yet)")));
  sel.append(el("option", { value: "\u0001new" }, "New project…"));
  sel.value = E.naming ? "\u0001new" : E.project || "";
  sel.onchange = () => {
    if (sel.value === "\u0001new") { E.naming = true; E.nameErr = ""; editRerender(); const i = $("#projNew"); if (i) i.focus(); }
    else { E.naming = false; setProject(sel.value || null); }
  };
  bar.append(el("label", { class: "plabel" }, "Project ", sel));
  if (E.naming || (!E.project && !E.projects.length)) {
    const inp = el("input", { id: "projNew", placeholder: "Name your project", maxlength: 64, "aria-label": "New project name" });
    const go = () => {
      const n = inp.value.trim();
      if (!projectNameOk(n)) { E.nameErr = "Use letters, digits, space, _ and - (1 to 64); not a device name like CON."; return editRerender(); }
      setProject(n);
    };
    inp.addEventListener("keydown", (e) => { if (e.key === "Enter") go(); });
    bar.append(inp, el("button", { class: "small", type: "button", id: "projStart", onclick: go }, "Start"));
    if (E.nameErr) bar.append(el("span", { class: "emsg" }, E.nameErr));
  }
  const active = editActive(), n = E.edits.length;
  if (E.view || E.original) bar.append(el("button", { class: "tertiary", id: "showOrig", type: "button", "aria-pressed": E.original ? "true" : "false",
    title: STATIC_DEMO ? "Switch between your edited scene and the read-only original" : "Switch between your edited scene and the read-only original from your disc",
    onclick: () => { E.original = !E.original; E.sel = null; editRerender(); } }, E.original ? "Show my edits" : "Show original"));
  if (E.project) {
    bar.append(el("span", { class: "unsaved", id: "unsaved" }, E.busy ? "Updating…" : n ? n + (n === 1 ? " unsaved edit" : " unsaved edits") : "no unsaved edits"));
    bar.append(el("button", { class: "secondary", id: "saveBtn", type: "button", disabled: n && !E.busy ? null : "", onclick: openSaveDialog }, "Save…"));
    if (n) bar.append(el("button", { class: "tertiary", id: "discardBtn", type: "button", onclick: () => {
      if (confirm("Throw away your " + n + " unsaved " + (n === 1 ? "edit" : "edits") + " on this map?")) { E.edits = []; persistEdits(); editReload(); } } }, "Discard"));
    if (hasSaved(E.project)) bar.append(el("button", { class: "tertiary", id: "histBtn", type: "button", onclick: openHistory }, "History"));
  }
  bar.append(el("span", { class: "grow" }));
  const v = typeof flowView === "function" ? flowView() : null, d = viewDoc();
  if (E.error) bar.append(el("span", { class: "emsg", id: "editNote" }, "Editing is not available here: " + E.error));
  else if (E.view && v && d && !sameScript()) bar.append(el("span", { class: "enote", id: "editNote" }, "Editing is available for script file " + d.base.s5 + " of this map; this one is read only."));
  else if (E.original) bar.append(el("span", { class: "enote", id: "editNote" }, STATIC_DEMO ? "The original, read only." : "The original from your disc, read only."));
  else if (active) bar.append(el("span", { class: "enote mkkey", id: "editNote" }, el("i", { class: "kd mk-edited" }), "edited ", el("i", { class: "kd mk-new" }), "new ",
    el("i", { class: "kd mk-gone" }), "deleted"));
  return bar;
}

// ---------- Save, with a tagline ----------
function openSaveDialog() {
  const d = $("#saveDialog"), n = E.edits.length;
  $("#saveInfo").textContent = "Project " + E.project + ": " + n + (n === 1 ? " change" : " changes") + " on map " + E.map + ". Every save is kept; you can restore any of them later.";
  $("#saveTagline").value = ""; $("#saveErr").textContent = ""; $("#saveOk").disabled = false;
  d.showModal(); $("#saveTagline").focus();
}
async function doSave() {
  const tag = $("#saveTagline").value.trim(), err = $("#saveErr");
  if (!tag || tag.length > TAGLINE_MAX || NOT_PRINTABLE.test(tag)) { err.textContent = "Give this version a name of 1 to " + TAGLINE_MAX + " characters, on one line."; return; }
  $("#saveOk").disabled = true; err.textContent = "";
  const r = await editFetch("projects/" + encodeURIComponent(E.project) + "/save", { map: E.map, edits: E.edits, tagline: tag });
  $("#saveOk").disabled = false;
  if (!r.ok) { err.textContent = r.body.error || "tof-re refused to save (" + r.status + ")"; return; }
  if (r.body.message) { err.textContent = "Nothing to save: every change on this map was reverted. Use History to go back to an earlier version."; return; }
  E.edits = []; persistEdits();
  $("#saveDialog").close();
  toast(r.body.saved ? "Saved " + E.project + " (" + r.body.hash.slice(0, 8) + ")" : "Nothing new: that is already the saved version.");
  await editRefreshProjects(); await editReload();
}

// ---------- History with Restore ----------
async function openHistory() {
  const d = $("#histDialog"), list = $("#histList"), msg = $("#histMsg");
  $("#histTitle").textContent = "History of " + E.project; list.textContent = ""; msg.textContent = "Reading…";
  if (!d.open) d.showModal();
  const r = await editFetch("projects/" + encodeURIComponent(E.project) + "/history");
  if (!r.ok) { msg.textContent = r.body.error || "could not read the history"; return; }
  msg.textContent = "Every save is kept. Restoring makes an older one current again and deletes nothing.";
  const rows = r.body.rows.slice().reverse(), curIdx = rows.findIndex((x) => x.hash === r.body.current);          // newest first; "current" on the newest row with that hash
  rows.forEach((row, i) => {
    const when = new Date(row.date), date = isNaN(when) ? String(row.date) : when.toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
    const li = el("li", { class: "hrow2" + (i === curIdx ? " current" : ""), "data-hash": row.hash });
    li.append(el("div", { class: "hmain" }, el("span", { class: "htag" }, row.tagline), i === curIdx ? el("span", { class: "hcur" }, "current") : null),
      el("div", { class: "hsub" }, date + " · " + (row.maps || []).join(", ") + (row.restore_of ? " · restored an earlier version" : "") + (row.imported_from ? " · imported" : "")));
    if (i !== curIdx) li.append(el("button", { class: "small restore", type: "button", onclick: () => doRestore(row) }, "Restore"));
    list.append(li);
  });
}
async function doRestore(row) {
  if (E.edits.length && !confirm("Restoring replaces the saved list under your " + E.edits.length + " unsaved edits on this map, so they will be thrown away. Restore anyway?")) return;
  const r = await editFetch("projects/" + encodeURIComponent(E.project) + "/restore", { hash: row.hash });
  if (!r.ok) { $("#histMsg").textContent = r.body.error || "could not restore"; return; }
  E.edits = []; dropProjectEdits(E.project); E.sel = null;
  toast("Restored “" + row.tagline + "”");
  await editRefreshProjects(); await editReload();
  if ($("#histDialog").open) openHistory();
}

// ---------- the map picker's rings (plan 011 D15: amber edited, green new, red conflict) ----------
async function editLoadStatus() {
  await E.ready;
  if (!E.on) return;
  const r = await editFetch("mapstatus" + (E.project ? "?project=" + encodeURIComponent(E.project) : ""));
  E.status = r.ok ? r.body.maps || {} : {};
}
function mapRing(m) {
  const st = E.on && E.status && E.status[mapKey(m.map)];
  const flags = st ? ["conflict", "edited", "new"].filter((k) => st[k]) : [];          // conflict wins the colour
  return flags.length ? { colour: flags[0], flags } : null;
}

// ---------- Play from here previews with your mods ----------
function editPlayInfo() {
  return { project: E.on && E.project && hasSaved(E.project) ? E.project : undefined, unsaved: E.on && E.edits.length > 0 };
}

function wireEdit() {
  $("#saveOk").onclick = doSave;
  $("#saveCancel").onclick = () => $("#saveDialog").close();
  $("#saveTagline").addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); doSave(); } });
  $("#histClose").onclick = () => $("#histDialog").close();
}
wireEdit();

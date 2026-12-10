// Static demo only (GitHub Pages, no server): a stand-in for the editing API on the invented "Demo square", so the
// demo shows and runs the same editing UI as the local studio. Nothing here is used when the page is served from
// localhost: there every list, anchor, mark and hash comes from tof-re (docs/SPEC.md, "Editing a disc scene").
//
// It mirrors tof-re tools/scene/changes.py for one project and the edit ops the editor offers (message, replace,
// delete, revert): the last change on a step wins and revert drops it; a message marks its step edited and, when the
// step before it is an n13 window step, that step too ("window resized"); a replace puts its steps in, marked edited;
// a delete leaves the step out and lists it under `deleted`; tracks without a change get no marks. Projects, versions
// and history live in this browser's localStorage. Hashes here are FNV-1a 64 (16 hex digits), not tof-re's SHA-256:
// a demo version never leaves the browser. No game data: the base document is the hand-written mock.
"use strict";

const DEMO_MAP = "demo", DEMO_STORE = "sceneStudio.demoProjects";

// The demo's change list for one map: [{op, at: {track, index}, text | steps}], at most one per step, in edit order.
function demoMakeList(start, edits) {
  let list = (start || []).map((c) => structuredClone(c));
  for (const e of edits || []) {
    list = list.filter((c) => !(c.at.track === e.track && c.at.index === e.index));
    if (e.op === "revert") continue;
    const ch = { op: e.op, at: { track: e.track, index: e.index } };
    if (e.op === "message") ch.text = e.text;
    if (e.op === "replace") ch.steps = structuredClone(e.steps);
    list.push(ch);
  }
  return list;
}

// tof-re `changes apply` for one list `by` (a list name) on the base document -> {doc, report: {marks}}.
function demoApply(base, list, by) {
  const doc = structuredClone(base), entry = base.entry;
  const tracks = Object.assign({ [entry]: base.steps }, base.tracks || {});
  const fate = new Map(list.map((c, i) => [c.at.track + "\n" + c.at.index, Object.assign({ i }, c)]));
  const resize = new Set();
  for (const c of fate.values()) {
    if (c.op !== "message") continue;
    const prev = c.at.index ? tracks[c.at.track][c.at.index - 1] : null;
    if (prev && prev.op === "native" && prev.id === "n13") resize.add(c.at.track + "\n" + (c.at.index - 1));          // used only when that step has no change of its own
  }
  const marks = {};
  for (const [track, steps] of Object.entries(tracks)) {
    const out = [], rows = [], deleted = [];
    const put = (news, orig, mark) => { for (const s of news) { out.push(s); rows.push({ orig, mark, by: mark ? by : null }); } };
    steps.forEach((st, idx) => {
      const f = fate.get(track + "\n" + idx);
      if (!f) put([structuredClone(st)], idx, resize.has(track + "\n" + idx) ? "edited" : null);
      else if (f.op === "replace") put(structuredClone(f.steps), idx, "edited");
      else if (f.op === "message") put([{ op: "script", src: "x15 " + (f.text.length + 1) + " p1_c" + f.i + "_m 0" }], idx, "edited");
      else deleted.push({ orig: idx, by });
    });
    if (deleted.length || rows.some((r) => r.mark)) marks[track] = { steps: rows, deleted };
    if (track === entry) doc.steps = out; else doc.tracks[track] = out;
  }
  return { doc, report: { marks } };
}

function demoHash(text) {          // FNV-1a 64 -> 16 lowercase hex digits
  let h = 0xcbf29ce484222325n;
  for (const b of new TextEncoder().encode(text)) h = BigInt.asUintN(64, (h ^ BigInt(b)) * 0x100000001b3n);
  return h.toString(16).padStart(16, "0");
}

// ---------- the API answers (shape as docs/SPEC.md; only map "demo" can be edited) ----------
function demoRead() { try { return JSON.parse(localStorage.getItem(DEMO_STORE) || "{}") || {}; } catch (e) { return {}; } }
function demoWrite(all) { localStorage.setItem(DEMO_STORE, JSON.stringify(all)); }
const demoCurrent = (p) => (p && p.current ? p.versions[p.current] : []);
let demoBase = null;
async function demoBaseDoc() {
  if (!demoBase) {
    const r = await fetch("api/demo_doc.json", { cache: "no-cache" });
    demoBase = r.ok ? await r.json() : null;
  }
  return demoBase;
}

async function demoFetch(path, body) {
  const ok = (b) => ({ ok: true, status: 200, body: b }), bad = (status, error) => ({ ok: false, status, body: { error } });
  const all = demoRead(), [route, q] = path.split("?"), parts = route.split("/");
  if (route === "projects") return ok({ projects: Object.keys(all).sort().map((name) => ({ name })), enabled: [] });
  if (route === "mapstatus") {
    const name = new URLSearchParams(q || "").get("project"), p = all[name];
    return ok({ enabled: p ? [name] : [], maps: p && demoCurrent(p).length ? { [DEMO_MAP]: { edited: true, new: false, conflict: false, projects: [name] } } : {} });
  }
  if (route === "edited") {
    if (body.map !== DEMO_MAP) return bad(400, "on the demo site only the Demo square can be edited");
    const base = await demoBaseDoc();
    if (!base) return bad(502, "the demo's base document is missing");
    const list = demoMakeList(demoCurrent(all[body.project]), body.edits);
    return ok(Object.assign(demoApply(base, list, body.project + ".json"), { changes: list }));
  }
  const name = decodeURIComponent(parts[1] || ""), p = all[name];
  if (parts[0] === "projects" && parts[2] === "history") {
    if (!p) return bad(404, "no project " + name);
    return ok({ rows: p.history, current: p.current });
  }
  if (parts[0] === "projects" && parts[2] === "save") {
    if (body.map !== DEMO_MAP) return bad(400, "on the demo site only the Demo square can be edited");
    const list = demoMakeList(demoCurrent(p), body.edits);
    if (!list.length) return ok({ hash: null, saved: false, message: "nothing to save" });
    const h = demoHash(JSON.stringify(list)), proj = p || { versions: {}, history: [], current: null };
    if (proj.current === h) return ok({ hash: h, saved: false, unchanged: true });
    proj.versions[h] = list; proj.current = h;
    proj.history.push({ hash: h, date: new Date().toISOString(), tagline: body.tagline, maps: [DEMO_MAP] });
    all[name] = proj; demoWrite(all);
    return ok({ hash: h, saved: true });
  }
  if (parts[0] === "projects" && parts[2] === "restore") {
    const row = p && p.history.find((r) => r.hash === body.hash);
    if (!row) return bad(404, "no such version");
    if (p.current !== row.hash) {          // as tof-re: restoring the current version records nothing
      p.current = row.hash;
      p.history.push({ hash: row.hash, date: new Date().toISOString(), tagline: "restored " + row.hash, maps: row.maps, restore_of: row.hash });
      demoWrite(all);
    }
    return ok({ restored: true, hash: row.hash });
  }
  return bad(404, "not on the demo site");
}

if (typeof module !== "undefined") module.exports = { demoMakeList, demoApply, demoHash };

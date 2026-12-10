// Scene view of one map's event script (plan 011 item 2.2). Loaded after app.js, which owns $, el, svg, S, setView and toast.
// Overview: one calm card per actor (below). "Show all events": the detailed event diagram (this first half). The data is tof-re's timeline (GET /api/timeline/<map>): classes, lengths and links are computed
// there; this file only lays them out and draws them. No game format is parsed here.
"use strict";

// Class colours reuse the editor's palette: Camera blue, cast orange, the green of "verified", Text purple. Flow is
// the dark plumbing colour so it recedes; unclassified is a neutral grey so unknowns read as unknown.
const FLOW_CLASSES = [
  ["stage", "Camera & screen", "camera, fades, waits", "#7f9bd0"],
  ["character", "Characters", "place, set", "#cfa06d"],
  ["actor", "Movement", "turn, walk", "#7fb386"],
  ["dialogue", "Dialogue", "windows, messages", "#b79ac2"],
  ["flow", "Logic", "starts, flags, jumps, map changes", "#606b7e"],
  ["unclassified", "Not read yet", "steps the studio cannot name yet", "#9aa1ad"],
];
const FLOW_CLASS_COLOUR = Object.fromEntries(FLOW_CLASSES.map((c) => [c[0], c[3]]));
const FLOW_KINDS = {            // link kind -> look: start solid, fire dotted, jump dashed, map solid green (ends at a tag)
  start: { colour: "#aab1bd", dash: "", label: "start an event" },
  fire: { colour: "#e6a15a", dash: "2 4", label: "fire an event" },
  jump: { colour: "#b48ead", dash: "7 4", label: "jump into an event" },
  map: { colour: "#57ab5a", dash: "", label: "change map" },
};
const FLOW_BOX = { pad: 28, top: 44, colGap: 110, rowGap: 10, head: 18, pitchX: 6, pitchY: 10, bandW: 5, bandH: 9,
  minW: 92, perFrame: 0.6, stubW: 70, stubH: 22, tagW: 104, tagH: 18, tagGap: 4, maxColH: 1500, subGap: 40 };
const F = { map: null, data: null, vi: 0, all: false, sel: null, openH: null, model: null, bgOpen: false, pinned: null, hover: null, req: 0, error: null, moments: null };

// Pure layout: handlers become boxes in columns by link depth from "entry"; the same input always gives the same boxes.
function flowLayout(view) {
  const B = FLOW_BOX, handlers = view.handlers || [], links = view.links || [];
  const nodes = handlers.map((h) => ({ name: h.name, h, stub: false }));
  const byName = new Map(nodes.map((n) => [n.name, n]));
  const stub = (name) => { if (!byName.has(name)) { const n = { name, h: null, stub: true }; nodes.push(n); byName.set(name, n); } };
  for (const l of links) { stub(l.from); if (l.kind !== "map") stub(l.to); }      // a target outside this file: a small stub box
  const out = new Map();
  for (const l of links) if (l.kind !== "map") { if (!out.has(l.from)) out.set(l.from, []); out.get(l.from).push(l.to); }
  const depth = new Map(), root = byName.has("entry") ? "entry" : nodes.length ? nodes[0].name : null;
  if (root !== null) {
    depth.set(root, 0);
    for (let q = [root], i = 0; i < q.length; i++) {
      for (const t of out.get(q[i]) || []) if (!depth.has(t)) { depth.set(t, depth.get(q[i]) + 1); q.push(t); }
    }
  }
  const reached = Math.max(-1, ...depth.values());
  const lastCol = nodes.some((n) => !depth.has(n.name)) ? reached + 1 : reached;
  for (const n of nodes) { n.depth = depth.has(n.name) ? depth.get(n.name) : reached + 1; }
  const cols = Array.from({ length: lastCol + 1 }, () => []);
  for (const n of nodes) cols[n.depth].push(n);
  for (const n of nodes) {          // box size: width follows the handler's frames; the bands wrap into rows inside it
    if (n.stub) { n.w = B.stubW; n.h2 = B.stubH; n.perRow = 0; n.rows = 0; continue; }
    n.w = Math.max(B.minW, Math.round(n.h.frames * B.perFrame));
    n.perRow = Math.max(1, Math.floor((n.w - 8) / B.pitchX));
    n.rows = Math.ceil(n.h.steps.length / n.perRow);
    n.h2 = B.head + (n.rows ? n.rows * B.pitchY + 6 : 4);
  }
  let x = B.pad, height = B.top;
  for (const col of cols) {
    let y = B.top, width = 0;          // a long column wraps into side-by-side sub-columns, so the picture stays wide, not endless
    for (const n of col) {
      if (y > B.top && y + n.h2 > B.top + B.maxColH) { height = Math.max(height, y); x += width + B.subGap; y = B.top; width = 0; }
      n.x = x; n.y = y; y += n.h2 + B.rowGap; width = Math.max(width, n.w);
    }
    height = Math.max(height, y);
    x += width + B.colGap;
  }
  const tagX = x;          // map tags stand in a column after the last one
  const edges = links.map((l, i) => ({ i, l, from: byName.get(l.from) }));
  const tags = edges.filter((e) => e.l.kind === "map");
  tags.sort((a, b) => a.from.y - b.from.y || a.i - b.i);
  let ty = B.top;
  for (const t of tags) { t.x = tagX; t.y = ty = Math.max(ty, t.from.y); ty += B.tagH + B.tagGap; }
  for (const e of edges) {
    const f = e.from, sx = f.x + f.w, sy = f.y + B.head / 2;
    if (e.l.kind === "map") { e.d = bez(sx, sy, e.x, e.y + B.tagH / 2); continue; }
    const t = byName.get(e.l.to);
    e.to = t;
    if (t === f) e.d = "M" + sx + " " + sy + " C" + (sx + 44) + " " + (f.y - 34) + " " + (f.x + f.w / 2 + 24) + " " + (f.y - 34) + " " + (f.x + f.w / 2) + " " + f.y;
    else e.d = bez(sx, sy, t.x, t.y + B.head / 2);
  }
  const tagRight = tags.length ? tagX + B.tagW : 0;
  return { nodes, edges, tags, width: Math.max(x - B.colGap + B.pad, tagRight + B.pad), height: Math.max(height, ty) + B.pad };
}
function bez(sx, sy, tx, ty) {
  const c = Math.max(36, Math.abs(tx - sx) / 2);
  return "M" + sx + " " + sy + " C" + (sx + c) + " " + sy + " " + (tx - c) + " " + ty + " " + tx + " " + ty;
}

function flowDefs() {
  const defs = svg("defs");
  for (const [k, v] of Object.entries(FLOW_KINDS)) {
    const m = svg("marker", { id: "flowArrow-" + k, viewBox: "0 0 10 10", refX: 9, refY: 5, markerWidth: 7, markerHeight: 7, orient: "auto" });
    m.append(svg("path", { d: "M0 0 L10 5 L0 10 z", fill: v.colour }));
    defs.append(m);
  }
  const hatch = svg("pattern", { id: "flowHatch", width: 3, height: 3, patternUnits: "userSpaceOnUse", patternTransform: "rotate(45)" });
  hatch.append(svg("rect", { width: 1.2, height: 3, fill: "#0d1117", "fill-opacity": 0.7 }));
  defs.append(hatch);
  return defs;
}

function flowNodeEl(n, view) {
  const B = FLOW_BOX, g = svg("g", { class: "fnode" + (n.stub ? " stub" : ""), [n.stub ? "data-stub" : "data-handler"]: n.name });
  const title = svg("title");
  if (n.stub) {
    title.textContent = n.name + ": not in this script file (fired from here, defined elsewhere)";
    g.append(title, svg("rect", { x: n.x, y: n.y, width: n.w, height: n.h2, rx: 4, fill: "#15171b", stroke: "#5d636d", "stroke-dasharray": "3 3" }));
    const t = svg("text", { x: n.x + n.w / 2, y: n.y + 15, "text-anchor": "middle", class: "flabel muted" }); t.textContent = n.name; g.append(t);
    return g;
  }
  const h = n.h, right = n.x + n.w, bottom = n.y + n.h2;
  title.textContent = n.name + ": " + h.frames + " frames" + (h.open ? " or more (open: its length waits on the game)" : "") + ", " + h.steps.length + " steps";
  let d = "M" + n.x + " " + n.y + " H" + right;
  if (h.open) {            // a jagged right edge: the handler does not end on a clock
    for (let y = n.y, left = true; y < bottom; y += 6, left = !left) d += " L" + (left ? right - 5 : right) + " " + Math.min(bottom, y + 6);
  } else d += " V" + bottom;
  d += " H" + n.x + " Z";
  g.append(title, svg("path", { d, class: "fbox", fill: "#23272e", stroke: h.open ? "#d4a72c" : "#5d636d", "stroke-width": h.open ? 1.5 : 1 }));
  const t = svg("text", { x: n.x + 5, y: n.y + 13, class: "flabel" });
  t.textContent = n.name + " · " + h.frames + "f" + (h.open ? "+" : ""); g.append(t);
  h.steps.forEach((s, k) => {
    const bx = n.x + 4 + (k % n.perRow) * B.pitchX, by = n.y + B.head + Math.floor(k / n.perRow) * B.pitchY;
    g.append(svg("rect", { x: bx, y: by, width: B.bandW, height: B.bandH, fill: FLOW_CLASS_COLOUR[s.class] || FLOW_CLASS_COLOUR.unclassified,
      class: "band" + (s.inferred ? " inferred" : ""), "data-i": s.i, "data-class": s.class }));
    if (s.inferred) g.append(svg("rect", { x: bx, y: by, width: B.bandW, height: B.bandH, fill: "url(#flowHatch)", stroke: "#d7dae0", "stroke-width": 0.6,
      "stroke-dasharray": "2 1", "pointer-events": "none", class: "hatch" }));
  });
  return g;
}

function flowSvg(view) {
  const L = flowLayout(view), B = FLOW_BOX;
  const root = svg("svg", { id: "flowSvg", width: L.width, height: L.height, viewBox: "0 0 " + L.width + " " + L.height, role: "img",
    "aria-label": "Flow diagram of map " + view.map + ": " + view.handlers.length + " events, " + view.links.length + " links" });
  root.append(flowDefs());
  const edges = svg("g", { class: "fedges" });
  for (const e of L.edges) {
    const k = FLOW_KINDS[e.l.kind] || FLOW_KINDS.start, p = svg("path", { d: e.d, fill: "none", stroke: k.colour, "stroke-width": 1.4, "stroke-opacity": 0.75,
      "marker-end": "url(#flowArrow-" + (FLOW_KINDS[e.l.kind] ? e.l.kind : "start") + ")", class: "flink", "data-link": e.i, "data-kind": e.l.kind,
      "data-from": e.l.from, "data-to": e.l.to });
    if (k.dash) p.setAttribute("stroke-dasharray", k.dash);
    const t = svg("title"); t.textContent = e.l.from + " " + e.l.kind + " " + (e.l.kind === "map" ? "map " : "") + e.l.to; p.append(t);
    edges.append(p);
  }
  root.append(edges);
  for (const n of L.nodes) root.append(flowNodeEl(n, view));
  for (const t of L.tags) {
    const g = svg("g", { class: "ftag", "data-maptag": t.i, "data-to": t.l.to });
    g.append(svg("rect", { x: t.x, y: t.y, width: B.tagW, height: B.tagH, rx: 9, fill: "#15171b", stroke: FLOW_KINDS.map.colour }));
    const tx = svg("text", { x: t.x + B.tagW / 2, y: t.y + 13, "text-anchor": "middle", class: "flabel", fill: FLOW_KINDS.map.colour });
    tx.textContent = "→ map " + t.l.to; g.append(tx);
    root.append(g);
  }
  return root;
}


// ================= Scene view, overview: one quiet node per actor =================
// Everything below the detailed renderer. The overview groups events ("E8.10" belongs to actor "E8") into one node each; the
// detailed diagram above stays behind "Show all events" (it is also how DOM counts are verified). Plain words throughout.
const ACARD = { pad: 32, headY: 40, w: 232, hBase: 80, hChips: 108, gapY: 24, gapSub: 72, gapGroup: 96, gapRow: 64, rowsPer: 6, loop: 36 };
const FLOW_GROUPS = [["enter", "Starts when you enter"], ["talks", "Talks"], ["cuts", "Cutscenes"], ["leaves", "Leaves the map"], ["bg", "Background"]];
const ICONS = { arrow: "M3 8h10M9 4l4 4-4 4", close: "M4 4l8 8M12 4l-8 8", chevron: "M6 3l5 5-5 5" };
const icon = (name) => { const s = svg("svg", { class: "ico", width: 16, height: 16, viewBox: "0 0 16 16", fill: "none", stroke: "currentColor", "stroke-width": 1.5,
  "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true" }); s.append(svg("path", { d: ICONS[name] })); return s; };
const actorOf = (name) => String(name).split(".")[0];
const actorLabel = (id) => (id === "entry" ? "Map start" : id);
const natCmp = (a, b) => a.localeCompare(b, "en", { numeric: true });
const plural = (n, one, many) => n + " " + (n === 1 ? one : many || one + "s");
const classWord = (c) => (FLOW_CLASSES.find((x) => x[0] === c) || FLOW_CLASSES[5])[1];
const CLASS_NOUN = { stage: "camera", character: "characters", actor: "movement", dialogue: "talks" };

// Width the cards may use: the scroll area less the side panel (reserved even while it is closed, so selecting never re-flows) and a scrollbar.
function flowAvail() {
  const host = $("#flowScroll"), side = $("#flowSide"); let w = host ? host.clientWidth : 0;
  if (!w) return 1100;
  if (side && side.hidden && !matchMedia("(max-width: 900px)").matches) w -= 341;
  return Math.max(w - 17, 280);
}

// Pure: view -> actor nodes (counts, maps, group), aggregated actor-to-actor links and a position for each visible node.
// "Starts when you enter" holds the actors the map start reaches, in columns by link depth. The others fall into at most four
// plain groups, first match wins: has a map link, has dialogue, camera & screen frames >= 60, else Background (collapsed
// unless bgOpen). Within a group: frames descending, then label. Same input, same picture.
function actorModel(view, bgOpen, avail = flowAvail()) {
  const handlers = view.handlers || [], links = view.links || [], actors = new Map();
  const get = (id) => {
    if (!actors.has(id)) actors.set(id, { id, label: actorLabel(id), handlers: [], counts: {}, frames: 0, stageFrames: 0, open: false, maps: [], stub: false });
    return actors.get(id);
  };
  for (const h of handlers) {
    const a = get(actorOf(h.name)), c = h.counts || {};
    a.handlers.push(h); a.frames += h.frames; a.open = a.open || !!h.open;
    if (c.stage) a.stageFrames += h.frames;
    for (const [k, n] of Object.entries(c)) a.counts[k] = (a.counts[k] || 0) + n;
  }
  const agg = new Map();
  for (const l of links) {
    const f = get(actorOf(l.from));
    if (l.kind === "map") { if (!f.maps.includes(l.to)) f.maps.push(l.to); continue; }
    const t = get(actorOf(l.to));
    if (f === t) continue;
    const k = f.id + ">" + t.id;
    if (!agg.has(k)) agg.set(k, { from: f.id, to: t.id, n: 0 });
    agg.get(k).n++;
  }
  for (const a of actors.values()) a.stub = a.handlers.length === 0;
  const cards = [...actors.values()].sort((a, b) => (a.id === "entry" ? -1 : b.id === "entry" ? 1 : natCmp(a.id, b.id)));
  const alinks = [...agg.values()].sort((a, b) => natCmp(a.from, b.from) || natCmp(a.to, b.to));
  const out = new Map(cards.map((a) => [a.id, []]));
  for (const l of alinks) out.get(l.from).push(l.to);

  const depth = new Map(), root = actors.has("entry") ? "entry" : cards.length ? cards[0].id : null;
  if (root !== null) {
    depth.set(root, 0);
    for (let q = [root], i = 0; i < q.length; i++) for (const t of out.get(q[i])) if (!depth.has(t)) { depth.set(t, depth.get(q[i]) + 1); q.push(t); }
  }
  for (const a of cards) {
    a.depth = depth.has(a.id) ? depth.get(a.id) : null;
    a.group = a.depth !== null ? "enter" : a.maps.length ? "leaves" : (a.counts.dialogue || 0) > 0 ? "talks" : a.stageFrames >= 60 ? "cuts" : "bg";
    a.hidden = a.group === "bg" && !bgOpen;
    a.w = ACARD.w; a.h = a.maps.length ? ACARD.hChips : ACARD.hBase;
  }
  // Layout: groups flow left to right and wrap to a new row when the next one would pass the available width, so the overview
  // only ever scrolls down. Inside a group the cards fill columns top to bottom; "Starts when you enter" keeps its depth
  // columns while they fit, else it fills like the others.
  const G = ACARD, groups = [], byFrames = (a, b) => b.frames - a.frames || natCmp(a.label, b.label);
  const inner = Math.max(G.w, avail - G.pad * 2), maxCols = Math.max(1, Math.floor((inner + G.gapSub) / (G.w + G.gapSub)));
  let x = G.pad, rowY = G.pad, rowH = 0, right = G.pad;
  for (const [key, title] of FLOW_GROUPS) {
    const members = cards.filter((a) => a.group === key);
    if (!members.length) continue;
    const open = key !== "bg" || !!bgOpen, g = { key, title, count: members.length, collapsible: key === "bg", open };
    let cols = [];
    if (open) {
      const sorted = members.slice().sort(byFrames), maxD = key === "enter" ? Math.max(...members.map((a) => a.depth)) : 0;
      if (key === "enter" && maxD + 1 <= maxCols) {
        for (let d = 0; d <= maxD; d++) { const col = sorted.filter((a) => a.depth === d); if (col.length) cols.push(col); }
      } else {
        const n = Math.min(maxCols, Math.max(1, Math.ceil(sorted.length / G.rowsPer))), per = Math.ceil(sorted.length / n);
        for (let i = 0; i < sorted.length; i += per) cols.push(sorted.slice(i, i + per));
      }
    }
    const gw = Math.max(1, cols.length) * G.w + Math.max(0, cols.length - 1) * G.gapSub;
    if (x > G.pad && x + gw > G.pad + inner) { x = G.pad; rowY += rowH + G.gapRow; rowH = 0; }
    g.x = x; g.y = rowY;
    let gh = 0;
    cols.forEach((col, ci) => {
      let y = rowY + G.headY;
      for (const a of col) { a.x = x + ci * (G.w + G.gapSub); a.y = y; y += a.h + G.gapY; }
      gh = Math.max(gh, y - G.gapY - rowY);
    });
    g.h = Math.max(gh, G.headY - 16);
    groups.push(g);
    rowH = Math.max(rowH, g.h); right = Math.max(right, x + gw); x += gw + G.gapGroup;
  }
  const byId = new Map(cards.map((a) => [a.id, a]));
  return { cards, byId, links: alinks, groups, avail, width: right + G.pad, height: rowY + rowH + G.pad };
}

// An arrow between two nodes: right edge to left edge when the target is to the right, the reverse when to the left, and a
// small loop out of the right edges when both stand in the same column.
function arrowPath(a, b) {
  const ay = a.y + a.h / 2, by = b.y + b.h / 2;
  let p;
  if (b.x > a.x) p = [a.x + a.w, ay, b.x, by, Math.max(36, (b.x - a.x - a.w) / 2), 1];
  else if (b.x < a.x) p = [a.x, ay, b.x + b.w, by, Math.max(36, (a.x - b.x - b.w) / 2), -1];
  else p = [a.x + a.w, ay, b.x + b.w, by, ACARD.loop, 1];
  const [sx, sy, tx, ty, c, dir] = p, same = b.x === a.x;
  const c1x = sx + dir * c, c2x = same ? tx + c : tx - dir * c;
  const at = (t) => { const u = 1 - t; return [u * u * u * sx + 3 * u * u * t * c1x + 3 * u * t * t * c2x + t * t * t * tx, u * u * u * sy + 3 * u * u * t * sy + 3 * u * t * t * ty + t * t * t * ty]; };
  return { d: "M" + sx + " " + sy + " C" + c1x + " " + sy + " " + c2x + " " + ty + " " + tx + " " + ty, at };
}

// Where a pill of w x 20 can sit on the curve without touching any card or pill already placed (both are {x, y, w, h} boxes in
// `cards`): the middle first, then outward. If none is clear, the least-covered spot (the arrows run under the cards, so what a
// card covers stays hidden rather than crossing its text).
function labelSpot(p, w, cards) {
  let best = null;
  for (const t of [.5, .4, .6, .3, .7, .2, .8, .12, .88]) {
    const [mx, my] = p.at(t), x0 = mx - w / 2 - 2, x1 = mx + w / 2 + 2, y0 = my - 12, y1 = my + 12;
    let cover = 0;
    for (const c of cards) cover += Math.max(0, Math.min(x1, c.x + c.w) - Math.max(x0, c.x)) * Math.max(0, Math.min(y1, c.y + c.h) - Math.max(y0, c.y));
    if (!best || cover < best.cover) best = { mx, my, cover };
    if (!cover) break;
  }
  return best;
}

function compBar(counts, cls) {
  const bar = el("div", { class: "cbar " + (cls || ""), role: "img" });
  const parts = FLOW_CLASSES.map((c) => [c[0], counts[c[0]] || 0]).filter((p) => p[1] > 0);
  bar.setAttribute("aria-label", parts.map((p) => classWord(p[0]).toLowerCase() + " " + p[1]).join(", ") || "no steps");
  for (const [c, n] of parts) bar.append(el("i", { style: "flex-grow:" + n + ";background:" + FLOW_CLASS_COLOUR[c], "data-class": c }));
  return bar;
}

// One short line: what the actor mostly does (the top one or two of camera, characters, movement, talks), then its length.
// Logic and unread steps do not make the headline unless nothing else is there.
function actorFrames(a) { return a.frames ? a.frames + (a.open ? "+" : "") + " frames" : "0 frames"; }
function actorWhat(a) {
  const content = Object.keys(CLASS_NOUN).map((c) => [c, a.counts[c] || 0]).filter((p) => p[1] > 0).sort((p, q) => q[1] - p[1]);
  if (!content.length) return (a.counts.unclassified || 0) > (a.counts.flow || 0) ? "not read yet" : "logic only";
  return CLASS_NOUN[content[0][0]] + (content[1] && content[1][1] * 3 >= content[0][1] ? " & " + CLASS_NOUN[content[1][0]] : "");
}
const actorSummary = (a) => actorWhat(a) + " · " + actorFrames(a);

function actorCard(a) {
  const card = el("button", { class: "acard" + (a.stub ? " stub" : ""), type: "button", "data-actor": a.id, "aria-pressed": "false",
    style: "left:" + a.x + "px;top:" + a.y + "px;width:" + a.w + "px;height:" + a.h + "px" });
  card.append(el("div", { class: "ahead" }, el("span", { class: "alabel" }, a.label),
    el("span", { class: "asub" }, a.stub ? "defined elsewhere" : "· " + plural(a.handlers.length, "event"))));
  if (a.stub) card.append(el("div", { class: "abar-gap" }), el("div", { class: "atext" }, "in another script file"));
  else card.append(compBar(a.counts), el("div", { class: "atext" }, actorSummary(a)));
  if (a.maps.length) card.append(el("div", { class: "amap", title: a.maps.join(", ") }, icon("arrow"),
    "map " + a.maps[0] + (a.maps.length > 1 ? " +" + (a.maps.length - 1) + " more" : "")));
  if (editActorMarked(a.id)) card.append(el("i", { class: "amark", title: "Has changes you made" }));
  return card;
}

function overviewEl(view) {
  const M = F.model || actorModel(view, F.bgOpen); F.model = M;
  const canvas = el("div", { id: "flowCanvas", style: "width:" + M.width + "px;height:" + M.height + "px" });
  const s = svg("svg", { id: "actorLinks", width: M.width, height: M.height, "aria-hidden": "true" });
  const defs = svg("defs"), mk = svg("marker", { id: "aArrow", viewBox: "0 0 10 10", refX: 9, refY: 5, markerWidth: 6, markerHeight: 6, orient: "auto" });
  mk.append(svg("path", { d: "M0 0 L10 5 L0 10 z", class: "ahead-fill" })); defs.append(mk); s.append(defs, svg("g", { id: "actorLinkLayer" }));
  canvas.append(s);
  for (const g of M.groups) {
    const count = plural(g.count, "actor"), style = "left:" + g.x + "px;top:" + g.y + "px";
    if (g.collapsible) canvas.append(el("button", { class: "fgroup gbtn", id: "flowBg", type: "button", style, "aria-expanded": g.open ? "true" : "false",
      title: g.open ? "Hide the background actors" : "Show the background actors" }, icon("chevron"), el("span", { class: "gt" }, g.title), el("span", { class: "gc" }, "· " + count)));
    else canvas.append(el("div", { class: "fgroup", style }, el("span", { class: "gt" }, g.title), el("span", { class: "gc" }, "· " + count)));
  }
  const gi = new Map(FLOW_GROUPS.map((g, i) => [g[0], i]));          // DOM (Tab) order follows the picture: group, then row of groups, column, row
  const seen = M.cards.filter((a) => !a.hidden).sort((a, b) => gi.get(a.group) - gi.get(b.group) || a.x - b.x || a.y - b.y);
  for (const a of seen) canvas.append(actorCard(a));
  canvas.setAttribute("role", "group"); canvas.setAttribute("aria-label", "Actors of map " + view.map + ". Press Enter on one to open it, Escape to close.");
  return canvas;
}

// The actor whose links show: the hovered one, else the selected one.
const actorActive = () => F.hover || F.sel;
function applyActorFocus() {
  const M = F.model, layer = $("#actorLinkLayer"); if (!M || !layer) return;
  const act = actorActive(); layer.textContent = "";
  const shown = act ? M.links.filter((l) => (l.from === act || l.to === act) && !M.byId.get(l.from).hidden && !M.byId.get(l.to).hidden) : [];
  const near = new Set(act ? [act] : []);
  const obstacles = M.cards.filter((c) => !c.hidden);          // each placed pill joins these, so pills never sit on each other
  layer.classList.toggle("quiet", !!F.sel);          // a selected actor: a pill shows only while its arrow is hovered
  for (const l of shown) {
    const a = M.byId.get(l.from), b = M.byId.get(l.to), p = arrowPath(a, b); near.add(l.from); near.add(l.to);
    const g = svg("g", { class: "alink", "data-from": l.from, "data-to": l.to, "data-n": l.n });
    g.append(svg("path", { d: p.d, class: "ahit" }), svg("path", { d: p.d, class: "aline", "marker-end": "url(#aArrow)" }));
    if (l.n > 1) {
      const label = l.n + " links", w = label.length * 6.4 + 12, sp = labelSpot(p, w, obstacles);
      const pill = { x: sp.mx - w / 2, y: sp.my - 10, w, h: 20 }; obstacles.push(pill);
      g.append(svg("rect", { x: pill.x, y: pill.y, width: w, height: 20, rx: 10, class: "apill" }));
      const t = svg("text", { x: sp.mx, y: sp.my + 4, "text-anchor": "middle", class: "acount" }); t.textContent = label; g.append(t);
    }
    layer.append(g);
  }
  $("#flowCanvas").classList.toggle("focus", !!act);
  document.querySelectorAll("#flowCanvas .acard").forEach((c) => {
    const id = c.dataset.actor, on = id === F.sel;
    c.classList.toggle("sel", on); c.setAttribute("aria-pressed", on ? "true" : "false");
    c.classList.toggle("dim", !!act && !near.has(id));
  });
}

// Rebuild the canvas (Background opened or closed); the scroll position stays.
function rebuildOverview(focusBg) {
  const host = $("#flowScroll"), v = flowView(); if (!v || F.all) return;
  const sl = host.scrollLeft, st = host.scrollTop, had = document.activeElement && document.activeElement.dataset ? document.activeElement.dataset.actor : null;
  F.model = actorModel(v, F.bgOpen); host.textContent = ""; host.append(overviewEl(v)); host.scrollLeft = sl; host.scrollTop = st;
  if (F.sel && F.model.byId.get(F.sel).hidden) F.sel = null;
  applyActorFocus(); renderActorPanel();
  if (focusBg && $("#flowBg")) $("#flowBg").focus();
  else if (had) { const c = document.querySelector('#flowCanvas .acard[data-actor="' + had + '"]'); if (c) c.focus({ preventScroll: true }); }
}

function selectActor(id) {
  F.sel = id === F.sel ? null : id; F.hover = null; E.sel = null;
  const M = F.model, a = F.sel && M.byId.get(F.sel);
  F.openH = a ? firstReadable(a) : null;
  // a selected actor shows all its links: reveal the Background if one of them ends there
  if (a && !F.bgOpen && (a.hidden || M.links.some((l) => (l.from === a.id && M.byId.get(l.to).hidden) || (l.to === a.id && M.byId.get(l.from).hidden)))) {
    F.bgOpen = true; rebuildOverview(); revealCard(id); return;
  }
  applyActorFocus(); renderActorPanel(); revealCard(id);
}
// Bring a node into view when it was chosen from the panel (a no-op for a node you just clicked).
function revealCard(id) { const c = F.sel && document.querySelector('#flowCanvas .acard[data-actor="' + id + '"]'); if (c) c.scrollIntoView({ block: "nearest", inline: "nearest" }); }
const firstReadable = (a) => { const h = a.handlers.find((x) => x.steps.some((s) => s.reading)); return h ? h.name : null; };

function renderActorPanel() {
  const side = $("#flowSide"), M = F.model, a = F.sel && M && M.byId.get(F.sel);
  side.textContent = ""; side.hidden = !a; side.className = "actorPanel";
  if (!a) return;
  const linkBtns = (ids) => ids.map((id, i) => [i ? ", " : "", el("button", { class: "tlink", type: "button", onclick: () => selectActor(id) }, actorLabel(id))]).flat();
  const ins = M.links.filter((l) => l.to === a.id).map((l) => l.from), outs = M.links.filter((l) => l.from === a.id).map((l) => l.to);
  side.append(el("div", { class: "phead" },
    el("h2", { id: "panelTitle", tabindex: "-1" }, a.label),
    el("button", { class: "pclose", type: "button", "aria-label": "Close", title: "Close (Esc)", onclick: () => selectActor(a.id) }, icon("close"))));
  side.append(el("p", { class: "psub" }, a.stub ? "Defined in another script file; its events are not here." :
    plural(a.handlers.length, "event") + " · " + actorFrames(a)));
  const line = (lead, ids, none) => el("p", { class: "plinks" }, ids.length ? [lead + " ", ...linkBtns(ids)] : none);
  side.append(el("p", { class: "psub" }, F.moments ? "Pictures: " + plural(F.moments.frames.length, "moment") + " from entering the map" :
    (STATIC_DEMO ? "Pictures of each step come from your own game in the local studio." :
      "No pictures yet: run tof-re tools.scene.studio moments --map 0x" + F.map.map.replace(/^0x0*/i, ""))));
  side.append(line("Started by", ins, "Not started by another actor"), line("Starts", outs, "Starts no other actor"));
  if (a.maps.length) side.append(el("p", { class: "plinks" }, "Changes map to " + a.maps.join(", ")));
  if (!a.stub) side.append(el("div", { class: "pmix" }, compBar(a.counts), el("p", { class: "psub" }, actorSummary(a))));
  const list = el("ul", { class: "hlist" });
  for (const h of a.handlers) list.append(handlerRow(h));
  const props = editProps();          // edit.js: the selected step's controls
  if (props) side.append(props);
  side.append(list);
}

// The steps of one event. A readable step shows its reading as the main text and the raw code small beneath it. Runs of logic
// (class flow with no reading, labels included) fold into one quiet row. Unread steps keep their raw code and say so.
function stepRows(h) {
  const route = routeFor(h), note = routeNote(h, route);
  return note ? el("div", { class: "hsteps" }, note, stepList(h, route)) : stepList(h, route);
}

// A recorded route (tof-re `record`) that plays after the warp and reaches this event: F.moments.routes[<event name>], or null.
function routeFor(h) {
  const r = F.moments && F.moments.routes && F.moments.routes[h.name];
  return r && typeof r === "object" ? r : null;
}

// The frame a step ran at: the route's timing for an event that has a route (plain timing as the fallback), else the plain warp's.
function stepFrame(s, route, event) {
  const v = flowView(), at = route && route.at && v && route.at[String(v.s5)];
  return at && Number.isInteger(at[String(s.i)]) ? { frame: at[String(s.i)], route, event } : { frame: s.at, route: null, event: null };
}

// One quiet note above an event's steps: which route reached it, or how to record one when nothing timed it.
function routeNote(h, route) {
  if (route) return el("p", { class: "psub" }, "reached by route " + h.name);
  if (STATIC_DEMO || !F.moments || h.name === "entry" || h.steps.some((s) => Number.isInteger(s.at))) return null;
  return el("p", { class: "psub" }, "needs a route: py -3.14 -m tools.scene.studio record --map 0x" + F.map.map.replace(/^0x0*/i, "") + " --event " + h.name);
}

function stepList(h, route) {
  const ol = el("ol", { class: "steps" });
  let run = [];
  const seen = new Set();          // one picture (or note) per frame in an event: later steps at the same frame add nothing
  const flush = () => { if (run.length) ol.append(logicRun(run)); run = []; };
  for (const en of editEntries(h)) {          // edit.js: the extracted steps, or your edited ones with their marks (docs/SPEC.md)
    const s = en.s;
    if (!en.mark && !en.deleted && s.class === "flow" && !s.reading) { run.push(en); continue; }
    flush();
    const word = classWord(s.class).toLowerCase() + (s.inferred ? " · inferred" : ""), dot = el("i", { style: "background:" + (FLOW_CLASS_COLOUR[s.class] || FLOW_CLASS_COLOUR.unclassified) });
    const badge = en.deleted ? el("span", { class: "mk mk-deleted", title: "Deleted by your project" }, "deleted") : en.mark ? el("span", { class: "mk mk-" + en.mark, title: "Changed by your project" }, en.mark) : null;
    const at = stepFrame(s, route, h.name), key = (at.route ? "r" : "") + at.frame;
    const shot = en.deleted || seen.has(key) ? null : [stepPicture(s, at), playButton(at)];
    if (!en.deleted) seen.add(key);
    const ov = editRowText(en), reading = ov ? ov.reading : s.reading, raw = ov ? ov.raw : s.text;
    let li;
    if (reading) li = el("li", { class: "rd", "data-i": s.i, "data-class": s.class, title: s.op },
      el("div", { class: "rtx" }, reading), el("div", { class: "raw" }, raw), el("span", { class: "cl" }, badge, dot, word), shot);
    else li = el("li", { class: "un", "data-i": s.i, "data-class": s.class, title: s.op },
      el("div", { class: "raw" }, raw), el("span", { class: "cl" }, badge, dot, s.class === "unclassified" ? "not read yet" + (s.inferred ? " · inferred" : "") : word), shot);
    editWire(li, en);
    ol.append(li);
  }
  flush();
  return ol;
}

// The picture a step ran at (plan 011 item 3.3), or one quiet line saying why there is none. Steps without `at` get nothing.
function stepPicture(s, at) {
  const frame = at ? at.frame : s.at, route = at ? at.route : null;
  if (!Number.isInteger(frame)) return null;
  const mo = route || F.moments;          // a route has its own frames, dark list and picture folder
  if (!mo) return el("p", { class: "shotnote" }, "ran at frame " + frame);
  if ((mo.dark || []).includes(frame)) return el("p", { class: "shotnote" }, "screen still faded out (frame " + frame + ")");
  if (!mo.frames.includes(frame)) return el("p", { class: "shotnote" }, "no picture for frame " + frame);
  const url = (STATIC_DEMO ? "api/moment_" : "/api/moment/") + F.map.map.replace(/^0x/i, "") + (STATIC_DEMO ? "_" : "/") +
    (route ? at.event + "/" : "") + frame + ".png";
  const img = el("img", { class: "shot", src: url, loading: "lazy", alt: s.reading || s.text || "Screen at frame " + frame });
  return el("a", { class: "shotlink", href: url, target: "_blank", rel: "noopener", title: "Open full size (frame " + frame + ")" }, img);
}

// "Play from here": ask the local server to open the game at this frame (tof-re `play`). Not offered in the static demo.
function playButton(at) {
  if (STATIC_DEMO || !Number.isInteger(at.frame)) return null;
  const msg = el("span", { class: "playmsg" });
  const btn = el("button", { class: "playbtn", type: "button", title: "Open the game at frame " + at.frame + " and play from there" }, "Play from here");
  btn.onclick = async () => {
    msg.textContent = "";
    const mine = editPlayInfo();          // preview with your mods: the server adds the launcher's set and your saved project (edit.js)
    try {
      const r = await fetch("/api/play", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ map: F.map.map, at: at.frame, event: at.route ? at.event : null, project: mine.project }) });
      const j = await r.json().catch(() => ({}));
      msg.textContent = r.status === 202 ? "the game window is opening…" + (mine.unsaved ? " (your unsaved edits are not in it: Save first)" : "") : (j.error || "could not start the game (" + r.status + ")");
    } catch (e) { msg.textContent = String(e); }
  };
  return el("div", { class: "playrow" }, btn, msg);
}

function logicRun(run) {
  const li = el("li", { class: "lg" }), raw = el("ul", { class: "lraw" }, run.map((en) => { const r = el("li", { "data-i": en.s.i, title: en.s.op }, en.s.text); editWire(r, en); return r; }));
  raw.hidden = true;
  const btn = el("button", { class: "lbtn", type: "button", "aria-expanded": "false" }, icon("chevron"), plural(run.length, "logic step"));
  btn.onclick = () => { const on = raw.hidden; raw.hidden = !on; li.classList.toggle("open", on); btn.setAttribute("aria-expanded", on ? "true" : "false"); };
  li.append(btn, raw);
  return li;
}

function handlerRow(h) {
  const open = F.openH === h.name;
  const li = el("li", { class: "hrow" + (open ? " open" : ""), "data-hname": h.name });
  const btn = el("button", { class: "hbtn", type: "button", "aria-expanded": open ? "true" : "false",
    title: h.name + ": " + h.frames + " frames" + (h.open ? " or more (its length waits on the game)" : "") + ", " + plural(h.steps.length, "step") },
    el("span", { class: "hname" }, icon("chevron"), h.name),
    el("span", { class: "hlen" }, (h.frames || 0) + (h.open ? "+" : "") + " f"),
    h.open ? el("span", { class: "otag", title: "Its length waits on the game" }, "open") : el("span", { class: "otag none" }),
    compBar(h.counts || {}, "thin"));
  btn.onclick = () => {
    const was = F.openH === h.name; F.openH = was ? null : h.name;
    document.querySelectorAll("#flowSide .hrow").forEach((r) => {
      const on = r.dataset.hname === F.openH; r.classList.toggle("open", on);
      r.querySelector(".hbtn").setAttribute("aria-expanded", on ? "true" : "false");
      const body = r.querySelector(".hbody"); if (body && !on) body.remove();
    });
    if (!was) li.append(el("div", { class: "hbody" }, h.steps.length ? stepRows(h) : el("p", { class: "psub" }, "No steps.")));
  };
  li.append(btn);
  if (open) li.append(el("div", { class: "hbody" }, h.steps.length ? stepRows(h) : el("p", { class: "psub" }, "No steps.")));
  return li;
}

// ---------- the Scene tab ----------
function flowView() { return F.data && F.data.views[F.vi]; }

async function openFlow(m) {
  const req = ++F.req;
  Object.assign(F, { map: m, data: null, vi: 0, all: false, bgOpen: false, pinned: null, hover: null, error: null, sel: null, openH: null, model: null, moments: null });
  $("#sceneTab").hidden = false;
  setView("scene");
  try {
    const url = STATIC_DEMO ? "api/timeline_" + m.map + ".json" : "/api/timeline/" + encodeURIComponent(m.map);
    const r = await fetch(url, { cache: "no-cache" }), body = await r.json();
    if (req !== F.req) return;
    if (!r.ok) F.error = body.error || "the studio could not read this map";
    else F.data = body;
  } catch (e) { if (req !== F.req) return; F.error = "the studio server did not answer: " + e.message; }
  if (F.data) {          // pictures are optional: any failure just means "none yet"
    try {
      const r = await fetch(STATIC_DEMO ? "api/moments_" + m.map + ".json" : "/api/moments/" + encodeURIComponent(m.map.replace(/^0x/i, "")), { cache: "no-cache" });
      const mo = r.ok ? await r.json() : null;
      if (req !== F.req) return;
      if (mo && Array.isArray(mo.frames)) F.moments = mo;
    } catch (e) { if (req !== F.req) return; }
  }
  if (F.data) { await editOpenMap(m); if (req !== F.req) return; }          // edit.js: your project's edited view of this map
  renderFlow();
}

function flowCounts(view) {
  return plural(view.handlers.length, "event") + ", " + plural(view.links.length, "link") + ", " + plural(view.handlers.reduce((a, h) => a + h.steps.length, 0), "step");
}

function flowSummary(m, v) {
  const M = F.model, real = M.cards.filter((a) => !a.stub).length, stubs = M.cards.length - real;
  const total = Object.values(v.counts || {}).reduce((a, n) => a + n, 0), read = total - ((v.counts || {}).unclassified || 0);
  const parts = [m.name || "Map " + m.map, plural(real, "actor") + (stubs ? " (+" + stubs + " defined elsewhere)" : ""), plural(v.handlers.length, "event")];
  if (total) parts.push(Math.round((read / total) * 100) + "% of steps read");
  return parts.join(" · ");
}

function flowLegend() {
  const ul = el("ul", { id: "flowLegend", "aria-label": "Step classes" });
  for (const [id, label, hint, colour] of FLOW_CLASSES) ul.append(el("li", { "data-class": id, title: hint }, el("i", { style: "background:" + colour }), label));
  return ul;
}

function renderFlow() {
  const m = F.map, bar = $("#sceneBar"), host = $("#flowScroll"), side = $("#flowSide");
  bar.textContent = ""; host.textContent = ""; side.textContent = ""; side.hidden = true; side.className = ""; F.model = null;
  document.body.dataset.flow = F.all ? "all" : "actors";
  if (!m) { host.append(el("div", { class: "fempty" }, el("p", { class: "ftitle" }, "No map yet."), el("p", {}, "Pick a map to see how its event script fits together."),
    el("button", { class: "fpick", onclick: openMapDialog }, "Choose a map"))); return; }
  const v = flowView();
  const top = el("div", { class: "sbtop" });
  if (v) F.model = actorModel(v, F.bgOpen);
  top.append(el("p", { id: "flowSummary", title: "Map " + m.map }, v ? flowSummary(m, v) : m.name || "Map " + m.map));
  if (m.combat) top.append(el("span", { class: "combat" }, "combat map"));
  if (F.data && F.data.views.length > 1) {
    const seg = el("div", { class: "seg", id: "flowViews", role: "tablist" });
    F.data.views.forEach((w, i) => seg.append(el("button", { class: i === F.vi ? "on" : "", "data-view-index": i, title: flowCounts(w),
      onclick: () => { F.vi = i; F.pinned = F.hover = F.sel = F.openH = null; renderFlow(); } }, "Script " + (w.s5 !== undefined ? w.s5 : i + 1))));
    top.append(seg);
  }
  top.append(el("span", { class: "grow" }));
  top.append(el("button", { class: "secondary", id: "flowMaps", type: "button", onclick: () => openMapDialog() }, "Choose another map"));
  if (v) top.append(el("button", { class: "tertiary", id: "flowAll", type: "button", "aria-pressed": F.all ? "true" : "false",
    title: F.all ? "Back to one node per actor" : "Draw every event with its steps and links",
    onclick: () => { F.all = !F.all; F.pinned = F.hover = null; renderFlow(); } }, F.all ? "Back to actors" : "Show all events"));
  bar.append(top); if (v) bar.append(flowLegend());
  if (v) { const eb = editBarEl(); if (eb) bar.append(eb); }
  if (F.error || !v) {
    const none = F.error === "no event script";
    host.append(none
      ? el("div", { class: "fempty", id: "flowMsg" }, el("p", { class: "ftitle" }, "Map " + m.map + " has no event script."),
        el("p", {}, "Nothing in this map's files runs a script, so there is nothing to lay out."))
      : el("div", { class: "fempty", id: "flowMsg" }, el("p", {}, F.error || "Reading the map's script…")));
    return;
  }
  if (F.all) { host.append(flowSvg(v)); renderFlowSide(); applyFlowFocus(); return; }
  host.append(overviewEl(v));
  applyActorFocus(); renderActorPanel();
}

// Detailed mode: which event the side list shows, the hovered one else the pinned one.
const flowShown = () => F.hover || F.pinned;

function applyFlowFocus() {
  const root = $("#flowSvg"); if (!root) return;
  const name = flowShown();
  root.classList.toggle("focus", !!name);
  root.querySelectorAll(".fnode").forEach((g) => g.classList.toggle("on", (g.dataset.handler || g.dataset.stub) === name));
  root.querySelectorAll(".flink").forEach((p) => p.classList.toggle("hl", !!name && (p.dataset.from === name || p.dataset.to === name)));
  root.querySelectorAll(".ftag").forEach((g) => {
    const p = root.querySelector('.flink[data-link="' + g.dataset.maptag + '"]'); g.classList.toggle("hl", !!name && !!p && p.dataset.from === name);
  });
}

function renderFlowSide() {
  const side = $("#flowSide"), v = flowView(); side.textContent = ""; side.hidden = false; side.className = "detailPanel";
  const kinds = el("div", { class: "lgk" });
  for (const [k, w] of Object.entries(FLOW_KINDS)) {
    const sw = svg("svg", { width: 28, height: 8, viewBox: "0 0 28 8" });
    const ln = svg("line", { x1: 0, y1: 4, x2: 28, y2: 4, stroke: w.colour, "stroke-width": 2 }); if (w.dash) ln.setAttribute("stroke-dasharray", w.dash);
    sw.append(ln); kinds.append(el("span", { title: w.label }, sw, k));
  }
  side.append(el("div", { id: "flowKinds" }, kinds, el("p", { class: "psub" }, "Box width is the event's length in frames. A jagged yellow edge: its length waits on the game. Hatched band: reading inferred.")));
  const props = editProps();
  if (props) side.append(props);
  const name = flowShown(), h = v && v.handlers.find((x) => x.name === name);
  const list = el("div", { id: "flowSteps" });
  if (h) {
    list.append(el("h2", {}, h.name + (name === F.pinned ? " (pinned)" : "")),
      el("p", { class: "psub" }, h.frames + " frames" + (h.open ? " or more: waits on the game" : "") + ", " + plural(h.steps.length, "step")), stepRows(h));
  } else if (name) {
    list.append(el("h2", {}, name), el("p", { class: "psub" }, "Not in this script file: another file of the map defines it."));
  } else if (v) list.append(el("p", { class: "psub" }, "Hover or click an event to list its steps."));
  side.append(list);
}

function flowSetHover(name) {
  if (F.hover === name) return;
  F.hover = name; applyFlowFocus(); renderFlowSide();
}

function wireFlow() {
  const scroll = $("#flowScroll");
  const dtarget = (e) => { const g = e.target.closest && e.target.closest(".fnode"); return g ? g.dataset.handler || g.dataset.stub : null; };
  const card = (t) => { const c = t && t.closest && t.closest(".acard"); return c ? c.dataset.actor : null; };
  const setHover = (id) => { if (F.hover === id) return; F.hover = id; applyActorFocus(); };
  scroll.addEventListener("pointerover", (e) => { if (F.all) { const n = dtarget(e); if (n) flowSetHover(n); } else { const c = card(e.target); if (c) setHover(c); } });
  scroll.addEventListener("pointerout", (e) => {
    if (F.all) { if (dtarget(e) && !(e.relatedTarget && e.relatedTarget.closest && dtarget({ target: e.relatedTarget }))) flowSetHover(null); }
    else if (card(e.target) && card(e.relatedTarget) !== card(e.target)) setHover(card(e.relatedTarget));
  });
  scroll.addEventListener("click", (e) => {
    if (!F.all) {
      if (e.target.closest && e.target.closest("#flowBg")) { F.bgOpen = !F.bgOpen; rebuildOverview(true); return; }
      if (e.target.closest && e.target.closest(".alink")) return;          // hovering an arrow for its pill is not blank ground
      const c = card(e.target);
      if (c) selectActor(c); else if (F.sel) selectActor(F.sel);          // blank ground clears
      return;
    }
    const n = dtarget(e);
    F.pinned = n && n !== F.pinned ? n : null;          // click pins an event; again or on blank ground unpins
    applyFlowFocus(); renderFlowSide();
    const band = e.target.closest && e.target.closest(".band");
    if (band && n) {        // a band: show its step in the list
      const li = $('#flowSteps li[data-i="' + band.dataset.i + '"]');
      if (li) { li.classList.add("cur"); li.scrollIntoView({ block: "center" }); }
    }
  });
  document.addEventListener("keydown", (e) => {
    if (S.view !== "scene" || e.key !== "Escape" || F.all || !F.sel) return;
    const was = F.sel; selectActor(was);
    const c = document.querySelector('#flowCanvas .acard[data-actor="' + was + '"]'); if (c) c.focus({ focusVisible: true });
  });
  let rt = 0;          // a window resize re-flows the groups to the new width
  window.addEventListener("resize", () => { clearTimeout(rt); rt = setTimeout(() => {
    if (S.view === "scene" && !F.all && F.data && F.model && Math.abs(flowAvail() - F.model.avail) > 8) rebuildOverview();
  }, 120); });
  $("#sceneTab").onclick = () => setView("scene");
  api("maps").then((rows) => {          // the same rows the map picker uses (it reads S.allMaps first)
    if (!S.allMaps) S.allMaps = rows || [];
    if (S.allMaps.some((m) => m.disc)) $("#sceneTab").hidden = false;
  });
}
wireFlow();

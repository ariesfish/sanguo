// 战略地图 at the low picture quality: a pre-rendered board per season (tools/bake_strategy_flat.mjs) on a 2D canvas, the same
// api as createStrategy, no 3D frame and none of the sand table's downloads. The DOM city tags stay as they are on the 3D map.
// Input comes through the WebGL canvas underneath (app.js), as for the flat war map: this layer takes no pointer events, only its tags do.
import { PHONE, FLAT_DPR } from './phone.js';
import * as THREE from 'three';
import { createSeasons, SEASON_TABLE, U } from './seasons.js';
import { colorOf } from './strategy.js';
import { heightField, townSeat, courseOf, waterIndex, wetCostOf } from './packgeo.js';
import { SEA_Y } from './worldmap.js';
import { regionHeights } from './regionseam.js';
import { territoryHex, nearestSeat, TERRITORY_PALETTE, TERRITORY_FILL, TERRITORY_MID_BOOST, TERRITORY_BAND_WORLD, TERRITORY_BORDER_HALF_PX, TERRITORY_NEUTRAL_BORDER, TERRITORY_FOCUS_SCALE } from './sandtable.js';
import { createSky2d } from './skyfx2d.js';
import { layoutTags, measureTags, tagHtml, tagInk } from './citytags.js';
import { labelK } from './labelsize.js';
import { NONE, cityName, factionName } from './core/game.js';
import { zh } from './lang.js'; // 繁體: text shown through CSS attr() is not reached by lang.js's patches

const DIR = 'assets/ai/sandtable/flat';
const SEASONS = ['spring', 'summer', 'autumn', 'winter'], seasonOf = (m) => Math.floor(m / 3);
const FADE = 2.5; // seconds, with the UI's colours (ui.css .season-turning)
const Z_MAX = PHONE ? 4 : 2; // the zoom runs from the whole board (1) to this; a phone's screen is small, so it may go nearer
const KEEP_REST_MS = 700, KEEP_MIN_COVERAGE = 0.75, KEEP_MAX_SCALE = 1.5;
const KEEP_MIN_ZOOM_COVERAGE = 1 / 3;
const PAN_UNIT = 110; // picture px per world unit of the 3D board: WASD moves at about the 3D map's pace
// The HUD floats over the map: zoomed in, the view may run this many screen px past the board's edge, so a city by the frame can come out from under
// the city panel (x) or the command dock (y). A narrow window's panel is the widest thing to clear.
const SLACK_X = 360, SLACK_Y = 150;
const FOCUS = new THREE.Vector3();
// The bake's view of the board: a world unit across (PAN_UNIT), foreshortened down the picture, and how far up the picture a world unit of height goes.
const DOWN = 0.85, UP = 0.5;
// As the 3D map's rings (RINGS, in cityReach, which is the board's rx and ry) and its 道路 overview's ribbons and dashes, in world units.
const RINGS = { hover: [0.76, 0.94], sel: [0.9, 1.1], cand: [0.82, 1.08] }, ROAD = 0.072 * PAN_UNIT, ROAD_EDGE = 0.15 * PAN_UNIT, DASH = 0.12 * PAN_UNIT;
const CLEAR = 0.62; // the roads end at the walls: in 3D the town stands in front of them, here they would lie across its roofs
// The cloth's world width (a little over the 3D plane's up close: this view never gets as near), the least it shows in screen px, and how far its pole goes down the picture.
// It hangs taller than the 3D plane looks from above, where a flat view would leave a sliver.
const FLAG_W = 0.3, FLAG_MIN = 14, POLE = 0.44 * PAN_UNIT * UP;
// The picture row of a latitude: the sand table's z against the board's cy (a fit over the cities, within a degree), with toZ's 31.5 - lat. Where snow and blossom may fall, by the 3D map's bands.
const ROW = (lat) => (44.15 - lat) / 0.00914;
const SKY_CELL = 48; // sky()'s flake scale, 1: as the war map's at this window. The 3D flakes hardly change on screen with the distance, so these do not take the zoom.
const TITLE_Z = 1.4, TITLE_TURN = 0.005; // the title's pan: closer than the whole board, or a picture that fits has nowhere to go; radians of its slow wander per unit of orbit (a round in about 70 s)
const FLAT_TERRITORY_ZOOM = [1, 2], FLAT_RIM_ALPHA = [0.16, 0.14], FLAT_RIM_WIDTH = [1, 0.45];
const FLAT_BORDER_ALPHA = 0.8, FLAT_BORDER_MINE = 1.15, FLAT_BORDER_GAIN = 1.5, FLAT_GLOW_PX = 16;
const FLAT_GLOW_WIDTH = [1, 0.72, 0.44], FLAT_GLOW_ALPHA = [0.035, 0.06, 0.1];
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const closeTowns = (p) => { for (const b of Object.values(p.towns ?? {})) b.close(); }; // a season's town atlases, one per building style

// A data pack's cities on the 2D map (docs/战略地图数据包扩展设计_2026-11-17.md §6): the pictures stay as baked; the new towns, their
// roads and their land are laid over them. The bake's camera is fitted from its own 30 towns (where the sand table stands them, against
// where the pictures show them: a projective map, within a tenth of a pixel), so a new seat lands where the 3D map stands it. Only a
// pack's game fetches the sand table's board, heights and the town pictures' metadata.
// With extension regions (data.pack.boards, design §5.5) each region's board answers its own heights and water, and its pictures
// (tools/bake_strategy_flat.mjs --region) lie beside the original's where flat.json says; a region that fails to load is left out.
async function packBoard(board, data) {
  const SAND = 'assets/ai/sandtable/board', json = (u) => fetch(u).then((r) => { if (!r.ok) throw new Error(`${u}: ${r.status}`); return r.json(); });
  const region = (name) => {
    const dir = `assets/ai/sandtable/regions/${name}`;
    return Promise.all([json(`${dir}/board.json`), fetch(`${dir}/height.bin`).then((r) => r.arrayBuffer()), json(`${dir}/flat.json`)])
      .then(([meta, h, flat]) => ({ name, dir, meta, flat, height: new Uint16Array(h) }))
      .catch((e) => { console.error(`strategy map: extension region ${name} not loaded`, e); return null; });
  };
  // The town pictures of each building style the pack's towns use (core/pack.js STYLES): towns-<style>.json beside the Han towns.json,
  // baked by tools/bake_strategy_flat.mjs --towns --style. A style whose pictures fail to load draws its towns in the Han ones, loudly.
  const want = [...new Set(data.cities.filter((c) => c.mod && c.style).map((c) => c.style))];
  const [meta, hbuf, towns, ...rs] = await Promise.all([fetch(`${SAND}/board.json`).then((r) => r.json()), fetch(`${SAND}/height.bin`).then((r) => r.arrayBuffer()), fetch(`${DIR}/towns.json`).then((r) => r.json()),
    ...want.map((st) => json(`${DIR}/towns-${st}.json`).catch((e) => { console.error(`strategy map: ${st} town pictures not loaded, Han ones instead`, e); return null; })),
    ...(data.pack.boards ?? []).map(region)]);
  const styled = { han: towns }; want.forEach((st, i) => { if (rs[i]) styled[st] = rs[i]; }); rs.splice(0, want.length);
  const regions = rs.filter(Boolean), inBox = ([x0, x1, z0, z1], x, z) => x >= x0 && x <= x1 && z >= z0 && z <= z1;
  U.uSnowFar.value = regions.some((r) => r.meta.box[2] < meta.box[2] - 1e-6) ? 5 : 0; // as strategy.js: the summer snow line past the boards
  const mainAt = heightField(meta, new Uint16Array(hbuf)), SEABED = meta.h[0];
  regionHeights(regions, { meta, heightAt: mainAt }).forEach((at, k) => { regions[k].heightAt = at; }); // eased into the boards beside them, as the 3D board
  const heightAt = regions.length ? (x, z) => (inBox(meta.box, x, z) ? mainAt(x, z) : regions.find((r) => inBox(r.meta.box, x, z))?.heightAt(x, z) ?? SEABED) : mainAt;
  const groundY = (x, z) => Math.max(SEA_Y, heightAt(x, z));
  // u = (P0 x + P1 y + P2 z + P3) / w, v = (P4 x + … + P7) / w, w = P8 x + P9 y + P10 z + 1: least squares over the baked towns.
  const A = Array.from({ length: 11 }, () => new Float64Array(12)), seen = new Map(board.cities.map((c) => [c.id, c]));
  const row = (r, b) => { for (let i = 0; i < 11; i++) { for (let j = 0; j < 11; j++) A[i][j] += r[i] * r[j]; A[i][11] += r[i] * b; } };
  for (const c of meta.cities) {
    const f = seen.get(c.id); if (!f) continue;
    const [x, y, z, u, v] = [c.mx, c.y, c.mz, f.cx, f.cy];
    row([x, y, z, 1, 0, 0, 0, 0, -u * x, -u * y, -u * z], u); row([0, 0, 0, 0, x, y, z, 1, -v * x, -v * y, -v * z], v);
  }
  for (let i = 0; i < 11; i++) { // Gauss-Jordan with partial pivoting
    let m = i; for (let r = i + 1; r < 11; r++) if (Math.abs(A[r][i]) > Math.abs(A[m][i])) m = r;
    [A[i], A[m]] = [A[m], A[i]];
    for (let r = 0; r < 11; r++) if (r !== i) { const f = A[r][i] / A[i][i]; for (let j = i; j < 12; j++) A[r][j] -= f * A[i][j]; }
  }
  const P = A.map((r, i) => r[11] / r[i]);
  const project = (x, y, z) => { const w = P[8] * x + P[9] * y + P[10] * z + 1; return [(P[0] * x + P[1] * y + P[2] * z + P[3]) / w, (P[4] * x + P[5] * y + P[6] * z + P[7]) / w]; };
  // The ground under a picture point: the view ray walked down onto the relief, as bakeView's groundAt.
  const groundAt = (u, v) => {
    let y = SEA_Y, x = 0, z = 0;
    for (let k = 0; k < 4; k++) {
      const a = P[0] - u * P[8], b = P[2] - u * P[10], c = u - P[3] - (P[1] - u * P[9]) * y;
      const d = P[4] - v * P[8], e = P[6] - v * P[10], f = v - P[7] - (P[5] - v * P[9]) * y, det = a * e - b * d;
      x = (c * e - b * f) / det; z = (a * f - c * d) / det; y = groundY(x, z);
    }
    return { x, z };
  };
  const n = (v) => Math.round(v * 10) / 10;
  const pos = meta.cities.map((c) => new THREE.Vector3(c.mx, c.y, c.mz)), seats = meta.cities.map((c) => ({ id: c.id, x: c.x, z: c.z }));
  const added = [];
  for (const c of data.cities.slice(meta.cities.length)) {
    const seat = townSeat(c, meta.size, heightAt), [cx, cy] = project(seat.x, seat.y, seat.z), style = styled[c.style] ? c.style : 'han', T = styled[style];
    const band = T.bands.reduce((b, z, i) => (Math.abs(z - seat.z) < Math.abs(T.bands[b] - seat.z) ? i : b), 0);
    const t = T.towns.find((q) => q.tier === c.tier && q.band === band);
    const city = { id: c.id, cx: n(cx), cy: n(cy), flag: [n(cx + t.flag[0]), n(cy + t.flag[1])], tag: [n(cx + t.tag[0]), n(cy + t.tag[1])], rx: t.rx, ry: t.ry,
      town: { style, col: T.tiers.indexOf(c.tier), row: band } };
    board.cities.push(city); added.push(city);
    pos[c.id] = new THREE.Vector3(seat.x, seat.y, seat.z); seats.push({ id: c.id, x: seat.x, z: seat.z });
  }
  // A pack's roads by the sand table's own course (the fewest bridges), as strategyroads.js draws them.
  const waterAt = waterIndex(regions.length ? [...meta.water, ...regions.flatMap((r) => r.meta.water)] : meta.water, { cell: 0.5, margin: 0.09 }), wetCost = wetCostOf(waterAt);
  const baked = new Set(board.roads.map((r) => `${Math.min(r.a, r.b)}-${Math.max(r.a, r.b)}`));
  for (const c of data.cities) for (const m of c.roads) if (c.id < m && !baked.has(`${c.id}-${m}`)) {
    const pts = courseOf(c.id, m, pos, groundY, wetCost), sea = pts.map((q) => heightAt(q.x, q.z) < SEA_Y + 0.01 && !waterAt(q.x, q.z));
    board.roads.push({ a: c.id, b: m, sea, pack: true, p: pts.flatMap((q, i) => project(q.x, Math.max(q.y, sea[i] ? SEA_Y : heightAt(q.x, q.z)), q.z)).map(n) });
  }
  return { towns, styles: [...new Set(added.map((c) => c.town.style))], added, groundAt, seats, regions };
}

// The board's coordinates and the first picture are in before it returns, so the map never opens blank. ctx.month: the month to open on
// (the title's 季春 unless a switch brings it in mid-game); ctx.onPicturesFailed: no picture could be had, and there is none to keep showing.
export async function createStrategyFlat(ctx) {
  const { data, month: start = 2 } = ctx;
  const board = await (await fetch(`${DIR}/board.json`)).json();
  const pack = data.pack ? await packBoard(board, data) : null; // a pack that changes no city or road leaves them as they are
  const [W, H] = board.size, R = pack?.regions ?? [], cities = [];
  // The view's bounds: the original pictures' board, and each region's window beside it.
  const B = R.length ? R.reduce((b, { flat: { rect: [x, y, w, h] } }) => ({ x0: Math.min(b.x0, x), y0: Math.min(b.y0, y), x1: Math.max(b.x1, x + w), y1: Math.max(b.y1, y + h) }), { ...board.bounds }) : board.bounds;
  for (const c of board.cities) cities[c.id] = c;

  const wrap = Object.assign(document.createElement('div'), { className: 'flatstrategy' }), cv = document.createElement('canvas');
  const layer = Object.assign(document.createElement('div'), { className: 'labels' }); // not the CSS2D renderer's: setMode empties that one
  wrap.append(cv, layer); document.body.append(wrap);
  const g = cv.getContext('2d', { alpha: false });

  // ---- The view: a zoom and the picture point at the middle of the window, so a resize keeps both. `goal` may ask for more than the
  // board allows (a city's focus at the whole board): held() is what the window can show of it, and the wish applies once zoomed in.
  let vw = 1, vh = 1, dpr = 1, kMin = 1, asleep = false; // asleep: under the other map, release() to ready()
  const view = { z: 1, cx: (B.x0 + B.x1) / 2, cy: (B.y0 + B.y1) / 2 }, goal = { ...view };
  // What overflows the window is all the play an axis has, so the slack opens up with the zoom instead of at a step, and a board that fits stays centred.
  const axis = (c, half, a, b, slack) => {
    const over = b - a - half * 2;
    if (over <= 0) return (a + b) / 2;
    const s = Math.min(slack, over);
    return clamp(c, a + half - s, b - half + s);
  };
  // Phone (2026-11-17): the top bar takes `bar` px off the top of the window (ctx.hudTop, eased in update()), and the north's towns
  // went under it. The view's middle is the middle of what is left, and the board's north edge stops at the bar's foot.
  // The northmost town's tag stands above the board's edge: under the bar the edge alone would leave it hidden, so the view may go
  // that much further north there (northTag: its anchor's y on the picture and how far up it reaches in px, stepped up included, from placeTags()).
  let bar = 0, northTag = null;
  const midY = () => (vh + bar) / 2;
  const northEdge = (k) => (bar > 0 && northTag ? Math.min(B.y0, northTag.y - northTag.h / k) : B.y0);
  const held = (v) => {
    const k = kMin * v.z;
    return { cx: axis(v.cx, vw / 2 / k, B.x0, B.x1, SLACK_X / k), cy: axis(v.cy, (vh - bar) / 2 / k, northEdge(k), B.y1, SLACK_Y / k) };
  };
  const viewState = () => { const k = kMin * view.z; return { k, x: vw / 2 - view.cx * k, y: midY() - view.cy * k }; };
  const hold = () => Object.assign(view, held(view));
  // A phone opens on the board filling the screen's width rather than whole (the whole board leaves its tags too small to tap);
  // pinching out still reaches the whole board.
  let homed = false;
  const zHome = () => (PHONE ? clamp(Math.max(vw / (B.x1 - B.x0), vh / (B.y1 - B.y0)) / kMin, 1, Z_MAX) : 1);
  function layout() {
    if (asleep) return; // ready() lays it out for the window as it then is
    dpr = Math.min(FLAT_DPR, devicePixelRatio || 1); vw = innerWidth; vh = innerHeight;
    cv.width = vw * dpr; cv.height = vh * dpr; cv.style.width = `${vw}px`; cv.style.height = `${vh}px`;
    kMin = Math.min(vw / (B.x1 - B.x0), vh / (B.y1 - B.y0));
    if (PHONE && !homed) { homed = true; view.z = goal.z = zHome(); }
    hold(); draw();
  }
  // From where the view can actually be, or a wish past the edge would swallow the next moves.
  const shift = (dx, dy) => { const c = held(goal); goal.cx = c.cx + dx; goal.cy = c.cy + dy; Object.assign(goal, held(goal)); };
  const focusCity = (cid) => { goal.cx = cities[cid].cx; goal.cy = cities[cid].cy; };
  function frame(cids) {
    const cs = cids.map((c) => cities[c]), xs = cs.flatMap((c) => [c.cx - c.rx, c.cx + c.rx]), ys = cs.flatMap((c) => [c.tag[1], c.cy + c.ry]);
    const [xa, xb, ya, yb] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)], MARGIN = 80, top = ctx.hudTop?.() ?? 0;
    goal.cx = (xa + xb) / 2; goal.cy = (ya + yb) / 2;
    // Fitted to the window under the top strip (the phone's bar, a map pick's picker): the view centres in what is left of it.
    goal.z = clamp(Math.min(goal.z, (vw - MARGIN * 2) / (xb - xa) / kMin, Math.max(1, vh - top - MARGIN * 2) / (yb - ya) / kMin), 1, Z_MAX); // only ever gives way
  }

  // ---- The title's slow pan, where the 3D map turns: app.js calls orbit each frame the title is up, and only then (a drag slides this map). A frame without
  // that call ends it: back to the whole board at the view's usual ease, a wish made meanwhile (begin's focusCity) left standing.
  let drift = null;
  function wander(dx) {
    drift ??= { phase: 0 }; drift.asked = true; drift.phase += Math.abs(dx) * TITLE_TURN;
    const k = kMin * TITLE_Z, reach = (a, b, win) => Math.max(0, (b - a - win / k) / 2);
    goal.z = TITLE_Z;
    goal.cx = drift.cx = (B.x0 + B.x1) / 2 + reach(B.x0, B.x1, vw) * Math.sin(drift.phase);
    goal.cy = drift.cy = (B.y0 + B.y1) / 2 + reach(B.y0, B.y1, vh) * Math.sin(drift.phase * 0.6);
  }
  function settleDrift() {
    if (!drift) return;
    if (drift.asked) { drift.asked = false; return; }
    if (goal.cx === drift.cx && goal.cy === drift.cy) { goal.cx = (B.x0 + B.x1) / 2; goal.cy = (B.y0 + B.y1) / 2; }
    goal.z = 1; drift = null;
  }

  // ---- The pictures: the one showing, those fading under it and the next season's stay decoded (about 44 MB each); the rest go.
  const pics = new Map(), loading = new Map();
  let want = seasonOf(start), trying = null, flying = null, snap = false, layers = []; // layers: bottom first; each { s, pic, t: 0…1 faded in }
  const load = (s) => {
    if (pics.has(s)) return Promise.resolve(pics.get(s));
    if (!loading.has(s)) {
      const bitmap = (f) => fetch(`${DIR}/${f}.webp`).then((r) => { if (!r.ok) throw new Error(`${r.status}`); return r.blob(); }).then((b) => createImageBitmap(b));
      // With a pack, the season's town pictures come with its board picture (a town with no picture would be a gap); they go with it.
      // A region's picture for the season comes with it too (its board would be a hole in the table).
      const regionPic = (r) => fetch(`${r.dir}/flat-${SEASONS[s]}.webp`).then((q) => { if (!q.ok) throw new Error(`${q.status}`); return q.blob(); }).then((b) => createImageBitmap(b));
      const ST = pack?.styles ?? [];
      loading.set(s, Promise.all([bitmap(SEASONS[s]), Promise.all(ST.map((st) => bitmap(st === 'han' ? `towns-${SEASONS[s]}` : `towns-${st}-${SEASONS[s]}`))), ...R.map(regionPic)])
        .then(([p, t, ...rp]) => { if (asleep) { p.close(); t.forEach((b) => b.close()); rp.forEach((b) => b.close()); throw new Error('released'); } if (t.length) p.towns = Object.fromEntries(ST.map((st, i) => [st, t[i]])); if (rp.length) p.regions = rp; pics.set(s, p); return p; }).finally(() => loading.delete(s)));
    }
    return loading.get(s);
  };
  const prune = () => {
    const keep = new Set([...layers.map((l) => l.s), want, (want + 1) % 4, trying]);
    for (const [s, p] of pics) if (!keep.has(s)) { p.close(); closeTowns(p); p.regions?.forEach((b) => b.close()); pics.delete(s); }
  };
  // Shows a season's picture when it is ready, the old one staying up until then; one that will not load gives way to a neighbour's.
  async function show(s, instant) {
    want = s; flying = s; snap = false;
    for (const c of [s, (s + 1) % 4, (s + 3) % 4]) {
      let pic = null;
      trying = c; // a neighbour in reach of being shown must not be released under it
      try { pic = await load(c); } catch { /* the next one, then */ }
      if (asleep) return; // released meanwhile: ready() shows the month afresh
      if (want !== s) { if (trying === c) trying = null; prune(); return; } // the month moved on meanwhile
      if (!pic) continue;
      if (c !== s) console.warn(`strategy map: the ${SEASONS[s]} picture did not load, showing ${SEASONS[c]}`);
      const jump = instant || snap; flying = null; snap = false;
      if (layers.at(-1)?.s !== c) { if (jump || !layers.length) layers = [{ s: c, pic, t: 1 }]; else layers.push({ s: c, pic, t: 0 }); }
      else if (jump) layers = [{ ...layers.at(-1), t: 1 }];
      trying = null; prune();
      load((s + 1) % 4).then(prune, () => {});
      return;
    }
    trying = null; flying = null; snap = false;
    console.warn(`strategy map: no picture for ${SEASONS[s]} or its neighbours, keeping what shows until the next season`);
    if (!layers.length) ctx.onPicturesFailed?.();
  }

  const tableTo = SEASON_TABLE.map((c) => new THREE.Color(c)), table = tableTo[want].clone();
  // What does not move from one frame to the next, kept: scaling the picture and stroking the roads are most of a frame at a high pixel ratio, and flags and rings keep every
  // frame from being skipped outright. Painted again only when something in it has changed.
  const under = document.createElement('canvas'), ug = under.getContext('2d', { alpha: false });
  const underSmall = document.createElement('canvas');
  let underKey = '', underPaints = 0, territoryFocus = false, territoryOn = false, territoryGame = null;
  let underX = 0, underY = 0, underK = 1, smallReady = false, lastDrawX = null, lastDrawY = null, lastDrawK = null, lastMoveAt = 0;
  let visibleFrames = 0, fastLabels = false;
  // The picture without the owners' tint and roads: cheap enough to draw every frame while the map moves or zooms.
  function paintBase(c2, k, x, y, hex) {
    c2.setTransform(dpr, 0, 0, dpr, 0, 0); c2.imageSmoothingEnabled = true; c2.imageSmoothingQuality = 'high';
    c2.globalCompositeOperation = 'source-over'; c2.globalAlpha = 1;
    c2.fillStyle = `#${hex}`; c2.fillRect(0, 0, vw, vh);
    for (const { pic, t } of layers) {
      c2.globalAlpha = t * t * (3 - 2 * t); c2.drawImage(pic, x, y, W * k, H * k);
      pic.regions?.forEach((rp, i) => { const [rx, ry, rw, rh] = R[i].flat.rect; c2.drawImage(rp, x + rx * k, y + ry * k, rw * k, rh * k); });
      if (pack) drawPackTowns(c2, pic.towns, k, x, y);
    }
    c2.globalAlpha = 1;
  }
  function paintWet(c2, wet) {
    if (wet) { c2.globalCompositeOperation = 'multiply'; c2.fillStyle = `rgb(${255 - 76 * wet}, ${255 - 66 * wet}, ${255 - 56 * wet})`; c2.fillRect(0, 0, vw, vh); c2.globalCompositeOperation = 'source-over'; }
  }
  // The seasonal wash, weather, tint and roads are part of the cached picture. A pan may only reuse it
  // while this key is unchanged; during a season fade the newly exposed strip must not show a different
  // season from the cached area.
  function styleKey(hex, wet) {
    let key = `${vw} ${vh} ${dpr} ${cv.width} ${cv.height} ${hex} ${territoryOn ? tintDraws : 0} ${territoryOn && territoryFocus} ${wet} ${roadsOn}`;
    for (const l of layers) key += ` ${l.s}:${l.t}`;
    return key;
  }
  function paintUnder(k, x, y, key, hex, wet) {
    if (key === underKey && k === underK && x === underX && y === underY) return;
    if (under.width !== cv.width || under.height !== cv.height) { under.width = cv.width; under.height = cv.height; }
    paintBase(ug, k, x, y, hex);
    if (territoryOn && tintDraws) {
      // Canvas colour blending keeps the picture's luminance and paint instead of covering it with a flat fill.
      const z = THREE.MathUtils.smoothstep(view.z, FLAT_TERRITORY_ZOOM[0], FLAT_TERRITORY_ZOOM[1]), attention = territoryFocus ? TERRITORY_FOCUS_SCALE : 1;
      const fill = (THREE.MathUtils.lerp(TERRITORY_FILL[1], TERRITORY_FILL[0], z) + TERRITORY_MID_BOOST * 4 * z * (1 - z)) * attention;
      // Smooth faction transitions while clipping the colour to owned land, so neither sea nor unowned land is tinted.
      const tx = x + TX * k, ty = y + TY * k; // the grid's corner on the pictures: theirs, or a region's further out
      ug.save(); ug.setTransform(dpr * k, 0, 0, dpr * k, dpr * tx, dpr * ty); ug.clip(ownedClip); ug.setTransform(dpr, 0, 0, dpr, 0, 0);
      ug.globalCompositeOperation = 'color'; ug.globalAlpha = fill;
      ug.imageSmoothingEnabled = true; ug.drawImage(tintCv, tx, ty, TWD * k, THD * k); ug.restore();
      ug.globalCompositeOperation = 'source-over'; ug.globalAlpha = 1;
      // Each owner clips its own side of the seam. Wide translucent strokes make the wash fall off
      // inward; their world width grows at far zoom without repacking the colour grid every frame.
      ug.setTransform(dpr * k, 0, 0, dpr * k, dpr * tx, dpr * ty);
      ug.lineCap = ug.lineJoin = 'round';
      for (let f = 0; f < FC; f++) if (f !== NONE && clipUsed[f]) {
        ug.save(); ug.clip(landClip); ug.clip(ownerClips[f]);
        for (let neutral = 0; neutral < 2; neutral++) {
          const i = f * 2 + neutral; if (!borderUsed[i]) continue;
          const weight = (neutral ? TERRITORY_NEUTRAL_BORDER : 1) * attention;
          ug.globalCompositeOperation = 'color'; ug.strokeStyle = HUES[f];
          for (let r = 0; r < FLAT_RIM_ALPHA.length; r++) {
            ug.lineWidth = 2 * PAN_UNIT * THREE.MathUtils.lerp(TERRITORY_BAND_WORLD[1], TERRITORY_BAND_WORLD[0], z) * FLAT_RIM_WIDTH[r];
            ug.globalAlpha = FLAT_RIM_ALPHA[r] * weight; ug.stroke(borderPaths[i]);
          }
        }
        for (let neutral = 0; neutral < 2; neutral++) {
          const i = f * 2 + neutral; if (!borderUsed[i]) continue;
          const weight = (neutral ? TERRITORY_NEUTRAL_BORDER : 1) * attention;
          ug.globalCompositeOperation = 'source-over'; ug.strokeStyle = FLAT_BORDER_COLORS[f];
          for (let q = 0; q < FLAT_GLOW_WIDTH.length; q++) { ug.lineWidth = FLAT_GLOW_PX * 2 * FLAT_GLOW_WIDTH[q] / k; ug.globalAlpha = FLAT_GLOW_ALPHA[q] * weight; ug.stroke(borderPaths[i]); }
          ug.lineWidth = TERRITORY_BORDER_HALF_PX * 2 / k; ug.globalAlpha = Math.min(1, FLAT_BORDER_ALPHA * (f === tintPlayer ? FLAT_BORDER_MINE : 1) * weight); ug.stroke(borderPaths[i]);
        }
        ug.restore();
      }
      if (clipUsed[NONE]) {
        ug.save(); ug.clip(landClip); ug.clip(ownerClips[NONE]); ug.globalCompositeOperation = 'source-over';
        for (let f = 0; f < FC; f++) if (f !== NONE && borderUsed[f * 2 + 1]) {
          const weight = TERRITORY_NEUTRAL_BORDER * attention; ug.strokeStyle = FLAT_BORDER_COLORS[f];
          for (let q = 0; q < FLAT_GLOW_WIDTH.length; q++) { ug.lineWidth = FLAT_GLOW_PX * 2 * FLAT_GLOW_WIDTH[q] / k; ug.globalAlpha = FLAT_GLOW_ALPHA[q] * weight; ug.stroke(borderPaths[f * 2 + 1]); }
          ug.lineWidth = TERRITORY_BORDER_HALF_PX * 2 / k; ug.globalAlpha = FLAT_BORDER_ALPHA * weight; ug.stroke(borderPaths[f * 2 + 1]);
        }
        ug.restore();
      }
      ug.setTransform(dpr, 0, 0, dpr, 0, 0); ug.globalAlpha = 1; ug.globalCompositeOperation = 'source-over';
    }
    // The pictures are baked in clear months: rain's grey light goes over the ground, under what must stay legible, as the 3D map's 'rain' and 'storm' lights do.
    paintWet(ug, wet);
    if (roadsOn) { ug.setTransform(dpr * k, 0, 0, dpr * k, dpr * x, dpr * y); drawRoads(ug); }
    underKey = key; underPaints++; underX = x; underY = y; underK = k; smallReady = false;
  }
  // Only zoom needs the half-resolution copy. A season turning may paint a new whole picture every frame.
  function smallFrame() {
    if (smallReady) return underSmall;
    const w = Math.max(1, Math.round(under.width / 2)), h = Math.max(1, Math.round(under.height / 2));
    if (underSmall.width !== w || underSmall.height !== h) { underSmall.width = w; underSmall.height = h; }
    const us = underSmall.getContext('2d', { alpha: false });
    us.imageSmoothingEnabled = true; us.imageSmoothingQuality = 'medium';
    us.drawImage(under, 0, 0, w, h); smallReady = true; return underSmall;
  }
  // A pack's towns' pictures, over each season's picture as it fades (so they turn with the season) and under the owners' tint. No
  // road is drawn with them: since 2026-11-21 the pictures carry none, and the 道路 overview and the selected city's beads are the roads.
  function drawPackTowns(c2, atlases, k, x, y) {
    if (!atlases) return;
    const [cw, ch] = pack.towns.cell, [ax, ay] = pack.towns.anchor; // every style's atlas is laid out as the Han one
    for (const c of pack.added) c2.drawImage(atlases[c.town.style], c.town.col * cw, c.town.row * ch, cw, ch, x + (c.cx - ax) * k, y + (c.cy - ay) * k, cw * k, ch * k);
  }
  function draw(dt = 0) {
    // The title's pan needs viewState alone while it covers the window. Gone, the next frame starts with the whole picture at the current view.
    if (asleep || document.querySelector('.tt')) { underKey = ''; return; }
    const { k, x, y } = viewState();
    const now = performance.now();
    const moving = lastDrawX != null && (Math.abs(k - lastDrawK) > 1e-9 || Math.abs(x - lastDrawX) > 0.01 || Math.abs(y - lastDrawY) > 0.01);
    if (moving) lastMoveAt = now;
    lastDrawX = x; lastDrawY = y; lastDrawK = k;
    const wet = skyOn && season.cur.rain > 0.05 ? +season.cur.rain.toFixed(3) : 0, hex = table.getHexString();
    const key = styleKey(hex, wet);
    // Move the kept picture while the view changes and its content matches. Rebuild at rest, or sooner if a pan leaves wide bare strips.
    // Zoom may leave more of the window bare until the scale bound; rebuild sooner if a pan during it leaves too little of the copy on screen.
    const shifted = Math.abs(k - underK) > 1e-6 || Math.abs(x - underX) > 0.01 || Math.abs(y - underY) > 0.01;
    const s = k / underK, dx = x - underX * s, dy = y - underY * s, right = dx + vw * s, bottom = dy + vh * s;
    const zooming = Math.abs(s - 1) > 0.001, minCoverage = zooming ? KEEP_MIN_ZOOM_COVERAGE : KEEP_MIN_COVERAGE;
    const coveredW = Math.max(0, Math.min(vw, right) - Math.max(0, dx)), coveredH = Math.max(0, Math.min(vh, bottom) - Math.max(0, dy));
    fastLabels = key === underKey && shifted && now - lastMoveAt <= KEEP_REST_MS && s >= 1 / KEEP_MAX_SCALE && s <= KEEP_MAX_SCALE && coveredW * coveredH >= minCoverage * vw * vh;
    if (fastLabels) {
      // Zooming in about a point near the middle makes the complete cached frame cover the new window;
      // then the cheap picture layer is not needed at all. Zooming out (or near a window edge) may leave
      // strips that the cached frame no longer reaches, so draw the current picture underneath those.
      const covers = dx <= 0.5 && right >= vw - 0.5 && dy <= 0.5 && bottom >= vh - 0.5;
      if (!covers) { paintBase(g, k, x, y, hex); paintWet(g, wet); }
      else { g.setTransform(dpr, 0, 0, dpr, 0, 0); g.fillStyle = `#${hex}`; g.fillRect(0, 0, vw, vh); }
      g.imageSmoothingQuality = 'medium';
      const source = zooming ? smallFrame() : under;
      const scaleX = s * under.width / source.width, scaleY = s * under.height / source.height;
      g.setTransform(scaleX, 0, 0, scaleY, dpr * dx, dpr * dy);
      g.globalAlpha = 1; g.drawImage(source, 0, 0);
    } else {
      paintUnder(k, x, y, key, hex, wet);
      g.setTransform(1, 0, 0, 1, 0, 0); g.globalAlpha = 1; g.drawImage(under, 0, 0);
    }
    visibleFrames++;
    // Rings and lines in picture px, so they scale with the board; what must stay legible at the whole board is sized in screen px below.
    g.setTransform(dpr * k, 0, 0, dpr * k, dpr * x, dpr * y);
    drawRings();
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    drawFlow(k, x, y);
    drawFlags(k, x, y);
    g.setTransform(dpr * k, 0, 0, dpr * k, dpr * x, dpr * y);
    drawPulses();
    g.setTransform(dpr, 0, 0, dpr, 0, 0); g.globalAlpha = 1;
    if (skyOn) drawSky(k, y, dt);
  }

  // ---- Owners' tint: a transparent colour grid over the existing seasonal pictures; land/sea is stored independently
  // of the old distance falloff, whose zero also covered land far from any city.
  const T = board.tint, TW0 = T.territory?.w ?? T.w, TH0 = T.territory?.h ?? T.h, GX = W / TW0, GY = H / TH0;
  // With regions the grid takes in each region's land, on the same cells (the bake snaps its window to them): UX0, UY0 the grid's
  // first cell on the original's, TX, TY its corner in picture px, TWD × THD its size. Without, the original grid as it is.
  const UX0 = Math.min(0, ...R.map((r) => r.flat.cell[0])), UY0 = Math.min(0, ...R.map((r) => r.flat.cell[1]));
  const TW = Math.max(TW0, ...R.map((r) => r.flat.cell[0] + r.flat.land.w)) - UX0, TH = Math.max(TH0, ...R.map((r) => r.flat.cell[1] + r.flat.land.h)) - UY0;
  const TX = UX0 * GX, TY = UY0 * GY, TWD = R.length ? TW * GX : W, THD = R.length ? TH * GY : H;
  const cellX = (i) => (R.length ? (i + UX0 + 0.5) * GX : (i + 0.5) / TW * W), cellY = (j) => (R.length ? (j + UY0 + 0.5) * GY : (j + 0.5) / TH * H);
  let tintCells = null, tintCv, tintG, tintPx;
  const unrun = (code, n) => { // a baked grid's run-length cells: city id, or −1 for sea and outside
    const packed = atob(code), cells = new Int16Array(n); let at = 0; if (packed.length % 2) throw new Error('flat territory runs are incomplete');
    for (let i = 0; i < packed.length; i += 2) {
      const value = packed.charCodeAt(i) - 1, length = packed.charCodeAt(i + 1);
      if (!length || at + length > n) throw new Error('flat territory run has the wrong size');
      cells.fill(value, at, at + length); at += length;
    }
    if (at !== n) throw new Error('flat territory grid has the wrong size');
    return cells;
  };
  function initTint() {
    if (tintCells) return;
    let cells = new Int16Array(TW0 * TH0);
    if (T.territory) {
      const packed = atob(T.territory.city);
      if (T.territory.encoding === 'rle8') {
        let at = 0; if (packed.length % 2) throw new Error('flat territory runs are incomplete');
        for (let i = 0; i < packed.length; i += 2) {
          const value = packed.charCodeAt(i) - 1, length = packed.charCodeAt(i + 1);
          if (!length || at + length > cells.length) throw new Error('flat territory run has the wrong size');
          cells.fill(value, at, at + length); at += length;
        }
        if (at !== cells.length) throw new Error('flat territory grid has the wrong size');
      } else {
        if (packed.length !== cells.length) throw new Error('flat territory grid has the wrong size');
        for (let i = 0; i < cells.length; i++) cells[i] = packed.charCodeAt(i) - 1;
      } // zero is sea/outside; otherwise city id + 1
    } else for (let i = 0; i < cells.length; i++) cells[i] = (T.land ? T.land[i] : T.k[i] > 0) ? T.near[i] : -1; // older cached metadata stays safe at sea
    if (R.length) { // the original's cells and each region's land in the larger grid; the region's towns are given below, as any pack's
      const all = new Int16Array(TW * TH).fill(-1);
      for (let j = 0; j < TH0; j++) all.set(cells.subarray(j * TW0, (j + 1) * TW0), (j - UY0) * TW - UX0);
      for (const { flat: { cell: [ci, cj], land } } of R) {
        const own = unrun(land.city, land.w * land.h);
        for (let j = 0; j < land.h; j++) for (let i = 0; i < land.w; i++) if (own[j * land.w + i] >= 0) all[(cj + j - UY0) * TW + ci + i - UX0] = own[j * land.w + i];
      }
      cells = all;
    }
    // A pack's towns take the land nearer them than any other town, by the 3D board's own rule; the rest of the grid stays as baked.
    if (pack?.added.length) for (let j = 0; j < TH; j++) for (let i = 0; i < TW; i++) {
      const q = j * TW + i; if (cells[q] < 0) continue;
      const g = pack.groundAt(cellX(i), cellY(j)), near = pack.seats[nearestSeat(g.x, g.z, pack.seats)].id;
      if (near >= board.cities.length - pack.added.length) cells[q] = near;
    }
    tintCv = Object.assign(document.createElement('canvas'), { width: TW, height: TH }); tintG = tintCv.getContext('2d'); tintPx = tintG.createImageData(TW, TH); tintCells = cells;
  }
  const tintOwners = new Int16Array(data.cities.length).fill(-1);
  // Every house's wash and line colour: the original seven's, then a pack's (its land colour). F: owner slots, the unowned 7 among them.
  const HUES = data.factions.map((_, f) => territoryHex(f, data.factions)), FC = Math.max(HUES.length, TERRITORY_PALETTE.length), F = Math.max(FC, NONE + 1);
  const FLAT_BORDER_COLORS = HUES.map((c) => new THREE.Color(c).multiplyScalar(FLAT_BORDER_GAIN).getStyle());
  let tintDraws = 0, tintPlayer = -1, borderPaths = null, borderUsed = [], ownerClips = null, landClip = null, ownedClip = null, clipUsed = [];
  function focusTerritory() {
    const on = !!candidates || !!warShow;
    if (on !== territoryFocus) { territoryFocus = on; if (territoryOn) underKey = ''; }
  }
  // territoryOnly: one house's land alone (the legend's ruler, app.js), the others' left as if unowned (strategy.js does the same).
  let territoryOnly = null;
  const shownOwner = (c) => (territoryOnly == null || c.faction === territoryOnly ? c.faction : NONE);
  function paintTint(gs) {
    initTint();
    let changed = tintPlayer !== gs.player;
    for (const c of gs.cities) if (tintOwners[c.id] !== shownOwner(c)) changed = true;
    if (!changed) return;
    tintPlayer = gs.player; for (const c of gs.cities) tintOwners[c.id] = shownOwner(c);
    const hues = gs.cities.map((c) => (tintOwners[c.id] === NONE ? null : new THREE.Color(HUES[c.faction]).convertLinearToSRGB())), d = tintPx.data;
    for (let i = 0; i < tintCells.length; i++) {
      const hue = tintCells[i] < 0 ? null : hues[tintCells[i]], p = i * 4;
      d[p] = hue ? hue.r * 255 + 0.5 : 0; d[p + 1] = hue ? hue.g * 255 + 0.5 : 0; d[p + 2] = hue ? hue.b * 255 + 0.5 : 0; d[p + 3] = hue ? 255 : 0;
    }
    // Marching squares connects cell-edge midpoints, softening the coarse picture grid's otherwise square corners.
    borderPaths = Array.from({ length: FC }, () => [new Path2D(), new Path2D()]).flat(); borderUsed = borderPaths.map(() => false);
    ownerClips = Array.from({ length: F }, () => new Path2D()); landClip = new Path2D(); ownedClip = new Path2D(); clipUsed = ownerClips.map(() => false);
    const xs = new Float32Array(4), ys = new Float32Array(4), kinds = new Int16Array(4), gx = R.length ? GX : W / TW, gy = R.length ? GY : H / TH;
    // Horizontal runs keep the clipping paths small and ensure colour and glow cannot spill onto the sea.
    for (let j = 0; j < TH; j++) for (let i = 0; i < TW;) {
      const city = tintCells[j * TW + i], f = city < 0 ? -1 : tintOwners[city]; let end = i + 1;
      while (end < TW) { const c = tintCells[j * TW + end], next = c < 0 ? -1 : tintOwners[c]; if (next !== f) break; end++; }
      if (f >= 0) landClip.rect(i * gx, j * gy, (end - i) * gx, gy);
      if (f >= 0 && f !== NONE) ownedClip.rect(i * gx, j * gy, (end - i) * gx, gy);
      i = end;
    }
    // Clip against the same midpoint contours as the strokes, not square cells: each side keeps its own colour at diagonal borders.
    const ownerAt = (i) => tintCells[i] < 0 ? -1 : tintOwners[tintCells[i]], fx = new Float32Array(4), fy = new Float32Array(4), owners = new Int8Array(4);
    for (let j = 0; j < TH - 1; j++) for (let i = 0; i < TW - 1;) {
      const a = j * TW + i, f = ownerAt(a), b = ownerAt(a + 1), c = ownerAt(a + TW), e = ownerAt(a + TW + 1);
      if (f === b && f === c && f === e) {
        let end = i + 1; while (end < TW - 1) { const n = j * TW + end; if (ownerAt(n) !== f || ownerAt(n + 1) !== f || ownerAt(n + TW) !== f || ownerAt(n + TW + 1) !== f) break; end++; }
        if (f >= 0) { ownerClips[f].rect((i + .5) * gx, (j + .5) * gy, (end - i) * gx, gy); clipUsed[f] = true; }
        i = end; continue;
      }
      owners.set([f, b, e, c]); fx.set([(i + .5) * gx, (i + 1.5) * gx, (i + 1.5) * gx, (i + .5) * gx]); fy.set([(j + .5) * gy, (j + .5) * gy, (j + 1.5) * gy, (j + 1.5) * gy]);
      for (let q = 0; q < 4; q++) {
        const faction = owners[q]; if (faction < 0 || owners.indexOf(faction) !== q) continue;
        const path = ownerClips[faction]; let started = false;
        const point = (x, y) => { if (!started) { path.moveTo(x, y); started = true; } else path.lineTo(x, y); };
        for (let n = 0; n < 4; n++) { const next = (n + 1) % 4, here = owners[n] === faction, there = owners[next] === faction;
          if (here) point(fx[n], fy[n]); if (here !== there) point((fx[n] + fx[next]) / 2, (fy[n] + fy[next]) / 2);
        }
        if (started) { path.closePath(); clipUsed[faction] = true; }
      }
      i++;
    }
    const cross = (a, b, x, y, n) => {
      if (tintCells[a] < 0 || tintCells[b] < 0) return n;
      const fa = tintOwners[tintCells[a]], fb = tintOwners[tintCells[b]];
      if (fa === fb || fa == null || fb == null || fa < 0 || fb < 0) return n;
      xs[n] = x; ys[n] = y; kinds[n] = Math.min(fa, fb) * F + Math.max(fa, fb);
      return n + 1;
    };
    const segment = (kind, x0, y0, x1, y1) => {
      const a = Math.floor(kind / F), b = kind % F, neutral = a === NONE || b === NONE ? 1 : 0;
      for (const f of [a, b]) if (f !== NONE) { const i = f * 2 + neutral, p = borderPaths[i]; borderUsed[i] = true; p.moveTo(x0, y0); p.lineTo(x1, y1); }
    };
    for (let j = 0; j < TH - 1; j++) for (let i = 0; i < TW - 1; i++) {
      const a = j * TW + i, b = a + 1, c = a + TW, e = c + 1, x = (i + 0.5) * gx, y = (j + 0.5) * gy;
      let n = 0; n = cross(a, b, x + gx / 2, y, n); n = cross(b, e, x + gx, y + gy / 2, n);
      n = cross(c, e, x + gx / 2, y + gy, n); n = cross(a, c, x, y + gy / 2, n);
      if (n === 2 && kinds[0] === kinds[1]) {
        segment(kinds[0], xs[0], ys[0], xs[1], ys[1]);
      } else if (n > 1) for (let q = 0; q < n; q++) {
        segment(kinds[q], xs[q], ys[q], x + gx / 2, y + gy / 2);
      }
    }
    tintG.putImageData(tintPx, 0, 0); tintDraws++;
  }

  // ---- 道路 overview: one path for all the land and one for the sea, made once; one path, so where two roads meet they do not darken twice.
  let roadPaths = null;
  const insideTown = (c, x, y) => Math.hypot((x - c.cx) / c.rx, (y - c.cy) / c.ry) < CLEAR;
  function makeRoadPaths() {
    const land = new Path2D(), sea = new Path2D();
    for (const r of board.roads) {
      const n = r.sea.length, A = cities[r.a], B = cities[r.b];
      let lastSea = null;
      for (let k = 0; k < n - 1; k++) {
        const [x, y, nx, ny] = [r.p[k * 2], r.p[k * 2 + 1], r.p[k * 2 + 2], r.p[k * 2 + 3]];
        if (insideTown(A, nx, ny) || insideTown(B, x, y)) { lastSea = null; continue; }
        const atSea = r.sea[k] && r.sea[k + 1], path = atSea ? sea : land;
        if (atSea !== lastSea) path.moveTo(x, y);
        path.lineTo(nx, ny); lastSea = atSea;
      }
    }
    roadPaths = { land, sea };
  }
  function drawRoads(g) {
    if (!roadPaths) makeRoadPaths();
    const { land, sea } = roadPaths;
    g.lineJoin = 'round'; g.lineCap = 'round'; g.setLineDash([]);
    g.strokeStyle = '#2a1606'; g.globalAlpha = 0.55; g.lineWidth = ROAD_EDGE; g.stroke(land);
    g.strokeStyle = '#ffd878'; g.globalAlpha = 0.95; g.lineWidth = ROAD; g.stroke(land);
    g.lineCap = 'butt'; g.setLineDash([DASH, DASH]);
    g.strokeStyle = '#2a1606'; g.globalAlpha = 0.5; g.lineWidth = ROAD_EDGE; g.stroke(sea);
    g.strokeStyle = '#e8f4ff'; g.globalAlpha = 0.95; g.lineWidth = ROAD; g.stroke(sea);
    g.setLineDash([]); g.globalAlpha = 1;
  }

  // ---- The selected city's roads: beads spaced as the 3D map's along each road from this city out, a wave running down them (sin(time * 6 - t * 3)). Worked out once per selection.
  let flow = [];
  function makeFlow(cid) {
    flow = [];
    if (cid == null) return;
    for (const r of board.roads) {
      if (r.a !== cid && r.b !== cid) continue;
      const n = r.p.length / 2, at = (k) => (r.a === cid ? k : n - 1 - k) * 2, other = cities[r.a === cid ? r.b : r.a], home = cities[cid];
      let run = 0, next = 0.3;
      for (let k = 1; k < n - 5; k++) {
        const [px, py, x, y] = [r.p[at(k - 1)], r.p[at(k - 1) + 1], r.p[at(k)], r.p[at(k) + 1]];
        run += Math.hypot(x - px, (y - py) / DOWN) / PAN_UNIT;
        if (run < next) continue;
        next += 0.18;
        if (!insideTown(home, x, y) && !insideTown(other, x, y)) flow.push({ x, y, t: run });
      }
    }
  }
  const BEADS = [[0.72, []], [0.82, []], [0.92, []], [1, []]]; // by the wave's height: a handful of fills a frame, not one per bead
  function drawFlow(k, x, y) {
    if (!flow.length) return;
    for (const b of BEADS) b[1].length = 0;
    const r = Math.max(1.5, 5.5 * k), lift = 0.08 * PAN_UNIT * UP * k;
    g.beginPath();
    for (const b of flow) {
      const wave = Math.max(0, Math.sin(time * 6 - b.t * 3)), px = b.x * k + x, py = b.y * k + y - wave * lift, R = r * (1 + 0.4 * wave);
      if (px < -9 || py < -9 || px > vw + 9 || py > vh + 9) continue;
      g.moveTo(px + R + 1, py); g.arc(px, py, R + 1, 0, Math.PI * 2); // a dark edge, or gold on snow and sand is lost
      BEADS[Math.min(3, Math.floor(wave * 4))][1].push(px, py, R);
    }
    g.fillStyle = '#2a1606'; g.globalAlpha = 0.38; g.fill();
    g.fillStyle = '#ffe080';
    for (const [alpha, list] of BEADS) {
      g.beginPath(); g.globalAlpha = alpha;
      for (let i = 0; i < list.length; i += 3) { g.moveTo(list[i] + list[i + 2], list[i + 1]); g.arc(list[i], list[i + 1], list[i + 2], 0, Math.PI * 2); }
      g.fill();
    }
    g.globalAlpha = 1;
  }

  // ---- The rings, at the 3D map's sizes and beat. The picture is brighter than a lit board, snow above all, where a glow alone goes unseen: each lies on a thin dark band.
  let ringAt = null; // what the pointer or a list points at: one ring, as the 3D map's, whichever last spoke
  const band = (c, [a, b], s) => { g.beginPath(); g.ellipse(c.cx, c.cy, c.rx * b * s, c.ry * b * s, 0, 0, Math.PI * 2); g.ellipse(c.cx, c.cy, c.rx * a * s, c.ry * a * s, 0, 0, Math.PI * 2); };
  function ring(c, kind, s, color, alpha, op) {
    const w = RINGS[kind];
    band(c, [w[0] - 0.04, w[1] + 0.04], s); g.fillStyle = '#1c0e04'; g.globalAlpha = 0.3 + alpha * 0.2; g.fill('evenodd');
    band(c, w, s); g.globalCompositeOperation = op; g.fillStyle = color; g.globalAlpha = alpha; g.fill('evenodd');
    g.globalCompositeOperation = 'source-over'; g.globalAlpha = 1;
  }
  function drawRings() {
    const s4 = Math.sin(time * 4), s5 = Math.sin(time * 5);
    if (ringAt != null) ring(cities[ringAt], 'hover', 1, '#ffe060', 0.6 + s4 * 0.3, 'source-over');
    if (selected != null) ring(cities[selected], 'sel', 1 + s4 * 0.05, '#fff4c0', 0.55 + s4 * 0.3, 'lighter');
    if (candidates) for (const id of candidates) ring(cities[id], 'cand', 1 + 0.08 * (0.5 + 0.5 * s5), '#ffd860', 0.55 + 0.35 * s5, 'lighter');
  }

  // ---- A ring that spreads from a city once (.9 s), as the 3D map's: the same world size wherever it is, so not the city's own.
  const pulses = [];
  const pulse = (cid, color, delay = 0) => { pulses.push({ c: cities[cid], color, t0: time + delay }); };
  function drawPulses() {
    if (!pulses.length) return;
    g.globalCompositeOperation = 'lighter';
    for (const { c, color, t0 } of pulses) {
      const u = (time - t0) / 0.9;
      if (u < 0 || u >= 1) continue;
      const s = (1 + u * 2.2) * PAN_UNIT;
      g.beginPath(); g.ellipse(c.cx, c.cy, 0.5 * s, 0.5 * s * DOWN, 0, 0, Math.PI * 2); g.ellipse(c.cx, c.cy, 0.4 * s, 0.4 * s * DOWN, 0, 0, Math.PI * 2);
      g.fillStyle = color; g.globalAlpha = 1 - u; g.fill('evenodd');
    }
    g.globalCompositeOperation = 'source-over'; g.globalAlpha = 1;
  }

  // ---- The flags and the rulers' crowns, in the owners' colours. The 3D map's cloth grows as the view pulls back and so does this, down to a size that still reads.
  // Same wave as the 3D cloth (sin(time * 3 + x * 14 + i), its amplitude growing to the fly), folds shaded by its slope.
  const flagColors = data.cities.map((c) => colorOf(c.faction));
  let crowned = [];
  const FOLDS = 6;
  function drawFlags(k, x, y) {
    const w = Math.max(FLAG_MIN, FLAG_W * PAN_UNIT * k), h = w * 0.6, sway = w * 0.1 * DOWN, pole = Math.max(1, 2.6 * k);
    for (const c of board.cities) {
      const px = c.flag[0] * k + x, top = c.flag[1] * k + y, py = top + 1.5; // the pole's tip shows over the cloth
      if (px < -w * 2 || py < -h * 2 || px > vw + w || py > vh + h * 2) continue;
      const lift = (i) => Math.sin(time * 3 + 0.26 * i / FOLDS * 14 + c.id) * sway * i / FOLDS;
      const cloth = () => {
        g.beginPath();
        for (let i = 0; i <= FOLDS; i++) g[i ? 'lineTo' : 'moveTo'](px + w * i / FOLDS, py + lift(i));
        for (let i = FOLDS; i >= 0; i--) g.lineTo(px + w * i / FOLDS, py + h + lift(i));
        g.closePath();
      };
      g.fillStyle = '#2a1a0e'; g.fillRect(px - pole / 2, top, pole, POLE * k); // the picture's own is a hair at the whole board
      cloth(); g.fillStyle = flagColors[c.id]; g.fill();
      for (let i = 0; i < FOLDS; i++) {
        const slope = lift(i + 1) - lift(i), shade = clamp(slope / (sway * 0.4 || 1), -1, 1) * 0.22;
        if (Math.abs(shade) < 0.02) continue;
        const [xa, xb] = [px + w * i / FOLDS, px + w * (i + 1) / FOLDS], [ya, yb] = [py + lift(i), py + lift(i + 1)];
        g.fillStyle = shade > 0 ? `rgba(0,0,0,${shade})` : `rgba(255,255,255,${-shade})`;
        g.beginPath(); g.moveTo(xa, ya); g.lineTo(xb, yb); g.lineTo(xb, yb + h); g.lineTo(xa, ya + h); g.closePath(); g.fill();
      }
      cloth(); g.strokeStyle = 'rgba(26,14,6,.8)'; g.lineWidth = 1; g.lineJoin = 'round'; g.stroke();
    }
    const R = Math.max(4, 0.09 * PAN_UNIT * k);
    for (const id of crowned) {
      const c = cities[id], px = c.tag[0] * k + x, py = (c.tag[1] + 0.13 * PAN_UNIT * UP) * k + y; // just under its tag, as in 3D
      g.beginPath(); g.moveTo(px, py - R * 1.25); g.lineTo(px + R, py); g.lineTo(px, py + R * 1.25); g.lineTo(px - R, py); g.closePath();
      g.fillStyle = '#ffe680'; g.fill(); g.strokeStyle = 'rgba(40,22,6,.85)'; g.lineWidth = 1; g.stroke();
    }
  }

  // ---- A war between two AI factions (createStrategy's aiWar, driven by app.js): the war plays in a window at the side of the map (vignette.js warWindow) and its
  // outcome flashes on the city (announce); here only the view, which frames the two cities for the march and holds there, so the window placed clear of them stays clear.
  let warShow = null;
  function aiWar({ from, to }) {
    warShow?.dispose();
    let stage = null;
    // The view the show gives back: what the player had, kept up with any move of his since the show last moved it. Zoom and place are his separately.
    let home = null, mine = null;
    const ownMoves = () => {
      home ??= { ...goal }; mine ??= goal;
      if (goal.z !== mine.z) home.z = goal.z;
      if (goal.cx !== mine.cx || goal.cy !== mine.cy) { home.cx = goal.cx; home.cy = goal.cy; }
    };
    const show = warShow = {
      march() {
        stage = 'march'; ownMoves();
        if (from != null && from !== to) frame([from, to]); else focusCity(to);
        mine = { ...goal };
      },
      clash() { stage = 'clash'; },
      end() { stage = 'end'; },
      tick() {},
      dispose() {
        if (warShow !== show) return;
        warShow = null; focusTerritory();
        // The show moved the view on its own account: the player gets his back, with whatever he changed himself.
        if (home) { ownMoves(); Object.assign(goal, home); }
      },
      debug: () => ({ stage }),
    };
    focusTerritory(); return show;
  }

  // ---- The month's weather, on the 3D map's rule by place: snow north of the snow line and blossom south of the 黄河. The 3D map asks that of the middle of its view; this one can
  // show both ends of the country at once, so the two fall only over their own rows, fading across the same bands, on a layer of their own that a gradient masks. Rain and leaves fall everywhere.
  const sky = createSky2d(), bounded = createSky2d(); // bounded: its own, so the storm's flash is never drawn twice
  const skyMain = { rain: 0, fall: 0, thunder: 0 }, skySnow = { snowfall: 0 }, skyPetals = { petals: 0 };
  let skyOn = true, skyCv = null, skyG = null; // skyOn: tests that read the picture's pixels turn it off (debugSky)
  // Each kind's band in picture rows: full at `from`, nothing at `to`.
  const bandOf = (kind) => (kind === 'snowfall' ? [ROW(U.uSnowLat.value - 0.5), ROW(U.uSnowLat.value - 2.5)] : [ROW(37.5), ROW(40)]);
  function drawBounded(levels, kind, k, y, opts) {
    const [from, to] = bandOf(kind), a = from * k + y, b = to * k + y;
    const fadesSouth = to > from, gone = fadesSouth ? b <= 0 : b >= vh, whole = fadesSouth ? a >= vh : a <= 0; // the band off the window on one side or the other: nothing to mask
    if (gone) return;
    if (whole) { bounded.draw(g, levels, opts); return; }
    if (!skyCv) { skyCv = document.createElement('canvas'); skyG = skyCv.getContext('2d'); }
    if (skyCv.width !== cv.width || skyCv.height !== cv.height) { skyCv.width = cv.width; skyCv.height = cv.height; }
    skyG.setTransform(dpr, 0, 0, dpr, 0, 0); skyG.globalCompositeOperation = 'source-over'; skyG.clearRect(0, 0, vw, vh);
    bounded.draw(skyG, levels, opts);
    const mask = skyG.createLinearGradient(0, a, 0, b); mask.addColorStop(0, '#000'); mask.addColorStop(1, '#0000');
    skyG.globalCompositeOperation = 'destination-in'; skyG.fillStyle = mask; skyG.fillRect(0, 0, vw, vh);
    g.drawImage(skyCv, 0, 0, vw, vh);
  }
  function drawSky(k, y, dt) {
    const cur = season.cur, opts = { width: vw, height: vh, cell: SKY_CELL, time, dt };
    skyMain.rain = cur.rain; skyMain.fall = cur.fall; skyMain.thunder = cur.thunder;
    sky.draw(g, skyMain, opts);
    if (cur.snowfall > 0.001) { skySnow.snowfall = cur.snowfall; drawBounded(skySnow, 'snowfall', k, y, opts); }
    if (cur.petals > 0.001) { skyPetals.petals = cur.petals; drawBounded(skyPetals, 'petals', k, y, opts); }
  }

  // ---- The month drives the shared uniforms too: 白兵 and 单挑 read them whichever map is up.
  const season = createSeasons(start);
  let time = 0, showing = Promise.resolve();
  function setSeason(m, instant = false) {
    season.setMonth(m, instant ? 0 : FADE);
    if (asleep) { want = seasonOf(m); ctx.onSeason?.(m, instant); return; } // ready() shows it
    // A picture not up yet is on its way, or has failed: that gets another go at the next season, not on every refresh.
    const s = seasonOf(m);
    if (s !== want || (instant && layers.at(-1)?.s === s)) showing = show(s, instant);
    else if (instant && flying === s) snap = true; // on its way: it lands without a fade
    ctx.onSeason?.(m, instant);
  }

  // ---- The tags, as the 3D map's: a click selects the city, pointing lights it (T14).
  let selected = null, hovered = null, candidates = null, roadsOn = false, measured = false;
  function hoverCity(cid) {
    if (hovered === cid) return;
    if (hovered != null) marks[hovered].el.classList.remove('hov');
    hovered = ringAt = cid;
    if (cid != null) marks[cid].el.classList.add('hov');
  }
  const marks = data.cities.map((c) => {
    const el = document.createElement('div'); el.className = 'ctag'; el.style.setProperty('--c', colorOf(c.faction));
    const box = document.createElement('div'); box.className = 'cwrap'; box.append(el);
    Object.assign(box.style, { position: 'absolute', left: 0, top: 0, userSelect: 'none', zIndex: Math.round(cities[c.id].cy) }); // the south, nearer the eye, over the north
    el.addEventListener('click', (e) => { e.stopPropagation(); ctx.onCity(c.id); });
    el.addEventListener('pointerenter', () => hoverCity(c.id)); el.addEventListener('pointerleave', () => hoverCity(null));
    layer.append(box);
    return { el, box, dy: 0, w: 0, h: 0, far: null };
  });
  function refresh(gs, officerCount = (c) => c.officers.length) {
    setSeason(gs.month);
    territoryGame = gs; if (territoryOn) paintTint(gs);
    crowned = gs.cities.filter((c) => gs.factions.some((f) => f.ruler != null && f.city === c.id && c.officers.includes(f.ruler))).map((c) => c.id);
    for (const c of gs.cities) {
      const m = marks[c.id];
      flagColors[c.id] = colorOf(c.faction);
      m.el.style.setProperty('--c', flagColors[c.id]); m.el.style.setProperty('--ink', tagInk(flagColors[c.id]));
      m.el.classList.toggle('mine', c.faction === gs.player);
      m.el.innerHTML = tagHtml(cityName(c.id), factionName(gs, c.faction), { mine: c.faction === gs.player, none: c.faction === NONE, count: officerCount(c) });
    }
    measured = false;
  }
  // The tags thin to names at the whole board, as the 3D map's do pulled back, and grow with the zoom.
  const FULL_FORM_Z = 1.4, tagScale = () => clamp(0.82 + (view.z - 1) * 0.24, 0.72, 1.06) * labelK(); // 系统 → 地图标签
  function placeTags(dt) {
    if (!measured) measured = measureTags(marks);
    const { k, x, y } = viewState(), s = tagScale(), entries = [];
    let north = null;
    for (const [i, m] of marks.entries()) {
      const c = cities[i], keep = roadsOn || i === selected || m.el.classList.contains('mine') || m.el.classList.contains('hl') || !!candidates?.has(i);
      const px = Math.round(c.tag[0] * k + x), py = Math.round(c.tag[1] * k + y);
      m.box.style.transform = `translate(-50%, -100%) translate(${px}px, ${py}px)`; // it stands on its anchor: on this flat view, centred there, it would hide the town
      m.el.style.setProperty('--s', s.toFixed(3))
      const far = view.z < FULL_FORM_Z && !keep;
      if (m.far !== far) { m.far = far; m.el.classList.toggle('far', far); measured = false; }
      const up = m.h * s / 2;
      entries.push({ m, s, d: -c.cy, keep, x: px, y0: py - up, foot: up }); // no depth here: the south first, its northern neighbours step up, as the 3D map's nearest first does
    }
    layoutTags(entries, { dt });
    // the highest tag once they have stepped up out of one another's way (m.dy, px, up is negative)
    for (const [i, m] of marks.entries()) { const c = cities[i], up = m.h * tagScale() - (m.dy || 0); if (m.h && (!north || c.tag[1] - up / k < north.y - north.h / k)) north = { y: c.tag[1], h: up }; }
    northTag = north;
  }
  // While the map is moving, collision avoidance and its offsetWidth/Height reads wait for the next still frame.
  // The tags still follow their anchors and the zoom, and keep their last stepped-up offset.
  function placeTagsFast() {
    const { k, x, y } = viewState(), s = tagScale().toFixed(3);
    for (const [i, m] of marks.entries()) {
      const c = cities[i], px = Math.round(c.tag[0] * k + x), py = Math.round(c.tag[1] * k + y);
      m.box.style.transform = `translate(-50%, -100%) translate(${px}px, ${py}px)`;
      m.el.style.setProperty('--s', s);
    }
  }

  // The city at a screen point: on its model or its ring, the nearest of those, and during a map pick a candidate first.
  const MIN_REACH = 12;
  const pick = (ndc) => {
    const { k, x, y } = viewState(), px = (ndc.x + 1) / 2 * vw, py = (1 - ndc.y) / 2 * vh;
    let best = null, bestD = Infinity;
    for (const c of board.cities) {
      const rx = Math.max(c.rx * k, MIN_REACH), top = Math.min(c.flag[1], c.tag[1]) * k + y, bot = (c.cy + c.ry) * k + y, h = Math.max((bot - top) / 2, MIN_REACH);
      const dx = (px - (c.cx * k + x)) / rx, dy = (py - (top + bot) / 2) / h;
      if (Math.abs(dx) > 1 || Math.abs(dy) > 1) continue;
      const d = Math.hypot(px - (c.cx * k + x), py - (c.cy * k + y)) - (candidates?.has(c.id) ? 1e6 : 0);
      if (d < bestD) { best = c; bestD = d; }
    }
    return best && data.cities[best.id];
  };

  // Under the 3D map this holds nothing it can make again: at 2560×1440 at a pixel ratio of 2 the three canvases are about 59 MB each and each picture about 44 MB.
  // The board's data, the tint and the road paths stay; so does the view, which layout() holds to the window on the way back.
  function release() {
    if (asleep) return;
    asleep = true;
    cv.width = cv.height = under.width = under.height = 0;
    underSmall.width = underSmall.height = 0;
    if (skyCv) skyCv.width = skyCv.height = 0;
    for (const p of pics.values()) { p.close(); closeTowns(p); }
    pics.clear(); layers = []; trying = flying = null; snap = false; underKey = '';
  }
  // The month's picture is in and painted when this lands; the other map stays up until then. Pictures on their way when it was released are dropped as they land.
  function wake() {
    asleep = false; layout(); measured = false; table.copy(tableTo[want]);
    showing = show(want, true).then(() => { draw(); });
  }

  const api = {
    flat: true, // no 3D frame (app.js); the flat war's HUD is another matter (flatHud)
    scene: new THREE.Scene(), camera: new THREE.PerspectiveCamera(), // post.setView and resize() read them
    refresh, setSeason,
    ready() { if (asleep) wake(); return showing; }, // the month's picture has landed, or could not
    release,
    get up() { return !asleep && layers.length > 0; }, // there is a picture to show this very frame
    get month() { return season.month; },
    get currentSeason() { return SEASONS[seasonOf(season.month)]; },
    aiWar,
    select(cid) { selected = cid; makeFlow(cid); },
    pulse(cid, color) { pulse(cid, color); },
    // A city's news (an AI war's outcome): three rings in the given colour and a badge over its tag for ms.
    announce(cid, text, color, ms) {
      for (const d of [0, 0.45, 0.9]) pulse(cid, color, d);
      const el = marks[cid].el; clearTimeout(el.newsT);
      el.classList.remove('news'); void el.offsetWidth; // a badge already up (守城 → 守住) blinks again for its news
      el.dataset.news = zh(text); el.style.setProperty('--news', color); el.classList.add('news');
      el.newsT = setTimeout(() => el.classList.remove('news'), ms);
    },
    // Take a city's badge down before its time (an AI war's 出兵 / 守城 as the outcome comes, or the show skipped).
    unannounce(cid) { const el = marks[cid]?.el; if (!el) return; clearTimeout(el.newsT); el.classList.remove('news'); },
    highlight(cid) { ringAt = cid; marks.forEach((m, i) => m.el.classList.toggle('hl', i === cid)); },
    focusCity,
    // As the 3D map's (src/strategy.js): the player's own zoom, given back over a city after the AI turns.
    pose: () => ({ kind: 'flat', z: goal.z }),
    returnTo(cid, p) {
      if (p?.kind === 'flat') goal.z = p.z;
      if (cities[cid]) focusCity(cid);
    },
    pickMode(cids, from = null) {
      candidates = cids ? new Set(cids) : null;
      marks.forEach((m, i) => { m.el.classList.toggle('cand', !!candidates?.has(i)); m.el.classList.toggle('dim', !!candidates && !candidates.has(i) && i !== from); });
      measured = false; // a candidate's tag shows its owner too (ui.css), and is taller for it
      focusTerritory();
    },
    frame,
    // 镜头复位: back to the whole board; the selected city, else `fallback`, stays the wish for the next zoom.
    resetView(fallback) {
      goal.z = zHome();
      const c = selected ?? fallback;
      if (cities[c]) focusCity(c); else { goal.cx = (B.x0 + B.x1) / 2; goal.cy = (B.y0 + B.y1) / 2; }
    },
    update(dt) {
      time += dt; season.update(dt, time); settleDrift();
      const ez = 1 - Math.exp(-dt * 8), ep = 1 - Math.exp(-dt * 5), to = held(goal);
      // Ease, then land: a picture creeping by a fraction of a pixel shimmers.
      const near = (v, t, e, tiny) => (Math.abs(t - v) < tiny ? t : v + (t - v) * e);
      bar = near(bar, ctx.hudTop?.() ?? 0, ep, 0.3);
      view.z = near(view.z, goal.z, ez, 2e-4); view.cx = near(view.cx, to.cx, ep, 0.2); view.cy = near(view.cy, to.cy, ep, 0.2); hold();
      table.lerp(tableTo[seasonOf(season.month)], 1 - Math.exp(-dt * 1.6));
      for (const l of layers) l.t = Math.min(1, l.t + dt / FADE);
      if (layers.at(-1)?.t >= 1 && layers.length > 1) { layers = [layers.at(-1)]; prune(); } // the top has fully covered what was under it
      for (let i = pulses.length - 1; i >= 0; i--) if (time - pulses[i].t0 >= 0.9) pulses.splice(i, 1);
      warShow?.tick(dt);
      if (document.hidden) return;
      draw(Math.min(0.05, dt)); if (fastLabels) placeTagsFast(); else placeTags(dt);
    },
    hover(ndc) { const c = pick(ndc); hoverCity(c ? c.id : null); return c; },
    hoverId(cid) { hoverCity(cid); return cid == null ? null : data.cities[cid]; }, // the gamepad's cursor (app.js)
    click(ndc) { const c = pick(ndc); ctx.onCity(c ? c.id : null); },
    roads(on) { roadsOn = on; },
    get roadsOn() { return roadsOn; },
    territory(on) { on = !!on; if (territoryOn === on) return; territoryOn = on; if (on && territoryGame) paintTint(territoryGame); underKey = ''; },
    get territoryOn() { return territoryOn; },
    territoryOf(f = null) { territoryOnly = f; if (territoryOn && territoryGame) { paintTint(territoryGame); underKey = ''; } },
    get territoryOnly() { return territoryOnly; },
    orbit: wander, rotate() {}, // no turning a picture: orbit is the title's pan
    // A left drag (app.js): the map follows the pointer at once.
    slide(dx, dy) { const k = kMin * view.z; view.cx -= dx / k; view.cy -= dy / k; shift(-dx / k, -dy / k); },
    // The wheel, about the spot under the pointer when it is given.
    zoom(d, at) {
      const z = clamp(goal.z * Math.exp(-d * 0.001), 1, Z_MAX);
      if (at) {
        const c = held(goal), ox = (at.x + 1) / 2 * vw - vw / 2, oy = (1 - at.y) / 2 * vh - midY(), k0 = kMin * goal.z, k1 = kMin * z;
        goal.cx = c.cx + ox / k0 - ox / k1; goal.cy = c.cy + oy / k0 - oy / k1;
      }
      goal.z = z;
    },
    pan(dx, dz) { shift(dx * PAN_UNIT, dz * PAN_UNIT); },
    focusPoint: () => FOCUS, // the frame loop stops before it asks (mode.flat)
    dof() {},
    // A city's centre on screen, in CSS px (tests and tools click the map as a player would).
    screenOfCity(id) { const { k, x, y } = viewState(); return { x: cities[id].cx * k + x, y: cities[id].cy * k + y }; },
    // As the 3D map's: where a city will be once the view settles, and the least slide that moves it (sx, sy) px from there (D53).
    tagOf: (id) => marks[id]?.el,
    screenAtRest(id) { const k = kMin * goal.z, c = held(goal); return { x: (cities[id].cx - c.cx) * k + vw / 2, y: (cities[id].cy - c.cy) * k + midY() }; },
    nudge(id, sx, sy) { const k = kMin * goal.z; shift(-sx / k, -sy / k); },
    viewState,
    debugSky(on) { skyOn = on; },
    debugUnder: () => under,
    flatDebug: () => ({
      layers: layers.map((l) => SEASONS[l.s]), held: [...pics.keys()].map((s) => SEASONS[s]),
      sizes: { cv: [cv.width, cv.height], under: [under.width, under.height], sky: [skyCv?.width ?? 0, skyCv?.height ?? 0] },
      hover: hovered, selected, candidates: [...(candidates ?? [])], roadsOn, territoryOn, flowCount: flow.length, flow: flow.map((b) => ({ ...b })), flagColors: [...flagColors], crowned: [...crowned], tintDraws, underPaints, pulses: pulses.length,
      visibleFrames, fastPath: fastLabels,
      weather: Object.fromEntries(['rain', 'snowfall', 'petals', 'fall', 'thunder'].map((n) => [n, season.cur[n]])), skyBands: { snowfall: bandOf('snowfall'), petals: bandOf('petals') }, aiWar: warShow?.debug() ?? null,
    }),
  };

  // A zoom about the pointer soon brings a tag under it: the wheel must not die there.
  wrap.addEventListener('wheel', (e) => { e.preventDefault(); api.zoom(e.deltaY, { x: e.clientX / vw * 2 - 1, y: 1 - e.clientY / vh * 2 }); }, { passive: false });
  layout(); addEventListener('resize', layout);
  await show(want, true); // what setSeason(start, true) would start, waited for
  setSeason(start, true);
  draw();
  return api;
}

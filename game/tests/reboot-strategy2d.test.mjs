// Pure 2D Strategy Map & 4-Season Terrain Bake Pipeline Verification (T-004).
// Verifies zero-3D static closure, projection & geometry across 50 cities (9 passes), arbitrary 20+ factions,
// zoom-tiered label de-overlapping, 4-season palettes, procedural/sandtable bake CLI, tri-lingual locale parity,
// and real headless Chromium rendering & interaction with WebGL hard-disabled + screenshot evidence.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { execFileSync, spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import { readModules } from '../tools/static_check.mjs';
import { setLocale } from '../src/core/i18n.js';
import {
  SEASONS,
  MAP_BOUNDS,
  SEASON_PALETTES,
  LOW_ZOOM_THRESHOLD,
  projectLonLat,
  unprojectXY,
  layoutCityLabels,
  computeLabelLayout,
  computeLabelOverlapArea,
  createStrategy2d,
} from '../src/reboot/strategy2d.js';
import * as bakeTool from '../tools/bake_reboot_flat.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const GAME_DIR = resolve(HERE, '..');
const ROOT_DIR = resolve(GAME_DIR, '..');
const SRC_DIR = join(GAME_DIR, 'src');
const EVIDENCE_DIR = join(ROOT_DIR, '.dev/feature-reboot/evidence/t004');

const CITIES = JSON.parse(readFileSync(join(GAME_DIR, 'data/reboot/cities.json'), 'utf8'));
const PROVINCES = JSON.parse(readFileSync(join(GAME_DIR, 'data/reboot/provinces.json'), 'utf8'));
const FACTIONS = JSON.parse(readFileSync(join(GAME_DIR, 'data/reboot/factions.json'), 'utf8'));
const CITY_NAMES_ZH = JSON.parse(readFileSync(join(GAME_DIR, 'locales/zh-Hans/reboot_cities.json'), 'utf8'));

const stripComments = (src) => src
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/(^|[^:'"`\\])\/\/[^\n]*/g, '$1');

function resolveRel(from, spec) {
  if (!spec.startsWith('.')) return spec;
  return relative('.', join(dirname(from), spec)).split(sep).join('/');
}

function staticClosure(modules, entry) {
  const visited = new Set();
  const bare = new Set();
  const queue = [entry];
  while (queue.length) {
    const cur = queue.pop();
    if (visited.has(cur)) continue;
    visited.add(cur);
    const mod = modules.get(cur);
    if (!mod) continue;
    for (const spec of mod.statics) {
      const target = resolveRel(cur, spec);
      if (!spec.startsWith('.')) bare.add(target);
      else if (!visited.has(target)) queue.push(target);
    }
  }
  return { visited, bare };
}

function makeFakeDom() {
  class FakeNode {
    constructor(tag) {
      this.tagName = tag ? tag.toUpperCase() : '#text';
      this.parentNode = null;
      this.childNodes = [];
      this.attributes = new Map();
      this.listeners = new Map();
      this.style = {};
      this.dataset = {};
      this.width = 0;
      this.height = 0;
      this._text = '';
    }
    get children() { return this.childNodes.filter((n) => n.tagName !== '#text'); }
    get firstChild() { return this.childNodes[0] ?? null; }
    get className() { return this.attributes.get('class') ?? ''; }
    set className(v) { this.attributes.set('class', String(v)); }
    get textContent() { return this.tagName === '#text' ? this._text : this.childNodes.map((c) => c.textContent).join(''); }
    set textContent(v) { this._text = String(v); this.childNodes = []; }
    setAttribute(k, v) {
      this.attributes.set(String(k), String(v));
      if (String(k).startsWith('data-')) {
        const p = String(k).slice(5).replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
        this.dataset[p] = String(v);
      }
    }
    getAttribute(k) { return this.attributes.has(k) ? this.attributes.get(k) : null; }
    appendChild(child) {
      if (child.parentNode) child.parentNode.removeChild(child);
      child.parentNode = this;
      this.childNodes.push(child);
      return child;
    }
    removeChild(child) {
      const idx = this.childNodes.indexOf(child);
      if (idx >= 0) {
        this.childNodes.splice(idx, 1);
        child.parentNode = null;
      }
      return child;
    }
    replaceChildren(...nodes) {
      for (const c of [...this.childNodes]) this.removeChild(c);
      for (const n of nodes) this.appendChild(n);
    }
    addEventListener(type, fn) {
      if (!this.listeners.has(type)) this.listeners.set(type, []);
      this.listeners.get(type).push(fn);
    }
    removeEventListener(type, fn) {
      const arr = this.listeners.get(type);
      if (!arr) return;
      const i = arr.indexOf(fn);
      if (i >= 0) arr.splice(i, 1);
    }
    getContext(kind) {
      if (/webgl/i.test(kind)) throw new Error(`Forbidden WebGL context request: ${kind}`);
      return null;
    }
  }
  const head = new FakeNode('head');
  const body = new FakeNode('body');
  const stage = new FakeNode('div');
  const ui = new FakeNode('div');
  body.appendChild(stage);
  body.appendChild(ui);
  const documentElement = new FakeNode('html');
  documentElement.lang = 'zh-Hans';
  documentElement.appendChild(head);
  documentElement.appendChild(body);
  return {
    stage,
    ui,
    doc: {
      documentElement,
      head,
      body,
      createElement: (tag) => new FakeNode(tag),
      createTextNode: (txt) => { const n = new FakeNode(null); n._text = String(txt); return n; },
    },
    win: {
      innerWidth: 1280,
      innerHeight: 720,
      devicePixelRatio: 1,
      addEventListener() {},
      removeEventListener() {},
    },
  };
}

function projectToViewport(city, { cx, cy, zoom, width = 1280, height = 720, topPad = 54 }) {
  const b = projectLonLat(city.lon, city.lat, MAP_BOUNDS);
  const availH = Math.max(200, height - topPad);
  const scale = Math.min((width - 16) / MAP_BOUNDS.width, availH / MAP_BOUNDS.height) * zoom;
  const centerY = topPad + availH * 0.5;
  return {
    x: width * 0.5 + (b.x - cx) * scale,
    y: centerY + (b.y - cy) * scale,
  };
}

test('static closure: strategy2d.js and all transitive static imports contain zero three, WebGLRenderer, THREE.Scene, or height.bin', () => {
  const modules = readModules(SRC_DIR);
  const { visited, bare } = staticClosure(modules, 'reboot/strategy2d.js');

  assert.ok(visited.has('reboot/strategy2d.js'));
  assert.ok(visited.has('china.js'));

  for (const b of bare) {
    assert.ok(!b.startsWith('three'), `strategy2d.js statically reaches bare package "${b}"`);
  }

  for (const rel of visited) {
    assert.ok(!/^(?:strategy|strategyflat|strategyshell|sandtable|tacticalview|duelview|warview|post|pixel)\.js$/.test(rel), `strategy2d.js statically reaches classic 3D module "${rel}"`);
    // Localized display tables hold user-facing UI strings (e.g. "Zero WebGLRenderer") rather than code.
    if (rel.startsWith('core/locales/')) continue;
    const code = stripComments(readFileSync(join(SRC_DIR, rel), 'utf8'));
    assert.doesNotMatch(code, /from\s+['"]three(?:\/[^'"]*)?['"]/, `${rel} imports three`);
    assert.doesNotMatch(code, /\bWebGLRenderer\b/, `${rel} references WebGLRenderer`);
    assert.doesNotMatch(code, /\bTHREE\s*\.\s*Scene\b/, `${rel} references THREE.Scene`);
    assert.doesNotMatch(code, /height\.bin/, `${rel} references height.bin`);
    assert.doesNotMatch(code, /getContext\s*\(\s*['"](?:experimental-)?webgl2?['"]/, `${rel} calls WebGL getContext`);
  }
});

test('shared math & projection: all 50 cities (41 formal + 9 passes) project inside MAP_BOUNDS and round-trip cleanly', () => {
  assert.strictEqual(bakeTool.MAP_BOUNDS, MAP_BOUNDS);
  assert.strictEqual(bakeTool.projectLonLat, projectLonLat);
  assert.strictEqual(bakeTool.unprojectXY, unprojectXY);
  assert.strictEqual(bakeTool.SEASON_PALETTES, SEASON_PALETTES);
  assert.strictEqual(bakeTool.computeLabelLayout, computeLabelLayout);

  assert.equal(CITIES.length, 50);
  const passes = CITIES.filter((c) => c.isPass || c.tier === 'pass');
  assert.equal(passes.length, 9);
  assert.equal(CITIES.length - passes.length, 41);

  for (const city of CITIES) {
    const pt = projectLonLat(city.lon, city.lat);
    assert.ok(pt.x > 0 && pt.x < MAP_BOUNDS.width, `${city.key} x=${pt.x} out of bounds`);
    assert.ok(pt.y > 0 && pt.y < MAP_BOUNDS.height, `${city.key} y=${pt.y} out of bounds`);
    const back = unprojectXY(pt.x, pt.y);
    assert.ok(Math.abs(back.lon - city.lon) < 1e-9, `${city.key} lon round-trip mismatch`);
    assert.ok(Math.abs(back.lat - city.lat) < 1e-9, `${city.key} lat round-trip mismatch`);
  }
});

test('4-season palettes: spring/summer/autumn/winter all exist with valid distinct colors', () => {
  assert.deepEqual([...SEASONS], ['spring', 'summer', 'autumn', 'winter']);
  const sigs = new Set();
  for (const s of SEASONS) {
    const p = SEASON_PALETTES[s];
    assert.ok(p, `missing palette for ${s}`);
    assert.match(p.seaDeep, /^#[0-9a-f]{6}$/i);
    assert.match(p.river, /^#[0-9a-f]{6}$/i);
    assert.equal(p.plainMid.length, 3);
    assert.equal(p.snow.length, 3);
    const sig = `${p.seaDeep}|${p.plainMid.join(',')}|${p.snowLat}|${p.snowStrength}`;
    assert.ok(!sigs.has(sig), `palette ${s} duplicates another season`);
    sigs.add(sig);
  }
  assert.ok(SEASON_PALETTES.winter.snowStrength > SEASON_PALETTES.summer.snowStrength, 'winter has stronger snow tint than summer');
});

test('arbitrary faction count: strategy2d handles both 12 live factions and synthetic 20 factions with zero 15-faction cap', async () => {
  setLocale('zh-Hans');
  // 1. Live 12 factions
  const dom12 = makeFakeDom();
  const view12 = createStrategy2d({
    stageEl: dom12.stage,
    rootEl: dom12.ui,
    doc: dom12.doc,
    win: dom12.win,
    params: { proceduralOnly: true },
    data: { cities: CITIES, provinces: PROVINCES, factions: FACTIONS },
  });
  await view12.ready;
  assert.equal(view12.getState().factionCount, 12);
  assert.equal(view12.getState().cityCount, 50);
  assert.equal(view12.getState().passCount, 9);
  view12.destroy();

  // 2. Synthetic 20 factions (IDs 0..19, exceeding classic 4-bit 15-faction limit)
  const factions20 = Array.from({ length: 20 }, (_, i) => ({
    id: i,
    key: i < FACTIONS.length ? FACTIONS[i].key : `warlord_${i}`,
    name: `Warlord ${i}`,
    color: `#${((i * 47 + 60) % 256).toString(16).padStart(2, '0')}${((i * 83 + 90) % 256).toString(16).padStart(2, '0')}${((i * 131 + 70) % 256).toString(16).padStart(2, '0')}`,
    capital: i,
  }));
  const cities20 = CITIES.map((c, idx) => ({
    ...c,
    init: { ...c.init, faction: idx % 20 },
  }));
  const dom20 = makeFakeDom();
  const view20 = createStrategy2d({
    stageEl: dom20.stage,
    rootEl: dom20.ui,
    doc: dom20.doc,
    win: dom20.win,
    params: { proceduralOnly: true },
    data: { cities: cities20, provinces: PROVINCES, factions: factions20 },
  });
  await view20.ready;
  assert.equal(view20.getState().factionCount, 20);
  const ownedFactions = new Set(cities20.map((c) => c.init.faction));
  assert.equal(ownedFactions.size, 20);
  assert.ok(ownedFactions.has(16) && ownedFactions.has(19), 'factions >= 16 are preserved without 4-bit truncation');
  view20.selectCity(19);
  assert.equal(view20.getState().selectedCityId, 19);
  view20.destroy();
});

test('zoom-tiered label de-overlapping: low zoom (1280x720, zoom=1.0) prioritizes capitals & passes with overlapArea === 0', () => {
  const inputs = CITIES.map((c) => {
    const sp = projectToViewport(c, { cx: 815, cy: 595, zoom: 1.0, width: 1280, height: 720 });
    return {
      id: c.id,
      key: c.key,
      tier: c.tier,
      isPass: c.isPass,
      x: sp.x,
      y: sp.y,
      text: CITY_NAMES_ZH[`reboot_cities.${c.key}`] ?? c.key,
    };
  });

  const placed = layoutCityLabels(inputs, {
    zoom: 1.0,
    lowZoomThreshold: LOW_ZOOM_THRESHOLD,
    viewportWidth: 1280,
    viewportHeight: 720,
    margin: 8,
    topMargin: 58,
    pad: 4,
  });

  const placedKeys = new Set(placed.map((p) => p.key));
  for (const c of CITIES) {
    if (c.tier === 'capital' || c.isPass || c.tier === 'pass') {
      assert.ok(placedKeys.has(c.key), `low-zoom layout must place capital/pass "${c.key}"`);
    }
    if (c.tier === 'county') {
      assert.ok(!placedKeys.has(c.key), `low-zoom layout hides dense county "${c.key}" until zoomed in`);
    }
  }
  assert.equal(computeLabelOverlapArea(placed), 0, 'zero overlapping pairs among low-zoom placed labels');
});

test('zoom-tiered label de-overlapping: Central Plains high zoom (zoom=2.2 on Luoyang) shows all key cities & passes with zero overlap', () => {
  const luoyang = CITIES.find((c) => c.key === 'luo_yang');
  const luoBoard = projectLonLat(luoyang.lon, luoyang.lat, MAP_BOUNDS);
  const inputs = CITIES.map((c) => {
    const sp = projectToViewport(c, { cx: luoBoard.x, cy: luoBoard.y, zoom: 2.2, width: 1280, height: 720 });
    return {
      id: c.id,
      key: c.key,
      tier: c.tier,
      isPass: c.isPass,
      x: sp.x,
      y: sp.y,
      text: CITY_NAMES_ZH[`reboot_cities.${c.key}`] ?? c.key,
    };
  });

  const placed = layoutCityLabels(inputs, {
    zoom: 2.2,
    lowZoomThreshold: LOW_ZOOM_THRESHOLD,
    viewportWidth: 1280,
    viewportHeight: 720,
    margin: 8,
    topMargin: 58,
    pad: 4,
  });

  const placedKeys = new Set(placed.map((p) => p.key));
  for (const mustSee of ['luo_yang', 'hu_lao_guan', 'tong_guan', 'wu_guan', 'yan_zhou', 'yu_zhou']) {
    assert.ok(placedKeys.has(mustSee), `Central Plains high zoom must show "${mustSee}"`);
  }
  // Confirm county cities are now revealed at zoom >= 1.35
  const placedCounties = placed.filter((p) => p.tier === 'county');
  assert.ok(placedCounties.length >= 6, `expected county labels visible at high zoom, got ${placedCounties.length}`);
  assert.equal(computeLabelOverlapArea(placed), 0, 'zero overlapping pairs at Central Plains zoom=2.2');
});

test('bake_reboot_flat.mjs: procedural mode writes clean terrain-only board.json to scratch dir, guards classic dir, and sandtable mode gives actionable error without assets', async () => {
  // 1. Guard classic flat directory
  assert.throws(
    () => bakeTool.assertSafeDest(join(GAME_DIR, 'assets/ai/sandtable/flat')),
    /Refusing to write into classic flat asset directory/,
  );

  // 2. Procedural bake to temporary scratch directory (zero external binary dependency)
  const scratch = mkdtempSync(join(tmpdir(), 'reboot-bake-test-'));
  try {
    execFileSync(process.execPath, [join(GAME_DIR, 'tools/bake_reboot_flat.mjs'), '--mode=procedural', '--dest', scratch], {
      cwd: ROOT_DIR,
      encoding: 'utf8',
    });
    const boardPath = join(scratch, 'board.json');
    assert.ok(existsSync(boardPath), 'board.json emitted');
    const board = JSON.parse(readFileSync(boardPath, 'utf8'));
    assert.equal(board.terrainOnly, true);
    assert.equal(board.bakedCities, false);
    assert.equal(board.bakedRoads, false);
    assert.equal(board.mode, 'procedural');
    assert.deepEqual(board.seasons, ['spring', 'summer', 'autumn', 'winter']);
    assert.deepEqual(board.size, [MAP_BOUNDS.width, MAP_BOUNDS.height]);
    assert.equal(board.cities, undefined, 'no legacy 30 cities baked into board.json');
    assert.equal(board.roads, undefined, 'no legacy roads baked into board.json');
    assert.ok(board.geography.rivers.includes('yangtze'));
    assert.ok(board.geography.rivers.includes('yellow_river'));
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }

  // 3. Sandtable mode fails with clear actionable message when external 3D albedo.webp is absent
  const emptySrc = mkdtempSync(join(tmpdir(), 'reboot-sandtable-missing-'));
  const destTmp = mkdtempSync(join(tmpdir(), 'reboot-sandtable-dest-'));
  try {
    await assert.rejects(
      () => bakeTool.bakeSandtable({ dest: destTmp, boardDir: emptySrc }),
      /albedo\.webp.*--mode=procedural/s,
    );
  } finally {
    rmSync(emptySrc, { recursive: true, force: true });
    rmSync(destTmp, { recursive: true, force: true });
  }
});

test('reboot_map2d locale files: formatting, namespace, placeholder parity, and zero CJK in English', () => {
  const readLocale = (loc) => {
    const raw = readFileSync(join(GAME_DIR, 'locales', loc, 'reboot_map2d.json'), 'utf8');
    const parsed = JSON.parse(raw);
    assert.equal(raw, `${JSON.stringify(parsed, null, 1)}\n`, `${loc}/reboot_map2d.json must use 1-space formatting`);
    return parsed;
  };
  const zh = readLocale('zh-Hans');
  const en = readLocale('en');
  const ja = readLocale('ja');

  const varsOf = (s) => [...new Set([...String(s).matchAll(/\{(\w+)\}/g)].map((m) => m[1]))].sort();
  const zhKeys = Object.keys(zh).sort();
  assert.ok(zhKeys.length >= 40);
  assert.deepEqual(Object.keys(en).sort(), zhKeys, 'en key parity');
  assert.deepEqual(Object.keys(ja).sort(), zhKeys, 'ja key parity');

  for (const k of zhKeys) {
    assert.ok(k.startsWith('reboot_map2d.'), `invalid namespace on ${k}`);
    assert.doesNotMatch(en[k], /[\u3000-\u303f\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uff00-\uffef]/, `English contains CJK/fullwidth: ${k}`);
    assert.deepEqual(varsOf(en[k]), varsOf(zh[k]), `en placeholder parity for ${k}`);
    assert.deepEqual(varsOf(ja[k]), varsOf(zh[k]), `ja placeholder parity for ${k}`);
  }
});

test('real Chromium verification: zero WebGL, live data/reboot/*.json, pan/zoom/select/season/provinces + 3 evidence screenshots', async () => {
  const pwFound = bakeTool.resolvePlaywright();
  if (!pwFound) {
    console.log('skip-test: playwright not found locally | fallback: pure Node tests verified math/layout/closure above');
    return;
  }
  const execPath = bakeTool.resolveChromiumExecutable();

  const port = await new Promise((res, rej) => {
    const s = createServer().once('error', rej).listen(0, '127.0.0.1', () => {
      const { port: p } = s.address();
      s.close(() => res(p));
    });
  });
  const baseUrl = `http://127.0.0.1:${port}/game/?mute`;
  const server = spawn(process.env.PYTHON || 'python3', ['game/tools/serve.py', String(port)], {
    cwd: ROOT_DIR,
    stdio: 'ignore',
  });

  let browser = null;
  try {
    for (let i = 0; ; i++) {
      try { if ((await fetch(baseUrl)).ok) break; } catch {}
      if (i > 100) throw new Error(`dev server failed to start on ${port}`);
      await new Promise((r) => setTimeout(r, 100));
    }

    browser = await pwFound.pw.chromium.launch({
      headless: true,
      executablePath: execPath,
      args: ['--disable-webgl', '--disable-webgl2', '--mute-audio'],
    });

    const context = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
    await context.addInitScript(() => {
      window.__webglCalls = 0;
      const orig = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (type, ...args) {
        if (type === 'webgl' || type === 'webgl2' || type === 'experimental-webgl') {
          window.__webglCalls++;
          return null;
        }
        return orig.call(this, type, ...args);
      };
    });

    const page = await context.newPage();
    const pageErrors = [];
    const forbiddenReqs = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));
    page.on('request', (req) => {
      const u = req.url();
      if (/\/vendor\/three\/|height\.bin|sandtable\/flat\//.test(u)) {
        forbiddenReqs.push(u);
      }
    });

    await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => document.getElementById('stage') && document.getElementById('ui'), null, { timeout: 15000 });

    // Mount createStrategy2d directly against live game/data/reboot/*.json using real bundled locales (no setExtra)
    const initState = await page.evaluate(async () => {
      const i18n = await import('/game/src/core/i18n.js');
      const { createStrategy2d } = await import('/game/src/reboot/strategy2d.js');
      i18n.setLocale('zh-Hans');
      document.body.dataset.ruleset = 'reboot';
      document.body.dataset.screen = 'strategy';

      // Clear any booted shell nodes and mount pure 2D strategy map cleanly
      const stageEl = document.getElementById('stage');
      const rootEl = document.getElementById('ui');
      const view = createStrategy2d({
        stageEl,
        rootEl,
        campaign: { year: 189, month: 1, player: 0, playerFactionKey: 'dong_zhuo' },
        params: { season: 'spring', proceduralOnly: true },
      });
      window.__s2d = view;
      await view.ready;
      return {
        state: view.getState(),
        labels: view.getVisibleLabels(),
      };
    });

    // Allow stylesheet to settle before screenshots
    await page.waitForFunction(() => {
      const links = [...document.head.querySelectorAll('link[rel="stylesheet"]')];
      return links.some((l) => l.getAttribute('href')?.includes('strategy2d.css') && Boolean(l.sheet));
    }, null, { timeout: 10000 });
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));

    assert.equal(initState.state.cityCount, 50);
    assert.equal(initState.state.passCount, 9);
    assert.equal(initState.state.factionCount, 12);
    assert.equal(initState.state.provinceCount, 13);
    assert.equal(initState.state.season, 'spring');
    assert.equal(computeLabelOverlapArea(initState.labels), 0, 'Chromium overview labels have zero overlap');

    mkdirSync(EVIDENCE_DIR, { recursive: true });

    // 1. Desktop overview screenshot (1280x720, 16:9)
    const shotOverview = join(EVIDENCE_DIR, 'desktop-overview-1280x720.png');
    await page.screenshot({ path: shotOverview });
    assert.ok(statSync(shotOverview).size > 10000, 'desktop overview screenshot written');

    // 2. Central Plains zoom + select Luoyang -> highlights roads to Hulao Pass (3), Tong Pass (2), Wancheng (27)
    const zoomInfo = await page.evaluate(() => {
      window.__s2d.panToCity('luo_yang', 2.2);
      window.__s2d.selectCity('luo_yang');
      return {
        state: window.__s2d.getState(),
        labels: window.__s2d.getVisibleLabels(),
        drawerKey: document.querySelector('[data-city-drawer="true"]')?.getAttribute('data-city-key'),
        adjKeys: [...document.querySelectorAll('[data-adjacent-key]')].map((n) => n.getAttribute('data-adjacent-key')).sort(),
      };
    });
    assert.equal(zoomInfo.state.selectedCityId, 0);
    assert.deepEqual([...zoomInfo.state.adjacentCityIds].sort((a, b) => a - b), [2, 3, 27]);
    assert.equal(zoomInfo.drawerKey, 'luo_yang');
    assert.deepEqual(zoomInfo.adjKeys, ['hu_lao_guan', 'tong_guan', 'wan_cheng']);

    const zKeys = new Set(zoomInfo.labels.map((l) => l.key));
    for (const k of ['luo_yang', 'hu_lao_guan', 'tong_guan', 'wu_guan', 'yan_zhou', 'yu_zhou']) {
      assert.ok(zKeys.has(k), `Chromium Central Plains zoom missing label "${k}"`);
    }
    assert.equal(computeLabelOverlapArea(zoomInfo.labels), 0, 'Chromium Central Plains zoom labels have zero overlap');

    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    const shotZoom = join(EVIDENCE_DIR, 'desktop-central-plains-zoom.png');
    await page.screenshot({ path: shotZoom });
    assert.ok(statSync(shotZoom).size > 10000, 'desktop Central Plains zoom screenshot written');

    // 3. Mouse drag pan + wheel zoom + season switch (spring -> winter) + province border toggle
    const beforePan = await page.evaluate(() => ({ ...window.__s2d.getState() }));
    await page.mouse.move(480, 420);
    await page.mouse.down();
    await page.mouse.move(620, 480, { steps: 6 });
    await page.mouse.up();
    const afterPan = await page.evaluate(() => ({ ...window.__s2d.getState() }));
    assert.notEqual(Math.round(afterPan.cx), Math.round(beforePan.cx), 'mouse drag panned horizontally');
    assert.notEqual(Math.round(afterPan.cy), Math.round(beforePan.cy), 'mouse drag panned vertically');

    await page.mouse.move(500, 400);
    await page.mouse.wheel(0, 120);
    const afterWheel = await page.evaluate(() => window.__s2d.getState().zoom);
    assert.ok(afterWheel < afterPan.zoom, 'wheel down zoomed out');

    // Sample northern canvas pixel in spring, switch to winter via toolbar click, verify visual change
    const springSample = await page.evaluate(() => {
      window.__s2d.selectCity(null);
      window.__s2d.resetView();
      const c = window.__s2d.canvas;
      const g = c.getContext('2d');
      return [...g.getImageData(Math.round(c.width * 0.52), Math.round(c.height * 0.28), 1, 1).data];
    });
    await page.click('button[data-season="winter"]');
    const winterRes = await page.evaluate(() => {
      const c = window.__s2d.canvas;
      const g = c.getContext('2d');
      return {
        season: window.__s2d.getState().season,
        bodySeason: document.body.dataset.season,
        pixel: [...g.getImageData(Math.round(c.width * 0.52), Math.round(c.height * 0.28), 1, 1).data],
      };
    });
    assert.equal(winterRes.season, 'winter');
    assert.equal(winterRes.bodySeason, 's3');
    const colorDiff = Math.abs(winterRes.pixel[0] - springSample[0])
      + Math.abs(winterRes.pixel[1] - springSample[1])
      + Math.abs(winterRes.pixel[2] - springSample[2]);
    assert.ok(colorDiff > 12, `expected visible spring->winter terrain shift, got RGB diff ${colorDiff}`);

    // Province border toggle
    await page.click('button[data-toggle="provinces"]');
    assert.equal(await page.evaluate(() => window.__s2d.getState().layers.provinces), false);
    await page.click('button[data-toggle="provinces"]');
    assert.equal(await page.evaluate(() => window.__s2d.getState().layers.provinces), true);

    // 4. Mobile 800x450 (16:9 landscape) viewport screenshot
    await page.setViewportSize({ width: 800, height: 450 });
    await page.evaluate(() => {
      window.__s2d.setSeason('spring');
      window.__s2d.selectCity('luo_yang');
      window.__s2d.panToCity('luo_yang', 2.8);
      window.dispatchEvent(new Event('resize'));
    });
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    const mobileLabels = await page.evaluate(() => window.__s2d.getVisibleLabels());
    assert.equal(computeLabelOverlapArea(mobileLabels), 0, 'mobile viewport labels have zero overlap');

    const shotMobile = join(EVIDENCE_DIR, 'mobile-800x450.png');
    await page.screenshot({ path: shotMobile });
    assert.ok(statSync(shotMobile).size > 10000, 'mobile 800x450 screenshot written');

    // Final strict zero-WebGL, zero-forbidden-request, zero-page-error assertions
    assert.equal(await page.evaluate(() => window.__webglCalls), 0, 'zero WebGL getContext calls');
    assert.deepEqual(forbiddenReqs, [], `forbidden 3D/classic requests: ${forbiddenReqs.join(', ')}`);
    assert.deepEqual(pageErrors, [], `page errors: ${pageErrors.join(' | ')}`);
  } finally {
    await browser?.close().catch(() => {});
    server.kill();
  }
});

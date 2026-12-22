// Comprehensive verification for #15 [T-015] Pure-2D Strategy Panels & Meta UI:
// - Recursive zero-WebGL / zero-3D static closure across shell.js, strategy2d.js, and ui/strategy_ui.js
// - Tri-lingual reboot_ui.json parity (zh-Hans, en, ja)
// - Pure-Node STAT_META & dual-segment 150+ overflow bar test (Lu Bu 174 = 148 + 26)
// - Real Headless Chromium E2E with WebGL disabled covering all strategy panels + desktop/mobile screenshots.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import { readModules } from '../tools/static_check.mjs';
import { setLocale } from '../src/core/i18n.js';
import { STAT_META, effStat } from '../src/core/reboot/officer.js';
import { createRebootCampaign } from '../src/core/reboot/campaign.js';
import { renderStatBarsList, renderStatShowcase } from '../src/reboot/ui/stat_bar.js';
import * as bakeTool from '../tools/bake_reboot_flat.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const GAME_DIR = resolve(HERE, '..');
const ROOT_DIR = resolve(GAME_DIR, '..');
const SRC_DIR = join(GAME_DIR, 'src');
const EVIDENCE_DIR = join(ROOT_DIR, '.dev', 'feature-reboot', 'evidence', 't015');

const FORBIDDEN_3D_MODULES = new Set([
  'three',
  'pixel.js',
  'post.js',
  'strategy.js',
  'strategyflat.js',
  'strategyshell.js',
  'sandtable.js',
  'tacticalview.js',
  'duelview.js',
  'warview.js',
]);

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

function createFakeDom() {
  class FakeNode {
    constructor(tagName) {
      this.tagName = tagName ? tagName.toUpperCase() : '#text';
      this.parentNode = null;
      this.childNodes = [];
      this.attributes = new Map();
      this.style = {};
      this.listeners = new Map();
      this._text = '';
    }
    get textContent() {
      return this.tagName === '#text' ? this._text : this.childNodes.map((c) => c.textContent).join('');
    }
    set textContent(v) {
      this._text = String(v);
      this.childNodes = [];
    }
    set className(v) { this.attributes.set('class', String(v)); }
    get className() { return this.attributes.get('class') ?? ''; }
    setAttribute(k, v) { this.attributes.set(String(k), String(v)); }
    getAttribute(k) { return this.attributes.has(k) ? this.attributes.get(k) : null; }
    addEventListener(type, fn) {
      if (!this.listeners.has(type)) this.listeners.set(type, []);
      this.listeners.get(type).push(fn);
    }
    appendChild(child) {
      child.parentNode = this;
      this.childNodes.push(child);
      return child;
    }
    findAll(pred, acc = []) {
      for (const c of this.childNodes) {
        if (c.tagName !== '#text' && pred(c)) acc.push(c);
        c.findAll?.(pred, acc);
      }
      return acc;
    }
  }
  return {
    createElement: (tag) => new FakeNode(tag),
    createTextNode: (txt) => {
      const n = new FakeNode(null);
      n._text = String(txt);
      return n;
    },
  };
}

function loadRebootData() {
  const read = (rel) => JSON.parse(readFileSync(join(GAME_DIR, 'data', 'reboot', rel), 'utf8'));
  return {
    cities: read('cities.json'),
    provinces: read('provinces.json'),
    factions: read('factions.json'),
    officers: read('officers.json'),
    items: read('items.json'),
    relations: read('relations.json'),
    scenario: read('scenarios/189_coalition.json'),
  };
}

test('zero-3D static closure & recursive audit across all src/reboot/**/*.js files', () => {
  const modules = readModules(SRC_DIR);
  for (const entry of ['reboot/shell.js', 'reboot/strategy2d.js', 'reboot/ui/strategy_ui.js']) {
    const { visited, bare } = staticClosure(modules, entry);
    for (const b of bare) {
      assert.ok(!b.startsWith('three'), `${entry} reaches bare package "${b}"`);
    }
    for (const f of visited) {
      assert.ok(!FORBIDDEN_3D_MODULES.has(f), `${entry} reaches forbidden 3D module "${f}"`);
    }
  }

  const walkJs = (dir) => {
    const out = [];
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, e.name);
      if (e.isDirectory()) out.push(...walkJs(p));
      else if (e.name.endsWith('.js')) out.push(p);
    }
    return out;
  };
  const files = walkJs(join(SRC_DIR, 'reboot'));
  assert.ok(files.length >= 14, `expected shell + strategy2d + 12 ui modules, found ${files.length}`);
  for (const file of files) {
    const clean = stripComments(readFileSync(file, 'utf8'));
    assert.doesNotMatch(clean, /\bWebGLRenderer\b/, `${file} references WebGLRenderer`);
    assert.doesNotMatch(clean, /\bTHREE\s*\.\s*Scene\b/, `${file} references THREE.Scene`);
    assert.doesNotMatch(clean, /getContext\s*\(\s*['"](?:experimental-)?webgl2?['"]/, `${file} touches WebGL context`);
    assert.doesNotMatch(clean, /from\s+['"]three(?:\/[^'"]*)?['"]/, `${file} imports three`);
  }
});

test('reboot_ui locale tables maintain exact key parity, placeholders, formatting, and zero CJK in English', () => {
  const readLocale = (loc) => {
    const raw = readFileSync(join(GAME_DIR, 'locales', loc, 'reboot_ui.json'), 'utf8');
    const parsed = JSON.parse(raw);
    assert.equal(raw, `${JSON.stringify(parsed, null, 1)}\n`, `${loc}/reboot_ui.json must use 1-space layout`);
    return parsed;
  };
  const zh = readLocale('zh-Hans');
  const en = readLocale('en');
  const ja = readLocale('ja');

  const varsOf = (s) => [...new Set([...String(s).matchAll(/\{(\w+)\}/g)].map((m) => m[1]))].sort();
  const keys = Object.keys(zh).sort();
  assert.ok(keys.length >= 160);
  assert.deepEqual(Object.keys(en).sort(), keys, 'en key parity');
  assert.deepEqual(Object.keys(ja).sort(), keys, 'ja key parity');

  for (const k of keys) {
    assert.ok(k.startsWith('reboot_ui.'), `invalid namespace: ${k}`);
    assert.doesNotMatch(en[k], /[\u3000-\u303f\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uff00-\uffef]/, `English has CJK/fullwidth: ${k}`);
    assert.deepEqual(varsOf(en[k]), varsOf(zh[k]), `en placeholders for ${k}`);
    assert.deepEqual(varsOf(ja[k]), varsOf(zh[k]), `ja placeholders for ${k}`);
  }
});

test('STAT_META renders all 6 stats and highlights Lu Bu (148 + 26 = 174) >150 gold overflow rail', () => {
  setLocale('zh-Hans');
  const data = loadRebootData();
  const g = createRebootCampaign(data, { playerFactionId: 0 });
  const doc = createFakeDom();
  const lvBu = g.officers.find((o) => o.key === 'lv_bu');
  assert.ok(lvBu);
  assert.equal(effStat(g, lvBu, 'war'), 174);

  const listNode = renderStatBarsList(doc, g, lvBu);
  const rows = listNode.findAll((n) => n.getAttribute('data-stat-key') != null);
  assert.deepEqual(rows.map((r) => r.getAttribute('data-stat-key')), STAT_META.map((m) => m.key));

  const warRow = rows.find((r) => r.getAttribute('data-stat-key') === 'war');
  assert.equal(warRow.getAttribute('data-over-150'), 'true');
  assert.ok(warRow.className.includes('is-over150'));
  const formula = warRow.findAll((n) => n.getAttribute('data-stat-formula') === 'true')[0];
  assert.equal(formula.textContent, '148(+26)=174');

  const leadRow = rows.find((r) => r.getAttribute('data-stat-key') === 'lead');
  assert.equal(leadRow.getAttribute('data-over-150'), 'false');

  // Hexagonal 6-stat radar showcase renders 6 vertices matching STAT_META and marks Lu Bu's war >150 vertex
  const showcase = renderStatShowcase(doc, g, lvBu);
  const radar = showcase.findAll((n) => n.getAttribute('data-stat-radar') === 'true');
  assert.equal(radar.length, 1, 'renderStatShowcase includes SVG hexagonal radar');
  const vertices = showcase.findAll((n) => n.getAttribute('data-radar-vertex') != null);
  assert.deepEqual(
    vertices.map((v) => v.getAttribute('data-radar-vertex')),
    STAT_META.map((m) => m.key),
    'hexagonal radar renders all 6 STAT_META vertices in order',
  );
  const warVertex = vertices.find((v) => v.getAttribute('data-radar-vertex') === 'war');
  assert.equal(warVertex.getAttribute('data-over-150'), 'true', 'Lu Bu war radar vertex flags >150 breakthrough');
  // Hidden qualification contract: no qual badges, qual ticks, or qualCap radar polygons
  assert.equal(showcase.findAll((n) => (n.className ?? '').includes('rb-qual-')).length, 0, 'qual badges and ticks stay hidden');
  assert.equal(showcase.findAll((n) => (n.getAttribute?.('class') ?? '').includes('rb-radar-poly-qual')).length, 0, 'qualCap radar polygon stays hidden');
});

test('real Chromium E2E (#15): full strategy panels + Officer >150 + Court overflow + Delegation + Vault + Diplomacy + Monthly Report + mobile/desktop evidence', async () => {
  const pwFound = bakeTool.resolvePlaywright();
  if (!pwFound) {
    console.log('skip-test: playwright not found locally');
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
      if (i > 100) throw new Error(`dev server failed on ${port}`);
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
      if (/\/vendor\/three\/|height\.bin|sandtable\/flat\/|\/src\/(?:tacticalview|duelview|warview|strategy|strategyflat|strategyshell|sandtable|post|pixel)\.js\b/.test(u)) {
        forbiddenReqs.push(u);
      }
    });

    await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.__rebootShell && document.body.dataset.screen === 'title', null, { timeout: 15000 });
    await page.click('button[data-action="new-game"]');
    await page.waitForFunction(() => document.body.dataset.screen === 'setup', null, { timeout: 10000 });
    await page.click('button[data-faction-key="dong_zhuo"]');
    await page.click('button[data-action="start-campaign"]');

    await page.waitForFunction(() =>
      document.body.dataset.screen === 'strategy'
      && document.querySelector('[data-strategy-ui="true"]')
      && document.querySelector('[data-city-drawer="true"][data-city-key="luo_yang"]'),
    null, { timeout: 15000 });

    await page.waitForFunction(() =>
      [...document.head.querySelectorAll('link[rel="stylesheet"]')]
        .some((l) => l.getAttribute('href')?.includes('reboot.css') && Boolean(l.sheet)),
    null, { timeout: 10000 });

    const hasBakedSandtable = existsSync(join(GAME_DIR, 'assets/reboot/flat/spring.webp'));
    if (hasBakedSandtable) {
      await page.waitForFunction(() => {
        const cv = document.querySelector('.s2d-canvas');
        return cv && cv.dataset.mapMode === 'sandtable' && cv.dataset.backdropSource === 'external';
      }, null, { timeout: 15000 });

      const boardJson = JSON.parse(readFileSync(join(GAME_DIR, 'assets/reboot/flat/board.json'), 'utf8'));
      assert.equal(boardJson.frameless, true, 'board.json marks frameless top-down bake');
      assert.equal(boardJson.projection, 'topdown-ortho', 'board.json uses topdown-ortho projection');
      const coords = Object.values(boardJson.cityCoords ?? {});
      assert.equal(coords.length, 50, 'board.json holds all 50 relaxed cityCoords');
      let minCityDist = Infinity;
      for (let i = 0; i < coords.length; i++) {
        for (let j = i + 1; j < coords.length; j++) {
          const d = Math.hypot(coords[i][0] - coords[j][0], coords[i][1] - coords[j][1]);
          if (d < minCityDist) minCityDist = d;
        }
      }
      assert.ok(minCityDist >= 90, `all 50 cities separated by >= 90 board px (got ${minCityDist.toFixed(1)})`);
    }

    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));

    const checkCanvasFullBleed = async (vw, vh, label) => {
      const pts = [
        [12, 12],
        [vw - 12, 12],
        [12, vh - 12],
        [vw - 12, vh - 12],
      ];
      const samples = await page.evaluate((coordsList) => {
        const cv = document.querySelector('.s2d-canvas');
        const ctx = cv.getContext('2d');
        return coordsList.map(([x, y]) => {
          const [r, g, b, a] = ctx.getImageData(x, y, 1, 1).data;
          return { x, y, r, g, b, a };
        });
      }, pts);
      for (const s of samples) {
        const isDarkTable = Math.abs(s.r - 25) <= 4 && Math.abs(s.g - 18) <= 4 && Math.abs(s.b - 12) <= 4;
        assert.equal(s.a, 255, `${label} corner (${s.x},${s.y}) opaque`);
        assert.ok(!isDarkTable && (s.r + s.g + s.b) > 70, `${label} corner (${s.x},${s.y}) painted map terrain/sea instead of table void (rgba=${s.r},${s.g},${s.b},${s.a})`);
      }
    };

    if (hasBakedSandtable) {
      await checkCanvasFullBleed(1280, 720, 'desktop 1280x720');
    }

    mkdirSync(EVIDENCE_DIR, { recursive: true });

    // 1. Desktop Strategy Map + Left 360px City Drawer >= 70% map unobstructed + collapse toggle
    const deskGeom = await page.evaluate(() => {
      const dr = document.querySelector('[data-city-drawer="true"]');
      const tb = document.querySelector('[data-topbar="true"]');
      const rect = dr.getBoundingClientRect();
      return {
        drawerWidth: Math.round(rect.width),
        topbarHeight: Math.round(tb.getBoundingClientRect().height),
        unobstructedRatio: (window.innerWidth - rect.right) / window.innerWidth,
        booksPill: document.querySelector('[data-books-pill]')?.getAttribute('data-books-pill'),
        dpPill: document.querySelector('[data-city-dp]')?.getAttribute('data-city-dp'),
      };
    });
    assert.equal(deskGeom.drawerWidth, 360);
    assert.ok(deskGeom.topbarHeight <= 48, `topbar height ${deskGeom.topbarHeight} <= 48`);
    assert.ok(deskGeom.unobstructedRatio >= 0.70, `unobstructed map width ${deskGeom.unobstructedRatio} >= 0.70`);
    assert.ok(deskGeom.booksPill);
    assert.ok(deskGeom.dpPill);

    const shotStrategy = join(EVIDENCE_DIR, 'desktop-strategy-drawer.png');
    await page.screenshot({ path: shotStrategy });
    assert.ok(statSync(shotStrategy).size > 10000);

    // 1a. Verify translucent warm obsidian-lacquer drawer (non-green) + live 4-direction pan & zoom
    const drawerTone = await page.evaluate(() => {
      const bg = getComputedStyle(document.querySelector('[data-city-drawer="true"]')).backgroundColor;
      const m = bg.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)(?:\s*,\s*([\d.]+))?\s*\)/i);
      return m ? { r: Number(m[1]), g: Number(m[2]), b: Number(m[3]), a: m[4] != null ? Number(m[4]) : 1, raw: bg } : null;
    });
    assert.ok(drawerTone, 'city drawer resolved backgroundColor');
    assert.ok(drawerTone.a >= 0.55 && drawerTone.a <= 0.80, `desktop drawer translucent alpha ${drawerTone.a} in [0.55, 0.80] (${drawerTone.raw})`);
    assert.ok(drawerTone.r >= drawerTone.g, `desktop drawer warm non-green lacquer (r=${drawerTone.r} >= g=${drawerTone.g})`);

    const sampleMapDigest = () => page.evaluate(() => {
      const cv = document.querySelector('.s2d-canvas');
      const ctx = cv.getContext('2d');
      const pts = [[680, 300], [825, 423], [980, 520], [1120, 260]];
      return pts.map(([x, y]) => [...ctx.getImageData(x, y, 1, 1).data].slice(0, 3).join(',')).join('|');
    });

    const digestInit = await sampleMapDigest();
    await page.mouse.move(900, 480);
    await page.mouse.down();
    await page.mouse.move(760, 360, { steps: 6 });
    await page.mouse.up();
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    const digestAfterDrag = await sampleMapDigest();
    assert.notEqual(digestAfterDrag, digestInit, 'mouse drag panned map visibly');

    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowDown');
    const digestAfterRD = await sampleMapDigest();
    assert.notEqual(digestAfterRD, digestAfterDrag, 'keyboard Right/Down panned map visibly');

    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('ArrowUp');
    const digestAfterLU = await sampleMapDigest();
    assert.notEqual(digestAfterLU, digestAfterRD, 'keyboard Left/Up panned map visibly');

    await page.click('.rb-map-controls button[data-action="zoom-in"]');
    const zoomedPct = await page.textContent('.rb-map-controls .rb-seg .rb-pill');
    assert.match(zoomedPct, /125%/, `zoom-in updated readout to 125% (got ${zoomedPct})`);
    await page.click('.rb-map-controls button[data-action="zoom-out"]');
    await page.click('.rb-map-controls button[data-action="reset-view"]');
    const resetPct = await page.textContent('.rb-map-controls .rb-seg .rb-pill');
    assert.match(resetPct, /100%/, `reset-view restored 100% (got ${resetPct})`);

    // Territory frontier overlay defaults to OFF so HD-2D terrain opens clean, and toggles cleanly on demand
    const terrDefaultOn = await page.evaluate(() =>
      document.querySelector('.rb-map-controls button[data-toggle="territory"]')?.classList.contains('is-active'));
    assert.equal(terrDefaultOn, false, 'territory layer defaults to OFF for pure unstained HD-2D terrain');
    await page.click('.rb-map-controls button[data-toggle="territory"]');
    const terrAfterOn = await page.evaluate(() =>
      document.querySelector('.rb-map-controls button[data-toggle="territory"]')?.classList.contains('is-active'));
    assert.equal(terrAfterOn, true, 'clicking territory button enables frontier borders');
    await page.click('.rb-map-controls button[data-toggle="territory"]');
    const terrAfterOff = await page.evaluate(() =>
      document.querySelector('.rb-map-controls button[data-toggle="territory"]')?.classList.contains('is-active'));
    assert.equal(terrAfterOff, false, 'clicking territory button again restores clean terrain');

    await page.click('button[data-action="collapse-drawer"]');
    await page.waitForFunction(() => document.querySelector('[data-city-drawer="true"]').getBoundingClientRect().width <= 40);
    assert.ok((await page.evaluate(() => document.querySelector('[data-city-drawer="true"]').getBoundingClientRect().width)) <= 48);
    await page.click('button[data-action="expand-drawer"]');
    await page.waitForFunction(() => Math.round(document.querySelector('[data-city-drawer="true"]').getBoundingClientRect().width) === 360);
    assert.equal(Math.round(await page.evaluate(() => document.querySelector('[data-city-drawer="true"]').getBoundingClientRect().width)), 360);

    // 1b. Conscript slider retains focus during input + Modal Tab Focus Trap + Clinic + Market
    await page.click('[data-cmd="conscript"]');
    await page.waitForSelector('[data-conscript-amount="true"]');
    const conscriptFocusOk = await page.evaluate(() => {
      const inp = document.querySelector('[data-conscript-amount="true"]');
      const before = document.querySelector('[data-conscript-readout="true"]')?.textContent ?? '';
      inp.focus();
      const targetVal = inp.max && Number(inp.max) >= 1500 ? '1500' : inp.max;
      inp.value = targetVal;
      inp.dispatchEvent(new Event('input', { bubbles: true }));
      const after = document.querySelector('[data-conscript-readout="true"]')?.textContent ?? '';
      return {
        stillFocused: document.activeElement === inp,
        changed: Number(inp.max) >= 1500 ? after !== before : after.length > 0,
      };
    });
    assert.ok(conscriptFocusOk.stillFocused, 'Conscript slider preserves focus on oninput');
    assert.ok(conscriptFocusOk.changed, 'Conscript readout updates live on oninput');

    await page.focus('[data-modal-close="true"]');
    await page.keyboard.press('Shift+Tab');
    const trappedShift = await page.evaluate(() => Boolean(document.activeElement?.closest('.rb-modal')));
    await page.keyboard.press('Tab');
    const trappedTab = await page.evaluate(() => Boolean(document.activeElement?.closest('.rb-modal')));
    assert.ok(trappedShift && trappedTab, 'Modal Tab/Shift+Tab keeps focus trapped inside .rb-modal');
    await page.keyboard.press('Escape');

    // Clinic dialog quick treat test
    const clinicTarget = await page.evaluate(() => {
      const g = window.__game.g;
      const ly = g.cities.find((c) => c.key === 'luo_yang');
      ly.facilities = ly.facilities || {};
      ly.facilities.clinic = true;
      const off = g.officers.find((o) => o.city === ly.id && o.faction === 0 && o.status === 'serving');
      off.hp = 70;
      off.health = 'light_wound';
      return { id: off.id };
    });
    await page.evaluate(() => window.__game.shell.onLocaleChange?.() || window.dispatchEvent(new Event('resize')));
    await page.waitForSelector('[data-cmd="clinic"]');
    await page.click('[data-cmd="clinic"]');
    await page.waitForSelector(`[data-action="treat-officer-${clinicTarget.id}"]`);
    await page.click(`[data-action="treat-officer-${clinicTarget.id}"]`);
    const healedState = await page.evaluate((oid) => {
      const o = window.__game.g.officers.find((x) => x.id === oid);
      return { hp: o.hp, health: o.health };
    }, clinicTarget.id);
    assert.equal(healedState.hp, 100);
    assert.equal(healedState.health, 'healthy');
    await page.keyboard.press('Escape');

    // Market buy test
    const marketBefore = await page.evaluate(() => {
      const ly = window.__game.g.cities.find((c) => c.key === 'luo_yang');
      ly.facilities.market = true;
      return { gold: ly.gold, rice: ly.rice };
    });
    await page.evaluate(() => window.dispatchEvent(new Event('resize')));
    await page.waitForSelector('[data-cmd="market"]');
    await page.click('[data-cmd="market"]');
    await page.waitForSelector('[data-modal-id="market"] .rb-modal-foot .is-primary');
    await page.click('[data-modal-id="market"] .rb-modal-foot .is-primary');
    const marketAfter = await page.evaluate(() => {
      const ly = window.__game.g.cities.find((c) => c.key === 'luo_yang');
      return { gold: ly.gold, rice: ly.rice };
    });
    assert.ok(marketAfter.gold < marketBefore.gold && marketAfter.rice > marketBefore.rice, 'Market buy spent gold and gained rice');

    // 2. Compact Roster: STAT_META sort + Deployable Only filter + focus preservation on search input
    await page.click('button[data-nav-modal="roster"]');
    await page.waitForSelector('[data-roster-table="true"]');

    // Mark Dong Zhuo's hua_xiong as heavy_wound temporarily to verify Deployable Only filter hides him
    const rosterCheck = await page.evaluate(() => {
      const g = window.__game.g;
      const hx = g.officers.find((o) => o.key === 'hua_xiong');
      if (hx) hx.health = 'heavy_wound';
      return { hxKey: hx?.key ?? null };
    });
    // Sort by War (default -1 desc): click twice if ascending, verify lv_bu is top row!
    const topOfficerKey = await page.evaluate(() =>
      document.querySelector('[data-roster-table] tbody tr')?.getAttribute('data-officer-key'));
    assert.equal(topOfficerKey, 'lv_bu', 'Lu Bu sorts #1 in War descending');

    const countBeforeDeploy = await page.evaluate(() => document.querySelectorAll('[data-roster-table] tbody tr').length);
    await page.click('button[data-action="toggle-deployable"]');
    const countAfterDeploy = await page.evaluate(() => document.querySelectorAll('[data-roster-table] tbody tr').length);
    assert.ok(countAfterDeploy < countBeforeDeploy, 'Deployable Only excluded heavy_wound officer');
    if (rosterCheck.hxKey) {
      const hxRow = await page.$(`[data-officer-key="${rosterCheck.hxKey}"]`);
      assert.equal(hxRow, null, 'heavy_wound officer filtered out');
    }

    // Verify search box retains focus during input
    await page.focus('input[data-roster-search="true"]');
    await page.keyboard.type('lv');
    const searchActive = await page.evaluate(() =>
      document.activeElement?.getAttribute('data-roster-search') === 'true'
      && document.querySelectorAll('[data-roster-table] tbody tr').length === 1);
    assert.ok(searchActive, 'search filter keeps input focus without stealing focus');

    // Open Lv Bu Officer Detail directly from Roster row (restoring hua_xiong health first)
    await page.evaluate(() => {
      const hx = window.__game.g.officers.find((o) => o.key === 'hua_xiong');
      if (hx) { hx.health = 'healthy'; hx.hp = 100; }
    });
    await page.click('[data-officer-row][data-officer-key="lv_bu"]');
    await page.waitForSelector('[data-officer-modal][data-officer-key="lv_bu"]');

    // 3. Officer Detail 4 Tabs, 6-Axis Hexagonal Radar, Hidden Loyalty & Hidden Qualifications & >150 Overflow Gold Rail (Lu Bu 174 = 148 + 26)
    const lvBuStats = await page.evaluate(() => {
      const war = document.querySelector('[data-stat-key="war"]');
      const statKeys = [...document.querySelectorAll('[data-stat-key]')].map((el) => el.getAttribute('data-stat-key'));
      const radarKeys = [...document.querySelectorAll('[data-radar-vertex]')].map((el) => el.getAttribute('data-radar-vertex'));
      const warVertexOver = document.querySelector('[data-radar-vertex="war"]')?.getAttribute('data-over-150');
      const statusCard = document.querySelector('[data-officer-status-card="true"]');
      const modalText = document.querySelector('[data-officer-modal]')?.closest('.rb-modal')?.textContent ?? '';
      const radarVals = [...document.querySelectorAll('.rb-radar-val')].map((el) => el.textContent ?? '');
      const qualElems = document.querySelectorAll('.rb-qual-badge, .rb-qual-tick, .rb-radar-poly-qual').length;
      const formula = war?.querySelector('[data-stat-formula]')?.textContent;
      return {
        statKeys,
        radarKeys,
        warVertexOver,
        hasStatusCard: Boolean(statusCard),
        hasLoyaltyNumbers: /Loyalty\s+\d+\s*\/\s*Cap/i.test(modalText) || /\d+\s*\/\s*\d+/.test(statusCard?.querySelector('.rb-form-row')?.textContent ?? ''),
        qualElems,
        radarVals,
        over150: war?.getAttribute('data-over-150'),
        hasOverClass: war?.classList.contains('is-over150'),
        formula,
      };
    });
    assert.deepEqual(lvBuStats.statKeys, STAT_META.map((m) => m.key));
    assert.deepEqual(lvBuStats.radarKeys, STAT_META.map((m) => m.key));
    assert.equal(lvBuStats.warVertexOver, 'true');
    assert.equal(lvBuStats.hasStatusCard, true);
    assert.equal(lvBuStats.hasLoyaltyNumbers, false, 'Officer modal hides numeric loyalty & loyalty cap');
    assert.equal(lvBuStats.qualElems, 0, 'Officer modal hides qualification badges, ticks, and radar cap polygon');
    assert.ok(lvBuStats.radarVals.every((v) => /^\d+$/.test(v.trim())), `Radar values show clean numbers without qual letters (${lvBuStats.radarVals.join(', ')})`);
    assert.equal(lvBuStats.over150, 'true');
    assert.equal(lvBuStats.hasOverClass, true);
    assert.equal(lvBuStats.formula, '148(+26)=174');

    const waitPortrait = () => page.waitForFunction(() => {
      const img = document.querySelector('[data-officer-modal] .rb-avatar.is-portrait img');
      return Boolean(img && img.complete && img.naturalWidth > 0);
    }, null, { timeout: 10000 });
    await waitPortrait();
    const shotOfficer = join(EVIDENCE_DIR, 'desktop-officer-over150.png');
    await page.screenshot({ path: shotOfficer });
    assert.ok(statSync(shotOfficer).size > 10000);

    for (const tab of ['equipment', 'relations', 'growth', 'stats']) {
      await page.click(`[data-modal-tab="${tab}"]`);
      const isSelected = await page.evaluate((tName) =>
        document.querySelector(`[data-modal-tab="${tName}"]`)?.getAttribute('aria-selected'), tab);
      assert.equal(isSelected, 'true', `Officer tab ${tab} switches cleanly`);
    }
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');

    // 4. Court 10-Rank Modal + Demotion Overflow Return Banner
    await page.click('button[data-nav-modal="court"]');
    await page.waitForSelector('[data-office-rank="9"]');
    const courtInit = await page.evaluate(() => ({
      rankCount: document.querySelectorAll('[data-office-rank]').length,
      holders: [...document.querySelectorAll('[data-court-holder]')].map((b) => b.textContent.trim()),
    }));
    assert.equal(courtInit.rankCount, 10, 'Court displays all 10 ranks (0..9)');
    assert.ok(courtInit.holders.length >= 2 && courtInit.holders.every((txt) => txt && txt !== '-'),
      `Court renders resolved officer holder names cleanly (got: ${courtInit.holders.join(', ')})`);

    const overflowSetup = await page.evaluate(() => {
      const g = window.__game.g;
      const hx = g.officers.find((o) => o.key === 'hua_xiong');
      const luoyang = g.cities.find((c) => c.key === 'luo_yang');
      hx.city = luoyang.id;
      hx.officeRank = 3; // Household General (base 4000)
      hx.soldiers = 7000;
      return { officerId: hx.id, beforeManpower: luoyang.manpower };
    });
    await page.selectOption('[data-court-officer="true"]', String(overflowSetup.officerId));
    await page.selectOption('[data-court-rank="true"]', '0');
    await page.waitForSelector('[data-overflow-preview="true"]');
    await page.click('[data-action="appoint-office"]');
    await page.waitForSelector('[data-overflow-banner="true"]');

    const afterManpower = await page.evaluate(() => window.__game.g.cities.find((c) => c.key === 'luo_yang').manpower);
    assert.ok(afterManpower > overflowSetup.beforeManpower, 'demotion overflow returned excess soldiers to Luoyang manpower');

    const shotCourt = join(EVIDENCE_DIR, 'desktop-court.png');
    await page.screenshot({ path: shotCourt });
    assert.ok(statSync(shotCourt).size > 10000);
    await page.keyboard.press('Escape');

    // 5. Delegation & 13-Province Inspector Modal
    await page.click('[data-cmd="delegation"]');
    await page.waitForSelector('[data-reserve-floor="true"]');
    const reserveText = await page.textContent('[data-reserve-floor="true"]');
    assert.match(reserveText, /200/, 'Delegation reserve floor shows >= 200 minimum gold safety floor');
    await page.click('[data-action="toggle-delegation"]');
    await page.click('[data-deleg-policy="prosperity"]');
    await page.click('[data-deleg-lock="commerce"]');
    const inspOpt = await page.evaluate(() => {
      const sel = document.querySelector('[data-inspector-select="true"]');
      return [...(sel?.options ?? [])].find((o) => Number(o.value) >= 0)?.value ?? null;
    });
    if (inspOpt != null) await page.selectOption('[data-inspector-select="true"]', inspOpt);

    const shotDeleg = join(EVIDENCE_DIR, 'desktop-delegation.png');
    await page.screenshot({ path: shotDeleg });
    assert.ok(statSync(shotDeleg).size > 10000);
    await page.keyboard.press('Escape');

    // 6. City Vault Modal (luo_yang art_golden_mail + live previewEquipDiff + Grant)
    await page.click('[data-cmd="vault"]');
    await page.waitForSelector('[data-vault-diff="true"]');
    const shotVault = join(EVIDENCE_DIR, 'desktop-vault.png');
    await page.screenshot({ path: shotVault });
    assert.ok(statSync(shotVault).size > 10000);

    await page.click('[data-action="vault-grant"]');
    const vaultEmptyAfterGrant = await page.evaluate(() =>
      document.querySelectorAll('[data-vault-item]').length);
    assert.equal(vaultEmptyAfterGrant, 0, 'art_golden_mail granted from Luo Yang vault');
    await page.keyboard.press('Escape');

    // 7. Empty-garrison Recruit isolation + Diplomacy PreviewCheckCard & oninput slider focus
    const emptySnapshot = await page.evaluate(() => {
      const g = window.__game.g;
      const ly = g.cities.find((c) => c.key === 'luo_yang');
      const altCity = g.cities.find((c) => c.id !== ly.id && c.faction === 0) ?? g.cities.find((c) => c.id !== ly.id);
      const moved = [];
      for (const o of g.officers) {
        if (o && o.city === ly.id && o.faction === 0 && o.status === 'serving') {
          moved.push({ id: o.id, city: o.city });
          o.city = altCity.id;
        }
      }
      return moved;
    });
    await page.click('[data-nav-modal="diplomacy"]');
    await page.waitForSelector('[data-preview-check-card="true"]');
    await page.click('[data-modal-tab="recruit"]');
    const emptyRecruitCheck = await page.evaluate(() => {
      const envoySel = document.querySelector('[data-diplo-envoy="true"]');
      const confirmBtn = document.querySelector('[data-action="preview-confirm"]');
      const cardText = document.querySelector('[data-preview-check-card="true"]')?.textContent ?? '';
      return {
        disabled: Boolean(envoySel?.disabled),
        validEnvoyOptions: [...(envoySel?.options ?? [])].filter((opt) => opt.value !== '').length,
        hasConfirm: Boolean(confirmBtn),
        cardText,
      };
    });
    assert.equal(emptyRecruitCheck.disabled, true, 'Empty-garrison city disables envoy selector in Recruit');
    assert.equal(emptyRecruitCheck.validEnvoyOptions, 0, 'Empty-garrison Recruit does not leak other-city envoys');
    assert.equal(emptyRecruitCheck.hasConfirm, false, 'Empty-garrison Recruit disables confirm button');
    assert.ok(emptyRecruitCheck.cardText.length > 0, 'Empty-garrison Recruit displays err_no_city_envoy note');
    await page.keyboard.press('Escape');
    await page.evaluate((moved) => {
      const g = window.__game.g;
      for (const m of moved) {
        const o = g.officers.find((x) => x.id === m.id);
        if (o) o.city = m.city;
      }
    }, emptySnapshot);

    await page.click('[data-nav-modal="diplomacy"]');
    await page.waitForSelector('[data-preview-check-card="true"]');
    const diploCheck = await page.evaluate(() => {
      const goldRange = document.querySelector('[data-gift-gold="true"]');
      goldRange.focus();
      const probBefore = document.querySelector('[data-preview-prob="true"]')?.textContent ?? '';
      if (goldRange.max && Number(goldRange.max) >= 400) {
        goldRange.value = '400';
        goldRange.dispatchEvent(new Event('input', { bubbles: true }));
      }
      const probAfter = document.querySelector('[data-preview-prob="true"]')?.textContent ?? '';
      return {
        sliderKeptFocus: document.activeElement === goldRange,
        probBefore,
        probAfter,
        prob: parseInt(probAfter || '0', 10),
        crit: Number(document.querySelector('[data-preview-crit]')?.getAttribute('data-preview-crit') ?? 0),
        fumble: Number(document.querySelector('[data-preview-fumble]')?.getAttribute('data-preview-fumble') ?? 0),
      };
    });
    assert.ok(diploCheck.sliderKeptFocus, 'Diplomacy gift slider keeps focus on oninput');
    assert.ok(diploCheck.prob >= 10 && diploCheck.prob <= 90);
    assert.ok(diploCheck.crit > 0 && diploCheck.fumble > 0, `expected non-zero crit/fumble (${JSON.stringify(diploCheck)})`);

    await page.click('[data-modal-tab="alienate"]');
    await page.waitForSelector('[data-preview-check-card="true"]');
    const alienateTargets = await page.evaluate(() =>
      [...document.querySelectorAll('[data-diplo-target-officer] option')].map((o) => o.textContent ?? ''));
    assert.ok(alienateTargets.length > 0);
    assert.ok(
      alienateTargets.every((txt) => !/\(\s*(LOY|\S)\s+\d+\s*\)/.test(txt)),
      `Diplomacy target list must hide numeric loyalty (got: ${alienateTargets.slice(0, 3).join(', ')})`,
    );
    const shotDiplo = join(EVIDENCE_DIR, 'desktop-diplomacy-preview.png');
    await page.screenshot({ path: shotDiplo });
    assert.ok(statSync(shotDiplo).size > 10000);

    await page.click('[data-modal-tab="ally"]');
    const booksBefore = await page.evaluate(() => window.__game.g.factions.find((f) => f.id === 0).strategicBooks);
    await page.click('[data-action="preview-confirm"]');
    const booksAfter = await page.evaluate(() => window.__game.g.factions.find((f) => f.id === 0).strategicBooks);
    assert.equal(booksAfter, booksBefore - 1, 'Diplomatic proposal spent 1 Strategic Book');
    await page.keyboard.press('Escape');

    // 8. End Month -> Monthly Report (4 structured sections + live Section 1 delegation entries)
    await page.click('button[data-action="end-month"]');
    await page.waitForSelector('[data-modal-id="monthly-report"]');
    const reportChecks = await page.evaluate(() => {
      const secs = [...document.querySelectorAll('[data-report-section="true"]')];
      const sec1Text = secs[0]?.textContent ?? '';
      return {
        sections: secs.length,
        year: window.__game.g.year,
        month: window.__game.g.month,
        delegActionCount: window.__game.g.reports?.[0]?.delegation?.actions?.length ?? 0,
        sec1Text,
        hasPlaceholderLeak: /\bundefined\b|\bNaN\b|\[object/i.test(document.querySelector('[data-modal-id="monthly-report"]')?.textContent ?? ''),
      };
    });
    assert.equal(reportChecks.sections, 4);
    assert.equal(reportChecks.year, 189);
    assert.equal(reportChecks.month, 1);
    assert.ok(reportChecks.delegActionCount >= 1, 'End Month executed Luo Yang delegation');
    assert.ok(
      !reportChecks.sec1Text.includes('无记录') && !reportChecks.sec1Text.includes('No events recorded'),
      `Monthly Report Sec 1 displays actual delegation lines (got: ${reportChecks.sec1Text})`,
    );
    assert.equal(reportChecks.hasPlaceholderLeak, false, 'Monthly Report has no undefined/NaN/[object leaks');

    const shotReport = join(EVIDENCE_DIR, 'desktop-monthly-report.png');
    await page.screenshot({ path: shotReport });
    assert.ok(statSync(shotReport).size > 10000);
    await page.keyboard.press('Escape');

    // 8b. Month 2: Redeploy, Sortie (mapSync + ally exclusion), Save/Load, Tri-lingual switching
    await page.click('[data-cmd="redeploy"]');
    await page.waitForSelector('[data-modal-id="redeploy"]');
    const redeploySetup = await page.evaluate(() => {
      const sels = [...document.querySelectorAll('[data-modal-id="redeploy"] select.rb-select')];
      const offOpt = sels[0]?.options?.[sels[0].options.length - 1]?.value ?? null;
      const destOpt = sels[1]?.options?.[0]?.value ?? null;
      return {
        officerId: offOpt != null ? Number(offOpt) : null,
        destId: destOpt != null ? Number(destOpt) : null,
      };
    });
    if (redeploySetup.officerId != null && redeploySetup.destId != null) {
      await page.selectOption('[data-modal-id="redeploy"] select.rb-select >> nth=0', String(redeploySetup.officerId));
      await page.selectOption('[data-modal-id="redeploy"] select.rb-select >> nth=1', String(redeploySetup.destId));
      await page.click('[data-modal-id="redeploy"] .rb-modal-foot .is-primary');
      const movedCity = await page.evaluate((oid) => window.__game.g.officers.find((o) => o.id === oid)?.city, redeploySetup.officerId);
      assert.equal(movedCity, redeploySetup.destId, 'Redeploy moved officer to friendly connected city');
    } else {
      await page.keyboard.press('Escape');
    }

    // Sortie check (allied exclusion + capture map sync)
    await page.click('[data-cmd="sortie"]');
    await page.waitForSelector('[data-modal-id="sortie"]');
    const sortiePrep = await page.evaluate(() => {
      const g = window.__game.g;
      const allies = new Set((g.diplomacy?.alliances ?? [])
        .filter((a) => a && (a.a === 0 || a.b === 0))
        .map((a) => (a.a === 0 ? a.b : a.a)));
      const targetSel = document.querySelector('[data-sortie-target="true"]');
      const optCities = [...(targetSel?.options ?? [])].map((op) => Number(op.value));
      const leakedAlly = optCities.some((cid) => {
        const c = g.cities.find((x) => x.id === cid);
        return c && allies.has(c.faction);
      });
      const weakTarget = optCities.find((cid) => {
        const c = g.cities.find((x) => x.id === cid);
        return c && (c.faction < 0 || g.officers.filter((o) => o.city === cid && o.faction === c.faction).length === 0);
      }) ?? optCities[0] ?? null;
      return { leakedAlly, weakTarget };
    });
    assert.equal(sortiePrep.leakedAlly, false, 'Sortie excludes allied faction targets');
    if (sortiePrep.weakTarget != null) {
      await page.selectOption('[data-sortie-target="true"]', String(sortiePrep.weakTarget));
      const booksPreSortie = await page.evaluate(() => window.__game.g.factions.find((f) => f.id === 0).strategicBooks);
      await page.click('[data-action="confirm-sortie"]');
      const postSortie = await page.evaluate((tid) => ({
        books: window.__game.g.factions.find((f) => f.id === 0).strategicBooks,
        targetOwner: window.__game.g.cities.find((c) => c.id === tid)?.faction,
        drawerCityId: Number(document.querySelector('[data-city-drawer="true"]')?.getAttribute('data-city-id')),
      }), sortiePrep.weakTarget);
      assert.equal(postSortie.books, booksPreSortie - 1, 'Sortie spent 1 Strategic Book');
      if (postSortie.targetOwner === 0) {
        assert.equal(postSortie.drawerCityId, sortiePrep.weakTarget, 'Sortie capture synchronized mapView & city drawer');
      }
    } else {
      await page.keyboard.press('Escape');
    }

    // Save Slot 1, mutate gold, Load Slot 1 & verify closeAll + restore
    await page.click('[data-nav-modal="system"]');
    await page.waitForSelector('[data-modal-id="system-save"]');
    await page.click('[data-save-slot="1"]');
    await page.keyboard.press('Escape');
    const savedLuoGold = await page.evaluate(() => {
      const ly = window.__game.g.cities.find((c) => c.key === 'luo_yang');
      const snap = ly.gold;
      ly.gold = 99;
      return snap;
    });
    await page.click('[data-nav-modal="system"]');
    await page.waitForSelector('[data-load-slot="1"]:not([disabled])');
    await page.click('[data-load-slot="1"]');
    await page.waitForFunction(() => document.querySelectorAll('.rb-modal-backdrop').length === 0);
    const restoredGold = await page.evaluate(() => window.__game.g.cities.find((c) => c.key === 'luo_yang').gold);
    assert.equal(restoredGold, savedLuoGold, 'Save/Load Slot 1 restored campaign and closed modals');

    // Tri-lingual switch (zh-Hans -> en -> ja -> zh-Hans)
    await page.click('[data-nav-modal="system"]');
    await page.waitForSelector('[data-set-locale="en"]');
    await page.click('[data-set-locale="en"]');
    const enDate = await page.textContent('[data-date-readout="true"]');
    assert.match(enDate, /^Y\d+ M\d+$/, `English date renders cleanly (got ${enDate})`);
    await page.click('[data-set-locale="ja"]');
    assert.equal(await page.evaluate(() => document.documentElement.lang), 'ja');
    await page.click('[data-set-locale="zh-Hans"]');
    await page.keyboard.press('Escape');

    // 9. Mandatory Phone Landscape (body.phone):
    //    - Portrait (450x800, 9:16): shows fullscreen rotate-to-landscape guard
    //    - Landscape (800x450 & 640x360, 16:9): left/right collapsible side drawers maximize center map
    await page.setViewportSize({ width: 450, height: 800 });
    await page.evaluate(() => {
      document.body.classList.add('phone');
      window.dispatchEvent(new Event('resize'));
    });
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));

    const portraitGuard = await page.evaluate(() => {
      const el = document.querySelector('[data-rotate-guard="true"]');
      const cs = el ? getComputedStyle(el) : null;
      const rect = el ? el.getBoundingClientRect() : null;
      return {
        display: cs?.display ?? 'none',
        width: rect ? Math.round(rect.width) : 0,
        height: rect ? Math.round(rect.height) : 0,
        textLen: el?.textContent?.trim().length ?? 0,
      };
    });
    assert.notEqual(portraitGuard.display, 'none', 'Portrait body.phone displays rotate guard');
    assert.equal(portraitGuard.width, 450);
    assert.equal(portraitGuard.height, 800);
    assert.ok(portraitGuard.textLen > 10);

    const shotRotateGuard = join(EVIDENCE_DIR, 'mobile-portrait-rotate-guard.png');
    await page.screenshot({ path: shotRotateGuard });
    assert.ok(statSync(shotRotateGuard).size > 5000);

    // Switch to Phone Landscape (800x450, 16:9)
    await page.setViewportSize({ width: 800, height: 450 });
    await page.evaluate(() => window.dispatchEvent(new Event('resize')));
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));

    const landGuardHidden = await page.evaluate(() => getComputedStyle(document.querySelector('[data-rotate-guard="true"]')).display);
    assert.equal(landGuardHidden, 'none', 'Landscape body.phone hides rotate guard');

    const checkPhoneLandscape = (maxW) => page.evaluate((vw) => {
      const tb = document.querySelector('[data-topbar="true"]').getBoundingClientRect();
      const leftTop = document.querySelector('.rb-topbar-left').getBoundingClientRect();
      const rightTop = document.querySelector('.rb-topbar-right').getBoundingClientRect();
      const leftDr = document.querySelector('[data-city-drawer="true"]').getBoundingClientRect();
      const rightDr = document.querySelector('[data-action-drawer="true"]').getBoundingClientRect();
      const smallBtns = [...document.querySelectorAll('.rb-topbar button, .rb-city-drawer button, .rb-action-drawer button')]
        .filter((el) => el.offsetParent !== null)
        .map((el) => {
          const r = el.getBoundingClientRect();
          return { text: el.textContent.trim(), w: Math.round(r.width), h: Math.round(r.height) };
        })
        .filter((b) => b.w < 44 || b.h < 44);
      return {
        topbarHeight: Math.round(tb.height),
        topbarRightEdge: Math.round(rightTop.right),
        topbarCollision: leftTop.right > rightTop.left + 2,
        overflowsX: rightTop.right > vw,
        leftLeft: Math.round(leftDr.left),
        leftWidth: Math.round(leftDr.width),
        leftHeight: Math.round(leftDr.height),
        rightRight: Math.round(rightDr.right),
        rightWidth: Math.round(rightDr.width),
        rightHeight: Math.round(rightDr.height),
        centerWidth: Math.round(rightDr.left - leftDr.right),
        leftCmdCount: document.querySelectorAll('[data-city-drawer] [data-cmd]').length,
        rightCmdCount: document.querySelectorAll('[data-action-drawer] [data-cmd]').length,
        smallBtns,
      };
    }, maxW);

    const landInit = await checkPhoneLandscape(800);
    assert.ok(landInit.topbarHeight <= 56, `landscape topbar height ${landInit.topbarHeight}`);
    assert.ok(!landInit.topbarCollision && !landInit.overflowsX, `landscape topbar fits 800px (${JSON.stringify(landInit)})`);
    assert.ok(landInit.leftLeft <= 12 && landInit.leftWidth >= 200 && landInit.leftWidth <= 240, `left city drawer ${JSON.stringify(landInit)}`);
    assert.ok(landInit.rightRight >= 786 && landInit.rightWidth >= 44 && landInit.rightWidth <= 60, `right rail collapsed ${JSON.stringify(landInit)}`);
    assert.ok(landInit.centerWidth >= 485, `center map width >= 485px (got ${landInit.centerWidth})`);
    assert.equal(landInit.leftCmdCount, 0, 'phone left drawer moves city commands into right drawer');
    assert.deepEqual(landInit.smallBtns, [], `all initial landscape phone buttons >= 44x44 (bad: ${JSON.stringify(landInit.smallBtns)})`);

    if (hasBakedSandtable) {
      await checkCanvasFullBleed(800, 450, 'mobile landscape 800x450');
    }

    const phoneDrawerTones = await page.evaluate(() => {
      const parse = (el) => {
        const bg = getComputedStyle(el).backgroundColor;
        const m = bg.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)(?:\s*,\s*([\d.]+))?\s*\)/i);
        return m ? { r: Number(m[1]), g: Number(m[2]), b: Number(m[3]), a: m[4] != null ? Number(m[4]) : 1, raw: bg } : null;
      };
      return {
        left: parse(document.querySelector('[data-city-drawer="true"]')),
        right: parse(document.querySelector('[data-action-drawer="true"]')),
      };
    });
    for (const side of ['left', 'right']) {
      const t = phoneDrawerTones[side];
      assert.ok(t, `phone ${side} drawer resolved backgroundColor`);
      assert.ok(t.a >= 0.60 && t.a <= 0.80, `phone ${side} drawer translucent alpha ${t.a} in [0.60, 0.80] (${t.raw})`);
      assert.ok(t.r >= t.g, `phone ${side} drawer warm non-green lacquer (r=${t.r} >= g=${t.g})`);
    }

    const shotLandInit = join(EVIDENCE_DIR, 'mobile-landscape-drawers.png');
    await page.screenshot({ path: shotLandInit });
    assert.ok(statSync(shotLandInit).size > 10000);

    // Expand Right Command Drawer & Collapse Left City Drawer
    await page.click('[data-action="expand-right-drawer"]');
    await page.waitForFunction(() => document.querySelector('[data-action-drawer="true"]').getBoundingClientRect().width >= 160);
    await page.click('[data-action="collapse-drawer"]');
    await page.waitForFunction(() => document.querySelector('[data-city-drawer="true"]').getBoundingClientRect().width <= 48);
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));

    const landCmdOpen = await checkPhoneLandscape(800);
    assert.ok(landCmdOpen.rightWidth >= 160 && landCmdOpen.rightWidth <= 200, `expanded right drawer width ${landCmdOpen.rightWidth}`);
    assert.ok(landCmdOpen.rightCmdCount >= 3, 'expanded right drawer renders city command buttons');
    assert.ok(landCmdOpen.leftWidth <= 48, `tucked left rail width ${landCmdOpen.leftWidth}`);
    assert.ok(landCmdOpen.centerWidth >= 540, `center map >= 540px with left tucked + right open (got ${landCmdOpen.centerWidth})`);
    assert.deepEqual(landCmdOpen.smallBtns, [], `all landscape command buttons >= 44x44 (bad: ${JSON.stringify(landCmdOpen.smallBtns)})`);

    const shotLandCmd = join(EVIDENCE_DIR, 'mobile-landscape-commands-open.png');
    await page.screenshot({ path: shotLandCmd });
    assert.ok(statSync(shotLandCmd).size > 10000);

    // Collapse Right Drawer too -> maximum unobstructed map center (>= 82% of 800px)
    await page.click('[data-action="collapse-right-drawer"]');
    await page.waitForFunction(() => document.querySelector('[data-action-drawer="true"]').getBoundingClientRect().width <= 60);
    const landBothTucked = await checkPhoneLandscape(800);
    assert.ok(landBothTucked.centerWidth >= 660, `both drawers tucked leaves >= 660px center map (got ${landBothTucked.centerWidth})`);

    // Re-expand Left Drawer, open Lv Bu Officer Modal in landscape 800x450 & assert backdrop-filter: none
    await page.click('[data-action="expand-drawer"]');
    await page.waitForFunction(() => document.querySelector('[data-city-drawer="true"]').getBoundingClientRect().width >= 200);
    await page.click('button[data-nav-modal="roster"]');
    await page.waitForSelector('[data-roster-scope="all"]');
    await page.click('[data-roster-scope="all"]');
    await page.waitForSelector('[data-officer-row][data-officer-key="lv_bu"]');
    await page.click('[data-officer-row][data-officer-key="lv_bu"]');
    await page.waitForSelector('[data-officer-modal][data-officer-key="lv_bu"]');

    const mobileModalCheck = await page.evaluate(() => {
      const bd = document.querySelector('.rb-modal-backdrop');
      const modal = bd.querySelector('.rb-modal').getBoundingClientRect();
      return {
        backdropFilter: getComputedStyle(bd).backdropFilter,
        modalWidth: Math.round(modal.width),
        modalHeight: Math.round(modal.height),
      };
    });
    assert.equal(mobileModalCheck.backdropFilter, 'none', 'backdrop-filter disabled under body.phone');
    assert.equal(mobileModalCheck.modalWidth, 800);
    assert.equal(mobileModalCheck.modalHeight, 450);

    await waitPortrait();
    const shotMobOfficer = join(EVIDENCE_DIR, 'mobile-officer-modal.png');
    await page.screenshot({ path: shotMobOfficer });
    assert.ok(statSync(shotMobOfficer).size > 10000);

    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');

    // Compact Phone Landscape (640x360, 16:9): opposite side drawer auto-tucks so center map stays spacious
    await page.setViewportSize({ width: 640, height: 360 });
    await page.evaluate(() => window.dispatchEvent(new Event('resize')));
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));

    const compactInit = await checkPhoneLandscape(640);
    assert.ok(compactInit.topbarHeight <= 56 && !compactInit.topbarCollision && !compactInit.overflowsX, `640px topbar fits (${JSON.stringify(compactInit)})`);
    assert.ok(compactInit.centerWidth >= 355, `640px initial center map >= 355px (got ${compactInit.centerWidth})`);

    await page.click('[data-action="expand-right-drawer"]');
    await page.waitForFunction(() => document.querySelector('[data-action-drawer="true"]').getBoundingClientRect().width >= 160);
    await page.waitForFunction(() => document.querySelector('[data-city-drawer="true"]').getBoundingClientRect().width <= 48);
    const compactRightOpen = await checkPhoneLandscape(640);
    assert.ok(compactRightOpen.centerWidth >= 405, `640px auto-tuck keeps >= 405px center map (got ${compactRightOpen.centerWidth})`);
    assert.deepEqual(compactRightOpen.smallBtns, [], `640px buttons >= 44x44 (bad: ${JSON.stringify(compactRightOpen.smallBtns)})`);

    await page.click('[data-action="expand-drawer"]');
    await page.waitForFunction(() => document.querySelector('[data-city-drawer="true"]').getBoundingClientRect().width >= 180);
    await page.waitForFunction(() => document.querySelector('[data-action-drawer="true"]').getBoundingClientRect().width <= 60);

    // 10. Destroy Cleanup: returning to Title clears season-turning + workspace DOM
    await page.click('button[data-nav-modal="system"]');
    await page.waitForSelector('button[data-action="back-title"]');
    await page.click('button[data-action="back-title"]');
    await page.waitForFunction(() => document.body.dataset.screen === 'title');
    const destroyClean = await page.evaluate(() => ({
      hasSeasonTurning: document.body.classList.contains('season-turning'),
      wsCount: document.querySelectorAll('.rb-ws').length,
      modalCount: document.querySelectorAll('.rb-modal-backdrop').length,
    }));
    assert.equal(destroyClean.hasSeasonTurning, false, 'destroy cleans body.season-turning');
    assert.equal(destroyClean.wsCount, 0, 'destroy removes .rb-ws');
    assert.equal(destroyClean.modalCount, 0, 'destroy removes .rb-modal-backdrop');

    // Final Zero-WebGL, Zero-3D, Zero-PageError assertions
    assert.equal(await page.evaluate(() => window.__webglCalls), 0, 'zero WebGL calls');
    assert.deepEqual(forbiddenReqs, [], `forbidden 3D/classic requests: ${forbiddenReqs.join(', ')}`);
    assert.deepEqual(pageErrors, [], `page errors: ${pageErrors.join(' | ')}`);
  } finally {
    await browser?.close().catch(() => {});
    server.kill();
  }
});

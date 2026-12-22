// Comprehensive verification for #16 [T-016] Pure-2D 32x19 Battlefield View & In-Battle HUD:
// - Recursive zero-3D / zero-WebGL static closure across war2d.js, war2d_map.js, and shell.js
// - Tri-lingual reboot_field.json (16 strategies) & reboot_war2d.json parity (zh-Hans, en, ja)
// - Real Headless Chromium E2E with WebGL disabled covering City Siege, Pass Chokepoint, movement,
//   2-tile synergy highlight lines, stratagem previewCheck & repeat decay, batch cast, villages
//   (clinic / rice / standard-only weapon shop with artifact lock), suspend/resume, retreat, and mobile landscape.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import { readModules } from '../tools/static_check.mjs';
import { FIELD_STRATEGIES } from '../src/core/reboot/field.js';
import * as bakeTool from '../tools/bake_reboot_flat.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const GAME_DIR = resolve(HERE, '..');
const ROOT_DIR = resolve(GAME_DIR, '..');
const SRC_DIR = join(GAME_DIR, 'src');
const EVIDENCE_DIR = join(ROOT_DIR, '.dev', 'feature-reboot', 'evidence', 't016');

const FORBIDDEN_3D_MODULES = new Set([
  'three',
  'pixel.js',
  'post.js',
  'diorama.js',
  'seasons.js',
  'warseason.js',
  'warplate.js',
  'warmap2d.js',
  'warview.js',
  'skyfx2d.js',
  'strategy.js',
  'strategyflat.js',
  'strategyshell.js',
  'sandtable.js',
  'tacticalview.js',
  'duelview.js',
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

test('zero-3D static closure & recursive audit across war2d.js, war2d_map.js, and all src/reboot/**/*.js', () => {
  const modules = readModules(SRC_DIR);
  for (const entry of ['reboot/shell.js', 'reboot/war2d.js', 'reboot/war2d_map.js', 'reboot/ui/strategy_ui.js']) {
    const { visited, bare } = staticClosure(modules, entry);
    for (const b of bare) {
      assert.ok(!b.startsWith('three'), `${entry} statically reaches bare "${b}"`);
    }
    for (const f of visited) {
      assert.ok(!FORBIDDEN_3D_MODULES.has(f), `${entry} statically reaches forbidden 3D/classic module "${f}"`);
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
  for (const file of walkJs(join(SRC_DIR, 'reboot'))) {
    const clean = stripComments(readFileSync(file, 'utf8'));
    assert.doesNotMatch(clean, /\bWebGLRenderer\b/, `${file} references WebGLRenderer`);
    assert.doesNotMatch(clean, /\bTHREE\s*\.\s*Scene\b/, `${file} references THREE.Scene`);
    assert.doesNotMatch(clean, /getContext\s*\(\s*['"](?:experimental-)?webgl2?['"]/, `${file} touches WebGL context`);
    assert.doesNotMatch(clean, /from\s+['"]three(?:\/[^'"]*)?['"]/, `${file} imports three`);
  }
});

test('reboot_field and reboot_war2d locale tables maintain exact tri-lingual parity and zero CJK in English', () => {
  const varsOf = (s) => [...new Set([...String(s).matchAll(/\{(\w+)\}/g)].map((m) => m[1]))].sort();
  for (const ns of ['reboot_field', 'reboot_war2d']) {
    const readLocale = (loc) => {
      const raw = readFileSync(join(GAME_DIR, 'locales', loc, `${ns}.json`), 'utf8');
      const parsed = JSON.parse(raw);
      assert.equal(raw, `${JSON.stringify(parsed, null, 1)}\n`, `${loc}/${ns}.json must use 1-space layout`);
      return parsed;
    };
    const zh = readLocale('zh-Hans');
    const en = readLocale('en');
    const ja = readLocale('ja');

    const keys = Object.keys(zh).sort();
    assert.deepEqual(Object.keys(en).sort(), keys, `${ns} en key parity`);
    assert.deepEqual(Object.keys(ja).sort(), keys, `${ns} ja key parity`);

    for (const k of keys) {
      assert.ok(k.startsWith(`${ns}.`), `invalid namespace: ${k}`);
      assert.doesNotMatch(en[k], /[\u3000-\u303f\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uff00-\uffef]/, `${ns} English has CJK: ${k}`);
      assert.deepEqual(varsOf(en[k]), varsOf(zh[k]), `${ns} en placeholders for ${k}`);
      assert.deepEqual(varsOf(ja[k]), varsOf(zh[k]), `${ns} ja placeholders for ${k}`);
    }
  }
  const enField = JSON.parse(readFileSync(join(GAME_DIR, 'locales', 'en', 'reboot_field.json'), 'utf8'));
  for (const strat of FIELD_STRATEGIES) {
    assert.ok(Object.hasOwn(enField, strat.labelKey), `missing labelKey ${strat.labelKey}`);
  }
});

test('real Chromium E2E (#16): City Siege + Pass Chokepoint + Move/Synergy/Stratagem/Villages/Suspend-Resume/Retreat + Mobile Landscape', async () => {
  const pwFound = bakeTool.resolvePlaywright();
  if (!pwFound) {
    console.log('skip-test: playwright not found locally');
    return;
  }
  const execPath = bakeTool.resolveChromiumExecutable();
  const hasWarAssets = existsSync(join(GAME_DIR, 'assets', 'ai', 'warground', 'grass.webp'));
  mkdirSync(EVIDENCE_DIR, { recursive: true });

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
    const badHttp = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));
    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        const locUrl = msg.location()?.url ?? '';
        const txt = msg.text();
        if (/favicon\.ico/.test(locUrl)) return;
        if (hasWarAssets || !txt.includes('404')) pageErrors.push(`console: ${txt} (${locUrl})`);
      }
    });
    page.on('request', (req) => {
      const url = req.url();
      if (/\/vendor\/three\/|\/src\/(?:warview|warplate|warmap2d|warseason|seasons|diorama|skyfx2d|pixel|post|strategy|strategyflat|strategyshell|sandtable|tacticalview|duelview)\.js\b/.test(url)) {
        forbiddenReqs.push(url);
      }
    });
    page.on('response', (resp) => {
      if (resp.status() >= 400) {
        const url = resp.url();
        if (hasWarAssets || !/\/assets\/ai\//.test(url)) badHttp.push(`${resp.status()} ${url}`);
      }
    });

    // 1. Start Campaign as Dong Zhuo -> Grant golden_mail artifact in Luo Yang Vault (armor locked, weapon free) -> Sortie Yan Zhou
    await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('button[data-action="new-game"]');
    await page.click('button[data-action="new-game"]');
    await page.waitForSelector('button[data-action="start-campaign"]');
    await page.click('button[data-action="start-campaign"]');
    await page.waitForSelector('[data-city-drawer="true"][data-city-key="luo_yang"]');

    await page.click('[data-cmd="vault"]');
    await page.waitForSelector('[data-action="vault-grant"]');
    await page.click('[data-action="vault-grant"]');
    await page.keyboard.press('Escape');

    await page.click('[data-cmd="sortie"]');
    await page.waitForSelector('[data-modal-id="sortie"]');
    const yanZhouId = await page.evaluate(() => String(window.__game.g.cities.find((c) => c.key === 'yan_zhou').id));
    await page.selectOption('[data-sortie-target="true"]', yanZhouId);
    // Increase carried gold for clinic/rice/weapon shop testing
    await page.evaluate(() => {
      const inputs = [...document.querySelectorAll('[data-modal-id="sortie"] input[type="number"]')];
      const goldInp = inputs[1];
      if (goldInp) {
        goldInp.value = '1500';
        goldInp.dispatchEvent(new Event('change', { bubbles: true }));
      }
    });
    await page.click('[data-action="launch-war2d"]');
    await page.waitForSelector('[data-war2d="true"][data-war-is-pass="false"]');
    await page.waitForFunction(() => document.querySelectorAll('canvas[data-war2d-canvas="true"]').length === 1);
    await page.waitForTimeout(200);
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));

    // Verify rendered non-blank canvas & HUD initial state
    const siegeInit = await page.evaluate(() => {
      const cv = document.querySelector('canvas[data-war2d-canvas="true"]');
      const ctx = cv.getContext('2d');
      const d = ctx.getImageData(Math.floor(cv.width * 0.25), Math.floor(cv.height * 0.25), 60, 40).data;
      let nonZero = 0;
      for (let i = 0; i < d.length; i += 4) if (d[i] + d[i + 1] + d[i + 2] > 24) nonZero++;
      const f = window.__war2d.getField();
      const layout = window.__war2d.board.getLayout();
      const state = window.__war2d.getState();
      return {
        nonZero,
        cityKey: f.cityKey,
        cellPx: layout.cellPx,
        unitStyle: state.unitStyle,
        rosterOpen: state.rosterOpen,
        day: document.querySelector('[data-war-day]')?.getAttribute('data-war-day'),
        weather: document.querySelector('[data-war-weather]')?.getAttribute('data-war-weather'),
        mp: document.querySelector('[data-war-mp]')?.getAttribute('data-war-mp'),
        selectedKey: document.querySelector('[data-war-selected-key]')?.getAttribute('data-war-selected-key'),
      };
    });
    assert.ok(siegeInit.nonZero > 400, 'canvas paints non-blank 32x19 battlefield');
    assert.equal(siegeInit.cityKey, 'yan_zhou');
    assert.equal(siegeInit.day, '1');
    assert.equal(siegeInit.selectedKey, 'dong_zhuo');
    assert.equal(siegeInit.unitStyle, 'token', 'defaults to portrait card mode');
    assert.ok(siegeInit.cellPx >= 50, `desktop defaults to zoomed tactical cells >= 50px (got ${siegeInit.cellPx})`);
    assert.equal(siegeInit.rosterOpen, true, 'desktop opens Battle Roster drawer by default');

    // Verify Overview (1.0x) <-> Focus tactical zoom toggle
    await page.click('[data-war-cmd="fit"]');
    const overviewPx = await page.evaluate(() => window.__war2d.board.getLayout().cellPx);
    assert.ok(overviewPx < 40, `overview zoom shrinks cell size < 40px (got ${overviewPx})`);
    await page.click('[data-war-cmd="focus"]');
    const refocusedPx = await page.evaluate(() => window.__war2d.board.getLayout().cellPx);
    assert.ok(refocusedPx >= 50, `focus zoom restores tactical cells >= 50px (got ${refocusedPx})`);

    // 2. Canvas Hover + Click Movement + 2-Tile Synergy Highlight Lines
    const liRuId = await page.evaluate(() => window.__war2d.getField().units.find((u) => u.officerKey === 'li_ru' && u.side === 'att').id);
    const dzCoords = await page.evaluate(() => {
      const u = window.__war2d.getField().units.find((x) => x.officerKey === 'dong_zhuo');
      return { x: u.x, y: u.y };
    });
    // Select Li Ru via canvas click
    const liRuClient = await page.evaluate((id) => {
      const u = window.__war2d.getField().units.find((x) => x.id === id);
      return window.__war2d.board.cellToClient(u.x, u.y);
    }, liRuId);
    await page.mouse.click(liRuClient.x, liRuClient.y);
    assert.equal(await page.getAttribute('[data-war-selected-key]', 'data-war-selected-key'), 'li_ru');
    assert.equal(await page.getAttribute('[data-war-synergy]', 'data-synergy-count'), '0', 'initial distance 3 has no 2-tile synergy');

    // Hover & click tile adjacent to Dong Zhuo (dzCoords.x, dzCoords.y + 1)
    const destAdj = { x: dzCoords.x, y: dzCoords.y + 1 };
    const destClient = await page.evaluate((pt) => window.__war2d.board.cellToClient(pt.x, pt.y), destAdj);
    await page.mouse.move(destClient.x, destClient.y);
    const hoverText = await page.textContent('[data-war-hover-info="true"]');
    assert.ok(hoverText.length > 0 && !hoverText.includes('undefined'), 'hover shows tile info & move cost');
    await page.mouse.click(destClient.x, destClient.y);

    const synAfterMove = await page.evaluate(() => ({
      synergyLinks: window.__war2d.getSynergyLinks(),
      allyChipCount: document.querySelectorAll('[data-synergy-ally-id]').length,
      liRuPos: (() => {
        const u = window.__war2d.getField().units.find((x) => x.officerKey === 'li_ru');
        return { x: u.x, y: u.y };
      })(),
    }));
    assert.deepEqual(synAfterMove.liRuPos, destAdj, 'Li Ru moved via canvas click to adjacent tile');
    assert.ok(synAfterMove.synergyLinks.some((l) => l.kind === 'bond' && l.type === 'lord_vassal'), '2-tile Manhattan synergy detected dong_zhuo <-> li_ru');
    assert.equal(synAfterMove.allyChipCount, 1, 'HUD displays 1 active bond synergy pill');

    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    const shotSiege = join(EVIDENCE_DIR, 'desktop-city-siege.png');
    await page.screenshot({ path: shotSiege });
    assert.ok(statSync(shotSiege).size > 15000);

    // 2b. Verify zero vertical overlap between adjacent Dong Zhuo (y) & Li Ru (y+1) cards + direct card hit-test
    const plateCheck = await page.evaluate(() => {
      const f = window.__war2d.getField();
      const dz = f.units.find((u) => u.officerKey === 'dong_zhuo');
      const lr = f.units.find((u) => u.officerKey === 'li_ru');
      const rects = window.__war2d.board.getLayout().plateRects;
      const dzR = rects.find((r) => r.id === dz.id);
      const lrR = rects.find((r) => r.id === lr.id);
      return { dzId: dz.id, lrId: lr.id, dzR, lrR };
    });
    assert.ok(plateCheck.dzR && plateCheck.lrR, 'adjacent units both emit card plateRects');
    assert.ok(
      plateCheck.dzR.y + plateCheck.dzR.h <= plateCheck.lrR.y,
      `vertically adjacent portrait cards do not overlap (${JSON.stringify(plateCheck)})`,
    );
    await page.mouse.click(plateCheck.dzR.x + plateCheck.dzR.w * 0.5, plateCheck.dzR.y + plateCheck.dzR.h * 0.5);
    assert.equal(await page.getAttribute('[data-war-selected-key]', 'data-war-selected-key'), 'dong_zhuo', 'direct portrait card click selects Dong Zhuo');
    await page.mouse.click(plateCheck.lrR.x + plateCheck.lrR.w * 0.5, plateCheck.lrR.y + plateCheck.lrR.h * 0.5);
    assert.equal(await page.getAttribute('[data-war-selected-key]', 'data-war-selected-key'), 'li_ru', 'direct portrait card click selects Li Ru');

    // 2c. Test 1.0x Overview zoom keeps portrait cards crisp & non-overlapping + Sprite toggle + Battle Roster drawer
    await page.click('[data-war-cmd="fit"]');
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    const ovCheck = await page.evaluate((ids) => {
      const rects = window.__war2d.board.getLayout().plateRects;
      return {
        dzR: rects.find((r) => r.id === ids.dzId),
        lrR: rects.find((r) => r.id === ids.lrId),
      };
    }, plateCheck);
    assert.ok(ovCheck.dzR && ovCheck.lrR && ovCheck.dzR.y + ovCheck.dzR.h <= ovCheck.lrR.y, `1.0x overview portrait cards stay non-overlapping (${JSON.stringify(ovCheck)})`);
    const shotOverviewCards = join(EVIDENCE_DIR, 'desktop-overview-cards.png');
    await page.screenshot({ path: shotOverviewCards });
    assert.ok(statSync(shotOverviewCards).size > 15000);
    await page.click('[data-war-cmd="focus"]');

    await page.click('[data-action="war-unit-style"]');
    assert.equal(await page.evaluate(() => window.__war2d.getState().unitStyle), 'sprite');
    await page.click('[data-action="war-unit-style"]');
    assert.equal(await page.evaluate(() => window.__war2d.getState().unitStyle), 'token');

    await page.click('[data-roster-tab="def"]');
    const enemyRows = await page.locator('[data-war-roster-unit][data-side="def"]').count();
    assert.ok(enemyRows > 0, 'roster enemy tab lists defending units');
    await page.click('[data-roster-tab="att"]');
    await page.click(`[data-war-roster-unit="${plateCheck.dzId}"]`);
    assert.equal(await page.getAttribute('[data-war-selected-key]', 'data-war-selected-key'), 'dong_zhuo', 'clicking roster row selects and focuses unit');
    await page.click('[data-action="war-roster-collapse"]');
    assert.equal(await page.evaluate(() => window.__war2d.getState().rosterOpen), false);
    await page.click('[data-action="war-roster-collapse"]');
    assert.equal(await page.evaluate(() => window.__war2d.getState().rosterOpen), true);

    // 3. Test All 3 Battlefield Villages (Clinic, Rice Shop, Standard-Only Weapon Shop + Artifact Lock)
    const villagesInfo = await page.evaluate(() => {
      const f = window.__war2d.getField();
      const mapV = {};
      for (const v of f.map.villages) mapV[v.kind] = { x: v.x, y: v.y };
      // Stage Xu Rong injured near Clinic and test Clinic (-50g -> full HP)
      const xr = f.units.find((u) => u.officerKey === 'xu_rong');
      const xrOff = window.__game.g.officers.find((o) => o.id === xr.officerId);
      xr.hp = 64;
      xrOff.hp = 64;
      xrOff.health = 'light_wound';
      xr.x = mapV.clinic.x;
      xr.y = mapV.clinic.y;
      return { mapV, xrId: xr.id, goldBefore: f.chests.att.gold, riceBefore: f.chests.att.rice };
    });

    await page.evaluate((id) => window.__war2d.selectUnit(id), villagesInfo.xrId);
    await page.click('[data-war-cmd="village"]');
    await page.waitForSelector('[data-village-clinic="true"]');
    await page.click('[data-action="village-clinic-heal"]');
    const postClinic = await page.evaluate((xrId) => {
      const f = window.__war2d.getField();
      const xr = f.units.find((u) => u.id === xrId);
      const o = window.__game.g.officers.find((x) => x.id === xr.officerId);
      return { hp: xr.hp, health: o.health, goldAfter: f.chests.att.gold };
    }, villagesInfo.xrId);
    assert.equal(postClinic.hp, 100, 'Clinic restored HP to 100');
    assert.equal(postClinic.health, 'healthy', 'Clinic cured light_wound');
    assert.equal(postClinic.goldAfter, villagesInfo.goldBefore - 50, 'Clinic charged 50g');
    await page.keyboard.press('Escape');

    // Rice Shop: place Xu Rong on rice_shop tile & buy rice
    await page.evaluate((pt) => {
      const u = window.__war2d.getField().units.find((x) => x.officerKey === 'xu_rong');
      u.x = pt.x; u.y = pt.y;
      window.__war2d.refreshAll();
    }, villagesInfo.mapV.rice_shop);
    await page.click('[data-war-cmd="village"]');
    await page.waitForSelector('[data-village-rice="true"]');
    await page.click('[data-action="village-rice-trade"]');
    const postRice = await page.evaluate(() => {
      const f = window.__war2d.getField();
      return { gold: f.chests.att.gold, rice: f.chests.att.rice };
    });
    assert.ok(postRice.rice > villagesInfo.riceBefore, 'Rice Shop increased attacker field rice');
    assert.ok(postRice.gold < postClinic.goldAfter, 'Rice Shop deducted gold');
    await page.keyboard.press('Escape');

    // Standard-Only Weapon Shop: Dong Zhuo natively holds art_seven_star in weapon slot (locked) & open armor slot
    const dzId = await page.evaluate((pt) => {
      const dz = window.__war2d.getField().units.find((x) => x.officerKey === 'dong_zhuo');
      dz.x = pt.x; dz.y = pt.y;
      window.__war2d.selectUnit(dz.id);
      return dz.id;
    }, villagesInfo.mapV.weapon_shop);
    await page.click('[data-war-cmd="village"]');
    await page.waitForSelector('[data-war-artifact-lock="true"]');
    const shopState = await page.evaluate(() => {
      const rows = [...document.querySelectorAll('[data-shop-item-id]')];
      return {
        totalRows: rows.length,
        artifactRows: rows.filter((r) => r.getAttribute('data-shop-item-system') !== 'standard').length,
        lockedRows: rows.filter((r) => r.getAttribute('data-slot-locked') === 'true').map((r) => ({
          id: r.getAttribute('data-shop-item-id'),
          disabled: r.querySelector('button[data-action="village-buy-item"]')?.disabled,
        })),
        openItem: rows.find((r) => r.getAttribute('data-slot-locked') === 'false' && !r.querySelector('button')?.disabled)?.getAttribute('data-shop-item-id'),
      };
    });
    assert.ok(shopState.totalRows >= 4, 'Weapon Shop lists standard items');
    assert.equal(shopState.artifactRows, 0, 'Weapon Shop strictly excludes unique artifacts');
    assert.ok(shopState.lockedRows.length >= 1 && shopState.lockedRows.every((r) => r.disabled),
      'Artifact-occupied weapon slot is locked and disabled during battle');
    assert.ok(shopState.openItem, 'Standard armor slot without artifact is available to buy');
    await page.click(`[data-shop-item-id="${shopState.openItem}"] button[data-action="village-buy-item"]`);
    const equippedAfter = await page.evaluate(() => {
      const o = window.__game.g.officers.find((x) => x.key === 'dong_zhuo');
      return { stdWeapon: o.stdWeapon, stdArmor: o.stdArmor };
    });
    assert.equal(String(equippedAfter.stdArmor ?? equippedAfter.stdWeapon), String(shopState.openItem),
      'Purchased standard gear in open non-artifact slot');
    assert.ok(dzId > 0);

    const shotVillage = join(EVIDENCE_DIR, 'desktop-village-shop.png');
    await page.screenshot({ path: shotVillage });
    assert.ok(statSync(shotVillage).size > 15000);
    await page.keyboard.press('Escape');

    // 4. End Turn -> AI steps -> Day 2, move Li Ru within stratagem range <= 5 of Cao Cao defender -> Preview & Repeat Decay & Batch Cast
    await page.click('[data-action="war-end-turn"]');
    assert.equal(await page.getAttribute('[data-war-day]', 'data-war-day'), '2', 'End Turn stepped AI and advanced to Day 2');

    await page.evaluate((id) => {
      const f = window.__war2d.getField();
      const liRu = f.units.find((u) => u.id === id);
      const foe = f.units.find((u) => !u.gone && u.side === 'def' && f.map.grid[u.y]?.[u.x] !== 3)
        ?? f.units.find((u) => !u.gone && u.side === 'def');
      const candidates = [
        [foe.x - 3, foe.y],
        [foe.x - 2, foe.y],
        [foe.x - 2, foe.y - 1],
        [foe.x - 2, foe.y + 1],
      ];
      for (const [cx, cy] of candidates) {
        if (cx >= 0 && cy >= 0 && !f.units.some((u) => !u.gone && u.id !== id && u.x === cx && u.y === cy)) {
          liRu.x = cx;
          liRu.y = cy;
          break;
        }
      }
      f.pool.att = 45;
      window.__war2d.selectUnit(liRu.id);
    }, liRuId);

    await page.click('[data-war-cmd="stratagem"]');
    await page.waitForSelector('[data-preview-check-card="true"]');
    await page.click('[data-strat-id="fire_attack"]');
    await page.waitForSelector('[data-preview-prob="true"]');

    const prob0 = parseInt(await page.textContent('[data-preview-prob="true"]'), 10);
    assert.ok(prob0 >= 10 && prob0 <= 90, `initial previewCheck p% in [10, 90]: ${prob0}`);
    assert.equal(await page.$('[data-repeat-penalty]'), null, '0 prior uses shows no repeat penalty');

    await page.click('[data-action="strat-cast-once"]');
    await page.waitForSelector('[data-repeat-penalty="-15"]');
    const prob1 = parseInt(await page.textContent('[data-preview-prob="true"]'), 10);
    await page.click('[data-action="strat-cast-once"]');
    await page.waitForSelector('[data-repeat-penalty="-30"]');
    const prob2 = parseInt(await page.textContent('[data-preview-prob="true"]'), 10);
    assert.ok(prob2 <= prob1 && prob1 <= prob0, `repeat resistance decays probability monotonically (${prob0} -> ${prob1} -> ${prob2})`);

    const shotStrat = join(EVIDENCE_DIR, 'desktop-stratagem-preview.png');
    await page.screenshot({ path: shotStrat });
    assert.ok(statSync(shotStrat).size > 15000);

    // Continuous cast (batch cast via castStrategyRun)
    await page.click('[data-action="strat-cast-batch"]');
    await page.waitForSelector('[data-strat-result]');
    await page.keyboard.press('Escape');

    // 5. Skirmish Engagement -> 2D Tactical Skirmish view -> Return to War
    const adjEnemyId = await page.evaluate((xrId) => {
      const f = window.__war2d.getField();
      const xr = f.units.find((u) => u.id === xrId);
      const foes = f.units.filter((u) => !u.gone && u.side === 'def').sort((a, b) => (a.commander ? 1 : 0) - (b.commander ? 1 : 0));
      const countAdjDef = (x, y) => foes.filter((u) => Math.abs(u.x - x) + Math.abs(u.y - y) === 1).length;
      let pickedFoe = foes[0];
      for (const foe of foes) {
        const dirs = [[-1, 0], [1, 0], [0, -1], [0, 1]];
        const cands = dirs.map(([dx, dy]) => [foe.x + dx, foe.y + dy])
          .filter(([nx, ny]) => nx >= 0 && nx < 32 && ny >= 0 && ny < 19 && !f.units.some((u) => !u.gone && u.id !== xrId && u.x === nx && u.y === ny));
        const free = cands.find(([nx, ny]) => countAdjDef(nx, ny) === 1) ?? cands[0];
        if (free) {
          xr.x = free[0];
          xr.y = free[1];
          pickedFoe = foe;
          if (countAdjDef(free[0], free[1]) === 1) break;
        }
      }
      f.pool.att = 20;
      window.__war2d.selectUnit(xr.id);
      return pickedFoe?.id ?? 0;
    }, villagesInfo.xrId);
    await page.click('[data-war-cmd="attack"]');
    await page.waitForSelector('[data-modal-id="war-engage"]');
    await page.click('[data-action="war-engage-skirmish"]');
    await page.waitForSelector('[data-tactical2d="true"]');
    await page.click('[data-tac-cmd="start"]');
    await page.click('[data-tac-cmd="auto"]');
    await page.waitForSelector('[data-action="tac-return-war"]', { timeout: 15000 });
    await page.click('[data-action="tac-return-war"]');
    await page.waitForSelector('[data-war2d="true"]');
    assert.ok(adjEnemyId > 0);

    // 6. Suspend (haou-reboot-suspend) -> Reload Page -> Resume from Title -> Retreat -> Strategy
    await page.click('[data-action="war-suspend"]');
    await page.waitForSelector('[data-reboot-screen="title"] button[data-action="resume-suspend"]');
    const suspendRaw = await page.evaluate(() => localStorage.getItem('haou-reboot-suspend'));
    assert.ok(suspendRaw && suspendRaw.includes('"cityKey":"yan_zhou"'), 'haou-reboot-suspend persisted cleanly');

    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForSelector('button[data-action="resume-suspend"]');
    await page.click('button[data-action="resume-suspend"]');
    await page.waitForSelector('[data-war2d="true"] [data-war-day="2"]');
    assert.equal(await page.evaluate(() => window.__war2d.getField().day), 2, 'resumed exact suspended Day 2 state');

    await page.click('[data-action="war-retreat"]');
    await page.waitForSelector('[data-action="confirm-war-retreat"]');
    await page.click('[data-action="confirm-war-retreat"]');
    await page.waitForSelector('[data-modal-id="war-settlement"]');
    await page.click('[data-action="war-return-strategy"]');
    await page.waitForSelector('[data-strategy-ui="true"]');
    const postReturn = await page.evaluate(() => ({
      inBattle: window.__game.g.inBattle,
      hasSuspend: Boolean(localStorage.getItem('haou-reboot-suspend')),
    }));
    assert.equal(postReturn.inBattle, false);
    assert.equal(postReturn.hasSuspend, false);

    // 7. Pass Chokepoint Battle (Cao Cao from Yan Zhou attacks Dong Zhuo's Hu Lao Guan pass)
    await page.click('[data-nav-modal="system"]');
    await page.waitForSelector('button[data-action="back-title"]');
    await page.click('button[data-action="back-title"]');
    await page.waitForSelector('button[data-action="new-game"]');
    await page.click('button[data-action="new-game"]');
    await page.waitForSelector('[data-faction-key="cao_cao"]');
    await page.click('[data-faction-key="cao_cao"]');
    await page.click('button[data-action="start-campaign"]');
    await page.waitForSelector('[data-city-drawer="true"][data-city-key="yan_zhou"]');

    await page.click('[data-cmd="sortie"]');
    await page.waitForSelector('[data-modal-id="sortie"]');
    const huLaoId = await page.evaluate(() => String(window.__game.g.cities.find((c) => c.key === 'hu_lao_guan').id));
    await page.selectOption('[data-sortie-target="true"]', huLaoId);
    await page.click('[data-action="launch-war2d"]');
    await page.waitForSelector('[data-war2d="true"][data-war-is-pass="true"]');
    await page.waitForSelector('[data-war-pass-badge="true"]');
    await page.waitForTimeout(200);
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));

    const passCheck = await page.evaluate(() => {
      const f = window.__war2d.getField();
      return {
        isPass: f.isPass,
        corridorWidth: f.map.chokepoint?.corridorWidth ?? 0,
        synergyCount: window.__war2d.getSynergyLinks().length,
      };
    });
    assert.equal(passCheck.isPass, true);
    assert.ok(passCheck.corridorWidth >= 2 && passCheck.corridorWidth <= 4, `Pass chokepoint width ${passCheck.corridorWidth} in 2..4`);

    const shotPass = join(EVIDENCE_DIR, 'desktop-pass-chokepoint.png');
    await page.screenshot({ path: shotPass });
    assert.ok(statSync(shotPass).size > 15000);

    // 8. Mandatory Mobile Landscape (800x450, 16:9)
    await page.setViewportSize({ width: 800, height: 450 });
    await page.evaluate(() => {
      document.body.classList.add('phone');
      document.body.style.setProperty('--hit', '44px');
      window.dispatchEvent(new Event('resize'));
    });
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));

    const phoneMetrics = await page.evaluate(() => {
      const top = document.querySelector('[data-war-topbar="true"]');
      const bot = document.querySelector('[data-war-bottom="true"]');
      const roster = document.querySelector('[data-war-roster="true"]');
      const tr = top.getBoundingClientRect();
      const br = bot.getBoundingClientRect();
      const smallBtns = [...document.querySelectorAll('[data-war-topbar] button:not([style*="none"]), [data-war-actions] button')]
        .filter((b) => b.offsetParent !== null)
        .map((b) => ({ t: b.textContent.trim(), w: Math.round(b.getBoundingClientRect().width), h: Math.round(b.getBoundingClientRect().height) }))
        .filter((b) => b.w < 44 || b.h < 44);
      return {
        topBackdrop: getComputedStyle(top).backdropFilter,
        botBackdrop: getComputedStyle(bot).backdropFilter,
        rosterHidden: Boolean(roster?.hidden),
        rosterOpen: window.__war2d.getState().rosterOpen,
        cellPx: window.__war2d.board.getLayout().cellPx,
        topRight: Math.round(tr.right),
        botRight: Math.round(br.right),
        scrollWidth: document.documentElement.scrollWidth,
        centerHeight: Math.round(br.top - tr.bottom),
        smallBtns,
      };
    });
    assert.equal(phoneMetrics.topBackdrop, 'none', 'mobile war2d topbar disables backdrop-filter');
    assert.equal(phoneMetrics.botBackdrop, 'none', 'mobile war2d bottom HUD disables backdrop-filter');
    assert.equal(phoneMetrics.rosterOpen, false, 'mobile war2d collapses roster drawer by default');
    assert.equal(phoneMetrics.rosterHidden, true, 'collapsed roster on phone takes 0px');
    assert.ok(phoneMetrics.cellPx >= 42, `mobile tactical cells >= 42px (got ${phoneMetrics.cellPx})`);
    assert.ok(phoneMetrics.topRight <= 800 && phoneMetrics.botRight <= 800 && phoneMetrics.scrollWidth <= 800, `mobile war2d HUD fits 800px (${JSON.stringify(phoneMetrics)})`);
    assert.ok(phoneMetrics.centerHeight >= 220, `mobile war2d central canvas >= 220px tall (got ${phoneMetrics.centerHeight})`);
    assert.deepEqual(phoneMetrics.smallBtns, [], `all visible mobile war2d buttons >= 44x44 (bad: ${JSON.stringify(phoneMetrics.smallBtns)})`);

    // Open Roster drawer on mobile, check >= 44x44 touch targets & backdrop-filter: none, then close
    await page.click('[data-action="war-toggle-roster"]');
    const phoneRosterMetrics = await page.evaluate(() => {
      const r = document.querySelector('[data-war-roster="true"]');
      const btns = [...r.querySelectorAll('button')]
        .filter((b) => b.offsetParent !== null)
        .map((b) => ({ t: b.textContent.trim(), w: Math.round(b.getBoundingClientRect().width), h: Math.round(b.getBoundingClientRect().height) }))
        .filter((b) => b.w < 44 || b.h < 44);
      return {
        open: window.__war2d.getState().rosterOpen,
        backdrop: getComputedStyle(r).backdropFilter,
        smallBtns: btns,
      };
    });
    assert.equal(phoneRosterMetrics.open, true);
    assert.equal(phoneRosterMetrics.backdrop, 'none', 'mobile roster disables backdrop-filter');
    assert.deepEqual(phoneRosterMetrics.smallBtns, [], `mobile roster buttons >= 44x44 (bad: ${JSON.stringify(phoneRosterMetrics.smallBtns)})`);
    await page.click('[data-action="war-toggle-roster"]');
    assert.equal(await page.evaluate(() => window.__war2d.getState().rosterOpen), false);

    const shotMobile = join(EVIDENCE_DIR, 'mobile-landscape-war2d.png');
    await page.screenshot({ path: shotMobile });
    assert.ok(statSync(shotMobile).size > 10000);

    // Final Zero-WebGL, Zero-3D, Zero-PageError assertions
    assert.equal(await page.evaluate(() => window.__webglCalls), 0, 'zero WebGL calls');
    assert.deepEqual(forbiddenReqs, [], `forbidden 3D/classic requests: ${forbiddenReqs.join(', ')}`);
    assert.deepEqual(badHttp, [], `bad HTTP responses: ${badHttp.join(', ')}`);
    assert.deepEqual(pageErrors, [], `page errors: ${pageErrors.join(' | ')}`);
  } finally {
    await browser?.close().catch(() => {});
    server.kill();
  }
});

// Comprehensive verification for #17 [T-017] Pure-2D 16x10 Skirmish & Side-View Duel Views:
// - Recursive zero-3D / zero-WebGL static closure across tactical2d.js, duel2d.js, shell.js, war2d.js
// - Tri-lingual reboot_tactical2d.json parity (zh-Hans, en, ja) with zero CJK in English
// - Real Headless Chromium E2E with WebGL disabled covering:
//   * 16x10 2D skirmish: pre-battle formation selection, standing orders, mid-battle formation switch,
//     tactics modal with probability preview + cast, off-field bond aid banner, pause/speed/auto & settle
//   * Side-view 2D duel: >150 effective WAR overflow display, weapon matchup, 6 commands with live % preview,
//     animated clash, lethal KO with unique artifact loot settlement
//   * Mobile landscape (800x450, 16:9, body.phone) responsive layout, backdrop-filter: none, >= 44x44 targets
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import { readModules } from '../tools/static_check.mjs';
import * as bakeTool from '../tools/bake_reboot_flat.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const GAME_DIR = resolve(HERE, '..');
const ROOT_DIR = resolve(GAME_DIR, '..');
const SRC_DIR = join(GAME_DIR, 'src');
const EVIDENCE_DIR = join(ROOT_DIR, '.dev', 'feature-reboot', 'evidence', 't017');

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

test('zero-3D static closure & recursive audit across tactical2d.js, duel2d.js, shell.js, war2d.js', () => {
  const modules = readModules(SRC_DIR);
  for (const entry of ['reboot/shell.js', 'reboot/war2d.js', 'reboot/tactical2d.js', 'reboot/duel2d.js']) {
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

test('reboot_tactical2d locale tables maintain exact tri-lingual parity and zero CJK in English', () => {
  const varsOf = (s) => [...new Set([...String(s).matchAll(/\{(\w+)\}/g)].map((m) => m[1]))].sort();
  const readLocale = (loc) => {
    const raw = readFileSync(join(GAME_DIR, 'locales', loc, 'reboot_tactical2d.json'), 'utf8');
    const parsed = JSON.parse(raw);
    assert.equal(raw, `${JSON.stringify(parsed, null, 1)}\n`, `${loc}/reboot_tactical2d.json must use 1-space layout`);
    return parsed;
  };
  const zh = readLocale('zh-Hans');
  const en = readLocale('en');
  const ja = readLocale('ja');

  const keys = Object.keys(zh).sort();
  assert.deepEqual(Object.keys(en).sort(), keys, 'en key parity');
  assert.deepEqual(Object.keys(ja).sort(), keys, 'ja key parity');

  for (const k of keys) {
    assert.ok(k.startsWith('reboot_tactical2d.'), `invalid namespace: ${k}`);
    assert.doesNotMatch(en[k], /[\u3000-\u303f\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uff00-\uffef]/, `English has CJK: ${k}`);
    assert.deepEqual(varsOf(en[k]), varsOf(zh[k]), `en placeholders for ${k}`);
    assert.deepEqual(varsOf(ja[k]), varsOf(zh[k]), `ja placeholders for ${k}`);
  }
});

test('real Chromium E2E (#17): Pure-2D 16x10 Skirmish + Side-View Duel (>150 overflow & loot) + Mobile Landscape', async () => {
  const pwFound = bakeTool.resolvePlaywright();
  if (!pwFound) {
    console.log('skip-test: playwright not found locally');
    return;
  }
  const execPath = bakeTool.resolveChromiumExecutable();
  const hasSpriteAssets = existsSync(join(GAME_DIR, 'assets', 'ai', 'sprites', 'troops', 'attacker-soldier.png'));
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
        if (hasSpriteAssets || !txt.includes('404')) pageErrors.push(`console: ${txt} (${locUrl})`);
      }
    });
    page.on('request', (req) => {
      const url = req.url();
      if (/\/vendor\/three\/|\/src\/(?:warview|warplate|warmap2d|warseason|seasons|diorama|skyfx2d|pixel|post|strategy|strategyflat|strategyshell|sandtable|tacticalview|duelview)\.js\b/.test(url)) {
        forbiddenReqs.push(url);
      }
    });
    page.on('response', (res) => {
      if (res.status() >= 400) {
        const url = res.url();
        if (/favicon\.ico$/.test(url)) return;
        if (!hasSpriteAssets && /\/assets\//.test(url)) return;
        badHttp.push(`${res.status()} ${url}`);
      }
    });

    await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('button[data-action="new-game"]');
    await page.click('button[data-action="new-game"]');
    await page.waitForSelector('[data-faction-key="dong_zhuo"]');
    await page.click('[data-faction-key="dong_zhuo"]');
    await page.click('button[data-action="start-campaign"]');
    await page.waitForSelector('[data-city-drawer="true"]');

    // Launch Sortie against Chenliu (yan_zhou) with Dong Zhuo + Lv Bu + Li Ru
    await page.click('[data-cmd="sortie"]');
    await page.waitForSelector('[data-modal-id="sortie"]');
    const yanZhouId = await page.evaluate(() => String(window.__game.g.cities.find((c) => c.key === 'yan_zhou').id));
    await page.selectOption('[data-sortie-target="true"]', yanZhouId);
    await page.click('[data-action="launch-war2d"]');
    await page.waitForSelector('[data-war2d="true"]');

    // Stage Dong Zhuo (att) next to non-commander defender with Li Ru within 2 tiles for bond aid
    const tacTargetInfo = await page.evaluate(() => {
      const f = window.__war2d.getField();
      const dz = f.units.find((u) => !u.gone && u.officerKey === 'dong_zhuo');
      const lr = f.units.find((u) => !u.gone && u.officerKey === 'li_ru');
      const foes = f.units.filter((u) => !u.gone && u.side === 'def').sort((a, b) => (a.commander ? 1 : 0) - (b.commander ? 1 : 0));
      const foe = foes[0];
      const occupied = new Set(f.units.filter((u) => !u.gone).map((u) => `${u.x},${u.y}`));
      const dirs = [[-1, 0], [1, 0], [0, -1], [0, 1]];
      const adj = dirs.map(([dx, dy]) => [foe.x + dx, foe.y + dy])
        .find(([x, y]) => x >= 0 && x < 32 && y >= 0 && y < 19 && !occupied.has(`${x},${y}`));
      if (dz && adj) {
        occupied.delete(`${dz.x},${dz.y}`);
        dz.x = adj[0];
        dz.y = adj[1];
        occupied.add(`${dz.x},${dz.y}`);
      }
      if (lr && dz) {
        const bondSlot = dirs.map(([dx, dy]) => [dz.x + dx, dz.y + dy])
          .find(([x, y]) => x >= 0 && x < 32 && y >= 0 && y < 19 && !occupied.has(`${x},${y}`));
        if (bondSlot) {
          lr.x = bondSlot[0];
          lr.y = bondSlot[1];
        }
      }
      f.pool.att = 25;
      window.__war2d.selectUnit(dz.id);
      return { dzId: dz.id, foeId: foe.id };
    });
    assert.ok(tacTargetInfo.dzId && tacTargetInfo.foeId);

    // 1. Open Pure-2D 16x10 Skirmish
    await page.click('[data-war-cmd="attack"]');
    await page.waitForSelector('[data-modal-id="war-engage"]');
    await page.click('[data-action="war-engage-skirmish"]');
    await page.waitForSelector('[data-tactical2d="true"]');
    await page.waitForFunction(() => document.querySelectorAll('canvas[data-tactical2d-canvas="true"]').length === 1);
    await page.waitForTimeout(220);
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));

    const tacInit = await page.evaluate(() => {
      const cv = document.querySelector('canvas[data-tactical2d-canvas="true"]');
      const ctx = cv.getContext('2d');
      const d = ctx.getImageData(Math.floor(cv.width * 0.4), Math.floor(cv.height * 0.4), 60, 40).data;
      let nonZero = 0;
      for (let i = 0; i < d.length; i += 4) if (d[i] + d[i + 1] + d[i + 2] > 24) nonZero++;
      return { nonZero, state: window.__tactical2d.getState() };
    });
    assert.ok(tacInit.nonZero > 350, 'tactical2d renders non-blank 16x10 battlefield');
    assert.ok(tacInit.state.boardCellPx >= 50, `desktop 16x10 board cell >= 50px (got ${tacInit.state.boardCellPx})`);
    assert.equal(tacInit.state.phase, 'setup');

    // Pre-battle formation select -> Start clash
    await page.click('[data-tac-formation="wild_geese"]');
    assert.equal(await page.evaluate(() => window.__tactical2d.getState().formation), 'wild_geese');
    await page.click('[data-tac-cmd="start"]');
    assert.equal(await page.evaluate(() => window.__tactical2d.getState().phase), 'running');

    // Pause -> Speed -> Standing orders -> Mid-battle formation switch -> Bond Aid -> Tactics modal
    await page.click('[data-tac-cmd="pause"]');
    assert.equal(await page.evaluate(() => window.__tactical2d.getState().paused), true);
    await page.click('[data-tac-cmd="speed"]');
    assert.equal(await page.evaluate(() => window.__tactical2d.getState().speed), 2);

    await page.click('[data-tac-scope="inf"]');
    await page.click('[data-tac-order="wait"]');
    assert.equal(await page.evaluate(() => window.__tactical2d.getTactical().side.a.orders.inf), 'wait');
    await page.click('[data-tac-order="advance"]');

    await page.click('[data-tac-cmd="switch-formation"]');
    await page.waitForSelector('[data-modal-id="tac-switch-formation"]');
    await page.click('[data-switch-formation="wedge"]');
    await page.waitForFunction(() => document.querySelectorAll('[data-modal-id="tac-switch-formation"]').length === 0);
    assert.equal(await page.evaluate(() => window.__tactical2d.getState().formation), 'wedge');
    assert.equal(await page.evaluate(() => window.__tactical2d.getState().formationSwitchesUsed), 1);

    await page.click('[data-tac-cmd="bond-support"]');
    await page.waitForSelector('[data-tac-bond-banner="true"]:not([hidden])');
    const bannerTxt = await page.textContent('[data-tac-bond-banner="true"]');
    assert.ok(bannerTxt.length > 0 && bannerTxt.includes('TP'), `bond banner shown: ${bannerTxt}`);

    // Wait past reorganizing (1 round) or open tactics to inspect live probability badges
    await page.click('[data-tac-cmd="pause"]');
    await page.waitForFunction(() => (window.__tactical2d?.getTactical()?.side?.a?.reorganizing ?? 1) === 0, null, { timeout: 6000 });
    await page.click('[data-tac-cmd="pause"]');

    await page.click('[data-tac-cmd="tactics"]');
    await page.waitForSelector('[data-modal-id="tac-tactics"]');
    const tacModalCheck = await page.evaluate(() => {
      const probs = [...document.querySelectorAll('[data-tactic-prob]')].map((el) => el.textContent.trim());
      const castBtn = document.querySelector('[data-cast-tactic]:not([disabled])');
      return {
        probCount: probs.length,
        hasPct: probs.some((p) => p.includes('%')),
        firstCastId: castBtn?.getAttribute('data-cast-tactic') ?? null,
      };
    });
    assert.ok(tacModalCheck.probCount >= 4 && tacModalCheck.hasPct, 'tactics modal displays live probability %');
    if (tacModalCheck.firstCastId) {
      await page.click(`[data-cast-tactic="${tacModalCheck.firstCastId}"]`);
    } else {
      await page.keyboard.press('Escape');
    }

    // Resume briefly for combat action frames & capture desktop tactical screenshot
    await page.click('[data-tac-cmd="pause"]');
    await page.waitForTimeout(350);
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    const shotTacDesktop = join(EVIDENCE_DIR, 'desktop-tactical2d.png');
    await page.screenshot({ path: shotTacDesktop });
    assert.ok(statSync(shotTacDesktop).size > 15000);

    // Finish skirmish via Auto & settle back to war2d
    await page.click('[data-tac-cmd="auto"]');
    await page.waitForSelector('[data-action="tac-return-war"]', { timeout: 15000 });
    await page.click('[data-action="tac-return-war"]');
    await page.waitForSelector('[data-war2d="true"]');

    // 2. Pure-2D Side-View Duel (>150 effective WAR overflow & unique artifact looting)
    await page.evaluate(() => {
      const g = window.__game.g;
      const f = window.__war2d.getField();
      g.options = { ...(g.options ?? {}), noWarDeath: false, noBattleDeath: false };
      const lb = g.officers.find((o) => o.key === 'lv_bu');
      const dz = f.units.find((u) => !u.gone && u.side === 'att');
      // Ensure Lv Bu (>150 effWar with Sky Piercer & Red Hare) leads attacker unit in duel
      if (lb && dz) {
        dz.officerId = lb.id;
        dz.officerKey = 'lv_bu';
        lb.hp = 100;
        dz.hp = 100;
      }
      const foe = f.units.find((u) => !u.gone && u.side === 'def' && u.officerKey === 'cao_cao')
        ?? f.units.find((u) => !u.gone && u.side === 'def');
      const foeOff = g.officers.find((o) => o.id === foe.officerId);
      if (foeOff) {
        foeOff.hp = 52;
        foe.hp = 52;
      }
      const dirs = [[-1, 0], [1, 0], [0, -1], [0, 1]];
      const occ = new Set(f.units.filter((u) => !u.gone).map((u) => `${u.x},${u.y}`));
      const slot = dirs.map(([dx, dy]) => [foe.x + dx, foe.y + dy])
        .find(([x, y]) => x >= 0 && x < 32 && y >= 0 && y < 19 && !occ.has(`${x},${y}`));
      if (slot && dz) {
        dz.x = slot[0];
        dz.y = slot[1];
      }
      f.pool.att = 20;
      window.__war2d.selectUnit(dz.id);
    });

    await page.click('[data-war-cmd="attack"]');
    await page.waitForSelector('[data-modal-id="war-engage"]');
    await page.click('[data-action="war-challenge-duel"]');
    await page.waitForSelector('[data-duel2d="true"]');
    await page.waitForFunction(() => document.querySelectorAll('canvas[data-duel2d-canvas="true"]').length === 1);
    await page.waitForTimeout(260);
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));

    const duelInit = await page.evaluate(() => {
      const ov = document.querySelector('[data-duel-overflow="a"]');
      const cmdBtns = [...document.querySelectorAll('[data-duel-commands] button')];
      const probs = cmdBtns.map((b) => Number(b.getAttribute('data-duel-cmd-p') || 0));
      return {
        over150: ov?.getAttribute('data-duel-over150'),
        warA: Number(document.querySelector('[data-duel-war-a]')?.getAttribute('data-duel-war-a') ?? 0),
        cmdCount: cmdBtns.length,
        probs,
      };
    });
    assert.ok(duelInit.warA > 150, `Lv Bu effective WAR > 150 shown (got ${duelInit.warA})`);
    assert.equal(duelInit.over150, 'true', 'gold >150 artifact overflow pill rendered');
    assert.equal(duelInit.cmdCount, 6, 'all 6 core duel commands rendered');
    assert.ok(duelInit.probs.every((p) => p >= 1 && p <= 100), `all 6 commands display numeric % preview (${JSON.stringify(duelInit.probs)})`);

    // Execute manual Attack blow (or wait if AI moved first) & capture desktop side-view duel screenshot
    await page.waitForFunction(() => Boolean(window.__duel2d?.getState()?.over) || document.querySelector('[data-duel-action="attack"]:not([disabled])'));
    if (!(await page.evaluate(() => Boolean(window.__duel2d.getState().over)))) {
      await page.click('[data-duel-action="attack"]');
      await page.waitForTimeout(160);
      await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    }
    const shotDuelDesktop = join(EVIDENCE_DIR, 'desktop-duel2d.png');
    await page.screenshot({ path: shotDuelDesktop });
    assert.ok(statSync(shotDuelDesktop).size > 15000);

    // Finish duel cleanly via Auto -> check looted artifacts -> return
    if (!(await page.evaluate(() => Boolean(window.__duel2d.getState().over)))) {
      await page.click('[data-duel-cmd="auto"]');
    }
    await page.waitForSelector('[data-modal-id="duel-settlement"]', { timeout: 10000 });
    const lootCount = await page.evaluate(() => Number(document.querySelector('[data-duel-loot-count]')?.getAttribute('data-duel-loot-count') ?? 0));
    assert.ok(lootCount >= 1, `slain enemy dropped unique artifacts (count=${lootCount})`);
    await page.click('[data-action="duel-return"]');
    await page.waitForSelector('[data-war2d="true"]');

    // 3. Mandatory Mobile Landscape (800x450, 16:9, body.phone) for BOTH tactical2d & duel2d
    // Start Cao Cao's Hu Lao Guan Pass battle on desktop viewport first, then switch to mobile 800x450
    await page.evaluate(() => window.__rebootShell.openTitle());
    await page.waitForSelector('button[data-action="new-game"]');
    await page.click('button[data-action="new-game"]');
    await page.waitForSelector('[data-faction-key="cao_cao"]');
    await page.click('[data-faction-key="cao_cao"]');
    await page.click('button[data-action="start-campaign"]');
    await page.waitForSelector('[data-city-drawer="true"]');
    await page.click('[data-cmd="sortie"]');
    await page.waitForSelector('[data-modal-id="sortie"]');
    const huLaoId = await page.evaluate(() => String(window.__game.g.cities.find((c) => c.key === 'hu_lao_guan').id));
    await page.selectOption('[data-sortie-target="true"]', huLaoId);
    await page.click('[data-action="launch-war2d"]');
    await page.waitForSelector('[data-war2d="true"]');

    await page.setViewportSize({ width: 800, height: 450 });
    await page.evaluate(() => {
      document.body.classList.add('phone');
      document.body.style.setProperty('--hit', '44px');
      window.dispatchEvent(new Event('resize'));
    });

    // Place Cao Cao next to first defender for mobile tactical2d + duel2d screenshots
    await page.evaluate(() => {
      const f = window.__war2d.getField();
      const cc = f.units.find((u) => !u.gone && u.side === 'att');
      const foe = f.units.find((u) => !u.gone && u.side === 'def');
      const occ = new Set(f.units.filter((u) => !u.gone).map((u) => `${u.x},${u.y}`));
      const slot = [[-1, 0], [1, 0], [0, -1], [0, 1]].map(([dx, dy]) => [foe.x + dx, foe.y + dy])
        .find(([x, y]) => x >= 0 && x < 32 && y >= 0 && y < 19 && !occ.has(`${x},${y}`));
      if (slot && cc) { cc.x = slot[0]; cc.y = slot[1]; }
      f.pool.att = 30;
      window.__war2d.selectUnit(cc.id);
    });

    await page.click('[data-war-cmd="attack"]');
    await page.waitForSelector('[data-modal-id="war-engage"]');
    await page.click('[data-action="war-engage-skirmish"]');
    await page.waitForSelector('[data-tactical2d="true"]');
    await page.click('[data-tac-cmd="start"]');
    await page.waitForTimeout(220);
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));

    const mobTac = await page.evaluate(() => {
      const top = document.querySelector('[data-tac-topbar="true"]');
      const bot = document.querySelector('[data-tac-bottom="true"]');
      const smallBtns = [...document.querySelectorAll('[data-tac-topbar] button, [data-tac-bottom] button')]
        .filter((b) => b.offsetParent !== null)
        .map((b) => ({ t: b.textContent.trim(), w: Math.round(b.getBoundingClientRect().width), h: Math.round(b.getBoundingClientRect().height) }))
        .filter((b) => b.w < 44 || b.h < 44);
      return {
        topBackdrop: getComputedStyle(top).backdropFilter,
        botBackdrop: getComputedStyle(bot).backdropFilter,
        scrollWidth: document.documentElement.scrollWidth,
        smallBtns,
      };
    });
    assert.equal(mobTac.topBackdrop, 'none', 'mobile tactical2d disables topbar backdrop-filter');
    assert.equal(mobTac.botBackdrop, 'none', 'mobile tactical2d disables bottom backdrop-filter');
    assert.ok(mobTac.scrollWidth <= 800, `mobile tactical2d fits 800px (got ${mobTac.scrollWidth})`);
    assert.deepEqual(mobTac.smallBtns, [], `mobile tactical2d buttons >= 44x44 (bad: ${JSON.stringify(mobTac.smallBtns)})`);

    const shotTacMobile = join(EVIDENCE_DIR, 'mobile-tactical2d.png');
    await page.screenshot({ path: shotTacMobile });
    assert.ok(statSync(shotTacMobile).size > 10000);

    await page.click('[data-tac-cmd="auto"]');
    await page.waitForSelector('[data-action="tac-return-war"]', { timeout: 15000 });
    await page.click('[data-action="tac-return-war"]');
    await page.waitForSelector('[data-war2d="true"]');

    // Mobile duel check
    await page.evaluate(() => {
      const f = window.__war2d.getField();
      const att = f.units.find((u) => !u.gone && u.side === 'att');
      const foe = f.units.find((u) => !u.gone && u.side === 'def');
      const occ = new Set(f.units.filter((u) => !u.gone).map((u) => `${u.x},${u.y}`));
      const slot = [[-1, 0], [1, 0], [0, -1], [0, 1]].map(([dx, dy]) => [foe.x + dx, foe.y + dy])
        .find(([x, y]) => x >= 0 && x < 32 && y >= 0 && y < 19 && !occ.has(`${x},${y}`));
      if (slot && att) { att.x = slot[0]; att.y = slot[1]; }
      f.pool.att = 20;
      window.__war2d.selectUnit(att.id);
    });
    await page.click('[data-war-cmd="attack"]');
    await page.waitForSelector('[data-modal-id="war-engage"]');
    await page.click('[data-action="war-challenge-duel"]');
    await page.waitForSelector('[data-duel2d="true"]');
    await page.waitForTimeout(220);
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));

    const mobDuel = await page.evaluate(() => {
      const top = document.querySelector('[data-duel-topbar="true"]');
      const bot = document.querySelector('[data-duel-bottom="true"]');
      const smallBtns = [...document.querySelectorAll('[data-duel-topbar] button, [data-duel-bottom] button')]
        .filter((b) => b.offsetParent !== null)
        .map((b) => ({ t: b.textContent.trim(), w: Math.round(b.getBoundingClientRect().width), h: Math.round(b.getBoundingClientRect().height) }))
        .filter((b) => b.w < 44 || b.h < 44);
      return {
        topBackdrop: getComputedStyle(top).backdropFilter,
        botBackdrop: getComputedStyle(bot).backdropFilter,
        scrollWidth: document.documentElement.scrollWidth,
        smallBtns,
      };
    });
    assert.equal(mobDuel.topBackdrop, 'none', 'mobile duel2d disables topbar backdrop-filter');
    assert.equal(mobDuel.botBackdrop, 'none', 'mobile duel2d disables bottom backdrop-filter');
    assert.ok(mobDuel.scrollWidth <= 800, `mobile duel2d fits 800px (got ${mobDuel.scrollWidth})`);
    assert.deepEqual(mobDuel.smallBtns, [], `mobile duel2d buttons >= 44x44 (bad: ${JSON.stringify(mobDuel.smallBtns)})`);

    const shotDuelMobile = join(EVIDENCE_DIR, 'mobile-duel2d.png');
    await page.screenshot({ path: shotDuelMobile });
    assert.ok(statSync(shotDuelMobile).size > 10000);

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

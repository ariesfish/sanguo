// End-to-end integration test & 8-scene 16:9 desktop/mobile evidence archive for #18 [T-018]:
// - Static closure audit (zero three / WebGL / classic 3D across app.js + reboot modules) + save-editor.html audit
// - Default Reboot entry -> New Game (Cao Cao) -> 2D Strategy Overview/Zoom -> Domestic -> Officer >150 (Lv Bu) ->
//   Court -> City Vault & Delegation -> Diplomacy PreviewCheckCard -> End Month Monthly Report ->
//   Attack Enemy Pass Hu Lao Guan -> 2D Field -> 2D Skirmish -> 2D Duel -> Artifact Loot -> Pass Capture -> Post-Battle Promotion ->
//   Save Slot & Quick Save -> Cross-Ruleset Isolation -> save-editor.html Reboot Read-Only Guard ->
//   Mobile Landscape 16:9 (800x450, body.phone) Resume & Full 8-Scene Verification, all with zero WebGL / ZERO THREE.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import { readModules } from '../tools/static_check.mjs';
import { lintFile } from '../tools/i18n_lint.mjs';
import * as bakeTool from '../tools/bake_reboot_flat.mjs';
import {
  SLOTS,
  inspectRebootSave,
  inspectClassicImport,
  saveSlot,
  loadSlot,
  createMemoryStorage,
} from '../src/core/reboot/save.js';
import { checkRecord } from '../src/core/saveedit.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const GAME_DIR = resolve(HERE, '..');
const ROOT_DIR = resolve(GAME_DIR, '..');
const SRC_DIR = join(GAME_DIR, 'src');
const EVIDENCE_DIR = join(ROOT_DIR, '.dev', 'feature-reboot', 'evidence', 't018');
const DESK_DIR = join(EVIDENCE_DIR, 'desktop');
const MOB_DIR = join(EVIDENCE_DIR, 'mobile');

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

test('zero-3D static closure & save-editor.html Reboot read-only guard audit', () => {
  const modules = readModules(SRC_DIR);
  const entries = [
    'app.js',
    'reboot/shell.js',
    'reboot/strategy2d.js',
    'reboot/ui/strategy_ui.js',
    'reboot/war2d.js',
    'reboot/tactical2d.js',
    'reboot/duel2d.js',
  ];
  for (const entry of entries) {
    const { visited, bare } = staticClosure(modules, entry);
    for (const b of bare) {
      assert.ok(!b.startsWith('three'), `${entry} statically reaches "${b}"`);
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

  const editorPath = join(GAME_DIR, 'save-editor.html');
  assert.deepEqual(lintFile(editorPath), [], 'save-editor.html must introduce zero CJK strings outside locales');
  const editorSrc = readFileSync(editorPath, 'utf8');
  assert.match(editorSrc, /data-reboot-readonly/, 'save-editor.html renders read-only guard container');
  assert.match(editorSrc, /data-reboot-import-guard/, 'save-editor.html renders Reboot import block modal');

  // Cross-ruleset isolation unit sanity
  const mem = createMemoryStorage();
  const classicSample = { version: 2, year: 189, month: 0, player: 0, cities: [], factions: [], officers: [] };
  const rebootSample = {
    ruleset: 'reboot',
    schemaVersion: 1,
    year: 189,
    month: 1,
    player: 2,
    cities: [{ id: 0 }],
    factions: [{ id: 2, key: 'cao_cao' }],
    officers: [{ id: 0 }],
  };
  mem.setItem('haou-reboot-save:2', JSON.stringify(classicSample));
  assert.equal(inspectRebootSave(classicSample).code, 'wrong_ruleset_classic');
  assert.equal(loadSlot(2, mem), null);
  assert.equal(saveSlot(classicSample, 3, mem), false);
  assert.equal(saveSlot(rebootSample, 1, mem), true);
  assert.equal(inspectClassicImport(rebootSample).code, 'wrong_ruleset_reboot');
  assert.ok(SLOTS >= 8 && checkRecord(rebootSample));
});

test('real Chromium E2E (#18): full Reboot chain + save-editor read-only guard + 8-scene 16:9 desktop & mobile archive', async () => {
  const pwFound = bakeTool.resolvePlaywright();
  if (!pwFound) {
    console.log('skip-test: playwright not found locally');
    return;
  }
  const execPath = bakeTool.resolveChromiumExecutable();
  const hasSpriteAssets = existsSync(join(GAME_DIR, 'assets', 'ai', 'sprites', 'troops', 'attacker-soldier.png'));
  mkdirSync(DESK_DIR, { recursive: true });
  mkdirSync(MOB_DIR, { recursive: true });

  const port = await new Promise((res, rej) => {
    const s = createServer().once('error', rej).listen(0, '127.0.0.1', () => {
      const { port: p } = s.address();
      s.close(() => res(p));
    });
  });
  const baseUrl = `http://127.0.0.1:${port}/game/?mute`;
  const editorUrl = `http://127.0.0.1:${port}/game/save-editor.html?mute`;
  const server = spawn(process.env.PYTHON || 'python3', ['game/tools/serve.py', String(port)], {
    cwd: ROOT_DIR,
    stdio: 'ignore',
  });

  const shoot = async (page, filePath) => {
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    await page.screenshot({ path: filePath });
    assert.ok(statSync(filePath).size > 10000, `screenshot written (${filePath})`);
  };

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
    let guard3dRequests = true;

    page.on('pageerror', (err) => pageErrors.push(err.message));
    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        const locUrl = msg.location()?.url ?? '';
        const txt = msg.text();
        if (/favicon\.ico/.test(locUrl)) return;
        if (!guard3dRequests && txt.includes('404')) return;
        if (hasSpriteAssets || !txt.includes('404')) pageErrors.push(`console: ${txt} (${locUrl})`);
      }
    });
    page.on('request', (req) => {
      if (!guard3dRequests) return;
      const u = req.url();
      if (/\/vendor\/three\/|height\.bin|sandtable\/flat\/|\/src\/(?:warview|warplate|warmap2d|warseason|seasons|diorama|skyfx2d|pixel|post|strategy|strategyflat|strategyshell|sandtable|tacticalview|duelview)\.js\b/.test(u)) {
        forbiddenReqs.push(u);
      }
    });
    page.on('response', (res) => {
      if (res.status() >= 400) {
        const u = res.url();
        if (/favicon\.ico$/.test(u)) return;
        if (!guard3dRequests && /\/assets\/ai\/classic\/pack\.json$/.test(u)) return;
        if (!hasSpriteAssets && /\/assets\//.test(u)) return;
        badHttp.push(`${res.status()} ${u}`);
      }
    });

    // =========================================================================
    // A. Default Reboot Entry -> Cao Cao Campaign -> Desktop 16:9 (1280x720)
    // =========================================================================
    await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('[data-reboot-screen="title"] button[data-action="new-game"]');
    assert.equal(await page.evaluate(() => document.body.dataset.ruleset), 'reboot', 'default entry boots Reboot ruleset');

    await page.click('button[data-action="new-game"]');
    await page.waitForSelector('[data-faction-key="cao_cao"]');
    await page.click('[data-faction-key="cao_cao"]');
    await page.click('button[data-action="start-campaign"]');
    await page.waitForSelector('[data-city-drawer="true"][data-city-key="yan_zhou"]');
    await page.waitForFunction(() => {
      const cv = document.querySelector('.s2d-canvas');
      return cv && cv.width >= 1200 && cv.height >= 700;
    });
    await page.waitForTimeout(180);

    // Scene 1: Desktop Strategy Overview & Zoomed City Labels
    await shoot(page, join(DESK_DIR, '01-strategy-overview.png'));
    await page.click('.rb-map-controls button[data-action="zoom-in"]');
    await page.click('.rb-map-controls button[data-action="zoom-in"]');
    await shoot(page, join(DESK_DIR, '01b-strategy-zoom.png'));
    await page.click('.rb-map-controls button[data-action="reset-view"]');

    // Domestic Development in Yan Zhou (1 DP -> Commerce)
    const commBefore = await page.evaluate(() => window.__game.g.cities.find((c) => c.key === 'yan_zhou').commerce);
    await page.click('[data-cmd="develop"]');
    await page.waitForSelector('[data-action="confirm-develop"]');
    await page.click('[data-action="confirm-develop"]');
    await page.waitForFunction((prev) => window.__game.g.cities.find((c) => c.key === 'yan_zhou').commerce > prev, commBefore);

    // Scene 5: Roster -> All -> Lv Bu (>150 Artifact Overflow)
    await page.click('button[data-nav-modal="roster"]');
    await page.waitForSelector('[data-roster-scope="all"]');
    await page.click('[data-roster-scope="all"]');
    await page.waitForSelector('[data-officer-row][data-officer-key="lv_bu"]');
    await page.click('[data-officer-row][data-officer-key="lv_bu"]');
    await page.waitForSelector('[data-officer-modal][data-officer-key="lv_bu"]');
    const overCheck = await page.evaluate(() => {
      const war = document.querySelector('[data-stat-key="war"]');
      return {
        over150: war?.getAttribute('data-over-150'),
        formula: war?.querySelector('[data-stat-formula]')?.textContent,
      };
    });
    assert.equal(overCheck.over150, 'true', 'Lu Bu exhibits >150 artifact overflow rail');
    assert.equal(overCheck.formula, '148(+26)=174');
    await page.waitForFunction(() => {
      const img = document.querySelector('[data-officer-modal] .rb-avatar.is-portrait img');
      return !img || (img.complete && img.naturalWidth > 0);
    });
    await shoot(page, join(DESK_DIR, '05-officer-over150.png'));
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');

    // Scene 6: Imperial Court 10-Rank -> Swap Office & Overflow Return Check
    await page.click('button[data-nav-modal="court"]');
    await page.waitForSelector('[data-office-rank="9"]');
    const swapIds = await page.evaluate(() => {
      const g = window.__game.g;
      return {
        ren: String(g.officers.find((o) => o.key === 'cao_ren').id),
        dun: String(g.officers.find((o) => o.key === 'xiahou_dun').id),
      };
    });
    await page.selectOption('[data-court-swap-a="true"]', swapIds.ren);
    await page.selectOption('[data-court-swap-b="true"]', swapIds.dun);
    await page.click('[data-action="swap-office"]');
    const afterSwap = await page.evaluate(() => ({
      renRank: window.__game.g.officers.find((o) => o.key === 'cao_ren').officeRank,
      dunRank: window.__game.g.officers.find((o) => o.key === 'xiahou_dun').officeRank,
    }));
    assert.equal(afterSwap.renRank, 0);
    assert.equal(afterSwap.dunRank, 1, 'Court promoted Xiahou Dun to Rank 1 via Swap');
    await shoot(page, join(DESK_DIR, '06-court.png'));
    await page.keyboard.press('Escape');

    // Scene 7: City Vault (grant art_qinggang_sword) + Delegation (enable + prosperity + lock)
    await page.click('[data-cmd="vault"]');
    await page.waitForSelector('[data-vault-diff="true"]');
    await shoot(page, join(DESK_DIR, '07b-vault.png'));
    await page.click('[data-action="vault-grant"]');
    assert.equal(await page.evaluate(() => document.querySelectorAll('[data-vault-item]').length), 0, 'art_qinggang_sword granted from Yan Zhou vault');
    await page.keyboard.press('Escape');

    await page.click('[data-cmd="delegation"]');
    await page.waitForSelector('[data-reserve-floor="true"]');
    await page.click('[data-action="toggle-delegation"]');
    await page.click('[data-deleg-policy="prosperity"]');
    await page.click('[data-deleg-lock="commerce"]');
    await shoot(page, join(DESK_DIR, '07-delegation.png'));
    await page.keyboard.press('Escape');

    // Diplomacy PreviewCheckCard -> Spend 1 Book in 189 M1 (target Liu Bei so Dong Zhuo stays hostile for Hu Lao Guan)
    await page.click('[data-nav-modal="diplomacy"]');
    await page.waitForSelector('[data-preview-check-card="true"]');
    const liuBeiId = await page.evaluate(() => {
      const lb = window.__game.g.factions.find((f) => f.key === 'liu_bei');
      return lb ? String(lb.id) : null;
    });
    if (liuBeiId) await page.selectOption('[data-diplo-target-faction="true"]', liuBeiId);
    const diploP = await page.evaluate(() => parseInt(document.querySelector('[data-preview-prob="true"]')?.textContent ?? '0', 10));
    assert.ok(diploP >= 10 && diploP <= 90, `Diplomacy preview p% in [10,90] (got ${diploP})`);
    await page.click('[data-action="preview-confirm"]');
    await page.keyboard.press('Escape');

    // =========================================================================
    // B. Sortie Hu Lao Guan Pass (M1, Book 2) -> war2d -> tactical2d -> duel2d -> Loot & Capture -> End Month & Promotion
    // =========================================================================
    await page.click('[data-cmd="sortie"]');
    await page.waitForSelector('[data-modal-id="sortie"]');
    const huLaoId = await page.evaluate(() => String(window.__game.g.cities.find((c) => c.key === 'hu_lao_guan').id));
    await page.selectOption('[data-sortie-target="true"]', huLaoId);
    await page.click('[data-action="launch-war2d"]');
    await page.waitForSelector('[data-war2d="true"][data-war-is-pass="true"]');
    await page.waitForTimeout(200);

    const passMetrics = await page.evaluate(() => ({
      isPass: window.__war2d.getField().isPass,
      corridorWidth: window.__war2d.getField().map.chokepoint?.corridorWidth ?? 0,
    }));
    assert.equal(passMetrics.isPass, true);
    assert.ok(passMetrics.corridorWidth >= 2 && passMetrics.corridorWidth <= 4, `Pass chokepoint width=${passMetrics.corridorWidth}`);

    // Scene 2: 2D Pass Chokepoint War Battlefield
    await shoot(page, join(DESK_DIR, '02-war2d-pass.png'));

    // Check Stratagem preview card on battlefield
    await page.click('[data-war-cmd="stratagem"]');
    await page.waitForSelector('[data-modal-id="war-stratagem"] [data-preview-check-card="true"]');
    await page.keyboard.press('Escape');

    // Stage Cao Cao next to non-commander defender (hua_xiong) for 16x10 Skirmish
    await page.evaluate(() => {
      const f = window.__war2d.getField();
      const cc = f.units.find((u) => !u.gone && u.officerKey === 'cao_cao') ?? f.units.find((u) => !u.gone && u.side === 'att');
      const foe = f.units.find((u) => !u.gone && u.side === 'def' && !u.commander)
        ?? f.units.find((u) => !u.gone && u.side === 'def');
      const occ = new Set(f.units.filter((u) => !u.gone).map((u) => `${u.x},${u.y}`));
      const defs = f.units.filter((u) => !u.gone && u.side === 'def');
      const countAdj = (x, y) => defs.filter((u) => Math.abs(u.x - x) + Math.abs(u.y - y) === 1).length;
      const cands = [[-1, 0], [1, 0], [0, -1], [0, 1]]
        .map(([dx, dy]) => [foe.x + dx, foe.y + dy])
        .filter(([x, y]) => x >= 0 && x < 32 && y >= 0 && y < 19 && !occ.has(`${x},${y}`));
      const adj = cands.find(([x, y]) => countAdj(x, y) === 1) ?? cands[0];
      if (adj && cc) { cc.x = adj[0]; cc.y = adj[1]; }
      f.pool.att = 30;
      window.__war2d.selectUnit(cc.id);
    });

    await page.click('[data-war-cmd="attack"]');
    await page.waitForSelector('[data-modal-id="war-engage"]');
    await page.click('[data-action="war-engage-skirmish"]');
    await page.waitForSelector('[data-tactical2d="true"]');
    await page.waitForTimeout(200);

    await page.click('[data-tac-formation="wild_geese"]');
    await page.click('[data-tac-cmd="start"]');
    await page.click('[data-tac-order="wait"]');
    await page.click('[data-tac-order="advance"]');
    await page.click('[data-tac-cmd="tactics"]');
    await page.waitForSelector('[data-modal-id="tac-tactics"]');
    const castBtn = await page.$('[data-cast-tactic]:not([disabled])');
    if (castBtn) await castBtn.click();
    else await page.keyboard.press('Escape');

    // Scene 3: Pure-2D 16x10 Skirmish
    await page.waitForTimeout(220);
    await shoot(page, join(DESK_DIR, '03-tactical2d.png'));
    await page.click('[data-tac-cmd="auto"]');
    await page.waitForSelector('[data-action="tac-return-war"]', { timeout: 15000 });
    await page.click('[data-action="tac-return-war"]');
    await page.waitForSelector('[data-war2d="true"]');

    // Stage Cao Cao vs Lv Bu (def commander with art_sky_piercer + art_red_hare) for Side-View Duel & KO Loot
    const duelPre = await page.evaluate(() => {
      const g = window.__game.g;
      const f = window.__war2d.getField();
      g.options = { ...(g.options ?? {}), noWarDeath: false, noBattleDeath: false };
      const cc = f.units.find((u) => !u.gone && u.officerKey === 'cao_cao') ?? f.units.find((u) => !u.gone && u.side === 'att');
      const lb = f.units.find((u) => !u.gone && u.side === 'def' && u.officerKey === 'lv_bu')
        ?? f.units.find((u) => !u.gone && u.side === 'def');
      const ccOff = g.officers.find((o) => o.id === cc.officerId);
      const lbOff = g.officers.find((o) => o.id === lb.officerId);
      const origWar = ccOff.base.war;
      // Ensure Lv Bu stays commander so lethal KO resolves Pass victory reliably, and give Lv Bu 62 HP so mid-duel shot shows clash
      for (const u of f.units) {
        if (u.side === 'def') u.commander = (u.id === lb.id);
      }
      ccOff.hp = 100;
      cc.hp = 100;
      ccOff.base.war = 166;
      lbOff.hp = 62;
      lb.hp = 62;
      const occ = new Set(f.units.filter((u) => !u.gone).map((u) => `${u.x},${u.y}`));
      const defs = f.units.filter((u) => !u.gone && u.side === 'def');
      const countAdj = (x, y) => defs.filter((u) => Math.abs(u.x - x) + Math.abs(u.y - y) === 1).length;
      const cands = [[-1, 0], [1, 0], [0, -1], [0, 1]]
        .map(([dx, dy]) => [lb.x + dx, lb.y + dy])
        .filter(([x, y]) => x >= 0 && x < 32 && y >= 0 && y < 19 && !occ.has(`${x},${y}`));
      const adj = cands.find(([x, y]) => countAdj(x, y) === 1) ?? cands[0];
      if (adj && cc) { cc.x = adj[0]; cc.y = adj[1]; }
      f.pool.att = 25;
      window.__war2d.selectUnit(cc.id);
      return { origWar, ccOffId: ccOff.id, lbKey: lb.officerKey };
    });

    await page.click('[data-war-cmd="attack"]');
    await page.waitForSelector('[data-modal-id="war-engage"]');
    await page.click('[data-action="war-challenge-duel"]');
    await page.waitForSelector('[data-duel2d="true"]');
    await page.waitForTimeout(220);

    const duelOver150 = await page.evaluate(() => document.querySelector('[data-duel-overflow="d"]')?.getAttribute('data-duel-over150'));
    if (duelPre.lbKey === 'lv_bu') assert.equal(duelOver150, 'true', 'Defender Lv Bu shows >150 artifact overflow');

    await page.waitForFunction(() => Boolean(window.__duel2d?.getState()?.over) || document.querySelector('[data-duel-action="attack"]:not([disabled])'));
    if (!(await page.evaluate(() => Boolean(window.__duel2d.getState().over)))) {
      await page.click('[data-duel-action="attack"]');
      await page.waitForTimeout(160);
    }

    // Scene 4: Pure-2D Side-View Duel
    await shoot(page, join(DESK_DIR, '04-duel2d.png'));

    if (!(await page.evaluate(() => Boolean(window.__duel2d.getState().over)))) {
      await page.click('[data-duel-cmd="auto"]');
    }
    await page.waitForSelector('[data-modal-id="duel-settlement"]', { timeout: 10000 });
    const lootCount = await page.evaluate(() => Number(document.querySelector('[data-duel-loot-count]')?.getAttribute('data-duel-loot-count') ?? 0));
    assert.ok(lootCount >= 1, `Duel KO dropped unique artifacts (count=${lootCount})`);
    await page.click('[data-action="duel-return"]');

    // Restore Cao Cao base.war and settle Pass battle victory
    await page.evaluate(({ origWar, ccOffId }) => {
      const ccOff = window.__game.g.officers.find((o) => o.id === ccOffId);
      if (ccOff) ccOff.base.war = origWar;
    }, duelPre);

    await page.waitForSelector('[data-action="war-return-strategy"]', { timeout: 10000 });
    await page.click('[data-action="war-return-strategy"]');
    await page.waitForSelector('[data-strategy-ui="true"]');

    const postPassVictory = await page.evaluate(() => {
      const g = window.__game.g;
      const pid = g.player ?? g.playerFactionId;
      const hlg = g.cities.find((c) => c.key === 'hu_lao_guan');
      const sp = g.artifacts?.[16] ?? Object.values(g.artifacts ?? {}).find((a) => a.key === 'art_sky_piercer');
      const rh = g.artifacts?.[54] ?? Object.values(g.artifacts ?? {}).find((a) => a.key === 'art_red_hare');
      const ownedByPlayer = (art) => {
        if (!art) return false;
        if (art.holderType === 'officer') return g.officers.find((o) => o.id === art.holderId)?.faction === pid;
        if (art.holderType === 'city') return g.cities.find((c) => c.id === art.holderId)?.faction === pid;
        return false;
      };
      return {
        hlgFaction: hlg?.faction,
        pid,
        lootedToPlayer: ownedByPlayer(sp) || ownedByPlayer(rh),
      };
    });
    assert.equal(postPassVictory.hlgFaction, postPassVictory.pid, 'Hu Lao Guan captured by Cao Cao after commander duel victory');
    assert.equal(postPassVictory.lootedToPlayer, true, 'Looted unique artifact from Lv Bu transferred to Cao Cao faction');

    // Scene 8: End Month -> 189 M2 Monthly Report (Delegation + Tax/Upkeep + Health + Events) & Post-battle Court Promotion
    await page.click('button[data-action="end-month"]');
    await page.waitForSelector('[data-modal-id="monthly-report"]');
    const m2Check = await page.evaluate(() => ({
      month: window.__game.g.month,
      secs: document.querySelectorAll('[data-report-section="true"]').length,
    }));
    assert.equal(m2Check.month, 1, 'End Month advanced to 189 M2');
    assert.equal(m2Check.secs, 4, 'Monthly Report renders 4 structured sections');
    await shoot(page, join(DESK_DIR, '08-monthly-report.png'));
    await page.keyboard.press('Escape');

    // Post-battle Court promotion in M2 (promote Xiahou Yuan via Swap with Xiahou Dun)
    await page.click('button[data-nav-modal="court"]');
    await page.waitForSelector('[data-court-swap-a="true"]');
    const postPromoIds = await page.evaluate(() => {
      const g = window.__game.g;
      return {
        dun: String(g.officers.find((o) => o.key === 'xiahou_dun').id),
        yuan: String(g.officers.find((o) => o.key === 'xiahou_yuan').id),
      };
    });
    await page.selectOption('[data-court-swap-a="true"]', postPromoIds.dun);
    await page.selectOption('[data-court-swap-b="true"]', postPromoIds.yuan);
    await page.click('[data-action="swap-office"]');
    assert.equal(await page.evaluate(() => window.__game.g.officers.find((o) => o.key === 'xiahou_yuan').officeRank), 1, 'Post-battle M2 promotion succeeded');
    await page.keyboard.press('Escape');

    // =========================================================================
    // C. Save Slot 1 & Quick Save -> Cross-Ruleset Isolation -> save-editor.html Guard
    // =========================================================================
    await page.click('[data-nav-modal="system"]');
    await page.waitForSelector('[data-save-slot="1"]');
    await page.click('[data-save-slot="1"]');
    await page.locator('[data-modal-id="system-save"] button', { hasText: '快速存档' }).click();
    await page.keyboard.press('Escape');

    const saveStorage = await page.evaluate(() => {
      const s1 = localStorage.getItem('haou-reboot-save:1');
      const sq = localStorage.getItem('haou-reboot-save:quick');
      const parsed = s1 ? JSON.parse(s1) : null;
      return {
        hasS1: Boolean(s1),
        hasQuick: Boolean(sq),
        ruleset: parsed?.ruleset,
        classicLeak: localStorage.getItem('haou-hd2d-save:1'),
        raw: s1,
      };
    });
    assert.equal(saveStorage.hasS1, true);
    assert.equal(saveStorage.hasQuick, true);
    assert.equal(saveStorage.ruleset, 'reboot');
    assert.equal(saveStorage.classicLeak, null, 'Reboot save does not pollute Classic storage');

    // Navigate to save-editor.html -> assert Reboot read-only banner + disabled write/revert + JSON import guard
    guard3dRequests = false;
    await page.goto(editorUrl, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('[data-reboot-readonly="true"]', { timeout: 15000 });
    const editorCheck = await page.evaluate(() => ({
      readonly: window.__editor?.readonly,
      bannerLen: document.querySelector('[data-reboot-guard-banner="true"]')?.textContent?.trim().length ?? 0,
      writeDisabled: document.getElementById('write')?.disabled,
      revertDisabled: document.getElementById('revert')?.disabled,
      exportDisabled: document.getElementById('export')?.disabled,
      rangeInputs: document.querySelectorAll('.ed input[type="range"]').length,
    }));
    assert.equal(editorCheck.readonly, true);
    assert.ok(editorCheck.bannerLen > 12, 'save-editor displays Reboot read-only guard banner');
    assert.equal(editorCheck.writeDisabled, true, 'Write button disabled for Reboot save');
    assert.equal(editorCheck.revertDisabled, true, 'Revert button disabled for Reboot save');
    assert.equal(editorCheck.exportDisabled, true, 'Export button disabled for Reboot save');
    assert.equal(editorCheck.rangeInputs, 0, 'Zero editable stat sliders rendered for Reboot save');

    // Test importing Reboot JSON file via #file -> blocked by read-only modal, storage unchanged
    await page.setInputFiles('#file', {
      name: 'reboot-slot1.json',
      mimeType: 'application/json',
      buffer: Buffer.from(saveStorage.raw, 'utf8'),
    });
    await page.waitForSelector('[data-reboot-import-guard="true"]');
    await page.locator('.modal .foot button').click();
    const afterGuardStorage = await page.evaluate(() => ({
      s1: localStorage.getItem('haou-reboot-save:1'),
      classic1: localStorage.getItem('haou-hd2d-save:1'),
    }));
    assert.equal(afterGuardStorage.classic1, null, 'Blocked Reboot import leaves Classic slots empty');
    assert.equal(afterGuardStorage.s1, saveStorage.raw, 'Reboot Slot 1 byte-for-byte intact after guard');

    // =========================================================================
    // D. Mobile Landscape 16:9 (800x450, body.phone) -> Resume & 8-Scene Archive
    // =========================================================================
    guard3dRequests = true;
    await page.setViewportSize({ width: 800, height: 450 });
    await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('[data-reboot-screen="title"] button[data-action="continue"]');
    await page.evaluate(() => {
      document.body.classList.add('phone');
      document.body.style.setProperty('--hit', '44px');
      window.dispatchEvent(new Event('resize'));
    });

    await page.click('button[data-action="continue"]');
    await page.waitForSelector('[data-city-drawer="true"]');
    await page.waitForTimeout(200);

    const checkPhoneView = (label) => page.evaluate((tag) => {
      const surfaces = [...document.querySelectorAll('.rb-surface, .rb-tac-topbar, .rb-tac-bottom, .rb-duel-topbar, .rb-duel-bottom, .rb-war-topbar, .rb-war-bottom')]
        .filter((el) => el.offsetParent !== null);
      const badBackdrop = surfaces.filter((el) => getComputedStyle(el).backdropFilter !== 'none').length;
      const smallBtns = [...document.querySelectorAll('button')]
        .filter((b) => b.offsetParent !== null && !b.disabled)
        .map((b) => ({ t: b.textContent.trim().slice(0, 12), w: Math.round(b.getBoundingClientRect().width), h: Math.round(b.getBoundingClientRect().height) }))
        .filter((b) => b.w < 44 || b.h < 44);
      return {
        tag,
        badBackdrop,
        scrollWidth: document.documentElement.scrollWidth,
        smallBtns,
      };
    }, label);

    // Mobile Scene 1: Strategy Drawers (800x450)
    const mobStrat = await checkPhoneView('mobile-strategy');
    assert.equal(mobStrat.badBackdrop, 0, 'mobile strategy disables backdrop-filter');
    assert.ok(mobStrat.scrollWidth <= 800, `mobile strategy fits 800px (${mobStrat.scrollWidth})`);
    assert.deepEqual(mobStrat.smallBtns, [], `mobile strategy buttons >= 44x44 (${JSON.stringify(mobStrat.smallBtns)})`);
    await shoot(page, join(MOB_DIR, '01-strategy-map.png'));

    // Mobile Scene 5: Officer Detail (>150 Guan Yu / Zhang Fei)
    await page.click('button[data-nav-modal="roster"]');
    await page.waitForSelector('[data-roster-scope="all"]');
    await page.click('[data-roster-scope="all"]');
    await page.waitForSelector('[data-officer-row][data-officer-key="guan_yu"]');
    await page.click('[data-officer-row][data-officer-key="guan_yu"]');
    await page.waitForSelector('[data-officer-modal][data-officer-key="guan_yu"]');
    await shoot(page, join(MOB_DIR, '05-officer-over150.png'));
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');

    // Mobile Scene 6: Court
    await page.click('button[data-nav-modal="court"]');
    await page.waitForSelector('[data-office-rank="9"]');
    await shoot(page, join(MOB_DIR, '06-court.png'));
    await page.keyboard.press('Escape');

    // Mobile Scene 7: Right Drawer -> Delegation
    await page.click('[data-action="expand-right-drawer"]');
    await page.waitForSelector('[data-cmd="delegation"]');
    await page.click('[data-cmd="delegation"]');
    await page.waitForSelector('[data-reserve-floor="true"]');
    await shoot(page, join(MOB_DIR, '07-delegation-vault.png'));
    await page.keyboard.press('Escape');

    // Mobile Scene 8: Monthly Report (End Month -> M3 gives fresh Strategic Books for Mobile Battle too!)
    await page.click('button[data-action="end-month"]');
    await page.waitForSelector('[data-modal-id="monthly-report"]');
    await shoot(page, join(MOB_DIR, '08-monthly-report.png'));
    await page.keyboard.press('Escape');

    // Mobile Scenes 2, 3, 4: Ensure a player city + armed officer + defended adjacent enemy target, focus it cleanly, and sortie
    const mobSortiePrep = await page.evaluate(() => {
      const g = window.__game.g;
      const pid = g.player ?? g.playerFactionId;
      const fac = g.factions.find((f) => f.id === pid);
      if (fac) fac.strategicBooks = Math.max(2, fac.strategicBooks);
      const fromCity = g.cities.find((c) => c.key === 'hu_lao_guan' && c.faction === pid)
        ?? g.cities.find((c) => c.key === 'yan_zhou' && c.faction === pid)
        ?? g.cities.find((c) => c.faction === pid);
      if (!fromCity) return null;
      const myArmed = () => g.officers.filter((o) => o.faction === pid && o.status === 'serving' && o.city === fromCity.id && (o.soldiers ?? 0) > 0);
      while (myArmed().length < 2) {
        const spare = g.officers.find((o) => o.faction === pid && o.status === 'serving' && o.city !== fromCity.id)
          ?? g.officers.find((o) => o.faction === pid && o.status === 'serving' && (o.soldiers ?? 0) <= 0 && o.city === fromCity.id);
        if (!spare) break;
        spare.city = fromCity.id;
        spare.soldiers = Math.max(2000, spare.soldiers || 2000);
        spare.hp = 100;
      }
      const targets = (fromCity.roads ?? [])
        .map((id) => g.cities.find((c) => c.id === id))
        .filter((c) => c && c.faction !== pid);
      const target = targets.find((c) => c.faction >= 0 && g.officers.filter((o) => o.city === c.id && o.faction === c.faction && (o.soldiers ?? 0) > 0).length >= 2)
        ?? targets.find((c) => c.faction >= 0)
        ?? targets[0];
      if (target && target.faction >= 0) {
        const foeArmed = () => g.officers.filter((o) => o.city === target.id && o.faction === target.faction && (o.soldiers ?? 0) > 0);
        while (foeArmed().length < 2) {
          const host = g.officers.find((o) => o.faction === target.faction && o.status === 'serving' && (o.city !== target.id || (o.soldiers ?? 0) <= 0))
            ?? g.officers.find((o) => o.faction === target.faction && o.status === 'serving' && !foeArmed().includes(o));
          if (!host) break;
          host.city = target.id;
          host.soldiers = Math.max(1500, host.soldiers || 1500);
          host.hp = 100;
        }
      }
      window.__game.shell.openView('strategy', { focusCityId: fromCity.id });
      return target ? { fromId: fromCity.id, targetId: String(target.id) } : null;
    });
    assert.ok(mobSortiePrep?.targetId, 'Mobile campaign has an attackable enemy frontier target');
    await page.waitForSelector(`[data-city-drawer="true"][data-city-id="${mobSortiePrep.fromId}"]`);
    if (await page.locator('[data-action="expand-right-drawer"]').isVisible()) {
      await page.click('[data-action="expand-right-drawer"]');
    }
    const sortieBtn = page.locator('[data-cmd="sortie"]');
    await sortieBtn.waitFor({ state: 'visible' });
    await sortieBtn.scrollIntoViewIfNeeded();
    await sortieBtn.click();
    await page.waitForSelector('[data-modal-id="sortie"]');
    await page.selectOption('[data-sortie-target="true"]', mobSortiePrep.targetId);
    await page.click('[data-action="launch-war2d"]');
    await page.waitForSelector('[data-war2d="true"]');
    await page.waitForTimeout(200);

    const mobWar = await checkPhoneView('mobile-war2d');
    assert.equal(mobWar.badBackdrop, 0);
    assert.ok(mobWar.scrollWidth <= 800, `mobile war2d fits 800px (${mobWar.scrollWidth})`);
    assert.deepEqual(mobWar.smallBtns, [], `mobile war2d buttons >= 44x44 (${JSON.stringify(mobWar.smallBtns)})`);
    await shoot(page, join(MOB_DIR, '02-war2d-pass.png'));

    // Mobile Skirmish (03) — clash against non-commander defender so battle continues cleanly for Duel (04)
    await page.evaluate(() => {
      const f = window.__war2d.getField();
      const att = f.units.find((u) => !u.gone && u.side === 'att');
      const defs = f.units.filter((u) => !u.gone && u.side === 'def');
      const foes = [...defs].sort((a, b) => (a.commander ? 1 : 0) - (b.commander ? 1 : 0));
      const occ = new Set(f.units.filter((u) => !u.gone && u.id !== att?.id).map((u) => `${u.x},${u.y}`));
      const countAdj = (x, y) => defs.filter((u) => Math.abs(u.x - x) + Math.abs(u.y - y) === 1).length;
      let chosen = null;
      for (const foe of foes) {
        const cands = [[-1, 0], [1, 0], [0, -1], [0, 1]].map(([dx, dy]) => [foe.x + dx, foe.y + dy])
          .filter(([x, y]) => x >= 0 && x < 32 && y >= 0 && y < 19 && !occ.has(`${x},${y}`));
        const isolated = cands.find(([x, y]) => countAdj(x, y) === 1);
        if (isolated) { chosen = isolated; break; }
        if (!chosen && cands[0]) chosen = cands[0];
      }
      if (chosen && att) { att.x = chosen[0]; att.y = chosen[1]; }
      f.pool.att = 30;
      window.__war2d.selectUnit(att.id);
    });
    await page.click('[data-war-cmd="attack"]');
    await page.waitForSelector('[data-modal-id="war-engage"]');
    await page.click('[data-action="war-engage-skirmish"]');
    await page.waitForSelector('[data-tactical2d="true"]');
    await page.click('[data-tac-cmd="start"]');
    await page.waitForTimeout(220);
    await shoot(page, join(MOB_DIR, '03-tactical2d.png'));
    await page.click('[data-tac-cmd="auto"]');
    await page.waitForSelector('[data-action="tac-return-war"]', { timeout: 15000 });
    await page.click('[data-action="tac-return-war"]');
    await page.waitForSelector('[data-war2d="true"]');

    // Mobile Side-View Duel (04)
    await page.evaluate(() => {
      const f = window.__war2d.getField();
      const att = f.units.find((u) => !u.gone && u.side === 'att' && !u.acted)
        ?? f.units.find((u) => !u.gone && u.side === 'att');
      if (att) att.acted = false;
      const defs = f.units.filter((u) => !u.gone && u.side === 'def');
      if (att && defs.length) {
        const occ = new Set(f.units.filter((u) => !u.gone && u.id !== att.id).map((u) => `${u.x},${u.y}`));
        const countAdj = (x, y) => defs.filter((u) => Math.abs(u.x - x) + Math.abs(u.y - y) === 1).length;
        let chosen = null;
        for (const foe of defs) {
          const cands = [[-1, 0], [1, 0], [0, -1], [0, 1]].map(([dx, dy]) => [foe.x + dx, foe.y + dy])
            .filter(([x, y]) => x >= 0 && x < 32 && y >= 0 && y < 19 && !occ.has(`${x},${y}`));
          const isolated = cands.find(([x, y]) => countAdj(x, y) === 1);
          if (isolated) { chosen = isolated; break; }
          if (!chosen && cands[0]) chosen = cands[0];
        }
        if (chosen) { att.x = chosen[0]; att.y = chosen[1]; }
        f.pool.att = 20;
        window.__war2d.selectUnit(att.id);
      }
    });
    await page.click('[data-war-cmd="attack"]');
    await page.waitForSelector('[data-modal-id="war-engage"]');
    await page.click('[data-action="war-challenge-duel"]');
    await page.waitForSelector('[data-duel2d="true"]');
    await page.waitForTimeout(220);
    await shoot(page, join(MOB_DIR, '04-duel2d.png'));

    // Final Zero-WebGL, Zero-3D, Zero-PageError assertions
    assert.equal(await page.evaluate(() => window.__webglCalls), 0, 'zero WebGL calls throughout E2E chain');
    assert.deepEqual(forbiddenReqs, [], `forbidden 3D/classic requests: ${forbiddenReqs.join(', ')}`);
    assert.deepEqual(badHttp, [], `bad HTTP responses: ${badHttp.join(', ')}`);
    assert.deepEqual(pageErrors, [], `page errors: ${pageErrors.join(' | ')}`);
  } finally {
    await browser?.close().catch(() => {});
    server.kill();
  }
});

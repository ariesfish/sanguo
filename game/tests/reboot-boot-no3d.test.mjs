// Zero-3D, zero-WebGL Reboot shell verification (T-003).
// Runs pure Node static closure checks, source audits, and a headless DOM boot/new-game flow
// with WebGL hard-blocked, plus an optional real headless Chromium verification if Playwright is present.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';
import { readModules } from '../tools/static_check.mjs';
import { setLocale } from '../src/core/i18n.js';
import { RULESET_ID, SCHEMA_VERSION } from '../src/core/reboot/ruleset.js';
import { createMemoryStorage, saveSlot } from '../src/core/reboot/save.js';
import { bootReboot } from '../src/reboot/shell.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const GAME_DIR = resolve(HERE, '..');
const ROOT_DIR = resolve(GAME_DIR, '..');
const SRC_DIR = join(GAME_DIR, 'src');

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
      if (!spec.startsWith('.')) {
        bare.add(target);
      } else if (!visited.has(target)) {
        queue.push(target);
      }
    }
  }
  return { visited, bare };
}

// Minimal Node DOM harness with hard-blocked WebGL canvas contexts so any WebGL access fails immediately.
function createNoWebglDom() {
  let webglCalls = 0;

  class FakeNode {
    constructor(tagName) {
      this.tagName = tagName ? tagName.toUpperCase() : '#text';
      this.parentNode = null;
      this.childNodes = [];
      this.attributes = new Map();
      this.listeners = new Map();
      this.style = {};
      this.dataset = {};
      this.disabled = false;
      this._text = '';
    }
    get children() {
      return this.childNodes.filter((n) => n.tagName !== '#text');
    }
    get firstChild() {
      return this.childNodes[0] ?? null;
    }
    get className() {
      return this.attributes.get('class') ?? '';
    }
    set className(v) {
      this.attributes.set('class', String(v));
    }
    get id() {
      return this.attributes.get('id') ?? '';
    }
    set id(v) {
      this.attributes.set('id', String(v));
    }
    get textContent() {
      if (this.tagName === '#text') return this._text;
      return this.childNodes.map((c) => c.textContent).join('');
    }
    set textContent(v) {
      this._text = String(v);
      this.childNodes = [];
    }
    setAttribute(k, v) {
      const key = String(k);
      const val = String(v);
      this.attributes.set(key, val);
      if (key.startsWith('data-')) {
        const prop = key.slice(5).replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
        this.dataset[prop] = val;
      }
    }
    getAttribute(k) {
      return this.attributes.has(k) ? this.attributes.get(k) : null;
    }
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
    click() {
      if (this.disabled) return;
      for (const fn of this.listeners.get('click') ?? []) {
        fn({ currentTarget: this, target: this, preventDefault() {}, stopPropagation() {} });
      }
    }
    getContext(type) {
      if (type === 'webgl' || type === 'webgl2' || type === 'experimental-webgl') {
        webglCalls++;
        throw new Error(`WebGL context "${type}" is disabled in zero-3D test`);
      }
      return { kind: type };
    }
    findAll(pred, acc = []) {
      for (const child of this.children) {
        if (pred(child)) acc.push(child);
        child.findAll(pred, acc);
      }
      return acc;
    }
    find(pred) {
      return this.findAll(pred)[0] ?? null;
    }
    querySelector(sel) {
      const idMatch = sel.match(/^#([\w-]+)$/);
      if (idMatch) return this.find((n) => n.id === idMatch[1]);
      const attrMatch = sel.match(/^(\w+)?\[([\w-]+)="([^"]+)"\]$/);
      if (attrMatch) {
        const [, tag, attr, val] = attrMatch;
        return this.find((n) => (!tag || n.tagName === tag.toUpperCase()) && n.getAttribute(attr) === val);
      }
      return null;
    }
  }

  const head = new FakeNode('head');
  const body = new FakeNode('body');
  const stage = new FakeNode('div');
  stage.id = 'stage';
  const ui = new FakeNode('div');
  ui.id = 'ui';
  body.appendChild(stage);
  body.appendChild(ui);
  const documentElement = new FakeNode('html');
  documentElement.lang = 'zh-Hans';
  documentElement.appendChild(head);
  documentElement.appendChild(body);

  const doc = {
    documentElement,
    head,
    body,
    createElement: (tag) => new FakeNode(tag),
    createTextNode: (text) => {
      const n = new FakeNode(null);
      n._text = String(text);
      return n;
    },
    getElementById: (id) => documentElement.find((n) => n.id === id),
    querySelector: (sel) => documentElement.querySelector(sel),
  };

  return {
    doc,
    stage,
    ui,
    get webglCalls() { return webglCalls; },
  };
}

test('static dependency closure: src/app.js and src/reboot/shell.js never statically import three or classic 3D views', () => {
  const modules = readModules(SRC_DIR);

  for (const entry of ['app.js', 'reboot/shell.js']) {
    const { visited, bare } = staticClosure(modules, entry);
    for (const b of bare) {
      assert.ok(!b.startsWith('three'), `${entry} statically reaches bare package "${b}"`);
    }
    for (const f of visited) {
      assert.ok(!FORBIDDEN_3D_MODULES.has(f), `${entry} statically reaches 3D module "${f}"`);
    }
  }

  const appMeta = modules.get('app.js');
  assert.ok(appMeta.dynamics.includes('./reboot/shell.js'), 'app.js dynamically loads ./reboot/shell.js');
  assert.ok(appMeta.dynamics.includes('three'), 'app.js keeps three behind dynamic import in bootClassic()');
});

test('static source check: src/reboot/ contains zero WebGLRenderer, THREE.Scene, or webgl context calls', () => {
  const rebootDir = join(SRC_DIR, 'reboot');
  const jsFiles = readdirSync(rebootDir).filter((f) => f.endsWith('.js'));
  assert.ok(jsFiles.includes('shell.js'));
  for (const file of jsFiles) {
    const code = stripComments(readFileSync(join(rebootDir, file), 'utf8'));
    assert.doesNotMatch(code, /\bWebGLRenderer\b/, `${file} references WebGLRenderer`);
    assert.doesNotMatch(code, /\bTHREE\s*\.\s*Scene\b/, `${file} references THREE.Scene`);
    assert.doesNotMatch(code, /getContext\s*\(\s*['"](?:experimental-)?webgl2?['"]/, `${file} requests a WebGL context`);
    assert.doesNotMatch(code, /from\s+['"]three(?:\/[^'"]*)?['"]/, `${file} imports three`);
  }
});

test('reboot_shell locale files follow i18n layout, namespace, placeholder parity, and zero CJK in English', () => {
  const readLocale = (loc) => {
    const raw = readFileSync(join(GAME_DIR, 'locales', loc, 'reboot_shell.json'), 'utf8');
    const parsed = JSON.parse(raw);
    assert.equal(raw, `${JSON.stringify(parsed, null, 1)}\n`, `${loc}/reboot_shell.json formatting`);
    return parsed;
  };
  const zh = readLocale('zh-Hans');
  const en = readLocale('en');
  const ja = readLocale('ja');

  const varsOf = (s) => [...new Set([...String(s).matchAll(/\{(\w+)\}/g)].map((m) => m[1]))].sort();
  const zhKeys = Object.keys(zh).sort();
  assert.ok(zhKeys.length > 0);
  assert.deepEqual(Object.keys(en).sort(), zhKeys, 'en has exact same keys as zh-Hans');
  assert.deepEqual(Object.keys(ja).sort(), zhKeys, 'ja has exact same keys as zh-Hans');

  for (const k of zhKeys) {
    assert.ok(k.startsWith('reboot_shell.'), `key namespace: ${k}`);
    assert.doesNotMatch(en[k], /[\u3001-\u303f\u3400-\u4dbf\u4e00-\u9fff\uff00-\uffef]/, `English contains CJK/fullwidth: ${k}`);
    assert.deepEqual(varsOf(en[k]), varsOf(zh[k]), `en placeholders for ${k}`);
    assert.deepEqual(varsOf(ja[k]), varsOf(zh[k]), `ja placeholders for ${k}`);
  }
});

test('zero-WebGL headless boot: Title -> Setup -> Strategy flow, Continue save, switchRuleset, and registerView()', async () => {
  setLocale('zh-Hans');
  const dom = createNoWebglDom();
  const win = {};
  const storage = createMemoryStorage();
  const switchedTo = [];

  // Seed an unrelated classic save to confirm Reboot ignores classic records.
  storage.setItem('haou-hd2d-save:1', JSON.stringify({ version: 2, year: 189, month: 0, player: 0, cities: [], factions: [], officers: [] }));

  const shell = await bootReboot({
    doc: dom.doc,
    win,
    rootEl: dom.ui,
    stageEl: dom.stage,
    storage,
    fetchJson: async () => { throw new Error('offline fallback test'); },
    switchRuleset: (target) => switchedTo.push(target),
  });

  // 1. Booted directly into Pure 2D Reboot Title screen without WebGL
  assert.equal(dom.webglCalls, 0);
  assert.equal(dom.doc.body.dataset.ruleset, RULESET_ID);
  assert.equal(dom.doc.body.dataset.screen, 'title');
  assert.equal(win.__game.ruleset, RULESET_ID);
  assert.equal(win.__game.no3d, true);
  assert.equal(win.__game.mode, 'title');
  assert.equal(win.__rebootShell, shell);

  const cssLinks = dom.doc.head.findAll((n) => n.tagName === 'LINK' && n.getAttribute('href') === 'src/reboot/shell.css');
  assert.equal(cssLinks.length, 1, 'shell.css injected once');
  assert.equal(dom.ui.querySelector('button[data-action="continue"]'), null, 'no Continue button when only classic saves exist');

  // Clicking Switch to Classic routes via switchRuleset('classic')
  const switchBtn = dom.ui.querySelector('button[data-action="switch-classic"]');
  assert.ok(switchBtn, 'title has Switch to Classic button');
  switchBtn.click();
  assert.deepEqual(switchedTo, ['classic']);

  // Clicking Language toggle flips zh-Hans <-> en and re-renders cleanly
  const langBtn = dom.ui.querySelector('button[data-action="toggle-lang"]');
  assert.ok(langBtn, 'title has language toggle button');
  langBtn.click();
  assert.equal(shell.getState().locale, 'en');
  assert.equal(dom.doc.documentElement.lang, 'en');
  dom.ui.querySelector('button[data-action="toggle-lang"]').click();
  assert.equal(shell.getState().locale, 'zh-Hans');

  // 2. Title -> Setup screen via button click
  const newBtn = dom.ui.querySelector('button[data-action="new-game"]');
  assert.ok(newBtn, 'title has New Campaign button');
  newBtn.click();
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(dom.doc.body.dataset.screen, 'setup');
  assert.equal(win.__game.mode, 'setup');

  const factionCards = dom.ui.findAll((n) => n.getAttribute('data-faction-key') != null);
  assert.ok(factionCards.length >= 6, 'fallback 189 coalition factions rendered');
  const liuBeiCard = dom.ui.find((n) => n.getAttribute('data-faction-key') === 'liu_bei');
  assert.ok(liuBeiCard, 'Liu Bei faction card present');
  liuBeiCard.click();
  assert.equal(shell.getState().selectedFactionId, 4, 'fallback Liu Bei id aligns with data/reboot/factions.json (4)');
  assert.equal(dom.ui.find((n) => n.getAttribute('data-faction-key') === 'liu_bei'), liuBeiCard, 'selecting faction updates aria-pressed in place without rebuilding DOM');
  assert.equal(liuBeiCard.getAttribute('aria-pressed'), 'true');

  // 3. Setup -> Strategy screen via Start Campaign click
  const startBtn = dom.ui.querySelector('button[data-action="start-campaign"]');
  assert.ok(startBtn, 'setup has Start Campaign button');
  startBtn.click();
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(dom.doc.body.dataset.screen, 'strategy');
  assert.equal(win.__game.mode, 'strategy');
  assert.equal(win.__game.g.ruleset, RULESET_ID);
  assert.equal(win.__game.g.schemaVersion, SCHEMA_VERSION);
  assert.equal(win.__game.g.year, 189);
  assert.equal(win.__game.g.month, 0);
  assert.equal(win.__game.g.playerFactionKey, 'liu_bei');
  assert.equal(dom.webglCalls, 0);

  // 4. Plug-in view registry: registerView('strategy', ...) mounts without touching app.js
  let mountedCount = 0;
  let destroyedCount = 0;
  const unregister = shell.registerView('strategy', ({ stageEl, rootEl, campaign }) => {
    mountedCount++;
    const board = dom.doc.createElement('div');
    board.setAttribute('data-custom-view', 'strategy-2d');
    board.textContent = `${campaign.year}:${campaign.playerFactionKey}`;
    stageEl.appendChild(board);
    const hud = dom.doc.createElement('div');
    hud.setAttribute('data-custom-hud', 'strategy-2d');
    rootEl.appendChild(hud);
    return { destroy() { destroyedCount++; } };
  });
  assert.equal(mountedCount, 1, 'registerView hot-mounts when already on strategy screen');
  assert.ok(dom.stage.querySelector('div[data-custom-view="strategy-2d"]'));
  assert.ok(dom.ui.querySelector('div[data-custom-hud="strategy-2d"]'));

  // 5. Save Reboot record, return to Title -> unmounts custom view, Continue appears and resumes cleanly
  assert.equal(saveSlot(win.__game.g, 1, storage), true);
  shell.openTitle();
  assert.equal(destroyedCount, 1, 'previous custom view cleanly destroyed on screen switch');
  assert.equal(dom.doc.body.dataset.screen, 'title');
  const continueBtn = dom.ui.querySelector('button[data-action="continue"]');
  assert.ok(continueBtn, 'Continue button appears when a haou-reboot-* save exists');
  continueBtn.click();
  assert.equal(dom.doc.body.dataset.screen, 'strategy');
  assert.equal(mountedCount, 2, 'registered 2D strategy view mounts on Continue');

  // Unregister and verify fallback placeholder renders again
  unregister();
  await shell.startNewGame({ factionKey: 'cao_cao' });
  assert.equal(destroyedCount, 2);
  assert.equal(win.__game.g.playerFactionKey, 'cao_cao');
  assert.ok(dom.ui.querySelector('div[data-reboot-screen="strategy"]'));

  // Confirm canvas WebGL blocking works if anyone ever attempted it
  assert.throws(() => dom.doc.createElement('canvas').getContext('webgl2'), /disabled/);
  assert.equal(dom.webglCalls, 1, 'only our explicit sentinel check touched webgl2');

  shell.destroy();
  assert.equal(dom.ui.children.length, 0);
  assert.equal(dom.stage.children.length, 0);
});

test('setup screen consumes external data/reboot/*.json when fetchJson succeeds', async () => {
  const dom = createNoWebglDom();
  const win = {};
  const shell = await bootReboot({
    doc: dom.doc,
    win,
    rootEl: dom.ui,
    stageEl: dom.stage,
    storage: createMemoryStorage(),
    fetchJson: async (url) => {
      if (url.endsWith('factions.json')) {
        return [
          { id: 0, key: 'dong_zhuo', ruler: 173, capital: 0, cities: [0, 1], color: '#5a5a66' },
          { id: 1, key: 'sun_jian', ruler: 271, capital: 2, cities: [2], color: '#e0a020' },
        ];
      }
      if (url.endsWith('189_coalition.json')) {
        return {
          id: '189_coalition',
          year: 189,
          month: 0,
          factions: [
            { id: 0, key: 'dong_zhuo', ruler: 173, capital: 0, cities: [0, 1] },
            { id: 1, key: 'sun_jian', ruler: 271, capital: 2, cities: [2] },
          ],
          cityControl: [
            { cityId: 0, cityKey: 'luo_yang', faction: 0, isPass: false },
            { cityId: 1, cityKey: 'tong_guan', faction: 0, isPass: true },
            { cityId: 2, cityKey: 'chang_sha', faction: 1, isPass: false },
          ],
          startingOfficers: [
            { officerId: 173, key: 'dong_zhuo', faction: 0, city: 0, soldiers: 4000, troopCap: 5000 },
            { officerId: 271, key: 'sun_jian', faction: 1, city: 2, soldiers: 3000, troopCap: 4000 },
          ],
        };
      }
      throw new Error(`unexpected url: ${url}`);
    },
  });

  await shell.openSetup();
  const cards = dom.ui.findAll((n) => n.getAttribute('data-faction-key') != null);
  assert.equal(cards.length, 2);
  assert.equal(cards[0].getAttribute('data-faction-key'), 'dong_zhuo');
  assert.equal(cards[1].getAttribute('data-faction-key'), 'sun_jian');

  await shell.startNewGame({ factionKey: 'sun_jian' });
  assert.equal(win.__game.g.player, 1);
  assert.equal(win.__game.g.cities.length, 3);
  assert.equal(win.__game.g.officers.length, 2);
  assert.equal(dom.webglCalls, 0);
  shell.destroy();
});

test('optional browser check: headless Chromium boots Reboot with WebGL disabled and zero three.js requests', async () => {
  let launchChrome;
  try {
    ({ launchChrome } = await import('../tools/headless.mjs'));
  } catch {
    console.log('skip-test: playwright not installed | fallback: headless DOM + static closure checks ran above');
    return;
  }

  const freePort = () => new Promise((res, rej) => {
    const s = createServer().once('error', rej).listen(0, '127.0.0.1', () => {
      const { port } = s.address();
      s.close(() => res(port));
    });
  });

  const port = await freePort();
  const baseUrl = `http://localhost:${port}/game/?mute`;
  const server = spawn(process.env.PYTHON || 'python3', ['game/tools/serve.py', String(port)], { cwd: ROOT_DIR, stdio: 'ignore' });
  let browser = null;
  try {
    for (let i = 0; ; i++) {
      try { if ((await fetch(baseUrl)).ok) break; } catch {}
      if (i > 100) throw new Error(`dev server did not start on ${port}`);
      await new Promise((r) => setTimeout(r, 100));
    }
    try {
      browser = await launchChrome(baseUrl);
    } catch {
      console.log('skip-test: playwright browser unavailable | fallback: headless DOM + static closure checks ran above');
      return;
    }

    const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    await ctx.addInitScript(() => {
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

    const page = await ctx.newPage();
    const errors = [];
    const forbiddenRequests = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('request', (req) => {
      const u = req.url();
      if (/\/vendor\/three\/|\/src\/(?:tacticalview|duelview|warview|strategy|strategyflat|strategyshell|sandtable|post|pixel)\.js\b/.test(u)) {
        forbiddenRequests.push(u);
      }
    });

    await page.goto(baseUrl);
    await page.waitForFunction(() => window.__game?.ruleset === 'reboot' && document.body.dataset.screen === 'title', null, { timeout: 20000 });

    assert.equal(await page.evaluate(() => window.__game.no3d), true);
    assert.equal(await page.evaluate(() => window.__webglCalls), 0);
    assert.deepEqual(forbiddenRequests, [], `forbidden 3D modules requested on reboot boot: ${forbiddenRequests.join(', ')}`);

    await page.click('button[data-action="new-game"]');
    await page.waitForFunction(() => document.body.dataset.screen === 'setup', null, { timeout: 10000 });
    await page.click('button[data-action="start-campaign"]');
    await page.waitForFunction(() => document.body.dataset.screen === 'strategy' && window.__game?.g?.year === 189, null, { timeout: 10000 });

    assert.equal(await page.evaluate(() => window.__webglCalls), 0);
    assert.deepEqual(forbiddenRequests, []);
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close().catch(() => {});
    server.kill();
  }
});

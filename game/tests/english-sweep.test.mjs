// The game in English (?lang=en) as a whole, at the desktop window's 1280x800: the title, ☰ System, the Guide, 选择君主 (also at
// 1024x600), the 战略地图 (HUD, city panel, officer card, every command group, a few command dialogs, 人物志, ☰ System), a field
// war (deployment, his card, the action panel's stratagems and a target, ☰ System) and a 白兵 with its 单挑. On every screen:
//   - no Chinese in what shows (text, title, aria-label, placeholder, alt) but the 文字 row's autonyms (简体 / 繁體) and the
//     players' handles in the credits (the logo's 三国志 is painted, not text);
//   - no raw message id (a locale key shown for its missing text);
//   - no text cut off: a run of text that leaves its own box (the nearest element that is not inline), or the nearest ancestor
//     that hides its overflow, or the window (ellipsis boxes and scrolling lists are meant to, and are left alone).
// Each screen is also saved as a picture: EN_SHOTS=<dir> (default: <tmp>/english-sweep). Every problem found is printed at the
// end, so one run shows them all; each test then fails on its own screens' problems.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { startGame, skipIntro, closeMessages, CARD_ACTS } from './game.mjs';

const SHOTS = process.env.EN_SHOTS || join(tmpdir(), 'english-sweep');
mkdirSync(SHOTS, { recursive: true });
for (const f of readdirSync(SHOTS)) if (/^\d\d-[\w-]+\.png$/.test(f)) rmSync(join(SHOTS, f)); // the last run's
let game, page, shotN = 0;
const found = {}; // step → problems

before(async () => {
  console.log(`english-sweep: pictures in ${SHOTS}`);
  game = await startGame({ width: 1280, height: 800 });
});
after(async () => {
  console.log('english-sweep problems:', JSON.stringify(found, null, 1));
  await game?.close();
});

// What one screen shows, checked in the page. allowCjk: where Chinese is meant; skip: where cut-off text is meant (map labels).
const scan = (p, { allowCjk = [], skip = [] }) => p.evaluate(async ({ allowCjk, skip }) => {
  const keys = new Set(Object.keys((await import('./src/core/locales/en.js')).default));
  const CJK = /[\u2e80-\u2fff\u3000-\u303f\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\ufe30-\ufe4f\uff00-\uffef]/;
  const ID = /[a-z][a-z0-9_]*(?:\.[a-z0-9_]+)+/g;
  const inAny = (el, sels) => !!el && sels.some((s) => el.closest(s));
  const seen = (el) => el.checkVisibility?.({ checkOpacity: true, checkVisibilityCSS: true }) ?? !!el.getClientRects().length;
  const where = (el) => {
    const bits = [];
    for (let e = el; e && e !== document.body && bits.length < 3; e = e.parentElement) bits.unshift(e.tagName.toLowerCase() + (e.classList.length ? `.${[...e.classList].slice(0, 2).join('.')}` : ''));
    return bits.join('>');
  };
  const cjk = new Set(), ids = new Set(), clipped = new Set();
  const look = (text, el, what) => {
    const s = text.replace(/\s+/g, ' ').trim();
    if (!s) return;
    if (CJK.test(s) && !inAny(el, allowCjk) && !(el.closest('.sysmenu-list') && /^Language: (简体|繁體)/.test(s))) cjk.add(`${what}${where(el)}: ${s.slice(0, 80)}`);
    for (const m of s.match(ID) ?? []) if (keys.has(m)) ids.add(`${what}${where(el)}: ${m}`);
  };
  const cs = (el) => getComputedStyle(el);
  const scrolls = (c) => /auto|scroll/.test(c.overflowX) || /auto|scroll/.test(c.overflowY);
  const hides = (c, axis) => /hidden|clip/.test(axis === 'x' ? c.overflowX : c.overflowY);
  const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, { acceptNode: (n) => (n.parentElement && !n.parentElement.closest('script, style, template, svg') ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT) });
  for (let n; (n = walk.nextNode());) {
    const el = n.parentElement;
    if (!n.data.trim() || !seen(el)) continue;
    look(n.data, el, '');
    if (inAny(el, skip)) continue;
    let box = el;
    while (box.parentElement && /^(inline|contents)$/.test(cs(box).display)) box = box.parentElement;
    const range = document.createRange(); range.selectNodeContents(n);
    const rs = [...range.getClientRects()].filter((r) => r.width > 0.5 && r.height > 0.5);
    if (!rs.length) continue;
    const r = { left: Math.min(...rs.map((x) => x.left)), right: Math.max(...rs.map((x) => x.right)), top: Math.min(...rs.map((x) => x.top)), bottom: Math.max(...rs.map((x) => x.bottom)) };
    let ellipsis = false;
    for (let e = el; e && e !== box.parentElement; e = e.parentElement) if (cs(e).textOverflow === 'ellipsis') ellipsis = true;
    const text = `"${n.data.replace(/\s+/g, ' ').trim().slice(0, 50)}"`;
    // Across: the run as a whole. Up and down: line by line, each allowed a quarter of its height (a line box is taller than its letters).
    const b = box.getBoundingClientRect(), bc = cs(box);
    const out = (o) => (r.right > o.right + 1.5 || r.left < o.left - 1.5);
    const below = (o) => rs.some((x) => { const tol = Math.max(2, 0.25 * x.height); return x.bottom > o.bottom + tol || x.top < o.top - tol; });
    if (!ellipsis && !scrolls(bc) && out(b)) clipped.add(`${where(box)} ${text} runs ${Math.round(Math.max(r.right - b.right, b.left - r.left))}px out of its box`);
    else if (!scrolls(bc) && below(b) && (hides(bc, 'y') || box.matches('button, .btn'))) clipped.add(`${where(box)} ${text} runs ${Math.round(r.bottom - b.bottom)}px below its box`);
    // A button holds its text, whatever its overflow (a grid track sized to the text can carry it past the button's edge).
    const btn = box.closest('button, .btn, [role=tab], [role=menuitem]');
    if (btn && btn !== box && !ellipsis && out(btn.getBoundingClientRect())) clipped.add(`${where(box)} ${text} runs out of its button ${where(btn)}`);
    let scrolled = scrolls(bc);
    for (let a = box.parentElement; a && a !== document.body && !scrolled; a = a.parentElement) {
      const ac = cs(a);
      if (scrolls(ac)) { scrolled = true; break; }
      const hx = hides(ac, 'x'), hy = hides(ac, 'y');
      if (!hx && !hy) continue;
      const ab = a.getBoundingClientRect();
      if ((hx && !ellipsis && out(ab)) || (hy && below(ab))) clipped.add(`${where(box)} ${text} cut by ${where(a)}`);
      break;
    }
    if (!scrolled && (out({ left: 0, right: innerWidth }) || below({ top: 0, bottom: innerHeight }))) clipped.add(`${where(box)} ${text} outside the window`);
  }
  for (const el of document.body.querySelectorAll('[title], [aria-label], [placeholder], [alt]')) {
    if (!seen(el)) continue;
    for (const a of ['title', 'aria-label', 'placeholder', 'alt']) if (el.getAttribute(a)) look(el.getAttribute(a), el, `@${a} `);
  }
  return { cjk: [...cjk], ids: [...ids], clipped: [...clipped] };
}, { allowCjk, skip });

const SKIP = ['.labels', '#tip', '.ctag'];
// Checks the screen, saves its picture and records what is wrong under `step`.
async function look(step, { settle = 400, allowCjk = [], skip = [] } = {}) {
  await page.waitForTimeout(settle);
  await page.screenshot({ path: join(SHOTS, `${String(++shotN).padStart(2, '0')}-${step}.png`) }).catch(() => {});
  const r = await scan(page, { allowCjk, skip: [...SKIP, ...skip] });
  const bad = [...r.cjk.map((s) => `Chinese: ${s}`), ...r.ids.map((s) => `message id: ${s}`), ...r.clipped.map((s) => `cut off: ${s}`)];
  if (bad.length) found[step] = bad;
}
const problems = (names) => Object.fromEntries(names.filter((n) => found[n]).map((n) => [n, found[n]]));
const wait = (ms = 300) => page.waitForTimeout(ms);
const escape = async (n = 1) => { for (let i = 0; i < n; i++) { await page.keyboard.press('Escape'); await wait(200); } };
const quiet = () => page.waitForFunction(() => !document.querySelector('.banner, .panel.msg, .aiturn'), null, { timeout: 20000 }).catch(() => {});
// The nearest scrolling box of `sel` (or itself), scrolled to the given fraction of its height.
const scrollTo = (sel, f) => page.evaluate(({ sel, f }) => {
  for (let e = document.querySelector(sel); e; e = e.parentElement) {
    const c = getComputedStyle(e);
    if (/auto|scroll/.test(c.overflowY) && e.scrollHeight > e.clientHeight + 1) { e.scrollTop = (e.scrollHeight - e.clientHeight) * f; return true; }
  }
  return false;
}, { sel, f });

test('English: the title, ☰ System and the Guide', async () => {
  page = await game.open('&lang=en');
  await page.evaluate(async () => { (await import('./src/pace.js')).setPace(4); (await import('./src/vignette.js')).setVignettes(false); });
  await skipIntro(page);
  assert.equal(await page.evaluate(() => document.documentElement.lang), 'en');
  const names = ['title', 'title-system', 'guide'];
  // The title credits remain visible behind the System menu and the Guide.
  const allowCjk = ['.tt-foot .maker'];
  await look('title', { settle: 1500, allowCjk });
  await page.click('.sysmenu-btn'); await page.waitForSelector('.sysmenu-list:not([hidden])');
  await look('title-system', { allowCjk });
  await page.locator('.sysmenu-list button', { hasText: /^Guide$/ }).click();
  await page.waitForSelector('.help');
  await look('guide', { allowCjk });
  for (const f of [0.25, 0.5, 0.75, 1]) {
    if (!(await scrollTo('.help', f))) break;
    names.push(`guide-${f * 100}`); await look(`guide-${f * 100}`, { allowCjk });
  }
  await page.locator('.modal .foot .btn', { hasText: 'Close' }).click();
  assert.deepEqual(problems(names), {});
});

// As tests/setuplayout.test.mjs holds the Chinese screen: the sticky 返回/开始 bar leaves every ruler card and its last line in sight.
const setupFits = (at) => page.evaluate((at) => {
  const top = document.querySelector('.setup-foot').getBoundingClientRect().top, out = [];
  for (const c of document.querySelectorAll('.ruler')) {
    const name = c.querySelector('b').textContent, card = c.getBoundingClientRect().bottom, towns = c.querySelector('small.towns').getBoundingClientRect().bottom;
    if (card > top + 1) out.push(`${at}: ${name}'s card is ${Math.round(card - top)}px under the bar`);
    if (towns > top) out.push(`${at}: ${name}'s towns are ${Math.round(towns - top)}px under the bar`);
  }
  return out;
}, at);

test('English: 选择君主 at 1280x800 and 1024x600', async () => {
  await page.locator('button', { hasText: /^New campaign$/ }).click();
  await page.waitForFunction(() => document.body.dataset.screen === 'setup');
  await look('setup', { settle: 800 });
  const bars = await setupFits('1280x800');
  await page.setViewportSize({ width: 1024, height: 600 });
  await page.mouse.move(2, 2);
  await look('setup-1024x600');
  bars.push(...await setupFits('1024x600'));
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.locator('.ruler').first().click();
  await look('setup-picked');
  assert.deepEqual(problems(['setup', 'setup-1024x600', 'setup-picked']), {});
  assert.deepEqual(bars, []);
});

test('English: the 战略地图 — HUD, city panel, officer card, the command groups and dialogs, 人物志, ☰ System', async () => {
  await page.locator('.ruler').first().click();
  await page.waitForFunction(() => document.body.dataset.screen === 'strategy');
  const stop = closeMessages(page, { aiTurns: true });
  try { await page.waitForFunction(() => { const g = window.__game.g; return g.current === g.player && !document.querySelector('.aiturn, .panel.msg'); }, null, { timeout: 120000 }); } finally { stop(); }
  await quiet();
  const names = ['strategy', 'city-panel', 'officer-card'];
  await look('strategy', { settle: 800 });
  await page.evaluate(() => { const { g, G } = window.__game; [...document.querySelectorAll('.ctag')].find((e) => e.firstChild?.textContent === G.cityName(g.factions[g.player].city)).click(); });
  await page.waitForSelector('.citypanel .stats');
  await look('city-panel');
  await page.locator('.citypanel .roster .off').first().click();
  await page.waitForSelector('.ocard');
  await look('officer-card');
  await escape();
  const group = async (tab) => {
    if (await page.evaluate(() => document.querySelector('.dock .tabs .btn.on')?.textContent ?? null) !== tab) await page.locator('.dock .tabs .btn', { hasText: new RegExp(`^${tab}$`) }).click();
    await page.waitForSelector('.dock .acts:not([hidden])');
  };
  for (const tab of ['City', 'Army', 'Supply', 'Town', 'Plot']) { await group(tab); names.push(`dock-${tab}`); await look(`dock-${tab}`); }
  // A few commands' dialogs, each cancelled: pickers, officer lists, counts, the reserve, the shop, the houses, the slots.
  for (const [tab, act] of [['City', 'Develop'], ['City', 'Search'], ['City', 'Save'], ['Army', 'Draft'], ['Army', 'Allot'], ['Army', 'Scout'], ['Supply', 'Reward'], ['Supply', 'Alms'], ['Town', 'Smithy'], ['Plot', 'Alliance'], ['Plot', 'Entice'], ['Plot', 'Rumor']]) {
    await group(tab);
    const row = page.locator('.dock .acts .cmd:not(:disabled)', { has: page.locator('b', { hasText: new RegExp(`^${act}$`) }) });
    if (!(await row.count())) continue;
    await row.click(); await page.waitForSelector('.shade, .modal', { timeout: 5000 }).catch(() => {});
    names.push(`cmd-${act}`); await look(`cmd-${act}`);
    if (act === 'Develop' && await page.locator('.shade .cities .btn').count()) { await page.locator('.shade .cities .btn').first().click(); names.push('cmd-Develop-who'); await look('cmd-Develop-who'); }
    await escape(3);
    if (await page.locator('body.picking, body.scouting').count()) await escape(2);
  }
  await page.locator('.endturn .btn').click(); await page.waitForSelector('.modal', { timeout: 5000 }).catch(() => {});
  names.push('end-month'); await look('end-month');
  await escape();
  await page.keyboard.press('r'); await page.waitForSelector('.wikitable');
  names.push('roster'); await look('roster');
  await escape();
  await page.click('.sysmenu-btn'); await page.waitForSelector('.sysmenu-list:not([hidden])');
  names.push('strategy-system'); await look('strategy-system');
  await page.click('.sysmenu-btn');
  assert.deepEqual(problems(names), {});
});

test('English: a field war — deployment, his card, the stratagems and a target, ☰ System', async () => {
  await page.evaluate(() => {
    const { g, G, debug } = window.__game, home = g.factions[g.player].city;
    const to = G.roads(home).map((c) => g.cities[c]).filter((c) => c.faction !== g.player && c.faction !== G.NONE && c.officers.length).sort((a, b) => b.officers.length - a.officers.length)[0];
    for (const id of [...g.cities[home].officers, ...to.officers]) g.officers[id].soldiers ||= 500;
    const ids = g.cities[home].officers.slice(0, 3);
    debug.fieldWar(debug.setupWar(g, { from: home, to: to.id, ids, commander: ids[0], gold: 100, rice: 400 }), 'att');
  });
  await page.waitForFunction(() => window.__game.war?.finishDeploy && document.body.dataset.screen === 'war', null, { timeout: 30000 });
  const names = ['war-deploy', 'war', 'war-card'];
  const stop = closeMessages(page);
  try {
    await page.waitForSelector('.deploybtn', { timeout: 30000 });
    await look('war-deploy', { settle: 1500 });
    await page.evaluate(() => window.__game.war.finishDeploy());
    await page.waitForFunction(() => { const w = window.__game.war, f = w?.field; return f && f.turn === f.human && !w.st.busy && !w.st.deploying && !document.querySelector('.banner, .panel.msg, .shade, #fade.on'); }, null, { timeout: 60000 });
  } finally { stop(); }
  await look('war', { settle: 800 });
  await page.evaluate(() => { const w = window.__game.war, f = w.field, me = f.side(f.human).sort((a, b) => f.O(b.id).int - f.O(a.id).int)[0]; f.pool[f.human] = 30; w.clickCell(me.x, me.y); });
  await page.waitForSelector(CARD_ACTS);
  await look('war-card');
  const strat = page.locator(CARD_ACTS, { hasText: /^Stratagem/ });
  if (await strat.count() && await strat.first().isEnabled()) {
    await strat.first().click(); await page.waitForSelector('.actpanel.strats');
    names.push('war-stratagems'); await look('war-stratagems');
    await page.evaluate(() => window.__game.war.chooseStrategy?.(0));
    if (await page.locator('.actpanel.targets [data-target]').first().waitFor({ timeout: 4000 }).then(() => true, () => false)) {
      names.push('war-targets'); await look('war-targets');
      await page.locator('.actpanel [data-target]').first().click();
      names.push('war-cast-confirm'); await look('war-cast-confirm');
    }
  }
  await page.evaluate(() => { const w = window.__game.war; for (let i = 0; i < 4; i++) w.cancel(); });
  await page.click('.sysmenu-btn'); await page.waitForSelector('.sysmenu-list:not([hidden])');
  names.push('war-system'); await look('war-system');
  await page.click('.sysmenu-btn');
  assert.deepEqual(problems(names), {});
  await page.context().close();
});

test('English: a 白兵 — the formations, the field — and its 单挑', async () => {
  page = await game.open('&lang=en');
  await page.evaluate(() => { window.__game.debug.quickTactical(153, 191, 2, { human: 'a' }); });
  await page.waitForSelector('.tq-form', { timeout: 60000 });
  await look('melee-formation', { settle: 1500 });
  await page.locator('.tq-form').first().click(); await page.locator('.tq-deploy:not(.arming)').click();
  await page.waitForSelector('.tq-start button', { timeout: 30000 });
  await look('melee', { settle: 1200 });
  await page.locator('.tq-start button:not(.arming)').click();
  await look('melee-fighting', { settle: 2500 });
  await page.evaluate(() => window.__tq.startDuel('a'));
  await page.waitForSelector('.tq-dcard.foe', { timeout: 30000 });
  await page.waitForSelector('.tq-duel-acts button, .tq-hint:not(:empty)', { timeout: 30000 });
  await look('duel', { settle: 1200 });
  assert.deepEqual(problems(['melee-formation', 'melee', 'melee-fighting', 'duel']), {});
  assert.deepEqual(page.errors, []);
  await page.context().close();
});

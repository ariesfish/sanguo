// Choosing a 计略's target on a phone (player feedback of 2026-11-17, a 0.3.6 phone video: 要击 and 陷阱 on 文丑 "could not be
// used"). Two faults: the map's first tap after the quick second tap that chose the 计略 was taken for a double click
// (src/commitguard.js read the click count of the tap before, the finger's mouse events coming after its pointerup); and the
// panel's hint was hidden on a short screen while the lone target's row, focused, looked picked and 施展 sat greyed, saying nothing.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startGame, newCampaign, closeMessages } from './game.mjs';

let game;
before(async () => { game = await startGame({ width: 854, height: 384 }); });
after(() => game?.close());

// Open a general's 计略 list on the player's turn, with the units placed for the case.
async function strategyMenu(placeUnits, query = '', ruler = '刘备') {
  const page = await game.open('&phone' + query);
  await newCampaign(page, ruler);
  await page.evaluate(() => {
    const { g, G, debug } = window.__game, home = g.factions[g.player].city;
    const to = G.roads(home).map((c) => g.cities[c]).filter((c) => c.faction !== g.player && c.faction !== G.NONE && c.officers.length)[0];
    for (const id of [...g.cities[home].officers, ...to.officers]) g.officers[id].soldiers ||= 500;
    const ids = g.cities[home].officers.slice(0, 3);
    debug.fieldWar(debug.setupWar(g, { from: home, to: to.id, ids, commander: ids[0], gold: 100, rice: 400 }), 'att');
  });
  await page.waitForFunction(() => window.__game.war?.finishDeploy && document.body.dataset.screen === 'war', null, { timeout: 30000 });
  const stop = closeMessages(page);
  try {
    await page.waitForTimeout(2500);
    await page.evaluate(() => window.__game.war.finishDeploy());
    await page.waitForFunction(() => { const f = window.__game.war.field; return f.turn === f.human && !document.querySelector('.banner, .panel.msg'); }, null, { timeout: 30000 });
  } finally { stop(); }
  assert.equal(await page.evaluate(() => document.body.classList.contains('phone')), true);
  await page.evaluate(placeUnits);
  await page.waitForTimeout(800);
  await page.locator('.unitpanel:not(.compare) .acts button', { hasText: '计略' }).first().click();
  await page.waitForTimeout(500);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  const tap = async (pt, rest = 400) => {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [pt] }); await page.waitForTimeout(60);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); await page.waitForTimeout(rest);
  };
  const centre = async (loc) => { const b = await loc.boundingBox(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; };
  return { page, tap, centre };
}

async function choosing() {
  const menu = await strategyMenu(() => {
    const w = window.__game.war, f = w.field;
    const me = f.alive.filter((u) => u.side === f.human).sort((a, b) => f.O(b.id).int - f.O(a.id).int)[0];
    const e = f.alive.find((u) => u.side !== f.human);
    for (const [dx, dy] of [[2, 0], [0, 2], [-2, 0], [0, -2], [3, 0], [0, 3]]) { const x = me.x + dx, y = me.y + dy; if (f.inside(x, y) && !f.unitAt(x, y)) { e.x = x; e.y = y; break; } }
    f.pool[f.human] = 30; w.clickCell(me.x, me.y);
  });
  const { page, tap, centre } = menu;
  // A 计略 with a target in reach, chosen as a phone does it: a tap to read it, a quick second tap to take it.
  const sid = await page.evaluate(() => [...document.querySelectorAll('.actpanel [data-sid]')].find((b) => b.getAttribute('aria-disabled') !== 'true' && b.dataset.sid !== '11')?.dataset.sid);
  assert.ok(sid != null, 'a 计略 with a target');
  const strat = await centre(page.locator(`.actpanel [data-sid="${sid}"]`));
  await tap(strat, 150); await tap(strat, 800);
  await page.waitForFunction(() => document.querySelector('.actpanel.targets'), null, { timeout: 5000 });
  return menu;
}
const panel = (page) => page.evaluate(() => {
  const go = document.querySelector('.actpanel .ap-go'), hint = document.querySelector('.actpanel .ap-sum .hint');
  return { confirm: !!window.__game.war.st.confirm, go: go.textContent, off: go.disabled || go.getAttribute('aria-disabled') === 'true', hint: hint && getComputedStyle(hint).display !== 'none' };
});

// Tap the visible part of the fourth row, even when the list clips its lower edge. A locator click would
// scroll the button into view and hide the bug. The second touch must use the first one's exact coordinates.
test('phone: 伪击转杀 stays under the finger while its description is open', async () => {
  const { page, tap, centre } = await strategyMenu(() => {
    const w = window.__game.war, f = w.field;
    const me = f.side('att')[0], defender = f.side('def')[0], [x, y] = f.castle();
    [defender.x, defender.y] = [x, y];
    [me.x, me.y] = [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]].find(([cx, cy]) => f.inside(cx, cy) && !f.unitAt(cx, cy));
    for (const enemy of f.side('def').slice(1)) if (f.terr(enemy.x, enemy.y) === 3) enemy.gone = true;
    f.O(me.id).int = 80; f.pool.att = 30; w.clickCell(me.x, me.y);
  }, '&safe=20,0,0,12', '曹操');
  const list = page.locator('.ap-body.strats'), row = list.locator('[data-sid="6"]'), water = list.locator('[data-sid="4"]');
  try {
    for (const height of [346, 354, 360]) {
      await page.setViewportSize({ width: 780, height });
      for (const readWater of [false, true]) {
        await page.locator('.actpanel .ap-back').click();
        await page.locator('.unitpanel:not(.compare) .acts button', { hasText: '计略' }).first().click();
        await page.waitForTimeout(200); // the panel's entrance animation
        const bounds = await list.boundingBox(), label = await row.locator('span').boundingBox();
        const bottom = Math.min(label.y + label.height, bounds.y + bounds.height);
        assert.ok(bottom - label.y >= 2, `fourth row visible at height ${height}`);
        const pt = { x: label.x + label.width / 2, y: (label.y + bottom) / 2 };
        if (readWater) {
          assert.equal(await water.getAttribute('aria-disabled'), 'true');
          await tap(await centre(water));
          assert.match(await page.locator('.ap-info').innerText(), /^乱水/);
        }
        await tap(pt, 150);
        assert.match(await page.locator('.ap-info').innerText(), /^伪击转杀/);
        assert.deepEqual(await list.boundingBox(), bounds, `list moved at height ${height}`);
        assert.deepEqual(await row.locator('span').boundingBox(), label, `row moved at height ${height}`);
        await tap(pt);
        assert.equal(await page.locator('.actpanel.targets .ap-step span').last().innerText(), '伪击转杀');
        await page.locator('.actpanel .ap-back').click(); // back to the list
      }
    }
    assert.deepEqual(page.errors, []);
  } finally { await page.context().close(); }
});

test('phone: the first tap on a target on the map picks it, right after the quick second tap that chose the 计略', async () => {
  const { page, tap } = await choosing();
  try {
    const pt = await page.evaluate(() => { const w = window.__game.war, f = w.field, st = w.st; const e = f.alive.find((e) => e.side !== f.human && f.legal(st.sel, st.cast, e)); const c = w.screenOf(e.x, e.y); return { x: c.x, y: c.y }; });
    await tap(pt, 700);
    const s = await panel(page);
    assert.equal(s.confirm, true, 'one tap on the purple cell asks to cast');
    assert.equal(s.off, false); assert.match(s.go, /^施展/);
    assert.deepEqual(page.errors, []);
  } finally { await page.context().close(); }
});

test('phone: before a pick the panel says to tap the target, and the greyed 施展 lights the list; the row picks on one tap', async () => {
  const { page, tap, centre } = await choosing();
  try {
    let s = await panel(page);
    assert.equal(s.confirm, false);
    assert.equal(s.hint, true, 'the hint shows on a phone');
    assert.equal(s.off, true); assert.equal(s.go, '先点上面的目标');
    await tap(await centre(page.locator('.actpanel .ap-go')), 100);
    assert.equal(await page.evaluate(() => [...document.querySelectorAll('.actpanel [data-target]')].every((b) => b.classList.contains('nudge'))), true, 'the rows light up');
    assert.equal((await panel(page)).confirm, false, 'the greyed button picks nothing');
    await page.waitForTimeout(600);
    await tap(await centre(page.locator('.actpanel [data-target]').first()), 700);
    s = await panel(page);
    assert.equal(s.confirm, true); assert.equal(s.off, false); assert.match(s.go, /^施展/);
    assert.deepEqual(page.errors, []);
  } finally { await page.context().close(); }
});

// The phone tells every line of the war's record as a toast, top left under the status bar: with the 计略 panel open it stood on
// the panel's head (the caster's name, 全军机动力) for its 2.4 s, at every step (2026-11-18). It stands right of the panel, and
// under the target's card once one is picked.
test('phone: a toast stands clear of the 计略 panel and of the target\'s card', async () => {
  const { page, tap, centre } = await choosing();
  try {
    // The panel at its full height, as with several targets on a 360-high phone: its head then reaches up under the status bar.
    await page.setViewportSize({ width: 667, height: 360 }); await page.waitForTimeout(400);
    await page.addStyleTag({ content: 'body.phone .actpanel { min-height: calc(var(--vh) - var(--gt) - 40px - var(--gb)); }' });
    const told = async () => {
      await page.evaluate(async () => { (await import('./src/ui.js')).toast('选择火计的目标（紫色格或名单）', 6000); });
      await page.waitForTimeout(350);
      return page.evaluate(() => {
        const r = (q) => { const e = document.querySelector(q); if (!e || getComputedStyle(e).display === 'none') return null; const b = e.getBoundingClientRect(); return { l: b.left, t: b.top, r: b.right, b: b.bottom }; };
        return { toast: r('body > .toast'), panel: r('.actpanel'), card: r('.unitpanel.compare'), bar: r('.warbar, .hudbar, .topbar'), w: innerWidth, h: innerHeight };
      });
    };
    const apart = (a, b) => !a || !b || a.r <= b.l || b.r <= a.l || a.b <= b.t || b.b <= a.t;
    let s = await told();
    assert.ok(s.toast && s.panel, JSON.stringify(s));
    assert.ok(apart(s.toast, s.panel), `the toast off the panel while a target is chosen: ${JSON.stringify(s)}`);
    assert.ok(s.toast.l >= 0 && s.toast.r <= s.w && s.toast.t >= 0, `and on the screen: ${JSON.stringify(s)}`);
    await tap(await centre(page.locator('.actpanel [data-target]').first()), 700);
    s = await told();
    assert.ok(s.card, `the target's card is up: ${JSON.stringify(s)}`);
    assert.ok(apart(s.toast, s.panel), `the toast off the panel at the confirmation: ${JSON.stringify(s)}`);
    assert.ok(apart(s.toast, s.card), `and off the target's card: ${JSON.stringify(s)}`);
    assert.ok(s.toast.l >= 0 && s.toast.r <= s.w, `and on the screen: ${JSON.stringify(s)}`);
    assert.deepEqual(page.errors, []);
  } finally { await page.context().close(); }
});

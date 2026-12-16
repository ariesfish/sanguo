// The phone's war bar (D214, bili_20035525053@B站, 2026-12-12): in one line the enemy's 机动力, 兵 and 米 ran past the bar's end and
// were cut off on landscape phones under 780 wide (all of it at 568). On a phone it is two rows, the day over the turn and our figures
// over the enemy's: every figure inside the bar, the bar clear of ☰ 系统, and no taller than the toasts and the 攻击 / 计略 panel's head
// allow (they stand at --gt + 38px, src/phone.css).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startGame, newCampaign, closeMessages } from './game.mjs';

let game;
before(async () => { game = await startGame({ width: 568, height: 320 }); });
after(() => game?.close());

const SIZES = [[568, 320], [640, 320], [667, 360], [740, 360], [844, 390]];
const measure = (page) => page.evaluate(() => {
  const r = (q) => { const b = document.querySelector(q).getBoundingClientRect(); return { l: b.left, t: b.top, r: b.right, b: b.bottom }; };
  const bar = document.querySelector('.warbar'), gt = parseFloat(getComputedStyle(document.body).getPropertyValue('--gt'));
  return { bar: r('.warbar'), me: r('.warbar .side.me'), foe: r('.warbar .side.foe'), sys: r('.sysbtns'), sw: bar.scrollWidth, cw: bar.clientWidth, toastTop: gt + 38 };
});
const check = (s, where) => {
  assert.ok(s.sw <= s.cw, `${where}: nothing runs past the bar (${s.sw} > ${s.cw})`);
  for (const k of ['me', 'foe']) assert.ok(s[k].l >= s.bar.l && s[k].r <= s.bar.r, `${where}: ${k} inside the bar ${JSON.stringify(s)}`);
  assert.ok(s.bar.r <= s.sys.l, `${where}: clear of 系统 ${JSON.stringify(s)}`);
  assert.ok(s.bar.b <= s.toastTop, `${where}: under the toasts' line ${JSON.stringify(s)}`);
};

for (const view of ['flat', '3d']) {
  test(`phone (${view}): the war bar shows both sides' figures whole at every landscape width, deploying and on our turn`, async () => {
    const page = await game.open('&phone', { setup: (ctx) => ctx.addInitScript((v) => localStorage.setItem('hd2d-war-view', v), view) });
    try {
      await newCampaign(page, '刘备');
      await page.evaluate(() => {
        const { g, G, debug } = window.__game, home = g.factions[g.player].city, ids = g.cities[home].officers.slice(0, 3);
        for (const id of ids) g.officers[id].soldiers = 9999; // five-figure 兵 and 米: the widest the bar gets
        const to = G.roads(home).map((c) => g.cities[c]).find((c) => c.faction !== g.player && c.faction !== G.NONE && c.officers.length);
        debug.fieldWar(debug.setupWar(g, { from: home, to: to.id, ids, commander: ids[0], gold: 9999, rice: 99999 }), 'att');
      });
      await page.waitForFunction(() => window.__game.war?.finishDeploy && document.body.dataset.screen === 'war', null, { timeout: 30000 });
      assert.equal(await page.evaluate(() => document.body.classList.contains('flat2d')), view === 'flat', 'the view under test');
      const stop = closeMessages(page);
      try {
        await page.waitForTimeout(1500);
        for (const [w, h] of SIZES) { await page.setViewportSize({ width: w, height: h }); await page.waitForTimeout(250); check(await measure(page), `deploying ${w}×${h}`); }
        await page.evaluate(() => window.__game.war.finishDeploy());
        await page.waitForFunction(() => { const f = window.__game.war.field; return f.turn === f.human && !document.querySelector('.banner, .panel.msg'); }, null, { timeout: 30000 });
      } finally { stop(); }
      for (const [w, h] of SIZES) { await page.setViewportSize({ width: w, height: h }); await page.waitForTimeout(250); check(await measure(page), `our turn ${w}×${h}`); }
      assert.deepEqual(page.errors, []);
    } finally { await page.context().close(); }
  });
}

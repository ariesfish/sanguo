// 体力 bars are out of the officer's own 体力上限 (core/game.js maxHp), not the ROM template's hp. The record editor sets
// the cap (core/saveedit.js: editing 体力 moves 体力上限 with it), so an edited officer at full 体力 must show a full bar,
// and one at half his cap a half bar: the 单挑 name plate, the 3D war map's tag and the flat war map's plaque (2026-12-03,
// docs/dev/pitfalls/intended.md).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startGame, newCampaign } from './game.mjs';

let game;
before(async () => { game = await startGame(); });
after(() => game?.close());

const CAP = 40; // below every template hp in the duel pair and well below most
const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 1, `${msg}: ${a.toFixed(1)}% (want ${b}%)`);

test('the 单挑 name plate is full at the edited cap and half at half of it', async () => {
  const page = await game.open();
  await page.evaluate(() => { window.__game.debug.quickTactical(153, 191, 2, { human: 'a' }); });
  await page.waitForSelector('.tq-form', { timeout: 60000 });
  await page.locator('.tq-form').first().click(); await page.locator('.tq-deploy:not(.arming)').click();
  await page.waitForSelector('.tq-start button', { timeout: 30000 });
  await page.locator('.tq-start button:not(.arming)').click();
  const tpl = await page.evaluate(async (cap) => {
    const { setOfficer } = await import('./src/core/saveedit.js');
    const b = window.__tq, g = window.__game.g, out = {};
    for (const s of ['a', 'd']) { const X = b.side[s]; out[s] = window.__game.G.data().officers[X.id].hp; setOfficer(g, X.id, 'hp', cap); X.hp = X.o.hp; }
    b.side.d.hp = cap / 2; // the foe comes in hurt, at half his cap
    b.startDuel('a');
    return out;
  }, CAP);
  assert.ok(tpl.a > CAP && tpl.d > CAP, `template hp above the edited cap (${tpl.a}, ${tpl.d})`);
  await page.waitForSelector('.tq-dcard.foe', { timeout: 30000 });
  await page.waitForFunction((v) => document.querySelector('.tq-dcard.foe em')?.textContent === `体力 ${v}`, CAP / 2);
  const w = await page.evaluate(() => ['me', 'foe'].map((k) => parseFloat(document.querySelector(`.tq-dcard.${k} .tq-dbar i`).style.width)));
  near(w[0], 100, 'our general at his full (edited) 体力');
  near(w[1], 50, 'the foe at half his edited cap');
  assert.deepEqual(page.errors, []);
  await page.context().close();
});

// Opens a war of three of 曹操's generals on a neighbour after editing their 体力: the first at the cap, the second at half.
async function war(query) {
  const page = await game.open(query);
  await newCampaign(page, '曹操');
  const ids = await page.evaluate(async (cap) => {
    const { setOfficer } = await import('./src/core/saveedit.js');
    const { g, debug } = window.__game, cs = g.cities, k = 4;
    const from = cs.findIndex((c, i) => i !== k && c.officers.length > 2 && c.faction !== cs[k].faction && c.faction !== 0);
    const ids = cs[from].officers.slice(0, 3);
    setOfficer(g, ids[0], 'hp', cap); setOfficer(g, ids[1], 'hp', cap); g.officers[ids[1]].hp = cap / 2;
    debug.fieldWar(debug.setupWar(g, { from, to: k, ids, commander: ids[0], gold: 0, rice: Math.min(cs[from].rice, 600) }), 'att');
    return ids.slice(0, 2);
  }, CAP);
  await page.waitForFunction(() => document.body.dataset.screen === 'war' && window.__game.war?.finishDeploy, null, { timeout: 30000 });
  return { page, ids };
}

test('the 3D war map tag fills to the edited cap', async () => {
  const { page, ids } = await war('');
  await page.waitForTimeout(1500);
  const w = await page.evaluate((ids) => ids.map((id) => {
    const nm = window.__game.G.name(id), el = [...document.querySelectorAll('.tag')].find((e) => e.querySelector(':scope > b')?.textContent.replace('★', '') === nm);
    return el ? parseFloat(el.querySelector(':scope > u').style.getPropertyValue('--w')) : null;
  }), ids);
  near(w[0], 100, 'tag of the general at his full (edited) 体力');
  near(w[1], 50, 'tag of the general at half his edited cap');
  assert.deepEqual(page.errors, []);
  await page.context().close();
});

test('the flat war map plaque fills to the edited cap', async () => {
  const { page, ids } = await war('&flat');
  await page.waitForFunction((ids) => ids.every((id) => window.__game.war.flatDebug?.().plates.some((p) => p.id === id)), ids, { timeout: 30000 });
  const w = await page.evaluate((ids) => ids.map((id) => 100 * window.__game.war.flatDebug().plates.find((p) => p.id === id).hp), ids);
  near(w[0], 100, 'plaque of the general at his full (edited) 体力');
  near(w[1], 50, 'plaque of the general at half his edited cap');
  assert.deepEqual(page.errors, []);
  await page.context().close();
});

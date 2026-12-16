// 白兵 screen: the player's card stands over the player's own troops whichever side they fight on (the bug
// that shipped from 2026-10-24 to 2026-10-29 because every check fought as the attacker), and the round pace
// the speed buttons give.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { startGame, near } from './game.mjs';

let game;
before(async () => { game = await startGame(); });
after(() => game?.close());

// Opens 张飞 (153) vs 文丑 (191) on open ground with the player on `human`, past the formation picker.
async function open(human) {
  const page = await game.open();
  await page.evaluate((human) => { window.__game.debug.quickTactical(153, 191, 2, { human }); }, human);
  await page.waitForSelector('.tq-form', { timeout: 60000 });
  await page.locator('.tq-form').first().click(); await page.locator('.tq-deploy:not(.arming)').click();
  await page.waitForSelector('.tq-start button', { timeout: 30000 });
  return page;
}
// Which half of the screen an element's centre is on.
const half = (page, sel) => page.evaluate((sel) => { const r = document.querySelector(sel).getBoundingClientRect(); return r.left + r.width / 2 < innerWidth / 2 ? 'left' : 'right'; }, sel);

// Nothing may cover a general's head (devblog #94, 2026-11-03; a fixed height over him could not clear every figure):
// his tag lies at his feet like a squad's, under the lower half of his figure at any zoom, with its 将 chip.
test("a general's tag lies at his feet at every zoom", async () => {
  const page = await open('a');
  const gaps = () => page.evaluate(async () => {
    const THREE = await import('three'), v = window.__game.tview, cam = v.camera;
    return [...document.querySelectorAll('.tk.gen')].map((el) => {
      let g = null; v.scene.traverse((o) => { if (o.isCSS2DObject && o.element === el) g = o.parent; });
      const waist = new THREE.Vector3(0, 0.7, 0).applyMatrix4(g.matrixWorld).project(cam), bar = el.querySelector('.sb');
      const chip = parseFloat(getComputedStyle(bar, '::before').height), r = bar.getBoundingClientRect();
      return (r.top + r.height / 2 - chip / 2) - (0.5 - waist.y / 2) * innerHeight;
    });
  });
  for (const zoom of [0, -560, 1300]) {
    if (zoom) await page.evaluate((z) => window.__game.tview.zoom(z), zoom);
    await page.waitForTimeout(800);
    for (const gap of await gaps()) assert.ok(gap >= 0, `the tag starts ${(-gap).toFixed(1)}px above his waist`);
  }
  const chips = await page.evaluate(() => [...document.querySelectorAll('.tk.gen .sb')].map((b) => getComputedStyle(b, '::before').content));
  assert.deepEqual(chips, ['"将"', '"将"']);
  // The chip is no bigger than a squad's, or it covers the horse's hooves (the playtest of 2026-11-07).
  const sizes = await page.evaluate(() => [...document.querySelectorAll('.tk .sb')].map((b) => { const c = getComputedStyle(b, '::before'); return [c.width, c.height, c.fontSize].join(); }));
  assert.ok(sizes.length > 2);
  assert.equal(new Set(sizes).size, 1, sizes.join(' | '));
  await page.context().close();
});

for (const human of ['a', 'd']) {
  test(`the player's card is over the player's troops (player ${human === 'a' ? 'attacks' : 'defends'})`, async () => {
    const page = await open(human);
    // the player's side wears the 'attacker' look (as from the war map); its general's label is .tk.gen.attacker
    const card = await half(page, '.tq-card.me'), troops = await half(page, '.tk.gen.attacker');
    const foeCard = await half(page, '.tq-card.foe'), foeTroops = await half(page, '.tk.gen.defender');
    assert.equal(card, troops, 'player card and player troops');
    assert.equal(foeCard, foeTroops, 'enemy card and enemy troops');
    assert.equal(card, human === 'a' ? 'left' : 'right', 'the attacker stands on the left, as in the original');
    assert.deepEqual(page.errors, []);
    await page.context().close();
  });
}

// The two top cards are one size, whoever's name or troops are shorter (the right one used to shrink to its text).
test('the two top cards are the same size', async () => {
  const page = await open('a');
  const [l, r] = await page.$$eval('.tq-card', (els) => els.map((e) => { const b = e.getBoundingClientRect(); return [Math.round(b.width), Math.round(b.height)]; }));
  assert.deepEqual(l, r);
  await page.context().close();
});

// 爆炎 on the console (devblog #131, 2026-11-04): open under our other tactics, and no second throw until the first has
// done its damage on screen. Points are set past 24 by hand, as an edited 智力 gives them.
const tacticButton = (page, label) => page.locator('.tq-tac', { hasText: label });
const redraw = (page) => page.locator('.tq-speed .tq-btn', { hasText: '1×' }).click();
test('爆炎 stays open while our 咒缚 runs; the other tactics do not', async () => {
  const page = await open('a');
  await page.evaluate(() => { const S = window.__tq.side.a; S.tp = 24; S.fx.bind = 3; });
  await redraw(page);
  assert.equal(await tacticButton(page, '爆炎').isEnabled(), true);
  assert.equal(await tacticButton(page, '火矢').isEnabled(), false);
  assert.deepEqual(page.errors, []);
  await page.context().close();
});
test('a second 爆炎 waits until the first has landed', async () => {
  const page = await open('a');
  await page.evaluate(() => { window.__tq.side.a.tp = 24; });
  await redraw(page);
  const blast = tacticButton(page, '爆炎'), tp = () => page.evaluate(() => window.__tq.side.a.tp);
  await blast.click();
  await page.waitForFunction(() => window.__tq.side.a.tp === 12);
  assert.equal(await blast.isEnabled(), false, 'the console is shut while the throw plays');
  await page.evaluate(() => [...document.querySelectorAll('.tq-tac')].find((b) => b.textContent.includes('爆炎')).click()); // a double click's second half
  await page.waitForFunction(() => [...document.querySelectorAll('.tq-tac')].find((b) => b.textContent.includes('爆炎'))?.disabled === false, null, { timeout: 30000 });
  assert.equal(await tp(), 12, 'the click during the throw cast nothing');
  await blast.click();
  await page.waitForFunction(() => window.__tq.side.a.tp === 0, null, { timeout: 30000 });
  assert.deepEqual(page.errors, []);
  await page.context().close();
});

// An effect is on its mark from its first frame: 火矢's flames and arrows and 爆炎's ball used to be drawn one frame
// at the world origin, a blaze in the middle of the field, before their first animation step placed them.
test('no effect of 火矢 or 爆炎 is ever drawn at the middle of the field', async () => {
  const page = await open('d');
  const drawn = await page.evaluate(async () => {
    const G = window.__game, v = G.tview, r = G.debug.renderer, b = window.__tq, seen = [], render = r.render;
    let frames = 0;
    r.render = function (s, c) {
      if (s === v.scene) {
        frames++;
        s.traverse((o) => {
          const glow = o.isSprite && o.material.blending === 2, fx = o.isMesh && (o.geometry.type === 'BoxGeometry' || o.geometry.type === 'SphereGeometry') && o.parent?.parent === s;
          if ((glow || fx) && o.visible && !o.position.x && !o.position.z) seen.push(frames);
        });
      }
      return render.call(this, s, c);
    };
    const arc = b.live.find((u) => u.side === 'a' && u.kind === 'arc'), foe = b.live.find((u) => u.side === 'd' && u.kind !== 'gen');
    await v.play({ type: 'tactic', side: 'a', id: 'fire', ok: true }, {});
    await v.play({ type: 'attack', u: arc, t: foe, ranged: true, fire: true, dmg: 1 }, {});
    await v.play({ type: 'tactic', side: 'a', id: 'blast', ok: true, center: [8, 2], hits: [] }, {});
    r.render = render;
    return { frames, seen: seen.length };
  });
  assert.ok(drawn.frames > 10, `only ${drawn.frames} frames were watched`);
  assert.equal(drawn.seen, 0);
  await page.context().close();
});

// The 白兵 plays at half the rate its button reads (the playtest of 2026-10-29: the old 0.5× is 1×), so a round
// at the 4× button takes the original's 480 frames / 2 = 4 s, and at 1× 16 s.
test('a round at the 4× button lasts 4 s (16 s at 1×)', async () => {
  const page = await open('a');
  await page.locator('.tq-btn', { hasText: '4×' }).click();
  await page.locator('.tq-btn', { hasText: '自动' }).click();
  await page.evaluate(() => { const b = window.__tq; window.__rounds = []; let last = b.round; setInterval(() => { if (b.round !== last) { window.__rounds.push(performance.now()); last = b.round; } }, 20); });
  await page.locator('.tq-start button:not(.arming)').click();
  await page.waitForFunction(() => window.__rounds.length >= 4 || window.__tq.over, null, { timeout: 60000 });
  const t = await page.evaluate(() => window.__rounds);
  assert.ok(t.length >= 4, 'the battle lasted at least four rounds');
  const per = t.slice(1).map((x, i) => x - t[i]);
  for (const ms of per) assert.ok(near(ms, 4000, 0.3), `round took ${Math.round(ms)} ms`);
  await page.context().close();
});

// The field is painted as the war map (A2): one baked ground over its relief instead of the tile diorama,
// painted woods, banners planted at both edges, every squad on a base in its side's colour, and on 城战 the
// painted fortress walls.
const parts = (page) => page.evaluate(() => {
  const out = {}, looks = new Set();
  window.__game.tview.scene.traverse((o) => {
    if (o.userData.terrain) out.tiles = (out.tiles ?? 0) + 1;
    const p = o.userData.part; if (!p) return;
    out[p] = (out[p] ?? 0) + 1;
    if (p === 'base') looks.add(o.userData.look);
  });
  out.looks = [...looks].sort();
  return out;
});
for (const [t, name] of [[2, '平原'], [3, '河'], [5, '城']]) {
  test(`the ${name} field is the painted one`, async () => {
    const page = await game.open();
    await page.evaluate((t) => { window.__game.debug.quickTactical(153, 191, t, { human: 'a' }); }, t);
    await page.waitForSelector('.tq-form', { timeout: 60000 });
    await page.locator('.tq-form').first().click(); await page.locator('.tq-deploy:not(.arming)').click();
    await page.waitForSelector('.tq-start button', { timeout: 30000 });
    const p = await parts(page);
    assert.equal(p.ground, 1, 'one painted ground');
    assert.equal(p.tiles, undefined, 'no tile terrain');
    assert.equal(p.woods, 1, 'painted woods');
    assert.equal(p.banner, 4, 'two banners at each edge');
    assert.deepEqual(p.looks, ['attacker', 'defender'], 'squads stand on both sides\' bases');
    if (t === 3) assert.equal(p.water, 1, 'water over the pools');
    if (t === 5) assert.equal(p.walls, 1, 'the fortress walls');
    assert.deepEqual(page.errors, []);
    await page.context().close();
  });
}

// 城战 as the original draws it (2026-11-25): the wall cells rim two raised towers (城楼) and the defending archers'
// set (formation 4) stands on their decks to shoot down at the yard; the rim's gaps are stairs halfway up. Before,
// the walls stood on flat ground and the archers sat inside them, cut off at the waist.
test('on 城战 the defending archers stand on the towers\' decks', async () => {
  const page = await game.open();
  await page.evaluate(() => { window.__game.debug.quickTactical(153, 191, 5, { human: 'a' }); });
  await page.waitForSelector('.tq-form', { timeout: 60000 });
  await page.locator('.tq-form').first().click(); await page.locator('.tq-deploy:not(.arming)').click();
  await page.waitForSelector('.tq-start button', { timeout: 30000 });
  const r = await page.evaluate(async () => {
    const { towersOf, TOWER } = await import('./src/tacticalground.js'), b = window.__tq, T = towersOf(b.map, 16, 10);
    const kinds = Object.fromEntries(['deck', 'stair', 'wall'].map((k) => [k, [...T].filter(([, c]) => c.kind === k).map(([key]) => key)]));
    // each archer's figure by its tag (at its feet), matched to its cell by the board's x and y in world units
    const v = window.__game.tview, feet = [];
    v.scene.traverse((o) => { if (o.isCSS2DObject && o.element.matches('.tk.defender.arc')) feet.push(o.parent.position.clone()); });
    const archers = b.live.filter((u) => u.side === 'd' && u.kind === 'arc').map((u) => {
      const f = feet.find((p) => Math.abs(p.x - (u.x - 7.5)) < 0.01 && Math.abs(p.z - (u.y - 4.5)) < 0.01);
      return { at: `${u.x},${u.y}`, kind: T.get(`${u.x},${u.y}`)?.kind ?? 'yard', y: f?.y };
    });
    return { stairs: kinds.stair.sort(), deckH: TOWER.deck, archers };
  });
  assert.deepEqual(r.stairs, ['10,3', '10,7', '6,1', '6,9'], 'the rim\'s gaps are the stairs');
  const up = r.archers.filter((a) => a.kind === 'deck');
  assert.ok(up.length >= 6, `archers on the decks: ${JSON.stringify(r.archers)}`);
  for (const a of up) assert.ok(Math.abs(a.y - r.deckH) < 0.01, `archer at ${a.at} stands on the deck (${a.y})`);
  for (const a of r.archers.filter((x) => x.kind === 'yard')) assert.ok(a.y < 0.5, `archer at ${a.at} stands in the yard (${a.y})`);
  assert.deepEqual(page.errors, []);
  await page.context().close();
});

// The 单挑 plates stand over their riders as the 白兵 cards do: the attacker rides in from the left, so the
// player's plate is on the left when attacking and on the right when defending.
for (const human of ['a', 'd']) {
  test(`the player's 单挑 plate is over the player's rider (player ${human === 'a' ? 'attacks' : 'defends'})`, async () => {
    const page = await open(human);
    await page.locator('.tq-start button:not(.arming)').click();
    await page.evaluate(() => window.__tq.startDuel('a'));
    await page.waitForSelector('.tq-dcard.me', { timeout: 30000 });
    const plate = await half(page, '.tq-dcard.me'), foe = await half(page, '.tq-dcard.foe');
    const side = human === 'a' ? 'left' : 'right';
    assert.equal(plate, side, 'player plate');
    assert.notEqual(foe, side, 'enemy plate on the other side');
    assert.deepEqual(page.errors, []);
    await page.context().close();
  });
}

// A general already hurt in the 白兵 rides into the 单挑 on a short bar: the plate is out of his 体力 cap, not out of
// the 体力 he came in with (feedback: 书悦学英语@小红书, 2026-11-08 — 郭汜 at 24 showed a full bar).
test('a general hurt before the 单挑 enters it on a short HP bar', async () => {
  const page = await open('a');
  await page.locator('.tq-start button:not(.arming)').click();
  const cap = await page.evaluate(() => { const b = window.__tq; b.side.d.hp = 24; b.startDuel('a'); return window.__game.G.data().officers[b.side.d.id].hp; });
  await page.waitForSelector('.tq-dcard.foe', { timeout: 30000 });
  await page.waitForFunction(() => document.querySelector('.tq-dcard.foe em')?.textContent === '体力 24');
  const w = await page.evaluate(() => { const c = document.querySelector('.tq-dcard.foe'); return [c.querySelector('.tq-dbar i').style.width, c.querySelector('.tq-dbar').getBoundingClientRect().width, c.querySelector('.tq-dbar i').getBoundingClientRect().width]; });
  const pct = parseFloat(w[0]);
  assert.ok(pct < 50, `foe bar ${w[0]} should be short at 体力 24 (cap ${cap})`);
  assert.ok(Math.abs(pct - (100 * 24) / cap) < 0.5, `bar ${w[0]} = 24/${cap}`);
  const me = await page.evaluate(() => parseFloat(document.querySelector('.tq-dcard.me .tq-dbar i').style.width));
  assert.ok(me > 50, 'the unhurt side stays long');
  assert.deepEqual(page.errors, []);
  await page.context().close();
});

// The 单挑's 自动 switch (feedback T09): taking over in the beat before our automatic action gives the player
// that action — the menu shown answers clicks, and the AI's pick is not played under it (adversarial review R2).
test('taking over a 单挑 in the beat before our automatic action lets the player pick it', async () => {
  const page = await open('a');
  await page.locator('.tq-btn', { hasText: '自动' }).click();
  await page.locator('.tq-start button:not(.arming)').click();
  await page.evaluate(() => {
    const b = window.__tq; b.startDuel('a'); const d = b.duel, ai = d.aiCommand.bind(d);
    window.__aiFor = []; window.__took = false;
    d.aiCommand = (s) => { window.__aiFor.push({ s, took: window.__took }); return ai(s); };
    // press T the moment our automatic beat starts (the hint reads 自动应战…)
    const mo = new MutationObserver(() => {
      if (!window.__took && document.querySelector('.tq-hint')?.textContent === '自动应战…') {
        window.__took = true; mo.disconnect(); dispatchEvent(new KeyboardEvent('keydown', { key: 't' }));
      }
    });
    mo.observe(document.body, { subtree: true, childList: true, characterData: true });
  });
  await page.waitForSelector('.tq-duel-acts .dcmd:not([disabled])', { timeout: 30000 });
  await page.waitForTimeout(600); // past the beat: the AI must not have answered for us meanwhile
  assert.deepEqual(await page.evaluate(() => window.__aiFor.filter((x) => x.s === 'a' && x.took)), [], 'no AI pick for our side after the takeover');
  assert.ok(await page.locator('.tq-duel-acts .dcmd', { hasText: '牵制' }).isEnabled(), 'the menu is still up');
  await page.locator('.tq-duel-acts .dcmd', { hasText: '牵制' }).click();
  await page.waitForSelector('.tq-dlog p.me', { timeout: 30000 });
  assert.match(await page.locator('.tq-dlog p.me').first().textContent(), /牵制/, 'our general did what the player picked');
  assert.deepEqual(page.errors, []);
  await page.context().close();
});

// A 白兵 starts at the speed its buttons read: leaving one at 4× must not leave the next one playing at 4×
// under a 1× button (the shared 白兵 view kept the old rate; feedback T02, 2026-10-30).
test('the next 白兵 plays at the speed its button shows, not the last one\'s', async () => {
  const page = await open('a');
  await page.evaluate(() => { const v = window.__game.tview, set = v.setSpeed; window.__rates = []; v.setSpeed = (s) => { window.__rates.push(s); set.call(v, s); }; });
  await page.locator('.tq-btn', { hasText: '4×' }).click();
  await page.locator('.tq-start button:not(.arming)').click();
  await page.evaluate(() => { window.__tq.over = { why: 'time' }; });
  await page.locator('.tq-result button').click({ timeout: 30000 });
  await page.waitForFunction(() => !document.querySelector('.tq-result'));
  await page.evaluate(() => { window.__rates.length = 0; window.__game.debug.quickTactical(153, 191, 2, { human: 'a' }); });
  await page.waitForSelector('.tq-form', { timeout: 60000 });
  await page.locator('.tq-form').first().click(); await page.locator('.tq-deploy:not(.arming)').click();
  await page.waitForSelector('.tq-start button', { timeout: 30000 });
  const shown = await page.locator('.tq-speed .tq-btn.on').textContent(), rates = await page.evaluate(() => window.__rates);
  assert.equal(shown, '1×');
  assert.deepEqual(rates, [0.5], 'the view is set to the 1× button\'s rate (half speed) once, at the start');
  assert.deepEqual(page.errors, []);
  await page.context().close();
});

// The capture gate is on screen (devlog comment #29 of 2026-10-31: "看不见敌对武将血量，抓人容易打死"): both
// generals' plaques carry 体力 and the foe's card the gate, under it the bar reads 可擒 (with 第4回合起 before then), and the log tells once
// that 围 stops the squads striking him. A general of loyalty 100 never surrenders and has no gate; nor has the player's own, whom
// encirclement never takes (D213: the original rolls only for the computer's side).
test('the 白兵 shows each general\'s 体力 against the capture gate, and says once when he can be taken', async () => {
  const page = await open('a');
  await page.locator('.tq-btn', { hasText: '4×' }).click();
  await page.locator('.tq-start button:not(.arming)').click();
  const gate = await page.evaluate(() => { const b = window.__tq; b.side.d.hp = b.gen('d').hp = 20; return b.captureGate('d'); });
  assert.equal(gate, [45, 40, 30][await page.evaluate(() => window.__tq.g.level)]);
  await page.waitForFunction(() => document.querySelector('.tq-feed')?.textContent.includes('可能擒获'), null, { timeout: 60000 });
  const r = await page.evaluate(() => ({
    round: window.__tq.round, foe: document.querySelector('.tq-card.foe .tq-bar.hp').textContent, low: document.querySelector('.tq-card.foe .tq-bar.hp').classList.contains('low'),
    gates: document.querySelectorAll('.tq-card .tq-bar.hp .gate').length, mineGate: !!document.querySelector('.tq-card.me .tq-bar.hp .gate'),
    mineTip: document.querySelector('.tq-card.me .tq-bar.hp').title, mineGateV: window.__tq.captureGate('a'), plaques: [...document.querySelectorAll('.tk.gen i')].map((i) => i.dataset.n),
    told: [...document.querySelectorAll('.tq-feed p')].filter((p) => p.textContent.includes('可能擒获')).length,
    loyal: (() => { const b = window.__tq, o = b.side.d.o, l = o.loyalty; o.loyalty = 100; const v = b.captureGate('d'); o.loyalty = l; return v; })(),
  }));
  assert.match(r.foe, /可擒/); assert.ok(r.low, 'the bar turns gold');
  // no title on a pad or a touch: before round 4 the tag itself says from when
  assert.match(r.foe, r.round < 4 ? /可擒（第4回合起）/ : /可擒$/, `round ${r.round}: ${r.foe}`);
  assert.equal(r.gates, 1, 'only the foe\'s card marks the gate'); assert.equal(r.mineGate, false);
  assert.equal(r.mineGateV, null); assert.match(r.mineTip, /由你指挥/);
  assert.ok(r.plaques.every((n) => /^\d+/.test(n)), `plaques show 体力: ${r.plaques}`);
  assert.equal(r.told, 1, 'told once');
  assert.equal(r.loyal, null, 'loyalty 100: no gate');
  assert.deepEqual(page.errors, []);
  await page.context().close();
});

// The formation picker (暴力倾向@devblog, 2026-11-13): the field is the picture to choose by, so the title keeps to the top and the
// cards to the bottom, and with any formation pointed at every squad of ours and its troop chip stands in the clear gap between
// them, whichever side the player fights on and in the smallest window. The cards draw the squads this general really has, in
// their troop types' marks, the defender's on his own (right) side.
for (const [human, size] of [['a', [1280, 800]], ['d', [1280, 800]], ['d', [1024, 600]]]) {
  test(`the formation picker leaves every squad of ours in sight (${human === 'a' ? 'attacking' : 'defending'}, ${size.join('×')})`, async () => {
    const page = await game.open();
    await page.setViewportSize({ width: size[0], height: size[1] });
    await page.evaluate((human) => { window.__game.debug.quickTactical(153, 191, 2, { human }); }, human);
    await page.waitForSelector('.tq-form', { timeout: 60000 });
    const marks = await page.evaluate((human) => { const b = window.__tq ?? null; // not up yet: read the cards alone
      return [...document.querySelectorAll('.tq-form')].map((c) => ({ inf: c.querySelectorAll('.k-inf').length, arc: c.querySelectorAll('.k-arc').length, cav: c.querySelectorAll('.k-cav').length,
        gen: c.querySelectorAll('.gn').length, genRight: c.querySelector('.gn').getBoundingClientRect().left > c.querySelector('.tq-form-svg').getBoundingClientRect().left + c.querySelector('.tq-form-svg').getBoundingClientRect().width / 2 })); }, human);
    for (let i = 0; i < 4; i++) {
      await page.locator('.tq-form').nth(i).hover();
      await page.waitForTimeout(1600); // the men are made again and the camera settles
      const seen = await page.evaluate(() => {
        const top = document.querySelector('.tq-form-head').getBoundingClientRect().bottom, bottom = document.querySelector('.tq-form-foot').getBoundingClientRect().top;
        const tags = [...document.querySelectorAll('.tk')].filter((e) => e.offsetParent !== null && getComputedStyle(e).display !== 'none').map((e) => { const r = e.querySelector('.sb').getBoundingClientRect(); return { kind: e.className.split(' ')[2], x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
        const plates = [...document.querySelectorAll('.tq-vs-side')].filter((e) => getComputedStyle(e).display !== 'none').map((e) => e.getBoundingClientRect()); // the overlay takes no pointer: compare rectangles
        const hidden = tags.filter((t) => t.y < top || t.y > bottom || t.x < 24 || t.x > innerWidth - 24 || plates.some((r) => t.x > r.left && t.x < r.right && t.y > r.top && t.y < r.bottom));
        const wash = getComputedStyle(document.querySelector('.tq-formation')).backdropFilter;
        return { n: tags.length, kinds: Object.fromEntries(['inf', 'arc', 'cav', 'gen'].map((k) => [k, tags.filter((t) => t.kind === k).length])), hidden, wash, deploy: document.querySelector('.tq-deploy').getBoundingClientRect().bottom <= innerHeight };
      });
      assert.ok(seen.n >= 2, 'our men are on the field');
      assert.deepEqual(seen.hidden, [], `formation ${i}: every tag between the two bands`);
      assert.ok(seen.wash === 'none' || !seen.wash, 'nothing blurs the field');
      assert.ok(seen.deploy, '部署 is on the screen');
      assert.deepEqual({ inf: marks[i].inf, arc: marks[i].arc, cav: marks[i].cav, gen: marks[i].gen }, seen.kinds, `formation ${i}: the card draws the squads on the field, type by type`);
      assert.equal(marks[i].genRight, human === 'd', 'the general on his own side of the picture');
    }
    // the field under the picker takes the pointer as it does in the fight (the camera only): nothing is picked or deployed by it
    await page.locator('.tq-form').nth(1).click();
    await page.mouse.click(size[0] / 2, size[1] / 2); await page.mouse.wheel(0, 200); await page.waitForTimeout(300);
    assert.deepEqual(await page.evaluate(() => [document.querySelectorAll('.tq-formation').length, [...document.querySelectorAll('.tq-form')].findIndex((b) => b.classList.contains('on'))]), [1, 1], 'a click on the field neither deploys nor changes the pick');
    assert.deepEqual(page.errors, []);
    await page.context().close();
  });
}

// The tactic badges (暴力倾向@devblog, 2026-11-13): a running effect shows where it works. Our 强弩 on our archers' tags, our card and
// the 强弩 button (with the rounds left); the enemy's 咒缚 on our general's tag and our card, not on the caster's.
test('a running tactic wears its badge on the units, the card and the button it works on', async () => {
  const page = await open('d');
  await page.evaluate(() => { const b = window.__tq; for (const s of ['a', 'd']) b.side[s].tp = 40;
    const evs = [b.tactic('d', 'xbow')]; let e; do { b.side.a.fx = {}; b.side.a.tp = 40; e = b.tactic('a', 'bind'); } while (!e.ok); evs.push(e); b.events = evs; });
  await page.locator('.tq-start button:not(.arming)').click();
  await page.waitForFunction(() => document.querySelectorAll('.tk .fxs b').length >= 2 && document.querySelector('.tq-card.me .tq-fx .fx-bind'), null, { timeout: 30000 });
  await page.locator('.tq-btn', { hasText: '❚❚' }).click();
  const seen = await page.evaluate(() => {
    const b = window.__tq, tags = (sel) => [...document.querySelectorAll(sel)].filter((e) => e.offsetParent !== null);
    const fx = (card) => [...document.querySelectorAll(`.tq-card.${card} .tq-fx span`)].map((e) => e.textContent);
    const live = document.querySelector('.tq-tac.live');
    return { arc: tags('.tk.attacker.arc').map((e) => e.querySelector('.fxs')?.textContent ?? ''), inf: tags('.tk.attacker.inf').map((e) => e.querySelector('.fxs')?.textContent ?? ''),
      gen: tags('.tk.attacker.gen').map((e) => [e.querySelector('.fxs b')?.textContent, e.querySelector('.fxs b')?.dataset.n]), foe: tags('.tk.defender').map((e) => e.querySelector('.fxs')?.textContent ?? '').join(''),
      me: fx('me'), him: fx('foe'), live: live && [live.querySelector('b').textContent, live.querySelector('.tq-tac-live').textContent], liveBg: live && getComputedStyle(live.querySelector('.tq-tac-live')).backgroundColor, n: [b.side.d.fx.xbow, b.side.a.fx.bind] };
  });
  assert.ok(seen.arc.length && seen.arc.every((t) => t === '弩'), `every archer squad of ours wears 弩: ${seen.arc}`);
  assert.ok(seen.inf.every((t) => t === ''), 'the infantry wears none');
  assert.deepEqual(seen.gen, [['缚', String(seen.n[1])]], 'our bound general wears 缚 with the rounds left');
  assert.equal(seen.foe, '', 'the enemy, who cast the 咒缚, wears nothing');
  assert.deepEqual(seen.me, [`缚被咒缚 ${seen.n[1]}回合`, `弩强弩 ${seen.n[0]}回合`], 'our card: bound, and our 强弩');
  assert.deepEqual(seen.him, [], 'his card: nothing works on him');
  assert.deepEqual(seen.live, ['强弩', `${seen.n[0]}回合`], 'the 强弩 button wears the rounds left');
  assert.equal(seen.liveBg, 'rgb(122, 208, 255)', 'in 强弩\'s colour (4c309b25 had scoped the .fx-* colours to the effect tags: the corner went see-through)');
  // the badges go when the counters run out
  await page.evaluate(() => { const b = window.__tq; b.side.d.fx.xbow = 1; b.side.a.fx.bind = 1; b.side.a.tp = 0; b.queue = []; }); // tp 0: the AI casts nothing new at the round's end
  await page.locator('.tq-btn', { hasText: '继续' }).click();
  await page.waitForFunction(() => window.__tq.round >= 2 && !document.querySelector('.tk .fxs') && !document.querySelector('.tq-fx span') && !document.querySelector('.tq-tac.live'), null, { timeout: 30000 });
  assert.deepEqual(page.errors, []);
  await page.context().close();
});

// 骂倒's badge on the 单挑 plate (暴力倾向@devblog, 2026-11-13) reads the live counter, which drops as the cursed side's action starts.
test('the 单挑 plate wears 被骂倒 with the actions left, and drops it when the counter runs out', async () => {
  const page = await open('a');
  await page.evaluate(() => window.__tq.startDuel('a'));
  await page.locator('.tq-start button:not(.arming)').click();
  await page.waitForSelector('.tq-duel-acts .dcmd', { timeout: 30000 });
  assert.equal(await page.locator('.tq-dcard.me .tq-dfx').textContent(), '', 'none at first');
  const badge = () => page.evaluate(() => ({ text: document.querySelector('.tq-dcard.me .tq-dfx').textContent, foe: document.querySelector('.tq-dcard.foe .tq-dfx').textContent }));
  await page.evaluate(() => { const d = window.__tq.duel; d.curse.a = 3; d.side.a.hp = d.side.d.hp = 100; d.aiCommand = () => 'feint'; });
  for (let left = 2; left >= 0; left--) {
    await page.keyboard.press('2'); // 牵制: our action, then his, then our menu again with the counter one lower
    await page.waitForFunction((left) => document.querySelector('.tq-duel-acts .dcmd') && window.__tq.duel.curse.a === left, left, { timeout: 30000 });
    const b = await badge();
    assert.equal(b.text, left ? `骂被骂倒 ${left}次` : '', `with ${left} left the plate reads ${JSON.stringify(b.text)}`);
    assert.equal(b.foe, '', 'the foe wears none');
  }
  assert.deepEqual(page.errors, []);
  await page.context().close();
});

// 资料 stands as the screen does (暴力倾向@devblog, 2026-11-13): the attacker's sheet on the left and the defender's on the right, under
// their own plates, whichever side the player fights on; "ours first" put a defending player's sheet under the foe's plate.
test('the 资料 sheets stand on the sides their generals do when the player defends', async () => {
  const page = await open('d');
  const sheets = () => page.evaluate(() => [...document.querySelectorAll('.ocard-pair .ocard')].map((c) => ({ name: c.querySelector('.ocard-name').textContent, side: c.querySelector('.ocard-side')?.textContent,
    left: c.getBoundingClientRect().left + c.getBoundingClientRect().width / 2 < innerWidth / 2 })));
  const want = [{ name: '张飞', side: '敌军 · 攻方', left: true }, { name: '文丑', side: '我军 · 守方', left: false }];
  await page.locator('.tq-card.me .tq-face').click();
  await page.waitForSelector('.shade .ocard-pair');
  assert.equal(await half(page, '.tq-card.me'), 'right', 'the defending player\'s card is on the right');
  assert.deepEqual(await sheets(), want, '白兵: each sheet under its own card');
  await page.keyboard.press('Escape');
  await page.waitForSelector('.shade', { state: 'detached' });
  await page.evaluate(() => window.__tq.startDuel('a'));
  await page.locator('.tq-start button:not(.arming)').click();
  await page.waitForSelector('.tq-duel-acts .dcmd', { timeout: 30000 });
  assert.equal(await half(page, '.tq-dcard.me'), 'right', 'and so is his 单挑 plate');
  await page.keyboard.press('8');
  await page.waitForSelector('.shade .ocard-pair');
  assert.deepEqual(await sheets(), want, '单挑: each sheet under its own plate');
  assert.deepEqual(page.errors, []);
  await page.context().close();
});

// 资料 (feedback R09, 2026-11-02): a click on either portrait shows both generals' particulars with this battle's numbers,
// the battle holds meanwhile and goes on as it was; in a 单挑, 资料 (or 8) looks without spending the action.
test('the 白兵 portraits and the 单挑 资料 show both generals and spend nothing', async () => {
  const page = await open('a');
  await page.locator('.tq-start button:not(.arming)').click(); // running
  await page.locator('.tq-card.foe .tq-face').click();
  await page.waitForSelector('.shade .ocard-pair');
  const seen = await page.evaluate(() => ({ cards: [...document.querySelectorAll('.ocard-pair .ocard-name')].map((e) => e.textContent), paused: document.body.classList.contains('tq-detail'),
    top: (() => { const r = document.querySelector('.shade .modal').getBoundingClientRect(), el = document.elementFromPoint(r.left + r.width / 2, r.top + 20); return !!el?.closest('.shade'); })() }));
  assert.deepEqual(seen.cards, ['张飞', '文丑'], 'the attacker on the left, the defender on the right');
  assert.ok(seen.paused, 'the battle holds while it is open');
  assert.ok(seen.top, 'the dialog stands above the 白兵 HUD');
  await page.keyboard.press('Escape');
  await page.waitForSelector('.shade', { state: 'detached' });
  assert.equal(await page.evaluate(() => document.body.classList.contains('tq-detail')), false, 'and goes on as it was');
  // a 单挑 with the player at the menu
  await page.locator('.tq-btn', { hasText: '❚❚' }).click();
  await page.evaluate(() => window.__tq.startDuel('a'));
  await page.locator('.tq-btn', { hasText: '继续' }).click();
  await page.waitForSelector('.tq-duel-acts .dcmd', { timeout: 30000 });
  const before = await page.evaluate(() => ({ log: document.querySelectorAll('.tq-dlog p').length, hp: window.__tq.duel.side.a.hp }));
  await page.locator('.tq-duel-acts .dcmd', { hasText: '资料' }).click();
  await page.waitForSelector('.shade .ocard-pair');
  assert.deepEqual(await page.locator('.ocard-pair .ocard-name').allTextContents(), ['张飞', '文丑']);
  await page.keyboard.press('Escape');
  await page.waitForSelector('.shade', { state: 'detached' });
  await page.keyboard.press('8');
  await page.waitForSelector('.shade .ocard-pair');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);
  const after = await page.evaluate(() => ({ log: document.querySelectorAll('.tq-dlog p').length, hp: window.__tq.duel.side.a.hp, menu: !!document.querySelector('.tq-duel-acts .dcmd:not([disabled])') }));
  assert.deepEqual(after, { ...before, menu: true }, 'no action was taken; the same menu is up');
  assert.deepEqual(page.errors, []);
  await page.context().close();
});

// D29 (2026-11-09): the buttons must show the chance the rules really give, on either seat. `bank23:$B8D3` adds 20 to
// the striker's hit roll and 3/10 to his damage while his own 骂倒 counter runs, for 攻击, 牵制 and 舍身 alike, and the
// roll is the original's table roll (2026-11-14: 舍身 lands 36.7%, not 30%). A 骂倒 on the other man changes nothing of ours.
for (const human of ['a', 'd']) test(`the 攻击, 牵制 and 舍身 buttons show the chance each really has (player on ${human})`, async () => {
  const foe = human === 'a' ? 'd' : 'a';
  // Opens the 单挑 with the given 骂倒 counters set before the first action, and reads our menu once it is up.
  const read = async (mine, his) => {
    const page = await open(human);
    await page.locator('.tq-start button:not(.arming)').click();
    await page.evaluate(([human, foe, mine, his]) => { const b = window.__tq; b.startDuel(human); b.duel.curse[human] = mine; b.duel.curse[foe] = his; }, [human, foe, mine, his]);
    await page.waitForSelector('.tq-duel-acts .dcmd', { timeout: 30000 });
    const seen = await page.evaluate(([human, foe]) => {
      const d = window.__tq.duel, btns = [...document.querySelectorAll('.tq-duel-acts .dcmd')], out = {};
      // every place the table cursor can stand, through the rules themselves, on a copy of the two generals
      for (const [i, cmd] of ['attack', 'feint', 'desperate'].entries()) {
        let lands = 0;
        for (let v = 0; v < 256; v++) {
          const side = { a: { ...d.side.a, hp: 99 }, d: { ...d.side.d, hp: 99 } }, c = new d.constructor(side, () => v);
          c.curse = { ...d.curse }; lands += c.act(human, cmd).hit ? 1 : 0;
        }
        out[cmd] = { text: btns[i].querySelector('small').textContent, title: btns[i].title, pct: Math.round(lands / 2.56) };
      }
      return { ...out, base: d.hitChance(human), mine: d.curse[human], his: d.curse[foe],
        schemes: btns.filter((e) => /说得|骂倒/.test(e.textContent)).map((e) => e.disabled) };
    }, [human, foe]);
    assert.deepEqual(page.errors, []);
    await page.context().close();
    return seen;
  };
  const calm = await read(0, 0);
  assert.ok(calm.attack.pct > calm.base, `the table roll lands more often than the matrix ${calm.base}: ${calm.attack.pct}`);
  assert.equal(calm.attack.text, `命中 ${calm.attack.pct}%`);
  assert.equal(calm.feint.pct, 100); assert.equal(calm.feint.text, '必中·1/3伤');
  assert.equal(calm.desperate.pct, 37); assert.equal(calm.desperate.text, '37%·2倍伤');
  const cursed = await read(3, 0); // our counter drops by one as our action starts
  assert.equal(cursed.mine, 2); assert.deepEqual(cursed.schemes, [true, true]);
  assert.ok(cursed.attack.pct < calm.attack.pct);
  assert.equal(cursed.attack.text, `命中 ${cursed.attack.pct}%伤害 +30%`, 'the button shows what the rules give');
  assert.match(cursed.attack.title, new RegExp(`命中由 ${calm.attack.pct}% 降为 ${cursed.attack.pct}%，命中后伤害加三成，还有 2 次出手`));
  assert.equal(cursed.feint.pct, 84); assert.equal(cursed.feint.text, '84%·1/3伤伤害 +30%');
  assert.equal(cursed.desperate.pct, 14); assert.equal(cursed.desperate.text, '14%·2倍伤伤害 +30%');
  assert.match(cursed.desperate.title, /命中由 37% 降为 14%/);
  const worn = await read(1, 0); // the last count runs out as this action starts
  assert.equal(worn.mine, 0); assert.deepEqual([worn.attack.text, worn.feint.text, worn.desperate.text], [calm.attack.text, calm.feint.text, calm.desperate.text]);
  const his = await read(0, 9); // his counter is his own: it weakens his aim and hardens his blows, not ours
  assert.ok(his.his > 0); assert.deepEqual([his.attack, his.feint, his.desperate], [calm.attack, calm.feint, calm.desperate]);
});

test('every 单挑 rider has the strips his horse wheels round through', () => {
  const dir = new URL('../assets/ai/sprites/duel/', import.meta.url), read = (f) => JSON.parse(readFileSync(new URL(f, dir)));
  const keys = read('index.json'), views = ['quarter_front_1', 'quarter_back_1', 'quarter_flee_1', 'loose_quarter_1', 'loose_front_1'];
  // Side strips only, never the sheets beside one; a key may itself hold a '-' (attacker-spear, defender-sword: the armed generic looks).
  assert.ok(keys.length && keys.every((k) => !/-(turn|wheel|c|spin|leap)$/.test(k)), 'the index holds side strips only');
  for (const k of keys) {
    for (const f of views) assert.ok(read(`${k}-wheel.json`).frames.includes(f), `${k}-wheel: ${f}`);
    for (const f of ['front_walk_1', 'back_walk_1']) assert.ok(read(`${k}-turn.json`).frames.includes(f), `${k}-turn: ${f}`);
  }
});

// PERF-05: the chosen formation redeploys the same battle on the ground the picker stood on, so the ground stays and only
// the men are made again; the next 白兵 on that terrain and place lays the kept bake; ten more leave the GPU resources level.
test('a formation pick keeps the ground and makes the men again; the same field again reuses its bake, with no growth', async () => {
  const page = await game.open();
  const probe = () => page.evaluate(() => {
    const v = window.__game.tview; let ground = null; v.scene.traverse((o) => { if (o.userData.part === 'ground') ground = o; });
    const tags = document.querySelectorAll('.tk').length, m = window.__game.debug.renderer.info.memory;
    window.__ids ??= new WeakMap(); window.__n ??= 0;
    const id = (o) => o && (window.__ids.get(o) ?? (window.__ids.set(o, ++window.__n), window.__n));
    return { ground: id(ground), tex: id(ground?.material.map), tags, geometries: m.geometries, textures: m.textures };
  });
  const fight = async (pick) => {
    await page.evaluate(() => { window.__qt = false; window.__game.debug.quickTactical(153, 191, 2, { human: 'a', month: 2, city: 12 }).then(() => { window.__qt = true; }); });
    await page.waitForSelector('.tq-form', { timeout: 60000 });
    const before = await probe();
    await page.locator('.tq-form').nth(pick).click(); await page.locator('.tq-deploy:not(.arming)').click();
    await page.waitForSelector('.tq-start button', { timeout: 30000 });
    const after = { ...(await probe()), ...(await page.evaluate(() => ({ units: window.__tq.units.length, own: window.__tq.units.filter((u) => u.side === 'a').length }))) };
    await page.evaluate(() => { window.__tq.over ||= { why: 'time' }; }); await page.locator('.tq-start button:not(.arming)').click();
    await page.locator('.tq-result .tq-btn', { hasText: '返回战场' }).click({ timeout: 60000 });
    await page.waitForFunction(() => window.__qt, null, { timeout: 30000 });
    return { before, after };
  };
  const first = await fight(2);
  assert.equal(first.after.ground, first.before.ground, 'the ground mesh stays through the pick');
  // while the formation is chosen only our men stand on the field, as in the original (src/tacticalhud.js redeploy)
  assert.equal(first.before.tags, first.after.own, 'only our squads are on the field during the pick');
  assert.equal(first.after.tags, first.after.units, 'every squad of both sides has its tag after the pick, none left over');
  const second = await fight(1);
  assert.notEqual(second.before.ground, first.after.ground, 'a new battle lays its own ground mesh');
  assert.equal(second.before.tex, first.after.tex, 'on the kept bake');
  const level = await probe();
  for (let i = 0; i < 4; i++) await fight(i % 4);
  const end = await probe();
  assert.ok(end.geometries <= level.geometries + 2 && end.textures <= level.textures + 2, `GPU resources level: ${JSON.stringify({ level, end })}`);
  assert.deepEqual(page.errors, []);
  await page.context().close();
});

// Shader prewarm (2026-11-07): a 白兵 field compiles its shaders while the cut-in still covers it (app.js prewarm), so its first
// frame no longer stops to compile them (15 programs on a cold field before, a 150–350 ms frame); the loop draws nothing meanwhile.
// 爆炎's bomb, explosion, flash, shockwave and scorch (src/blastfx.js) are compiled with the field: the first throw
// makes no shader program of its own, which would stall the frame it lands on.
test('the first 爆炎 makes no new shader program', async () => {
  const page = await open('a');
  await page.evaluate(() => { window.__tq.side.a.tp = 24; });
  await page.locator('.tq-speed .tq-btn', { hasText: '1×' }).click();
  await page.locator('.tq-tac', { hasText: '爆炎' }).click();
  await page.waitForFunction(() => window.__tq.side.a.tp === 12);
  const before = await page.evaluate(() => window.__game.debug.renderer.info.programs.length);
  // the console opens again once the blast has played; the smoke and the scorch go on a while after
  await page.waitForFunction(() => [...document.querySelectorAll('.tq-tac')].find((b) => b.textContent.includes('爆炎'))?.disabled === false, null, { timeout: 30000 });
  await page.waitForTimeout(2500);
  const after = await page.evaluate(() => window.__game.debug.renderer.info.programs.length);
  assert.equal(after, before, `programs ${before} → ${after}`);
  assert.deepEqual(page.errors, []);
  await page.context().close();
});

test('a new 白兵 field has its shaders compiled before its first frame', async () => {
  const page = await game.open();
  await page.evaluate(() => {
    const { post, renderer } = window.__game.debug, render = post.render.bind(post), n = () => renderer.info.programs.length;
    window.__pw = { start: n(), frames: [] };
    post.render = () => { const a = n(); render(); window.__pw.frames.push([a, n()]); };
    window.__game.debug.quickTactical(153, 191, 2, { human: 'a', month: 7, city: 30 });
    window.__pw.armed = window.__pw.frames.length; // frames from here on draw the new field
  });
  await page.waitForSelector('.tq-form', { timeout: 60000 });
  const r = await page.evaluate(() => { const p = window.__pw, first = p.frames[p.armed]; return { start: p.start, first, frames: p.frames.length - p.armed }; });
  assert.ok(r.first, `a frame was drawn: ${JSON.stringify(r)}`);
  assert.ok(r.first[0] > r.start + 5, `the field's programs were made before its first frame: ${JSON.stringify(r)}`);
  assert.ok(r.first[1] - r.first[0] <= 5, `its first frame makes at most a few: ${JSON.stringify(r)}`);
  assert.deepEqual(page.errors, []);
  await page.context().close();
});

// D38 (水星记丶@小红书, 2026-11-10): a rider who cuts down the squad in his way spends his second action riding on, as in
// the original. The rules moved him, but the fall back from the blow was still running when the step began and pulled
// his figure onto the cell he had left. Played back to back, as the HUD does when the round's beats are short.
test('a rider who kills with his first action is seen on the cell his second action takes him to', async () => {
  for (const human of ['a', 'd']) {
    const page = await open(human);
    const runs = await page.evaluate(async (side) => {
      const b = window.__tq, v = window.__game.tview, foe = side === 'a' ? 'd' : 'a', sleep = (ms) => new Promise((r) => setTimeout(r, ms)), out = [];
      for (const [speed, kills] of [[2, true], [4, true], [0.5, true], [2, false]]) {
        b.map = Array.from({ length: 10 }, () => Array(16).fill(0)); b.over = null; b.r = () => 0;
        for (const s of ['a', 'd']) { b.side[s].o.army = 'plain'; b.side[s].F = 78; }
        b.side[side].cmd.cav = 'advance';
        const cav = { side, kind: 'cav', idx: 1, x: side === 'a' ? 7 : 8, y: 5, hp: 100 };
        const target = { side: foe, kind: 'inf', idx: 1, x: side === 'a' ? 8 : 7, y: 5, hp: kills ? 1 : 100 };
        b.units = [{ side: 'a', kind: 'gen', idx: 0, x: 2, y: 5, hp: 99 }, { side: 'd', kind: 'gen', idx: 0, x: 13, y: 5, hp: 99 }, cav, target];
        b.buildQueue(); b.queue = b.queue.slice(b.queue.indexOf(cav));
        v.build(b, { a: 'attacker', d: 'defender' }); v.setSpeed(speed / 2);
        let group; v.scene.traverse((o) => { if (o.isCSS2DObject && o.element.matches(`.tk.${side === 'a' ? 'attacker' : 'defender'}.cav`)) group = o.parent; });
        const e1 = b.step(); await v.play(e1, {});
        const e2 = b.step(); await v.play(e2, {});
        await v.settle(); await sleep(900 / speed);
        out.push({ speed, kills, events: [e1.type + (e1.kill ? ':kill' : ''), e2.type], model: [cav.x, cav.y], seen: [group.position.x + 7.5, group.position.z + 4.5] });
      }
      return out;
    }, human);
    for (const r of runs) {
      assert.deepEqual(r.events, r.kills ? ['attack:kill', 'move'] : ['attack', 'attack'], `${human} ${r.speed}×: the fixture's two actions`);
      assert.ok(near(r.seen[0], r.model[0], 0.02) && near(r.seen[1], r.model[1], 0.02), `${human} ${r.speed}×${r.kills ? '' : ' (no kill)'}: drawn at ${r.seen}, the rules have him at ${r.model}`);
    }
    assert.deepEqual(page.errors, []);
    await page.context().close();
  }
});

// D204 (playtest, 2026-12-01): a rider's two actions on the foe's general, paused with the real Space key, ordered with the real 包围
// button. The rules settle a blow when it is chosen, but the bar shows it when it lands: a pause pressed in between is
// remembered and taken once the blow has landed and the field has stopped, and the button takes the press at once (a
// killing blow ends the fight, so the button is all the player sees of it). The original, from the same frame: pressed
// before the second action the order still changes it; pressed later the second blow lands first (docs/白兵骑兵连击暂停_交接_2026-12-01.md).
// press: 'early' (as the first blow lands), 'late' (as the second is struck), 'toggle' (paused and taken back as the first lands,
// then pressed as the second is struck: Codex R1), 'profile' (the foe's portrait as the second is struck, then ▶ 继续 before
// the sheet is up: R3). The log's 'resume' is the resuming press itself, noted before it is sent (R4).
async function d204(page, { hp, press, speed = 1 }) {
  await page.waitForSelector('.tq-start button:not(.arming)');
  return page.evaluate(async ({ hp, press, speed }) => {
    const b = window.__tq, v = window.__game.tview, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), t0 = performance.now(), log = [];
    const bar = () => +document.querySelector('.tq-card.foe .tq-bar.hp span').firstChild.textContent.match(/体 (-?\d+)/)[1];
    const btn = () => document.querySelector('.tq-ctrl > .tq-btn');
    const sheet = () => !!document.querySelector('.shade .ocard-pair');
    const state = () => ({ hp: b.side.d.hp, bar: bar(), paused: document.body.classList.contains('tq-detail'), btn: btn().textContent, pending: btn().classList.contains('pending'), sheet: sheet() });
    const note = (tag, x = {}) => log.push({ tag, ms: Math.round(performance.now() - t0), ...state(), ...x });
    const space = (tag = 'space') => { note(tag); dispatchEvent(new KeyboardEvent('keydown', { code: 'Space', key: ' ', bubbles: true })); note(`${tag}:after`); };
    b.map = Array.from({ length: 10 }, () => Array(16).fill(0)); b.r = () => 0;
    for (const s of ['a', 'd']) b.side[s].o.army = 'plain';
    b.side.a.F = 50; b.side.d.eq = { ...b.side.d.eq, def: 5 }; b.side.d.hp = hp;
    for (const k of Object.keys(b.side.a.cmd)) b.side.a.cmd[k] = 'advance';
    for (const k of Object.keys(b.side.d.cmd)) b.side.d.cmd[k] = 'wait';
    const cav = { side: 'a', kind: 'cav', idx: 1, x: 7, y: 5, hp: 100 };
    b.units = [{ side: 'a', kind: 'gen', idx: 0, x: 1, y: 2, hp: b.side.a.hp }, { side: 'd', kind: 'gen', idx: 0, x: 8, y: 5, hp }, cav];
    b.buildQueue(); b.queue = b.queue.slice(b.queue.indexOf(cav));
    v.build(b, { a: 'attacker', d: 'defender' });
    if (speed !== 1) [...document.querySelectorAll('.tq-speed .tq-btn')].find((e) => e.textContent === `${speed}×`).click();
    const field = new Set(v.scene.children); // what stands on the field; anything added to the scene after it is a blow's effect
    // What a still field means here (R2): where the two squads and every man in them stand in the world (a man's offset in his
    // squad may take up the squad's last step a frame late, which does not move him), and the blows' effects: the damage
    // numbers, sparks, slash and dust, each with its place, size, opacity and particles (Codex round 2: 2× and 4×).
    const groups = []; v.scene.traverse((o) => { if (o.isCSS2DObject && o.element.matches('.tk.attacker.cav, .tk.defender.gen')) groups.push(o.parent); });
    const at = () => {
      const p = []; groups.forEach((g, i) => { let j = 0; g.traverse((o) => p.push(`${i}.${j++}.${o.type} ${o.getWorldPosition(new o.position.constructor()).toArray().map((x) => x.toFixed(4))}`)); });
      for (const fx of v.scene.children.filter((o) => !field.has(o))) fx.traverse((o) => {
        const pos = o.geometry?.attributes?.position, sum = pos ? pos.array.reduce((a, x) => a + x, 0).toFixed(3) : '';
        p.push(`fx ${o.type}${o.isCSS2DObject ? `.${o.element.className}` : ''} ${o.getWorldPosition(new o.position.constructor()).toArray().map((x) => x.toFixed(4))} ${o.scale.toArray().map((x) => x.toFixed(3))} ${o.material?.opacity?.toFixed?.(3) ?? ''}${o.isCSS2DObject ? o.element.style.opacity : ''} ${sum}`);
      });
      return p;
    };
    const step = b.step.bind(b), play = v.play.bind(v);
    let n = 0, firstLanded = null;
    b.step = () => { const ev = step(); if (ev) note('step', { type: ev.type, who: ev.u?.kind, dmg: ev.dmg, cmd: b.side.a.cmd.cav }); return ev; };
    v.play = async (ev, hooks) => {
      const cavBlow = ev?.type === 'attack' && ev.u === cav ? ++n : 0;
      if (cavBlow === 2 && (press === 'late' || press === 'toggle')) space(); // the second blow chosen, its stroke not yet landed
      if (cavBlow === 2 && press === 'profile') {
        document.querySelector('.tq-card.foe .tq-face').click(); note('portrait');
        await sleep(150); btn().click(); note('continue'); // ▶ 继续 while the sheet waits for the blow
      }
      await play(ev, { ...hooks, update: () => { hooks.update?.(); if (cavBlow) note('land', { blow: cavBlow }); } });
      if (cavBlow === 1) firstLanded?.();
      if (cavBlow === 2 && press === 'duel') { // R5: the blow's damage number still up as the generals go into a 单挑
        let marked = 0; v.scene.traverse((o) => { if (o.isCSS2DObject && o.element.classList.contains('dmg')) { o.element.dataset.d204 = 'old'; marked++; } });
        note('marked', { marked }); b.startDuel('a');
      }
    };
    new MutationObserver(() => note(document.body.classList.contains('tq-detail') ? 'paused' : 'unpaused')).observe(document.body, { attributes: true, attributeFilter: ['class'] });
    const landed = new Promise((r) => (firstLanded = r));
    document.querySelector('.tq-start button').click();
    const until = async (f, ms = 8000) => { const end = performance.now() + ms; while (!f() && performance.now() < end) await sleep(20); return f(); };
    if (!(await Promise.race([landed.then(() => true), sleep(15000)]))) return { log, over: b.over, result: 'the first blow never landed' };
    await sleep(50); // the loop is past the blow's play, the rider still falling back to his cell
    if (press === 'early') space();
    if (press === 'toggle') { space(); await sleep(60); space('cancel'); }
    if (press === 'duel') {
      // Each wait must be met, or the run says which was not (Codex R6): the field is back only once the 单挑's pull back and cut
      // are over, its squads' tags in the page again and the cut-in's mask down, not when the HUD drops .dueling.
      const fail = (why) => { b.step = step; v.play = play; return { log, over: b.over, result: why }; };
      const tags = () => document.querySelectorAll('.tk').length;
      if (!(await until(() => document.querySelector('.tq-duel-acts .dcmd'), 30000))) return fail('no 单挑 menu');
      note('duel', { tags: tags() });
      const old = () => { let n = 0; v.scene.traverse((o) => { if (o.isCSS2DObject && o.element.dataset.d204) n++; }); return n + document.querySelectorAll('[data-d204]').length; };
      note('in-duel', { old: old() });
      if (!(await until(() => { if (!b.duel) return true; [...document.querySelectorAll('.tq-duel-acts .dcmd')].find((e) => e.textContent.includes('退却') && !e.disabled)?.click(); return false; }, 40000))) return fail('the 退却 never ended the 单挑');
      note('retreated', { tags: tags() });
      if (!(await until(() => document.getElementById('cine')?.hidden && tags() >= 3, 20000))) return fail('the field never came back');
      for (const ms of [0, 300, 700]) { await sleep(ms); note('back', { old: old(), tags: tags(), mask: !document.getElementById('cine')?.hidden }); }
      b.step = step; v.play = play;
      return { log, over: b.over, result: null };
    }
    if (press === 'profile') {
      await until(sheet);
      const open = log.length; await sleep(1500); note('sheet-held', { from: open });
      dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); note('closed');
      await until(() => log.filter((e) => e.tag === 'step').length >= 3, 6000); await sleep(300); note('after');
    } else {
      await until(() => state().paused || document.querySelector('.tq-result'));
      if (state().paused) {
        const frame = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))); // as drawn, not between a tween's step and update()
        await frame(); const still = at(); await sleep(600); await frame();
        const now = at(); note('held', { moved: now.join() !== still.join(), what: now.map((x, i) => x !== still[i] ? `${still[i]} → ${x}` : null).filter(Boolean).slice(0, 4), n: now.filter((x, i) => x !== still[i]).length, of: now.length, fx: now.filter((x) => x.startsWith('fx')).length, fxBefore: still.filter((x) => x.startsWith('fx')).length });
        document.querySelector('.tq-row[data-kind="cav"] .tq-cmd[aria-label="包围"]').click(); note('order', { cmd: b.side.a.cmd.cav });
        await sleep(300); space('resume');
        await until(() => log.filter((e) => e.tag === 'step').length >= 3 || b.over, 6000);
        await sleep(400); note('after');
      } else await sleep(300);
    }
    b.step = step; v.play = play;
    return { log, over: b.over, result: document.querySelector('.tq-result h2')?.textContent ?? null };
  }, { hp, press, speed });
}
// The log's entries, by tag; at(tag) is the first one's index, which must be there.
const steps = (r) => r.log.filter((e) => e.tag === 'step');
const where = (r) => (tag, f = () => true) => { const i = r.log.findIndex((e) => e.tag === tag && f(e)); assert.ok(i >= 0, `no ${tag} in ${JSON.stringify(r.log)}`); return i; };
// Between the pause and the resuming press no action is taken; after it, the next squad (our general) moves (R4).
function heldUntilResumed(r, from) {
  const at = where(r), paused = at('paused', (e) => r.log.indexOf(e) > from), resume = at('resume');
  const between = r.log.slice(from + 1, resume).filter((e) => e.tag === 'step');
  assert.deepEqual(between, [], `no action from the blow under way to the resuming press: ${JSON.stringify(r.log)}`);
  const next = r.log.slice(resume).find((e) => e.tag === 'step');
  assert.ok(next && next.who === 'gen' && next.type === 'move', `after the resume our general goes next: ${JSON.stringify(next)}`);
  return { paused: r.log[paused], held: r.log[at('held')] };
}

test('D204: a pause pressed between a rider\'s two actions lets 包围 change his second one', async (t) => {
  const page = await open('a');
  const r = await d204(page, { hp: 35, press: 'early' });
  t.diagnostic(JSON.stringify(r));
  const s = steps(r), at = where(r);
  assert.equal(s[0].type, 'attack'); assert.equal(s[0].dmg, 20, `the fixture's blow: ${JSON.stringify(r.log)}`);
  // pressed as the first blow lands, while he falls back to his cell: the pause comes before his second action
  const sp = r.log[at('space:after')], pause = at('paused', (e) => e.ms > sp.ms), second = at('step', (e) => e.ms > s[0].ms);
  assert.ok(sp.bar === 15 && sp.btn.includes('继续'), `the press shows at once, the bar showing the first blow: ${JSON.stringify(sp)}`);
  assert.ok(r.log[pause].bar === 15 && pause < at('resume') && at('resume') < second, `paused before the second action, which waits for the resume: ${JSON.stringify(r.log)}`);
  assert.equal(r.log[at('held')].moved, false, `the field is still once paused: ${JSON.stringify(r.log)}`);
  assert.equal(r.log[second].cmd, 'surround'); assert.equal(r.log[second].type, 'move', `his second action follows the new order: ${JSON.stringify(s)}`);
  assert.equal(r.log.at(-1).bar, 15); assert.equal(r.over, null);
  assert.deepEqual(page.errors, []);
  await page.context().close();
});

for (const [press, speed] of [['late', 1], ['toggle', 1], ['late', 2], ['late', 4]]) {
  test(`D204: a pause pressed as the rider's second blow is struck holds once it has landed, and nothing moves until resumed${press === 'toggle' ? ' (after one paused and taken back as the first landed)' : ''}${speed !== 1 ? ` (${speed}×)` : ''}`, async (t) => {
    const page = await open('a');
    const r = await d204(page, { hp: 80, press, speed });
    t.diagnostic(JSON.stringify(r));
    const at = where(r), blow2 = at('step', (e) => e.type === 'attack' && e.hp === 40), sp = r.log[at('space:after', (e) => e.ms >= r.log[blow2].ms)];
    assert.deepEqual(steps(r).slice(0, 2).map((e) => e.type), ['attack', 'attack'], JSON.stringify(r.log));
    if (press === 'toggle') assert.ok(at('cancel:after') < blow2 && !r.log[at('cancel:after')].btn.includes('继续'), `the first pause was taken back before the second blow: ${JSON.stringify(r.log)}`);
    assert.ok(sp.pending && sp.btn.includes('继续') && !sp.paused, `the button takes the press at once, the blow still in flight: ${JSON.stringify(sp)}`);
    const land2 = at('land', (e) => e.blow === 2), { paused, held } = heldUntilResumed(r, blow2);
    assert.ok(land2 < r.log.indexOf(paused), `the blow landed before the pause: ${JSON.stringify(r.log)}`);
    assert.equal(paused.bar, 40); assert.equal(paused.hp, 40);
    assert.ok(!paused.pending, 'the remembered press is spent');
    assert.equal(held.moved, false, `the field is still once paused: ${JSON.stringify(held)}`);
    assert.ok(held.fx > 0 && held.fx === held.fxBefore, `the blow's effects are still up, held where they were: ${JSON.stringify(held)}`);
    assert.equal(held.bar, 40);
    assert.equal(r.log[at('order')].cmd, 'surround');
    assert.equal(steps(r).filter((e) => e.who === 'cav' && e.type === 'attack').length, 2, 'the blow under way is struck once');
    assert.equal(r.log.at(-1).hp, 40, '包围 strikes no more');
    assert.deepEqual(page.errors, []);
    await page.context().close();
  });
}

test('D204: a pause pressed as a killing blow is struck is taken by the button, and the bar empties before 将领阵亡', async (t) => {
  const page = await open('a');
  const r = await d204(page, { hp: 35, press: 'late' });
  t.diagnostic(JSON.stringify(r));
  const s = steps(r), at = where(r), sp = r.log[at('space:after')], land2 = r.log[at('land', (e) => e.blow === 2)];
  assert.deepEqual(s.map((e) => e.type), ['attack', 'attack'], JSON.stringify(r.log));
  assert.ok(sp.bar === 15 && sp.hp === 0, `pressed while the bar still shows him standing: ${JSON.stringify(sp)}`);
  assert.ok(sp.pending && sp.btn.includes('继续'), `the press is taken, not dropped: ${JSON.stringify(sp)}`);
  assert.equal(land2.bar, 0);
  assert.equal(r.over?.why, 'dead'); assert.equal(r.result, '将领阵亡');
  assert.ok(!r.log.some((e) => e.tag === 'paused'), 'no pause with the fight over');
  assert.deepEqual(page.errors, []);
  await page.context().close();
});

// R5 (Codex round 2): a blow's damage number still up when the generals go into a 单挑 is played out there; it does not come back
// on the field after the 单挑 (退却), where the effects' own clock had kept it while the duel scene was up.
test('D204: a damage number up when a 单挑 begins is gone for good when it ends', async (t) => {
  const page = await open('a');
  const r = await d204(page, { hp: 80, press: 'duel' });
  t.diagnostic(JSON.stringify(r));
  const at = where(r);
  assert.ok(r.log[at('marked')].marked >= 1, `the blow's damage number was up: ${JSON.stringify(r.log)}`);
  assert.equal(r.result, null, `the run went through: ${r.result}`);
  assert.equal(r.log[at('duel')].tags, 0, 'the 单挑 scene is up, the field\'s tags gone');
  at('retreated');
  const back = r.log.filter((e) => e.tag === 'back');
  assert.ok(back.length === 3 && back.every((e) => e.tags >= 3 && !e.mask), `each look is on the field, the mask down: ${JSON.stringify(back)}`);
  assert.deepEqual(back.map((e) => e.old), [0, 0, 0], `back on the field, the old damage number is not: ${JSON.stringify(r.log)}`);
  assert.deepEqual(page.errors, []);
  await page.context().close();
});

// R3: the portrait clicked as the second blow is struck, ▶ 继续 pressed before the sheet is up: the sheet opens once the blow has
// landed, showing the bar's 体力, and the battle holds for as long as it is open; closed, it goes on as it was (running).
test('D204: 资料 opened as a blow is struck holds the battle while it is open, even with ▶ 继续 pressed before it was up', async (t) => {
  const page = await open('a');
  const r = await d204(page, { hp: 80, press: 'profile' });
  t.diagnostic(JSON.stringify(r));
  const at = where(r), blow2 = at('step', (e) => e.type === 'attack' && e.hp === 40), cont = at('continue'), held = r.log[at('sheet-held')], closed = at('closed');
  assert.ok(blow2 < cont && r.log[cont].bar === 60 && !r.log[cont].sheet, `▶ 继续 pressed while the sheet waits for the blow: ${JSON.stringify(r.log)}`);
  const up = r.log.findIndex((e) => e.sheet);
  assert.ok(up > at('land', (e) => e.blow === 2) && r.log[up].bar === 40, `the sheet came up after the blow landed: ${JSON.stringify(r.log)}`);
  assert.ok(held.sheet && held.paused, `the battle is held under the sheet: ${JSON.stringify(held)}`);
  assert.deepEqual(r.log.slice(blow2 + 1, closed).filter((e) => e.tag === 'step'), [], `no action while the sheet was waited for or open: ${JSON.stringify(r.log)}`);
  assert.ok(r.log.slice(closed).some((e) => e.tag === 'step'), `closed, the battle goes on: ${JSON.stringify(r.log)}`);
  assert.equal(r.log.at(-1).paused, false);
  assert.deepEqual(page.errors, []);
  await page.context().close();
});

// 全军待机 / 全军包围 (2026-11-14): one press orders all four troop types, the segments light to match, and the
// buttons are shut under 自动 like the segments (the computer would overwrite the order at the next round).
test('全军待机 and 全军包围 give every troop type the order, and are shut under 自动', async () => {
  const page = await open('a');
  const orders = () => page.evaluate(() => ({ cmd: Object.values(window.__tq.side.a.cmd), foe: Object.values(window.__tq.side.d.cmd),
    lit: [...document.querySelectorAll('.tq-row:not(.tq-all) .tq-cmd.on')].map((e) => e.getAttribute('aria-label')),
    all: [...document.querySelectorAll('.tq-allcmd.on')].map((e) => e.dataset.all), feed: document.querySelector('.tq-feed')?.firstChild?.textContent }));
  const foe = (await orders()).foe;
  for (const [c, label] of [['surround', '包围'], ['wait', '待机']]) {
    await page.locator(`.tq-allcmd[data-all="${c}"]`).click();
    const o = await orders();
    assert.deepEqual(o.cmd, [c, c, c, c]); assert.deepEqual(o.lit, [label, label, label, label]); assert.deepEqual(o.all, [c]);
    assert.equal(o.feed, `全军${label}！`); assert.deepEqual(o.foe, foe, "the foe's orders are untouched");
  }
  await page.locator('.tq-row:not(.tq-all) .tq-cmd[aria-label="前进"]').first().click();
  assert.deepEqual((await orders()).all, [], 'one type on another order: neither 全军 button is lit');
  await page.locator('.tq-btn', { hasText: '自动' }).click();
  assert.deepEqual(await page.locator('.tq-allcmd').evaluateAll((l) => l.map((b) => b.disabled)), [true, true]);
});

// An Android handheld's own pad in the phone layout (docs/安卓掌机手柄_2026-11-28.md): the AYN Odin 2 as its WebView gives it
// (tests/pad.mjs ODIN: no standard mapping, the face buttons by their Nintendo print) at its CSS size, 832×444, ?phone=1 as the
// APK loads it. Its A is the right button and confirms; the bottom one (B) cancels. SHOTS=<dir> also saves a screenshot per step.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { startGame, skipIntro, closeMessages, timeScale } from './game.mjs';
import { ODIN, ODIN_DESKTOP, btn, padTap, padHold, state, focused, walkTo } from './pad.mjs';

let game;
before(async () => { game = await startGame({ width: 832, height: 444 }); });
after(() => game?.close());

const OK = 'b', NO = 'a'; // by place: A printed on the right confirms, B at the bottom cancels
const SHOTS = process.env.SHOTS; if (SHOTS) mkdirSync(SHOTS, { recursive: true });
let shotN = 10;
const shot = async (page, name) => { if (SHOTS) { await page.waitForTimeout(300); await page.screenshot({ path: join(SHOTS, `${shotN++}-${name}.png`) }); } };
const screen = (page) => page.evaluate(() => document.body.dataset.screen);

// The title to the 战略地图 on the pad alone, 刘备 at LEVEL 2.
async function startOnPad(page) {
  await skipIntro(page);
  await page.waitForTimeout(1200);
  await padTap(page, 'down');
  for (let i = 0; i < 20 && (await screen(page)) !== 'setup'; i++) await padTap(page, OK, { wait: 400 });
  assert.equal(await screen(page), 'setup');
  await walkTo(page, 'left', /刘备/);
  await padTap(page, OK, { wait: 500 }); await shot(page, 'setup');
  await padTap(page, OK, { wait: 800 }); // the chosen ruler again starts, as a second tap does
  await page.waitForFunction(() => document.body.dataset.screen === 'strategy', null, { timeout: 60000 });
  const stop = closeMessages(page);
  try { await page.waitForFunction(() => { const g = window.__game.g; return g.current === g.player && !document.querySelector('.aiturn, .panel.msg'); }, null, { timeout: 90000 }); } finally { stop(); }
  await page.waitForTimeout(300);
}

test('the Odin 2 pad is taken on Android, A (right) confirms, and 面键 puts its face buttons the other way', async () => {
  const page = await game.open('&phone=1', { setup: ODIN });
  await skipIntro(page); await page.waitForTimeout(1200);
  await padTap(page, 'down');
  let s = await state(page);
  assert.equal(s.input, 'pad'); assert.equal(s.family, 'nintendo'); assert.equal(s.confirm, 'east');
  assert.equal(await page.evaluate(() => getComputedStyle(document.body).getPropertyValue('--g-a').trim()), '"A"', 'confirm is the A printed on it');
  // The bottom button (B on the Odin) does not start a game from the title; the right one (A) does.
  await padTap(page, NO, { wait: 400 });
  assert.equal(await screen(page), 'title');
  // 系统 → 手柄: 面键 A在右, then A在下 (an Xbox print): the family, and with it 确定键's default, follow.
  await padTap(page, 'start', { wait: 400 });
  for (let i = 0; i < 8 && !/手柄确定键/.test((await focused(page)) ?? ''); i++) await padTap(page, 'rb', { wait: 250 });
  await walkTo(page, 'right', /面键/);
  assert.match(await focused(page), /面键 A在右/); await shot(page, 'face-east');
  await padTap(page, OK, { wait: 300 });
  assert.match(await focused(page), /面键 A在下/);
  await page.waitForTimeout(100);
  s = await state(page);
  assert.equal(s.family, 'xbox'); assert.equal(s.confirm, 'south');
  assert.match(await page.evaluate(() => [...document.querySelectorAll('.sysmenu-list [role=menuitem]')].map((b) => b.textContent).join('|')), /手柄确定键 下（A）/);
  assert.equal(await page.evaluate(() => localStorage.getItem('hd2d-pad-face')), 'south');
  // A在下 is for a pad that sends A from the bottom; this one still sends it from the right, so its right button is now taken for
  // the bottom place, which confirms: back to A在右 with it.
  await padTap(page, OK, { wait: 300 });
  assert.match(await focused(page), /面键 A在右/);
  s = await state(page); assert.equal(s.family, 'nintendo'); assert.equal(s.confirm, 'east');
  assert.deepEqual(page.errors, []);
  await page.context().close();
});

test('a pad without the standard mapping on a desktop browser is left alone', async () => {
  const page = await game.open('', { setup: ODIN_DESKTOP });
  await skipIntro(page); await page.waitForTimeout(800);
  await padTap(page, 'down'); await padTap(page, 'b');
  assert.notEqual((await state(page)).input, 'pad');
  assert.equal(await screen(page), 'title');
  await page.context().close();
});

test('the phone layout on the pad: a campaign, the 战略地图, a city command, 人物志 and the glyphs on its buttons', async () => {
  const page = await game.open('&phone=1', { setup: ODIN });
  await startOnPad(page); await shot(page, 'strategy');
  // The glyphs the phone layout hid before (phone.css): 结束本月行动's long X (the Odin's top button), 人物志's Y (its left one).
  const glyphs = await page.evaluate(() => ['.endturn [data-pad] kbd', '.wikibtn kbd'].map((q) => { const k = document.querySelector(q); return k ? getComputedStyle(k).display : null; }));
  assert.ok(glyphs.every((d) => d && d !== 'none'), `the buttons show their glyphs: ${glyphs}`);
  // The cursor stands on his city; A goes into the city's commands, down walks them, B backs out to the map.
  let s = await state(page);
  assert.equal(s.zone, 'map');
  assert.equal(s.cur.cid, await page.evaluate(() => window.__game.g.factions[window.__game.g.player].city));
  await padTap(page, OK, { wait: 500 }); await padTap(page, OK, { wait: 500 });
  assert.match(await focused(page), /开发/); await shot(page, 'city-commands');
  await padTap(page, 'down', { wait: 250 });
  assert.match(await focused(page), /防灾/);
  await padTap(page, NO, { wait: 400 }); await padTap(page, NO, { wait: 400 });
  assert.equal((await state(page)).zone, 'map');
  // 人物志 on its button, closed with B.
  await padTap(page, 'x', { wait: 800 });
  assert.ok(await page.evaluate(() => !!document.querySelector('.shade .otable, .shade table')), '人物志 opens'); await shot(page, 'roster');
  await padTap(page, NO, { wait: 600 });
  assert.equal((await state(page)).zone, 'map');
  // A short Y (X on the Odin, its top button) opens the city's details, its glyph beside 详情, the focus on its officers; A shows
  // one's card, B folds it. (RT held zooms the map, so it is not RT.)
  assert.ok(await page.evaluate(() => { const k = document.querySelector('.citypanel .city-fold'); return !!k && getComputedStyle(k).display !== 'none'; }), 'Y\'s glyph on the city panel');
  const head = await page.evaluate(() => document.querySelector('.citypanel header').getBoundingClientRect().height);
  assert.ok(head < 44, `the folded header stays one line (${head}px)`);
  await padTap(page, 'y', { wait: 500 });
  assert.equal(await page.evaluate(() => document.body.classList.contains('city-open')), true);
  assert.match(await focused(page), /刘备/); await shot(page, 'city-open');
  await padTap(page, 'down', { wait: 250 });
  assert.match(await focused(page), /关羽|张飞/);
  await padTap(page, OK, { wait: 600 });
  assert.ok(await page.evaluate(() => !!document.querySelector('.shade')), 'his card');
  await padTap(page, NO, { wait: 500 });
  await padTap(page, NO, { wait: 400 });
  assert.equal(await page.evaluate(() => document.body.classList.contains('city-open')), false, 'B folds the details');
  assert.equal((await state(page)).zone, 'map');
  // A long X (the Y place) asks to end the month.
  await padHold(page, 'y', 900);
  assert.match(await focused(page), /确定/); await shot(page, 'end-month');
  await padTap(page, NO, { wait: 400 });
  assert.deepEqual(page.errors, []);
  await page.context().close();
});

// The war map's cursor onto a cell by the screen (as tests/gamepad.test.mjs).
async function padDir(page, dx, dy) {
  const arms = [dx > 0 && 'right', dx < 0 && 'left', dy > 0 && 'down', dy < 0 && 'up'].filter(Boolean);
  for (const a of arms) await btn(page, a, true);
  await page.waitForTimeout(70);
  for (const a of arms) await btn(page, a, false);
  await page.waitForTimeout(90);
}
// Steps the war-map cursor onto a cell by the screen, as a player looking at the board would.
async function cursorTo(page, x, y) {
  for (let i = 0; i < 40; i++) {
    const d = await page.evaluate(([x, y]) => {
      const w = window.__game.war, c = window.__game.pad.state.cur.cell; if (c.x === x && c.y === y) return null;
      const gx = Math.sign(x - c.x), gy = Math.sign(y - c.y), ax = w.screenAxes(c.x, c.y);
      return Math.round(Math.atan2(gx * ax.x[1] + gy * ax.y[1], gx * ax.x[0] + gy * ax.y[0]) / (Math.PI / 4)) * Math.PI / 4;
    }, [x, y]);
    if (d == null) return;
    await padDir(page, Math.round(Math.cos(d)), Math.round(Math.sin(d))); // the nearest of the eight ways, as a stick gives
  }
  assert.fail(`the cursor did not reach ${x},${y}: ${JSON.stringify(await page.evaluate(() => ({ s: window.__game.pad.state, f: document.activeElement?.outerHTML.slice(0, 80) })))}`);
}

for (const view of ['flat', '3D']) test(`the phone layout on the pad (${view}): the war map moves on one A, a 计略 and a 战术 pick on one A, an order, an attack and its 白兵`, async () => {
  // (3D: 系统 → 战场 3D, as a phone's default 画质 低 would give the flat one under 随画质; the Odin holds 60 fps at 中 and 高)
  const setup = view === 'flat' ? ODIN : async (ctx) => { await ODIN(ctx); await ctx.addInitScript(() => localStorage.setItem('hd2d-war-view', '3d')); };
  const page = await game.open(view === 'flat' ? '&phone=1&flat' : '&phone=1', { setup, clock: true });
  await startOnPad(page);
  await page.evaluate(() => {
    const { g, G, debug } = window.__game, home = g.factions[g.player].city;
    const to = G.roads(home).map((c) => g.cities[c]).filter((c) => c.faction !== g.player && c.faction !== G.NONE && c.officers.length).sort((a, b) => b.officers.length - a.officers.length)[0];
    for (const id of g.cities[home].officers) g.officers[id].soldiers ||= 500;
    for (const id of to.officers) g.officers[id].soldiers ||= 500;
    const ids = g.cities[home].officers.slice(0, 3);
    debug.fieldWar(debug.setupWar(g, { from: home, to: to.id, ids, commander: ids[0], gold: 100, rice: 400 }), 'att');
  });
  await page.waitForFunction(() => window.__game.war?.finishDeploy && document.body.dataset.screen === 'war' && !document.querySelector('#fade.on'), null, { timeout: 30000 });
  assert.equal(await page.evaluate(() => !!window.__game.war.flat), view === 'flat', `a ${view} war map`);
  const stop = closeMessages(page);
  try {
    await page.waitForTimeout(2500); await shot(page, 'deploy');
    await padHold(page, 'y', 900); // 布阵完成
    await page.waitForFunction(() => { const w = window.__game.war, f = w.field; return !w.st.deploying && f.turn === f.human && !document.querySelector('.banner, .panel.msg'); }, null, { timeout: 30000 });
  } finally { stop(); }
  await page.waitForTimeout(300);
  const cell = () => page.evaluate(() => window.__game.pad.state.cur.cell);
  // A on one of ours, then on a gold cell up the screen: he walks there on that one press (a finger's first tap only asks).
  const c0 = await cell();
  assert.ok(await page.evaluate(([x, y]) => { const f = window.__game.war.field, u = f.unitAt(x, y); return !!u && u.side === f.human; }, [c0.x, c0.y]), 'the cursor starts on one of ours');
  await padTap(page, OK);
  let to = null;
  for (let i = 0; i < 6 && !to; i++) {
    await padTap(page, 'up');
    const c = await cell();
    if (await page.evaluate(([x, y]) => !!window.__game.war.st.reach?.dist.has(x + ',' + y) && !window.__game.war.field.unitAt(x, y), [c.x, c.y])) to = c;
  }
  assert.ok(to, 'a reachable cell up the screen'); await shot(page, 'route');
  await padTap(page, OK);
  await page.waitForFunction(([x, y]) => { const s = window.__game.war.st; return !s.busy && s.sel?.x === x && s.sel?.y === y; }, [to.x, to.y], { timeout: 10000 });
  assert.equal(await page.evaluate(() => window.__game.war.st.moveAsk ?? null), null, 'no 确认移动 asked');
  await page.waitForTimeout(400);
  // A 计略 he can cast (he is stood where one has a target): his commands, 计略, and that row picks on one A, as on a desktop
  // (a finger's first tap only tells what it does); the note on the focused row has no tap-twice words.
  const spot = await page.evaluate(() => {
    const w = window.__game.war, f = w.field, u = w.st.sel, was = [u.x, u.y];
    for (let y = 0; y < 60; y++) for (let x = 0; x < 60; x++) {
      if (!f.inside(x, y) || f.unitAt(x, y)) continue;
      u.x = x; u.y = y;
      const s = f.strategies(u).find((t) => !f.whyNot(u, t.id));
      if (s) return { x, y, id: s.id, name: s.name };
    }
    [u.x, u.y] = was; return null;
  });
  assert.ok(spot, 'a cell where he has a 计略 to cast');
  await cursorTo(page, spot.x, spot.y);
  await padTap(page, OK, { wait: 300 }); // on the general in hand: his commands
  await walkTo(page, 'down', /计略/); await padTap(page, OK, { wait: 400 });
  assert.ok(await page.evaluate(() => !!document.activeElement?.closest('.ap-body.strats')), 'the focus is in the 计略 list');
  assert.doesNotMatch(await page.evaluate(() => document.querySelector('.ap-info')?.textContent ?? ''), /点一下|再点/, 'no tap-twice note for the pad');
  for (let i = 0; i < 8 && !(await focused(page))?.startsWith(spot.name); i++) await padTap(page, i < 4 ? 'down' : 'right', { wait: 120 });
  assert.match(await focused(page), new RegExp(spot.name)); await shot(page, 'strats');
  await padTap(page, OK, { wait: 400 });
  assert.equal(await page.evaluate(() => window.__game.war.st.cast), spot.id, 'one A picks the 计略 (its targets next)');
  await padTap(page, NO, { wait: 300 }); await padTap(page, NO, { wait: 300 });
  await padTap(page, NO, { wait: 300 });
  // An attack: one of ours beside a foe, A on him, A on the foe (the prompt), A again strikes.
  const pair = await page.evaluate(() => {
    const w = window.__game.war, f = w.field, u = w.st.sel ?? f.alive.find((x) => x.side === f.human);
    for (const e of f.alive.filter((x) => x.side !== f.human)) for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const x = e.x + dx, y = e.y + dy;
      if (f.inside(x, y) && !f.unitAt(x, y)) { u.x = x; u.y = y; return { me: { x, y }, foe: { x: e.x, y: e.y } }; }
    }
    return null;
  });
  assert.ok(pair);
  if (await page.evaluate(() => !!window.__game.war.st.sel)) await padTap(page, NO);
  await cursorTo(page, pair.me.x, pair.me.y); await padTap(page, OK);
  await cursorTo(page, pair.foe.x, pair.foe.y); await padTap(page, OK, { wait: 300 });
  assert.ok(await page.evaluate(() => !!document.querySelector('.actpanel.strike')), 'the 攻击 confirmation'); await shot(page, 'strike');
  await padTap(page, OK);
  // The 白兵: A picks the 阵形, X (the Odin's left Y) deploys, Start begins; its console's folded rows open on A.
  await page.waitForFunction(() => !!document.querySelector('.tq-form'), null, { timeout: 30000 });
  await page.waitForTimeout(800); await shot(page, 'formation');
  await padTap(page, OK, { wait: 300 });
  await padTap(page, 'x', { wait: 2500 });
  await page.waitForFunction(() => !!document.querySelector('.tq-start button:not(.arming)'), null, { timeout: 15000 });
  await shot(page, 'tactical-ready');
  await padTap(page, 'start', { wait: 300 });
  assert.equal(await page.evaluate(() => !!document.querySelector('.tq-start')), false, 'Start begins the fight');
  await padTap(page, 'start', { wait: 300 }); // paused, to give orders
  await shot(page, 'tactical-paused');
  // An order on the phone's folded 将令 column: A on a row opens it, right to 待机, A gives it; the row folds again and the focus
  // stays on it (not on whatever lies nearest, 全军撤退).
  // (the focus came into the console on the first row of orders, 将)
  const kind = await page.evaluate(() => document.activeElement.closest('.tq-row')?.dataset.kind);
  assert.ok(kind, 'the focus on a 将令 row');
  await padTap(page, OK, { wait: 300 });
  assert.equal(await page.evaluate((k) => document.querySelector(`.tq-row[data-kind="${k}"]`).classList.contains('open'), kind), true, 'A opens the row');
  await walkTo(page, 'right', /待/, 4);
  await padTap(page, OK, { wait: 300 });
  assert.equal(await page.evaluate((k) => document.querySelector(`.tq-row[data-kind="${k}"] .tq-cmd.on`)?.getAttribute('aria-label'), kind), '待机');
  assert.equal(await page.evaluate((k) => document.activeElement?.closest('.tq-row')?.dataset.kind ?? null, kind), kind, 'the focus back on that row');
  // A 战术: right along the bottom to its fold, A opens it, up to the one he can cast, one A queues it (a finger's first tap
  // only tells what it does); 战术点 go as the fight goes on.
  await walkTo(page, 'right', /^战术/, 14);
  await padTap(page, OK, { wait: 300 });
  assert.equal(await page.evaluate(() => document.querySelector('.tq-tactics').classList.contains('open')), true, 'A opens the 战术');
  await padTap(page, 'up', { wait: 200 });
  assert.ok(await page.evaluate(() => { const a = document.activeElement; return a?.matches('.tq-tac:not(.tq-tacfold)') && !a.disabled; }), `the focus on a 战术: ${await focused(page)}`);
  const tp = () => page.evaluate(() => Number(document.querySelector('.tq-tacfold span')?.textContent));
  const tp0 = await tp();
  await padTap(page, OK, { wait: 300 });
  assert.equal(await page.evaluate(() => document.querySelectorAll('.tq-tac.armed').length), 0, 'not only armed');
  await shot(page, 'tactic');
  await padTap(page, 'start', { wait: 300 });
  await page.waitForFunction((t) => Number(document.querySelector('.tq-tacfold span')?.textContent) < t, tp0, { timeout: 15000 });
  await padTap(page, 'y'); // 自动
  const tap = async (k) => { await timeScale(page, 1); await padTap(page, k); await timeScale(page, 8); };
  await timeScale(page, 8);
  let duelShot = false;
  for (let i = 0; i < 400 && (await page.evaluate(() => !!(window.__game.war?.field && document.querySelector('.tq')))); i++) {
    const what = await page.evaluate(() => (document.querySelector('.tq-duel-acts') ? 'duel' : document.querySelector('.tq-ask:not(.tq-start), .tq-result, .tq-end') ? 'ask' : null));
    if (what === 'duel') { if (!duelShot) { duelShot = true; await timeScale(page, 1); await shot(page, 'duel'); } await tap('y'); }
    else if (what === 'ask') { await timeScale(page, 1); await shot(page, 'battle-ask'); await tap(OK); }
    else await page.waitForTimeout(250);
  }
  await page.waitForFunction(() => !document.querySelector('.tq') && document.body.dataset.screen === 'war', null, { timeout: 60000 });
  await timeScale(page, 1); await shot(page, 'back-on-map');
  assert.deepEqual(page.errors, []);
  await page.context().close();
});

// The 单挑 under the 白兵 (both layouts; found on the phone one): the console goes inert, so the pad's focus does not stay on its
// hidden orders; it lands on 攻击 and walks the 单挑's own commands.
test('a 单挑 on the pad: the focus is on its commands, not on the 白兵 console under it', async () => {
  const page = await game.open('&phone=1', { setup: ODIN });
  await skipIntro(page); await padTap(page, 'down');
  await page.evaluate(() => { window.__game.debug.quickTactical(153, 191, 2, { human: 'a' }); });
  await page.waitForSelector('.tq-form', { timeout: 60000 }); await page.waitForTimeout(800);
  await padTap(page, OK, { wait: 300 }); await padTap(page, 'x', { wait: 2500 });
  await page.waitForSelector('.tq-start button:not(.arming)', { timeout: 30000 });
  await padTap(page, 'start', { wait: 400 });
  await padTap(page, 'down', { wait: 200 }); // the focus into the console, as a player giving orders would have it
  assert.ok(await page.evaluate(() => !!document.activeElement?.closest('.tq-console')));
  await page.evaluate(() => window.__tq.startDuel('a'));
  await page.waitForSelector('.tq-duel-acts .dcmd:not([disabled])', { timeout: 30000 }); await page.waitForTimeout(500);
  assert.match(await focused(page), /攻击/);
  assert.equal(await page.evaluate(() => document.querySelector('.tq-console').inert), true);
  await padTap(page, 'right', { wait: 250 });
  assert.match(await focused(page), /牵制/); await shot(page, 'duel');
  assert.equal(await page.evaluate(() => !!document.activeElement?.closest('.tq-duel-acts')), true);
  assert.deepEqual(page.errors, []);
  await page.context().close();
});

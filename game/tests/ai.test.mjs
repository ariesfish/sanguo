// Original-ROM BEC7/BEE6/C298: enter domestic once, charge successful actions only,
// and stop on the third city-scan wrap. These tests exercise the public AI turn.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as G from '../src/core/game.js';
import { aiTurn } from '../src/core/ai.js';
import { Tactical } from '../src/core/tactical.js';

const original = JSON.parse(readFileSync(new URL('../data/game-data.json', import.meta.url)));
const io = { event: async () => {}, war: async () => assert.fail('this fixture must not launch a war'), afterWar: async () => {} };

function fixture(owned, { seed = 0, cursor = 0, weights = [0, 0, 1] } = {}) {
  const D = structuredClone(original);
  for (const row of D.rules.ai_dispatch) row.weights = weights;
  D.rules.ai_domestic.faction_development_threshold_out_of_80.fill(0);
  for (const c of D.cities) c.facilities = { weapons: false, school: false, market: false, hospital: false };
  G.setData(D);
  const g = G.newGame(0, 0, seed);
  // No search or medical side effects; each own city holds one distinct, fully equipped officer.
  for (const o of g.officers) Object.assign(o, { status: G.SERVING, int: 80, loyalty: 100, weapon: 23, armor: 7 });
  for (const c of g.cities) Object.assign(c, { faction: G.NONE, officers: [], gold: 0, rice: 0 });
  for (const cid of owned) Object.assign(g.cities[cid], { faction: 4, officers: [cid], gold: 1000 });
  g.factions[4].ruler = owned[0] ?? 20;
  g.aiCursor[4] = cursor;
  return { g, D };
}

for (const [city, cursor, wantDraws] of [[0, 0, 9], [2, 0, 11], [29, 0, 11], [0, 30, 9]]) {
  test(`no eligible work: city ${city}, cursor ${cursor} stops at the third wrap`, async () => {
    const { g } = fixture([city], { cursor });
    let value = g.seed, draws = 0;
    Object.defineProperty(g, 'seed', { get: () => value, set: (v) => { value = v; draws++; }, enumerable: true });
    await aiTurn(g, 4, io);
    assert.equal(g.aiCursor[4], 30, 'save the original terminal cursor, before wrapping it to zero');
    // Two prelude passes of two draws, one main dispatch, then two draws per visited own city.
    assert.equal(draws, wantDraws, 'failed work must reach the scan boundary without repeated main dispatches');
    assert.equal(g.cities[city].gold, 1000);
  });
}

test('empty poor cities do not spend the budget before a later city can work', async () => {
  const { g } = fixture(Array.from({ length: 30 }, (_, i) => i));
  for (const c of g.cities) c.gold = 0;
  g.cities[29].gold = 1000;
  g.officers[29].int = 50;
  g.officers[29].loyalty = 50; // a reward is also useful work if the random choice does not select study
  await aiTurn(g, 4, io);
  assert.ok(g.cities[29].gold < 1000, 'reach city 29 even after more than 26 failed domestic attempts');
  assert.equal(g.aiCursor[4], 30);
});

test('after redeployment the turn stays domestic instead of reinforcing again', async () => {
  const { g } = fixture([2], { weights: [0, 16, 0] });
  g.cities[2].officers = [20, 21, 22];
  g.cities[2].gold = 9999;
  g.factions[4].ruler = 20;
  for (const id of [20, 21, 22]) g.officers[id].soldiers = 0;
  await aiTurn(g, 4, io);
  assert.equal(G.troopsOf(g, g.cities[2]), 1000, 'BD7A is run once, before the continuous domestic phase');
});

test('the last successful five-point action stops the domestic phase immediately', async () => {
  const { g, D } = fixture([2]);
  D.rules.books[1] = 1; // ten points, enough for exactly two successful domestic actions
  g.officers[2].int = 50;
  g.officers[2].loyalty = 50; // either reward or study can succeed
  await aiTurn(g, 4, io);
  const spent = 1000 - g.cities[2].gold;
  assert.ok(spent >= 40 && spent <= 58, `exactly two 20–29 gold actions, spent ${spent}`);
  assert.equal(g.aiCursor[4], 2, 'budget exhaustion precedes a third scan wrap');
});

test('A00F runs the prelude twice, reading the dispatch weights between the two passes', async () => {
  const { g, D } = fixture([2]);
  D.cities[2].facilities.market = true;
  D.cities[2].rice_rate = [1, 1]; // gold stays under 50 after the first sale, so the second pass sells too
  Object.assign(g.cities[2], { gold: 0, rice: 2000 });
  g.officers[2].soldiers = 0;
  const riceAtWeights = [], find = D.rules.ai_dispatch.find;
  D.rules.ai_dispatch.find = function (...args) { riceAtWeights.push(g.cities[2].rice); return find.apply(this, args); };
  await aiTurn(g, 4, io);
  assert.deepEqual(riceAtWeights, [1700], 'weights are read once, after the first 300 sale');
  assert.equal(g.cities[2].rice, 1400, 'the second pass sells another 300');
});

function warFixture() {
  const { g, D } = fixture([2], { weights: [16, 0, 0] });
  const target = G.roads(2)[0], source = g.cities[2];
  g.year = 190;
  source.officers = [20, 21, 22, 23, 24];
  Object.assign(source, { gold: 5000, rice: 5000 });
  for (const id of source.officers) Object.assign(g.officers[id], { int: 60, loyalty: 90, soldiers: 1000 });
  g.factions[4].ruler = 20;
  Object.assign(g.cities[target], { faction: 0, officers: [100], gold: 100, rice: 100 });
  Object.assign(g.officers[100], { soldiers: 1000, loyalty: 90 });
  return { g, D, source };
}

// A8D7 settles the war and ends through CA19 in JMP $BEC7: one expedition, then domestic work on the rest.
for (const defender of ['player', 'ai']) {
  test(`after a war against the ${defender} the turn goes on to domestic work`, async () => {
    let fought = 0;
    for (let seed = 0; seed < 40 && !fought; seed++) {
      const { g, source } = warFixture();
      g.seed = seed;
      g.factions[0].ai = defender === 'ai';
      let goldAfterWar = null;
      await aiTurn(g, 4, {
        event: async () => {},
        war: async () => { goldAfterWar = source.gold; },
        afterWar: async () => { goldAfterWar = source.gold; },
      });
      if (goldAfterWar == null) continue; // this seed drew the vacant-city branch instead
      fought++;
      assert.ok(source.gold < goldAfterWar, `spent ${goldAfterWar - source.gold} gold after the war`);
    }
    assert.equal(fought, 1, 'one of the seeds launches the war');
  });
}

// 电脑好战 (g.warlike): defenders+2 instead of +3 at the source, A303 givers one below their threshold, one fewer
// kept at home. No draw is added, so a seed takes the same branches with the option on or off.
async function march(g) {
  let war = null;
  await aiTurn(g, 4, { event: async () => {}, war: async (w) => { war = w; }, afterWar: async () => {} });
  return war;
}
function warlikeFixture(seed, warlike, { source = 5, defenders = 3 } = {}) {
  const { g, source: src } = warFixture();
  g.seed = seed; g.factions[0].ai = false; if (warlike) g.warlike = true;
  src.reserve = 10000; // 在没有可征兵、可搜人的夹具里，抽取顺序不变 (no conscription or search spends points here)
  src.officers = [20, 21, 22, 23, 24, 25, 26, 27, 28].slice(0, source);
  for (const id of src.officers) Object.assign(g.officers[id], { int: 60, loyalty: 90, soldiers: 1000 });
  const target = g.cities[G.roads(2)[0]];
  target.officers = [100, 101, 102, 103, 104].slice(0, defenders);
  for (const id of target.officers) Object.assign(g.officers[id], { soldiers: 1000, loyalty: 90 });
  return { g, src, target };
}

test('电脑好战 is off in a new game and the original needs defenders+3 at the source', async () => {
  for (let seed = 0; seed < 40; seed++) {
    const { g } = warlikeFixture(seed, false);
    assert.equal(g.warlike, undefined);
    assert.equal(await march(g), null, `seed ${seed}: five officers do not march on three`);
  }
});

test('电脑好战 中级: defenders+2 at the source is enough to march; 初级 keeps the original +3', async () => {
  let wars = 0;
  for (let seed = 0; seed < 40; seed++) { const { g } = warlikeFixture(seed, true); g.level = 1; if (await march(g)) wars++; }
  assert.ok(wars > 20, `most seeds march (the rest draw the empty-city branch), got ${wars}`);
  for (let seed = 0; seed < 40; seed++) { const { g } = warlikeFixture(seed, true, { source: 4 }); g.level = 1; assert.equal(await march(g), null, 'defenders+1 is still not enough'); }
  for (let seed = 0; seed < 40; seed++) { const { g } = warlikeFixture(seed, true); assert.equal(await march(g), null, `seed ${seed}: 初级 five on three do not march (+3, as the original)`); }
});

test('电脑好战: one fewer stays behind, on the same draws, and never nobody', async () => {
  let compared = 0;
  for (let seed = 0; seed < 40; seed++) {
    const off = await march(warlikeFixture(seed, false, { source: 6, defenders: 1 }).g);
    const on = warlikeFixture(seed, true, { source: 6, defenders: 1 }), war = await march(on.g);
    assert.equal(!!off, !!war, `seed ${seed}: the option does not change which branch is drawn`);
    if (!off) continue;
    compared++;
    assert.equal(war.att.ids.length, Math.min(5, off.att.ids.length + 1));
    assert.ok(on.src.officers.length >= 1);
  }
  assert.ok(compared > 20);
});

// A303 for 刘备: a rear city gives while it holds 3 (original) or 2 (好战); the last officer never leaves.
function gatherFixture(seed, warlike, rear) {
  const { g, src, target } = warlikeFixture(seed, warlike, { source: 2, defenders: 1 });
  const front = new Set(G.roads(target.id)), givers = [];
  g.factions[4].ruler = 39; // in no city: C50E would otherwise walk the ruler out of the frontier source first
  let id = 40;
  for (const a of G.roads(2)) for (const b of [a, ...G.roads(a)]) {
    const c = g.cities[b];
    if (c === src || c === target || c.faction === 4 || front.has(b)) continue;
    c.faction = 4; c.officers = []; c.gold = 1000;
    for (let k = 0; k < rear; k++, id++) { c.officers.push(id); Object.assign(g.officers[id], { int: 60, loyalty: 90, soldiers: 1000 }); }
    givers.push(c);
  }
  assert.ok(givers.length >= 2, 'the fixture has rear cities to draw on');
  return { g, src, givers };
}

test('电脑好战: rear cities give down to one officer, the original keeps them at two', async () => {
  let wars = 0;
  for (let seed = 0; seed < 40; seed++) {
    const off = gatherFixture(seed, false, 2);
    assert.equal(await march(off.g), null, 'original: no city holds its threshold of three, so nobody gathers');
    assert.ok(off.givers.every((c) => c.officers.length === 2));
    const on = gatherFixture(seed, true, 2);
    if (await march(on.g)) wars++;
    assert.ok(on.givers.every((c) => c.officers.length >= 1 && c.faction === 4), 'no city is emptied');
    const last = gatherFixture(seed, true, 1);
    assert.equal(await march(last.g), null, 'a last officer is never taken');
    assert.ok(last.givers.every((c) => c.officers.length === 1));
  }
  assert.ok(wars > 20, `gathered and marched on most seeds, got ${wars}`);
});

test('a faction without a city terminates its scan', async () => {
  const { g } = fixture([]);
  await aiTurn(g, 4, io);
  assert.equal(g.cities.some((c) => c.faction === 4), false);
});

// D3C7/D594: counts 2/3/4..11 use thresholds 40/70/100. The four-threat layout
// was checked against all 256 original RNG cursors in the preceding investigation.
for (const side of ['a', 'd']) for (const [count, draw, fires] of [[2, 39, true], [2, 40, false], [3, 69, true], [3, 70, false], [4, 90, true], [6, 99, true]]) {
  test(`side ${side}: ${count} fire threats, draw ${draw} ${fires ? 'uses' : 'skips'} fire arrows`, () => {
    G.setData(structuredClone(original));
    const g = G.newGame(4, 0, 0), t = new Tactical(g, 20, 21, 2, () => 0);
    const foe = side === 'a' ? 'd' : 'a';
    t.units = [
      { side, kind: 'gen', idx: 0, x: 0, y: 0, hp: 99, id: 20 },
      { side, kind: 'arc', idx: 1, x: 6, y: 5, hp: 100, id: 20 },
      { side: foe, kind: 'gen', idx: 0, x: 15, y: 9, hp: 99, id: 21 },
      ...[[6, 3], [6, 7], [6, 2], [6, 8], [3, 5], [4, 5]].slice(0, count).map(([x, y], i) => ({ side: foe, kind: 'inf', idx: i + 1, x, y, hp: 100, id: 21 })),
    ];
    t.side[side].tp = 10; // blast cannot precede fire
    t.r = (n) => Math.min(draw, n - 1);
    t.aiTactic(side);
    assert.equal(!!t.side[side].fx.fire, fires);
    if (fires) assert.equal(t.side[side].tp, 0);
  });
}

// 电脑好战 2.0 strength check (§4.3), after A303 and before A481: n marchers × 1000 (A481 fills each to 1000 or drops
// the attack) against the target defenders' soldiers × 0.5 (中级) or × 1 (上级), reserves on neither side. Short → the
// attack is dropped for domestic work. A far own city with gold pays the supplies by A55C.
function strengthFixture(seed, level, { defence, defenders = 2 }) {
  const { g, src, target } = warlikeFixture(seed, true, { source: 5, defenders });
  g.level = level;
  Object.assign(src, { reserve: 4500, gold: 200 }); // 中级's gold floor: no conscription is affordable
  for (const id of src.officers) g.officers[id].soldiers = 100; // the prelude refills them from the reserve
  for (const id of target.officers) g.officers[id].soldiers = defence;
  const near = new Set([src.id, target.id, ...G.roads(src.id), ...G.roads(target.id)]);
  const bank = g.cities.find((c) => !near.has(c.id) && G.roads(c.id).every((n) => !near.has(n)));
  Object.assign(bank, { faction: 4, officers: [40], gold: 9999, rice: 9999 });
  return { g, src };
}
test('中级 drops an attack below 50% strength', async () => {
  let control = 0;
  for (let seed = 0; seed < 40; seed++) {
    // 2 × 5000 × 0.5 = 5000 defending; at most 4 of the 5 march (4000).
    const weak = strengthFixture(seed, 1, { defence: 5000 });
    assert.equal(await march(weak.g), null, `seed ${seed}: too weak to march`);
    assert.equal(weak.src.officers.length, 5, 'nobody left the source');
    if (await march(strengthFixture(seed, 1, { defence: 1000 }).g)) control++;
  }
  assert.ok(control > 20, `the same source marches on 2 × 1000, got ${control}`);
});
test('上级 attacks when strong enough', async () => {
  let wars = 0;
  for (let seed = 0; seed < 40; seed++) {
    // 3 defenders: 上级 needs 3 + 2 at the source, so 2–4 march; 3 × 500 is beaten by any of them.
    const strong = strengthFixture(seed, 2, { defenders: 3, defence: 500 }), war = await march(strong.g);
    if (war) { wars++; assert.ok(war.att.ids.length * 1000 >= 1500); }
    assert.equal(await march(strengthFixture(seed, 2, { defenders: 3, defence: 2000 }).g), null, `seed ${seed}: 6000 > 4 × 1000`);
  }
  assert.ok(wars > 20, `most seeds march (30% draw the empty-city branch), got ${wars}`);
});

// ---- Empty cities and the AI's vacant expansion (123@devblog, 0.3.7: 辽东、西安阳 and others stayed empty for years) ----
// The original collects tax and rice in every city, owner or not (bank25 $A429 / $A5EE); B1FD then takes the empty
// city's gold off what the expedition must bring. Gold of the empty cities at 189-04, from the original's idle-player
// run analysis/runtime/year-run/years-5p-snapshots.json (months 3 → 4).
test('empty cities collect tax like any other, as the original', () => {
  G.setData(original);
  const g = G.newGame(4, 0, 1), got = new Map(G.income(g, 'gold'));
  const want = { liao_dong: 104, xi_an_yang: 65, xu_zhou: 183, xin_ye: 125, jiao_zhou: 72, yu_lin: 65, jing_zhou: 205, heng_yang: 121, chang_sha: 132, ling_ling: 112, yong_chang: 99 };
  for (const [n, v] of Object.entries(want)) {
    const cid = original.cities.findIndex((c) => c.key === n);
    assert.equal(g.cities[cid].faction, G.NONE, `${n} starts empty`);
    assert.equal(got.get(cid), v, `${n} tax`);
  }
});

// Five idle-player years of the seven original runs (analysis/pacing-original.json, tools/pace_rules.mjs): the median
// number of empty cities the AI takes over 40 seeds stays within two of the original's. Before the fix (no income in
// empty cities, independent dispatch draws) 袁绍's run took 4 against 9, the two 刘备 level-2 runs 5 against 8 and 9.
// 40 seeds, not 10: a run's count spreads from 1 to 11, and the median of 10 moved by one with any change that shifts a
// single game (the 刘备 level-2 runs' mean over seeds 1–10 is 6.0, over 80 seeds 7.3), so a sound change could fail
// it (the 防灾 scaling, PR #8: 6 against 9 on seeds 1–10, 8 on 40 seeds as without it).
test('the AI takes about as many empty cities as the original in five years', async () => {
  const SEEDS = 40;
  G.setData(original);
  // The seven runs' empty cities taken (空城占领 in analysis/pacing-original.json's rules), copied here because the
  // research folder is not part of the open-source mirror.
  const runs = [['years-5p-cao', 2, 2, 9], ['years-5p-dong', 0, 0, 10], ['years-5p-g1', 4, 1, 8], ['years-5p-g4', 4, 1, 9],
    ['years-5p-liuzhang', 5, 2, 7], ['years-5p', 4, 0, 10], ['years-5p-yuan', 1, 1, 9]]
    .map(([run, player, level, n]) => ({ run, player, level, changes: { 空城占领: n } }));
  const { resolveWar } = await import('../src/core/warcore.js'), { Field } = await import('../src/core/field.js');
  for (const o of runs) {
    const taken = [];
    for (let seed = 1; seed <= SEEDS; seed++) {
      const g = G.newGame(o.player, o.level, seed);
      let n = 0, prev = null;
      const io = {
        async event() {}, async aiTurn(f) { await aiTurn(g, f, io); },
        async war(w) { const fd = new Field(g, w, 'def'); let k = 0; while (!fd.over && k++ < 100) { if (fd.turn === 'att') for (const a of fd.aiActions('att')) if (a.res?.pending) a.res.auto(); fd.endTurn(); } resolveWar(g, w, fd.result()); await G.checkFactions(g, io); },
        async afterWar() { await G.checkFactions(g, io); }, async allianceOffer() { return false; }, async chooseHeir(f) { return G.autoHeir(g, f); },
        async playerTurn() {
          const now = g.cities.map((c) => c.faction);
          if (prev) now.forEach((x, i) => { if (prev[i] === G.NONE && x !== G.NONE) n++; });
          prev = now;
          if (g.year >= 194) g.over = { type: 'stop' }; else g.endTurn = true;
        },
      };
      await G.run(g, io); taken.push(n);
    }
    taken.sort((a, b) => a - b);
    const med = taken[SEEDS / 2], want = o.changes.空城占领;
    assert.ok(med >= want - 2, `${o.run}: AI took ${med} empty cities (median of ${SEEDS}), the original ${want}`);
  }
});

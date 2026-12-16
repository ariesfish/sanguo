// An AI faction's 搜索 reads a city's queue as the original's C5D2 does: each entry whose year has come gets its own
// draw, up to the first whose year has not. With the head alone (F23, 2026-10-31) an entry the ruler does not favour
// held back those he does (devblog #98/#102, 2026-11-03). The player's 搜索 stays on the head. Rules only, in Node.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as G from '../src/core/game.js';
import * as B from '../src/core/batch.js';
import { setLocale } from '../src/core/i18n.js';
import { housekeeping } from '../src/core/ai.js';
const D = JSON.parse(readFileSync(new URL('../data/game-data.json', import.meta.url)));
G.setData(D);

const id = (k) => { const i = D.officers.findIndex((o) => o.key === k); assert.ok(i >= 0, `no officer ${k}`); return i; };
// 荆州 in 194, its only city for a faction that favours neither man (10% each); 伊籍 and 周仓 already out, so the
// queue reads 徐庶 192, 诸葛亮 194. `draws` are the RNG results in turn, 99 after them.
function search(draws, year = 194) {
  const g = G.newGame(4, 1, 1), jing = D.cities.find((c) => c.key === 'jing_zhou').id;
  const f = g.factions.findIndex((x, i) => i !== g.player && x && !(D.rules.search_preference[String(i)] || []).includes(id('xu_shu')));
  for (const c of g.cities) if (c.faction === f) c.faction = G.NONE;
  const c = g.cities[jing]; c.faction = f; c.officers = c.officers.slice(0, 3);
  g.year = year;
  for (const n of ['yi_ji', 'zhou_cang']) g.officers[id(n)].status = G.SERVING;
  for (const n of ['xu_shu', 'zhuge_liang']) g.officers[id(n)].status = G.UNAPPEARED;
  const r = () => (draws.length ? draws.shift() : 99);
  housekeeping(g, f, r, () => true);
  return ['xu_shu', 'zhuge_liang'].filter((n) => c.officers.includes(id(n)));
}

test('the queue in 荆州 reads 伊籍, 周仓, 徐庶 192, 诸葛亮 194', () => {
  const q = G.searchQueue(D.cities.find((c) => c.key === 'jing_zhou').id).map((i) => D.officers[i].key);
  assert.deepEqual(q.slice(0, 4), ['yi_ji', 'zhou_cang', 'xu_shu', 'zhuge_liang']);
});
test('when 徐庶\'s draw fails, 诸葛亮 behind him gets his own draw', () => {
  assert.deepEqual(search([0, 50, 0]), ['zhuge_liang']);
});
test('both draws failing, nobody comes out', () => {
  assert.deepEqual(search([0, 50, 50]), []);
});
test('an entry whose year has not come ends the scan', () => {
  assert.deepEqual(search([0, 50, 0], 193), []);
});
test('甘宁, favouring 孙策, is not held back in 江夏 by 吕范 ahead of him, who does not', () => {
  const g = G.newGame(4, 1, 1), f = g.factions.findIndex((x) => x && x.ruler === id('sun_ce')), jx = D.cities.find((c) => c.key === 'jiang_xia').id;
  assert.ok(D.rules.search_preference[String(f)].includes(id('gan_ning')));
  assert.ok(!D.rules.search_preference[String(f)].includes(id('lv_fan')));
  for (const c of g.cities) if (c.faction === f) c.faction = G.NONE;
  const c = g.cities[jx]; c.faction = f; c.officers = [id('sun_ce')]; g.officers[id('sun_ce')].city = jx; g.factions[f].city = jx; g.year = 191;
  const draws = [0, 50, 50]; // into the search; 吕范 at 50 fails his 10%; 甘宁 at 50 passes his 90%
  housekeeping(g, f, () => (draws.length ? draws.shift() : 99), () => true);
  assert.ok(c.officers.includes(id('gan_ning'))); assert.ok(!c.officers.includes(id('lv_fan')));
});
test('when 徐庶\'s draw passes, 徐庶 comes out and 诸葛亮 waits', () => {
  assert.deepEqual(search([0, 0, 0]), ['xu_shu']);
});

// 三顾模式 (g.sangu, a new-game / 系统 option): the player's 搜索 in a city whose queue head is ready counts one visit
// for him (g.visits, kept in the record), whatever the search turns up; the third brings him in, whatever faction
// he favours. Here 徐庶 heads the queue and favours 刘备; the player is 曹操, and every draw finds gold.
function visits({ sangu = true, n = 3, full = false } = {}) {
  const g = G.newGame(2, 1, 1), jing = D.cities.find((c) => c.key === 'jing_zhou').id, c = g.cities[jing];
  const pf = Number(Object.entries(D.rules.search_preference).find(([, ids]) => ids.includes(id('xu_shu')))[0]);
  assert.notEqual(g.player, pf, '徐庶 favours someone else');
  c.faction = g.player; c.officers = g.officers.filter((o) => o.status === G.SERVING).slice(0, full ? 10 : 3).map((o) => o.id);
  g.year = 194; if (sangu) g.sangu = true;
  for (const n of ['yi_ji', 'zhou_cang']) g.officers[id(n)].status = G.SERVING;
  for (const n of ['xu_shu', 'zhuge_liang']) g.officers[id(n)].status = G.UNAPPEARED;
  // every outcome row reads 发现了金 for these searches, so the draws never reach him (a full city redraws anything ≥ 5)
  const rows = D.search_outcomes; D.search_outcomes = Object.fromEntries(Object.keys(rows).map((k) => [k, Array(8).fill(1)]));
  const out = [];
  try { for (let i = 0; i < n; i++) out.push(G.search(g, jing, c.officers[0])); } finally { D.search_outcomes = rows; }
  return { g, c, out, xu: id('xu_shu') };
}
test('三顾: the third search in his city brings the queue head in, even one who favours another ruler', () => {
  const { g, c, out, xu } = visits();
  assert.equal(out[0].joined, undefined); assert.equal(out[1].joined, undefined);
  assert.equal(out[2].joined, xu); assert.match(out[2].msg, /三顾/);
  assert.ok(c.officers.includes(xu)); assert.equal(g.officers[xu].status, G.SERVING);
  assert.equal(g.visits[xu], undefined, 'the count is cleared once he joins');
});
test('三顾: the count is kept per officer in the game, so it survives a save', () => {
  const { g, xu } = visits({ n: 2 });
  assert.equal(JSON.parse(JSON.stringify(g)).visits[xu], 2);
});
test('三顾 off: three searches that find only gold bring nobody', () => {
  const { c, out, xu } = visits({ sangu: false });
  assert.ok(out.every((r) => r.joined == null)); assert.ok(!c.officers.includes(xu));
});
test('三顾: a full city does not count a visit', () => {
  const { g, out, xu } = visits({ full: true });
  assert.ok(out.every((r) => r.joined == null)); assert.equal(g.visits?.[xu], undefined);
});

// The 16 (officer, faction) pairs of the original's preference table, file 0x33A60 (research/player-search-evidence.md
// §3). 0.3.x had 曹操's list one short: 程昱 (161) was dropped when the table was copied out, so he joined 曹操 at the
// stranger's odds.
test('search_preference holds the original table, 程昱 with 曹操 among them', () => {
  const rom = [[109, 4], [112, 4], [86, 2], [55, 4], [183, 4], [99, 2], [107, 3], [47, 3], [161, 2], [234, 3], [235, 3],
    [213, 3], [144, 4], [57, 2], [165, 2], [156, 2]];
  const got = Object.entries(D.rules.search_preference).flatMap(([f, ids]) => ids.map((i) => [i, Number(f)]));
  const key = ([i, f]) => `${i}:${f}`;
  assert.deepEqual(got.map(key).sort(), rom.map(key).sort());
  assert.ok(D.rules.search_preference['2'].includes(id('cheng_yu')));
  assert.ok(!D.rules.search_preference['2'].includes(id('guo_jia')));
});

// D50 (捕风的喵@devblog): the original sends a 下野 officer found nearby down the ronin scan ($B9EA), which returns him
// with the drawn result 5 or 6 kept and never compares him with the preference table, so a 下野 徐庶 joins free or asks
// his price like anyone else; only a 未登场 entry from the city's table can become result 7 and refuse
// (research/player-search-evidence.md §3). 0.4.3 ran every candidate through the table. Here the player is 曹操 and
// 徐庶 favours 刘备; every outcome row is forced to `res`.
function ronin(res, { status = G.RONIN, year = 190, seed = 1, lapse = false } = {}) {
  const g = G.newGame(2, 1, seed), jing = D.cities.find((c) => c.key === 'jing_zhou').id, c = g.cities[jing], xu = id('xu_shu');
  c.faction = g.player; c.officers = g.officers.filter((o) => o.status === G.SERVING).slice(0, 3).map((o) => o.id);
  g.year = year;
  for (const n of ['yi_ji', 'zhou_cang']) g.officers[id(n)].status = G.SERVING;
  g.officers[id('zhuge_liang')].status = G.UNAPPEARED; // 194: not ready in 190, so the queue gives nobody and the ronin scan runs
  const near = [jing, ...G.roads(jing)], far = D.cities.findIndex((x, i) => !near.includes(i));
  for (const o of g.officers) if (o.status === G.RONIN) o.loc = far;
  Object.assign(g.officers[xu], { status, loc: jing, loyalty: 60 });
  if (lapse) { g.noWarDeath = true; g.preferLost = [Number(Object.entries(D.rules.search_preference).find(([, ids]) => ids.includes(xu))[0])]; }
  const rows = D.search_outcomes; D.search_outcomes = Object.fromEntries(Object.keys(rows).map((k) => [k, Array(8).fill(res)]));
  try { return { g, c, xu, out: G.search(g, jing, c.officers[0]) }; } finally { D.search_outcomes = rows; }
}
test('D50: a 下野 徐庶 found nearby joins free, his loyalty set by the ruler\'s 人德, whoever he favours', () => {
  for (let seed = 0; seed < 40; seed++) {
    const { g, c, xu, out } = ronin(5, { seed });
    assert.equal(out.joined, xu, `seed ${seed}: ${out.msg}`); assert.match(out.msg, /愿意出仕/); assert.doesNotMatch(out.msg, /仁德/);
    assert.ok(c.officers.includes(xu)); assert.equal(g.officers[xu].status, G.SERVING);
    assert.equal(g.officers[xu].loyalty, G.recruitLoyalty(g.officers[g.factions[c.faction].ruler].virtue, 60));
  }
});
test('D50: a 下野 徐庶 drawn as result 6 asks his price instead of refusing', () => {
  const { g, xu, out } = ronin(6), t = g.officers[xu];
  assert.equal(out.offer, xu); assert.equal(out.price, Math.floor((t.hp + t.war + t.int) / 3)); assert.equal(out.refused, undefined);
});
test('D50: a 未登场 徐庶 at the head of the queue still goes by his preference', () => {
  const { out } = ronin(5, { status: G.UNAPPEARED, year: 194 });
  assert.match(out.msg, /仁德|拒绝/); assert.equal(out.offer, undefined);
});

// 武将不战死 (2026-11-26): once a house's ruler has been taken (g.preferLost) or the house has fallen, those who favoured
// it are found like anyone else: a 未登场 徐庶 drawn as 5 joins free, as 6 asks his price, and never refuses. Off, or
// with 刘备's house standing and untaken, he goes by his preference as before.
test('不战死: 徐庶 no longer favours 刘备 once 刘备 was taken: result 5 joins free', () => {
  for (let seed = 0; seed < 40; seed++) {
    const { c, xu, out } = ronin(5, { status: G.UNAPPEARED, year: 194, seed, lapse: true });
    assert.equal(out.joined, xu, `seed ${seed}: ${out.msg}`); assert.doesNotMatch(out.msg, /仁德|拒绝/); assert.ok(c.officers.includes(xu));
  }
});
test('不战死: once lapsed, result 6 asks his price', () => {
  const { g, xu, out } = ronin(6, { status: G.UNAPPEARED, year: 194, lapse: true }), t = g.officers[xu];
  assert.equal(out.offer, xu); assert.equal(out.price, Math.floor((t.hp + t.war + t.int) / 3));
});
test('不战死: preferOf lapses with a taken ruler or a fallen house, and only in the mode', () => {
  const g = G.newGame(2, 1, 1), xu = id('xu_shu'), liu = G.preferOf(g, xu);
  assert.equal(liu, Number(Object.entries(D.rules.search_preference).find(([, ids]) => ids.includes(xu))[0]));
  g.preferLost = [liu];
  assert.equal(G.preferOf(g, xu), liu, 'off: the preference stands');
  g.noWarDeath = true;
  assert.equal(G.preferOf(g, xu), null, 'his ruler was taken');
  const h = G.newGame(2, 1, 1); h.noWarDeath = true;
  assert.equal(G.preferOf(h, xu), liu, 'the house stands, its ruler untaken');
  G.destroyFaction(h, liu);
  assert.equal(G.preferOf(h, xu), null, 'the house fell');
});
test('不战死: an AI house whose ruler was taken loses its 90% on those who favoured it (甘宁)', () => {
  const g = G.newGame(4, 1, 1), f = g.factions.findIndex((x) => x && x.ruler === id('sun_ce')), jx = D.cities.find((c) => c.key === 'jiang_xia').id;
  for (const c of g.cities) if (c.faction === f) c.faction = G.NONE;
  const c = g.cities[jx]; c.faction = f; c.officers = [id('sun_ce')]; g.officers[id('sun_ce')].city = jx; g.factions[f].city = jx; g.year = 191;
  g.noWarDeath = true; g.preferLost = [f];
  const draws = [0, 50, 50]; // as above: 甘宁 at 50 now fails the plain 10%
  housekeeping(g, f, () => (draws.length ? draws.shift() : 99), () => true);
  assert.ok(!c.officers.includes(id('gan_ning')));
});

// The city panel's 上次搜索 (app.js noteSearch): what a search turned up is kept in the record as data (batch.js searchNoteOf) and
// told when shown (searchNoteText), in zh-Hans word for word what the note said when it kept the words, which a record written
// then still holds and shows as written.
test('上次搜索: what a search turned up is kept as data and told as the note always told it', () => {
  const told = (out) => B.searchNoteText(B.searchNoteOf(out));
  for (const res of [1, 2, 3, 4]) { // 金, 米, 大量的金, 宝物: the words the search said
    const { out } = ronin(res);
    assert.ok(out.code && out.n > 0, `${res}: ${out.msg}`);
    assert.equal(told(out), out.msg);
    assert.equal(B.searchNoteText(JSON.parse(JSON.stringify(B.searchNoteOf(out)))), out.msg, 'the same out of a record');
  }
  assert.equal(told(ronin(8).out), '一无所获');
  assert.equal(told(ronin(5).out), '徐庶出仕');
  const outs = Array.from({ length: 40 }, (_, seed) => ronin(5, { status: G.UNAPPEARED, year: 194, seed }).out), no = outs.find((o) => o.refused != null);
  assert.ok(no, 'he refuses for some seed'); assert.equal(told(no), no.msg);
  assert.equal(B.searchNoteText({ kind: 'left', who: id('xu_shu') }), '徐庶求见后离去');
  assert.equal(B.searchNoteText({ kind: 'found', gold: 73, rice: 64, treasure: 0 }), '发现了金 73、米 64');
  assert.equal(B.searchNoteText('郝昭出仕'), '郝昭出仕', 'a record that kept the words');
  setLocale('en');
  try {
    for (const w of [{ kind: 'rice', n: 81 }, { kind: 'treasure', n: 1 }, { kind: 'joined', who: id('xu_shu') }, { kind: 'found', gold: 73, rice: 0, treasure: 2 }, { kind: 'nothing' }]) {
      assert.doesNotMatch(B.searchNoteText(w), /[\u3400-\u9fff]/, JSON.stringify(w));
    }
    assert.equal(B.searchNoteText('郝昭出仕'), '郝昭出仕', 'the words are not translated');
  } finally { setLocale('zh-Hans'); }
});

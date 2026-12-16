// 地名 原版／考据 (佛砸米兰@qq, 2026-11-18): the switch shows thirteen cities under the name of the place their seat stands in.
// Only the name shown changes: ids, records and what a pack refers to stay as they were, and the row, the 说明 and the city
// panel say which names are on.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as P from '../src/core/pack.js';
import * as G from '../src/core/game.js';
import { setLocale } from '../src/core/i18n.js';
import { startGame, newCampaign } from './game.mjs';

const MVP = fileURLToPath(new URL('..', import.meta.url));
const json = (f) => JSON.parse(fs.readFileSync(MVP + f));
const base = () => P.withBaseMap(json('data/game-data.json'), json('data/base-map.json'));
const WANT = { 幽州: '北平', 并州: '晋阳', 冀州: '邺', 兖州: '陈留', 豫州: '许昌', 青州: '北海', 徐州: '下邳', 扬州: '寿春', 荆州: '南郡', 凉州: '武威', 交州: '南海', 西平关: '金城', 西安阳: '五原' };
// A pack folder as the game reads it (core/pack.js readPack): the data files, and locales/<locale>.json for format 2.
const readDir = (dir) => {
  const rd = (f) => (fs.existsSync(MVP + dir + f) ? json(dir + f) : undefined);
  const meta = rd('pack.json');
  const locales = meta?.game === 1 ? undefined : Object.fromEntries(P.PACK_LOCALES.map((l) => [l, rd(`locales/${l}.json`)]).filter(([, m]) => m));
  return { meta, cities: rd('cities.json'), roads: rd('roads.json'), factions: rd('factions.json'), officers: rd('officers.json'), locales };
};
const shownNames = (D) => D.cities.map((c) => G.cityName(c.id));

test('off, the data is as loaded; on, thirteen cities change their name and nothing else; off again, they are back', () => {
  const D = G.setData(base()), before = structuredClone(D), names = shownNames(D);
  assert.equal(G.placeNames(), false);
  G.setPlaceNames(true);
  const now = shownNames(D);
  assert.deepEqual(Object.fromEntries(D.cities.filter((c, i) => now[i] !== names[i]).map((c) => [G.cityOrigName(c.id), G.cityName(c.id)])), WANT);
  assert.equal(new Set(now).size, 30, 'no two cities share a name');
  assert.equal(G.cityName(1), '北平'); assert.equal(G.cityOrigName(1), '幽州'); assert.equal(G.cityOrigName(0), null);
  assert.deepEqual(G.placeNamePairs(), Object.entries(WANT).sort((x, y) => names.indexOf(x[0]) - names.indexOf(y[0])));
  assert.deepEqual(D, before, 'the switch touches no data: only the name shown changes');
  // In English the switch shows the English of the same places.
  setLocale('en');
  try {
    assert.equal(G.cityName(1), 'Beiping'); assert.equal(G.cityOrigName(1), 'Youzhou');
    assert.equal(new Set(shownNames(D)).size, 30, 'no two cities share a name in English either');
  } finally { setLocale('zh-Hans'); }
  G.setPlaceNames(false);
  assert.deepEqual(shownNames(D), names); assert.equal(G.cityOrigName(1), null);
  assert.equal(G.placeNamePairs().length, 13, 'the 说明 can list the pairs whichever way the switch stands');
  for (const n of ['北平', '陈留', '许昌']) assert.ok(G.placeNamePairs().some(([, b]) => b === n), `${n}: the 说明 names it as chosen for its fame (app.js PLACE_NOTE)`);
  assert.deepEqual(D, before);
});

test('a new game\'s state holds no city name (cities go by id), so a record made under either setting reads under the other', () => {
  const D = G.setData(base()); G.setPlaceNames(true);
  const text = JSON.stringify(G.newGame(4, 1, 1));
  for (const n of [...Object.keys(WANT), ...Object.values(WANT), ...D.cities.flatMap((c) => [c.key, c.hist ?? c.key])]) assert.ok(!text.includes(`"${n}"`), n);
  G.setPlaceNames(false);
});

test('a pack is read against the original symbols with the switch on, and its own city keeps a name the switch would give', () => {
  const B = base(), sample = readDir('mods/sample-cities/'), yang = B.cities.findIndex((c) => c.key === 'yang_zhou');
  G.setData(structuredClone(B)); G.setPlaceNames(true);
  const { data: D, errors } = P.mergePack(B, sample); // 会稽 like jian_an, roads to jian_ye and jian_an
  assert.deepEqual(errors, []);
  G.setData(D);
  assert.equal(G.cityName(1), '北平'); assert.equal(G.cityName(30), '会稽'); assert.equal(G.cityName(yang), '寿春');
  // A pack city whose symbol is the one the switch would show 扬州 under (base-map.json hist): 扬州 keeps its own name.
  const own = structuredClone(sample), hist = B.cities[yang].hist;
  own.cities.add[0] = { ...own.cities.add[0], key: hist, like: 'yang_zhou' };
  own.roads = [[hist, 'jian_ye'], [hist, 'yang_zhou'], ['yu_zhang', 'jiang_xia']];
  own.locales = { 'zh-Hans': { 'pack.name': '寿春样例', [`city.${hist}`]: '寿春', 'city.yu_zhang': '豫章' }, en: { 'pack.name': 'Shouchun', [`city.${hist}`]: 'Shouchun', 'city.yu_zhang': 'Yuzhang' } };
  const r = P.mergePack(B, own); assert.deepEqual(r.errors, []);
  G.setData(r.data);
  assert.equal(G.cityName(30), '寿春', 'the pack\'s city, made like 扬州, is not renamed');
  assert.equal(G.cityName(yang), '扬州', 'and the original stays 扬州 beside it'); assert.equal(G.cityOrigName(yang), null);
  assert.equal(new Set(shownNames(r.data)).size, r.data.cities.length);
  // The same pack written in format 1 (简体 names, core/pack.js fromLegacy) comes out the same way.
  const legacy = readDir('tools/fixtures/packs/test-legacy/');
  legacy.cities.add[0] = { ...legacy.cities.add[0], name: '寿春', like: '扬州' };
  legacy.roads = legacy.roads.map((p) => p.map((n) => (n === '会稽' ? '寿春' : n))).concat([['寿春', '扬州']]);
  legacy.officers.add = legacy.officers.add.map((o) => ({ ...o, ...(o.city === '会稽' ? { city: '寿春' } : {}) }));
  G.setData(structuredClone(B));
  const l = P.mergePack(B, legacy); assert.deepEqual(l.errors, []);
  G.setData(l.data);
  assert.equal(G.cityName(30), '寿春'); assert.equal(G.cityName(yang), '扬州');
  G.setPlaceNames(false);
  assert.equal(G.cityName(30), '寿春'); assert.equal(G.cityName(yang), '扬州');
  G.setData(structuredClone(B));
});

let game;
after(() => game?.close());
test('the 系统 row switches the names on the map at once, and the row, the 说明 and the city panel say so', async () => {
  game = await startGame({ width: 1440, height: 900 });
  const page = await game.open();
  {
    await newCampaign(page, '曹操');
    const row = page.locator('.sysmenu-list button', { hasText: /^地名 / }), tags = () => page.evaluate(() => document.body.innerText);
    await page.click('.sysmenu-btn');
    assert.equal(await row.textContent(), '地名 原版'); assert.match(await row.getAttribute('title'), /幽州→北平.*现在是原版$/);
    assert.ok((await tags()).includes('幽州') && !(await tags()).includes('北平'));
    await row.click();
    assert.match(await page.locator('.toast').last().textContent(), /幽州→北平等13城.*说明/);
    await page.waitForFunction(() => document.querySelector('.sysmenu-list').hidden); // closed: the map behind it is the answer
    await page.click('.sysmenu-btn');
    assert.equal(await row.textContent(), '地名 考据'); assert.match(await row.getAttribute('title'), /现在是考据$/);
    await page.click('.sysmenu-btn');
    const shown = () => page.evaluate(() => [...document.querySelectorAll('.ctag')].map((t) => t.firstChild.textContent));
    await page.waitForFunction(() => [...document.querySelectorAll('.ctag')].some((t) => t.firstChild.textContent === '北平'));
    { const t = await shown(); for (const [a, b] of Object.entries(WANT)) { assert.ok(t.includes(b), `${b} on the map`); assert.ok(!t.includes(a), `${a} gone`); } }
    assert.equal(await page.evaluate(() => localStorage.getItem('hd2d-place-names')), '1');
    const home = await page.evaluate(() => { const { g, G } = window.__game, c = g.cities.find((c) => c.faction === g.player && G.cityOrigName(c.id)); return [G.cityName(c.id), G.cityOrigName(c.id)]; });
    await page.locator('.ctag', { hasText: new RegExp(`^${home[0]}`) }).click();
    assert.equal(await page.locator('.citypanel h2').textContent(), home[0]);
    assert.equal(await page.locator('.citypanel .origname').textContent(), `原版 ${home[1]}`);
    await page.click('.sysmenu-btn'); await page.locator('.sysmenu-list button', { hasText: /^说明$/ }).click();
    const help = await page.locator('.placenames-help').textContent();
    assert.match(help, /^现在显示考据地名/); assert.match(help, /荆州→南郡/); assert.match(help, /西平关→金城/); assert.match(help, /北平、陈留、许昌取其知名/);
    await page.locator('.modal .foot button', { hasText: '关闭' }).click();
    // Kept across a restart, and read before the first name is drawn.
    await page.reload(); await page.waitForFunction(() => window.__game?.G.data());
    assert.equal(await page.evaluate(() => window.__game.G.cityName(21)), '南郡');
    assert.equal(await page.evaluate(() => window.__game.G.cityOrigName(21)), '荆州');
    // On the title the row is there too: its map is redrawn under the names chosen, and the choice is kept.
    await page.keyboard.press('Enter'); await page.waitForTimeout(300); await page.keyboard.press('Enter');
    await page.waitForFunction(() => document.body.dataset.screen === 'title' && !!document.querySelector('.sysmenu-btn'));
    await page.click('.sysmenu-btn'); await row.click();
    assert.equal(await page.evaluate(() => localStorage.getItem('hd2d-place-names')), '0');
    await page.waitForFunction(() => { const t = [...document.querySelectorAll('.ctag')].map((e) => e.firstChild.textContent); return !t.length || (t.includes('荆州') && !t.includes('南郡')); });
    assert.equal(await page.evaluate(() => window.__game.G.cityName(21)), '荆州');
  }
});

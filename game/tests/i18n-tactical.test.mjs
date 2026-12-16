// The 白兵 / 单挑 / 命令演出 / ending / war report text in English (?lang=en): every message of those tables has its English,
// and the war report's fates read in English once the locale is English. The zh-Hans text is what the other tests assert.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as G from '../src/core/game.js';
import { setLocale } from '../src/core/i18n.js';
import { warFate } from '../src/warreport.js';
G.setData(JSON.parse(readFileSync(new URL('../data/game-data.json', import.meta.url))));

const NS = ['tactical', 'duel', 'vignette', 'ending', 'warreport'];
const table = (loc, ns) => JSON.parse(readFileSync(new URL(`../locales/${loc}/${ns}.json`, import.meta.url)));

test('every tactical, duel, vignette, ending and war-report message has its English, with no Chinese in it', () => {
  for (const ns of NS) {
    const zh = table('zh-Hans', ns), en = table('en', ns);
    // English may add `<key>.one` (its singular for tn()); every other key is in both.
    assert.deepEqual(Object.keys(en).filter((k) => !(k.endsWith('.one') && Object.hasOwn(zh, k.slice(0, -4)))).sort(), Object.keys(zh).sort(), ns);
    for (const [k, v] of Object.entries(en)) assert.doesNotMatch(v, /[\u3000-\u9fff\uff00-\uffef]/, k);
  }
});

test('the war report tells each fate in the language shown', () => {
  const g = G.newGame(2, 1, 1), city = g.cities.find((c) => c.faction === 2 && c.officers.length), id = city.officers[0];
  const other = g.cities.find((c) => c.id !== city.id).id;
  const res = (o = {}) => ({ dead: [], adrift: [], captured: { byAtt: [], byDef: [] }, retreated: [], survivors: { att: [], def: [] }, loser: 'att', ...o });
  const fates = () => [warFate(g, { city: city.id }, res(), id)[0], warFate(g, { city: other }, res(), id)[0],
    warFate(g, { city: other }, res({ survivors: { att: [id], def: [] } }), id)[0], warFate(g, { city: city.id }, res({ dead: [id] }), id)[0]];
  assert.deepEqual(fates(), ['生还', `前往${G.cityName(city.id)}`, `退往${G.cityName(city.id)}`, '阵亡']);
  setLocale('en');
  try {
    assert.deepEqual(fates(), ['Survived', `Moved to ${G.cityName(city.id)}`, `Retreated to ${G.cityName(city.id)}`, 'Killed']);
    assert.doesNotMatch(G.cityName(city.id), /[\u3400-\u9fff]/, 'the city is named in English too');
  } finally { setLocale('zh-Hans'); }
});

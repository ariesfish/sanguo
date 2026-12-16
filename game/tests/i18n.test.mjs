// The data are symbols, the display tables name them (locales/<locale>/<namespace>.json, bundled by tools/i18n_build.mjs into
// src/core/locales/): the data, the map, the shipped packs' data files and the overseas regions' specs hold no Chinese; every symbol
// they use has a zh-Hans and an English name; the tables build, and the other languages name only what zh-Hans names, with the same
// {placeholders}; and no user-visible Chinese is left outside the tables (tools/i18n_lint.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { readTables } from '../tools/i18n_build.mjs';
import { CJK } from '../tools/i18n_lint.mjs';
import { setData, name, nameMatches } from '../src/core/game.js';
import { fromLegacy } from '../src/core/pack.js';
import { setLocale, nameOf } from '../src/core/i18n.js';
import { makeConverter } from '../src/zh.js';
import TABLE from '../src/zhtable.js';

const MVP = fileURLToPath(new URL('..', import.meta.url));
const json = (rel) => JSON.parse(readFileSync(join(MVP, rel), 'utf8'));
const has = (rel) => existsSync(join(MVP, rel));
const { tables } = readTables();
const ZH = tables['zh-Hans'], EN = tables.en;
const D = json('data/game-data.json'), B = json('data/base-map.json');
const REGIONS = readdirSync(join(MVP, 'tools/regions')).filter((f) => f.endsWith('.json')).map((f) => f.replace(/\.json$/, '')).sort();
const PACKS = readdirSync(join(MVP, 'mods'), { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort();
const node = (...args) => spawnSync(process.execPath, args, { cwd: MVP, encoding: 'utf8' });

// Every key and every string of a parsed JSON value (so a \u escape counts too), with where it stands.
function* strings(v, at = '') {
  if (typeof v === 'string') yield [at, v];
  else if (Array.isArray(v)) for (let i = 0; i < v.length; i++) yield* strings(v[i], `${at}[${i}]`);
  else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) { yield [`${at}.${k} (key)`, k]; yield* strings(x, `${at}.${k}`); }
}

test('the data, the map, the shipped packs\' data files and the overseas regions hold no Chinese', () => {
  const files = ['data/game-data.json', 'data/base-map.json',
    ...PACKS.flatMap((id) => readdirSync(join(MVP, 'mods', id)).filter((f) => f.endsWith('.json')).map((f) => `mods/${id}/${f}`)), // not locales/
    ...REGIONS.map((r) => `tools/regions/${r}.json`)];
  assert.ok(files.includes('mods/sample-cities/cities.json'), files.join(' '));
  const hits = [];
  for (const f of files) {
    const data = json(f);
    if (f.endsWith('/pack.json')) delete data.author; // the author's own name is metadata, not a game symbol
    for (const [at, s] of strings(data)) if (CJK.test(s)) hits.push(`${f}${at}: ${s.slice(0, 40)}`);
  }
  // The regions' modules, generated from the specs (tools/region_geo.py): their data and the spec's note in their header.
  for (const r of REGIONS) if (CJK.test(readFileSync(join(MVP, `src/regions/${r}.js`), 'utf8'))) hits.push(`src/regions/${r}.js`);
  assert.deepEqual(hits, []);
});

test('officers, cities, houses and equipment are named by a key of their own, never by a name in the data', () => {
  for (const [kind, list] of [['officers', D.officers], ['cities', D.cities], ['factions', D.factions], ['equipment', D.equipment]]) {
    const keys = list.map((x) => x.key);
    assert.ok(keys.every((k) => typeof k === 'string' && /^[a-z][a-z0-9_]*$/.test(k)), `${kind}: ${keys.filter((k) => !/^[a-z][a-z0-9_]*$/.test(k ?? '')).join(' ')}`);
    assert.equal(new Set(keys).size, keys.length, `${kind}: a key twice`);
    assert.deepEqual(list.filter((x) => 'name' in x || 'jp' in x).map((x) => x.id), [], `${kind} with a name field`);
  }
  assert.deepEqual(B.cities.filter((c) => 'name' in c).map((c) => c.id), [], 'base-map cities with a name field');
  assert.deepEqual(B.cities.map((c) => c.key), D.cities.map((c) => c.key), 'the map\'s cities are the data\'s, by key');
});

test('corrected officer names keep their IDs, old roster queries and format-1 pack references', () => {
  const hant = makeConverter(TABLE);
  setData(structuredClone(D));
  const cases = [
    [53, 'yiqu', '义渠', '蒋义渠', '蔣義渠', 'Yiqu', 'Jiang Yiqu'],
    [60, 'jinhuanjie', '金环结', '金环三结', '金環三結', 'Jinhuanjie', 'Jinhuansanjie'],
    [115, 'ren_shuang', '任双', '任夔', '任夔', 'Ren Shuang', 'Ren Kui'],
    [123, 'cao_rui', '曹睿', '曹叡', '曹叡', 'Cao Rui', 'Cao Rui'],
    [172, 'dongtunu', '董荼奴', '董荼那', '董荼那', 'Dongtunu', 'Dongtuna'],
    [188, 'mi_zhu', '糜竺', '麋竺', '麋竺', 'Mi Zhu', 'Mi Zhu'],
    [189, 'mi_fang', '糜芳', '麋芳', '麋芳', 'Mi Fang', 'Mi Fang'],
    [215, 'li_zhan', '李湛', '李堪', '李堪', 'Li Zhan', 'Li Kan'],
  ];
  try {
    for (const [id, key, old, zh, tw, oldEn, en] of cases) {
      assert.equal(D.officers[id].key, key);
      setLocale('zh-Hans');
      assert.equal(name(id), zh);
      assert.equal(hant(name(id)), tw);
      setLocale('en');
      assert.equal(name(id), en);
      for (const q of [old, zh, oldEn.toLowerCase(), en]) {
        assert.deepEqual(D.officers.filter((o) => nameMatches(o.id, q)).map((o) => o.id), [id], q);
      }
      const { officers } = fromLegacy({ meta: { game: 1 }, officers: { edit: [old, zh].map((officer) => ({ officer })) } });
      assert.deepEqual(officers.edit.map((o) => o.officer), [key, key]);
    }
    setLocale('ja');
    for (const [key, expected] of Object.entries({ xiahou_dun: '夏侯惇', xu_chu: '許褚', yu_fan: '虞翻', xing_daorong: '邢道栄',
      zhu_huan: '朱桓', xiang_chong: '向寵', cheng_bing: '程秉', pan_zhang: '潘璋', dongtunu: '董荼那' })) {
      assert.equal(nameOf('officer', key), expected);
    }
  } finally { setLocale('zh-Hans'); }
});

test('every symbol the data uses has a zh-Hans and an English name', () => {
  const want = new Set(), use = (ns, key) => { if (key != null) want.add(`${ns}.${key}`); };
  for (const o of D.officers) { use('officer', o.key); use('army', o.army); }
  for (const c of D.cities) use('city', c.key);
  for (const f of D.factions) use('faction', f.key);
  for (const e of D.equipment) { use('equip', e.key); use('equip_cat', e.cat); }
  for (const t of D.terrain_names) use('terrain', t);
  for (const vs of Object.values(D.villages)) for (const v of vs) use('village', v.kind);
  for (const c of B.cities) { use('city', c.hist); use('seat', c.seat); if (c.bank) use('river', c.bank[0]); }
  for (const r of REGIONS) {
    const spec = json(`tools/regions/${r}.json`);
    use('region', spec.name);
    for (const k of ['rivers', 'lakes', 'ranges']) for (const x of spec[k] ?? []) use('geo', x.key);
  }
  for (const ns of ['officer', 'city', 'faction', 'equip', 'army', 'village', 'equip_cat', 'terrain', 'seat', 'river', 'geo', 'region']) {
    assert.ok([...want].some((k) => k.startsWith(`${ns}.`)), `no ${ns} symbol seen`);
  }
  const missing = [...want].flatMap((k) => [...(ZH[k] == null ? [`zh-Hans ${k}`] : []), ...(EN[k] == null ? [`en ${k}`] : [])]);
  assert.deepEqual(missing, []);
});

test('the overseas regions: every river, lake and range has a key, and the generated module is its spec\'s', async () => {
  for (const r of REGIONS) {
    const spec = json(`tools/regions/${r}.json`), geo = (await import(`../src/regions/${r}.js`)).default;
    assert.equal(geo.name, spec.name);
    assert.ok(!('title' in spec) && !('title' in geo), `${r}: the title is region.${r} in locales/, not in the data`);
    for (const k of ['rivers', 'lakes', 'ranges']) {
      for (const x of [...(spec[k] ?? []), ...geo[k]]) assert.ok(typeof x.key === 'string' && !('name' in x), `${r} ${k}: ${JSON.stringify(x).slice(0, 80)}`);
    }
    assert.deepEqual(geo.lakes, spec.lakes ?? [], `${r}: lakes as in the spec`);
    assert.deepEqual(geo.ranges, spec.ranges ?? [], `${r}: ranges as in the spec`);
    const rivers = new Set((spec.rivers ?? []).map((x) => x.key));
    assert.deepEqual(geo.rivers.filter((x) => !rivers.has(x.key)).map((x) => x.key), [], `${r}: rivers the spec names`);
  }
});

test('the shipped packs are format 2 and name what they add in zh-Hans and English', () => {
  for (const id of PACKS) {
    const dir = `mods/${id}`, read = (f) => (has(`${dir}/${f}`) ? json(`${dir}/${f}`) : undefined);
    assert.equal(read('pack.json').game, 2, `${id}: pack.json game`);
    const zh = read('locales/zh-Hans.json') ?? {}, en = read('locales/en.json') ?? {};
    const names = ['pack.name', ...(read('cities.json')?.add ?? []).map((c) => `city.${c.key}`), ...(read('officers.json')?.add ?? []).map((o) => `officer.${o.key}`),
      ...(read('factions.json') ?? []).map((f) => `faction.${f.key}`)];
    for (const k of names) { assert.ok(zh[k], `${id}: no zh-Hans ${k}`); assert.ok(en[k], `${id}: no en ${k}`); }
  }
});

test('tools/i18n_build.mjs --check: the tables keep their rules and the bundles are current', () => {
  const r = node('tools/i18n_build.mjs', '--check');
  assert.equal(r.status, 0, r.stderr || r.stdout);
});

test('English and Japanese name only what zh-Hans names, with the same placeholders', () => {
  const vars = (s) => [...new Set([...String(s).matchAll(/\{(\w+)\}/g)].map((m) => m[1]))].sort();
  const bad = [];
  for (const l of ['en', 'ja']) {
    for (const [k, v] of Object.entries(tables[l])) {
      // `<key>.one`: the singular a language with plurals adds for tn() (core/i18n.js); it may leave out {n}.
      const one = !Object.hasOwn(ZH, k) && k.endsWith('.one'), base = one ? k.slice(0, -4) : k;
      if (!Object.hasOwn(ZH, base)) { bad.push(`${l} ${k}: no zh-Hans entry`); continue; }
      const want = vars(ZH[base]), got = vars(v);
      if (one ? got.some((x) => !want.includes(x)) : got.join() !== want.join()) bad.push(`${l} ${k}: {${got.join('} {')}} where zh-Hans has {${want.join('} {')}}`);
    }
  }
  assert.deepEqual(bad, []);
});

test('the English tables hold no Chinese: no CJK character, no full-width punctuation', () => {
  // U+3000 alone is allowed where a message is a separator that is the same in every language (batch.js joins officer lines with it).
  const bad = Object.entries(tables.en).filter(([, v]) => /[\u3001-\u303f\u3400-\u4dbf\u4e00-\u9fff\uff00-\uffef]/.test(v)).map(([k, v]) => `${k}: ${v}`);
  assert.deepEqual(bad, []);
});

test('tools/i18n_lint.mjs: no user-visible Chinese outside the display tables', () => {
  const r = node('tools/i18n_lint.mjs');
  assert.equal(r.status, 0, `${r.stderr.trim()}\n${r.stdout.split('\n').slice(0, 5).join('\n')}`);
});

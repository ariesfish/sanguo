// Data packs in the rules core (core/pack.js, docs/战略地图数据包扩展设计_2026-11-17.md): the merge, its errors, and whole
// AI campaigns on a pack's map. Node only, no browser. The no-pack side (every record unchanged) is tools/pack_parity.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as P from '../src/core/pack.js';
import * as G from '../src/core/game.js';
import * as A from '../src/core/ai.js';
import * as W from '../src/core/warcore.js';
import * as F from '../src/core/field.js';
import { checkRecord } from '../src/core/saveedit.js';
import { setLocale, nameOf } from '../src/core/i18n.js';

const MVP = fileURLToPath(new URL('..', import.meta.url));
const json = (f) => JSON.parse(fs.readFileSync(MVP + f));
const BASE = P.withBaseMap(json('data/game-data.json'), json('data/base-map.json'));
// A pack folder as the game reads it (core/pack.js readPack): the data files, and locales/<locale>.json for format 2.
const readDir = (dir) => {
  const rd = (f) => (fs.existsSync(MVP + dir + f) ? json(dir + f) : undefined);
  const meta = rd('pack.json');
  const locales = meta?.game === 1 ? undefined : Object.fromEntries(P.PACK_LOCALES.map((l) => [l, rd(`locales/${l}.json`)]).filter(([, m]) => m));
  return { meta, cities: rd('cities.json'), roads: rd('roads.json'), factions: rd('factions.json'), officers: rd('officers.json'), locales };
};
const FIX = readDir('tools/fixtures/packs/test-faction/'), SAMPLE = readDir('mods/sample-cities/'), LEGACY = readDir('tools/fixtures/packs/test-legacy/');
const merge = (pack) => P.mergePack(BASE, pack);
const edit = (fn) => { const p = structuredClone(FIX); fn(p); return merge(p); };

test('the sample pack and the fixture merge cleanly', () => {
  for (const p of [SAMPLE, FIX]) assert.deepEqual(merge(p).errors, []);
  const { data: D } = merge(FIX);
  assert.equal(D.factions.length, 9);
  assert.deepEqual(D.factions[7], { id: 7, key: null, ruler: null, placeholder: true });
  assert.equal(D.cities.length, 33);
  assert.deepEqual(D.cities[30].roads, [15, 17]);
  assert.ok(D.cities[15].roads.includes(30), 'roads go both ways');
  assert.equal(D.cities[17].faction, 8, '建安 edited to 越');
  assert.equal(D.officers[37 + 200].key, 'gou_jian');
  assert.deepEqual(D.strings, FIX.locales, 'the pack\'s names go with its data');
  G.setData(structuredClone(D));
  assert.equal(G.name(237), '勾践'); assert.equal(G.cityName(30), '会稽'); assert.equal(nameOf('faction', 'yue'), '越');
  assert.equal(G.packName(), '测试势力');
  setLocale('en');
  try { assert.equal(G.name(237), 'Gou Jian'); assert.equal(G.cityName(30), 'Kuaiji'); assert.equal(G.packName(), 'Test: faction'); } finally { setLocale('zh-Hans'); }
  assert.equal(D.cities[30].officers[0], 237, 'the ruler leads his city');
  assert.equal(D.officers[237].art, 138, 'a new officer borrows his like officer\'s pictures');
  assert.deepEqual(D.maps[30], BASE.maps[17], 'a new city borrows its like city\'s field');
  assert.ok(D.rules.turn_orders.every((row) => row.length === 8 && row[7] === 8));
  assert.ok(D.rules.flood_cities.includes(30) && D.rules.drought_cities.includes(32));
  assert.deepEqual(BASE.rules.turn_orders[0], [0, 1, 2, 3, 6, 5, 4], 'the base data is never touched');
  assert.equal(BASE.cities.length, 30);
});

test('each kind of mistake is named', () => {
  const has = (r, s) => assert.ok(r.errors.some((e) => e.includes(s)), `${s} in ${r.errors.join(' | ')}`);
  assert.equal(edit(() => {}).data != null, true);
  has(edit((p) => { p.meta.id = 'Bad Id'; }), 'id 只能用');
  has(edit((p) => { p.meta.game = 3; }), 'game 应为 2');
  has(edit((p) => { p.meta.name = '测试势力'; }), '不认识的字段 name（格式 2 的包名和说明写在 locales/<语言>.json 的 pack.name）');
  has(edit((p) => { p.cities.add[0].key = 'Kuai Ji'; }), 'key 必填');
  has(edit((p) => { p.cities.add[0].name = '会稽'; }), '不认识的字段 name（格式 2 写 key');
  has(edit((p) => { p.cities.add[0].key = 'luo_yang'; }), '城 key「luo_yang」重复');
  has(edit((p) => { p.cities.add[0].like = 'kuai_ji'; }), '城「kuai_ji」不存在于原版');
  has(edit((p) => { p.cities.add[0].like = '建安'; }), '城「建安」不存在于原版'); // a 简体 name is no symbol in format 2
  has(edit((p) => { p.cities.add[0].lon = 140; }), '落在原版沙盘之外');
  has(edit((p) => { p.cities.add[1].lon = 120.4; p.cities.add[1].lat = 30.1; }), '离 kuai_ji 太近');
  has(edit((p) => { p.cities.add[0].tier = 'huge'; }), 'tier 只能是');
  has(edit((p) => { p.cities.add[0].style = 'french'; }), 'style 只能是');
  has(edit((p) => { p.cities.add[0].gold = 20000; }), 'gold 应为 0–9999');
  has(edit((p) => { p.cities.edit.push({ city: 'luo_yang', lon: 112 }); }), '不能改原版城的经纬度');
  has(edit((p) => { p.roads.push(['kuai_ji', 'kuai_ji']); }), '同一座城');
  has(edit((p) => { p.roads.push(['kuai_ji', 'jian_ye']); }), 'kuai_ji–jian_ye 已经有路');
  has(edit((p) => { p.roads.push(['kuai_ji', 'chang_sha_cheng']); }), '城「chang_sha_cheng」不存在');
  has(edit((p) => { p.roads = p.roads.filter((r) => !r.includes('he_pu')); }), '没有道路相连：he_pu');
  has(edit((p) => { p.factions[0].colors.flag = 'red'; }), 'colors 应为');
  has(edit((p) => { p.factions[0].ruler = 'liu_bei'; }), 'liu_bei 已是别的势力的君主');
  has(edit((p) => { p.factions[0].like = 'yue'; }), '不存在于原版');
  has(edit((p) => { p.factions = Array.from({ length: 9 }, (_, i) => ({ ...p.factions[0], key: `house${i}` })); }), '最多 8 个新势力');
  has(edit((p) => { p.factions.push({ ...p.factions[0], ruler: 'fan_li' }); }), '势力 key「yue」重复');
  has(edit((p) => { p.officers.add[0].like = 'diao_chan'; }), '武将「diao_chan」不存在');
  has(edit((p) => { p.officers.add[0].key = 'guan_yu'; }), '武将 key「guan_yu」重复');
  has(edit((p) => { p.officers.add[0].army = '山'; }), 'army 只能是 plain / mountain / water');
  has(edit((p) => { p.officers.edit[0].army = '水'; }), 'army 只能是 plain / mountain / water');
  has(edit((p) => { p.officers.add[2].city = 'kuai_ji'; }), '有归属却没有武将');
  has(edit((p) => { p.cities.edit.push({ city: 'bing_zhou', faction: 'yue' }); }), '原版势力 liu_bei');
  has(edit((p) => { p.officers.add[0].city = 'he_pu'; }), '所在的 he_pu 不属于本势力');
  has(edit((p) => { p.officers.edit.push({ officer: 'cao_cao', year: 200 }); }), '不能改原版武将的登场年');
  has(edit((p) => { p.officers.add[4].faction = null; }), 'faction 必填');
  has(edit((p) => { p.officers.add.push(...Array.from({ length: 9 }, (_, i) => ({ key: `bing${i}`, like: 'cheng_pu', city: 'kuai_ji' }))); }), '开局武将 11 人');
  has(edit((p) => { p.cities.oops = []; }), '不认识 oops');
  has(edit((p) => { p.meta.regions = ['japan']; }), '不是已开放的官方扩展地块');
  // The original's things go by their symbols or their ids, as before.
  const jianAn = BASE.cities.findIndex((c) => c.key === 'jian_an');
  const byId = edit((p) => { p.cities.add[0].like = jianAn; p.factions[0].ruler = BASE.officers.length; p.roads[0] = [BASE.cities.length, 'jian_ye']; });
  assert.deepEqual(byId.errors, []);
  assert.deepEqual(byId.data, merge(FIX).data);
});

// locales/<locale>.json: the pack's names, checked as strictly as the data (they reach the page as text and as markup).
test('a pack\'s names: each kind of mistake in its locales is named', () => {
  const has = (r, s) => assert.ok(r.errors.some((e) => e.includes(s)), `${s} in ${r.errors.join(' | ')}`);
  has(edit((p) => { p.locales.fr = { 'pack.name': 'Test' }; }), 'locales/fr.json：不认识的语言 fr');
  has(edit((p) => { p.locales.en = ['Yue']; }), 'locales/en.json：应为 JSON 对象');
  has(edit((p) => { p.locales = 'en'; }), 'locales：应为 JSON 对象');
  has(edit((p) => { p.locales.en['ui.title'] = 'Title'; }), '「ui.title」不是可写的名字');
  has(edit((p) => { p.locales.en['officer.Gou Jian'] = 'Gou Jian'; }), '「officer.Gou Jian」不是可写的名字');
  has(edit((p) => { p.locales.en['pack.author'] = 'me'; }), '「pack.author」不是可写的名字');
  has(edit((p) => { p.locales.en['officer.gou_jian'] = '<b>Gou</b>'; }), 'locales/en.json：officer.gou_jian 应为1–24 字的文字');
  has(edit((p) => { p.locales['zh-Hans']['city.kuai_ji'] = ''; }), 'city.kuai_ji 应为1–24 字的文字');
  has(edit((p) => { p.locales.en['city.kuai_ji'] = 'Kuaiji, seat of the commandery of Kuaiji'; }), 'city.kuai_ji 应为1–24 字的文字');
  has(edit((p) => { p.locales.en['faction.yue'] = 7; }), 'faction.yue 应为1–24 字的文字');
  has(edit((p) => { p.locales.en['pack.description'] = 'x'.repeat(201); }), 'pack.description 应为200 字以内的文字');
  has(edit((p) => { delete p.locales.en['pack.name']; delete p.locales['zh-Hans']['pack.name']; }), 'pack.name 必填');
  has(edit((p) => { delete p.locales.en['officer.fan_li']; delete p.locales['zh-Hans']['officer.fan_li']; }), 'officers.json add[1] fan_li：没有名字：在 locales/<语言>.json 里写 "officer.fan_li"');
  has(edit((p) => { delete p.locales.en['faction.yue']; delete p.locales['zh-Hans']['faction.yue']; }), '没有名字：在 locales/<语言>.json 里写 "faction.yue"');
  has(edit((p) => { p.locales.en['city.kuaiji'] = 'Kuaiji'; }), 'locales/en.json：「city.kuaiji」不是本包新增的城、武将或势力');
  has(edit((p) => { p.locales.en['officer.guan_yu'] = 'Lord Guan'; }), '「officer.guan_yu」不是本包新增的城、武将或势力'); // the original's names are the game's
  // A name in one language is enough; a seat's name is optional, and only for the pack's own cities.
  assert.deepEqual(edit((p) => { delete p.locales['zh-Hans']['officer.fan_li']; p.locales.ja = { 'officer.fan_li': '范蠡' }; }).errors, []);
  assert.deepEqual(edit((p) => { p.locales.en['seat.kuai_ji'] = 'Shanyin'; }).errors, []);
  has(edit((p) => { p.locales.en['seat.jian_an'] = 'Jianan'; }), '「seat.jian_an」不是本包新增的城、武将或势力');
});

// A pack that names something in English only shows that name in every language, zh-Hans included (core/i18n.js falls back
// zh-Hans → en → the key): nothing is ever shown blank or as its symbol.
test('a pack named only in English shows its English names in zh-Hans too', () => {
  const r = edit((p) => { p.locales = { en: p.locales.en }; });
  assert.deepEqual(r.errors, []);
  G.setData(structuredClone(r.data));
  for (const l of ['zh-Hans', 'en', 'ja']) {
    setLocale(l);
    try {
      assert.equal(G.packName(), 'Test: faction', l);
      assert.equal(G.name(237), 'Gou Jian', l); assert.equal(G.cityName(30), 'Kuaiji', l);
      assert.equal(G.seatName(30), 'Kuaiji', `${l}: no seat written, the city's name`);
    } finally { setLocale('zh-Hans'); }
  }
  assert.equal(G.name(0), '阿会喃', 'the original\'s names are untouched');
  // and one named only in zh-Hans shows its zh-Hans names in English
  const zh = edit((p) => { p.locales = { 'zh-Hans': p.locales['zh-Hans'] }; });
  assert.deepEqual(zh.errors, []);
  G.setData(structuredClone(zh.data));
  setLocale('en');
  try { assert.equal(G.packName(), '测试势力'); assert.equal(G.name(237), '勾践'); assert.equal(G.name(0), 'Ahuinan'); } finally { setLocale('zh-Hans'); }
  // a pack that writes no name at all is told so
  assert.ok(edit((p) => { p.locales = {}; }).errors.some((e) => e.includes('pack.name 必填')));
  G.setData(structuredClone(BASE));
  assert.equal(G.packName(), '', 'no pack, no name');
});

// Format 1 (names in 简体, pack.json name) still loads (core/pack.js fromLegacy). tools/fixtures/packs/test-legacy is
// test-faction as it was written in format 1: it merges to the same data, but for the new things' symbols and the strings.
test('a format-1 pack still loads: the same data as its format-2 rewrite, its 简体 names as zh-Hans strings', () => {
  assert.equal(LEGACY.meta.game, 1);
  G.setData(structuredClone(BASE)); // no pack in play (the title screen, where a pack is chosen)
  const old = merge(LEGACY), now = merge(FIX);
  assert.deepEqual(old.errors, []);
  const strip = (d) => ({
    ...d, strings: null, pack: null,
    officers: d.officers.map(({ key, ...o }) => o), cities: d.cities.map(({ key, ...c }) => c), factions: d.factions.map(({ key, ...f }) => f),
  });
  assert.deepEqual(strip(old.data), strip(now.data));
  assert.deepEqual(old.data.pack, { ...now.data.pack, id: 'test-legacy', legacy: true });
  // The original's things keep their own symbols; the new ones get `<pack>_<kind><n>`, named in zh-Hans only.
  const keys = (d) => [d.officers.slice(237).map((o) => o.key), d.cities.slice(30).map((c) => c.key), d.factions.slice(8).map((f) => f.key)];
  assert.deepEqual(keys(old.data), [['test_legacy_o0', 'test_legacy_o1', 'test_legacy_o2', 'test_legacy_o3', 'test_legacy_o4'], ['test_legacy_c0', 'test_legacy_c1', 'test_legacy_c2'], ['test_legacy_f0']]);
  assert.deepEqual(old.data.officers.slice(0, 237).map((o) => o.key), BASE.officers.map((o) => o.key));
  assert.deepEqual(Object.keys(old.data.strings), ['zh-Hans']);
  const zh = old.data.strings['zh-Hans'];
  assert.equal(zh['pack.name'], '测试旧格式');
  assert.deepEqual(Object.entries(zh).filter(([k]) => k !== 'pack.name').map(([, v]) => v).sort(),
    Object.entries(FIX.locales['zh-Hans']).filter(([k]) => k !== 'pack.name').map(([, v]) => v).sort(), 'the same names');
  assert.ok(!Object.keys(zh).some((k) => /^(officer|city|faction)\.(guan_yu|zhang_fei|jian_an|sun_ce)$/.test(k)), 'no strings for the original\'s things it points at');
  // On screen it is the same pack, in every language (English shows the 简体 names: the pack has no others).
  G.setData(structuredClone(old.data));
  const g9 = { factions: Array.from({ length: 9 }, () => ({})) };
  const shown = () => [G.packName(), G.name(237), G.name(241), G.cityName(30), G.cityName(32), G.factionName(g9, 8)];
  assert.deepEqual(shown(), ['测试旧格式', '勾践', '伍子胥', '会稽', '合浦', '越']);
  setLocale('en');
  try { assert.deepEqual(shown(), ['测试旧格式', '勾践', '伍子胥', '会稽', '合浦', '越']); assert.equal(G.name(0), 'Ahuinan'); } finally { setLocale('zh-Hans'); }
  // Its 平 / 山 / 水 army values become format 2's, and a mistake in it is named by what it wrote.
  G.setData(structuredClone(BASE));
  const army = structuredClone(LEGACY); army.officers.add[0].army = '山'; army.officers.edit[0].army = '水';
  const a = merge(army);
  assert.deepEqual(a.errors, []);
  assert.equal(a.data.officers[237].army, 'mountain'); assert.equal(a.data.officers[a.data.officers.findIndex((o) => o.key === 'guan_yu')].army, 'water');
  const bad = structuredClone(LEGACY); bad.cities.add[0].like = '长沙城';
  assert.ok(merge(bad).errors.some((e) => e.includes('城「长沙城」不存在于原版')), merge(bad).errors.join(' | '));
  // A format-2 pack marked game 1 is read as format 1, and its things come out nameless rather than half-loaded.
  const mixed = structuredClone(FIX); mixed.meta.game = 1;
  assert.ok(merge(mixed).errors.some((e) => e.includes('没有名字')), merge(mixed).errors.join(' | '));
});

// tools/pack_upgrade.mjs rewrites a format-1 pack as format 2: the rewrite merges to the very data the game makes of the original.
test('pack_upgrade rewrites a format-1 pack into one that merges to the same data', async () => {
  const os = await import('node:os'), path = await import('node:path'), { execFileSync } = await import('node:child_process');
  const dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'pack-')), 'test-legacy');
  fs.cpSync(MVP + 'tools/fixtures/packs/test-legacy', dir, { recursive: true });
  execFileSync(process.execPath, [MVP + 'tools/pack_upgrade.mjs', dir]);
  const rd = (f) => (fs.existsSync(path.join(dir, f)) ? JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')) : undefined);
  const up = { meta: rd('pack.json'), cities: rd('cities.json'), roads: rd('roads.json'), factions: rd('factions.json'), officers: rd('officers.json'), locales: { 'zh-Hans': rd('locales/zh-Hans.json') } };
  assert.equal(up.meta.game, 2); assert.equal(up.meta.name, undefined);
  assert.equal(up.factions[0].ruler, 'test_legacy_o0'); assert.equal(up.officers.edit[0].officer, 'guan_yu'); assert.deepEqual(up.roads[0], ['test_legacy_c0', 'jian_ye']);
  G.setData(structuredClone(BASE));
  const a = merge(up), b = merge(LEGACY);
  assert.deepEqual(a.errors, []);
  const { pack: pa, ...da } = a.data, { pack: { legacy, ...pb }, ...db } = b.data;
  assert.deepEqual(da, db);
  assert.deepEqual(pa, pb); assert.equal(legacy, true, 'a pack read as format 1 says so');
});

// Format 1's optional `seat` (0–200 characters): an empty one is no seat at all (the city's name stands for it), and a long one
// loads, read directly and after tools/pack_upgrade.mjs alike. Format 2 takes a seat of up to 200 for that reason.
test('a format-1 seat: empty is none, up to 200 loads, directly and through pack_upgrade', async () => {
  const os = await import('node:os'), path = await import('node:path'), { execFileSync } = await import('node:child_process');
  const upgraded = (pack) => {
    const dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'pack-')), pack.meta.id);
    fs.mkdirSync(dir);
    for (const [f, v] of [['pack', pack.meta], ['cities', pack.cities], ['roads', pack.roads], ['factions', pack.factions], ['officers', pack.officers]]) if (v !== undefined) fs.writeFileSync(path.join(dir, `${f}.json`), JSON.stringify(v));
    execFileSync(process.execPath, [MVP + 'tools/pack_upgrade.mjs', dir]);
    const rd = (f) => (fs.existsSync(path.join(dir, f)) ? JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')) : undefined);
    return { meta: rd('pack.json'), cities: rd('cities.json'), roads: rd('roads.json'), factions: rd('factions.json'), officers: rd('officers.json'), locales: { 'zh-Hans': rd('locales/zh-Hans.json') } };
  };
  G.setData(structuredClone(BASE));
  const withSeat = (seat) => { const p = structuredClone(LEGACY); p.cities.add[0].seat = seat; return p; };
  for (const [seat, want] of [['', null], ['山阴'.repeat(40) + '城', '山阴'.repeat(40) + '城'], ['会'.repeat(200), '会'.repeat(200)]]) {
    for (const [how, pack] of [['direct', withSeat(seat)], ['upgraded', upgraded(withSeat(seat))]]) {
      const r = merge(pack), what = `${how}, seat of ${seat.length}`;
      assert.deepEqual(r.errors, [], what);
      const c = r.data.cities[30];
      assert.equal(r.data.strings['zh-Hans'][`seat.${c.key}`] ?? null, want, what);
      assert.equal(c.seat, want == null ? null : c.key, what);
      G.setData(structuredClone(r.data));
      assert.equal(G.seatName(30), want ?? '会稽', `${what}: what the 说明 shows`);
      G.setData(structuredClone(BASE));
    }
  }
  // Past 200 it was refused in format 1 too.
  assert.ok(merge(withSeat('会'.repeat(201))).errors.some((e) => e.includes('1–200')), 'a seat of 201 is refused');
});

// A whole campaign on a pack's map, every house by the AI: no throw, and the record stays sound.
async function campaign(D, seed, player, months) {
  G.setData(structuredClone(D));
  const g = G.newGame(player, seed % 3, seed);
  const io = {
    event: async () => {}, chooseHeir: async (f) => G.autoHeir(g, f), allianceOffer: async () => true,
    war: async (war) => { const field = new F.Field(g, war, null); while (!field.over) { for (const _ of field.aiActions(field.turn)); field.endTurn(); } W.resolveWar(g, war, field.result()); await G.checkFactions(g, io); },
    afterWar: async () => G.checkFactions(g, io),
    aiTurn: async (f) => { await A.aiTurn(g, f, io); if ((g.year - 189) * 12 + g.month >= months) throw g; },
    playerTurn: async () => { g.endTurn = true; if ((g.year - 189) * 12 + g.month >= months) throw g; },
  };
  try { await G.run(g, io); } catch (x) { if (x !== g) throw x; }
  return g;
}
test('a new city\'s building style is looks only: kept on the record when not han, and nothing else changes', () => {
  // docs/城池风格模型_方案_2026-11-22.md: the sand table and the 2D map draw it; no rule reads it, so the save format is as before.
  const plain = merge(FIX).data, styled = edit((p) => { p.cities.add[0].style = 'japan'; p.cities.add[1].style = 'han'; });
  assert.deepEqual(styled.errors, []);
  assert.equal(styled.data.cities[30].style, 'japan');
  assert.ok(!('style' in styled.data.cities[31]) && !('style' in plain.cities[30]), 'han, written or not, leaves the record as it was');
  const { style, ...rest } = styled.data.cities[30];
  assert.deepEqual(rest, plain.cities[30]);
  assert.equal(P.PACK_FORMAT, 2);
});

test("a new officer's woman-general look is a look only: kept on his record, every number and picture else from like", () => {
  // tools/heroine_prompts.mjs: the 白兵 sprite, 单挑 and march strips app.js battleArt loads; portraits and rules stay like's.
  const plain = merge(FIX).data, n = BASE.officers.length;
  const dressed = edit((p) => { p.officers.add[0].look = 'f-spear'; });
  assert.deepEqual(dressed.errors, []);
  const o = dressed.data.officers[n];
  assert.equal(o.look, 'f-spear');
  const { look, ...rest } = o;
  assert.deepEqual(rest, plain.officers[n]);
  assert.ok(plain.officers.every((x) => !('look' in x)), 'no look written, none on the record');
  G.setData(dressed.data); assert.equal(G.lookOf(n), 'f-spear'); assert.equal(G.lookOf(0), null); assert.equal(G.artOf(n), plain.officers[n].art);
  const bad = edit((p) => { p.officers.add[0].look = 'f-axe'; });
  assert.ok(bad.errors.some((e) => e.includes('look "f-axe" 不认识')), bad.errors.join(' | '));
  // Every look has its whole set, listed for the game, with the 单挑 moves of its weapon class.
  assert.deepEqual(json('assets/ai/sprites/heroines.json').sort(), Object.keys(P.HEROINE_LOOKS).sort());
  const extra = json('assets/ai/sprites/duel/extra.json'), spin = json('assets/ai/sprites/duel/spin.json'), leap = json('assets/ai/sprites/duel/leap.json');
  for (const [k, cls] of Object.entries(P.HEROINE_LOOKS)) {
    for (const f of [`officers/${k}.png`, `duel/${k}.png`, `march/${k}.png`, ...['', '-turn', '-wheel', '-c', '-spin', '-leap'].map((v) => `duel/${k}${v}.json`)]) assert.ok(fs.existsSync(`${MVP}assets/ai/sprites/${f}`), f);
    assert.equal(json(`assets/ai/sprites/duel/${k}.json`).weapon, cls, k);
    assert.ok(extra.includes(k) && spin.includes(k) && leap.includes(k), k);
    for (const l of ['officers', 'duel', 'march']) assert.ok(!json(`assets/ai/sprites/${l}/index.json`).includes(k), `${k} kept out of ${l}/index.json`);
  }
});

test("a new house's troop looks are looks only: kept on its faction, checked against the kinds they dress", () => {
  // docs/扩展兵种_方案_2026-11-24.md: the 白兵 view reads them (G.factionTroops); the squads keep the rules of the kind they dress.
  const wear = { soldier: 'ashigaru', cavalry: 'steppe' };
  const plain = merge(FIX).data, dressed = edit((p) => { p.factions[0].troops = wear; });
  assert.deepEqual(dressed.errors, []);
  const yue = dressed.data.factions.find((f) => f.key === 'yue');
  assert.deepEqual(yue.troops, wear);
  const { troops, ...rest } = yue;
  assert.deepEqual(rest, plain.factions.find((f) => f.key === 'yue'));
  assert.ok(plain.factions.every((f) => !('troops' in f)), 'no troops written, none on the record');
  G.setData(dressed.data); assert.deepEqual(G.factionTroops(yue.id), wear); assert.equal(G.factionTroops(0), null);
  const has = (r, s) => assert.ok(r.errors.some((e) => e.includes(s)), `${s} in ${r.errors.join(' | ')}`);
  has(edit((p) => { p.factions[0].troops = {}; }), 'troops 应为');
  has(edit((p) => { p.factions[0].troops = ['ashigaru']; }), 'troops 应为');
  has(edit((p) => { p.factions[0].troops = { archer: 'ashigaru' }; }), 'troops 的 "archer"');
  has(edit((p) => { p.factions[0].troops = { soldier: 'elephant' }; }), 'troops 的 "soldier": "elephant"'); // an elephant is cavalry
  // Every strip of a look keeps its borrowed kind's pixel scale (ref, tacticalview.js card), or the elephant shrinks to a horse.
  const idle = (k) => json(`assets/ai/sprites/troops/attacker-${k}.json`).figH;
  for (const [kind, looks] of Object.entries(P.TROOP_LOOKS)) for (const l of looks) for (const side of ['attacker', 'defender']) for (const v of ['', '-v2', '-turn', '-v2-turn']) {
    const f = `assets/ai/sprites/troops/${side}-${l}${v}`;
    assert.ok(fs.existsSync(`${MVP}${f}.png`), f);
    assert.equal(json(`${f}.json`).ref, idle(kind), f);
  }
});

test('troop looks on an officer, new or original, go with him whatever house he serves', () => {
  // officers.json troops: his squads' looks, kind by kind over his faction's (G.officerTroops), so not bound to a house.
  const r = edit((p) => {
    p.factions[0].troops = { soldier: 'ashigaru', cavalry: 'steppe' };
    p.officers.add.find((o) => o.key === 'fan_li').troops = { soldier: 'hillman' };
    p.officers.edit.find((o) => o.officer === 'guan_yu').troops = { cavalry: 'elephant' };
  });
  assert.deepEqual(r.errors, []);
  const D = r.data, id = (k) => D.officers.findIndex((o) => o.key === k), yue = D.factions.find((f) => f.key === 'yue').id;
  assert.deepEqual(D.officers[id('fan_li')].troops, { soldier: 'hillman' });
  assert.deepEqual(D.officers[id('guan_yu')].troops, { cavalry: 'elephant' });
  assert.ok(!('troops' in D.officers[id('gou_jian')]) && !('troops' in D.officers[id('zhang_fei')]), 'no troops written, none on the record');
  G.setData(D);
  assert.deepEqual(G.officerTroops(id('fan_li'), yue), { soldier: 'hillman', cavalry: 'steppe' }); // his own over his house's
  assert.deepEqual(G.officerTroops(id('gou_jian'), yue), { soldier: 'ashigaru', cavalry: 'steppe' }); // his house's
  for (const f of [1, 3, yue]) assert.deepEqual(G.officerTroops(id('guan_yu'), f), { cavalry: 'elephant', ...(f === yue ? { soldier: 'ashigaru' } : {}) });
  assert.equal(G.officerTroops(id('zhang_fei'), 1), null);
  assert.deepEqual(merge(FIX).data.officers.map(({ troops, ...o }) => o), D.officers.map(({ troops, ...o }) => o), 'looks only');
  const has = (x, s) => assert.ok(x.errors.some((e) => e.includes(s)), `${s} in ${x.errors.join(' | ')}`);
  has(edit((p) => { p.officers.add[0].troops = {}; }), 'troops 应为');
  has(edit((p) => { p.officers.add[0].troops = { soldier: 'elephant' }; }), 'troops 的 "soldier": "elephant"');
  has(edit((p) => { p.officers.edit[0].troops = { archer: 'ashigaru' }; }), 'troops 的 "archer"');
});

test('the AI plays twenty years on a pack with a new house', async () => {
  const { data: D } = merge(FIX);
  let houseWon = 0;
  for (let s = 1; s <= 8; s++) {
    const g = await campaign(D, 1000 + s, s % 2 ? -1 : 8, 240);
    const seat = g.cities.flatMap((c) => c.officers);
    assert.equal(seat.length, new Set(seat).size, 'an officer in two cities');
    assert.ok(g.cities.every((c) => c.officers.length <= 10 && (c.faction === G.NONE) === !c.officers.length));
    assert.ok(g.cities.every((c) => Number.isFinite(c.gold) && c.gold >= 0 && c.gold <= 9999));
    assert.equal(g.factions[7].ruler, null, 'the placeholder never rules');
    assert.ok(g.aiCursor.every((i) => i >= 0 && i <= g.cities.length));
    assert.ok(g.cities.every((c) => c.faction === G.NONE || g.factions[c.faction]));
    if (g.cities.some((c) => c.faction === 8)) houseWon++;
    assert.equal(G.upgrade(JSON.parse(JSON.stringify(g))) != null, true, 'the record reloads');
  }
  assert.ok(houseWon > 0, 'the new house held a city somewhere');
});

test('a record knows its pack', async () => {
  const { data: D } = merge(FIX);
  G.setData(structuredClone(D));
  const g = G.newGame(8, 0, 7);
  assert.deepEqual(g.pack, { id: 'test-faction', version: '1.2.0' });
  assert.equal(g.factions.length, 9); assert.equal(g.factions[8].alliance.length, 9);
  assert.equal(G.packMismatch(g), null);
  assert.equal(checkRecord(g), null);
  const later = { ...structuredClone(g), pack: { id: 'test-faction', version: '2.0.0' } };
  assert.match(G.packMismatch(later), /主版本号不同/);
  assert.equal(G.upgrade(later), null);
  assert.equal(G.upgrade({ ...structuredClone(g), pack: { id: 'test-faction', version: '1.9' } }) != null, true, 'a minor version loads');
  G.setData(structuredClone(BASE));
  assert.match(G.packMismatch(g), /数据包「test-faction」/);
  assert.equal(G.upgrade(structuredClone(g)), null);
  const plain = G.newGame(4, 0, 7);
  assert.equal('pack' in plain, false, 'no pack, no field: the record is as before');
  assert.equal(plain.factions.length, 7);
  G.setData(structuredClone(D));
  assert.match(G.packMismatch(plain), /本体/);
});

test('a realm past 30 cities keeps the last command-book entry', () => {
  const { data: D } = merge(FIX);
  G.setData(structuredClone(D));
  const g = G.newGame(8, 0, 1);
  for (const c of g.cities) c.faction = 8;
  assert.equal(G.books(g, 8), D.rules.books.at(-1));
});

test('the author\'s checker: the shipped packs pass, a seat in the sea or on a river does not', async () => {
  const { checkPack } = await import('../tools/check_pack.mjs');
  const os = await import('node:os'), path = await import('node:path');
  assert.deepEqual(checkPack(MVP + 'mods/sample-cities').errors, []);
  assert.deepEqual(checkPack(MVP + 'tools/fixtures/packs/test-faction').errors, []);
  // A format-1 pack passes too, told it can be rewritten as format 2.
  const old = checkPack(MVP + 'tools/fixtures/packs/test-legacy');
  assert.deepEqual(old.errors, []);
  assert.ok(old.warnings.some((w) => w.includes('格式 1') && w.includes('pack_upgrade.mjs')), old.warnings.join(' | '));
  const dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'pack-')), 'wet-town');
  fs.mkdirSync(dir);
  const write = (f, v) => fs.writeFileSync(path.join(dir, f), JSON.stringify(v));
  write('pack.json', { ...SAMPLE.meta, id: 'wet-town' });
  write('roads.json', SAMPLE.roads);
  fs.mkdirSync(path.join(dir, 'locales'));
  for (const [l, m] of Object.entries(SAMPLE.locales)) write(`locales/${l}.json`, m);
  write('cities.json', { add: [{ ...SAMPLE.cities.add[0], lon: 122.5, lat: 29.0 }, { ...SAMPLE.cities.add[1], lon: 115.89, lat: 28.68 }] });
  const { errors } = checkPack(dir);
  assert.ok(errors.some((e) => e.includes('会稽') && e.includes('在水里')), errors.join(' | '));
  assert.ok(errors.some((e) => e.includes('豫章') && /压在(河|湖)上/.test(e)), errors.join(' | '));
  // A town in the sand table's mountains is allowed, with a warning (its walls would show through the range).
  assert.deepEqual(checkPack(MVP + 'mods/sample-cities').warnings, []);
  write('cities.json', { add: [SAMPLE.cities.add[0], { ...SAMPLE.cities.add[1], lon: 116.17, lat: 27.8 }] });
  const hill = checkPack(dir);
  assert.deepEqual(hill.errors, []);
  assert.ok(hill.warnings.some((w) => w.includes('豫章') && w.includes('山脉')), hill.warnings.join(' | '));
  // A town on the japan board with no style is told the styles exist; with one, nothing is said.
  const jp = checkPack(MVP + 'tools/fixtures/packs/test-japan').warnings, st = checkPack(MVP + 'tools/fixtures/packs/test-styles').warnings;
  assert.ok(jp.some((w) => w.includes('江户') && w.includes('"style"')), jp.join(' | '));
  assert.ok(!st.some((w) => w.includes('"style"') && !w.includes('博多')) && st.some((w) => w.includes('博多') && w.includes('"style"')), st.join(' | '));
});

// A new officer goes into an original city's 搜索 queue or an original house's 自动出仕 queue by year (core/pack.js byYear). Both
// are taken from the head, which waits for his year (game.js queueHead; the AI's search stops at the first entry not yet due), so
// one put at the end behind an original of a later year could not come out before that one: a 190 officer in 长安 waited for 钟会
// (209). A pack's own city keeps its author's order, which he can set (its search list, then the rest as written).
// A new officer goes into an original queue by year (core/pack.js byYear, #5), in format 2 and in format 1 alike.
test('a new officer goes into an original search or join queue by year; a pack city keeps its author\'s order', () => {
  const N = BASE.officers.length;
  const pack2 = {
    meta: SAMPLE.meta,
    officers: { add: [
      { key: 'jia', like: 'cheng_pu', appear: 'search', city: 'chang_an', year: 190 },
      { key: 'yi', like: 'cheng_pu', appear: 'search', city: 'chang_an', year: 209 },
      { key: 'bing', like: 'cheng_pu', appear: 'join', faction: 'cao_cao', year: 190 },
    ] },
    locales: { 'zh-Hans': { 'pack.name': '测试', 'officer.jia': '甲', 'officer.yi': '乙', 'officer.bing': '丙' } },
  };
  // The same pack in format 1: 简体 names, pointing at 长安, 曹操 and 程普 by their names.
  const pack1 = {
    meta: { ...LEGACY.meta },
    officers: { add: [
      { name: '甲', like: '程普', appear: 'search', city: '长安', year: 190 },
      { name: '乙', like: '程普', appear: 'search', city: '长安', year: 209 },
      { name: '丙', like: '程普', appear: 'join', faction: '曹操', year: 190 },
    ] },
  };
  for (const pack of [pack2, pack1]) {
    const { data: D, errors } = merge(pack), what = `format ${pack.meta.game}`;
    assert.deepEqual(errors, [], what);
    // What each queue shows in zh-Hans: the pack's own names from its strings, the originals' from the tables.
    const names = (q) => q.map((id) => D.strings['zh-Hans']?.[`officer.${D.officers[id].key}`] ?? nameOf('officer', D.officers[id].key));
    assert.deepEqual(names(D.search_table['8']), ['宋宪', '史涣', '甲', '雷薄', '吕虔', '纪灵', '王忠', '邓艾', '钟会', '乙'], what);
    assert.deepEqual(names(D.join_table['2']), ['丙', ...BASE.join_table['2'].map((id) => nameOf('officer', BASE.officers[id].key))], what);
    // In 190, once the two ahead of him are out, 甲 heads 长安's queue and is due; 丙 heads 曹操's.
    G.setData(structuredClone(D));
    const g = G.newGame(4, 0, 1);
    g.year = 190;
    for (const id of D.search_table['8'].slice(0, 2)) g.officers[id].status = G.SERVING;
    assert.deepEqual(G.queueHead(g, G.searchQueue(8)), { id: N + 0, ready: true }, what);
    assert.deepEqual(G.queueHead(g, G.joinQueue(2)), { id: N + 2, ready: true }, what);
    G.setData(structuredClone(BASE));
  }
  // 会稽 is the pack's own: 甲 of 189, not in its search list, comes after 西施 of 190 who is.
  const own = edit((p) => {
    p.cities.add[0].search = ['xi_shi'];
    p.officers.add.push({ key: 'jia', like: 'cheng_pu', appear: 'search', city: 'kuai_ji', year: 189 });
    p.locales['zh-Hans']['officer.jia'] = '甲';
  });
  assert.deepEqual(own.errors, []);
  assert.deepEqual(own.data.search_table['30'].map((id) => own.data.officers[id].key), ['xi_shi', 'jia']);
});

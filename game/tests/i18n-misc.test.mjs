// The help's, the settings rows' and the shell's small display tables are read when shown (src/core/i18n.js): the same exported
// tables give the zh-Hans text exactly as before and English after setLocale('en'), and the 战略地图 puts a city on the bank its
// data names by river key (base-map.json "bank": ["xiang_river", "left"]).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { setLocale, table } from '../src/core/i18n.js';

const { RECORD_ACTIONS } = await import('../src/padrecords.js');
const { UI_SIZES } = await import('../src/uiscale.js');
const { LABEL_SIZES, labelSizeText } = await import('../src/labelsize.js');
const { PACES, paceLabel } = await import('../src/pace.js');
const { PRESETS, WAR_VIEWS } = await import('../src/quality.js');
const { frameCap } = await import('../src/framecap.js');
const { ART_SETS } = await import('../src/artset.js');
const { glyphOf } = await import('../src/pad.js');
const { Audio } = await import('../src/audio.js');
const { RIVERS, placeCities } = await import('../src/china.js');
after(() => setLocale('zh-Hans'));

const texts = () => ({
  records: Object.values(RECORD_ACTIONS), ui: UI_SIZES.map(([, n]) => n), labels: LABEL_SIZES.map(([, , n]) => n), label: labelSizeText(),
  paces: PACES.map(([, n]) => n), pace: paceLabel(), quality: ['high', 'medium', 'low'].map((k) => PRESETS[k].label), war: Object.values(WAR_VIEWS),
  fps: frameCap.label, art: Object.values(ART_SETS), ps: [glyphOf('ps', false, 'view'), glyphOf('ps', false, 'start')],
  music: new Audio({}, { 'bgm-strategy': ['assets/audio/remix/x.mp3', 'assets/audio/original/x.mp3'] }).sets.map((s) => s.label),
});

test('zh-Hans: the tables read as they did when the text stood in them', () => {
  setLocale('zh-Hans');
  assert.deepEqual(texts(), {
    records: ['记录进度', '读取记录', '快捷存档', '快捷读档'], ui: ['标准', '大', '小', '中'], labels: ['小', '标准', '大'], label: '标准',
    paces: ['原版', '快速', '最快'], pace: '原版', quality: ['高', '中', '低'], war: ['随画质', '平面', '3D'], fps: '60', art: ['工笔', '旧版'], ps: ['创建', '选项'],
    music: ['Remix', '原版'],
  });
});

test('English: the same tables, nothing of them left in Chinese', () => {
  setLocale('en');
  const all = texts();
  for (const v of Object.values(all).flat()) assert.doesNotMatch(String(v), /[\u3400-\u9fff\u3000-\u303f\uff00-\uffef]/, v);
  assert.deepEqual(all.paces, ['Original', 'Fast', 'Fastest']);
  assert.deepEqual(all.quality, ['High', 'Medium', 'Low']);
  setLocale('zh-Hans');
});

test('their exported shapes are kept: [id, name] pairs, keys to enumerate, a name per entry', () => {
  assert.deepEqual(UI_SIZES.map(([k]) => k), ['normal', 'large', 'small', 'medium']);
  assert.ok(UI_SIZES.every((e) => Array.isArray(e) && e.length === 2));
  assert.deepEqual(LABEL_SIZES.map(([k, f]) => [k, f]), [['small', 0.85], ['normal', 1], ['large', 1.2]]);
  assert.deepEqual(PACES.map(([v]) => v), [1, 2, 4]);
  assert.deepEqual(Object.keys(RECORD_ACTIONS), ['save', 'load', 'quickSave', 'quickLoad']);
  assert.ok(Object.hasOwn(RECORD_ACTIONS, 'quickLoad') && !Object.hasOwn(RECORD_ACTIONS, 'x'));
  assert.deepEqual(Object.keys(WAR_VIEWS), ['auto', 'flat', '3d']);
  assert.deepEqual(Object.keys(ART_SETS), ['v2', 'classic']);
});

test('every key these namespaces name has its English, and the zh-Hans text its placeholders', () => {
  const zh = table('zh-Hans'), en = table('en');
  for (const k of Object.keys(zh).filter((k) => /^(controls|ui|settings|art|desktop)\./.test(k))) {
    assert.ok(en[k] != null, `${k} has no English`);
    const vars = (s) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join();
    assert.equal(vars(en[k]), vars(zh[k]), `${k}: the same placeholders`);
  }
});

test('the rivers are keyed as the banks name them, and a bank holds: 衡阳 stays west of the 湘江', () => {
  const sites = JSON.parse(readFileSync(new URL('../data/base-map.json', import.meta.url))).cities;
  const keys = new Set(RIVERS.map((r) => r.key));
  for (const s of sites.filter((c) => c.bank)) assert.ok(keys.has(s.bank[0]), `${s.key}: no river ${s.bank[0]}`);
  for (const r of RIVERS) assert.ok(table('en')[`river.${r.key}`], `river.${r.key} has a name`);
  const drawn = placeCities(sites), i = sites.findIndex((c) => c.key === 'heng_yang');
  assert.ok(Math.abs(drawn[i].lon - 112.0) < 0.02 && Math.abs(drawn[i].lat - 27.37) < 0.02, `衡阳 at ${drawn[i].lon}, ${drawn[i].lat}`);
});

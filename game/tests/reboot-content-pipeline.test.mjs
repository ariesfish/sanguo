import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_DATA_DIR,
  REBOOT_LOCALES,
  REBOOT_NAMESPACES,
  STATS,
  computeOfficeQuotas,
  computeTroopCap,
  loadRebootData,
  loadRebootLocales,
  validateRebootData,
} from '../tools/check_reboot_data.mjs';
import { layout, readTables } from '../tools/i18n_build.mjs';
import { CJK, lintFile } from '../tools/i18n_lint.mjs';
import { ENDGAME_TOLERANCES, START_TOLERANCES, generateReport } from '../tools/reboot-data-report.mjs';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const GAME_DIR = resolve(HERE, '..');
const clone = (x) => JSON.parse(JSON.stringify(x));

const baseBundle = loadRebootData();
const baseLocales = loadRebootLocales();

function listJsonFiles(dir) {
  const out = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...listJsonFiles(full));
    else if (entry.endsWith('.json')) out.push(full);
  }
  return out.sort();
}

test('built game/data/reboot/ and tri-lingual locales pass validateRebootData with 0 errors', () => {
  const res = validateRebootData(baseBundle, baseLocales);
  assert.equal(res.ok, true, `unexpected errors: ${res.errors.join('\n')}`);
  assert.equal(res.errors.length, 0);
});

test('scale, contiguous factions, 237/237 legacy officers, 32/32 legacy equip, and missing-art manifest', () => {
  const { meta, provinces, cities, factions, officers, items, relations, scenario, missingArt } = baseBundle;
  const legacyData = JSON.parse(readFileSync(join(GAME_DIR, 'data/game-data.json'), 'utf8'));

  assert.equal(meta.ruleset, 'reboot');
  assert.equal(meta.schemaVersion, 1);
  assert.equal(meta.none, -1);
  assert.equal(provinces.length, 13);
  assert.equal(cities.length, 50);
  assert.equal(cities.filter((c) => !c.isPass).length, 41);
  assert.equal(cities.filter((c) => c.isPass).length, 9);

  // 12 contiguous factions 0..11 with no NONE=7 hole
  assert.equal(factions.length, 12);
  assert.deepEqual(factions.map((f) => f.id), [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
  assert.equal(new Set(factions.map((f) => f.color.toLowerCase())).size, 12);

  // 300 officers = 237 migrated (exact 1:1 with legacy game-data.json) + 63 added
  assert.equal(officers.length, 300);
  assert.equal(officers.filter((o) => o.source === 'migrated').length, 237);
  assert.equal(officers.filter((o) => o.source === 'added').length, 63);
  for (let i = 0; i < 237; i++) {
    assert.equal(officers[i].id, i);
    assert.equal(officers[i].legacyId, legacyData.officers[i].id);
    assert.equal(officers[i].key, legacyData.officers[i].key);
  }

  // 106 items = 16 standard + 90 unique artifacts covering all 32 classic equipment IDs 0..31
  assert.equal(items.length, 106);
  assert.equal(items.filter((it) => it.system === 'standard').length, 16);
  assert.equal(items.filter((it) => it.system === 'artifact').length, 90);
  const mappedLegacy = new Set(items.flatMap((it) => it.legacyIds));
  assert.equal(mappedLegacy.size, 32);
  for (let id = 0; id < 32; id++) assert.equal(mappedLegacy.has(id), true, `missing legacy equip ${id}`);

  // 124 relations & scenario rules
  assert.equal(relations.length, 124);
  assert.equal(scenario.id, '189_coalition');
  assert.equal(scenario.rules.totalOfficers, 300);
  assert.equal(scenario.rules.talentFailureThreshold, 36);

  // Missing-art manifest covers all 63 added officers + 9 passes + artifacts without legacy icons
  const equipIds = new Set(JSON.parse(readFileSync(join(GAME_DIR, 'assets/ai/icon/equip/index.json'), 'utf8')).map((e) => e.id));
  assert.equal(missingArt.officers.length, 63);
  assert.equal(missingArt.passes.length, 9);
  assert.equal(missingArt.artifacts.length, items.filter((it) => it.system === 'artifact' && it.legacyIds.length === 0).length);
  for (const mo of missingArt.officers) assert.match(mo.fallbackPortrait, /^assets\/ai\/portraits\/\d+\.webp$/);
  for (const mp of missingArt.passes) assert.match(mp.fallbackIcon, /^assets\/ai\/citygate\/gate\.webp$/);
  for (const ma of missingArt.artifacts) {
    const m = /^assets\/ai\/icon\/equip\/(\d+)\.webp$/.exec(ma.fallbackIcon);
    assert.ok(m && equipIds.has(Number(m[1])), `non-existent artifact fallbackIcon ${ma.fallbackIcon}`);
  }

  // Effect params preserved for every item with an effect, and guan_yu troopCap reflects effLead (112 + 5 = 117 -> 6000)
  for (const it of items) {
    if (it.effect === 'none') assert.deepEqual(it.effectParams, {});
    else assert.ok(Object.keys(it.effectParams).length > 0, `${it.key} missing effectParams`);
  }
  const guanYu = officers.find((o) => o.key === 'guan_yu');
  assert.equal(guanYu.initTroopCap, 6000, 'guan_yu initTroopCap must use effLead (base 112 + Green Dragon +5 = 117)');
  for (const o of officers.filter((x) => x.entryMode === 'starting')) {
    assert.ok(o.appearYear <= scenario.year, `starting officer ${o.key} appearYear ${o.appearYear} > ${scenario.year}`);
  }
});

test('SPEC-officer.md tolerances: 0 cap violations, 0 5-6 A/S, <=8% 3-4 A/S, starting & 10yr endgame distributions', () => {
  const report = generateReport(baseBundle);
  assert.equal(report.ok, true, `report violations:\n${report.violations.join('\n')}`);
  assert.equal(report.capViolations, 0);
  assert.equal(report.qualTiers.as56, 0);
  assert.ok(report.qualTiers.as34Pct <= 8.0, `3-4 A/S ${report.qualTiers.as34Pct}% > 8%`);

  for (const st of STATS) {
    const sd = report.startDist[st];
    const stTol = START_TOLERANCES[st];
    assert.ok(sd.mean >= stTol.mean[0] && sd.mean <= stTol.mean[1], `start ${st} mean ${sd.mean}`);
    assert.ok(sd.sd >= stTol.sd[0] && sd.sd <= stTol.sd[1], `start ${st} sd ${sd.sd}`);
    assert.ok(sd.g140Pct <= stTol.maxG140Pct, `start ${st} >=140 ${sd.g140Pct}%`);

    const ed = report.endgameDist[st];
    const edTol = ENDGAME_TOLERANCES[st];
    assert.ok(ed.mean >= edTol.mean[0] && ed.mean <= edTol.mean[1], `endgame ${st} mean ${ed.mean}`);
    if (edTol.sd) assert.ok(ed.sd >= edTol.sd[0] && ed.sd <= edTol.sd[1], `endgame ${st} sd ${ed.sd}`);
    if (edTol.max) assert.ok(ed.max >= edTol.max[0] && ed.max <= edTol.max[1], `endgame ${st} max ${ed.max}`);
    assert.ok(ed.g140Pct <= edTol.maxG140Pct, `endgame ${st} >=140 ${ed.g140Pct}%`);
  }

  // Named artifacts enable >150 breakthroughs for top S-qual icons
  assert.ok(report.breakthroughs.war.length >= 2 && report.breakthroughs.war[0].eff === 170);
  assert.ok(report.breakthroughs.int.length >= 2 && report.breakthroughs.int[0].eff === 170);
  assert.ok(report.breakthroughs.cha.length >= 2 && report.breakthroughs.cha[0].eff === 170);
});

test('i18n compliance: zero CJK in game/data/reboot/**/*.json and exact i18n_build layout & parity', () => {
  const jsonFiles = listJsonFiles(DEFAULT_DATA_DIR);
  assert.equal(jsonFiles.length, 9);
  for (const f of jsonFiles) {
    const hits = lintFile(f);
    assert.equal(hits.length, 0, `${f} has CJK hits: ${JSON.stringify(hits)}`);
  }

  // Verify reboot_*.json formatting and key rules via i18n_build.mjs readTables()
  const { problems, unformatted } = readTables();
  assert.deepEqual(problems, []);
  const ourUnformatted = unformatted.filter((f) => REBOOT_NAMESPACES.some((ns) => f.endsWith(`${ns}.json`)));
  assert.deepEqual(ourUnformatted, []);

  // Verify exact layout() and zero CJK in en/reboot_*.json
  for (const loc of REBOOT_LOCALES) {
    for (const ns of REBOOT_NAMESPACES) {
      const file = join(GAME_DIR, 'locales', loc, `${ns}.json`);
      const raw = readFileSync(file, 'utf8');
      const parsed = JSON.parse(raw);
      assert.equal(raw, layout(parsed), `${loc}/${ns}.json layout differs from i18n_build.layout()`);
      if (loc === 'en') {
        for (const [k, v] of Object.entries(parsed)) {
          assert.equal(CJK.test(v), false, `CJK leaked into en/${ns}.json at ${k}: ${v}`);
        }
      }
    }
  }
});

test('office quota helper strictly counts formal cities and ignores passes', () => {
  // Dong Zhuo owns 2 formal cities + 3 passes = 5 total, but only 2 formal cities => rank 2/3 quota is 0!
  const q2 = computeOfficeQuotas(baseBundle.meta, 2);
  assert.equal(q2.get(1), 2);
  assert.equal(q2.get(2), 0);
  assert.equal(q2.get(3), 0);
  const q3 = computeOfficeQuotas(baseBundle.meta, 3);
  assert.equal(q3.get(2), 2);
  assert.equal(q3.get(3), 1);
  const q15 = computeOfficeQuotas(baseBundle.meta, 15);
  assert.equal(q15.get(8), 2);
  assert.equal(q15.get(9), 1);
});

// ---------- Negative mutation injection suite ----------
test('negative: duplicate artifact owner (same officer holding two weapons) is rejected', () => {
  const b = clone(baseBundle);
  const lubu = b.officers.find((o) => o.key === 'lv_bu');
  const spareWeapon = b.items.find((it) => it.system === 'artifact' && it.slot === 'weapon' && it.ownerType !== 'officer');
  spareWeapon.ownerType = 'officer';
  spareWeapon.ownerTarget = lubu.id;
  const res = validateRebootData(b, clone(baseLocales));
  assert.equal(res.ok, false);
  assert.ok(res.errors.some((e) => e.includes('[ITEM]') && e.includes('duplicate weapon')), res.errors.join('\n'));
});

test('negative: duplicate artifact entry in scenario.startingItems is rejected', () => {
  const b = clone(baseBundle);
  b.scenario.startingItems.push({ ...b.scenario.startingItems[0] });
  const res = validateRebootData(b, clone(baseLocales));
  assert.equal(res.ok, false);
  assert.ok(res.errors.some((e) => e.includes('[ITEM]') && e.includes('duplicate artifact ownership')), res.errors.join('\n'));
});

test('negative: isolated city (disconnected road graph) is rejected', () => {
  const b = clone(baseBundle);
  const target = b.cities.find((c) => c.key === 'liao_dong');
  for (const c of b.cities) c.roads = c.roads.filter((id) => id !== target.id);
  target.roads = [];
  const res = validateRebootData(b, clone(baseLocales));
  assert.equal(res.ok, false);
  assert.ok(res.errors.some((e) => e.includes('[ROAD]') && e.includes('disconnected') && e.includes('liao_dong')), res.errors.join('\n'));
});

test('negative: asymmetric road edge is rejected', () => {
  const b = clone(baseBundle);
  b.cities[0].roads = b.cities[0].roads.slice(1);
  const res = validateRebootData(b, clone(baseLocales));
  assert.equal(res.ok, false);
  assert.ok(res.errors.some((e) => e.includes('[ROAD]') && e.includes('asymmetric')), res.errors.join('\n'));
});

test('negative: over-quota office rank (including passes excluded from quota) is rejected', () => {
  const b = clone(baseBundle);
  // Dong Zhuo has 2 formal cities + 3 passes => rank 2 (Commandant) quota is 0!
  const jiaXu = b.officers.find((o) => o.key === 'jia_xu');
  jiaXu.initOfficeRank = 2;
  jiaXu.initTroopCap = computeTroopCap(b.meta, 2, jiaXu.base.lead);
  const res = validateRebootData(b, clone(baseLocales));
  assert.equal(res.ok, false);
  assert.ok(res.errors.some((e) => e.includes('[OFFICE]') && e.includes('dong_zhuo') && e.includes('exceeding quota 0')), res.errors.join('\n'));
});

test('negative: missing English locale key is rejected', () => {
  const l = clone(baseLocales);
  delete l.en.reboot_officers['reboot_officers.zhuge_liang'];
  const res = validateRebootData(clone(baseBundle), l);
  assert.equal(res.ok, false);
  assert.ok(res.errors.some((e) => e.includes('[LOCALE]') && e.includes('reboot_officers.zhuge_liang')), res.errors.join('\n'));
});

test('negative: CJK character leaked into English locale is rejected', () => {
  const l = clone(baseLocales);
  l.en.reboot_cities['reboot_cities.luo_yang'] = 'Luoyang \u6d1b\u9633';
  const res = validateRebootData(clone(baseBundle), l);
  assert.equal(res.ok, false);
  assert.ok(res.errors.some((e) => e.includes('[LOCALE]') && e.includes('CJK')), res.errors.join('\n'));
});

test('negative: officer base stat exceeding qualCap is rejected', () => {
  const b = clone(baseBundle);
  const lb = b.officers.find((o) => o.key === 'lv_bu');
  lb.qual.war = 'A'; // cap 135 < base war 148
  const res = validateRebootData(b, clone(baseLocales));
  assert.equal(res.ok, false);
  assert.ok(res.errors.some((e) => e.includes('[OFFICER]') && e.includes('lv_bu') && e.includes('exceeds qualCap')), res.errors.join('\n'));
});

test('negative: garrison overflow (>8 in pass and >15 in formal city) is rejected', () => {
  // Pass overflow (>8)
  const bPass = clone(baseBundle);
  const pass = bPass.cities.find((c) => c.isPass && c.init.faction === 0);
  let moved = 0;
  for (const o of bPass.officers) {
    if (o.entryMode === 'starting' && o.initFaction === 0 && moved < 9) {
      o.initCity = pass.id;
      moved++;
    }
  }
  const resPass = validateRebootData(bPass, clone(baseLocales));
  assert.equal(resPass.ok, false);
  assert.ok(resPass.errors.some((e) => e.includes('[GARRISON]') && e.includes('exceeding garrisonCap 8')), resPass.errors.join('\n'));

  // Formal city overflow (>15)
  const bFormal = clone(baseBundle);
  const ye = bFormal.cities.find((c) => c.key === 'ji_zhou');
  let added = 0;
  for (const o of bFormal.officers) {
    if (o.entryMode === 'search' && added < 16) {
      o.entryMode = 'starting';
      o.initFaction = ye.init.faction;
      o.initCity = ye.id;
      added++;
    }
  }
  const resFormal = validateRebootData(bFormal, clone(baseLocales));
  assert.equal(resFormal.ok, false);
  assert.ok(resFormal.errors.some((e) => e.includes('[GARRISON]') && e.includes('exceeding garrisonCap 15')), resFormal.errors.join('\n'));
});

test('negative: CJK string injected in data/reboot JSON is rejected', () => {
  const b = clone(baseBundle);
  b.meta.customLabel = '\u4e09\u56fd\u5fd7';
  const res = validateRebootData(b, clone(baseLocales));
  assert.equal(res.ok, false);
  assert.ok(res.errors.some((e) => e.includes('[CJK]')), res.errors.join('\n'));
});

test('negative: item tier stat budget overflow is rejected', () => {
  const b = clone(baseBundle);
  const fineItem = b.items.find((it) => it.tier === 'fine');
  fineItem.stats.war = 15;
  const res = validateRebootData(b, clone(baseLocales));
  assert.equal(res.ok, false);
  assert.ok(res.errors.some((e) => e.includes('[ITEM]') && e.includes('exceeds budget')), res.errors.join('\n'));
});

test('negative: dead-end pass (degree < 2) is rejected', () => {
  const b = clone(baseBundle);
  const tong = b.cities.find((c) => c.key === 'tong_guan');
  const removedNb = tong.roads.pop();
  const nbCity = b.cities.find((c) => c.id === removedNb);
  nbCity.roads = nbCity.roads.filter((id) => id !== tong.id);
  const res = validateRebootData(b, clone(baseLocales));
  assert.equal(res.ok, false);
  assert.ok(res.errors.some((e) => e.includes('[PASS]') && e.includes('tong_guan') && e.includes('degree 1')), res.errors.join('\n'));
});

// ---------- CLI integration tests ----------
test('CLI tools check_reboot_data.mjs, --self-test, and reboot-data-report.mjs exit 0', () => {
  const outCheck = execFileSync(process.execPath, [join(GAME_DIR, 'tools/check_reboot_data.mjs')], { encoding: 'utf8' });
  assert.match(outCheck, /check_reboot_data OK:/);

  const outSelf = execFileSync(process.execPath, [join(GAME_DIR, 'tools/check_reboot_data.mjs'), '--self-test'], { encoding: 'utf8' });
  assert.match(outSelf, /check_reboot_data --self-test OK:/);

  const outReport = execFileSync(process.execPath, [join(GAME_DIR, 'tools/reboot-data-report.mjs')], { encoding: 'utf8' });
  assert.match(outReport, /RESULT: ALL CHECKS PASSED \(0 violations\)/);
});

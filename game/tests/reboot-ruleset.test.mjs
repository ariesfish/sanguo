import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  RULESET_ID, CLASSIC_ID, SCHEMA_VERSION, NONE, QUAL_CAPS,
  clamp, createRng, resolveRuleset, clampBaseStat, effectiveStat,
  repeatPenalty, critChance, fumbleChance, varianceRerollChance,
  previewCheck, resolveCheck, rollSpread,
} from '../src/core/reboot/ruleset.js';
import {
  REBOOT_SAVE_PREFIX, SLOTS,
  createMemoryStorage, inspectRebootSave, inspectClassicImport,
  saveSlot, loadSlot, unreadableSlot, saveQuick, loadQuick, saveAuto, loadAuto, dropAuto,
  saveSuspend, loadSuspend, dropSuspend,
} from '../src/core/reboot/save.js';
import * as ClassicGame from '../src/core/game.js';
import { checkRecord } from '../src/core/saveedit.js';

test('symmetry: equal stats at 60/100/150/170 always yield nominal p=50 and empirical 50±2% over 10,000 rolls', () => {
  for (const level of [60, 100, 150, 170]) {
    const p = previewCheck({ atkMain: level, atkSub: level, defMain: level, defSub: level });
    assert.equal(p.p, 50, `expected p=50 at level ${level}`);
    const rng = createRng(1000 + level);
    let hits = 0;
    const N = 10000;
    for (let i = 0; i < N; i++) {
      // Exercises the spec's single-object resolveCheck({ ..., rng }) signature
      const res = resolveCheck({ atkMain: level, atkSub: level, defMain: level, defSub: level, rng });
      assert.equal(res.rerolled, false);
      if (res.success) hits++;
    }
    const rate = (hits / N) * 100;
    assert.ok(Math.abs(rate - 50) <= 2, `empirical rate ${rate.toFixed(2)}% out of 50±2% at level ${level}`);
  }
});

test('scaling and clamping: diff 60 gives p=80, extreme 170 vs 0 clamps to 90 and never reaches 100%', () => {
  assert.equal(previewCheck({ atkMain: 140, defMain: 80 }).p, 80);
  assert.equal(previewCheck({ atkMain: 140, atkSub: 100, defMain: 80, defSub: 80 }).p, 85);
  assert.equal(previewCheck({ atkMain: 170, defMain: 0 }).p, 90);
  assert.equal(previewCheck({ atkMain: 0, defMain: 170 }).p, 10);

  const rng = createRng(20261216);
  let hits = 0;
  const N = 10000;
  for (let i = 0; i < N; i++) if (resolveCheck({ atkMain: 170, defMain: 0 }, rng).success) hits++;
  const rate = (hits / N) * 100;
  assert.ok(hits < N, '170 vs 0 must not produce 100% success');
  assert.ok(Math.abs(rate - 90) <= 2, `empirical rate ${rate.toFixed(2)}% out of 90±2%`);
});

test('luck alters crit (3%->8%), fumble (5%->2%) and spread variance without shifting hit rate mean', () => {
  assert.equal(critChance(40), 3);
  assert.equal(critChance(90), 5);
  assert.equal(critChance(150), 8);
  assert.equal(critChance(180), 8);
  assert.equal(fumbleChance(40), 5);
  assert.equal(fumbleChance(150), 2);

  const N = 10000;
  const runBatch = (atkLuck, defLuck, seed) => {
    const rng = createRng(seed);
    let hits = 0, crits = 0, spreadSum = 0;
    for (let i = 0; i < N; i++) {
      const res = resolveCheck({ atkMain: 100, defMain: 100, atkLuck, defLuck, rng });
      if (res.success) hits++;
      if (res.crit) crits++;
      spreadSum += rollSpread(rng, 10, 30, { atkLuck, defLuck });
    }
    return {
      hitRate: (hits / N) * 100,
      condCritRate: (crits / hits) * 100,
      overallCritRate: (crits / N) * 100,
      avgSpread: spreadSum / N,
    };
  };
  const low = runBatch(40, 150, 777);
  const normal = runBatch(90, 90, 777);
  const high = runBatch(150, 40, 777);
  assert.equal(previewCheck({ atkMain: 100, defMain: 100, atkLuck: 150, defLuck: 40 }).p, 50);
  assert.ok(Math.abs(high.hitRate - low.hitRate) < 2, `hit rate shifted too much: low=${low.hitRate}, high=${high.hitRate}`);
  assert.ok(Math.abs(low.condCritRate - 3) <= 1.2, `low luck cond crit ${low.condCritRate.toFixed(2)}% vs 3%`);
  assert.ok(Math.abs(normal.condCritRate - 5) <= 1.2, `normal luck cond crit ${normal.condCritRate.toFixed(2)}% vs 5%`);
  assert.ok(Math.abs(high.condCritRate - 8) <= 1.2, `high luck cond crit ${high.condCritRate.toFixed(2)}% vs 8%`);
  assert.ok(normal.overallCritRate <= 5.5);
  assert.ok(high.overallCritRate <= 8.5);
  assert.ok(high.avgSpread > low.avgSpread, `expected higher spread reroll outcome: low=${low.avgSpread}, high=${high.avgSpread}`);
});

test('crit budget holds even at p=90: normal luck <=5% conditional, max luck <=8% conditional', () => {
  const N = 10000;
  for (const [luck, expected] of [[40, 3], [90, 5], [150, 8]]) {
    const rng = createRng(9900 + luck);
    let hits = 0, crits = 0;
    for (let i = 0; i < N; i++) {
      const r = resolveCheck({ atkMain: 170, defMain: 0, atkLuck: luck, rng });
      if (r.success) hits++;
      if (r.crit) crits++;
    }
    const condCrit = (crits / hits) * 100;
    assert.ok(Math.abs(condCrit - expected) <= 1.2, `luck=${luck} conditional crit ${condCrit.toFixed(2)}% vs ${expected}%`);
    assert.ok((crits / N) * 100 <= expected + 0.5, `overall crit exceeds ${expected}% cap`);
  }
});

test('edge-case inputs: Infinity, NaN, null luck, missing rng, and distinct seed 0 vs 1', () => {
  assert.equal(clamp(Infinity, 10, 90), 90);
  assert.equal(clamp(-Infinity, 10, 90), 10);
  assert.equal(clamp(NaN, 10, 90), 10);
  assert.equal(previewCheck({ atkMain: 140, defMain: 80, scale: Infinity }).p, 80);
  assert.equal(critChance(null), critChance(90));
  assert.equal(fumbleChance(null), fumbleChance(90));
  assert.equal(varianceRerollChance(null, null), 0);
  assert.throws(() => resolveCheck({ atkMain: 100, defMain: 100 }), TypeError);

  const r0 = createRng(0), r1 = createRng(1);
  assert.notEqual(r0.d100() + r0.d100() * 100, r1.d100() + r1.d100() * 100);
  assert.equal(Number.isFinite(r0.int(NaN)), true);
  assert.equal(Number.isFinite(rollSpread(r0, NaN, 30)), true);
});

test('repeat strategy penalty escalates -15/-30/-45 and caps at -45', () => {
  assert.equal(repeatPenalty(0), 0);
  assert.equal(repeatPenalty(1), -15);
  assert.equal(repeatPenalty(2), -30);
  assert.equal(repeatPenalty(3), -45);
  assert.equal(repeatPenalty(8), -45);

  const p0 = previewCheck({ atkMain: 140, defMain: 80, priorUses: 0 }).p;
  const p1 = previewCheck({ atkMain: 140, defMain: 80, priorUses: 1 }).p;
  const p2 = previewCheck({ atkMain: 140, defMain: 80, priorUses: 2 }).p;
  const p3 = previewCheck({ atkMain: 140, defMain: 80, priorUses: 3 }).p;
  assert.ok(p0 > p1 && p1 > p2 && p2 > p3);
  assert.equal(p0, 80);
  assert.equal(p3, 58);
});

test('two-tier stat caps: base clamps to qualCap<=150, standard gear caps at 150, named artifacts break 150', () => {
  assert.equal(NONE, -1);
  assert.equal(RULESET_ID, 'reboot');
  assert.equal(CLASSIC_ID, 'classic');
  assert.deepEqual(QUAL_CAPS, { S: 150, A: 135, B: 120, C: 105, D: 90 });

  assert.equal(clampBaseStat(180, 'S'), 150);
  assert.equal(clampBaseStat(140, 'A'), 135);
  assert.equal(clampBaseStat(110, 'D'), 90);
  assert.equal(clampBaseStat(-20, 'S'), 0);

  assert.equal(effectiveStat(148, { stdBonus: 6 }), 150);
  assert.equal(effectiveStat(90, { stdBonus: 6 }), 96);
  assert.equal(effectiveStat(148, { artifactBonus: 26 }), 174);
  assert.equal(effectiveStat(90, { artifactBonus: 20 }), 110);
  assert.equal(effectiveStat(148, { stdBonus: 6, artifactBonus: 20 }), 170);
});

test('ruleset routing defaults to reboot, honors query param and stored preference', () => {
  assert.equal(resolveRuleset(''), 'reboot');
  assert.equal(resolveRuleset('?mute&ruleset=classic'), 'classic');
  assert.equal(resolveRuleset('?ruleset=reboot', 'classic'), 'reboot');
  assert.equal(resolveRuleset('', 'classic'), 'classic');
  assert.equal(resolveRuleset('?ruleset=unknown', 'classic'), 'classic');
});

test('save isolation: reboot saves stay in haou-reboot-* namespace, refuse laundering, and mutually reject classic records', () => {
  const storage = createMemoryStorage();
  const sampleReboot = () => ({
    ruleset: RULESET_ID,
    schemaVersion: SCHEMA_VERSION,
    scenario: '189_coalition',
    year: 189,
    month: 0,
    player: 0,
    seed: 12345,
    cities: [{ id: 0, faction: 0, officers: [0] }],
    factions: [{ id: 0, ruler: 0 }],
    officers: [{ id: 0, base: { war: 120, lead: 118, int: 130, pol: 117, cha: 137, luck: 108 } }],
  });
  const sampleClassic = {
    version: 2, year: 189, month: 0, player: 4,
    cities: Array.from({ length: 30 }, (_, id) => ({ id, faction: 7, officers: [] })),
    factions: [{ id: 0, ruler: 0 }],
    officers: [{ id: 0, war: 70, int: 50 }],
  };
  const preVersionClassic = {
    year: 189, month: 0, player: 4,
    cities: Array.from({ length: 30 }, (_, id) => ({ id, faction: 7, officers: [] })),
    factions: [{ id: 0, ruler: 0 }],
    officers: [{ id: 0, war: 70, int: 50 }],
  };

  // Reboot save & load roundtrip + backup fallback
  assert.equal(saveSlot(sampleReboot(), 1, storage), true);
  assert.ok(storage.getItem(`${REBOOT_SAVE_PREFIX}:1`), 'reboot slot stored under isolated prefix');
  assert.equal(storage.getItem('haou-hd2d-save:1'), null, 'classic namespace untouched');
  const loaded = loadSlot(1, storage);
  assert.equal(loaded.ruleset, RULESET_ID);
  assert.equal(loaded.schemaVersion, SCHEMA_VERSION);

  // Refuse laundering classic / foreign / future saves into reboot writers
  assert.equal(saveSlot(sampleClassic, 3, storage), false);
  assert.equal(saveQuick(sampleClassic, storage), false);
  assert.equal(saveAuto(sampleClassic, storage), false);
  assert.equal(saveSlot({ ...sampleReboot(), schemaVersion: SCHEMA_VERSION + 1 }, 3, storage), false);
  assert.equal(saveSlot({ ...sampleReboot(), ruleset: 'other' }, 3, storage), false);

  // Backup fallback on corrupt slot (but NOT on foreign/classic/future ruleset)
  assert.equal(saveSlot({ ...sampleReboot(), year: 190 }, 1, storage), true);
  storage.setItem(`${REBOOT_SAVE_PREFIX}:1`, '{corrupt json');
  const fromBackup = loadSlot(1, storage);
  assert.equal(fromBackup.year, 189);
  assert.equal(fromBackup._restoredFromBackup, true);

  storage.setItem(`${REBOOT_SAVE_PREFIX}:1`, JSON.stringify({ ...sampleReboot(), ruleset: 'other' }));
  assert.equal(loadSlot(1, storage), null);
  assert.equal(unreadableSlot(1, storage).code, 'wrong_ruleset_other');

  // Quick, auto, suspend all stay isolated
  assert.equal(saveQuick(sampleReboot(), storage), true);
  assert.equal(loadQuick(storage).ruleset, RULESET_ID);
  assert.equal(saveAuto(sampleReboot(), storage), true);
  assert.equal(loadAuto(storage).ruleset, RULESET_ID);
  dropAuto(storage);
  assert.equal(loadAuto(storage), null);
  assert.equal(saveSuspend({ game: sampleReboot(), battle: { city: 0, day: 1 } }, storage), true);
  assert.equal(loadSuspend(storage).battle.city, 0);
  dropSuspend(storage);
  assert.equal(loadSuspend(storage), null);

  // Cross-ruleset & shape classification
  assert.equal(inspectRebootSave(JSON.stringify(sampleClassic)).code, 'wrong_ruleset_classic');
  assert.equal(inspectRebootSave(JSON.stringify(preVersionClassic)).code, 'wrong_ruleset_classic');
  assert.equal(inspectRebootSave('[]').code, 'damaged');
  assert.equal(inspectRebootSave('{}').code, 'damaged');
  assert.equal(inspectRebootSave(JSON.stringify({ ...sampleReboot(), schemaVersion: SCHEMA_VERSION + 1 })).code, 'newer_schema');

  // Reverse rejection: reboot record refused by classic upgrade(), saveedit.checkRecord(), and classic load() even with valid :bak
  assert.equal(inspectClassicImport(JSON.stringify(sampleReboot())).code, 'wrong_ruleset_reboot');
  assert.equal(inspectClassicImport('[]').code, 'damaged');
  assert.equal(ClassicGame.upgrade(sampleReboot()), null);
  assert.ok(checkRecord(sampleReboot()).includes('150'), 'saveedit.checkRecord gives clear reboot-in-classic refusal');

  const prevLS = globalThis.localStorage;
  try {
    const ls = createMemoryStorage();
    globalThis.localStorage = ls;
    ls.setItem('haou-hd2d-save:1:bak', JSON.stringify(sampleClassic));
    ls.setItem('haou-hd2d-save:1', JSON.stringify(sampleReboot()));
    assert.equal(ClassicGame.load(1), null, 'classic load must not silently restore :bak when slot holds reboot save');
    assert.ok(ClassicGame.unreadable(1).includes('150'), 'classic unreadable reports reboot mismatch even with :bak');
  } finally {
    if (prevLS === undefined) delete globalThis.localStorage;
    else globalThis.localStorage = prevLS;
  }
  assert.equal(SLOTS, 8);
});

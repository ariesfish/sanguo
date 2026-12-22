import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { NONE, createRng } from '../src/core/reboot/ruleset.js';
import { equipArtifact, getArtifactRecord, validateArtifactInvariants } from '../src/core/reboot/items.js';
import { createRebootCampaign } from '../src/core/reboot/campaign.js';
import {
  TERRAIN,
  createFieldBattle,
  snapshotField,
  restoreField,
  previewStrategy,
  totalSideTroops,
} from '../src/core/reboot/field.js';
import {
  TACTICAL_W,
  TACTICAL_H,
  createTacticalBattle,
  getTacticalGeneral,
} from '../src/core/reboot/tactical.js';
import { createDuel } from '../src/core/reboot/duel.js';
import {
  FIELD_ROLES,
  MIN_STRATEGY_HIT_PCT,
  MAX_REPEAT_PRIOR_USES,
  assignFieldRoles,
  evaluateSupplyNeed,
  shouldUnitWithdrawOrHeal,
  shouldSideRetreat,
  chooseFieldStrategy,
  chooseInitialFormation,
  chooseTacticalAiDecisions,
  chooseSmartDuelCommand,
  runTacticalWithAi,
  stepFieldAiTurn,
  runFieldBattleAuto,
} from '../src/core/reboot/field_ai.js';
import {
  simulateAutoBattle,
  resolveAutoBattleField,
  runAutoBattle,
} from '../src/core/reboot/autobattle.js';
import { settleFieldBattle } from '../src/core/reboot/warcore.js';
import {
  PARITY_MATCHUPS,
  runParityMatchup,
} from '../tools/reboot-balance.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.resolve(__dirname, '../data/reboot');

function loadRebootData() {
  const readJson = (rel) => JSON.parse(fs.readFileSync(path.join(DATA_DIR, rel), 'utf8'));
  return {
    meta: readJson('meta.json'),
    provinces: readJson('provinces.json'),
    cities: readJson('cities.json'),
    factions: readJson('factions.json'),
    officers: readJson('officers.json'),
    items: readJson('items.json'),
    relations: readJson('relations.json'),
    scenario: readJson('scenarios/189_coalition.json'),
  };
}

const DATA = loadRebootData();
const byKey = (arr, key) => arr.find((x) => x.key === key);

function prepOfficer(g, ref, {
  faction = 0,
  city = 0,
  soldiers = 5000,
  officeRank = 5,
  level = 10,
  hp = 100,
  health = 'healthy',
  loyalty = 85,
  stats = {},
} = {}) {
  const o = typeof ref === 'string' ? byKey(g.officers, ref) : ref;
  o.status = 'serving';
  o.faction = faction;
  o.city = city;
  o.isRuler = false;
  o.hp = hp;
  o.health = health;
  o.loyalty = loyalty;
  o.officeRank = officeRank;
  o.level = level;
  o.stdWeapon = null;
  o.stdArmor = null;
  for (const s of ['weapon', 'armor', 'mount', 'book', 'relic']) {
    if (o.artifacts?.[s] != null) {
      const rec = g.artifacts[o.artifacts[s]];
      if (rec) {
        rec.holderType = 'city';
        rec.holderId = g.cities[0].id;
        rec.discovered = true;
      }
      o.artifacts[s] = null;
    }
  }
  for (const k of ['lead', 'war', 'int', 'pol', 'cha', 'luck']) {
    o.qual[k] = 'S';
    o.base[k] = stats[k] ?? 95;
  }
  o.soldiers = soldiers;
  return o;
}

function giveArtifact(g, off, itemKey) {
  const item = byKey(g.items, itemKey);
  assert.ok(item, `Missing artifact ${itemKey}`);
  const rec = g.artifacts[item.id];
  if (rec.holderType === 'officer' && rec.holderId !== off.id) {
    const prev = g.officers.find((x) => x.id === rec.holderId);
    if (prev?.artifacts) prev.artifacts[rec.slot] = null;
  }
  const cityId = off.city != null && off.city !== NONE ? off.city : g.cities[0].id;
  rec.holderType = 'city';
  rec.holderId = cityId;
  rec.discovered = true;
  const eq = equipArtifact(g, { officerId: off.id, artifactId: item.id, cityId });
  assert.equal(eq.ok, true, `Failed equipping ${itemKey}: ${eq.code}`);
  return item;
}

// 1. Generalized role assignment across arbitrary faction IDs (0..42+) & 1-10 units
test('assignFieldRoles handles arbitrary faction IDs >7 and 1-10 officer rosters dynamically', () => {
  const g = createRebootCampaign(DATA, { seed: 101 });
  g.relations = [];
  const attFac = 19;
  const defFac = 42;
  const city = g.cities[0];

  const pool = g.officers.filter((o) => !o.isRuler).slice(0, 15);
  const attOffs = pool.slice(0, 10);
  const defOffs = pool.slice(10, 15);

  attOffs.forEach((o, idx) => prepOfficer(g, o, {
    faction: attFac,
    city: g.cities[1].id,
    soldiers: 1000 + idx * 1000,
    officeRank: 8,
    stats: idx === 2 ? { lead: 90, war: 70, int: 130 } : { lead: 100, war: 105, int: 72 },
  }));
  defOffs.forEach((o, idx) => prepOfficer(g, o, {
    faction: defFac,
    city: city.id,
    soldiers: 4000,
    officeRank: 5,
    stats: idx === 3 ? { lead: 95, war: 70, int: 125 } : { lead: 105, war: 100, int: 75 },
  }));

  const field = createFieldBattle(g, {
    cityId: city.id,
    fromCityId: g.cities[1].id,
    attackerFaction: attFac,
    defenderFaction: defFac,
    attackerIds: attOffs.map((o) => o.id),
    defenderIds: defOffs.map((o) => o.id),
    attChest: { gold: 2000, rice: 100 }, // force supply deficit so a support role is assigned
    defChest: { gold: 2000, rice: 20000 },
    seed: 10,
  });
  field.map.villages = [{ kind: 'rice_shop', x: 5, y: 5 }];

  const rolesA = assignFieldRoles(g, field, 'att');
  const rolesD = assignFieldRoles(g, field, 'def');

  assert.equal(rolesA.factionId, 19);
  assert.equal(rolesD.factionId, 42);
  assert.equal(rolesA.unitCount, 10);
  assert.equal(rolesD.unitCount, 5);
  assert.equal(rolesA.summary.commander.length, 1);
  assert.equal(rolesD.summary.garrison.length, 1);
  assert.ok(rolesA.summary.strategist.includes(attOffs[2].id));
  assert.ok(rolesD.summary.strategist.includes(defOffs[3].id));
  assert.ok(rolesA.summary.support.length >= 1, 'Low-rice roster with rice_shop assigns support');
  for (const r of Object.values(rolesA.rolesByUnitId)) {
    assert.ok(FIELD_ROLES.includes(r));
  }
});

// 2. Scale-invariant 1,000-troop vs 15,000-troop thresholds & completion
test('field AI scales seamlessly from 1,000 to 15,000 soldiers without classic 1,000 threshold bugs', () => {
  const g = createRebootCampaign(DATA, { seed: 202 });
  g.relations = [];

  // 2a. Threshold invariance check across 1,000 vs 10,000 baselines
  const offSmall = prepOfficer(g, g.officers[0], { faction: 15, city: 1, soldiers: 1000, officeRank: 1 });
  const offLarge = prepOfficer(g, g.officers[1], { faction: 15, city: 1, soldiers: 10000, officeRank: 9 });
  const offDef = prepOfficer(g, g.officers[2], { faction: 25, city: 0, soldiers: 12000, officeRank: 9 });
  const fThresh = createFieldBattle(g, {
    cityId: 0,
    fromCityId: 1,
    attackerFaction: 15,
    defenderFaction: 25,
    attackerIds: [offSmall.id, offLarge.id],
    defenderIds: [offDef.id],
    attChest: { gold: 1000, rice: 30000 },
    seed: 21,
  });
  const uSmall = fThresh.units.find((u) => u.officerId === offSmall.id);
  const uLarge = fThresh.units.find((u) => u.officerId === offLarge.id);
  shouldUnitWithdrawOrHeal(g, fThresh, uSmall); // initializes baselines
  uSmall.soldiers = 900; // 90% of 1000 (< 1000 classic bug, must NOT withdraw!)
  uLarge.soldiers = 1400; // 14% of 10000 (> 1000, MUST withdraw under <15% proportional rule!)
  assert.equal(shouldUnitWithdrawOrHeal(g, fThresh, uSmall).withdraw, false);
  assert.equal(shouldUnitWithdrawOrHeal(g, fThresh, uLarge).withdraw, true);

  // Check snapshot preserves aiInitSoldiers on units
  const restored = restoreField(snapshotField(fThresh), g);
  const rLarge = restored.units.find((u) => u.officerId === offLarge.id);
  assert.equal(shouldUnitWithdrawOrHeal(g, restored, rLarge).withdraw, true);

  // Check proportional side retreat (<20% cmd + <40 HP; <35% army + <35 morale)
  uSmall.soldiers = 180;
  uSmall.hp = 35;
  assert.equal(shouldSideRetreat(g, fThresh, 'att').reason, 'commander_collapse');
  uSmall.soldiers = 900;
  uSmall.hp = 90;
  uLarge.soldiers = 1200;
  uSmall.morale = 25;
  uLarge.morale = 25;
  assert.equal(shouldSideRetreat(g, fThresh, 'att').reason, 'outnumbered_morale_collapse');

  // 2b. Full end-to-end 15,000-troop vs 1,000-troop runs via runFieldBattleAuto
  for (const size of [1000, 15000]) {
    const gg = createRebootCampaign(DATA, { seed: 250 + size });
    gg.relations = [];
    const rank = size >= 15000 ? 9 : 1;
    const minLead = size >= 15000 ? 150 : 120;
    const a1 = prepOfficer(gg, gg.officers[0], { faction: 18, city: 27, soldiers: size, officeRank: rank, level: 20, stats: { lead: minLead, war: 130, int: 110 } });
    const a2 = prepOfficer(gg, gg.officers[1], { faction: 18, city: 27, soldiers: size, officeRank: rank, level: 16, stats: { lead: minLead, war: 115, int: 95 } });
    const d1 = prepOfficer(gg, gg.officers[2], { faction: 22, city: 0, soldiers: size, officeRank: rank, level: 16, stats: { lead: minLead, war: 110, int: 100 } });
    const field = createFieldBattle(gg, {
      cityId: 0,
      fromCityId: 27,
      attackerFaction: 18,
      defenderFaction: 22,
      attackerIds: [a1.id, a2.id],
      defenderIds: [d1.id],
      attChest: { gold: 3000, rice: 80000 },
      defChest: { gold: 3000, rice: 80000 },
      seed: 31,
    });
    const res = runFieldBattleAuto(gg, field, { settle: true, rng: createRng(31) });
    assert.equal(res.ok, true);
    assert.ok(res.over?.winner === 'att' || res.over?.winner === 'def');
    assert.ok(res.turns <= 70);
    assert.ok(a1.soldiers >= 0 && Number.isFinite(a1.soldiers));
    assert.equal(validateArtifactInvariants(gg).ok, true);
  }
});

// 3. previewStrategy guard: rejects <35% hit probability and priorUses >= 3 maxed repeat penalty
test('chooseFieldStrategy skips <35% hit strategies and >=3 repeated strategies', () => {
  const g = createRebootCampaign(DATA, { seed: 303 });
  g.relations = [];
  const cOff = prepOfficer(g, g.officers[0], { faction: 10, city: 1, soldiers: 5000, stats: { lead: 95, war: 80, int: 90, cha: 85, luck: 80 } });
  const tOff = prepOfficer(g, g.officers[1], { faction: 11, city: 0, soldiers: 5000, stats: { lead: 105, war: 90, int: 145, cha: 90, luck: 95 } });
  const field = createFieldBattle(g, {
    cityId: 0,
    fromCityId: 1,
    attackerFaction: 10,
    defenderFaction: 11,
    attackerIds: [cOff.id],
    defenderIds: [tOff.id],
    attChest: { gold: 2000, rice: 20000 },
    weatherOverride: 'rain',
    seed: 44,
  });
  const caster = field.units[0];
  const target = field.units[1];
  caster.x = 5;
  caster.y = 5;
  target.x = 6;
  target.y = 5;
  field.map.grid[5][6] = TERRAIN.plain;

  // Against 145 INT defender, low INT caster gets <35% against enemies and is rejected!
  cOff.base.int = 55;
  const pFireLow = previewStrategy(field, { casterId: caster.id, strategyId: 'fire_attack', targetId: target.id });
  assert.ok(pFireLow.p < MIN_STRATEGY_HIT_PCT, `Expected <35% hit, got ${pFireLow.p}`);
  const pickLow = chooseFieldStrategy(g, field, caster);
  assert.equal(pickLow, null, 'Low INT caster against 145 INT target in rain should reject all <35% strategies');

  // Regression BLOCKER-1: priorUses === 3 (max -45 resistance) must be rejected EVEN when p >= 35%!
  assert.equal(MAX_REPEAT_PRIOR_USES, 3);
  cOff.base.int = 145;
  tOff.base.int = 65;
  field.weather = 'clear';
  for (const id of ['fire_attack', 'pitfall', 'decoy']) {
    field.repeatCounts[`unit:${target.id}:${id}`] = MAX_REPEAT_PRIOR_USES;
  }
  const pRepeatedButHi = previewStrategy(field, { casterId: caster.id, strategyId: 'fire_attack', targetId: target.id });
  assert.ok(pRepeatedButHi.ok && pRepeatedButHi.p >= MIN_STRATEGY_HIT_PCT, `Expected >=35% even with -45, got ${pRepeatedButHi.p}`);
  const pickAlt = chooseFieldStrategy(g, field, caster);
  assert.ok(pickAlt, 'Should switch to an un-repeated valid strategy');
  assert.notEqual(pickAlt.strategyId, 'fire_attack');
  assert.notEqual(pickAlt.strategyId, 'pitfall');
  assert.notEqual(pickAlt.strategyId, 'decoy');
  assert.ok(pickAlt.preview.priorUses < MAX_REPEAT_PRIOR_USES);
  assert.ok(pickAlt.preview.p >= MIN_STRATEGY_HIT_PCT);
});

// 4. Field village AI (rice_shop resupply & clinic healing)
test('stepFieldAiTurn uses rice_shop when short on rice and clinic when wounded', () => {
  const g = createRebootCampaign(DATA, { seed: 404 });
  g.relations = [];
  const aOff = prepOfficer(g, g.officers[0], { faction: 14, city: 1, soldiers: 6000, hp: 52, health: 'light_wound', stats: { lead: 100, war: 95, int: 85 } });
  const aSup = prepOfficer(g, g.officers[1], { faction: 14, city: 1, soldiers: 2000, hp: 100, stats: { lead: 75, war: 70, int: 70 } });
  const dOff = prepOfficer(g, g.officers[2], { faction: 16, city: 0, soldiers: 6000, stats: { lead: 100, war: 95, int: 85 } });

  const field = createFieldBattle(g, {
    cityId: 0,
    fromCityId: 1,
    attackerFaction: 14,
    defenderFaction: 16,
    attackerIds: [aOff.id, aSup.id],
    defenderIds: [dOff.id],
    attChest: { gold: 2500, rice: 15 },
    defChest: { gold: 2500, rice: 30000 },
    seed: 55,
  });

  const uHeal = field.units.find((u) => u.officerId === aOff.id);
  const uRice = field.units.find((u) => u.officerId === aSup.id);
  field.map.villages = [
    { kind: 'clinic', x: uHeal.x, y: uHeal.y },
    { kind: 'rice_shop', x: uRice.x, y: uRice.y },
  ];
  assert.equal(evaluateSupplyNeed(field, 'att').needsRice, true);

  const step = stepFieldAiTurn(g, field, { side: 'att', rng: createRng(55) });
  assert.equal(step.ok, true);
  assert.ok(step.actions.some((a) => a.type === 'village' && a.action === 'clinic'));
  assert.ok(step.actions.some((a) => a.type === 'village' && a.action === 'buy_rice'));
  assert.ok(uHeal.hp > 52);
  assert.ok(field.chests.att.rice > 15);
});

// 5. Tactical (16x10) & 150-scale Duel AI logic
test('tactical and duel AI pick terrain formations, counter-switch, skip fire in rain, and exploit artifacts', () => {
  const g = createRebootCampaign(DATA, { seed: 505 });
  g.relations = [];
  const aOff = prepOfficer(g, g.officers[0], { faction: 8, city: 1, soldiers: 5000, level: 12, stats: { lead: 115, war: 115, int: 110 } });
  const dOff = prepOfficer(g, g.officers[1], { faction: 9, city: 0, soldiers: 5000, level: 12, stats: { lead: 115, war: 115, int: 110 } });

  const tacForest = createTacticalBattle(g, {
    attackerId: aOff.id,
    defenderId: dOff.id,
    terrain: 'forest',
    weather: 'rain',
    formationA: 'long_snake',
    formationD: 'long_snake',
    seed: 61,
  });
  assert.equal(chooseInitialFormation(g, tacForest, 'a'), 'long_snake');
  const tacCastle = createTacticalBattle(g, { attackerId: aOff.id, defenderId: dOff.id, terrain: 'castle', isCastle: true, seed: 610 });
  assert.equal(chooseInitialFormation(g, tacCastle, 'd'), 'castle_defense');

  // Non-coincidental rain test: formation is NOT countered so fire evaluation runs directly and skips fire in rain.
  tacForest.side.a.tp = 25;
  tacForest.round = 2;
  const rainDec = chooseTacticalAiDecisions(g, tacForest, 'a', { rng: createRng(61) });
  assert.notEqual(rainDec.action, 'switch_formation');
  assert.notEqual(rainDec.tacticId, 'fire');
  assert.equal(tacForest.side.a.fx.fire ?? 0, 0);

  // Counter-formation mid-battle switch when attacker's formation is countered by defender
  const tacCounter = createTacticalBattle(g, {
    attackerId: aOff.id,
    defenderId: dOff.id,
    terrain: 'plain',
    formationA: 'wild_geese',
    formationD: 'wedge', // wedge counters wild_geese!
    seed: 62,
  });
  const dec = chooseTacticalAiDecisions(g, tacCounter, 'a', { rng: createRng(62) });
  assert.equal(dec.action, 'switch_formation');
  assert.equal(dec.formation, 'fish_scale'); // fish_scale counters wedge!
  assert.equal(tacCounter.side.a.formationSwitchesUsed, 1);

  // Full runTacticalWithAi completes cleanly with valid state
  const sum = runTacticalWithAi(g, tacCounter, { rng: createRng(63) });
  assert.equal(sum.ok, true);
  assert.ok(sum.winner === 'a' || sum.winner === 'd' || sum.winner === 'draw');

  // 150-scale duel AI: uses Di Lu guaranteedRetreat when outmatched & injured; uses Persuade on low loyalty
  g.cities[1].faction = aOff.faction;
  const diLu = giveArtifact(g, aOff, 'art_di_lu');
  assert.ok(diLu);
  const dRet = createDuel(g, { attackerId: aOff.id, defenderId: dOff.id, seed: 64 });
  dRet.side.a.hp = 35;
  dRet.side.d.hp = 85;
  assert.equal(chooseSmartDuelCommand(g, dRet, 'a', { rng: createRng(64) }), 'retreat');
});

// 6. New autoBattle fixes classic 100-HP zero-casualty bug & honors campaign invariants
test('autoBattle inflicts real casualties at 100 HP, honors noBattleDeath, loyalty-100/ruler immunity, loot, and pass rules', () => {
  // 6a. Real casualties at uniform 100 HP & deterministic replay
  const runCase = (seed) => {
    const g = createRebootCampaign(DATA, { seed });
    g.relations = [];
    const a = prepOfficer(g, g.officers[0], { faction: 12, city: 27, soldiers: 6000, level: 12, stats: { lead: 110, war: 110, int: 100 } });
    const d = prepOfficer(g, g.officers[1], { faction: 13, city: 0, soldiers: 6000, level: 12, stats: { lead: 110, war: 110, int: 100 } });
    g.cities[27].faction = 12;
    g.cities[27].rice = 50000;
    g.cities[27].gold = 5000;
    g.cities[0].faction = 13;
    g.cities[0].defense = 45;
    g.cities[0].rice = 50000;
    g.cities[0].gold = 5000;
    const facA = g.factions[0];
    facA.id = 12;
    facA.strategicBooks = 10;
    const facD = g.factions[1];
    facD.id = 13;
    facD.strategicBooks = 10;
    // Re-home other officers out of battle cities
    for (const o of g.officers) {
      if (o.id !== a.id && o.id !== d.id) {
        if (o.city === 27 || o.city === 0) o.city = 5;
      }
    }
    const prevWarXp = a.xp.war + d.xp.war;
    const res = runAutoBattle(g, {
      fromCityId: 27,
      toCityId: 0,
      attackerIds: [a.id],
      commanderId: a.id,
      goldCarried: 1000,
      rng: createRng(seed),
    });
    return { res, prevWarXp, a, d };
  };

  const r1 = runCase(701);
  const r2 = runCase(701);
  assert.equal(r1.res.ok, true);
  assert.equal(r1.res.winner, r2.res.winner);
  assert.equal(r1.res.casualties.att, r2.res.casualties.att);
  assert.equal(r1.res.casualties.def, r2.res.casualties.def);
  assert.ok(r1.res.casualties.att > 0 && r1.res.casualties.def > 0, 'Uniform 100 HP must still suffer real casualties on both sides');
  assert.ok(r1.res.remainingStrategicBooks === 9);
  assert.ok(r1.res.settlement.xpReports.length >= 1 || r1.a.xp.war + r1.d.xp.war >= r1.prevWarXp);

  // 6b. noBattleDeath spares dead officer at 30 HP / captured; lethal kill loots artifact cleanly; pass vs formal devastation
  const gPass = createRebootCampaign(DATA, { seed: 702 });
  gPass.relations = [];
  gPass.options.noBattleDeath = true;
  const att = prepOfficer(gPass, gPass.officers[0], { faction: 0, city: 0, soldiers: 12000, officeRank: 9, level: 20, stats: { lead: 145, war: 145, int: 120 } });
  const def = prepOfficer(gPass, gPass.officers[1], { faction: 1, city: 3, soldiers: 2000, officeRank: 5, level: 5, loyalty: 100, stats: { lead: 60, war: 60, int: 60 } });
  gPass.cities[0].faction = 0;
  gPass.cities[0].rice = 80000;
  gPass.cities[0].gold = 10000;
  const passCity = gPass.cities.find((c) => c.id === 3); // hu_lao_guan (pass)
  passCity.faction = 1;
  passCity.pop = 12000;
  passCity.commerce = 500;
  passCity.order = 80;
  passCity.defense = 40;
  for (const o of gPass.officers) {
    if (o.id !== att.id && o.id !== def.id && (o.city === 0 || o.city === 3)) o.city = 10;
  }
  const sky = giveArtifact(gPass, def, 'art_sky_piercer');
  const prevPop = passCity.pop;
  const prevCom = passCity.commerce;
  const prevOrd = passCity.order;

  // Test resolveAutoBattleField directly with pre-injured def killed by autoBattle under noBattleDeath + loyalty 100
  const fieldNoDeath = createFieldBattle(gPass, {
    cityId: passCity.id,
    fromCityId: 0,
    attackerFaction: 0,
    defenderFaction: 1,
    attackerIds: [att.id],
    defenderIds: [def.id],
    attChest: { gold: 2000, rice: 40000 },
    defChest: { gold: 1000, rice: 10000 },
    seed: 703,
  });
  fieldNoDeath.units.find((u) => u.officerId === def.id).hp = 1;
  // simulateAutoBattle alone must NOT mutate g.officers before settleFieldBattle.
  const simOnly = simulateAutoBattle(gPass, fieldNoDeath, { rng: createRng(703) });
  assert.equal(simOnly.ok, true);
  assert.equal(def.status, 'serving');

  // Re-test full resolveAutoBattleField with fresh field (noBattleDeath + loyalty 100)
  const fieldNoDeath2 = createFieldBattle(gPass, {
    cityId: passCity.id,
    fromCityId: 0,
    attackerFaction: 0,
    defenderFaction: 1,
    attackerIds: [att.id],
    defenderIds: [def.id],
    attChest: { gold: 2000, rice: 40000 },
    defChest: { gold: 1000, rice: 10000 },
    seed: 703,
  });
  fieldNoDeath2.units.find((u) => u.officerId === def.id).hp = 1;
  const autoPass = resolveAutoBattleField(gPass, fieldNoDeath2, { settle: true, rng: createRng(703) });
  assert.equal(autoPass.ok, true);
  assert.ok(def.hp > 0 && def.status !== 'dead', 'noBattleDeath must prevent officer death');
  assert.ok(def.faction !== 0, 'Loyalty 100 defender must not be recruited');
  assert.equal(passCity.pop, prevPop, 'Pass capture exempt from population devastation');
  assert.equal(passCity.commerce, prevCom, 'Pass capture exempt from commerce devastation');
  assert.equal(passCity.order, prevOrd, 'Pass capture exempt from order devastation');
  assert.equal(validateArtifactInvariants(gPass).ok, true);

  // Blocked pass route test: cannot bypass enemy-held pass 3 (hu_lao_guan) from 0 to 13
  const blockCity13 = gPass.cities.find((c) => c.id === 13);
  blockCity13.faction = 1;
  passCity.faction = 1;
  const blocked = runAutoBattle(gPass, {
    fromCityId: 0,
    toCityId: 13,
    attackerIds: [att.id],
    commanderId: att.id,
  });
  assert.equal(blocked.ok, false);
  assert.equal(blocked.code, 'blocked_by_pass');

  // Lethal loot check when noBattleDeath = false (unconditional assertion)
  gPass.options.noBattleDeath = false;
  def.hp = 1;
  def.soldiers = 3000;
  def.isRuler = false;
  def.health = 'healthy';
  def.status = 'serving';
  def.faction = 1;
  def.city = 27;
  gPass.cities[27].faction = 1;
  const fieldLethal = createFieldBattle(gPass, {
    cityId: 27,
    fromCityId: 0,
    attackerFaction: 0,
    defenderFaction: 1,
    attackerIds: [att.id],
    defenderIds: [def.id],
    attChest: { gold: 2000, rice: 40000 },
    defChest: { gold: 1000, rice: 10000 },
    seed: 704,
  });
  const lethalRes = resolveAutoBattleField(gPass, fieldLethal, { settle: true, rng: createRng(704) });
  assert.equal(lethalRes.ok, true);
  assert.equal(def.status, 'dead');
  assert.ok(getArtifactRecord(gPass, sky.id).holderId !== def.id, 'Dead defender unique artifact must be looted');
  assert.equal(validateArtifactInvariants(gPass).ok, true);
  assert.equal(gPass.cities[27].warTornMonths, 6, 'Captured formal city receives warTornMonths=6');
});

// 7. Regression suite for adversarial edge cases across field_ai and autobattle
test('regressions: ambush-interrupted castle entry ends turn cleanly, blast respects bounds, humanSide kept, retreats keep soldiers, rattan vulnerability, mutual wipeout', () => {
  const g = createRebootCampaign(DATA, { seed: 808 });
  g.relations = [];

  // 7a. BLOCKER-2: ambush between attacker and empty castle ends turn cleanly with turn passing to def
  const a1 = prepOfficer(g, g.officers[0], { faction: 10, city: 1, soldiers: 5000, stats: { lead: 100, war: 100, int: 100 } });
  const d1 = prepOfficer(g, g.officers[1], { faction: 11, city: 0, soldiers: 5000, stats: { lead: 100, war: 100, int: 100 } });
  const fAmb = createFieldBattle(g, {
    cityId: 0,
    fromCityId: 1,
    attackerFaction: 10,
    defenderFaction: 11,
    attackerIds: [a1.id],
    defenderIds: [d1.id],
    attChest: { gold: 1000, rice: 30000 },
    defChest: { gold: 1000, rice: 30000 },
    seed: 81,
  });
  const attU = fAmb.units[0];
  const defU = fAmb.units[1];
  const { x: cx, y: cy } = fAmb.map.castle;
  // Clear a horizontal corridor to empty castle, placing forest+ambush right along the step path.
  attU.x = Math.max(2, cx - 3);
  attU.y = cy;
  defU.x = 1;
  defU.y = 1; // off castle so castle is empty
  for (let x = attU.x; x <= cx; x++) fAmb.map.grid[cy][x] = TERRAIN.plain;
  fAmb.map.grid[cy][cx - 1] = TERRAIN.forest;
  fAmb.map.grid[cy][cx] = TERRAIN.castle;
  fAmb.ambushes.def = { casterId: defU.id, x: cx - 1, y: cy, radius: 1, daysLeft: 4 };

  const stepAmb = stepFieldAiTurn(g, fAmb, { side: 'att', rng: createRng(81) });
  assert.equal(stepAmb.ok, true);
  assert.equal(fAmb.over, null, 'Ambush stopped entry before reaching empty castle');
  assert.equal(fAmb.turn, 'def', 'Turn MUST pass to def via endFieldTurn after interrupted castle move');

  // 7b. Held unit (holdDays = 2) and 0 mobility finish cleanly without infinite loop
  const heldUnit = fAmb.units.find((u) => u.side === 'def');
  heldUnit.holdDays = 2;
  fAmb.pool.def = 0;
  const stepHeld = stepFieldAiTurn(g, fAmb, { side: 'def', rng: createRng(82) });
  assert.equal(stepHeld.ok, true);
  assert.equal(fAmb.turn, 'att');

  // 7c. Non-village wounded unit moves closer toward clinic
  fAmb.pool.att = 30;
  attU.hp = 45;
  attU.x = 4;
  attU.y = 4;
  fAmb.map.villages = [{ kind: 'clinic', x: 7, y: 4 }];
  fAmb.map.grid[4][5] = TERRAIN.plain;
  fAmb.map.grid[4][6] = TERRAIN.plain;
  fAmb.map.grid[4][7] = TERRAIN.plain;
  const dBefore = Math.abs(attU.x - 7) + Math.abs(attU.y - 4);
  const resClinicMove = stepFieldAiTurn(g, fAmb, { side: 'att', rng: createRng(83) });
  assert.equal(resClinicMove.ok, true);
  if (!attU.gone && !fAmb.over) {
    assert.ok(Math.abs(attU.x - 7) + Math.abs(attU.y - 4) <= dBefore);
  }

  // 7d. BLOCKER-6: out-of-bounds blast & humanSide initial formation & cursed duel command
  const tacOob = createTacticalBattle(g, { attackerId: a1.id, defenderId: d1.id, terrain: 'plain', formationA: 'fish_scale', seed: 84 });
  const aGen = getTacticalGeneral(tacOob, 'a');
  aGen.x = 2;
  aGen.y = 0;
  aGen.face = [0, -1]; // cy = -2 (out of bounds!)
  tacOob.side.a.tp = 25;
  tacOob.round = 2;
  for (const e of tacOob.units.filter((u) => u.side === 'd').slice(0, 3)) {
    e.x = 2;
    e.y = 0;
  }
  const tpBeforeBlastCheck = tacOob.side.a.tp;
  const decOob = chooseTacticalAiDecisions(g, tacOob, 'a', { rng: createRng(84) });
  assert.notEqual(decOob.tacticId, 'blast', 'AI must not spend 9 TP on out-of-bounds blast');
  if (decOob.action === 'orders_updated') assert.equal(tacOob.side.a.tp, tpBeforeBlastCheck);

  const tacHuman = createTacticalBattle(g, {
    attackerId: a1.id,
    defenderId: d1.id,
    terrain: 'forest',
    formationA: 'fish_scale',
    humanSide: 'a',
    seed: 85,
  });
  runTacticalWithAi(g, tacHuman, { aiSides: ['a', 'd'], maxSteps: 2, rng: createRng(85) });
  assert.equal(tacHuman.side.a.formation, 'fish_scale', 'humanSide initial formation must be preserved');

  // Cursed duel general cannot pick taunt or persuade
  const dCursed = createDuel(g, { attackerId: a1.id, defenderId: d1.id, seed: 86 });
  dCursed.side.a.curse = 2;
  for (let k = 0; k < 20; k++) {
    const cmd = chooseSmartDuelCommand(g, dCursed, 'a', { rng: createRng(86 + k) });
    assert.ok(cmd !== 'taunt' && cmd !== 'persuade', `Cursed general picked ${cmd}`);
  }

  // 7e. BLOCKER-3 / BLOCKER-4 / MINOR-2 / MINOR-3 in autoBattle
  // Retreat preserves surviving soldiers cleanly in sim.casualties.attRemaining
  const weakAtt = prepOfficer(g, g.officers[2], { faction: 12, city: 1, soldiers: 5000, stats: { lead: 60, war: 60, int: 60 } });
  const strongDef = prepOfficer(g, g.officers[3], { faction: 13, city: 0, soldiers: 12000, officeRank: 9, stats: { lead: 140, war: 140, int: 120 } });
  const fRetreat = createFieldBattle(g, {
    cityId: 0,
    fromCityId: 1,
    attackerFaction: 12,
    defenderFaction: 13,
    attackerIds: [weakAtt.id],
    defenderIds: [strongDef.id],
    attChest: { gold: 1000, rice: 50000 },
    defChest: { gold: 1000, rice: 50000 },
    seed: 87,
  });
  const au = fRetreat.units[0];
  au.soldiers = 900; // < 20% of aiInit? initialize baseline first
  au.hp = 25;
  au.aiInitSoldiers = 5000;
  fRetreat.aiInitSoldiers = { [au.id]: 5000 };
  const simRet = simulateAutoBattle(g, fRetreat, { rng: createRng(87) });
  assert.equal(simRet.over.reason, 'retreat');
  assert.ok(simRet.casualties.attRemaining > 0, `Retreating unit keeps survivors (got ${simRet.casualties.attRemaining})`);
  assert.ok(simRet.casualties.attRatio < 1.0);

  // art_rattan_armor increases fire strategy loss & mutual wipeout favors defender
  const cFire = prepOfficer(g, g.officers[4], { faction: 12, city: 1, soldiers: 5000, stats: { lead: 100, war: 90, int: 135 } });
  const tPlain = prepOfficer(g, g.officers[5], { faction: 13, city: 0, soldiers: 5000, stats: { lead: 90, war: 90, int: 70 } });
  const tRattan = prepOfficer(g, g.officers[6], { faction: 13, city: 0, soldiers: 5000, stats: { lead: 90, war: 90, int: 70 } });
  g.cities[0].faction = 13;
  giveArtifact(g, tRattan, 'art_rattan_armor');
  const fFirePlain = createFieldBattle(g, {
    cityId: 0, attackerFaction: 12, defenderFaction: 13, attackerIds: [cFire.id], defenderIds: [tPlain.id],
    attChest: { gold: 500, rice: 40000 }, defChest: { gold: 500, rice: 40000 }, weatherOverride: 'clear', seed: 88,
  });
  const fFireRattan = createFieldBattle(g, {
    cityId: 0, attackerFaction: 12, defenderFaction: 13, attackerIds: [cFire.id], defenderIds: [tRattan.id],
    attChest: { gold: 500, rice: 40000 }, defChest: { gold: 500, rice: 40000 }, weatherOverride: 'clear', seed: 88,
  });
  const r1Fire = simulateAutoBattle(g, fFirePlain, { maxRounds: 1, rng: createRng(88) });
  const r2Fire = simulateAutoBattle(g, fFireRattan, { maxRounds: 1, rng: createRng(88) });
  assert.ok(r2Fire.casualties.def > r1Fire.casualties.def, 'Rattan armor must take higher fire/total early casualties');

  // Mutual simultaneous wipeout gives city to defender ('att' checked first)
  const fMutual = createFieldBattle(g, {
    cityId: 0, attackerFaction: 12, defenderFaction: 13, attackerIds: [cFire.id], defenderIds: [tPlain.id], seed: 89,
  });
  fMutual.units[0].gone = true;
  fMutual.units[1].gone = true;
  const mutRes = simulateAutoBattle(g, fMutual, { rng: createRng(89) });
  assert.equal(mutRes.winner, 'def');

  // 0-soldier unit cannot deal phantom basePower=100 damage
  const zAtt = prepOfficer(g, g.officers[7], { faction: 12, city: 1, soldiers: 0, stats: { lead: 100, war: 100, int: 60 } });
  const zDef = prepOfficer(g, g.officers[8], { faction: 13, city: 0, soldiers: 5000, stats: { lead: 100, war: 100, int: 60 } });
  const fZero = createFieldBattle(g, {
    cityId: 0, attackerFaction: 12, defenderFaction: 13, attackerIds: [zAtt.id], defenderIds: [zDef.id],
    attChest: { gold: 500, rice: 40000 }, defChest: { gold: 500, rice: 40000 }, seed: 90,
  });
  const zeroRes = simulateAutoBattle(g, fZero, { maxRounds: 1, rng: createRng(90) });
  assert.equal(zeroRes.casualties.def, 0, '0-soldier attacker must deal 0 damage');
});

// 8. Fast statistical parity smoke check (15 battles per side across city & pass; full N=100 in reboot-balance.mjs --ai-parity)
test('autoBattle maintains statistical parity with headless Field+Tactical on equal city & pass battles', () => {
  for (const spec of [PARITY_MATCHUPS[0], PARITY_MATCHUPS[2]]) {
    const stats = runParityMatchup(DATA, spec, { samples: 15, baseSeed: 45000 });
    assert.ok(stats.realCasPct >= 40 && stats.autoCasPct >= 40, `Expected substantial casualties in ${spec.id}`);
    assert.ok(stats.winDiffPp <= 30, `Win rate diverged too far in ${spec.id}: ${stats.winDiffPp.toFixed(1)}pp`);
    assert.ok(stats.casRelDiffPct <= 25, `Casualty ratio diverged too far in ${spec.id}: ${stats.casRelDiffPct.toFixed(1)}%`);
  }
});

test('Batch 1 regression: field_ai severe_ill & mountain & wall anchor, autobattle real defense, capture rolls, and lethality', () => {
  const g = createRebootCampaign(DATA, { seed: 2219 });
  const att = prepOfficer(g, g.officers[0], { faction: 0, city: 0, soldiers: 5000, stats: { lead: 100, war: 100, int: 90 } });
  const def = prepOfficer(g, g.officers[1], { faction: 1, city: 27, soldiers: 5000, stats: { lead: 100, war: 100, int: 90 } });
  const wing = prepOfficer(g, g.officers[2], { faction: 1, city: 27, soldiers: 3000, hp: 45, health: 'severe_ill', stats: { lead: 90, war: 90, int: 80 } });
  g.cities[0].faction = 0;
  g.cities[27].faction = 1;
  g.cities[27].defense = 440;

  // 1. severe_ill health typo fixed in shouldUnitWithdrawOrHeal.
  const field = createFieldBattle(g, {
    cityId: 27, fromCityId: 0, attackerFaction: 0, defenderFaction: 1,
    attackerIds: [att.id], defenderIds: [def.id, wing.id],
    attChest: { gold: 500, rice: 40000 }, defChest: { gold: 500, rice: 40000 }, seed: 2220,
  });
  const wingUnit = field.units.find((u) => u.officerId === wing.id);
  const wd = shouldUnitWithdrawOrHeal(g, field, wingUnit);
  assert.equal(wd.withdraw, true);
  assert.equal(wd.reason, 'severe_health');

  // 2. chooseInitialFormation no longer forces long_snake on mountain.
  const tacMtn = createTacticalBattle(g, { attackerId: att.id, defenderId: def.id, terrain: 'mountain', seed: 2221 });
  assert.notEqual(chooseInitialFormation(g, tacMtn, 'a'), 'long_snake');
  const tacFor = createTacticalBattle(g, { attackerId: att.id, defenderId: def.id, terrain: 'forest', seed: 2222 });
  assert.equal(chooseInitialFormation(g, tacFor, 'a'), 'long_snake');

  // 3. Castle defender anchors on walls instead of attacking out against equal adjacent enemy.
  const defUnit = field.units.find((u) => u.officerId === def.id);
  const attUnit = field.units.find((u) => u.officerId === att.id);
  defUnit.x = field.map.castle.x;
  defUnit.y = field.map.castle.y;
  attUnit.x = Math.max(0, field.map.castle.x - 1);
  attUnit.y = field.map.castle.y;
  field.turn = 'def';
  field.pool.def = 20;
  let skirmishCalls = 0;
  stepFieldAiTurn(g, field, {
    resolveSkirmish: () => { skirmishCalls++; return { ok: true, summary: {}, settled: {} }; },
    rng: createRng(2223),
  });
  assert.equal(skirmishCalls, 0, 'defender on castle walls must not attack out into equal/full-strength adjacent attacker');

  // 4. autobattle produces captures when capturable losers hit soldiers=0 (never for art_di_lu guaranteedRetreat or loyalty=100).
  let capturedCount = 0;
  for (let i = 0; i < 40; i++) {
    const gCap = createRebootCampaign(DATA, { seed: 2230 + i });
    const aC = prepOfficer(gCap, gCap.officers[0], { faction: 0, city: 0, soldiers: 9000, officeRank: 8, stats: { lead: 140, war: 140, int: 110 } });
    const dC = prepOfficer(gCap, gCap.officers[1], { faction: 1, city: 27, soldiers: 1200, loyalty: 70, stats: { lead: 75, war: 75, int: 70 } });
    gCap.cities[0].faction = 0; gCap.cities[27].faction = 1; gCap.cities[27].defense = 440;
    const fC = createFieldBattle(gCap, {
      cityId: 27, fromCityId: 0, attackerFaction: 0, defenderFaction: 1,
      attackerIds: [aC.id], defenderIds: [dC.id], attChest: { gold: 500, rice: 40000 }, defChest: { gold: 500, rice: 40000 }, seed: 2230 + i,
    });
    simulateAutoBattle(gCap, fC, { rng: createRng(2230 + i) });
    if (fC.units[1].fate === 'captured') capturedCount++;
  }
  assert.ok(capturedCount > 0 && capturedCount < 40, `expected probabilistic captures in autobattle (got ${capturedCount}/40)`);

  // art_di_lu guaranteedRetreat never rolls captured in autobattle.
  for (let i = 0; i < 20; i++) {
    const gDi = createRebootCampaign(DATA, { seed: 2280 + i });
    const aD = prepOfficer(gDi, gDi.officers[0], { faction: 0, city: 0, soldiers: 9000, officeRank: 8, stats: { lead: 140, war: 140 } });
    const dD = prepOfficer(gDi, gDi.officers[1], { faction: 1, city: 27, soldiers: 1200, loyalty: 60, stats: { lead: 75, war: 75 } });
    gDi.cities[0].faction = 0; gDi.cities[27].faction = 1;
    giveArtifact(gDi, dD, 'art_di_lu');
    const fD = createFieldBattle(gDi, {
      cityId: 27, fromCityId: 0, attackerFaction: 0, defenderFaction: 1,
      attackerIds: [aD.id], defenderIds: [dD.id], attChest: { gold: 500, rice: 40000 }, defChest: { gold: 500, rice: 40000 }, seed: 2280 + i,
    });
    simulateAutoBattle(gDi, fD, { rng: createRng(2280 + i) });
    assert.notEqual(fD.units[1].fate, 'captured');
  }
});

test('Batch 2 regression: held and qimen units never initiate adjacent skirmishes or qimen casts in stepFieldAiTurn', () => {
  const g = createRebootCampaign(DATA, { seed: 2350 });
  const att = prepOfficer(g, g.officers[0], { faction: 0, city: 0, soldiers: 5000, stats: { lead: 110, war: 110, int: 110 } });
  const def = prepOfficer(g, g.officers[1], { faction: 1, city: 27, soldiers: 5000, stats: { lead: 100, war: 100, int: 90 } });
  g.cities[0].faction = 0;
  g.cities[27].faction = 1;

  const field = createFieldBattle(g, {
    cityId: 27,
    fromCityId: 0,
    attackerFaction: 0,
    defenderFaction: 1,
    attackerIds: [att.id],
    defenderIds: [def.id],
    attChest: { gold: 500, rice: 40000 },
    defChest: { gold: 500, rice: 40000 },
    seed: 2351,
  });
  const attUnit = field.units.find((u) => u.officerId === att.id);
  const defUnit = field.units.find((u) => u.officerId === def.id);
  attUnit.x = 10; attUnit.y = 9;
  defUnit.x = 11; defUnit.y = 9;
  field.map.grid[9][10] = TERRAIN.plain;
  field.map.grid[9][11] = TERRAIN.plain;

  // Held attacker cannot initiate adjacent skirmish.
  attUnit.holdDays = 2;
  field.turn = 'att';
  field.pool.att = 30;
  let skirmishCalls = 0;
  stepFieldAiTurn(g, field, {
    resolveSkirmish: () => { skirmishCalls++; return { ok: true, summary: {}, settled: {} }; },
    rng: createRng(2352),
  });
  assert.equal(skirmishCalls, 0, 'held unit must not initiate adjacent melee skirmish');

  // Qimen-trapped attacker initiates neither skirmish nor strategy.
  attUnit.holdDays = 0;
  attUnit.qimenDays = 2;
  field.turn = 'att';
  field.pool.att = 30;
  const qRes = stepFieldAiTurn(g, field, {
    resolveSkirmish: () => { skirmishCalls++; return { ok: true, summary: {}, settled: {} }; },
    rng: createRng(2353),
  });
  assert.equal(skirmishCalls, 0, 'qimen-trapped unit must not initiate adjacent skirmish');
  assert.equal((qRes.actions ?? []).some((a) => a.type === 'strategy'), false, 'qimen-trapped unit must not cast strategy');
});

test('Batch 4 regression: autoBattle awards strategy/skirmish war & int XP, defender victory XP, and wires twin swords & qimen', () => {
  const g = createRebootCampaign(DATA, { seed: 2401 });
  const stratAtt = prepOfficer(g, g.officers[0], { faction: 0, city: 1, soldiers: 6000, stats: { lead: 105, war: 95, int: 138 } });
  const defOff = prepOfficer(g, g.officers[1], { faction: 1, city: 0, soldiers: 6000, stats: { lead: 100, war: 95, int: 75 } });
  stratAtt.xp = { lead: 0, pol: 0, cha: 0, int: 0, war: 0 };
  defOff.xp = { lead: 0, pol: 0, cha: 0, int: 0, war: 0 };
  stratAtt.battleXp = 0;
  defOff.battleXp = 0;
  giveArtifact(g, stratAtt, 'art_bingfa_24');
  giveArtifact(g, stratAtt, 'art_twin_swords');
  g.cities[0].faction = 1;
  g.cities[1].faction = 0;

  const field = createFieldBattle(g, {
    cityId: 0,
    fromCityId: 1,
    attackerFaction: 0,
    defenderFaction: 1,
    attackerIds: [stratAtt.id],
    defenderIds: [defOff.id],
    attChest: { gold: 500, rice: 40000 },
    defChest: { gold: 500, rice: 40000 },
    weatherOverride: 'clear',
    seed: 2402,
  });
  const sim = simulateAutoBattle(g, field, { maxRounds: 4, rng: createRng(2402) });
  assert.equal(sim.ok, true);
  assert.ok(
    (stratAtt.xp.int > 0 || defOff.xp.int > 0),
    `autoBattle strategy phase awards int XP (att=${stratAtt.xp.int}, def=${defOff.xp.int})`,
  );
  assert.ok(
    (stratAtt.xp.war > 0 || defOff.xp.war > 0),
    `autoBattle frontline clash awards war XP (att=${stratAtt.xp.war}, def=${defOff.xp.war})`,
  );

  // Defender holding a city receives skirmish_win war/lead XP in settleFieldBattle.
  const holdDef = prepOfficer(g, g.officers[2], { faction: 1, city: 0, soldiers: 8000, stats: { lead: 110, war: 105, int: 90 } });
  const weakAtt = prepOfficer(g, g.officers[3], { faction: 0, city: 1, soldiers: 1000, stats: { lead: 60, war: 60, int: 60 } });
  holdDef.xp = { lead: 0, pol: 0, cha: 0, int: 0, war: 0 };
  holdDef.battleXp = 0;
  const fHold = createFieldBattle(g, {
    cityId: 0,
    fromCityId: 1,
    attackerFaction: 0,
    defenderFaction: 1,
    attackerIds: [weakAtt.id],
    defenderIds: [holdDef.id],
    attChest: { gold: 500, rice: 20000 },
    defChest: { gold: 500, rice: 40000 },
    seed: 2403,
  });
  fHold.over = { winner: 'def', loser: 'att', reason: 'retreat' };
  const stRes = settleFieldBattle(g, fHold, { winner: 'def', rng: createRng(2403) });
  assert.equal(stRes.ok, true);
  assert.ok(holdDef.xp.war >= 18, `winning defender earns war XP from skirmish_win (got ${holdDef.xp.war})`);
  assert.ok(holdDef.xp.lead >= 100, `winning defender earns campaign + skirmish_win lead XP (got ${holdDef.xp.lead})`);
});

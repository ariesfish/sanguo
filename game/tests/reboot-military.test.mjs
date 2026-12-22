import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { NONE, createRng } from '../src/core/reboot/ruleset.js';
import { effStat } from '../src/core/reboot/officer.js';
import {
  equipArtifact,
  unequipArtifact,
  getArtifactRecord,
  validateArtifactInvariants,
} from '../src/core/reboot/items.js';
import { appointOffice, troopCap } from '../src/core/reboot/office.js';
import { createRebootCampaign } from '../src/core/reboot/campaign.js';
import { createFieldBattle, ATTACK_MOBILITY_COST } from '../src/core/reboot/field.js';
import { settleFieldBattle } from '../src/core/reboot/warcore.js';
import {
  DUEL_COMMANDS,
  WEAPON_CLASSES,
  MAX_DUEL_ACTIONS,
  getOfficerWeaponClass,
  getWeaponMatchup,
  createDuel,
  snapshotDuel,
  restoreDuel,
  canUseDuelCommand,
  previewDuelCommand,
  nextDuelActor,
  executeDuelCommand,
  chooseDuelAiCommand,
  runDuelAuto,
  settleDuel,
} from '../src/core/reboot/duel.js';
import {
  TACTICAL_W,
  TACTICAL_H,
  TACTICAL_ROUNDS_MIN,
  TACTICAL_ROUNDS_MAX,
  DEFAULT_TACTICAL_ROUNDS,
  MAX_SQUADS_PER_SIDE,
  MAX_TROOPS_PER_SQUAD,
  UNIT_TRIANGLE_ADV,
  UNIT_TRIANGLE_DISADV,
  FORMATION_SWITCH_TP_COST,
  FORMATION_SWITCH_COOLDOWN,
  FORMATIONS,
  TACTICAL_TACTICS,
  unitTypeMatchup,
  formationMatchup,
  computeSquadComposition,
  splitSquadTroops,
  getLiveTacticalUnits,
  getTacticalGeneral,
  getSideSquadTroops,
  createTacticalBattle,
  snapshotTactical,
  restoreTactical,
  setInitialFormation,
  switchFormation,
  setStandingOrder,
  listAvailableTactics,
  previewTactic,
  useTactic,
  triggerBondSupport,
  computeSquadAttackDamage,
  resolveTacticalDuel,
  endTacticalRound,
  stepTactical,
  runTacticalAuto,
  getTacticalSummary,
  settleTacticalBattle,
} from '../src/core/reboot/tactical.js';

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

function fixedD100Rng(d100Val, intVal = 0) {
  return {
    next: () => Math.max(0, Math.min(0.999999, (d100Val - 1) / 100)),
    int: (n) => Math.min(Math.max(0, n - 1), intVal),
    d100: () => d100Val,
    state: () => d100Val >>> 0,
  };
}

function resetOfficerPlain(g, ref, stats = {}) {
  const o = typeof ref === 'string' ? byKey(g.officers, ref) : ref;
  o.hp = 100;
  o.health = 'healthy';
  o.stdWeapon = null;
  o.stdArmor = null;
  for (const slot of ['weapon', 'armor', 'mount', 'book', 'relic']) {
    if (o.artifacts?.[slot] != null) {
      const rec = g.artifacts[o.artifacts[slot]];
      if (rec) {
        rec.holderType = 'city';
        rec.holderId = g.cities[0].id;
        rec.discovered = true;
      }
      o.artifacts[slot] = null;
    }
  }
  for (const [k, v] of Object.entries(stats)) {
    o.qual[k] = 'S';
    o.base[k] = v;
  }
  return o;
}

function giveCityArtifactTo(g, off, itemKey) {
  const item = byKey(g.items, itemKey);
  assert.ok(item, `Missing item ${itemKey}`);
  if (off.faction == null || off.faction === NONE) {
    const fac = g.factions.find((f) => f.alive);
    off.faction = fac.id;
    off.status = 'serving';
    off.city = g.cities.find((c) => c.faction === fac.id)?.id ?? g.cities[0].id;
  }
  const rec = g.artifacts[item.id];
  const cityId = off.city != null && off.city !== NONE ? off.city : g.cities.find((c) => c.faction === off.faction)?.id ?? g.cities[0].id;
  if (rec.holderType === 'officer' && rec.holderId !== off.id) {
    const prev = g.officers.find((x) => x.id === rec.holderId);
    if (prev?.artifacts) prev.artifacts[rec.slot] = null;
  }
  rec.holderType = 'city';
  rec.holderId = cityId;
  rec.discovered = true;
  const res = equipArtifact(g, { officerId: off.id, artifactId: item.id, cityId });
  assert.equal(res.ok, true, `Failed to equip ${itemKey}: ${res.code}`);
  return item;
}

// 1. Squad scaling (<=1500/squad), composite Lv + effLead composition, castle defender inf->arc
test('squad scaling up to 1500/squad, composition by level+effLead, and castle defender inf->arc', () => {
  assert.deepEqual(splitSquadTroops(0), []);
  const s1k = splitSquadTroops(1000);
  assert.equal(s1k.length, 10);
  assert.equal(s1k.reduce((a, b) => a + b, 0), 1000);
  assert.ok(s1k.every((n) => n === 100));

  const s5k = splitSquadTroops(5000);
  assert.equal(s5k.length, 10);
  assert.equal(s5k.reduce((a, b) => a + b, 0), 5000);
  assert.ok(s5k.every((n) => n === 500));

  const s15k = splitSquadTroops(15000);
  assert.equal(s15k.length, MAX_SQUADS_PER_SIDE);
  assert.equal(s15k.reduce((a, b) => a + b, 0), 15000);
  assert.ok(s15k.every((n) => n === MAX_TROOPS_PER_SQUAD));

  const sRem = splitSquadTroops(350);
  assert.equal(sRem.length, 4);
  assert.equal(sRem.reduce((a, b) => a + b, 0), 350);
  assert.ok(sRem.every((n) => n <= 100));

  const lowComp = computeSquadComposition(1, 50);
  const eliteComp = computeSquadComposition(25, 130);
  assert.equal(lowComp.inf + lowComp.arc + lowComp.cav, 10);
  assert.equal(eliteComp.inf + eliteComp.arc + eliteComp.cav, 10);
  assert.ok(eliteComp.cav > lowComp.cav && eliteComp.inf < lowComp.inf);

  const g = createRebootCampaign(DATA, { seed: 101 });
  const att = resetOfficerPlain(g, 'cao_cao', { lead: 130, war: 110, int: 120 });
  const def = resetOfficerPlain(g, 'xiahou_dun', { lead: 115, war: 125, int: 90 });
  att.level = 25;
  def.level = 1;
  att.soldiers = 15000;
  def.soldiers = 12345;

  const siege = createTacticalBattle(g, { attackerId: att.id, defenderId: def.id, terrain: 'castle', isCastle: true, seed: 7 });
  assert.equal(siege.map.width, TACTICAL_W);
  assert.equal(siege.map.height, TACTICAL_H);
  assert.equal(getSideSquadTroops(siege, 'a'), 15000);
  assert.equal(getSideSquadTroops(siege, 'd'), 12345);
  assert.equal(siege.side.d.formation, 'castle_defense');
  // Regression for BLOCKER-1: deployed composition must reflect officer level + effLead, not fallback Lv1/70
  assert.deepEqual(siege.side.a.composition, eliteComp);
  const attSquads = getLiveTacticalUnits(siege, 'a').filter((u) => u.kind !== 'gen');
  assert.equal(attSquads.filter((u) => u.kind === 'cav').length, eliteComp.cav);
  setInitialFormation(siege, 'a', 'long_snake');
  assert.deepEqual(siege.side.a.composition, eliteComp);
  assert.equal(getLiveTacticalUnits(siege, 'a').filter((u) => u.kind === 'cav').length, eliteComp.cav);

  const defSquads = getLiveTacticalUnits(siege, 'd').filter((u) => u.kind !== 'gen');
  assert.equal(defSquads.length, 10);
  assert.ok(defSquads.every((u) => u.soldiers <= MAX_TROOPS_PER_SQUAD));
  // Castle defense converts all defender infantry squads into archers
  assert.equal(defSquads.filter((u) => u.kind === 'inf').length, 0);
  assert.ok(defSquads.some((u) => u.kind === 'arc'));
});

// 2. Three-unit triangle (1.25 / 0.80)
test('three-unit triangle inf > cav > arc > inf enforces exact 1.25 / 0.80 multipliers', () => {
  assert.equal(unitTypeMatchup('inf', 'cav'), UNIT_TRIANGLE_ADV);
  assert.equal(unitTypeMatchup('cav', 'inf'), UNIT_TRIANGLE_DISADV);
  assert.equal(unitTypeMatchup('cav', 'arc'), UNIT_TRIANGLE_ADV);
  assert.equal(unitTypeMatchup('arc', 'cav'), UNIT_TRIANGLE_DISADV);
  assert.equal(unitTypeMatchup('arc', 'inf'), UNIT_TRIANGLE_ADV);
  assert.equal(unitTypeMatchup('inf', 'arc'), UNIT_TRIANGLE_DISADV);
  assert.equal(unitTypeMatchup('inf', 'inf'), 1.0);
  assert.equal(unitTypeMatchup('gen', 'cav'), 1.0);

  const g = createRebootCampaign(DATA, { seed: 102 });
  const a = resetOfficerPlain(g, 'cao_cao', { lead: 100, war: 100, int: 100, luck: 90 });
  const d = resetOfficerPlain(g, 'sun_jian', { lead: 100, war: 100, int: 100, luck: 90 });
  a.soldiers = 5000;
  d.soldiers = 5000;
  const tac = createTacticalBattle(g, {
    attackerId: a.id, defenderId: d.id, terrain: 'sand', formationA: 'long_snake', formationD: 'long_snake',
    moraleA: 70, moraleD: 70, seed: 11,
  });

  const aInf = { id: 'ti', side: 'a', kind: 'inf', soldiers: 500, maxSoldiers: 500, x: 5, y: 5 };
  const aCav = { id: 'tc', side: 'a', kind: 'cav', soldiers: 500, maxSoldiers: 500, x: 5, y: 5 };
  const dCav = { id: 'dc', side: 'd', kind: 'cav', soldiers: 500, maxSoldiers: 500, x: 6, y: 5 };
  const dInf = { id: 'di', side: 'd', kind: 'inf', soldiers: 500, maxSoldiers: 500, x: 6, y: 5 };

  const advDmg = computeSquadAttackDamage(tac, aInf, dCav).expected;
  const disDmg = computeSquadAttackDamage(tac, aCav, dInf).expected;
  const neutDmg = computeSquadAttackDamage(tac, aInf, dInf).expected;
  assert.ok(Math.abs(advDmg / neutDmg - UNIT_TRIANGLE_ADV) < 0.05);
  assert.ok(Math.abs(disDmg / neutDmg - UNIT_TRIANGLE_DISADV) < 0.05);
});

// 3. Four formations counter ring + long_snake terrain adaptation + mid-battle switch limit
test('formations counter ring (wedge > wild_geese > fish_scale > wedge), long_snake terrain mitigation, and 1 mid-battle switch', () => {
  assert.equal(formationMatchup('wedge', 'wild_geese').bonusPct, 10);
  assert.equal(formationMatchup('wild_geese', 'fish_scale').bonusPct, 10);
  assert.equal(formationMatchup('fish_scale', 'wedge').bonusPct, 10);
  assert.equal(formationMatchup('long_snake', 'wedge').counters, false);
  assert.equal(FORMATIONS.filter((f) => !f.siegeOnly).length, 4);

  const g = createRebootCampaign(DATA, { seed: 103 });
  const a = resetOfficerPlain(g, 'cao_cao', { lead: 100, war: 100, int: 110 });
  const d = resetOfficerPlain(g, 'sun_jian', { lead: 100, war: 100, int: 100 });
  a.soldiers = 5000;
  d.soldiers = 5000;

  const tac = createTacticalBattle(g, { attackerId: a.id, defenderId: d.id, terrain: 'forest', formationA: 'wedge', formationD: 'fish_scale' });
  assert.equal(setInitialFormation(tac, 'a', 'wild_geese').ok, true);
  assert.equal(tac.side.a.formation, 'wild_geese');

  // Cannot switch to same formation
  assert.equal(switchFormation(tac, 'a', 'wild_geese').code, 'same_formation');

  // Mid-battle switch succeeds once, deducts 4 TP, sets 4-round cooldown & reorganizing
  const tpBefore = tac.side.a.tp;
  const sw = switchFormation(tac, 'a', 'long_snake');
  assert.equal(sw.ok, true);
  assert.equal(tac.side.a.formation, 'long_snake');
  assert.equal(tac.side.a.tp, tpBefore - FORMATION_SWITCH_TP_COST);
  assert.equal(tac.side.a.formationSwitchesUsed, 1);
  assert.equal(tac.side.a.formationSwitchCooldown, FORMATION_SWITCH_COOLDOWN);
  assert.equal(tac.side.a.reorganizing, 1);

  // Tactics are locked during reorganization window
  assert.equal(previewTactic(tac, 'a', 'fire').code, 'reorganizing');

  // 2nd mid-battle switch is strictly rejected
  assert.equal(switchFormation(tac, 'a', 'wedge').code, 'switch_limit_reached');

  // Verify long_snake halves forest cavalry penalty compared to fish_scale
  const tacForest = createTacticalBattle(g, {
    attackerId: a.id, defenderId: d.id, terrain: 'forest', formationA: 'long_snake', formationD: 'long_snake',
    moraleA: 70, moraleD: 70,
  });
  const cavUnit = { id: 'c1', side: 'a', kind: 'cav', soldiers: 500, maxSoldiers: 500, x: 5, y: 5 };
  const targetCav = { id: 'c2', side: 'd', kind: 'cav', soldiers: 500, maxSoldiers: 500, x: 6, y: 5 };
  const snakeDmg = computeSquadAttackDamage(tacForest, cavUnit, targetCav).expected;
  tacForest.side.a.formation = 'fish_scale';
  const fishDmg = computeSquadAttackDamage(tacForest, cavUnit, targetCav).expected;
  assert.ok(snakeDmg > fishDmg, `long_snake cav dmg (${snakeDmg}) should exceed fish_scale (${fishDmg}) in forest`);
});

// 4. Morale 0-100 modifiers, <20 wavering/rout, and high effLead stabilization
test('morale 0-100 tiers, <20 wavering/rout risk, and high effective leadership recovery', () => {
  const g = createRebootCampaign(DATA, { seed: 104 });
  const a = resetOfficerPlain(g, 'cao_cao', { lead: 140, war: 100, int: 100 });
  const d = resetOfficerPlain(g, 'sun_jian', { lead: 50, war: 100, int: 100 });
  a.soldiers = 5000;
  d.soldiers = 5000;

  const tac = createTacticalBattle(g, {
    attackerId: a.id, defenderId: d.id, formationA: 'long_snake', formationD: 'long_snake',
    moraleA: 85, moraleD: 30,
  });
  const uA = { id: 'ua', side: 'a', kind: 'inf', soldiers: 500, maxSoldiers: 500, x: 5, y: 5 };
  const uD = { id: 'ud', side: 'd', kind: 'inf', soldiers: 500, maxSoldiers: 500, x: 6, y: 5 };
  const hiMoraleDmg = computeSquadAttackDamage(tac, uA, uD).expected;
  tac.side.a.morale = 30;
  const loMoraleDmg = computeSquadAttackDamage(tac, uA, uD).expected;
  assert.ok(hiMoraleDmg > loMoraleDmg * 1.2);

  // <20 morale triggers wavering & rout on low d100 roll
  tac.side.d.morale = 9;
  tac.side.a.morale = 80;
  const ev = endTacticalRound(tac, { rng: fixedD100Rng(1, 0) });
  assert.ok(ev.wavering.some((w) => w.side === 'd' && w.routed === true));
  assert.equal(tac.over.winner, 'a');
  assert.equal(tac.over.reason, 'morale_rout');

  // Non-wavering high effLead stabilizes morale upward (+4 at lead >= 120)
  const tacRec = createTacticalBattle(g, { attackerId: a.id, defenderId: d.id, moraleA: 60, moraleD: 60 });
  endTacticalRound(tacRec, { rng: fixedD100Rng(99, 0) });
  assert.equal(tacRec.side.a.morale, 64);
  assert.equal(tacRec.side.d.morale, 60);
});

// 5. All 10 tactics (6 reworked + 4 exclusives), bind target check, cooldownDelta, weather+rattan, blast noWarDeath
test('tactics TP, cooldowns with Mengde Xinshu, bind pins target (not caster), weather/rattan fire, and blast noWarDeath', () => {
  assert.equal(TACTICAL_TACTICS.length, 10);
  const g = createRebootCampaign(DATA, { seed: 105 });
  const a = resetOfficerPlain(g, 'cao_cao', { lead: 125, war: 110, int: 130, cha: 120 });
  const d = resetOfficerPlain(g, 'lv_bu', { lead: 115, war: 145, int: 70, cha: 70 });
  a.soldiers = 6000;
  d.soldiers = 6000;
  a.level = 15;
  d.level = 15;

  giveCityArtifactTo(g, a, 'art_mengde_xinshu'); // cooldownDelta: -1
  giveCityArtifactTo(g, d, 'art_rattan_armor');   // fireDmgTakenPct: +35

  const tac = createTacticalBattle(g, {
    attackerId: a.id, defenderId: d.id, weather: 'gale', windDir: 'E', noWarDeath: true, seed: 42,
  });

  const availA = listAvailableTactics(tac, 'a').map((t) => t.id);
  assert.ok(availA.includes('charge') && availA.includes('break_formation') && availA.includes('hold_line'));

  // bind hits defender (d.fx.bind = 3), with cooldown reduced by 1 (2 -> 1)
  const pBind = previewTactic(tac, 'a', 'bind');
  assert.equal(pBind.ok, true);
  assert.equal(pBind.effCooldown, 1);
  const resBind = useTactic(tac, 'a', 'bind', { rng: fixedD100Rng(1, 0) });
  assert.equal(resBind.ok, true);
  assert.equal(resBind.hit, true);
  assert.equal(tac.side.d.fx.bind, 3);
  assert.equal(tac.side.a.fx.bind ?? 0, 0);

  // Verify stepTactical actually pins defender general (bound: true) and lets attacker general act freely!
  const aGen = getTacticalGeneral(tac, 'a');
  const dGen = getTacticalGeneral(tac, 'd');
  tac.queue = [aGen.id, dGen.id];
  const evA = stepTactical(tac, { rng: fixedD100Rng(50, 0) });
  const evD = stepTactical(tac, { rng: fixedD100Rng(50, 0) });
  assert.equal(evA.bound, undefined);
  assert.equal(evD.type, 'idle');
  assert.equal(evD.bound, true);

  // Cooldown blocks immediate recast, then ticks down at round end
  assert.equal(previewTactic(tac, 'a', 'bind').code, 'on_cooldown');
  endTacticalRound(tac);
  assert.equal(previewTactic(tac, 'a', 'bind').ok, true);

  // Fire arrows deal extra damage in gale against rattan armor compared to rain
  tac.side.a.fx.fire = 2;
  const arcA = { id: 'aa', side: 'a', kind: 'arc', soldiers: 600, maxSoldiers: 600, x: 4, y: 5 };
  const targetD = { id: 'td', side: 'd', kind: 'inf', soldiers: 600, maxSoldiers: 600, x: 7, y: 5 };
  const galeFire = computeSquadAttackDamage(tac, arcA, targetD, { ranged: true, fire: true }).expected;
  tac.weather = 'rain';
  const rainFire = computeSquadAttackDamage(tac, arcA, targetD, { ranged: true, fire: true }).expected;
  assert.ok(galeFire > rainFire * 1.5, `gale+rattan fire (${galeFire}) should greatly exceed rain fire (${rainFire})`);

  // Blast killing general under noWarDeath spares them as captured at 30 HP
  tac.side.a.tp = 20;
  tac.side.d.hp = 5;
  dGen.hp = 5;
  dGen.x = aGen.x + 2;
  dGen.y = aGen.y;
  aGen.face = [1, 0];
  const blastRes = useTactic(tac, 'a', 'blast');
  assert.equal(blastRes.ok, true);
  assert.equal(tac.side.d.hp, 30);
  assert.equal(tac.side.d.fate, 'captured');
  assert.equal(tac.over.winner, 'a');
});

// 6. Off-field Manhattan <=2 bond aura & once-per-skirmish support vs >2 exclusion
test('off-field Manhattan <=2 bond provides passive aura and 1 active support; >2 gives none', () => {
  const g = createRebootCampaign(DATA, { seed: 106 });
  const liuBei = resetOfficerPlain(g, 'liu_bei', { lead: 100, war: 95, cha: 120 });
  const guanYu = resetOfficerPlain(g, 'guan_yu', { lead: 130, war: 140, int: 110 });
  const zhangFei = resetOfficerPlain(g, 'zhang_fei', { lead: 110, war: 142, int: 60 });
  const caoCao = resetOfficerPlain(g, 'cao_cao', { lead: 135, war: 110, int: 130 });
  const xiahouDun = resetOfficerPlain(g, 'xiahou_dun', { lead: 115, war: 125, int: 90 });

  liuBei.soldiers = 3000;
  guanYu.soldiers = 3000;
  zhangFei.soldiers = 3000;
  caoCao.soldiers = 3000;
  xiahouDun.soldiers = 3000;

  const field = createFieldBattle(g, {
    cityId: g.cities[0].id,
    attackerFaction: liuBei.faction,
    defenderFaction: caoCao.faction,
    attackerIds: [liuBei.id, guanYu.id, zhangFei.id],
    defenderIds: [caoCao.id, xiahouDun.id],
    seed: 9,
  });
  const fLiu = field.units.find((u) => u.officerId === liuBei.id);
  const fGuan = field.units.find((u) => u.officerId === guanYu.id);
  const fZhang = field.units.find((u) => u.officerId === zhangFei.id);
  // Place Guan Yu within Manhattan 2 of Liu Bei, Zhang Fei far (>2)
  fLiu.x = 5; fLiu.y = 5;
  fGuan.x = 6; fGuan.y = 6; // dist 2
  fZhang.x = 12; fZhang.y = 10; // dist 12

  const tacNear = createTacticalBattle(g, {
    attackerId: liuBei.id, defenderId: caoCao.id, field, moraleA: 70, moraleD: 70,
  });
  assert.equal(tacNear.side.a.bondAllies.length, 1);
  assert.equal(tacNear.side.a.bondAllies[0].officerId, guanYu.id);
  assert.ok(tacNear.side.a.bondAura.defBonusPct > 0);
  assert.equal(tacNear.side.a.morale, 75);

  const sup1 = triggerBondSupport(tacNear, 'a');
  assert.equal(sup1.ok, true);
  assert.equal(sup1.ally.officerId, guanYu.id);
  assert.equal(tacNear.side.a.fx.bond_support, 2);
  // Second trigger in same skirmish blocked
  assert.equal(triggerBondSupport(tacNear, 'a').code, 'bond_support_already_used');

  // Move Guan Yu to Manhattan > 2
  fGuan.x = 8; fGuan.y = 6; // dist 4
  const tacFar = createTacticalBattle(g, {
    attackerId: liuBei.id, defenderId: caoCao.id, field, moraleA: 70, moraleD: 70,
  });
  assert.equal(tacFar.side.a.bondAllies.length, 0);
  assert.equal(tacFar.side.a.bondAura.defBonusPct, 0);
  assert.equal(triggerBondSupport(tacFar, 'a').code, 'no_bonded_ally');
});

// 7. Rival clash: +15% attack AND -10% defense (even with armor-piercing weapon!) AND +/-15 morale swing
test('rival clash applies +15% attack, -10% defense (unreduced by pierce), and +/-15 morale swings', () => {
  const g = createRebootCampaign(DATA, { seed: 107 });
  const zhao = resetOfficerPlain(g, 'zhao_yun', { lead: 120, war: 130, int: 100 });
  const lvBu = resetOfficerPlain(g, 'lv_bu', { lead: 120, war: 130, int: 100 });
  const zhangFei = resetOfficerPlain(g, 'zhang_fei', { lead: 120, war: 130, int: 100 });
  // Ensure rival relation exists between zhang_fei and lv_bu (from data/reboot/relations.json)
  assert.ok(g.relations.some((r) => r.type === 'rival' && ((r.a === lvBu.id && r.b === zhangFei.id) || (r.b === lvBu.id && r.a === zhangFei.id))));
  giveCityArtifactTo(g, zhangFei, 'art_qinggang_sword'); // 30% ignoreArmorPct
  giveCityArtifactTo(g, zhao, 'art_qinggang_sword');

  zhao.soldiers = 5000;
  lvBu.soldiers = 5000;
  zhangFei.soldiers = 5000;

  const tacNormal = createTacticalBattle(g, {
    attackerId: zhao.id, defenderId: lvBu.id, formationA: 'long_snake', formationD: 'fish_scale', moraleA: 70, moraleD: 70,
  });
  // Swap Qinggang back to Zhang Fei cleanly
  unequipArtifact(g, { officerId: zhao.id, slot: 'weapon', cityId: g.cities[0].id });
  giveCityArtifactTo(g, zhangFei, 'art_qinggang_sword');
  const tacRival = createTacticalBattle(g, {
    attackerId: zhangFei.id, defenderId: lvBu.id, formationA: 'long_snake', formationD: 'fish_scale', moraleA: 70, moraleD: 70,
  });
  assert.equal(tacNormal.isRival, false);
  assert.equal(tacRival.isRival, true);

  // Stack hold_line (22%) + fish_scale (12%) = 34% def mit with 30% pierce => 23.8% vs rival 13.8% (unreduced -10%)
  tacNormal.side.d.fx.hold_line = 2;
  tacRival.side.d.fx.hold_line = 2;
  const sqA = { id: 'a1', side: 'a', kind: 'inf', soldiers: 500, maxSoldiers: 500, x: 5, y: 5 };
  const sqD = { id: 'd1', side: 'd', kind: 'inf', soldiers: 500, maxSoldiers: 500, x: 6, y: 5 };
  const dmgNorm = computeSquadAttackDamage(tacNormal, sqA, sqD).expected;
  const dmgRival = computeSquadAttackDamage(tacRival, sqA, sqD).expected;
  // Expected ratio: 1.15 * (1 - 0.138) / (1 - 0.238) = 1.3009x
  assert.ok(dmgRival >= Math.round(dmgNorm * 1.27), `rival dmg (${dmgRival}) should reflect full -10% def even with pierce over (${dmgNorm})`);

  // Rival duel resolution swings morale by +/-15
  tacRival.duel = createDuel(g, { attackerId: zhangFei.id, defenderId: lvBu.id, seed: 55 });
  tacRival.duel.over = { winner: 'a', loser: 'd', reason: 'retreat', rounds: 2 };
  const prevA = tacRival.side.a.morale;
  const prevD = tacRival.side.d.morale;
  resolveTacticalDuel(tacRival);
  assert.equal(tacRival.side.a.morale - prevA, 15);
  assert.equal(prevD - tacRival.side.d.morale, 15);
});

// 8. Configurable 18-24 round cap (default 20) & round-limit resolution
test('tactical round cap clamps to 18-24 (default 20) and settles cleanly at round_limit', () => {
  const g = createRebootCampaign(DATA, { seed: 108 });
  const a = resetOfficerPlain(g, 'cao_cao', { lead: 100, war: 100, int: 100 });
  const d = resetOfficerPlain(g, 'sun_jian', { lead: 100, war: 100, int: 100 });
  a.soldiers = 5000;
  d.soldiers = 5000;

  assert.equal(createTacticalBattle(g, { attackerId: a.id, defenderId: d.id }).maxRounds, DEFAULT_TACTICAL_ROUNDS);
  assert.equal(createTacticalBattle(g, { attackerId: a.id, defenderId: d.id, maxRounds: 10 }).maxRounds, TACTICAL_ROUNDS_MIN);
  assert.equal(createTacticalBattle(g, { attackerId: a.id, defenderId: d.id, maxRounds: 35 }).maxRounds, TACTICAL_ROUNDS_MAX);

  const tac = createTacticalBattle(g, { attackerId: a.id, defenderId: d.id, maxRounds: 18, humanSide: 'a' });
  setStandingOrder(tac, 'a', 'all', 'wait');
  setStandingOrder(tac, 'd', 'all', 'wait');
  // Damage one defender squad slightly so attacker wins on round_limit
  const dSq = getLiveTacticalUnits(tac, 'd').find((u) => u.kind !== 'gen');
  dSq.soldiers -= 100;
  for (let r = 1; r <= 18; r++) {
    endTacticalRound(tac);
  }
  assert.equal(tac.over.reason, 'round_limit');
  assert.equal(tac.over.winner, 'a');
});

// 9. 150-scale duel: all commands, weapon triangle, mounts/armor, health states, ruler/loyalty-100 immunity
test('150-scale duel covers 6 commands, 3-class weapon triangle, mounts/armor, health, and ruler immunity', () => {
  assert.deepEqual(WEAPON_CLASSES, ['sword', 'blade', 'spear']);
  assert.equal(getWeaponMatchup('sword', 'blade').relation, 'advantage');
  assert.equal(getWeaponMatchup('blade', 'spear').relation, 'advantage');
  assert.equal(getWeaponMatchup('spear', 'sword').relation, 'advantage');
  assert.equal(getWeaponMatchup('sword', 'spear').relation, 'disadvantage');

  const g = createRebootCampaign(DATA, { seed: 109 });
  const zhao = resetOfficerPlain(g, 'zhao_yun', { war: 135, lead: 125, int: 110, cha: 115, luck: 95 });
  const enemy = resetOfficerPlain(g, 'xiahou_dun', { war: 120, lead: 115, int: 90, cha: 90, luck: 90 });
  const rulerCao = resetOfficerPlain(g, 'cao_cao', { war: 110, lead: 135, int: 135, cha: 140, luck: 100 });
  zhao.faction = 4; // Liu Bei
  zhao.status = 'serving';
  zhao.city = g.cities.find((c) => c.faction === 4)?.id ?? g.cities[0].id;
  rulerCao.isRuler = true;
  rulerCao.loyalty = 100;
  enemy.isRuler = false;
  enemy.loyalty = 45;

  giveCityArtifactTo(g, zhao, 'art_qinggang_sword'); // sword + 30% ignoreArmorPct
  giveCityArtifactTo(g, zhao, 'art_di_lu');          // guaranteedRetreat + initiative
  giveCityArtifactTo(g, enemy, 'art_green_dragon');  // blade (sword > blade!)
  giveCityArtifactTo(g, enemy, 'art_rattan_armor');  // armor dmg reduce

  const duel = createDuel(g, { attackerId: zhao.id, defenderId: enemy.id, seed: 777 });
  assert.equal(getOfficerWeaponClass(g, zhao), 'sword');
  assert.equal(getOfficerWeaponClass(g, enemy), 'blade');

  // Surrender forbidden for ruler, allowed for non-ruler < 100 loyalty
  const rulerDuel = createDuel(g, { attackerId: rulerCao.id, defenderId: enemy.id, seed: 778 });
  assert.equal(canUseDuelCommand(rulerDuel, 'a', 'surrender').code, 'ruler_cannot_surrender');
  assert.equal(canUseDuelCommand(rulerDuel, 'd', 'surrender').ok, true);

  // Ruler cannot defect on persuade even at critical roll
  const pVsRuler = createDuel(g, { attackerId: enemy.id, defenderId: rulerCao.id, seed: 779 });
  const rulerPers = executeDuelCommand(pVsRuler, 'a', 'persuade', { rng: fixedD100Rng(1, 0) });
  assert.notEqual(rulerPers.outcome, 'defect');

  // Previews verify weapon matchup, guaranteed retreat, and health penalties
  const prevAtk = previewDuelCommand(duel, 'a', 'attack');
  assert.equal(prevAtk.weaponMatchup.relation, 'advantage');
  const prevRetreat = previewDuelCommand(duel, 'a', 'retreat');
  assert.equal(prevRetreat.guaranteed, true);
  assert.equal(prevRetreat.p, 100);

  // Taunt curses defender for 3 of defender's turns, disabling scheme commands
  const tauntRes = executeDuelCommand(duel, 'a', 'taunt', { rng: fixedD100Rng(1, 0) });
  assert.equal(tauntRes.hit, true);
  assert.equal(duel.side.d.curse, 3);
  assert.equal(canUseDuelCommand(duel, 'd', 'persuade').code, 'cursed_cannot_scheme');
  assert.equal(canUseDuelCommand(duel, 'd', 'taunt').code, 'cursed_cannot_scheme');

  // Severe illness reduces hit & expected damage
  const healthyDmg = previewDuelCommand(duel, 'a', 'attack').damage.expected;
  zhao.health = 'severe_ill';
  const illPreview = previewDuelCommand(duel, 'a', 'attack');
  assert.ok(illPreview.damage.expected < healthyDmg);
  assert.ok(illPreview.p <= prevAtk.p);

  // Guaranteed retreat via Di Lu escapes with 0 chase damage
  const retRes = executeDuelCommand(duel, 'a', 'retreat');
  assert.equal(retRes.hit, true);
  assert.equal(retRes.selfDmg, 0);
  assert.equal(duel.over.reason, 'retreat');

  // Persuade defect works on low-loyalty non-ruler
  const duelDef = createDuel(g, { attackerId: zhao.id, defenderId: enemy.id, seed: 780 });
  zhao.health = 'healthy';
  const defRes = executeDuelCommand(duelDef, 'a', 'persuade', { rng: fixedD100Rng(1, 0) });
  assert.equal(defRes.outcome, 'defect');
  assert.equal(duelDef.over.reason, 'persuade_defect');
  const settledDef = settleDuel(g, duelDef);
  assert.equal(settledDef.ok, true);
  assert.equal(enemy.faction, zhao.faction);
});

// 10. Artifact overflow >150 & zero >=128 wrap/zeroing bug
test('artifact overflow (>150 effWar) and >=128 raw damage apply cleanly without 8-bit zeroing bug', () => {
  const g = createRebootCampaign(DATA, { seed: 110 });
  const luBu = resetOfficerPlain(g, 'lv_bu', { war: 150, lead: 130, luck: 95 });
  const victim = resetOfficerPlain(g, 'hua_xiong', { war: 60, lead: 70, luck: 60 });
  giveCityArtifactTo(g, luBu, 'art_sky_piercer'); // +20 war, +12% duelAtk
  giveCityArtifactTo(g, luBu, 'art_red_hare');    // +6 war, +8 init
  assert.ok(effStat(g, luBu, 'war') >= 174);

  // Extreme stack: Lu Bu (176 war, Sky Piercer, spear vs sword advantage, cursed +20% dmg) desperate crit vs heavy_wound victim
  victim.health = 'heavy_wound';
  const duel = createDuel(g, { attackerId: luBu.id, defenderId: victim.id, seed: 901 });
  duel.side.a.curse = 2; // cursed offensive +20%
  const prev = previewDuelCommand(duel, 'a', 'desperate');
  assert.ok(prev.damage.critMax >= 128, `Expected extreme critMax >= 128, got ${prev.damage.critMax}`);

  // Force hit + crit + max spread (d100=1 triggers hit & crit; next=0.999 gives max spread)
  const maxRng = {
    next: () => 0.999,
    int: (n) => n - 1,
    d100: () => 1,
    state: () => 1,
  };
  const res = executeDuelCommand(duel, 'a', 'desperate', { rng: maxRng });
  assert.equal(res.hit, true);
  assert.equal(res.crit, true);
  assert.ok(res.rawDmg >= 128, `rawDmg should exceed 128 without overflow wrap (got ${res.rawDmg})`);
  assert.equal(res.dealt, 100, 'Full HP victim must suffer full 100 lethal damage, never 0');
  assert.equal(duel.side.d.hp, 0);
  assert.equal(duel.over.reason, 'ko');
});

// 11. Settlement, noWarDeath, artifact looting, office release, field writeback & JSON snapshot/restore
test('duel & tactical settlement handle noWarDeath, lethal artifact looting, field sync, and JSON snapshot determinism', () => {
  const g = createRebootCampaign(DATA, { seed: 111 });
  const cao = resetOfficerPlain(g, 'cao_cao', { lead: 130, war: 120, int: 130 });
  const lvBu = resetOfficerPlain(g, 'lv_bu', { lead: 130, war: 148, int: 70 });
  lvBu.isRuler = false;
  lvBu.soldiers = 5000;
  cao.soldiers = 5000;
  appointOffice(g, { officerId: lvBu.id, rank: 2 });
  const sky = giveCityArtifactTo(g, lvBu, 'art_sky_piercer');
  const prevCity = g.cities.find((c) => c.faction === cao.faction)?.id ?? g.cities[0].id;

  // 11a. Snapshot / restore determinism on duel and tactical
  const dOrig = createDuel(g, { attackerId: cao.id, defenderId: lvBu.id, seed: 333 });
  nextDuelActor(dOrig);
  executeDuelCommand(dOrig, dOrig.order[0], 'attack');
  const dSnap = snapshotDuel(dOrig);
  const dCopy = restoreDuel(dSnap, g);
  const resOrig = runDuelAuto(dOrig);
  const resCopy = runDuelAuto(dCopy);
  assert.deepEqual(resOrig.over, resCopy.over);
  assert.equal(resOrig.hpA, resCopy.hpA);
  assert.equal(resOrig.hpD, resCopy.hpD);

  const tOrig = createTacticalBattle(g, { attackerId: cao.id, defenderId: lvBu.id, seed: 444 });
  for (let i = 0; i < 12; i++) stepTactical(tOrig);
  const tSnap = snapshotTactical(tOrig);
  const tCopy = restoreTactical(tSnap, g);
  const sOrig = runTacticalAuto(tOrig);
  const sCopy = runTacticalAuto(tCopy);
  assert.deepEqual(sOrig.over, sCopy.over);
  assert.equal(sOrig.a.soldiers, sCopy.a.soldiers);
  assert.equal(sOrig.d.soldiers, sCopy.d.soldiers);

  // 11b. noWarDeath spares KO'd general as captured at 30 HP / heavy_wound and preserves artifacts
  const sparedDuel = createDuel(g, { attackerId: cao.id, defenderId: lvBu.id, noWarDeath: true, seed: 555 });
  sparedDuel.side.d.hp = 1;
  executeDuelCommand(sparedDuel, 'a', 'attack', { rng: fixedD100Rng(1, 0) });
  const sparedRes = settleDuel(g, sparedDuel, { fallbackCityId: prevCity });
  assert.equal(sparedRes.loserFate, 'captured');
  assert.equal(lvBu.hp, 30);
  assert.equal(lvBu.health, 'heavy_wound');
  assert.equal(getArtifactRecord(g, sky.id).holderId, lvBu.id);
  assert.equal(validateArtifactInvariants(g).ok, true);

  // 11c. Lethal tactical kill loots artifacts, releases office, syncs field & triggers field.over
  const g2 = createRebootCampaign(DATA, { seed: 112 });
  const att = resetOfficerPlain(g2, 'cao_cao', { lead: 135, war: 120, int: 130 });
  const def = resetOfficerPlain(g2, 'lv_bu', { lead: 120, war: 145, int: 70 });
  att.soldiers = 5000;
  def.soldiers = 5000;
  def.isRuler = false;
  const defCity = g2.cities.find((c) => c.faction === def.faction);
  const attCity = g2.cities.find((c) => c.faction === att.faction);
  const sky2 = giveCityArtifactTo(g2, def, 'art_sky_piercer');
  const field = createFieldBattle(g2, {
    cityId: defCity.id,
    fromCityId: attCity.id,
    attackerFaction: att.faction,
    defenderFaction: def.faction,
    attackerIds: [att.id],
    defenderIds: [def.id],
    seed: 17,
  });
  const poolBefore = field.pool.att;
  const tacField = createTacticalBattle(g2, { attackerId: att.id, defenderId: def.id, field, noWarDeath: false, seed: 88 });
  // Kill defender via real embedded duel -> resolveTacticalDuel -> settleTacticalBattle -> warcore.settleFieldBattle
  tacField.duel = createDuel(g2, { attackerId: att.id, defenderId: def.id, noWarDeath: false, seed: 89 });
  tacField.duel.side.d.hp = 1;
  executeDuelCommand(tacField.duel, 'a', 'attack', { rng: fixedD100Rng(1, 0) });
  const prevAttWarXp = att.xp.war;
  const rDuel = resolveTacticalDuel(tacField);
  assert.equal(rDuel.ok, true);
  assert.equal(tacField.over.reason, 'duel_kill');
  // Mid-battle XP is queued on tactical side and flushed only at settleTacticalBattle
  assert.equal(att.xp.war, prevAttWarXp);
  assert.deepEqual(tacField.side.a.pendingXpActions, ['duel', 'kill_general']);

  const settledTac = settleTacticalBattle(g2, tacField, { field, spendAttackMobility: true });
  assert.equal(settledTac.ok, true);
  assert.ok(att.xp.war > prevAttWarXp, 'settleTacticalBattle must flush queued duel + kill_general + skirmish_win XP');
  assert.ok(settledTac.xpReports.some((r) => r.officerId === att.id && r.gainedXp >= 40));
  assert.equal(def.status, 'dead');
  assert.equal(def.officeRank, 0);
  assert.ok(settledTac.lootedArtifacts.some((l) => l.id === sky2.id));
  // Attacker loot goes to attacker's friendly city vault (attCity), NOT defender's besieged city (defCity)!
  assert.equal(getArtifactRecord(g2, sky2.id).holderType, 'city');
  assert.equal(getArtifactRecord(g2, sky2.id).holderId, attCity.id);
  assert.equal(validateArtifactInvariants(g2).ok, true);
  assert.equal(field.pool.att, poolBefore - ATTACK_MOBILITY_COST);
  assert.equal(field.over.winner, 'att');
  assert.equal(field.over.reason, 'annihilated');

  // Complete full warcore.settleFieldBattle handoff without crash, resurrection, or invariant break
  const fieldSettled = settleFieldBattle(g2, field, { rng: fixedD100Rng(50, 0) });
  assert.equal(fieldSettled.ok, true);
  assert.equal(def.status, 'dead');
  assert.equal(fieldSettled.captured, true);
  assert.equal(validateArtifactInvariants(g2).ok, true);
});

// 12. Fixed-seed empirical sanity checks across duels & tactical skirmishes
test('empirical balance checks pass across 200 duels and 200 tactical skirmishes with zero NaN or negative state', () => {
  const g = createRebootCampaign(DATA, { seed: 999 });
  const oA = resetOfficerPlain(g, g.officers[0], { war: 100, lead: 100, int: 90, cha: 90, luck: 90 });
  const oB = resetOfficerPlain(g, g.officers[1], { war: 100, lead: 100, int: 90, cha: 90, luck: 90 });

  // 12a. 200 equal duels (50 +/- 8% finite sample, 6-10 avg rounds, <= 5% crit)
  let eqWins = 0;
  let eqRounds = 0;
  let hits = 0;
  let crits = 0;
  for (let i = 0; i < 200; i++) {
    const d = createDuel(g, { attackerId: oA.id, defenderId: oB.id, seed: 1000 + i });
    const res = runDuelAuto(d);
    assert.ok(Number.isFinite(res.hpA) && res.hpA >= 0);
    assert.ok(Number.isFinite(res.hpD) && res.hpD >= 0);
    if (res.over.winner === 'a') eqWins++;
    eqRounds += res.rounds;
    for (const ev of d.events) {
      if (ev.type === 'duel_action' && ev.hit && ['feint', 'attack', 'desperate'].includes(ev.command)) {
        hits++;
        if (ev.crit) crits++;
      }
    }
  }
  const eqWinPct = (eqWins / 200) * 100;
  const eqAvgRounds = eqRounds / 200;
  const critPct = (crits / Math.max(1, hits)) * 100;
  assert.ok(eqWinPct >= 42 && eqWinPct <= 58, `Equal duel winPct ${eqWinPct} out of [42, 58]`);
  assert.ok(eqAvgRounds >= 6 && eqAvgRounds <= 10, `Equal duel avgRounds ${eqAvgRounds} out of [6, 10]`);
  assert.ok(critPct <= 6.5, `Normal luck crit rate ${critPct.toFixed(2)}% too high`);

  // 12b. 200 +60 war diff duels (70-80% win rate)
  oA.base.war = 140;
  oB.base.war = 80;
  let diff60Wins = 0;
  for (let i = 0; i < 200; i++) {
    const d = createDuel(g, { attackerId: oA.id, defenderId: oB.id, seed: 2000 + i });
    if (runDuelAuto(d).over.winner === 'a') diff60Wins++;
  }
  const diff60Pct = (diff60Wins / 200) * 100;
  assert.ok(diff60Pct >= 67 && diff60Pct <= 83, `+60 war duel winPct ${diff60Pct}% out of expected ~70-80%`);

  // 12c. 100 extreme diff duels (must stay < 100%)
  oA.base.war = 150;
  oB.base.war = 70;
  giveCityArtifactTo(g, oA, 'art_sky_piercer');
  let extWins = 0;
  for (let i = 0; i < 100; i++) {
    const d = createDuel(g, { attackerId: oA.id, defenderId: oB.id, seed: 3000 + i });
    if (runDuelAuto(d).over.winner === 'a') extWins++;
  }
  assert.ok(extWins >= 85 && extWins < 100, `Extreme duel wins ${extWins}/100 should be dominant yet <100%`);

  // 12d. Tactical 100-battle checks (equal 100v100 ~50%, top vs mid 65-75%, top vs scrub >=90% & <100%)
  resetOfficerPlain(g, oA, { war: 100, lead: 100, int: 90, cha: 90, luck: 90 });
  resetOfficerPlain(g, oB, { war: 100, lead: 100, int: 90, cha: 90, luck: 90 });
  oA.soldiers = 5000;
  oB.soldiers = 5000;
  oA.level = 10;
  oB.level = 10;
  const prevALevel = oA.level;
  const prevBLevel = oB.level;
  const prevABattleXp = oA.battleXp;
  const prevBBattleXp = oB.battleXp;
  let tacEqWins = 0;
  for (let i = 0; i < 100; i++) {
    const tac = createTacticalBattle(g, { attackerId: oA.id, defenderId: oB.id, seed: 8000 + i, formationA: 'wedge', formationD: 'wedge' });
    const sum = runTacticalAuto(tac);
    assert.ok(Number.isFinite(sum.a.soldiers) && sum.a.soldiers >= 0);
    assert.ok(Number.isFinite(sum.d.soldiers) && sum.d.soldiers >= 0);
    if (sum.winner === 'a') tacEqWins++;
  }
  assert.equal(oA.level, prevALevel);
  assert.equal(oB.level, prevBLevel);
  assert.equal(oA.battleXp, prevABattleXp);
  assert.equal(oB.battleXp, prevBBattleXp);
  assert.ok(tacEqWins >= 42 && tacEqWins <= 58, `Equal tactical wins ${tacEqWins}/100 out of [42, 58]`);

  resetOfficerPlain(g, oA, { war: 140, lead: 140, int: 110, cha: 100, luck: 90 });
  oA.level = 16;
  let tacMidWins = 0;
  for (let i = 0; i < 100; i++) {
    const tac = createTacticalBattle(g, { attackerId: oA.id, defenderId: oB.id, seed: 8100 + i, formationA: 'wedge', formationD: 'wedge' });
    if (runTacticalAuto(tac).winner === 'a') tacMidWins++;
  }
  assert.ok(tacMidWins >= 62 && tacMidWins <= 79, `Top vs mid tactical wins ${tacMidWins}/100 out of ~65-75%`);

  resetOfficerPlain(g, oB, { war: 60, lead: 60, int: 60, cha: 60, luck: 90 });
  oB.level = 2;
  let tacScrubWins = 0;
  for (let i = 0; i < 200; i++) {
    const tac = createTacticalBattle(g, { attackerId: oA.id, defenderId: oB.id, seed: 8200 + i, formationA: 'wedge', formationD: 'wedge' });
    if (runTacticalAuto(tac).winner === 'a') tacScrubWins++;
  }
  assert.ok(tacScrubWins >= 180 && tacScrubWins < 200, `Top vs scrub tactical wins ${tacScrubWins}/200 should be >=90% and <100%`);

  // 12e. High-luck (luck=150) duel crit rate remains strictly <= 8% (finite sample <= 10.5%)
  resetOfficerPlain(g, oA, { war: 100, lead: 100, int: 90, cha: 90, luck: 150 });
  resetOfficerPlain(g, oB, { war: 100, lead: 100, int: 90, cha: 90, luck: 60 });
  let hiHits = 0;
  let hiCrits = 0;
  for (let i = 0; i < 200; i++) {
    const d = createDuel(g, { attackerId: oA.id, defenderId: oB.id, seed: 4000 + i });
    runDuelAuto(d);
    for (const ev of d.events) {
      if (ev.type === 'duel_action' && ev.side === 'a' && ev.hit && ['feint', 'attack', 'desperate'].includes(ev.command)) {
        hiHits++;
        if (ev.crit) hiCrits++;
      }
    }
  }
  const hiCritPct = (hiCrits / Math.max(1, hiHits)) * 100;
  assert.ok(hiCritPct <= 10.5, `High-luck crit rate ${hiCritPct.toFixed(2)}% exceeded expected <=8% bound`);
});

// 13. Regression: Blocker-2 (no double wound roll on 26..60 HP + field continuity), Blocker-3 (noWarDeath XP), Minor-3 (0-troop draw -> def)
test('field integration prevents double wound rolls, suppresses kill_general XP under noWarDeath, and settles 0-troop draws safely', () => {
  const g = createRebootCampaign(DATA, { seed: 113 });
  const att = resetOfficerPlain(g, 'cao_cao', { lead: 135, war: 120, int: 130 });
  const def = resetOfficerPlain(g, 'xiahou_dun', { lead: 115, war: 125, int: 90 });
  const attBackup = resetOfficerPlain(g, 'xiahou_yuan', { lead: 115, war: 120, int: 90 });
  att.soldiers = 3000;
  attBackup.soldiers = 3000;
  def.soldiers = 3000;
  att.faction = 2;
  attBackup.faction = 2;
  def.faction = 1;
  def.isRuler = false;

  const defCity = g.cities.find((c) => c.faction === 1);
  const attCity = g.cities.find((c) => c.faction === 2);
  att.city = attCity.id;
  attBackup.city = attCity.id;
  def.city = defCity.id;

  const field = createFieldBattle(g, {
    cityId: defCity.id,
    fromCityId: attCity.id,
    attackerFaction: 2,
    defenderFaction: 1,
    attackerIds: [att.id, attBackup.id],
    defenderIds: [def.id],
    seed: 91,
  });

  // 13a. noWarDeath in executeSquadAttack emits kill: false, spared: 'captured', and 0 kill_general XP
  const tacNoDeath = createTacticalBattle(g, { attackerId: att.id, defenderId: def.id, field, noWarDeath: true, seed: 92 });
  const attSq = getLiveTacticalUnits(tacNoDeath, 'a').find((u) => u.kind !== 'gen');
  const defGen = getTacticalGeneral(tacNoDeath, 'd');
  defGen.hp = 1;
  tacNoDeath.side.d.hp = 1;
  attSq.x = defGen.x - 1;
  attSq.y = defGen.y;
  tacNoDeath.queue = [attSq.id];
  const warXpBefore = att.xp.war;
  const atkEv = stepTactical(tacNoDeath, { rng: fixedD100Rng(50, 0) });
  assert.equal(atkEv.kill, false);
  assert.equal(atkEv.spared, 'captured');
  assert.equal(att.xp.war, warXpBefore);
  assert.equal(tacNoDeath.side.a.pendingXpActions.includes('kill_general'), false);

  // 13b. 26..60 HP survivor defers light-wound roll to settleFieldBattle (exactly 1 roll, not 2)
  att.health = 'healthy';
  att.hp = 45;
  const tacSurvive = createTacticalBattle(g, { attackerId: att.id, defenderId: def.id, field, hpA: 45, noWarDeath: false, seed: 93 });
  tacSurvive.side.d.hp = 0;
  tacSurvive.side.d.fate = 'dead';
  getTacticalGeneral(tacSurvive, 'd').dead = true;
  tacSurvive.over = { winner: 'a', loser: 'd', reason: 'duel_kill' };
  const sTac = settleTacticalBattle(g, tacSurvive, { field });
  assert.equal(sTac.woundedReports.filter((r) => r.officerId === att.id).length, 0);
  assert.equal(att.health, 'healthy');
  const fSettled = settleFieldBattle(g, field, { rng: fixedD100Rng(99, 0) }); // roll 99 misses single wound check
  assert.equal(att.health, 'healthy');
  assert.equal(fSettled.woundedReports.filter((r) => r.officerId === att.id && r.outcome === 'light_wound').length, 0);

  // 13c. Simultaneous 0-troop round_limit draw leaves defender holding city
  const g3 = createRebootCampaign(DATA, { seed: 114 });
  const a3 = resetOfficerPlain(g3, 'cao_cao', { lead: 100, war: 100 });
  const d3 = resetOfficerPlain(g3, 'lv_bu', { lead: 100, war: 100 });
  a3.soldiers = 1000;
  d3.soldiers = 1000;
  a3.faction = 2;
  d3.faction = 1;
  const cDef = g3.cities.find((c) => c.faction === 1);
  const cAtt = g3.cities.find((c) => c.faction === 2);
  const f3 = createFieldBattle(g3, {
    cityId: cDef.id, fromCityId: cAtt.id, attackerFaction: 2, defenderFaction: 1,
    attackerIds: [a3.id], defenderIds: [d3.id], seed: 94,
  });
  const t3 = createTacticalBattle(g3, { attackerId: a3.id, defenderId: d3.id, field: f3, maxRounds: 18, seed: 95 });
  for (const u of t3.units) {
    if (u.kind !== 'gen') { u.soldiers = 0; u.hp = 0; u.dead = true; }
  }
  t3.round = 18;
  endTacticalRound(t3);
  assert.equal(t3.over.draw, true);
  settleTacticalBattle(g3, t3, { field: f3 });
  assert.equal(f3.over.winner, 'def');
});

// 14. Regression: archer LoS (wall/mountain block vs shooting over shallow/deep/castleWall & onto mountain) + xbow 6 + river terrain
test('archer LoS, xbow range 6, and river bridge vs river tile modifiers behave accurately', () => {
  const g = createRebootCampaign(DATA, { seed: 115 });
  const a = resetOfficerPlain(g, 'cao_cao', { lead: 100, war: 100, int: 110 });
  const d = resetOfficerPlain(g, 'sun_jian', { lead: 100, war: 100, int: 100 });
  a.soldiers = 3000;
  d.soldiers = 3000;
  d.army = 'mountain';

  const tac = createTacticalBattle(g, { attackerId: a.id, defenderId: d.id, terrain: 'river', seed: 96 });
  for (const u of tac.units) {
    if (u.kind !== 'gen') { u.dead = true; u.soldiers = 0; }
  }
  // Place attacker archer at (2,5), defender squad at (7,5) (distance 5 => needs xbow!)
  const aArc = { id: 'a_arc', side: 'a', kind: 'arc', idx: 1, officerId: a.id, x: 2, y: 5, hp: 300, soldiers: 300, maxSoldiers: 300, face: [1, 0], dead: false, out: false };
  const dSq = { id: 'd_sq', side: 'd', kind: 'inf', idx: 1, officerId: d.id, x: 7, y: 5, hp: 300, soldiers: 300, maxSoldiers: 300, face: [-1, 0], dead: false, out: false };
  tac.units.push(aArc, dSq);
  // Make tiles between (3,5)..(6,5) shallow/deep/castleWall (arrows fly over), and place target ON mountain!
  tac.map.grid[5][3] = 3; // shallow
  tac.map.grid[5][4] = 4; // deep
  tac.map.grid[5][5] = 5; // castleWall
  tac.map.grid[5][6] = 0; // passable
  tac.map.grid[5][7] = 2; // target standing on mountain

  // Range 4 cannot reach distance 5
  tac.queue = [aArc.id];
  const mv = stepTactical(tac, { rng: fixedD100Rng(50, 0) });
  assert.equal(mv.type, 'move'); // moved from x=2 to x=3 (distance 4 now)

  // Activate xbow (range 6), reset to (2,5), distance 5 shoots cleanly over shallow/deep/castleWall onto mountain target!
  aArc.x = 2;
  aArc.y = 5;
  assert.equal(useTactic(tac, 'a', 'xbow').ok, true);
  tac.queue = [aArc.id];
  const shot = stepTactical(tac, { rng: fixedD100Rng(50, 0) });
  assert.equal(shot.type, 'attack');
  assert.equal(shot.ranged, true);

  // Wall (1) or mountain (2) BETWEEN archer and target strictly blocks LoS
  tac.map.grid[5][5] = 1; // wall blocking mid-flight
  tac.queue = [aArc.id];
  const blocked = stepTactical(tac, { rng: fixedD100Rng(50, 0) });
  assert.notEqual(blocked.type, 'attack');

  // River dmgPct (-15% plain vs +10% water army; dry bridge tile 0 on river map exempt)
  aArc.x = 2;
  aArc.y = 5;
  tac.map.grid[5][2] = 4; // deep river under attacker
  const plainOnRiver = computeSquadAttackDamage(tac, aArc, dSq, { ranged: true }).expected;
  tac.map.grid[5][2] = 0; // bridge tile
  const plainOnBridge = computeSquadAttackDamage(tac, aArc, dSq, { ranged: true }).expected;
  assert.ok(plainOnBridge > plainOnRiver, `bridge dmg (${plainOnBridge}) should exceed plain-in-river (${plainOnRiver})`);
});

// 15. Regression: duel edge cases (surrender, loyalty-100 block, 3-turn taunt unlock, nextDuelActor idempotency, timeout, standalone defect)
test('duel handles surrender, loyalty-100 block, 3-turn taunt countdown, idempotent nextDuelActor, timeout, and standalone defect', () => {
  const g = createRebootCampaign(DATA, { seed: 116 });
  const a = resetOfficerPlain(g, 'cao_cao', { war: 110, lead: 120, int: 130, cha: 130, luck: 90 });
  const d = resetOfficerPlain(g, 'xiahou_dun', { war: 110, lead: 110, int: 90, cha: 90, luck: 90 });
  a.faction = 2;
  d.faction = 1;
  d.isRuler = false;
  d.loyalty = 100;
  d.officeRank = 3;
  d.soldiers = 6000;
  const attCity = g.cities.find((c) => c.faction === 2);
  const defCity = g.cities.find((c) => c.faction === 1);
  a.city = attCity.id;
  d.city = defCity.id;

  const duel = createDuel(g, { attackerId: a.id, defenderId: d.id, seed: 501 });
  assert.equal(canUseDuelCommand(duel, 'd', 'surrender').code, 'loyal_cannot_surrender');

  // nextDuelActor idempotency
  const actor1 = nextDuelActor(duel);
  const actor2 = nextDuelActor(duel);
  assert.equal(actor1, actor2);

  // 3-turn taunt countdown & re-unlock
  executeDuelCommand(duel, 'a', 'taunt', { rng: fixedD100Rng(1, 0) });
  assert.equal(duel.side.d.curse, 3);
  assert.equal(canUseDuelCommand(duel, 'd', 'taunt').code, 'cursed_cannot_scheme');
  for (let i = 0; i < 3; i++) executeDuelCommand(duel, 'd', 'feint', { rng: fixedD100Rng(50, 0) });
  assert.equal(duel.side.d.curse, 0);
  assert.equal(canUseDuelCommand(duel, 'd', 'taunt').ok, true);

  // Surrender for <100 loyalty non-ruler
  d.loyalty = 50;
  assert.equal(canUseDuelCommand(duel, 'd', 'surrender').ok, true);
  const surRes = executeDuelCommand(duel, 'd', 'surrender');
  assert.equal(surRes.ok, true);
  assert.equal(duel.over.reason, 'surrender');

  // MAX_DUEL_ACTIONS timeout
  const dTimeout = createDuel(g, { attackerId: a.id, defenderId: d.id, seed: 502 });
  dTimeout.actionCount = MAX_DUEL_ACTIONS;
  dTimeout.side.d.hp = 60;
  const execBlocked = executeDuelCommand(dTimeout, 'a', 'attack');
  assert.equal(execBlocked.ok, false);
  assert.equal(dTimeout.over.reason, 'timeout');
  assert.equal(dTimeout.over.winner, 'a');

  // Standalone persuade_defect updates city & reconciles officeRank=0 troop overflow
  const dDef = createDuel(g, { attackerId: a.id, defenderId: d.id, seed: 503 });
  executeDuelCommand(dDef, 'a', 'persuade', { rng: fixedD100Rng(1, 0) });
  assert.equal(dDef.over.reason, 'persuade_defect');
  settleDuel(g, dDef);
  assert.equal(d.faction, a.faction);
  assert.equal(d.city, a.city);
  assert.equal(d.officeRank, 0);
  assert.ok(d.soldiers <= 5000, `Rank 0 overflow should be reconciled (got ${d.soldiers})`);
});

// 16. Regression: tactical edge controls (setInitialFormation lock, castle_formation_locked, taunt siege block, exclusive tactics, explicitAllies & dead field bonds)
test('tactical edge controls enforce formation locks, siege taunt block, exclusive tactics, and bond filtering', () => {
  const g = createRebootCampaign(DATA, { seed: 117 });
  const a = resetOfficerPlain(g, 'liu_bei', { lead: 120, war: 100, int: 115, cha: 130 });
  const d = resetOfficerPlain(g, 'cao_cao', { lead: 125, war: 110, int: 130, cha: 130 });
  const guan = resetOfficerPlain(g, 'guan_yu', { lead: 130, war: 140, int: 110 });
  a.soldiers = 3000;
  d.soldiers = 3000;
  guan.soldiers = 3000;
  a.level = 15;
  d.level = 15;

  const tacSiege = createTacticalBattle(g, { attackerId: a.id, defenderId: d.id, terrain: 'castle', isCastle: true, seed: 601 });
  assert.equal(setInitialFormation(tacSiege, 'd', 'wedge').code, 'castle_formation_locked');
  assert.equal(switchFormation(tacSiege, 'd', 'wedge').code, 'castle_formation_locked');
  assert.equal(previewTactic(tacSiege, 'a', 'taunt').code, 'taunt_blocked_in_siege');

  // setInitialFormation blocked after useTactic in round 1
  assert.equal(useTactic(tacSiege, 'a', 'hold_line').ok, true);
  assert.equal(tacSiege.side.a.fx.hold_line, 2);
  assert.equal(setInitialFormation(tacSiege, 'a', 'fish_scale').code, 'battle_already_started');

  // Open-field taunt starts embedded duel; charge/volley/break_formation work; explicitAllies rejects 'rival'
  const tacOpen = createTacticalBattle(g, {
    attackerId: a.id, defenderId: d.id, seed: 602,
    offFieldAlliesA: [{ officerId: guan.id, type: 'rival', distance: 1 }],
  });
  assert.equal(tacOpen.side.a.bondAllies.length, 0);
  tacOpen.side.a.tp = 30;
  assert.equal(useTactic(tacOpen, 'a', 'charge').ok, true);
  assert.equal(useTactic(tacOpen, 'a', 'volley').ok, true);
  assert.equal(useTactic(tacOpen, 'a', 'break_formation', { rng: fixedD100Rng(1, 0) }).hit, true);
  assert.equal(tacOpen.side.d.fx.broken, 3);
  const tauntRes = useTactic(tacOpen, 'a', 'taunt', { rng: fixedD100Rng(1, 0) });
  assert.equal(tauntRes.hit, true);
  assert.ok(tacOpen.duel != null);

  // Dead/gone ally on field gives 0 bond aura
  const field = createFieldBattle(g, {
    cityId: g.cities[0].id, attackerFaction: a.faction, defenderFaction: d.faction,
    attackerIds: [a.id, guan.id], defenderIds: [d.id], seed: 603,
  });
  const fA = field.units.find((u) => u.officerId === a.id);
  const fG = field.units.find((u) => u.officerId === guan.id);
  fA.x = 5; fA.y = 5;
  fG.x = 5; fG.y = 6;
  fG.gone = true; // dead/retreated on field
  const tacDeadAlly = createTacticalBattle(g, { attackerId: a.id, defenderId: d.id, field, seed: 604 });
  assert.equal(tacDeadAlly.side.a.bondAllies.length, 0);
});

test('Batch 1 regression: pass gate strength, formation RPS coords, tactical artifacts, passiveSiegePenalty, duel taunt and crit cap', () => {
  const g = createRebootCampaign(DATA, { seed: 2118 });
  const a = resetOfficerPlain(g, 'yan_liang', { war: 100, lead: 100, int: 90, cha: 90, luck: 90 });
  const d = resetOfficerPlain(g, 'wen_chou', { war: 100, lead: 100, int: 90, cha: 90, luck: 90 });
  a.faction = 1; d.faction = 0;
  a.soldiers = 5000; d.soldiers = 5000;
  a.level = 10; d.level = 10;

  // 1. Pass gate defender sustains fewer casualties than Regular Castle at parity 5k vs 5k.
  let passLossSum = 0;
  let regLossSum = 0;
  for (let i = 0; i < 20; i++) {
    a.soldiers = 5000; d.soldiers = 5000;
    const tacReg = createTacticalBattle(g, { attackerId: a.id, defenderId: d.id, terrain: 'castle', isCastle: true, isPass: false, cityDefense: 440, seed: 7100 + i });
    const sReg = runTacticalAuto(tacReg);
    regLossSum += (5000 - sReg.d.soldiers) / 5000;

    a.soldiers = 5000; d.soldiers = 5000;
    const tacPass = createTacticalBattle(g, { attackerId: a.id, defenderId: d.id, terrain: 'castle', isCastle: true, isPass: true, cityDefense: 700, seed: 7100 + i });
    const sPass = runTacticalAuto(tacPass);
    passLossSum += (5000 - sPass.d.soldiers) / 5000;
  }
  assert.ok(passLossSum <= regLossSum, `Pass gate loss ${passLossSum.toFixed(2)} must not exceed Regular Castle loss ${regLossSum.toFixed(2)}`);

  // 2. Formation RPS matrix sanity (wedge > wild_geese > fish_scale > wedge, N=40 locked switch).
  const playPair = (fA, fD, n = 40) => {
    let w = 0;
    for (let i = 0; i < n; i++) {
      a.soldiers = 5000; d.soldiers = 5000;
      const t = createTacticalBattle(g, { attackerId: a.id, defenderId: d.id, formationA: fA, formationD: fD, seed: 7200 + i });
      t.side.a.formationSwitchesUsed = 1;
      t.side.d.formationSwitchesUsed = 1;
      if (runTacticalAuto(t).winner === 'a') w++;
    }
    return w;
  };
  assert.ok(playPair('wedge', 'wild_geese') > 20, 'wedge should beat wild_geese');
  assert.ok(playPair('wild_geese', 'fish_scale') > 20, 'wild_geese should beat fish_scale');
  assert.ok(playPair('fish_scale', 'wedge') > 20, 'fish_scale should beat wedge');

  // 3. Tactical artifact hooks: war elephant shockPct (melee only), dunjia/taiping fire arrows, yitian side aura, mozi city aura, passiveSiegePenalty.
  const ally = resetOfficerPlain(g, g.officers.find((o) => o.faction === 1 && o.id !== a.id && !o.isRuler), { war: 90, lead: 90, int: 90, cha: 90 });
  const cityMate = resetOfficerPlain(g, g.officers.find((o) => o.faction === 0 && o.id !== d.id && !o.isRuler), { war: 85, lead: 85, int: 85, cha: 85 });
  const attCity = g.cities.find((c) => c.faction === 1)?.id ?? g.cities[0].id;
  const defCity = byKey(g.cities, 'hu_lao_guan');
  defCity.faction = 0;
  a.city = attCity; ally.city = attCity; a.soldiers = Math.min(3000, troopCap(g, a)); ally.soldiers = Math.min(3000, troopCap(g, ally));
  d.city = defCity.id; cityMate.city = defCity.id; d.soldiers = Math.min(3000, troopCap(g, d)); cityMate.soldiers = Math.min(3000, troopCap(g, cityMate));

  const baseField = createFieldBattle(g, {
    cityId: defCity.id, fromCityId: attCity, attackerFaction: 1, defenderFaction: 0,
    attackerIds: [a.id, ally.id], defenderIds: [d.id], seed: 7301,
  });
  const tacBase = createTacticalBattle(g, { attackerId: a.id, defenderId: d.id, terrain: 'castle', isCastle: true, cityDefense: 500, field: baseField, seed: 7302 });
  const aInfBase = getLiveTacticalUnits(tacBase, 'a').find((u) => u.kind === 'inf');
  const aArcBase = getLiveTacticalUnits(tacBase, 'a').find((u) => u.kind === 'arc');
  const dArcBase = getLiveTacticalUnits(tacBase, 'd').find((u) => u.kind === 'arc');
  const baseMelee = computeSquadAttackDamage(tacBase, aInfBase, dArcBase, { ranged: false }).expected;
  const baseFireArrow = computeSquadAttackDamage(tacBase, aArcBase, dArcBase, { ranged: true, fire: true }).expected;

  // Give ally yitian_sword, a war_elephant + dunjia_tianshu, cityMate mozi.
  giveCityArtifactTo(g, ally, 'art_yitian_sword');
  giveCityArtifactTo(g, a, 'art_war_elephant');
  giveCityArtifactTo(g, a, 'art_dunjia_tianshu');
  const tacArt = createTacticalBattle(g, { attackerId: a.id, defenderId: d.id, terrain: 'castle', isCastle: true, cityDefense: 500, field: baseField, seed: 7302 });
  const aInfArt = getLiveTacticalUnits(tacArt, 'a').find((u) => u.kind === 'inf');
  const aArcArt = getLiveTacticalUnits(tacArt, 'a').find((u) => u.kind === 'arc');
  const dArcArt = getLiveTacticalUnits(tacArt, 'd').find((u) => u.kind === 'arc');
  assert.ok(computeSquadAttackDamage(tacArt, aInfArt, dArcArt, { ranged: false }).expected > baseMelee, 'yitian + war_elephant boost melee damage');
  assert.ok(computeSquadAttackDamage(tacArt, aArcArt, dArcArt, { ranged: true, fire: true }).expected > baseFireArrow, 'dunjia_tianshu + yitian boost fire arrow damage');

  // mozi city aura reduces damage taken by city defender even though cityMate is not in the tactical skirmish.
  const preMoziDmg = computeSquadAttackDamage(tacArt, aInfArt, dArcArt, { ranged: false }).expected;
  giveCityArtifactTo(g, cityMate, 'art_mozi');
  const tacMozi = createTacticalBattle(g, { attackerId: a.id, defenderId: d.id, terrain: 'castle', isCastle: true, cityDefense: 500, field: baseField, seed: 7302 });
  assert.equal(tacMozi.citySiegeDefPct > 0, true);
  assert.ok(computeSquadAttackDamage(tacMozi, getLiveTacticalUnits(tacMozi, 'a').find((u) => u.kind === 'inf'), getLiveTacticalUnits(tacMozi, 'd').find((u) => u.kind === 'arc'), { ranged: false }).expected < preMoziDmg);

  // heavy_wound passiveSiegePenalty (+30%) increases incoming damage for defending units.
  const healthyTake = computeSquadAttackDamage(tacBase, aInfBase, dArcBase, { ranged: false }).expected;
  d.health = 'heavy_wound';
  const woundTake = computeSquadAttackDamage(tacBase, aInfBase, dArcBase, { ranged: false }).expected;
  assert.ok(woundTake > healthyTake, 'passiveSiegePenalty increases incoming damage on wounded defenders');

  // 4. Duel: taunt curse strictly lowers expected DPR despite +20% dmg, weapon matchup shifts hit +-3pp, critRate <= 8.
  d.health = 'healthy';
  resetOfficerPlain(g, a, { war: 100, lead: 100, luck: 150 });
  resetOfficerPlain(g, d, { war: 100, lead: 100, luck: 90 });
  const duel = createDuel(g, { attackerId: a.id, defenderId: d.id, seed: 7305 });
  duel.side.a.weaponClass = 'sword';
  duel.side.d.weaponClass = 'sword';
  const pNorm = previewDuelCommand(duel, 'a', 'attack');
  assert.ok(pNorm.critRate <= 8, `critRate capped at <= 8 (got ${pNorm.critRate})`);
  duel.side.a.curse = 3;
  const pCurse = previewDuelCommand(duel, 'a', 'attack');
  const edprNorm = (pNorm.p / 100) * pNorm.damage.expected;
  const edprCurse = (pCurse.p / 100) * pCurse.damage.expected;
  assert.ok(edprCurse < edprNorm, `taunt curse must net-debuff eDPR (healthy=${edprNorm.toFixed(2)}, cursed=${edprCurse.toFixed(2)})`);
  duel.side.a.curse = 0;
  duel.side.d.weaponClass = 'blade'; // sword > blade (+3pp hit)
  assert.equal(previewDuelCommand(duel, 'a', 'attack').p - pNorm.p, 3);
});

test('Batch 2 regression: duel feint focus, tactical split atk/def & morale defMult, command-span Option A, siege defense gradient + BFS, gen HP & blast scaling', () => {
  const g = createRebootCampaign(DATA, { seed: 2401 });
  const a = resetOfficerPlain(g, 'yan_liang', { war: 100, lead: 100, int: 90, cha: 90, luck: 90 });
  const d = resetOfficerPlain(g, 'wen_chou', { war: 100, lead: 100, int: 90, cha: 90, luck: 90 });

  // 1. Duel feint focus: grantsFocus, +10pp hit on attack/desperate, persists across snapshot, consumed on execution.
  const duel = createDuel(g, { attackerId: a.id, defenderId: d.id, seed: 7401 });
  duel.side.a.weaponClass = 'sword';
  duel.side.d.weaponClass = 'sword';
  const pFeint = previewDuelCommand(duel, 'a', 'feint');
  const pAtkBefore = previewDuelCommand(duel, 'a', 'attack');
  const pDespBefore = previewDuelCommand(duel, 'a', 'desperate');
  assert.equal(pFeint.grantsFocus, true);
  assert.equal(pAtkBefore.focused, false);

  const fRes = executeDuelCommand(duel, 'a', 'feint', { rng: { next: () => 0.05, int: () => 0, d100: () => 5 } });
  assert.equal(fRes.ok, true);
  assert.equal(fRes.hit, true);
  assert.equal(duel.side.a.focus, 1);

  const restored = restoreDuel(snapshotDuel(duel), g);
  assert.equal(restored.side.a.focus, 1, 'focus persists across snapshotDuel/restoreDuel');
  const pAtkFocused = previewDuelCommand(restored, 'a', 'attack');
  const pDespFocused = previewDuelCommand(restored, 'a', 'desperate');
  assert.equal(pAtkFocused.focused, true);
  assert.equal(pAtkFocused.focusBonus, 10);
  assert.equal(pAtkFocused.p - pAtkBefore.p, 10);
  assert.equal(pDespFocused.p - pDespBefore.p, 10);

  executeDuelCommand(restored, 'a', 'attack', { rng: { next: () => 0.2, int: () => 0, d100: () => 20 } });
  assert.equal(restored.side.a.focus, 0, 'attack consumes focus');

  // High-WAR dominance (148 vs 50) clearly wins >=80% across 60 duels.
  resetOfficerPlain(g, a, { war: 148, lead: 148, int: 90, cha: 90, luck: 90 });
  resetOfficerPlain(g, d, { war: 50, lead: 50, int: 80, cha: 80, luck: 90 });
  let domWins = 0;
  for (let i = 0; i < 60; i++) {
    const dd = createDuel(g, { attackerId: a.id, defenderId: d.id, seed: 7420 + i });
    if (runDuelAuto(dd).over.winner === 'a') domWins++;
  }
  assert.ok(domWins >= 48, `148 vs 50 duel dominance should be >=80% (got ${domWins}/60)`);

  // 2. Tactical split atkRating/defRating: high-lead defender takes less melee damage than high-war defender with same stat sum.
  resetOfficerPlain(g, a, { war: 100, lead: 100, int: 90, cha: 90, luck: 90 });
  resetOfficerPlain(g, d, { war: 60, lead: 140, int: 90, cha: 90, luck: 90 });
  a.soldiers = 5000; d.soldiers = 5000; a.level = 10; d.level = 10;
  const tacHighLead = createTacticalBattle(g, { attackerId: a.id, defenderId: d.id, formationA: 'wedge', formationD: 'wedge', seed: 7450 });
  tacHighLead.side.a.morale = 70; tacHighLead.side.d.morale = 70;
  const dmgVsHighLead = computeSquadAttackDamage(
    tacHighLead,
    getLiveTacticalUnits(tacHighLead, 'a').find((u) => u.kind === 'inf'),
    getLiveTacticalUnits(tacHighLead, 'd').find((u) => u.kind === 'inf'),
  ).expected;

  resetOfficerPlain(g, d, { war: 140, lead: 60, int: 90, cha: 90, luck: 90 });
  const tacLowLead = createTacticalBattle(g, { attackerId: a.id, defenderId: d.id, formationA: 'wedge', formationD: 'wedge', seed: 7450 });
  tacLowLead.side.a.morale = 70; tacLowLead.side.d.morale = 70;
  const dmgVsLowLead = computeSquadAttackDamage(
    tacLowLead,
    getLiveTacticalUnits(tacLowLead, 'a').find((u) => u.kind === 'inf'),
    getLiveTacticalUnits(tacLowLead, 'd').find((u) => u.kind === 'inf'),
  ).expected;
  assert.ok(dmgVsHighLead < dmgVsLowLead, `high-lead defender (${dmgVsHighLead}) should take less melee damage than low-lead (${dmgVsLowLead})`);

  // 3. Morale defense toughness: morale=90 takes less incoming damage than morale=30 and morale=15.
  tacHighLead.side.d.morale = 90;
  const dmgMor90 = computeSquadAttackDamage(tacHighLead, getLiveTacticalUnits(tacHighLead, 'a').find((u) => u.kind === 'inf'), getLiveTacticalUnits(tacHighLead, 'd').find((u) => u.kind === 'inf')).expected;
  tacHighLead.side.d.morale = 30;
  const dmgMor30 = computeSquadAttackDamage(tacHighLead, getLiveTacticalUnits(tacHighLead, 'a').find((u) => u.kind === 'inf'), getLiveTacticalUnits(tacHighLead, 'd').find((u) => u.kind === 'inf')).expected;
  tacHighLead.side.d.morale = 15;
  const dmgMor15 = computeSquadAttackDamage(tacHighLead, getLiveTacticalUnits(tacHighLead, 'a').find((u) => u.kind === 'inf'), getLiveTacticalUnits(tacHighLead, 'd').find((u) => u.kind === 'inf')).expected;
  assert.ok(dmgMor90 < dmgMor30 && dmgMor30 < dmgMor15, `morale defMult monotonicity: 90(${dmgMor90}) < 30(${dmgMor30}) < 15(${dmgMor15})`);

  // 4. Option A elite 5k (140 Lv16) vs scrub 10k (80 Lv6): elite wins meaningfully and inflicts heavy enemy losses.
  resetOfficerPlain(g, a, { war: 140, lead: 140, int: 110, cha: 100, luck: 90 });
  resetOfficerPlain(g, d, { war: 80, lead: 80, int: 70, cha: 70, luck: 90 });
  a.level = 16; d.level = 6; a.soldiers = 5000; d.soldiers = 10000;
  let eliteWins = 0;
  let enemyLossSum = 0;
  for (let i = 0; i < 50; i++) {
    const s = runTacticalAuto(createTacticalBattle(g, { attackerId: a.id, defenderId: d.id, formationA: 'wedge', formationD: 'wedge', seed: 7500 + i * 19 }));
    if (s.winner === 'a') eliteWins++;
    enemyLossSum += (10000 - s.d.soldiers) / 10000;
  }
  const avgEnemyLossPct = (enemyLossSum / 50) * 100;
  assert.ok(eliteWins >= 10 && eliteWins <= 38, `Elite 5k vs Scrub 10k win count ${eliteWins}/50 should be competitive (~20-76%)`);
  assert.ok(avgEnemyLossPct >= 52, `Elite 5k should inflict >=52% enemy losses on Scrub 10k (got ${avgEnemyLossPct.toFixed(1)}%)`);

  // 5. Siege city.defense gradient (def=0 vs def=999) + BFS gate pathing (10k vs 5k Regular Castle).
  resetOfficerPlain(g, a, { war: 100, lead: 100, int: 90, cha: 90, luck: 90 });
  resetOfficerPlain(g, d, { war: 100, lead: 100, int: 90, cha: 90, luck: 90 });
  a.level = 10; d.level = 10; a.soldiers = 10000; d.soldiers = 5000;
  let defLoss0 = 0;
  let defLoss999 = 0;
  for (let i = 0; i < 20; i++) {
    const s0 = runTacticalAuto(createTacticalBattle(g, { attackerId: a.id, defenderId: d.id, terrain: 'castle', isCastle: true, cityDefense: 0, formationA: 'wedge', formationD: 'castle_defense', seed: 7600 + i }));
    const s9 = runTacticalAuto(createTacticalBattle(g, { attackerId: a.id, defenderId: d.id, terrain: 'castle', isCastle: true, cityDefense: 999, formationA: 'wedge', formationD: 'castle_defense', seed: 7600 + i }));
    defLoss0 += (5000 - s0.d.soldiers) / 5000;
    defLoss999 += (5000 - s9.d.soldiers) / 5000;
  }
  const diffPp = ((defLoss0 - defLoss999) / 20) * 100;
  assert.ok(diffPp >= 8, `city.defense 0 vs 999 should create >=8pp defender loss spread (got ${diffPp.toFixed(1)}pp)`);

  // 6. General HP damage scales with attacking squad size (1500-man > 100-man) and blast caps at 55% on 100-man squads.
  a.soldiers = 15000; d.soldiers = 1000;
  const tacScale = createTacticalBattle(g, { attackerId: a.id, defenderId: d.id, formationA: 'wedge', formationD: 'wedge', seed: 7700 });
  const bigSq = getLiveTacticalUnits(tacScale, 'a').find((u) => u.kind === 'inf');
  const smallSq = getLiveTacticalUnits(tacScale, 'd').find((u) => u.kind === 'inf');
  const genD = getTacticalGeneral(tacScale, 'd');
  const genA = getTacticalGeneral(tacScale, 'a');
  const hpFromBig = computeSquadAttackDamage(tacScale, bigSq, genD).expected;
  const hpFromSmall = computeSquadAttackDamage(tacScale, smallSq, genA).expected;
  assert.ok(hpFromBig > hpFromSmall, `1500-man squad (${hpFromBig}) deals more general HP dmg than 100-man squad (${hpFromSmall})`);

  // Place small 100-man squad directly in front of attacker general and cast blast.
  smallSq.x = genA.x + 2;
  smallSq.y = genA.y;
  smallSq.soldiers = 100;
  smallSq.maxSoldiers = 100;
  tacScale.side.a.tp = 20;
  const blastRes = useTactic(tacScale, 'a', 'blast', { rng: { next: () => 0.1, int: () => 0, d100: () => 10 } });
  assert.equal(blastRes.ok, true);
  const sqHit = (blastRes.event?.hits ?? []).find((h) => h.unitId === smallSq.id);
  assert.ok(sqHit && sqHit.dmg <= 55, `blast on 100-man squad capped <=55 (got ${sqHit?.dmg})`);
});

test('Batch 4 regression: tactical strategy_counter XP on resisted tactic and art_twin_swords bondAssistPct boost', () => {
  const g = createRebootCampaign(DATA, { seed: 7801 });
  const a = resetOfficerPlain(g, 'liu_bei', { lead: 100, war: 100, int: 90, cha: 135 });
  const d = resetOfficerPlain(g, 'cao_cao', { lead: 110, war: 100, int: 130, cha: 130 });
  const guan = resetOfficerPlain(g, 'guan_yu', { lead: 115, war: 140, int: 115 });
  a.soldiers = 4000;
  d.soldiers = 4000;
  a.level = 10;
  d.level = 10;

  // 1. Contested tactical miss queues strategy_counter for defender.
  const tacMiss = createTacticalBattle(g, { attackerId: a.id, defenderId: d.id, seed: 7802 });
  tacMiss.side.a.tp = 20;
  const bindMiss = useTactic(tacMiss, 'a', 'bind', { rng: fixedD100Rng(99, 0.99) });
  assert.equal(bindMiss.ok, true);
  assert.equal(bindMiss.hit, false);
  assert.ok(
    tacMiss.side.d.pendingXpActions.includes('strategy_counter'),
    'resisted contested tactic queues strategy_counter XP for defender',
  );

  // 2. art_twin_swords (bondAssistPct: 5) enhances tactical bondAura and bond_support attack damage.
  const allySpec = [{ officerId: guan.id, type: 'sworn', distance: 1 }];
  const tacPlain = createTacticalBattle(g, {
    attackerId: a.id, defenderId: d.id, offFieldAlliesA: allySpec, seed: 7803,
  });
  tacPlain.side.a.fx.bond_support = 2;
  const sqAPlain = getLiveTacticalUnits(tacPlain, 'a').find((u) => u.kind === 'inf');
  const sqDPlain = getLiveTacticalUnits(tacPlain, 'd').find((u) => u.kind === 'inf');
  const plainExpected = computeSquadAttackDamage(tacPlain, sqAPlain, sqDPlain).expected;

  const twinRec = Object.values(g.artifacts).find((r) => r.key === 'art_twin_swords');
  assert.ok(twinRec);
  twinRec.holderType = 'officer';
  twinRec.holderId = a.id;
  twinRec.discovered = true;
  a.artifacts.weapon = twinRec.id;
  const tacTwin = createTacticalBattle(g, {
    attackerId: a.id, defenderId: d.id, offFieldAlliesA: allySpec, seed: 7803,
  });
  assert.ok(
    tacTwin.side.a.bondAura.defBonusPct > tacPlain.side.a.bondAura.defBonusPct,
    `art_twin_swords boosts bondAura defBonusPct (${tacTwin.side.a.bondAura.defBonusPct} > ${tacPlain.side.a.bondAura.defBonusPct})`,
  );
  assert.ok(
    tacTwin.side.a.bondAura.moraleBonus > tacPlain.side.a.bondAura.moraleBonus,
    `art_twin_swords boosts bondAura moraleBonus (${tacTwin.side.a.bondAura.moraleBonus} > ${tacPlain.side.a.bondAura.moraleBonus})`,
  );
  tacTwin.side.a.fx.bond_support = 2;
  const sqATwin = getLiveTacticalUnits(tacTwin, 'a').find((u) => u.kind === 'inf');
  const sqDTwin = getLiveTacticalUnits(tacTwin, 'd').find((u) => u.kind === 'inf');
  const twinExpected = computeSquadAttackDamage(tacTwin, sqATwin, sqDTwin).expected;
  assert.ok(
    twinExpected > plainExpected,
    `art_twin_swords boosts bond_support squad attack damage (${twinExpected} > ${plainExpected})`,
  );
});

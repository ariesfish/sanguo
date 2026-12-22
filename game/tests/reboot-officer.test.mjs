import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ARTIFACT_SLOTS,
  BATTLE_ACTIONS,
  CLINIC_COST,
  DOMESTIC_COMMANDS,
  GROWTH_BUDGETS,
  HEALTH_STATES,
  LOYALTY_BASE,
  LOYALTY_MAX,
  LOYALTY_MIN,
  MAX_HP,
  MAX_LEVEL,
  MONTHLY_DOMESTIC_XP_CAP,
  PER_BATTLE_XP_CAP,
  REMOVED_COMMANDS,
  REWARD_DIMINISHING_MULTIPLIERS,
  STAT_KEYS,
  STAT_META,
  STAT_META_BY_KEY,
  XP_TRACKS,
  addBaseStat,
  applyBattleWound,
  awardBattleAction,
  awardDomesticAction,
  canBeCaptured,
  canDeploy,
  collectEquipmentBonuses,
  computeCompositeLevel,
  computeLoyaltyCap,
  createOfficerState,
  effStat,
  gainBehaviorXp,
  getBaseStat,
  healthCombatModifiers,
  levelXpThreshold,
  mapLegacyStat,
  meritBonusOf,
  monthlyIllnessChance,
  qualCapOf,
  relationBonusWithRuler,
  resetBattleCounters,
  resetMonthlyCounters,
  rewardOfficer,
  setBaseStat,
  tickMonthlyHealth,
  treatAtClinic,
  xpStepCost,
  MERIT_MAX,
  addMerit,
} from '../src/core/reboot/officer.js';
import { EFF_STAT_MAX, QUAL_CAPS, createRng } from '../src/core/reboot/ruleset.js';
import { loadRebootData } from '../tools/check_reboot_data.mjs';

test('data-driven stat metadata, constants, and removal of study command', () => {
  assert.deepEqual(STAT_KEYS, ['war', 'lead', 'int', 'pol', 'cha', 'luck']);
  assert.deepEqual(XP_TRACKS, ['lead', 'pol', 'cha', 'int', 'war']);
  assert.equal(XP_TRACKS.includes('luck'), false);
  assert.deepEqual(ARTIFACT_SLOTS, ['weapon', 'armor', 'mount', 'book', 'relic']);
  assert.deepEqual(GROWTH_BUDGETS, { lead: 32, pol: 30, cha: 14, int: 8, war: 6, luck: 0 });
  assert.equal(MAX_HP, 100);
  assert.equal(MAX_LEVEL, 30);
  assert.equal(CLINIC_COST, 50);
  assert.deepEqual(HEALTH_STATES, ['healthy', 'light_wound', 'minor_ill', 'heavy_wound', 'severe_ill']);
  assert.ok(MONTHLY_DOMESTIC_XP_CAP > 0 && PER_BATTLE_XP_CAP > 0);
  assert.deepEqual(REWARD_DIMINISHING_MULTIPLIERS, [1.0, 0.5, 0.25]);
  assert.equal(LOYALTY_BASE, 60);
  assert.equal(LOYALTY_MIN, 40);
  assert.equal(LOYALTY_MAX, 100);

  // STAT_META covers all 6 stats with 150 baseMax / 250 effMax and i18n keys
  assert.equal(STAT_META.length, 6);
  for (const meta of STAT_META) {
    assert.equal(STAT_META_BY_KEY[meta.key], meta);
    assert.equal(meta.baseMax, 150);
    assert.equal(meta.effMax, 250);
    assert.equal(meta.growthBudget, GROWTH_BUDGETS[meta.key]);
    assert.equal(meta.xpGrowable, meta.key !== 'luck');
    assert.match(meta.labelKey, /^reboot_officer\.stat_/);
    assert.match(meta.abbrKey, /^reboot_officer\.stat_.*_abbr$/);
  }

  // Study command strictly removed
  assert.equal(REMOVED_COMMANDS.includes('study'), true);
  assert.equal(DOMESTIC_COMMANDS.includes('study'), false);
  assert.equal(BATTLE_ACTIONS.includes('study'), false);
  const o = createOfficerState({ id: 1, base: { int: 80 }, qual: { int: 'S' } });
  const studyRes = awardDomesticAction(o, 'study');
  assert.equal(studyRes.ok, false);
  assert.equal(studyRes.gainedXp, 0);
  assert.equal(studyRes.statDelta, 0);
  assert.equal(studyRes.cappedReason, 'removed_command');
  assert.equal(o.base.int, 80);
});

test('mapLegacyStat matches exact SPEC-officer.md examples and clamps 0..150', () => {
  // war / int: round(old * 1.35 + 10)
  assert.equal(mapLegacyStat('war', 99), 144);
  assert.equal(mapLegacyStat('war', 90), 132);
  assert.equal(mapLegacyStat('war', 80), 118);
  assert.equal(mapLegacyStat('war', 60), 91);
  assert.equal(mapLegacyStat('war', 20), 37);
  assert.equal(mapLegacyStat('int', 99), 144);
  assert.equal(mapLegacyStat('int', 80), 118);
  assert.equal(mapLegacyStat('int', 20), 37);

  // cha: round(old * 1.28 + 12)
  assert.equal(mapLegacyStat('cha', 99), 139);
  assert.equal(mapLegacyStat('cha', 90), 127);
  assert.equal(mapLegacyStat('cha', 60), 89);

  // Clamping & error on non-legacy stats
  assert.equal(mapLegacyStat('war', 120), 150);
  assert.equal(mapLegacyStat('war', -50), 0);
  assert.equal(mapLegacyStat('cha', 200), 150);
  assert.throws(() => mapLegacyStat('lead', 80), RangeError);
  assert.throws(() => mapLegacyStat('luck', 80), RangeError);
});

test('createOfficerState enforces uniform 100 HP and base stat clamping 0..qualCap', () => {
  const o = createOfficerState(
    {
      id: 42,
      key: 'test_general',
      hp: 65,
      maxHp: 120,
      initOfficeRank: 3,
      base: { war: 180, lead: 140, int: 130, pol: 120, cha: 110, luck: -10 },
      qual: { war: 'S', lead: 'A', int: 'B', pol: 'C', cha: 'D', luck: 'D' },
    },
    { loyalty: 82 },
  );

  assert.equal(o.hp, 100);
  assert.equal(o.maxHp, 100);
  assert.equal(o.health, 'healthy');
  assert.equal(o.illMonths, 0);
  assert.equal(o.consecutiveBattleMonths, 0);
  assert.equal(o.officeRank, 3);
  assert.equal(o.loyalty, 82);
  assert.equal(o.level, 1);
  assert.deepEqual(o.base, { war: 150, lead: 135, int: 120, pol: 105, cha: 90, luck: 0 });
  assert.equal(qualCapOf(o, 'war'), QUAL_CAPS.S);
  assert.equal(qualCapOf(o, 'lead'), QUAL_CAPS.A);
  assert.equal(qualCapOf(o, 'int'), QUAL_CAPS.B);
  assert.equal(qualCapOf(o, 'pol'), QUAL_CAPS.C);
  assert.equal(qualCapOf(o, 'cha'), QUAL_CAPS.D);

  // setBaseStat & addBaseStat strictly enforce 0..qualCap
  assert.equal(setBaseStat(o, 'cha', 130), 90);
  assert.equal(getBaseStat(o, 'cha'), 90);
  assert.equal(addBaseStat(o, 'pol', 50), 105);
  assert.equal(addBaseStat(o, 'pol', -200), 0);
  assert.equal(addBaseStat(o, 'war', 20), 150);
});

test('two-tier effStat: standard gear caps at 150 while named artifacts break qualCap and 150 ceiling', () => {
  const bundle = loadRebootData();
  const g = { items: bundle.items };

  // Standard great sword (+6 war) caps at 150 for base 148, adds cleanly below 150
  const stdSword = bundle.items.find((it) => it.key === 'std_great_sword');
  const skyPiercer = bundle.items.find((it) => it.key === 'art_sky_piercer');
  assert.equal(stdSword.stats.war, 6);
  assert.equal(skyPiercer.stats.war, 20);

  const lubu = createOfficerState(bundle.officers.find((x) => x.key === 'lv_bu'));
  assert.equal(lubu.base.war, 148);
  lubu.stdWeapon = stdSword.id;
  assert.deepEqual(collectEquipmentBonuses(g, lubu, 'war'), { stdBonus: 6, artifactBonus: 0 });
  assert.equal(effStat(g, lubu, 'war'), 150, 'standard weapon must cap at 150');

  // Named artifact breaks 150 ceiling (148 + 20 = 168, and with +26 mythic combo = 174)
  lubu.stdWeapon = null;
  lubu.artifacts.weapon = skyPiercer.id;
  assert.equal(effStat(g, lubu, 'war'), 168);

  const customMax = createOfficerState({
    id: 999,
    base: { war: 148 },
    qual: { war: 'S' },
  });
  customMax.artifacts.weapon = { system: 'artifact', stats: { war: 20 } };
  customMax.artifacts.relic = { system: 'artifact', stats: { war: 6 } };
  assert.equal(effStat(null, customMax, 'war'), 174);

  // Named artifact breaks personal D90 qualCap (90 + 20 = 110)
  const lowQual = createOfficerState({
    id: 1000,
    base: { war: 90 },
    qual: { war: 'D' },
  });
  assert.equal(addBaseStat(lowQual, 'war', 10), 90, 'base cannot break D90');
  lowQual.artifacts.weapon = skyPiercer.id;
  assert.equal(effStat(g, lowQual, 'war'), 110, 'artifact must break personal D90 qualCap');

  // Extreme artifact + tempMod clamped to EFF_STAT_MAX (250)
  assert.equal(effStat(g, lubu, 'war', 200), EFF_STAT_MAX);

  // Custom getItemBonuses hook override
  const hookG = {
    officers: [lubu],
    getItemBonuses: () => ({ stdBonus: 6, artifactBonus: 26 }),
  };
  assert.equal(effStat(hookG, lubu.id, 'war'), 176);

  // Deduplication if the same artifact appears in both artifacts and equipped
  lubu.equipped = [skyPiercer.id];
  assert.deepEqual(collectEquipmentBonuses(g, lubu, 'war'), { stdBonus: 0, artifactBonus: 20 });
});

test('per-behavior XP isolation: 120mo domestic only grows pol, 40 battles only grow combat tracks, luck never grows', () => {
  // 1. Luck never grows via XP
  const lucky = createOfficerState({
    id: 10,
    base: { war: 80, lead: 80, int: 80, pol: 80, cha: 80, luck: 80 },
    qual: { war: 'S', lead: 'S', int: 'S', pol: 'S', cha: 'S', luck: 'S' },
  });
  const luckRes = gainBehaviorXp(lucky, 'luck', 500, { source: 'domestic' });
  assert.equal(luckRes.gainedXp, 0);
  assert.equal(luckRes.statDelta, 0);
  assert.equal(luckRes.cappedReason, 'fixed_stat');
  assert.equal(lucky.base.luck, 80);

  // 2. 120 months of pure domestic administration grows pol up to budget while lead/war/int/cha/luck stay +0
  const civil = createOfficerState({
    id: 11,
    base: { war: 60, lead: 60, int: 80, pol: 90, cha: 80, luck: 85 },
    qual: { war: 'S', lead: 'S', int: 'S', pol: 'S', cha: 'S', luck: 'S' },
  });
  for (let m = 0; m < 120; m++) {
    resetMonthlyCounters(civil);
    awardDomesticAction(civil, m % 2 === 0 ? 'develop' : 'order');
    awardDomesticAction(civil, 'governor_month');
  }
  assert.equal(civil.grown.pol, GROWTH_BUDGETS.pol, '120mo governor+develop reaches full pol budget 30');
  assert.equal(civil.base.pol, 120);
  assert.equal(civil.base.lead, 60);
  assert.equal(civil.base.war, 60);
  assert.equal(civil.base.int, 80);
  assert.equal(civil.base.cha, 80);
  assert.equal(civil.base.luck, 85);
  assert.equal(civil.grown.lead, 0);
  assert.equal(civil.grown.war, 0);
  assert.equal(civil.grown.int, 0);
  assert.equal(civil.grown.cha, 0);

  // 3. 120 months of pure diplomacy/recruit grows cha ONLY
  const diplomat = createOfficerState({
    id: 12,
    base: { war: 50, lead: 50, int: 70, pol: 70, cha: 90, luck: 90 },
    qual: { war: 'S', lead: 'S', int: 'S', pol: 'S', cha: 'S', luck: 'S' },
  });
  for (let m = 0; m < 120; m++) {
    resetMonthlyCounters(diplomat);
    awardDomesticAction(diplomat, m % 2 === 0 ? 'diplomacy' : 'recruit');
  }
  assert.equal(diplomat.grown.cha, GROWTH_BUDGETS.cha);
  assert.equal(diplomat.base.cha, 90 + GROWTH_BUDGETS.cha);
  assert.equal(diplomat.base.pol, 70);
  assert.equal(diplomat.base.lead, 50);

  // 4. 40 battles grow lead/war/int (+ slight cha on wins) while pol and luck stay +0
  const warrior = createOfficerState({
    id: 13,
    base: { war: 100, lead: 90, int: 85, pol: 65, cha: 75, luck: 88 },
    qual: { war: 'S', lead: 'S', int: 'S', pol: 'S', cha: 'S', luck: 'S' },
  });
  for (let b = 0; b < 40; b++) {
    resetBattleCounters(warrior);
    awardBattleAction(warrior, b % 2 === 0 ? 'skirmish_win' : 'campaign');
    if (b % 2 === 0) awardBattleAction(warrior, 'duel');
    else awardBattleAction(warrior, 'strategy_cast');
  }
  assert.ok(warrior.grown.lead >= 20 && warrior.grown.lead <= GROWTH_BUDGETS.lead, `lead grown ${warrior.grown.lead}`);
  assert.ok(warrior.grown.war >= 3 && warrior.grown.war <= GROWTH_BUDGETS.war, `war grown ${warrior.grown.war}`);
  assert.ok(warrior.grown.int >= 3 && warrior.grown.int <= GROWTH_BUDGETS.int, `int grown ${warrior.grown.int}`);
  assert.equal(warrior.grown.pol, 0);
  assert.equal(warrior.base.pol, 65);
  assert.equal(warrior.base.luck, 88);
  assert.ok(warrior.level >= 15 && warrior.level <= MAX_LEVEL);
});

test('XP anti-grind caps (monthly domestic & per-battle), qualCap truncation, and Lv1..30 progression', () => {
  // Progressive xpStepCost
  for (const tr of XP_TRACKS) {
    assert.ok(xpStepCost(tr, 0) < xpStepCost(tr, 5), `${tr} step cost must increase monotonically`);
  }

  // Monthly domestic XP cap blocks same-month spamming
  const o = createOfficerState({
    id: 20,
    base: { pol: 80, lead: 80, war: 80, int: 80, cha: 80, luck: 90 },
    qual: { pol: 'S', lead: 'S', war: 'S', int: 'S', cha: 'S', luck: 'S' },
  });
  let totalFirstMonth = 0;
  for (let i = 0; i < 10; i++) {
    const r = awardDomesticAction(o, 'develop');
    totalFirstMonth += r.gainedXp;
  }
  assert.equal(totalFirstMonth, MONTHLY_DOMESTIC_XP_CAP);
  const blockedDom = awardDomesticAction(o, 'develop');
  assert.equal(blockedDom.gainedXp, 0);
  assert.equal(blockedDom.cappedReason, 'monthly_domestic_cap');

  // After monthly reset, domestic XP resumes
  resetMonthlyCounters(o);
  assert.ok(awardDomesticAction(o, 'develop').gainedXp > 0);

  // Per-battle XP cap blocks single-battle spamming
  let totalOneBattle = 0;
  for (let i = 0; i < 10; i++) {
    const r = awardBattleAction(o, 'strategy_cast');
    totalOneBattle += r.gainedXp;
  }
  assert.equal(totalOneBattle, PER_BATTLE_XP_CAP);
  const blockedBat = awardBattleAction(o, 'strategy_cast');
  assert.equal(blockedBat.gainedXp, 0);
  assert.equal(blockedBat.cappedReason, 'per_battle_cap');

  // After battle reset, battle XP resumes
  resetBattleCounters(o);
  assert.ok(awardBattleAction(o, 'campaign').gainedXp > 0);

  // Personal qualCap truncation: C105 officer starting at 103 stops at 105 even with huge budget left
  const capped = createOfficerState({
    id: 21,
    base: { pol: 103 },
    qual: { pol: 'C' },
  });
  let sawQualCap = false;
  for (let m = 0; m < 40; m++) {
    resetMonthlyCounters(capped);
    const r = awardDomesticAction(capped, 'develop');
    if (r.cappedReason === 'qual_cap') sawQualCap = true;
  }
  assert.equal(capped.base.pol, 105);
  assert.equal(capped.grown.pol, 2);
  assert.equal(sawQualCap, true);

  // Composite level 1..30 thresholds are monotonic and cap at 30
  assert.equal(levelXpThreshold(1), 0);
  for (let lv = 2; lv <= MAX_LEVEL; lv++) {
    assert.ok(levelXpThreshold(lv) > levelXpThreshold(lv - 1));
  }
  const elite = createOfficerState({
    id: 22,
    base: { war: 100, lead: 100, int: 100, pol: 100, cha: 100, luck: 90 },
    qual: { war: 'S', lead: 'S', int: 'S', pol: 'S', cha: 'S', luck: 'S' },
  });
  for (let m = 0; m < 120; m++) {
    resetMonthlyCounters(elite);
    awardDomesticAction(elite, 'develop');
    awardDomesticAction(elite, 'governor_month');
    if (m % 2 === 0) {
      resetBattleCounters(elite);
      awardBattleAction(elite, 'siege_capture');
      awardBattleAction(elite, 'duel');
    }
  }
  assert.equal(computeCompositeLevel(elite), MAX_LEVEL);
  assert.equal(elite.level, MAX_LEVEL);
});

test('5-term loyalty cap formula, real relation bonds, same-month reward decay, and capture immunity', () => {
  const ruler = createOfficerState({
    id: 1,
    key: 'ruler_a',
    faction: 0,
    base: { cha: 120 },
    qual: { cha: 'S' },
  });
  const general = createOfficerState({
    id: 2,
    key: 'gen_b',
    faction: 0,
    initOfficeRank: 3, // +6
    merit: 450, // +4
    base: { war: 120 },
  }, { loyalty: 70 });
  const rivalGen = createOfficerState({
    id: 3,
    key: 'rival_c',
    faction: 0,
    initOfficeRank: 0,
    merit: 0,
  }, { loyalty: 55 });

  const g = {
    factions: [{ id: 0, ruler: 1 }],
    officers: [ruler, general, rivalGen],
    relations: [
      { a: 1, b: 2, type: 'sworn' }, // default +15
      { a: 1, b: 3, type: 'rival' }, // default -10
    ],
  };

  // Ruler always gets cap 100 and cannot be captured
  const rulerCap = computeLoyaltyCap(g, ruler);
  assert.equal(rulerCap.cap, 100);
  assert.equal(rulerCap.isRuler, true);
  assert.equal(canBeCaptured(ruler, { isRuler: true }), false);

  // Exact 5-term breakdown: 60 + floor(120*0.15=18) + 3*2(6) + floor(450/100=4) + 15 = 103 -> clamped 100
  assert.equal(meritBonusOf(general), 4);
  assert.equal(relationBonusWithRuler(g, 2, 1), 15);
  const genCap = computeLoyaltyCap(g, general);
  assert.deepEqual(genCap, {
    cap: 100,
    base: 60,
    rulerChaBonus: 18,
    officeBonus: 6,
    meritBonus: 4,
    relationBonus: 15,
    isRuler: false,
  });

  // Rival without rank/merit: 60 + 18 + 0 + 0 - 10 = 68
  const rivalCap = computeLoyaltyCap(g, rivalGen);
  assert.equal(rivalCap.cap, 68);
  assert.equal(rivalCap.relationBonus, -10);

  // Equipping a CHA artifact on ruler raises subordinate loyalty cap via effStat
  ruler.artifacts.relic = { system: 'artifact', stats: { cha: 20 } }; // effCha 140 -> floor(21) = 21
  assert.equal(computeLoyaltyCap(g, rivalGen).cap, 71);
  ruler.artifacts.relic = null;

  // Same-month reward diminishing returns: 100% -> 50% -> 25% -> 25%, capped returns applied: 0
  general.loyalty = 70;
  const r1 = rewardOfficer(g, general, 10);
  assert.deepEqual({ applied: r1.applied, mult: r1.multiplier, loy: r1.loyalty }, { applied: 10, mult: 1.0, loy: 80 });
  const r2 = rewardOfficer(g, general, 10);
  assert.deepEqual({ applied: r2.applied, mult: r2.multiplier, loy: r2.loyalty }, { applied: 5, mult: 0.5, loy: 85 });
  const r3 = rewardOfficer(g, general, 10);
  assert.deepEqual({ applied: r3.applied, mult: r3.multiplier, loy: r3.loyalty }, { applied: 3, mult: 0.25, loy: 88 });
  const r4 = rewardOfficer(g, general, 10);
  assert.deepEqual({ applied: r4.applied, mult: r4.multiplier, loy: r4.loyalty }, { applied: 3, mult: 0.25, loy: 91 });
  assert.equal(general.rewardsThisMonth, 4);

  // Next month resets reward decay back to 100%
  resetMonthlyCounters(general);
  const rNext = rewardOfficer(g, general, 10);
  assert.equal(rNext.multiplier, 1.0);
  assert.equal(rNext.applied, 9); // capped at 100 (91 + 10 -> 100)
  assert.equal(rNext.loyalty, 100);
  assert.equal(rNext.capped, true);

  // Already at cap: returns applied: 0 and does NOT increment rewardsThisMonth
  const prevCount = general.rewardsThisMonth;
  const rWasted = rewardOfficer(g, general, 10);
  assert.equal(rWasted.applied, 0);
  assert.equal(rWasted.capped, true);
  assert.equal(general.rewardsThisMonth, prevCount);

  // Loyalty 100 cannot be captured; 99 can
  assert.equal(canBeCaptured(general), false);
  general.loyalty = 99;
  assert.equal(canBeCaptured(general), true);

  // Verify against real game/data/reboot/ (Liu Bei + Guan Yu sworn bond)
  const bundle = loadRebootData();
  const lb = createOfficerState(bundle.officers.find((x) => x.key === 'liu_bei'));
  const gy = createOfficerState(bundle.officers.find((x) => x.key === 'guan_yu'));
  const realG = {
    factions: bundle.factions,
    officers: [lb, gy],
    items: bundle.items,
    relations: bundle.relations,
  };
  // Liu Bei base cha 142 -> floor(21.3)=21; Guan Yu initOfficeRank=1 (+2), merit=0, sworn (+15) -> 60+21+2+0+15 = 98
  assert.equal(computeLoyaltyCap(realG, gy).cap, 98);
  assert.equal(computeLoyaltyCap(realG, lb).cap, 100);
});

test('5-state wound/illness: canDeploy, combat modifiers, battle wounds, natural recovery, and 50G clinic', () => {
  const o = createOfficerState({ id: 50, base: { luck: 90 } });
  assert.equal(canDeploy(o), true);
  assert.equal(healthCombatModifiers(o).dmgMult, 1);
  assert.equal(healthCombatModifiers(o).hitMod, 0);

  // Light wound: canDeploy true, -10% dmg
  o.health = 'light_wound';
  assert.equal(canDeploy(o), true);
  assert.equal(healthCombatModifiers(o).dmgMult, 0.9);
  assert.equal(healthCombatModifiers(o).hitMod, 0);

  // Minor ill: canDeploy true, -10% dmg & -10 hit
  o.health = 'minor_ill';
  assert.equal(canDeploy(o), true);
  assert.equal(healthCombatModifiers(o).dmgMult, 0.9);
  assert.equal(healthCombatModifiers(o).hitMod, -10);

  // Heavy wound: cannot deploy, -30% passive siege
  o.health = 'heavy_wound';
  assert.equal(canDeploy(o), false);
  assert.equal(healthCombatModifiers(o).passiveSiegePenalty, 0.3);

  // Severe ill: cannot deploy, -40% passive siege
  o.health = 'severe_ill';
  assert.equal(canDeploy(o), false);
  assert.equal(healthCombatModifiers(o).passiveSiegePenalty, 0.4);

  // Battle wound transitions
  const b1 = createOfficerState({ id: 51 });
  const wLight = applyBattleWound(b1, 45, { rng: () => 0.01 });
  assert.equal(wLight.outcome, 'light_wound');
  assert.equal(b1.hp, 45);
  assert.equal(b1.health, 'light_wound');

  const wHeavy = applyBattleWound(b1, 20);
  assert.equal(wHeavy.outcome, 'heavy_wound');
  assert.equal(b1.hp, 20);
  assert.equal(b1.health, 'heavy_wound');

  // Duel heavy hit causes heavy_wound even above 25 HP
  const bDuel = createOfficerState({ id: 52 });
  assert.equal(applyBattleWound(bDuel, 55, { duelHeavyHit: true }).outcome, 'heavy_wound');
  assert.equal(bDuel.health, 'heavy_wound');

  // HP <= 0: dead normally, captured_spared at 30 HP + heavy_wound under noWarDeath
  const bSpared = createOfficerState({ id: 53 });
  const spared = applyBattleWound(bSpared, 0, { noWarDeath: true });
  assert.deepEqual(spared, { outcome: 'captured_spared', hp: 30, health: 'heavy_wound' });
  assert.equal(bSpared.hp, 30);
  assert.equal(bSpared.health, 'heavy_wound');

  const bDead = createOfficerState({ id: 54 });
  const dead = applyBattleWound(bDead, -10, { noWarDeath: false });
  assert.deepEqual(dead, { outcome: 'dead', hp: 0, health: 'heavy_wound' });
  assert.equal(canDeploy(bDead), false);

  // Natural monthly recovery rates (+15 light_wound, +5 minor_ill, +2 heavy_wound, +1 severe_ill)
  const lw = createOfficerState({ id: 55 });
  lw.hp = 70;
  lw.health = 'light_wound';
  tickMonthlyHealth(lw, { month: 4 });
  assert.equal(lw.hp, 85);
  assert.equal(lw.health, 'light_wound');
  tickMonthlyHealth(lw, { month: 5 });
  assert.equal(lw.hp, 100);
  assert.equal(lw.health, 'healthy');

  // Heavy wound (+2/mo) does NOT auto-downgrade before 100 HP
  const hw = createOfficerState({ id: 56 });
  hw.hp = 30;
  hw.health = 'heavy_wound';
  for (let i = 0; i < 34; i++) tickMonthlyHealth(hw, { month: 4 });
  assert.equal(hw.hp, 98);
  assert.equal(hw.health, 'heavy_wound');
  tickMonthlyHealth(hw, { month: 4 });
  assert.equal(hw.hp, 100);
  assert.equal(hw.health, 'healthy');

  // Severe ill (+1/mo) does NOT auto-downgrade before 100 HP
  const si = createOfficerState({ id: 57 });
  si.hp = 30;
  si.health = 'severe_ill';
  for (let i = 0; i < 69; i++) tickMonthlyHealth(si, { month: 4 });
  assert.equal(si.hp, 99);
  assert.equal(si.health, 'severe_ill');
  tickMonthlyHealth(si, { month: 4 });
  assert.equal(si.hp, 100);
  assert.equal(si.health, 'healthy');

  // Minor ill (+5/mo) self-heals within 1-3 months when deterministic (or can worsen with low rng)
  const mi = createOfficerState({ id: 58 });
  mi.hp = 80;
  mi.health = 'minor_ill';
  tickMonthlyHealth(mi, { month: 4 });
  assert.equal(mi.hp, 85);
  assert.equal(mi.illMonths, 1);
  tickMonthlyHealth(mi, { month: 5 });
  assert.equal(mi.hp, 90);
  tickMonthlyHealth(mi, { month: 6 });
  assert.equal(mi.hp, 95);
  assert.equal(mi.health, 'healthy');

  // Minor ill worsening roll (~10% when unrecovered and prevHp < 85): first roll misses self-heal (0.9), second triggers worsen (0.05)
  const miWorsen = createOfficerState({ id: 59 });
  miWorsen.hp = 70;
  miWorsen.health = 'minor_ill';
  const seq = [0.9, 0.05];
  let seqIdx = 0;
  const worsenRes = tickMonthlyHealth(miWorsen, { month: 4, rng: () => seq[seqIdx++] ?? 0.9 });
  assert.equal(worsenRes.event, 'worsened');
  assert.equal(miWorsen.health, 'severe_ill');

  // Clinic 50G treatment: 1-visit cure for light/minor, 2-visit cure for heavy/severe
  const clLight = createOfficerState({ id: 60 });
  clLight.hp = 40;
  clLight.health = 'light_wound';
  assert.equal(treatAtClinic(clLight, 40).treated, false);
  const c1 = treatAtClinic(clLight, 100);
  assert.equal(c1.treated, true);
  assert.equal(c1.goldSpent, CLINIC_COST);
  assert.equal(c1.remainingGold, 50);
  assert.equal(clLight.hp, 100);
  assert.equal(clLight.health, 'healthy');
  assert.equal(treatAtClinic(clLight, 100).reason, 'already_healthy');

  const clHeavy = createOfficerState({ id: 61 });
  clHeavy.hp = 20;
  clHeavy.health = 'heavy_wound';
  const h1 = treatAtClinic(clHeavy, 100);
  assert.equal(h1.treated, true);
  assert.equal(clHeavy.hp, 70);
  assert.equal(clHeavy.health, 'light_wound');
  const h2 = treatAtClinic(clHeavy, h1.remainingGold);
  assert.equal(h2.treated, true);
  assert.equal(h2.remainingGold, 0);
  assert.equal(clHeavy.hp, 100);
  assert.equal(clHeavy.health, 'healthy');

  const clSevere = createOfficerState({ id: 62 });
  clSevere.hp = 30;
  clSevere.health = 'severe_ill';
  const s1 = treatAtClinic(clSevere, 100);
  assert.equal(s1.treated, true);
  assert.equal(clSevere.hp, 80);
  assert.equal(clSevere.health, 'minor_ill');
  const s2 = treatAtClinic(clSevere, s1.remainingGold);
  assert.equal(s2.treated, true);
  assert.equal(clSevere.hp, 100);
  assert.equal(clSevere.health, 'healthy');
});

test('illness Monte Carlo baseline is 2%-4% and strictly zero-age-dependent', () => {
  // Factor direction checks
  const baseOff = createOfficerState({ id: 70, base: { luck: 90 } });
  const lowLuck = createOfficerState({ id: 71, base: { luck: 50 } });
  const highLuck = createOfficerState({ id: 72, base: { luck: 130 } });

  const springBase = monthlyIllnessChance(baseOff, { month: 3 });
  const winterBase = monthlyIllnessChance(baseOff, { month: 11 });
  assert.ok(springBase >= 0.02 && springBase <= 0.04, `spring base ${springBase}`);
  assert.ok(winterBase > springBase, 'winter must raise illness chance');
  assert.ok(monthlyIllnessChance(lowLuck, { month: 3 }) > springBase);
  assert.ok(monthlyIllnessChance(highLuck, { month: 3 }) < springBase);

  // Consecutive battle months and low HP raise chance; item reduces chance
  baseOff.consecutiveBattleMonths = 4;
  const fatigued = monthlyIllnessChance(baseOff, { month: 3 });
  assert.ok(fatigued > springBase);
  baseOff.consecutiveBattleMonths = 10;
  assert.equal(monthlyIllnessChance(baseOff, { month: 3 }), fatigued, 'battle streak capped at +3%');
  baseOff.consecutiveBattleMonths = 0;
  baseOff.hp = 60;
  assert.ok(monthlyIllnessChance(baseOff, { month: 3 }) > springBase);
  baseOff.hp = 100;
  assert.ok(monthlyIllnessChance(baseOff, { month: 11, itemIllnessReducePct: 50 }) < winterBase);

  // Monte Carlo across 12,000 officer-months across all 12 months
  const rng = createRng(20260505);
  const N = 12000;
  let sickCount = 0;
  for (let i = 0; i < N; i++) {
    const o = createOfficerState({ id: 80, base: { luck: 90 } });
    const res = tickMonthlyHealth(o, { month: i % 12, foughtThisMonth: false, rng });
    if (res.event === 'contracted_illness') sickCount++;
  }
  const empiricalPct = (sickCount / N) * 100;
  assert.ok(
    empiricalPct >= 2.0 && empiricalPct <= 4.0,
    `empirical monthly illness rate ${empiricalPct.toFixed(2)}% outside 2%-4%`,
  );

  // Strict zero age / birthYear / appearYear / deathYear dependence
  const young = {
    ...createOfficerState({ id: 90, base: { luck: 85 } }),
    age: 18,
    birthYear: 171,
    appearYear: 189,
    deathYear: 255,
  };
  const elder = {
    ...createOfficerState({ id: 90, base: { luck: 85 } }),
    age: 75,
    birthYear: 114,
    appearYear: 135,
    deathYear: 190,
  };

  for (let m = 0; m < 12; m++) {
    assert.equal(
      Object.is(monthlyIllnessChance(young, { month: m }), monthlyIllnessChance(elder, { month: m })),
      true,
      `month ${m} illness chance must be bit-identical regardless of age`,
    );
  }

  const rngYoung = createRng(424242);
  const rngElder = createRng(424242);
  for (let m = 0; m < 1200; m++) {
    const rY = tickMonthlyHealth(young, { month: m % 12, foughtThisMonth: m % 5 === 0, rng: rngYoung });
    const rE = tickMonthlyHealth(elder, { month: m % 12, foughtThisMonth: m % 5 === 0, rng: rngElder });
    assert.deepEqual(rY, rE);
    assert.equal(young.hp, elder.hp);
    assert.equal(young.health, elder.health);
  }
});

test('review regressions: single-slot equipment exclusivity, dead officers never resurrect, minor_ill worsening reachable at full HP, low-HP illness not masked, edge helpers', () => {
  // 1. Single-slot exclusivity: weapon artifact supersedes stdWeapon (never sums +6 and +20 together)
  const luBu = createOfficerState({
    id: 1,
    key: 'lv_bu',
    base: { war: 100, lead: 90, int: 60, pol: 40, cha: 60, luck: 50 },
    qual: { war: 'S', lead: 'A', int: 'D', pol: 'D', cha: 'C', luck: 'D' },
  });
  luBu.stdWeapon = { id: 3, system: 'standard', slot: 'weapon', stats: { war: 6 } };
  luBu.artifacts.weapon = { id: 16, system: 'artifact', slot: 'weapon', stats: { war: 20 } };
  assert.equal(effStat({}, luBu, 'war'), 120, 'artifact weapon supersedes stdWeapon in same slot (no double-counting)');
  luBu.artifacts.mount = { id: 60, system: 'artifact', slot: 'mount', stats: { war: 6 } };
  assert.equal(effStat({}, luBu, 'war'), 126, 'distinct mount slot still stacks with weapon artifact');

  // 2. Dead officer (hp === 0) must never be resurrected by monthly tick or clinic
  const dead = createOfficerState({ id: 2, key: 'dead_gen' });
  applyBattleWound(dead, 0, { noWarDeath: false });
  assert.equal(dead.hp, 0);
  const deadTick = tickMonthlyHealth(dead, { month: 4, rng: createRng(1) });
  assert.equal(deadTick.event, 'dead');
  assert.equal(dead.hp, 0);
  const deadClinic = treatAtClinic(dead, 500);
  assert.equal(deadClinic.treated, false);
  assert.equal(deadClinic.reason, 'dead');
  assert.equal(dead.hp, 0);

  // 3. Full-HP minor_ill can still worsen to severe_ill if not recovered next month
  let worsenedAtFullHp = 0;
  for (let s = 1; s <= 500; s++) {
    const sick = createOfficerState({ id: 3, key: 'sick_gen' });
    sick.hp = 100;
    sick.health = 'minor_ill';
    const res = tickMonthlyHealth(sick, { month: 4, rng: createRng(s * 97) });
    if (res.event === 'worsened') worsenedAtFullHp++;
  }
  assert.ok(worsenedAtFullHp > 0, 'full-HP minor_ill must have nonzero worsening chance when unrecovered');

  // 4. Low-HP (hp=60) healthy officer still suffers the <70 illness risk even though tick heals +15
  const lowHpOfficer = createOfficerState({ id: 4, key: 'low_hp', base: { war: 80, lead: 80, int: 80, pol: 80, cha: 80, luck: 90 } });
  lowHpOfficer.hp = 60;
  const fullHpChance = monthlyIllnessChance({ ...lowHpOfficer, hp: 100 }, { month: 5 });
  const lowHpChance = monthlyIllnessChance(lowHpOfficer, { month: 5 });
  assert.ok(lowHpChance > fullHpChance, 'low HP increases monthly illness chance');
  // Deterministic roll right between fullHpChance and lowHpChance triggers illness on hp=60!
  const midRoll = (fullHpChance + lowHpChance) / 2;
  const fixedRng = { next: () => midRoll };
  const tickLow = tickMonthlyHealth(lowHpOfficer, { month: 5, rng: fixedRng });
  assert.equal(tickLow.event, 'contracted_illness', 'pre-heal hp=60 risk must not be masked by +15 recovery');

  // 5. Edge cases: allowRulerCapture works at loyalty 100, baseGain<=0 no-ops, base.luck===0 respected
  const ruler = createOfficerState({ id: 5, key: 'ruler', base: { war: 80, lead: 80, int: 80, pol: 80, cha: 100, luck: 0 } }, { loyalty: 100 });
  ruler.isRuler = true;
  assert.equal(canBeCaptured(ruler, { isRuler: true, allowRulerCapture: false }), false);
  assert.equal(canBeCaptured(ruler, { isRuler: true, allowRulerCapture: true }), true);
  assert.ok(monthlyIllnessChance(ruler, { month: 5 }) > monthlyIllnessChance({ ...ruler, base: { ...ruler.base, luck: 90 } }, { month: 5 }));

  const sub = createOfficerState({ id: 6, key: 'sub', initFaction: 0 }, { loyalty: 70 });
  const zeroRew = rewardOfficer({ factions: [{ id: 0, ruler: 5 }], officers: [ruler, sub] }, sub, 0);
  assert.equal(zeroRew.applied, 0);
  assert.equal(sub.rewardsThisMonth, 0);
});

test('Batch 1 regression: officer merit accrual bypasses qualCap and clamps at MERIT_MAX', () => {
  const capped = createOfficerState(
    { id: 101, key: 'capped_dev', base: { war: 150, lead: 150, int: 150, pol: 150, cha: 150, luck: 90 } },
    { level: 30, merit: 0 },
  );
  assert.equal(addMerit(capped, 0), 0);
  assert.equal(addMerit(capped, -25), 0);

  const devRes = awardDomesticAction(capped, 'develop');
  assert.equal(devRes.ok, true);
  assert.equal(devRes.meritDelta, 10);
  assert.equal(capped.merit, 10, 'merit accrues even when pol is at qualCap');

  const siegeRes = awardBattleAction(capped, 'siege_capture');
  assert.equal(siegeRes.ok, true);
  assert.equal(siegeRes.meritDelta, 60);
  assert.equal(capped.merit, 70);

  const over = addMerit(capped, 5000);
  assert.equal(capped.merit, MERIT_MAX);
  assert.equal(over, MERIT_MAX - 70);

  // Without a loyalty-cap artifact hook, breakdown keeps exact 7 keys.
  const plainCap = computeLoyaltyCap({ factions: [{ id: 0, ruler: 1 }], officers: [capped] }, capped);
  assert.equal(Object.hasOwn(plainCap, 'itemBonus'), false);
});

test('Batch 4 regression: skirmish_win awards war XP before lead, smoother war/int steps, and moderated governor_month', () => {
  assert.equal(xpStepCost('war', 0), 75);
  assert.equal(xpStepCost('int', 0), 65);

  const gov = createOfficerState({ id: 201, key: 'gov_test', base: { pol: 80, lead: 80, war: 80, int: 80, cha: 80, luck: 90 } });
  const govXp = awardDomesticAction(gov, 'governor_month');
  assert.equal(govXp.gainedXp, 14, 'governor_month awards moderated 14 pol XP');

  // Even after campaign (50 XP), skirmish_win still awards full 18 war XP before hitting PER_BATTLE_XP_CAP=120.
  const vanguard = createOfficerState({ id: 202, key: 'van_test', base: { pol: 70, lead: 90, war: 90, int: 70, cha: 70, luck: 90 } });
  awardBattleAction(vanguard, 'campaign');
  awardBattleAction(vanguard, 'skirmish_win');
  assert.equal(vanguard.xp.war, 18, 'skirmish_win war XP is never starved by PER_BATTLE_XP_CAP after campaign');
  assert.equal(vanguard.battleXp, 120);
});

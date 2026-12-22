import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  NONE,
  PROB_MIN,
  PROB_MAX,
  previewCheck,
} from '../src/core/reboot/ruleset.js';
import {
  effStat,
  computeLoyaltyCap,
  LOYALTY_MIN,
  LOYALTY_MAX,
} from '../src/core/reboot/officer.js';
import {
  validateArtifactInvariants,
  getHiddenCityArtifacts,
  discoverHiddenArtifact,
  equipArtifact,
  getOfficerEquippedItems,
  getFactionAuraEffects,
} from '../src/core/reboot/items.js';
import {
  GARRISON_CAP_FORMAL,
  GARRISON_CAP_PASS,
  MANPOWER_MAX,
  troopCap,
  getCityGarrisonOfficers,
} from '../src/core/reboot/office.js';
import {
  CITY_STAT_MAX,
  POP_MAX,
  DEVELOP_GOLD_COST,
  DEFAULT_OFFICER_MORALE,
  estimateCityUpkeep,
  refreshFactionTurnResources,
  computeCityDomesticPoints,
  searchCity,
  previewRecruit,
  recruitOfficer,
  developCity,
  getProvinceInspectorId,
} from '../src/core/reboot/domestic.js';
import {
  createRebootCampaign,
  rebindCampaignHooks,
  advanceMonth,
} from '../src/core/reboot/campaign.js';
import {
  DELEGATION_POLICIES,
  DELEGATION_LOCK_ITEMS,
  DEFAULT_UPKEEP_RESERVE_MONTHS,
  MIN_GOLD_RESERVE_FLOOR,
  getCityDelegation,
  setCityDelegation,
  toggleDelegationLock,
  getProvinceInspector,
  appointProvinceInspector,
  applyProvinceDelegation,
  computeDelegationReserveFloor,
  pickBestDelegationOfficer,
  runCityDelegation,
  runFactionDelegation,
} from '../src/core/reboot/delegation.js';
import {
  ALLIANCE_DURATION,
  ALLY_BASE_MOD,
  BREACH_PENALTY_AMOUNT,
  BREACH_PENALTY_MAX,
  BREACH_PENALTY_DECAY,
  BREACH_REPUTATION_LOSS,
  PAIR_BREACH_PENALTY,
  ALIENATE_MIN_DROP,
  ALIENATE_MAX_DROP,
  ENTICE_MAX_TARGET_LOYALTY,
  ENTICE_BASE_MOD,
  ENTICE_RESISTANCE_MAX,
  MAX_GIFT_MOD,
  getAlliance,
  areAllied,
  previewAlly,
  proposeAlliance,
  breakAlliance,
  previewAlienate,
  alienateOfficer,
  previewEntice,
  enticeOfficer,
  tickDiplomacyMonthly,
} from '../src/core/reboot/diplomacy.js';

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

// Helper: prepare a uniform city baseline without hidden search/ronin distractors for clean policy comparisons.
function setupNeutralPolicyCity(policy) {
  const g = createRebootCampaign(DATA, { playerFactionId: 2, seed: 3001 });
  const city = byKey(g.cities, 'yan_zhou');
  city.commerce = 300;
  city.agriculture = 300;
  city.flood = 300;
  city.order = 520;
  city.defense = 300;
  city.pop = 40000;
  city.manpower = 1500;
  city.gold = 6000;
  city.rice = 8000;
  city.domesticPoints = 3;
  city.domesticPointsMax = 3;
  // Exclude search/recruit distractors so policy weights on core city actions are directly observable.
  for (const o of g.officers) {
    if (o.city === city.id && o.faction === NONE) o.status = 'future';
  }
  for (const rec of Object.values(g.artifacts)) {
    if (rec.holderType === 'hidden' && rec.holderId === city.id) rec.holderType = 'city';
  }
  assert.equal(setCityDelegation(g, { cityId: city.id, enabled: true, policy }).ok, true);
  return { g, city };
}

// ============================================================================
// 1. City Delegation: 4 Policies, Per-Item Locks, Free Cost Class
// ============================================================================

test('delegation policies & locks: all 4 policies differentiate behavior, locks are strictly respected, and config is free', () => {
  assert.deepEqual([...DELEGATION_POLICIES], ['balanced', 'prosperity', 'military', 'order']);
  assert.deepEqual(
    [...DELEGATION_LOCK_ITEMS],
    ['commerce', 'agriculture', 'flood', 'order', 'defense', 'conscript', 'search', 'recruit'],
  );

  // Configuration & locks cost 0 strategic books and 0 domestic points
  const gCfg = createRebootCampaign(DATA, { playerFactionId: 2, seed: 100 });
  const yz = byKey(gCfg.cities, 'yan_zhou');
  const booksBefore = gCfg.factions[2].strategicBooks;
  const dpBefore = yz.domesticPoints;

  const setRes = setCityDelegation(gCfg, {
    cityId: yz.id,
    enabled: true,
    policy: 'prosperity',
    locks: { defense: true, conscript: true },
  });
  assert.equal(setRes.ok, true);
  assert.equal(setRes.delegation.enabled, true);
  assert.equal(setRes.delegation.policy, 'prosperity');
  assert.equal(setRes.delegation.locks.defense, true);
  assert.equal(setRes.delegation.locks.conscript, true);

  const togRes = toggleDelegationLock(gCfg, { cityId: yz.id, item: 'commerce' });
  assert.equal(togRes.ok, true);
  assert.equal(togRes.locked, true);
  const togOff = toggleDelegationLock(gCfg, { cityId: yz.id, item: 'commerce', locked: false });
  assert.equal(togOff.ok, true);
  assert.equal(togOff.locked, false);

  assert.equal(gCfg.factions[2].strategicBooks, booksBefore, 'delegation config consumes 0 strategic books');
  assert.equal(yz.domesticPoints, dpBefore, 'delegation config consumes 0 domestic points');

  // Invalid config rejections
  assert.equal(setCityDelegation(gCfg, { cityId: yz.id, policy: 'invalid_policy' }).code, 'invalid_policy');
  assert.equal(setCityDelegation(gCfg, { cityId: yz.id, locks: { study: true } }).code, 'invalid_lock_item');
  assert.equal(toggleDelegationLock(gCfg, { cityId: yz.id, item: 'school' }).code, 'invalid_lock_item');
  const unowned = gCfg.cities.find((c) => c.faction === NONE);
  assert.equal(setCityDelegation(gCfg, { cityId: unowned.id, enabled: true }).code, 'unowned_city');

  // Policy 1: prosperity -> commerce & agriculture
  const pPros = setupNeutralPolicyCity('prosperity');
  const rPros = runCityDelegation(pPros.g, pPros.city.id);
  assert.equal(rPros.ok, true);
  assert.equal(rPros.actions.length, 3);
  assert.ok(
    rPros.actions.every((a) => a.item === 'commerce' || a.item === 'agriculture'),
    `prosperity must focus commerce/agriculture, got ${rPros.actions.map((a) => a.item)}`,
  );
  assert.ok(pPros.city.commerce > 300 && pPros.city.agriculture > 300);

  // Policy 2: military -> conscript & defense
  const pMil = setupNeutralPolicyCity('military');
  const rMil = runCityDelegation(pMil.g, pMil.city.id);
  assert.equal(rMil.ok, true);
  assert.equal(rMil.actions.length, 3);
  assert.ok(
    rMil.actions.some((a) => a.item === 'conscript') && rMil.actions.some((a) => a.item === 'defense'),
    `military must focus conscript/defense, got ${rMil.actions.map((a) => a.item)}`,
  );
  assert.ok(pMil.city.manpower > 1500);
  assert.ok(pMil.city.defense > 300);

  // Policy 3: order -> order & flood
  const pOrd = setupNeutralPolicyCity('order');
  const rOrd = runCityDelegation(pOrd.g, pOrd.city.id);
  assert.equal(rOrd.ok, true);
  assert.equal(rOrd.actions.length, 3);
  assert.ok(
    rOrd.actions.every((a) => a.item === 'order' || a.item === 'flood'),
    `order policy must focus order/flood, got ${rOrd.actions.map((a) => a.item)}`,
  );
  assert.ok(pOrd.city.order > 520 && pOrd.city.flood > 300);

  // Policy 4: balanced -> rescues low order (<450) first, then spreads across lagging stats
  const pBal = setupNeutralPolicyCity('balanced');
  pBal.city.order = 430;
  pBal.city.flood = 360;
  const rBal = runCityDelegation(pBal.g, pBal.city.id);
  assert.equal(rBal.ok, true);
  assert.equal(rBal.actions.length, 3);
  assert.equal(rBal.actions[0].item, 'order', 'balanced rescues low order (<450) first');
  const distinctBalanced = new Set(rBal.actions.map((a) => a.item));
  assert.equal(distinctBalanced.size, 3, `balanced spreads across 3 distinct stats, got ${[...distinctBalanced]}`);

  // Per-item locks strictly prevent locked actions from running
  const pLock = setupNeutralPolicyCity('prosperity');
  setCityDelegation(pLock.g, {
    cityId: pLock.city.id,
    locks: { commerce: true, agriculture: true, flood: true },
  });
  const rLock = runCityDelegation(pLock.g, pLock.city.id);
  assert.equal(rLock.ok, true);
  assert.equal(pLock.city.commerce, 300, 'locked commerce untouched');
  assert.equal(pLock.city.agriculture, 300, 'locked agriculture untouched');
  assert.equal(pLock.city.flood, 300, 'locked flood untouched');
  assert.ok(rLock.actions.every((a) => !['commerce', 'agriculture', 'flood'].includes(a.item)));
  assert.ok(rLock.skippedReasons.includes('locked:commerce'));

  // Locking all 8 items executes 0 actions and preserves DP & gold
  const pAllLocked = setupNeutralPolicyCity('balanced');
  const allLocks = Object.fromEntries(DELEGATION_LOCK_ITEMS.map((k) => [k, true]));
  setCityDelegation(pAllLocked.g, { cityId: pAllLocked.city.id, locks: allLocks });
  const rAllLocked = runCityDelegation(pAllLocked.g, pAllLocked.city.id);
  assert.equal(rAllLocked.executed, false);
  assert.equal(rAllLocked.actions.length, 0);
  assert.equal(pAllLocked.city.domesticPoints, 3);
  assert.equal(pAllLocked.city.gold, 6000);
});

// ============================================================================
// 2. Upkeep Safety Floor, Mid-Month Cancel, Best Healthy Officer & Faction Report
// ============================================================================

test('delegation upkeep safety floor: stops spending gold before breaching 2-month upkeep reserve and respects rice reserve on conscript', () => {
  const { g, city } = setupNeutralPolicyCity('prosperity');

  // Give garrison 60,000 total active soldiers -> upkeep = 120 gold + 180 rice per month -> 2-month reserve = 240 gold + 360 rice
  const garrison = getCityGarrisonOfficers(g, city);
  assert.ok(garrison.length >= 4);
  for (const o of garrison) o.soldiers = 0;
  for (let i = 0; i < 4; i++) garrison[i].soldiers = 15000;

  const upk = estimateCityUpkeep(g, city);
  assert.equal(upk.goldCost, 120);
  assert.equal(upk.riceCost, 180);

  const floor = computeDelegationReserveFloor(g, city, { reserveMonths: DEFAULT_UPKEEP_RESERVE_MONTHS });
  assert.equal(floor.goldReserve, 240);
  assert.equal(floor.riceReserve, 360);

  // Set gold to 350 with 3 DP: can afford exactly 1 develop (100 gold -> 250 >= 240), then MUST stop!
  city.gold = 350;
  city.domesticPoints = 3;
  const res = runCityDelegation(g, city.id);
  assert.equal(res.ok, true);
  assert.equal(res.actions.length, 1, 'stops after 1 develop instead of breaching 240 gold reserve');
  assert.equal(city.gold, 350 - DEVELOP_GOLD_COST);
  assert.ok(city.gold >= floor.goldReserve, `gold ${city.gold} must stay >= reserve ${floor.goldReserve}`);
  assert.equal(city.domesticPoints, 2, 'remaining DP preserved');
  assert.ok(res.skippedReasons.includes('upkeep_reserve_floor'));

  // Low-army city still enforces MIN_GOLD_RESERVE_FLOOR (200)
  for (const o of garrison) o.soldiers = 0;
  city.gold = MIN_GOLD_RESERVE_FLOOR + 50; // 250 -> only 50 available (< 100 develop cost)
  city.domesticPoints = 2;
  const resMin = runCityDelegation(g, city.id);
  assert.equal(resMin.actions.length, 0);
  assert.equal(city.gold, MIN_GOLD_RESERVE_FLOOR + 50, 'never spends below 200 gold buffer');
  assert.ok(resMin.skippedReasons.includes('upkeep_reserve_floor'));

  // Military policy with rice below 2-month riceReserve skips conscript even when gold is abundant
  const mil = setupNeutralPolicyCity('military');
  const milGar = getCityGarrisonOfficers(mil.g, mil.city);
  milGar[0].soldiers = 10000; // rice upkeep = 30/mo -> 2-month riceReserve = 60
  mil.city.rice = 40;
  mil.city.gold = 5000;
  const milRes = runCityDelegation(mil.g, mil.city.id);
  assert.equal(milRes.ok, true);
  assert.ok(
    milRes.actions.every((a) => a.item !== 'conscript'),
    'must not conscript when rice is below upkeep riceReserve',
  );
  assert.ok(milRes.skippedReasons.includes('upkeep_reserve_floor'));
});

test('delegation mid-month cancel, best healthy officer selection, dimension caps, and structured faction report', () => {
  const { g, city } = setupNeutralPolicyCity('prosperity');
  const caoCao = byKey(g.officers, 'cao_cao');

  // 1. Mid-month cancel: spend 1 DP manually, cancel delegation, verify remaining DP stays for manual play and delegation does not execute
  const manualDev = developCity(g, { cityId: city.id, officerId: caoCao.id, stat: 'commerce' });
  assert.equal(manualDev.ok, true);
  assert.equal(city.domesticPoints, 2);

  const cancelRes = setCityDelegation(g, { cityId: city.id, enabled: false });
  assert.equal(cancelRes.ok, true);
  assert.equal(cancelRes.delegation.enabled, false);
  assert.equal(city.domesticPoints, 2, 'already-spent DP stays spent and remaining DP stays available');

  const afterCancel = runCityDelegation(g, city.id);
  assert.equal(afterCancel.executed, false);
  assert.equal(afterCancel.actions.length, 0);
  assert.ok(afterCancel.skippedReasons.includes('delegation_disabled'));
  assert.equal(city.domesticPoints, 2);

  // 2. Best healthy officer assignment per task + exclusion of heavy_wound / severe_ill
  const gOff = createRebootCampaign(DATA, { playerFactionId: 4, seed: 302 });
  const py = byKey(gOff.cities, 'ping_yuan');
  const lb = byKey(gOff.officers, 'liu_bei');
  const gy = byKey(gOff.officers, 'guan_yu');
  const jy = byKey(gOff.officers, 'jian_yong');

  // Set clear distinct leaders: lb best pol (120) & cha (142), gy best int+cha & lead+cha, jy second-best pol (95)
  lb.base.pol = 120; lb.qual.pol = 'B';
  lb.base.int = 80;
  lb.base.lead = 80;
  gy.base.pol = 85;
  gy.base.int = 135; gy.qual.int = 'A';
  gy.base.cha = 130;
  gy.base.lead = 135; gy.qual.lead = 'A';
  jy.base.pol = 95;
  jy.base.int = 90;
  jy.base.cha = 100;
  jy.base.lead = 60;

  assert.equal(pickBestDelegationOfficer(gOff, py, 'commerce').id, lb.id, 'best effPol picked for develop');
  assert.equal(pickBestDelegationOfficer(gOff, py, 'search').id, gy.id, 'best effInt+0.5*effCha picked for search');
  assert.equal(pickBestDelegationOfficer(gOff, py, 'recruit').id, lb.id, 'best effCha picked for recruit');
  assert.equal(pickBestDelegationOfficer(gOff, py, 'conscript').id, gy.id, 'best effLead+effCha picked for conscript');

  // Heavy wound excludes lb from develop -> falls back to next-best healthy pol officer (jian_yong)
  lb.health = 'heavy_wound';
  lb.hp = 20;
  assert.equal(pickBestDelegationOfficer(gOff, py, 'commerce').id, jy.id, 'heavy_wound officer skipped');

  // If ALL garrison officers are incapacitated, delegation skips city cleanly
  for (const o of getCityGarrisonOfficers(gOff, py)) {
    o.health = 'severe_ill';
    o.hp = 20;
  }
  setCityDelegation(gOff, { cityId: py.id, enabled: true, policy: 'balanced' });
  py.domesticPoints = 2;
  const noOffRes = runCityDelegation(gOff, py.id);
  assert.equal(noOffRes.executed, false);
  assert.ok(noOffRes.skippedReasons.includes('no_deployable_officer'));

  // 3. Dimension cap 999 respected (never overflows 999, stops once all stats maxed)
  const capCase = setupNeutralPolicyCity('prosperity');
  capCase.city.commerce = CITY_STAT_MAX;
  capCase.city.flood = CITY_STAT_MAX;
  capCase.city.order = CITY_STAT_MAX;
  capCase.city.defense = CITY_STAT_MAX;
  capCase.city.agriculture = CITY_STAT_MAX - 5;
  setCityDelegation(capCase.g, { cityId: capCase.city.id, locks: { conscript: true } });
  const capRes = runCityDelegation(capCase.g, capCase.city.id);
  assert.equal(capRes.actions.length, 1, 'runs exactly 1 develop to top off agriculture then stops');
  assert.equal(capCase.city.commerce, CITY_STAT_MAX);
  assert.equal(capCase.city.agriculture, CITY_STAT_MAX);
  assert.equal(capCase.city.domesticPoints, 2, 'does not waste remaining DP once all unlocked stats are maxed');
  assert.ok(capRes.skippedReasons.includes('maxed:commerce'));
  assert.ok(capRes.skippedReasons.includes('maxed:agriculture'));

  // 4. Structured runFactionDelegation report over multi-city faction (only enabled cities execute)
  const gFac = createRebootCampaign(DATA, { playerFactionId: 3, seed: 303 });
  const jianYe = byKey(gFac.cities, 'jian_ye');
  const wuJun = byKey(gFac.cities, 'wu_jun');
  const ruXuKou = byKey(gFac.cities, 'ru_xu_kou');
  jianYe.gold = 3000;
  wuJun.gold = 3000;
  ruXuKou.gold = 3000;
  setCityDelegation(gFac, { cityId: jianYe.id, enabled: true, policy: 'prosperity' });
  setCityDelegation(gFac, { cityId: ruXuKou.id, enabled: false, policy: 'military' });

  const wuDpBefore = wuJun.domesticPoints;
  const ruxuDpBefore = ruXuKou.domesticPoints;
  const facRep = runFactionDelegation(gFac, 3, { rng: () => 0.25 });
  assert.equal(facRep.ok, true);
  assert.equal(facRep.factionId, 3);
  assert.equal(facRep.enabledCities, 1);
  assert.equal(facRep.executedCities.length, 1);
  assert.equal(facRep.executedCities[0].cityId, jianYe.id);
  assert.ok(facRep.actions.length > 0);
  assert.ok(Array.isArray(facRep.skippedReasons));
  assert.equal(wuJun.domesticPoints, wuDpBefore, 'disabled wu_jun untouched');
  assert.equal(ruXuKou.domesticPoints, ruxuDpBefore, 'disabled ru_xu_kou untouched');
});

// ============================================================================
// 3. 13-Province Inspector (Zhou Mu), Split Provinces & Edge Cases
// ============================================================================

test('13-province inspector: split province dual inspectors, batch province delegation, DP cap clamping, and dismissal/death edge cases', () => {
  const g = createRebootCampaign(DATA, { playerFactionId: 3, seed: 401 });
  assert.equal(g.provinces.length, 13, 'reboot map has exactly 13 provinces');

  // Province 8 (yang_zhou) is split between Sun Jian (fac 3: cities 21,22,23) and Yuan Shu (fac 8: city 19) + unowned cities
  const yangZhouProv = byKey(g.provinces, 'yang_zhou');
  assert.equal(yangZhouProv.id, 8);

  const sunJian = byKey(g.officers, 'sun_jian'); // in jian_ye (city 22, prov 8)
  const yuanShu = byKey(g.officers, 'yuan_shu'); // in yang_zhou (city 19, prov 8)
  const liuBei = byKey(g.officers, 'liu_bei');   // in ping_yuan (prov 4)
  const ruXuKou = byKey(g.cities, 'ru_xu_kou');
  const jianYe = byKey(g.cities, 'jian_ye');
  const wuJun = byKey(g.cities, 'wu_jun');
  const shouChun = g.cities.find((c) => c.id === 19);
  const unownedInYang = g.cities.find((c) => c.province === 8 && c.faction === NONE);
  assert.ok(unownedInYang, 'yang_zhou contains unowned cities');

  // Batch delegation refused without inspector
  assert.equal(
    applyProvinceDelegation(g, { factionId: 3, provinceId: 8, enabled: true, policy: 'prosperity' }).code,
    'no_province_inspector',
  );

  // Validation guards: wrong faction / wrong province / dead officer / battle-locked
  assert.equal(appointProvinceInspector(g, { factionId: 3, provinceId: 8, officerId: yuanShu.id }).code, 'wrong_faction');
  assert.equal(appointProvinceInspector(g, { factionId: 4, provinceId: 8, officerId: liuBei.id }).code, 'not_in_province');

  // Both factions appoint inspectors in the same split province (FREE: 0 books, 0 DP)
  const sunBooks0 = g.factions[3].strategicBooks;
  const jyDp0 = jianYe.domesticPoints;
  const apSun = appointProvinceInspector(g, { factionId: 3, provinceId: 8, officerId: sunJian.id });
  const apYuan = appointProvinceInspector(g, { factionId: 8, provinceId: 8, officerId: yuanShu.id });
  assert.equal(apSun.ok, true);
  assert.equal(apYuan.ok, true);
  assert.equal(g.factions[3].strategicBooks, sunBooks0, 'inspector appointment costs 0 strategic books');
  assert.equal(jianYe.domesticPoints, jyDp0, 'inspector appointment costs 0 domestic points');

  assert.equal(getProvinceInspectorId(g, 3, 8), sunJian.id);
  assert.equal(getProvinceInspectorId(g, 8, 8), yuanShu.id);
  assert.equal(getProvinceInspector(g, 3, 8).id, sunJian.id);
  assert.equal(getProvinceInspector(g, 8, 8).id, yuanShu.id);

  // Sun Jian batch-applies prosperity delegation across all 3 Sun Jian cities in yang_zhou ONLY
  const batchSun = applyProvinceDelegation(g, {
    factionId: 3,
    provinceId: 8,
    enabled: true,
    policy: 'prosperity',
    locks: { conscript: true },
  });
  assert.equal(batchSun.ok, true);
  assert.equal(batchSun.count, 3);
  for (const c of [ruXuKou, jianYe, wuJun]) {
    const del = getCityDelegation(g, c);
    assert.equal(del.enabled, true);
    assert.equal(del.policy, 'prosperity');
    assert.equal(del.locks.conscript, true);
  }
  assert.equal(getCityDelegation(g, shouChun).enabled, false, 'other faction city in split province untouched');
  assert.equal(getCityDelegation(g, unownedInYang).enabled, false, 'unowned city in split province untouched');

  // Yuan Shu batch-applies military delegation to his own city in yang_zhou without affecting Sun Jian
  const batchYuan = applyProvinceDelegation(g, {
    factionId: 8,
    provinceId: 8,
    enabled: true,
    policy: 'military',
  });
  assert.equal(batchYuan.ok, true);
  assert.equal(batchYuan.count, 1);
  assert.equal(getCityDelegation(g, shouChun).policy, 'military');
  assert.equal(getCityDelegation(g, jianYe).policy, 'prosperity');

  // High-politics (>=110) inspector in a county city without >=110 governor raises domesticPointsMax (never minting mid-month DP),
  // and dismissing immediately clamps down!
  const chengPu = g.officers.find((o) => o.faction === 3 && o.id !== sunJian.id);
  assert.ok(chengPu, 'Sun Jian has subordinate officer');
  chengPu.city = wuJun.id;
  wuJun.governor = sunJian.id === wuJun.governor ? NONE : wuJun.governor;
  // Make wuJun governor have pol < 110, while inspector chengPu has pol = 115
  const otherSub = g.officers.find((o) => o.faction === 3 && o.id !== sunJian.id && o.id !== chengPu.id);
  otherSub.city = wuJun.id;
  otherSub.base.pol = 70;
  wuJun.governor = otherSub.id;
  chengPu.base.pol = 115;
  chengPu.qual.pol = 'B';
  refreshFactionTurnResources(g, 3);
  assert.equal(wuJun.domesticPointsMax, 1, 'county wu_jun starts with 1 DP max before >=110 inspector');
  assert.equal(wuJun.domesticPoints, 1);

  const apHighPol = appointProvinceInspector(g, { factionId: 3, provinceId: 8, officerId: chengPu.id });
  assert.equal(apHighPol.ok, true);
  assert.equal(apHighPol.polBonusActive, true);
  assert.equal(wuJun.domesticPointsMax, 2, 'inspector >=110 pol raises stationed city cap to 2');
  assert.equal(wuJun.domesticPoints, 1, 'never mints mid-month DP on inspector appointment');

  // Next month refresh grants full 2 DP; then dismissing immediately clamps wu_jun DP back to 1!
  refreshFactionTurnResources(g, 3);
  assert.equal(wuJun.domesticPoints, 2);
  const dism = appointProvinceInspector(g, { factionId: 3, provinceId: 8, officerId: null });
  assert.equal(dism.ok, true);
  assert.equal(dism.dismissed, true);
  assert.equal(getProvinceInspectorId(g, 3, 8), NONE);
  assert.equal(wuJun.domesticPointsMax, 1);
  assert.equal(wuJun.domesticPoints, 1, 'dismissing >=110 inspector clamps mid-month DP down');

  // Inspector death edge case: dead inspector cannot apply province delegation and stale slot is pruned
  appointProvinceInspector(g, { factionId: 3, provinceId: 8, officerId: chengPu.id });
  chengPu.hp = 0;
  chengPu.status = 'dead';
  assert.equal(getProvinceInspector(g, 3, 8), null);
  const afterDeath = applyProvinceDelegation(g, { factionId: 3, provinceId: 8, enabled: false });
  assert.equal(afterDeath.ok, false);
  assert.equal(afterDeath.code, 'no_province_inspector');
  assert.equal(getProvinceInspectorId(g, 3, 8), NONE, 'stale dead inspector pruned');
  assert.equal(appointProvinceInspector(g, { factionId: 3, provinceId: 8, officerId: chengPu.id }).code, 'officer_dead');
});

// ============================================================================
// 4. Search vs Recruit Separation Integration (Manual + Delegation)
// ============================================================================

test('search/recruit separation integration: hidden artifact & undiscovered ronin discovery, symmetric recruit preview, and delegation integration', () => {
  const g = createRebootCampaign(DATA, { playerFactionId: 3, seed: 501 });
  const jianYe = byKey(g.cities, 'jian_ye');
  const sunJian = byKey(g.officers, 'sun_jian');
  const yuFan = byKey(g.officers, 'yu_fan');

  assert.equal(yuFan.status, 'undiscovered');
  assert.equal(yuFan.city, jianYe.id);
  const hiddenBefore = getHiddenCityArtifacts(g, jianYe).length;
  assert.ok(hiddenBefore > 0, 'jian_ye starts with hidden artifacts');

  // Manual search discovers undiscovered officer yu_fan
  jianYe.domesticPoints = 3;
  const s1 = searchCity(g, { cityId: jianYe.id, officerId: sunJian.id, rng: () => 0.01 });
  assert.equal(s1.ok, true);
  assert.ok(s1.found === 'officer_discovered' || s1.found === 'officer_joined');
  if (s1.found === 'officer_discovered') {
    assert.equal(yuFan.status, 'ronin');
    // Symmetric recruit preview & resolution
    const prev = previewRecruit(g, { cityId: jianYe.id, officerId: sunJian.id, targetOfficerId: yuFan.id });
    assert.equal(prev.ok, true);
    assert.ok(prev.p >= PROB_MIN && prev.p <= PROB_MAX);

    const recFail = recruitOfficer(g, { cityId: jianYe.id, officerId: sunJian.id, targetOfficerId: yuFan.id, rng: () => 0.99 });
    assert.equal(recFail.ok, true);
    assert.equal(recFail.recruited, false);
    assert.equal(yuFan.status, 'ronin', 'failed recruit preserves ronin');

    const recOk = recruitOfficer(g, { cityId: jianYe.id, officerId: sunJian.id, targetOfficerId: yuFan.id, rng: () => 0.01 });
    assert.equal(recOk.ok, true);
    assert.equal(recOk.recruited, true);
    assert.equal(yuFan.faction, 3);
  }

  // Delegation discovers hidden artifact when develop/conscript are locked, then recruits a reachable ronin!
  for (const o of g.officers) {
    if (o.city === jianYe.id && o.status === 'undiscovered') o.status = 'future';
  }
  const roninTarget = byKey(g.officers, 'yi_ji');
  roninTarget.faction = NONE;
  roninTarget.status = 'ronin';
  roninTarget.discovered = true;
  roninTarget.city = jianYe.id;

  setCityDelegation(g, {
    cityId: jianYe.id,
    enabled: true,
    policy: 'balanced',
    locks: {
      commerce: true,
      agriculture: true,
      flood: true,
      order: true,
      defense: true,
      conscript: true,
      search: false,
      recruit: false,
    },
  });
  jianYe.domesticPoints = 2;
  const delRes = runCityDelegation(g, jianYe.id, { rng: () => 0.01 });
  assert.equal(delRes.ok, true);
  assert.equal(delRes.actions.length, 2);
  assert.ok(delRes.actions.some((a) => a.item === 'recruit' && a.result.recruited === true), 'delegation recruits reachable ronin');
  assert.ok(delRes.actions.some((a) => a.item === 'search' && a.result.found === 'artifact'), 'delegation searches hidden artifact');
  assert.equal(getHiddenCityArtifacts(g, jianYe).length, hiddenBefore - 1);
  assert.equal(roninTarget.faction, 3);
  assert.equal(validateArtifactInvariants(g).ok, true);
});

// ============================================================================
// 5. 150-Scale Diplomacy: Alliance (12 Months, Zero 8-bit Wrap) & Break Alliance
// ============================================================================

test('150-scale diplomacy ally & breakAlliance: exact formula, gift/aura/relation mods, zero 8-bit wrap, 12-month duration, and breach penalties', () => {
  const g = createRebootCampaign(DATA, { playerFactionId: 4, seed: 601 });
  const liuBei = byKey(g.officers, 'liu_bei');       // fac 4, cha=142, int=98
  const gongsun = byKey(g.officers, 'gongsun_zan');  // fac 7, comrade with liu_bei (+8)
  const caoCao = byKey(g.officers, 'cao_cao');       // fac 2, cha=137, int=130
  const yuanShao = byKey(g.officers, 'yuan_shao');   // fac 1, rival with cao_cao (-10)
  const dongZhuo = byKey(g.officers, 'dong_zhuo');   // fac 0, cha=26, int=73
  const pingYuan = byKey(g.cities, 'ping_yuan');
  const yanZhou = byKey(g.cities, 'yan_zhou');

  // 1. Zero 8-bit wraparound: Dong Zhuo (cha=26) proposing alliance to Cao Cao (int=130, cha=137) stays clamped at PROB_MIN (10)
  const dzPrev = previewAlly(g, { factionId: 0, targetFactionId: 2, envoyId: dongZhuo.id });
  assert.equal(dzPrev.ok, true);
  assert.equal(dzPrev.p, PROB_MIN, 'low-cha Dong Zhuo clamps cleanly to 10%, never wraps 8-bit');
  assert.ok(dzPrev.rawP < PROB_MIN);

  // 2. Preview matches exact ruleset previewCheck formula
  const lbPrev = previewAlly(g, { factionId: 4, targetFactionId: 7, envoyId: liuBei.id });
  assert.equal(lbPrev.ok, true);
  assert.ok(lbPrev.modifiers.relationMod > 0, 'comrade relation Liu Bei <-> Gongsun Zan adds positive mod');
  const manualFormula = previewCheck(lbPrev.params);
  assert.equal(lbPrev.p, manualFormula.p);
  assert.equal(lbPrev.params.atkMain, effStat(g, liuBei, 'cha'));
  assert.equal(lbPrev.params.atkSub, effStat(g, liuBei, 'int'));
  assert.equal(lbPrev.params.defMain, effStat(g, gongsun, 'int'));
  assert.equal(lbPrev.params.defSub, effStat(g, gongsun, 'cha'));

  // Rival penalty: Cao Cao <-> Yuan Shao has negative relationMod
  const rivalPrev = previewAlly(g, { factionId: 2, targetFactionId: 1, envoyId: caoCao.id });
  assert.equal(rivalPrev.ok, true);
  assert.ok(rivalPrev.modifiers.relationMod < 0, 'rival Cao Cao <-> Yuan Shao penalizes alliance');

  // 3. Gift sincerity bonus bounded safely at MAX_GIFT_MOD & deducted from envoy's city on attempt
  pingYuan.gold = 5000;
  pingYuan.rice = 5000;
  const giftPrev = previewAlly(g, {
    factionId: 4,
    targetFactionId: 2,
    envoyId: liuBei.id,
    giftGold: 500,
    giftRice: 600,
  });
  assert.equal(giftPrev.ok, true);
  assert.equal(giftPrev.modifiers.giftMod, 16); // 5*2 + 3*2 = 16
  const hugeGiftPrev = previewAlly(g, {
    factionId: 4,
    targetFactionId: 2,
    envoyId: liuBei.id,
    giftGold: 4000,
    giftRice: 4000,
  });
  assert.equal(hugeGiftPrev.modifiers.giftMod, MAX_GIFT_MOD, 'gift sincerity modifier bounded safely');

  // 4. Imperial seal faction aura counted ONCE even when worn by envoy, and stacks with personal diplo item
  const seal = DATA.items.find((it) => it.key === 'art_imperial_seal');
  const guiguzi = DATA.items.find((it) => it.key === 'art_guiguzi');
  g.artifacts[seal.id].holderType = 'city';
  g.artifacts[seal.id].holderId = yanZhou.id;
  g.artifacts[seal.id].discovered = true;
  g.artifacts[guiguzi.id].holderType = 'city';
  g.artifacts[guiguzi.id].holderId = yanZhou.id;
  g.artifacts[guiguzi.id].discovered = true;

  const beforeAura = previewAlly(g, { factionId: 2, targetFactionId: 1, envoyId: caoCao.id });
  assert.equal(equipArtifact(g, { officerId: caoCao.id, artifactId: seal.id }).ok, true);
  const withSeal = previewAlly(g, { factionId: 2, targetFactionId: 1, envoyId: caoCao.id });
  assert.equal(withSeal.modifiers.factionAuraBonus, 12);
  assert.equal(withSeal.modifiers.itemBonus, 0, 'imperial_aura is never double-counted as personal item bonus');
  assert.equal(withSeal.params.mod - beforeAura.params.mod, 12);

  assert.equal(equipArtifact(g, { officerId: caoCao.id, artifactId: guiguzi.id }).ok, true);
  const withSealAndBook = previewAlly(g, { factionId: 2, targetFactionId: 1, envoyId: caoCao.id });
  assert.equal(withSealAndBook.modifiers.itemBonus, 10);
  assert.equal(withSealAndBook.modifiers.factionAuraBonus, 12);

  // 5. Propose two alliances (Liu Bei <-> Gongsun Zan and Liu Bei <-> Cao Cao): costs 1 book each, 0 DP, 12 months duration
  g.factions[4].strategicBooks = 3;
  const dpBefore = pingYuan.domesticPoints;
  const goldBefore = pingYuan.gold;
  const riceBefore = pingYuan.rice;

  const ally1 = proposeAlliance(g, {
    factionId: 4,
    targetFactionId: 7,
    envoyId: liuBei.id,
    giftGold: 200,
    giftRice: 400,
    rng: () => 0.01,
  });
  assert.equal(ally1.ok, true);
  assert.equal(ally1.accepted, true);
  assert.equal(ally1.alliance.a, 4);
  assert.equal(ally1.alliance.b, 7);
  assert.equal(ally1.alliance.monthsLeft, ALLIANCE_DURATION);
  assert.equal(areAllied(g, 4, 7), true);
  assert.equal(areAllied(g, 7, 4), true);
  assert.equal(pingYuan.gold, goldBefore - 200);
  assert.equal(pingYuan.rice, riceBefore - 400);
  assert.equal(g.factions[4].strategicBooks, 2);
  assert.equal(pingYuan.domesticPoints, dpBefore, 'diplomacy consumes 0 domestic points');
  assert.ok(ally1.xpResult.gainedXp > 0);

  // Refuses duplicate alliance without spending a strategic book
  const dupAlly = proposeAlliance(g, { factionId: 4, targetFactionId: 7, envoyId: liuBei.id, rng: () => 0.01 });
  assert.equal(dupAlly.ok, false);
  assert.equal(dupAlly.code, 'already_allied');
  assert.equal(g.factions[4].strategicBooks, 2);

  // Form second alliance: Liu Bei (4) <-> Cao Cao (2) (canonicalized a=2, b=4)
  const ally2 = proposeAlliance(g, { factionId: 4, targetFactionId: 2, envoyId: liuBei.id, rng: () => 0.01 });
  assert.equal(ally2.ok, true);
  assert.equal(ally2.accepted, true);
  assert.equal(ally2.alliance.a, 2);
  assert.equal(ally2.alliance.b, 4);
  assert.equal(g.factions[4].strategicBooks, 1);

  // 6. Break alliance (4 <-> 7): clears ONLY (4,7), preserves (2,4), lowers reputation & subordinate loyalty (ruler stays 100)
  const guanYu = byKey(g.officers, 'guan_yu');
  const zhangFei = byKey(g.officers, 'zhang_fei');
  guanYu.loyalty = 85;
  zhangFei.loyalty = 42; // tests clamp >= 40
  const repBefore = g.factions[4].reputation;

  const brk = breakAlliance(g, { factionId: 4, targetFactionId: 7 });
  assert.equal(brk.ok, true);
  assert.equal(areAllied(g, 4, 7), false, 'broken alliance cleared');
  assert.equal(areAllied(g, 4, 2), true, 'other alliance untouched');
  assert.equal(g.factions[4].strategicBooks, 0);
  assert.equal(g.diplomacy.breachPenalty[4], BREACH_PENALTY_AMOUNT);
  assert.equal(g.factions[4].reputation, repBefore - BREACH_REPUTATION_LOSS);
  assert.equal(liuBei.loyalty, LOYALTY_MAX, 'ruler loyalty stays 100');
  assert.ok(guanYu.loyalty < 85 && guanYu.loyalty >= 77, 'subordinate loyalty dips by 4..8');
  assert.equal(zhangFei.loyalty, LOYALTY_MIN, 'subordinate loyalty dip clamps >= 40');

  // Subsequent alliance preview reflects breachPenalty, and tickDiplomacyMonthly decays it cleanly
  const afterBreachPrev = previewAlly(g, { factionId: 4, targetFactionId: 7, envoyId: liuBei.id });
  assert.equal(afterBreachPrev.ok, true);
  assert.equal(afterBreachPrev.modifiers.breachPenalty, BREACH_PENALTY_AMOUNT);

  tickDiplomacyMonthly(g);
  assert.equal(g.diplomacy.breachPenalty[4], BREACH_PENALTY_AMOUNT - BREACH_PENALTY_DECAY);
  for (let i = 0; i < 10; i++) tickDiplomacyMonthly(g);
  assert.equal(g.diplomacy.breachPenalty[4], undefined, 'breachPenalty fully decays and cleans key');

  // 7. Alliance 12-month countdown via advanceMonth expires cleanly after 12 months
  for (let m = 0; m < ALLIANCE_DURATION - 1; m++) {
    advanceMonth(g);
    assert.equal(areAllied(g, 4, 2), true);
    assert.equal(getAlliance(g, 4, 2).monthsLeft, ALLIANCE_DURATION - 1 - m);
  }
  const expRep = advanceMonth(g);
  assert.equal(areAllied(g, 4, 2), false, 'alliance expires after 12 months');
  assert.ok(expRep.expiredAlliances.some((a) => a.a === 2 && a.b === 4));
});

// ============================================================================
// 6. 150-Scale Diplomacy: Alienate (Sow Discord) & Repeat Resistance
// ============================================================================

test('150-scale diplomacy alienate: refuses ruler, loyalty>=100 & allied faction; margin-scaled drop, scoped items, and repeat resistance', () => {
  const g = createRebootCampaign(DATA, { playerFactionId: 2, seed: 701 });
  const caoCao = byKey(g.officers, 'cao_cao');
  const dongZhuo = byKey(g.officers, 'dong_zhuo');
  const lvBu = byKey(g.officers, 'lv_bu');
  const yanZhou = byKey(g.cities, 'yan_zhou');

  g.factions[2].strategicBooks = 5;

  // Refuses ruler
  assert.equal(
    alienateOfficer(g, { factionId: 2, envoyId: caoCao.id, targetOfficerId: dongZhuo.id }).code,
    'target_is_ruler',
  );

  // Refuses loyalty >= 100
  lvBu.loyalty = 100;
  assert.equal(
    alienateOfficer(g, { factionId: 2, envoyId: caoCao.id, targetOfficerId: lvBu.id }).code,
    'target_loyalty_immune',
  );

  // Refuses allied faction
  lvBu.loyalty = 95;
  g.diplomacy.alliances.push({ a: 0, b: 2, monthsLeft: 6, formedYear: 189, formedMonth: 0 });
  assert.equal(
    alienateOfficer(g, { factionId: 2, envoyId: caoCao.id, targetOfficerId: lvBu.id }).code,
    'target_faction_allied',
  );
  assert.equal(g.factions[2].strategicBooks, 5, 'rejected alienate burns 0 books');
  g.diplomacy.alliances = [];

  // Scoped item bonus: art_guiguzi (diplo_sow +10) boosts alienate; art_heshi_bi (diplo_recruit +10) does NOT leak into alienate
  const guiguzi = DATA.items.find((it) => it.key === 'art_guiguzi');
  const heshiBi = DATA.items.find((it) => it.key === 'art_heshi_bi');
  for (const it of [guiguzi, heshiBi]) {
    g.artifacts[it.id].holderType = 'city';
    g.artifacts[it.id].holderId = yanZhou.id;
    g.artifacts[it.id].discovered = true;
  }
  const basePrev = previewAlienate(g, { factionId: 2, envoyId: caoCao.id, targetOfficerId: lvBu.id });
  assert.equal(basePrev.ok, true);
  assert.equal(basePrev.modifiers.itemBonus, 0);
  assert.equal(basePrev.modifiers.targetRulerRelMod, 8, 'Lv Bu <-> Dong Zhuo rivalry makes sowing discord easier');

  assert.equal(equipArtifact(g, { officerId: caoCao.id, artifactId: heshiBi.id }).ok, true);
  const withHeshi = previewAlienate(g, { factionId: 2, envoyId: caoCao.id, targetOfficerId: lvBu.id });
  assert.equal(withHeshi.modifiers.itemBonus, 0, 'diplo_recruit relic does not leak into alienate');

  assert.equal(equipArtifact(g, { officerId: caoCao.id, artifactId: guiguzi.id }).ok, true);
  const withGuiguzi = previewAlienate(g, { factionId: 2, envoyId: caoCao.id, targetOfficerId: lvBu.id });
  assert.equal(withGuiguzi.modifiers.itemBonus, 10, 'art_guiguzi diplo_sow adds +10 to alienate');

  // Execute repeated alienations: drops loyalty by 6..18 (clamped >= 40) & escalates repeat resistance -15 / -30 / -45
  const dpBefore = yanZhou.domesticPoints;
  const a1 = alienateOfficer(g, { factionId: 2, envoyId: caoCao.id, targetOfficerId: lvBu.id, rng: () => 0.01 });
  assert.equal(a1.ok, true);
  assert.equal(a1.succeeded, true);
  const drop1 = a1.prevLoyalty - a1.loyalty;
  assert.ok(drop1 >= ALIENATE_MIN_DROP && drop1 <= ALIENATE_MAX_DROP, `drop ${drop1} in 6..18`);
  assert.equal(a1.priorUsesAfter, 1);
  assert.equal(g.factions[2].strategicBooks, 4);
  assert.equal(yanZhou.domesticPoints, dpBefore, 'alienate costs 0 domestic points');
  assert.ok(a1.xpResult.gainedXp > 0);

  const prev2 = previewAlienate(g, { factionId: 2, envoyId: caoCao.id, targetOfficerId: lvBu.id });
  assert.equal(prev2.priorUses, 1);
  assert.equal(prev2.breakdown.repeatMod, -15);

  const a2 = alienateOfficer(g, { factionId: 2, envoyId: caoCao.id, targetOfficerId: lvBu.id, rng: () => 0.01 });
  assert.equal(a2.succeeded, true);
  assert.equal(a2.priorUsesAfter, 2);
  assert.equal(previewAlienate(g, { factionId: 2, envoyId: caoCao.id, targetOfficerId: lvBu.id }).breakdown.repeatMod, -30);

  const a3 = alienateOfficer(g, { factionId: 2, envoyId: caoCao.id, targetOfficerId: lvBu.id, rng: () => 0.01 });
  assert.equal(a3.succeeded, true);
  assert.equal(a3.priorUsesAfter, 3);
  assert.equal(previewAlienate(g, { factionId: 2, envoyId: caoCao.id, targetOfficerId: lvBu.id }).breakdown.repeatMod, -45);
  assert.ok(lvBu.loyalty >= LOYALTY_MIN, 'loyalty never drops below 40');

  // Monthly decay reduces alienateResistance cleanly
  tickDiplomacyMonthly(g);
  assert.equal(previewAlienate(g, { factionId: 2, envoyId: caoCao.id, targetOfficerId: lvBu.id }).priorUses, 2);
  tickDiplomacyMonthly(g);
  tickDiplomacyMonthly(g);
  assert.equal(previewAlienate(g, { factionId: 2, envoyId: caoCao.id, targetOfficerId: lvBu.id }).priorUses, 0);
});

// ============================================================================
// 7. 150-Scale Diplomacy: Entice (Defection WITH Personal Unique Artifacts)
// ============================================================================

test('150-scale diplomacy entice: refuses loyalty>=80/ruler/allied/full garrison; on success defects WITH personal artifacts, releases office, returns soldiers, clamps loyalty, updates old governor', () => {
  const g = createRebootCampaign(DATA, { playerFactionId: 4, seed: 801 });
  const liuBei = byKey(g.officers, 'liu_bei');
  const dongZhuo = byKey(g.officers, 'dong_zhuo');
  const lvBu = byKey(g.officers, 'lv_bu');
  const pingYuan = byKey(g.cities, 'ping_yuan');
  const huLao = byKey(g.cities, 'hu_lao_guan');

  g.factions[4].strategicBooks = 4;

  // Verify Lv Bu starts with officeRank=1, soldiers=4000, and 2 unique artifacts (art_sky_piercer, art_red_hare)
  assert.equal(lvBu.faction, 0);
  assert.equal(lvBu.city, huLao.id);
  assert.equal(lvBu.officeRank, 1);
  assert.equal(lvBu.soldiers, 4000);
  const preEq = getOfficerEquippedItems(g, lvBu);
  assert.equal(preEq.weapon?.key, 'art_sky_piercer');
  assert.equal(preEq.mount?.key, 'art_red_hare');

  // Make Lv Bu governor & province inspector of hu_lao_guan to test full cleanup on defection
  huLao.governor = lvBu.id;
  g.provinceInspectors[0] = { [huLao.province]: lvBu.id };

  // Refuses ruler
  assert.equal(enticeOfficer(g, { factionId: 4, envoyId: liuBei.id, targetOfficerId: dongZhuo.id }).code, 'target_is_ruler');

  // Refuses loyalty >= 80
  lvBu.loyalty = ENTICE_MAX_TARGET_LOYALTY;
  assert.equal(enticeOfficer(g, { factionId: 4, envoyId: liuBei.id, targetOfficerId: lvBu.id }).code, 'target_loyalty_too_high');

  // Refuses allied faction
  lvBu.loyalty = 65;
  g.diplomacy.alliances.push({ a: 0, b: 4, monthsLeft: 4, formedYear: 189, formedMonth: 0 });
  assert.equal(enticeOfficer(g, { factionId: 4, envoyId: liuBei.id, targetOfficerId: lvBu.id }).code, 'target_faction_allied');
  g.diplomacy.alliances = [];

  // Refuses full garrison (15 formal cap) without burning books
  const fillers = g.officers.filter((o) => o.faction === NONE && o.status !== 'dead').slice(0, GARRISON_CAP_FORMAL);
  const savedFillers = fillers.map((o) => ({ o, faction: o.faction, city: o.city, status: o.status }));
  const currentInPy = getCityGarrisonOfficers(g, pingYuan).length;
  for (let i = 0; i < GARRISON_CAP_FORMAL - currentInPy; i++) {
    fillers[i].faction = 4;
    fillers[i].city = pingYuan.id;
    fillers[i].status = 'serving';
  }
  assert.equal(getCityGarrisonOfficers(g, pingYuan).length, GARRISON_CAP_FORMAL);
  assert.equal(enticeOfficer(g, { factionId: 4, envoyId: liuBei.id, targetOfficerId: lvBu.id }).code, 'garrison_full');
  assert.equal(g.factions[4].strategicBooks, 4, 'rejected entice burns 0 books');
  // Restore filler officers
  for (const s of savedFillers) { s.o.faction = s.faction; s.o.city = s.city; s.o.status = s.status; }

  // Also test pass garrison cap (8) enforcement
  const gPass = createRebootCampaign(DATA, { playerFactionId: 0, seed: 802 });
  const tongGuan = byKey(gPass.cities, 'tong_guan');
  const jiaXu = byKey(gPass.officers, 'jia_xu');
  jiaXu.city = tongGuan.id;
  const passFillers = gPass.officers.filter((o) => o.faction === NONE).slice(0, GARRISON_CAP_PASS);
  const curPassCount = getCityGarrisonOfficers(gPass, tongGuan).length;
  for (let i = 0; i < GARRISON_CAP_PASS - curPassCount; i++) {
    passFillers[i].faction = 0;
    passFillers[i].city = tongGuan.id;
    passFillers[i].status = 'serving';
  }
  const yuJin = byKey(gPass.officers, 'yu_jin');
  yuJin.loyalty = 60;
  assert.equal(enticeOfficer(gPass, { factionId: 0, envoyId: jiaXu.id, targetOfficerId: yuJin.id }).code, 'garrison_full');

  // Scoped item check: art_heshi_bi (diplo_recruit +10) boosts entice; art_guiguzi (diplo_sow +10) does NOT leak into entice
  const heshiBi = DATA.items.find((it) => it.key === 'art_heshi_bi');
  const guiguzi = DATA.items.find((it) => it.key === 'art_guiguzi');
  for (const it of [heshiBi, guiguzi]) {
    g.artifacts[it.id].holderType = 'city';
    g.artifacts[it.id].holderId = pingYuan.id;
    g.artifacts[it.id].discovered = true;
  }
  const prevBase = previewEntice(g, { factionId: 4, envoyId: liuBei.id, targetOfficerId: lvBu.id });
  assert.equal(prevBase.ok, true);
  assert.equal(prevBase.modifiers.itemBonus, 0);
  assert.equal(prevBase.modifiers.relWithEnemyRuler, -10, 'Lv Bu <-> Dong Zhuo rival relation detected');

  assert.equal(equipArtifact(g, { officerId: liuBei.id, artifactId: guiguzi.id }).ok, true);
  assert.equal(previewEntice(g, { factionId: 4, envoyId: liuBei.id, targetOfficerId: lvBu.id }).modifiers.itemBonus, 0);

  assert.equal(equipArtifact(g, { officerId: liuBei.id, artifactId: heshiBi.id }).ok, true);
  const prevHeshi = previewEntice(g, { factionId: 4, envoyId: liuBei.id, targetOfficerId: lvBu.id });
  assert.equal(prevHeshi.modifiers.itemBonus, 10, 'art_heshi_bi diplo_recruit adds +10 to entice');

  // Execute successful defection of Lv Bu to Liu Bei!
  const oldMpBefore = huLao.manpower;
  const entRes = enticeOfficer(g, {
    factionId: 4,
    envoyId: liuBei.id,
    targetOfficerId: lvBu.id,
    rng: () => 0.01,
  });

  assert.equal(entRes.ok, true);
  assert.equal(entRes.defected, true);
  assert.equal(entRes.fromFactionId, 0);
  assert.equal(entRes.toFactionId, 4);
  assert.equal(entRes.fromCityId, huLao.id);
  assert.equal(entRes.toCityId, pingYuan.id);
  assert.equal(entRes.releasedOfficeRank, 1);
  assert.equal(entRes.returnedManpower, 4000);
  assert.equal(g.factions[4].strategicBooks, 3);
  assert.ok(entRes.xpResult.gainedXp > 0);

  // Verify post-defection state & invariants
  assert.equal(lvBu.faction, 4);
  assert.equal(lvBu.city, pingYuan.id);
  assert.equal(lvBu.officeRank, 0, 'old office released');
  assert.equal(lvBu.soldiers, 0, 'soldiers zeroed after returning to old city');
  assert.equal(huLao.manpower, Math.min(MANPOWER_MAX, oldMpBefore + 4000), 'old soldiers returned to old city manpower');
  assert.notEqual(huLao.governor, lvBu.id, 'old city governor updated');
  assert.equal(getProvinceInspectorId(g, 0, huLao.province), NONE, 'old province inspector cleared');

  // Loyalty recalculated strictly <= computeLoyaltyCap under new ruler
  const newCap = computeLoyaltyCap(g, lvBu).cap;
  assert.ok(lvBu.loyalty <= newCap, `defected loyalty ${lvBu.loyalty} <= cap ${newCap}`);

  // Personal equipped unique artifacts defected WITH Lv Bu and 1-owner invariants remain 100% intact!
  const postEq = getOfficerEquippedItems(g, lvBu);
  assert.equal(postEq.weapon?.key, 'art_sky_piercer', 'art_sky_piercer defected with Lv Bu');
  assert.equal(postEq.mount?.key, 'art_red_hare', 'art_red_hare defected with Lv Bu');
  assert.equal(g.artifacts[16].holderType, 'officer');
  assert.equal(g.artifacts[16].holderId, lvBu.id);
  assert.equal(g.artifacts[54].holderType, 'officer');
  assert.equal(g.artifacts[54].holderId, lvBu.id);
  assert.deepEqual(entRes.carriedArtifacts.sort((a, b) => a - b), [16, 54]);
  assert.equal(validateArtifactInvariants(g).ok, true, 'global 1-owner artifact invariants intact');
});

// ============================================================================
// 8. Negative / Boundary / Battle-Lock / Insufficient-Book / JSON Save-Load
// ============================================================================

test('negative, battle-lock, insufficient-book guards, and full JSON save/load round-trip', () => {
  const g = createRebootCampaign(DATA, { playerFactionId: 4, seed: 901 });
  const pingYuan = byKey(g.cities, 'ping_yuan');
  const liuBei = byKey(g.officers, 'liu_bei');
  const lvBu = byKey(g.officers, 'lv_bu');
  lvBu.loyalty = 65;

  // 1. Battle-lock guards reject delegation, inspector appointment, and all diplomacy without spending books or DP
  const books0 = g.factions[4].strategicBooks;
  const dp0 = pingYuan.domesticPoints;
  g.inBattle = true;
  g.activeBattle = { cityId: pingYuan.id, participants: [liuBei.id] };

  setCityDelegation(g, { cityId: pingYuan.id, enabled: true, policy: 'balanced' });
  const delLocked = runCityDelegation(g, pingYuan.id);
  assert.equal(delLocked.executed, false);
  assert.ok(delLocked.skippedReasons.includes('locked_in_battle'));

  assert.equal(
    appointProvinceInspector(g, { factionId: 4, provinceId: pingYuan.province, officerId: liuBei.id }).code,
    'locked_in_battle',
  );
  assert.equal(proposeAlliance(g, { factionId: 4, targetFactionId: 7, envoyId: liuBei.id }).code, 'locked_in_battle');
  assert.equal(alienateOfficer(g, { factionId: 4, envoyId: liuBei.id, targetOfficerId: lvBu.id }).code, 'locked_in_battle');
  assert.equal(enticeOfficer(g, { factionId: 4, envoyId: liuBei.id, targetOfficerId: lvBu.id }).code, 'locked_in_battle');
  assert.equal(g.factions[4].strategicBooks, books0);
  assert.equal(pingYuan.domesticPoints, dp0);

  g.inBattle = false;
  g.activeBattle = null;

  // 2. Insufficient strategic books rejects all 4 diplomacy actions cleanly
  g.factions[4].strategicBooks = 0;
  assert.equal(
    proposeAlliance(g, { factionId: 4, targetFactionId: 7, envoyId: liuBei.id, rng: () => 0.01 }).code,
    'insufficient_strategic_books',
  );
  assert.equal(
    alienateOfficer(g, { factionId: 4, envoyId: liuBei.id, targetOfficerId: lvBu.id, rng: () => 0.01 }).code,
    'insufficient_strategic_books',
  );
  assert.equal(
    enticeOfficer(g, { factionId: 4, envoyId: liuBei.id, targetOfficerId: lvBu.id, rng: () => 0.01 }).code,
    'insufficient_strategic_books',
  );
  g.diplomacy.alliances.push({ a: 4, b: 7, monthsLeft: 10, formedYear: 189, formedMonth: 0 });
  assert.equal(breakAlliance(g, { factionId: 4, targetFactionId: 7 }).code, 'insufficient_strategic_books');
  assert.equal(areAllied(g, 4, 7), true, 'alliance stays intact when break fails on books');

  // 3. Invalid gifts / self-target / dead & ronin envoy / non-allied break / failed diplomacy roll semantics
  g.factions[4].strategicBooks = 6;
  assert.equal(previewAlly(g, { factionId: 4, targetFactionId: 4, envoyId: liuBei.id }).code, 'same_faction');
  assert.equal(previewAlly(g, { factionId: 4, targetFactionId: 2, envoyId: liuBei.id, giftGold: -10 }).code, 'invalid_amount');
  assert.equal(previewAlly(g, { factionId: 4, targetFactionId: 2, envoyId: liuBei.id, giftGold: 999999 }).code, 'insufficient_gold');
  assert.equal(breakAlliance(g, { factionId: 4, targetFactionId: 2 }).code, 'not_allied');
  assert.equal(g.factions[4].strategicBooks, 6, 'failed breakAlliance burns 0 books');

  const deadEnvoy = byKey(g.officers, 'chen_dao');
  deadEnvoy.hp = 0;
  assert.equal(previewAlly(g, { factionId: 4, targetFactionId: 2, envoyId: deadEnvoy.id }).code, 'envoy_dead');
  const roninEnvoy = byKey(g.officers, 'yi_ji');
  roninEnvoy.faction = NONE; roninEnvoy.status = 'ronin';
  assert.equal(previewAlly(g, { factionId: 4, targetFactionId: 2, envoyId: roninEnvoy.id }).code, 'wrong_faction');

  // Failed alliance roll spends 1 book & sincerity gift without forming alliance
  pingYuan.gold = 2000;
  const failAlly = proposeAlliance(g, {
    factionId: 4,
    targetFactionId: 2,
    envoyId: liuBei.id,
    giftGold: 200,
    rng: () => 0.99,
  });
  assert.equal(failAlly.ok, true);
  assert.equal(failAlly.accepted, false);
  assert.equal(areAllied(g, 4, 2), false);
  assert.equal(pingYuan.gold, 1800);
  assert.equal(g.factions[4].strategicBooks, 5);

  // Failed alienate roll spends 1 book without dropping loyalty or adding repeat resistance
  const loyBeforeFail = lvBu.loyalty;
  const failAlienate = alienateOfficer(g, { factionId: 4, envoyId: liuBei.id, targetOfficerId: lvBu.id, rng: () => 0.99 });
  assert.equal(failAlienate.ok, true);
  assert.equal(failAlienate.succeeded, false);
  assert.equal(lvBu.loyalty, loyBeforeFail);
  assert.equal(failAlienate.priorUsesAfter, 0);
  assert.equal(g.factions[4].strategicBooks, 4);

  // Failed entice roll spends 1 book without transferring officer, troops, or artifacts
  const failEntice = enticeOfficer(g, { factionId: 4, envoyId: liuBei.id, targetOfficerId: lvBu.id, rng: () => 0.99 });
  assert.equal(failEntice.ok, true);
  assert.equal(failEntice.defected, false);
  assert.equal(lvBu.faction, 0);
  assert.equal(lvBu.soldiers, 4000);
  assert.equal(g.factions[4].strategicBooks, 3);

  // Inspector >=110 pol stationed in a pass never inflates pass domestic points above 1 and reports polBonusActive=false
  const gPassInsp = createRebootCampaign(DATA, { playerFactionId: 3, seed: 902 });
  const ruXu = byKey(gPassInsp.cities, 'ru_xu_kou');
  const sj = byKey(gPassInsp.officers, 'sun_jian');
  sj.city = ruXu.id;
  sj.base.pol = 120;
  sj.qual.pol = 'B';
  const passInspRes = appointProvinceInspector(gPassInsp, { factionId: 3, provinceId: ruXu.province, officerId: sj.id });
  assert.equal(passInspRes.ok, true);
  assert.equal(passInspRes.polBonusActive, false, 'pass inspector never claims polBonusActive=true');
  assert.equal(computeCityDomesticPoints(gPassInsp, ruXu), 1, 'pass DP stays strictly 1 even with >=110 pol inspector');
  assert.equal(ruXu.domesticPointsMax, 1);

  // Entice old city manpower clamps cleanly at MANPOWER_MAX (99,999)
  const gClamp = createRebootCampaign(DATA, { playerFactionId: 4, seed: 903 });
  const lbC = byKey(gClamp.officers, 'liu_bei');
  const lvC = byKey(gClamp.officers, 'lv_bu');
  const hlC = byKey(gClamp.cities, 'hu_lao_guan');
  lvC.loyalty = 60;
  hlC.manpower = MANPOWER_MAX - 500;
  const clampEnt = enticeOfficer(gClamp, { factionId: 4, envoyId: lbC.id, targetOfficerId: lvC.id, rng: () => 0.01 });
  assert.equal(clampEnt.ok, true);
  assert.equal(clampEnt.defected, true);
  assert.equal(hlC.manpower, MANPOWER_MAX);
  assert.equal(clampEnt.returnedManpower, 500);
  assert.equal(validateArtifactInvariants(gClamp).ok, true);

  // 4. Full JSON save/load round-trip preserves delegation, locks, province inspectors, alliances, breachPenalty & alienateResistance
  appointProvinceInspector(g, { factionId: 4, provinceId: pingYuan.province, officerId: liuBei.id });
  setCityDelegation(g, { cityId: pingYuan.id, enabled: true, policy: 'order', locks: { conscript: true } });
  assert.equal(alienateOfficer(g, { factionId: 4, envoyId: liuBei.id, targetOfficerId: lvBu.id, rng: () => 0.01 }).ok, true);
  assert.equal(breakAlliance(g, { factionId: 4, targetFactionId: 7 }).ok, true);

  const serialized = JSON.stringify(g);
  const restored = rebindCampaignHooks(JSON.parse(serialized));

  assert.equal(getCityDelegation(restored, pingYuan.id).policy, 'order');
  assert.equal(getCityDelegation(restored, pingYuan.id).locks.conscript, true);
  assert.equal(getProvinceInspector(restored, 4, pingYuan.province).id, liuBei.id);
  assert.equal(restored.diplomacy.breachPenalty[4], BREACH_PENALTY_AMOUNT);
  assert.equal(previewAlienate(restored, { factionId: 4, envoyId: liuBei.id, targetOfficerId: lvBu.id }).priorUses, 1);
  assert.equal(validateArtifactInvariants(restored).ok, true);

  // Delegation & diplomacy continue working identically after restore
  const postLoadDel = runFactionDelegation(restored, 4);
  assert.equal(postLoadDel.ok, true);
  assert.equal(tickDiplomacyMonthly(restored).ok, true);
  assert.equal(restored.diplomacy.breachPenalty[4], BREACH_PENALTY_AMOUNT - BREACH_PENALTY_DECAY);
});

// ============================================================================
// 9. Adversarial Review Regression Suite (Blockers, Minors & Nits)
// ============================================================================

test('regression delegation: pass city prioritizes defense under balanced & prosperity, rice=undefined/NaN reserve floor, search int+0.5*cha, non-mutating getCityDelegation, ownership guards, and conscript clamping', () => {
  // 1. BLOCKER 2: Pass city prioritizes defense under balanced & prosperity even when order < 450 & commerce/agri are low
  for (const policy of ['balanced', 'prosperity']) {
    const gPass = createRebootCampaign(DATA, { playerFactionId: 0, seed: 910 });
    const huLao = byKey(gPass.cities, 'hu_lao_guan');
    assert.equal(huLao.isPass, true);
    huLao.commerce = 100;
    huLao.agriculture = 100;
    huLao.flood = 100;
    huLao.order = 250; // < 450: must NOT steal pass DP via order urgency boost
    huLao.defense = 880; // still < 999
    huLao.gold = 3000;
    huLao.rice = 3000;
    huLao.domesticPoints = 1;
    huLao.domesticPointsMax = 1;
    for (const o of gPass.officers) {
      if (o.city === huLao.id && o.faction === NONE) o.status = 'future';
    }
    for (const rec of Object.values(gPass.artifacts)) {
      if (rec.holderType === 'hidden' && rec.holderId === huLao.id) rec.holderType = 'city';
    }
    setCityDelegation(gPass, { cityId: huLao.id, enabled: true, policy });
    const res = runCityDelegation(gPass, huLao.id);
    assert.equal(res.ok, true);
    assert.equal(res.actions.length, 1);
    assert.equal(res.actions[0].item, 'defense', `pass city under ${policy} must prioritize defense over order/commerce`);
    assert.ok(huLao.defense > 880);
    assert.equal(huLao.order, 250);
    assert.equal(huLao.commerce, 100);
  }

  // Once defense is maxed on a pass city, other unlocked stats can still develop
  const gPassMax = createRebootCampaign(DATA, { playerFactionId: 0, seed: 911 });
  const huLaoMax = byKey(gPassMax.cities, 'hu_lao_guan');
  huLaoMax.defense = CITY_STAT_MAX;
  huLaoMax.commerce = 200;
  huLaoMax.agriculture = 200;
  huLaoMax.gold = 3000;
  huLaoMax.domesticPoints = 1;
  for (const o of gPassMax.officers) {
    if (o.city === huLaoMax.id && o.faction === NONE) o.status = 'future';
  }
  for (const rec of Object.values(gPassMax.artifacts)) {
    if (rec.holderType === 'hidden' && rec.holderId === huLaoMax.id) rec.holderType = 'city';
  }
  setCityDelegation(gPassMax, { cityId: huLaoMax.id, enabled: true, policy: 'prosperity' });
  const passMaxRes = runCityDelegation(gPassMax, huLaoMax.id);
  assert.equal(passMaxRes.actions.length, 1);
  assert.ok(['commerce', 'agriculture'].includes(passMaxRes.actions[0].item), 'unlocked stats run after pass defense maxes');

  // 2. BLOCKER 5 + NIT 5: city.rice = undefined / NaN respects rice reserve floor on conscript,
  //    computeDelegationReserveFloor exposes sanitized rice, and negative reserveMonths falls back to default while 0 stays 0
  for (const badRice of [undefined, Number.NaN]) {
    const mil = setupNeutralPolicyCity('military');
    const milGar = getCityGarrisonOfficers(mil.g, mil.city);
    for (const o of milGar) o.soldiers = 0;
    milGar[0].soldiers = 10000; // rice upkeep = 30/mo -> 2-month riceReserve = 60
    mil.city.rice = badRice;
    mil.city.gold = 5000;

    const floor = computeDelegationReserveFloor(mil.g, mil.city);
    assert.equal(floor.rice, 0, 'sanitized floor.rice is 0 for undefined/NaN');
    assert.equal(floor.riceReserve, 60);
    assert.equal(floor.availableRice, 0);

    const milRes = runCityDelegation(mil.g, mil.city.id);
    assert.equal(milRes.ok, true);
    assert.ok(
      milRes.actions.every((a) => a.item !== 'conscript'),
      `conscript must be skipped when city.rice is ${String(badRice)}`,
    );
    assert.ok(milRes.skippedReasons.includes('upkeep_reserve_floor'));

    const negFloor = computeDelegationReserveFloor(mil.g, mil.city, { reserveMonths: -3 });
    assert.equal(negFloor.reserveMonths, DEFAULT_UPKEEP_RESERVE_MONTHS, 'negative reserveMonths falls back to default');
    const zeroFloor = computeDelegationReserveFloor(mil.g, mil.city, { reserveMonths: 0 });
    assert.equal(zeroFloor.reserveMonths, 0, 'explicit 0 reserveMonths stays 0');
    assert.equal(zeroFloor.riceReserve, 0);
  }

  // 3. MINOR 1 + NIT 2: search officer scoring uses effInt + effCha * 0.5, and non-serving officers are excluded
  const gSearch = createRebootCampaign(DATA, { playerFactionId: 4, seed: 912 });
  const py = byKey(gSearch.cities, 'ping_yuan');
  const lb = byKey(gSearch.officers, 'liu_bei');
  const gy = byKey(gSearch.officers, 'guan_yu');
  const zf = byKey(gSearch.officers, 'zhang_fei');
  const jy = byKey(gSearch.officers, 'jian_yong');
  // Clear artifacts/items so base stats directly control effStat
  for (const o of getCityGarrisonOfficers(gSearch, py)) {
    o.base.int = 50;
    o.base.cha = 50;
    o.qual.int = 'S';
    o.qual.cha = 'S';
    o.artifacts = { weapon: null, armor: null, mount: null, book: null, relic: null };
    o.stdWeapon = null;
    o.stdArmor = null;
  }
  for (const rec of Object.values(gSearch.artifacts)) {
    if (rec.holderType === 'officer' && getCityGarrisonOfficers(gSearch, py).some((o) => o.id === rec.holderId)) {
      rec.holderType = 'city';
      rec.holderId = py.id;
    }
  }
  // Officer A (jy): int=120, cha=70 -> int+0.5*cha = 155 (sum=190)
  // Officer B (lb): int=100, cha=100 -> int+0.5*cha = 150 (sum=200)
  jy.base.int = 120; jy.base.cha = 70;
  lb.base.int = 100; lb.base.cha = 100;
  assert.equal(
    pickBestDelegationOfficer(gSearch, py, 'search').id,
    jy.id,
    'search picks higher effInt + 0.5*effCha (155) over higher raw effInt+effCha (200)',
  );
  // Non-serving officer (status='captured') is excluded even with highest stats
  jy.status = 'captured';
  assert.equal(
    pickBestDelegationOfficer(gSearch, py, 'search').id,
    lb.id,
    'non-serving officer excluded from pickBestDelegationOfficer',
  );
  // Keep zf/gy referenced cleanly
  assert.ok(zf.id !== gy.id);

  // 4. NIT 1: getCityDelegation does not mutate city.delegation when absent
  const gRead = createRebootCampaign(DATA, { playerFactionId: 2, seed: 913 });
  const yz = byKey(gRead.cities, 'yan_zhou');
  delete yz.delegation;
  assert.equal('delegation' in yz, false);
  const snap = getCityDelegation(gRead, yz);
  assert.equal('delegation' in yz, false, 'getCityDelegation must not mutate absent city.delegation');
  assert.equal(yz.delegation, undefined);
  assert.deepEqual(snap, { cityId: yz.id, enabled: false, policy: 'balanced', locks: {} });

  // 5. NIT 6: setCityDelegation & toggleDelegationLock enforce optional factionId ownership guard
  assert.equal(
    setCityDelegation(gRead, { cityId: yz.id, factionId: 3, enabled: true }).code,
    'wrong_faction',
  );
  assert.equal(
    toggleDelegationLock(gRead, { cityId: yz.id, factionId: 'sun_jian', item: 'commerce', locked: true }).code,
    'wrong_faction',
  );
  assert.equal(
    setCityDelegation(gRead, { cityId: yz.id, factionId: 2, enabled: true, policy: 'order' }).ok,
    true,
  );
  assert.equal(
    toggleDelegationLock(gRead, { cityId: yz.id, factionId: 'cao_cao', item: 'commerce', locked: true }).ok,
    true,
  );

  // 6. NIT 4: computeSafeConscriptAmount clamps out-of-range pop, order, manpower safely
  const clampMil = setupNeutralPolicyCity('military');
  clampMil.city.pop = POP_MAX * 5;
  clampMil.city.order = CITY_STAT_MAX + 500;
  clampMil.city.manpower = -500;
  clampMil.city.gold = 9000;
  clampMil.city.rice = 9000;
  setCityDelegation(clampMil.g, {
    cityId: clampMil.city.id,
    enabled: true,
    policy: 'military',
    locks: { commerce: true, agriculture: true, flood: true, order: true, defense: true, search: true, recruit: true },
  });
  const clampMilRes = runCityDelegation(clampMil.g, clampMil.city.id);
  assert.equal(clampMilRes.ok, true);
  assert.ok(clampMilRes.actions.some((a) => a.item === 'conscript'), 'conscript succeeds cleanly after clamping pop/order/manpower');
  assert.ok(clampMil.city.pop <= POP_MAX);
  assert.ok(clampMil.city.manpower >= 0 && clampMil.city.manpower <= MANPOWER_MAX);
});

test('regression diplomacy & locks: target siege/battle locks, mid-battle breakAlliance & inspector dismissal lock, key-based areAllied, entice cleanup & relic transfer, lost-capital gift fallback, breach stacking to 48, loyalty floor & fallback consistency', () => {
  // 1. BLOCKER 1 & MINOR 4: target-city siege alienate lock, target-ruler/capital ally locks,
  //    mid-battle breakAlliance lock, target_faction_eliminated on breakAlliance, and inspector dismissal lock
  const g = createRebootCampaign(DATA, { playerFactionId: 2, seed: 920 });
  const caoCao = byKey(g.officers, 'cao_cao');
  const dongZhuo = byKey(g.officers, 'dong_zhuo');
  const lvBu = byKey(g.officers, 'lv_bu');
  const huLao = byKey(g.cities, 'hu_lao_guan');
  const luoYang = byKey(g.cities, 'luo_yang');
  const yanZhou = byKey(g.cities, 'yan_zhou');
  const sunJian = byKey(g.officers, 'sun_jian');
  const jianYe = byKey(g.cities, 'jian_ye');

  g.factions[2].strategicBooks = 8;
  lvBu.loyalty = 70;
  assert.equal(lvBu.city, huLao.id);

  // Target-city siege reserve alienate lock: Lv Bu is NOT in participants, but hu_lao_guan IS activeBattle.cityId
  g.inBattle = true;
  g.activeBattle = { cityId: huLao.id, participants: [] };
  assert.equal(
    previewAlienate(g, { factionId: 2, envoyId: caoCao.id, targetOfficerId: lvBu.id }).code,
    'locked_in_battle',
    'alienate rejects when target city is under siege even if target officer is a reserve',
  );
  assert.equal(
    alienateOfficer(g, { factionId: 2, envoyId: caoCao.id, targetOfficerId: lvBu.id, rng: () => 0.01 }).code,
    'locked_in_battle',
  );
  assert.equal(g.factions[2].strategicBooks, 8, 'rejected target-siege alienate burns 0 books');

  // Target-ruler battle ally lock: (a) target ruler in participants
  g.activeBattle = { cityId: huLao.id, participants: [dongZhuo.id] };
  assert.equal(
    previewAlly(g, { factionId: 2, targetFactionId: 0, envoyId: caoCao.id }).code,
    'locked_in_battle',
    'ally rejects when target ruler is in battle participants',
  );
  assert.equal(
    proposeAlliance(g, { factionId: 2, targetFactionId: 0, envoyId: caoCao.id, rng: () => 0.01 }).code,
    'locked_in_battle',
  );

  // Target-ruler city under siege (ruler not in participants)
  dongZhuo.city = luoYang.id;
  g.activeBattle = { cityId: luoYang.id, participants: [] };
  assert.equal(
    previewAlly(g, { factionId: 2, targetFactionId: 0, envoyId: caoCao.id }).code,
    'locked_in_battle',
    'ally rejects when target ruler city is under siege',
  );

  // Target capital under siege while target ruler is stationed elsewhere
  const changAn = byKey(g.cities, 'chang_an');
  dongZhuo.city = changAn.id;
  g.factions[0].capital = luoYang.id;
  g.activeBattle = { cityId: luoYang.id, participants: [] };
  assert.equal(
    previewAlly(g, { factionId: 2, targetFactionId: 0, envoyId: caoCao.id }).code,
    'locked_in_battle',
    'ally rejects when target capital is under siege',
  );

  // Mid-battle breakAlliance lock
  g.diplomacy.alliances.push({ a: 2, b: 3, monthsLeft: 10, formedYear: 189, formedMonth: 0 });
  g.activeBattle = { cityId: luoYang.id, participants: [] };
  assert.equal(
    breakAlliance(g, { factionId: 2, targetFactionId: 3 }).code,
    'locked_in_battle',
    'breakAlliance rejects while any battle is active',
  );
  assert.equal(areAllied(g, 2, 3), true);
  assert.equal(g.factions[2].strategicBooks, 8);

  // Inspector dismissal lock while prevInspector is in battle or stationed in besieged city
  g.inBattle = false;
  g.activeBattle = null;
  assert.equal(
    appointProvinceInspector(g, { factionId: 3, provinceId: jianYe.province, officerId: sunJian.id }).ok,
    true,
  );
  g.inBattle = true;
  g.activeBattle = { cityId: huLao.id, participants: [sunJian.id] };
  assert.equal(
    appointProvinceInspector(g, { factionId: 3, provinceId: jianYe.province, officerId: null }).code,
    'locked_in_battle',
    'inspector dismissal rejects when inspector is locked in battle',
  );
  g.activeBattle = { cityId: jianYe.id, participants: [] };
  assert.equal(
    appointProvinceInspector(g, { factionId: 3, provinceId: jianYe.province, officerId: NONE }).code,
    'locked_in_battle',
    'inspector dismissal rejects when inspector city is under siege',
  );
  assert.equal(getProvinceInspectorId(g, 3, jianYe.province), sunJian.id);

  // breakAlliance rejects eliminated target faction
  g.inBattle = false;
  g.activeBattle = null;
  g.factions[3].alive = false;
  assert.equal(
    breakAlliance(g, { factionId: 2, targetFactionId: 3 }).code,
    'target_faction_eliminated',
  );
  g.factions[3].alive = true;

  // 2. BLOCKER 4: getAlliance & areAllied resolve faction keys, mixed refs, and fallback when g.factions absent
  assert.equal(areAllied(g, 'cao_cao', 'sun_jian'), true, 'areAllied works with faction keys');
  assert.equal(areAllied(g, 'sun_jian', 2), true, 'areAllied works with mixed key and id');
  assert.equal(getAlliance(g, 'sun_jian', g.factions[2])?.monthsLeft, 10, 'getAlliance resolves key and faction object');
  assert.equal(areAllied(g, 'cao_cao', 2), false, 'same faction via key+id returns false');
  const stubNoFactions = { diplomacy: { alliances: [{ a: 1, b: 5, monthsLeft: 4 }] } };
  assert.equal(areAllied(stubNoFactions, 5, 1), true, 'falls back to numeric ids when g.factions absent');
  assert.equal(getAlliance(stubNoFactions, 1, 5)?.monthsLeft, 4);

  // 3. MINOR 2: enticeOfficer wipes ALL :targetId alienateResistance keys, resets rewardsThisMonth & morale,
  //    transfers art_imperial_seal aura & leadership artifact, and derives carriedArtifacts from canonical g.artifacts
  const gEnt = createRebootCampaign(DATA, { playerFactionId: 4, seed: 921 });
  const liuBei = byKey(gEnt.officers, 'liu_bei');
  const lvEnt = byKey(gEnt.officers, 'lv_bu');
  const hlEnt = byKey(gEnt.cities, 'hu_lao_guan');
  const seal = DATA.items.find((it) => it.key === 'art_imperial_seal');
  const dragonScale = DATA.items.find((it) => it.key === 'art_dragon_scale');

  for (const it of [seal, dragonScale]) {
    gEnt.artifacts[it.id].holderType = 'city';
    gEnt.artifacts[it.id].holderId = hlEnt.id;
    gEnt.artifacts[it.id].discovered = true;
    assert.equal(equipArtifact(gEnt, { officerId: lvEnt.id, artifactId: it.id }).ok, true);
  }
  assert.equal(getFactionAuraEffects(gEnt, 0).diploHitBonus, 12, 'Dong Zhuo holds imperial seal aura before defection');
  assert.equal(getFactionAuraEffects(gEnt, 4).diploHitBonus, 0, 'Liu Bei lacks imperial seal aura before defection');

  // Seed alienateResistance from multiple factions + another officer (must survive)
  const otherEnemy = byKey(gEnt.officers, 'hua_xiong');
  gEnt.diplomacy.alienateResistance = gEnt.diplomacy.alienateResistance ?? {};
  gEnt.diplomacy.alienateResistance[`4:${lvEnt.id}`] = 2;
  gEnt.diplomacy.alienateResistance[`2:${lvEnt.id}`] = 3;
  gEnt.diplomacy.alienateResistance[`3:${lvEnt.id}`] = 1;
  gEnt.diplomacy.alienateResistance[`2:${otherEnemy.id}`] = 2;

  lvEnt.loyalty = 58;
  lvEnt.rewardsThisMonth = 3;
  lvEnt.morale = 35;

  const leadBefore = effStat(gEnt, lvEnt, 'lead');
  const entRes = enticeOfficer(gEnt, { factionId: 4, envoyId: liuBei.id, targetOfficerId: lvEnt.id, rng: () => 0.01 });
  assert.equal(entRes.ok, true);
  assert.equal(entRes.defected, true);
  assert.equal(gEnt.diplomacy.alienateResistance[`4:${lvEnt.id}`], undefined);
  assert.equal(gEnt.diplomacy.alienateResistance[`2:${lvEnt.id}`], undefined, 'third-party alienateResistance wiped');
  assert.equal(gEnt.diplomacy.alienateResistance[`3:${lvEnt.id}`], undefined, 'all faction alienateResistance wiped');
  assert.equal(gEnt.diplomacy.alienateResistance[`2:${otherEnemy.id}`], 2, 'other officer resistance preserved');
  assert.equal(lvEnt.rewardsThisMonth, 0, 'rewardsThisMonth reset on defection');
  assert.equal(lvEnt.morale, DEFAULT_OFFICER_MORALE, 'morale reset to DEFAULT_OFFICER_MORALE on defection');
  assert.ok(entRes.carriedArtifacts.includes(seal.id), 'canonical g.artifacts reports carried art_imperial_seal');
  assert.ok(entRes.carriedArtifacts.includes(dragonScale.id), 'carriedArtifacts includes leadership armor');
  assert.equal(getFactionAuraEffects(gEnt, 0).diploHitBonus, 0, 'old faction loses imperial seal aura');
  assert.equal(getFactionAuraEffects(gEnt, 4).diploHitBonus, 12, 'new faction gains imperial seal aura');
  assert.equal(effStat(gEnt, lvEnt, 'lead'), leadBefore, 'leadership artifact bonus preserved after defection');
  assert.ok(troopCap(gEnt, lvEnt) >= 1000, 'troopCap computes cleanly with retained leadership artifact');
  assert.equal(validateArtifactInvariants(gEnt).ok, true, 'global 1-owner artifact invariants stay intact after relic defection');

  // Verify carriedArtifacts derives from canonical g.artifacts even if target.artifacts cache is missing a slot
  const bronzeTally = DATA.items.find((it) => it.key === 'art_bronze_tally');
  gEnt.artifacts[bronzeTally.id].holderType = 'city';
  gEnt.artifacts[bronzeTally.id].holderId = otherEnemy.city;
  gEnt.artifacts[bronzeTally.id].discovered = true;
  assert.equal(equipArtifact(gEnt, { officerId: otherEnemy.id, artifactId: bronzeTally.id }).ok, true);
  otherEnemy.loyalty = 55;
  otherEnemy.artifacts.relic = null; // stale cache; canonical g.artifacts still points to otherEnemy
  const entCanon = enticeOfficer(gEnt, { factionId: 4, envoyId: liuBei.id, targetOfficerId: otherEnemy.id, rng: () => 0.01 });
  assert.equal(entCanon.ok, true);
  assert.equal(entCanon.defected, true);
  assert.ok(entCanon.carriedArtifacts.includes(bronzeTally.id), 'carriedArtifacts derived from canonical g.artifacts');

  // 4. MINOR 5 + NaN/Infinity gift rejection: proposeAlliance lost-capital gift fallback
  const gGift = createRebootCampaign(DATA, { playerFactionId: 4, seed: 922 });
  const lbG = byKey(gGift.officers, 'liu_bei');
  const pyG = byKey(gGift.cities, 'ping_yuan');
  const dzFac = gGift.factions[0];
  const dzRuler = byKey(gGift.officers, 'dong_zhuo');
  const lyG = byKey(gGift.cities, 'luo_yang');
  const caG = byKey(gGift.cities, 'chang_an');
  const hlG = byKey(gGift.cities, 'hu_lao_guan');
  pyG.gold = 4000;
  pyG.rice = 4000;
  gGift.factions[4].strategicBooks = 6;

  // Reject NaN / Infinity gifts
  assert.equal(
    previewAlly(gGift, { factionId: 4, targetFactionId: 0, envoyId: lbG.id, giftGold: Number.NaN }).code,
    'invalid_amount',
  );
  assert.equal(
    previewAlly(gGift, { factionId: 4, targetFactionId: 0, envoyId: lbG.id, giftRice: Number.POSITIVE_INFINITY }).code,
    'invalid_amount',
  );
  assert.equal(
    proposeAlliance(gGift, { factionId: 4, targetFactionId: 0, envoyId: lbG.id, giftGold: Number.POSITIVE_INFINITY }).code,
    'invalid_amount',
  );

  // Case A: capital (luo_yang) lost to another faction -> credits targetRuler.city (chang_an)
  dzFac.capital = lyG.id;
  lyG.faction = 1; // captured by Yuan Shao
  dzRuler.city = caG.id;
  const lyGold0 = lyG.gold;
  const caGold0 = caG.gold;
  const caRice0 = caG.rice;
  const giftA = proposeAlliance(gGift, {
    factionId: 4,
    targetFactionId: 0,
    envoyId: lbG.id,
    giftGold: 300,
    giftRice: 400,
    rng: () => 0.99, // fail roll so we can immediately test Case B too
  });
  assert.equal(giftA.ok, true);
  assert.equal(lyG.gold, lyGold0, 'captured capital does not receive gift');
  assert.equal(caG.gold, caGold0 + 300, 'targetRuler owned city receives gift when capital is lost');
  assert.equal(caG.rice, caRice0 + 400);

  // Case B: both capital AND targetRuler.city are not owned by target faction -> credits first owned city by id
  dzRuler.city = lyG.id; // ruler city also not owned by faction 0
  const firstOwnedDz = gGift.cities.filter((c) => c.faction === 0).sort((a, b) => a.id - b.id)[0];
  assert.ok(firstOwnedDz && firstOwnedDz.id !== lyG.id && hlG.faction === 0);
  const firstGold0 = firstOwnedDz.gold;
  const firstRice0 = firstOwnedDz.rice;
  const giftB = proposeAlliance(gGift, {
    factionId: 4,
    targetFactionId: 0,
    envoyId: lbG.id,
    giftGold: 200,
    giftRice: 200,
    rng: () => 0.99,
  });
  assert.equal(giftB.ok, true);
  assert.equal(firstOwnedDz.gold, firstGold0 + 200, 'first owned city receives gift when capital & ruler city unowned');
  assert.equal(firstOwnedDz.rice, firstRice0 + 200);

  // 5. breachPenalty stacking to BREACH_PENALTY_MAX (48)
  const gBreach = createRebootCampaign(DATA, { playerFactionId: 4, seed: 923 });
  gBreach.factions[4].strategicBooks = 5;
  gBreach.diplomacy.alliances.push(
    { a: 4, b: 1, monthsLeft: 12, formedYear: 189, formedMonth: 0 },
    { a: 4, b: 2, monthsLeft: 12, formedYear: 189, formedMonth: 0 },
    { a: 4, b: 3, monthsLeft: 12, formedYear: 189, formedMonth: 0 },
  );
  assert.equal(breakAlliance(gBreach, { factionId: 4, targetFactionId: 1 }).breachPenalty, BREACH_PENALTY_AMOUNT);
  assert.equal(breakAlliance(gBreach, { factionId: 4, targetFactionId: 2 }).breachPenalty, BREACH_PENALTY_MAX);
  assert.equal(breakAlliance(gBreach, { factionId: 4, targetFactionId: 3 }).breachPenalty, BREACH_PENALTY_MAX);
  assert.equal(gBreach.diplomacy.breachPenalty[4], 48);

  // 6. MINOR 3 + NIT 3: previewAlienate consistent loyalty fallback (75) + target_loyalty_at_floor guard
  const gFloor = createRebootCampaign(DATA, { playerFactionId: 2, seed: 924 });
  const ccF = byKey(gFloor.officers, 'cao_cao');
  const lvF = byKey(gFloor.officers, 'lv_bu');
  gFloor.factions[2].strategicBooks = 5;

  // undefined / NaN loyalty falls back consistently to 75 in both previewAlienate and alienateOfficer
  lvF.loyalty = undefined;
  const undefPrev = previewAlienate(gFloor, { factionId: 2, envoyId: ccF.id, targetOfficerId: lvF.id });
  assert.equal(undefPrev.ok, true);
  assert.equal(undefPrev.targetLoyalty, 75);
  assert.equal(undefPrev.params.defSub, Math.round(75 * 1.2));
  const undefAct = alienateOfficer(gFloor, { factionId: 2, envoyId: ccF.id, targetOfficerId: lvF.id, rng: () => 0.01 });
  assert.equal(undefAct.ok, true);
  assert.equal(undefAct.prevLoyalty, 75);

  lvF.loyalty = Number.NaN;
  const nanPrev = previewAlienate(gFloor, { factionId: 2, envoyId: ccF.id, targetOfficerId: lvF.id });
  assert.equal(nanPrev.ok, true);
  assert.equal(nanPrev.targetLoyalty, 75);

  // LOYALTY_MIN (40) floor rejects without burning a strategic book
  lvF.loyalty = LOYALTY_MIN;
  const booksBeforeFloor = gFloor.factions[2].strategicBooks;
  const floorPrev = previewAlienate(gFloor, { factionId: 2, envoyId: ccF.id, targetOfficerId: lvF.id });
  assert.equal(floorPrev.ok, false);
  assert.equal(floorPrev.code, 'target_loyalty_at_floor');
  assert.equal(floorPrev.loyalty, LOYALTY_MIN);
  const floorAct = alienateOfficer(gFloor, { factionId: 2, envoyId: ccF.id, targetOfficerId: lvF.id, rng: () => 0.01 });
  assert.equal(floorAct.ok, false);
  assert.equal(floorAct.code, 'target_loyalty_at_floor');
  assert.equal(gFloor.factions[2].strategicBooks, booksBeforeFloor, 'floor-rejected alienate burns 0 books');
  assert.ok(yanZhou.id >= 0);

  // BLOCKER 3: advanceMonth(g) automatically decays breachPenalty and alienateResistance via tickDiplomacyMonthly
  const gDecay = createRebootCampaign(DATA, { playerFactionId: 4, seed: 999 });
  assert.deepEqual(gDecay.diplomacy.alienateResistance, {}, 'createRebootCampaign initializes alienateResistance');
  const lbD = byKey(gDecay.officers, 'liu_bei');
  const lvD = byKey(gDecay.officers, 'lv_bu');
  lvD.loyalty = 85;
  assert.equal(proposeAlliance(gDecay, { factionId: 4, targetFactionId: 7, envoyId: lbD.id, rng: () => 0.01 }).ok, true);
  assert.equal(breakAlliance(gDecay, { factionId: 4, targetFactionId: 7 }).ok, true);
  assert.equal(gDecay.diplomacy.breachPenalty[4], 24);
  gDecay.factions[4].strategicBooks = 3;
  assert.equal(alienateOfficer(gDecay, { factionId: 4, envoyId: lbD.id, targetOfficerId: lvD.id, rng: () => 0.01 }).ok, true);
  assert.equal(gDecay.diplomacy.alienateResistance[`4:${lvD.id}`], 1);

  const rep1 = advanceMonth(gDecay);
  assert.ok(rep1.diplomacyDecay, 'monthly report records diplomacyDecay');
  assert.equal(gDecay.diplomacy.breachPenalty[4], 20, 'breachPenalty decays -4/month via advanceMonth');
  assert.equal(gDecay.diplomacy.alienateResistance[`4:${lvD.id}`], undefined, 'alienateResistance decays and clears via advanceMonth');
  for (let i = 0; i < 5; i++) advanceMonth(gDecay);
  assert.equal(gDecay.diplomacy.breachPenalty[4], undefined, 'breachPenalty clears after 6 months');
});

test('Batch 1 regression: loyalty-cap artifacts, annual service merit, and recruit artifact bonuses work', () => {
  const g = createRebootCampaign(DATA, { playerFactionId: 2, seed: 2040 });
  const cao = byKey(g.officers, 'cao_cao');
  const cityId = cao.city;
  const sub = g.officers.find((o) => o.faction === 2 && o.city === cityId && !o.isRuler && o.id !== cao.id);
  const otherCityId = g.cities.find((c) => c.faction === 2 && c.id !== cityId)?.id ?? cityId;
  const farSub = g.officers.find((o) => o.faction === 2 && !o.isRuler && o.id !== cao.id && o.id !== sub.id) ?? sub;
  farSub.city = otherCityId;

  // Test self, city, and faction loyalty-cap artifacts cleanly one by one.
  const placeAndEquip = (key, target) => {
    const it = byKey(g.items, key);
    const rec = g.artifacts[it.id];
    const cid = target.city;
    if (rec.holderType === 'officer') {
      const prev = g.officers.find((o) => o.id === rec.holderId);
      if (prev?.artifacts) prev.artifacts[rec.slot] = null;
    }
    rec.holderType = 'city';
    rec.holderId = cid;
    rec.discovered = true;
    const r = equipArtifact(g, { officerId: target.id, artifactId: it.id, cityId: cid });
    assert.equal(r.ok, true, `equip ${key} failed: ${r.code}`);
    return it;
  };

  sub.loyalty = 80;
  sub.merit = 0;
  sub.officeRank = 0;
  const baseCap = computeLoyaltyCap(g, sub).cap;
  const baseFarCap = computeLoyaltyCap(g, farSub).cap;

  placeAndEquip('art_jade_belt', sub); // +5 self
  assert.equal(computeLoyaltyCap(g, sub).itemBonus, 5);
  assert.equal(computeLoyaltyCap(g, sub).cap, Math.min(LOYALTY_MAX, baseCap + 5));

  placeAndEquip('art_zuozhuan', sub); // +5 self (book slot)
  assert.equal(computeLoyaltyCap(g, sub).itemBonus, 10);

  placeAndEquip('art_han_gold_seal', cao); // +5 city
  assert.equal(computeLoyaltyCap(g, sub).itemBonus, 15);

  placeAndEquip('art_imperial_seal', cao); // replaces relic on cao (+8 faction; also +20 cha lifts rulerChaBonus)
  assert.equal(computeLoyaltyCap(g, sub).itemBonus, 18);
  assert.equal(computeLoyaltyCap(g, farSub).itemBonus, 8);
  assert.ok(computeLoyaltyCap(g, farSub).cap >= Math.min(LOYALTY_MAX, baseFarCap + 8));

  placeAndEquip('art_nine_bestowments', cao); // replaces relic on cao (+6 city) -> 10 self + 6 city = 16
  assert.equal(computeLoyaltyCap(g, sub).itemBonus, 16);
  assert.equal(computeLoyaltyCap(g, farSub).itemBonus ?? 0, 0);

  // Annual service merit (+20 in January for non-ruler serving officers).
  const meritBeforeJan = sub.merit;
  g.month = 11; // December -> advanceMonth ticks into January
  advanceMonth(g, { rng: () => 0.9 });
  assert.equal(g.month, 0);
  assert.equal(sub.merit, meritBeforeJan + 20, 'annual January service grants +20 merit to non-ruler');

  // art_zhanguoce, art_heshi_bi, and city-garrison art_jiaowei_qin boost previewRecruit odds.
  const gRec = createRebootCampaign(DATA, { playerFactionId: 2, seed: 2041 });
  const caoR = byKey(gRec.officers, 'cao_cao');
  const envoy = gRec.officers.find((o) => o.faction === 2 && o.city === caoR.city && o.id !== caoR.id && !o.isRuler);
  const mate = gRec.officers.find((o) => o.faction === 2 && !o.isRuler && o.id !== caoR.id && o.id !== envoy.id);
  mate.city = caoR.city;
  envoy.base.cha = 85;
  envoy.qual.cha = 'A';
  const target = gRec.officers.find((o) => o.faction === NONE && o.status === 'ronin')
    ?? gRec.officers.find((o) => o.faction === NONE && o.isAlive !== false);
  target.status = 'ronin';
  target.faction = NONE;
  target.city = caoR.city;
  target.base.int = 90;
  target.base.cha = 90;
  target.qual.int = 'A';
  target.qual.cha = 'A';

  const baseRec = previewRecruit(gRec, { cityId: caoR.city, officerId: envoy.id, targetOfficerId: target.id });
  assert.equal(baseRec.ok, true);

  const equipTo = (key, off) => {
    const it = byKey(gRec.items, key);
    const rec = gRec.artifacts[it.id];
    rec.holderType = 'city';
    rec.holderId = off.city;
    rec.discovered = true;
    assert.equal(equipArtifact(gRec, { officerId: off.id, artifactId: it.id, cityId: off.city }).ok, true);
  };
  equipTo('art_zhanguoce', envoy);
  const zgcRec = previewRecruit(gRec, { cityId: caoR.city, officerId: envoy.id, targetOfficerId: target.id });
  assert.ok(zgcRec.p > baseRec.p, 'art_zhanguoce boosts recruit preview hit odds');

  equipTo('art_heshi_bi', caoR);
  const hsRec = previewRecruit(gRec, { cityId: caoR.city, officerId: envoy.id, targetOfficerId: target.id });
  assert.ok(hsRec.p >= zgcRec.p, 'art_heshi_bi faction aura contributes to recruit odds');

  equipTo('art_jiaowei_qin', mate);
  const qinRec = previewRecruit(gRec, { cityId: caoR.city, officerId: envoy.id, targetOfficerId: target.id });
  assert.ok(qinRec.p > hsRec.p, 'city-garrison art_jiaowei_qin chaAura boosts recruit odds');
});

test('Batch 3 regression: tightened entice/ally curves, enticeResistance, post-defection loyalty floor, and delegation pop floor & commerce pivot', () => {
  // 1. Entice curve, repeat resistance & monthly decay, post-defection loyalty floor, and resistance cleanup
  const g = createRebootCampaign(DATA, { playerFactionId: 4, seed: 3101 });
  const liuBei = byKey(g.officers, 'liu_bei');
  const lvBu = byKey(g.officers, 'lv_bu');
  g.factions[4].strategicBooks = 8;

  lvBu.loyalty = 74;
  const highPrev = previewEntice(g, { factionId: 4, envoyId: liuBei.id, targetOfficerId: lvBu.id });
  assert.equal(highPrev.ok, true);
  assert.equal(highPrev.params.base, ENTICE_BASE_MOD);
  assert.equal(highPrev.params.defMain, Math.round(74 * 1.55));

  lvBu.loyalty = 54;
  const lowPrev = previewEntice(g, { factionId: 4, envoyId: liuBei.id, targetOfficerId: lvBu.id });
  assert.equal(lowPrev.ok, true);
  assert.ok(lowPrev.p > highPrev.p, 'lowering enemy loyalty via alienate materially raises entice hit chance');

  // Failed entice increments enticeResistance up to ENTICE_RESISTANCE_MAX and reduces preview odds
  const fail1 = enticeOfficer(g, { factionId: 4, envoyId: liuBei.id, targetOfficerId: lvBu.id, rng: () => 0.99 });
  assert.equal(fail1.ok, true);
  assert.equal(fail1.defected, false);
  assert.equal(g.diplomacy.enticeResistance[`4:${lvBu.id}`], 1);
  const afterFail1 = previewEntice(g, { factionId: 4, envoyId: liuBei.id, targetOfficerId: lvBu.id });
  assert.equal(afterFail1.priorUses, 1);
  assert.equal(afterFail1.breakdown.repeatMod, -15);
  assert.ok(afterFail1.p < lowPrev.p, 'enticeResistance penalizes repeated entice attempts');

  enticeOfficer(g, { factionId: 4, envoyId: liuBei.id, targetOfficerId: lvBu.id, rng: () => 0.99 });
  enticeOfficer(g, { factionId: 4, envoyId: liuBei.id, targetOfficerId: lvBu.id, rng: () => 0.99 });
  enticeOfficer(g, { factionId: 4, envoyId: liuBei.id, targetOfficerId: lvBu.id, rng: () => 0.99 });
  assert.equal(g.diplomacy.enticeResistance[`4:${lvBu.id}`], ENTICE_RESISTANCE_MAX);

  tickDiplomacyMonthly(g);
  assert.equal(g.diplomacy.enticeResistance[`4:${lvBu.id}`], ENTICE_RESISTANCE_MAX - 1, 'enticeResistance decays monthly');

  // Successful entice clamps post-defection loyalty to >= min(82, cap) and clears residual enticeResistance
  g.diplomacy.enticeResistance[`2:${lvBu.id}`] = 2;
  const okDef = enticeOfficer(g, { factionId: 4, envoyId: liuBei.id, targetOfficerId: lvBu.id, rng: () => 0.01 });
  assert.equal(okDef.ok, true);
  assert.equal(okDef.defected, true);
  assert.equal(lvBu.faction, 4);
  const newCap = computeLoyaltyCap(g, lvBu).cap;
  assert.ok(lvBu.loyalty >= Math.min(82, newCap), `post-defection loyalty ${lvBu.loyalty} >= floor ${Math.min(82, newCap)}`);
  assert.equal(g.diplomacy.enticeResistance[`4:${lvBu.id}`], undefined, 'defection clears own enticeResistance');
  assert.equal(g.diplomacy.enticeResistance[`2:${lvBu.id}`], undefined, 'defection clears third-party enticeResistance');

  // 2. Alliance curve: base -10, allyCrowdMod (-8/ally), hegemonMod (-10), and pairBreachPenalty (+20, decaying)
  const gA = createRebootCampaign(DATA, { playerFactionId: 4, seed: 3102 });
  const lbA = byKey(gA.officers, 'liu_bei');
  const ccA = byKey(gA.officers, 'cao_cao');
  const baseAlly = previewAlly(gA, { factionId: 4, targetFactionId: 2, envoyId: lbA.id });
  assert.equal(baseAlly.ok, true);
  assert.equal(baseAlly.params.base, ALLY_BASE_MOD);
  assert.equal(baseAlly.modifiers.allyCrowdMod, 0);
  assert.equal(baseAlly.modifiers.hegemonMod, 0);
  assert.equal(baseAlly.modifiers.pairBreachPenalty, 0);

  // Target faction having 2 existing alliances applies -16 allyCrowdMod
  gA.diplomacy.alliances.push({ a: 2, b: 3, monthsLeft: 12 }, { a: 2, b: 5, monthsLeft: 12 });
  const crowded = previewAlly(gA, { factionId: 4, targetFactionId: 2, envoyId: lbA.id });
  assert.equal(crowded.modifiers.allyCrowdMod, -16);
  gA.diplomacy.alliances = [];

  // Proposer holding >=8 formal cities and >=2x target triggers -10 hegemonMod
  const formalList = gA.cities.filter((c) => !c.isPass && c.tier !== 'pass');
  for (let i = 0; i < 8; i++) formalList[i].faction = 2;
  const hegPrev = previewAlly(gA, { factionId: 2, targetFactionId: 4, envoyId: ccA.id });
  assert.equal(hegPrev.ok, true);
  assert.equal(hegPrev.modifiers.hegemonMod, -10);

  // Breaking an alliance records pairBreachPenalty (+20) that decays monthly via tickDiplomacyMonthly
  gA.factions[4].strategicBooks = 3;
  gA.diplomacy.alliances.push({ a: 2, b: 4, monthsLeft: 12 });
  const br = breakAlliance(gA, { factionId: 4, targetFactionId: 2 });
  assert.equal(br.ok, true);
  assert.equal(gA.diplomacy.pairBreachPenalty['2:4'], PAIR_BREACH_PENALTY);
  const afterPairBr = previewAlly(gA, { factionId: 4, targetFactionId: 2, envoyId: lbA.id });
  assert.equal(afterPairBr.modifiers.pairBreachPenalty, PAIR_BREACH_PENALTY);
  tickDiplomacyMonthly(gA);
  assert.equal(gA.diplomacy.pairBreachPenalty['2:4'], PAIR_BREACH_PENALTY - BREACH_PENALTY_DECAY);

  // 3. Delegation formal-city population floor & rice-surplus-to-commerce pivot
  const { g: gDel, city: yz } = setupNeutralPolicyCity('balanced');
  yz.pop = 15000;
  yz.manpower = 0;
  yz.gold = 3000;
  yz.rice = 6000;
  yz.domesticPoints = 1;
  setCityDelegation(gDel, {
    cityId: yz.id,
    enabled: true,
    policy: 'balanced',
    locks: { commerce: true, agriculture: true, flood: true, order: true, defense: true, search: true, recruit: true, conscript: false },
  });
  const lowPopRes = runCityDelegation(gDel, yz.id, { rng: () => 0.5 });
  assert.equal(lowPopRes.executed, false);
  assert.ok(lowPopRes.skippedReasons.includes('low_pop_for_conscript'), 'balanced delegation protects pop < 17000 from conscription');

  // Rice-surplus (>8k) & gold-tight (<1.5k) formal city pivots toward commerce over equal-stat agriculture
  const { g: gPiv, city: yzP } = setupNeutralPolicyCity('balanced');
  yzP.commerce = 400;
  yzP.agriculture = 400;
  yzP.flood = 800;
  yzP.order = 800;
  yzP.defense = 800;
  yzP.gold = 900;
  yzP.rice = 14000;
  yzP.domesticPoints = 1;
  setCityDelegation(gPiv, {
    cityId: yzP.id,
    enabled: true,
    policy: 'balanced',
    locks: { commerce: false, agriculture: false, flood: true, order: true, defense: true, conscript: true, search: true, recruit: true },
  });
  const pivRes = runCityDelegation(gPiv, yzP.id, { rng: () => 0.5 });
  assert.equal(pivRes.executed, true);
  assert.equal(pivRes.actions[0].item, 'commerce', 'rice-surplus gold-tight city pivots domestic point to commerce');
});

test('Batch 4 regression: art_jiaowei_qin chaAura boosts ally/entice diplomacy (+4) without leaking into alienate', () => {
  const g = createRebootCampaign(DATA, { playerFactionId: 4, seed: 4101 });
  const liuBei = byKey(g.officers, 'liu_bei');
  const guanYu = byKey(g.officers, 'guan_yu');
  const lvBu = byKey(g.officers, 'lv_bu');
  lvBu.loyalty = 65;

  const baseAlly = previewAlly(g, { factionId: 4, targetFactionId: 2, envoyId: liuBei.id });
  const baseEntice = previewEntice(g, { factionId: 4, envoyId: liuBei.id, targetOfficerId: lvBu.id });
  const baseAlienate = previewAlienate(g, { factionId: 4, envoyId: liuBei.id, targetOfficerId: lvBu.id });

  const qin = byKey(g.items, 'art_jiaowei_qin');
  const qinRec = g.artifacts[qin.id];
  qinRec.holderType = 'city';
  qinRec.holderId = guanYu.city;
  qinRec.discovered = true;
  assert.equal(equipArtifact(g, { officerId: guanYu.id, artifactId: qin.id, cityId: guanYu.city }).ok, true);

  const auraAlly = previewAlly(g, { factionId: 4, targetFactionId: 2, envoyId: liuBei.id });
  const auraEntice = previewEntice(g, { factionId: 4, envoyId: liuBei.id, targetOfficerId: lvBu.id });
  const auraAlienate = previewAlienate(g, { factionId: 4, envoyId: liuBei.id, targetOfficerId: lvBu.id });

  assert.equal(auraAlly.params.mod - baseAlly.params.mod, 4, 'same-city chaAura adds +4 mod to previewAlly');
  assert.equal(auraEntice.params.mod - baseEntice.params.mod, 4, 'same-city chaAura adds +4 mod to previewEntice');
  assert.equal(auraAlienate.params.mod, baseAlienate.params.mod, 'chaAura does not leak into INT-based previewAlienate');
});

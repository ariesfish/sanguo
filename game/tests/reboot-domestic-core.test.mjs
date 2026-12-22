import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { NONE } from '../src/core/reboot/ruleset.js';
import { effStat, computeLoyaltyCap, canBeCaptured } from '../src/core/reboot/officer.js';
import { validateArtifactInvariants, getHiddenCityArtifacts, discoverHiddenArtifact } from '../src/core/reboot/items.js';
import { troopCap } from '../src/core/reboot/office.js';
import {
  CITY_STAT_MAX,
  POP_MAX,
  MANPOWER_MAX,
  GOLD_MAX,
  RICE_MAX,
  STRATEGIC_BOOKS_MAX,
  DOMESTIC_POINTS_FORMAL_MAX,
  DOMESTIC_POINTS_PASS_CAP,
  COMMAND_COST_CLASS,
  REMOVED_DOMESTIC_ACTIONS,
  getCommandCostClass,
  computeStrategicBooks,
  computeCityDomesticPoints,
  refreshFactionTurnResources,
  appointGovernor,
  getCityGovernor,
  developCity,
  maxConscriptableManpower,
  conscript,
  assignSoldiers,
  disbandSoldiers,
  estimateCityUpkeep,
  applyMonthlyUpkeep,
  searchCity,
  previewRecruit,
  recruitOfficer,
  tradeRice,
  rewardCityOfficer,
  healOfficerAtCityClinic,
  buyCityStandardItem,
  equipCityArtifact,
  unequipCityArtifact,
  appointCityOffice,
  redeployOfficer,
  transportResources,
  attemptRemovedDomesticAction,
} from '../src/core/reboot/domestic.js';
import {
  createRebootCampaign,
  rebindCampaignHooks,
  computeCityTaxGold,
  computeCityHarvestRice,
  RICE_RATE_MIN,
  RICE_RATE_MAX,
  computeTargetRiceRate,
  computeAnnualPopGrowth,
  disasterRiskAndDamage,
  rebellionRisk,
  evaluateCampaignOutcome,
  advanceMonth,
} from '../src/core/reboot/campaign.js';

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

test('campaign initialization: 9 city dimensions, zero school/treasure/sellTreasure, and clean artifact invariants', () => {
  const g = createRebootCampaign(DATA, { playerFactionId: 4, seed: 2026 });
  assert.equal(g.ruleset, 'reboot');
  assert.equal(g.cities.length, 50);
  assert.equal(g.factions.length, 12);
  assert.equal(g.officers.length, 300);

  for (const c of g.cities) {
    for (const k of ['commerce', 'agriculture', 'flood', 'order', 'defense']) {
      assert.ok(c[k] >= 0 && c[k] <= CITY_STAT_MAX, `${c.key}.${k} out of 0..999`);
    }
    assert.ok(c.pop >= 0 && c.pop <= POP_MAX);
    assert.ok(c.manpower >= 0 && c.manpower <= MANPOWER_MAX);
    assert.ok(c.gold >= 0 && c.gold <= GOLD_MAX);
    assert.ok(c.rice >= 0 && c.rice <= RICE_MAX);
    assert.equal('treasure' in c, false, 'unnamed treasure counter must not exist');
    assert.equal('school' in c.facilities, false, 'school facility must not exist');
  }

  assert.equal(validateArtifactInvariants(g).ok, true);

  // Explicitly verify removed commands are rejected
  assert.equal(getCommandCostClass('study'), 'removed');
  assert.equal(getCommandCostClass('school'), 'removed');
  assert.equal(getCommandCostClass('sellTreasure'), 'removed');
  assert.equal(REMOVED_DOMESTIC_ACTIONS.includes('study'), true);
  assert.equal(REMOVED_DOMESTIC_ACTIONS.includes('sellTreasure'), true);

  const pingYuan = byKey(g.cities, 'ping_yuan');
  const liuBei = byKey(g.officers, 'liu_bei');
  assert.equal(developCity(g, { cityId: pingYuan.id, officerId: liuBei.id, stat: 'study' }).code, 'removed_command');
  assert.equal(attemptRemovedDomesticAction('study').code, 'removed_command');
  assert.equal(attemptRemovedDomesticAction('sellTreasure').code, 'removed_command');
  assert.equal(attemptRemovedDomesticAction('sellTreasure', g, 17).code, 'artifact_unsellable');
});

test('two-tier action pools: strategic books (formal-only, cap 12), city domestic points (cap 3, pass=1), and no monthly carryover', () => {
  const g = createRebootCampaign(DATA, { playerFactionId: 2, seed: 101 });

  // Dong Zhuo owns 2 formal cities (Luoyang, Chang'an) + 3 passes (Tongguan, Hulaoguan, Wuguan) -> 2 + floor(2/4) = 2 books!
  assert.equal(computeStrategicBooks(g, 0), 2);
  // Give Dong Zhuo all 9 passes: still only 2 formal cities -> still 2 books
  for (const c of g.cities) if (c.isPass) c.faction = 0;
  assert.equal(computeStrategicBooks(g, 0), 2, 'passes never inflate strategic books');

  // Scale Cao Cao across formal city counts: 4 -> 3, 8 -> 4, 40 -> 12, 41 -> capped at 12
  const formals = g.cities.filter((c) => !c.isPass);
  const assignFormal = (facId, count) => {
    for (const c of formals) if (c.faction === facId) c.faction = NONE;
    for (let i = 0; i < count; i++) formals[i].faction = facId;
  };
  assignFormal(2, 1); assert.equal(computeStrategicBooks(g, 2), 2);
  assignFormal(2, 3); assert.equal(computeStrategicBooks(g, 2), 2);
  assignFormal(2, 4); assert.equal(computeStrategicBooks(g, 2), 3);
  assignFormal(2, 8); assert.equal(computeStrategicBooks(g, 2), 4);
  assignFormal(2, 40); assert.equal(computeStrategicBooks(g, 2), STRATEGIC_BOOKS_MAX);
  assignFormal(2, 41); assert.equal(computeStrategicBooks(g, 2), STRATEGIC_BOOKS_MAX);

  // Per-city domestic points: county(1), major/capital(2), major/capital + >=110 pol governor(3), pass ALWAYS 1
  const g2 = createRebootCampaign(DATA, { playerFactionId: 4, seed: 102 });
  const pingYuan = byKey(g2.cities, 'ping_yuan'); // county, Liu Bei pol < 110
  const luoYang = byKey(g2.cities, 'luo_yang');   // capital
  const huLao = byKey(g2.cities, 'hu_lao_guan');  // pass
  const caoCao = byKey(g2.officers, 'cao_cao');
  const yanZhou = byKey(g2.cities, 'yan_zhou');   // major, Cao Cao has pol >= 110

  assert.equal(pingYuan.tier, 'county');
  assert.equal(computeCityDomesticPoints(g2, pingYuan), 1);
  assert.equal(luoYang.tier, 'capital');
  assert.equal(computeCityDomesticPoints(g2, luoYang), 2);
  assert.ok(effStat(g2, caoCao, 'pol') >= 110, 'Cao Cao effPol >= 110');
  assert.equal(computeCityDomesticPoints(g2, yanZhou), DOMESTIC_POINTS_FORMAL_MAX);

  // Even with a 130-pol governor & inspector, a formal city caps at 3 and a pass stays strictly at 1
  const superGov = byKey(g2.officers, 'jia_xu');
  superGov.base.pol = 130;
  superGov.city = huLao.id;
  huLao.governor = superGov.id;
  assert.equal(computeCityDomesticPoints(g2, huLao), DOMESTIC_POINTS_PASS_CAP, 'pass domestic points always 1');

  g2.provinceInspectors[2] = { [yanZhou.province]: caoCao.id };
  assert.equal(computeCityDomesticPoints(g2, yanZhou), 3, 'inspector cannot stack domestic points to 4');

  // Eliminated faction -> 0 books, unowned city -> 0 domestic points
  const unownedCity = g2.cities.find((c) => c.faction === NONE);
  assert.equal(computeCityDomesticPoints(g2, unownedCity), 0);
  const gElim = createRebootCampaign(DATA, { playerFactionId: 4, seed: 103 });
  for (const c of gElim.cities) if (c.faction === 11) c.faction = NONE;
  assert.equal(computeStrategicBooks(gElim, 11), 0, 'eliminated faction with 0 cities has 0 strategic books');

  // Monthly refresh overwrites without accumulation
  const facCao = g2.factions[2];
  facCao.strategicBooks = 2;
  yanZhou.domesticPoints = 3;
  refreshFactionTurnResources(g2, 2);
  assert.equal(facCao.strategicBooks, computeStrategicBooks(g2, 2), 'strategic books never accumulate across months');
  assert.equal(yanZhou.domesticPoints, 3, 'domestic points never accumulate across months');
});

test('command cost classification: governor/reward/assign/trade/shop/artifact/office/clinic are strictly free; strategic & domestic pools isolated', () => {
  // Verify authoritative cost table
  for (const cmd of ['sortie', 'redeploy', 'transport', 'diplomacy_ally', 'diplomacy_break', 'diplomacy_alienate', 'diplomacy_entice']) {
    assert.equal(COMMAND_COST_CLASS[cmd], 'strategic');
  }
  for (const cmd of ['develop_commerce', 'develop_agriculture', 'develop_flood', 'develop_order', 'develop_defense', 'conscript', 'search', 'recruit']) {
    assert.equal(COMMAND_COST_CLASS[cmd], 'domestic');
  }
  for (const cmd of ['assign_soldiers', 'disband_soldiers', 'buy_rice', 'sell_rice', 'buy_standard_item', 'equip_artifact', 'unequip_artifact', 'reward', 'clinic', 'appoint_office', 'swap_office', 'appoint_governor', 'set_delegation', 'appoint_inspector']) {
    assert.equal(COMMAND_COST_CLASS[cmd], 'free');
  }

  const g = createRebootCampaign(DATA, { playerFactionId: 4, seed: 203 });
  const fac = g.factions[4];
  const pingYuan = byKey(g.cities, 'ping_yuan');
  const liuBei = byKey(g.officers, 'liu_bei');
  const guanYu = byKey(g.officers, 'guan_yu');
  const zhangFei = byKey(g.officers, 'zhang_fei');

  const initBooks = fac.strategicBooks;
  const initDp = pingYuan.domesticPoints;

  // 1. Appoint governor: free, limit 1/city/month; raising pol>=110 sets next-month cap without minting mid-month DP
  zhangFei.base.pol = 115;
  zhangFei.qual.pol = 'B';
  const govRes = appointGovernor(g, { cityId: pingYuan.id, officerId: zhangFei.id });
  assert.equal(govRes.ok, true);
  assert.equal(fac.strategicBooks, initBooks);
  assert.equal(pingYuan.domesticPoints, initDp, 'no mid-month DP minting (prevents artifact/redeploy DP farming)');
  assert.equal(pingYuan.domesticPointsMax, initDp + 1);
  assert.equal(govRes.takesEffectNextMonth, true);
  assert.equal(appointGovernor(g, { cityId: pingYuan.id, officerId: liuBei.id }).code, 'monthly_limit_reached');

  // Next month refresh grants the full new cap
  refreshFactionTurnResources(g, 4);
  assert.equal(pingYuan.domesticPoints, initDp + 1);
  const dpNow = pingYuan.domesticPoints;

  // 2. Assign / disband soldiers: free
  assert.equal(assignSoldiers(g, { cityId: pingYuan.id, officerId: guanYu.id, delta: 1000 }).ok, true);
  assert.equal(disbandSoldiers(g, { cityId: pingYuan.id, officerId: guanYu.id, amount: 500 }).ok, true);

  // 3. Buy & sell rice: free
  assert.equal(tradeRice(g, { cityId: pingYuan.id, mode: 'buy', goldAmount: 100 }).ok, true);
  assert.equal(tradeRice(g, { cityId: pingYuan.id, mode: 'sell', riceAmount: 100 }).ok, true);

  // 4. Buy standard item, equip/unequip artifact: free
  assert.equal(buyCityStandardItem(g, { cityId: pingYuan.id, officerId: zhangFei.id, itemId: 0 }).ok, true);
  assert.equal(unequipCityArtifact(g, { cityId: pingYuan.id, officerId: guanYu.id, slot: 'weapon' }).ok, true);
  assert.equal(equipCityArtifact(g, { cityId: pingYuan.id, officerId: guanYu.id, artifactId: 17 }).ok, true);

  // 5. Reward officer: free
  zhangFei.loyalty = 70;
  assert.equal(rewardCityOfficer(g, { cityId: pingYuan.id, officerId: zhangFei.id }).ok, true);

  // 6. Clinic heal: free (costs 50 gold)
  zhangFei.hp = 60;
  zhangFei.health = 'light_wound';
  const clinicRes = healOfficerAtCityClinic(g, { cityId: pingYuan.id, officerId: zhangFei.id });
  assert.equal(clinicRes.ok, true);
  assert.equal(zhangFei.hp, 100);

  // 7. Appoint office: free
  assert.equal(appointCityOffice(g, { factionId: 4, officerId: guanYu.id, rank: 0 }).ok, true);

  // Assert ALL 7 free categories consumed ZERO strategic books and ZERO domestic points!
  assert.equal(fac.strategicBooks, initBooks, 'free actions consume 0 strategic books');
  assert.equal(pingYuan.domesticPoints, dpNow, 'free actions consume 0 domestic points');

  // 8. Domestic action (develop) consumes 1 domestic point, 0 strategic books
  const devRes = developCity(g, { cityId: pingYuan.id, officerId: liuBei.id, stat: 'commerce' });
  assert.equal(devRes.ok, true);
  assert.ok(devRes.delta > 0);
  assert.equal(pingYuan.domesticPoints, dpNow - 1);
  assert.equal(fac.strategicBooks, initBooks);

  // 9. Strategic logistics (redeploy & transport) consume 1 strategic book, 0 domestic points, and respect enemy pass blocking
  const gCao = createRebootCampaign(DATA, { playerFactionId: 2, seed: 204 });
  const yanZhou = byKey(gCao.cities, 'yan_zhou');
  const puYang = byKey(gCao.cities, 'pu_yang');
  const yuJin = byKey(gCao.officers, 'yu_jin');
  const caoBooks = gCao.factions[2].strategicBooks;
  const yzDp = yanZhou.domesticPoints;

  const redRes = redeployOfficer(gCao, { officerId: yuJin.id, fromCityId: yanZhou.id, toCityId: puYang.id });
  assert.equal(redRes.ok, true);
  assert.equal(yuJin.city, puYang.id);
  assert.equal(gCao.factions[2].strategicBooks, caoBooks - 1);
  assert.equal(yanZhou.domesticPoints, yzDp);

  const trRes = transportResources(gCao, { fromCityId: yanZhou.id, toCityId: puYang.id, gold: 300, rice: 500, manpower: 1000 });
  assert.equal(trRes.ok, true);
  assert.equal(gCao.factions[2].strategicBooks, caoBooks - 2);

  // Enemy-controlled pass (Tongguan) blocks supply between Luoyang and Chang'an if captured by enemy
  const gDz = createRebootCampaign(DATA, { playerFactionId: 0, seed: 205 });
  const luoYang = byKey(gDz.cities, 'luo_yang');
  const changAn = byKey(gDz.cities, 'chang_an');
  const tongGuan = byKey(gDz.cities, 'tong_guan');
  tongGuan.faction = 2; // enemy holds Tongguan
  const blocked = transportResources(gDz, { fromCityId: luoYang.id, toCityId: changAn.id, gold: 200 });
  assert.equal(blocked.ok, false);
  assert.equal(blocked.code, 'no_friendly_path');
});

test('pop -> manpower -> conscript -> assign -> disband loop: bounded by ratio cap, troopCap, and 99,999 with zero negatives', () => {
  const g = createRebootCampaign(DATA, { playerFactionId: 2, seed: 301 });
  const yanZhou = byKey(g.cities, 'yan_zhou');
  const caoCao = byKey(g.officers, 'cao_cao');

  // Ensure enough room under manpower ratio cap
  yanZhou.pop = 40000;
  yanZhou.order = 600;
  yanZhou.manpower = 4000;
  yanZhou.gold = 3000;
  const popBefore = yanZhou.pop;
  const goldBefore = yanZhou.gold;
  const mpBefore = yanZhou.manpower;

  // Reject invalid step (e.g. 300)
  assert.equal(conscript(g, { cityId: yanZhou.id, officerId: caoCao.id, amount: 300 }).code, 'invalid_step');

  // Valid 1000 conscript
  const conRes = conscript(g, { cityId: yanZhou.id, officerId: caoCao.id, amount: 1000 });
  assert.equal(conRes.ok, true);
  assert.equal(conRes.recruited, 1000);
  assert.equal(yanZhou.pop, popBefore - 1000);
  assert.equal(yanZhou.manpower, mpBefore + 1000);
  assert.equal(yanZhou.gold, goldBefore - 150);
  assert.ok(yanZhou.manpower <= maxConscriptableManpower(yanZhou));

  // Empty/low-pop city cannot conjure soldiers out of thin air
  yanZhou.pop = 1200;
  yanZhou.manpower = 100;
  assert.equal(conscript(g, { cityId: yanZhou.id, officerId: caoCao.id, amount: 500 }).ok, false);

  // Assign respects officer troopCap & city manpower
  yanZhou.manpower = 20000;
  const cap = troopCap(g, caoCao);
  const asg = assignSoldiers(g, { cityId: yanZhou.id, officerId: caoCao.id, delta: 20000 });
  assert.equal(asg.ok, true);
  assert.equal(caoCao.soldiers, cap, 'assignment clamps cleanly to authoritative troopCap');
  assert.ok(yanZhou.manpower >= 0);

  // Disband returns soldiers to manpower and clamps at 99,999
  yanZhou.manpower = MANPOWER_MAX - 500;
  const disb = disbandSoldiers(g, { cityId: yanZhou.id, officerId: caoCao.id, amount: 2000 });
  assert.equal(disb.ok, true);
  assert.equal(caoCao.soldiers, cap - 2000);
  assert.equal(yanZhou.manpower, MANPOWER_MAX);
  assert.equal(disb.returnedToManpower, 500);
  assert.equal(disb.discardedAboveMax, 1500);
});

test('lightweight monthly troop upkeep: manpower pool is free, active soldiers pay 2G+3R/1k, shortages drop morale & return desertion to manpower', () => {
  const g = createRebootCampaign(DATA, { playerFactionId: 4, seed: 401 });
  const pingYuan = byKey(g.cities, 'ping_yuan');
  const officersInCity = g.officers.filter((o) => o.faction === 4 && o.city === pingYuan.id);

  // Disband everyone into manpower -> upkeep must be strictly 0!
  for (const o of officersInCity) o.soldiers = 0;
  pingYuan.manpower = 25000;
  const zeroEst = estimateCityUpkeep(g, pingYuan);
  assert.equal(zeroEst.activeSoldiers, 0);
  assert.equal(zeroEst.goldCost, 0);
  assert.equal(zeroEst.riceCost, 0);

  // Assign exactly 10,000 active soldiers across officers -> 20 gold + 30 rice per month
  officersInCity[0].soldiers = 5000;
  officersInCity[1].soldiers = 5000;
  officersInCity[0].morale = 80;
  officersInCity[1].morale = 80;
  const est = estimateCityUpkeep(g, pingYuan);
  assert.equal(est.activeSoldiers, 10000);
  assert.equal(est.goldCost, 20);
  assert.equal(est.riceCost, 30);

  pingYuan.gold = 500;
  pingYuan.rice = 500;
  const paid = applyMonthlyUpkeep(g, pingYuan);
  assert.equal(paid.ok, true);
  assert.equal(paid.goldPaid, 20);
  assert.equal(paid.ricePaid, 30);
  assert.equal(paid.shortfallRatio, 0);
  assert.equal(pingYuan.gold, 480);
  assert.equal(pingYuan.rice, 470);
  assert.equal(officersInCity[0].morale, 80);

  // Severe rice & gold shortage: deducts what's left, drops morale, returns mild desertion back into city manpower
  pingYuan.gold = 0;
  pingYuan.rice = 0;
  const mpBefore = pingYuan.manpower;
  const soldiersBefore = officersInCity[0].soldiers + officersInCity[1].soldiers;
  const starved = applyMonthlyUpkeep(g, pingYuan);
  assert.equal(starved.ok, true);
  assert.equal(starved.shortfallRatio, 1);
  assert.ok(starved.moralePenalty >= 10);
  assert.ok(officersInCity[0].morale < 80);
  assert.ok(starved.attritionReturnedToManpower > 0);
  const soldiersAfter = officersInCity[0].soldiers + officersInCity[1].soldiers;
  assert.equal(soldiersBefore - soldiersAfter, starved.attritionReturnedToManpower, 'deserted troops return to manpower without vanishing');
  assert.equal(pingYuan.manpower, mpBefore + starved.attritionReturnedToManpower);
});

test('search and recruit split: search discovers ronin/artifacts/resources; recruit previews & resolves symmetrically without erasing target on failure', () => {
  const g = createRebootCampaign(DATA, { playerFactionId: 3, seed: 501 });
  const jianYe = byKey(g.cities, 'jian_ye');
  const sunJian = byKey(g.officers, 'sun_jian');
  const yuFan = byKey(g.officers, 'yu_fan'); // search officer starting undiscovered at jian_ye (city 22), appearYear 189
  assert.equal(yuFan.status, 'undiscovered');
  assert.equal(yuFan.city, jianYe.id);

  // Force deterministic hit roll (0.01) to discover yu_fan
  jianYe.domesticPoints = 3;
  const s1 = searchCity(g, { cityId: jianYe.id, officerId: sunJian.id, rng: () => 0.01 });
  assert.equal(s1.ok, true);
  assert.ok(s1.found === 'officer_discovered' || s1.found === 'officer_joined');
  if (s1.found === 'officer_discovered') {
    assert.equal(yuFan.status, 'ronin');
    assert.equal(yuFan.faction, NONE);
  }

  // Test hidden artifact discovery in Jianye (art_zi_xing / art_jiaowei_qin are hidden in jian_ye)
  for (const o of g.officers) if (o.city === jianYe.id && o.status === 'undiscovered') o.status = 'future';
  const hiddenBefore = getHiddenCityArtifacts(g, jianYe).length;
  assert.ok(hiddenBefore > 0, 'jian_ye has hidden artifacts');
  const sArt = searchCity(g, { cityId: jianYe.id, officerId: sunJian.id, rng: () => 0.01 });
  assert.equal(sArt.ok, true);
  assert.equal(sArt.found, 'artifact');
  assert.equal(getHiddenCityArtifacts(g, jianYe).length, hiddenBefore - 1);
  assert.equal(validateArtifactInvariants(g).ok, true);

  // Recruit split: place a discovered ronin in adjacent unowned city (chai_sang or jian_ye), preview, fail once (target persists), succeed next!
  const target = byKey(g.officers, 'yi_ji');
  target.faction = NONE;
  target.status = 'ronin';
  target.discovered = true;
  target.city = jianYe.id;

  const preview = previewRecruit(g, { cityId: jianYe.id, officerId: sunJian.id, targetOfficerId: target.id });
  assert.equal(preview.ok, true);
  assert.ok(preview.p >= 10 && preview.p <= 90, 'recruit uses symmetric 10..90 ruleset probability');

  jianYe.domesticPoints = 3;
  const failRec = recruitOfficer(g, { cityId: jianYe.id, officerId: sunJian.id, targetOfficerId: target.id, rng: () => 0.99 });
  assert.equal(failRec.ok, true);
  assert.equal(failRec.recruited, false);
  assert.equal(failRec.targetRemainsRonin, true);
  assert.equal(target.status, 'ronin', 'failed recruit does not erase ronin officer');

  const okRec = recruitOfficer(g, { cityId: jianYe.id, officerId: sunJian.id, targetOfficerId: target.id, rng: () => 0.01 });
  assert.equal(okRec.ok, true);
  assert.equal(okRec.recruited, true);
  assert.equal(target.faction, 3);
  assert.equal(target.city, jianYe.id);
  assert.equal(target.status, 'serving');
  assert.ok(target.loyalty >= 55 && target.loyalty <= 100);
});

test('monthly cycle: taxes/harvest/pop growth, 0-999 flood/order curves, health settlement, auto-join, ageless vs lifespan, unification score, and save/load hook rebind', () => {
  const g = createRebootCampaign(DATA, { playerFactionId: 4, seed: 601, ageless: false });

  // 1. Check 0-999 disaster & rebellion curves
  const lowFlood = disasterRiskAndDamage({ flood: 0 }, 'flood');
  const maxFlood = disasterRiskAndDamage({ flood: 999 }, 'flood');
  assert.ok(lowFlood.chance > maxFlood.chance && maxFlood.chance > 0, 'flood=999 lowers chance but never absolute 0');
  assert.ok(lowFlood.severity === 1 && maxFlood.severity >= 0.1, 'flood=999 keeps >=10% residual damage floor');
  assert.equal(rebellionRisk({ faction: 0, order: 450 }), 0);
  assert.equal(rebellionRisk({ faction: 0, order: 999 }), 0);
  assert.ok(rebellionRisk({ faction: 0, order: 100 }) > 0.1);

  // Tax/harvest sanity: medium formal city sustainably supports 10k-20k troops without overflowing 999999
  const luoYang = byKey(g.cities, 'luo_yang');
  const tax = computeCityTaxGold(luoYang);
  const harvest = computeCityHarvestRice(luoYang);
  assert.ok(tax >= 1500 && tax <= 5000, `luo_yang single tax ${tax} in realistic range`);
  assert.ok(harvest >= 3000 && harvest <= 10000, `luo_yang autumn harvest ${harvest} in realistic range`);
  assert.ok(computeAnnualPopGrowth(luoYang) > 0);

  // 2. Advance 36 months (189.01 -> 192.01): hits March taxes, Sept harvest, Jan pop growth, health ticks, and 192 Zhou Yu auto-join!
  const zhouYu = byKey(g.officers, 'zhou_yu');
  assert.equal(zhouYu.status, 'future');
  assert.equal(zhouYu.appearYear, 192);

  let sawTax = false;
  let sawHarvest = false;
  let sawPop = false;
  let sawHealth = false;
  let sawZhouYu = false;

  for (let i = 0; i < 36; i++) {
    const rep = advanceMonth(g);
    if (rep.taxes.length > 0) sawTax = true;
    if (rep.harvest.length > 0) sawHarvest = true;
    if (rep.population.length > 0) sawPop = true;
    if (rep.health.length > 0) sawHealth = true;
    if (rep.arrivals.some((a) => a.key === 'zhou_yu')) sawZhouYu = true;
  }

  assert.equal(g.year, 192);
  assert.equal(g.month, 0);
  assert.equal(sawTax, true, 'tax reports generated');
  assert.equal(sawHarvest, true, 'autumn harvest reports generated');
  assert.equal(sawPop, true, 'annual population growth reports generated');
  assert.equal(sawHealth, true, 'monthly health/illness events settled');
  assert.equal(sawZhouYu, true, 'Zhou Yu auto-joined in 192');
  assert.equal(zhouYu.faction, 3, 'Zhou Yu joined Sun Jian');
  assert.equal(zhouYu.status, 'serving');
  assert.equal(validateArtifactInvariants(g).ok, true);

  // 3. Natural lifespan vs ageless option
  const gAge = createRebootCampaign(DATA, { playerFactionId: 4, seed: 700, ageless: false });
  const taoQian = byKey(gAge.officers, 'tao_qian');
  taoQian.deathYear = 190;
  gAge.year = 189;
  gAge.month = 11; // Next advance crosses into 190 January
  const ageRep = advanceMonth(gAge, { rng: () => 0.01 });
  assert.ok(ageRep.deaths.some((d) => d.key === 'tao_qian'), 'non-ageless officer dies past deathYear');
  assert.equal(taoQian.hp, 0);
  assert.ok(ageRep.successions.some((s) => s.factionId === 10 && s.oldRulerId === taoQian.id), 'ruler death triggers succession');
  assert.equal(validateArtifactInvariants(gAge).ok, true);

  const gAgeless = createRebootCampaign(DATA, { playerFactionId: 4, seed: 700, ageless: true });
  const taoQian2 = byKey(gAgeless.officers, 'tao_qian');
  taoQian2.deathYear = 190;
  gAgeless.year = 189;
  gAgeless.month = 11;
  const agelessRep = advanceMonth(gAgeless, { rng: () => 0.01 });
  assert.equal(agelessRep.deaths.length, 0, 'ageless mode prevents lifespan deaths');
  assert.equal(taoQian2.hp, 100);

  // 4. Rescaled unification victory & talent score + talent depletion failure threshold
  const gWin = createRebootCampaign(DATA, { playerFactionId: 4, seed: 800 });
  for (const c of gWin.cities) c.faction = 4; // Liu Bei unifies all 50 cities (41 formal + 9 passes)
  const winOut = evaluateCampaignOutcome(gWin);
  assert.equal(winOut.ended, true);
  assert.equal(winOut.outcome, 'victory_unification');
  assert.equal(winOut.formalCitiesOwned, 41);
  assert.ok(winOut.talentScore >= 0 && winOut.talentScore <= 100);
  assert.ok(winOut.totalScore >= 0 && winOut.totalScore <= 100);

  // Leaving 1 formal city unowned does NOT trigger unification
  byKey(gWin.cities, 'luo_yang').faction = NONE;
  assert.equal(evaluateCampaignOutcome(gWin).ended, false);

  // Talent depletion failure line (300 officers -> threshold 36)
  const gDep = createRebootCampaign(DATA, { playerFactionId: 4, seed: 801 });
  let aliveLeft = 0;
  for (const o of gDep.officers) {
    if (o.faction === 4 && aliveLeft < 30) { aliveLeft++; continue; }
    o.hp = 0;
    o.status = 'dead';
  }
  const depOut = evaluateCampaignOutcome(gDep);
  assert.equal(depOut.ended, true);
  assert.equal(depOut.outcome, 'defeat_talent_depletion');
  assert.equal(depOut.threshold, 36);

  // 5. JSON save/load round-trip + rebindCampaignHooks preserves live overflow return on unequip
  const gSave = createRebootCampaign(DATA, { playerFactionId: 4, seed: 901 });
  const raw = JSON.stringify(gSave);
  const restored = rebindCampaignHooks(JSON.parse(raw));
  const gy = byKey(restored.officers, 'guan_yu');
  const py = byKey(restored.cities, 'ping_yuan');
  gy.soldiers = troopCap(restored, gy); // 6000
  const mp0 = py.manpower;
  assert.equal(unequipCityArtifact(restored, { cityId: py.id, officerId: gy.id, slot: 'weapon' }).ok, true);
  assert.equal(gy.soldiers, 5000);
  assert.equal(py.manpower, mp0 + 1000);
  assert.equal(validateArtifactInvariants(restored).ok, true);
});

test('review regressions: ruler/subordinate loyalty invariants, reward at cap, anti-DP farming, real artifact dev scopes, conscript post-order cap, summer flood, faction fall cleanup, and negative/battle guards', () => {
  const g = createRebootCampaign(DATA, { playerFactionId: 4, seed: 1001 });

  // 1. All 12 rulers start with isRuler=true, loyalty=100, and capture immunity; all 74 subordinates start <= loyaltyCap
  for (const f of g.factions) {
    const ruler = g.officers.find((o) => o.id === f.ruler);
    assert.equal(ruler.isRuler, true, `${ruler.key} must have isRuler=true`);
    assert.equal(ruler.loyalty, 100, `${ruler.key} must start at loyalty 100`);
    assert.equal(canBeCaptured(ruler), false, `${ruler.key} cannot be captured by default`);
    assert.ok(Array.isArray(f.successors), `${f.key} keeps successors table`);
  }
  for (const o of g.officers) {
    if (o.status !== 'serving' || o.isRuler) continue;
    const cap = computeLoyaltyCap(g, o).cap;
    assert.ok(o.loyalty <= cap, `${o.key} starting loyalty ${o.loyalty} > cap ${cap}`);
  }

  // 2. rewardCityOfficer never burns gold when already at loyalty cap (or on invalid baseGain/goldCost)
  const py = byKey(g.cities, 'ping_yuan');
  const lb = byKey(g.officers, 'liu_bei');
  const zf = byKey(g.officers, 'zhang_fei');
  const goldBefore = py.gold;
  const rewRuler = rewardCityOfficer(g, { cityId: py.id, officerId: lb.id });
  assert.equal(rewRuler.ok, false);
  assert.equal(rewRuler.code, 'loyalty_at_cap');
  assert.equal(py.gold, goldBefore, 'zero gold spent when target already at loyalty cap');
  assert.equal(rewardCityOfficer(g, { cityId: py.id, officerId: zf.id, goldCost: -100 }).code, 'invalid_amount');
  assert.equal(rewardCityOfficer(g, { cityId: py.id, officerId: zf.id, baseGain: 0 }).code, 'invalid_amount');

  // 3. No mid-month DP farming via redeployOfficer: moving Cao Cao out of yan_zhou clamps yan_zhou down without minting DP at pu_yang
  const yz = byKey(g.cities, 'yan_zhou');
  const pu = byKey(g.cities, 'pu_yang');
  const cc = byKey(g.officers, 'cao_cao');
  assert.equal(yz.domesticPoints, 3);
  assert.equal(pu.domesticPoints, 1);
  assert.equal(redeployOfficer(g, { officerId: cc.id, fromCityId: yz.id, toCityId: pu.id }).ok, true);
  assert.equal(yz.domesticPoints, 2, 'yan_zhou clamps down to 2 DP after >=110 governor departs');
  assert.equal(pu.domesticPoints, 1, 'pu_yang does not mint extra mid-month DP');

  // 4. Real items.json dev bonus scopes: art_guanzi (com_agr +10%, hidden in nan_pi) boosts commerce & agriculture, NOT flood
  const gDev = createRebootCampaign(DATA, { playerFactionId: 1, seed: 1002 });
  const nanPi = byKey(gDev.cities, 'nan_pi');
  const guoTu = byKey(gDev.officers, 'guo_tu');
  const guanzi = DATA.items.find((it) => it.key === 'art_guanzi');
  assert.ok(guanzi, 'art_guanzi exists');
  assert.equal(discoverHiddenArtifact(gDev, { cityId: nanPi.id, artifactId: guanzi.id }).ok, true);
  assert.equal(equipCityArtifact(gDev, { cityId: nanPi.id, officerId: guoTu.id, artifactId: guanzi.id }).ok, true);
  nanPi.domesticPoints = 3;
  nanPi.gold = 1000;
  const dCom = developCity(gDev, { cityId: nanPi.id, officerId: guoTu.id, stat: 'commerce' });
  const dFlood = developCity(gDev, { cityId: nanPi.id, officerId: guoTu.id, stat: 'flood' });
  assert.equal(dCom.bonusPct, 10, 'art_guanzi com_agr applies +10% to commerce');
  assert.equal(dFlood.bonusPct, 0, 'art_guanzi com_agr does not leak to flood');

  // 5. conscript strictly satisfies post-conscript manpower <= maxConscriptableManpower(postPop, postOrder)
  const gCon = createRebootCampaign(DATA, { playerFactionId: 2, seed: 1003 });
  const yzC = byKey(gCon.cities, 'yan_zhou');
  const ccC = byKey(gCon.officers, 'cao_cao');
  yzC.pop = 20000;
  yzC.order = 500;
  yzC.manpower = 5970;
  yzC.gold = 2000;
  const conBoundary = conscript(gCon, { cityId: yzC.id, officerId: ccC.id, amount: 500 });
  if (conBoundary.ok) {
    assert.ok(yzC.manpower <= maxConscriptableManpower(yzC), `post-conscript manpower ${yzC.manpower} > cap ${maxConscriptableManpower(yzC)}`);
  } else {
    assert.equal(conBoundary.code, 'manpower_ratio_capped');
  }

  // 6. transportResources rejects negative amounts, full destinations, and artifacts not in vault WITHOUT burning strategic books
  const gTr = createRebootCampaign(DATA, { playerFactionId: 2, seed: 1004 });
  const yzT = byKey(gTr.cities, 'yan_zhou');
  const puT = byKey(gTr.cities, 'pu_yang');
  const books0 = gTr.factions[2].strategicBooks;
  assert.equal(transportResources(gTr, { fromCityId: yzT.id, toCityId: puT.id, gold: -50 }).code, 'invalid_amount');
  puT.gold = GOLD_MAX;
  assert.equal(transportResources(gTr, { fromCityId: yzT.id, toCityId: puT.id, gold: 100 }).code, 'destination_full');
  assert.equal(transportResources(gTr, { fromCityId: yzT.id, toCityId: puT.id, artifactId: 17 }).code, 'artifact_not_in_vault');
  assert.equal(gTr.factions[2].strategicBooks, books0, 'failed transports never burn strategic books');

  // 7. buyCityStandardItem requires officer stationed in cityId
  const gShop = createRebootCampaign(DATA, { playerFactionId: 0, seed: 1005 });
  const luoY = byKey(gShop.cities, 'luo_yang');
  const huaX = byKey(gShop.officers, 'hua_xiong');
  assert.equal(buyCityStandardItem(gShop, { cityId: luoY.id, officerId: huaX.id, itemId: 0 }).code, 'not_in_city');

  // 8. Summer overlap months (June/July = 5/6) fire BOTH floods and droughts; passes are exempt from civilian rebellions
  const gDis = createRebootCampaign(DATA, { playerFactionId: 4, seed: 1006 });
  for (const c of gDis.cities) c.flood = 0;
  let floodCount = 0;
  let droughtCount = 0;
  for (let yr = 0; yr < 6; yr++) {
    gDis.month = 4;
    const r5 = advanceMonth(gDis);
    const r6 = advanceMonth(gDis);
    for (const d of [...r5.disasters, ...r6.disasters]) {
      if (d.kind === 'flood') floodCount++;
      if (d.kind === 'drought') droughtCount++;
    }
  }
  assert.ok(floodCount > 0 && droughtCount > 0, `overlap months fire both flood (${floodCount}) and drought (${droughtCount})`);
  assert.equal(rebellionRisk(byKey(gDis.cities, 'hu_lao_guan')), 0, 'military passes exempt from civilian rebellions');

  // 9. Historical succession respects factions.json.successors, sets new ruler loyalty=100 & isRuler=true, returns deceased troops to manpower,
  //    and faction fall cleans governor/DP/ruler/books/inspectors/alliances completely
  const gSuc = createRebootCampaign(DATA, { playerFactionId: 4, seed: 1007, ageless: false });
  const tq = byKey(gSuc.officers, 'tao_qian');
  const xz = byKey(gSuc.cities, 'xu_zhou');
  const cd = byKey(gSuc.officers, 'chen_deng');
  const mpBeforeDeath = xz.manpower;
  const tqSoldiers = tq.soldiers;
  tq.deathYear = 190;
  gSuc.year = 189;
  gSuc.month = 11;
  const sucRep = advanceMonth(gSuc, { rng: () => 0.01 });
  assert.equal(gSuc.factions[10].ruler, cd.id, 'Tao Qian succeeds to historical successor chen_deng');
  assert.equal(cd.isRuler, true);
  assert.equal(cd.loyalty, 100);
  assert.equal(xz.manpower, mpBeforeDeath + tqSoldiers, 'deceased officer active soldiers return to friendly city manpower');
  assert.ok(sucRep.deaths.some((d) => d.key === 'tao_qian' && d.returnedManpower === tqSoldiers));

  // Faction fall with zero remaining heirs wipes cities, governor, DP, books, inspectors, alliances cleanly
  const gFall = createRebootCampaign(DATA, { playerFactionId: 4, seed: 1008, ageless: false });
  const fac10 = gFall.factions[10];
  for (const o of gFall.officers) {
    if (o.faction === 10 && o.id !== fac10.ruler) { o.faction = NONE; o.status = 'ronin'; }
  }
  const ruler10 = gFall.officers.find((o) => o.id === fac10.ruler);
  ruler10.deathYear = 190;
  gFall.provinceInspectors[10] = { 7: ruler10.id };
  gFall.diplomacy.alliances.push({ a: 10, b: 4, monthsLeft: 6 });
  gFall.year = 189;
  gFall.month = 11;
  advanceMonth(gFall, { rng: () => 0.01 });
  assert.equal(fac10.alive, false);
  assert.equal(fac10.ruler, NONE);
  assert.equal(fac10.strategicBooks, 0);
  const xuFall = byKey(gFall.cities, 'xu_zhou');
  assert.equal(xuFall.faction, NONE);
  assert.equal(xuFall.governor, NONE);
  assert.equal(xuFall.domesticPoints, 0);
  assert.equal(10 in gFall.provinceInspectors, false);
  assert.equal(gFall.diplomacy.alliances.length, 0);
  assert.equal(validateArtifactInvariants(gFall).ok, true);

  // 10. Governor enters new month with 0/60 monthlyDomesticXp (ending-month governor_month XP settled BEFORE reset)
  const gXp = createRebootCampaign(DATA, { playerFactionId: 2, seed: 1009 });
  const ccXp = byKey(gXp.officers, 'cao_cao');
  const yzXp = byKey(gXp.cities, 'yan_zhou');
  advanceMonth(gXp);
  assert.equal(ccXp.monthlyDomesticXp, 0, 'fresh month starts with full 0/60 monthlyDomesticXp budget');
  yzXp.domesticPoints = 3;
  yzXp.gold = 1000;
  const d1 = developCity(gXp, { cityId: yzXp.id, officerId: ccXp.id, stat: 'commerce' });
  const d2 = developCity(gXp, { cityId: yzXp.id, officerId: ccXp.id, stat: 'agriculture' });
  assert.equal(d1.xpResult.gainedXp, 30);
  assert.equal(d2.xpResult.gainedXp, 30, 'governor can still earn full 60/60 domestic XP in the new month');

  // 11. Low-morale (<20) officer does not gain morale on starvation; battle-lock rejects previewRecruit & rewardCityOfficer
  const gLow = createRebootCampaign(DATA, { playerFactionId: 4, seed: 1010 });
  const pyLow = byKey(gLow.cities, 'ping_yuan');
  const gyLow = byKey(gLow.officers, 'guan_yu');
  gyLow.morale = 10;
  gyLow.soldiers = 4000;
  pyLow.gold = 0;
  pyLow.rice = 0;
  applyMonthlyUpkeep(gLow, pyLow);
  assert.equal(gyLow.morale, 10, 'starvation never raises morale from 10 up to 20');

  gLow.inBattle = true;
  gLow.activeBattle = { cityId: pyLow.id, participants: [gyLow.id] };
  assert.equal(rewardCityOfficer(gLow, { cityId: pyLow.id, officerId: gyLow.id }).code, 'locked_in_battle');
  const yiJi = byKey(gLow.officers, 'yi_ji');
  yiJi.faction = NONE; yiJi.status = 'ronin'; yiJi.city = pyLow.id;
  assert.equal(previewRecruit(gLow, { cityId: pyLow.id, officerId: gyLow.id, targetOfficerId: yiJi.id }).code, 'locked_in_battle');

  // 12. Rival unification & player elimination outcomes
  const gElim = createRebootCampaign(DATA, { playerFactionId: 4, seed: 1011 });
  byKey(gElim.cities, 'ping_yuan').faction = 2;
  assert.equal(evaluateCampaignOutcome(gElim).outcome, 'defeat_eliminated');
  for (const c of gElim.cities) c.faction = 2;
  assert.equal(evaluateCampaignOutcome(gElim).outcome, 'defeat_rival_unified');
});

test('Batch 3 regression: dynamic seasonal riceRate, low-pop recovery growth, and peacetime over-cap manpower demobilization', () => {
  // 1. Seasonal & local supply/disaster target riceRate ordering & bounds
  const calmCity = { rice: 4000, warTornMonths: 0 };
  const autumnRate = computeTargetRiceRate(calmCity, 8);
  const leanRate = computeTargetRiceRate(calmCity, 4);
  assert.ok(autumnRate > leanRate, `autumn harvest riceRate (${autumnRate}) > spring/summer lean (${leanRate})`);

  const disasterRate = computeTargetRiceRate(calmCity, 8, { hadDisaster: true });
  const warTornRate = computeTargetRiceRate({ rice: 4000, warTornMonths: 2 }, 8);
  assert.ok(disasterRate < autumnRate, 'disaster lowers riceRate (makes rice scarcer/dearer)');
  assert.ok(warTornRate < autumnRate, 'warTornMonths lowers riceRate');

  const glutRate = computeTargetRiceRate({ rice: 16000, warTornMonths: 0 }, 8);
  const famineRate = computeTargetRiceRate({ rice: 500, warTornMonths: 2 }, 4, { hadDisaster: true });
  assert.ok(glutRate > autumnRate, 'abundant local rice raises riceRate');
  assert.ok(glutRate <= RICE_RATE_MAX && famineRate >= RICE_RATE_MIN, 'riceRate stays strictly within [110, 260]');

  // 2. advanceMonth dynamically moves city.riceRate off initial 180 across seasons
  const g = createRebootCampaign(DATA, { playerFactionId: 2, seed: 3201 });
  const yz = byKey(g.cities, 'yan_zhou');
  assert.equal(yz.riceRate, 180);
  g.month = 3; // April -> lean season
  advanceMonth(g);
  const leanObserved = yz.riceRate;
  assert.ok(leanObserved < 180 && leanObserved >= RICE_RATE_MIN, `lean season rate ${leanObserved} moves below 180`);
  g.month = 8; // Sept -> autumn harvest
  yz.rice = 15000;
  yz.warTornMonths = 0;
  advanceMonth(g);
  const autumnObserved = yz.riceRate;
  assert.ok(autumnObserved > leanObserved && autumnObserved <= RICE_RATE_MAX, `autumn rate ${autumnObserved} rises above lean ${leanObserved}`);

  // 3. Low-pop post-war recovery growth rate outpaces high-pop formal city under identical stats
  const smallCity = { pop: 10000, order: 600, agriculture: 500, warTornMonths: 0, isPass: false, tier: 'county' };
  const largeCity = { pop: 30000, order: 600, agriculture: 500, warTornMonths: 0, isPass: false, tier: 'county' };
  const smallPct = computeAnnualPopGrowth(smallCity) / smallCity.pop;
  const largePct = computeAnnualPopGrowth(largeCity) / largeCity.pop;
  assert.ok(smallPct > largePct + 0.015, `low-pop recovery pct (${smallPct.toFixed(4)}) > high-pop pct (${largePct.toFixed(4)})`);

  // 4. Peacetime January demobilizes 25% of strictly over-cap manpower back to pop, without touching in-cap cities
  const gDem = createRebootCampaign(DATA, { playerFactionId: 2, seed: 3202, ageless: true });
  const overCity = byKey(gDem.cities, 'yan_zhou');
  const normalCity = byKey(gDem.cities, 'pu_yang');
  overCity.pop = 15000;
  overCity.order = 500;
  overCity.warTornMonths = 0;
  const overCap = maxConscriptableManpower(overCity);
  overCity.manpower = overCap + 4000; // 4000 over cap -> 1000 demobilized back to pop
  const expectedGrowth = computeAnnualPopGrowth(overCity);

  normalCity.pop = 20000;
  normalCity.order = 600;
  normalCity.warTornMonths = 0;
  normalCity.manpower = Math.max(0, maxConscriptableManpower(normalCity) - 1000);
  const normalMpBefore = normalCity.manpower;

  gDem.month = 11; // December -> January
  advanceMonth(gDem, { rng: () => 0.99 });
  assert.equal(gDem.month, 0);
  assert.equal(overCity.manpower, overCap + 3000, 'peacetime January demobilizes 25% of strictly over-cap manpower');
  assert.equal(overCity.pop, 15000 + expectedGrowth + 1000, 'demobilized manpower returns to city population');
  assert.equal(normalCity.manpower, normalMpBefore, 'in-cap manpower is never demobilized');
});

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { NONE, createRng } from '../src/core/reboot/ruleset.js';
import { effStat, healthCombatModifiers } from '../src/core/reboot/officer.js';
import {
  equipArtifact,
  getArtifactRecord,
  getCityVault,
  validateArtifactInvariants,
} from '../src/core/reboot/items.js';
import {
  BATTLE_DEPLOY_CAP,
  GARRISON_CAP_FORMAL,
  GARRISON_CAP_PASS,
  countFormalCities,
  troopCap,
  appointOffice,
  getCityGarrisonOfficers,
} from '../src/core/reboot/office.js';
import {
  TERRAIN,
  isPassBlocking,
} from '../src/core/reboot/mapgen.js';
import {
  redeployOfficer,
  refreshFactionTurnResources,
} from '../src/core/reboot/domestic.js';
import { createRebootCampaign, advanceMonth } from '../src/core/reboot/campaign.js';
import {
  MAX_BATTLE_DAYS,
  HEAVY_TROOP_THRESHOLD,
  FIELD_CLINIC_COST,
  FIELD_STRATEGIES,
  FIELD_STRATEGY_BY_ID,
  computeMobilityPool,
  computeDailyRice,
  getUnitMoveCost,
  computeTileMoveCost,
  getSeasonalWeatherWeights,
  weatherModifiers,
  terrainModifiers,
  moraleModifiers,
  getFieldBondSynergy,
  hasQimenUnlocked,
  createFieldBattle,
  snapshotField,
  restoreField,
  findFieldUnit,
  moveUnit,
  previewStrategy,
  castStrategy,
  castStrategyRun,
  endFieldTurn,
  useFieldVillage,
} from '../src/core/reboot/field.js';
import {
  WAR_TORN_MONTHS,
  canMarchRoute,
  checkEmptyPassRevert,
  launchSortie,
  retreatFromField,
  settleFieldBattle,
} from '../src/core/reboot/warcore.js';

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

// Deterministic RNG helper that always rolls fixed d100 value (for testing exact hit/miss/backlash branches).
function fixedD100Rng(d100Val, intVal = 0) {
  return {
    next: () => Math.max(0, Math.min(0.999999, (d100Val - 1) / 100)),
    int: (n) => Math.min(Math.max(0, n - 1), intVal),
    d100: () => d100Val,
    state: () => d100Val >>> 0,
  };
}

test('sortie validation (<=10 cap, troopCap, 1 strategic book) and pass blocking (Hu Lao / Tong Guan)', () => {
  const g = createRebootCampaign(DATA, { playerFactionId: 2, seed: 1001 });
  const yanZhou = byKey(g.cities, 'yan_zhou');
  const huLao = byKey(g.cities, 'hu_lao_guan');
  const luoYang = byKey(g.cities, 'luo_yang');
  const tongGuan = byKey(g.cities, 'tong_guan');
  const changAn = byKey(g.cities, 'chang_an');
  const caoCao = byKey(g.officers, 'cao_cao');
  const xiahouDun = byKey(g.officers, 'xiahou_dun');
  const xiahouYuan = byKey(g.officers, 'xiahou_yuan');

  // Cannot bypass enemy-held Hu Lao Guan to march from Yan Zhou to Luo Yang
  const blockedHuLao = canMarchRoute(g, {
    fromCityId: yanZhou.id,
    toCityId: luoYang.id,
    factionId: yanZhou.faction,
  });
  assert.equal(blockedHuLao.ok, false);
  assert.equal(blockedHuLao.code, 'blocked_by_pass');
  assert.equal(blockedHuLao.blockedBy, huLao.id);
  assert.equal(blockedHuLao.blockedByKey, 'hu_lao_guan');

  const sortieBypassFail = launchSortie(g, {
    fromCityId: yanZhou.id,
    toCityId: luoYang.id,
    officerIds: [caoCao.id, xiahouDun.id],
    commanderId: caoCao.id,
    riceCarried: 1000,
  });
  assert.equal(sortieBypassFail.ok, false);
  assert.equal(sortieBypassFail.code, 'blocked_by_pass');

  // Cannot bypass enemy-held Tong Guan from Luo Yang (if held by Cao Cao) to Chang An
  const savedLuoFac = luoYang.faction;
  luoYang.faction = yanZhou.faction;
  const blockedTong = canMarchRoute(g, {
    fromCityId: luoYang.id,
    toCityId: changAn.id,
    factionId: yanZhou.faction,
  });
  assert.equal(blockedTong.ok, false);
  assert.equal(blockedTong.code, 'blocked_by_pass');
  assert.equal(blockedTong.blockedBy, tongGuan.id);
  assert.equal(blockedTong.blockedByKey, 'tong_guan');

  // Once Tong Guan is unowned or own-held, transit is allowed
  const savedTongFac = tongGuan.faction;
  tongGuan.faction = NONE;
  const passThroughUnowned = canMarchRoute(g, {
    fromCityId: luoYang.id,
    toCityId: changAn.id,
    factionId: yanZhou.faction,
  });
  assert.equal(passThroughUnowned.ok, true);
  assert.deepEqual(passThroughUnowned.viaPasses, [tongGuan.id]);

  tongGuan.faction = yanZhou.faction;
  const passThroughOwn = canMarchRoute(g, {
    fromCityId: luoYang.id,
    toCityId: changAn.id,
    factionId: yanZhou.faction,
  });
  assert.equal(passThroughOwn.ok, true);
  assert.deepEqual(passThroughOwn.viaPasses, [tongGuan.id]);

  luoYang.faction = savedLuoFac;
  tongGuan.faction = savedTongFac;

  // Rejects >10 officer sortie
  const elevenIds = Array.from({ length: BATTLE_DEPLOY_CAP + 1 }, (_, i) => i + 1);
  const tooMany = launchSortie(g, {
    fromCityId: yanZhou.id,
    toCityId: huLao.id,
    officerIds: elevenIds,
  });
  assert.equal(tooMany.ok, false);
  assert.equal(tooMany.code, 'exceeds_battle_cap');

  // Rejects officer exceeding troopCap(g, o)
  const cap = troopCap(g, xiahouDun);
  const prevSoldiers = xiahouDun.soldiers;
  xiahouDun.soldiers = cap + 1000;
  const overCap = launchSortie(g, {
    fromCityId: yanZhou.id,
    toCityId: huLao.id,
    officerIds: [caoCao.id, xiahouDun.id],
    commanderId: caoCao.id,
  });
  assert.equal(overCap.ok, false);
  assert.equal(overCap.code, 'invalid_sortie');
  xiahouDun.soldiers = prevSoldiers;

  // Rejects when 0 strategic books remain
  const caoFac = g.factions.find((f) => f.id === yanZhou.faction);
  const booksBefore = caoFac.strategicBooks;
  assert.ok(booksBefore >= 1);
  caoFac.strategicBooks = 0;
  const noBooks = launchSortie(g, {
    fromCityId: yanZhou.id,
    toCityId: huLao.id,
    officerIds: [caoCao.id, xiahouDun.id],
    commanderId: caoCao.id,
    riceCarried: 500,
  });
  assert.equal(noBooks.ok, false);
  assert.equal(noBooks.code, 'insufficient_strategic_books');

  // Valid direct sortie against enemy Hu Lao Guan spends 1 strategic book & launches live 32x19 field battle
  caoFac.strategicBooks = booksBefore;
  const launched = launchSortie(g, {
    fromCityId: yanZhou.id,
    toCityId: huLao.id,
    officerIds: [caoCao.id, xiahouDun.id, xiahouYuan.id],
    commanderId: caoCao.id,
    riceCarried: 1200,
    goldCarried: 300,
    rng: createRng(77),
  });
  assert.equal(launched.ok, true);
  assert.equal(launched.mode, 'field_battle');
  assert.equal(caoFac.strategicBooks, booksBefore - 1);
  assert.equal(g.inBattle, true);
  assert.equal(g.activeBattle.cityId, huLao.id);
  assert.equal(launched.field.units.filter((u) => u.side === 'att').length, 3);
  assert.ok(launched.field.units.filter((u) => u.side === 'def').length >= 1);
});

test('empty city and empty pass direct capture (with 8-officer pass cap) and vacating pass reverts to unowned', () => {
  const g = createRebootCampaign(DATA, { playerFactionId: 1, seed: 1002 });
  const jiZhou = byKey(g.cities, 'ji_zhou');
  const huGuan = byKey(g.cities, 'hu_guan'); // unowned pass adjacent to ji_zhou (id 9)
  assert.equal(huGuan.isPass, true);
  assert.equal(huGuan.faction, NONE);
  assert.equal(isPassBlocking(huGuan, jiZhou.faction), false);

  // Move 10 serving officers of Yuan Shao into ji_zhou to test 10-officer sortie capturing an 8-cap pass
  const yuanOfficers = g.officers.filter((o) => o.faction === jiZhou.faction && o.hp > 0);
  assert.ok(yuanOfficers.length >= 10, `expected >=10 Yuan Shao officers, got ${yuanOfficers.length}`);
  const ten = yuanOfficers.slice(0, 10);
  for (const o of ten) {
    o.city = jiZhou.id;
    o.soldiers = Math.min(troopCap(g, o), Math.max(1000, o.soldiers));
  }
  refreshFactionTurnResources(g, jiZhou.faction);

  const capRes = launchSortie(g, {
    fromCityId: jiZhou.id,
    toCityId: huGuan.id,
    officerIds: ten.map((o) => o.id),
    commanderId: ten[0].id,
    riceCarried: 800,
    goldCarried: 200,
  });
  assert.equal(capRes.ok, true);
  assert.equal(capRes.mode, 'direct_capture');
  assert.equal(capRes.captured, true);
  assert.equal(g.inBattle, false);
  assert.equal(huGuan.faction, jiZhou.faction);
  assert.equal(capRes.enteredIds.length, GARRISON_CAP_PASS, 'pass garrison capped at 8');
  assert.equal(capRes.returnedIds.length, 2, '2 overflow officers return to source city');
  assert.equal(getCityGarrisonOfficers(g, huGuan).length, GARRISON_CAP_PASS);
  assert.equal(isPassBlocking(huGuan, 2), true, 'owned pass now blocks enemy Cao Cao');

  // Now vacate the pass completely by redeploying all 8 officers back (or moving them out) and checking revert
  const garrison = getCityGarrisonOfficers(g, huGuan);
  for (const o of garrison.slice(1)) {
    o.city = jiZhou.id;
  }
  // Redeploy the very last garrison officer out of hu_guan via domestic.redeployOfficer
  const lastOff = garrison[0];
  g.factions.find((f) => f.id === jiZhou.faction).strategicBooks = 5;
  const red = redeployOfficer(g, { officerId: lastOff.id, fromCityId: huGuan.id, toCityId: jiZhou.id });
  assert.equal(red.ok, true);

  const rev = checkEmptyPassRevert(g, huGuan.id);
  assert.equal(rev.reverted, true);
  assert.equal(huGuan.faction, NONE);
  assert.equal(huGuan.governor, NONE);
  assert.equal(isPassBlocking(huGuan, 2), false, 'vacated pass no longer blocks transit');

  // Empty formal city direct capture (zero defenders)
  const nanPi = byKey(g.cities, 'nan_pi');
  const pingYuan = byKey(g.cities, 'ping_yuan');
  // Empty ping_yuan defenders to test empty formal city capture
  for (const o of getCityGarrisonOfficers(g, pingYuan)) {
    o.city = byKey(g.cities, 'qing_zhou').id;
  }
  const yuanAtNanPi = g.officers.filter((o) => o.faction === jiZhou.faction).slice(0, 2);
  for (const o of yuanAtNanPi) {
    o.city = nanPi.id;
    o.soldiers = 2000;
  }
  const formalCapture = launchSortie(g, {
    fromCityId: nanPi.id,
    toCityId: pingYuan.id,
    officerIds: yuanAtNanPi.map((o) => o.id),
    commanderId: yuanAtNanPi[0].id,
    riceCarried: 500,
  });
  assert.equal(formalCapture.ok, true);
  assert.equal(formalCapture.mode, 'direct_capture');
  assert.equal(pingYuan.faction, jiZhou.faction);
  assert.equal(validateArtifactInvariants(g).ok, true);
});

test('rescaled 10x-15x field parameters: 16-tier mobility pool, 5000/5001 move threshold + mounts, daily rice, 30-day timeout & starvation', () => {
  // 1. 16-tier mobility pool across 0..150,000
  let prevCap = 0;
  let prevRec = 0;
  for (let tier = 0; tier <= 15; tier++) {
    const m = computeMobilityPool(tier * 10000);
    assert.equal(m.tier, tier);
    assert.ok(m.cap > prevCap, `tier ${tier} cap ${m.cap} must increase over ${prevCap}`);
    assert.ok(m.recover > prevRec, `tier ${tier} recover ${m.recover} must increase over ${prevRec}`);
    assert.ok(m.recover < m.cap, `tier ${tier} recover must stay below cap`);
    prevCap = m.cap;
    prevRec = m.recover;
  }
  assert.deepEqual(computeMobilityPool(200000), computeMobilityPool(150000));

  // 2. Daily rice consumption formula
  assert.equal(computeDailyRice(0), 0);
  assert.equal(computeDailyRice(500), 1);
  assert.equal(computeDailyRice(1000), 1);
  assert.equal(computeDailyRice(2000), 3);
  assert.equal(computeDailyRice(50000), 75);
  assert.equal(computeDailyRice(150000), 225);

  // 3. Light (<=5000) vs Heavy (>5000) movement cost boundary & mount moveCostDelta
  const g = createRebootCampaign(DATA, { playerFactionId: 2, seed: 1003 });
  const xiahouDun = byKey(g.officers, 'xiahou_dun');
  xiahouDun.army = 'plain';
  const lvBu = byKey(g.officers, 'lv_bu'); // starts with Red Hare (moveCostDelta: -2)
  lvBu.army = 'plain';

  for (const tid of [TERRAIN.forest, TERRAIN.sand, TERRAIN.plain, TERRAIN.river, TERRAIN.mountain, TERRAIN.castle]) {
    const light = getUnitMoveCost(g, xiahouDun, tid, { soldiersOverride: HEAVY_TROOP_THRESHOLD });
    const heavy = getUnitMoveCost(g, xiahouDun, tid, { soldiersOverride: HEAVY_TROOP_THRESHOLD + 1 });
    assert.ok(heavy > light, `terrain ${tid}: heavy (${heavy}) must exceed light (${light})`);
  }

  // Red Hare (-2 moveCostDelta) reduces cost on heavy forest/mountain and clamps >= 1 on plain
  const noMountForest = getUnitMoveCost(g, xiahouDun, TERRAIN.mountain, { soldiersOverride: 6000 });
  const redHareForest = getUnitMoveCost(g, lvBu, TERRAIN.mountain, { soldiersOverride: 6000 });
  assert.equal(redHareForest, Math.max(1, noMountForest - 2));
  const redHarePlain = getUnitMoveCost(g, lvBu, TERRAIN.plain, { soldiersOverride: 3000 });
  assert.equal(redHarePlain, 1, 'move cost clamps at minimum 1');

  // 4. 30-day limit forces attacker retreat
  const yanZhou = byKey(g.cities, 'yan_zhou');
  const huLao = byKey(g.cities, 'hu_lao_guan');
  const caoCao = byKey(g.officers, 'cao_cao');
  const huaXiong = byKey(g.officers, 'hua_xiong');
  const field = createFieldBattle(g, {
    cityId: huLao.id,
    fromCityId: yanZhou.id,
    attackerFaction: 2,
    defenderFaction: 0,
    attackerIds: [caoCao.id],
    defenderIds: [huaXiong.id],
    attChest: { gold: 1000, rice: 50000 },
    defChest: { gold: 1000, rice: 50000 },
    seed: 55,
  });
  assert.equal(field.day, 1);
  // Advance 30 full days (2 half-turns per day)
  let dayEnd;
  for (let d = 1; d <= MAX_BATTLE_DAYS; d++) {
    endFieldTurn(field); // att -> def
    dayEnd = endFieldTurn(field); // def -> next day
  }
  assert.equal(field.day, MAX_BATTLE_DAYS + 1);
  assert.ok(field.over);
  assert.equal(field.over.winner, 'def');
  assert.equal(field.over.loser, 'att');
  assert.equal(field.over.reason, 'day_limit_timeout');
  assert.equal(dayEnd.over.reason, 'day_limit_timeout');

  // 5. Out-of-rice starvation drops morale & causes attrition, then defeat
  const fieldStarve = createFieldBattle(g, {
    cityId: huLao.id,
    fromCityId: yanZhou.id,
    attackerFaction: 2,
    defenderFaction: 0,
    attackerIds: [caoCao.id],
    defenderIds: [huaXiong.id],
    attChest: { gold: 500, rice: 0 },
    defChest: { gold: 500, rice: 10000 },
    seed: 56,
  });
  const attUnit = findFieldUnit(fieldStarve, caoCao.id);
  const startSoldiers = attUnit.soldiers;
  const startMorale = attUnit.morale;

  endFieldTurn(fieldStarve);
  const starve1 = endFieldTurn(fieldStarve);
  assert.equal(starve1.starvation.length, 1);
  assert.equal(starve1.starvation[0].side, 'att');
  assert.ok(attUnit.soldiers < startSoldiers, 'starvation inflicts troop attrition');
  assert.ok(attUnit.morale < startMorale, 'starvation drops morale');
  assert.equal(fieldStarve.over, null, '1st starvation day allows emergency resupply');

  endFieldTurn(fieldStarve);
  const starve2 = endFieldTurn(fieldStarve);
  assert.ok(starve2.over);
  assert.equal(starve2.over.loser, 'att');
  assert.equal(starve2.over.winner, 'def');
  assert.equal(starve2.over.reason, 'starvation');
});

test('weather & wind effects (rain/snow vs fire & water, gale downwind bonus & splash) and terrain modifiers', () => {
  // Seasonal weights
  const winterW = getSeasonalWeatherWeights(0);
  const summerW = getSeasonalWeatherWeights(6);
  assert.ok(winterW.snow > winterW.rain && winterW.snow >= 35, 'winter strongly favors snow');
  assert.ok(summerW.rain + summerW.gale >= 55 && summerW.snow === 0, 'summer favors rain/gale');

  // Rain/snow weakens fire (-20 hit, -30% dmg) and boosts water (+20% dmg)
  for (const w of ['rain', 'snow']) {
    const fireM = weatherModifiers(w, 'E', { element: 'fire', castDx: 2, castDy: 0 });
    const waterM = weatherModifiers(w, 'E', { element: 'water', castDx: 2, castDy: 0 });
    assert.equal(fireM.hitMod, -20);
    assert.equal(fireM.dmgMult, 0.7);
    assert.equal(waterM.dmgMult, 1.2);
  }

  // Gale boosts fire (+25% base, +35% +5 hit downwind + extended splash)
  const galeCross = weatherModifiers('gale', 'N', { element: 'fire', castDx: 2, castDy: 0 });
  const galeDown = weatherModifiers('gale', 'E', { element: 'fire', castDx: 2, castDy: 0 });
  assert.equal(galeCross.dmgMult, 1.25);
  assert.equal(galeCross.splashExtended, true);
  assert.equal(galeCross.downwindAligned, false);
  assert.equal(galeDown.dmgMult, 1.35);
  assert.equal(galeDown.hitMod, 5);
  assert.equal(galeDown.downwindAligned, true);

  // Terrain modifiers
  const forestM = terrainModifiers(TERRAIN.forest);
  assert.equal(forestM.stratHitMod, 10);
  assert.equal(forestM.cavDmgPct, -15);
  const mtnM = terrainModifiers(TERRAIN.mountain);
  assert.equal(mtnM.defPct, 15);
  const riverPlain = terrainModifiers(TERRAIN.river, { army: 'plain' });
  const riverWater = terrainModifiers(TERRAIN.river, { army: 'water' });
  assert.equal(riverPlain.defPct, -15);
  assert.equal(riverPlain.dmgPct, -15);
  assert.equal(riverWater.defPct, 10);
  assert.equal(riverWater.dmgPct, 10);
  const plainM = terrainModifiers(TERRAIN.plain);
  assert.equal(plainM.cavDmgPct, 15);
  const castleDef = terrainModifiers(TERRAIN.castle, { isDefender: true, cityDefense: 999 });
  assert.equal(castleDef.defPct, 45, 'castle +25% plus +20% max city.defense');

  // Verify live blazing_fire downwind gale extended splash hits an extra unit 2 tiles downwind!
  const g = createRebootCampaign(DATA, { playerFactionId: 2, seed: 1004 });
  const caoCao = byKey(g.officers, 'cao_cao');
  const liRu = byKey(g.officers, 'li_ru');
  const lvBu = byKey(g.officers, 'lv_bu');
  const xuRong = byKey(g.officers, 'xu_rong');
  const field = createFieldBattle(g, {
    cityId: byKey(g.cities, 'luo_yang').id,
    fromCityId: byKey(g.cities, 'hu_lao_guan').id,
    attackerFaction: 2,
    defenderFaction: 0,
    attackerIds: [caoCao.id],
    defenderIds: [liRu.id, lvBu.id, xuRong.id],
    attChest: { gold: 1000, rice: 20000 },
    defChest: { gold: 1000, rice: 20000 },
    weatherOverride: 'gale',
    windDirOverride: 'E',
    seed: 88,
  });

  // Place caster at (10,9), primary target at (12,9) (cast vector E), neighbor at (13,9), downwind extended at (14,9)
  const uCao = findFieldUnit(field, caoCao.id);
  const uLiRu = findFieldUnit(field, liRu.id);
  const uLv = findFieldUnit(field, lvBu.id);
  const uXu = findFieldUnit(field, xuRong.id);
  for (let x = 10; x <= 14; x++) field.map.grid[9][x] = TERRAIN.plain;
  uCao.x = 10; uCao.y = 9;
  uLiRu.x = 12; uLiRu.y = 9;
  uLv.x = 13; uLv.y = 9;
  uXu.x = 14; uXu.y = 9;
  field.pool.att = 50;

  const prevGale = previewStrategy(field, { casterId: caoCao.id, strategyId: 'blazing_fire', targetId: liRu.id });
  assert.equal(prevGale.ok, true);
  assert.equal(prevGale.modifiers.downwindAligned, true);
  assert.equal(prevGale.affectedTargetIds.includes(xuRong.id), true, 'gale extends downwind splash to (14,9)');

  // Compare fire vs water expected hit & damage in rain vs gale against Li Ru (balanced int -> not pegged at 90% cap)
  field.weather = 'rain';
  const fireRain = previewStrategy(field, { casterId: caoCao.id, strategyId: 'fire_attack', targetId: liRu.id });
  const waterRain = previewStrategy(field, { casterId: caoCao.id, strategyId: 'torrent', targetId: liRu.id });
  field.weather = 'gale';
  const fireGale = previewStrategy(field, { casterId: caoCao.id, strategyId: 'fire_attack', targetId: liRu.id });
  const waterGale = previewStrategy(field, { casterId: caoCao.id, strategyId: 'torrent', targetId: liRu.id });
  assert.ok(fireRain.p < fireGale.p, `rain (${fireRain.p}) lowers fire hit probability vs gale (${fireGale.p})`);
  assert.ok(fireRain.estimatedDamage.expected < fireGale.estimatedDamage.expected, 'rain weakens fire damage vs gale');
  assert.ok(waterRain.estimatedDamage.expected > waterGale.estimatedDamage.expected, 'rain boosts water damage');

  // Verify weather updates every 3 days (day 4)
  field.day = 1;
  field.weatherNextUpdateDay = 4;
  let updatedOnDay4 = false;
  for (let d = 1; d <= 3; d++) {
    endFieldTurn(field);
    const res = endFieldTurn(field);
    if (field.day === 4) updatedOnDay4 = res.weatherChanged;
  }
  assert.equal(updatedOnDay4, true, 'weather updates on day 4 (every 3 days)');
});

test('all 16 field strategies: symmetric ruleset odds, -15/-30/-45 repeat resistance, cooldowns/caps, backlash, scaled damage, qimen gate & castStrategyRun', () => {
  assert.equal(FIELD_STRATEGIES.length, 16, 'must define exact 16 reformed field strategies');

  const g = createRebootCampaign(DATA, { playerFactionId: 2, seed: 1005 });
  const caoCao = byKey(g.officers, 'cao_cao');
  const jiaXu = byKey(g.officers, 'jia_xu');
  const zhugeLiang = byKey(g.officers, 'zhuge_liang');
  const xiahouDun = byKey(g.officers, 'xiahou_dun');
  const huaXiong = byKey(g.officers, 'hua_xiong');
  const fanChou = byKey(g.officers, 'fan_chou');
  const liJue = byKey(g.officers, 'li_jue');

  // Bring Zhuge Liang into Cao Cao's roster for Qimen testing & set clean stats for symmetric check verification
  zhugeLiang.faction = 2;
  zhugeLiang.status = 'serving';
  zhugeLiang.city = byKey(g.cities, 'yan_zhou').id;
  zhugeLiang.soldiers = 4000;
  caoCao.soldiers = 4000;
  xiahouDun.soldiers = 3000;
  huaXiong.soldiers = 3000;
  fanChou.soldiers = 2000;
  liJue.soldiers = 2000;

  const field = createFieldBattle(g, {
    cityId: byKey(g.cities, 'luo_yang').id,
    fromCityId: byKey(g.cities, 'yan_zhou').id,
    attackerFaction: 2,
    defenderFaction: 0,
    attackerIds: [caoCao.id, zhugeLiang.id, xiahouDun.id],
    defenderIds: [huaXiong.id, fanChou.id, liJue.id],
    attChest: { gold: 2000, rice: 20000 },
    defChest: { gold: 2000, rice: 20000 },
    weatherOverride: 'clear',
    windDirOverride: 'N',
    seed: 202,
  });

  const uCao = findFieldUnit(field, caoCao.id);
  const uZhuge = findFieldUnit(field, zhugeLiang.id);
  const uXiahou = findFieldUnit(field, xiahouDun.id);
  const uHua = findFieldUnit(field, huaXiong.id);
  const uFan = findFieldUnit(field, fanChou.id);
  const uLi = findFieldUnit(field, liJue.id);

  // Place units on controlled plain/forest tiles within range
  for (let y = 7; y <= 11; y++) for (let x = 9; x <= 15; x++) field.map.grid[y][x] = TERRAIN.plain;
  uCao.x = 10; uCao.y = 9; uCao.morale = 65;
  uZhuge.x = 10; uZhuge.y = 11; uZhuge.morale = 65;
  uXiahou.x = 15; uXiahou.y = 11; uXiahou.morale = 65; // far (>2 manhattan) so no bond noise for exact int-diff check
  uHua.x = 12; uHua.y = 9; uHua.morale = 65;
  uFan.x = 13; uFan.y = 9; uFan.morale = 65;
  uLi.x = 12; uLi.y = 10; uLi.morale = 65;
  field.pool.att = 80;

  // 1. Symmetric check: int diff = 60, equal subStat, no extra mods -> nominal p = 80% (within 80-85%), clamped <= 90%
  const savedCaoBase = { ...caoCao.base };
  const savedHuaBase = { ...huaXiong.base };
  caoCao.base.int = 140; caoCao.base.lead = 90;
  huaXiong.base.int = 80; huaXiong.base.lead = 90;
  // Clear Cao Cao's artifacts temporarily to test pure base stat symmetry
  const prevStratMod = previewStrategy(field, { casterId: caoCao.id, strategyId: 'fire_attack', targetId: huaXiong.id });
  assert.equal(prevStratMod.ok, true);
  assert.ok(prevStratMod.p >= 80 && prevStratMod.p <= 90, `expected 80..90%, got ${prevStratMod.p}`);
  // Extreme int diff strictly clamps at 90%
  caoCao.base.int = 150; huaXiong.base.int = 20;
  const extremePrev = previewStrategy(field, { casterId: caoCao.id, strategyId: 'fire_attack', targetId: huaXiong.id });
  assert.equal(extremePrev.p, 90, 'hit probability must clamp strictly at 90%');
  Object.assign(caoCao.base, savedCaoBase);
  Object.assign(huaXiong.base, savedHuaBase);

  // 2. Escalating repeat resistance (-15 / -30 / -45) & castStrategyRun decaying p (use balanced int so p is not pegged at 90% ceiling)
  huaXiong.base.int = 110;
  uHua.soldiers = 12000;
  field.pool.att = 80;
  const run = castStrategyRun(field, {
    casterId: caoCao.id,
    strategyId: 'fire_attack',
    targetId: huaXiong.id,
    maxCasts: 5,
    rng: fixedD100Rng(15), // guaranteed hit
  });
  assert.equal(run.ok, true);
  assert.equal(run.count, 5);
  assert.deepEqual(run.casts.map((c) => c.repeatMod), [0, -15, -30, -45, -45]);
  assert.ok(run.casts[0].p > run.casts[1].p && run.casts[1].p > run.casts[2].p && run.casts[2].p > run.casts[3].p);
  assert.equal(run.casts[3].p, run.casts[4].p, 'repeat penalty caps at -45');
  Object.assign(huaXiong.base, savedHuaBase);

  // 3. Scaled damage formula on 1,000 vs 15,000 soldiers + item elementDmgByScope & rattan armor fire weakness
  uHua.soldiers = 1000;
  const dmg1k = previewStrategy(field, { casterId: caoCao.id, strategyId: 'fire_attack', targetId: huaXiong.id }).estimatedDamage.expected;
  uHua.soldiers = 15000;
  const dmg15k = previewStrategy(field, { casterId: caoCao.id, strategyId: 'fire_attack', targetId: huaXiong.id }).estimatedDamage.expected;
  assert.ok(dmg1k >= 150 && dmg1k <= 600, `1k damage (${dmg1k}) should be proportionate`);
  assert.ok(dmg15k >= 1200 && dmg15k <= 4500, `15k damage (${dmg15k}) should scale proportionally`);
  assert.ok(dmg15k > dmg1k * 4, 'damage must scale significantly with target troop size');

  // Verify art_dunjia_tianshu (elementDmgByScope wind_fire_water +15%) boosts fire & water strategy damage
  const dunjiaRec = getArtifactRecord(g, 'art_dunjia_tianshu');
  const savedDunjia = { ...dunjiaRec };
  dunjiaRec.holderType = 'officer';
  dunjiaRec.holderId = caoCao.id;
  dunjiaRec.discovered = true;
  caoCao.artifacts.book = dunjiaRec.id;
  const dmg15kBoosted = previewStrategy(field, { casterId: caoCao.id, strategyId: 'fire_attack', targetId: huaXiong.id }).estimatedDamage.expected;
  assert.ok(dmg15kBoosted > dmg15k, 'art_dunjia_tianshu elementDmgByScope increases fire damage');
  caoCao.artifacts.book = null;
  Object.assign(dunjiaRec, savedDunjia);

  // 4. Qimen lock/unlock (refused for Cao Cao, allowed for Zhuge Liang AND allowed via art_bingfa_24!)
  assert.equal(hasQimenUnlocked(g, caoCao), false);
  assert.equal(hasQimenUnlocked(g, zhugeLiang), true);
  const qimenBlocked = previewStrategy(field, { casterId: caoCao.id, strategyId: 'qimen', targetId: huaXiong.id });
  assert.equal(qimenBlocked.ok, false);
  assert.equal(qimenBlocked.code, 'qimen_locked');

  // Give Cao Cao art_bingfa_24 (id 71, unlocksQimen) outside battle and verify unlock
  const bingfaRec = getArtifactRecord(g, 'art_bingfa_24');
  assert.ok(bingfaRec);
  const savedHolder = { ...bingfaRec };
  bingfaRec.holderType = 'officer';
  bingfaRec.holderId = caoCao.id;
  bingfaRec.discovered = true;
  caoCao.artifacts.book = bingfaRec.id;
  assert.equal(hasQimenUnlocked(g, caoCao), true, 'art_bingfa_24 unlocks Qimen for bearer');
  // Restore art_bingfa_24 back to hidden so invariants stay clean
  caoCao.artifacts.book = null;
  Object.assign(bingfaRec, savedHolder);

  // Zhuge Liang casts Qimen -> sets 3-day cooldown & traps Hua Xiong with daily attrition
  field.pool.att = 80;
  const qRes = castStrategy(field, {
    casterId: zhugeLiang.id,
    strategyId: 'qimen',
    targetId: huaXiong.id,
    rng: fixedD100Rng(10),
  });
  assert.equal(qRes.ok, true);
  assert.equal(qRes.hit, true);
  assert.equal(uHua.qimenDays, 4);
  assert.equal(uZhuge.cooldowns.qimen, 3);
  const qOnCd = previewStrategy(field, { casterId: zhugeLiang.id, strategyId: 'qimen', targetId: fanChou.id });
  assert.equal(qOnCd.ok, false);
  assert.equal(qOnCd.code, 'on_cooldown');

  // Day tick deals Qimen maze attrition while Zhuge Liang stays alive on field
  const huaBeforeQ = uHua.soldiers;
  endFieldTurn(field);
  const tickRes = endFieldTurn(field);
  assert.equal(tickRes.qimenTicks.length, 1);
  assert.ok(uHua.soldiers < huaBeforeQ, 'Qimen deals daily attrition');
  assert.equal(uHua.qimenDays, 3);

  // 5. High-tier cooldowns, per-battle use caps, item cooldownDelta (-1), and failure backlash (morale -8, 3-5% self-dmg, lockout)
  const mengdeRec = getArtifactRecord(g, 'art_mengde_xinshu'); // cooldownDelta: -1
  const savedMengde = { ...mengdeRec };
  mengdeRec.holderType = 'officer';
  mengdeRec.holderId = caoCao.id;
  mengdeRec.discovered = true;
  caoCao.artifacts.book = mengdeRec.id;

  field.pool.att = 80;
  const prevBlaze = previewStrategy(field, { casterId: caoCao.id, strategyId: 'blazing_fire', targetId: fanChou.id });
  assert.equal(prevBlaze.modifiers.effCooldown, 2, 'art_mengde_xinshu reduces blazing_fire cooldown from 3 to 2');

  // Force a FAILED high-risk cast (d100 = 99 > p<=90) -> mobility spent, morale -8, 3-5% self-troop loss, 1-day lockout
  const poolBeforeFail = field.pool.att;
  const moraleBeforeFail = uCao.morale;
  const soldiersBeforeFail = uCao.soldiers;
  const failRes = castStrategy(field, {
    casterId: caoCao.id,
    strategyId: 'blazing_fire',
    targetId: fanChou.id,
    rng: fixedD100Rng(99, 1), // miss + 4% backlash
  });
  assert.equal(failRes.ok, true);
  assert.equal(failRes.hit, false);
  assert.equal(field.pool.att, poolBeforeFail - FIELD_STRATEGY_BY_ID.blazing_fire.cost);
  assert.equal(failRes.backlash.moraleDelta, -8);
  assert.equal(uCao.morale, moraleBeforeFail - 8);
  const pctLost = failRes.backlash.selfTroopLoss / soldiersBeforeFail;
  assert.ok(pctLost >= 0.029 && pctLost <= 0.051, `expected 3%-5% backlash, got ${(pctLost * 100).toFixed(2)}%`);
  assert.equal(failRes.backlash.lockoutDays, 1);

  // Batch cast on rockfall stops cleanly after 1 cast due to cooldown
  uCao.cooldowns = {};
  uCao.lockouts = {};
  uCao.uses = {};
  field.pool.att = 80;
  const batchRock = castStrategyRun(field, {
    casterId: caoCao.id,
    strategyId: 'rockfall',
    targetId: fanChou.id,
    maxCasts: 3,
    rng: fixedD100Rng(10),
  });
  assert.equal(batchRock.ok, true);
  assert.equal(batchRock.count, 1);
  assert.equal(batchRock.stopReason, 'on_cooldown');

  // Per-battle use cap (maxUses = 2 on blazing_fire) blocks 3rd cast even after cooldown clears
  uCao.uses.blazing_fire = 2;
  delete uCao.cooldowns.blazing_fire;
  delete uCao.lockouts.blazing_fire;
  const capBlocked = previewStrategy(field, { casterId: caoCao.id, strategyId: 'blazing_fire', targetId: fanChou.id });
  assert.equal(capBlocked.ok, false);
  assert.equal(capBlocked.code, 'use_cap_reached');

  // Restore Mengde Xinshu
  caoCao.artifacts.book = null;
  Object.assign(mengdeRec, savedMengde);

  // 6. Verify remaining strategy kinds execute cleanly (pitfall, decoy, ambush, torrent, taunt, rally, supply_raid, persuade, chain_link, ambush_ten_sides, flood_surge, repeating_xbow)
  uCao.cooldowns = {}; uCao.lockouts = {}; uCao.uses = {};
  uHua.x = 14; uHua.y = 11; // clear (12,9) where uHua stayed pinned by Qimen
  uCao.x = 11; uCao.y = 9;
  uFan.x = 12; uFan.y = 9; uFan.soldiers = 5000; uFan.hp = 100; uFan.gone = false;
  uLi.x = 12; uLi.y = 10; uLi.soldiers = 5000; uLi.hp = 100; uLi.gone = false;
  field.map.grid[9][11] = TERRAIN.forest;
  field.pool.att = 200;

  for (const sid of ['pitfall', 'decoy', 'ambush', 'torrent', 'taunt', 'supply_raid', 'chain_link', 'flood_surge', 'repeating_xbow']) {
    const r = castStrategy(field, { casterId: caoCao.id, strategyId: sid, targetId: fanChou.id, rng: fixedD100Rng(10) });
    assert.equal(r.ok, true, `strategy ${sid} failed: ${r.code}`);
    assert.equal(r.hit, true, `strategy ${sid} expected hit`);
  }
  const rallyRes = castStrategy(field, { casterId: caoCao.id, strategyId: 'rally', targetId: zhugeLiang.id, rng: fixedD100Rng(10) });
  assert.equal(rallyRes.ok, true);
  assert.equal(rallyRes.hit, true);

  const ambSet = castStrategy(field, { casterId: caoCao.id, strategyId: 'ambush_ten_sides', rng: fixedD100Rng(10) });
  assert.equal(ambSet.ok, true);
  assert.ok(field.ambushes.att);

  // Enemy moving onto forest within radius 2 springs the ambush_ten_sides trap!
  field.map.grid[9][12] = TERRAIN.forest;
  field.map.grid[9][13] = TERRAIN.plain;
  uFan.x = 13; uFan.y = 9; uFan.holdDays = 0; uFan.qimenDays = 0;
  field.turn = 'def';
  field.pool.def = 40;
  const fanBeforeAmbush = uFan.soldiers;
  const moveIntoTrap = moveUnit(field, { unitId: fanChou.id, toX: 12, toY: 9 });
  assert.equal(moveIntoTrap.ok, true);
  assert.ok(moveIntoTrap.ambush, 'moving onto forest within ambush radius triggers trap');
  assert.ok(uFan.soldiers < fanBeforeAmbush);
  assert.equal(field.ambushes.att, null, 'triggered ambush is consumed');
  field.turn = 'att';

  // Persuade low-loyalty enemy officer (li_jue loyalty = 40) -> defects to attacker side!
  liJue.loyalty = 40;
  const persRes = castStrategy(field, { casterId: caoCao.id, strategyId: 'persuade', targetId: liJue.id, rng: fixedD100Rng(10) });
  assert.equal(persRes.ok, true);
  assert.equal(persRes.hit, true);
  assert.equal(uLi.defected, true);
  assert.equal(uLi.side, 'att');

  assert.equal(validateArtifactInvariants(g).ok, true);
});

test('morale 0..100 modifiers, <20 wavering/rout risk scaled by effLead, and Manhattan <= 2 bond synergy (sworn/comrade/rival)', () => {
  // Morale modifier tiers
  assert.equal(moraleModifiers(85).dmgMult, 1.1);
  assert.equal(moraleModifiers(85).hitMod, 5);
  assert.equal(moraleModifiers(60).dmgMult, 1.0);
  assert.equal(moraleModifiers(60).hitMod, 0);
  assert.equal(moraleModifiers(30).dmgMult, 0.85);
  assert.equal(moraleModifiers(30).hitMod, -10);
  const lowLeadWaver = moraleModifiers(10, { effLead: 55 });
  const highLeadWaver = moraleModifiers(10, { effLead: 140 });
  assert.equal(lowLeadWaver.dmgMult, 0.7);
  assert.equal(lowLeadWaver.wavering, true);
  assert.ok(lowLeadWaver.routRisk > highLeadWaver.routRisk, 'high effLead significantly reduces routRisk');

  const g = createRebootCampaign(DATA, { playerFactionId: 4, seed: 1006 });
  const liuBei = byKey(g.officers, 'liu_bei');
  const guanYu = byKey(g.officers, 'guan_yu');
  const zhangFei = byKey(g.officers, 'zhang_fei');
  const lvBu = byKey(g.officers, 'lv_bu'); // rival with liu_bei AND zhang_fei in relations.json!
  const huaXiong = byKey(g.officers, 'hua_xiong');

  const field = createFieldBattle(g, {
    cityId: byKey(g.cities, 'hu_lao_guan').id,
    fromCityId: byKey(g.cities, 'ping_yuan').id,
    attackerFaction: 4,
    defenderFaction: 0,
    attackerIds: [liuBei.id, guanYu.id, zhangFei.id],
    defenderIds: [lvBu.id, huaXiong.id],
    attChest: { gold: 1000, rice: 20000 },
    defChest: { gold: 1000, rice: 20000 },
    weatherOverride: 'clear',
    seed: 303,
  });

  const uLiu = findFieldUnit(field, liuBei.id);
  const uGuan = findFieldUnit(field, guanYu.id);
  const uZhang = findFieldUnit(field, zhangFei.id);
  const uLv = findFieldUnit(field, lvBu.id);

  // Place Liu Bei at (8,9), Guan Yu at (10,9) (Manhattan = 2), Zhang Fei at (5,9) (Manhattan = 3)
  for (let x = 5; x <= 14; x++) field.map.grid[9][x] = TERRAIN.plain;
  uLiu.x = 8; uLiu.y = 9;
  uGuan.x = 10; uGuan.y = 9;
  uZhang.x = 5; uZhang.y = 9;
  uLv.x = 12; uLv.y = 9;

  // Sworn bond within Manhattan <= 2 (Guan Yu active, Zhang Fei out of range) + Rival clash against Lv Bu!
  const syn = getFieldBondSynergy(field, liuBei.id, lvBu.id);
  assert.equal(syn.allies.length, 1);
  assert.equal(syn.allies[0].officerId, guanYu.id);
  assert.equal(syn.allies[0].type, 'sworn');
  assert.equal(syn.allies[0].bonus, 8);
  assert.equal(syn.isRival, true, 'Liu Bei vs Lv Bu detects rival clash');
  assert.equal(syn.defPenaltyPct, -10);
  assert.equal(syn.dmgBonusPct, 8 + 15, 'sworn (+8) + rival (+15%)');

  // Move Guan Yu to Manhattan = 3 -> no friendly allies in range
  uGuan.x = 11; uGuan.y = 9;
  const synFar = getFieldBondSynergy(field, liuBei.id, huaXiong.id);
  assert.equal(synFar.allies.length, 0);
  assert.equal(synFar.isRival, false);
  assert.equal(synFar.hitBonus, 0);

  // Move Guan Yu back to distance 1 and trigger bond assist proc on strategy hit!
  uGuan.x = 9; uGuan.y = 9;
  field.pool.att = 50;
  const castWithAssist = castStrategy(field, {
    casterId: liuBei.id,
    strategyId: 'fire_attack',
    targetId: lvBu.id,
    rng: fixedD100Rng(5), // hits and procs assist (5 <= assistChance)
  });
  assert.equal(castWithAssist.ok, true);
  assert.equal(castWithAssist.hit, true);
  assert.ok(castWithAssist.bondAssist, 'bond assist procs when allied sworn brother is within Manhattan <= 2');
  assert.equal(castWithAssist.bondAssist.helperId, guanYu.id);
  assert.ok(castWithAssist.bondAssist.chipDamage > 0);

  // Wavering check on day tick when morale < 20
  uZhang.morale = 10;
  const zhangSoldiersBefore = uZhang.soldiers;
  endFieldTurn(field);
  const waverTick = endFieldTurn(field, { rng: fixedD100Rng(5) });
  assert.ok(waverTick.waveringEvents.some((e) => e.unitId === zhangFei.id), 'unit with morale < 20 triggers wavering event');
  assert.ok(uZhang.soldiers < zhangSoldiersBefore && uZhang.soldiers >= 0);
});

test('field villages: clinic 50G healing, rice shop trade, weapon shop standard gear only & artifact swap lock', () => {
  const g = createRebootCampaign(DATA, { playerFactionId: 4, seed: 1007 });
  const liuBei = byKey(g.officers, 'liu_bei');
  const guanYu = byKey(g.officers, 'guan_yu'); // starts equipped with art_qinglong_blade in weapon slot!
  const jianYong = byKey(g.officers, 'jian_yong'); // no weapon artifact
  const luoYang = byKey(g.cities, 'luo_yang'); // has clinic, market (rice_shop), weaponShop (weapon_shop)
  const dongZhuo = byKey(g.officers, 'dong_zhuo');

  const field = createFieldBattle(g, {
    cityId: luoYang.id,
    fromCityId: byKey(g.cities, 'ping_yuan').id,
    attackerFaction: 4,
    defenderFaction: 0,
    attackerIds: [liuBei.id, guanYu.id, jianYong.id],
    defenderIds: [dongZhuo.id],
    attChest: { gold: 1000, rice: 5000 },
    defChest: { gold: 1000, rice: 5000 },
    seed: 404,
  });
  g.inBattle = true;
  g.activeBattle = { cityId: luoYang.id, participants: [liuBei.id, guanYu.id, jianYong.id, dongZhuo.id] };

  const clinicV = field.map.villages.find((v) => v.kind === 'clinic');
  const riceV = field.map.villages.find((v) => v.kind === 'rice_shop');
  const weaponV = field.map.villages.find((v) => v.kind === 'weapon_shop');
  assert.ok(clinicV && riceV && weaponV, 'luo_yang field map spawns all 3 village kinds');

  // 1. Clinic: 50 gold heals wounded officer via treatAtClinic
  const uLiu = findFieldUnit(field, liuBei.id);
  uLiu.x = clinicV.x; uLiu.y = clinicV.y;
  liuBei.health = 'light_wound';
  liuBei.hp = 65;
  uLiu.hp = 65;
  const goldBeforeClinic = field.chests.att.gold;
  const healRes = useFieldVillage(field, { unitId: liuBei.id, action: 'clinic' });
  assert.equal(healRes.ok, true);
  assert.equal(healRes.goldSpent, FIELD_CLINIC_COST);
  assert.equal(field.chests.att.gold, goldBeforeClinic - FIELD_CLINIC_COST);
  assert.equal(liuBei.health, 'healthy');
  assert.equal(liuBei.hp, 100);

  // 2. Rice shop: buy and sell rice
  const uJian = findFieldUnit(field, jianYong.id);
  uJian.x = riceV.x; uJian.y = riceV.y;
  const buyRes = useFieldVillage(field, { unitId: jianYong.id, action: 'buy_rice', goldAmount: 100 });
  assert.equal(buyRes.ok, true);
  assert.equal(buyRes.goldDelta, -100);
  assert.ok(buyRes.riceDelta > 100);
  const sellRes = useFieldVillage(field, { unitId: jianYong.id, action: 'sell_rice', riceAmount: 200 });
  assert.equal(sellRes.ok, true);
  assert.equal(sellRes.riceDelta, -200);
  assert.ok(sellRes.goldDelta > 0);

  // 3. Weapon shop: standard gear allowed into empty slot; artifacts strictly refused; overwriting equipped artifact strictly refused!
  uJian.x = weaponV.x; uJian.y = weaponV.y;
  const stdSword = byKey(g.items, 'std_long_sword');
  const artifactBlade = byKey(g.items, 'art_green_dragon');
  const stdBuy = useFieldVillage(field, { unitId: jianYong.id, action: 'weapon_shop', itemId: stdSword.id });
  assert.equal(stdBuy.ok, true);
  assert.equal(jianYong.stdWeapon, stdSword.id);

  const artBuyFail = useFieldVillage(field, { unitId: jianYong.id, action: 'weapon_shop', itemId: artifactBlade.id });
  assert.equal(artBuyFail.ok, false);
  assert.equal(artBuyFail.code, 'artifact_not_for_sale');

  // Guan Yu already holds art_green_dragon in weapon slot -> refused in battle!
  const uGuan = findFieldUnit(field, guanYu.id);
  uGuan.x = weaponV.x; uGuan.y = weaponV.y;
  const overwriteFail = useFieldVillage(field, { unitId: guanYu.id, action: 'weapon_shop', itemId: stdSword.id });
  assert.equal(overwriteFail.ok, false);
  assert.equal(overwriteFail.code, 'locked_in_battle');
  assert.equal(guanYu.artifacts.weapon, artifactBlade.id, 'equipped artifact untouched during battle');

  // Also verify direct equipArtifact is locked during battle
  const directSwap = equipArtifact(g, { officerId: guanYu.id, artifactId: artifactBlade.id });
  assert.equal(directSwap.ok, false);
  assert.equal(directSwap.code, 'locked_in_battle');

  g.inBattle = false;
  g.activeBattle = null;
  assert.equal(validateArtifactInvariants(g).ok, true);
});

test('snapshotField / restoreField JSON round-trip produces identical deterministic continuation', () => {
  const g1 = createRebootCampaign(DATA, { playerFactionId: 2, seed: 1008 });
  const g2 = createRebootCampaign(DATA, { playerFactionId: 2, seed: 1008 });

  const yanZhou = byKey(g1.cities, 'yan_zhou');
  const huLao = byKey(g1.cities, 'hu_lao_guan');
  const caoCao = byKey(g1.officers, 'cao_cao');
  const xiahouDun = byKey(g1.officers, 'xiahou_dun');
  const lvBu = byKey(g1.officers, 'lv_bu');
  const huaXiong = byKey(g1.officers, 'hua_xiong');

  const f1 = createFieldBattle(g1, {
    cityId: huLao.id,
    fromCityId: yanZhou.id,
    attackerFaction: 2,
    defenderFaction: 0,
    attackerIds: [caoCao.id, xiahouDun.id],
    defenderIds: [lvBu.id, huaXiong.id],
    attChest: { gold: 800, rice: 12000 },
    defChest: { gold: 900, rice: 15000 },
    seed: 999,
  });

  // Mutate state mid-battle: position units, cast a strategy, advance 1 day
  const uCao = findFieldUnit(f1, caoCao.id);
  const uHua = findFieldUnit(f1, huaXiong.id);
  for (let x = 10; x <= 14; x++) f1.map.grid[9][x] = TERRAIN.plain;
  uCao.x = 10; uCao.y = 9;
  uHua.x = 12; uHua.y = 9;
  f1.pool.att = 50;
  castStrategy(f1, { casterId: caoCao.id, strategyId: 'fire_attack', targetId: huaXiong.id });
  endFieldTurn(f1);
  endFieldTurn(f1);

  // Serialize to pure JSON string and restore onto fresh g2
  const json = JSON.stringify(snapshotField(f1));
  const f2 = restoreField(JSON.parse(json), g2);
  assert.deepEqual(snapshotField(f2), snapshotField(f1));

  // Continue both f1 and f2 with identical actions and no external rng override (internal rngState must match)
  const r1a = castStrategy(f1, { casterId: caoCao.id, strategyId: 'fire_attack', targetId: huaXiong.id });
  const r2a = castStrategy(f2, { casterId: caoCao.id, strategyId: 'fire_attack', targetId: huaXiong.id });
  assert.equal(r1a.roll, r2a.roll);
  assert.equal(r1a.p, r2a.p);
  assert.equal(r1a.totalDamage, r2a.totalDamage);

  // Advance 3 more days across weather update boundary
  for (let i = 0; i < 6; i++) {
    endFieldTurn(f1);
    endFieldTurn(f2);
  }
  assert.equal(f1.weather, f2.weather);
  assert.equal(f1.windDir, f2.windDir);
  assert.equal(f1.rngState, f2.rngState);
  assert.deepEqual(snapshotField(f1), snapshotField(f2));
});

test('post-battle settlement: formal city devastation vs pass exemption, office reclamation, artifact looting & invariants', () => {
  // Part A: Formal city capture -> war devastation + warTornMonths = 6 + office reclamation + artifact looting
  const g = createRebootCampaign(DATA, { playerFactionId: 2, seed: 1009 });
  const yanZhou = byKey(g.cities, 'yan_zhou');
  const luoYang = byKey(g.cities, 'luo_yang');
  const huLao = byKey(g.cities, 'hu_lao_guan');
  const wanCheng = byKey(g.cities, 'wan_cheng');
  const caoCao = byKey(g.officers, 'cao_cao');
  const xiahouDun = byKey(g.officers, 'xiahou_dun');
  const dongZhuo = byKey(g.officers, 'dong_zhuo');
  const xuRong = byKey(g.officers, 'xu_rong');
  const liRu = byKey(g.officers, 'li_ru');

  // Give Dong Zhuo a 3rd formal city (wan_cheng) so rank 2 unlocks, then appoint xu_rong & li_ru to rank 2!
  wanCheng.faction = 0;
  const app1 = appointOffice(g, { factionId: 0, officerId: xuRong.id, rank: 2 });
  const app2 = appointOffice(g, { factionId: 0, officerId: liRu.id, rank: 2 });
  assert.equal(app1.ok, true);
  assert.equal(app2.ok, true);
  assert.equal(xuRong.officeRank, 2);
  assert.equal(liRu.officeRank, 2);

  // Give Cao Cao Hu Lao Guan so Cao Cao can legally march from Yan Zhou -> Luo Yang (through own pass)
  huLao.faction = 2;
  refreshFactionTurnResources(g, 2);

  // Give xu_rong a named artifact (art_seven_star) before battle to test battle death artifact looting!
  const sevenStarRec = getArtifactRecord(g, 'art_seven_star');
  assert.ok(sevenStarRec);
  if (sevenStarRec.holderType === 'officer') {
    const prevO = g.officers.find((o) => o.id === sevenStarRec.holderId);
    if (prevO) prevO.artifacts[sevenStarRec.slot] = null;
  }
  sevenStarRec.holderType = 'officer';
  sevenStarRec.holderId = xuRong.id;
  sevenStarRec.discovered = true;
  xuRong.artifacts[sevenStarRec.slot] = sevenStarRec.id;
  assert.equal(validateArtifactInvariants(g).ok, true);

  const popBefore = luoYang.pop;
  const comBefore = luoYang.commerce;
  const ordBefore = luoYang.order;
  const defBefore = luoYang.defense;

  const sortie = launchSortie(g, {
    fromCityId: yanZhou.id,
    toCityId: luoYang.id,
    officerIds: [caoCao.id, xiahouDun.id],
    commanderId: caoCao.id,
    riceCarried: 2000,
    goldCarried: 400,
  });
  assert.equal(sortie.ok, true);
  assert.equal(sortie.mode, 'field_battle');
  const field = sortie.field;

  // Simulate xu_rong slain in battle and attacker capturing castle
  const uXu = findFieldUnit(field, xuRong.id);
  assert.ok(uXu);
  uXu.hp = 0;
  uXu.soldiers = 0;
  uXu.gone = true;
  uXu.fate = 'dead';
  field.day = 6;
  field.over = { winner: 'att', loser: 'def', reason: 'castle_captured' };

  const settled = settleFieldBattle(g, field, { rng: createRng(11) });
  assert.equal(settled.ok, true);
  assert.equal(settled.captured, true);
  assert.equal(g.inBattle, false);
  assert.equal(g.activeBattle, null);
  assert.equal(luoYang.faction, 2);

  // Formal city devastation applied + warTornMonths === 6
  assert.ok(luoYang.pop < popBefore);
  assert.ok(luoYang.commerce < comBefore);
  assert.ok(luoYang.order < ordBefore);
  assert.ok(luoYang.defense < defBefore);
  assert.equal(luoYang.warTornMonths, WAR_TORN_MONTHS);

  // Slain xu_rong's artifact was safely looted into Luo Yang's vault (now owned by Cao Cao)
  assert.equal(xuRong.status, 'dead');
  const vault = getCityVault(g, luoYang.id);
  assert.ok(vault.some((v) => v.key === 'art_seven_star'), 'slain officer artifact looted into battle city vault');

  // Losing Luo Yang dropped Dong Zhuo from 3 -> 2 formal cities, reclaiming li_ru's rank 2 office!
  assert.equal(liRu.officeRank, 0, 'formal city loss reclaims excess rank-2 office seal');
  assert.equal(settled.artifactInvariants.ok, true);
  assert.equal(validateArtifactInvariants(g).ok, true);

  // Part B: Pass capture -> exempt from pop/commerce/order devastation & warTornMonths === 0!
  const gPass = createRebootCampaign(DATA, { playerFactionId: 2, seed: 1010 });
  const pYan = byKey(gPass.cities, 'yan_zhou');
  const pHuLao = byKey(gPass.cities, 'hu_lao_guan');
  const pCao = byKey(gPass.officers, 'cao_cao');
  const pXiahou = byKey(gPass.officers, 'xiahou_dun');

  const pPop0 = pHuLao.pop;
  const pCom0 = pHuLao.commerce;
  const pOrd0 = pHuLao.order;
  const pDef0 = pHuLao.defense;

  const pSortie = launchSortie(gPass, {
    fromCityId: pYan.id,
    toCityId: pHuLao.id,
    officerIds: [pCao.id, pXiahou.id],
    commanderId: pCao.id,
    riceCarried: 1500,
    goldCarried: 300,
  });
  assert.equal(pSortie.ok, true);
  assert.equal(pSortie.mode, 'field_battle');

  // Defender retreats from pass -> attacker captures pass
  const ret = retreatFromField(pSortie.field, 'def');
  assert.equal(ret.ok, true);
  assert.equal(ret.winner, 'att');

  const pSettled = settleFieldBattle(gPass, pSortie.field, { rng: createRng(12) });
  assert.equal(pSettled.ok, true);
  assert.equal(pHuLao.faction, 2);
  assert.equal(pHuLao.pop, pPop0, 'pass exempt from population devastation');
  assert.equal(pHuLao.commerce, pCom0, 'pass exempt from commerce devastation');
  assert.equal(pHuLao.order, pOrd0, 'pass exempt from order devastation');
  assert.equal(pHuLao.warTornMonths, 0, 'pass does not suffer warTornMonths');
  assert.ok(pHuLao.defense < pDef0, 'pass takes defense wear only');
  assert.equal(pSettled.artifactInvariants.ok, true);
  assert.equal(validateArtifactInvariants(gPass).ok, true);
});

test('edge cases: castle move capture, held movement lock, rattan armor fire weakness, comrade bond, capture execute/recruit & faction fall', () => {
  const g = createRebootCampaign(DATA, { playerFactionId: 1, seed: 1011 });
  const nanPi = byKey(g.cities, 'nan_pi');
  const pingYuan = byKey(g.cities, 'ping_yuan'); // Liu Bei's sole city!
  const yanLiang = byKey(g.officers, 'yan_liang');
  const wenChou = byKey(g.officers, 'wen_chou'); // comrade (+5) with yan_liang in relations.json!
  const juShou = byKey(g.officers, 'ju_shou'); // high-int strategist for repeating_xbow
  const guanYu = byKey(g.officers, 'guan_yu');
  const zhangFei = byKey(g.officers, 'zhang_fei');

  yanLiang.city = nanPi.id;
  wenChou.city = nanPi.id;
  juShou.city = nanPi.id;
  yanLiang.soldiers = 3000;
  wenChou.soldiers = 3000;
  juShou.soldiers = 3000;

  const sortie = launchSortie(g, {
    fromCityId: nanPi.id,
    toCityId: pingYuan.id,
    officerIds: [yanLiang.id, wenChou.id, juShou.id],
    commanderId: yanLiang.id,
    riceCarried: 1500,
    goldCarried: 300,
  });
  assert.equal(sortie.ok, true);
  assert.equal(sortie.mode, 'field_battle');
  const field = sortie.field;

  const uYan = findFieldUnit(field, yanLiang.id);
  const uWen = findFieldUnit(field, wenChou.id);
  const uJu = findFieldUnit(field, juShou.id);
  const uGuan = findFieldUnit(field, guanYu.id);

  // Comrade bond (+5) at Manhattan <= 2
  uYan.x = 10; uYan.y = 9;
  uWen.x = 11; uWen.y = 10; // Manhattan = 2
  uJu.x = 10; uJu.y = 8;
  const comSyn = getFieldBondSynergy(field, yanLiang.id);
  assert.equal(comSyn.allies.length, 1);
  assert.equal(comSyn.allies[0].type, 'comrade');
  assert.equal(comSyn.allies[0].bonus, 5);

  // Rattan armor fire weakness (+35% fire dmg taken) vs physical reduction (-22% repeating_xbow dmg taken)
  uGuan.x = 12; uGuan.y = 9;
  field.map.grid[9][12] = TERRAIN.plain;
  field.pool.att = 60;
  const fireNoRattan = previewStrategy(field, { casterId: juShou.id, strategyId: 'fire_attack', targetId: guanYu.id }).estimatedDamage.expected;
  const xbowNoRattan = previewStrategy(field, { casterId: juShou.id, strategyId: 'repeating_xbow', targetId: guanYu.id }).estimatedDamage.expected;
  const rattanRec = getArtifactRecord(g, 'art_rattan_armor');
  const savedRattan = { ...rattanRec };
  rattanRec.holderType = 'officer';
  rattanRec.holderId = guanYu.id;
  rattanRec.discovered = true;
  guanYu.artifacts.armor = rattanRec.id;
  const fireWithRattan = previewStrategy(field, { casterId: juShou.id, strategyId: 'fire_attack', targetId: guanYu.id }).estimatedDamage.expected;
  const xbowWithRattan = previewStrategy(field, { casterId: juShou.id, strategyId: 'repeating_xbow', targetId: guanYu.id }).estimatedDamage.expected;
  assert.ok(fireWithRattan > fireNoRattan, 'rattan armor increases fire damage taken');
  assert.ok(xbowWithRattan < xbowNoRattan, 'rattan armor reduces physical/archery damage taken');
  guanYu.artifacts.armor = null;
  Object.assign(rattanRec, savedRattan);

  // Held unit cannot move
  uYan.holdDays = 2;
  const heldMove = moveUnit(field, { unitId: yanLiang.id, toX: 11, toY: 9 });
  assert.equal(heldMove.ok, false);
  assert.equal(heldMove.code, 'unit_held');
  uYan.holdDays = 0;

  // Move attacker onto castle tile -> immediate castle_captured win!
  const { x: cx, y: cy } = field.map.castle;
  const adjX = cx > 1 ? cx - 1 : cx + 1;
  // Clear any unit sitting on castle or adjacent tile
  for (const u of field.units) {
    if (u.id !== yanLiang.id && ((u.x === cx && u.y === cy) || (u.x === adjX && u.y === cy))) {
      u.x = 2; u.y = 2;
    }
  }
  uYan.x = adjX; uYan.y = cy;
  field.pool.att = 30;
  const capMove = moveUnit(field, { unitId: yanLiang.id, toX: cx, toY: cy });
  assert.equal(capMove.ok, true);
  assert.equal(field.over.winner, 'att');
  assert.equal(field.over.reason, 'castle_captured');

  // Mark Zhang Fei captured and execute him -> his artifact (art_serpent_spear) seized into ping_yuan vault!
  // Meanwhile Liu Bei loses his sole city -> faction 4 falls cleanly; surviving officers become ronin keeping artifacts!
  const uZhang = findFieldUnit(field, zhangFei.id);
  uZhang.fate = 'captured';
  uZhang.capturedBy = 'att';
  const settled = settleFieldBattle(g, field, {
    captureDecisions: { [zhangFei.id]: 'execute' },
    rng: createRng(707),
  });
  assert.equal(settled.ok, true);
  assert.equal(zhangFei.status, 'dead');
  assert.ok(getCityVault(g, pingYuan.id).some((v) => v.key === 'art_serpent_spear'), 'executed prisoner artifact enters captor vault');
  assert.equal(g.factions.find((f) => f.id === 4).alive, false, 'Liu Bei faction falls on losing last city');
  assert.equal(guanYu.status, 'ronin', 'displaced survivor becomes ronin');
  assert.equal(guanYu.artifacts.weapon, byKey(g.items, 'art_green_dragon').id, 'ronin retains equipped artifact');
  assert.equal(settled.artifactInvariants.ok, true);
  assert.equal(validateArtifactInvariants(g).ok, true);
});

// ---------- Adversarial Review Regression Tests (BLOCKER 1..10, MINOR 1..8, NIT 2..3) ----------

test('BLOCKER 1: field weapon shop std_plate_armor -> std_crane_cloak swap syncs unit.soldiers without troop/manpower duplication', () => {
  const g = createRebootCampaign(DATA, { playerFactionId: 4, seed: 2001 });
  const pingYuan = byKey(g.cities, 'ping_yuan');
  const luoYang = byKey(g.cities, 'luo_yang');
  const liuBei = byKey(g.officers, 'liu_bei');
  const jianYong = byKey(g.officers, 'jian_yong');
  const dongZhuo = byKey(g.officers, 'dong_zhuo');

  const stdPlate = byKey(g.items, 'std_plate_armor');
  const stdCrane = byKey(g.items, 'std_crane_cloak');
  assert.ok(stdPlate && stdCrane);

  // Set base lead = 82 at rank 0 so std_plate_armor (+3 lead -> 3550 -> cap 4000) drops to cap 3000 with std_crane_cloak (3460 -> cap 3000).
  jianYong.officeRank = 0;
  jianYong.base.lead = 82;
  jianYong.artifacts.armor = null;
  jianYong.stdArmor = stdPlate.id;
  assert.equal(troopCap(g, jianYong), 4000);
  jianYong.soldiers = 4000;
  jianYong.city = pingYuan.id;

  const manpowerBefore = pingYuan.manpower;
  const field = createFieldBattle(g, {
    cityId: luoYang.id,
    fromCityId: pingYuan.id,
    attackerFaction: 4,
    defenderFaction: 0,
    attackerIds: [liuBei.id, jianYong.id],
    defenderIds: [dongZhuo.id],
    attChest: { gold: 2000, rice: 10000 },
    defChest: { gold: 1000, rice: 10000 },
    seed: 501,
  });

  const weaponV = field.map.villages.find((v) => v.kind === 'weapon_shop');
  assert.ok(weaponV);
  const uJian = findFieldUnit(field, jianYong.id);
  uJian.x = weaponV.x;
  uJian.y = weaponV.y;

  const swapRes = useFieldVillage(field, { unitId: jianYong.id, action: 'weapon_shop', itemId: stdCrane.id });
  assert.equal(swapRes.ok, true);
  assert.equal(jianYong.stdArmor, stdCrane.id);
  assert.equal(troopCap(g, jianYong), 3000);
  assert.equal(jianYong.soldiers, 3000, 'officer soldiers reconciled to lower troopCap');
  assert.equal(uJian.soldiers, 3000, 'field unit.soldiers immediately synced down to officer.soldiers');
  assert.equal(pingYuan.manpower, manpowerBefore + 1000, 'excess 1000 soldiers returned once to city manpower');
  assert.equal(uJian.soldiers + pingYuan.manpower, 4000 + manpowerBefore, 'total troops + manpower conserved with zero duplication');

  // Settling the battle must keep soldiers at 3000 (never resurrecting 4000 on officer).
  field.over = { winner: 'att', loser: 'def', reason: 'castle_captured' };
  const settled = settleFieldBattle(g, field, { rng: createRng(502) });
  assert.equal(settled.ok, true);
  assert.equal(jianYong.soldiers, 3000);
  assert.equal(pingYuan.manpower, manpowerBefore + 1000);
});

test('BLOCKER 2 + MINOR 4 + MINOR 7: Qimen scaling matches previewStrategy, clears on caster death/retreat/defection, and ends battle after starvation/Qimen kills', () => {
  const g = createRebootCampaign(DATA, { playerFactionId: 2, seed: 2002 });
  const yanZhou = byKey(g.cities, 'yan_zhou');
  const luoYang = byKey(g.cities, 'luo_yang');
  const caoCao = byKey(g.officers, 'cao_cao');
  const zhugeLiang = byKey(g.officers, 'zhuge_liang');
  const huaXiong = byKey(g.officers, 'hua_xiong');
  const fanChou = byKey(g.officers, 'fan_chou');
  const liJue = byKey(g.officers, 'li_jue');

  zhugeLiang.faction = 2;
  zhugeLiang.status = 'serving';
  zhugeLiang.city = yanZhou.id;
  zhugeLiang.soldiers = 3000;
  caoCao.soldiers = 3000;
  huaXiong.soldiers = 3000;
  fanChou.soldiers = 3000;
  liJue.soldiers = 3000;

  // Give Zhuge Liang art_taiping_yaoshu (arcane_fire_water +12%) and Hua Xiong std_plate_armor (dmgReducePct 7%)
  const taiping = getArtifactRecord(g, 'art_taiping_yaoshu');
  const savedTaiping = { ...taiping };
  taiping.holderType = 'officer';
  taiping.holderId = zhugeLiang.id;
  taiping.discovered = true;
  zhugeLiang.artifacts.book = taiping.id;
  const stdPlate = byKey(g.items, 'std_plate_armor');

  const field = createFieldBattle(g, {
    cityId: luoYang.id,
    fromCityId: yanZhou.id,
    attackerFaction: 2,
    defenderFaction: 0,
    attackerIds: [caoCao.id, zhugeLiang.id],
    defenderIds: [huaXiong.id, fanChou.id, liJue.id],
    attChest: { gold: 1000, rice: 20000 },
    defChest: { gold: 1000, rice: 20000 },
    weatherOverride: 'clear',
    seed: 601,
  });

  const uZhuge = findFieldUnit(field, zhugeLiang.id);
  const uHua = findFieldUnit(field, huaXiong.id);
  const uFan = findFieldUnit(field, fanChou.id);
  const uLi = findFieldUnit(field, liJue.id);
  for (let x = 9; x <= 14; x++) field.map.grid[9][x] = TERRAIN.plain;
  uZhuge.x = 10; uZhuge.y = 9;
  uHua.x = 12; uHua.y = 9;
  uFan.x = 13; uFan.y = 9;
  uLi.x = 14; uLi.y = 9;
  field.pool.att = 80;

  // MINOR 7: Qimen preview scales with arcane_fire_water & target dmgReducePct and matches daily tick exactly!
  const prevNoArmor = previewStrategy(field, { casterId: zhugeLiang.id, strategyId: 'qimen', targetId: huaXiong.id });
  assert.equal(prevNoArmor.ok, true);
  assert.equal(prevNoArmor.estimatedDamage.perDay, true);
  huaXiong.stdArmor = stdPlate.id;
  const prevWithArmor = previewStrategy(field, { casterId: zhugeLiang.id, strategyId: 'qimen', targetId: huaXiong.id });
  assert.ok(prevWithArmor.estimatedDamage.expected < prevNoArmor.estimatedDamage.expected, 'target dmgReducePct lowers Qimen per-day damage');

  const qCast = castStrategy(field, { casterId: zhugeLiang.id, strategyId: 'qimen', targetId: huaXiong.id, rng: fixedD100Rng(10) });
  assert.equal(qCast.ok, true);
  assert.equal(qCast.hit, true);
  assert.equal(uHua.qimenDays, 4);

  const huaSoldiersBeforeTick = uHua.soldiers;
  endFieldTurn(field);
  const dayTick = endFieldTurn(field);
  assert.equal(dayTick.qimenTicks.length, 1);
  assert.equal(dayTick.qimenTicks[0].loss, prevWithArmor.estimatedDamage.expected, 'Qimen daily tick matches previewStrategy per-day estimate');
  assert.equal(uHua.soldiers, huaSoldiersBeforeTick - prevWithArmor.estimatedDamage.expected);

  // BLOCKER 2a: Caster dies -> next day tick immediately clears qimenDays & qimenCasterId (no permanent trap)
  uZhuge.gone = true;
  uZhuge.fate = 'dead';
  const huaAfterDeathTickBefore = uHua.soldiers;
  endFieldTurn(field);
  const clearTick1 = endFieldTurn(field);
  assert.equal(clearTick1.qimenTicks.length, 0);
  assert.equal(uHua.qimenDays, 0);
  assert.equal(uHua.qimenCasterId, null);
  assert.equal(uHua.soldiers, huaAfterDeathTickBefore);

  // BLOCKER 2b: Caster retreats -> immediately clears qimenDays on next tick
  uZhuge.gone = false;
  uZhuge.fate = null;
  uFan.qimenDays = 3;
  uFan.qimenCasterId = uZhuge.id;
  uZhuge.gone = true;
  uZhuge.fate = 'retreat';
  endFieldTurn(field);
  endFieldTurn(field);
  assert.equal(uFan.qimenDays, 0);
  assert.equal(uFan.qimenCasterId, null);

  // BLOCKER 2c: Caster defects to same side -> immediately clears qimenDays without damaging new ally
  uZhuge.gone = false;
  uZhuge.fate = null;
  uFan.qimenDays = 3;
  uFan.qimenCasterId = uZhuge.id;
  uZhuge.side = 'def';
  const fanBeforeAllyTick = uFan.soldiers;
  endFieldTurn(field);
  const allyTick = endFieldTurn(field);
  assert.equal(allyTick.qimenTicks.length, 0);
  assert.equal(uFan.qimenDays, 0);
  assert.equal(uFan.qimenCasterId, null);
  assert.equal(uFan.soldiers, fanBeforeAllyTick);

  // BLOCKER 2d: Target defects via persuade -> immediately clears target.qimenDays & qimenCasterId
  uZhuge.side = 'att';
  uLi.qimenDays = 4;
  uLi.qimenCasterId = uZhuge.id;
  liJue.loyalty = 40;
  field.pool.att = 50;
  const uCao = findFieldUnit(field, caoCao.id);
  uCao.x = 11; uCao.y = 9;
  const defRes = castStrategy(field, { casterId: caoCao.id, strategyId: 'persuade', targetId: liJue.id, rng: fixedD100Rng(10) });
  assert.equal(defRes.ok, true);
  assert.equal(defRes.hit, true);
  assert.equal(uLi.defected, true);
  assert.equal(uLi.qimenDays, 0);
  assert.equal(uLi.qimenCasterId, null);

  // MINOR 4a: Qimen tick eliminating enemy commander ends battle immediately before wavering
  uHua.commander = true;
  uHua.soldiers = 50;
  uHua.qimenDays = 2;
  uHua.qimenCasterId = uZhuge.id;
  uCao.morale = 5; // would waver if battle did not stop after Qimen loop
  endFieldTurn(field);
  const qEndTick = endFieldTurn(field, { rng: fixedD100Rng(1) });
  assert.ok(qEndTick.over);
  assert.equal(qEndTick.over.winner, 'att');
  assert.equal(qEndTick.over.reason, 'commander_lost');
  assert.equal(qEndTick.waveringEvents.length, 0, 'battle ended after Qimen loop before wavering ran');

  // Restore artifact
  zhugeLiang.artifacts.book = null;
  Object.assign(taiping, savedTaiping);

  // MINOR 4b: Starvation eliminating commander on day 1 ends battle immediately even while subordinate survives
  const g2 = createRebootCampaign(DATA, { playerFactionId: 2, seed: 2003 });
  const fStarve = createFieldBattle(g2, {
    cityId: byKey(g2.cities, 'hu_lao_guan').id,
    fromCityId: byKey(g2.cities, 'yan_zhou').id,
    attackerFaction: 2,
    defenderFaction: 0,
    attackerIds: [byKey(g2.officers, 'cao_cao').id, byKey(g2.officers, 'xiahou_dun').id],
    defenderIds: [byKey(g2.officers, 'hua_xiong').id],
    attChest: { gold: 500, rice: 0 },
    defChest: { gold: 500, rice: 10000 },
    seed: 602,
  });
  const sCao = findFieldUnit(fStarve, byKey(g2.officers, 'cao_cao').id);
  const sDun = findFieldUnit(fStarve, byKey(g2.officers, 'xiahou_dun').id);
  sCao.soldiers = 80; // dies on day 1 starvation (min loss 100)
  sDun.soldiers = 3000; // still alive -> totalSideTroops > 0, must detect commander_lost immediately!
  endFieldTurn(fStarve);
  const stRes = endFieldTurn(fStarve);
  assert.ok(stRes.over);
  assert.equal(stRes.over.winner, 'def');
  assert.equal(stRes.over.reason, 'commander_lost');
  assert.equal(stRes.qimenTicks.length, 0);
  assert.equal(stRes.waveringEvents.length, 0);
});

test('BLOCKER 3 & BLOCKER 4: allied sortie rejected with target_faction_allied; launchSortie reconciles defender overflow & reserves 0-soldier defenders atomically', () => {
  const g = createRebootCampaign(DATA, { playerFactionId: 2, seed: 2004 });
  const yanZhou = byKey(g.cities, 'yan_zhou');
  const huLao = byKey(g.cities, 'hu_lao_guan');
  const caoCao = byKey(g.officers, 'cao_cao');
  const xiahouDun = byKey(g.officers, 'xiahou_dun');
  const huaXiong = byKey(g.officers, 'hua_xiong');
  const lvBu = byKey(g.officers, 'lv_bu');
  const caoFac = g.factions.find((f) => f.id === 2);

  // BLOCKER 3: active alliance blocks sortie atomically
  g.diplomacy.alliances.push({ a: 2, b: 0, monthsLeft: 6 });
  const books0 = caoFac.strategicBooks;
  const rice0 = yanZhou.rice;
  const gold0 = yanZhou.gold;
  const alliedRes = launchSortie(g, {
    fromCityId: yanZhou.id,
    toCityId: huLao.id,
    officerIds: [caoCao.id, xiahouDun.id],
    commanderId: caoCao.id,
    riceCarried: 1000,
    goldCarried: 200,
  });
  assert.equal(alliedRes.ok, false);
  assert.equal(alliedRes.code, 'target_faction_allied');
  assert.equal(caoFac.strategicBooks, books0, 'allied rejection spends 0 strategic books');
  assert.equal(yanZhou.rice, rice0);
  assert.equal(yanZhou.gold, gold0);

  // Expired alliance (monthsLeft: 0) does NOT block
  g.diplomacy.alliances[0].monthsLeft = 0;

  // BLOCKER 4: over-cap defender + 0-soldier defender
  const lvCap = troopCap(g, lvBu);
  lvBu.soldiers = lvCap + 2500; // illegal overflow on defender
  huaXiong.soldiers = 0; // 0-soldier defender must go to reserveDefIds, not deployed on field!
  const huLaoManpower0 = huLao.manpower;
  const huLaoGold0 = huLao.gold;
  const huLaoRice0 = huLao.rice;

  // First check failed sortie (0 books) performs ZERO mutations
  caoFac.strategicBooks = 0;
  const noBookFail = launchSortie(g, {
    fromCityId: yanZhou.id,
    toCityId: huLao.id,
    officerIds: [caoCao.id, xiahouDun.id],
    commanderId: caoCao.id,
    riceCarried: 1000,
    goldCarried: 200,
  });
  assert.equal(noBookFail.ok, false);
  assert.equal(noBookFail.code, 'insufficient_strategic_books');
  assert.equal(yanZhou.rice, rice0);
  assert.equal(huLao.gold, huLaoGold0);
  assert.equal(huLao.rice, huLaoRice0);
  assert.equal(lvBu.soldiers, lvCap + 2500, 'failed sortie must not mutate defender state');

  // Now launch with available book -> reconciles lvBu overflow cleanly without throwing, puts 0-soldier huaXiong in reserves
  caoFac.strategicBooks = books0;
  const okLaunch = launchSortie(g, {
    fromCityId: yanZhou.id,
    toCityId: huLao.id,
    officerIds: [caoCao.id, xiahouDun.id],
    commanderId: caoCao.id,
    riceCarried: 1000,
    goldCarried: 200,
  });
  assert.equal(okLaunch.ok, true);
  assert.equal(okLaunch.mode, 'field_battle');
  assert.equal(lvBu.soldiers, lvCap, 'defender overflow reconciled to troopCap before createFieldBattle');
  assert.equal(huLao.manpower, huLaoManpower0 + 2500, 'reconciled defender excess returned to defender city manpower');
  assert.deepEqual(okLaunch.deployedDefenders, [lvBu.id], 'only armed defenders deploy on field');
  assert.deepEqual(okLaunch.reserveDefenders, [huaXiong.id], '0-soldier garrison officer placed in reserves');
});

test('BLOCKER 5: persuade defection hygiene (officeRank/debuffs/ambush) survives snapshotField -> restoreField -> settleFieldBattle', () => {
  const g1 = createRebootCampaign(DATA, { playerFactionId: 2, seed: 2005 });
  const g2 = createRebootCampaign(DATA, { playerFactionId: 2, seed: 2005 });

  const luoYang1 = byKey(g1.cities, 'luo_yang');
  const yanZhou1 = byKey(g1.cities, 'yan_zhou');
  const cao1 = byKey(g1.officers, 'cao_cao');
  const dong1 = byKey(g1.officers, 'dong_zhuo');
  const liRu1 = byKey(g1.officers, 'li_ru');
  const xuRong1 = byKey(g1.officers, 'xu_rong');

  // Give li_ru rank 1 office, province inspector seat, debuffs, and an active defender ambush on g1 (and matching officeRank/inspector on g2)
  liRu1.officeRank = 1;
  liRu1.loyalty = 40;
  g1.provinceInspectors[0] = { [luoYang1.province]: liRu1.id };

  const liRu2 = byKey(g2.officers, 'li_ru');
  liRu2.officeRank = 1;
  liRu2.loyalty = 40;
  g2.provinceInspectors[0] = { [luoYang1.province]: liRu2.id };

  const field1 = createFieldBattle(g1, {
    cityId: luoYang1.id,
    fromCityId: yanZhou1.id,
    attackerFaction: 2,
    defenderFaction: 0,
    attackerIds: [cao1.id],
    defenderIds: [dong1.id, liRu1.id, xuRong1.id],
    attChest: { gold: 1000, rice: 15000 },
    defChest: { gold: 1000, rice: 15000 },
    seed: 701,
  });

  const uCao = findFieldUnit(field1, cao1.id);
  const uLiRu = findFieldUnit(field1, liRu1.id);
  for (let x = 9; x <= 14; x++) field1.map.grid[9][x] = TERRAIN.plain;
  field1.map.grid[9][12] = TERRAIN.forest;
  uCao.x = 10; uCao.y = 9;
  uLiRu.x = 12; uLiRu.y = 9;
  uLiRu.holdDays = 2;
  uLiRu.qimenDays = 3;
  uLiRu.qimenCasterId = uCao.id;
  uLiRu.tauntedDays = 2;
  field1.ambushes.def = { casterId: uLiRu.id, x: 12, y: 9, daysLeft: 4, radius: 2 };
  field1.pool.att = 50;

  const pers = castStrategy(field1, { casterId: cao1.id, strategyId: 'persuade', targetId: liRu1.id, rng: fixedD100Rng(10) });
  assert.equal(pers.ok, true);
  assert.equal(pers.hit, true);
  assert.equal(uLiRu.defected, true);
  assert.equal(uLiRu.side, 'att');
  assert.equal(liRu1.faction, 2);
  assert.equal(liRu1.officeRank, 0, 'persuade immediately clears officeRank');
  assert.equal(liRu1.isRuler, false, 'persuade immediately clears isRuler');
  assert.equal(uLiRu.holdDays, 0);
  assert.equal(uLiRu.qimenDays, 0);
  assert.equal(uLiRu.qimenCasterId, null);
  assert.equal(uLiRu.tauntedDays, 0);
  assert.equal(field1.ambushes.def, null, 'persuade deletes defector ambush');

  // Verify triggerAmbushIfAny also rejects any stale trap whose caster is no longer on foeSide
  field1.ambushes.def = { casterId: uLiRu.id, x: 12, y: 9, daysLeft: 4, radius: 2 };
  uLiRu.x = 14; uLiRu.y = 9; // clear (12,9)
  const moveRes = moveUnit(field1, { unitId: cao1.id, toX: 12, toY: 9 });
  assert.equal(moveRes.ok, true);
  assert.equal(moveRes.ambush, null, 'stale ambush with defected caster must not trigger');
  assert.equal(field1.ambushes.def, null, 'stale ambush cleared on inspection');

  // Snapshot & restore onto g2 (where liRu2 still had faction 0 & officeRank 1!) -> restoreField must sync defection!
  const snap = snapshotField(field1);
  const field2 = restoreField(snap, g2);
  assert.equal(liRu2.faction, 2, 'restoreField syncs defected officer faction');
  assert.equal(liRu2.officeRank, 0, 'restoreField clears defected officer officeRank');
  assert.equal(liRu2.isRuler, false, 'restoreField clears defected officer isRuler');

  // Even if defected officer is later captured and settled on g2, settleFieldBattle cleans up faction, office & inspectors!
  const uLiRu2 = findFieldUnit(field2, liRu2.id);
  liRu2.officeRank = 1; // verify settleFieldBattle also releases office before captured branch
  uLiRu2.fate = 'captured';
  uLiRu2.capturedBy = 'def'; // rescued by winning attacker!
  field2.over = { winner: 'att', loser: 'def', reason: 'castle_captured' };
  const settled = settleFieldBattle(g2, field2, { rng: createRng(702) });
  assert.equal(settled.ok, true);
  assert.equal(liRu2.faction, 2);
  assert.equal(liRu2.officeRank, 0);
  assert.equal(liRu2.isRuler, false);
  assert.equal(g2.provinceInspectors[0]?.[luoYang1.province], undefined, 'defected officer scrubbed from old faction provinceInspectors');
});

test('BLOCKER 6: noBattleDeath forbids execute and spares hp=0 fallen officers; immune officers cannot be executed even when noBattleDeath is false', () => {
  // Part A: noBattleDeath: true spares fallen hp=0 officers and downgrades execute -> release
  const gSafe = createRebootCampaign(DATA, { playerFactionId: 1, seed: 2006 });
  gSafe.options = { ...(gSafe.options ?? {}), noBattleDeath: true };
  const nanPi = byKey(gSafe.cities, 'nan_pi');
  const pingYuan = byKey(gSafe.cities, 'ping_yuan');
  const yanLiang = byKey(gSafe.officers, 'yan_liang');
  const wenChou = byKey(gSafe.officers, 'wen_chou');
  const guanYu = byKey(gSafe.officers, 'guan_yu');
  const zhangFei = byKey(gSafe.officers, 'zhang_fei');
  const liuBei = byKey(gSafe.officers, 'liu_bei');

  yanLiang.city = nanPi.id;
  wenChou.city = nanPi.id;
  yanLiang.soldiers = 3000;
  wenChou.soldiers = 3000;

  const fieldA = createFieldBattle(gSafe, {
    cityId: pingYuan.id,
    fromCityId: nanPi.id,
    attackerFaction: 1,
    defenderFaction: 4,
    attackerIds: [yanLiang.id, wenChou.id],
    defenderIds: [liuBei.id, guanYu.id, zhangFei.id],
    attChest: { gold: 500, rice: 5000 },
    defChest: { gold: 500, rice: 5000 },
    seed: 801,
  });

  // Mark Zhang Fei hp=0 fallen and Guan Yu explicitly captured, then ask to execute BOTH!
  const uZhang = findFieldUnit(fieldA, zhangFei.id);
  const uGuan = findFieldUnit(fieldA, guanYu.id);
  uZhang.hp = 0;
  uZhang.fate = 'dead';
  uGuan.fate = 'captured';
  uGuan.capturedBy = 'att';
  fieldA.over = { winner: 'att', loser: 'def', reason: 'castle_captured' };

  const resSafe = settleFieldBattle(gSafe, fieldA, {
    captureDecisions: { [zhangFei.id]: 'execute', [guanYu.id]: 'execute' },
    rng: createRng(802),
  });
  assert.equal(resSafe.ok, true);
  assert.equal(resSafe.deadIds.length, 0, 'noBattleDeath forbids all battle deaths and executions');
  assert.notEqual(zhangFei.status, 'dead', 'fallen hp=0 officer spared under noBattleDeath');
  assert.equal(zhangFei.hp, 30);
  assert.equal(zhangFei.health, 'heavy_wound');
  assert.notEqual(guanYu.status, 'dead', 'captured officer cannot be executed under noBattleDeath');
  assert.equal(resSafe.captureResults.find((c) => c.officerId === zhangFei.id)?.decision, 'release');
  assert.equal(resSafe.captureResults.find((c) => c.officerId === guanYu.id)?.decision, 'release');

  // Part B: noBattleDeath: false still forbids executing immune officers (loyalty 100 or ruler)
  const gLethal = createRebootCampaign(DATA, { playerFactionId: 1, seed: 2007 });
  gLethal.options = { ...(gLethal.options ?? {}), noBattleDeath: false };
  const lNanPi = byKey(gLethal.cities, 'nan_pi');
  const lPingYuan = byKey(gLethal.cities, 'ping_yuan');
  const lYan = byKey(gLethal.officers, 'yan_liang');
  const lLiu = byKey(gLethal.officers, 'liu_bei');
  const lGuan = byKey(gLethal.officers, 'guan_yu');
  lYan.city = lNanPi.id;
  lYan.soldiers = 3000;
  lGuan.loyalty = 100; // loyalty 100 -> !canBeCaptured

  const fieldB = createFieldBattle(gLethal, {
    cityId: lPingYuan.id,
    fromCityId: lNanPi.id,
    attackerFaction: 1,
    defenderFaction: 4,
    attackerIds: [lYan.id],
    defenderIds: [lLiu.id, lGuan.id],
    attChest: { gold: 500, rice: 5000 },
    defChest: { gold: 500, rice: 5000 },
    seed: 803,
  });
  findFieldUnit(fieldB, lLiu.id).fate = 'captured';
  findFieldUnit(fieldB, lLiu.id).capturedBy = 'att';
  findFieldUnit(fieldB, lGuan.id).fate = 'captured';
  findFieldUnit(fieldB, lGuan.id).capturedBy = 'att';
  fieldB.over = { winner: 'att', loser: 'def', reason: 'castle_captured' };

  const resLethal = settleFieldBattle(gLethal, fieldB, {
    captureDecisions: { [lLiu.id]: 'execute', [lGuan.id]: 'execute' },
    rng: createRng(804),
  });
  assert.equal(resLethal.ok, true);
  assert.equal(resLethal.deadIds.length, 0, 'ruler and loyalty-100 officer cannot be executed');
  assert.notEqual(lLiu.status, 'dead');
  assert.notEqual(lGuan.status, 'dead');
  assert.equal(resLethal.captureResults.find((c) => c.officerId === lLiu.id)?.decision, 'release');
  assert.equal(resLethal.captureResults.find((c) => c.officerId === lGuan.id)?.decision, 'release');
});

test('BLOCKER 7: fallen city treasury stays in battleCity on attacker win; attacker retreat returns att chest to fromCity', () => {
  // Part A: Attacker captures Hu Lao Guan while Dong Zhuo's defender commander retreats to Luo Yang -> def chest stays in Hu Lao Guan!
  const gWin = createRebootCampaign(DATA, { playerFactionId: 2, seed: 2008 });
  const yanZhou = byKey(gWin.cities, 'yan_zhou');
  const huLao = byKey(gWin.cities, 'hu_lao_guan');
  const luoYang = byKey(gWin.cities, 'luo_yang');
  const caoCao = byKey(gWin.officers, 'cao_cao');
  huLao.gold = 777;
  huLao.rice = 4444;
  const luoGold0 = luoYang.gold;
  const luoRice0 = luoYang.rice;

  const sortieWin = launchSortie(gWin, {
    fromCityId: yanZhou.id,
    toCityId: huLao.id,
    officerIds: [caoCao.id],
    commanderId: caoCao.id,
    goldCarried: 300,
    riceCarried: 1500,
  });
  assert.equal(sortieWin.ok, true);
  assert.equal(sortieWin.mode, 'field_battle');
  retreatFromField(sortieWin.field, 'def'); // defenders retreat to Luo Yang!
  const setWin = settleFieldBattle(gWin, sortieWin.field, { rng: createRng(901) });
  assert.equal(setWin.ok, true);
  assert.ok(setWin.retreatedLosers.some((r) => r.cityId === luoYang.id), 'defender retreated to luo_yang');
  assert.equal(luoYang.gold, luoGold0, 'fallen city gold must NOT teleport to retreating defender city');
  assert.equal(luoYang.rice, luoRice0, 'fallen city rice must NOT teleport to retreating defender city');
  assert.equal(huLao.gold, 777 + 300, 'battleCity retains fallen def chest + winning att chest gold');
  assert.equal(huLao.rice, 4444 + 1500, 'battleCity retains fallen def chest + winning att chest rice');

  // Part B: Attacker retreats -> field.chests.att returns to fromCity, field.chests.def stays in battleCity!
  const gRet = createRebootCampaign(DATA, { playerFactionId: 2, seed: 2009 });
  const rYan = byKey(gRet.cities, 'yan_zhou');
  const rHuLao = byKey(gRet.cities, 'hu_lao_guan');
  const rCao = byKey(gRet.officers, 'cao_cao');
  rHuLao.gold = 600;
  rHuLao.rice = 3000;
  const yanGoldBefore = rYan.gold;
  const yanRiceBefore = rYan.rice;

  const sortieRet = launchSortie(gRet, {
    fromCityId: rYan.id,
    toCityId: rHuLao.id,
    officerIds: [rCao.id],
    commanderId: rCao.id,
    goldCarried: 250,
    riceCarried: 1200,
  });
  assert.equal(sortieRet.ok, true);
  retreatFromField(sortieRet.field, 'att');
  const setRet = settleFieldBattle(gRet, sortieRet.field, { rng: createRng(902) });
  assert.equal(setRet.ok, true);
  assert.equal(rYan.gold, yanGoldBefore, 'retreating attacker chest gold returns to fromCity');
  assert.equal(rYan.rice, yanRiceBefore, 'retreating attacker chest rice returns to fromCity');
  assert.equal(rHuLao.gold, 600, 'defending city retains its own treasury');
  assert.equal(rHuLao.rice, 3000, 'defending city retains its own rice');
});

test('BLOCKER 8: 15-defender city with ruler in reserves + recruited prisoner NEVER evicts ruler into ronin', () => {
  const g = createRebootCampaign(DATA, { playerFactionId: 4, seed: 2010 });
  const pingYuan = byKey(g.cities, 'ping_yuan'); // Liu Bei's sole city (cap = 15)
  const nanPi = byKey(g.cities, 'nan_pi');
  const liuBei = byKey(g.officers, 'liu_bei');
  const yanLiang = byKey(g.officers, 'yan_liang');
  const wenChou = byKey(g.officers, 'wen_chou');

  // Fill ping_yuan to exact GARRISON_CAP_FORMAL (15) serving officers for faction 4, with Liu Bei set to 0 soldiers so he waits in reserves!
  liuBei.soldiers = 0;
  const existing = getCityGarrisonOfficers(g, pingYuan);
  const extras = g.officers
    .filter((o) => o.faction === NONE && o.hp > 0 && o.status !== 'dead' && o.id !== yanLiang.id && o.id !== wenChou.id)
    .slice(0, GARRISON_CAP_FORMAL - existing.length);
  assert.equal(existing.length + extras.length, GARRISON_CAP_FORMAL);
  for (const o of extras) {
    o.faction = 4;
    o.status = 'serving';
    o.city = pingYuan.id;
    o.soldiers = 2000;
    o.health = 'healthy';
    o.hp = 100;
  }
  assert.equal(getCityGarrisonOfficers(g, pingYuan).length, GARRISON_CAP_FORMAL);

  yanLiang.city = nanPi.id;
  wenChou.city = nanPi.id;
  yanLiang.soldiers = 3000;
  wenChou.soldiers = 3000;
  wenChou.loyalty = 60;

  const sortie = launchSortie(g, {
    fromCityId: nanPi.id,
    toCityId: pingYuan.id,
    officerIds: [yanLiang.id, wenChou.id],
    commanderId: yanLiang.id,
    riceCarried: 1000,
  });
  assert.equal(sortie.ok, true);
  assert.equal(sortie.mode, 'field_battle');
  assert.ok(sortie.reserveDefenders.includes(liuBei.id), '0-soldier ruler Liu Bei waits in reserveDefenderIds');

  // Defenders win and capture + recruit Wen Chou (16th officer competing for 15 slots in a 1-city faction!)
  const uWen = findFieldUnit(sortie.field, wenChou.id);
  uWen.fate = 'captured';
  uWen.capturedBy = 'def';
  sortie.field.over = { winner: 'def', loser: 'att', reason: 'annihilated' };

  const settled = settleFieldBattle(g, sortie.field, {
    captureDecisions: { [wenChou.id]: 'recruit' },
    rng: createRng(1001),
  });
  assert.equal(settled.ok, true);
  assert.equal(liuBei.status, 'serving', 'ruler must NEVER be evicted into ronin');
  assert.equal(liuBei.faction, 4);
  assert.equal(liuBei.city, pingYuan.id, 'ruler stays stationed in battleCity');
  assert.equal(liuBei.isRuler, true);
  assert.equal(wenChou.status, 'ronin', 'newly recruited overflow officer yields the 16th slot instead of evicting ruler');
  assert.equal(getCityGarrisonOfficers(g, pingYuan).length, GARRISON_CAP_FORMAL);
});

test('BLOCKER 9: 2->3 formal city capture reconciles home ruler troopCap overflow in both direct capture and settleFieldBattle', () => {
  // Part A: Direct capture of 3rd formal city (Cao Cao has 2 formal cities: yan_zhou + pu_yang; captures empty xiao_pei)
  const gDir = createRebootCampaign(DATA, { playerFactionId: 2, seed: 2011 });
  const yanZhou = byKey(gDir.cities, 'yan_zhou');
  const puYang = byKey(gDir.cities, 'pu_yang');
  const xiaoPei = byKey(gDir.cities, 'xiao_pei');
  const caoCao = byKey(gDir.officers, 'cao_cao');
  const xiahouDun = byKey(gDir.officers, 'xiahou_dun');

  assert.equal(countFormalCities(gDir, 2), 2);
  // Keep Cao Cao at home in pu_yang at rank 1 with soldiers right at 2-city troopCap (which includes +1000 rulerTroopBonus)
  caoCao.city = puYang.id;
  caoCao.officeRank = 1;
  const capAt2 = troopCap(gDir, caoCao);
  caoCao.soldiers = capAt2;
  const puYangManpower0 = puYang.manpower;

  // Empty xiao_pei so Xiahou Dun captures it directly from yan_zhou
  for (const o of getCityGarrisonOfficers(gDir, xiaoPei)) o.city = byKey(gDir.cities, 'xu_zhou').id;
  xiahouDun.city = yanZhou.id;
  xiahouDun.soldiers = 2000;

  const dirCap = launchSortie(gDir, {
    fromCityId: yanZhou.id,
    toCityId: xiaoPei.id,
    officerIds: [xiahouDun.id],
    commanderId: xiahouDun.id,
    riceCarried: 800,
  });
  assert.equal(dirCap.ok, true);
  assert.equal(dirCap.mode, 'direct_capture');
  assert.equal(countFormalCities(gDir, 2), 3);
  const capAt3 = troopCap(gDir, caoCao);
  assert.equal(capAt3, capAt2 - 1000, '2->3 formal city growth removes +1000 low-rank ruler subsidy');
  assert.equal(caoCao.soldiers, capAt3, 'home ruler soldiers reconciled down to new troopCap on direct capture');
  assert.equal(puYang.manpower, puYangManpower0 + 1000, 'overflow returned to home ruler city manpower');

  // Part B: Field battle capture of 3rd formal city via settleFieldBattle
  const gBat = createRebootCampaign(DATA, { playerFactionId: 2, seed: 2012 });
  const bYan = byKey(gBat.cities, 'yan_zhou');
  const bPu = byKey(gBat.cities, 'pu_yang');
  const bXiao = byKey(gBat.cities, 'xiao_pei');
  const bCao = byKey(gBat.officers, 'cao_cao');
  const bDun = byKey(gBat.officers, 'xiahou_dun');

  bCao.city = bPu.id;
  bCao.officeRank = 1;
  const bCapAt2 = troopCap(gBat, bCao);
  bCao.soldiers = bCapAt2;
  const bPuManpower0 = bPu.manpower;
  bDun.city = bYan.id;
  bDun.soldiers = 2000;

  // Ensure xiao_pei has at least 1 armed defender so field battle launches
  const xiaoDefs = getCityGarrisonOfficers(gBat, bXiao);
  assert.ok(xiaoDefs.length >= 1);
  xiaoDefs[0].soldiers = Math.max(1000, xiaoDefs[0].soldiers);

  const batLaunch = launchSortie(gBat, {
    fromCityId: bYan.id,
    toCityId: bXiao.id,
    officerIds: [bDun.id],
    commanderId: bDun.id,
    riceCarried: 1000,
  });
  assert.equal(batLaunch.ok, true);
  assert.equal(batLaunch.mode, 'field_battle');
  batLaunch.field.over = { winner: 'att', loser: 'def', reason: 'castle_captured' };

  const batSettled = settleFieldBattle(gBat, batLaunch.field, { rng: createRng(1012) });
  assert.equal(batSettled.ok, true);
  assert.equal(countFormalCities(gBat, 2), 3);
  const bCapAt3 = troopCap(gBat, bCao);
  assert.equal(bCapAt3, bCapAt2 - 1000);
  assert.equal(bCao.soldiers, bCapAt3, 'home ruler soldiers reconciled down to new troopCap in settleFieldBattle');
  assert.equal(bPu.manpower, bPuManpower0 + 1000);
});

test('BLOCKER 10: settleFieldBattle is idempotent (already_settled) and settled flag persists across snapshotField/restoreField', () => {
  const g = createRebootCampaign(DATA, { playerFactionId: 2, seed: 2013 });
  const yanZhou = byKey(g.cities, 'yan_zhou');
  const huLao = byKey(g.cities, 'hu_lao_guan');
  const caoCao = byKey(g.officers, 'cao_cao');

  const sortie = launchSortie(g, {
    fromCityId: yanZhou.id,
    toCityId: huLao.id,
    officerIds: [caoCao.id],
    commanderId: caoCao.id,
    riceCarried: 1000,
  });
  assert.equal(sortie.ok, true);
  assert.equal(sortie.field.settled, false);
  sortie.field.over = { winner: 'att', loser: 'def', reason: 'castle_captured' };

  const first = settleFieldBattle(g, sortie.field, { rng: createRng(1013) });
  assert.equal(first.ok, true);
  assert.equal(sortie.field.settled, true);

  const second = settleFieldBattle(g, sortie.field, { rng: createRng(1014) });
  assert.equal(second.ok, false);
  assert.equal(second.code, 'already_settled');

  const snap = snapshotField(sortie.field);
  assert.equal(snap.settled, true);
  const restored = restoreField(snap, g);
  assert.equal(restored.settled, true);
  const third = settleFieldBattle(g, restored, { rng: createRng(1015) });
  assert.equal(third.ok, false);
  assert.equal(third.code, 'already_settled');
});

test('MINOR 1, 2, 3, 5, 8 + NIT 2, 3: healthCombatModifiers, wavering order & safety, AoE rival isolation, self-rally cap, 0-rice supply_raid, path ambush', () => {
  const g = createRebootCampaign(DATA, { playerFactionId: 4, seed: 2014 });
  const liuBei = byKey(g.officers, 'liu_bei');
  const guanYu = byKey(g.officers, 'guan_yu');
  const lvBu = byKey(g.officers, 'lv_bu'); // rival with liu_bei
  const huaXiong = byKey(g.officers, 'hua_xiong'); // NOT rival with liu_bei
  const fanChou = byKey(g.officers, 'fan_chou'); // NOT rival with liu_bei
  const huLao = byKey(g.cities, 'hu_lao_guan');

  // Equalize int/lead/soldiers/armor on lvBu, huaXiong, fanChou for clean AoE rival isolation comparison
  liuBei.base.int = 110;
  liuBei.base.lead = 125;
  for (const d of [lvBu, huaXiong, fanChou]) {
    d.base.int = 80;
    d.base.lead = 80;
    d.base.luck = 75;
    d.soldiers = 3000;
    d.stdArmor = null;
    d.artifacts.armor = null;
    d.artifacts.book = null;
    d.artifacts.relic = null;
  }

  const field = createFieldBattle(g, {
    cityId: huLao.id,
    fromCityId: byKey(g.cities, 'ping_yuan').id,
    attackerFaction: 4,
    defenderFaction: 0,
    attackerIds: [liuBei.id, guanYu.id],
    defenderIds: [lvBu.id, huaXiong.id, fanChou.id],
    attChest: { gold: 1000, rice: 20000 },
    defChest: { gold: 1000, rice: 20000 },
    weatherOverride: 'clear',
    windDirOverride: 'N',
    seed: 1101,
  });

  const uLiu = findFieldUnit(field, liuBei.id);
  const uGuan = findFieldUnit(field, guanYu.id);
  const uLv = findFieldUnit(field, lvBu.id);
  const uHua = findFieldUnit(field, huaXiong.id);
  const uFan = findFieldUnit(field, fanChou.id);

  for (let y = 7; y <= 11; y++) for (let x = 8; x <= 16; x++) field.map.grid[y][x] = TERRAIN.plain;
  uLiu.x = 10; uLiu.y = 9; uLiu.morale = 70;
  uGuan.x = 16; uGuan.y = 11; uGuan.morale = 70; // far away so no bond synergy
  uLv.x = 12; uLv.y = 9;
  uHua.x = 13; uHua.y = 9;
  uFan.x = 14; uFan.y = 9;
  field.pool.att = 100;

  // MINOR 1: healthCombatModifiers lowers previewStrategy p & estimatedDamage when caster is wounded/ill
  const healthyPrev = previewStrategy(field, { casterId: liuBei.id, strategyId: 'fire_attack', targetId: huaXiong.id });
  assert.equal(healthyPrev.ok, true);
  liuBei.health = 'minor_ill';
  liuBei.hp = 60;
  uLiu.hp = 60;
  const hMod = healthCombatModifiers(liuBei);
  assert.equal(hMod.hitMod, -10);
  assert.ok(hMod.dmgMult < 1);
  const illPrev = previewStrategy(field, { casterId: liuBei.id, strategyId: 'fire_attack', targetId: huaXiong.id });
  assert.equal(illPrev.ok, true);
  assert.equal(illPrev.modifiers.healthHitMod, -10);
  assert.equal(illPrev.breakdown.mod, healthyPrev.breakdown.mod - 10, 'minor_ill adds healthMod.hitMod (-10) to totalExtraMod');
  assert.ok(illPrev.p < healthyPrev.p, 'minor_ill lowers hit probability in previewStrategy');
  assert.ok(illPrev.estimatedDamage.expected < healthyPrev.estimatedDamage.expected, 'minor_ill scales strategy damage by healthMod.dmgMult');
  liuBei.health = 'healthy';
  liuBei.hp = 100;
  uLiu.hp = 100;

  // MINOR 3: AoE splash rival isolation
  // Cast A: primary = rival Lv Bu (12,9), splash = non-rival Hua Xiong (13,9)
  const snapBeforeAoe = snapshotField(field);
  const castRivalPrimary = castStrategy(field, {
    casterId: liuBei.id,
    strategyId: 'blazing_fire',
    targetId: lvBu.id,
    rng: fixedD100Rng(10),
  });
  assert.equal(castRivalPrimary.ok, true);
  const huaSplashFromRival = castRivalPrimary.effects.find((e) => e.targetId === huaXiong.id).troopLoss;

  // Cast B: restore clean state, primary = non-rival Hua Xiong (13,9), splash = rival Lv Bu (12,9) and non-rival Fan Chou (14,9)
  const fieldB = restoreField(snapBeforeAoe, g);
  const castNonRivalPrimary = castStrategy(fieldB, {
    casterId: liuBei.id,
    strategyId: 'blazing_fire',
    targetId: huaXiong.id,
    rng: fixedD100Rng(10),
  });
  assert.equal(castNonRivalPrimary.ok, true);
  const lvSplashFromNonRival = castNonRivalPrimary.effects.find((e) => e.targetId === lvBu.id).troopLoss;
  const fanSplashFromNonRival = castNonRivalPrimary.effects.find((e) => e.targetId === fanChou.id).troopLoss;
  assert.equal(huaSplashFromRival, fanSplashFromNonRival, 'primary rival bonus must NOT leak onto non-rival splash target');
  assert.ok(lvSplashFromNonRival > fanSplashFromNonRival, 'rival caught in AoE splash must receive rival clash damage boost');

  // NIT 2: previewStrategy rejects supply_raid when enemy chest rice <= 0
  fieldB.chests.def.rice = 0;
  const emptyRaid = previewStrategy(fieldB, { casterId: liuBei.id, strategyId: 'supply_raid', targetId: huaXiong.id });
  assert.equal(emptyRaid.ok, false);
  assert.equal(emptyRaid.code, 'target_rice_empty');
  fieldB.chests.def.rice = 20000;

  // MINOR 8: castStrategyRun self-rally (no targetId) stops at morale_full instead of burning mobility
  const uLiuB = findFieldUnit(fieldB, liuBei.id);
  uLiuB.morale = 90;
  fieldB.pool.att = 80;
  const selfRally = castStrategyRun(fieldB, {
    casterId: liuBei.id,
    strategyId: 'rally',
    maxCasts: 5,
    rng: fixedD100Rng(10),
  });
  assert.equal(selfRally.ok, true);
  assert.equal(selfRally.count, 1, 'self-rally stops after reaching 100 morale');
  assert.equal(selfRally.stopReason, 'morale_full');
  assert.equal(uLiuB.morale, 100);

  // NIT 3: moveUnit checks triggerAmbushIfAny along traversed path steps and stops on the ambush tile!
  const uGuanB = findFieldUnit(fieldB, guanYu.id);
  for (let x = 8; x <= 14; x++) fieldB.map.grid[11][x] = TERRAIN.plain;
  fieldB.map.grid[11][10] = TERRAIN.forest; // forest tile midway along path (8,11) -> (12,11)
  uGuanB.x = 8; uGuanB.y = 11;
  uGuanB.soldiers = 4000;
  fieldB.ambushes.def = { casterId: lvBu.id, x: 10, y: 11, daysLeft: 4, radius: 2 };
  fieldB.turn = 'att';
  fieldB.pool.att = 40;
  const guanSoldiersBefore = uGuanB.soldiers;
  const pathMove = moveUnit(fieldB, { unitId: guanYu.id, toX: 12, toY: 11 });
  assert.equal(pathMove.ok, true);
  assert.ok(pathMove.ambush, 'ambush springs while traversing forest tile mid-path');
  assert.equal(uGuanB.x, 10, 'mover stops on the exact ambush tile');
  assert.equal(uGuanB.y, 11);
  assert.equal(pathMove.toX, 10);
  assert.equal(pathMove.toY, 11);
  assert.ok(uGuanB.soldiers < guanSoldiersBefore);
  assert.equal(fieldB.ambushes.def, null);

  // MINOR 5 & MINOR 2: wavering runs BEFORE morale recovery (morale=18 with effLead>=120 still wavers & skips recovery),
  // held unit does not step when wavering, attacker does not step onto enemy castle, and fleeing step springs ambush!
  const gW = createRebootCampaign(DATA, { playerFactionId: 4, seed: 2015 });
  const wLiu = byKey(gW.officers, 'liu_bei');
  const wGuan = byKey(gW.officers, 'guan_yu');
  const wLv = byKey(gW.officers, 'lv_bu');
  wLiu.base.lead = 130; // leadRec = +4 -> would push morale 18 -> 22 if recovery ran before wavering!
  wGuan.base.lead = 130;
  const fW = createFieldBattle(gW, {
    cityId: byKey(gW.cities, 'hu_lao_guan').id,
    fromCityId: byKey(gW.cities, 'ping_yuan').id,
    attackerFaction: 4,
    defenderFaction: 0,
    attackerIds: [wLiu.id, wGuan.id],
    defenderIds: [wLv.id],
    attChest: { gold: 1000, rice: 20000 },
    defChest: { gold: 1000, rice: 20000 },
    seed: 1102,
  });
  const fwLiu = findFieldUnit(fW, wLiu.id);
  const fwGuan = findFieldUnit(fW, wGuan.id);
  const fwLv = findFieldUnit(fW, wLv.id);

  // Place Liu Bei held (holdDays = 2 -> after tick 1 still holdDays = 1) at (10,9) with morale 18
  for (let y = 7; y <= 11; y++) for (let x = 8; x <= 14; x++) fW.map.grid[y][x] = TERRAIN.plain;
  fwLiu.x = 10; fwLiu.y = 9; fwLiu.morale = 18; fwLiu.holdDays = 2;
  // Place Guan Yu adjacent to enemy castle (castle.x - 1, castle.y) with enemy at (castle.x - 2, castle.y) so stepping E would land on castle!
  const { x: cx, y: cy } = fW.map.castle;
  if (cx >= 3) {
    fwGuan.x = cx - 1; fwGuan.y = cy; fwGuan.morale = 18;
    fwLv.x = cx - 2; fwLv.y = cy;
    // Put forest on (cx - 1, cy - 1) and (cx - 1, cy + 1) with an enemy ambush covering it
    if (cy > 0) fW.map.grid[cy - 1][cx - 1] = TERRAIN.forest;
    if (cy + 1 < 19) fW.map.grid[cy + 1][cx - 1] = TERRAIN.forest;
    fW.ambushes.def = { casterId: fwLv.id, x: cx - 1, y: cy, daysLeft: 4, radius: 2 };
  }

  endFieldTurn(fW);
  const wTick = endFieldTurn(fW, { rng: fixedD100Rng(1) });
  const liuEv = wTick.waveringEvents.find((e) => e.unitId === wLiu.id);
  assert.ok(liuEv, 'morale 18 unit with effLead>=120 still wavers BEFORE passive recovery');
  assert.equal(fwLiu.morale, 18, 'wavering unit skips passive morale recovery on the tick it wavers');
  assert.equal(liuEv.movedTo, null, 'held unit skips stepping when wavering');
  assert.equal(fwLiu.x, 10);
  assert.equal(fwLiu.y, 9);

  if (cx >= 3) {
    const guanEv = wTick.waveringEvents.find((e) => e.unitId === wGuan.id);
    assert.ok(guanEv, 'Guan Yu wavers at morale 18');
    assert.ok(!(fwGuan.x === cx && fwGuan.y === cy), 'wavering attacker must NEVER step onto enemy castle');
    assert.ok(guanEv.movedTo, 'Guan Yu stepped away onto a non-castle tile');
    assert.ok(guanEv.ambush, 'wavering step onto ambushed forest springs triggerAmbushIfAny');
  }
});

test('MINOR 6: clearFactionExternalRefs cleans provinceInspectors & alliances on both faction-fall branches (0 cities & 0 living officers)', () => {
  // Branch 2: Faction still owns a city, but its sole living officer dies in battle -> cities revert NONE & external refs cleared!
  const g = createRebootCampaign(DATA, { playerFactionId: 1, seed: 2016 });
  const nanPi = byKey(g.cities, 'nan_pi');
  const pingYuan = byKey(g.cities, 'ping_yuan');
  const qingZhou = byKey(g.cities, 'qing_zhou');
  const liuBei = byKey(g.officers, 'liu_bei');
  const yanLiang = byKey(g.officers, 'yan_liang');

  // Give Liu Bei a 2nd city (qing_zhou) and remove all other faction-4 officers so Liu Bei is faction 4's SOLE living officer!
  qingZhou.faction = 4;
  for (const o of g.officers) {
    if (o.faction === 4 && o.id !== liuBei.id) {
      o.faction = NONE;
      o.status = 'ronin';
    }
  }
  g.provinceInspectors[4] = { [pingYuan.province]: liuBei.id };
  g.diplomacy.alliances.push({ a: 4, b: 2, monthsLeft: 8 });
  g.options = { ...(g.options ?? {}), noBattleDeath: false };

  yanLiang.city = nanPi.id;
  yanLiang.soldiers = 3000;
  const field = createFieldBattle(g, {
    cityId: pingYuan.id,
    fromCityId: nanPi.id,
    attackerFaction: 1,
    defenderFaction: 4,
    attackerIds: [yanLiang.id],
    defenderIds: [liuBei.id],
    attChest: { gold: 500, rice: 5000 },
    defChest: { gold: 500, rice: 5000 },
    seed: 1201,
  });

  // Attacker fails/loses? No: defender wins or attacker wins; let's have Liu Bei die in battle while qing_zhou is still faction 4!
  const uLiu = findFieldUnit(field, liuBei.id);
  uLiu.hp = 0;
  uLiu.soldiers = 0;
  uLiu.gone = true;
  uLiu.fate = 'dead';
  field.over = { winner: 'att', loser: 'def', reason: 'annihilated' };

  const res = settleFieldBattle(g, field, { rng: createRng(1202) });
  assert.equal(res.ok, true);
  assert.equal(res.factionOutcomes[4].fallen, true, 'faction 4 falls with 0 living officers even while holding qing_zhou');
  assert.equal(qingZhou.faction, NONE, 'remaining city reverts to NONE');
  assert.equal(Object.hasOwn(g.provinceInspectors, 4), false, 'provinceInspectors[4] cleared on 0-living-officer fall');
  assert.equal(g.diplomacy.alliances.some((a) => a.a === 4 || a.b === 4), false, 'alliances referencing fallen faction cleared');
});

test('Batch 1 regression: blazing_fire river forbid, castle defender spawn, jiaowei morale, dragon_scale, noWarDeath, pass natural death revert', () => {
  const g = createRebootCampaign(DATA, { playerFactionId: 1, seed: 2050 });
  const huLao = byKey(g.cities, 'hu_lao_guan');
  const luoYang = byKey(g.cities, 'luo_yang');
  huLao.faction = 0;
  luoYang.faction = 1;
  const att = byKey(g.officers, 'yan_liang');
  const def = byKey(g.officers, 'hua_xiong');
  att.faction = 1; att.city = luoYang.id; att.base.int = 120; att.qual.int = 'S'; att.soldiers = Math.min(3000, troopCap(g, att)); att.status = 'serving';
  def.faction = 0; def.city = huLao.id; def.soldiers = Math.min(3000, troopCap(g, def)); def.status = 'serving';
  const allyQ = g.officers.find((o) => o.faction === 0 && o.id !== def.id && !o.isRuler);
  allyQ.city = huLao.id; allyQ.soldiers = Math.min(2000, troopCap(g, allyQ));

  // Give ally art_jiaowei_qin and def art_dragon_scale.
  const qin = byKey(g.items, 'art_jiaowei_qin');
  g.artifacts[qin.id].holderType = 'city';
  g.artifacts[qin.id].holderId = huLao.id;
  g.artifacts[qin.id].discovered = true;
  equipArtifact(g, { officerId: allyQ.id, artifactId: qin.id, cityId: huLao.id });

  const dragon = byKey(g.items, 'art_dragon_scale');
  g.artifacts[dragon.id].holderType = 'city';
  g.artifacts[dragon.id].holderId = huLao.id;
  g.artifacts[dragon.id].discovered = true;
  equipArtifact(g, { officerId: def.id, artifactId: dragon.id, cityId: huLao.id });

  const field = createFieldBattle(g, {
    cityId: huLao.id,
    fromCityId: luoYang.id,
    attackerFaction: 1,
    defenderFaction: 0,
    attackerIds: [att.id],
    defenderIds: [def.id, allyQ.id],
    attChest: { gold: 500, rice: 30000 },
    defChest: { gold: 500, rice: 30000 },
    seed: 2051,
  });

  // 1. Defender commander spawns directly on map.castle (prevents Day-1 empty-castle instant capture).
  const fDef = findFieldUnit(field, def.id);
  const fAtt = findFieldUnit(field, att.id);
  assert.equal(fDef.x, field.map.castle.x);
  assert.equal(fDef.y, field.map.castle.y);

  // 2. art_jiaowei_qin +3 initial morale aura raises defender morale vs no-qin baseline.
  const gNoQin = createRebootCampaign(DATA, { playerFactionId: 1, seed: 2050 });
  byKey(gNoQin.cities, 'hu_lao_guan').faction = 0;
  const def2 = byKey(gNoQin.officers, 'hua_xiong');
  def2.faction = 0; def2.city = huLao.id; def2.soldiers = Math.min(3000, troopCap(gNoQin, def2));
  const fieldNoQin = createFieldBattle(gNoQin, {
    cityId: huLao.id, fromCityId: luoYang.id, attackerFaction: 1, defenderFaction: 0,
    attackerIds: [byKey(gNoQin.officers, 'yan_liang').id], defenderIds: [def2.id], seed: 2051,
  });
  assert.ok(fDef.morale >= findFieldUnit(fieldNoQin, def2.id).morale);

  // 3. blazing_fire is forbidden on TERRAIN.river.
  assert.equal(FIELD_STRATEGY_BY_ID.blazing_fire.forbidTargetTerrains.includes(TERRAIN.river), true);
  field.map.grid[fDef.y][fDef.x] = TERRAIN.river;
  fAtt.x = fDef.x - 1; fAtt.y = fDef.y;
  field.pool.att = 30;
  const prevBlaze = previewStrategy(field, { casterId: fAtt.id, strategyId: 'blazing_fire', targetId: fDef.id });
  assert.equal(prevBlaze.ok, false);
  assert.equal(prevBlaze.code, 'invalid_terrain');

  // 4. noWarDeath alias honored in settleFieldBattle and art_dragon_scale prevents heavy_wound.
  g.options = { noWarDeath: true };
  def.hp = 20;
  fDef.hp = 20;
  fDef.soldiers = 0;
  fDef.gone = true;
  fDef.fate = 'dead';
  fDef.hp = 0;
  field.over = { winner: 'att', loser: 'def', reason: 'annihilated' };
  const sRes = settleFieldBattle(g, field, { rng: createRng(7) });
  assert.equal(sRes.ok, true);
  assert.notEqual(def.status, 'dead', 'noWarDeath option alias prevents battle death');

  // Reset field for direct heavy_wound roll test on art_dragon_scale (hp=30 -> would roll heavy_wound at d100=1..60, downgraded to light_wound).
  def.status = 'serving';
  def.health = 'healthy';
  def.hp = 30;
  def.faction = 0;
  def.city = huLao.id;
  def.soldiers = 1000;
  const fieldW = createFieldBattle(g, {
    cityId: huLao.id, fromCityId: luoYang.id, attackerFaction: 1, defenderFaction: 0,
    attackerIds: [att.id], defenderIds: [def.id], seed: 2052,
  });
  findFieldUnit(fieldW, def.id).hp = 30;
  fieldW.over = { winner: 'att', loser: 'def', reason: 'castle_captured' };
  settleFieldBattle(g, fieldW, { rng: fixedD100Rng(1, 0) });
  assert.equal(def.health, 'light_wound', 'art_dragon_scale downgrades heavy_wound to light_wound');

  // 5. Natural lifespan death vacating sole pass garrison reverts pass to NONE via advanceMonth.
  const gNat = createRebootCampaign(DATA, { playerFactionId: 1, seed: 2053 });
  const passCity = byKey(gNat.cities, 'hu_lao_guan');
  passCity.faction = 0;
  for (const o of gNat.officers) {
    if (o.city === passCity.id) o.city = 0;
  }
  const sole = byKey(gNat.officers, 'hua_xiong');
  sole.faction = 0;
  sole.isRuler = false;
  sole.status = 'serving';
  sole.city = passCity.id;
  passCity.governor = sole.id;
  sole.deathYear = gNat.year + 1;
  gNat.month = 11; // Dec -> Jan triggers settleAnnualOfficers
  const janRep = advanceMonth(gNat, { rng: () => 0.01 });
  assert.equal(gNat.month, 0);
  assert.equal(sole.status, 'dead');
  assert.equal(passCity.faction, NONE, 'empty pass reverts to unowned NONE on natural death of sole garrison');
  assert.ok(Array.isArray(janRep.deaths) && janRep.deaths.some((d) => d.officerId === sole.id));
});

test('Batch 2 regression: large-army strategy vulnerability, lead discipline, capped fixedBase/supply_raid, qimen/hold rules, self-cast repeat hygiene', () => {
  const g = createRebootCampaign(DATA, { playerFactionId: 2, seed: 2301 });
  const cao = byKey(g.officers, 'cao_cao');
  const zhou = byKey(g.officers, 'zhou_yu') ?? byKey(g.officers, 'zhuge_liang');
  const hua = byKey(g.officers, 'hua_xiong');
  const fan = byKey(g.officers, 'fan_chou');
  for (const o of [cao, zhou, hua, fan]) {
    o.status = 'serving';
    o.hp = 100;
    o.health = 'healthy';
    o.stdWeapon = null;
    o.stdArmor = null;
    o.artifacts = { weapon: null, armor: null, mount: null, book: null, relic: null };
  }
  cao.base.int = 120; cao.base.lead = 120; cao.base.war = 100; cao.soldiers = 3000;
  zhou.base.int = 125; zhou.base.lead = 110; zhou.base.war = 90; zhou.soldiers = 3000;
  hua.base.int = 75; hua.base.lead = 85; hua.base.war = 110; hua.soldiers = 3000;
  fan.base.int = 75; fan.base.lead = 140; fan.base.war = 110; fan.soldiers = 3000;
  if (fan.qual) fan.qual.lead = 150;

  // 1. Re-tiered strategy definitions.
  assert.equal(FIELD_STRATEGY_BY_ID.fire_attack.cost, 6);
  assert.equal(FIELD_STRATEGY_BY_ID.fire_attack.ratio, 0.095);
  assert.equal(FIELD_STRATEGY_BY_ID.repeating_xbow.cost, 7);
  assert.equal(FIELD_STRATEGY_BY_ID.rockfall.ratio, 0.18);

  const huLao = byKey(g.cities, 'hu_lao_guan');
  const yanZhou = byKey(g.cities, 'yan_zhou');
  const field = createFieldBattle(g, {
    cityId: huLao.id,
    fromCityId: yanZhou.id,
    attackerFaction: 2,
    defenderFaction: 0,
    attackerIds: [cao.id, zhou.id],
    defenderIds: [hua.id, fan.id],
    attChest: { gold: 500, rice: 20000 },
    defChest: { gold: 500, rice: 300 },
    weatherOverride: 'clear',
    windDirOverride: 'N',
    seed: 2302,
  });

  const uCao = findFieldUnit(field, cao.id);
  const uZhou = findFieldUnit(field, zhou.id);
  const uHua = findFieldUnit(field, hua.id);
  const uFan = findFieldUnit(field, fan.id);
  for (let y = 7; y <= 11; y++) for (let x = 7; x <= 14; x++) field.map.grid[y][x] = TERRAIN.plain;
  uCao.x = 9; uCao.y = 9; uCao.morale = 75;
  uZhou.x = 7; uZhou.y = 11; uZhou.morale = 75;
  uHua.x = 11; uHua.y = 9; uHua.morale = 75;
  uFan.x = 11; uFan.y = 10; uFan.morale = 75;
  field.pool.att = 100;

  // 2. Capped fixedBase on 1,000-troop target prevents small-army overkill.
  uHua.soldiers = 1000;
  const pRock1k = previewStrategy(field, { casterId: cao.id, strategyId: 'rockfall', targetId: hua.id });
  assert.equal(pRock1k.ok, true);
  assert.ok(pRock1k.estimatedDamage.fixedBase <= 120, `rockfall fixedBase on 1k capped <=120 (got ${pRock1k.estimatedDamage.fixedBase})`);
  const pBlaze1k = previewStrategy(field, { casterId: cao.id, strategyId: 'blazing_fire', targetId: hua.id });
  assert.equal(pBlaze1k.ok, true);
  assert.ok(pBlaze1k.estimatedDamage.fixedBase <= 120);

  // 3. Large-army (>8,000) vulnerability on fire/water/ambush strategies and chain_link extra hold day.
  uHua.soldiers = 8000;
  const pFire8k = previewStrategy(field, { casterId: cao.id, strategyId: 'blazing_fire', targetId: hua.id });
  uHua.soldiers = 9000;
  const pFire9k = previewStrategy(field, { casterId: cao.id, strategyId: 'blazing_fire', targetId: hua.id });
  uHua.soldiers = 12000;
  const pFire12k = previewStrategy(field, { casterId: cao.id, strategyId: 'blazing_fire', targetId: hua.id });
  assert.equal(pFire8k.estimatedDamage.crowdDmgPct, 0);
  assert.equal(pFire9k.estimatedDamage.crowdDmgPct, 12);
  assert.equal(pFire12k.estimatedDamage.crowdDmgPct, 15);
  assert.ok((pFire12k.estimatedDamage.expected / 12000) > (pFire8k.estimatedDamage.expected / 8000) * 1.06);

  // chain_link holds >8,000 army for 3 days on plain vs 2 days for 5,000 army.
  uHua.soldiers = 9000;
  uFan.soldiers = 5000;
  const chainRes = castStrategy(field, { casterId: cao.id, strategyId: 'chain_link', targetId: hua.id, rng: fixedD100Rng(10) });
  assert.equal(chainRes.ok, true);
  assert.equal(chainRes.hit, true);
  assert.equal(uHua.holdDays, 3, 'chain_link holds >8000 army for +1 extra day on plain');
  assert.equal(uFan.holdDays, 2, 'chain_link holds 5000 army for base 2 days on plain');
  uHua.holdDays = 0; uFan.holdDays = 0;

  // 4. High-leadership strategy discipline reduces incoming strategy damage (>100 lead).
  uHua.soldiers = 6000; // lead = 85
  uFan.soldiers = 6000; // lead = 140, same int = 75
  const pLowLead = previewStrategy(field, { casterId: cao.id, strategyId: 'flood_surge', targetId: hua.id });
  const pHighLead = previewStrategy(field, { casterId: cao.id, strategyId: 'flood_surge', targetId: fan.id });
  assert.equal(pLowLead.estimatedDamage.leadDisciplinePct, 0);
  assert.ok(pHighLead.estimatedDamage.leadDisciplinePct >= 8);
  assert.ok(pHighLead.estimatedDamage.expected < pLowLead.estimatedDamage.expected, 'high-lead target takes less strategy damage');

  // 5. Capped supply_raid fixed burn on small rice chest (300 rice -> <=66 burned, not 186).
  field.chests.def.rice = 300;
  const raidRes = castStrategy(field, { casterId: cao.id, strategyId: 'supply_raid', targetId: hua.id, rng: fixedD100Rng(10) });
  assert.equal(raidRes.ok, true);
  assert.equal(raidRes.hit, true);
  assert.ok(raidRes.effects[0].riceBurned <= 70, `supply_raid on 300 rice should cap fixedBase (burned ${raidRes.effects[0].riceBurned})`);

  // 6. qimenDays blocks strategy casting; holdDays applies -15 hit penalty.
  const basePrev = previewStrategy(field, { casterId: zhou.id, strategyId: 'fire_attack', targetId: hua.id });
  assert.equal(basePrev.ok, true);
  uZhou.qimenDays = 2;
  const qBlocked = previewStrategy(field, { casterId: zhou.id, strategyId: 'fire_attack', targetId: hua.id });
  assert.equal(qBlocked.ok, false);
  assert.equal(qBlocked.code, 'unit_trapped_qimen');
  uZhou.qimenDays = 0;
  uZhou.holdDays = 2;
  const heldPrev = previewStrategy(field, { casterId: zhou.id, strategyId: 'fire_attack', targetId: hua.id });
  assert.equal(heldPrev.ok, true);
  assert.equal(heldPrev.modifiers.holdHitMod, -15);
  assert.equal(heldPrev.breakdown.mod, basePrev.breakdown.mod - 15);
  uZhou.holdDays = 0;

  // 7. rally & ambush_ten_sides skip enemy repeat penalty and self-cast troop backlash.
  uZhou.morale = 50;
  const r1 = castStrategy(field, { casterId: zhou.id, strategyId: 'rally', targetId: zhou.id, rng: fixedD100Rng(10) });
  const r2 = castStrategy(field, { casterId: zhou.id, strategyId: 'rally', targetId: zhou.id, rng: fixedD100Rng(10) });
  assert.equal(r1.priorUses, 0);
  assert.equal(r2.priorUses, 0, 'ally rally never accumulates enemy repeat penalty');
  assert.equal(r2.repeatMod, 0);

  field.map.grid[uZhou.y][uZhou.x] = TERRAIN.forest;
  const zhouSoldiersBefore = uZhou.soldiers;
  const ambFail = castStrategy(field, { casterId: zhou.id, strategyId: 'ambush_ten_sides', rng: fixedD100Rng(99) });
  assert.equal(ambFail.ok, true);
  assert.equal(ambFail.hit, false);
  assert.equal(ambFail.backlash.selfTroopLoss, 0, 'ambush_ten_sides failure inflicts no self troop loss');
  assert.equal(ambFail.backlash.lockoutDays, 0, 'ambush_ten_sides failure applies no lockout');
  assert.equal(uZhou.soldiers, zhouSoldiersBefore);
});

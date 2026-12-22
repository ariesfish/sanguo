import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { NONE } from '../src/core/reboot/ruleset.js';
import { createOfficerState, computeLoyaltyCap, effStat, gainBehaviorXp } from '../src/core/reboot/officer.js';
import {
  initArtifactState,
  bindItemBonusProvider,
  equipArtifact,
  unequipArtifact,
  handleOfficerNaturalDeath,
  handleOfficerCapture,
} from '../src/core/reboot/items.js';
import {
  OFFICE_RANKS,
  TROOP_CAP_MIN,
  TROOP_CAP_MAX,
  GARRISON_CAP_FORMAL,
  GARRISON_CAP_PASS,
  BATTLE_DEPLOY_CAP,
  MANPOWER_MAX,
  officeBaseTroops,
  officeLoyaltyBonus,
  countFormalCities,
  computeOfficeQuotasForCities,
  getFactionOfficeQuotas,
  getFactionOfficeSummary,
  troopCap,
  troopCapBreakdown,
  reconcileTroopOverflow,
  bindOfficeEquipmentHook,
  resetMonthlyOfficeChanges,
  appointOffice,
  swapOffices,
  reclaimExcessOffices,
  releaseOffice,
  releaseFactionOfficesOnFall,
  garrisonCapOf,
  canEnterCityGarrison,
  selectBattleDefenders,
  validateSortieDeployment,
} from '../src/core/reboot/office.js';

const GAME_DIR = fileURLToPath(new URL('..', import.meta.url));
const loadJson = (rel) => JSON.parse(readFileSync(join(GAME_DIR, rel), 'utf8'));

const ITEMS_DATA = loadJson('data/reboot/items.json');
const OFFICERS_DATA = loadJson('data/reboot/officers.json');
const CITIES_DATA = loadJson('data/reboot/cities.json');
const FACTIONS_DATA = loadJson('data/reboot/factions.json');
const RELATIONS_DATA = loadJson('data/reboot/relations.json');

function makeLiveGame() {
  const cities = CITIES_DATA.map((c) => ({
    ...c,
    faction: c.init.faction,
    gold: c.init.gold,
    rice: c.init.rice,
    manpower: c.init.manpower,
    domesticPoints: 2,
    facilities: { ...c.facilities },
  }));
  const officers = OFFICERS_DATA.map((tpl) => {
    const o = createOfficerState(tpl, { loyalty: 80 });
    o.faction = tpl.initFaction;
    o.city = tpl.initCity;
    o.soldiers = tpl.initSoldiers;
    o.officeRank = tpl.initOfficeRank;
    o.officeChangedThisMonth = false;
    return o;
  });
  const factions = FACTIONS_DATA.map((f) => ({ ...f }));
  const g = {
    year: 189,
    month: 0,
    books: 3,
    inBattle: false,
    activeBattle: null,
    officeLog: [],
    cities,
    factions,
    officers,
    relations: RELATIONS_DATA,
  };
  initArtifactState(g, ITEMS_DATA);
  bindOfficeEquipmentHook(g);
  return g;
}

const byKey = (list, key) => list.find((x) => x.key === key);

test('troopCap formula exact SPEC-office.md samples, effective leadership scaling, and 15,000 hard cap', () => {
  assert.equal(OFFICE_RANKS.length, 10);
  assert.equal(TROOP_CAP_MIN, 1000);
  assert.equal(TROOP_CAP_MAX, 15000);

  const mkGen = (lead, rank, artifactLead = 0) => {
    const o = createOfficerState({
      id: 900,
      key: 'test_gen',
      base: { war: 80, lead, int: 80, pol: 60, cha: 80, luck: 90 },
      qual: { war: 'A', lead: 'S', int: 'B', pol: 'C', cha: 'B', luck: 'B' },
    });
    o.faction = 0;
    o.officeRank = rank;
    if (artifactLead > 0) {
      o.artifacts.relic = { id: 999, system: 'artifact', slot: 'relic', stats: { lead: artifactLead } };
    }
    return o;
  };

  // SPEC-office.md Acceptance Criteria exact samples:
  // rank 0 lead 40 -> 2000; rank 1 lead 90 -> 5000; rank 6 lead 120 -> 11000;
  // rank 9 lead 150 -> 15000; rank 9 effLead 170 (artifact) -> still capped 15000!
  assert.equal(troopCap({}, mkGen(40, 0)), 2000, 'rank 0 lead 40 -> 2000');
  assert.equal(troopCap({}, mkGen(90, 1)), 5000, 'rank 1 colonel lead 90 -> 5000');
  assert.equal(troopCap({}, mkGen(120, 6)), 11000, 'rank 6 cardinal lead 120 -> 11000');
  assert.equal(troopCap({}, mkGen(150, 9)), 15000, 'rank 9 grand general lead 150 -> 15000');
  assert.equal(troopCap({}, mkGen(150, 9, 20)), 15000, 'rank 9 grand general effLead 170 -> capped at 15000');
  assert.equal(troopCap({}, mkGen(0, 0)), 1000, 'minimum floor is 1000');

  // Ruler low-rank subsidy applies strictly in the 1-2 formal-city stage and drops to 0 at 3+ formal cities
  const g = makeLiveGame();
  const liuBei = byKey(g.officers, 'liu_bei'); // 1 formal city
  const bd0 = troopCapBreakdown(g, liuBei, { rankOverride: 0 });
  const bd1 = troopCapBreakdown(g, liuBei, { rankOverride: 1 });
  const bd2 = troopCapBreakdown(g, liuBei, { rankOverride: 2 });
  assert.equal(bd0.rulerBonus, 1000);
  assert.equal(bd1.rulerBonus, 1000);
  assert.equal(bd2.rulerBonus, 0);
  assert.ok(bd0.cap <= bd1.cap && bd1.cap <= bd2.cap);

  // Expanding to 3 formal cities removes the 1-2 city subsidy even at rank 0/1 (no free virtual slot for empires)
  const liuBiao = byKey(g.officers, 'liu_biao'); // 3 formal cities
  assert.equal(troopCapBreakdown(g, liuBiao, { rankOverride: 0 }).rulerBonus, 0);
  assert.equal(troopCapBreakdown(g, liuBiao, { rankOverride: 1 }).rulerBonus, 0);

  // Live recalculation when leadership XP growth crosses a rounding threshold
  const growing = mkGen(83, 1); // 2000 + 83*30 = 4490 -> 4000
  assert.equal(troopCap({}, growing), 4000);
  gainBehaviorXp(growing, 'lead', 100, { source: 'battle' }); // base.lead 83 -> 84 => 2000 + 84*30 = 4520 -> 5000!
  assert.equal(growing.base.lead, 84);
  assert.equal(troopCap({}, growing), 5000, 'leadership XP crossing threshold immediately raises troopCap');

  // Rank loyalty bonus table matches rank * 2 and bonusSlots are frozen
  for (let r = 0; r <= 9; r++) {
    assert.equal(officeBaseTroops(r), (r + 1) * 1000);
    assert.equal(officeLoyaltyBonus(r), r * 2);
    assert.equal(Object.isFrozen(OFFICE_RANKS[r].bonusSlots), true);
  }
});

test('formal-city-only quota unlocking & reclamation strictly ignores passes', () => {
  const q0 = computeOfficeQuotasForCities(0);
  assert.equal(q0.get(1), 0);

  const q2 = computeOfficeQuotasForCities(2);
  assert.equal(q2.get(1), 2);
  assert.equal(q2.get(2), 0);

  const q3 = computeOfficeQuotasForCities(3);
  assert.equal(q3.get(1), 2);
  assert.equal(q3.get(2), 2);
  assert.equal(q3.get(3), 1);
  assert.equal(q3.get(4), 0);

  const q6 = computeOfficeQuotasForCities(6);
  assert.equal(q6.get(4), 2);
  assert.equal(q6.get(5), 2);
  assert.equal(q6.get(6), 1);
  assert.equal(q6.get(7), 0);

  const q10 = computeOfficeQuotasForCities(10);
  assert.equal(q10.get(7), 2);
  assert.equal(q10.get(8), 1);
  assert.equal(q10.get(9), 0);

  const q15 = computeOfficeQuotasForCities(15);
  assert.equal(q15.get(8), 2);
  assert.equal(q15.get(9), 1);

  // Live check: Dong Zhuo starts with 2 formal cities (Luoyang, Changan) + 3 passes (Tong/Hulao/Wu) = 5 nodes,
  // yet formal city count MUST be 2, so rank 2 (commandant) remains LOCKED!
  const g = makeLiveGame();
  assert.equal(countFormalCities(g, 0), 2, 'Dong Zhuo has 2 formal cities despite holding 3 passes');
  const dzQuotas = getFactionOfficeQuotas(g, 0);
  assert.equal(dzQuotas.get(1), 2);
  assert.equal(dzQuotas.get(2), 0, '3 passes must NOT unlock rank 2 commandant');

  const huaXiong = byKey(g.officers, 'hua_xiong');
  const blocked = appointOffice(g, { factionId: 0, officerId: huaXiong.id, rank: 2 });
  assert.equal(blocked.ok, false);
  assert.equal(blocked.code, 'rank_locked');

  // Capturing ALL 9 passes still keeps formalCities at 2 (rank 2 still locked!)
  for (const c of g.cities) if (c.isPass) c.faction = 0;
  assert.equal(countFormalCities(g, 0), 2);
  assert.equal(appointOffice(g, { factionId: 0, officerId: huaXiong.id, rank: 2 }).code, 'rank_locked');

  // Capturing 1 real formal city (e.g. Wan Cheng) brings formalCities to 3 -> unlocks rank 2 & 3 immediately!
  const wanCheng = byKey(g.cities, 'wan_cheng');
  wanCheng.faction = 0;
  assert.equal(countFormalCities(g, 0), 3);
  const ok = appointOffice(g, { factionId: 0, officerId: huaXiong.id, rank: 3 });
  assert.equal(ok.ok, true);
  assert.equal(huaXiong.officeRank, 3);
});

test('court appointments cost zero books/domestic points, enforce 1 change/officer/month, and update loyaltyCap', () => {
  const g = makeLiveGame();
  // Give Cao Cao (faction 2) a 3rd formal city (yu_zhou = Xuchang) so rank 2 & 3 unlock
  byKey(g.cities, 'yu_zhou').faction = 2;
  const xiahouDun = byKey(g.officers, 'xiahou_dun');
  const yanZhou = byKey(g.cities, 'yan_zhou');

  const booksBefore = g.books;
  const domPtsBefore = yanZhou.domesticPoints;
  const loyBefore = computeLoyaltyCap(g, xiahouDun).cap;
  const prevRank = xiahouDun.officeRank;

  const res = appointOffice(g, { factionId: 2, officerId: xiahouDun.id, rank: 3 });
  assert.equal(res.ok, true);
  assert.equal(g.books, booksBefore, 'appointment must cost 0 strategy books');
  assert.equal(yanZhou.domesticPoints, domPtsBefore, 'appointment must cost 0 domestic points');
  assert.equal(computeLoyaltyCap(g, xiahouDun).cap, Math.min(100, loyBefore + (3 - prevRank) * 2));

  // Second change for the same officer in the same month is rejected
  const second = appointOffice(g, { factionId: 2, officerId: xiahouDun.id, rank: 2 });
  assert.equal(second.ok, false);
  assert.equal(second.code, 'monthly_limit_reached');

  // Another officer in the same faction CAN still be appointed in the same month
  const yuJin = byKey(g.officers, 'yu_jin');
  const other = appointOffice(g, { factionId: 2, officerId: yuJin.id, rank: 2 });
  assert.equal(other.ok, true);

  // Next month resets the per-officer monthly limit
  resetMonthlyOfficeChanges(g);
  const nextMonth = appointOffice(g, { factionId: 2, officerId: xiahouDun.id, rank: 2 });
  assert.equal(nextMonth.ok, true);
});

test('demotion, lost-city reclamation, and unequipping leadership artifact automatically return excess troops to city manpower', () => {
  const g = makeLiveGame();
  const pingYuan = byKey(g.cities, 'ping_yuan');
  const guanYu = byKey(g.officers, 'guan_yu');

  // Guan Yu starts rank 1 with Green Dragon (+5 lead -> effLead 117 -> troopCap 6000)
  assert.equal(effStat(g, guanYu, 'lead'), 117);
  assert.equal(troopCap(g, guanYu), 6000);
  guanYu.soldiers = 6000;
  pingYuan.manpower = 10000;

  // 1. Unequipping Green Dragon drops effLead 117 -> 112 (troopCap 6000 -> 5000):
  // items.js triggers g.onEquipmentChanged -> bindOfficeEquipmentHook auto-returns 1000 excess soldiers to Pingyuan manpower!
  const un = unequipArtifact(g, { officerId: guanYu.id, slot: 'weapon', cityId: pingYuan.id });
  assert.equal(un.ok, true);
  assert.equal(effStat(g, guanYu, 'lead'), 112);
  assert.equal(troopCap(g, guanYu), 5000);
  assert.equal(guanYu.soldiers, 5000, 'excess 1000 troops auto-trimmed on leadership artifact unequip');
  assert.equal(pingYuan.manpower, 11000, 'excess 1000 troops returned to city manpower pool');
  assert.equal(g.officeLog.length, 1);

  // Re-equipping Green Dragon raises cap back to 6000 cleanly
  assert.equal(equipArtifact(g, { officerId: guanYu.id, artifactId: un.artifactId }).ok, true);
  assert.equal(troopCap(g, guanYu), 6000);

  // 2. Manual demotion rank 1 -> rank 0 drops cap 6000 -> 5000 (1000 + 117*30 = 4510 -> 5000)
  guanYu.soldiers = 6000;
  const demote = appointOffice(g, { factionId: 4, officerId: guanYu.id, rank: 0 });
  assert.equal(demote.ok, true);
  assert.equal(demote.overflow.overflow, true);
  assert.equal(demote.overflow.excess, 1000);
  assert.equal(guanYu.soldiers, 5000);
  assert.equal(pingYuan.manpower, 12000);

  // 3. Lost-city reclamation automatically revokes excess high ranks and returns overflow to manpower
  const liuBiaoFac = 9; // Liu Biao starts with 3 formal cities (xiang_yang, jing_zhou, jiang_xia)
  assert.equal(countFormalCities(g, liuBiaoFac), 3);
  const liuBiao = byKey(g.officers, 'liu_biao'); // rank 3
  const wenPin = byKey(g.officers, 'wen_pin');   // rank 2
  const huangZu = byKey(g.officers, 'huang_zu'); // rank 2
  assert.equal(liuBiao.officeRank, 3);
  assert.equal(wenPin.officeRank, 2);
  assert.equal(huangZu.officeRank, 2);

  const wpCapHigh = troopCap(g, wenPin);
  wenPin.soldiers = wpCapHigh;
  const wpCity = g.cities[wenPin.city];
  const mpBefore = wpCity.manpower;

  // Lose 1 formal city -> drops from 3 to 2 formal cities -> rank 2 & 3 quotas drop to 0!
  byKey(g.cities, 'jiang_xia').faction = 3;
  const rec = reclaimExcessOffices(g, liuBiaoFac);
  assert.equal(rec.ok, true);
  assert.equal(rec.reclaimed.length, 3, 'all 3 excess seals (1x rank 3 + 2x rank 2) reclaimed');
  assert.equal(liuBiao.officeRank, 0);
  assert.equal(wenPin.officeRank, 0);
  assert.equal(huangZu.officeRank, 0);
  assert.equal(wenPin.soldiers, troopCap(g, wenPin));
  assert.equal(wpCity.manpower, Math.min(MANPOWER_MAX, mpBefore + (wpCapHigh - wenPin.soldiers)));

  // 4. Manpower cap 99,999 is strictly respected on overflow return
  pingYuan.manpower = 99500;
  guanYu.soldiers = 6000;
  const overCap = reconcileTroopOverflow(g, guanYu, { cityId: pingYuan.id });
  assert.equal(overCap.overflow, true);
  assert.equal(overCap.excess, 1000);
  assert.equal(pingYuan.manpower, 99999);
  assert.equal(overCap.returnedToManpower, 499);
  assert.equal(overCap.discardedAboveMax, 501);
});

test('death, ronin, capture, and faction fall immediately release office seals', () => {
  const g = makeLiveGame();
  const luBu = byKey(g.officers, 'lv_bu');
  const dongZhuo = byKey(g.officers, 'dong_zhuo');
  assert.equal(luBu.officeRank, 1);
  assert.equal(getFactionOfficeSummary(g, 0).ranks[1].freeSlots, 0);

  // Release on capture immediately frees the colonel slot
  const rel = releaseOffice(g, luBu, { reason: 'captured' });
  assert.equal(rel.ok, true);
  assert.equal(rel.released, true);
  assert.equal(luBu.officeRank, 0);
  assert.equal(getFactionOfficeSummary(g, 0).ranks[1].freeSlots, 1);

  // Re-appoint & test death release (does not resurrect or touch city manpower)
  assert.equal(appointOffice(g, { factionId: 0, officerId: luBu.id, rank: 1 }).ok, true);
  luBu.hp = 0;
  const relDead = releaseOffice(g, luBu, { reason: 'death' });
  assert.equal(relDead.released, true);
  assert.equal(relDead.overflow, null);
  assert.equal(luBu.officeRank, 0);

  // Faction fall releases all remaining seals in the fallen faction (including ruler)
  assert.equal(dongZhuo.officeRank, 1);
  const fall = releaseFactionOfficesOnFall(g, 0);
  assert.equal(fall.ok, true);
  assert.ok(fall.released.some((r) => r.officerId === dongZhuo.id));
  assert.equal(dongZhuo.officeRank, 0);
});

test('decoupled caps: 15 officers per formal city, 8 per pass, and max 10 battle defenders / sortie deployment', () => {
  const g = makeLiveGame();
  const luoYang = byKey(g.cities, 'luo_yang');
  const huLao = byKey(g.cities, 'hu_lao_guan');

  assert.equal(garrisonCapOf(luoYang), GARRISON_CAP_FORMAL);
  assert.equal(garrisonCapOf(huLao), GARRISON_CAP_PASS);
  assert.equal(GARRISON_CAP_FORMAL, 15);
  assert.equal(GARRISON_CAP_PASS, 8);
  assert.equal(BATTLE_DEPLOY_CAP, 10);

  // Fill Luoyang to 15 officers (valid), 16th rejected
  const pool = g.officers.filter((o) => o.faction === NONE).slice(0, 20);
  const currentInLuo = g.officers.filter((o) => o.faction === 0 && o.city === luoYang.id).length;
  const toFillLuo = 15 - currentInLuo;
  for (let i = 0; i < toFillLuo; i++) {
    pool[i].faction = 0;
    pool[i].city = luoYang.id;
    pool[i].soldiers = 2000;
  }
  assert.equal(canEnterCityGarrison(g, luoYang.id, 0).ok, true);
  assert.equal(canEnterCityGarrison(g, luoYang.id, 1).code, 'garrison_full');

  // Defense selection picks top 10 by leadership/soldiers, placing remaining 5 into reserves
  const defPick = selectBattleDefenders(g, luoYang.id);
  assert.equal(defPick.totalGarrison, 15);
  assert.equal(defPick.deployed.length, 10);
  assert.equal(defPick.reserves.length, 5);
  assert.ok(effStat(g, defPick.deployed[0], 'lead') >= effStat(g, defPick.reserves[0], 'lead'));

  // Sortie validation: 10 valid officers pass; 11 officers fail with exceeds_battle_cap; heavy_wound fails
  const all15Ids = g.officers.filter((o) => o.faction === 0 && o.city === luoYang.id).map((o) => o.id);
  for (const id of all15Ids) g.officers[id].soldiers = Math.min(2000, troopCap(g, id));
  const ok10 = validateSortieDeployment(g, { cityId: luoYang.id, officerIds: all15Ids.slice(0, 10), commanderId: all15Ids[0] });
  assert.equal(ok10.ok, true);
  assert.equal(ok10.officers.length, 10);

  const fail11 = validateSortieDeployment(g, { cityId: luoYang.id, officerIds: all15Ids.slice(0, 11) });
  assert.equal(fail11.ok, false);
  assert.equal(fail11.code, 'exceeds_battle_cap');

  // Heavy wound cannot sortie
  g.officers[all15Ids[0]].health = 'heavy_wound';
  const failWound = validateSortieDeployment(g, { cityId: luoYang.id, officerIds: [all15Ids[0]] });
  assert.equal(failWound.ok, false);
  assert.ok(failWound.errors.some((e) => e.includes('cannot deploy')));
  g.officers[all15Ids[0]].health = 'healthy';

  // Pass garrison cap is 8
  const currentInPass = g.officers.filter((o) => o.faction === 0 && o.city === huLao.id).length;
  const needPass = 8 - currentInPass;
  const extraPool = g.officers.filter((o) => o.faction === NONE).slice(0, needPass);
  for (const o of extraPool) { o.faction = 0; o.city = huLao.id; }
  assert.equal(canEnterCityGarrison(g, huLao.id, 0).ok, true);
  assert.equal(canEnterCityGarrison(g, huLao.id, 1).code, 'garrison_full');
  assert.equal(garrisonCapOf(g, huLao.id), 8, 'garrisonCapOf(g, passId) returns 8');
  assert.equal(garrisonCapOf(g, luoYang.id), 15, 'garrisonCapOf(g, formalId) returns 15');
});

test('review regressions: JSON save/load hook re-bind, dead officers never overflow manpower, swapOffices, partial 15->14 reclamation, armed defender priority, and dataset invariants', () => {
  const g = makeLiveGame();

  // 0. Dataset-wide invariant: all 300 officers have initSoldiers <= troopCap, all 12 factions start with 0 excessSlots
  for (const o of g.officers) {
    assert.ok(o.soldiers <= troopCap(g, o), `${o.key} initSoldiers ${o.soldiers} > troopCap ${troopCap(g, o)}`);
  }
  for (const f of g.factions) {
    const sum = getFactionOfficeSummary(g, f.id);
    assert.equal(sum.ranks.every((r) => r.excessSlots === 0), true, `faction ${f.key} has starting excessSlots`);
  }
  assert.equal(getFactionOfficeSummary(g, NONE).ranks[0].holders.length, 0);

  // 1. JSON save/load round-trip cleanly re-binds office equipment hook (no stale _officeHookBound flag)
  const serialized = JSON.stringify({
    ...g,
    getItemBonuses: undefined,
    onEquipmentChanged: undefined,
  });
  const restored = JSON.parse(serialized);
  assert.equal('_officeHookBound' in restored, false, 'hook never pollutes serialized JSON');
  bindItemBonusProvider(restored);
  bindOfficeEquipmentHook(restored);
  const guanYuR = byKey(restored.officers, 'guan_yu');
  const pingYuanR = byKey(restored.cities, 'ping_yuan');
  guanYuR.soldiers = 6000;
  pingYuanR.manpower = 8000;
  assert.equal(unequipArtifact(restored, { officerId: guanYuR.id, slot: 'weapon', cityId: pingYuanR.id }).ok, true);
  assert.equal(guanYuR.soldiers, 5000, 're-bound hook trims overflow after save/load');
  assert.equal(pingYuanR.manpower, 9000, 're-bound hook returns 1000 excess soldiers to manpower');

  // 2. Dead officer losing leadership artifact (natural death / execution) must NOT trigger phantom overflow manpower
  const gDead = makeLiveGame();
  const gyDead = byKey(gDead.officers, 'guan_yu');
  const pyDead = byKey(gDead.cities, 'ping_yuan');
  gyDead.soldiers = 6000;
  pyDead.manpower = 5000;
  handleOfficerNaturalDeath(gDead, { officerId: gyDead.id, cityId: pyDead.id });
  assert.equal(gyDead.hp, 0);
  assert.equal(gyDead.soldiers, 6000, 'corpse soldiers untouched by equipment overflow hook');
  assert.equal(pyDead.manpower, 5000, 'dead officer artifact drop never injects phantom manpower');
  assert.equal(gDead.officeLog.length, 0);

  const gExec = makeLiveGame();
  const ccExec = byKey(gExec.officers, 'cao_cao');
  const yzExec = byKey(gExec.cities, 'yan_zhou');
  ccExec.soldiers = 6000;
  yzExec.manpower = 5000;
  handleOfficerCapture(gExec, { officerId: ccExec.id, decision: 'execute', captorCityId: yzExec.id });
  assert.equal(yzExec.manpower, 5000, 'executed officer artifact seizure never injects phantom manpower');

  // 3. Besieged city reserve lock on appointOffice & validateSortieDeployment
  const luoYang = byKey(g.cities, 'luo_yang');
  const huaXiong = byKey(g.officers, 'hua_xiong');
  huaXiong.city = luoYang.id;
  g.inBattle = true;
  g.activeBattle = { cityId: luoYang.id, participants: [byKey(g.officers, 'lv_bu').id] };
  assert.equal(appointOffice(g, { factionId: 0, officerId: huaXiong.id, rank: 1 }).code, 'locked_in_battle');
  assert.equal(validateSortieDeployment(g, { cityId: luoYang.id, officerIds: [huaXiong.id] }).code, 'locked_in_battle');
  g.inBattle = false;
  g.activeBattle = null;

  // 4. Atomic swapOffices between two full ranks (Liu Biao 3 cities: rank 3 = 1/1, rank 2 = 2/2)
  const liuBiao = byKey(g.officers, 'liu_biao'); // rank 3
  const wenPin = byKey(g.officers, 'wen_pin');   // rank 2
  const swap = swapOffices(g, { factionId: 9, officerAId: liuBiao.id, officerBId: wenPin.id });
  assert.equal(swap.ok, true);
  assert.equal(liuBiao.officeRank, 2);
  assert.equal(wenPin.officeRank, 3);
  assert.equal(swapOffices(g, { factionId: 9, officerAId: liuBiao.id, officerBId: wenPin.id }).code, 'monthly_limit_reached');

  // 5. Partial reclamation on 15 -> 14 formal cities (rank 8 drops 2 -> 1 keeping higher-merit holder, rank 9 drops 1 -> 0)
  const gEmp = makeLiveGame();
  const formalCities = gEmp.cities.filter((c) => !c.isPass);
  for (let i = 0; i < 15; i++) formalCities[i].faction = 2;
  const caoOfficers = gEmp.officers.filter((o) => o.faction === 2 && o.city != null && o.id !== byKey(gEmp.officers, 'cao_cao').id);
  const gA = caoOfficers[0], gB = caoOfficers[1], gC = caoOfficers[2];
  gA.merit = 500; gB.merit = 100; gC.merit = 300;
  gA.officeRank = 8; gB.officeRank = 8; gC.officeRank = 9;
  // Losing 1 formal city (15 -> 14) drops rank 9 to 0 and rank 8 from 2 to 1: gC and lower-merit gB reclaimed, gA kept!
  formalCities[14].faction = 0;
  const partRec = reclaimExcessOffices(gEmp, 2, { preferredDemoteIds: null });
  assert.equal(partRec.ok, true);
  assert.equal(gA.officeRank, 8, 'higher-merit rank-8 holder keeps seal on 15->14 drop');
  assert.equal(gB.officeRank, 0, 'lower-merit rank-8 holder reclaimed');
  assert.equal(gC.officeRank, 0, 'rank-9 holder reclaimed on 15->14 drop');

  // Enemy-owned city never receives disbanded overflow manpower
  const huangZu = byKey(gEmp.officers, 'huang_zu');
  const enemyCity = gEmp.cities[huangZu.city];
  enemyCity.faction = 3; // conquered by Sun Jian before Huang Zu retreated
  enemyCity.manpower = 4000;
  huangZu.soldiers = 9000;
  const enemyOv = reconcileTroopOverflow(gEmp, huangZu);
  assert.equal(enemyOv.overflow, true);
  assert.equal(enemyOv.returnedToManpower, 0, 'overflow troops never donated to enemy-controlled city');
  assert.equal(enemyCity.manpower, 4000);

  // Fallen ruler loses +1000 ruler subsidy when trimmed on faction fall
  const dzFall = byKey(gEmp.officers, 'dong_zhuo');
  dzFall.officeRank = 1;
  const noSubsidyCap = troopCap(gEmp, dzFall, { rankOverride: 0, rulerBonusOverride: 0 });
  dzFall.soldiers = noSubsidyCap + 1000;
  const relFall = releaseOffice(gEmp, dzFall, { reason: 'faction_fall' });
  assert.equal(relFall.overflow.cap, noSubsidyCap, 'fallen ruler trims without ruler subsidy');
  assert.equal(dzFall.soldiers, noSubsidyCap);

  // 6. selectBattleDefenders puts armed fighters ahead of 0-soldier high-lead civil officers
  const gDef = makeLiveGame();
  const yz = byKey(gDef.cities, 'yan_zhou');
  const stationed = gDef.officers.filter((o) => o.faction === 2 && o.city === yz.id);
  const extras = gDef.officers.filter((o) => o.faction === NONE).slice(0, 12 - stationed.length);
  for (const o of extras) { o.faction = 2; o.city = yz.id; o.soldiers = 2000; o.base.lead = 70; }
  const unarmedCivil = stationed[0];
  unarmedCivil.base.lead = 130;
  unarmedCivil.soldiers = 0;
  const allArmed = gDef.officers.filter((o) => o.faction === 2 && o.city === yz.id && o.id !== unarmedCivil.id);
  for (const o of allArmed) o.soldiers = Math.max(1000, o.soldiers);
  const picked = selectBattleDefenders(gDef, yz.id);
  assert.equal(picked.deployed.length, 10);
  assert.equal(picked.deployed.some((o) => o.id === unarmedCivil.id), false, '0-soldier officer must not displace armed fighting generals');
});

test('Batch 1 regression: art_bronze_tally troopCapAura boosts same-city allies and reconciles on unequip', () => {
  const g = makeLiveGame();
  const caoCao = byKey(g.officers, 'cao_cao');
  const cityId = caoCao.city;
  const ally = g.officers.find((o) => o.faction === 2 && o.city === cityId && o.id !== caoCao.id && !o.isRuler);
  assert.ok(ally, 'need same-city ally for Cao Cao');

  const tally = ITEMS_DATA.find((x) => x.key === 'art_bronze_tally');
  assert.ok(tally, 'missing art_bronze_tally');
  const rec = g.artifacts[tally.id];
  rec.holderType = 'city';
  rec.holderId = cityId;
  rec.discovered = true;

  const baseHolderCap = troopCap(g, caoCao);
  const baseAllyCap = troopCap(g, ally);
  assert.equal(Object.hasOwn(troopCapBreakdown(g, ally), 'auraBonus'), false);

  const eqRes = equipArtifact(g, { officerId: caoCao.id, artifactId: tally.id, cityId });
  assert.equal(eqRes.ok, true);
  assert.equal(troopCapBreakdown(g, caoCao).auraBonus, 1000);
  assert.equal(troopCapBreakdown(g, ally).auraBonus, 1000);
  // Holder gains +1000 auraBonus plus +14 lead stat boost from art_bronze_tally; same-city ally gains +1000 auraBonus.
  assert.ok(troopCap(g, caoCao) >= Math.min(TROOP_CAP_MAX, baseHolderCap + 1000));
  assert.equal(troopCap(g, ally), Math.min(TROOP_CAP_MAX, baseAllyCap + 1000));

  // Fill ally to buffed cap, then unequip tally from holder: ally overflow must reconcile automatically.
  ally.soldiers = troopCap(g, ally);
  const prevManpower = g.cities[cityId].manpower;
  const uneq = unequipArtifact(g, { officerId: caoCao.id, slot: 'relic', cityId });
  assert.equal(uneq.ok, true);
  assert.equal(troopCap(g, ally), baseAllyCap);
  assert.equal(ally.soldiers, baseAllyCap);
  assert.ok(g.cities[cityId].manpower >= prevManpower);
});

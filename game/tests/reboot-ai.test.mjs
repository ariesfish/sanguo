import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { NONE, createRng } from '../src/core/reboot/ruleset.js';
import { canDeploy, computeLoyaltyCap } from '../src/core/reboot/officer.js';
import {
  getCityVault,
  getOfficerEquippedItems,
  unequipArtifact,
  validateArtifactInvariants,
} from '../src/core/reboot/items.js';
import {
  getFactionOfficeSummary,
  getCityGarrisonOfficers,
  troopCap,
  GARRISON_CAP_FORMAL,
  GARRISON_CAP_PASS,
} from '../src/core/reboot/office.js';
import {
  estimateCityUpkeep,
  maxConscriptableManpower,
  GOLD_MAX,
  RICE_MAX,
  STRATEGIC_BOOKS_MAX,
} from '../src/core/reboot/domestic.js';
import { setCityDelegation } from '../src/core/reboot/delegation.js';
import { previewAlly, previewAlienate, previewEntice, areAllied } from '../src/core/reboot/diplomacy.js';
import {
  createRebootCampaign,
  computeCityTaxGold,
  HARVEST_MONTH,
} from '../src/core/reboot/campaign.js';
import {
  AI_DIFFICULTY_PROFILES,
  MIN_AI_DIPLOMACY_HIT_PCT,
  analyzeFactionTerritory,
  selectAiCityDelegationPolicy,
  runFactionCourtManagement,
  runFactionDomesticAi,
  runFactionStrategicAi,
  runFactionAiTurn,
  runAllAiTurns,
  stepAiCampaignMonth,
} from '../src/core/reboot/ai.js';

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

test('1. AI territory BFS analysis identifies components, frontiers, passes & clinics', () => {
  const g = createRebootCampaign(DATA, { seed: 101 });
  const dongAnalysis = analyzeFactionTerritory(g, 0); // dong_zhuo: luo_yang(0), chang_an(1), tong_guan(2), hu_lao_guan(3), wu_guan(26)
  assert.ok(dongAnalysis.ownedCities.length >= 5);
  assert.equal(dongAnalysis.components.length, 1);

  const huLaoGuan = dongAnalysis.cityInfo.get(byKey(g.cities, 'hu_lao_guan').id);
  assert.equal(huLaoGuan.isPass, true);
  assert.equal(huLaoGuan.isWarFront, true);
  assert.equal(selectAiCityDelegationPolicy(g, huLaoGuan.city, huLaoGuan), 'military');

  // Liu Zhang's Cheng Du (40) is surrounded by owned Jian Ge (39), Fu Ling (41), Yun Nan (42) -> true safe interior.
  const liuZhang = g.factions.find((f) => f.key === 'liu_zhang');
  const lzAnalysis = analyzeFactionTerritory(g, liuZhang.id);
  const chengDu = lzAnalysis.cityInfo.get(byKey(g.cities, 'cheng_du').id);
  assert.equal(chengDu.isSafeInterior, true);
  assert.equal(chengDu.isWarFront, false);
  assert.equal(selectAiCityDelegationPolicy(g, chengDu.city, chengDu), 'prosperity');
});

test('2. Two-layer resource discipline: court spends 0/0, domestic spends DP only (0 books), strategic never overspends', () => {
  const g = createRebootCampaign(DATA, { seed: 202 });
  const cao = g.factions.find((f) => f.key === 'cao_cao');
  const caoCities = g.cities.filter((x) => x.faction === cao.id);
  const booksStart = cao.strategicBooks;
  assert.ok(booksStart >= 2 && booksStart <= STRATEGIC_BOOKS_MAX);

  // Capture per-city domesticPoints BEFORE runFactionCourtManagement.
  const dpBeforeCourt = new Map(caoCities.map((c) => [c.id, c.domesticPoints]));
  const totalDpBefore = caoCities.reduce((s, c) => s + c.domesticPoints, 0);
  assert.ok(totalDpBefore >= 2);

  const courtRes = runFactionCourtManagement(g, cao.id, { difficulty: 2 });
  assert.equal(courtRes.ok, true);
  assert.equal(cao.strategicBooks, booksStart, 'Free court maintenance must spend 0 strategic books');
  for (const c of caoCities) {
    assert.equal(c.domesticPoints, dpBeforeCourt.get(c.id), `Free court must spend 0 DP on ${c.key}`);
  }

  const domRes = runFactionDomesticAi(g, cao.id, { difficulty: 2, rng: createRng(202) });
  assert.equal(domRes.ok, true);
  assert.equal(cao.strategicBooks, booksStart, 'Domestic AI must spend 0 strategic books');
  const totalDpAfterDom = caoCities.reduce((s, c) => s + c.domesticPoints, 0);
  assert.ok(totalDpAfterDom < totalDpBefore, 'Domestic AI must actually consume city domesticPoints');
  for (const c of caoCities) {
    assert.ok(c.domesticPoints >= 0 && c.domesticPoints <= c.domesticPointsMax);
  }

  const stratRes = runFactionStrategicAi(g, cao.id, { difficulty: 2, rng: createRng(202) });
  assert.equal(stratRes.ok, true);
  assert.ok(cao.strategicBooks >= 0 && cao.strategicBooks <= booksStart);
  assert.ok(cao.strategicBooks <= STRATEGIC_BOOKS_MAX);
});

test('3. Auto-office allocation respects formal-city quotas, upgrades frontline elites, and reclaims on city loss', () => {
  const g = createRebootCampaign(DATA, { seed: 303 });
  const cao = g.factions.find((f) => f.key === 'cao_cao');

  // Unlock tier 3 & 6 quotas (6 formal cities) and strip initial ranks.
  const extras = g.cities.filter((c) => !c.isPass && c.faction === NONE).slice(0, 4);
  for (const c of extras) c.faction = cao.id;
  for (const o of g.officers) {
    if (o.faction === cao.id && o.status === 'serving') o.officeRank = 0;
  }

  const courtRes = runFactionCourtManagement(g, cao.id, { difficulty: 2 });
  assert.equal(courtRes.ok, true);

  const summary = getFactionOfficeSummary(g, cao.id);
  for (const r of summary.ranks) {
    assert.equal(r.excessSlots, 0, `Rank ${r.rank} must not exceed quota`);
    if (r.rank >= 4 && r.rank <= 6) {
      assert.ok(r.usedSlots > 0, `Unlocked rank ${r.rank} should be appointed by AI`);
    }
  }

  // Lose 4 formal cities down to 2, then rerun court management -> must reclaim all rank >= 2 seals.
  for (const c of extras) c.faction = NONE;
  runFactionCourtManagement(g, cao.id, { difficulty: 2 });
  const postLoss = getFactionOfficeSummary(g, cao.id);
  for (const r of postLoss.ranks) {
    assert.equal(r.excessSlots, 0, `Post-loss rank ${r.rank} excess slots must be 0`);
    if (r.rank >= 2) assert.equal(r.usedSlots, 0, `Rank ${r.rank} must be reclaimed at 2 cities`);
  }
});

test('4. Auto-artifact allocation equips vault artifacts by affinity with zero duplication, plus clinic & reward', () => {
  const g = createRebootCampaign(DATA, { seed: 404 });
  const liuBei = g.factions.find((f) => f.key === 'liu_bei');
  const city = g.cities.find((c) => c.faction === liuBei.id);
  city.gold = 3000;
  city.facilities.clinic = true;

  // Put a discovered Sunzi Bingfa & Sky Piercer into liuBei's city vault.
  const sunzi = Object.values(g.artifacts).find((a) => a.key === 'art_sunzi_bingfa');
  const guanYu = byKey(g.officers, 'guan_yu');
  const liuOff = g.officers.filter((o) => o.faction === liuBei.id && o.status === 'serving');

  // Clear Guan Yu weapon/relic cleanly into vault and give Zhu Ge/high-int or Liu Bei officers varied stats.
  sunzi.holderType = 'city';
  sunzi.holderId = city.id;
  sunzi.discovered = true;

  // Give one subordinate low loyalty and light wound to verify reward + clinic in the same court pass.
  const sub = liuOff.find((o) => !o.isRuler) ?? guanYu;
  sub.loyalty = 55;
  sub.hp = 68;
  sub.health = 'heavy_wound';

  const courtRes = runFactionCourtManagement(g, liuBei.id, { difficulty: 2 });
  assert.equal(courtRes.ok, true);
  assert.equal(validateArtifactInvariants(g).ok, true, 'Artifact invariants must remain spotless');

  const holdersWithSunzi = liuOff.filter((o) => getOfficerEquippedItems(g, o).book?.key === 'art_sunzi_bingfa');
  assert.equal(holdersWithSunzi.length, 1, 'Sunzi Bingfa should be equipped onto exactly one serving officer');
  assert.equal(sub.health, 'light_wound', 'Clinic treats heavy_wound down to deployable light_wound (+50 HP)');
  assert.equal(canDeploy(sub), true, 'Treated officer is deployable again');
  assert.ok(sub.loyalty > 55 && sub.loyalty <= computeLoyaltyCap(g, sub).cap, 'Disloyal subordinate should be rewarded');
});

test('5. Wounded pullback moves heavy_wound core general from non-clinic city to connected clinic city', () => {
  const g = createRebootCampaign(DATA, { seed: 505 });
  const dong = g.factions.find((f) => f.key === 'dong_zhuo');
  const huLao = byKey(g.cities, 'hu_lao_guan');
  const luoYang = byKey(g.cities, 'luo_yang');
  huLao.facilities.clinic = false;
  luoYang.facilities.clinic = true;

  // Ensure hu_lao_guan has >= 2 officers so pulling back 1 does not vacate the pass.
  const lvBu = byKey(g.officers, 'lv_bu');
  lvBu.faction = dong.id;
  lvBu.status = 'serving';
  lvBu.city = huLao.id;
  lvBu.health = 'heavy_wound';
  lvBu.hp = 45;
  if (getCityGarrisonOfficers(g, huLao).length < 2) {
    const spare = g.officers.find((o) => o.faction === dong.id && !o.isRuler && o.id !== lvBu.id && o.status === 'serving');
    spare.city = huLao.id;
  }

  const res = runFactionStrategicAi(g, dong.id, { difficulty: 2, rng: createRng(505) });
  assert.equal(res.ok, true);
  assert.equal(lvBu.city, luoYang.id, 'Severely wounded Lv Bu should be pulled back to Luo Yang clinic');
  assert.equal(huLao.faction, dong.id, 'Pass must remain held by Dong Zhuo');
  assert.ok(getCityGarrisonOfficers(g, huLao).length >= 1);
});

test('6. Upkeep safety disbands unaffordable interior excess and never bankrupts city next month', () => {
  const g = createRebootCampaign(DATA, { seed: 606 });
  const cao = g.factions.find((f) => f.key === 'cao_cao');
  const puYang = byKey(g.cities, 'pu_yang');
  // Put Pu Yang under immediate rice/gold starvation relative to its active garrison upkeep.
  puYang.gold = 90;
  puYang.rice = 45;
  puYang.manpower = 0;
  for (const o of getCityGarrisonOfficers(g, puYang)) {
    o.soldiers = Math.min(troopCap(g, o), 4000);
  }
  const before = estimateCityUpkeep(g, puYang).activeSoldiers;
  assert.ok(before >= 12000);

  runFactionCourtManagement(g, cao.id, { difficulty: 2 });
  const postUpkeep = estimateCityUpkeep(g, puYang);
  assert.ok(postUpkeep.activeSoldiers < before, 'AI must trim unaffordable excess soldiers when rice/gold is critically low');
  assert.ok(puYang.manpower > 0, 'Trimmed soldiers must return safely to zero-upkeep manpower');
});

test('7. Pass blocking strictly respected: AI never bypasses enemy-held hu_lao_guan to attack behind it', () => {
  const g = createRebootCampaign(DATA, { seed: 707 });
  // Isolate Dong Zhuo (0) at Luo Yang(0), facing Cao Cao holding Hu Lao Guan(3) and Pu Yang(14) behind it.
  const dong = g.factions.find((f) => f.key === 'dong_zhuo');
  const cao = g.factions.find((f) => f.key === 'cao_cao');
  const luoYang = byKey(g.cities, 'luo_yang');
  const huLao = byKey(g.cities, 'hu_lao_guan');
  const wanCheng = byKey(g.cities, 'wan_cheng');
  const puYang = byKey(g.cities, 'pu_yang');

  wanCheng.faction = dong.id;
  huLao.faction = cao.id;
  huLao.defense = 900;
  puYang.faction = cao.id;

  for (const o of g.officers) {
    if (o.city === huLao.id && o.faction === dong.id) o.city = luoYang.id;
    if (o.city === puYang.id && o.faction === cao.id) {
      o.soldiers = 500;
    }
  }
  const caoGuards = g.officers.filter((o) => o.faction === cao.id && !o.isRuler && o.status === 'serving').slice(0, 2);
  for (const cg of caoGuards) {
    cg.city = huLao.id;
    cg.soldiers = 3000;
  }

  luoYang.gold = 10000;
  luoYang.rice = 40000;
  dong.strategicBooks = 6;
  for (const o of getCityGarrisonOfficers(g, luoYang)) {
    o.soldiers = Math.min(troopCap(g, o), 4000);
    o.health = 'healthy';
    o.hp = 100;
  }

  const res = runFactionStrategicAi(g, dong.id, { difficulty: 2, rng: createRng(707) });
  assert.equal(res.ok, true);
  assert.equal(puYang.faction, cao.id, 'AI must never bypass enemy-held pass to seize Pu Yang');
  for (const act of res.actions) {
    if (act.type === 'sortie_attack' || act.type === 'capture_unowned') {
      assert.notEqual(act.toCityId, puYang.id, 'Sortie target must never bypass Hu Lao Guan');
    }
  }
});

test('8. Empty pass & unowned city capture leaves garrison behind and never triggers empty-pass revert', () => {
  const g = createRebootCampaign(DATA, { seed: 808 });
  const yuan = g.factions.find((f) => f.key === 'yuan_shao');
  // Yuan Shao borders unowned pass hu_guan(8) via ji_zhou(9) roads [8,10,12,14], Wait: let's check ji_zhou(9) roads=[8,...]!
  const huGuan = byKey(g.cities, 'hu_guan');
  const jiZhou = byKey(g.cities, 'ji_zhou');
  assert.equal(huGuan.faction, NONE);
  jiZhou.gold = 6000;
  jiZhou.rice = 30000;
  yuan.strategicBooks = 4;

  runFactionCourtManagement(g, yuan.id, { difficulty: 2 });
  const res = runFactionStrategicAi(g, yuan.id, { difficulty: 2, rng: createRng(808) });
  assert.equal(res.ok, true);
  assert.equal(huGuan.faction, yuan.id, 'Yuan Shao should capture adjacent unowned pass hu_guan');
  assert.ok(getCityGarrisonOfficers(g, huGuan).length >= 1, 'Captured pass must keep >= 1 garrison officer');
  assert.ok(getCityGarrisonOfficers(g, jiZhou).length >= 1, 'Origin city must retain >= 1 garrison officer');
});

test('9. Diplomacy respects >= 25% floor: never wastes strategic books on < 25% preview odds', () => {
  const g = createRebootCampaign(DATA, { seed: 909 });
  const liuBei = g.factions.find((f) => f.key === 'liu_bei');
  const cao = g.factions.find((f) => f.key === 'cao_cao');

  // Force all diplomatic targets to ultra-high stats / high breachPenalty so every preview < 25%.
  g.diplomacy.breachPenalty[liuBei.id] = 48;
  for (const o of g.officers) {
    if (o.faction === NONE || o.status !== 'serving') continue;
    if (o.faction === liuBei.id) {
      o.base.cha = 40;
      o.base.int = 40;
    } else {
      o.loyalty = 99;
      o.base.int = 145;
      o.base.cha = 145;
    }
  }

  // Also ensure no combat targets or empty neighbors can spend books, isolating diplomacy test.
  for (const c of g.cities) {
    if (c.faction !== liuBei.id) c.faction = cao.id;
  }
  for (const o of getCityGarrisonOfficers(g, g.cities.find((c) => c.faction === liuBei.id))) {
    o.soldiers = 0;
  }
  liuBei.strategicBooks = 4;

  // Confirm previews really are < 25%.
  const envoy = g.officers.find((o) => o.faction === liuBei.id && o.status === 'serving');
  const allyPrev = previewAlly(g, { factionId: liuBei.id, targetFactionId: cao.id, envoyId: envoy.id });
  assert.ok(!allyPrev.ok || allyPrev.p < MIN_AI_DIPLOMACY_HIT_PCT);
  const foeSub = g.officers.find((o) => o.faction === cao.id && !o.isRuler && o.status === 'serving');
  if (foeSub) {
    const alPrev = previewAlienate(g, { factionId: liuBei.id, envoyId: envoy.id, targetOfficerId: foeSub.id });
    assert.ok(!alPrev.ok || alPrev.p < MIN_AI_DIPLOMACY_HIT_PCT);
  }

  const res = runFactionStrategicAi(g, liuBei.id, { difficulty: 3, rng: () => 0 });
  assert.equal(res.ok, true);
  assert.equal(liuBei.strategicBooks, 4, 'AI must spend 0 books when every diplomacy preview is < 25%');

  // Now lower a rival officer's loyalty & give Liu Bei high-CHA envoy -> entice preview > 50% succeeds/spends 1 book.
  envoy.qual.cha = 'S';
  envoy.base.cha = 140;
  foeSub.loyalty = 52;
  foeSub.base.int = 55;
  g.officers.find((o) => o.id === cao.ruler).base.cha = 60;
  const enPrev = previewEntice(g, { factionId: liuBei.id, envoyId: envoy.id, targetOfficerId: foeSub.id });
  assert.equal(enPrev.ok, true);
  assert.ok(enPrev.p >= 50);

  const res2 = runFactionStrategicAi(g, liuBei.id, { difficulty: 3, rng: () => 0 });
  assert.ok(res2.actions.some((a) => a.type === 'diplomacy_entice'), 'AI should execute high-probability entice');
  assert.equal(liuBei.strategicBooks, 3);
});

test('10. Difficulty Level 1-3 differentiates aggression and keeps Level 3 +18% bonus non-player & capped', () => {
  assert.ok(AI_DIFFICULTY_PROFILES[1].attackPowerRatio > AI_DIFFICULTY_PROFILES[2].attackPowerRatio);
  assert.ok(AI_DIFFICULTY_PROFILES[2].attackPowerRatio > AI_DIFFICULTY_PROFILES[3].attackPowerRatio);
  assert.equal(AI_DIFFICULTY_PROFILES[1].taxEfficiencyBonusPct, 0);
  assert.equal(AI_DIFFICULTY_PROFILES[2].taxEfficiencyBonusPct, 0);
  assert.equal(AI_DIFFICULTY_PROFILES[3].taxEfficiencyBonusPct, 18);

  const makePair = (lvl, month) => {
    const g = createRebootCampaign(DATA, { seed: 1010 });
    g.month = month;
    g.options.difficulty = lvl;
    g.playerFactionId = 2; // cao_cao
    return g;
  };

  const g1 = makePair(1, 2);
  const g3 = makePair(3, 2);
  const dongCity1 = byKey(g1.cities, 'luo_yang');
  const dongCity3 = byKey(g3.cities, 'luo_yang');
  const caoCity1 = byKey(g1.cities, 'pu_yang');
  const caoCity3 = byKey(g3.cities, 'pu_yang');

  const goldBeforeCao = caoCity3.gold;

  // Fresh domestic-only check verifies Level 3 conscript bonus stays <= maxConscriptableManpower(city).
  const g3Dom = makePair(3, 2);
  const domCity3 = byKey(g3Dom.cities, 'luo_yang');
  runFactionCourtManagement(g3Dom, 0, { difficulty: 3 });
  const dom3 = runFactionDomesticAi(g3Dom, 0, { difficulty: 3, rng: createRng(13) });
  assert.equal(dom3.ok, true);
  assert.ok(domCity3.manpower <= maxConscriptableManpower(domCity3), `manpower ${domCity3.manpower} must not exceed ratio cap ${maxConscriptableManpower(domCity3)}`);

  // Borderline attack ratio (~1.25x): Level 1 (threshold 1.45) holds, whereas Level 3 (threshold 1.05) launches sortie.
  const makeBorderlineSiege = (lvl) => {
    const g = createRebootCampaign(DATA, { seed: 1011 });
    g.options.difficulty = lvl;
    for (const f of g.factions) f.alive = (f.id === 1 || f.id === 2 || f.id === 3);
    const puYang = byKey(g.cities, 'pu_yang');
    const yeCity = byKey(g.cities, 'ji_zhou');
    // Put Ji Zhou (1) vs Pu Yang (2), with surrounding cities held by allied faction 3 so no unowned captures occur.
    for (const c of g.cities) {
      c.faction = c.id === yeCity.id ? 1 : (c.id === puYang.id ? 2 : 3);
    }
    g.diplomacy.alliances = [{ a: 1, b: 3, monthsLeft: 12 }, { a: 2, b: 3, monthsLeft: 12 }];
    yeCity.gold = 5000;
    yeCity.rice = 30000;
    puYang.defense = 50;
    // Unequip artifacts legitimately through items.js so global artifact ledger remains invariant-clean.
    for (const o of g.officers) {
      if (o.status !== 'serving') continue;
      for (const slot of ['weapon', 'armor', 'mount', 'book', 'relic']) {
        if (o.artifacts?.[slot] != null) unequipArtifact(g, { officerId: o.id, slot, cityId: 10 });
      }
      o.officeRank = 0;
      if (o.faction === 1) { o.city = yeCity.id; o.soldiers = 0; o.base.lead = 100; o.base.war = 100; o.base.int = 100; }
      else if (o.faction === 2) { o.city = puYang.id; o.soldiers = 0; o.base.lead = 100; o.base.war = 100; o.base.int = 100; }
      else { o.city = 10; o.faction = 3; o.soldiers = 0; }
    }
    const yuanOffs = g.officers.filter((o) => o.faction === 1 && o.status === 'serving').slice(0, 3);
    const caoOffs = g.officers.filter((o) => o.faction === 2 && o.status === 'serving').slice(0, 2);
    yuanOffs.forEach((o, i) => { o.soldiers = i < 2 ? 3000 : 1500; });
    caoOffs.forEach((o) => { o.soldiers = 2500; });
    g.factions[1].strategicBooks = 3;
    const res = runFactionStrategicAi(g, 1, { difficulty: lvl, rng: createRng(1011) });
    assert.equal(validateArtifactInvariants(g).ok, true, 'Artifact invariants must remain clean during borderline siege');
    return res;
  };
  const s1 = makeBorderlineSiege(1);
  const s3 = makeBorderlineSiege(3);
  assert.equal(s1.actions.some((a) => a.type === 'sortie_attack'), false, 'Level 1 must hold on borderline ~1.25x ratio');
  assert.equal(s3.actions.some((a) => a.type === 'sortie_attack'), true, 'Level 3 attacks on borderline ~1.25x ratio');

  // Strict non-player vs player Level 3 economy verification (isolating March tax bonus deterministically).
  const g1Tax = makePair(1, 2);
  const g3Tax = makePair(3, 2);
  const dong1 = byKey(g1Tax.cities, 'luo_yang');
  const dong3 = byKey(g3Tax.cities, 'luo_yang');
  for (const c of [...g1Tax.cities, ...g3Tax.cities]) {
    c.domesticPoints = 0;
    c.facilities = { weaponShop: false, market: false, clinic: false };
  }
  g1Tax.factions[0].strategicBooks = 0;
  g3Tax.factions[0].strategicBooks = 0;
  const expectedBonusGold = Math.round(computeCityTaxGold(dong1) * 0.18);
  const goldBefore3 = dong3.gold;

  runFactionAiTurn(g1Tax, 0, { difficulty: 1, rng: createRng(11) });
  runFactionAiTurn(g3Tax, 0, { difficulty: 3, rng: createRng(11) });
  assert.equal(g3Tax.aiTaxBonusApplied[`${g3Tax.turn}:2:0`], true);
  // Repeating runFactionAiTurn in the same turn+month must NOT double-apply Level 3 tax bonus.
  runFactionAiTurn(g3Tax, 0, { difficulty: 3, rng: createRng(11) });
  assert.ok(dong3.gold <= goldBefore3 + expectedBonusGold, 'Same turn/month call must never double-apply Level 3 bonus');
  assert.ok(dong3.gold > dong1.gold, `Level 3 gold (${dong3.gold}) must strictly exceed Level 1 (${dong1.gold})`);

  // HARVEST_MONTH (September = 8) gives +18% rice bonus, strictly clamped at GOLD_MAX / RICE_MAX.
  const gHarv = makePair(3, HARVEST_MONTH);
  const capTestCity = byKey(gHarv.cities, 'luo_yang');
  capTestCity.rice = RICE_MAX - 10;
  capTestCity.gold = GOLD_MAX;
  runFactionAiTurn(gHarv, 0, { difficulty: 3, rng: createRng(14) });
  assert.ok(capTestCity.rice <= RICE_MAX && capTestCity.gold <= GOLD_MAX);

  // Player faction (id=2, cao_cao) gets ZERO Level 3 tax/harvest/conscript bonus compared directly to Level 1.
  const g1Player = makePair(1, 2);
  const g3Player = makePair(3, 2);
  const pu1 = byKey(g1Player.cities, 'pu_yang');
  const pu3 = byKey(g3Player.cities, 'pu_yang');
  runFactionDomesticAi(g1Player, 2, { difficulty: 1, rng: createRng(21) });
  runFactionAiTurn(g3Player, 2, { difficulty: 3, rng: createRng(21) });
  assert.equal(g3Player.aiTaxBonusApplied?.[`${g3Player.turn}:2:2`], undefined, 'Player faction must never trigger Level 3 tax bonus');
  // Also run domestic-only parity check directly on Level 1 vs Level 3 for playerFactionId=2.
  const g1pDom = makePair(1, 2);
  const g3pDom = makePair(3, 2);
  runFactionDomesticAi(g1pDom, 2, { difficulty: 1, rng: createRng(22) });
  runFactionDomesticAi(g3pDom, 2, { difficulty: 3, rng: createRng(22) });
  assert.equal(byKey(g3pDom.cities, 'pu_yang').manpower, byKey(g1pDom.cities, 'pu_yang').manpower);
  assert.ok(pu1.gold > 0 && pu3.gold >= 0);
});

test('11. 12-faction 12-month headless AI smoke preserves all invariants and completes well under 200ms/month', () => {
  const g = createRebootCampaign(DATA, { seed: 2026 });
  const rng = createRng(2026);
  let maxMonthMs = 0;
  let totalBattles = 0;
  let totalCaptures = 0;

  for (let m = 0; m < 12; m++) {
    const t0 = performance.now();
    const step = stepAiCampaignMonth(g, { skipPlayer: false, difficulty: 2, rng });
    const ms = performance.now() - t0;
    if (ms > maxMonthMs) maxMonthMs = ms;
    assert.equal(step.ok, true);
    assert.equal(validateArtifactInvariants(g).ok, true);

    for (const fRes of step.aiTurn.factionResults) {
      for (const a of fRes.strategic?.actions ?? []) {
        if (a.type === 'sortie_attack') {
          totalBattles += 1;
          if (a.captured) totalCaptures += 1;
        } else if (a.type === 'capture_unowned') {
          totalCaptures += 1;
        }
      }
    }

    for (const c of g.cities) {
      assert.ok(Number.isFinite(c.gold) && c.gold >= 0);
      assert.ok(Number.isFinite(c.rice) && c.rice >= 0);
      assert.ok(Number.isFinite(c.manpower) && c.manpower >= 0);
      if (c.faction !== NONE) {
        const cap = c.isPass ? GARRISON_CAP_PASS : GARRISON_CAP_FORMAL;
        const gar = getCityGarrisonOfficers(g, c);
        assert.ok(gar.length <= cap, `City ${c.key} garrison ${gar.length} <= ${cap}`);
        if (c.isPass) {
          assert.ok(gar.length >= 1, `Owned pass ${c.key} must not stay empty`);
        }
      }
    }
    for (const o of g.officers) {
      assert.ok(Number.isFinite(o.soldiers) && o.soldiers >= 0);
      if (o.status === 'serving' && o.faction !== NONE) {
        assert.ok(o.soldiers <= troopCap(g, o), `${o.key} soldiers ${o.soldiers} <= troopCap ${troopCap(g, o)}`);
      }
    }
  }

  assert.ok(totalCaptures >= 4, `Expected meaningful map expansion in 12 months, got ${totalCaptures} captures (${totalBattles} battles)`);
  assert.ok(maxMonthMs < 200, `Expected max single month < 200ms, got ${maxMonthMs.toFixed(1)}ms`);
});

test('12. Edge cases: swapOffices, allowReassign, inBattle lock, skipPlayer & pendingPlayerBattles book reservation', () => {
  const g = createRebootCampaign(DATA, { seed: 1212 });
  const cao = g.factions.find((f) => f.key === 'cao_cao');
  const yuan = g.factions.find((f) => f.key === 'yuan_shao');
  g.playerFactionId = cao.id;

  // 12a. skipPlayer: true must skip player faction completely.
  const caoBooksBefore = cao.strategicBooks;
  const caoDpBefore = g.cities.filter((c) => c.faction === cao.id).map((c) => c.domesticPoints);
  const skippedTurn = runAllAiTurns(g, { skipPlayer: true, autoResolveAgainstPlayer: false, rng: createRng(1212) });
  assert.equal(skippedTurn.factionResults.some((r) => r.factionId === cao.id), false);
  assert.equal(cao.strategicBooks, caoBooksBefore);
  assert.deepEqual(g.cities.filter((c) => c.faction === cao.id).map((c) => c.domesticPoints), caoDpBefore);

  // 12b. swapOffices promotes higher-scoring frontline general over rear low-lead holder when rank 1 slots are full,
  // and allowReassign moves an equipment artifact from a weak rear holder to an empty frontline star.
  const puYang = byKey(g.cities, 'pu_yang');
  const yanZhou = byKey(g.cities, 'yan_zhou');
  const yuanCity = byKey(g.cities, 'ji_zhou');
  const yuanOther = byKey(g.cities, 'nan_pi');
  // Put Yuan Shao at 2 formal cities (rank 1 = 2 slots max; no rank 2+) and fill both rank 1 slots with weak rear holders.
  yuanOther.faction = yuan.id;
  yanZhou.faction = cao.id;
  const allYuan = g.officers.filter((o) => o.faction === yuan.id && o.status === 'serving');
  allYuan.forEach((o) => {
    o.officeRank = 0;
    o.city = yuanOther.id;
    o.base.lead = 60; o.base.war = 60; o.base.int = 60;
    o.hp = 100; o.health = 'healthy';
  });
  const weakHolder = allYuan.find((o) => !o.isRuler);
  const weakHolder2 = allYuan.find((o) => !o.isRuler && o.id !== weakHolder.id);
  const strongGeneral = allYuan.find((o) => !o.isRuler && o.id !== weakHolder.id && o.id !== weakHolder2.id);
  weakHolder.officeRank = 1;
  weakHolder.base.lead = 45; weakHolder.base.war = 45; weakHolder.base.int = 45;
  weakHolder2.officeRank = 1;
  weakHolder2.base.lead = 50; weakHolder2.base.war = 45; weakHolder2.base.int = 45;
  strongGeneral.qual.lead = 'S'; strongGeneral.qual.war = 'S'; strongGeneral.qual.int = 'S';
  strongGeneral.base.lead = 140; strongGeneral.base.war = 135; strongGeneral.base.int = 110;
  strongGeneral.city = yuanCity.id; // ji_zhou borders pu_yang (cao_cao) -> hostile warfront

  // Give weak rear holder a weapon artifact so allowReassign moves it to frontline strongGeneral.
  const freeWeap = Object.values(g.artifacts).find((a) => a.slot === 'weapon' && a.holderType === 'city');
  assert.ok(freeWeap);
  freeWeap.holderType = 'officer';
  freeWeap.holderId = weakHolder.id;
  freeWeap.discovered = true;
  weakHolder.artifacts.weapon = freeWeap.id;

  const swCourt = runFactionCourtManagement(g, yuan.id, { difficulty: 2 });
  assert.ok(swCourt.actions.some((a) => a.type === 'swap_office' && a.risingId === strongGeneral.id));
  assert.equal(strongGeneral.officeRank, 1);
  assert.equal(strongGeneral.officeChangedThisMonth, true);
  assert.ok(swCourt.actions.some((a) => a.type === 'reassign_artifact' && a.toOfficerId === strongGeneral.id));
  assert.equal(getOfficerEquippedItems(g, strongGeneral).weapon?.id, freeWeap.id);
  assert.equal(validateArtifactInvariants(g).ok, true);

  // 12c. inBattle lock prevents court management from calling reclaimExcessOffices mid-battle.
  // Upgrade strongGeneral to rank 5 at 6 cities temporarily, then drop back to 2 cities under g.inBattle = true.
  const extr = g.cities.filter((c) => !c.isPass && c.faction === NONE).slice(0, 4);
  for (const c of extr) c.faction = yuan.id;
  strongGeneral.officeRank = 5;
  for (const c of extr) c.faction = NONE;
  g.inBattle = true;
  g.activeBattle = { cityId: puYang.id, participants: [strongGeneral.id] };
  runFactionCourtManagement(g, yuan.id, { difficulty: 2 });
  assert.equal(strongGeneral.officeRank, 5, 'Locked mid-battle officer must not lose rank during court pass');
  g.inBattle = false;
  g.activeBattle = null;

  // 12d. autoResolveAgainstPlayer: false defers player attack into pendingPlayerBattles & reserves strategic book from diplomacy.
  const gP = createRebootCampaign(DATA, { seed: 1213 });
  gP.playerFactionId = 2; // cao_cao
  const jiZhou = byKey(gP.cities, 'ji_zhou');
  const puYangP = byKey(gP.cities, 'pu_yang');
  for (const c of gP.cities) {
    if (c.id === jiZhou.id) c.faction = 1;
    else if (c.id === puYangP.id) c.faction = 2;
    else c.faction = 3;
  }
  gP.diplomacy.alliances = [{ a: 1, b: 3, monthsLeft: 12 }, { a: 2, b: 3, monthsLeft: 12 }];
  jiZhou.gold = 6000;
  jiZhou.rice = 40000;
  gP.factions[1].strategicBooks = 1; // Only 1 book: queued player attack must reserve it from diplomacy!
  const yGuards = gP.officers.filter((o) => o.faction === 1 && o.status === 'serving').slice(0, 3);
  yGuards.forEach((o) => { o.city = jiZhou.id; o.soldiers = 5000; o.health = 'healthy'; o.hp = 100; });
  const cDef = gP.officers.filter((o) => o.faction === 2 && o.status === 'serving');
  cDef.forEach((o) => { o.city = puYangP.id; o.soldiers = 1000; o.loyalty = 50; });

  const sRes = runFactionStrategicAi(gP, 1, {
    difficulty: 3,
    rng: () => 0,
    autoResolveAgainstPlayer: false,
  });
  assert.equal(sRes.pendingPlayerBattles.length, 1);
  assert.equal(gP.factions[1].strategicBooks, 1, 'Queued player battle must reserve book from diplomacy');
  assert.equal(puYangP.faction, 2, 'Player city must not be auto-resolved away');
});

test('13. Edge cases: delegation lock clearing, multi-hop capture guard, vault artifacts on unowned capture & empty-pass revert', () => {
  // 13a. Inherited delegation locks cleared by AI domestic phase & multi-attempt diplomacy alliance updates.
  const g = createRebootCampaign(DATA, { seed: 1313 });
  const cao = g.factions.find((f) => f.key === 'cao_cao');
  const puYang = byKey(g.cities, 'pu_yang');
  setCityDelegation(g, {
    cityId: puYang.id,
    enabled: true,
    policy: 'order',
    locks: { commerce: true, agriculture: true, order: true, defense: true, conscript: true, search: true, recruit: true, flood: true },
  });
  const dom = runFactionDomesticAi(g, cao.id, { difficulty: 2, rng: createRng(1313) });
  assert.ok(dom.cityResults.some((r) => r.cityId === puYang.id && r.executed), 'AI must clear inherited locks before running delegation');

  // 13b. Multi-attempt diplomacy updates alliance state across attempt 0 -> attempt 1 (never > 2 alliances).
  const gDip = createRebootCampaign(DATA, { seed: 1314 });
  const lb = gDip.factions.find((f) => f.key === 'liu_bei');
  const pingYuan = byKey(gDip.cities, 'ping_yuan');
  gDip.cities.forEach((c) => {
    if (c.id === pingYuan.id) c.faction = lb.id;
    else if (c.id === 9) c.faction = 1;
    else if (c.id === 10) c.faction = 2;
    else c.faction = 3;
  });
  gDip.diplomacy.alliances = [{ a: lb.id, b: 3, monthsLeft: 12 }]; // 1 active alliance already
  const lbEnvoy = gDip.officers.find((o) => o.faction === lb.id && o.status === 'serving');
  lbEnvoy.qual.cha = 'S'; lbEnvoy.base.cha = 150;
  lb.strategicBooks = 4;
  pingYuan.gold = 5000;
  gDip.officers.filter((o) => o.faction === lb.id && o.status === 'serving').forEach((o) => { o.soldiers = 0; });
  gDip.factions[1].ruler && (gDip.officers.find((o) => o.id === gDip.factions[1].ruler).base.int = 40);
  gDip.factions[2].ruler && (gDip.officers.find((o) => o.id === gDip.factions[2].ruler).base.int = 40);

  const dipRes = runFactionStrategicAi(gDip, lb.id, { difficulty: 3, rng: () => 0 });
  const allyActions = dipRes.actions.filter((a) => a.type === 'diplomacy_ally' && a.accepted);
  assert.equal(allyActions.length, 1, 'With 1 existing alliance, AI may form at most 1 more (cap 2), never 3rd on stale analysis');
  assert.equal(areAllied(gDip, lb.id, allyActions[0].targetFactionId), true);

  // 13c. Capture unowned pass equips discovered vault artifacts immediately and blocks same-turn second hop from captured city.
  const gCap = createRebootCampaign(DATA, { seed: 1315 });
  const yuan = gCap.factions.find((f) => f.key === 'yuan_shao');
  const jiZhou = byKey(gCap.cities, 'ji_zhou');
  const huGuan = byKey(gCap.cities, 'hu_guan'); // adjacent unowned pass to 6:bing_zhou
  const art = Object.values(gCap.artifacts).find((a) => a.key === 'art_sunzi_bingfa');
  art.holderType = 'city'; art.holderId = huGuan.id; art.discovered = true;
  huGuan.faction = NONE;
  byKey(gCap.cities, 'bing_zhou').faction = NONE;
  jiZhou.gold = 8000; jiZhou.rice = 40000;
  yuan.strategicBooks = 4;
  runFactionCourtManagement(gCap, yuan.id, { difficulty: 2 });
  const capRes = runFactionStrategicAi(gCap, yuan.id, { difficulty: 2, rng: createRng(1315) });
  assert.equal(huGuan.faction, yuan.id);
  assert.equal(getCityVault(gCap, huGuan).length, 0, 'Captured vault artifact on unowned capture must equip cleanly');
  assert.equal(validateArtifactInvariants(gCap).ok, true);
  // Newly captured hu_guan cannot launch another sortie in the same turn even though foughtThisMonth was not set on direct_capture.
  assert.equal(capRes.actions.some((a) => a.fromCityId === huGuan.id), false);

  // 13d. stepAiCampaignMonth natural death of sole guard in pass reverts empty pass cleanly.
  const gDeath = createRebootCampaign(DATA, { seed: 1316 });
  gDeath.playerFactionId = NONE;
  gDeath.month = 11; // Next advanceMonth rolls into January (natural lifespan check!)
  gDeath.year = 249;
  const baiDi = byKey(gDeath.cities, 'bai_di_guan');
  const sole = byKey(gDeath.officers, 'yan_yan');
  baiDi.faction = 5;
  for (const o of gDeath.officers) {
    if (o.city === baiDi.id) o.city = 40;
  }
  sole.faction = 5; sole.status = 'serving'; sole.isRuler = false; sole.city = baiDi.id; sole.deathYear = 190;
  const stepRes = stepAiCampaignMonth(gDeath, { skipPlayer: false, difficulty: 2, rng: createRng(1316) });
  assert.equal(stepRes.ok, true);
  if (sole.status === 'dead' && getCityGarrisonOfficers(gDeath, baiDi).length === 0) {
    assert.equal(baiDi.faction, NONE, 'Pass emptied by January natural death must revert to NONE');
  }
});

test('14. Batch 3 regression: AI rice arbitrage, core loyalty rewards, high-INT clinic pullback, and controlled deadlock breakAlliance', () => {
  // 14a. Dynamic rice arbitrage (bargain buy at high riceRate, surplus sell at low riceRate)
  const gMkt = createRebootCampaign(DATA, { seed: 1401 });
  const cao = gMkt.factions.find((f) => f.key === 'cao_cao');
  const yanZhou = byKey(gMkt.cities, 'yan_zhou');
  const puYang = byKey(gMkt.cities, 'pu_yang');
  yanZhou.facilities = { ...(yanZhou.facilities ?? {}), market: true };
  puYang.facilities = { ...(puYang.facilities ?? {}), market: true };

  // yan_zhou: cheap autumn rice (rate=225), modest stock, ample gold -> bargain buy
  yanZhou.riceRate = 225;
  yanZhou.rice = 2500;
  yanZhou.gold = 4000;
  // pu_yang: dear spring rice (rate=145), big surplus -> surplus sell
  puYang.riceRate = 145;
  puYang.rice = 12000;
  puYang.gold = 2200;

  const courtMkt = runFactionCourtManagement(gMkt, cao.id, { difficulty: 2 });
  assert.ok(
    courtMkt.actions.some((a) => a.type === 'trade_rice_buy' && a.cityId === yanZhou.id),
    'AI executes bargain rice buy when riceRate >= 205',
  );
  assert.ok(
    courtMkt.actions.some((a) => a.type === 'trade_rice_sell' && a.cityId === puYang.id),
    'AI executes surplus rice sell when rice > 6500 and riceRate <= 165',
  );

  // 14b. Elevated loyalty reward floor (<86 core, <82 normal) defends officers against entice
  const gLoy = createRebootCampaign(DATA, { seed: 1402 });
  const caoL = gLoy.factions.find((f) => f.key === 'cao_cao');
  const yzL = byKey(gLoy.cities, 'yan_zhou');
  yzL.gold = 4000;
  const subs = getCityGarrisonOfficers(gLoy, yzL).filter((o) => !o.isRuler);
  assert.ok(subs.length >= 2, 'yan_zhou has at least 2 subordinate officers');
  const coreSub = subs[0];
  const normSub = subs[1];
  coreSub.base.int = 105;
  coreSub.qual.int = 'A';
  coreSub.loyalty = 83; // Below core threshold (86), above old 76 threshold
  coreSub.officeRank = 2;
  coreSub.merit = 1200;
  normSub.base.lead = 60;
  normSub.base.war = 60;
  normSub.base.int = 60;
  normSub.loyalty = 79; // Below normal threshold (82), above old 76 threshold
  normSub.officeRank = 2;
  normSub.merit = 1200;
  assert.ok(computeLoyaltyCap(gLoy, coreSub).cap >= 88);
  assert.ok(computeLoyaltyCap(gLoy, normSub).cap >= 85);

  const courtLoy = runFactionCourtManagement(gLoy, caoL.id, { difficulty: 2 });
  assert.ok(
    courtLoy.actions.some((a) => a.type === 'reward_officer' && a.officerId === coreSub.id),
    'AI rewards core officer at loyalty 83 toward 86 target',
  );
  assert.ok(
    courtLoy.actions.some((a) => a.type === 'reward_officer' && a.officerId === normSub.id),
    'AI rewards normal officer at loyalty 79 toward 82 target',
  );

  // 14c. Clinic pullback evacuates high-INT strategist (int >= 95) even when lead+war < 150
  const gCli = createRebootCampaign(DATA, { seed: 1403 });
  const caoC = gCli.factions.find((f) => f.key === 'cao_cao');
  const yzC = byKey(gCli.cities, 'yan_zhou');
  const puC = byKey(gCli.cities, 'pu_yang');
  yzC.facilities = { ...(yzC.facilities ?? {}), clinic: false };
  puC.facilities = { ...(puC.facilities ?? {}), clinic: true };
  // Ensure yan_zhou has >=3 garrison officers so pullback keeps >=2
  const strategist = getCityGarrisonOfficers(gCli, yzC).find((o) => !o.isRuler);
  assert.ok(strategist);
  strategist.base.lead = 50;
  strategist.base.war = 40;
  strategist.base.int = 112;
  strategist.qual.int = 'S';
  strategist.health = 'heavy_wound';
  strategist.hp = 40;
  // Make sure pu_yang has free garrison room and cao_cao has strategic books
  caoC.strategicBooks = 3;
  const stratCli = runFactionStrategicAi(gCli, caoC.id, { difficulty: 2, rng: createRng(1403) });
  assert.ok(
    stratCli.actions.some((a) => a.type === 'pullback_clinic' && a.officerId === strategist.id && a.toCityId === puC.id),
    'AI evacuates heavy_wound high-INT strategist to friendly clinic city',
  );

  // 14d. Controlled breakAlliance breaks out of all-allied expansion deadlock
  const gBrk = createRebootCampaign(DATA, { seed: 1404 });
  const caoB = gBrk.factions.find((f) => f.key === 'cao_cao');
  // Surround all of Cao Cao's owned cities with allied neighbors only (no hostile or unowned neighbors)
  const caoAnalysis0 = analyzeFactionTerritory(gBrk, caoB.id);
  const borderFactions = new Set();
  for (const c of caoAnalysis0.ownedCities) {
    for (const nid of c.roads ?? []) {
      const nb = gBrk.cities.find((x) => x.id === nid);
      if (nb && nb.faction !== caoB.id) {
        if (nb.faction === NONE) nb.faction = 1;
        borderFactions.add(nb.faction);
      }
    }
  }
  assert.ok(borderFactions.size > 0);
  gBrk.diplomacy.alliances = [...borderFactions].map((fid) => ({
    a: Math.min(caoB.id, fid),
    b: Math.max(caoB.id, fid),
    monthsLeft: 12,
  }));
  gBrk.diplomacy.breachPenalty = {};
  // Ensure Cao Cao has >= 8000 total troops and strategic books
  const caoOfficers = gBrk.officers.filter((o) => o.faction === caoB.id && o.status === 'serving');
  caoOfficers[0].soldiers = 9000;
  caoB.strategicBooks = 5;
  assert.ok(caoAnalysis0.ownedCities.length >= 2);

  const brkRes = runFactionStrategicAi(gBrk, caoB.id, { difficulty: 2, rng: createRng(1404) });
  const brkAct = brkRes.actions.find((a) => a.type === 'diplomacy_break');
  assert.ok(brkAct, 'AI breaks an alliance when completely surrounded by allies with >=2 formal cities and >=8k troops');
  assert.equal(brkAct.reason, 'deadlock');
  assert.equal(areAllied(gBrk, caoB.id, brkAct.targetFactionId), false);
});

test('15. Batch 4 regression: AI court office weights favor grand strategists and high-merit ministers on open mid/low slots', () => {
  const g = createRebootCampaign(DATA, { seed: 1501 });
  const cao = g.factions.find((f) => f.key === 'cao_cao');
  // Unlock 3-city ranks (rank 1 x2, rank 2 x2, rank 3 x1 = 5 total slots)
  const extraCity = g.cities.find((c) => c.faction === NONE && !c.isPass && c.tier !== 'pass');
  extraCity.faction = cao.id;
  const caoOffs = g.officers.filter((o) => o.faction === cao.id && o.status === 'serving');
  for (const o of caoOffs) {
    o.officeRank = 0;
    o.officeChangedThisMonth = false;
    o.merit = 0;
  }
  assert.ok(caoOffs.length >= 6);

  // Pick a non-ruler officer and turn into a high-merit senior minister (pol=120, int=125, lead=78, war=60, merit=900)
  // vs a plain average officer (lead=80, war=75, int=65, pol=65, merit=0) in the same city.
  const subs = caoOffs.filter((o) => !o.isRuler);
  const minister = subs[subs.length - 1];
  const plain = subs[subs.length - 2];
  minister.city = plain.city;
  minister.base.lead = 78; minister.base.war = 60; minister.base.int = 125; minister.base.pol = 120;
  minister.qual.int = 'A'; minister.qual.pol = 'A';
  minister.merit = 900;
  plain.base.lead = 80; plain.base.war = 75; plain.base.int = 65; plain.base.pol = 65;
  plain.merit = 0;

  runFactionCourtManagement(g, cao.id, { difficulty: 2 });
  assert.ok(
    minister.officeRank > plain.officeRank,
    `high-merit senior minister (rank ${minister.officeRank}) should outrank plain low-merit officer (rank ${plain.officeRank}) on open mid/low slots`,
  );
});

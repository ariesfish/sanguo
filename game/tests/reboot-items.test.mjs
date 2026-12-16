import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { NONE, createRng } from '../src/core/reboot/ruleset.js';
import { createOfficerState, effStat, getBaseStat } from '../src/core/reboot/officer.js';
import {
  ITEM_SLOTS,
  STANDARD_SLOTS,
  REMOVED_ITEM_ACTIONS,
  initArtifactState,
  bindItemBonusProvider,
  resolveItemDef,
  getOfficerEquippedItems,
  getOfficerItemBonuses,
  getOfficerEffects,
  getOfficerIllnessReducePct,
  getCityAuraEffects,
  getFactionAuraEffects,
  previewEquipDiff,
  listStandardShopItems,
  buyStandardItem,
  sellItem,
  getCityVault,
  getHiddenCityArtifacts,
  equipArtifact,
  unequipArtifact,
  transferVaultArtifact,
  discoverHiddenArtifact,
  seizeCityVault,
  lootBattleArtifacts,
  handleOfficerCapture,
  handleOfficerRonin,
  handleOfficerNaturalDeath,
  handleFactionFall,
  validateArtifactInvariants,
  assertArtifactInvariants,
} from '../src/core/reboot/items.js';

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
    facilities: { ...c.facilities },
  }));
  const officers = OFFICERS_DATA.map((tpl) => {
    const o = createOfficerState(tpl, { loyalty: 80 });
    o.faction = tpl.initFaction;
    o.city = tpl.initCity;
    return o;
  });
  const factions = FACTIONS_DATA.map((f) => ({ ...f }));
  const g = {
    year: 189,
    month: 0,
    inBattle: false,
    activeBattle: null,
    cities,
    factions,
    officers,
    relations: RELATIONS_DATA,
  };
  initArtifactState(g, ITEMS_DATA);
  return g;
}

const byKey = (list, key) => list.find((x) => x.key === key);

test('initialization builds 90 unique artifact ledger, binds effStat hook, removes sellTreasure, and passes global invariants', () => {
  assert.deepEqual(ITEM_SLOTS, ['weapon', 'armor', 'mount', 'book', 'relic']);
  assert.deepEqual(STANDARD_SLOTS, ['weapon', 'armor']);
  assert.equal(REMOVED_ITEM_ACTIONS.includes('sellTreasure'), true);

  const g = makeLiveGame();
  const inv = validateArtifactInvariants(g);
  assert.equal(inv.ok, true, inv.errors.join('\n'));
  assert.equal(inv.count, 90);
  assert.equal(listStandardShopItems(g).length, 16);

  // Classic 32 equipment IDs (0..31) are 100% mapped across standard + artifact items
  const legacySet = new Set(ITEMS_DATA.flatMap((it) => it.legacyIds));
  assert.equal(legacySet.size, 32);
  for (let i = 0; i < 32; i++) assert.equal(legacySet.has(i), true);

  // Named artifacts cannot be sold or bought in standard shop
  const skyPiercer = byKey(ITEMS_DATA, 'art_sky_piercer');
  assert.equal(sellItem(g, skyPiercer.id).code, 'artifact_unsellable');
  const luBu = byKey(g.officers, 'lv_bu');
  assert.equal(buyStandardItem(g, { cityId: luBu.city, officerId: luBu.id, itemId: skyPiercer.id }).code, 'artifact_not_for_sale');
});

test('Track 1 standard shop gear: repeatable across multiple officers and strictly capped at 150', () => {
  const g = makeLiveGame();
  const greatSword = byKey(ITEMS_DATA, 'std_great_sword'); // war +6, 700G
  const caoCao = byKey(g.officers, 'cao_cao');
  const xiahouDun = byKey(g.officers, 'xiahou_dun');
  const yuJin = byKey(g.officers, 'yu_jin');

  // Ensure both Xiahou Dun and Yu Jin are in Cao Cao's capital yan_zhou (Chenliu, has weaponShop)
  const chenLiu = byKey(g.cities, 'yan_zhou');
  chenLiu.gold = 5000;
  xiahouDun.city = chenLiu.id;
  yuJin.city = chenLiu.id;

  const baseDun = getBaseStat(xiahouDun, 'war');
  const baseJin = getBaseStat(yuJin, 'war');

  // Multiple officers can buy and wear the exact same standard weapon
  const b1 = buyStandardItem(g, { cityId: chenLiu.id, officerId: xiahouDun.id, itemId: greatSword.id });
  const b2 = buyStandardItem(g, { cityId: chenLiu.id, officerId: yuJin.id, itemId: greatSword.id });
  assert.equal(b1.ok, true);
  assert.equal(b2.ok, true);
  assert.equal(chenLiu.gold, 5000 - greatSword.price * 2);
  assert.equal(effStat(g, xiahouDun, 'war'), Math.min(150, baseDun + 6));
  assert.equal(effStat(g, yuJin, 'war'), Math.min(150, baseJin + 6));

  // Standard gear NEVER exceeds 150 even on a base 148 officer
  const elite = createOfficerState({
    id: 999,
    key: 'test_elite',
    base: { war: 148, lead: 100, int: 80, pol: 60, cha: 80, luck: 90 },
    qual: { war: 'S', lead: 'A', int: 'B', pol: 'C', cha: 'B', luck: 'C' },
  });
  elite.faction = caoCao.faction;
  elite.city = chenLiu.id;
  g.officers.push(elite);
  const b3 = buyStandardItem(g, { cityId: chenLiu.id, officerId: elite.id, itemId: greatSword.id });
  assert.equal(b3.ok, true);
  assert.equal(effStat(g, elite, 'war'), 150, 'standard weapon +6 on base 148 must cap at 150');

  // Pass without weaponShop rejects city shop purchase
  const huLao = byKey(g.cities, 'hu_lao_guan');
  const dongOfficer = byKey(g.officers, 'hua_xiong');
  assert.equal(buyStandardItem(g, { cityId: huLao.id, officerId: dongOfficer.id, itemId: greatSword.id }).code, 'no_weapon_shop');
});

test('Track 2 unique artifacts: 5-slot equip breaks personal qualCap and 150 ceiling (Lu Bu 174, Guan Yu, Zhuge Liang books)', () => {
  const g = makeLiveGame();
  const luBu = byKey(g.officers, 'lv_bu');
  const guanYu = byKey(g.officers, 'guan_yu');
  const zhuge = byKey(g.officers, 'zhuge_liang');

  // Lu Bu starts with Sky Piercer (+20 war, +4 lead) + Red Hare (+6 war, +8 lead): base 148 + 26 = 174!
  assert.equal(getBaseStat(luBu, 'war'), 148);
  assert.equal(effStat(g, luBu, 'war'), 174, 'Lu Bu base 148 + Sky Piercer +20 + Red Hare +6 = 174');
  assert.equal(effStat(g, luBu, 'lead'), 98 + 12);
  const luBuFx = getOfficerEffects(g, luBu);
  assert.equal(luBuFx.mods.duelAtkPct, 12);
  assert.equal(luBuFx.mods.moveCostDelta, -2);
  assert.equal(luBuFx.mods.duelInitiative, 8);
  assert.equal(luBuFx.mods.retreatBonusPct, 30);

  // Guan Yu starts with Green Dragon (+19 war, +5 lead) -> 141 + 19 = 160
  assert.equal(getBaseStat(guanYu, 'war'), 141);
  assert.equal(effStat(g, guanYu, 'war'), 160, 'Guan Yu base 141 + Green Dragon +19 = 160');
  assert.equal(effStat(g, guanYu, 'lead'), 112 + 5);

  // Equip a D-cap stat artifact (e.g. Sun Tzu's Art of War +20 int) on a D-int officer -> breaks personal D90 cap!
  const sunzi = byKey(ITEMS_DATA, 'art_sunzi_bingfa');
  const zhangFei = byKey(g.officers, 'zhang_fei');
  // Put Sun Tzu into Liu Bei's city vault and equip on Zhuge Liang (after joining Liu Bei) & verify books replace study
  const pingYuan = byKey(g.cities, 'ping_yuan');
  g.artifacts[sunzi.id].holderType = 'city';
  g.artifacts[sunzi.id].holderId = pingYuan.id;
  g.artifacts[sunzi.id].discovered = true;

  zhuge.faction = guanYu.faction;
  zhuge.city = pingYuan.id;
  const preview = previewEquipDiff(g, zhuge, sunzi.id);
  assert.equal(preview.stats.int.before, 148);
  assert.equal(preview.stats.int.after, 168);
  assert.equal(preview.stats.int.breaks150, true);

  const eqRes = equipArtifact(g, { officerId: zhuge.id, artifactId: sunzi.id });
  assert.equal(eqRes.ok, true);
  assert.equal(effStat(g, zhuge, 'int'), 168, 'Zhuge Liang 148 + Sun Tzu +20 = 168');
  const zhugeFx = getOfficerEffects(g, zhuge);
  assert.equal(zhugeFx.mods.stratHitBonus, 8);
  assert.equal(zhugeFx.mods.stratResist, 12);

  // Transferring same unique book from Zhuge Liang to Zhang Fei moves it atomically (zero duplication)
  const zfBaseInt = getBaseStat(zhangFei, 'int');
  const eqZf = equipArtifact(g, { officerId: zhangFei.id, artifactId: sunzi.id });
  assert.equal(eqZf.ok, true);
  assert.equal(effStat(g, zhuge, 'int'), 148, 'Zhuge Liang loses bonus immediately after transfer');
  assert.equal(effStat(g, zhangFei, 'int'), zfBaseInt + 20);

  // D-cap officer at base 90 wearing +20 artifact breaks personal D90 cap -> 110
  zhangFei.base.int = 90;
  assert.equal(effStat(g, zhangFei, 'int'), 110, 'artifact breaks personal D-qual cap 90 -> 110');

  // Re-equipping an artifact into an occupied slot displaces old artifact cleanly to city vault
  const bingfa24 = byKey(ITEMS_DATA, 'art_bingfa_24');
  g.artifacts[bingfa24.id].holderType = 'city';
  g.artifacts[bingfa24.id].holderId = pingYuan.id;
  g.artifacts[bingfa24.id].discovered = true;
  const swapRes = equipArtifact(g, { officerId: zhangFei.id, artifactId: bingfa24.id, cityId: pingYuan.id });
  assert.equal(swapRes.ok, true);
  assert.equal(swapRes.displacedArtifactId, sunzi.id);
  assert.equal(getCityVault(g, pingYuan.id).some((v) => v.id === sunzi.id), true);

  // Single-slot exclusivity: artifact weapon supersedes stdWeapon (no double-counting)
  const greatSword = byKey(ITEMS_DATA, 'std_great_sword');
  guanYu.stdWeapon = greatSword.id;
  assert.equal(getOfficerItemBonuses(g, guanYu, 'war').stdBonus, 0);
  assert.equal(effStat(g, guanYu, 'war'), 160, 'stdWeapon ignored while artifact weapon occupies weapon slot');

  // Unequipping artifact weapon cleanly reveals underlying stdWeapon and returns artifact to vault
  let changedCalls = 0;
  g.onEquipmentChanged = () => { changedCalls++; };
  const unRes = unequipArtifact(g, { officerId: guanYu.id, slot: 'weapon', cityId: pingYuan.id });
  assert.equal(unRes.ok, true);
  assert.equal(changedCalls, 1);
  assert.equal(effStat(g, guanYu, 'war'), 147, 'after unequipping Green Dragon, stdWeapon +6 applies (141+6=147)');
  assert.equal(getCityVault(g, pingYuan.id).some((v) => v.id === unRes.artifactId), true);

  assertArtifactInvariants(g);
});

test('mid-battle artifact lock: equip, unequip, vault transfer, and overwriting artifact in battle are strictly refused', () => {
  const g = makeLiveGame();
  const luBu = byKey(g.officers, 'lv_bu');
  const luoYang = byKey(g.cities, 'luo_yang');
  const changAn = byKey(g.cities, 'chang_an');
  const vaultItem = getCityVault(g, luoYang.id)[0];
  assert.ok(vaultItem, 'Luoyang starts with at least one vault artifact');

  g.inBattle = true;
  g.activeBattle = { cityId: luoYang.id, participants: [luBu.id] };

  assert.equal(unequipArtifact(g, { officerId: luBu.id, slot: 'weapon', cityId: luoYang.id }).code, 'locked_in_battle');
  assert.equal(equipArtifact(g, { officerId: luBu.id, artifactId: vaultItem.id }).code, 'locked_in_battle');
  assert.equal(transferVaultArtifact(g, { artifactId: vaultItem.id, fromCityId: luoYang.id, toCityId: changAn.id }).code, 'locked_in_battle');

  // Field weapon shop cannot replace a mid-battle officer's named artifact weapon
  const stdSword = byKey(ITEMS_DATA, 'std_great_sword');
  assert.equal(
    buyStandardItem(g, { officerId: luBu.id, itemId: stdSword.id, inFieldShop: true, treasury: { gold: 5000 } }).code,
    'locked_in_battle',
  );

  // Field weapon shop CAN still outfit a battle officer whose weapon slot has no artifact
  const huaXiong = byKey(g.officers, 'hua_xiong');
  g.activeBattle.participants.push(huaXiong.id);
  const fieldBuy = buyStandardItem(g, { officerId: huaXiong.id, itemId: stdSword.id, inFieldShop: true, treasury: { gold: 5000 } });
  assert.equal(fieldBuy.ok, true);
  assert.equal(getOfficerEquippedItems(g, huaXiong).weapon.id, stdSword.id);

  // Outside battle, same-faction vault transfer succeeds
  g.inBattle = false;
  g.activeBattle = null;
  const tr = transferVaultArtifact(g, { artifactId: vaultItem.id, fromCityId: luoYang.id, toCityId: changAn.id });
  assert.equal(tr.ok, true);
  assert.equal(getCityVault(g, changAn.id).some((v) => v.id === vaultItem.id), true);

  assertArtifactInvariants(g);
});

test('full lifecycle transitions preserve global 1-owner invariant across search, siege, battle loot, capture, ronin, natural death, and faction fall', () => {
  const g = makeLiveGame();
  const rng = createRng(2026);
  const luoYang = byKey(g.cities, 'luo_yang');
  const changAn = byKey(g.cities, 'chang_an');
  const chenLiu = byKey(g.cities, 'yan_zhou');
  const pingYuan = byKey(g.cities, 'ping_yuan');
  const caoCao = byKey(g.officers, 'cao_cao');
  const guanYu = byKey(g.officers, 'guan_yu');
  const luBu = byKey(g.officers, 'lv_bu');
  const liuBei = byKey(g.officers, 'liu_bei');
  const sunJian = byKey(g.officers, 'sun_jian');

  // 1. Search discovery: hidden artifact in Luoyang enters Luoyang vault
  const hiddenBefore = getHiddenCityArtifacts(g, luoYang.id);
  assert.ok(hiddenBefore.length > 0, 'Luoyang has hidden artifacts');
  const disc = discoverHiddenArtifact(g, { cityId: luoYang.id, rng });
  assert.equal(disc.ok, true);
  assert.equal(g.artifacts[disc.artifactId].holderType, 'city');
  assert.equal(g.artifacts[disc.artifactId].discovered, true);
  assertArtifactInvariants(g);

  // 2. Siege capture: Cao Cao captures Luoyang -> vault artifacts belong to Cao Cao's Luoyang
  const vaultCountBefore = getCityVault(g, luoYang.id).length;
  const siege = seizeCityVault(g, { cityId: luoYang.id, newFactionId: caoCao.faction });
  assert.equal(siege.ok, true);
  assert.equal(siege.seized.length, vaultCountBefore);
  assert.equal(luoYang.faction, caoCao.faction);
  assertArtifactInvariants(g);

  // 3. Duel kill / battle death loot: Lu Bu slain by Guan Yu -> Sky Piercer & Red Hare looted
  luBu.hp = 0;
  const loot = lootBattleArtifacts(g, { loserId: luBu.id, winnerId: guanYu.id, fallbackCityId: pingYuan.id, autoEquipEmptySlot: true });
  assert.equal(loot.ok, true);
  assert.equal(loot.looted.length, 2);
  // Guan Yu already holds Green Dragon (weapon), so Sky Piercer goes to Pingyuan vault while empty mount slot equips Red Hare!
  const sky = byKey(ITEMS_DATA, 'art_sky_piercer');
  const hare = byKey(ITEMS_DATA, 'art_red_hare');
  assert.equal(g.artifacts[sky.id].holderType, 'city');
  assert.equal(g.artifacts[sky.id].holderId, pingYuan.id);
  assert.equal(g.artifacts[hare.id].holderType, 'officer');
  assert.equal(g.artifacts[hare.id].holderId, guanYu.id);
  assert.equal(effStat(g, guanYu, 'war'), 141 + 19 + 6, 'Guan Yu now wields Green Dragon + Red Hare = 166 war');
  assertArtifactInvariants(g);

  // 4. Capture recruit: captured officer retains equipped artifacts under new faction
  const capRecruit = handleOfficerCapture(g, {
    officerId: guanYu.id,
    decision: 'recruit',
    captorCityId: chenLiu.id,
    newFactionId: caoCao.faction,
  });
  assert.equal(capRecruit.ok, true);
  assert.equal(capRecruit.retained.length, 2);
  assert.equal(guanYu.faction, caoCao.faction);
  assertArtifactInvariants(g);

  // 5. Capture execute: executed officer's artifacts move into captor city vault
  const capExec = handleOfficerCapture(g, {
    officerId: sunJian.id,
    decision: 'execute',
    captorCityId: chenLiu.id,
  });
  assert.equal(capExec.ok, true);
  assert.ok(capExec.seized.length >= 1);
  for (const s of capExec.seized) {
    assert.equal(g.artifacts[s.id].holderType, 'city');
    assert.equal(g.artifacts[s.id].holderId, chenLiu.id);
  }
  assertArtifactInvariants(g);

  // 6. Ronin: officer goes ronin carrying equipped artifacts
  const ronin = handleOfficerRonin(g, { officerId: liuBei.id, cityId: pingYuan.id });
  assert.equal(ronin.ok, true);
  assert.equal(liuBei.faction, NONE);
  assert.ok(ronin.carried.length >= 1, 'Liu Bei carries his Double Swords into ronin');
  assertArtifactInvariants(g);

  // 7. Natural death: officer's artifacts return cleanly to city vault
  const natDeath = handleOfficerNaturalDeath(g, { officerId: guanYu.id, cityId: chenLiu.id });
  assert.equal(natDeath.ok, true);
  assert.equal(natDeath.returned.length, 2);
  assert.equal(guanYu.hp, 0);
  assert.equal(g.artifacts[hare.id].holderType, 'city');
  assert.equal(g.artifacts[hare.id].holderId, chenLiu.id);
  assertArtifactInvariants(g);

  // 8. Faction fall: Dong Zhuo's remaining cities & officers transition with zero lost/duplicated artifacts
  const dongFacId = 0;
  const fall = handleFactionFall(g, {
    factionId: dongFacId,
    conquerorCityId: chenLiu.id,
    cityNewOwners: { [changAn.id]: caoCao.faction },
  });
  assert.equal(fall.ok, true);
  assert.equal(changAn.faction, caoCao.faction);
  assertArtifactInvariants(g);

  // 9. JSON round-trip + rebind provider preserves exact state & effStat behavior
  const raw = JSON.stringify({
    cities: g.cities,
    factions: g.factions,
    officers: g.officers,
    artifacts: g.artifacts,
    itemCatalog: g.itemCatalog,
    items: g.items,
  });
  const restored = bindItemBonusProvider(JSON.parse(raw));
  assertArtifactInvariants(restored);
  assert.equal(effStat(restored, byKey(restored.officers, 'cao_cao'), 'war'), effStat(g, caoCao, 'war'));
});

test('city & faction aura aggregation + invariant detector catches corruption (duplication / stale pointer / dead holder)', () => {
  const g = makeLiveGame();
  const chenLiu = byKey(g.cities, 'yan_zhou');
  const caoCao = byKey(g.officers, 'cao_cao');

  // Give Imperial Seal (imperial_aura: factionLoyaltyCapBonus +8, diplo +12) and Qingnang Book (med_aura: +50%) to Cao Cao
  const seal = byKey(ITEMS_DATA, 'art_imperial_seal');
  const medBook = byKey(ITEMS_DATA, 'art_qingnang_shu');
  for (const it of [seal, medBook]) {
    g.artifacts[it.id].holderType = 'city';
    g.artifacts[it.id].holderId = chenLiu.id;
    g.artifacts[it.id].discovered = true;
    assert.equal(equipArtifact(g, { officerId: caoCao.id, artifactId: it.id }).ok, true);
  }

  const cityAura = getCityAuraEffects(g, chenLiu.id);
  assert.equal(cityAura.cityRecoveryPct, 50);
  const facAura = getFactionAuraEffects(g, caoCao.faction);
  assert.equal(facAura.factionLoyaltyCapBonus, 8);
  assert.equal(facAura.diploHitBonus, 12);
  assertArtifactInvariants(g);

  // Negative invariant tests
  const badDup = structuredClone({ ...g, getItemBonuses: undefined });
  badDup.officers[0].artifacts.relic = seal.id; // stale duplicate pointer
  assert.equal(validateArtifactInvariants(badDup).ok, false);

  const badDead = structuredClone({ ...g, getItemBonuses: undefined });
  byKey(badDead.officers, 'cao_cao').hp = 0; // dead officer still holding artifacts
  assert.equal(validateArtifactInvariants(badDead).ok, false);

  const badMissing = structuredClone({ ...g, getItemBonuses: undefined });
  delete badMissing.artifacts[seal.id]; // lost artifact
  assert.equal(validateArtifactInvariants(badMissing).ok, false);
});

test('adversarial security, effect scoping, atomicity, preview tempMod, and Map collection regressions', () => {
  const g = makeLiveGame();
  const luoYang = byKey(g.cities, 'luo_yang');
  const yanZhou = byKey(g.cities, 'yan_zhou');
  const pingYuan = byKey(g.cities, 'ping_yuan');
  const luBu = byKey(g.officers, 'lv_bu');
  const caoCao = byKey(g.officers, 'cao_cao');
  const guanYu = byKey(g.officers, 'guan_yu');

  // 1. resolveItemDef works by id, key, and object
  const sky = resolveItemDef(g, 'art_sky_piercer');
  assert.equal(resolveItemDef(g, sky.id).key, 'art_sky_piercer');

  // 2. unequipArtifact blocks cross-faction theft, ronin theft, dead officer, and besieged city
  assert.equal(unequipArtifact(g, { officerId: luBu.id, slot: 'weapon', cityId: yanZhou.id }).code, 'wrong_faction');
  const liuBei = byKey(g.officers, 'liu_bei');
  handleOfficerRonin(g, { officerId: liuBei.id, cityId: pingYuan.id });
  assert.equal(unequipArtifact(g, { officerId: liuBei.id, slot: 'weapon', cityId: pingYuan.id }).code, 'officer_unaffiliated');

  // 3. equipArtifact blocks dumping displaced artifact into enemy or besieged vault & stays ledger-driven even if cache cleared
  const dragonFang = byKey(ITEMS_DATA, 'art_dragon_fang'); // starts hidden in Luoyang, not on another officer
  assert.equal(discoverHiddenArtifact(g, { cityId: luoYang.id, artifactId: dragonFang.id }).ok, true);
  assert.equal(equipArtifact(g, { officerId: luBu.id, artifactId: dragonFang.id, cityId: yanZhou.id }).code, 'wrong_faction');
  luBu.artifacts.weapon = null; // intentionally desync cache to ensure ledger prevents duplicate weapon slot
  const swapOk = equipArtifact(g, { officerId: luBu.id, artifactId: dragonFang.id, cityId: luoYang.id });
  assert.equal(swapOk.ok, true);
  assert.equal(swapOk.displacedArtifactId, sky.id, 'ledger displaced Sky Piercer despite stale null cache');
  assertArtifactInvariants(g);

  // 4. transferVaultArtifact catches siege even when city passed as string key, and blocks global inBattle without activeBattle
  g.inBattle = true;
  g.activeBattle = { cityId: luoYang.id, participants: [luBu.id] };
  assert.equal(transferVaultArtifact(g, { artifactId: sky.id, fromCityId: 'luo_yang', toCityId: 'chang_an' }).code, 'locked_in_battle');
  g.activeBattle = null;
  assert.equal(transferVaultArtifact(g, { artifactId: sky.id, fromCityId: 'luo_yang', toCityId: 'chang_an' }).code, 'locked_in_battle');
  g.inBattle = false;

  // 5. buyStandardItem replacing worn artifact fires onEquipmentChanged ONCE atomically
  let equipEvents = 0;
  g.onEquipmentChanged = () => { equipEvents++; };
  const stdSword = byKey(ITEMS_DATA, 'std_great_sword');
  yanZhou.gold = 3000;
  const bSwap = buyStandardItem(g, { cityId: yanZhou.id, officerId: caoCao.id, itemId: stdSword.id });
  assert.equal(bSwap.ok, true);
  assert.equal(equipEvents, 1, 'replacing artifact with standard gear fires onEquipmentChanged once');
  assert.ok(bSwap.unequippedArtifactId != null);
  assertArtifactInvariants(g);

  // 6. handleOfficerCapture execute failure is atomic (does NOT set hp=0 when vaultCity missing)
  const lonely = createOfficerState({ id: 998, key: 'lonely_gen' });
  lonely.faction = 0;
  lonely.city = NONE;
  g.officers.push(lonely);
  const tempArt = byKey(ITEMS_DATA, 'art_heshi_bi');
  g.artifacts[tempArt.id].holderType = 'officer';
  g.artifacts[tempArt.id].holderId = lonely.id;
  g.artifacts[tempArt.id].discovered = true;
  lonely.artifacts[tempArt.slot] = tempArt.id;
  const failExec = handleOfficerCapture(g, { officerId: lonely.id, decision: 'execute', captorCityId: null });
  assert.equal(failExec.code, 'missing_vault_city');
  assert.equal(lonely.hp, 100, 'failed execute must not mutate hp=0');
  assertArtifactInvariants(g);
  // Invalid capture decision rejected
  assert.equal(handleOfficerCapture(g, { officerId: lonely.id, decision: 'bogus' }).code, 'invalid_decision');

  // 7. Effect scoping: winter-only + all-season illness resist, scoped diplo/dev bonuses, no faction leak
  const blackCloak = byKey(ITEMS_DATA, 'art_black_cloak'); // winterOnly 50%
  const sevenLamp = byKey(ITEMS_DATA, 'art_seven_star_lamp'); // all-season 60%
  const guiguzi = byKey(ITEMS_DATA, 'art_guiguzi'); // diplo_sow +10
  const imperialSeal = byKey(ITEMS_DATA, 'art_imperial_seal'); // imperial_aura: faction diplo +12, loy +8
  const guanzi = byKey(ITEMS_DATA, 'art_guanzi'); // com_agr +10%
  const bronzeChime = byKey(ITEMS_DATA, 'art_bronze_chime'); // order +8%

  for (const it of [blackCloak, sevenLamp, guiguzi, imperialSeal, guanzi, bronzeChime]) {
    g.artifacts[it.id].holderType = 'city';
    g.artifacts[it.id].holderId = yanZhou.id;
    g.artifacts[it.id].discovered = true;
  }
  assert.equal(equipArtifact(g, { officerId: caoCao.id, artifactId: blackCloak.id }).ok, true);
  assert.equal(equipArtifact(g, { officerId: caoCao.id, artifactId: sevenLamp.id }).ok, true);
  assert.equal(getOfficerIllnessReducePct(g, caoCao, { month: 5 }), 60, 'summer uses all-season 60% only');
  assert.equal(getOfficerIllnessReducePct(g, caoCao, { month: 11 }), 90, 'winter stacks all-season 60% + winter 50% clamped 90%');

  assert.equal(equipArtifact(g, { officerId: caoCao.id, artifactId: guiguzi.id }).ok, true);
  assert.equal(equipArtifact(g, { officerId: caoCao.id, artifactId: imperialSeal.id }).ok, true);
  const ccFx = getOfficerEffects(g, caoCao).mods;
  assert.equal(ccFx.diploBonusByScope.diplo_sow, 10);
  assert.equal(ccFx.diploBonusByScope.all_diplo, 12);
  const facAura = getFactionAuraEffects(g, caoCao.faction);
  assert.equal(facAura.diploHitBonus, 12, 'personal diplo_sow book does not leak into faction diplo aura');
  assert.deepEqual(facAura.sources[0].effects, ['art_imperial_seal'], 'sources lists only aura-contributing item');

  assert.equal(equipArtifact(g, { officerId: caoCao.id, artifactId: guanzi.id }).ok, true);
  assert.equal(equipArtifact(g, { officerId: caoCao.id, artifactId: bronzeChime.id }).ok, true);
  const devScopes = getOfficerEffects(g, caoCao).mods.devOutputByScope;
  assert.equal(devScopes.com_agr, 10);
  assert.equal(devScopes.order, 8);

  // 8. previewEquipDiff honors tempMods and unequip preview
  const prevNeg = previewEquipDiff(g, guanYu, null, { slot: 'weapon', tempMods: { war: -20 } });
  assert.equal(prevNeg.stats.war.before, effStat(g, guanYu, 'war', -20));
  assert.equal(prevNeg.stats.war.after, effStat({ ...g, getItemBonuses: () => ({ stdBonus: 0, artifactBonus: 0 }) }, guanYu, 'war', -20));

  // 9. Map-backed collections work seamlessly in initArtifactState & validateArtifactInvariants
  const mapGame = {
    cities: new Map(CITIES_DATA.map((c) => [c.id, { ...c, faction: c.init.faction, gold: c.init.gold }])),
    officers: new Map(OFFICERS_DATA.map((tpl) => {
      const o = createOfficerState(tpl);
      o.faction = tpl.initFaction;
      o.city = tpl.initCity;
      return [o.id, o];
    })),
    factions: new Map(FACTIONS_DATA.map((f) => [f.id, { ...f }])),
  };
  initArtifactState(mapGame, ITEMS_DATA);
  assertArtifactInvariants(mapGame);
});

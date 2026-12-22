// Dual-track equipment & 90 unique named-artifact engine for the 150-scale reboot ruleset.
// - Track 1 (standard): repeatable shop weapons/armors, stat bonuses capped at 150.
// - Track 2 (artifact): globally unique, unsellable across 5 slots (weapon/armor/mount/book/relic),
//   breaking both personal qualification caps and the 150 base ceiling.
// - Global ownership ledger g.artifacts[id] is the single source of truth enforcing strict 1-owner
//   invariants across every transition (equip, unequip, vault transfer, search discovery, siege
//   capture, battle death/duel loot, capture recruit/execute, ronin, natural death, faction fall).
// - Mid-battle artifact swapping is strictly forbidden.
// Pure core module: imports only from src/core/reboot/{ruleset,officer}.js; no DOM, no three, no Node APIs.

import { NONE, BASE_STAT_MAX, effectiveStat } from './ruleset.js';
import {
  STAT_KEYS,
  ARTIFACT_SLOTS,
  qualCapOf,
  getBaseStat,
  effStat,
} from './officer.js';

export const ITEM_SLOTS = ARTIFACT_SLOTS;
export const STANDARD_SLOTS = Object.freeze(['weapon', 'armor']);
export const HOLDER_TYPES = Object.freeze(['officer', 'city', 'hidden']);
export const REMOVED_ITEM_ACTIONS = Object.freeze(['sellTreasure']);

const SLOT_SET = new Set(ITEM_SLOTS);
const STANDARD_SLOT_SET = new Set(STANDARD_SLOTS);
const HOLDER_TYPE_SET = new Set(HOLDER_TYPES);
const CAPTURE_DECISIONS = new Set(['recruit', 'release', 'execute']);

const finiteOr = (v, fallback = 0) => {
  if (v == null || v === '') return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
};

function toValues(col) {
  if (!col) return [];
  if (Array.isArray(col)) return col;
  if (col instanceof Map) return [...col.values()];
  if (typeof col === 'object') return Object.values(col);
  return [];
}

function findOfficer(g, idOrObj) {
  if (idOrObj == null) return null;
  if (typeof idOrObj === 'object') return idOrObj;
  const list = g?.officers;
  if (!list) return null;
  if (list instanceof Map) {
    if (list.has(idOrObj)) return list.get(idOrObj);
    for (const o of list.values()) if (o && (o.id === idOrObj || o.key === idOrObj)) return o;
    return null;
  }
  if (Array.isArray(list)) {
    if (typeof idOrObj === 'number' && list[idOrObj]?.id === idOrObj) return list[idOrObj];
    return list.find((o) => o && (o.id === idOrObj || o.key === idOrObj)) ?? null;
  }
  return list[idOrObj] ?? toValues(list).find((o) => o && (o.id === idOrObj || o.key === idOrObj)) ?? null;
}

function findCity(g, idOrObj) {
  if (idOrObj == null) return null;
  if (typeof idOrObj === 'object') return idOrObj;
  const list = g?.cities;
  if (!list) return null;
  if (list instanceof Map) {
    if (list.has(idOrObj)) return list.get(idOrObj);
    for (const c of list.values()) if (c && (c.id === idOrObj || c.key === idOrObj)) return c;
    return null;
  }
  if (Array.isArray(list)) {
    if (typeof idOrObj === 'number' && list[idOrObj]?.id === idOrObj) return list[idOrObj];
    return list.find((c) => c && (c.id === idOrObj || c.key === idOrObj)) ?? null;
  }
  return list[idOrObj] ?? toValues(list).find((c) => c && (c.id === idOrObj || c.key === idOrObj)) ?? null;
}

function getCatalogList(g) {
  return toValues(g?.itemCatalog ?? g?.items);
}

export function resolveItemDef(g, ref) {
  if (ref == null) return null;
  if (typeof ref === 'object') return ref;
  const list = getCatalogList(g);
  if (typeof ref === 'number' && list[ref]?.id === ref) return list[ref];
  return list.find((it) => it && (it.id === ref || it.key === ref)) ?? null;
}

function cityFactionOf(city) {
  if (!city) return NONE;
  if (Number.isInteger(city.faction)) return city.faction;
  if (Number.isInteger(city.init?.faction)) return city.init.faction;
  return NONE;
}

function officerFactionOf(officer) {
  if (!officer) return NONE;
  if ('faction' in officer) return Number.isInteger(officer.faction) ? officer.faction : NONE;
  if (Number.isInteger(officer.initFaction)) return officer.initFaction;
  return NONE;
}

// Returns canonical city ID or null when unassigned / NONE (-1), never leaking -1 into ?? fallback chains.
function officerCityOf(officer) {
  if (!officer) return null;
  if ('city' in officer) {
    return Number.isInteger(officer.city) && officer.city !== NONE ? officer.city : null;
  }
  if (Number.isInteger(officer.initCity) && officer.initCity !== NONE) return officer.initCity;
  return null;
}

function ensureOfficerSlots(officer) {
  if (!officer.artifacts || typeof officer.artifacts !== 'object' || Array.isArray(officer.artifacts)) {
    officer.artifacts = { weapon: null, armor: null, mount: null, book: null, relic: null };
  } else {
    for (const slot of ITEM_SLOTS) {
      if (!(slot in officer.artifacts)) officer.artifacts[slot] = null;
    }
  }
  if (!('stdWeapon' in officer)) officer.stdWeapon = null;
  if (!('stdArmor' in officer)) officer.stdArmor = null;
}

function isAliveOfficer(officer) {
  return Boolean(officer) && finiteOr(officer.hp, 100) > 0;
}

export function isOfficerInBattle(g, officerId) {
  if (!g) return false;
  if (g.inBattle === true) {
    const parts = g.activeBattle?.participants;
    if (!Array.isArray(parts)) return true;
    return officerId == null ? true : parts.includes(officerId);
  }
  if (Array.isArray(g.activeBattle?.participants) && officerId != null) {
    return g.activeBattle.participants.includes(officerId);
  }
  return false;
}

function isCityUnderSiege(g, cityRef) {
  if (!g || cityRef == null) return false;
  if (g.inBattle !== true) return false;
  if (g.activeBattle?.cityId == null) return true; // global battle flag without scoped city locks all cities
  const c = findCity(g, cityRef);
  const cid = c ? c.id : cityRef;
  return g.activeBattle.cityId === cid;
}

function findOfficerSlotRecord(g, officerId, slot, excludeArtifactId = null) {
  if (!g?.artifacts || officerId == null) return null;
  for (const rec of Object.values(g.artifacts)) {
    if (
      rec
      && rec.holderType === 'officer'
      && rec.holderId === officerId
      && rec.slot === slot
      && rec.id !== excludeArtifactId
    ) {
      return rec;
    }
  }
  return null;
}

function findFallbackCity(g, ...candidates) {
  for (const cand of candidates) {
    if (cand == null || cand === NONE) continue;
    const c = findCity(g, cand);
    if (c) return c;
  }
  return toValues(g?.cities).find((c) => Boolean(c)) ?? null;
}

// ---------- Initialization & officer.js hook binding ----------

export function bindItemBonusProvider(g) {
  if (!g || typeof g !== 'object') return g;
  g.getItemBonuses = (officer, stat) => getOfficerItemBonuses(g, officer, stat);
  Object.defineProperty(g, 'getLoyaltyCapItemBonuses', {
    value: (officer) => getOfficerLoyaltyCapBonuses(g, officer),
    writable: true,
    configurable: true,
    enumerable: false,
  });
  Object.defineProperty(g, 'getTroopCapAuraBonus', {
    value: (officer) => getOfficerTroopCapAuraBonus(g, officer),
    writable: true,
    configurable: true,
    enumerable: false,
  });
  return g;
}

export function initArtifactState(g, itemsCatalog = null) {
  if (!g || typeof g !== 'object') throw new TypeError('initArtifactState requires game state object g');
  const catalog = Array.isArray(itemsCatalog) ? itemsCatalog : getCatalogList(g);
  g.itemCatalog = catalog;
  g.items = catalog;

  const officers = toValues(g.officers);
  for (const o of officers) {
    if (!o) continue;
    ensureOfficerSlots(o);
    for (const slot of ITEM_SLOTS) o.artifacts[slot] = null;
  }

  const artifacts = {};
  const occupiedSlots = new Set();

  for (const item of catalog) {
    if (!item || item.system !== 'artifact') continue;
    let holderType = 'hidden';
    let holderId = null;
    let discovered = false;

    if (item.ownerType === 'officer') {
      const off = findOfficer(g, item.ownerTarget);
      const sk = off ? `${off.id}:${item.slot}` : null;
      if (off && isAliveOfficer(off) && !occupiedSlots.has(sk)) {
        holderType = 'officer';
        holderId = off.id;
        discovered = true;
        occupiedSlots.add(sk);
        ensureOfficerSlots(off);
        off.artifacts[item.slot] = item.id;
      } else {
        // Edge-data fallback: missing/dead/duplicate-slot owner falls back safely into a valid city vault or hidden city.
        const fbCity = findFallbackCity(g, off ? officerCityOf(off) : null);
        if (fbCity) {
          holderType = 'city';
          holderId = fbCity.id;
          discovered = true;
        }
      }
    } else if (item.ownerType === 'vault' || item.ownerType === 'city') {
      const c = findFallbackCity(g, item.ownerTarget);
      holderType = 'city';
      holderId = c ? c.id : item.ownerTarget;
      discovered = true;
    } else {
      const c = findFallbackCity(g, item.ownerTarget);
      holderType = 'hidden';
      holderId = c ? c.id : item.ownerTarget;
      discovered = false;
    }

    artifacts[item.id] = {
      id: item.id,
      key: item.key,
      slot: item.slot,
      holderType,
      holderId,
      discovered,
    };
  }

  g.artifacts = artifacts;
  bindItemBonusProvider(g);
  return g;
}

// ---------- Equipped queries, bonus aggregation & effect resolution ----------

export function getOfficerEquippedItems(g, officerIdOrObj) {
  const officer = findOfficer(g, officerIdOrObj);
  const out = { weapon: null, armor: null, mount: null, book: null, relic: null };
  if (!officer) return out;

  // Read artifacts from the global ledger first (single-slot precedence over standard weapon/armor).
  if (g?.artifacts && typeof g.artifacts === 'object' && officer.id != null) {
    for (const rec of Object.values(g.artifacts)) {
      if (rec && rec.holderType === 'officer' && rec.holderId === officer.id) {
        const def = resolveItemDef(g, rec.id);
        if (def && SLOT_SET.has(def.slot)) out[def.slot] = def;
      }
    }
  } else if (officer.artifacts && typeof officer.artifacts === 'object') {
    for (const slot of ITEM_SLOTS) {
      const def = resolveItemDef(g, officer.artifacts[slot]);
      if (def) out[slot] = def;
    }
  }

  // Standard weapon/armor fill empty weapon/armor slots only.
  if (!out.weapon && officer.stdWeapon != null) {
    const def = resolveItemDef(g, officer.stdWeapon);
    if (def && def.system === 'standard' && def.slot === 'weapon') out.weapon = def;
  }
  if (!out.armor && officer.stdArmor != null) {
    const def = resolveItemDef(g, officer.stdArmor);
    if (def && def.system === 'standard' && def.slot === 'armor') out.armor = def;
  }

  return out;
}

export function getOfficerItemBonuses(g, officerIdOrObj, stat) {
  if (!STAT_KEYS.includes(stat)) return { stdBonus: 0, artifactBonus: 0, total: 0, breakdown: [] };
  const equipped = getOfficerEquippedItems(g, officerIdOrObj);
  let stdBonus = 0;
  let artifactBonus = 0;
  const breakdown = [];

  for (const slot of ITEM_SLOTS) {
    const item = equipped[slot];
    if (!item) continue;
    const val = Math.round(finiteOr(item.stats?.[stat], 0));
    if (val === 0) continue;
    if (item.system === 'standard') stdBonus += val;
    else artifactBonus += val;
    breakdown.push({ slot, itemId: item.id, key: item.key, system: item.system, bonus: val });
  }

  return {
    stdBonus,
    artifactBonus,
    total: stdBonus + artifactBonus,
    breakdown,
  };
}

export function getOfficerEffects(g, officerIdOrObj) {
  const equipped = getOfficerEquippedItems(g, officerIdOrObj);
  const effects = [];
  const mods = {
    dmgReducePct: 0,
    physDmgReducePct: 0,
    fireDmgTakenPct: 0,
    duelAtkPct: 0,
    duelBlockPct: 0,
    duelCritPct: 0,
    duelInitiative: 0,
    breakFormationPct: 0,
    ignoreArmorPct: 0,
    cavalryDmgPct: 0,
    archerDmgPct: 0,
    bondAssistPct: 0,
    enemyMoraleDelta: 0,
    startMoraleBonus: 0,
    armyAtkPct: 0,
    armyMoraleRecovery: 0,
    troopCapAura: false,
    shockPct: 0,
    moveCostDelta: 0,
    retreatBonusPct: 0,
    guaranteedRetreat: false,
    stratHitBonus: 0,
    stratResist: 0,
    cooldownDelta: 0,
    elementDmgPct: 0,
    elementDmgByScope: {},
    unlocksQimen: false,
    moraleSteady: false,
    chaAura: false,
    woundRateReducePct: 0,
    preventSevereWound: false,
    // Separate year-round vs winter-only illness reduction so combining items never leaks winter-only into summer.
    illnessAllSeasonReducePct: 0,
    illnessWinterExtraReducePct: 0,
    illnessRateReducePct: 0,
    illnessWinterReducePct: 0,
    illnessWinterOnly: false,
    critBonusPct: 0,
    // Scoped diplomacy & domestic bonuses kept per scope without clobbering.
    diploHitBonus: 0,
    diploBonusByScope: {},
    factionDiploHitBonus: 0,
    selfLoyaltyCapBonus: 0,
    cityLoyaltyCapBonus: 0,
    factionLoyaltyCapBonus: 0,
    cityRecoveryPct: 0,
    cityDevPct: 0,
    devOutputPct: 0,
    devOutputByScope: {},
    siegeDefPct: 0,
  };

  for (const slot of ITEM_SLOTS) {
    const item = equipped[slot];
    if (!item || !item.effect || item.effect === 'none') continue;
    const p = item.effectParams ?? {};
    effects.push({ itemId: item.id, key: item.key, slot, effect: item.effect, params: { ...p } });

    if (p.dmgReducePct) mods.dmgReducePct += p.dmgReducePct;
    if (p.physDmgReducePct) mods.physDmgReducePct += p.physDmgReducePct;
    if (p.fireDmgTakenPct) mods.fireDmgTakenPct += p.fireDmgTakenPct;
    if (p.duelAtkPct) mods.duelAtkPct += p.duelAtkPct;
    if (p.duelBlockPct) mods.duelBlockPct += p.duelBlockPct;
    if (p.duelCritPct) mods.duelCritPct += p.duelCritPct;
    if (p.duelInitiative) mods.duelInitiative += p.duelInitiative;
    if (p.breakFormationPct) mods.breakFormationPct += p.breakFormationPct;
    if (p.ignoreArmorPct) mods.ignoreArmorPct = Math.max(mods.ignoreArmorPct, p.ignoreArmorPct);
    if (p.cavalryDmgPct) mods.cavalryDmgPct += p.cavalryDmgPct;
    if (p.archerDmgPct) mods.archerDmgPct += p.archerDmgPct;
    if (p.bondAssistPct) mods.bondAssistPct += p.bondAssistPct;
    if (p.enemyMoraleDelta) mods.enemyMoraleDelta += p.enemyMoraleDelta;
    if (p.startMoraleBonus) mods.startMoraleBonus += p.startMoraleBonus;
    if (p.armyAtkPct) mods.armyAtkPct += p.armyAtkPct;
    if (p.armyMoraleRecovery) mods.armyMoraleRecovery += p.armyMoraleRecovery;
    if (p.troopCapAura) mods.troopCapAura = true;
    if (p.shockPct) mods.shockPct += p.shockPct;
    if (p.moveCostDelta) mods.moveCostDelta += p.moveCostDelta;
    if (p.retreatBonusPct) mods.retreatBonusPct += p.retreatBonusPct;
    if (p.guaranteedRetreat) mods.guaranteedRetreat = true;
    if (p.stratHitBonus) mods.stratHitBonus += p.stratHitBonus;
    if (p.stratResist) mods.stratResist += p.stratResist;
    if (p.cooldownDelta) mods.cooldownDelta += p.cooldownDelta;
    if (p.elementDmgPct) {
      const sc = p.scope ?? 'all';
      mods.elementDmgByScope[sc] = (mods.elementDmgByScope[sc] || 0) + p.elementDmgPct;
      mods.elementDmgPct = Math.max(mods.elementDmgPct, mods.elementDmgByScope[sc]);
    }
    if (p.unlocks === 'qimen') mods.unlocksQimen = true;
    if (p.moraleSteady) mods.moraleSteady = true;
    if (p.chaAura) mods.chaAura = true;
    if (p.woundRateReducePct) mods.woundRateReducePct = Math.min(90, mods.woundRateReducePct + p.woundRateReducePct);
    if (p.preventSevereWound) mods.preventSevereWound = true;
    if (p.illnessRateReducePct) {
      if (p.winterOnly) {
        mods.illnessWinterExtraReducePct = Math.min(90, mods.illnessWinterExtraReducePct + p.illnessRateReducePct);
      } else {
        mods.illnessAllSeasonReducePct = Math.min(90, mods.illnessAllSeasonReducePct + p.illnessRateReducePct);
      }
    }
    if (p.critBonusPct) mods.critBonusPct += p.critBonusPct;
    if (p.diploHitBonus) {
      if (item.effect === 'imperial_aura') {
        mods.factionDiploHitBonus = Math.max(mods.factionDiploHitBonus, p.diploHitBonus);
      }
      const sc = p.scope ?? 'all_diplo';
      mods.diploBonusByScope[sc] = (mods.diploBonusByScope[sc] || 0) + p.diploHitBonus;
    }
    if (p.loyaltyCapBonus) mods.selfLoyaltyCapBonus += p.loyaltyCapBonus;
    if (p.selfLoyaltyCapBonus) mods.selfLoyaltyCapBonus += p.selfLoyaltyCapBonus;
    // City/faction auras use Math.max consistently across slots and across officers.
    if (p.cityLoyaltyCapBonus) mods.cityLoyaltyCapBonus = Math.max(mods.cityLoyaltyCapBonus, p.cityLoyaltyCapBonus);
    if (p.factionLoyaltyCapBonus) mods.factionLoyaltyCapBonus = Math.max(mods.factionLoyaltyCapBonus, p.factionLoyaltyCapBonus);
    if (p.cityRecoveryPct) mods.cityRecoveryPct = Math.max(mods.cityRecoveryPct, p.cityRecoveryPct);
    if (p.cityDevPct) mods.cityDevPct = Math.max(mods.cityDevPct, p.cityDevPct);
    if (p.devOutputPct) {
      const sc = p.scope ?? 'all_domestic';
      mods.devOutputByScope[sc] = (mods.devOutputByScope[sc] || 0) + p.devOutputPct;
    }
    if (p.siegeDefPct) mods.siegeDefPct = Math.max(mods.siegeDefPct, p.siegeDefPct);
  }

  mods.illnessRateReducePct = mods.illnessAllSeasonReducePct;
  mods.illnessWinterReducePct = Math.min(90, mods.illnessAllSeasonReducePct + mods.illnessWinterExtraReducePct);
  mods.illnessWinterOnly = mods.illnessAllSeasonReducePct === 0 && mods.illnessWinterExtraReducePct > 0;
  mods.diploHitBonus = Object.values(mods.diploBonusByScope).reduce((m, v) => Math.max(m, v), 0);
  mods.devOutputPct = Object.values(mods.devOutputByScope).reduce((m, v) => Math.max(m, v), 0);

  return { effects, mods };
}

export function getOfficerIllnessReducePct(g, officerIdOrObj, { month = 0 } = {}) {
  const { mods } = getOfficerEffects(g, officerIdOrObj);
  const m = ((Math.floor(finiteOr(month, 0)) % 12) + 12) % 12;
  const isWinter = m === 10 || m === 11 || m === 0;
  return isWinter ? mods.illnessWinterReducePct : mods.illnessAllSeasonReducePct;
}

const CITY_AURA_PARAMS = ['cityRecoveryPct', 'cityDevPct', 'cityLoyaltyCapBonus', 'siegeDefPct'];

export function getCityAuraEffects(g, cityRef) {
  const city = findCity(g, cityRef);
  const out = { cityRecoveryPct: 0, cityDevPct: 0, cityLoyaltyCapBonus: 0, siegeDefPct: 0, sources: [] };
  if (!city) return out;
  const facId = cityFactionOf(city);
  if (facId === NONE) return out;

  for (const o of toValues(g?.officers)) {
    if (!isAliveOfficer(o)) continue;
    if (officerCityOf(o) !== city.id || officerFactionOf(o) !== facId) continue;
    const { mods, effects } = getOfficerEffects(g, o);
    const contributing = effects.filter((e) => CITY_AURA_PARAMS.some((k) => Boolean(e.params?.[k])));
    if (!contributing.length) continue;
    out.cityRecoveryPct = Math.max(out.cityRecoveryPct, mods.cityRecoveryPct);
    out.cityDevPct = Math.max(out.cityDevPct, mods.cityDevPct);
    out.cityLoyaltyCapBonus = Math.max(out.cityLoyaltyCapBonus, mods.cityLoyaltyCapBonus);
    out.siegeDefPct = Math.max(out.siegeDefPct, mods.siegeDefPct);
    out.sources.push({ officerId: o.id, effects: contributing.map((e) => e.key) });
  }
  return out;
}

export function getFactionAuraEffects(g, factionId) {
  const out = { factionLoyaltyCapBonus: 0, diploHitBonus: 0, sources: [] };
  if (factionId == null || factionId === NONE) return out;
  for (const o of toValues(g?.officers)) {
    if (!isAliveOfficer(o) || officerFactionOf(o) !== factionId) continue;
    const { mods, effects } = getOfficerEffects(g, o);
    const contributing = effects.filter((e) => e.effect === 'imperial_aura' || Boolean(e.params?.factionLoyaltyCapBonus));
    if (!contributing.length) continue;
    out.factionLoyaltyCapBonus = Math.max(out.factionLoyaltyCapBonus, mods.factionLoyaltyCapBonus);
    out.diploHitBonus = Math.max(out.diploHitBonus, mods.factionDiploHitBonus);
    out.sources.push({ officerId: o.id, effects: contributing.map((e) => e.key) });
  }
  return out;
}

export function getOfficerLoyaltyCapBonuses(g, officerIdOrObj) {
  const officer = findOfficer(g, officerIdOrObj);
  if (!officer || !isAliveOfficer(officer)) {
    return { selfBonus: 0, cityBonus: 0, factionBonus: 0, total: 0 };
  }
  const selfBonus = Math.max(0, Math.round(finiteOr(getOfficerEffects(g, officer).mods.selfLoyaltyCapBonus, 0)));
  const cid = officerCityOf(officer);
  const fid = officerFactionOf(officer);
  const city = cid != null ? findCity(g, cid) : null;
  const cityBonus = (city && fid !== NONE && cityFactionOf(city) === fid)
    ? Math.max(0, Math.round(finiteOr(getCityAuraEffects(g, city).cityLoyaltyCapBonus, 0)))
    : 0;
  const factionBonus = fid !== NONE
    ? Math.max(0, Math.round(finiteOr(getFactionAuraEffects(g, fid).factionLoyaltyCapBonus, 0)))
    : 0;
  return {
    selfBonus,
    cityBonus,
    factionBonus,
    total: selfBonus + cityBonus + factionBonus,
  };
}

export function getOfficerTroopCapAuraBonus(g, officerIdOrObj) {
  const officer = findOfficer(g, officerIdOrObj);
  if (!officer || !isAliveOfficer(officer)) return 0;
  const cid = officerCityOf(officer);
  const fid = officerFactionOf(officer);
  if (cid == null || fid === NONE) {
    return getOfficerEffects(g, officer).mods.troopCapAura ? 1000 : 0;
  }
  const city = findCity(g, cid);
  if (!city || cityFactionOf(city) !== fid) {
    return getOfficerEffects(g, officer).mods.troopCapAura ? 1000 : 0;
  }
  for (const o of toValues(g?.officers)) {
    if (!isAliveOfficer(o)) continue;
    if (officerCityOf(o) !== cid || officerFactionOf(o) !== fid) continue;
    if (getOfficerEffects(g, o).mods.troopCapAura) return 1000;
  }
  return 0;
}

export function previewEquipDiff(g, officerIdOrObj, itemRef, { slot = null, tempMods = null } = {}) {
  const officer = findOfficer(g, officerIdOrObj);
  if (!officer) return null;
  const item = itemRef != null ? resolveItemDef(g, itemRef) : null;
  const targetSlot = item?.slot ?? slot;
  if (!SLOT_SET.has(targetSlot)) return null;
  if (itemRef != null && !item) return null;

  const currentEquipped = getOfficerEquippedItems(g, officer);
  const replaced = currentEquipped[targetSlot] ?? null;

  // On unequip preview (item == null), underlying standard gear in weapon/armor becomes active again.
  let replacementItem = item;
  if (!replacementItem) {
    if (targetSlot === 'weapon' && officer.stdWeapon != null) replacementItem = resolveItemDef(g, officer.stdWeapon);
    else if (targetSlot === 'armor' && officer.stdArmor != null) replacementItem = resolveItemDef(g, officer.stdArmor);
  }

  const stats = {};
  for (const st of STAT_KEYS) {
    const tempMod = finiteOr(tempMods?.[st], 0);
    const base = getBaseStat(officer, st);
    const qCap = qualCapOf(officer, st);
    const before = effStat(g, officer, st, tempMod);

    let stdAfter = 0;
    let artAfter = 0;
    for (const s of ITEM_SLOTS) {
      const it = s === targetSlot ? replacementItem : currentEquipped[s];
      if (!it) continue;
      const val = Math.round(finiteOr(it.stats?.[st], 0));
      if (it.system === 'standard') stdAfter += val;
      else artAfter += val;
    }
    const after = effectiveStat(base, { stdBonus: stdAfter, artifactBonus: artAfter, tempMod });
    stats[st] = {
      base,
      qualCap: qCap,
      before,
      after,
      delta: after - before,
      breaksQualCap: after > qCap,
      breaks150: after > BASE_STAT_MAX,
    };
  }

  return {
    officerId: officer.id,
    itemId: item?.id ?? null,
    slot: targetSlot,
    replacedItemId: replaced?.id ?? null,
    stats,
  };
}

// ---------- Standard Shop Gear (Track 1) ----------

export function listStandardShopItems(g, { slot = null } = {}) {
  return getCatalogList(g).filter((it) => {
    if (!it || it.system !== 'standard') return false;
    if (slot && it.slot !== slot) return false;
    return true;
  });
}

export function buyStandardItem(g, { cityId = null, officerId, itemId, inFieldShop = false, treasury = null } = {}) {
  const officer = findOfficer(g, officerId);
  const item = resolveItemDef(g, itemId);
  if (!officer) return { ok: false, code: 'missing_officer' };
  if (!isAliveOfficer(officer)) return { ok: false, code: 'officer_dead' };
  if (!item) return { ok: false, code: 'missing_item' };
  if (item.system !== 'standard' || !STANDARD_SLOT_SET.has(item.slot)) {
    return { ok: false, code: 'artifact_not_for_sale' };
  }

  const offFac = officerFactionOf(officer);
  if (offFac === NONE) return { ok: false, code: 'officer_unaffiliated' };

  ensureOfficerSlots(officer);
  const equippedArtifactRec = findOfficerSlotRecord(g, officer.id, item.slot);

  if (!inFieldShop && isOfficerInBattle(g, officer.id)) {
    return { ok: false, code: 'locked_in_battle' };
  }
  if (equippedArtifactRec && (inFieldShop || isOfficerInBattle(g, officer.id))) {
    return { ok: false, code: 'locked_in_battle' };
  }

  const city = cityId != null ? findCity(g, cityId) : findCity(g, officerCityOf(officer));
  if (!inFieldShop) {
    if (!city) return { ok: false, code: 'missing_city' };
    if (!city.facilities?.weaponShop) return { ok: false, code: 'no_weapon_shop' };
    if (cityFactionOf(city) !== offFac) return { ok: false, code: 'wrong_faction' };
    if (isCityUnderSiege(g, city.id)) return { ok: false, code: 'locked_in_battle' };
  } else if (!treasury) {
    if (!city || cityFactionOf(city) !== offFac) return { ok: false, code: 'missing_treasury' };
  }

  const price = Math.max(0, Math.round(finiteOr(item.price, 0)));
  const bank = treasury ?? city;
  const goldBefore = Math.round(finiteOr(bank?.gold ?? bank?.init?.gold, 0));
  if (goldBefore < price) {
    return { ok: false, code: 'insufficient_gold', required: price, available: goldBefore };
  }

  // Deduct gold and swap atomically so onEquipmentChanged fires ONCE after the new standard gear is equipped.
  if (bank) {
    if ('gold' in bank) bank.gold = goldBefore - price;
    else if (bank.init && 'gold' in bank.init) bank.init.gold = goldBefore - price;
  }

  let unequippedArtifactId = null;
  if (equippedArtifactRec) {
    setArtifactHolder(g, equippedArtifactRec, 'city', city.id, true);
    unequippedArtifactId = equippedArtifactRec.id;
  }

  if (item.slot === 'weapon') officer.stdWeapon = item.id;
  else officer.stdArmor = item.id;

  g?.onEquipmentChanged?.(g, officer.id);
  return {
    ok: true,
    itemId: item.id,
    slot: item.slot,
    price,
    remainingGold: goldBefore - price,
    unequippedArtifactId,
  };
}

export function sellItem(g, itemId) {
  const item = resolveItemDef(g, itemId);
  if (!item) return { ok: false, code: 'missing_item' };
  if (item.system === 'artifact') return { ok: false, code: 'artifact_unsellable' };
  return { ok: false, code: 'standard_gear_nonrefundable' };
}

// ---------- Unique Named Artifacts & City Vault (Track 2) ----------

export function getArtifactRecord(g, artifactRef) {
  const item = resolveItemDef(g, artifactRef);
  if (!item || item.system !== 'artifact') return null;
  return g?.artifacts?.[item.id] ?? null;
}

export function getCityVault(g, cityRef) {
  if (!g?.artifacts || cityRef == null) return [];
  const city = findCity(g, cityRef);
  const cid = city ? city.id : cityRef;
  const out = [];
  for (const rec of Object.values(g.artifacts)) {
    if (rec && rec.holderType === 'city' && rec.holderId === cid) {
      out.push({ ...rec, item: resolveItemDef(g, rec.id) });
    }
  }
  return out.sort((a, b) => a.id - b.id);
}

export function getHiddenCityArtifacts(g, cityRef) {
  if (!g?.artifacts || cityRef == null) return [];
  const city = findCity(g, cityRef);
  const cid = city ? city.id : cityRef;
  const out = [];
  for (const rec of Object.values(g.artifacts)) {
    if (rec && rec.holderType === 'hidden' && rec.holderId === cid) {
      out.push({ ...rec, item: resolveItemDef(g, rec.id) });
    }
  }
  return out.sort((a, b) => a.id - b.id);
}

function setArtifactHolder(g, rec, holderType, holderId, discovered = rec.discovered) {
  // Clear previous officer slot pointer if moving away from an officer.
  if (rec.holderType === 'officer' && rec.holderId != null) {
    const prevOff = findOfficer(g, rec.holderId);
    if (prevOff) {
      ensureOfficerSlots(prevOff);
      if (prevOff.artifacts[rec.slot] === rec.id) prevOff.artifacts[rec.slot] = null;
    }
  }

  rec.holderType = holderType;
  rec.holderId = holderId;
  rec.discovered = Boolean(discovered);

  if (holderType === 'officer' && holderId != null) {
    const nextOff = findOfficer(g, holderId);
    if (nextOff) {
      ensureOfficerSlots(nextOff);
      nextOff.artifacts[rec.slot] = rec.id;
    }
  }
}

export function equipArtifact(g, { officerId, artifactId, cityId = null } = {}) {
  const officer = findOfficer(g, officerId);
  if (!officer) return { ok: false, code: 'missing_officer' };
  if (!isAliveOfficer(officer)) return { ok: false, code: 'officer_dead' };
  if (isOfficerInBattle(g, officer.id)) return { ok: false, code: 'locked_in_battle' };
  if (isCityUnderSiege(g, officerCityOf(officer))) return { ok: false, code: 'locked_in_battle' };

  const item = resolveItemDef(g, artifactId);
  if (!item || item.system !== 'artifact') return { ok: false, code: 'not_an_artifact' };
  const rec = g?.artifacts?.[item.id];
  if (!rec) return { ok: false, code: 'missing_artifact_record' };

  const offFac = officerFactionOf(officer);
  if (offFac === NONE) return { ok: false, code: 'officer_unaffiliated' };

  // Validate source ownership belongs to the same faction (city vault or another non-battle officer).
  if (rec.holderType === 'hidden') return { ok: false, code: 'artifact_undiscovered' };
  if (rec.holderType === 'city') {
    const srcCity = findCity(g, rec.holderId);
    if (!srcCity || cityFactionOf(srcCity) !== offFac) return { ok: false, code: 'wrong_faction' };
    if (isCityUnderSiege(g, srcCity.id)) return { ok: false, code: 'locked_in_battle' };
  } else if (rec.holderType === 'officer') {
    if (rec.holderId === officer.id) {
      ensureOfficerSlots(officer);
      officer.artifacts[item.slot] = item.id;
      return { ok: true, artifactId: item.id, slot: item.slot, displacedArtifactId: null, unchanged: true };
    }
    const prevOwner = findOfficer(g, rec.holderId);
    if (!prevOwner || officerFactionOf(prevOwner) !== offFac) return { ok: false, code: 'wrong_faction' };
    if (isOfficerInBattle(g, prevOwner.id) || isCityUnderSiege(g, officerCityOf(prevOwner))) {
      return { ok: false, code: 'locked_in_battle' };
    }
  } else {
    return { ok: false, code: 'invalid_holder_type' };
  }

  ensureOfficerSlots(officer);

  // Resolve any existing artifact in this slot strictly from the g.artifacts ledger (never trusting stale cache).
  const existingRec = findOfficerSlotRecord(g, officer.id, item.slot, item.id);
  let displacedArtifactId = null;
  if (existingRec) {
    const vaultCityRef = cityId ?? officerCityOf(officer) ?? (rec.holderType === 'city' ? rec.holderId : null);
    const vaultCity = findCity(g, vaultCityRef);
    if (!vaultCity) return { ok: false, code: 'missing_vault_city' };
    if (cityFactionOf(vaultCity) !== offFac) return { ok: false, code: 'wrong_faction' };
    if (isCityUnderSiege(g, vaultCity.id)) return { ok: false, code: 'locked_in_battle' };
    setArtifactHolder(g, existingRec, 'city', vaultCity.id, true);
    displacedArtifactId = existingRec.id;
  }

  const prevHolder = { holderType: rec.holderType, holderId: rec.holderId };
  setArtifactHolder(g, rec, 'officer', officer.id, true);

  if (prevHolder.holderType === 'officer' && prevHolder.holderId != null) {
    g?.onEquipmentChanged?.(g, prevHolder.holderId);
  }
  g?.onEquipmentChanged?.(g, officer.id);

  return {
    ok: true,
    artifactId: item.id,
    slot: item.slot,
    displacedArtifactId,
    prevHolder,
  };
}

export function unequipArtifact(g, { officerId, slot, cityId = null } = {}) {
  const officer = findOfficer(g, officerId);
  if (!officer) return { ok: false, code: 'missing_officer' };
  if (!isAliveOfficer(officer)) return { ok: false, code: 'officer_dead' };
  const offFac = officerFactionOf(officer);
  if (offFac === NONE) return { ok: false, code: 'officer_unaffiliated' };
  if (isOfficerInBattle(g, officer.id)) return { ok: false, code: 'locked_in_battle' };
  if (isCityUnderSiege(g, officerCityOf(officer))) return { ok: false, code: 'locked_in_battle' };
  if (!SLOT_SET.has(slot)) return { ok: false, code: 'invalid_slot' };

  ensureOfficerSlots(officer);
  const rec = findOfficerSlotRecord(g, officer.id, slot);
  if (!rec) return { ok: false, code: 'slot_empty' };

  const targetCity = findCity(g, cityId ?? officerCityOf(officer));
  if (!targetCity) return { ok: false, code: 'missing_vault_city' };
  if (cityFactionOf(targetCity) !== offFac) return { ok: false, code: 'wrong_faction' };
  if (isCityUnderSiege(g, targetCity.id)) return { ok: false, code: 'locked_in_battle' };

  setArtifactHolder(g, rec, 'city', targetCity.id, true);
  g?.onEquipmentChanged?.(g, officer.id);

  return {
    ok: true,
    artifactId: rec.id,
    slot,
    cityId: targetCity.id,
  };
}

export function transferVaultArtifact(g, { artifactId, fromCityId, toCityId } = {}) {
  const fromCity = findCity(g, fromCityId);
  const toCity = findCity(g, toCityId);
  if (!fromCity || !toCity) return { ok: false, code: 'missing_city' };
  if (isCityUnderSiege(g, fromCity.id) || isCityUnderSiege(g, toCity.id)) {
    return { ok: false, code: 'locked_in_battle' };
  }

  const item = resolveItemDef(g, artifactId);
  if (!item || item.system !== 'artifact') return { ok: false, code: 'not_an_artifact' };
  const rec = g?.artifacts?.[item.id];
  if (!rec || rec.holderType !== 'city' || rec.holderId !== fromCity.id) {
    return { ok: false, code: 'not_in_source_vault' };
  }
  const fac = cityFactionOf(fromCity);
  if (fac === NONE || cityFactionOf(toCity) !== fac) return { ok: false, code: 'wrong_faction' };

  setArtifactHolder(g, rec, 'city', toCity.id, true);
  return { ok: true, artifactId: item.id, fromCityId: fromCity.id, toCityId: toCity.id };
}

// ---------- Lifecycle Flows (Search, Siege, Duel/Battle Death, Capture, Ronin, Natural Death, Faction Fall) ----------

export function discoverHiddenArtifact(g, { cityId, artifactId = null, rng = null } = {}) {
  const city = findCity(g, cityId);
  if (!city) return { ok: false, code: 'missing_city', artifact: null };
  const hidden = getHiddenCityArtifacts(g, city.id);
  if (!hidden.length) return { ok: false, code: 'none_hidden', artifact: null };

  let target = null;
  if (artifactId != null) {
    const resolved = resolveItemDef(g, artifactId);
    const matchId = resolved?.id ?? artifactId;
    target = hidden.find((h) => h.id === matchId || h.key === artifactId) ?? null;
    if (!target) return { ok: false, code: 'not_hidden_here', artifact: null };
  } else if (rng && typeof rng.int === 'function') {
    target = hidden[rng.int(hidden.length)];
  } else {
    target = hidden[0];
  }

  const rec = g.artifacts[target.id];
  setArtifactHolder(g, rec, 'city', city.id, true);
  return { ok: true, artifactId: rec.id, key: rec.key, cityId: city.id, artifact: resolveItemDef(g, rec.id) };
}

export function seizeCityVault(g, { cityId, newFactionId = null } = {}) {
  const city = findCity(g, cityId);
  if (!city) return { ok: false, code: 'missing_city', seized: [] };
  if (Number.isInteger(newFactionId)) {
    if ('faction' in city || !city.init) city.faction = newFactionId;
    else city.init.faction = newFactionId;
  }
  // Vault artifacts remain stored at city.id and now belong to the city's new owner; hidden ones remain hidden.
  const seized = getCityVault(g, city.id).map((v) => ({ id: v.id, key: v.key, slot: v.slot }));
  return { ok: true, cityId: city.id, newFactionId: cityFactionOf(city), seized };
}

function getOfficerArtifactRecords(g, officerId) {
  if (!g?.artifacts || officerId == null) return [];
  return Object.values(g.artifacts)
    .filter((r) => r && r.holderType === 'officer' && r.holderId === officerId)
    .sort((a, b) => a.id - b.id);
}

export function lootBattleArtifacts(
  g,
  { loserId, winnerId = null, fallbackCityId = null, autoEquipEmptySlot = false } = {},
) {
  const loser = findOfficer(g, loserId);
  if (!loser) return { ok: false, code: 'missing_loser', looted: [] };
  const winner = winnerId != null ? findOfficer(g, winnerId) : null;
  const targetCity = findFallbackCity(g, fallbackCityId, winner ? officerCityOf(winner) : null, officerCityOf(loser));

  const held = getOfficerArtifactRecords(g, loser.id);
  const looted = [];
  let winnerEquippedAny = false;

  for (const rec of held) {
    const canEquipWinner = Boolean(
      autoEquipEmptySlot
      && winner
      && winner.id !== loser.id
      && isAliveOfficer(winner)
      && !isOfficerInBattle(g, winner.id)
      && !findOfficerSlotRecord(g, winner.id, rec.slot),
    );

    if (canEquipWinner) {
      setArtifactHolder(g, rec, 'officer', winner.id, true);
      winnerEquippedAny = true;
      looted.push({ id: rec.id, key: rec.key, destination: 'officer', targetId: winner.id });
    } else if (targetCity) {
      setArtifactHolder(g, rec, 'city', targetCity.id, true);
      looted.push({ id: rec.id, key: rec.key, destination: 'city', targetId: targetCity.id });
    } else {
      const def = resolveItemDef(g, rec.id);
      const fbCity = findFallbackCity(g, def?.ownerType !== 'officer' ? def?.ownerTarget : null);
      if (fbCity) {
        setArtifactHolder(g, rec, 'hidden', fbCity.id, false);
        looted.push({ id: rec.id, key: rec.key, destination: 'hidden', targetId: fbCity.id });
      }
    }
  }

  if (held.length > 0) g?.onEquipmentChanged?.(g, loser.id);
  if (winnerEquippedAny && winner) g?.onEquipmentChanged?.(g, winner.id);
  return { ok: true, loserId: loser.id, looted };
}

export function handleOfficerCapture(g, { officerId, decision = 'recruit', captorCityId = null, newFactionId = null } = {}) {
  const officer = findOfficer(g, officerId);
  if (!officer) return { ok: false, code: 'missing_officer', artifacts: [] };
  if (!CAPTURE_DECISIONS.has(decision)) return { ok: false, code: 'invalid_decision', artifacts: [] };

  const held = getOfficerArtifactRecords(g, officer.id);
  if (decision === 'execute') {
    // Validate vault city BEFORE setting officer.hp = 0 so failures stay atomic and preserve invariants.
    const vaultCity = findCity(g, captorCityId) ?? findCity(g, officerCityOf(officer));
    if (held.length > 0 && !vaultCity) {
      return { ok: false, code: 'missing_vault_city', artifacts: [] };
    }
    officer.hp = 0;
    const seized = [];
    for (const rec of held) {
      setArtifactHolder(g, rec, 'city', vaultCity.id, true);
      seized.push({ id: rec.id, key: rec.key, cityId: vaultCity.id });
    }
    if (seized.length > 0) g?.onEquipmentChanged?.(g, officer.id);
    return { ok: true, decision: 'execute', seized };
  }

  if (!isAliveOfficer(officer)) return { ok: false, code: 'officer_dead', artifacts: [] };

  // recruit or release: captured officer retains all equipped named artifacts.
  if (decision === 'recruit' && Number.isInteger(newFactionId)) {
    if ('faction' in officer) officer.faction = newFactionId;
    else officer.initFaction = newFactionId;
    if (captorCityId != null) {
      const destCity = findCity(g, captorCityId);
      if (destCity) {
        if ('city' in officer) officer.city = destCity.id;
        else officer.initCity = destCity.id;
      }
    }
  }
  return {
    ok: true,
    decision,
    retained: held.map((r) => ({ id: r.id, key: r.key, slot: r.slot })),
  };
}

export function handleOfficerRonin(g, { officerId, cityId = null } = {}) {
  const officer = findOfficer(g, officerId);
  if (!officer) return { ok: false, code: 'missing_officer', carried: [] };
  if (!isAliveOfficer(officer)) return { ok: false, code: 'officer_dead', carried: [] };

  if ('faction' in officer) officer.faction = NONE;
  else officer.initFaction = NONE;
  if (cityId != null) {
    const destCity = findCity(g, cityId);
    if (destCity) {
      if ('city' in officer) officer.city = destCity.id;
      else officer.initCity = destCity.id;
    }
  }
  // Ronin officers carry their equipped artifacts with them until recruited.
  const carried = getOfficerArtifactRecords(g, officer.id).map((r) => ({ id: r.id, key: r.key, slot: r.slot }));
  return { ok: true, officerId: officer.id, carried };
}

export function handleOfficerNaturalDeath(g, { officerId, cityId = null } = {}) {
  const officer = findOfficer(g, officerId);
  if (!officer) return { ok: false, code: 'missing_officer', returned: [] };

  const held = getOfficerArtifactRecords(g, officer.id);
  const targetCity = findFallbackCity(g, cityId, officerCityOf(officer));
  if (held.length > 0 && !targetCity) {
    return { ok: false, code: 'missing_vault_city', returned: [] };
  }

  officer.hp = 0;
  const returned = [];
  for (const rec of held) {
    setArtifactHolder(g, rec, 'city', targetCity.id, true);
    returned.push({ id: rec.id, key: rec.key, holderType: 'city', cityId: targetCity.id });
  }

  if (returned.length > 0) g?.onEquipmentChanged?.(g, officer.id);
  return { ok: true, officerId: officer.id, returned };
}

export function handleFactionFall(g, { factionId, conquerorCityId = null, cityNewOwners = null } = {}) {
  if (factionId == null || factionId === NONE) return { ok: false, code: 'invalid_faction' };
  const cities = toValues(g?.cities);
  const officers = toValues(g?.officers);

  const cityTransfers = [];
  for (const c of cities) {
    if (!c || cityFactionOf(c) !== factionId) continue;
    const rawNew = cityNewOwners && Object.hasOwn(cityNewOwners, c.id) ? cityNewOwners[c.id] : NONE;
    const newOwner = Number.isInteger(rawNew) ? rawNew : NONE;
    const res = seizeCityVault(g, { cityId: c.id, newFactionId: newOwner });
    cityTransfers.push({ cityId: c.id, newFactionId: newOwner, vaultCount: res.seized.length });
  }

  const officerOutcomes = [];
  for (const o of officers) {
    if (!o || officerFactionOf(o) !== factionId) continue;
    if (!isAliveOfficer(o)) {
      const deadRes = lootBattleArtifacts(g, { loserId: o.id, fallbackCityId: conquerorCityId ?? officerCityOf(o) });
      officerOutcomes.push({ officerId: o.id, status: 'dead_looted', count: deadRes.looted.length });
    } else {
      const roninRes = handleOfficerRonin(g, { officerId: o.id });
      officerOutcomes.push({ officerId: o.id, status: 'ronin_carried', count: roninRes.carried.length });
    }
  }

  return { ok: true, factionId, cityTransfers, officerOutcomes };
}

// ---------- Global Ownership Invariant Validator ----------

export function validateArtifactInvariants(g) {
  const errors = [];
  const catalog = getCatalogList(g);
  const expectedArtifacts = catalog.filter((it) => it && it.system === 'artifact');
  const expectedIds = new Set(expectedArtifacts.map((it) => it.id));
  const records = g?.artifacts && typeof g.artifacts === 'object' ? g.artifacts : {};

  if (catalog.length === 0) {
    errors.push('missing itemCatalog / items in game state');
  }

  // 1. Exact 1-to-1 coverage with catalog artifacts (zero missing, zero extra/duplicated)
  const recordKeys = Object.keys(records);
  if (recordKeys.length !== expectedArtifacts.length) {
    errors.push(`artifact record count ${recordKeys.length} != catalog artifacts ${expectedArtifacts.length}`);
  }

  const officerSlotsSeen = new Map(); // `${officerId}:${slot}` -> artifactId
  const expectedOfficerAttachments = new Map(); // `${officerId}:${slot}` -> artifactId

  for (const item of expectedArtifacts) {
    const rec = records[item.id];
    if (!rec) {
      errors.push(`missing g.artifacts record for artifact ${item.id} (${item.key})`);
      continue;
    }
    if (rec.id !== item.id || rec.slot !== item.slot) {
      errors.push(`artifact record ${item.id} metadata mismatch (id=${rec.id}, slot=${rec.slot})`);
    }
    if (!HOLDER_TYPE_SET.has(rec.holderType)) {
      errors.push(`artifact ${item.key} invalid holderType "${rec.holderType}"`);
      continue;
    }
    if (rec.holderType === 'officer') {
      const off = findOfficer(g, rec.holderId);
      if (!off || rec.holderId !== off.id) {
        errors.push(`artifact ${item.key} references missing/non-canonical officer ${rec.holderId}`);
        continue;
      }
      if (!rec.discovered) {
        errors.push(`equipped artifact ${item.key} on officer ${off.key} must have discovered=true`);
      }
      if (!isAliveOfficer(off)) {
        errors.push(`artifact ${item.key} still attached to dead officer ${off.key} (hp=${off.hp})`);
      }
      const sk = `${off.id}:${item.slot}`;
      if (officerSlotsSeen.has(sk)) {
        errors.push(`officer ${off.key} slot ${item.slot} has duplicate artifacts ${officerSlotsSeen.get(sk)} and ${item.id}`);
      } else {
        officerSlotsSeen.set(sk, item.id);
        expectedOfficerAttachments.set(sk, item.id);
      }
      if (off.artifacts?.[item.slot] !== item.id) {
        errors.push(`officer ${off.key}.artifacts.${item.slot}=${off.artifacts?.[item.slot]} out of sync with g.artifacts[${item.id}]`);
      }
    } else {
      const city = findCity(g, rec.holderId);
      if (!city || rec.holderId !== city.id) {
        errors.push(`artifact ${item.key} (${rec.holderType}) references missing/non-canonical city ${rec.holderId}`);
      }
      if (rec.holderType === 'hidden' && rec.discovered) {
        errors.push(`hidden artifact ${item.key} must have discovered=false`);
      }
      if (rec.holderType === 'city' && !rec.discovered) {
        errors.push(`vault artifact ${item.key} must have discovered=true`);
      }
    }
  }

  for (const k of recordKeys) {
    const id = Number(k);
    if (!expectedIds.has(id)) {
      errors.push(`stray g.artifacts entry ${k} not present in catalog`);
    }
  }

  // 2. Verify no officer holds an unbacked/duplicated artifact reference (supports Array, Map, plain object)
  for (const off of toValues(g?.officers)) {
    if (!off?.artifacts) continue;
    for (const slot of ITEM_SLOTS) {
      const aid = off.artifacts[slot];
      if (aid == null) continue;
      const sk = `${off.id}:${slot}`;
      if (expectedOfficerAttachments.get(sk) !== aid) {
        errors.push(`stale/duplicate pointer on officer ${off.key}.artifacts.${slot}=${aid}`);
      }
    }
  }

  return { ok: errors.length === 0, count: expectedArtifacts.length, errors };
}

export function assertArtifactInvariants(g) {
  const res = validateArtifactInvariants(g);
  if (!res.ok) {
    throw new Error(`Artifact invariant violation (${res.errors.length}): ${res.errors.slice(0, 5).join('; ')}`);
  }
  return res;
}

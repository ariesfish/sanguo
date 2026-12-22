// Military office rank (0..9), formal-city quota unlocking/reclamation, unified troopCap(g, id)
// formula, demotion/unequip troop overflow return to city manpower, and decoupled 15/8/10
// garrison vs battle deployment caps for the 150-scale reboot ruleset.
// Pure core module: imports only from src/core/reboot/{ruleset,officer}.js; no DOM, no three, no Node APIs.

import { NONE, clamp } from './ruleset.js';
import { effStat, computeLoyaltyCap, canDeploy } from './officer.js';

export const TROOP_CAP_MIN = 1000;
export const TROOP_CAP_MAX = 15000;
export const TROOP_CAP_LEAD_SCALE = 30;
export const TROOP_STEP = 1000;
export const RULER_LOW_RANK_BONUS = 1000;

export const GARRISON_CAP_FORMAL = 15;
export const GARRISON_CAP_PASS = 8;
export const BATTLE_DEPLOY_CAP = 10;
export const MANPOWER_MAX = 99999;

const EMPTY_BONUS = Object.freeze([]);
const OFFICE_HOOK_TAG = Symbol('rebootOfficeEquipmentHook');

// Authoritative 0..9 military office rank table (aligned with SPEC-office.md & data/reboot/meta.json).
export const OFFICE_RANKS = Object.freeze([
  Object.freeze({ rank: 0, rankKey: 'none',                baseTroops: 1000,  formalCitiesRequired: 0,  slots: null, bonusSlots: EMPTY_BONUS, loyaltyBonus: 0 }),
  Object.freeze({ rank: 1, rankKey: 'colonel',             baseTroops: 2000,  formalCitiesRequired: 1,  slots: 2,    bonusSlots: EMPTY_BONUS, loyaltyBonus: 2 }),
  Object.freeze({ rank: 2, rankKey: 'commandant',          baseTroops: 3000,  formalCitiesRequired: 3,  slots: 2,    bonusSlots: EMPTY_BONUS, loyaltyBonus: 4 }),
  Object.freeze({ rank: 3, rankKey: 'household_general',   baseTroops: 4000,  formalCitiesRequired: 3,  slots: 1,    bonusSlots: EMPTY_BONUS, loyaltyBonus: 6 }),
  Object.freeze({ rank: 4, rankKey: 'lieutenant_general',  baseTroops: 5000,  formalCitiesRequired: 6,  slots: 2,    bonusSlots: EMPTY_BONUS, loyaltyBonus: 8 }),
  Object.freeze({ rank: 5, rankKey: 'titled_general',      baseTroops: 6000,  formalCitiesRequired: 6,  slots: 2,    bonusSlots: EMPTY_BONUS, loyaltyBonus: 10 }),
  Object.freeze({ rank: 6, rankKey: 'cardinal_general',    baseTroops: 7000,  formalCitiesRequired: 6,  slots: 1,    bonusSlots: EMPTY_BONUS, loyaltyBonus: 12 }),
  Object.freeze({ rank: 7, rankKey: 'directional_general', baseTroops: 8000,  formalCitiesRequired: 10, slots: 2,    bonusSlots: EMPTY_BONUS, loyaltyBonus: 14 }),
  Object.freeze({ rank: 8, rankKey: 'cavalry_general',     baseTroops: 9000,  formalCitiesRequired: 10, slots: 1,    bonusSlots: Object.freeze([Object.freeze({ formalCitiesRequired: 15, add: 1 })]), loyaltyBonus: 16 }),
  Object.freeze({ rank: 9, rankKey: 'grand_general',       baseTroops: 10000, formalCitiesRequired: 15, slots: 1,    bonusSlots: EMPTY_BONUS, loyaltyBonus: 18 }),
]);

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

function findFaction(g, factionId) {
  if (factionId == null || factionId === NONE) return null;
  const list = g?.factions;
  if (!list) return null;
  if (list instanceof Map) {
    if (list.has(factionId)) return list.get(factionId);
    for (const f of list.values()) if (f && (f.id === factionId || f.key === factionId)) return f;
    return null;
  }
  if (Array.isArray(list)) {
    if (typeof factionId === 'number' && list[factionId]?.id === factionId) return list[factionId];
    return list.find((f) => f && (f.id === factionId || f.key === factionId)) ?? null;
  }
  return list[factionId] ?? toValues(list).find((f) => f && (f.id === factionId || f.key === factionId)) ?? null;
}

function isPassCity(city) {
  return Boolean(city && (city.isPass === true || city.tier === 'pass'));
}

function cityFactionOf(city) {
  if (!city) return NONE;
  if ('faction' in city) return Number.isInteger(city.faction) ? city.faction : NONE;
  if (Number.isInteger(city.init?.faction)) return city.init.faction;
  return NONE;
}

function officerFactionOf(officer) {
  if (!officer) return NONE;
  if ('faction' in officer) return Number.isInteger(officer.faction) ? officer.faction : NONE;
  if (Number.isInteger(officer.initFaction)) return officer.initFaction;
  return NONE;
}

function officerCityOf(officer) {
  if (!officer) return null;
  if ('city' in officer) return Number.isInteger(officer.city) && officer.city !== NONE ? officer.city : null;
  if (Number.isInteger(officer.initCity) && officer.initCity !== NONE) return officer.initCity;
  return null;
}

function officerRankOf(officer) {
  if (!officer) return 0;
  const raw = officer.officeRank ?? officer.initOfficeRank ?? 0;
  return Math.round(clamp(finiteOr(raw, 0), 0, 9));
}

function officerSoldiersOf(officer) {
  if (!officer) return 0;
  const raw = 'soldiers' in officer ? officer.soldiers : (officer.initSoldiers ?? 0);
  return Math.max(0, Math.round(finiteOr(raw, 0)));
}

function writeOfficerSoldiers(officer, value) {
  const safe = Math.max(0, Math.round(finiteOr(value, 0)));
  if ('soldiers' in officer || !('initSoldiers' in officer)) officer.soldiers = safe;
  else officer.initSoldiers = safe;
  return safe;
}

function isAliveOfficer(officer) {
  return Boolean(officer) && finiteOr(officer.hp, 100) > 0;
}

function isOfficerInBattle(g, officerId) {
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
  if (g.activeBattle?.cityId == null) return true;
  const c = findCity(g, cityRef);
  const cid = c ? c.id : cityRef;
  return g.activeBattle.cityId === cid;
}

// ---------- Rank Table, Formal City Quotas & Unified troopCap ----------

export function getOfficeRankDef(rank) {
  const r = Math.round(clamp(finiteOr(rank, 0), 0, 9));
  return OFFICE_RANKS[r];
}

export function officeBaseTroops(rank) {
  return getOfficeRankDef(rank).baseTroops;
}

export function officeLoyaltyBonus(rank) {
  return getOfficeRankDef(rank).loyaltyBonus;
}

export function isFactionRuler(g, officerIdOrObj) {
  const officer = findOfficer(g, officerIdOrObj);
  if (!officer || !isAliveOfficer(officer)) return false;
  const facId = officerFactionOf(officer);
  if (facId === NONE) return false;
  if (officer.isRuler === true) return true;
  const fac = findFaction(g, facId);
  if (!fac || fac.ruler == null) return false;
  return fac.ruler === officer.id || (Boolean(officer.key) && fac.ruler === officer.key);
}

// Strictly counts formal cities (capital / major / county), excluding all passes so players cannot farm passes for ranks.
export function countFormalCities(g, factionId) {
  if (factionId == null || factionId === NONE) return 0;
  let count = 0;
  for (const c of toValues(g?.cities)) {
    if (!c || isPassCity(c)) continue;
    if (cityFactionOf(c) === factionId) count++;
  }
  return count;
}

export function computeOfficeQuotasForCities(formalCityCount) {
  const fc = Math.max(0, Math.floor(finiteOr(formalCityCount, 0)));
  const quotas = new Map();
  for (const def of OFFICE_RANKS) {
    if (def.slots == null) {
      quotas.set(def.rank, Infinity);
      continue;
    }
    let slots = fc >= def.formalCitiesRequired ? def.slots : 0;
    for (const bonus of def.bonusSlots ?? []) {
      if (fc >= bonus.formalCitiesRequired) slots += bonus.add;
    }
    quotas.set(def.rank, slots);
  }
  return quotas;
}

export function getFactionOfficeQuotas(g, factionId) {
  return computeOfficeQuotasForCities(countFormalCities(g, factionId));
}

// Per SPEC-office.md: a ruler in the 1-2 formal-city stage receives +1000 base subsidy at rank <= 1
// (never granting a free extra slot for 3+ city empires where higher ranks are unlocked).
export function rulerTroopBonus(g, officerIdOrObj, rankOverride = null) {
  const officer = findOfficer(g, officerIdOrObj);
  if (!officer || !isFactionRuler(g, officer)) return 0;
  const rank = rankOverride != null ? Math.round(clamp(finiteOr(rankOverride, 0), 0, 9)) : officerRankOf(officer);
  if (rank > 1) return 0;
  if (g?.cities != null) {
    const fc = countFormalCities(g, officerFactionOf(officer));
    if (fc < 1 || fc > 2) return 0;
  }
  return RULER_LOW_RANK_BONUS;
}

// Single authoritative troop cap source for the entire reboot ruleset:
// troopCap(g, id) = clamp(1000, 15000, round((officeBase(rank) + rulerBonus + effLead * 30) / 1000) * 1000)
export function troopCapBreakdown(g, idOrOfficer, { rankOverride = null, effLeadOverride = null, rulerBonusOverride = null } = {}) {
  const officer = findOfficer(g, idOrOfficer);
  if (!officer) {
    return {
      cap: TROOP_CAP_MIN,
      rank: 0,
      officeBase: OFFICE_RANKS[0].baseTroops,
      rulerBonus: 0,
      effLead: 0,
      raw: OFFICE_RANKS[0].baseTroops,
    };
  }
  const rank = rankOverride != null
    ? Math.round(clamp(finiteOr(rankOverride, 0), 0, 9))
    : officerRankOf(officer);
  const officeBase = officeBaseTroops(rank);
  const rulerBonus = rulerBonusOverride != null
    ? Math.max(0, Math.round(finiteOr(rulerBonusOverride, 0)))
    : rulerTroopBonus(g, officer, rank);
  const effLead = effLeadOverride != null
    ? Math.max(0, Math.round(finiteOr(effLeadOverride, 0)))
    : effStat(g, officer, 'lead');
  const auraBonus = typeof g?.getTroopCapAuraBonus === 'function'
    ? Math.max(0, Math.round(finiteOr(g.getTroopCapAuraBonus(officer), 0)))
    : 0;
  const raw = officeBase + rulerBonus + auraBonus + effLead * TROOP_CAP_LEAD_SCALE;
  const rounded = Math.round(raw / TROOP_STEP) * TROOP_STEP;
  const cap = Math.round(clamp(rounded, TROOP_CAP_MIN, TROOP_CAP_MAX));
  return {
    cap,
    rank,
    officeBase,
    rulerBonus,
    ...(auraBonus > 0 ? { auraBonus } : {}),
    effLead,
    raw,
  };
}

export function troopCap(g, idOrOfficer, opts = undefined) {
  return troopCapBreakdown(g, idOrOfficer, opts).cap;
}

export function getFactionOfficeSummary(g, factionId) {
  const validFaction = factionId != null && factionId !== NONE;
  const formalCities = validFaction ? countFormalCities(g, factionId) : 0;
  const quotas = computeOfficeQuotasForCities(formalCities);
  const holdersByRank = new Map(OFFICE_RANKS.map((d) => [d.rank, []]));

  if (validFaction) {
    for (const o of toValues(g?.officers)) {
      if (!isAliveOfficer(o) || officerFactionOf(o) !== factionId) continue;
      const r = officerRankOf(o);
      holdersByRank.get(r).push(o.id);
    }
  }

  const ranks = OFFICE_RANKS.map((def) => {
    const totalSlots = quotas.get(def.rank) ?? 0;
    const holders = holdersByRank.get(def.rank) ?? [];
    const usedSlots = holders.length;
    const freeSlots = Number.isFinite(totalSlots) ? Math.max(0, totalSlots - usedSlots) : Infinity;
    return {
      rank: def.rank,
      rankKey: def.rankKey,
      baseTroops: def.baseTroops,
      loyaltyBonus: def.loyaltyBonus,
      formalCitiesRequired: def.formalCitiesRequired,
      unlocked: totalSlots > 0,
      totalSlots,
      usedSlots,
      freeSlots,
      excessSlots: Number.isFinite(totalSlots) ? Math.max(0, usedSlots - totalSlots) : 0,
      holders,
    };
  });

  return { factionId, formalCities, ranks };
}

// ---------- Overflow Return to City Manpower & Equipment Hook ----------

function readCityManpower(city) {
  if (!city) return 0;
  if ('manpower' in city) return Math.max(0, Math.round(finiteOr(city.manpower, 0)));
  if (city.init && 'manpower' in city.init) return Math.max(0, Math.round(finiteOr(city.init.manpower, 0)));
  return 0;
}

function writeCityManpower(city, value) {
  const clamped = Math.round(clamp(finiteOr(value, 0), 0, MANPOWER_MAX));
  if ('manpower' in city || !city.init) city.manpower = clamped;
  else city.init.manpower = clamped;
  return clamped;
}

export function reconcileTroopOverflow(g, idOrOfficer, { cityId = null, rulerBonusOverride = null } = {}) {
  const officer = findOfficer(g, idOrOfficer);
  if (!officer) {
    return {
      overflow: false,
      officerId: null,
      prevSoldiers: 0,
      soldiers: 0,
      cap: TROOP_CAP_MIN,
      excess: 0,
      cityId: null,
      returnedToManpower: 0,
      discardedAboveMax: 0,
    };
  }
  const prevSoldiers = officerSoldiersOf(officer);
  // Dead officers (hp <= 0) never trigger troop overflow return or mutate city manpower.
  if (!isAliveOfficer(officer)) {
    return {
      overflow: false,
      officerId: officer.id,
      prevSoldiers,
      soldiers: prevSoldiers,
      cap: TROOP_CAP_MIN,
      excess: 0,
      cityId: officerCityOf(officer),
      returnedToManpower: 0,
      discardedAboveMax: 0,
    };
  }

  const cap = troopCap(g, officer, rulerBonusOverride != null ? { rulerBonusOverride } : undefined);
  if (prevSoldiers <= cap) {
    writeOfficerSoldiers(officer, prevSoldiers);
    return {
      overflow: false,
      officerId: officer.id,
      prevSoldiers,
      soldiers: prevSoldiers,
      cap,
      excess: 0,
      cityId: officerCityOf(officer),
      returnedToManpower: 0,
      discardedAboveMax: 0,
    };
  }

  const excess = prevSoldiers - cap;
  writeOfficerSoldiers(officer, cap);

  // Only credit city manpower when explicitly targeted or stationed in a friendly-owned city (never donate to enemy).
  const offFac = officerFactionOf(officer);
  let targetCity = null;
  if (cityId != null) {
    targetCity = findCity(g, cityId);
  } else {
    const stationed = findCity(g, officerCityOf(officer));
    if (stationed && offFac !== NONE && cityFactionOf(stationed) === offFac) {
      targetCity = stationed;
    }
  }

  let prevManpower = 0;
  let manpower = 0;
  let returnedToManpower = 0;
  let discardedAboveMax = excess;

  if (targetCity) {
    prevManpower = readCityManpower(targetCity);
    const effectivePrev = Math.min(prevManpower, MANPOWER_MAX);
    manpower = writeCityManpower(targetCity, effectivePrev + excess);
    returnedToManpower = Math.max(0, manpower - effectivePrev);
    discardedAboveMax = Math.max(0, excess - returnedToManpower);
  }

  const event = {
    overflow: true,
    officerId: officer.id,
    officerKey: officer.key,
    prevSoldiers,
    soldiers: cap,
    cap,
    excess,
    cityId: targetCity?.id ?? null,
    prevManpower,
    manpower,
    returnedToManpower,
    discardedAboveMax,
  };

  if (Array.isArray(g?.officeLog)) g.officeLog.push(event);
  return event;
}

// Binds items.js's g.onEquipmentChanged hook using a non-serializable Symbol tag on the wrapper
// function itself, so JSON save/load cleanly re-binds without leaving stale flags on g.
export function bindOfficeEquipmentHook(g) {
  if (!g || typeof g !== 'object') return g;
  if (typeof g.onEquipmentChanged === 'function' && g.onEquipmentChanged[OFFICE_HOOK_TAG]) {
    return g;
  }
  const prev = typeof g.onEquipmentChanged === 'function' ? g.onEquipmentChanged : null;
  const wrapped = (state, officerId) => {
    prev?.(state, officerId);
    reconcileTroopOverflow(state, officerId);
    const off = findOfficer(state, officerId);
    const cid = off ? officerCityOf(off) : null;
    if (cid != null) {
      for (const mate of getCityGarrisonOfficers(state, cid)) {
        if (mate.id !== off.id) reconcileTroopOverflow(state, mate);
      }
    }
  };
  wrapped[OFFICE_HOOK_TAG] = true;
  g.onEquipmentChanged = wrapped;
  return g;
}

// ---------- Court Appointments (Zero Cost, 1/Officer/Month), Swaps, Reclamation & Release ----------

export function resetMonthlyOfficeChanges(g) {
  for (const o of toValues(g?.officers)) {
    if (o && typeof o === 'object') o.officeChangedThisMonth = false;
  }
}

export function appointOffice(g, { factionId = null, officerId, rank } = {}) {
  const officer = findOfficer(g, officerId);
  if (!officer) return { ok: false, code: 'missing_officer' };
  if (!isAliveOfficer(officer)) return { ok: false, code: 'officer_dead' };

  const offFac = officerFactionOf(officer);
  if (offFac === NONE) return { ok: false, code: 'officer_unaffiliated' };
  const targetFac = factionId != null ? factionId : offFac;
  if (offFac !== targetFac) return { ok: false, code: 'wrong_faction' };
  if (isOfficerInBattle(g, officer.id) || isCityUnderSiege(g, officerCityOf(officer))) {
    return { ok: false, code: 'locked_in_battle' };
  }

  if (!Number.isInteger(rank) || rank < 0 || rank > 9) {
    return { ok: false, code: 'invalid_rank' };
  }

  const prevRank = officerRankOf(officer);
  const prevCap = troopCap(g, officer);
  if (prevRank === rank) {
    return {
      ok: true,
      unchanged: true,
      officerId: officer.id,
      prevRank,
      rank,
      prevCap,
      cap: prevCap,
      overflow: null,
      loyaltyCap: computeLoyaltyCap(g, officer).cap,
    };
  }

  if (officer.officeChangedThisMonth === true) {
    return { ok: false, code: 'monthly_limit_reached' };
  }

  if (rank > 0) {
    const summary = getFactionOfficeSummary(g, targetFac);
    const slotInfo = summary.ranks[rank];
    if (!slotInfo.unlocked) {
      return {
        ok: false,
        code: 'rank_locked',
        requiredFormalCities: slotInfo.formalCitiesRequired,
        formalCities: summary.formalCities,
      };
    }
    if (slotInfo.freeSlots <= 0) {
      return { ok: false, code: 'no_free_slots', rank, totalSlots: slotInfo.totalSlots };
    }
  }

  // Appointment costs ZERO strategy books and ZERO domestic points.
  officer.officeRank = rank;
  officer.officeChangedThisMonth = true;

  const overflow = reconcileTroopOverflow(g, officer);
  const cap = troopCap(g, officer);
  const loyaltyCap = computeLoyaltyCap(g, officer).cap;

  return {
    ok: true,
    unchanged: false,
    officerId: officer.id,
    prevRank,
    rank,
    prevCap,
    cap,
    overflow,
    loyaltyCap,
  };
}

// Atomically swaps office ranks between two same-faction officers (enables swapping between full tiers in 1 month).
export function swapOffices(g, { factionId = null, officerAId, officerBId } = {}) {
  const offA = findOfficer(g, officerAId);
  const offB = findOfficer(g, officerBId);
  if (!offA || !offB) return { ok: false, code: 'missing_officer' };
  if (offA.id === offB.id) return { ok: false, code: 'same_officer' };
  if (!isAliveOfficer(offA) || !isAliveOfficer(offB)) return { ok: false, code: 'officer_dead' };

  const facA = officerFactionOf(offA);
  const facB = officerFactionOf(offB);
  if (facA === NONE || facB === NONE) return { ok: false, code: 'officer_unaffiliated' };
  const targetFac = factionId != null ? factionId : facA;
  if (facA !== targetFac || facB !== targetFac) return { ok: false, code: 'wrong_faction' };

  if (
    isOfficerInBattle(g, offA.id) || isOfficerInBattle(g, offB.id)
    || isCityUnderSiege(g, officerCityOf(offA)) || isCityUnderSiege(g, officerCityOf(offB))
  ) {
    return { ok: false, code: 'locked_in_battle' };
  }

  const rankA = officerRankOf(offA);
  const rankB = officerRankOf(offB);
  if (rankA === rankB) {
    return { ok: true, unchanged: true, officerAId: offA.id, officerBId: offB.id, rankA, rankB };
  }
  if (offA.officeChangedThisMonth === true || offB.officeChangedThisMonth === true) {
    return { ok: false, code: 'monthly_limit_reached' };
  }

  const prevCapA = troopCap(g, offA);
  const prevCapB = troopCap(g, offB);
  offA.officeRank = rankB;
  offB.officeRank = rankA;
  offA.officeChangedThisMonth = true;
  offB.officeChangedThisMonth = true;

  const overflowA = reconcileTroopOverflow(g, offA);
  const overflowB = reconcileTroopOverflow(g, offB);

  return {
    ok: true,
    unchanged: false,
    a: { officerId: offA.id, prevRank: rankA, rank: rankB, prevCap: prevCapA, cap: troopCap(g, offA), overflow: overflowA },
    b: { officerId: offB.id, prevRank: rankB, rank: rankA, prevCap: prevCapB, cap: troopCap(g, offB), overflow: overflowB },
  };
}

// Reclaims excess office seals to rank 0 after losing formal cities.
// Priority: preferredDemoteIds first (for manual court override), then non-rulers before ruler,
// lowest merit first, lowest effective leadership first, highest officer ID on ties.
export function reclaimExcessOffices(g, factionId, { preferredDemoteIds = [] } = {}) {
  if (factionId == null || factionId === NONE) return { ok: false, code: 'invalid_faction', reclaimed: [] };
  const formalCities = countFormalCities(g, factionId);
  const quotas = computeOfficeQuotasForCities(formalCities);

  const preferredOrder = new Map();
  if (Array.isArray(preferredDemoteIds)) {
    preferredDemoteIds.forEach((ref, idx) => {
      const resolved = findOfficer(g, ref);
      const id = resolved ? resolved.id : ref;
      if (id != null && !preferredOrder.has(id)) preferredOrder.set(id, idx);
    });
  }

  const reclaimed = [];

  for (let rank = 9; rank >= 1; rank--) {
    const limit = quotas.get(rank) ?? 0;
    const holders = toValues(g?.officers)
      .filter((o) => isAliveOfficer(o) && officerFactionOf(o) === factionId && officerRankOf(o) === rank);

    if (holders.length <= limit) continue;

    holders.sort((a, b) => {
      const pa = preferredOrder.has(a.id) ? preferredOrder.get(a.id) : Infinity;
      const pb = preferredOrder.has(b.id) ? preferredOrder.get(b.id) : Infinity;
      if (pa !== pb) return pa - pb;
      const ra = isFactionRuler(g, a) ? 1 : 0;
      const rb = isFactionRuler(g, b) ? 1 : 0;
      if (ra !== rb) return ra - rb;
      const ma = finiteOr(a.merit, 0);
      const mb = finiteOr(b.merit, 0);
      if (ma !== mb) return ma - mb;
      const la = effStat(g, a, 'lead');
      const lb = effStat(g, b, 'lead');
      if (la !== lb) return la - lb;
      return b.id - a.id;
    });

    const excessCount = holders.length - limit;
    const toDemote = holders.slice(0, excessCount);
    for (const o of toDemote) {
      const prevRank = officerRankOf(o);
      const prevCap = troopCap(g, o);
      o.officeRank = 0; // Seal reclaimed cleanly; does not consume player's monthly manual change allowance.
      const overflow = reconcileTroopOverflow(g, o);
      reclaimed.push({
        officerId: o.id,
        officerKey: o.key,
        prevRank,
        newRank: 0,
        prevCap,
        cap: troopCap(g, o),
        overflow,
      });
    }
  }

  return { ok: true, factionId, formalCities, reclaimed };
}

const LOSS_OF_RULER_STATUS_REASONS = new Set(['faction_fall', 'ronin', 'captured']);

export function releaseOffice(g, idOrOfficer, { reason = 'other', cityId = null, reconcileOverflow = true } = {}) {
  const officer = findOfficer(g, idOrOfficer);
  if (!officer) return { ok: false, code: 'missing_officer', released: false };
  const prevRank = officerRankOf(officer);
  officer.officeRank = 0;
  officer.officeChangedThisMonth = false;

  const shouldReconcile = reconcileOverflow && reason !== 'death' && isAliveOfficer(officer);
  const rulerBonusOverride = LOSS_OF_RULER_STATUS_REASONS.has(reason) ? 0 : null;
  const overflow = shouldReconcile ? reconcileTroopOverflow(g, officer, { cityId, rulerBonusOverride }) : null;

  return {
    ok: true,
    released: prevRank > 0,
    officerId: officer.id,
    prevRank,
    rank: 0,
    reason,
    overflow,
  };
}

export function releaseFactionOfficesOnFall(g, factionId) {
  if (factionId == null || factionId === NONE) return { ok: false, code: 'invalid_faction', released: [] };
  const released = [];
  for (const o of toValues(g?.officers)) {
    if (!o || officerFactionOf(o) !== factionId) continue;
    const res = releaseOffice(g, o, { reason: 'faction_fall', reconcileOverflow: true });
    if (res.released) released.push(res);
  }
  return { ok: true, factionId, released };
}

// ---------- Decoupled Garrison Caps (15 Formal / 8 Pass) & Battle Cap (10) ----------

// Supports both garrisonCapOf(cityObj) and garrisonCapOf(g, cityRef).
export function garrisonCapOf(gOrCity, cityRef = undefined) {
  const city = cityRef !== undefined ? findCity(gOrCity, cityRef) : gOrCity;
  if (!city) return GARRISON_CAP_FORMAL;
  return isPassCity(city) ? GARRISON_CAP_PASS : GARRISON_CAP_FORMAL;
}

export function getCityGarrisonOfficers(g, cityRef) {
  const city = findCity(g, cityRef);
  if (!city) return [];
  const fac = cityFactionOf(city);
  if (fac === NONE) return [];
  return toValues(g?.officers).filter(
    (o) => isAliveOfficer(o) && officerFactionOf(o) === fac && officerCityOf(o) === city.id,
  );
}

export function canEnterCityGarrison(g, cityRef, incomingCount = 1) {
  const city = findCity(g, cityRef);
  if (!city) return { ok: false, code: 'missing_city', current: 0, cap: 0, freeSlots: 0, isPass: false };
  const add = Math.max(0, Math.floor(finiteOr(incomingCount, 1)));
  const cap = garrisonCapOf(city);
  const current = getCityGarrisonOfficers(g, city).length;
  const freeSlots = Math.max(0, cap - current);
  return {
    ok: current + add <= cap,
    code: current + add <= cap ? null : 'garrison_full',
    current,
    cap,
    freeSlots,
    isPass: isPassCity(city),
  };
}

// Picks up to 10 defenders for a city/pass siege: armed deployable generals first, then armed passive-siege
// generals (heavy_wound/severe_ill defend at penalty per SPEC-officer), then unarmed officers, sorted by
// effective leadership desc, soldiers desc, ID asc. Remaining garrison enters reserves.
export function selectBattleDefenders(g, cityRef, { maxCount = BATTLE_DEPLOY_CAP } = {}) {
  const limit = Math.max(1, Math.min(BATTLE_DEPLOY_CAP, Math.floor(finiteOr(maxCount, BATTLE_DEPLOY_CAP))));
  const garrison = getCityGarrisonOfficers(g, cityRef);
  const tierOf = (o) => {
    const armed = officerSoldiersOf(o) > 0;
    if (armed && canDeploy(o)) return 0;
    if (armed) return 1;
    if (canDeploy(o)) return 2;
    return 3;
  };
  const sorted = [...garrison].sort((a, b) => {
    const tDiff = tierOf(a) - tierOf(b);
    if (tDiff !== 0) return tDiff;
    const leadDiff = effStat(g, b, 'lead') - effStat(g, a, 'lead');
    if (leadDiff !== 0) return leadDiff;
    const solDiff = officerSoldiersOf(b) - officerSoldiersOf(a);
    if (solDiff !== 0) return solDiff;
    return a.id - b.id;
  });
  return {
    deployed: sorted.slice(0, limit),
    reserves: sorted.slice(limit),
    cap: limit,
    totalGarrison: garrison.length,
  };
}

export function validateSortieDeployment(g, { cityId, officerIds = [], commanderId = null } = {}) {
  const fail = (code, errors) => ({ ok: false, code, errors, officers: [], totalTroops: 0 });
  const city = findCity(g, cityId);
  if (!city) return fail('missing_city', ['missing city']);
  const fac = cityFactionOf(city);
  if (fac === NONE) return fail('unowned_city', ['city has no faction']);
  if (isCityUnderSiege(g, city.id)) return fail('locked_in_battle', [`city ${city.key} is currently under siege`]);
  if (!Array.isArray(officerIds) || officerIds.length === 0) {
    return fail('empty_sortie', ['at least 1 officer required']);
  }
  if (officerIds.length > BATTLE_DEPLOY_CAP) {
    return fail('exceeds_battle_cap', [`sortie count ${officerIds.length} exceeds battle cap ${BATTLE_DEPLOY_CAP}`]);
  }

  const errors = [];
  const seen = new Set();
  const resolved = [];
  let totalTroops = 0;

  for (const id of officerIds) {
    const o = findOfficer(g, id);
    if (!o) {
      errors.push(`missing officer ${id}`);
      continue;
    }
    if (seen.has(o.id)) {
      errors.push(`duplicate officer ${o.key}`);
      continue;
    }
    seen.add(o.id);
    if (officerFactionOf(o) !== fac || officerCityOf(o) !== city.id) {
      errors.push(`officer ${o.key} is not stationed in ${city.key}`);
      continue;
    }
    if (isOfficerInBattle(g, o.id)) {
      errors.push(`officer ${o.key} is already in battle`);
      continue;
    }
    if (!canDeploy(o)) {
      errors.push(`officer ${o.key} cannot deploy (hp=${o.hp}, health=${o.health})`);
      continue;
    }
    const soldiers = officerSoldiersOf(o);
    const cap = troopCap(g, o);
    if (soldiers <= 0) {
      errors.push(`officer ${o.key} has 0 soldiers`);
      continue;
    }
    if (soldiers > cap) {
      errors.push(`officer ${o.key} soldiers ${soldiers} exceeds troopCap ${cap}`);
      continue;
    }
    totalTroops += soldiers;
    resolved.push(o);
  }

  if (commanderId != null) {
    const cmd = findOfficer(g, commanderId);
    if (!cmd || !seen.has(cmd.id)) errors.push(`commander ${commanderId} is not in sortie roster`);
  }

  if (errors.length) return fail('invalid_sortie', errors);
  return {
    ok: true,
    code: null,
    errors: [],
    officers: resolved,
    totalTroops,
  };
}

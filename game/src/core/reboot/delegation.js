// City delegation policies, per-item locks, 13-province inspector (Zhou Mu) management,
// upkeep safety floor protection, and monthly automated domestic execution for the 150-scale reboot ruleset.
// Pure core module: imports only from src/core/reboot/; no DOM, no three, no Node APIs, zero CJK.

import {
  NONE,
  clamp,
} from './ruleset.js';
import {
  effStat,
  canDeploy,
} from './officer.js';
import {
  getHiddenCityArtifacts,
} from './items.js';
import {
  getCityGarrisonOfficers,
  canEnterCityGarrison,
  MANPOWER_MAX,
} from './office.js';
import {
  CITY_STAT_MIN,
  CITY_STAT_MAX,
  POP_MAX,
  DEVELOP_GOLD_COST,
  CONSCRIPT_STEP,
  CONSCRIPT_GOLD_PER_500,
  MIN_CITY_POP_AFTER_CONSCRIPT,
  GOVERNOR_BONUS_POL_THRESHOLD,
  computeCityDomesticPoints,
  getProvinceInspectorId,
  developCity,
  maxConscriptableManpower,
  maxSingleConscriptAmount,
  conscript,
  estimateCityUpkeep,
  searchCity,
  previewRecruit,
  recruitOfficer,
} from './domestic.js';

export const DELEGATION_POLICIES = Object.freeze([
  'balanced',
  'prosperity',
  'military',
  'order',
]);

export const DELEGATION_LOCK_ITEMS = Object.freeze([
  'commerce',
  'agriculture',
  'flood',
  'order',
  'defense',
  'conscript',
  'search',
  'recruit',
]);

export const DEFAULT_UPKEEP_RESERVE_MONTHS = 2;
export const MIN_GOLD_RESERVE_FLOOR = 200;

export const DELEGATION_POLICY_WEIGHTS = Object.freeze({
  balanced: Object.freeze({
    commerce: 1.0,
    agriculture: 1.0,
    flood: 0.85,
    order: 1.05,
    defense: 0.85,
    conscript: 0.85,
    search: 0.80,
    recruit: 1.15,
  }),
  prosperity: Object.freeze({
    commerce: 1.65,
    agriculture: 1.65,
    flood: 1.05,
    order: 0.95,
    defense: 0.35,
    conscript: 0.25,
    search: 0.95,
    recruit: 1.10,
  }),
  military: Object.freeze({
    commerce: 0.55,
    agriculture: 0.85,
    flood: 0.45,
    order: 0.80,
    defense: 1.55,
    conscript: 1.75,
    search: 0.85,
    recruit: 1.35,
  }),
  order: Object.freeze({
    commerce: 0.65,
    agriculture: 1.0,
    flood: 1.50,
    order: 1.85,
    defense: 0.55,
    conscript: 0.15,
    search: 0.85,
    recruit: 1.0,
  }),
});

const POLICY_MANPOWER_TARGET_RATIO = Object.freeze({
  balanced: 0.40,
  prosperity: 0.22,
  military: 0.58,
  order: 0.18,
});

const POLICY_MIN_ORDER_FOR_CONSCRIPT = Object.freeze({
  balanced: 480,
  prosperity: 500,
  military: 350,
  order: 600,
});

const DEV_STAT_SET = new Set(['commerce', 'agriculture', 'flood', 'order', 'defense']);
const POLICY_SET = new Set(DELEGATION_POLICIES);
const LOCK_ITEM_SET = new Set(DELEGATION_LOCK_ITEMS);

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

function findCity(g, ref) {
  if (ref == null) return null;
  if (typeof ref === 'object') return ref;
  const list = g?.cities;
  if (!list) return null;
  if (list instanceof Map) {
    if (list.has(ref)) return list.get(ref);
    for (const c of list.values()) if (c && (c.id === ref || c.key === ref)) return c;
    return null;
  }
  if (Array.isArray(list)) {
    if (typeof ref === 'number' && list[ref]?.id === ref) return list[ref];
    return list.find((c) => c && (c.id === ref || c.key === ref)) ?? null;
  }
  return list[ref] ?? toValues(list).find((c) => c && (c.id === ref || c.key === ref)) ?? null;
}

function findOfficer(g, ref) {
  if (ref == null) return null;
  if (typeof ref === 'object') return ref;
  const list = g?.officers;
  if (!list) return null;
  if (list instanceof Map) {
    if (list.has(ref)) return list.get(ref);
    for (const o of list.values()) if (o && (o.id === ref || o.key === ref)) return o;
    return null;
  }
  if (Array.isArray(list)) {
    if (typeof ref === 'number' && list[ref]?.id === ref) return list[ref];
    return list.find((o) => o && (o.id === ref || o.key === ref)) ?? null;
  }
  return list[ref] ?? toValues(list).find((o) => o && (o.id === ref || o.key === ref)) ?? null;
}

function findFaction(g, ref) {
  if (ref == null || ref === NONE) return null;
  if (typeof ref === 'object') return ref;
  const list = g?.factions;
  if (!list) return null;
  if (list instanceof Map) {
    if (list.has(ref)) return list.get(ref);
    for (const f of list.values()) if (f && (f.id === ref || f.key === ref)) return f;
    return null;
  }
  if (Array.isArray(list)) {
    if (typeof ref === 'number' && list[ref]?.id === ref) return list[ref];
    return list.find((f) => f && (f.id === ref || f.key === ref)) ?? null;
  }
  return list[ref] ?? toValues(list).find((f) => f && (f.id === ref || f.key === ref)) ?? null;
}

function findProvince(g, ref) {
  if (ref == null) return null;
  if (typeof ref === 'object') {
    if (Number.isInteger(ref.id)) return ref;
    return null;
  }
  const list = g?.provinces;
  if (!list) {
    return Number.isInteger(ref) && ref >= 0 ? { id: ref, key: `province_${ref}`, cities: [] } : null;
  }
  if (Array.isArray(list)) {
    if (typeof ref === 'number' && list[ref]?.id === ref) return list[ref];
    return list.find((p) => p && (p.id === ref || p.key === ref)) ?? null;
  }
  return list[ref] ?? toValues(list).find((p) => p && (p.id === ref || p.key === ref)) ?? null;
}

function isAliveOfficer(officer) {
  return Boolean(officer) && finiteOr(officer.hp, 100) > 0;
}

function isFactionAlive(g, fac) {
  if (!fac || fac.alive === false) return false;
  const cities = toValues(g?.cities);
  if (cities.length === 0) return true;
  return cities.some((c) => c && c.faction === fac.id);
}

function isCityUnderSiege(g, cityRef) {
  if (!g || cityRef == null || g.inBattle !== true) return false;
  if (g.activeBattle?.cityId == null) return true;
  const c = findCity(g, cityRef);
  return g.activeBattle.cityId === (c ? c.id : cityRef);
}

function isOfficerLockedInBattle(g, officerId) {
  if (!g || g.inBattle !== true) return false;
  const parts = g.activeBattle?.participants;
  if (!Array.isArray(parts)) return true;
  return officerId == null ? true : parts.includes(officerId);
}

function isPassCity(city) {
  return Boolean(city && (city.isPass === true || city.tier === 'pass'));
}

function readCityDelegation(city) {
  const raw = city?.delegation && typeof city.delegation === 'object' && !Array.isArray(city.delegation)
    ? city.delegation
    : null;
  const enabled = Boolean(raw?.enabled);
  const policy = POLICY_SET.has(raw?.policy) ? raw.policy : 'balanced';
  const rawLocks = raw?.locks && typeof raw.locks === 'object' && !Array.isArray(raw.locks)
    ? raw.locks
    : {};
  return {
    enabled,
    policy,
    locks: { ...rawLocks },
  };
}

function ensureCityDelegation(city) {
  if (!city.delegation || typeof city.delegation !== 'object' || Array.isArray(city.delegation)) {
    city.delegation = { enabled: false, policy: 'balanced', locks: {} };
  }
  city.delegation.enabled = Boolean(city.delegation.enabled);
  if (!POLICY_SET.has(city.delegation.policy)) {
    city.delegation.policy = 'balanced';
  }
  if (!city.delegation.locks || typeof city.delegation.locks !== 'object' || Array.isArray(city.delegation.locks)) {
    city.delegation.locks = {};
  }
  return city.delegation;
}

function validateLocksPatch(locks) {
  if (locks === undefined || locks === null) return { ok: true };
  if (typeof locks !== 'object' || Array.isArray(locks)) {
    return { ok: false, code: 'invalid_locks' };
  }
  for (const key of Object.keys(locks)) {
    if (!LOCK_ITEM_SET.has(key)) {
      return { ok: false, code: 'invalid_lock_item', item: key };
    }
  }
  return { ok: true };
}

function recomputeProvinceCityCapacities(g, factionId, provinceId) {
  const updated = [];
  for (const c of toValues(g?.cities)) {
    if (!c || c.faction !== factionId || c.province !== provinceId) continue;
    const prevMax = Math.max(0, Math.floor(finiteOr(c.domesticPointsMax, computeCityDomesticPoints(g, c))));
    const prevPts = Math.max(0, Math.floor(finiteOr(c.domesticPoints, prevMax)));
    const nextMax = computeCityDomesticPoints(g, c);
    c.domesticPointsMax = nextMax;
    // Never mint mid-month domestic points; clamp down immediately if capacity dropped.
    c.domesticPoints = Math.min(nextMax, prevPts);
    updated.push({
      cityId: c.id,
      prevMax,
      domesticPointsMax: nextMax,
      domesticPoints: c.domesticPoints,
      takesEffectNextMonth: nextMax > prevMax,
    });
  }
  return updated;
}

function computeConscriptOrderDrop(amount, cha) {
  return Math.max(2, Math.round((amount / CONSCRIPT_STEP) * (6 - Math.min(4, cha / 35))));
}

// ---------- Per-City Delegation Configuration & Per-Item Locks (FREE: 0 books, 0 DP) ----------

export function getCityDelegation(g, cityRef) {
  const city = findCity(g, cityRef);
  if (!city) return null;
  const d = readCityDelegation(city);
  return {
    cityId: city.id,
    enabled: d.enabled,
    policy: d.policy,
    locks: d.locks,
  };
}

export function setCityDelegation(g, { cityId, factionId = null, enabled, policy, locks } = {}) {
  const city = findCity(g, cityId);
  if (!city) return { ok: false, code: 'missing_city' };
  if (city.faction == null || city.faction === NONE) return { ok: false, code: 'unowned_city' };
  if (factionId != null) {
    const fac = findFaction(g, factionId);
    const expectedFactionId = fac ? fac.id : factionId;
    if (city.faction !== expectedFactionId) return { ok: false, code: 'wrong_faction' };
  }
  if (policy !== undefined && !POLICY_SET.has(policy)) {
    return { ok: false, code: 'invalid_policy', policy };
  }
  const lockCheck = validateLocksPatch(locks);
  if (!lockCheck.ok) return lockCheck;

  const d = ensureCityDelegation(city);
  if (enabled !== undefined) d.enabled = Boolean(enabled);
  if (policy !== undefined) d.policy = policy;
  if (locks === null) {
    d.locks = {};
  } else if (locks !== undefined) {
    for (const [k, v] of Object.entries(locks)) {
      d.locks[k] = Boolean(v);
    }
  }

  // Canceling stops future delegation immediately without refunding spent DP or removing remaining manual DP.
  return {
    ok: true,
    cityId: city.id,
    cityKey: city.key,
    delegation: {
      enabled: d.enabled,
      policy: d.policy,
      locks: { ...d.locks },
    },
    domesticPoints: Math.max(0, Math.floor(finiteOr(city.domesticPoints, 0))),
    domesticPointsMax: Math.max(0, Math.floor(finiteOr(city.domesticPointsMax, 0))),
  };
}

export function toggleDelegationLock(g, { cityId, factionId = null, item, locked } = {}) {
  const city = findCity(g, cityId);
  if (!city) return { ok: false, code: 'missing_city' };
  if (city.faction == null || city.faction === NONE) return { ok: false, code: 'unowned_city' };
  if (factionId != null) {
    const fac = findFaction(g, factionId);
    const expectedFactionId = fac ? fac.id : factionId;
    if (city.faction !== expectedFactionId) return { ok: false, code: 'wrong_faction' };
  }
  if (!LOCK_ITEM_SET.has(item)) return { ok: false, code: 'invalid_lock_item', item };

  const d = ensureCityDelegation(city);
  const nextVal = locked === undefined ? !Boolean(d.locks[item]) : Boolean(locked);
  d.locks[item] = nextVal;

  return {
    ok: true,
    cityId: city.id,
    cityKey: city.key,
    item,
    locked: nextVal,
    locks: { ...d.locks },
  };
}

// ---------- 13-Province Inspector (Zhou Mu) Management (FREE: 0 books, 0 DP) ----------

export function getProvinceInspector(g, factionId, provinceId) {
  const fac = findFaction(g, factionId);
  const prov = findProvince(g, provinceId);
  if (!fac || !prov) return null;
  const inspId = getProvinceInspectorId(g, fac.id, prov.id);
  if (inspId === NONE) return null;
  const officer = findOfficer(g, inspId);
  if (!isAliveOfficer(officer)) return null;
  if (officer.faction !== fac.id || (officer.status != null && officer.status !== 'serving')) return null;
  const city = findCity(g, officer.city);
  if (!city || city.faction !== fac.id || city.province !== prov.id) return null;
  return officer;
}

export function appointProvinceInspector(g, { factionId, provinceId, officerId = NONE } = {}) {
  const fac = findFaction(g, factionId);
  if (!fac) return { ok: false, code: 'missing_faction' };
  if (!isFactionAlive(g, fac)) return { ok: false, code: 'faction_eliminated' };

  const prov = findProvince(g, provinceId);
  if (!prov) return { ok: false, code: 'missing_province' };

  const prevInspectorId = getProvinceInspectorId(g, fac.id, prov.id);

  // Dismissal path: passing null / NONE clears inspector and clamps capacity without minting points.
  if (officerId == null || officerId === NONE) {
    if (prevInspectorId !== NONE) {
      const prevInsp = findOfficer(g, prevInspectorId);
      if (isOfficerLockedInBattle(g, prevInspectorId) || isCityUnderSiege(g, prevInsp?.city)) {
        return { ok: false, code: 'locked_in_battle' };
      }
    }
    if (!g.provinceInspectors || typeof g.provinceInspectors !== 'object') {
      g.provinceInspectors = {};
    }
    if (g.provinceInspectors[fac.id] && Object.hasOwn(g.provinceInspectors[fac.id], prov.id)) {
      delete g.provinceInspectors[fac.id][prov.id];
    }
    const cityUpdates = recomputeProvinceCityCapacities(g, fac.id, prov.id);
    return {
      ok: true,
      dismissed: true,
      factionId: fac.id,
      provinceId: prov.id,
      provinceKey: prov.key,
      prevInspectorId,
      inspectorId: NONE,
      cityUpdates,
    };
  }

  const officer = findOfficer(g, officerId);
  if (!officer) return { ok: false, code: 'missing_officer' };
  if (!isAliveOfficer(officer)) return { ok: false, code: 'officer_dead' };
  if (officer.faction !== fac.id || (officer.status != null && officer.status !== 'serving')) {
    return { ok: false, code: 'wrong_faction' };
  }

  const stationedCity = findCity(g, officer.city);
  if (!stationedCity || stationedCity.faction !== fac.id || stationedCity.province !== prov.id) {
    return { ok: false, code: 'not_in_province' };
  }
  if (isOfficerLockedInBattle(g, officer.id) || isCityUnderSiege(g, stationedCity)) {
    return { ok: false, code: 'locked_in_battle' };
  }

  if (!g.provinceInspectors || typeof g.provinceInspectors !== 'object') {
    g.provinceInspectors = {};
  }
  if (!g.provinceInspectors[fac.id] || typeof g.provinceInspectors[fac.id] !== 'object') {
    g.provinceInspectors[fac.id] = {};
  }

  // Clear any stale appointment for this officer in another province under the same faction.
  for (const [otherProv, otherInsp] of Object.entries(g.provinceInspectors[fac.id])) {
    if (Number(otherProv) !== prov.id && otherInsp === officer.id) {
      delete g.provinceInspectors[fac.id][otherProv];
      recomputeProvinceCityCapacities(g, fac.id, Number(otherProv));
    }
  }

  g.provinceInspectors[fac.id][prov.id] = officer.id;
  const cityUpdates = recomputeProvinceCityCapacities(g, fac.id, prov.id);

  return {
    ok: true,
    dismissed: false,
    factionId: fac.id,
    provinceId: prov.id,
    provinceKey: prov.key,
    prevInspectorId,
    inspectorId: officer.id,
    officerKey: officer.key,
    cityId: stationedCity.id,
    polBonusActive: !isPassCity(stationedCity) && effStat(g, officer, 'pol') >= GOVERNOR_BONUS_POL_THRESHOLD,
    cityUpdates,
  };
}

export function applyProvinceDelegation(g, { factionId, provinceId, enabled, policy, locks } = {}) {
  const fac = findFaction(g, factionId);
  if (!fac) return { ok: false, code: 'missing_faction' };
  if (!isFactionAlive(g, fac)) return { ok: false, code: 'faction_eliminated' };

  const prov = findProvince(g, provinceId);
  if (!prov) return { ok: false, code: 'missing_province' };

  if (policy !== undefined && !POLICY_SET.has(policy)) {
    return { ok: false, code: 'invalid_policy', policy };
  }
  const lockCheck = validateLocksPatch(locks);
  if (!lockCheck.ok) return lockCheck;

  const inspector = getProvinceInspector(g, fac.id, prov.id);
  if (!inspector) {
    // Prune stale invalid inspector reference if any existed (e.g. dead/moved officer).
    if (g.provinceInspectors?.[fac.id] && Object.hasOwn(g.provinceInspectors[fac.id], prov.id)) {
      delete g.provinceInspectors[fac.id][prov.id];
      recomputeProvinceCityCapacities(g, fac.id, prov.id);
    }
    return { ok: false, code: 'no_province_inspector', factionId: fac.id, provinceId: prov.id };
  }

  const ownedInProvince = toValues(g?.cities)
    .filter((c) => c && c.faction === fac.id && c.province === prov.id)
    .sort((a, b) => a.id - b.id);

  if (ownedInProvince.length === 0) {
    return { ok: false, code: 'no_cities_in_province', factionId: fac.id, provinceId: prov.id };
  }

  const updatedCities = [];
  for (const city of ownedInProvince) {
    const res = setCityDelegation(g, { cityId: city.id, factionId: fac.id, enabled, policy, locks });
    if (res.ok) updatedCities.push(res);
  }

  return {
    ok: true,
    factionId: fac.id,
    provinceId: prov.id,
    provinceKey: prov.key,
    inspectorId: inspector.id,
    inspectorKey: inspector.key,
    count: updatedCities.length,
    updatedCities,
  };
}

// ---------- Upkeep Safety Floor & Best Healthy Officer Assignment ----------

export function computeDelegationReserveFloor(
  g,
  cityRef,
  { reserveMonths = DEFAULT_UPKEEP_RESERVE_MONTHS } = {},
) {
  const city = findCity(g, cityRef);
  const rawMonths = finiteOr(reserveMonths, DEFAULT_UPKEEP_RESERVE_MONTHS);
  const months = rawMonths < 0 ? DEFAULT_UPKEEP_RESERVE_MONTHS : Math.floor(rawMonths);
  const upkeep = city ? estimateCityUpkeep(g, city) : { goldCost: 0, riceCost: 0, activeSoldiers: 0 };
  const goldReserve = Math.max(MIN_GOLD_RESERVE_FLOOR, upkeep.goldCost * months);
  const riceReserve = upkeep.riceCost * months;
  const gold = city ? Math.max(0, Math.floor(finiteOr(city.gold, 0))) : 0;
  const rice = city ? Math.max(0, Math.floor(finiteOr(city.rice, 0))) : 0;

  return {
    reserveMonths: months,
    gold,
    rice,
    goldReserve,
    riceReserve,
    upkeep,
    availableGold: Math.max(0, gold - goldReserve),
    availableRice: Math.max(0, rice - riceReserve),
  };
}

function scoreOfficerForTask(g, officer, task) {
  if (task === 'search') return effStat(g, officer, 'int') + effStat(g, officer, 'cha') * 0.5;
  if (task === 'recruit') return effStat(g, officer, 'cha');
  if (task === 'conscript') return effStat(g, officer, 'lead') + effStat(g, officer, 'cha');
  return effStat(g, officer, 'pol');
}

export function pickBestDelegationOfficer(g, cityRef, task = 'commerce') {
  const city = findCity(g, cityRef);
  if (!city) return null;
  const eligible = getCityGarrisonOfficers(g, city).filter(
    (o) => (o.status == null || o.status === 'serving') && canDeploy(o) && !isOfficerLockedInBattle(g, o.id),
  );
  if (!eligible.length) return null;

  eligible.sort((a, b) => {
    const scoreDiff = scoreOfficerForTask(g, b, task) - scoreOfficerForTask(g, a, task);
    if (scoreDiff !== 0) return scoreDiff;
    const healthyDiff = (b.health === 'healthy' ? 1 : 0) - (a.health === 'healthy' ? 1 : 0);
    if (healthyDiff !== 0) return healthyDiff;
    const xpRoomDiff = ((b.monthlyDomesticXp ?? 0) < 60 ? 1 : 0) - ((a.monthlyDomesticXp ?? 0) < 60 ? 1 : 0);
    if (xpRoomDiff !== 0) return xpRoomDiff;
    return a.id - b.id;
  });
  return eligible[0];
}

// ---------- Monthly Delegation Execution ----------

function hasDiscoverableTargetsInCity(g, city) {
  const year = finiteOr(g?.year, 189);
  const hasUndiscoveredOfficer = toValues(g?.officers).some(
    (o) => isAliveOfficer(o)
      && o.faction === NONE
      && o.city === city.id
      && o.status === 'undiscovered'
      && finiteOr(o.appearYear, 189) <= year,
  );
  if (hasUndiscoveredOfficer) return { any: true, hasOfficer: true, hasArtifact: false };
  const hiddenArts = getHiddenCityArtifacts(g, city);
  return { any: hiddenArts.length > 0, hasOfficer: false, hasArtifact: hiddenArts.length > 0 };
}

function findBestReachableRonin(g, city, officer, attemptedIds) {
  const reachableCityIds = new Set([city.id]);
  for (const nbId of city.roads ?? []) {
    const nb = findCity(g, nbId);
    if (!nb || isCityUnderSiege(g, nb)) continue;
    if (nb.faction === city.faction || nb.faction === NONE) {
      reachableCityIds.add(nb.id);
    }
  }

  let best = null;
  for (const o of toValues(g?.officers)) {
    if (!isAliveOfficer(o) || o.faction !== NONE || o.status !== 'ronin') continue;
    if (attemptedIds.has(o.id)) continue;
    if (!reachableCityIds.has(o.city)) continue;
    const prev = previewRecruit(g, { cityId: city.id, officerId: officer.id, targetOfficerId: o.id });
    if (!prev.ok) continue;
    const talent = (effStat(g, o, 'war') + effStat(g, o, 'lead') + effStat(g, o, 'int') + effStat(g, o, 'pol') + effStat(g, o, 'cha')) / 5;
    const rankScore = prev.p + talent * 0.15;
    if (!best || rankScore > best.rankScore || (rankScore === best.rankScore && o.id < best.officer.id)) {
      best = { officer: o, preview: prev, rankScore };
    }
  }
  return best;
}

function computeSafeConscriptAmount(g, city, officer, availableGold, targetManpower) {
  const pop = Math.floor(clamp(finiteOr(city.pop, 0), 0, POP_MAX));
  const order = Math.floor(clamp(finiteOr(city.order, 0), CITY_STAT_MIN, CITY_STAT_MAX));
  const manpower = Math.floor(clamp(finiteOr(city.manpower, 0), 0, MANPOWER_MAX));

  const popAvailable = Math.max(0, pop - MIN_CITY_POP_AFTER_CONSCRIPT);
  if (popAvailable < CONSCRIPT_STEP) return { amount: 0, reason: 'insufficient_pop' };

  const affordable = Math.floor(availableGold / CONSCRIPT_GOLD_PER_500) * CONSCRIPT_STEP;
  if (affordable < CONSCRIPT_STEP) return { amount: 0, reason: 'upkeep_reserve_floor' };

  const gap = Math.max(0, targetManpower - manpower);
  if (gap < CONSCRIPT_STEP) return { amount: 0, reason: 'manpower_target_met' };

  const singleCap = maxSingleConscriptAmount(g, officer);
  const cha = effStat(g, officer, 'cha');
  let candidate = Math.floor(Math.min(gap, singleCap, popAvailable, affordable) / CONSCRIPT_STEP) * CONSCRIPT_STEP;

  while (candidate >= CONSCRIPT_STEP) {
    const postPop = pop - candidate;
    const postOrder = Math.max(CITY_STAT_MIN, order - computeConscriptOrderDrop(candidate, cha));
    const postCap = maxConscriptableManpower({ pop: postPop, order: postOrder });
    if (manpower + candidate <= postCap && manpower + candidate <= MANPOWER_MAX) {
      return { amount: candidate, reason: null };
    }
    candidate -= CONSCRIPT_STEP;
  }

  return { amount: 0, reason: 'manpower_ratio_capped' };
}

export function runCityDelegation(
  g,
  cityRef,
  { rng = null, reserveMonths = DEFAULT_UPKEEP_RESERVE_MONTHS } = {},
) {
  const city = findCity(g, cityRef);
  if (!city) {
    return {
      ok: false,
      code: 'missing_city',
      executed: false,
      cityId: cityRef,
      actions: [],
      skippedReasons: ['missing_city'],
    };
  }

  const d = ensureCityDelegation(city);
  const policy = d.policy;
  const domesticPointsBefore = Math.max(0, Math.floor(finiteOr(city.domesticPoints, 0)));
  const goldBefore = Math.max(0, Math.floor(finiteOr(city.gold, 0)));

  const buildResult = (actions, skippedSet) => ({
    ok: true,
    executed: actions.length > 0,
    cityId: city.id,
    cityKey: city.key,
    factionId: city.faction,
    policy,
    actions,
    skippedReasons: [...skippedSet],
    domesticPointsBefore,
    domesticPointsAfter: Math.max(0, Math.floor(finiteOr(city.domesticPoints, 0))),
    goldBefore,
    goldAfter: Math.max(0, Math.floor(finiteOr(city.gold, 0))),
    reserveFloor: computeDelegationReserveFloor(g, city, { reserveMonths }),
  });

  if (city.faction == null || city.faction === NONE) {
    return buildResult([], new Set(['unowned_city']));
  }
  if (!d.enabled) {
    return buildResult([], new Set(['delegation_disabled']));
  }
  if (isCityUnderSiege(g, city)) {
    return buildResult([], new Set(['locked_in_battle']));
  }
  if (domesticPointsBefore <= 0) {
    return buildResult([], new Set(['no_domestic_points']));
  }
  if (!pickBestDelegationOfficer(g, city, 'commerce')) {
    return buildResult([], new Set(['no_deployable_officer']));
  }

  const weights = DELEGATION_POLICY_WEIGHTS[policy] ?? DELEGATION_POLICY_WEIGHTS.balanced;
  const locks = d.locks ?? {};
  const actions = [];
  const skipped = new Set();
  const failedItemsThisMonth = new Set();
  const attemptedRecruitIds = new Set();
  let searchedOnce = false;

  const maxSteps = Math.max(1, domesticPointsBefore + DELEGATION_LOCK_ITEMS.length);

  for (let step = 0; step < maxSteps && Math.floor(finiteOr(city.domesticPoints, 0)) > 0; step++) {
    const floor = computeDelegationReserveFloor(g, city, { reserveMonths });
    const pass = isPassCity(city);
    const passDefensePending = pass
      && locks.defense !== true
      && !failedItemsThisMonth.has('defense')
      && Math.max(0, Math.floor(finiteOr(city.defense, 0))) < CITY_STAT_MAX;
    const candidates = [];

    for (let idx = 0; idx < DELEGATION_LOCK_ITEMS.length; idx++) {
      const item = DELEGATION_LOCK_ITEMS[idx];
      if (locks[item] === true) {
        skipped.add(`locked:${item}`);
        continue;
      }
      if (failedItemsThisMonth.has(item)) continue;

      const w = weights[item] ?? 1.0;

      if (DEV_STAT_SET.has(item)) {
        const curVal = Math.max(0, Math.floor(finiteOr(city[item], 0)));
        if (curVal >= CITY_STAT_MAX) {
          skipped.add(`maxed:${item}`);
          continue;
        }
        if (floor.availableGold < DEVELOP_GOLD_COST) {
          skipped.add('upkeep_reserve_floor');
          continue;
        }
        const officer = pickBestDelegationOfficer(g, city, item);
        if (!officer) {
          skipped.add('no_deployable_officer');
          continue;
        }
        const deficit = (CITY_STAT_MAX - curVal) / CITY_STAT_MAX;
        const effectiveWeight = pass && item === 'defense' ? Math.max(w, 2.4) : w;
        let urgency = 1.0;
        if (item === 'order' && !pass && curVal < 450) urgency = 1.65;
        if (item === 'flood' && !pass && curVal < 350) urgency = Math.max(urgency, 1.25);
        if (item === 'agriculture' && floor.riceReserve > 0 && floor.availableRice === 0) {
          urgency = Math.max(urgency, 1.4);
        }
        // When a city sits on abundant rice (>8k and >24 months of upkeep) while short on gold (<1.5k),
        // pivot domestic points away from redundant agriculture toward commerce.
        if (!pass && floor.rice > Math.max(8000, (floor.upkeep?.riceCost ?? 0) * 24) && floor.gold < 1500) {
          if (item === 'agriculture') urgency *= 0.60;
          if (item === 'commerce') urgency *= 1.35;
        }
        if (pass) {
          if (item === 'defense') {
            urgency = Math.max(urgency, 1.5);
          } else {
            urgency *= passDefensePending ? 0.15 : 0.55;
          }
        }
        const score = effectiveWeight * (0.35 + 0.65 * deficit) * urgency;
        candidates.push({ item, orderIndex: idx, score, officer });
        continue;
      }

      if (item === 'conscript') {
        if (floor.availableGold < CONSCRIPT_GOLD_PER_500 || floor.rice < floor.riceReserve) {
          skipped.add('upkeep_reserve_floor');
          continue;
        }
        const minOrder = POLICY_MIN_ORDER_FOR_CONSCRIPT[policy] ?? 480;
        const clampedOrder = Math.floor(clamp(finiteOr(city.order, 0), CITY_STAT_MIN, CITY_STAT_MAX));
        if (clampedOrder < minOrder) {
          skipped.add('low_order_for_conscript');
          continue;
        }
        const officer = pickBestDelegationOfficer(g, city, 'conscript');
        if (!officer) {
          skipped.add('no_deployable_officer');
          continue;
        }
        const clampedPop = Math.floor(clamp(finiteOr(city.pop, 0), 0, POP_MAX));
        const clampedMp = Math.floor(clamp(finiteOr(city.manpower, 0), 0, MANPOWER_MAX));
        // Protect formal city population floor so delegation does not drain cities into hollow shells.
        if (!pass && clampedPop < (policy === 'military' ? 14000 : 17000)) {
          skipped.add('low_pop_for_conscript');
          continue;
        }
        const mpCap = maxConscriptableManpower({ pop: clampedPop, order: clampedOrder });
        const targetRatio = POLICY_MANPOWER_TARGET_RATIO[policy] ?? 0.40;
        const targetMp = Math.floor(mpCap * targetRatio);
        const popFloor = !pass ? (policy === 'military' ? 13000 : 16000) : MIN_CITY_POP_AFTER_CONSCRIPT;
        const maxPopSpend = Math.max(0, clampedPop - popFloor);
        const cappedTargetMp = Math.min(targetMp, clampedMp + maxPopSpend);
        const plan = computeSafeConscriptAmount(g, city, officer, floor.availableGold, cappedTargetMp);
        if (plan.amount < CONSCRIPT_STEP) {
          skipped.add(plan.reason ?? 'manpower_ratio_capped');
          continue;
        }
        const gapRatio = clamp((targetMp - clampedMp) / Math.max(1, targetMp), 0, 1);
        const score = w * (0.45 + 0.55 * gapRatio);
        candidates.push({ item, orderIndex: idx, score, officer, amount: plan.amount });
        continue;
      }

      if (item === 'search') {
        const targets = hasDiscoverableTargetsInCity(g, city);
        if (!targets.any) {
          skipped.add('nothing_to_search');
          continue;
        }
        const officer = pickBestDelegationOfficer(g, city, 'search');
        if (!officer) {
          skipped.add('no_deployable_officer');
          continue;
        }
        const mult = targets.hasOfficer ? 1.05 : 0.90;
        const score = w * mult * (searchedOnce ? 0.25 : 1.0);
        candidates.push({ item, orderIndex: idx, score, officer });
        continue;
      }

      if (item === 'recruit') {
        const room = canEnterCityGarrison(g, city, 1);
        if (!room.ok) {
          skipped.add('garrison_full');
          continue;
        }
        const officer = pickBestDelegationOfficer(g, city, 'recruit');
        if (!officer) {
          skipped.add('no_deployable_officer');
          continue;
        }
        const target = findBestReachableRonin(g, city, officer, attemptedRecruitIds);
        if (!target) {
          skipped.add('no_recruit_target');
          continue;
        }
        const score = w * (0.45 + 0.55 * (target.preview.p / 90));
        candidates.push({
          item,
          orderIndex: idx,
          score,
          officer,
          targetOfficer: target.officer,
        });
      }
    }

    if (candidates.length === 0) break;

    candidates.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return a.orderIndex - b.orderIndex;
    });

    const chosen = candidates[0];
    let res = null;

    if (DEV_STAT_SET.has(chosen.item)) {
      res = developCity(g, {
        cityId: city.id,
        officerId: chosen.officer.id,
        stat: chosen.item,
      });
    } else if (chosen.item === 'conscript') {
      res = conscript(g, {
        cityId: city.id,
        officerId: chosen.officer.id,
        amount: chosen.amount,
      });
    } else if (chosen.item === 'search') {
      searchedOnce = true;
      res = searchCity(g, {
        cityId: city.id,
        officerId: chosen.officer.id,
        rng,
      });
    } else if (chosen.item === 'recruit') {
      attemptedRecruitIds.add(chosen.targetOfficer.id);
      res = recruitOfficer(g, {
        cityId: city.id,
        officerId: chosen.officer.id,
        targetOfficerId: chosen.targetOfficer.id,
        rng,
      });
    }

    if (res && res.ok) {
      actions.push({
        cityId: city.id,
        cityKey: city.key,
        item: chosen.item,
        action: DEV_STAT_SET.has(chosen.item) ? 'develop' : chosen.item,
        stat: DEV_STAT_SET.has(chosen.item) ? chosen.item : null,
        officerId: chosen.officer.id,
        officerKey: chosen.officer.key,
        result: res,
      });
    } else {
      failedItemsThisMonth.add(chosen.item);
      if (res?.code) skipped.add(res.code);
    }
  }

  return buildResult(actions, skipped);
}

export function runFactionDelegation(
  g,
  factionId,
  { rng = null, reserveMonths = DEFAULT_UPKEEP_RESERVE_MONTHS } = {},
) {
  const fac = findFaction(g, factionId);
  if (!fac) {
    return {
      ok: false,
      code: 'missing_faction',
      factionId,
      executedCities: [],
      actions: [],
      skippedReasons: [],
    };
  }

  const ownedCities = toValues(g?.cities)
    .filter((c) => c && c.faction === fac.id)
    .sort((a, b) => a.id - b.id);

  const executedCities = [];
  const actions = [];
  const skippedReasons = [];
  let enabledCities = 0;

  for (const city of ownedCities) {
    if (!city.delegation?.enabled) continue;
    enabledCities += 1;
    const res = runCityDelegation(g, city.id, { rng, reserveMonths });
    if (res.executed) {
      executedCities.push({
        cityId: res.cityId,
        cityKey: res.cityKey,
        policy: res.policy,
        actionCount: res.actions.length,
        actions: res.actions,
        domesticPointsBefore: res.domesticPointsBefore,
        domesticPointsAfter: res.domesticPointsAfter,
        goldBefore: res.goldBefore,
        goldAfter: res.goldAfter,
      });
      actions.push(...res.actions);
    }
    if (res.skippedReasons.length > 0) {
      skippedReasons.push({
        cityId: res.cityId,
        cityKey: res.cityKey,
        reasons: res.skippedReasons,
      });
    }
  }

  return {
    ok: true,
    factionId: fac.id,
    factionKey: fac.key,
    enabledCities,
    executedCities,
    actions,
    skippedReasons,
  };
}

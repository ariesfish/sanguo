// Domestic economy, 9 city dimensions, two-tier monthly action pools (national strategic
// books + per-city domestic points), pop -> manpower -> conscription/assignment/disbandment,
// lightweight monthly troop upkeep, governor appointment, search/recruit split, and free
// in-city service wrappers for the 150-scale reboot ruleset.
// Pure core module: imports only from src/core/reboot/; no DOM, no three, no Node APIs.

import {
  NONE,
  clamp,
  createRng,
  previewCheck,
  resolveCheck,
} from './ruleset.js';
import {
  effStat,
  awardDomesticAction,
  computeLoyaltyCap,
  rewardOfficer,
  treatAtClinic,
  canDeploy,
  relationBonusWithRuler,
  CLINIC_COST,
  REMOVED_COMMANDS as OFFICER_REMOVED_COMMANDS,
} from './officer.js';
import {
  getOfficerEffects,
  getCityAuraEffects,
  getFactionAuraEffects,
  getHiddenCityArtifacts,
  getArtifactRecord,
  discoverHiddenArtifact,
  buyStandardItem,
  equipArtifact,
  unequipArtifact,
  transferVaultArtifact,
  sellItem,
  REMOVED_ITEM_ACTIONS,
} from './items.js';
import {
  countFormalCities,
  troopCap,
  appointOffice,
  swapOffices,
  canEnterCityGarrison,
  getCityGarrisonOfficers,
  reconcileTroopOverflow,
  MANPOWER_MAX,
} from './office.js';
import { isPassBlocking } from './mapgen.js';

// ---------- Authoritative City Dimensions, Limits & Command Cost Classes ----------

export const CITY_STAT_MIN = 0;
export const CITY_STAT_MAX = 999;
export const POP_MIN = 0;
export const POP_MAX = 99999;
export const GOLD_MAX = 999999;
export const RICE_MAX = 999999;
export { MANPOWER_MAX };

export const CITY_DEV_STATS = Object.freeze([
  'commerce',
  'agriculture',
  'flood',
  'order',
  'defense',
]);

export const CITY_DIM_KEYS = Object.freeze([
  'commerce',
  'agriculture',
  'flood',
  'order',
  'defense',
  'pop',
  'manpower',
  'gold',
  'rice',
]);

export const CITY_FACILITY_KEYS = Object.freeze(['weaponShop', 'market', 'clinic']);

// Explicitly removed classic commands / facilities / counters (no school, no study, no unnamed treasure / sellTreasure).
export const REMOVED_DOMESTIC_ACTIONS = Object.freeze([
  ...new Set([...OFFICER_REMOVED_COMMANDS, ...REMOVED_ITEM_ACTIONS, 'school', 'sell_treasure']),
]);
export const REMOVED_FACILITIES = Object.freeze(['school']);
export const REMOVED_CITY_FIELDS = Object.freeze(['treasure']);

export const STRATEGIC_BOOKS_BASE = 2;
export const STRATEGIC_BOOKS_PER_CITIES = 4;
export const STRATEGIC_BOOKS_MAX = 12;

export const DOMESTIC_POINTS_BASE = 1;
export const DOMESTIC_POINTS_FORMAL_MAX = 3;
export const DOMESTIC_POINTS_PASS_CAP = 1;
export const GOVERNOR_BONUS_POL_THRESHOLD = 110;

export const DEVELOP_GOLD_COST = 100;
export const CONSCRIPT_STEP = 500;
export const CONSCRIPT_GOLD_PER_500 = 75;
export const MIN_CITY_POP_AFTER_CONSCRIPT = 1000;

export const UPKEEP_GOLD_PER_1K = 2;
export const UPKEEP_RICE_PER_1K = 3;
export const MIN_OFFICER_MORALE = 20;
export const DEFAULT_OFFICER_MORALE = 75;

export const REWARD_GOLD_COST = 100;
export const SEARCH_GOLD_FIND_BASE = 120;
export const SEARCH_RICE_FIND_BASE = 200;

// Authoritative action cost classification matching SPEC-domestic.md.
export const COMMAND_COST_CLASS = Object.freeze({
  // National strategic command books (cost 1 strategic book, 0 domestic points)
  sortie: 'strategic',
  redeploy: 'strategic',
  transport: 'strategic',
  diplomacy_ally: 'strategic',
  diplomacy_break: 'strategic',
  diplomacy_alienate: 'strategic',
  diplomacy_entice: 'strategic',

  // Per-city domestic points (cost 1 domestic point, 0 strategic books)
  develop_commerce: 'domestic',
  develop_agriculture: 'domestic',
  develop_flood: 'domestic',
  develop_order: 'domestic',
  develop_defense: 'domestic',
  conscript: 'domestic',
  search: 'domestic',
  recruit: 'domestic',

  // Free utility / court / management actions (0 strategic books, 0 domestic points)
  assign_soldiers: 'free',
  disband_soldiers: 'free',
  buy_rice: 'free',
  sell_rice: 'free',
  buy_standard_item: 'free',
  equip_artifact: 'free',
  unequip_artifact: 'free',
  reward: 'free',
  clinic: 'free',
  appoint_office: 'free',
  swap_office: 'free',
  appoint_governor: 'free',
  set_delegation: 'free',
  appoint_inspector: 'free',
});

// ---------- Shared Lookup, Validation & RNG Helpers ----------

const finiteOr = (v, fallback = 0) => {
  if (v == null || v === '') return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
};

function isValidNonNegativeNumber(v) {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0;
}

function isValidPositiveInt(v) {
  return typeof v === 'number' && Number.isInteger(v) && v > 0;
}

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

function isPassCity(city) {
  return Boolean(city && (city.isPass === true || city.tier === 'pass'));
}

function isAliveOfficer(officer) {
  return Boolean(officer) && finiteOr(officer.hp, 100) > 0;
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

function isServingInCity(officer, city) {
  if (!isAliveOfficer(officer) || !city) return false;
  if (city.faction == null || city.faction === NONE) return false;
  return officer.faction === city.faction && officer.city === city.id;
}

function isRemovedCommand(name) {
  return typeof name === 'string' && REMOVED_DOMESTIC_ACTIONS.includes(name);
}

function wrapRng(fnOrRng) {
  if (fnOrRng && typeof fnOrRng.d100 === 'function') return fnOrRng;
  if (typeof fnOrRng === 'function' || (fnOrRng && typeof fnOrRng.next === 'function')) {
    const next = () => {
      const v = typeof fnOrRng === 'function' ? fnOrRng() : fnOrRng.next();
      return clamp(finiteOr(v, 0.5), 0, 0.999999999);
    };
    return {
      next,
      float: next,
      int: (n) => Math.floor(next() * Math.max(1, n)),
      d100: () => 1 + Math.floor(next() * 100),
    };
  }
  return null;
}

function getActiveRng(g, rngOverride = null) {
  const wrapped = wrapRng(rngOverride);
  if (wrapped) return wrapped;
  const nextSeed = ((finiteOr(g?.rngState, finiteOr(g?.seed, 189)) + 0x9e3779b9) >>> 0);
  if (g && typeof g === 'object') g.rngState = nextSeed;
  return createRng(nextSeed);
}

function nextFloat(rng) {
  if (typeof rng === 'function') return rng();
  if (rng && typeof rng.next === 'function') return rng.next();
  return 0.5;
}

function clampCityDimensions(city) {
  if (!city) return city;
  for (const k of CITY_DEV_STATS) {
    city[k] = Math.round(clamp(finiteOr(city[k], 0), CITY_STAT_MIN, CITY_STAT_MAX));
  }
  city.pop = Math.round(clamp(finiteOr(city.pop, 0), POP_MIN, POP_MAX));
  city.manpower = Math.round(clamp(finiteOr(city.manpower, 0), 0, MANPOWER_MAX));
  city.gold = Math.round(clamp(finiteOr(city.gold, 0), 0, GOLD_MAX));
  city.rice = Math.round(clamp(finiteOr(city.rice, 0), 0, RICE_MAX));
  if ('treasure' in city) delete city.treasure;
  if (city.facilities && 'school' in city.facilities) delete city.facilities.school;
  return city;
}

export function getCommandCostClass(commandName) {
  if (isRemovedCommand(commandName)) return 'removed';
  return COMMAND_COST_CLASS[commandName] ?? 'unknown';
}

// ---------- Governor Resolution & Zero-Cost Monthly Appointment ----------

export function getCityGovernor(g, cityRef) {
  const city = findCity(g, cityRef);
  if (!city || city.faction == null || city.faction === NONE) return null;

  if (city.governor != null && city.governor !== NONE) {
    const current = findOfficer(g, city.governor);
    if (isServingInCity(current, city)) return current;
  }

  // Fallback to stationed ruler, then highest effective politics officer in city.
  const garrison = getCityGarrisonOfficers(g, city);
  if (!garrison.length) return null;
  const fac = findFaction(g, city.faction);
  const ruler = fac?.ruler != null ? garrison.find((o) => o.id === fac.ruler) : null;
  if (ruler) return ruler;

  const sorted = [...garrison].sort((a, b) => {
    const depDiff = (canDeploy(b) ? 1 : 0) - (canDeploy(a) ? 1 : 0);
    if (depDiff !== 0) return depDiff;
    const polDiff = effStat(g, b, 'pol') - effStat(g, a, 'pol');
    if (polDiff !== 0) return polDiff;
    return a.id - b.id;
  });
  return sorted[0] ?? null;
}

// Province inspector lookup keyed per faction & province (supports split provinces across factions).
export function getProvinceInspectorId(g, factionId, provinceId) {
  if (factionId == null || factionId === NONE || provinceId == null) return NONE;
  const facMap = g?.provinceInspectors?.[factionId];
  if (!facMap || typeof facMap !== 'object') return NONE;
  const id = facMap[provinceId];
  return id != null ? id : NONE;
}

// Check if the owning faction's province inspector stationed in this city provides >=110 politics compensation (capped at 3 DP).
function hasInspectorPolBonus(g, city) {
  if (!city || isPassCity(city) || city.faction == null || city.faction === NONE) return false;
  const inspectorId = getProvinceInspectorId(g, city.faction, city.province);
  if (inspectorId === NONE) return false;
  const insp = findOfficer(g, inspectorId);
  if (!isServingInCity(insp, city)) return false;
  return effStat(g, insp, 'pol') >= GOVERNOR_BONUS_POL_THRESHOLD;
}

// ---------- Two-Tier Monthly Action Resources (Refresh Every Month, Never Accumulate) ----------

export function isCapitalOrProvinceSeat(city) {
  if (!city || isPassCity(city)) return false;
  return city.tier === 'capital' || city.tier === 'major';
}

// National strategic command books: min(12, 2 + floor(formalCities / 4)), passes strictly excluded.
// Eliminated factions owning 0 cities (formal or pass) return 0.
export function computeStrategicBooks(g, factionId) {
  if (factionId == null || factionId === NONE) return 0;
  const cities = toValues(g?.cities);
  const ownsAnyCity = cities.some((c) => c && c.faction === factionId);
  if (!ownsAnyCity) return 0;
  const formalCities = countFormalCities(g, factionId);
  return Math.min(
    STRATEGIC_BOOKS_MAX,
    STRATEGIC_BOOKS_BASE + Math.floor(formalCities / STRATEGIC_BOOKS_PER_CITIES),
  );
}

// Per-city domestic points:
// - Unowned cities: 0.
// - Passes: fixed 1 (cannot stack seat or governor >=110 bonuses).
// - Formal cities: min(3, 1 + (capital|major ? 1 : 0) + (governorEffPol >= 110 ? 1 : 0)).
export function computeCityDomesticPoints(g, cityRef) {
  const city = findCity(g, cityRef);
  if (!city || city.faction == null || city.faction === NONE) return 0;
  if (isPassCity(city)) return DOMESTIC_POINTS_PASS_CAP;

  let pts = DOMESTIC_POINTS_BASE;
  if (isCapitalOrProvinceSeat(city)) pts += 1;

  const gov = getCityGovernor(g, city);
  const govPol = gov ? effStat(g, gov, 'pol') : 0;
  if (govPol >= GOVERNOR_BONUS_POL_THRESHOLD || hasInspectorPolBonus(g, city)) {
    pts += 1;
  }

  return Math.min(DOMESTIC_POINTS_FORMAL_MAX, pts);
}

// Monthly refresh: strictly overwrites current pool to fresh monthly cap (never accumulates leftover points).
export function refreshFactionTurnResources(g, factionId) {
  const fac = findFaction(g, factionId);
  if (!fac) return { ok: false, code: 'missing_faction' };

  const books = computeStrategicBooks(g, fac.id);
  fac.strategicBooksMax = books;
  fac.strategicBooks = books;

  const citySummary = [];
  for (const c of toValues(g?.cities)) {
    if (!c || c.faction !== fac.id) continue;
    const gov = getCityGovernor(g, c);
    c.governor = gov ? gov.id : NONE;
    c.governorChangedThisMonth = false;
    const pts = computeCityDomesticPoints(g, c);
    c.domesticPointsMax = pts;
    c.domesticPoints = pts;
    citySummary.push({ cityId: c.id, key: c.key, domesticPoints: pts, governorId: c.governor });
  }

  return {
    ok: true,
    factionId: fac.id,
    strategicBooks: books,
    cities: citySummary,
  };
}

export function spendStrategicBook(g, factionId, amount = 1) {
  const fac = findFaction(g, factionId);
  if (!fac) return { ok: false, code: 'missing_faction' };
  if (!isValidPositiveInt(amount)) return { ok: false, code: 'invalid_amount', required: amount };
  const current = Math.max(0, Math.floor(finiteOr(fac.strategicBooks, 0)));
  if (current < amount) {
    return { ok: false, code: 'insufficient_strategic_books', available: current, required: amount };
  }
  fac.strategicBooks = current - amount;
  return { ok: true, spent: amount, remaining: fac.strategicBooks };
}

export function spendDomesticPoint(g, cityRef, amount = 1) {
  const city = findCity(g, cityRef);
  if (!city) return { ok: false, code: 'missing_city' };
  if (!isValidPositiveInt(amount)) return { ok: false, code: 'invalid_amount', required: amount };
  const current = Math.max(0, Math.floor(finiteOr(city.domesticPoints, 0)));
  if (current < amount) {
    return { ok: false, code: 'insufficient_domestic_points', available: current, required: amount };
  }
  city.domesticPoints = current - amount;
  return { ok: true, spent: amount, remaining: city.domesticPoints };
}

// Appointing a city governor costs 0 strategic books and 0 domestic points (limit: 1 change/city/month).
// Per SPEC-domestic.md ("每月刷新、不累积"), mid-month governor swaps update next month's cap and
// clamp down if capacity drops, but NEVER mint extra mid-month points (preventing artifact/redeploy DP farming).
export function appointGovernor(g, { cityId, officerId } = {}) {
  const city = findCity(g, cityId);
  const officer = findOfficer(g, officerId);
  if (!city) return { ok: false, code: 'missing_city' };
  if (!officer) return { ok: false, code: 'missing_officer' };
  if (!isAliveOfficer(officer)) return { ok: false, code: 'officer_dead' };
  if (!isServingInCity(officer, city)) return { ok: false, code: 'not_in_city' };
  if (isCityUnderSiege(g, city) || isOfficerLockedInBattle(g, officer.id)) {
    return { ok: false, code: 'locked_in_battle' };
  }

  const prevGov = getCityGovernor(g, city);
  if (prevGov && prevGov.id === officer.id) {
    city.governor = officer.id;
    return {
      ok: true,
      unchanged: true,
      cityId: city.id,
      prevGovernorId: officer.id,
      governorId: officer.id,
      domesticPoints: city.domesticPoints,
      domesticPointsMax: city.domesticPointsMax,
    };
  }
  if (city.governorChangedThisMonth === true) {
    return { ok: false, code: 'monthly_limit_reached' };
  }

  const prevMax = Math.max(0, finiteOr(city.domesticPointsMax, computeCityDomesticPoints(g, city)));
  const prevPts = Math.max(0, finiteOr(city.domesticPoints, prevMax));

  city.governor = officer.id;
  city.governorChangedThisMonth = true;

  const nextMax = computeCityDomesticPoints(g, city);
  city.domesticPointsMax = nextMax;
  city.domesticPoints = Math.min(nextMax, prevPts);

  return {
    ok: true,
    unchanged: false,
    cityId: city.id,
    prevGovernorId: prevGov?.id ?? NONE,
    governorId: officer.id,
    prevDomesticPointsMax: prevMax,
    domesticPointsMax: nextMax,
    domesticPoints: city.domesticPoints,
    takesEffectNextMonth: nextMax > prevMax,
  };
}

// ---------- Development (1 Domestic Point + Gold, 0..999 Dimensions) ----------

function resolveScopedDevBonusPct(devOutputByScope, stat) {
  if (!devOutputByScope || typeof devOutputByScope !== 'object') return 0;
  let pct = 0;
  if (devOutputByScope.all_domestic) pct += devOutputByScope.all_domestic;
  if (devOutputByScope[stat]) pct += devOutputByScope[stat];
  if ((stat === 'commerce' || stat === 'agriculture') && devOutputByScope.com_agr) {
    pct += devOutputByScope.com_agr;
  }
  if (stat === 'order' && devOutputByScope.order_dev) {
    pct += devOutputByScope.order_dev;
  }
  return pct;
}

export function developCity(g, { cityId, officerId, stat, goldCost = DEVELOP_GOLD_COST } = {}) {
  if (isRemovedCommand(stat)) return { ok: false, code: 'removed_command', command: stat };
  if (!CITY_DEV_STATS.includes(stat)) return { ok: false, code: 'invalid_stat', stat };
  if (!isValidNonNegativeNumber(goldCost)) return { ok: false, code: 'invalid_amount', goldCost };

  const city = findCity(g, cityId);
  const officer = findOfficer(g, officerId);
  if (!city) return { ok: false, code: 'missing_city' };
  if (!officer) return { ok: false, code: 'missing_officer' };
  if (!isServingInCity(officer, city)) return { ok: false, code: 'not_in_city' };
  if (isCityUnderSiege(g, city) || isOfficerLockedInBattle(g, officer.id)) {
    return { ok: false, code: 'locked_in_battle' };
  }

  clampCityDimensions(city);
  const prevVal = city[stat];
  if (prevVal >= CITY_STAT_MAX) return { ok: false, code: 'already_maxed', stat, value: prevVal };

  const cost = Math.round(goldCost);
  if (city.gold < cost) {
    return { ok: false, code: 'insufficient_gold', available: city.gold, required: cost };
  }

  const dp = spendDomesticPoint(g, city, 1);
  if (!dp.ok) return dp;

  city.gold -= cost;

  const pol = effStat(g, officer, 'pol');
  const cityAura = getCityAuraEffects(g, city);
  const { mods } = getOfficerEffects(g, officer);
  const scopedPct = resolveScopedDevBonusPct(mods.devOutputByScope, stat);
  const totalPct = (cityAura.cityDevPct ?? 0) + scopedPct;

  // Base output scales cleanly on 0..999 dimensions: pol 70 -> +26, pol 100 -> +35, pol 135 -> +46.
  const baseGain = 10 + Math.round(pol * 0.25);
  const passFactor = isPassCity(city) && stat !== 'defense' ? 0.5 : 1.0;
  const gain = Math.max(1, Math.round(baseGain * passFactor * (1 + totalPct / 100)));

  city[stat] = Math.min(CITY_STAT_MAX, prevVal + gain);
  const actualDelta = city[stat] - prevVal;

  const xpAction = stat === 'flood' || stat === 'order' || stat === 'defense' ? stat : 'develop';
  const xpResult = awardDomesticAction(officer, xpAction);

  return {
    ok: true,
    cityId: city.id,
    officerId: officer.id,
    stat,
    prevVal,
    value: city[stat],
    delta: actualDelta,
    bonusPct: totalPct,
    goldSpent: cost,
    remainingGold: city.gold,
    remainingDomesticPoints: dp.remaining,
    xpResult,
  };
}

// ---------- Population -> Manpower -> Conscription / Assignment / Disbandment ----------

// Maximum recruitable manpower pool bounded by city population & order (28% at order=0 up to 42% at order=999).
export function maxConscriptableManpower(city) {
  if (!city) return 0;
  const pop = Math.max(0, finiteOr(city.pop, 0));
  const order = clamp(finiteOr(city.order, 0), 0, CITY_STAT_MAX);
  const ratio = 0.28 + (order / CITY_STAT_MAX) * 0.14;
  return Math.min(MANPOWER_MAX, Math.floor(pop * ratio));
}

export function maxSingleConscriptAmount(g, officerIdOrObj) {
  const officer = findOfficer(g, officerIdOrObj);
  if (!officer) return CONSCRIPT_STEP;
  const lead = effStat(g, officer, 'lead');
  const cha = effStat(g, officer, 'cha');
  const raw = 1000 + Math.round((lead + cha) * 14);
  return Math.max(CONSCRIPT_STEP, Math.min(5000, Math.floor(raw / CONSCRIPT_STEP) * CONSCRIPT_STEP));
}

function computeConscriptOrderDrop(amount, cha) {
  return Math.max(2, Math.round((amount / CONSCRIPT_STEP) * (6 - Math.min(4, cha / 35))));
}

// Conscript: costs 1 domestic point + gold + city population, strictly preserving
// post-conscript manpower <= maxConscriptableManpower(post-conscript pop & order) and 500/1000 steps.
export function conscript(g, { cityId, officerId, amount = 1000 } = {}) {
  const city = findCity(g, cityId);
  const officer = findOfficer(g, officerId);
  if (!city) return { ok: false, code: 'missing_city' };
  if (!officer) return { ok: false, code: 'missing_officer' };
  if (!isServingInCity(officer, city)) return { ok: false, code: 'not_in_city' };
  if (isCityUnderSiege(g, city) || isOfficerLockedInBattle(g, officer.id)) {
    return { ok: false, code: 'locked_in_battle' };
  }

  clampCityDimensions(city);

  if (typeof amount !== 'number' || !Number.isInteger(amount) || amount < CONSCRIPT_STEP || amount % CONSCRIPT_STEP !== 0) {
    return { ok: false, code: 'invalid_step', step: CONSCRIPT_STEP, requested: amount };
  }

  const singleCap = maxSingleConscriptAmount(g, officer);
  const popAvailable = Math.max(0, city.pop - MIN_CITY_POP_AFTER_CONSCRIPT);
  if (popAvailable < CONSCRIPT_STEP) {
    return {
      ok: false,
      code: 'insufficient_pop',
      pop: city.pop,
      manpower: city.manpower,
      manpowerCap: maxConscriptableManpower(city),
    };
  }

  const affordable = Math.floor(city.gold / CONSCRIPT_GOLD_PER_500) * CONSCRIPT_STEP;
  if (affordable < CONSCRIPT_STEP) {
    return {
      ok: false,
      code: 'insufficient_gold',
      available: city.gold,
      required: CONSCRIPT_GOLD_PER_500,
    };
  }

  const cha = effStat(g, officer, 'cha');
  let candidate = Math.floor(Math.min(amount, singleCap, popAvailable, affordable) / CONSCRIPT_STEP) * CONSCRIPT_STEP;

  // Step down until post-conscript manpower strictly respects post-conscript ratio cap (accounting for pop & order drop).
  while (candidate >= CONSCRIPT_STEP) {
    const postPop = city.pop - candidate;
    const postOrder = Math.max(CITY_STAT_MIN, city.order - computeConscriptOrderDrop(candidate, cha));
    const postCap = maxConscriptableManpower({ pop: postPop, order: postOrder });
    if (city.manpower + candidate <= postCap && city.manpower + candidate <= MANPOWER_MAX) {
      break;
    }
    candidate -= CONSCRIPT_STEP;
  }

  if (candidate < CONSCRIPT_STEP) {
    return {
      ok: false,
      code: 'manpower_ratio_capped',
      pop: city.pop,
      manpower: city.manpower,
      manpowerCap: maxConscriptableManpower(city),
    };
  }

  const dp = spendDomesticPoint(g, city, 1);
  if (!dp.ok) return dp;

  const goldCost = (candidate / CONSCRIPT_STEP) * CONSCRIPT_GOLD_PER_500;
  const orderDrop = computeConscriptOrderDrop(candidate, cha);

  city.gold = Math.max(0, city.gold - goldCost);
  city.pop = Math.max(MIN_CITY_POP_AFTER_CONSCRIPT, city.pop - candidate);
  city.manpower = Math.min(MANPOWER_MAX, city.manpower + candidate);
  city.order = Math.max(CITY_STAT_MIN, city.order - orderDrop);

  const xpResult = awardDomesticAction(officer, 'recruit');

  return {
    ok: true,
    cityId: city.id,
    officerId: officer.id,
    recruited: candidate,
    goldSpent: goldCost,
    popSpent: candidate,
    orderDelta: -orderDrop,
    pop: city.pop,
    manpower: city.manpower,
    manpowerCap: maxConscriptableManpower(city),
    remainingGold: city.gold,
    remainingDomesticPoints: dp.remaining,
    xpResult,
  };
}

// Assign soldiers from city manpower to officer OR disband from officer back to city manpower (0 books, 0 domestic points).
export function assignSoldiers(g, { cityId, officerId, delta = 0, targetSoldiers = null } = {}) {
  const city = findCity(g, cityId);
  const officer = findOfficer(g, officerId);
  if (!city) return { ok: false, code: 'missing_city' };
  if (!officer) return { ok: false, code: 'missing_officer' };
  if (!isServingInCity(officer, city)) return { ok: false, code: 'not_in_city' };
  if (isCityUnderSiege(g, city) || isOfficerLockedInBattle(g, officer.id)) {
    return { ok: false, code: 'locked_in_battle' };
  }
  if (targetSoldiers != null && (typeof targetSoldiers !== 'number' || !Number.isFinite(targetSoldiers) || targetSoldiers < 0)) {
    return { ok: false, code: 'invalid_amount' };
  }
  if (targetSoldiers == null && (typeof delta !== 'number' || !Number.isFinite(delta))) {
    return { ok: false, code: 'invalid_amount' };
  }

  clampCityDimensions(city);
  const cap = troopCap(g, officer);
  const prevSoldiers = Math.max(0, Math.round(finiteOr(officer.soldiers, 0)));
  const prevManpower = city.manpower;

  const wantedDelta = targetSoldiers != null
    ? Math.round(targetSoldiers) - prevSoldiers
    : Math.round(delta);

  if (wantedDelta === 0) {
    return {
      ok: true,
      cityId: city.id,
      officerId: officer.id,
      delta: 0,
      prevSoldiers,
      soldiers: prevSoldiers,
      cap,
      prevManpower,
      manpower: prevManpower,
      discardedAboveMax: 0,
    };
  }

  if (wantedDelta > 0) {
    const room = Math.max(0, cap - prevSoldiers);
    const added = Math.min(wantedDelta, room, prevManpower);
    officer.soldiers = prevSoldiers + added;
    city.manpower = Math.max(0, prevManpower - added);
    if (officer.morale == null) officer.morale = DEFAULT_OFFICER_MORALE;
    return {
      ok: true,
      cityId: city.id,
      officerId: officer.id,
      delta: added,
      prevSoldiers,
      soldiers: officer.soldiers,
      cap,
      prevManpower,
      manpower: city.manpower,
      discardedAboveMax: 0,
    };
  }

  // Disbandment: return soldiers to city.manpower (clamped at MANPOWER_MAX, never negative).
  const removed = Math.min(prevSoldiers, -wantedDelta);
  officer.soldiers = Math.max(0, prevSoldiers - removed);
  const nextRaw = prevManpower + removed;
  city.manpower = Math.min(MANPOWER_MAX, nextRaw);
  const returnedToManpower = city.manpower - prevManpower;
  const discardedAboveMax = Math.max(0, removed - returnedToManpower);

  return {
    ok: true,
    cityId: city.id,
    officerId: officer.id,
    delta: -removed,
    prevSoldiers,
    soldiers: officer.soldiers,
    cap,
    prevManpower,
    manpower: city.manpower,
    returnedToManpower,
    discardedAboveMax,
  };
}

export function disbandSoldiers(g, { cityId, officerId, amount = null } = {}) {
  const officer = findOfficer(g, officerId);
  if (!officer) return { ok: false, code: 'missing_officer' };
  if (amount != null && !isValidNonNegativeNumber(amount)) return { ok: false, code: 'invalid_amount' };
  const current = Math.max(0, Math.round(finiteOr(officer.soldiers, 0)));
  const toRemove = amount == null ? current : Math.round(amount);
  return assignSoldiers(g, { cityId, officerId: officer.id, delta: -toRemove });
}

// ---------- Lightweight Monthly Troop Upkeep (Only Active Officer Soldiers, Manpower Pool = 0) ----------

export function estimateCityUpkeep(g, cityRef) {
  const city = findCity(g, cityRef);
  if (!city || city.faction == null || city.faction === NONE) {
    return { cityId: city?.id ?? null, activeSoldiers: 0, manpower: city?.manpower ?? 0, goldCost: 0, riceCost: 0, officers: 0 };
  }
  const garrison = getCityGarrisonOfficers(g, city);
  let activeSoldiers = 0;
  let armedCount = 0;
  for (const o of garrison) {
    const s = Math.max(0, Math.round(finiteOr(o.soldiers, 0)));
    if (s > 0) {
      activeSoldiers += s;
      armedCount += 1;
    }
  }
  const goldCost = activeSoldiers > 0 ? Math.ceil((activeSoldiers * UPKEEP_GOLD_PER_1K) / 1000) : 0;
  const riceCost = activeSoldiers > 0 ? Math.ceil((activeSoldiers * UPKEEP_RICE_PER_1K) / 1000) : 0;
  return {
    cityId: city.id,
    cityKey: city.key,
    activeSoldiers,
    manpower: Math.max(0, Math.round(finiteOr(city.manpower, 0))),
    goldCost,
    riceCost,
    officers: armedCount,
  };
}

export function estimateFactionUpkeep(g, factionId) {
  let activeSoldiers = 0;
  let goldCost = 0;
  let riceCost = 0;
  const perCity = [];
  if (factionId == null || factionId === NONE) {
    return { factionId, activeSoldiers: 0, goldCost: 0, riceCost: 0, perCity };
  }
  for (const c of toValues(g?.cities)) {
    if (!c || c.faction !== factionId) continue;
    const est = estimateCityUpkeep(g, c);
    activeSoldiers += est.activeSoldiers;
    goldCost += est.goldCost;
    riceCost += est.riceCost;
    perCity.push(est);
  }
  return { factionId, activeSoldiers, goldCost, riceCost, perCity };
}

// Deduct monthly gold & rice upkeep for active soldiers; shortages drop morale and return mild desertion to manpower.
export function applyMonthlyUpkeep(g, cityRef) {
  const city = findCity(g, cityRef);
  if (!city || city.faction == null || city.faction === NONE) {
    return { ok: false, code: 'unowned_city' };
  }
  clampCityDimensions(city);
  const est = estimateCityUpkeep(g, city);
  if (est.activeSoldiers === 0) {
    return {
      ok: true,
      cityId: city.id,
      cityKey: city.key,
      activeSoldiers: 0,
      goldDue: 0,
      riceDue: 0,
      goldPaid: 0,
      ricePaid: 0,
      goldShortfall: 0,
      riceShortfall: 0,
      shortfallRatio: 0,
      moralePenalty: 0,
      attritionReturnedToManpower: 0,
      affectedOfficers: [],
    };
  }

  const goldPaid = Math.min(city.gold, est.goldCost);
  const ricePaid = Math.min(city.rice, est.riceCost);
  const goldShortfall = est.goldCost - goldPaid;
  const riceShortfall = est.riceCost - ricePaid;

  city.gold = Math.max(0, city.gold - goldPaid);
  city.rice = Math.max(0, city.rice - ricePaid);

  const goldRatio = est.goldCost > 0 ? goldShortfall / est.goldCost : 0;
  const riceRatio = est.riceCost > 0 ? riceShortfall / est.riceCost : 0;
  const shortfallRatio = Math.min(1, Math.max(riceRatio, goldRatio * 0.7, riceRatio * 0.65 + goldRatio * 0.35));

  let moralePenalty = 0;
  let attritionReturnedToManpower = 0;
  const affectedOfficers = [];

  if (shortfallRatio > 0) {
    moralePenalty = Math.max(3, Math.round(shortfallRatio * 15));
    const attritionRate = 0.03 + shortfallRatio * 0.07;

    for (const o of getCityGarrisonOfficers(g, city)) {
      const prevSoldiers = Math.max(0, Math.round(finiteOr(o.soldiers, 0)));
      if (prevSoldiers <= 0) continue;

      // Never artificially raise an officer whose morale is already below MIN_OFFICER_MORALE.
      const prevMorale = clamp(finiteOr(o.morale, DEFAULT_OFFICER_MORALE), 0, 100);
      o.morale = Math.min(prevMorale, Math.max(MIN_OFFICER_MORALE, prevMorale - moralePenalty));

      const loss = Math.min(prevSoldiers, Math.max(50, Math.round(prevSoldiers * attritionRate)));
      o.soldiers = Math.max(0, prevSoldiers - loss);
      const prevMp = city.manpower;
      city.manpower = Math.min(MANPOWER_MAX, prevMp + loss);
      const returned = city.manpower - prevMp;
      attritionReturnedToManpower += returned;

      affectedOfficers.push({
        officerId: o.id,
        officerKey: o.key,
        moraleDelta: o.morale - prevMorale,
        soldierLoss: loss,
        returnedToManpower: returned,
      });
    }
  }

  return {
    ok: true,
    cityId: city.id,
    cityKey: city.key,
    activeSoldiers: est.activeSoldiers,
    goldDue: est.goldCost,
    riceDue: est.riceCost,
    goldPaid,
    ricePaid,
    goldShortfall,
    riceShortfall,
    shortfallRatio: Number(shortfallRatio.toFixed(4)),
    moralePenalty,
    attritionReturnedToManpower,
    affectedOfficers,
  };
}

// ---------- Search & Recruit Split (Each 1 Domestic Point, Symmetric Ruleset Checks) ----------

function officerPrefersFaction(g, officer, factionId) {
  if (!officer || factionId == null || factionId === NONE) return false;
  if (officer.preferFaction === factionId) return true;
  const fac = findFaction(g, factionId);
  if (!fac || fac.ruler == null) return false;
  const relBonus = relationBonusWithRuler(g, officer.id, fac.ruler);
  return relBonus >= 10;
}

function defaultRecruitLoyalty(g, officer, factionId) {
  const fac = findFaction(g, factionId);
  const ruler = fac?.ruler != null ? findOfficer(g, fac.ruler) : null;
  const rulerCha = ruler ? effStat(g, ruler, 'cha') : 80;
  const pref = officerPrefersFaction(g, officer, factionId) ? 10 : 0;
  const raw = Math.round(62 + rulerCha * 0.12 + pref);
  const capInfo = computeLoyaltyCap(g, { ...officer, faction: factionId, isRuler: false });
  const floor = Math.min(55, capInfo.cap);
  return Math.round(clamp(raw, floor, capInfo.cap));
}

// Search (1 domestic point, effInt main + effCha sub):
// Discovers undiscovered officers in this city (auto-join if preferring faction & room exists, else enters ronin pool),
// discovers hidden unique artifacts into city vault, or finds modest gold/rice.
export function searchCity(g, { cityId, officerId, rng = null } = {}) {
  const city = findCity(g, cityId);
  const officer = findOfficer(g, officerId);
  if (!city) return { ok: false, code: 'missing_city' };
  if (!officer) return { ok: false, code: 'missing_officer' };
  if (!isServingInCity(officer, city)) return { ok: false, code: 'not_in_city' };
  if (isCityUnderSiege(g, city) || isOfficerLockedInBattle(g, officer.id)) {
    return { ok: false, code: 'locked_in_battle' };
  }

  const dp = spendDomesticPoint(g, city, 1);
  if (!dp.ok) return dp;

  const activeRng = getActiveRng(g, rng);
  const year = finiteOr(g?.year, 189);
  const atkMain = effStat(g, officer, 'int');
  const atkSub = effStat(g, officer, 'cha');

  // 1. Check undiscovered officers eligible in this city (appearYear <= g.year)
  const undiscovered = toValues(g?.officers)
    .filter((o) => isAliveOfficer(o) && o.faction === NONE && o.city === city.id
      && o.status === 'undiscovered' && finiteOr(o.appearYear, 189) <= year)
    .sort((a, b) => a.id - b.id);

  if (undiscovered.length > 0) {
    const target = undiscovered[0];
    const check = resolveCheck({
      atkMain,
      atkSub,
      defMain: 80,
      defSub: 65,
      atkLuck: effStat(g, officer, 'luck'),
      defLuck: 75,
      base: 10,
      rng: activeRng,
    });
    if (check.success) {
      target.discovered = true;
      const prefers = officerPrefersFaction(g, target, city.faction);
      const room = canEnterCityGarrison(g, city, 1);
      if (prefers && room.ok) {
        target.faction = city.faction;
        target.city = city.id;
        target.status = 'serving';
        target.officeRank = 0;
        target.soldiers = 0;
        target.morale = DEFAULT_OFFICER_MORALE;
        target.loyalty = defaultRecruitLoyalty(g, target, city.faction);
        const xpResult = awardDomesticAction(officer, 'recruit');
        return {
          ok: true,
          found: 'officer_joined',
          officerId: target.id,
          officerKey: target.key,
          loyalty: target.loyalty,
          check,
          remainingDomesticPoints: dp.remaining,
          xpResult,
        };
      }
      target.status = 'ronin';
      const xpResult = awardDomesticAction(officer, 'recruit');
      return {
        ok: true,
        found: 'officer_discovered',
        officerId: target.id,
        officerKey: target.key,
        check,
        remainingDomesticPoints: dp.remaining,
        xpResult,
      };
    }
  }

  // 2. Check hidden unique artifacts in this city
  const hiddenArts = getHiddenCityArtifacts(g, city);
  if (hiddenArts.length > 0) {
    const check = resolveCheck({
      atkMain,
      atkSub,
      defMain: 95,
      defSub: 75,
      atkLuck: effStat(g, officer, 'luck'),
      defLuck: 75,
      base: 0,
      rng: activeRng,
    });
    if (check.success) {
      const disc = discoverHiddenArtifact(g, { cityId: city.id, rng: activeRng });
      if (disc.ok) {
        const xpResult = awardDomesticAction(officer, 'develop');
        return {
          ok: true,
          found: 'artifact',
          artifactId: disc.artifactId,
          artifactKey: disc.key,
          check,
          remainingDomesticPoints: dp.remaining,
          xpResult,
        };
      }
    }
  }

  // 3. Fallback: minor resource find (gold or rice) or nothing
  const resCheck = resolveCheck({
    atkMain,
    atkSub,
    defMain: 85,
    defSub: 70,
    atkLuck: effStat(g, officer, 'luck'),
    defLuck: 75,
    base: 5,
    rng: activeRng,
  });

  if (resCheck.success) {
    clampCityDimensions(city);
    const findGold = nextFloat(activeRng) < 0.55;
    if (findGold) {
      const rawAmt = Math.round(SEARCH_GOLD_FIND_BASE + atkMain * 1.4 + (resCheck.crit ? 100 : 0));
      const before = city.gold;
      city.gold = Math.min(GOLD_MAX, before + rawAmt);
      return {
        ok: true,
        found: 'gold',
        amount: city.gold - before,
        check: resCheck,
        remainingDomesticPoints: dp.remaining,
      };
    }
    const rawAmt = Math.round(SEARCH_RICE_FIND_BASE + atkMain * 2.2 + (resCheck.crit ? 150 : 0));
    const before = city.rice;
    city.rice = Math.min(RICE_MAX, before + rawAmt);
    return {
      ok: true,
      found: 'rice',
      amount: city.rice - before,
      check: resCheck,
      remainingDomesticPoints: dp.remaining,
    };
  }

  return {
    ok: true,
    found: 'nothing',
    check: resCheck,
    remainingDomesticPoints: dp.remaining,
  };
}

function isCityRecruitTargetReachable(g, fromCity, targetCity) {
  if (!fromCity || !targetCity) return false;
  if (fromCity.id === targetCity.id) return true;
  const neighbors = fromCity.roads ?? [];
  if (!neighbors.includes(targetCity.id)) return false;
  return targetCity.faction === fromCity.faction || targetCity.faction === NONE;
}

function buildRecruitCheckParams(g, city, officer, target) {
  const fac = findFaction(g, city.faction);
  const ruler = fac?.ruler != null ? findOfficer(g, fac.ruler) : null;
  const atkMain = effStat(g, officer, 'cha');
  const atkSub = ruler ? effStat(g, ruler, 'cha') : atkMain;

  const avgCore = (
    effStat(g, target, 'war')
    + effStat(g, target, 'lead')
    + effStat(g, target, 'int')
    + effStat(g, target, 'pol')
  ) / 4;
  const defMain = Math.round(clamp(55 + avgCore * 0.45, 65, 130));
  const defSub = effStat(g, target, 'int');

  let mod = 0;
  if (officerPrefersFaction(g, target, city.faction)) mod += 24;
  else if (target.preferFaction != null && target.preferFaction !== NONE && target.preferFaction !== city.faction) mod -= 12;

  const relWithRuler = ruler ? relationBonusWithRuler(g, target.id, ruler.id) : 0;
  if (relWithRuler < 0) mod += relWithRuler;

  const { effects } = getOfficerEffects(g, officer);
  let itemDiploBonus = 0;
  for (const e of effects) {
    if (e.effect === 'imperial_aura') continue;
    const bonus = finiteOr(e.params?.diploHitBonus, 0);
    if (bonus !== 0 && (e.params?.scope == null || e.params.scope === 'all_diplo' || e.params.scope === 'diplo_recruit')) {
      itemDiploBonus += bonus;
    }
  }
  const factionDiploBonus = finiteOr(getFactionAuraEffects(g, city.faction)?.diploHitBonus, 0);
  mod += Math.round(itemDiploBonus + factionDiploBonus);

  const hasChaAura = getCityGarrisonOfficers(g, city).some(
    (mate) => getOfficerEffects(g, mate).mods.chaAura === true,
  );
  if (hasChaAura) mod += 6;

  return {
    atkMain,
    atkSub,
    defMain,
    defSub,
    atkLuck: effStat(g, officer, 'luck'),
    defLuck: effStat(g, target, 'luck'),
    base: 5,
    mod,
  };
}

function validateRecruitRequest(g, city, officer, target) {
  if (!city) return { ok: false, code: 'missing_city' };
  if (!officer) return { ok: false, code: 'missing_officer' };
  if (!target || !isAliveOfficer(target)) return { ok: false, code: 'missing_target' };
  if (!isServingInCity(officer, city)) return { ok: false, code: 'not_in_city' };
  if (isCityUnderSiege(g, city) || isOfficerLockedInBattle(g, officer.id)) {
    return { ok: false, code: 'locked_in_battle' };
  }
  if (target.faction !== NONE || target.status !== 'ronin') {
    return { ok: false, code: 'target_not_ronin', status: target.status, faction: target.faction };
  }
  const targetCity = findCity(g, target.city);
  if (!isCityRecruitTargetReachable(g, city, targetCity)) {
    return { ok: false, code: 'target_out_of_range' };
  }
  if (isCityUnderSiege(g, targetCity)) {
    return { ok: false, code: 'locked_in_battle' };
  }
  const room = canEnterCityGarrison(g, city, 1);
  if (!room.ok) return { ok: false, code: 'garrison_full', current: room.current, cap: room.cap };
  return { ok: true };
}

export function previewRecruit(g, { cityId, officerId, targetOfficerId } = {}) {
  const city = findCity(g, cityId);
  const officer = findOfficer(g, officerId);
  const target = findOfficer(g, targetOfficerId);
  const checkReq = validateRecruitRequest(g, city, officer, target);
  if (!checkReq.ok) return checkReq;

  const params = buildRecruitCheckParams(g, city, officer, target);
  return {
    ok: true,
    ...previewCheck(params),
    params,
  };
}

// Recruit (1 domestic point): targets discovered/ronin officer in same city or adjacent friendly/unowned city.
// Failed attempt leaves target in ronin pool so player can retry with a higher-charisma envoy.
export function recruitOfficer(g, { cityId, officerId, targetOfficerId, rng = null } = {}) {
  const city = findCity(g, cityId);
  const officer = findOfficer(g, officerId);
  const target = findOfficer(g, targetOfficerId);
  const checkReq = validateRecruitRequest(g, city, officer, target);
  if (!checkReq.ok) return checkReq;

  const dp = spendDomesticPoint(g, city, 1);
  if (!dp.ok) return dp;

  const activeRng = getActiveRng(g, rng);
  const params = buildRecruitCheckParams(g, city, officer, target);
  const check = resolveCheck({ ...params, rng: activeRng });

  if (check.success) {
    target.faction = city.faction;
    target.city = city.id;
    target.status = 'serving';
    target.officeRank = 0;
    target.soldiers = 0;
    target.morale = DEFAULT_OFFICER_MORALE;
    target.loyalty = defaultRecruitLoyalty(g, target, city.faction);
    const xpResult = awardDomesticAction(officer, 'recruit');
    return {
      ok: true,
      recruited: true,
      targetOfficerId: target.id,
      targetKey: target.key,
      loyalty: target.loyalty,
      check,
      remainingDomesticPoints: dp.remaining,
      xpResult,
    };
  }

  return {
    ok: true,
    recruited: false,
    targetOfficerId: target.id,
    targetKey: target.key,
    targetRemainsRonin: true,
    check,
    remainingDomesticPoints: dp.remaining,
  };
}

// ---------- Free In-City Services (0 Strategic Books, 0 Domestic Points) ----------

// Buy/sell rice at city market (requires facilities.market === true; 0 books, 0 domestic points).
export function tradeRice(g, { cityId, mode = 'buy', goldAmount = 0, riceAmount = 0 } = {}) {
  const city = findCity(g, cityId);
  if (!city) return { ok: false, code: 'missing_city' };
  if (city.faction == null || city.faction === NONE) return { ok: false, code: 'unowned_city' };
  if (isCityUnderSiege(g, city)) return { ok: false, code: 'locked_in_battle' };
  if (!city.facilities?.market) return { ok: false, code: 'no_market' };

  clampCityDimensions(city);
  const baseRate = clamp(finiteOr(city.riceRate, 180), 100, 300);

  if (mode === 'buy') {
    if (!isValidNonNegativeNumber(goldAmount) || Math.floor(goldAmount) <= 0) {
      return { ok: false, code: 'invalid_amount' };
    }
    const spend = Math.floor(goldAmount);
    if (city.gold < spend) return { ok: false, code: 'insufficient_gold', available: city.gold, required: spend };
    const room = RICE_MAX - city.rice;
    if (room <= 0) return { ok: false, code: 'rice_full' };
    const rawRice = Math.floor((spend * baseRate) / 100);
    if (rawRice <= 0) return { ok: false, code: 'amount_too_small' };
    const gained = Math.min(room, rawRice);
    const actualGold = gained === rawRice ? spend : Math.ceil((gained * 100) / baseRate);
    city.gold = Math.max(0, city.gold - actualGold);
    city.rice = Math.min(RICE_MAX, city.rice + gained);
    return { ok: true, mode: 'buy', goldDelta: -actualGold, riceDelta: gained, gold: city.gold, rice: city.rice, rate: baseRate };
  }

  if (mode === 'sell') {
    if (!isValidNonNegativeNumber(riceAmount) || Math.floor(riceAmount) <= 0) {
      return { ok: false, code: 'invalid_amount' };
    }
    const sell = Math.floor(riceAmount);
    if (city.rice < sell) return { ok: false, code: 'insufficient_rice', available: city.rice, required: sell };
    const room = GOLD_MAX - city.gold;
    if (room <= 0) return { ok: false, code: 'gold_full' };
    const sellRate = Math.ceil(baseRate * 1.12);
    const rawGold = Math.floor((sell * 100) / sellRate);
    if (rawGold <= 0) return { ok: false, code: 'amount_too_small' };
    const gained = Math.min(room, rawGold);
    const actualRice = gained === rawGold ? sell : Math.ceil((gained * sellRate) / 100);
    city.rice = Math.max(0, city.rice - actualRice);
    city.gold = Math.min(GOLD_MAX, city.gold + gained);
    return { ok: true, mode: 'sell', goldDelta: gained, riceDelta: -actualRice, gold: city.gold, rice: city.rice, rate: sellRate };
  }

  return { ok: false, code: 'invalid_mode', mode };
}

export function rewardCityOfficer(g, { cityId, officerId, goldCost = REWARD_GOLD_COST, baseGain = 10 } = {}) {
  const city = findCity(g, cityId);
  const officer = findOfficer(g, officerId);
  if (!city) return { ok: false, code: 'missing_city' };
  if (!officer || !isServingInCity(officer, city)) return { ok: false, code: 'not_in_city' };
  if (isCityUnderSiege(g, city) || isOfficerLockedInBattle(g, officer.id)) {
    return { ok: false, code: 'locked_in_battle' };
  }
  if (!isValidNonNegativeNumber(goldCost)) return { ok: false, code: 'invalid_amount', goldCost };
  if (typeof baseGain !== 'number' || !Number.isFinite(baseGain) || baseGain <= 0) {
    return { ok: false, code: 'invalid_amount', baseGain };
  }
  clampCityDimensions(city);
  const cost = Math.round(goldCost);
  if (city.gold < cost) return { ok: false, code: 'insufficient_gold', available: city.gold, required: cost };

  const res = rewardOfficer(g, officer, baseGain);
  if (res.applied <= 0) {
    return {
      ok: false,
      code: res.capped ? 'loyalty_at_cap' : 'no_effect',
      ...res,
      gold: city.gold,
    };
  }
  city.gold = Math.max(0, city.gold - cost);
  return { ok: true, goldSpent: cost, gold: city.gold, ...res };
}

export function healOfficerAtCityClinic(g, { cityId, officerId, cost = CLINIC_COST } = {}) {
  const city = findCity(g, cityId);
  const officer = findOfficer(g, officerId);
  if (!city) return { ok: false, code: 'missing_city' };
  if (!officer || !isServingInCity(officer, city)) return { ok: false, code: 'not_in_city' };
  if (!city.facilities?.clinic) return { ok: false, code: 'no_clinic' };
  if (isCityUnderSiege(g, city) || isOfficerLockedInBattle(g, officer.id)) {
    return { ok: false, code: 'locked_in_battle' };
  }
  if (!isValidNonNegativeNumber(cost)) return { ok: false, code: 'invalid_amount', cost };
  clampCityDimensions(city);
  const res = treatAtClinic(officer, city.gold, { cost: Math.round(cost) });
  if (!res.treated) return { ok: false, code: res.reason, ...res };
  city.gold = res.remainingGold;
  return { ok: true, ...res };
}

export function buyCityStandardItem(g, { cityId, officerId, itemId } = {}) {
  const city = findCity(g, cityId);
  const officer = findOfficer(g, officerId);
  if (!city) return { ok: false, code: 'missing_city' };
  if (!officer || !isServingInCity(officer, city)) return { ok: false, code: 'not_in_city' };
  return buyStandardItem(g, { cityId: city.id, officerId: officer.id, itemId });
}

export function equipCityArtifact(g, { cityId, officerId, artifactId } = {}) {
  return equipArtifact(g, { cityId, officerId, artifactId });
}

export function unequipCityArtifact(g, { cityId, officerId, slot } = {}) {
  return unequipArtifact(g, { cityId, officerId, slot });
}

export function appointCityOffice(g, { factionId = null, officerId, rank } = {}) {
  return appointOffice(g, { factionId, officerId, rank });
}

export function swapCityOffices(g, { factionId = null, officerAId, officerBId } = {}) {
  return swapOffices(g, { factionId, officerAId, officerBId });
}

export function attemptRemovedDomesticAction(actionName, g = null, itemId = null) {
  if (!isRemovedCommand(actionName)) {
    return { ok: false, code: 'not_a_removed_command', command: actionName };
  }
  if ((actionName === 'sellTreasure' || actionName === 'sell_treasure') && g && itemId != null) {
    return sellItem(g, itemId);
  }
  return {
    ok: false,
    code: 'removed_command',
    command: actionName,
  };
}

// ---------- Strategic Logistics (1 Strategic Book, Friendly Road Connectivity & Pass Blocking) ----------

export function hasFriendlySupplyPath(g, fromCityRef, toCityRef, factionId) {
  const start = findCity(g, fromCityRef);
  const end = findCity(g, toCityRef);
  if (!start || !end) return false;
  if (start.id === end.id) return start.faction === factionId;
  if (start.faction !== factionId || end.faction !== factionId) return false;

  const visited = new Set([start.id]);
  const queue = [start];
  let head = 0;
  while (head < queue.length) {
    const cur = queue[head++];
    for (const nextId of cur.roads ?? []) {
      if (visited.has(nextId)) continue;
      const next = findCity(g, nextId);
      if (!next) continue;
      if (isPassBlocking(next, factionId)) continue;
      if (next.faction !== factionId) continue;
      if (next.id === end.id) return true;
      visited.add(next.id);
      queue.push(next);
    }
  }
  return false;
}

// Redeploy an officer (and their active soldiers) to another connected friendly city (1 strategic book).
export function redeployOfficer(g, { officerId, fromCityId, toCityId } = {}) {
  const officer = findOfficer(g, officerId);
  const fromCity = findCity(g, fromCityId ?? officer?.city);
  const toCity = findCity(g, toCityId);
  if (!officer) return { ok: false, code: 'missing_officer' };
  if (!fromCity || !toCity) return { ok: false, code: 'missing_city' };
  if (fromCity.id === toCity.id) return { ok: false, code: 'same_city' };
  if (!isServingInCity(officer, fromCity)) return { ok: false, code: 'not_in_city' };
  if (toCity.faction !== fromCity.faction) return { ok: false, code: 'wrong_faction' };
  if (isCityUnderSiege(g, fromCity) || isCityUnderSiege(g, toCity) || isOfficerLockedInBattle(g, officer.id)) {
    return { ok: false, code: 'locked_in_battle' };
  }
  if (!hasFriendlySupplyPath(g, fromCity, toCity, fromCity.faction)) {
    return { ok: false, code: 'no_friendly_path' };
  }
  const room = canEnterCityGarrison(g, toCity, 1);
  if (!room.ok) return { ok: false, code: 'garrison_full', current: room.current, cap: room.cap };

  const sb = spendStrategicBook(g, fromCity.faction, 1);
  if (!sb.ok) return sb;

  officer.city = toCity.id;
  if (fromCity.governor === officer.id) {
    const nextGov = getCityGovernor(g, fromCity);
    fromCity.governor = nextGov ? nextGov.id : NONE;
  }
  // Recompute fromCity's domestic point cap so losing a >=110 pol governor/inspector immediately clamps down.
  const nextFromMax = computeCityDomesticPoints(g, fromCity);
  fromCity.domesticPointsMax = nextFromMax;
  fromCity.domesticPoints = Math.min(nextFromMax, finiteOr(fromCity.domesticPoints, nextFromMax));

  if (toCity.governor == null || toCity.governor === NONE) {
    toCity.governor = officer.id;
  }
  // Update toCity max without minting mid-month bonus points (takes effect on next monthly refresh).
  toCity.domesticPointsMax = computeCityDomesticPoints(g, toCity);
  reconcileTroopOverflow(g, officer);

  return {
    ok: true,
    officerId: officer.id,
    fromCityId: fromCity.id,
    toCityId: toCity.id,
    remainingStrategicBooks: sb.remaining,
  };
}

// Transport gold, rice, manpower, and/or a vaulted artifact between connected friendly cities (1 strategic book).
export function transportResources(g, {
  fromCityId,
  toCityId,
  gold = 0,
  rice = 0,
  manpower = 0,
  artifactId = null,
} = {}) {
  const fromCity = findCity(g, fromCityId);
  const toCity = findCity(g, toCityId);
  if (!fromCity || !toCity) return { ok: false, code: 'missing_city' };
  if (fromCity.id === toCity.id) return { ok: false, code: 'same_city' };
  if (fromCity.faction == null || fromCity.faction === NONE || fromCity.faction !== toCity.faction) {
    return { ok: false, code: 'wrong_faction' };
  }
  if (isCityUnderSiege(g, fromCity) || isCityUnderSiege(g, toCity)) {
    return { ok: false, code: 'locked_in_battle' };
  }
  if (!isValidNonNegativeNumber(gold) || !isValidNonNegativeNumber(rice) || !isValidNonNegativeNumber(manpower)) {
    return { ok: false, code: 'invalid_amount' };
  }
  if (!hasFriendlySupplyPath(g, fromCity, toCity, fromCity.faction)) {
    return { ok: false, code: 'no_friendly_path' };
  }

  clampCityDimensions(fromCity);
  clampCityDimensions(toCity);

  const gAmt = Math.floor(gold);
  const rAmt = Math.floor(rice);
  const mAmt = Math.floor(manpower);

  if (gAmt === 0 && rAmt === 0 && mAmt === 0 && artifactId == null) {
    return { ok: false, code: 'empty_transport' };
  }
  if (gAmt > fromCity.gold) return { ok: false, code: 'insufficient_gold' };
  if (rAmt > fromCity.rice) return { ok: false, code: 'insufficient_rice' };
  if (mAmt > fromCity.manpower) return { ok: false, code: 'insufficient_manpower' };

  const movedGold = Math.min(gAmt, GOLD_MAX - toCity.gold);
  const movedRice = Math.min(rAmt, RICE_MAX - toCity.rice);
  const movedManpower = Math.min(mAmt, MANPOWER_MAX - toCity.manpower);

  if (movedGold === 0 && movedRice === 0 && movedManpower === 0 && artifactId == null) {
    return { ok: false, code: 'destination_full' };
  }

  // Pre-validate artifact ownership in fromCity's vault before spending a strategic book.
  if (artifactId != null) {
    const rec = getArtifactRecord(g, artifactId);
    if (!rec || rec.holderType !== 'city' || rec.holderId !== fromCity.id) {
      return { ok: false, code: 'artifact_not_in_vault' };
    }
  }

  const sb = spendStrategicBook(g, fromCity.faction, 1);
  if (!sb.ok) return sb;

  let artifactResult = null;
  if (artifactId != null) {
    artifactResult = transferVaultArtifact(g, {
      artifactId,
      fromCityId: fromCity.id,
      toCityId: toCity.id,
    });
    if (!artifactResult.ok) {
      const fac = findFaction(g, fromCity.faction);
      if (fac) fac.strategicBooks = (fac.strategicBooks ?? 0) + 1;
      return artifactResult;
    }
  }

  fromCity.gold -= movedGold;
  toCity.gold += movedGold;
  fromCity.rice -= movedRice;
  toCity.rice += movedRice;
  fromCity.manpower -= movedManpower;
  toCity.manpower += movedManpower;

  return {
    ok: true,
    fromCityId: fromCity.id,
    toCityId: toCity.id,
    moved: { gold: movedGold, rice: movedRice, manpower: movedManpower },
    artifactResult,
    remainingStrategicBooks: sb.remaining,
  };
}

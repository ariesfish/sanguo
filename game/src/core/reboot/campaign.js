// Reboot campaign state initializer, monthly strategic cycle, rescaled taxes/harvest/pop growth,
// 0-999 flood/order disaster & rebellion curves, monthly health/illness settlement, auto-join &
// natural lifespan (respecting ageless option), structured monthly reports, and rescaled unification
// scoring & talent-depletion loss condition.
// Pure core module: imports only from src/core/reboot/; no DOM, no three, no Node APIs.

import {
  RULESET_ID,
  SCHEMA_VERSION,
  NONE,
  clamp,
  createRng,
} from './ruleset.js';
import {
  createOfficerState,
  effStat,
  addMerit,
  awardDomesticAction,
  computeLoyaltyCap,
  resetMonthlyCounters,
  tickMonthlyHealth,
} from './officer.js';
import {
  initArtifactState,
  bindItemBonusProvider,
  getCityAuraEffects,
  getOfficerIllnessReducePct,
  handleOfficerNaturalDeath,
  handleFactionFall,
} from './items.js';
import {
  countFormalCities,
  bindOfficeEquipmentHook,
  resetMonthlyOfficeChanges,
  releaseOffice,
  releaseFactionOfficesOnFall,
  canEnterCityGarrison,
  reclaimExcessOffices,
  MANPOWER_MAX,
} from './office.js';
import {
  unificationTalentScore,
  talentFailureThreshold,
} from './mapgen.js';
import {
  CITY_STAT_MIN,
  CITY_STAT_MAX,
  POP_MIN,
  POP_MAX,
  GOLD_MAX,
  RICE_MAX,
  DEFAULT_OFFICER_MORALE,
  getCityGovernor,
  maxConscriptableManpower,
  refreshFactionTurnResources,
  applyMonthlyUpkeep,
} from './domestic.js';
import { tickDiplomacyMonthly } from './diplomacy.js';

export const TAX_MONTHS = Object.freeze([2, 8]); // March (2) and September (8) in 0-indexed months
export const HARVEST_MONTH = 8; // September (8)
export const POP_GROWTH_MONTH = 0; // January (0)
export const DROUGHT_MONTHS = Object.freeze([4, 5, 6]); // May-July
export const FLOOD_MONTHS = Object.freeze([5, 6, 7]); // June-August
export const REBELLION_ORDER_THRESHOLD = 450;
export const REPORT_HISTORY_LIMIT = 24;

const finiteOr = (v, fallback = 0) => {
  if (v == null || v === '') return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
};

function nextFloat(rng) {
  if (typeof rng === 'function') return rng();
  if (rng && typeof rng.next === 'function') return rng.next();
  return 0.5;
}

function advanceCampaignRng(g, rngOverride = null) {
  if (rngOverride && (typeof rngOverride === 'function' || typeof rngOverride.next === 'function')) {
    return rngOverride;
  }
  const nextSeed = ((finiteOr(g?.rngState, finiteOr(g?.seed, 189)) + 0x9e3779b9) >>> 0);
  if (g && typeof g === 'object') g.rngState = nextSeed;
  return createRng(nextSeed);
}

function isPassCity(city) {
  return Boolean(city && (city.isPass === true || city.tier === 'pass'));
}

function isAliveOfficer(o) {
  return Boolean(o) && finiteOr(o.hp, 100) > 0;
}

// Re-binds non-serializable runtime hooks after JSON save/load.
export function rebindCampaignHooks(g) {
  if (!g || typeof g !== 'object') return g;
  bindItemBonusProvider(g);
  bindOfficeEquipmentHook(g);
  return g;
}

// ---------- Campaign Initialization from game/data/reboot/*.json ----------

export function createRebootCampaign(data, options = {}) {
  const scenario = data?.scenario ?? {};
  const startYear = Math.floor(finiteOr(options.year ?? scenario.year, 189));
  const startMonth = ((Math.floor(finiteOr(options.month ?? scenario.month, 0)) % 12) + 12) % 12;
  const seed = (Math.floor(finiteOr(options.seed, 189)) >>> 0) || 189;
  const playerFactionId = options.playerFactionId ?? 4; // Default Liu Bei

  const controlMap = new Map();
  for (const cc of scenario.cityControl ?? []) {
    controlMap.set(cc.cityId, cc.faction);
  }

  const cities = (data?.cities ?? []).map((c) => {
    const init = c.init ?? {};
    const fac = controlMap.has(c.id) ? controlMap.get(c.id) : (init.faction ?? NONE);
    const facilities = {
      weaponShop: Boolean(c.facilities?.weaponShop),
      market: Boolean(c.facilities?.market),
      clinic: Boolean(c.facilities?.clinic),
    };
    return {
      id: c.id,
      key: c.key,
      province: c.province,
      tier: c.tier,
      isPass: Boolean(c.isPass || c.tier === 'pass'),
      lon: c.lon,
      lat: c.lat,
      terrain: c.terrain,
      roads: [...(c.roads ?? [])],
      facilities,
      faction: fac,
      commerce: Math.round(clamp(finiteOr(init.commerce, 100), CITY_STAT_MIN, CITY_STAT_MAX)),
      agriculture: Math.round(clamp(finiteOr(init.agriculture, 100), CITY_STAT_MIN, CITY_STAT_MAX)),
      flood: Math.round(clamp(finiteOr(init.flood, 100), CITY_STAT_MIN, CITY_STAT_MAX)),
      order: Math.round(clamp(finiteOr(init.order, 400), CITY_STAT_MIN, CITY_STAT_MAX)),
      defense: Math.round(clamp(finiteOr(init.defense, 300), CITY_STAT_MIN, CITY_STAT_MAX)),
      pop: Math.round(clamp(finiteOr(init.pop, 10000), POP_MIN, POP_MAX)),
      manpower: Math.round(clamp(finiteOr(init.manpower, 3000), 0, MANPOWER_MAX)),
      gold: Math.round(clamp(finiteOr(init.gold, 1000), 0, GOLD_MAX)),
      rice: Math.round(clamp(finiteOr(init.rice, 3000), 0, RICE_MAX)),
      riceRate: 180,
      governor: NONE,
      governorChangedThisMonth: false,
      domesticPoints: 0,
      domesticPointsMax: 0,
      warTornMonths: 0,
      delegation: {
        enabled: false,
        policy: 'balanced',
        locks: {},
      },
    };
  });

  const scenarioFactionMap = new Map();
  for (const sf of scenario.factions ?? []) {
    scenarioFactionMap.set(sf.id, sf);
  }

  const factions = (data?.factions ?? []).map((f) => {
    const sf = scenarioFactionMap.get(f.id);
    return {
      id: f.id,
      key: f.key,
      ruler: sf?.ruler ?? f.ruler,
      capital: sf?.capital ?? f.capital,
      successors: [...(sf?.successors ?? f.successors ?? [])],
      color: f.color,
      isPlayer: f.id === playerFactionId,
      alive: cities.some((c) => c.faction === f.id),
      strategicBooks: 0,
      strategicBooksMax: 0,
      reputation: 100,
    };
  });

  const startMap = new Map();
  for (const so of scenario.startingOfficers ?? []) {
    startMap.set(so.officerId, so);
  }
  const autoJoinMap = new Map();
  for (const aj of scenario.autoJoinQueue ?? []) {
    autoJoinMap.set(aj.officerId, aj);
  }

  const officers = (data?.officers ?? []).map((tpl) => {
    const startRec = startMap.get(tpl.id);
    const autoRec = autoJoinMap.get(tpl.id);
    const o = createOfficerState(tpl, { loyalty: startRec ? 85 : 75 });
    o.entryMode = tpl.entryMode ?? 'search';
    o.appearYear = finiteOr(tpl.appearYear, startYear);
    o.deathYear = finiteOr(tpl.deathYear, startYear + 45);
    o.initCity = tpl.initCity ?? null;
    o.isRuler = false;
    o.morale = DEFAULT_OFFICER_MORALE;
    o.officeChangedThisMonth = false;
    o.foughtThisMonth = false;

    if (startRec || (tpl.entryMode === 'starting' && tpl.initFaction !== NONE)) {
      o.faction = startRec ? startRec.faction : tpl.initFaction;
      o.city = startRec ? startRec.city : tpl.initCity;
      o.officeRank = startRec ? startRec.officeRank : (tpl.initOfficeRank ?? 0);
      o.soldiers = startRec ? startRec.soldiers : (tpl.initSoldiers ?? 0);
      o.status = 'serving';
      o.discovered = true;
      o.preferFaction = o.faction;
    } else if (autoRec || tpl.entryMode === 'auto_join') {
      o.faction = NONE;
      o.city = null;
      o.officeRank = 0;
      o.soldiers = 0;
      o.status = 'future';
      o.discovered = false;
      o.preferFaction = autoRec ? autoRec.faction : (tpl.initFaction ?? NONE);
    } else {
      o.faction = NONE;
      o.city = tpl.initCity ?? null;
      o.officeRank = 0;
      o.soldiers = 0;
      o.preferFaction = NONE;
      o.discovered = false;
      o.status = o.appearYear <= startYear ? 'undiscovered' : 'future';
    }
    return o;
  });

  const provinces = (data?.provinces ?? []).map((p) => ({
    id: p.id,
    key: p.key,
    cities: [...(p.cities ?? [])],
  }));

  const g = {
    ruleset: RULESET_ID,
    schemaVersion: SCHEMA_VERSION,
    scenarioId: scenario.id ?? '189_coalition',
    year: startYear,
    month: startMonth,
    turn: 1,
    seed,
    rngState: seed,
    playerFactionId,
    options: {
      difficulty: finiteOr(options.difficulty, 1),
      ageless: Boolean(options.ageless),
      noBattleDeath: Boolean(options.noBattleDeath),
    },
    inBattle: false,
    activeBattle: null,
    provinces,
    // Keyed per faction -> provinceId -> officerId so multiple factions can appoint inspectors in split provinces.
    provinceInspectors: {},
    cities,
    factions,
    officers,
    relations: (data?.relations ?? []).map((r) => ({ ...r })),
    diplomacy: {
      alliances: [],
      breachPenalty: {},
      pairBreachPenalty: {},
      alienateResistance: {},
      enticeResistance: {},
    },
    officeLog: [],
    reports: [],
    ended: null,
  };

  initArtifactState(g, data?.items ?? []);
  bindOfficeEquipmentHook(g);

  // Enforce SPEC-officer.md ruler & subordinate loyalty invariants after artifact hooks are bound:
  // rulers strictly start with isRuler=true and loyalty=100; subordinates clamp <= computeLoyaltyCap.
  const rulerIdSet = new Set(factions.filter((f) => f.alive && f.ruler != null).map((f) => f.ruler));
  for (const o of g.officers) {
    if (o.status !== 'serving' || o.faction === NONE) continue;
    if (rulerIdSet.has(o.id)) {
      o.isRuler = true;
      o.loyalty = 100;
    } else {
      o.isRuler = false;
      const cap = computeLoyaltyCap(g, o).cap;
      o.loyalty = Math.min(o.loyalty, cap);
    }
  }

  // Assign initial city governors and compute opening month's two-tier resources.
  for (const f of g.factions) {
    if (f.alive) refreshFactionTurnResources(g, f.id);
  }

  return g;
}

// ---------- Rescaled Taxes, Harvest, Population Growth & 0-999 Disaster/Rebellion Curves ----------

export function computeCityTaxGold(city) {
  if (!city || city.faction == null || city.faction === NONE) return 0;
  const commerce = clamp(finiteOr(city.commerce, 0), 0, CITY_STAT_MAX);
  const pop = clamp(finiteOr(city.pop, 0), 0, POP_MAX);
  const order = clamp(finiteOr(city.order, 0), 0, CITY_STAT_MAX);
  const base = 120 + commerce * 2.2 + (pop / 1000) * 18;
  const orderMult = 0.65 + (order / CITY_STAT_MAX) * 0.55;
  const passMult = isPassCity(city) ? 0.35 : 1.0;
  return Math.max(10, Math.round(base * orderMult * passMult));
}

export function computeCityHarvestRice(city) {
  if (!city || city.faction == null || city.faction === NONE) return 0;
  const agri = clamp(finiteOr(city.agriculture, 0), 0, CITY_STAT_MAX);
  const pop = clamp(finiteOr(city.pop, 0), 0, POP_MAX);
  const order = clamp(finiteOr(city.order, 0), 0, CITY_STAT_MAX);
  const base = 300 + agri * 5.5 + (pop / 1000) * 42;
  const orderMult = 0.70 + (order / CITY_STAT_MAX) * 0.45;
  const passMult = isPassCity(city) ? 0.35 : 1.0;
  return Math.max(20, Math.round(base * orderMult * passMult));
}

export const RICE_RATE_MIN = 110;
export const RICE_RATE_MAX = 260;

// Dynamic seasonal + local supply/disaster rice market rate (rice per 100 gold).
// Higher rate = cheaper rice (good time to buy); lower rate = dearer rice (good time to sell).
export function computeTargetRiceRate(city, month = 0, { hadDisaster = false } = {}) {
  const m = ((Math.floor(finiteOr(month, 0)) % 12) + 12) % 12;
  let base = 182;
  if (m === 8 || m === 9 || m === 10) base = 220; // Autumn harvest surplus
  else if (m >= 3 && m <= 6) base = 145; // Spring/summer lean season
  else if (m === 7) base = 158; // Pre-harvest tightness

  let mod = 0;
  if (hadDisaster || finiteOr(city?.warTornMonths, 0) > 0) mod -= 22;
  const rice = Math.max(0, finiteOr(city?.rice, 3000));
  if (rice > 12000) mod += 14;
  else if (rice < 1500) mod -= 18;

  return Math.round(clamp(base + mod, RICE_RATE_MIN, RICE_RATE_MAX));
}

export function computeAnnualPopGrowth(city) {
  if (!city) return 0;
  const pop = clamp(finiteOr(city.pop, 0), 0, POP_MAX);
  if (pop <= 0 || pop >= POP_MAX) return 0;
  const order = clamp(finiteOr(city.order, 0), 0, CITY_STAT_MAX);
  const agri = clamp(finiteOr(city.agriculture, 0), 0, CITY_STAT_MAX);
  const warPenalty = finiteOr(city.warTornMonths, 0) > 0 ? 0.025 : 0;
  const recoveryBonus = !isPassCity(city) && pop < 22000
    ? ((22000 - pop) / 22000) * 0.045
    : 0;
  const rate = Math.max(
    0,
    0.035 + (order / CITY_STAT_MAX) * 0.035 + (agri / CITY_STAT_MAX) * 0.020 + recoveryBonus - warPenalty,
  );
  const capForCity = isPassCity(city) ? Math.min(POP_MAX, 18000) : POP_MAX;
  if (pop >= capForCity) return 0;
  const delta = Math.round(pop * rate);
  return Math.min(capForCity - pop, Math.max(0, delta));
}

// 0-999 flood curve: never grants 100% absolute immunity even at flood === 999 (leaves residual risk & 10% damage floor).
export function disasterRiskAndDamage(city, kind = 'flood') {
  const flood = clamp(finiteOr(city?.flood, 0), 0, CITY_STAT_MAX);
  const norm = flood / CITY_STAT_MAX;
  const chance = Number((0.11 - 0.094 * norm).toFixed(4));
  const severity = Number((1.0 - 0.90 * norm).toFixed(4));
  return { kind, chance, severity };
}

// 0-999 order curve: military passes are exempt from civilian uprisings; formal cities have 0 risk at order >= 450.
export function rebellionRisk(city) {
  if (!city || city.faction == null || city.faction === NONE || isPassCity(city)) return 0;
  const order = clamp(finiteOr(city.order, 0), 0, CITY_STAT_MAX);
  if (order >= REBELLION_ORDER_THRESHOLD) return 0;
  const deficit = (REBELLION_ORDER_THRESHOLD - order) / REBELLION_ORDER_THRESHOLD;
  return Number((0.02 + deficit * 0.16).toFixed(4));
}

function applyDisasterToCity(city, kind) {
  const { severity } = disasterRiskAndDamage(city, kind);
  const riceLoss = Math.round(city.rice * 0.18 * severity);
  const popLoss = Math.round(city.pop * 0.04 * severity);
  const agriLoss = Math.round(40 * severity);
  const floodWear = Math.max(10, Math.round(35 * (0.4 + 0.6 * severity)));

  city.rice = Math.max(0, city.rice - riceLoss);
  city.pop = Math.max(POP_MIN, city.pop - popLoss);
  city.agriculture = Math.max(CITY_STAT_MIN, city.agriculture - agriLoss);
  city.flood = Math.max(CITY_STAT_MIN, city.flood - floodWear);

  return {
    cityId: city.id,
    cityKey: city.key,
    kind,
    severity,
    riceLoss,
    popLoss,
    agriLoss,
    floodWear,
  };
}

function applyRebellionToCity(city) {
  const deficit = Math.max(0, REBELLION_ORDER_THRESHOLD - clamp(finiteOr(city.order, 0), 0, CITY_STAT_MAX));
  const scale = 0.4 + (deficit / REBELLION_ORDER_THRESHOLD) * 0.6;
  const goldLoss = Math.round(city.gold * 0.14 * scale);
  const riceLoss = Math.round(city.rice * 0.12 * scale);
  const popLoss = Math.round(city.pop * 0.03 * scale);
  const commerceLoss = Math.round(30 * scale);

  city.gold = Math.max(0, city.gold - goldLoss);
  city.rice = Math.max(0, city.rice - riceLoss);
  city.pop = Math.max(POP_MIN, city.pop - popLoss);
  city.commerce = Math.max(CITY_STAT_MIN, city.commerce - commerceLoss);
  city.order = Math.max(CITY_STAT_MIN, city.order - Math.round(25 * scale));

  return {
    cityId: city.id,
    cityKey: city.key,
    goldLoss,
    riceLoss,
    popLoss,
    commerceLoss,
  };
}

// ---------- Succession, Faction Fall Cleanup & Annual Auto-Join / Natural Lifespan ----------

function pickHeirForFaction(g, factionId, deceasedId) {
  const fac = g.factions.find((f) => f.id === factionId);
  const serving = g.officers.filter(
    (o) => isAliveOfficer(o) && o.id !== deceasedId && o.faction === factionId && o.status === 'serving',
  );
  if (!serving.length) return null;

  // Respect historical successor priority table from factions.json first.
  for (const succId of fac?.successors ?? []) {
    const match = serving.find((o) => o.id === succId);
    if (match) return match;
  }

  serving.sort((a, b) => {
    const rankDiff = (b.officeRank ?? 0) - (a.officeRank ?? 0);
    if (rankDiff !== 0) return rankDiff;
    const chaDiff = effStat(g, b, 'cha') - effStat(g, a, 'cha');
    if (chaDiff !== 0) return chaDiff;
    return a.id - b.id;
  });
  return serving[0] ?? null;
}

function findJoinCityForFaction(g, factionId) {
  const fac = g.factions.find((f) => f.id === factionId);
  if (!fac || !fac.alive) return null;
  const capCity = g.cities.find((c) => c.id === fac.capital && c.faction === factionId);
  if (capCity && canEnterCityGarrison(g, capCity, 1).ok) return capCity;
  const formal = g.cities.find((c) => c.faction === factionId && !isPassCity(c) && canEnterCityGarrison(g, c, 1).ok);
  if (formal) return formal;
  return g.cities.find((c) => c.faction === factionId && canEnterCityGarrison(g, c, 1).ok) ?? null;
}

function cleanUpFallenFaction(g, factionId) {
  const fac = g.factions.find((f) => f.id === factionId);
  // Snapshot cities BEFORE handleFactionFall clears city.faction to NONE.
  const ownedCities = g.cities.filter((c) => c.faction === factionId);

  releaseFactionOfficesOnFall(g, factionId);
  handleFactionFall(g, { factionId });

  for (const c of ownedCities) {
    c.faction = NONE;
    c.governor = NONE;
    c.governorChangedThisMonth = false;
    c.domesticPoints = 0;
    c.domesticPointsMax = 0;
  }

  for (const o of g.officers) {
    if (!o) continue;
    if (o.faction === factionId) {
      o.faction = NONE;
      o.isRuler = false;
      o.officeRank = 0;
      o.soldiers = 0;
      if (isAliveOfficer(o) && o.status !== 'future') o.status = 'ronin';
    }
  }

  if (fac) {
    fac.alive = false;
    fac.ruler = NONE;
    fac.strategicBooks = 0;
    fac.strategicBooksMax = 0;
  }

  if (g.provinceInspectors && factionId in g.provinceInspectors) {
    delete g.provinceInspectors[factionId];
  }
  if (Array.isArray(g.diplomacy?.alliances)) {
    g.diplomacy.alliances = g.diplomacy.alliances.filter((a) => a.a !== factionId && a.b !== factionId);
  }
  if (g.diplomacy?.breachPenalty && factionId in g.diplomacy.breachPenalty) {
    delete g.diplomacy.breachPenalty[factionId];
  }
  if (g.diplomacy?.pairBreachPenalty && typeof g.diplomacy.pairBreachPenalty === 'object') {
    for (const k of Object.keys(g.diplomacy.pairBreachPenalty)) {
      const [a, b] = k.split(':').map(Number);
      if (a === factionId || b === factionId) delete g.diplomacy.pairBreachPenalty[k];
    }
  }
  for (const map of [g.diplomacy?.alienateResistance, g.diplomacy?.enticeResistance]) {
    if (!map || typeof map !== 'object') continue;
    const prefix = `${factionId}:`;
    for (const k of Object.keys(map)) {
      if (k.startsWith(prefix)) delete map[k];
    }
  }
}

function settleAnnualOfficers(g, rng) {
  const arrivals = [];
  const unlocked = [];
  const deaths = [];
  const successions = [];

  for (const o of g.officers) {
    if (!isAliveOfficer(o)) continue;

    // 1. Unlock future officers whose appearYear has arrived
    if (o.status === 'future' && finiteOr(o.appearYear, 189) <= g.year) {
      if (o.entryMode === 'auto_join') {
        const targetCity = findJoinCityForFaction(g, o.preferFaction);
        if (targetCity) {
          o.faction = o.preferFaction;
          o.city = targetCity.id;
          o.status = 'serving';
          o.discovered = true;
          o.officeRank = 0;
          o.soldiers = 0;
          o.morale = DEFAULT_OFFICER_MORALE;
          const cap = computeLoyaltyCap(g, o).cap;
          o.loyalty = Math.min(90, cap);
          arrivals.push({ officerId: o.id, key: o.key, factionId: o.faction, cityId: targetCity.id, mode: 'auto_join' });
        } else {
          // Preferred faction fell or all cities full: enter world as discovered ronin at faction's historical capital or initCity.
          const prefFac = g.factions.find((f) => f.id === o.preferFaction);
          const fallbackId = prefFac?.capital ?? o.initCity ?? 0;
          const fallbackCity = g.cities.find((c) => c.id === fallbackId) ?? g.cities[0];
          o.faction = NONE;
          o.city = fallbackCity ? fallbackCity.id : 0;
          o.status = 'ronin';
          o.discovered = true;
          arrivals.push({ officerId: o.id, key: o.key, factionId: NONE, cityId: o.city, mode: 'ronin_fallback' });
        }
      } else {
        o.status = 'undiscovered';
        if (o.city == null) o.city = o.initCity ?? 0;
        unlocked.push({ officerId: o.id, key: o.key, cityId: o.city });
      }
      continue;
    }

    // 2. Natural lifespan check (completely skipped when ageless option is enabled)
    if (!g.options?.ageless && o.status !== 'future' && g.year >= finiteOr(o.deathYear, 9999)) {
      const overdue = g.year - o.deathYear;
      const deathProb = clamp(0.28 + overdue * 0.18, 0.28, 0.95);
      if (nextFloat(rng) < deathProb) {
        const prevFac = o.faction;
        const prevCityId = o.city;
        const prevCity = g.cities.find((c) => c.id === prevCityId);
        const wasRuler = prevFac !== NONE && g.factions.some((f) => f.id === prevFac && f.ruler === o.id);

        // Return active troops of naturally deceased officer to friendly city manpower before zeroing soldiers.
        const soldiersBefore = Math.max(0, Math.round(finiteOr(o.soldiers, 0)));
        let returnedManpower = 0;
        if (soldiersBefore > 0 && prevCity && prevFac !== NONE && prevCity.faction === prevFac) {
          const prevMp = prevCity.manpower;
          prevCity.manpower = Math.min(MANPOWER_MAX, prevMp + soldiersBefore);
          returnedManpower = prevCity.manpower - prevMp;
        }
        o.soldiers = 0;

        // Release office & clear artifacts safely.
        releaseOffice(g, o, { reason: 'death', reconcileOverflow: false });
        handleOfficerNaturalDeath(g, { officerId: o.id, cityId: prevCityId });
        o.hp = 0;
        o.status = 'dead';
        o.isRuler = false;

        // Clear dead officer from inspector table if appointed.
        if (prevFac !== NONE && g.provinceInspectors?.[prevFac]) {
          for (const [provId, inspId] of Object.entries(g.provinceInspectors[prevFac])) {
            if (inspId === o.id) delete g.provinceInspectors[prevFac][provId];
          }
        }

        deaths.push({
          officerId: o.id,
          key: o.key,
          factionId: prevFac,
          cityId: prevCityId,
          returnedManpower,
          cause: 'natural_lifespan',
        });

        if (wasRuler) {
          const fac = g.factions.find((f) => f.id === prevFac);
          const heir = pickHeirForFaction(g, prevFac, o.id);
          if (fac && heir) {
            fac.ruler = heir.id;
            heir.isRuler = true;
            heir.loyalty = 100;
            successions.push({ factionId: prevFac, oldRulerId: o.id, newRulerId: heir.id, fell: false });
          } else if (fac) {
            cleanUpFallenFaction(g, prevFac);
            successions.push({ factionId: prevFac, oldRulerId: o.id, newRulerId: NONE, fell: true });
          }
        }

        if (prevCity && isPassCity(prevCity) && prevCity.faction !== NONE) {
          const hasRemaining = g.officers.some(
            (m) => m && m.id !== o.id && isAliveOfficer(m) && m.faction === prevCity.faction && m.city === prevCity.id,
          );
          if (!hasRemaining) {
            prevCity.faction = NONE;
            prevCity.governor = NONE;
            prevCity.domesticPoints = 0;
            prevCity.domesticPointsMax = 0;
          }
        }
        continue;
      }
    }

    if (o.status === 'serving' && o.faction !== NONE && !o.isRuler) {
      addMerit(o, 20);
    }
  }

  return { arrivals, unlocked, deaths, successions };
}

// ---------- Rescaled Unification Victory, Talent Score & Talent-Depletion Loss ----------

export function evaluateCampaignOutcome(g) {
  const totalOfficers = Math.max(1, g?.officers?.length ?? 0);
  const formalCities = (g?.cities ?? []).filter((c) => !isPassCity(c));
  const totalFormalCities = formalCities.length;

  for (const f of g?.factions ?? []) {
    f.alive = (g.cities ?? []).some((c) => c.faction === f.id);
  }

  const aliveFactions = (g?.factions ?? []).filter((f) => f.alive);
  const aliveOfficers = (g?.officers ?? []).filter((o) => isAliveOfficer(o) && o.status !== 'future');
  const aliveServing = aliveOfficers.filter((o) => o.faction !== NONE && o.status === 'serving').length;

  // Unification requires a single surviving faction owning ALL formal cities (unowned cities & rival-held passes block victory).
  if (aliveFactions.length === 1 && totalFormalCities > 0) {
    const sole = aliveFactions[0];
    const ownedFormal = countFormalCities(g, sole.id);
    if (ownedFormal === totalFormalCities) {
      const talentScore = unificationTalentScore(aliveServing, totalOfficers);
      const speedBonus = clamp(Math.round(100 - Math.max(0, (g.turn ?? 1) - 24) * 0.5), 40, 100);
      const totalScore = Math.round(talentScore * 0.65 + speedBonus * 0.35);
      return {
        ended: true,
        outcome: sole.id === g.playerFactionId ? 'victory_unification' : 'defeat_rival_unified',
        winnerFactionId: sole.id,
        formalCitiesOwned: ownedFormal,
        totalFormalCities,
        aliveServing,
        totalOfficers,
        talentScore,
        speedBonus,
        totalScore,
      };
    }
  }

  // Talent depletion failure line: alive officers available across the realm drop below threshold (e.g. 36 for 300 officers).
  const minTalent = talentFailureThreshold(totalOfficers);
  const aliveIncludingFuture = (g?.officers ?? []).filter((o) => isAliveOfficer(o)).length;
  if (aliveIncludingFuture < minTalent) {
    return {
      ended: true,
      outcome: 'defeat_talent_depletion',
      winnerFactionId: NONE,
      aliveTotal: aliveIncludingFuture,
      threshold: minTalent,
      totalOfficers,
    };
  }

  const playerFac = (g?.factions ?? []).find((f) => f.id === g.playerFactionId);
  if (playerFac && !playerFac.alive) {
    return {
      ended: true,
      outcome: 'defeat_eliminated',
      winnerFactionId: NONE,
      playerFactionId: g.playerFactionId,
    };
  }

  return {
    ended: false,
    outcome: 'ongoing',
    aliveFactions: aliveFactions.length,
    aliveOfficers: aliveIncludingFuture,
    talentDepletionThreshold: minTalent,
  };
}

// ---------- Monthly Strategic Cycle & Structured Report ----------

export function advanceMonth(g, { rng = null } = {}) {
  const activeRng = advanceCampaignRng(g, rng);

  // 1. Settle ending month's governor monthly politics XP BEFORE resetting monthly XP counters for the new month.
  const governorXpReports = [];
  for (const city of g.cities) {
    if (city.faction === NONE) continue;
    const gov = getCityGovernor(g, city);
    if (gov && isAliveOfficer(gov)) {
      const xp = awardDomesticAction(gov, 'governor_month');
      if (xp.ok && xp.gainedXp > 0) {
        governorXpReports.push({ cityId: city.id, officerId: gov.id, gainedXp: xp.gainedXp, statDelta: xp.statDelta });
      }
    }
  }

  // 2. Advance calendar & reset per-officer monthly counters for the fresh incoming month.
  const prevYear = g.year;
  const nextMonth = (g.month + 1) % 12;
  const yearChanged = nextMonth === 0;
  g.month = nextMonth;
  if (yearChanged) g.year += 1;
  g.turn = (g.turn ?? 1) + 1;

  for (const o of g.officers) {
    resetMonthlyCounters(o);
  }
  resetMonthlyOfficeChanges(g);

  // 3. Tick down alliances & monthly diplomacy decay (breachPenalty + alienateResistance)
  const expiredAlliances = [];
  if (Array.isArray(g.diplomacy?.alliances)) {
    const kept = [];
    for (const a of g.diplomacy.alliances) {
      const left = Math.floor(finiteOr(a.monthsLeft, 0)) - 1;
      if (left > 0) kept.push({ ...a, monthsLeft: left });
      else expiredAlliances.push({ ...a, monthsLeft: 0 });
    }
    g.diplomacy.alliances = kept;
  }
  const diplomacyDecay = tickDiplomacyMonthly(g);

  // 4. Annual auto-join & natural lifespan settlement (January) BEFORE health ticks & upkeep so deceased officers never get health events.
  const annual = yearChanged
    ? settleAnnualOfficers(g, activeRng)
    : { arrivals: [], unlocked: [], deaths: [], successions: [] };

  const upkeepReports = [];
  const taxReports = [];
  const harvestReports = [];
  const populationReports = [];
  const disasterReports = [];
  const rebellionReports = [];

  for (const city of g.cities) {
    if (finiteOr(city.warTornMonths, 0) > 0) city.warTornMonths -= 1;

    if (city.faction === NONE) {
      if (g.month === POP_GROWTH_MONTH) {
        const delta = computeAnnualPopGrowth(city);
        if (delta > 0) {
          city.pop = Math.min(POP_MAX, city.pop + delta);
          populationReports.push({ cityId: city.id, cityKey: city.key, delta, pop: city.pop });
        }
      }
      continue;
    }

    // 5a. Seasonal taxes (March & September) & autumn harvest (September) land BEFORE monthly upkeep deduction.
    if (TAX_MONTHS.includes(g.month)) {
      const tax = computeCityTaxGold(city);
      const before = city.gold;
      city.gold = Math.min(GOLD_MAX, before + tax);
      taxReports.push({ cityId: city.id, cityKey: city.key, factionId: city.faction, goldGain: city.gold - before });
    }

    if (g.month === HARVEST_MONTH) {
      const harvest = computeCityHarvestRice(city);
      const before = city.rice;
      city.rice = Math.min(RICE_MAX, before + harvest);
      harvestReports.push({ cityId: city.id, cityKey: city.key, factionId: city.faction, riceGain: city.rice - before });
    }

    // 5b. Lightweight monthly troop upkeep
    const upk = applyMonthlyUpkeep(g, city);
    if (upk.ok && (upk.activeSoldiers > 0 || upk.shortfallRatio > 0)) {
      upkeepReports.push(upk);
    }

    // 5c. Annual population growth (January) + peacetime over-cap manpower demobilization to civilians
    if (g.month === POP_GROWTH_MONTH) {
      const delta = computeAnnualPopGrowth(city);
      let returnedPop = 0;
      const mpCap = maxConscriptableManpower(city);
      if (!isPassCity(city) && finiteOr(city.warTornMonths, 0) === 0 && finiteOr(city.manpower, 0) > mpCap) {
        const excessMp = Math.floor((city.manpower - mpCap) * 0.25);
        const popRoom = Math.max(0, POP_MAX - (city.pop + delta));
        returnedPop = Math.min(excessMp, popRoom);
        if (returnedPop > 0) city.manpower = Math.max(0, city.manpower - returnedPop);
      }
      const totalGain = delta + returnedPop;
      if (totalGain > 0) {
        city.pop = Math.min(POP_MAX, city.pop + totalGain);
        populationReports.push({ cityId: city.id, cityKey: city.key, factionId: city.faction, delta: totalGain, pop: city.pop });
      }
    }

    // 5d. Seasonal drought/flood (0-999 flood curve; overlap months 5-6 select balanced drought vs flood without shadowing)
    const inDrought = DROUGHT_MONTHS.includes(g.month);
    const inFlood = FLOOD_MONTHS.includes(g.month);
    let hadDisaster = false;
    if (inDrought || inFlood) {
      let chosenKind = inDrought ? 'drought' : 'flood';
      if (inDrought && inFlood) {
        const floodWeight = city.terrain === 'river' ? 0.65 : 0.5;
        chosenKind = nextFloat(activeRng) < floodWeight ? 'flood' : 'drought';
      }
      const { chance } = disasterRiskAndDamage(city, chosenKind);
      if (nextFloat(activeRng) < chance) {
        disasterReports.push(applyDisasterToCity(city, chosenKind));
        hadDisaster = true;
      }
    }

    // 5e. Civilian rebellion check (0-999 order curve; passes exempt)
    const rebChance = rebellionRisk(city);
    if (rebChance > 0 && nextFloat(activeRng) < rebChance) {
      rebellionReports.push(applyRebellionToCity(city));
    }

    // 5f. Monthly seasonal + local supply/disaster rice market rate update
    const curRate = clamp(finiteOr(city.riceRate, 180), RICE_RATE_MIN, RICE_RATE_MAX);
    const targetRate = computeTargetRiceRate(city, g.month, { hadDisaster });
    const jitter = Math.round((nextFloat(activeRng) - 0.5) * 24);
    city.riceRate = Math.round(clamp(curRate * 0.45 + (targetRate + jitter) * 0.55, RICE_RATE_MIN, RICE_RATE_MAX));
  }

  // 6. Monthly wound recovery & illness check for all alive active/ronin officers (zero age coupling)
  const healthReports = [];
  const cityAuraCache = new Map();
  const auraOfCity = (cid) => {
    if (cid == null || cid === NONE) return { cityRecoveryPct: 0 };
    if (!cityAuraCache.has(cid)) cityAuraCache.set(cid, getCityAuraEffects(g, cid));
    return cityAuraCache.get(cid);
  };

  for (const o of g.officers) {
    if (!isAliveOfficer(o) || o.status === 'future') continue;
    const fought = Boolean(o.foughtThisMonth);
    o.foughtThisMonth = false;
    const cityAura = o.faction !== NONE ? auraOfCity(o.city) : { cityRecoveryPct: 0 };
    const itemIllnessReducePct = getOfficerIllnessReducePct(g, o, { month: g.month });
    const hRes = tickMonthlyHealth(o, {
      month: g.month,
      foughtThisMonth: fought,
      itemRecoveryBoostPct: cityAura.cityRecoveryPct ?? 0,
      itemIllnessReducePct,
      rng: activeRng,
    });
    if (hRes.event !== 'none' || hRes.hpDelta !== 0) {
      healthReports.push({
        officerId: o.id,
        officerKey: o.key,
        factionId: o.faction,
        cityId: o.city,
        ...hRes,
      });
    }
  }

  // 7. Refresh two-tier action resources for all surviving factions & reclaim any excess offices
  const resourcesRefreshed = [];
  for (const f of g.factions) {
    f.alive = g.cities.some((c) => c.faction === f.id);
    if (!f.alive) {
      f.strategicBooks = 0;
      f.strategicBooksMax = 0;
      continue;
    }
    reclaimExcessOffices(g, f.id);
    resourcesRefreshed.push(refreshFactionTurnResources(g, f.id));
  }

  // 8. Evaluate victory / defeat outcome
  const outcome = evaluateCampaignOutcome(g);
  if (outcome.ended && !g.ended) {
    g.ended = outcome;
  }

  const report = {
    turn: g.turn,
    prevYear,
    year: g.year,
    month: g.month,
    yearChanged,
    upkeep: upkeepReports,
    taxes: taxReports,
    harvest: harvestReports,
    population: populationReports,
    disasters: disasterReports,
    rebellions: rebellionReports,
    health: healthReports,
    governorXp: governorXpReports,
    arrivals: annual.arrivals,
    unlocked: annual.unlocked,
    deaths: annual.deaths,
    successions: annual.successions,
    expiredAlliances,
    diplomacyDecay,
    resourcesRefreshed,
    outcome,
  };

  if (!Array.isArray(g.reports)) g.reports = [];
  g.reports.push(report);
  if (g.reports.length > REPORT_HISTORY_LIMIT) {
    g.reports.splice(0, g.reports.length - REPORT_HISTORY_LIMIT);
  }

  return report;
}

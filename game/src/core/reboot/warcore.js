// Strategic sortie, road/pass blocking, empty city/pass capture, vacating-pass revert,
// field retreat, and post-battle settlement (XP, wounds, artifact looting, capture, office
// reclamation, formal-city devastation vs pass exemption, and faction fall) for the reboot ruleset.
// Pure core module: imports only from src/core/reboot/; zero DOM, zero three, zero Node APIs, zero CJK.

import {
  NONE,
  clamp,
  createRng,
} from './ruleset.js';
import {
  effStat,
  awardBattleAction,
  applyBattleWound,
  resetBattleCounters,
  canBeCaptured,
  computeLoyaltyCap,
} from './officer.js';
import {
  getOfficerEffects,
  lootBattleArtifacts,
  handleOfficerCapture,
  handleOfficerRonin,
  seizeCityVault,
  handleFactionFall,
  validateArtifactInvariants,
} from './items.js';
import {
  BATTLE_DEPLOY_CAP,
  garrisonCapOf,
  getCityGarrisonOfficers,
  canEnterCityGarrison,
  selectBattleDefenders,
  validateSortieDeployment,
  reclaimExcessOffices,
  releaseOffice,
  releaseFactionOfficesOnFall,
  isFactionRuler,
  reconcileTroopOverflow,
} from './office.js';
import {
  approachFromCoords,
  isPassBlocking,
} from './mapgen.js';
import {
  CITY_STAT_MIN,
  POP_MIN,
  GOLD_MAX,
  RICE_MAX,
  DEFAULT_OFFICER_MORALE,
  spendStrategicBook,
  getCityGovernor,
  computeCityDomesticPoints,
} from './domestic.js';
import {
  computeDailyRice,
  createFieldBattle,
  getAliveUnits,
} from './field.js';

export const WAR_TORN_MONTHS = 6;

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

function isPassCity(city) {
  return Boolean(city && (city.isPass === true || city.tier === 'pass'));
}

function isAliveOfficer(o) {
  return Boolean(o) && finiteOr(o.hp, 100) > 0;
}

function getActiveRng(g, rngOverride = null) {
  if (rngOverride && typeof rngOverride.d100 === 'function') return rngOverride;
  if (rngOverride && (typeof rngOverride === 'function' || typeof rngOverride.next === 'function')) {
    const next = () => clamp(finiteOr(typeof rngOverride === 'function' ? rngOverride() : rngOverride.next(), 0.5), 0, 0.999999999);
    return {
      next,
      int: (n) => Math.floor(next() * Math.max(1, Math.floor(finiteOr(n, 1)))),
      d100: () => 1 + Math.floor(next() * 100),
      state: () => 0,
    };
  }
  const nextSeed = ((finiteOr(g?.rngState, finiteOr(g?.seed, 189)) + 0x9e3779b9) >>> 0);
  if (g && typeof g === 'object') g.rngState = nextSeed;
  return createRng(nextSeed);
}

function bfsPath(g, startId, goalId, canTransitIntermediate) {
  const visited = new Set([startId]);
  const prev = new Map();
  const queue = [startId];
  let head = 0;

  while (head < queue.length) {
    const curId = queue[head++];
    const cur = findCity(g, curId);
    if (!cur) continue;
    for (const nextId of cur.roads ?? []) {
      if (visited.has(nextId)) continue;
      if (nextId === goalId) {
        const path = [goalId];
        let p = curId;
        while (p != null) {
          path.unshift(p);
          p = prev.get(p) ?? null;
        }
        return path;
      }
      const nextCity = findCity(g, nextId);
      if (!nextCity) continue;
      if (!canTransitIntermediate(nextCity)) continue;
      visited.add(nextId);
      prev.set(nextId, curId);
      queue.push(nextId);
    }
  }
  return null;
}

function syncCityGovernorAndPoints(g, city) {
  if (!city) return;
  if (city.faction == null || city.faction === NONE) {
    city.governor = NONE;
    city.domesticPoints = 0;
    city.domesticPointsMax = 0;
    return;
  }
  const gov = getCityGovernor(g, city);
  city.governor = gov ? gov.id : NONE;
  const maxPts = computeCityDomesticPoints(g, city);
  city.domesticPointsMax = maxPts;
  city.domesticPoints = Math.min(Math.max(0, finiteOr(city.domesticPoints, 0)), maxPts);
}

// ---------- Road & Pass Blocking Validation ----------

// Verifies road adjacency/transit path and enforces isPassBlocking(city, factionId):
// cannot bypass an enemy-held pass; own-held or unowned passes permit transit/entry.
export function canMarchRoute(g, { fromCityId, toCityId, factionId = null } = {}) {
  const fromCity = findCity(g, fromCityId);
  const toCity = findCity(g, toCityId);
  if (!fromCity || !toCity) return { ok: false, code: 'missing_city', path: [], blockedBy: null };
  if (fromCity.id === toCity.id) return { ok: false, code: 'same_city', path: [fromCity.id], blockedBy: null };

  const fac = factionId != null ? factionId : fromCity.faction;
  if (fac == null || fac === NONE) return { ok: false, code: 'unowned_source', path: [], blockedBy: null };

  // Direct road neighbor: entering/attacking toCity directly never bypasses an intermediate pass.
  if ((fromCity.roads ?? []).includes(toCity.id)) {
    return {
      ok: true,
      code: null,
      direct: true,
      path: [fromCity.id, toCity.id],
      viaPasses: [],
      blockedBy: null,
    };
  }

  // Multi-hop march: intermediate nodes must be friendly cities/passes OR unowned passes (never enemy-held pass or hostile city).
  const validPath = bfsPath(g, fromCity.id, toCity.id, (node) => {
    if (isPassBlocking(node, fac)) return false;
    if (node.faction === fac) return true;
    return isPassCity(node) && node.faction === NONE;
  });

  if (validPath) {
    const viaPasses = validPath
      .slice(1, -1)
      .filter((cid) => isPassCity(findCity(g, cid)));
    return {
      ok: true,
      code: null,
      direct: false,
      path: validPath,
      viaPasses,
      blockedBy: null,
    };
  }

  // Check unrestricted shortest road path to report whether an enemy-held pass is blocking transit.
  const shortest = bfsPath(g, fromCity.id, toCity.id, () => true);
  if (shortest) {
    for (const cid of shortest.slice(1, -1)) {
      const node = findCity(g, cid);
      if (node && isPassBlocking(node, fac)) {
        return {
          ok: false,
          code: 'blocked_by_pass',
          direct: false,
          path: [],
          shortestPath: shortest,
          blockedBy: node.id,
          blockedByKey: node.key,
        };
      }
    }
  }

  return {
    ok: false,
    code: 'no_route',
    direct: false,
    path: [],
    shortestPath: shortest ?? [],
    blockedBy: null,
  };
}

// ---------- Vacated Pass Reversion ----------

// Per SPEC-military.md: if an owned pass has 0 garrison officers left, it reverts to unowned
// (faction = NONE, governor = NONE) so it no longer blocks transit.
export function checkEmptyPassRevert(g, cityId) {
  const city = findCity(g, cityId);
  if (!city) return { reverted: false, cityId: null, isPass: false };
  if (!isPassCity(city)) {
    return { reverted: false, cityId: city.id, cityKey: city.key, isPass: false, faction: city.faction };
  }
  if (city.faction == null || city.faction === NONE) {
    city.governor = NONE;
    return { reverted: false, cityId: city.id, cityKey: city.key, isPass: true, faction: NONE };
  }
  if (g?.inBattle === true && g.activeBattle?.cityId === city.id) {
    return { reverted: false, code: 'in_battle', cityId: city.id, cityKey: city.key, isPass: true, faction: city.faction };
  }

  const garrison = getCityGarrisonOfficers(g, city);
  if (garrison.length > 0) {
    return {
      reverted: false,
      cityId: city.id,
      cityKey: city.key,
      isPass: true,
      faction: city.faction,
      garrisonCount: garrison.length,
    };
  }

  const prevFaction = city.faction;
  city.faction = NONE;
  city.governor = NONE;
  city.domesticPoints = 0;
  city.domesticPointsMax = 0;

  return {
    reverted: true,
    cityId: city.id,
    cityKey: city.key,
    isPass: true,
    prevFaction,
    faction: NONE,
  };
}

// ---------- Retreat Destination & Faction Cleanup Helpers ----------

function findRetreatCityForFaction(g, originCity, factionId, { preferredCityId = null } = {}) {
  if (factionId == null || factionId === NONE) return null;

  if (preferredCityId != null) {
    const pref = findCity(g, preferredCityId);
    if (pref && pref.id !== originCity?.id && pref.faction === factionId && canEnterCityGarrison(g, pref, 1).ok) {
      return pref;
    }
  }

  // First prefer directly adjacent friendly cities with room (fewest garrison officers first).
  const directCandidates = [];
  for (const nid of originCity?.roads ?? []) {
    const c = findCity(g, nid);
    if (!c || c.faction !== factionId) continue;
    const room = canEnterCityGarrison(g, c, 1);
    if (room.ok) directCandidates.push({ city: c, current: room.current });
  }
  if (directCandidates.length > 0) {
    directCandidates.sort((a, b) => (a.current - b.current) || (a.city.id - b.city.id));
    return directCandidates[0].city;
  }

  // Next BFS through non-blocked friendly / unowned-pass routes to any friendly city with room.
  if (originCity) {
    const visited = new Set([originCity.id]);
    const queue = [originCity.id];
    let head = 0;
    while (head < queue.length) {
      const cid = queue[head++];
      const cur = findCity(g, cid);
      for (const nid of cur?.roads ?? []) {
        if (visited.has(nid)) continue;
        visited.add(nid);
        const next = findCity(g, nid);
        if (!next || isPassBlocking(next, factionId)) continue;
        if (next.faction === factionId) {
          if (canEnterCityGarrison(g, next, 1).ok) return next;
          queue.push(nid);
        } else if (isPassCity(next) && next.faction === NONE) {
          queue.push(nid);
        }
      }
    }
  }

  return null;
}

function pickHeirForFaction(g, factionId, excludeId = null) {
  const fac = findFaction(g, factionId);
  const serving = toValues(g?.officers).filter(
    (o) => isAliveOfficer(o) && o.id !== excludeId && o.faction === factionId && o.status === 'serving',
  );
  if (!serving.length) return null;

  for (const succId of fac?.successors ?? []) {
    const match = serving.find((o) => o.id === succId);
    if (match) return match;
  }
  serving.sort((a, b) => {
    const rDiff = (b.officeRank ?? 0) - (a.officeRank ?? 0);
    if (rDiff !== 0) return rDiff;
    const cDiff = effStat(g, b, 'cha') - effStat(g, a, 'cha');
    if (cDiff !== 0) return cDiff;
    return a.id - b.id;
  });
  return serving[0] ?? null;
}

function hasActiveAlliance(g, facA, facB) {
  if (facA == null || facB == null || facA === NONE || facB === NONE || facA === facB) return false;
  const list = g?.diplomacy?.alliances;
  if (!Array.isArray(list)) return false;
  return list.some(
    (rec) => rec && finiteOr(rec.monthsLeft, 0) > 0
      && ((rec.a === facA && rec.b === facB) || (rec.a === facB && rec.b === facA)),
  );
}

function clearFactionExternalRefs(g, factionId) {
  if (factionId == null || factionId === NONE) return;
  if (g?.provinceInspectors && Object.hasOwn(g.provinceInspectors, factionId)) {
    delete g.provinceInspectors[factionId];
  }
  if (Array.isArray(g?.diplomacy?.alliances)) {
    g.diplomacy.alliances = g.diplomacy.alliances.filter(
      (a) => a && a.a !== factionId && a.b !== factionId,
    );
  }
  if (g?.diplomacy?.breachPenalty && Object.hasOwn(g.diplomacy.breachPenalty, factionId)) {
    delete g.diplomacy.breachPenalty[factionId];
  }
  if (g?.diplomacy?.pairBreachPenalty && typeof g.diplomacy.pairBreachPenalty === 'object') {
    for (const k of Object.keys(g.diplomacy.pairBreachPenalty)) {
      const [a, b] = k.split(':').map(Number);
      if (a === factionId || b === factionId) delete g.diplomacy.pairBreachPenalty[k];
    }
  }
  for (const map of [g?.diplomacy?.alienateResistance, g?.diplomacy?.enticeResistance]) {
    if (!map || typeof map !== 'object') continue;
    const prefix = `${factionId}:`;
    for (const k of Object.keys(map)) {
      if (k.startsWith(prefix)) delete map[k];
    }
  }
}

function scrubOfficerFromInspectors(g, officerId) {
  if (officerId == null || !g?.provinceInspectors || typeof g.provinceInspectors !== 'object') return;
  for (const facMap of Object.values(g.provinceInspectors)) {
    if (!facMap || typeof facMap !== 'object') continue;
    for (const [provId, inspId] of Object.entries(facMap)) {
      if (inspId === officerId) delete facMap[provId];
    }
  }
}

function reconcileFactionTroopOverflows(g, factionIds) {
  const facSet = new Set(factionIds.filter((fid) => fid != null && fid !== NONE));
  if (facSet.size === 0) return;
  for (const o of toValues(g?.officers)) {
    if (!isAliveOfficer(o)) continue;
    if (!facSet.has(o.faction) || o.status !== 'serving') continue;
    reconcileTroopOverflow(g, o);
  }
}

function settleFactionSurvival(g, factionId, { conquerorCityId = null } = {}) {
  const fac = findFaction(g, factionId);
  if (!fac) return { fallen: false, succession: null, reclaimedOffices: null };

  const ownedCities = toValues(g?.cities).filter((c) => c && c.faction === factionId);
  if (ownedCities.length === 0) {
    releaseFactionOfficesOnFall(g, factionId);
    handleFactionFall(g, { factionId, conquerorCityId });
    for (const o of toValues(g?.officers)) {
      if (!o || o.faction !== factionId) continue;
      o.faction = NONE;
      o.isRuler = false;
      o.officeRank = 0;
      o.soldiers = 0;
      if (isAliveOfficer(o) && o.status !== 'future') o.status = 'ronin';
    }
    fac.alive = false;
    fac.ruler = NONE;
    fac.strategicBooks = 0;
    fac.strategicBooksMax = 0;
    clearFactionExternalRefs(g, factionId);
    return { fallen: true, succession: null, reclaimedOffices: null };
  }

  // Check ruler survival & succession if ruler died or left faction.
  const ruler = fac.ruler != null && fac.ruler !== NONE ? findOfficer(g, fac.ruler) : null;
  let succession = null;
  if (!ruler || !isAliveOfficer(ruler) || ruler.faction !== factionId || ruler.status !== 'serving') {
    const heir = pickHeirForFaction(g, factionId, ruler?.id ?? null);
    if (heir) {
      fac.ruler = heir.id;
      heir.isRuler = true;
      heir.loyalty = 100;
      succession = { factionId, oldRulerId: ruler?.id ?? NONE, newRulerId: heir.id, fell: false };
    } else {
      // No living officers left to hold the faction -> cities revert unowned and faction falls.
      const fallbackOwnerMap = Object.fromEntries(ownedCities.map((c) => [c.id, NONE]));
      releaseFactionOfficesOnFall(g, factionId);
      handleFactionFall(g, { factionId, conquerorCityId, cityNewOwners: fallbackOwnerMap });
      for (const c of ownedCities) {
        c.faction = NONE;
        syncCityGovernorAndPoints(g, c);
      }
      fac.alive = false;
      fac.ruler = NONE;
      fac.strategicBooks = 0;
      fac.strategicBooksMax = 0;
      clearFactionExternalRefs(g, factionId);
      return { fallen: true, succession: { factionId, oldRulerId: ruler?.id ?? NONE, newRulerId: NONE, fell: true }, reclaimedOffices: null };
    }
  }

  // Relocate capital if the surviving faction lost its former capital.
  if (!ownedCities.some((c) => c.id === fac.capital)) {
    const curRuler = fac.ruler != null && fac.ruler !== NONE ? findOfficer(g, fac.ruler) : null;
    const rulerCityId = curRuler?.city ?? null;
    const formalOwned = ownedCities.filter((c) => !isPassCity(c));
    const pool = formalOwned.length > 0 ? formalOwned : ownedCities;
    const nextCap = pool.find((c) => c.id === rulerCityId)
      ?? [...pool].sort((a, b) => (finiteOr(b.pop, 0) - finiteOr(a.pop, 0)) || (a.id - b.id))[0];
    if (nextCap) fac.capital = nextCap.id;
  }

  const reclaimedOffices = reclaimExcessOffices(g, factionId);
  return { fallen: false, succession, reclaimedOffices };
}

function relocateUnarmedOfficers(g, officers, originCity, factionId) {
  const relocated = [];
  const ronin = [];
  for (const o of officers) {
    o.city = NONE;
  }
  for (const o of officers) {
    const dest = findRetreatCityForFaction(g, originCity, factionId);
    if (dest) {
      o.city = dest.id;
      syncCityGovernorAndPoints(g, dest);
      relocated.push({ officerId: o.id, cityId: dest.id });
    } else {
      releaseOffice(g, o, { reason: 'ronin', reconcileOverflow: false });
      handleOfficerRonin(g, { officerId: o.id, cityId: originCity.id });
      scrubOfficerFromInspectors(g, o.id);
      o.status = 'ronin';
      o.soldiers = 0;
      o.isRuler = false;
      ronin.push(o.id);
    }
  }
  return { relocated, ronin };
}

// ---------- Launch Sortie (Empty Capture or Live 32x19 Field Battle) ----------

export function launchSortie(g, {
  fromCityId,
  toCityId,
  officerIds = [],
  commanderId = null,
  riceCarried = null,
  goldCarried = 0,
  weatherOverride = null,
  windDirOverride = null,
  rng = null,
} = {}) {
  if (!g) return { ok: false, code: 'missing_game' };
  if (g.inBattle === true) return { ok: false, code: 'battle_in_progress' };

  const fromCity = findCity(g, fromCityId);
  const toCity = findCity(g, toCityId);
  if (!fromCity || !toCity) return { ok: false, code: 'missing_city' };
  if (fromCity.id === toCity.id) return { ok: false, code: 'same_city' };

  const attackerFaction = fromCity.faction;
  if (attackerFaction == null || attackerFaction === NONE) return { ok: false, code: 'unowned_source' };
  if (toCity.faction === attackerFaction) return { ok: false, code: 'cannot_attack_own_city' };
  if (toCity.faction !== NONE && hasActiveAlliance(g, attackerFaction, toCity.faction)) {
    return { ok: false, code: 'target_faction_allied', targetFaction: toCity.faction };
  }

  // 1. Validate road route & pass blocking.
  const route = canMarchRoute(g, {
    fromCityId: fromCity.id,
    toCityId: toCity.id,
    factionId: attackerFaction,
  });
  if (!route.ok) return { ok: false, code: route.code, route };

  // 2. Validate sortie roster (<=10 officers, soldiers <= troopCap, deployable health, stationed in fromCity).
  const deployCheck = validateSortieDeployment(g, {
    cityId: fromCity.id,
    officerIds,
    commanderId,
  });
  if (!deployCheck.ok) {
    return { ok: false, code: deployCheck.code, errors: deployCheck.errors };
  }

  // 3. Validate carried rice, gold, and strategic book availability before any state mutation.
  const defaultRice = Math.min(fromCity.rice, Math.max(500, computeDailyRice(deployCheck.totalTroops) * 35));
  const rice = riceCarried == null ? defaultRice : Math.floor(finiteOr(riceCarried, -1));
  const gold = Math.floor(finiteOr(goldCarried, -1));
  if (rice < 0 || rice > fromCity.rice) {
    return { ok: false, code: 'insufficient_rice', available: fromCity.rice, required: rice };
  }
  if (gold < 0 || gold > fromCity.gold) {
    return { ok: false, code: 'insufficient_gold', available: fromCity.gold, required: gold };
  }
  const attFac = findFaction(g, attackerFaction);
  if (!attFac) return { ok: false, code: 'missing_faction' };
  const availBooks = Math.max(0, Math.floor(finiteOr(attFac.strategicBooks, 0)));
  if (availBooks < 1) {
    return { ok: false, code: 'insufficient_strategic_books', available: availBooks, required: 1 };
  }

  // 4. Reconcile defender troop overflow & filter 0-soldier defenders into reserves BEFORE spending book/treasury.
  const defenderFaction = toCity.faction;
  const defGarrison = defenderFaction !== NONE ? getCityGarrisonOfficers(g, toCity) : [];
  for (const o of defGarrison) {
    reconcileTroopOverflow(g, o);
  }
  const defSelection = defenderFaction !== NONE
    ? selectBattleDefenders(g, toCity, { maxCount: BATTLE_DEPLOY_CAP })
    : { deployed: [], reserves: [] };
  const deployedDefOfficers = [];
  const reserveDefOfficers = [...defSelection.reserves];
  for (const o of defSelection.deployed) {
    if (Math.max(0, Math.round(finiteOr(o.soldiers, 0))) > 0) {
      deployedDefOfficers.push(o);
    } else {
      reserveDefOfficers.push(o);
    }
  }
  const isUncontested = defenderFaction === NONE || deployedDefOfficers.length === 0;

  // 5. Spend 1 strategic book & deduct carried supplies.
  const sb = spendStrategicBook(g, attackerFaction, 1);
  if (!sb.ok) return sb;

  fromCity.rice = Math.max(0, fromCity.rice - rice);
  fromCity.gold = Math.max(0, fromCity.gold - gold);

  // Order sortie officers with commander first.
  const orderedAtt = [...deployCheck.officers];
  if (commanderId != null) {
    const cmdObj = findOfficer(g, commanderId);
    const idx = cmdObj ? orderedAtt.findIndex((o) => o.id === cmdObj.id) : -1;
    if (idx > 0) {
      const [picked] = orderedAtt.splice(idx, 1);
      orderedAtt.unshift(picked);
    }
  }

  // 6. Empty city / empty pass direct capture (unowned OR 0 armed defending officers).
  if (isUncontested) {
    const displacedDefenders = defGarrison.length > 0
      ? relocateUnarmedOfficers(g, defGarrison, toCity, defenderFaction)
      : { relocated: [], ronin: [] };

    const vaultSeized = seizeCityVault(g, { cityId: toCity.id, newFactionId: attackerFaction });

    // Respect 15 (formal) / 8 (pass) garrison cap; excess sortie officers return to fromCity.
    const cap = garrisonCapOf(toCity);
    const enteredIds = [];
    const returnedIds = [];
    for (const o of orderedAtt) {
      if (enteredIds.length < cap) {
        o.city = toCity.id;
        enteredIds.push(o.id);
      } else {
        o.city = fromCity.id;
        returnedIds.push(o.id);
      }
    }

    toCity.rice = Math.min(RICE_MAX, Math.max(0, finiteOr(toCity.rice, 0)) + rice);
    toCity.gold = Math.min(GOLD_MAX, Math.max(0, finiteOr(toCity.gold, 0)) + gold);

    const fromPassReverted = checkEmptyPassRevert(g, fromCity.id);
    syncCityGovernorAndPoints(g, fromCity);
    syncCityGovernorAndPoints(g, toCity);

    let defenderOutcome = null;
    if (defenderFaction !== NONE) {
      defenderOutcome = settleFactionSurvival(g, defenderFaction, { conquerorCityId: toCity.id });
    }
    // Reconcile troopCap overflow across both factions (e.g. home ruler losing 1-2 city subsidy on 2->3 growth).
    reconcileFactionTroopOverflows(g, [attackerFaction, defenderFaction]);

    const artifactInvariants = validateArtifactInvariants(g);
    return {
      ok: true,
      mode: 'direct_capture',
      captured: true,
      cityId: toCity.id,
      cityKey: toCity.key,
      isPass: isPassCity(toCity),
      prevFaction: defenderFaction,
      newFaction: attackerFaction,
      enteredIds,
      returnedIds,
      displacedDefenders,
      vaultSeized,
      fromPassReverted,
      defenderOutcome,
      route,
      remainingStrategicBooks: sb.remaining,
      artifactInvariants,
    };
  }

  // 7. Launch live 32x19 field battle (up to 10 armed defenders deployed; remaining/0-soldier garrison stays as reserves).
  const deployedDefIds = deployedDefOfficers.map((o) => o.id);
  const reserveDefIds = reserveDefOfficers.map((o) => o.id);
  const attIds = orderedAtt.map((o) => o.id);

  const defGold = Math.max(0, Math.round(finiteOr(toCity.gold, 0)));
  const defRice = Math.max(0, Math.round(finiteOr(toCity.rice, 0)));
  toCity.gold = 0;
  toCity.rice = 0;

  const approachDir = approachFromCoords(fromCity, toCity);
  const activeRng = getActiveRng(g, rng);

  for (const o of [...orderedAtt, ...deployedDefOfficers]) {
    o.foughtThisMonth = true;
    resetBattleCounters(o);
  }

  const field = createFieldBattle(g, {
    cityId: toCity.id,
    fromCityId: fromCity.id,
    approachDir,
    attackerFaction,
    defenderFaction,
    attackerIds: attIds,
    defenderIds: deployedDefIds,
    commanderId: attIds[0],
    defenderCommanderId: deployedDefIds[0],
    attChest: { gold, rice },
    defChest: { gold: defGold, rice: defRice },
    reserveDefenderIds: reserveDefIds,
    weatherOverride,
    windDirOverride,
    rng: activeRng,
  });

  g.inBattle = true;
  g.activeBattle = {
    cityId: toCity.id,
    fromCityId: fromCity.id,
    attackerFaction,
    defenderFaction,
    participants: [...attIds, ...deployedDefIds],
    reserveDefenderIds: reserveDefIds,
  };

  return {
    ok: true,
    mode: 'field_battle',
    captured: false,
    field,
    route,
    deployedDefenders: deployedDefIds,
    reserveDefenders: reserveDefIds,
    remainingStrategicBooks: sb.remaining,
  };
}

// ---------- Field Retreat ----------

export function retreatFromField(field, side, { targetCityId = null } = {}) {
  if (!field) return { ok: false, code: 'missing_field' };
  if (field.over) return { ok: false, code: 'battle_over', over: field.over };
  if (side !== 'att' && side !== 'def') return { ok: false, code: 'invalid_side' };

  const other = side === 'att' ? 'def' : 'att';
  const retreatedIds = [];
  for (const u of getAliveUnits(field, side)) {
    u.gone = true;
    u.fate = 'retreat';
    u.retreatTo = targetCityId;
    retreatedIds.push(u.id);
  }

  field.over = { winner: other, loser: side, reason: 'retreat' };
  field.events.push({ day: field.day, turn: field.turn, type: 'side_retreated', side, retreatedIds, targetCityId });
  field.events.push({ day: field.day, turn: field.turn, type: 'battle_ended', ...field.over });

  return {
    ok: true,
    side,
    winner: other,
    loser: side,
    retreatedIds,
    over: field.over,
  };
}

// ---------- Post-Battle Settlement ----------

export function settleFieldBattle(g, field, { winner = null, captureDecisions = null, rng = null } = {}) {
  if (!g || !field) return { ok: false, code: 'missing_args' };
  if (field.settled) return { ok: false, code: 'already_settled' };
  const winSide = winner ?? field.over?.winner ?? null;
  if (winSide !== 'att' && winSide !== 'def') {
    return { ok: false, code: 'unresolved_battle' };
  }
  const loseSide = winSide === 'att' ? 'def' : 'att';
  const winFaction = winSide === 'att' ? field.attackerFaction : field.defenderFaction;
  const loseFaction = loseSide === 'att' ? field.attackerFaction : field.defenderFaction;

  const battleCity = findCity(g, field.cityId);
  const fromCity = findCity(g, field.fromCityId);
  if (!battleCity) return { ok: false, code: 'missing_battle_city' };

  field.settled = true;
  const activeRng = getActiveRng(g, rng);
  const noBattleDeath = Boolean(g.options?.noBattleDeath ?? g.options?.noWarDeath);

  // Clear battle lock first so post-battle artifact looting, capture, and office reclamation execute cleanly.
  g.inBattle = false;
  g.activeBattle = null;

  const deadIds = [];
  const woundedReports = [];
  const lootedArtifacts = [];
  const captureResults = [];
  const xpReports = [];

  const winnerQueue = [];
  const loserQueue = [];
  const capturedIds = new Set();
  const defectedIds = new Set();

  // 1. Sync unit state, apply wounds/deaths/loot/XP, and partition surviving queues.
  for (const u of field.units) {
    const o = findOfficer(g, u.officerId);
    if (!o) continue;

    o.soldiers = Math.max(0, Math.round(finiteOr(u.soldiers, 0)));
    o.hp = Math.round(clamp(finiteOr(u.hp, 100), 0, 100));
    o.morale = Math.round(clamp(finiteOr(u.morale, DEFAULT_OFFICER_MORALE), 0, 100));
    o.foughtThisMonth = true;

    if (u.fate === 'dead' || o.hp <= 0) {
      const wRes = applyBattleWound(o, 0, {
        noWarDeath: noBattleDeath,
        rng: activeRng,
      });
      if (wRes.outcome === 'dead') {
        o.status = 'dead';
        o.soldiers = 0;
        o.isRuler = false;
        deadIds.push(o.id);
        const loot = lootBattleArtifacts(g, { loserId: o.id, fallbackCityId: battleCity.id });
        if (loot.looted?.length) lootedArtifacts.push(...loot.looted.map((l) => ({ ...l, fromOfficerId: o.id })));
        releaseOffice(g, o, { reason: 'death', reconcileOverflow: false });
        scrubOfficerFromInspectors(g, o.id);
        continue;
      }
      // Spared by noBattleDeath -> treated as captured by the opposing side.
      u.hp = o.hp;
      woundedReports.push({ officerId: o.id, ...wRes });
      u.fate = 'captured';
      u.capturedBy = u.side === 'att' ? 'def' : 'att';
    }

    // Apply post-battle light/heavy wound check if HP dropped to <= 60 while healthy.
    if (o.hp <= 60 && o.health === 'healthy') {
      const tMods = getOfficerEffects(g, o).mods;
      const wResist = tMods.woundRateReducePct ?? 0;
      const wRes = applyBattleWound(o, o.hp, {
        woundResistPct: wResist,
        noWarDeath: noBattleDeath,
        rng: activeRng,
      });
      if (wRes.outcome === 'heavy_wound' && tMods.preventSevereWound) {
        o.health = 'light_wound';
        wRes.outcome = 'light_wound';
        wRes.health = 'light_wound';
      }
      woundedReports.push({ officerId: o.id, ...wRes });
    }

    // Award campaign XP (plus siege_capture for winning attackers and skirmish_win for winning defenders).
    const xp1 = awardBattleAction(o, 'campaign');
    let totalXp = xp1.gainedXp ?? 0;
    if (winSide === 'att' && u.side === 'att' && u.fate !== 'captured') {
      const xp2 = awardBattleAction(o, 'siege_capture');
      totalXp += xp2.gainedXp ?? 0;
    } else if (winSide === 'def' && u.side === 'def' && u.fate !== 'captured') {
      const xp2 = awardBattleAction(o, 'skirmish_win');
      totalXp += xp2.gainedXp ?? 0;
    }
    if (totalXp > 0) xpReports.push({ officerId: o.id, gainedXp: totalXp, level: o.level });
    resetBattleCounters(o);

    if (u.defected) {
      o.faction = u.side === 'att' ? field.attackerFaction : field.defenderFaction;
      o.isRuler = false;
      releaseOffice(g, o, { reason: 'other', reconcileOverflow: false });
      scrubOfficerFromInspectors(g, o.id);
      defectedIds.add(o.id);
    }

    if (u.fate === 'captured') {
      const captorSide = u.capturedBy ?? winSide;
      // Prisoners held by the losing side are rescued by the victor on the field.
      if (captorSide !== winSide && u.side === winSide) {
        captureResults.push({ officerId: o.id, decision: 'rescued' });
        winnerQueue.push(o);
        continue;
      }
      const captorFaction = winFaction;
      const captorVaultCityId = battleCity.id;
      const rawDecision = captureDecisions?.[o.id] ?? 'recruit';
      const officerIsRuler = isFactionRuler(g, o);
      const allowRecruit = canBeCaptured(o, {
        isRuler: officerIsRuler,
        allowRulerCapture: noBattleDeath,
      });
      const allowExecute = !noBattleDeath && canBeCaptured(o, {
        isRuler: officerIsRuler,
        allowRulerCapture: false,
      });
      let decision = rawDecision;
      if (decision === 'execute' && !allowExecute) {
        decision = 'release';
      } else if (decision === 'recruit' && !allowRecruit) {
        decision = 'release';
      }

      if (decision === 'execute') {
        releaseOffice(g, o, { reason: 'death', reconcileOverflow: false });
        const capRes = handleOfficerCapture(g, {
          officerId: o.id,
          decision: 'execute',
          captorCityId: captorVaultCityId,
        });
        scrubOfficerFromInspectors(g, o.id);
        o.status = 'dead';
        o.soldiers = 0;
        o.isRuler = false;
        deadIds.push(o.id);
        captureResults.push({ officerId: o.id, decision: 'execute', ...capRes });
      } else if (decision === 'recruit') {
        releaseOffice(g, o, { reason: 'captured', reconcileOverflow: false });
        const capRes = handleOfficerCapture(g, {
          officerId: o.id,
          decision: 'recruit',
          captorCityId: captorVaultCityId,
          newFactionId: captorFaction,
        });
        scrubOfficerFromInspectors(g, o.id);
        o.isRuler = false;
        o.status = 'serving';
        o.loyalty = Math.min(computeLoyaltyCap(g, o).cap, 65);
        capturedIds.add(o.id);
        captureResults.push({ officerId: o.id, decision: 'recruit', newFaction: captorFaction, ...capRes });
        winnerQueue.push(o);
      } else {
        const capRes = handleOfficerCapture(g, { officerId: o.id, decision: 'release' });
        captureResults.push({ officerId: o.id, decision: 'release', ...capRes });
        if (u.side === winSide) winnerQueue.push(o);
        else loserQueue.push(o);
      }
      continue;
    }

    if (u.side === winSide) winnerQueue.push(o);
    else loserQueue.push(o);
  }

  // Include off-field reserve defenders who waited in battleCity during the siege.
  const seenReserve = new Set([...winnerQueue.map((o) => o.id), ...loserQueue.map((o) => o.id), ...deadIds]);
  for (const rid of field.reserveDefenderIds ?? []) {
    if (seenReserve.has(rid)) continue;
    const ro = findOfficer(g, rid);
    if (!ro || !isAliveOfficer(ro) || ro.faction !== field.defenderFaction) continue;
    if (winSide === 'def') winnerQueue.push(ro);
    else loserQueue.push(ro);
  }

  // Protect rulers & existing serving officers from garrison-cap eviction:
  // faction rulers first, then battle commanders, then existing serving officers, then newly recruited/defected last.
  const winCommanderIds = new Set(
    field.units.filter((u) => u.side === winSide && u.commander).map((u) => u.officerId),
  );
  const winnerPriority = (o) => {
    if (isFactionRuler(g, o)) return 0;
    if (winCommanderIds.has(o.id)) return 1;
    if (!capturedIds.has(o.id) && !defectedIds.has(o.id)) return 2;
    return 3;
  };
  winnerQueue.sort((a, b) => winnerPriority(a) - winnerPriority(b));

  const loseCommanderIds = new Set(
    field.units.filter((u) => u.side === loseSide && u.commander).map((u) => u.officerId),
  );
  const loserPriority = (o) => {
    if (isFactionRuler(g, o)) return 0;
    if (loseCommanderIds.has(o.id)) return 1;
    if (!defectedIds.has(o.id)) return 2;
    return 3;
  };
  loserQueue.sort((a, b) => loserPriority(a) - loserPriority(b));

  // 2. Post-battle city devastation (formal cities suffer war damage & warTornMonths=6; passes are exempt!).
  const isPass = isPassCity(battleCity);
  const devastation = {
    cityId: battleCity.id,
    cityKey: battleCity.key,
    isPass,
    popLoss: 0,
    commerceLoss: 0,
    orderLoss: 0,
    defenseLoss: 0,
    warTornMonths: battleCity.warTornMonths ?? 0,
  };

  let vaultSeized = null;
  if (winSide === 'att') {
    if (!isPass) {
      const dayFactor = clamp(0.6 + finiteOr(field.day, 1) / 25, 0.6, 1.5);
      devastation.popLoss = Math.round(battleCity.pop * 0.05 * dayFactor);
      devastation.commerceLoss = Math.round(battleCity.commerce * 0.12 * dayFactor);
      devastation.orderLoss = Math.round(battleCity.order * 0.14 * dayFactor);
      devastation.defenseLoss = Math.round(battleCity.defense * 0.22 * dayFactor);

      battleCity.pop = Math.max(POP_MIN, battleCity.pop - devastation.popLoss);
      battleCity.commerce = Math.max(CITY_STAT_MIN, battleCity.commerce - devastation.commerceLoss);
      battleCity.order = Math.max(CITY_STAT_MIN, battleCity.order - devastation.orderLoss);
      battleCity.defense = Math.max(CITY_STAT_MIN, battleCity.defense - devastation.defenseLoss);
      battleCity.warTornMonths = WAR_TORN_MONTHS;
      devastation.warTornMonths = WAR_TORN_MONTHS;
    } else {
      // Passes are exempt from commercial/population devastation (only defense wear).
      devastation.defenseLoss = Math.round(battleCity.defense * 0.15);
      battleCity.defense = Math.max(CITY_STAT_MIN, battleCity.defense - devastation.defenseLoss);
    }
    vaultSeized = seizeCityVault(g, { cityId: battleCity.id, newFactionId: field.attackerFaction });
  } else {
    devastation.defenseLoss = Math.round(battleCity.defense * 0.08);
    battleCity.defense = Math.max(CITY_STAT_MIN, battleCity.defense - devastation.defenseLoss);
  }

  // 3. Temporarily detach moving survivors so garrison cap counts are exact during placement.
  const touchedCities = new Set([battleCity.id]);
  if (fromCity) touchedCities.add(fromCity.id);
  for (const o of [...winnerQueue, ...loserQueue]) {
    o.city = NONE;
  }

  // Place winners into battleCity up to garrisonCapOf(battleCity), overflow to connected friendly cities or ronin.
  const placedWinners = [];
  const roninIds = [];
  for (const o of winnerQueue) {
    if (canEnterCityGarrison(g, battleCity, 1).ok) {
      o.city = battleCity.id;
      placedWinners.push({ officerId: o.id, cityId: battleCity.id });
    } else {
      const overflowCity = findRetreatCityForFaction(g, battleCity, winFaction, {
        preferredCityId: winSide === 'att' ? fromCity?.id : null,
      });
      if (overflowCity) {
        o.city = overflowCity.id;
        touchedCities.add(overflowCity.id);
        placedWinners.push({ officerId: o.id, cityId: overflowCity.id });
      } else {
        releaseOffice(g, o, { reason: 'ronin', reconcileOverflow: false });
        handleOfficerRonin(g, { officerId: o.id, cityId: battleCity.id });
        scrubOfficerFromInspectors(g, o.id);
        o.status = 'ronin';
        o.soldiers = 0;
        o.isRuler = false;
        roninIds.push(o.id);
      }
    }
  }

  // Place losing survivors into connected friendly cities (respecting 15/8 garrison caps), overflow -> ronin.
  const retreatedLosers = [];
  const loserCmdUnit = field.units.find((u) => u.side === loseSide && u.commander);
  let loserCmdFinalCity = null;

  for (const o of loserQueue) {
    const uRec = field.units.find((u) => u.officerId === o.id);
    const preferred = uRec?.retreatTo ?? (loseSide === 'att' ? fromCity?.id : null);
    const dest = findRetreatCityForFaction(g, battleCity, loseFaction, { preferredCityId: preferred });
    if (dest) {
      o.city = dest.id;
      touchedCities.add(dest.id);
      retreatedLosers.push({ officerId: o.id, cityId: dest.id });
      if (loserCmdUnit && o.id === loserCmdUnit.officerId) loserCmdFinalCity = dest;
    } else {
      releaseOffice(g, o, { reason: 'ronin', reconcileOverflow: false });
      handleOfficerRonin(g, { officerId: o.id, cityId: battleCity.id });
      scrubOfficerFromInspectors(g, o.id);
      o.status = 'ronin';
      o.soldiers = 0;
      o.isRuler = false;
      roninIds.push(o.id);
    }
  }

  // 4. Return unused carried gold & rice: fallen city treasury stays in battleCity on attacker win;
  // only attacker's field chest returns to loserCmdFinalCity when attacker loses or retreats.
  const addChest = (city, chest) => {
    if (!city || !chest) return;
    city.gold = Math.min(GOLD_MAX, Math.max(0, finiteOr(city.gold, 0)) + Math.max(0, Math.round(finiteOr(chest.gold, 0))));
    city.rice = Math.min(RICE_MAX, Math.max(0, finiteOr(city.rice, 0)) + Math.max(0, Math.round(finiteOr(chest.rice, 0))));
  };
  addChest(battleCity, field.chests[winSide]);
  if (winSide === 'att') {
    addChest(battleCity, field.chests.def);
  } else {
    const loserChestCity = loserCmdFinalCity && loserCmdFinalCity.faction === loseFaction
      ? loserCmdFinalCity
      : battleCity;
    addChest(loserChestCity, field.chests.att);
  }
  field.chests.att = { gold: 0, rice: 0 };
  field.chests.def = { gold: 0, rice: 0 };

  // 5. Check empty pass reversion and refresh governors/domestic caps on all touched cities.
  const revertedPasses = [];
  for (const cid of touchedCities) {
    const rev = checkEmptyPassRevert(g, cid);
    if (rev.reverted) revertedPasses.push(rev);
    syncCityGovernorAndPoints(g, findCity(g, cid));
  }

  // 6. Settle faction survival, ruler succession, faction fall, and formal-city office reclamation.
  const factionOutcomes = {};
  for (const fid of [field.defenderFaction, field.attackerFaction]) {
    if (fid == null || fid === NONE || factionOutcomes[fid]) continue;
    factionOutcomes[fid] = settleFactionSurvival(g, fid, { conquerorCityId: battleCity.id });
  }

  // Reconcile any troop cap overflow across all alive serving officers of both involved factions
  // (e.g. a ruler who stayed at home losing the 1-2 formal city subsidy on 2->3 formal city growth).
  reconcileFactionTroopOverflows(g, [field.defenderFaction, field.attackerFaction]);

  const artifactInvariants = validateArtifactInvariants(g);

  return {
    ok: true,
    winner: winSide,
    loser: loseSide,
    winnerFaction: winFaction,
    loserFaction: loseFaction,
    cityId: battleCity.id,
    cityKey: battleCity.key,
    captured: winSide === 'att',
    daysElapsed: field.day,
    reason: field.over?.reason ?? 'settled',
    devastation,
    vaultSeized,
    placedWinners,
    retreatedLosers,
    deadIds,
    roninIds,
    woundedReports,
    lootedArtifacts,
    captureResults,
    xpReports,
    revertedPasses,
    factionOutcomes,
    artifactInvariants,
  };
}

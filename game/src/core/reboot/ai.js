// Strategic AI engine for the 150-scale reboot ruleset.
// Drives territory graph analysis (BFS/DFS), free court/city maintenance (offices, artifacts,
// governors, inspectors, clinic, shop, rewards, market, upkeep-safe soldier assignment), per-city
// delegation reuse, strategic command book spending (logistics, redeploy, empty/pass capture,
// concentrated pass assaults, 150-scale diplomacy), and Difficulty Levels 1-3.
// Pure core module: imports only from src/core/reboot/; zero DOM, zero three, zero Node APIs, zero CJK.

import {
  NONE,
  clamp,
  createRng,
} from './ruleset.js';
import {
  effStat,
  canDeploy,
  computeLoyaltyCap,
  CLINIC_COST,
} from './officer.js';
import {
  ITEM_SLOTS,
  resolveItemDef,
  getOfficerEquippedItems,
  getCityVault,
  listStandardShopItems,
  equipArtifact,
  validateArtifactInvariants,
} from './items.js';
import {
  BATTLE_DEPLOY_CAP,
  countFormalCities,
  getFactionOfficeSummary,
  getCityGarrisonOfficers,
  canEnterCityGarrison,
  garrisonCapOf,
  troopCap,
  appointOffice,
  swapOffices,
  reclaimExcessOffices,
  isFactionRuler,
  selectBattleDefenders,
  MANPOWER_MAX,
} from './office.js';
import { isPassBlocking } from './mapgen.js';
import {
  GOLD_MAX,
  RICE_MAX,
  CONSCRIPT_STEP,
  REWARD_GOLD_COST,
  GOVERNOR_BONUS_POL_THRESHOLD,
  UPKEEP_GOLD_PER_1K,
  UPKEEP_RICE_PER_1K,
  appointGovernor,
  assignSoldiers,
  disbandSoldiers,
  estimateCityUpkeep,
  maxConscriptableManpower,
  tradeRice,
  rewardCityOfficer,
  healOfficerAtCityClinic,
  buyCityStandardItem,
  hasFriendlySupplyPath,
  redeployOfficer,
  transportResources,
  getCityGovernor,
} from './domestic.js';
import {
  setCityDelegation,
  runCityDelegation,
  appointProvinceInspector,
  getProvinceInspector,
  computeDelegationReserveFloor,
} from './delegation.js';
import {
  areAllied,
  previewAlly,
  proposeAlliance,
  breakAlliance,
  previewAlienate,
  alienateOfficer,
  previewEntice,
  enticeOfficer,
  ENTICE_MAX_TARGET_LOYALTY,
} from './diplomacy.js';
import { computeDailyRice } from './field.js';
import {
  canMarchRoute,
  checkEmptyPassRevert,
} from './warcore.js';
import { runAutoBattle } from './autobattle.js';
import {
  advanceMonth,
  computeCityTaxGold,
  computeCityHarvestRice,
  TAX_MONTHS,
  HARVEST_MONTH,
} from './campaign.js';

export const MIN_AI_DIPLOMACY_HIT_PCT = 25;

// Explicit difficulty tier parameters (Level 1-3).
// Level 3 documents a lightweight +18% tax/harvest/conscript efficiency bonus for non-player AI only.
export const AI_DIFFICULTY_PROFILES = Object.freeze({
  1: Object.freeze({
    level: 1,
    key: 'standard',
    attackPowerRatio: 1.50,
    passAttackRatio: 1.70,
    maxAttacksPerTurn: 1,
    maxDiplomacyPerTurn: 1,
    diplomacyChance: 0.35,
    minDiplomacyHitPct: 40,
    swapOffices: false,
    reassignArtifacts: false,
    reserveMonths: 3,
    taxEfficiencyBonusPct: 0,
    conscriptEfficiencyBonusPct: 0,
  }),
  2: Object.freeze({
    level: 2,
    key: 'assertive',
    attackPowerRatio: 1.28,
    passAttackRatio: 1.44,
    maxAttacksPerTurn: 2,
    maxDiplomacyPerTurn: 2,
    diplomacyChance: 0.70,
    minDiplomacyHitPct: 30,
    swapOffices: true,
    reassignArtifacts: true,
    reserveMonths: 2,
    taxEfficiencyBonusPct: 0,
    conscriptEfficiencyBonusPct: 0,
  }),
  3: Object.freeze({
    level: 3,
    key: 'harsh',
    attackPowerRatio: 1.08,
    passAttackRatio: 1.24,
    maxAttacksPerTurn: 3,
    maxDiplomacyPerTurn: 2,
    diplomacyChance: 0.90,
    minDiplomacyHitPct: 25,
    swapOffices: true,
    reassignArtifacts: true,
    reserveMonths: 2,
    taxEfficiencyBonusPct: 18,
    conscriptEfficiencyBonusPct: 18,
  }),
});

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

function isPassCity(city) {
  return Boolean(city && (city.isPass === true || city.tier === 'pass'));
}

function isAliveOfficer(officer) {
  return Boolean(officer) && finiteOr(officer.hp, 100) > 0;
}

function isCityUnderSiege(g, city) {
  if (!g || !city || g.inBattle !== true) return false;
  if (g.activeBattle?.cityId == null) return true;
  return g.activeBattle.cityId === city.id;
}

function isOfficerLockedInBattle(g, officerId) {
  if (!g || g.inBattle !== true) return false;
  const parts = g.activeBattle?.participants;
  if (!Array.isArray(parts)) return true;
  return officerId == null ? true : parts.includes(officerId);
}

function buildCityMap(g) {
  const map = new Map();
  for (const c of toValues(g?.cities)) {
    if (c && c.id != null) map.set(c.id, c);
  }
  return map;
}

function resolveDifficultyProfile(g, difficultyOverride = null) {
  const raw = difficultyOverride ?? g?.options?.difficulty ?? 2;
  const level = Math.round(clamp(finiteOr(raw, 2), 1, 3));
  return AI_DIFFICULTY_PROFILES[level] ?? AI_DIFFICULTY_PROFILES[2];
}

function getAiRng(g, rngOverride = null) {
  if (rngOverride && typeof rngOverride.next === 'function') return rngOverride;
  if (rngOverride && typeof rngOverride === 'function') {
    const next = () => clamp(finiteOr(rngOverride(), 0.5), 0, 0.999999999);
    return {
      next,
      int: (n) => Math.floor(next() * Math.max(1, Math.floor(finiteOr(n, 1)))),
      d100: () => 1 + Math.floor(next() * 100),
    };
  }
  const nextSeed = ((finiteOr(g?.rngState, finiteOr(g?.seed, 189)) + 0x9e3779b9) >>> 0);
  if (g && typeof g === 'object') g.rngState = nextSeed;
  return createRng(nextSeed);
}

function buildAllianceSet(g, factionId) {
  const set = new Set();
  for (const a of g?.diplomacy?.alliances ?? []) {
    if (!a || finiteOr(a.monthsLeft, 0) <= 0) continue;
    if (a.a === factionId) set.add(a.b);
    else if (a.b === factionId) set.add(a.a);
  }
  return set;
}

function findFactionObj(g, factionId) {
  if (factionId == null || factionId === NONE) return null;
  for (const f of toValues(g?.factions)) {
    if (f && f.id === factionId) return f;
  }
  return null;
}

function officerCombatPower(g, garrison, { excludeIds = null, forAttack = false, onlyDeployable = false } = {}) {
  let score = 0;
  let totalTroops = 0;
  let count = 0;
  for (const o of garrison) {
    if (!isAliveOfficer(o) || o.status === 'future') continue;
    if (excludeIds && excludeIds.has(o.id)) continue;
    const soldiers = Math.max(0, Math.round(finiteOr(o.soldiers, 0)));
    if (soldiers <= 0) continue;
    if (onlyDeployable && !canDeploy(o)) continue;
    if (forAttack && o.foughtThisMonth) continue;

    const lead = effStat(g, o, 'lead');
    const war = effStat(g, o, 'war');
    const intel = effStat(g, o, 'int');
    const healthMult = canDeploy(o) ? 1.0 : 0.45;
    const moraleMult = clamp(0.75 + finiteOr(o.morale, 75) / 300, 0.75, 1.12);
    const qualityMult = clamp(0.72 + (lead * 0.65 + war * 0.22 + intel * 0.13) / 220, 0.70, 1.65);

    score += soldiers * qualityMult * moraleMult * healthMult;
    totalTroops += soldiers;
    count += 1;
  }
  return { score, totalTroops, count };
}

// ---------- Standard BFS/DFS Territory & Threat Graph Analysis ----------

export function analyzeFactionTerritory(g, factionId) {
  const cityById = buildCityMap(g);
  const garrisonsByCity = new Map();
  const servingOfficers = [];

  for (const o of toValues(g?.officers)) {
    if (!isAliveOfficer(o) || o.status === 'future') continue;
    if (o.faction === factionId && (o.status == null || o.status === 'serving')) {
      servingOfficers.push(o);
    }
    if (o.faction != null && o.faction !== NONE && o.city != null && o.city !== NONE) {
      let arr = garrisonsByCity.get(o.city);
      if (!arr) {
        arr = [];
        garrisonsByCity.set(o.city, arr);
      }
      if (o.faction === cityById.get(o.city)?.faction) {
        arr.push(o);
      }
    }
  }

  const ownedCities = [];
  for (const c of cityById.values()) {
    if (c.faction === factionId) ownedCities.push(c);
  }
  ownedCities.sort((a, b) => a.id - b.id);

  const alliedFactions = buildAllianceSet(g, factionId);
  const cityInfo = new Map();
  const components = [];
  const compVisited = new Set();
  const hostileFactionSet = new Set();
  const chokepointPassIds = new Set();
  const reachableClinicCities = [];

  for (const c of ownedCities) {
    if (!compVisited.has(c.id)) {
      const comp = [];
      const queue = [c.id];
      compVisited.add(c.id);
      let head = 0;
      while (head < queue.length) {
        const cid = queue[head++];
        comp.push(cid);
        const cur = cityById.get(cid);
        for (const nid of cur?.roads ?? []) {
          if (compVisited.has(nid)) continue;
          const nb = cityById.get(nid);
          if (!nb || nb.faction !== factionId) continue;
          compVisited.add(nid);
          queue.push(nid);
        }
      }
      comp.sort((a, b) => a - b);
      components.push(comp);
    }

    const friendlyNeighbors = [];
    const enemyNeighbors = [];
    const unownedNeighbors = [];
    const alliedNeighbors = [];
    let threatScore = 0;

    for (const nid of c.roads ?? []) {
      const nb = cityById.get(nid);
      if (!nb) continue;
      if (nb.faction === factionId) {
        friendlyNeighbors.push(nid);
      } else if (nb.faction == null || nb.faction === NONE) {
        unownedNeighbors.push(nid);
        if (isPassCity(nb)) chokepointPassIds.add(nb.id);
      } else if (alliedFactions.has(nb.faction)) {
        alliedNeighbors.push(nid);
      } else {
        enemyNeighbors.push(nid);
        hostileFactionSet.add(nb.faction);
        if (isPassCity(nb)) chokepointPassIds.add(nb.id);
        const foeGarrison = garrisonsByCity.get(nid) ?? [];
        const foePow = officerCombatPower(g, foeGarrison);
        threatScore += Math.max(400, foePow.score);
      }
    }

    const garrison = garrisonsByCity.get(c.id) ?? [];
    const ownPow = officerCombatPower(g, garrison);
    const isPass = isPassCity(c);
    const isWarFront = enemyNeighbors.length > 0;
    const isFrontier = isWarFront || unownedNeighbors.length > 0;

    if (isPass && isFrontier) chokepointPassIds.add(c.id);
    if (c.facilities?.clinic && !isCityUnderSiege(g, c)) {
      reachableClinicCities.push(c.id);
    }

    cityInfo.set(c.id, {
      city: c,
      cityId: c.id,
      isPass,
      friendlyNeighbors,
      enemyNeighbors,
      unownedNeighbors,
      alliedNeighbors,
      isWarFront,
      isFrontier,
      isSafeInterior: !isFrontier && !isPass,
      distanceToFront: isWarFront ? 0 : (isFrontier ? 1 : Infinity),
      threatScore: Math.round(threatScore),
      ownPower: Math.round(ownPow.score),
      ownTroops: ownPow.totalTroops,
      threatRatio: Number((threatScore / Math.max(600, ownPow.score)).toFixed(3)),
      garrisonCount: garrison.length,
    });
  }

  // Multi-source BFS along friendly roads from war-front cities (or frontier if peaceful).
  const seeds = [];
  for (const info of cityInfo.values()) {
    if (info.isWarFront) {
      info.distanceToFront = 0;
      seeds.push(info.cityId);
    } else {
      info.distanceToFront = Infinity;
    }
  }
  if (seeds.length === 0) {
    for (const info of cityInfo.values()) {
      if (info.isFrontier) {
        info.distanceToFront = 0;
        seeds.push(info.cityId);
      }
    }
  }

  const distQueue = [...seeds];
  let qHead = 0;
  while (qHead < distQueue.length) {
    const cid = distQueue[qHead++];
    const curInfo = cityInfo.get(cid);
    const nextDist = curInfo.distanceToFront + 1;
    for (const nid of curInfo.friendlyNeighbors) {
      const nbInfo = cityInfo.get(nid);
      if (!nbInfo || nbInfo.distanceToFront <= nextDist) continue;
      nbInfo.distanceToFront = nextDist;
      distQueue.push(nid);
    }
  }

  return {
    factionId,
    cityById,
    garrisonsByCity,
    ownedCities,
    servingOfficers,
    alliedFactions,
    hostileFactions: [...hostileFactionSet].sort((a, b) => a - b),
    components,
    cityInfo,
    chokepointPasses: [...chokepointPassIds].sort((a, b) => a - b),
    reachableClinicCities: reachableClinicCities.sort((a, b) => a - b),
  };
}

// ---------- Officer / Item Scoring Helpers ----------

function isFrontlineCity(info) {
  return Boolean(info && (info.isWarFront || info.isFrontier || info.distanceToFront <= 1));
}

function scoreOfficerMilitary(g, officer, info) {
  const lead = effStat(g, officer, 'lead');
  const war = effStat(g, officer, 'war');
  const intel = effStat(g, officer, 'int');
  const frontBonus = isFrontlineCity(info) ? 20 : 0;
  const deployBonus = canDeploy(officer) ? 10 : -35;
  const grandStrategistBonus = (lead >= 95 && intel >= 115) ? 14 : 0;
  return lead * 1.0 + war * 0.3 + intel * 0.25 + frontBonus + deployBonus + grandStrategistBonus;
}

function scoreOfficerForOffice(g, officer, info, rank = 5) {
  const base = scoreOfficerMilitary(g, officer, info);
  const merit = Math.max(0, finiteOr(officer.merit, 0));
  const pol = effStat(g, officer, 'pol');
  const intel = effStat(g, officer, 'int');
  // High-merit senior ministers/strategists receive priority on mid/low office slots for loyalty protection
  // without displacing top frontline generals from grand/cavalry ranks (rank >= 6).
  const ministerBonus = (rank <= 5 && merit >= 400 && (pol >= 100 || intel >= 110))
    ? Math.min(24, 12 + Math.floor((merit - 400) / 50))
    : 0;
  return base + ministerBonus;
}

function scoreArtifactIntrinsicValue(item) {
  if (!item) return 0;
  const st = item.stats ?? {};
  let statSum = 0;
  for (const k of ['lead', 'war', 'int', 'pol', 'cha', 'luck']) {
    statSum += finiteOr(st[k], 0);
  }
  const ep = item.effectParams ?? {};
  let effectVal = 0;
  for (const v of Object.values(ep)) {
    if (typeof v === 'number') effectVal += Math.abs(v) * 0.8;
    else if (v === true) effectVal += 6;
  }
  return statSum * 2 + effectVal;
}

function scoreOfficerArtifactAffinity(g, officer, item, info, { isGovernor = false } = {}) {
  if (!officer || !item || !isAliveOfficer(officer) || officer.status !== 'serving') return -Infinity;
  const st = item.stats ?? {};
  const lead = effStat(g, officer, 'lead');
  const war = effStat(g, officer, 'war');
  const intel = effStat(g, officer, 'int');
  const pol = effStat(g, officer, 'pol');
  const cha = effStat(g, officer, 'cha');
  const isFront = isFrontlineCity(info);
  const deployBonus = canDeploy(officer) ? 28 : -50;
  const frontBonus = isFront ? 35 : -10;
  const rankBonus = finiteOr(officer.officeRank, 0) * 3;
  const isRuler = isFactionRuler(g, officer);

  // Explicit stat contribution weighted by item bonus distribution.
  let affinity = lead * (finiteOr(st.lead, 0) * 0.04)
    + war * (finiteOr(st.war, 0) * 0.04)
    + intel * (finiteOr(st.int, 0) * 0.04)
    + pol * (finiteOr(st.pol, 0) * 0.04)
    + cha * (finiteOr(st.cha, 0) * 0.03);

  if (item.slot === 'weapon') {
    affinity += war * 1.15 + lead * 0.35 + frontBonus + deployBonus;
  } else if (item.slot === 'book') {
    affinity += intel * 1.2 + lead * 0.25 + frontBonus + deployBonus;
  } else if (item.slot === 'mount') {
    affinity += lead * 0.75 + war * 0.65 + frontBonus + deployBonus + (isRuler ? 10 : 0);
  } else if (item.slot === 'armor') {
    affinity += lead * 0.95 + war * 0.45 + frontBonus + deployBonus + rankBonus;
  } else {
    // Relic: favor ruler, faction aura bearers, and high-politics/charisma governors or frontline commanders.
    const isAdminRelic = finiteOr(st.pol, 0) > 0 || finiteOr(st.cha, 0) > 0
      || item.effect === 'imperial_aura' || Boolean(item.effectParams?.cityDevPct);
    if (isAdminRelic) {
      affinity += pol * 0.95 + cha * 0.85 + (isRuler ? 45 : 0) + (isGovernor ? 22 : 0) + (canDeploy(officer) ? 10 : -15);
    } else {
      affinity += lead * 0.7 + intel * 0.5 + (isRuler ? 20 : 0) + frontBonus + deployBonus;
    }
  }

  return affinity;
}

function scoreStandardGearGain(g, officer, item) {
  if (!officer || !item || item.system !== 'standard') return 0;
  const equipped = getOfficerEquippedItems(g, officer);
  const current = equipped[item.slot];
  if (current && current.system === 'artifact') return 0;

  let currentSum = 0;
  let newSum = 0;
  for (const st of ['lead', 'war', 'int', 'cha']) {
    const base = Math.min(150, finiteOr(officer.base?.[st], 0));
    const curItemBonus = finiteOr(current?.stats?.[st], 0);
    const nextItemBonus = finiteOr(item.stats?.[st], 0);
    const curCapDelta = Math.max(0, Math.min(150, base + curItemBonus) - base);
    const nextCapDelta = Math.max(0, Math.min(150, base + nextItemBonus) - base);
    const weight = st === 'lead' || st === 'war' ? 1.2 : 0.9;
    currentSum += curCapDelta * weight;
    newSum += nextCapDelta * weight;
  }
  return newSum - currentSum;
}

// ---------- Layer 1: Court & City Free Management (0 Books, 0 DP) ----------

function runCourtOffices(g, factionId, profile, analysis) {
  const actions = [];
  if (!g?.inBattle) {
    const reclaim = reclaimExcessOffices(g, factionId);
    if (reclaim.ok && reclaim.reclaimed.length > 0) {
      actions.push({ type: 'reclaim_excess_offices', count: reclaim.reclaimed.length });
    }
  }

  const eligible = analysis.servingOfficers.filter((o) => {
    const city = analysis.cityById.get(o.city);
    return city && !isCityUnderSiege(g, city) && !isOfficerLockedInBattle(g, o.id);
  });
  const scoreMap = new Map();
  for (const o of eligible) {
    scoreMap.set(o.id, scoreOfficerMilitary(g, o, analysis.cityInfo.get(o.city)));
  }

  const summary = getFactionOfficeSummary(g, factionId);
  const rankedFreeSlots = [];
  for (let r = 9; r >= 1; r--) {
    const info = summary.ranks[r];
    if (!info || !info.unlocked || !Number.isFinite(info.freeSlots) || info.freeSlots <= 0) continue;
    for (let k = 0; k < info.freeSlots; k++) rankedFreeSlots.push(r);
  }

  if (rankedFreeSlots.length > 0) {
    for (const rank of rankedFreeSlots) {
      const target = [...eligible]
        .filter((o) => finiteOr(o.officeRank, 0) < rank && !o.officeChangedThisMonth)
        .sort((a, b) => (
          scoreOfficerForOffice(g, b, analysis.cityInfo.get(b.city), rank)
          - scoreOfficerForOffice(g, a, analysis.cityInfo.get(a.city), rank)
        ) || (a.id - b.id))[0];
      if (!target) break;
      const res = appointOffice(g, { factionId, officerId: target.id, rank });
      if (res.ok && !res.unchanged) {
        actions.push({ type: 'appoint_office', officerId: target.id, rank });
      }
    }
  }

  if (profile.swapOffices) {
    let swapsDone = 0;
    for (let pass = 0; pass < 2 && swapsDone < 2; pass++) {
      const lowerStrong = eligible
        .filter((o) => !o.officeChangedThisMonth && canDeploy(o))
        .sort((a, b) => (scoreMap.get(b.id) - scoreMap.get(a.id)) || (a.id - b.id));
      let swappedThisPass = false;

      for (const rising of lowerStrong) {
        const curRank = finiteOr(rising.officeRank, 0);
        const higherWeak = eligible
          .filter((o) => (
            o.id !== rising.id
            && !o.officeChangedThisMonth
            && finiteOr(o.officeRank, 0) > curRank
            && (scoreMap.get(rising.id) - scoreMap.get(o.id)) >= 25
          ))
          .sort((a, b) => (finiteOr(b.officeRank, 0) - finiteOr(a.officeRank, 0)) || (scoreMap.get(a.id) - scoreMap.get(b.id)));

        const donor = higherWeak[0];
        if (!donor) continue;
        const sw = swapOffices(g, { factionId, officerAId: rising.id, officerBId: donor.id });
        if (sw.ok && !sw.unchanged) {
          actions.push({ type: 'swap_office', risingId: rising.id, donorId: donor.id });
          swapsDone += 1;
          swappedThisPass = true;
          break;
        }
      }
      if (!swappedThisPass) break;
    }
  }

  return actions;
}

function equipCapturedVaultArtifactsForCities(g, factionId, targetCities, analysis, { allowReassign = false } = {}) {
  const actions = [];
  const candidates = analysis.servingOfficers.filter((o) => {
    const c = analysis.cityById.get(o.city);
    return c && !isCityUnderSiege(g, c) && !isOfficerLockedInBattle(g, o.id);
  });
  if (candidates.length === 0) return actions;

  const governorSet = new Set(analysis.ownedCities.map((c) => c.governor).filter((id) => id != null && id !== NONE));
  const vaultEntries = [];

  for (const city of targetCities) {
    if (!city || city.faction !== factionId || isCityUnderSiege(g, city)) continue;
    for (const v of getCityVault(g, city.id)) {
      if (v && v.item) {
        vaultEntries.push({
          artifactId: v.id,
          cityId: city.id,
          item: v.item,
          intrinsic: scoreArtifactIntrinsicValue(v.item),
        });
      }
    }
  }

  vaultEntries.sort((a, b) => (b.intrinsic - a.intrinsic) || (a.artifactId - b.artifactId));

  for (const entry of vaultEntries) {
    let bestTarget = null;
    for (const o of candidates) {
      const equipped = getOfficerEquippedItems(g, o);
      const existing = equipped[entry.item.slot];
      if (existing && existing.system === 'artifact') {
        if (scoreArtifactIntrinsicValue(existing) >= entry.intrinsic) continue;
      }
      const aff = scoreOfficerArtifactAffinity(g, o, entry.item, analysis.cityInfo.get(o.city), {
        isGovernor: governorSet.has(o.id),
      });
      if (!bestTarget || aff > bestTarget.aff || (aff === bestTarget.aff && o.id < bestTarget.officer.id)) {
        bestTarget = { officer: o, aff };
      }
    }
    if (!bestTarget) continue;
    const eq = equipArtifact(g, {
      officerId: bestTarget.officer.id,
      artifactId: entry.artifactId,
      cityId: entry.cityId,
    });
    if (eq.ok) {
      actions.push({
        type: 'equip_artifact',
        officerId: bestTarget.officer.id,
        artifactId: entry.artifactId,
        slot: entry.item.slot,
      });
    }
  }

  if (allowReassign) {
    let moves = 0;
    for (const slot of ITEM_SLOTS) {
      if (moves >= 2) break;
      const holders = [];
      const receivers = [];
      for (const o of candidates) {
        const eq = getOfficerEquippedItems(g, o);
        const cur = eq[slot];
        const info = analysis.cityInfo.get(o.city);
        if (cur && cur.system === 'artifact') {
          holders.push({
            officer: o,
            item: cur,
            aff: scoreOfficerArtifactAffinity(g, o, cur, info, { isGovernor: governorSet.has(o.id) }),
          });
        } else if (isFrontlineCity(info) && canDeploy(o)) {
          receivers.push({ officer: o, info });
        }
      }
      if (holders.length === 0 || receivers.length === 0) continue;

      holders.sort((a, b) => a.aff - b.aff);
      const weak = holders[0];
      let bestUpgrade = null;
      for (const rec of receivers) {
        const nextAff = scoreOfficerArtifactAffinity(g, rec.officer, weak.item, rec.info, {
          isGovernor: governorSet.has(rec.officer.id),
        });
        const gap = nextAff - weak.aff;
        if (gap >= 35 && (!bestUpgrade || gap > bestUpgrade.gap)) {
          bestUpgrade = { officer: rec.officer, gap };
        }
      }
      if (bestUpgrade) {
        const eq = equipArtifact(g, {
          officerId: bestUpgrade.officer.id,
          artifactId: weak.item.id,
          cityId: weak.officer.city,
        });
        if (eq.ok) {
          actions.push({
            type: 'reassign_artifact',
            fromOfficerId: weak.officer.id,
            toOfficerId: bestUpgrade.officer.id,
            artifactId: weak.item.id,
          });
          moves += 1;
        }
      }
    }
  }

  return actions;
}

function runCourtGovernorsAndInspectors(g, factionId, analysis) {
  const actions = [];
  const formalByProvince = new Map();

  for (const city of analysis.ownedCities) {
    if (isCityUnderSiege(g, city)) continue;
    const isPass = isPassCity(city);
    if (!isPass) {
      let arr = formalByProvince.get(city.province);
      if (!arr) {
        arr = [];
        formalByProvince.set(city.province, arr);
      }
      arr.push(city);
    }

    if (city.governorChangedThisMonth === true) continue;
    const garrison = analysis.garrisonsByCity.get(city.id) ?? [];
    const eligible = garrison.filter((o) => !isOfficerLockedInBattle(g, o.id));
    if (eligible.length === 0) continue;

    const scoreGov = (o) => {
      const pol = effStat(g, o, 'pol');
      const lead = effStat(g, o, 'lead');
      const isRuler = isFactionRuler(g, o);
      const safeLoy = isRuler || finiteOr(o.loyalty, 75) >= 72 ? 25 : 0;
      const bonus110 = !isPass && pol >= GOVERNOR_BONUS_POL_THRESHOLD ? 80 : 0;
      const deployBonus = canDeploy(o) ? 10 : -20;
      const rulerBonus = isRuler && !isPass ? 12 : 0;
      if (isPass) {
        return lead * 0.75 + pol * 0.45 + safeLoy + deployBonus;
      }
      return pol * 1.1 + bonus110 + safeLoy + deployBonus + rulerBonus;
    };

    eligible.sort((a, b) => (scoreGov(b) - scoreGov(a)) || (a.id - b.id));
    const best = eligible[0];
    const currentGov = getCityGovernor(g, city);
    if (!currentGov || (currentGov.id !== best.id && scoreGov(best) > scoreGov(currentGov) + 8)) {
      const res = appointGovernor(g, { cityId: city.id, officerId: best.id });
      if (res.ok && !res.unchanged) {
        actions.push({ type: 'appoint_governor', cityId: city.id, officerId: best.id });
      }
    }
  }

  for (const [provinceId, provCities] of formalByProvince.entries()) {
    const provCandidates = [];
    for (const c of provCities) {
      if (isCityUnderSiege(g, c)) continue;
      for (const o of analysis.garrisonsByCity.get(c.id) ?? []) {
        if (!isOfficerLockedInBattle(g, o.id)) provCandidates.push({ officer: o, city: c });
      }
    }
    if (provCandidates.length === 0) continue;

    const scoreInspector = ({ officer, city }) => {
      const pol = effStat(g, officer, 'pol');
      const gov = getCityGovernor(g, city);
      const govPol = gov ? effStat(g, gov, 'pol') : 0;
      const unlocksExtraDp = (pol >= GOVERNOR_BONUS_POL_THRESHOLD && govPol < GOVERNOR_BONUS_POL_THRESHOLD) ? 90 : 0;
      return pol + unlocksExtraDp + (canDeploy(officer) ? 10 : -15);
    };

    provCandidates.sort((a, b) => (scoreInspector(b) - scoreInspector(a)) || (a.officer.id - b.officer.id));
    const best = provCandidates[0];
    const currentInsp = getProvinceInspector(g, factionId, provinceId);
    const currentCity = currentInsp ? analysis.cityById.get(currentInsp.city) : null;
    const currentScore = currentInsp && currentCity ? scoreInspector({ officer: currentInsp, city: currentCity }) : -1;

    if (!currentInsp || scoreInspector(best) > currentScore + 15) {
      const res = appointProvinceInspector(g, {
        factionId,
        provinceId,
        officerId: best.officer.id,
      });
      if (res.ok && !res.dismissed) {
        actions.push({ type: 'appoint_inspector', provinceId, officerId: best.officer.id });
      }
    }
  }

  return actions;
}

function computeSustainableCitySoldiers(city, info) {
  const isPass = isPassCity(city);
  // Annualized city resource income plus reserve buffer determines sustainable active soldier ceiling.
  const annualGold = computeCityTaxGold(city) * TAX_MONTHS.length;
  const annualRice = HARVEST_MONTH != null ? computeCityHarvestRice(city) : 0;
  const monthlyGoldBudget = annualGold / 12 + Math.max(0, finiteOr(city.gold, 0) - 250) / 10;
  const monthlyRiceBudget = annualRice / 12 + Math.max(0, finiteOr(city.rice, 0) - 350) / 10;

  const goldSupported = Math.floor((monthlyGoldBudget / Math.max(1, UPKEEP_GOLD_PER_1K)) * 1000);
  const riceSupported = Math.floor((monthlyRiceBudget / Math.max(1, UPKEEP_RICE_PER_1K)) * 1000);
  const rawMax = Math.min(goldSupported, riceSupported);

  const minGarrison = (info?.isWarFront || isPass) && finiteOr(city.gold, 0) >= 200 && finiteOr(city.rice, 0) >= 400
    ? (isPass ? 5000 : 8000)
    : 2000;
  const frontScale = info?.isWarFront ? 1.15 : (info?.isFrontier || isPass ? 1.0 : 0.60);
  const target = Math.max(minGarrison, Math.floor((rawMax * frontScale) / 500) * 500);
  return Math.max(1000, Math.min(isPass ? 35000 : 65000, target));
}

function runFreeCityMaintenance(g, factionId, profile, analysis) {
  const actions = [];
  const shopWeapons = listStandardShopItems(g, { slot: 'weapon' }).sort((a, b) => (b.price ?? 0) - (a.price ?? 0));
  const shopArmors = listStandardShopItems(g, { slot: 'armor' }).sort((a, b) => (b.price ?? 0) - (a.price ?? 0));

  const sortedCities = [...analysis.ownedCities].sort((a, b) => {
    const da = analysis.cityInfo.get(a.id)?.distanceToFront ?? 99;
    const db = analysis.cityInfo.get(b.id)?.distanceToFront ?? 99;
    return da - db || a.id - b.id;
  });

  for (const city of sortedCities) {
    if (isCityUnderSiege(g, city)) continue;
    const info = analysis.cityInfo.get(city.id);
    const garrison = (analysis.garrisonsByCity.get(city.id) ?? []).filter((o) => !isOfficerLockedInBattle(g, o.id));
    if (garrison.length === 0) continue;

    // 1. Market balance & seasonal arbitrage: buy low on autumn gluts or shortages, sell surplus high into gold.
    if (city.facilities?.market) {
      const upkeep = estimateCityUpkeep(g, city);
      const rate = finiteOr(city.riceRate, 180);
      const minRiceFloor = Math.max(900, upkeep.riceCost * 4);
      const goldSafe = Math.max(250, upkeep.goldCost * profile.reserveMonths + 150);
      const bargainBuy = rate >= 205 && city.rice < Math.max(5500, upkeep.riceCost * 14) && city.gold > goldSafe + 700;
      const surplusSell = city.rice > Math.max(6500, upkeep.riceCost * 16) && (city.gold < 1200 || rate <= 165);
      const urgentSell = city.gold < Math.max(300, upkeep.goldCost * 3 + 150) && city.rice > Math.max(3200, upkeep.riceCost * 10);

      if ((city.rice < minRiceFloor && city.gold > goldSafe + 120) || bargainBuy) {
        const spendCap = bargainBuy ? 450 : 600;
        const spend = Math.min(spendCap, Math.floor((city.gold - goldSafe) / 50) * 50);
        if (spend >= 100) {
          const tRes = tradeRice(g, { cityId: city.id, mode: 'buy', goldAmount: spend });
          if (tRes.ok) actions.push({ type: 'trade_rice_buy', cityId: city.id, goldSpent: spend });
        }
      } else if (urgentSell || surplusSell) {
        const keepRice = Math.max(3000, upkeep.riceCost * 10);
        const sellCap = surplusSell ? 3000 : 2000;
        const sellRice = Math.min(sellCap, Math.floor((city.rice - keepRice) / 200) * 200);
        if (sellRice >= 400) {
          const tRes = tradeRice(g, { cityId: city.id, mode: 'sell', riceAmount: sellRice });
          if (tRes.ok) actions.push({ type: 'trade_rice_sell', cityId: city.id, riceSold: sellRice });
        }
      }
    }

    // 2. City Clinic: prioritize heavy_wound / severe_ill, then light conditions within reserve floor.
    if (city.facilities?.clinic) {
      const floor = computeDelegationReserveFloor(g, city, { reserveMonths: profile.reserveMonths });
      const sickList = [...garrison]
        .filter((o) => o.health !== 'healthy' || finiteOr(o.hp, 100) < 90)
        .sort((a, b) => {
          const sevA = (a.health === 'heavy_wound' || a.health === 'severe_ill') ? 2 : (a.health !== 'healthy' ? 1 : 0);
          const sevB = (b.health === 'heavy_wound' || b.health === 'severe_ill') ? 2 : (b.health !== 'healthy' ? 1 : 0);
          if (sevB !== sevA) return sevB - sevA;
          return scoreOfficerMilitary(g, b, info) - scoreOfficerMilitary(g, a, info);
        });

      for (const patient of sickList) {
        const isSevere = patient.health === 'heavy_wound' || patient.health === 'severe_ill' || finiteOr(patient.hp, 100) < 55;
        const reserveMin = isSevere ? Math.max(CLINIC_COST, Math.floor(floor.goldReserve * 0.45)) : floor.goldReserve;
        if (city.gold - CLINIC_COST < reserveMin) continue;
        const hRes = healOfficerAtCityClinic(g, { cityId: city.id, officerId: patient.id });
        if (hRes.ok) {
          actions.push({ type: 'clinic_heal', cityId: city.id, officerId: patient.id });
        }
      }
    }

    // 3. Loyalty Rewards: keep officers above the <80 entice danger window (core elites up to 86).
    const floorAfterClinic = computeDelegationReserveFloor(g, city, { reserveMonths: profile.reserveMonths });
    const loyaltyTargetFor = (o) => {
      const isCore = (effStat(g, o, 'lead') + effStat(g, o, 'war')) >= 160 || effStat(g, o, 'int') >= 95;
      return isCore ? 86 : 82;
    };
    const disloyal = [...garrison]
      .filter((o) => (
        !isFactionRuler(g, o)
        && finiteOr(o.loyalty, 75) < loyaltyTargetFor(o)
        && finiteOr(o.rewardsThisMonth, 0) < 2
        && finiteOr(o.loyalty, 75) < computeLoyaltyCap(g, o).cap
      ))
      .sort((a, b) => finiteOr(a.loyalty, 75) - finiteOr(b.loyalty, 75));

    for (const o of disloyal) {
      const critical = finiteOr(o.loyalty, 75) < 68;
      const minLeft = critical ? 120 : floorAfterClinic.goldReserve;
      if (city.gold - REWARD_GOLD_COST < minLeft) continue;
      const rRes = rewardCityOfficer(g, { cityId: city.id, officerId: o.id });
      if (rRes.ok) {
        actions.push({ type: 'reward_officer', cityId: city.id, officerId: o.id, loyalty: rRes.loyalty });
      }
    }

    // 4. Standard Shop Gear: equip frontline/active generals missing artifacts in weapon/armor slots.
    if (city.facilities?.weaponShop) {
      const shopFloor = computeDelegationReserveFloor(g, city, { reserveMonths: profile.reserveMonths });
      if (city.gold > shopFloor.goldReserve + 280) {
        let purchases = 0;
        const fighters = [...garrison]
          .filter((o) => canDeploy(o))
          .sort((a, b) => scoreOfficerMilitary(g, b, info) - scoreOfficerMilitary(g, a, info));

        for (const fighter of fighters) {
          if (purchases >= 2) break;
          for (const pool of [shopWeapons, shopArmors]) {
            if (purchases >= 2) break;
            let bestItem = null;
            let bestValue = 0;
            for (const item of pool) {
              const price = finiteOr(item.price, 0);
              if (city.gold - price < shopFloor.goldReserve + 180) continue;
              const gain = scoreStandardGearGain(g, fighter, item);
              if (gain > bestValue || (gain === bestValue && bestItem && price < bestItem.price)) {
                bestValue = gain;
                bestItem = item;
              }
            }
            if (bestItem && bestValue >= 2) {
              const bRes = buyCityStandardItem(g, { cityId: city.id, officerId: fighter.id, itemId: bestItem.id });
              if (bRes.ok) {
                actions.push({ type: 'buy_standard_item', cityId: city.id, officerId: fighter.id, itemId: bestItem.id });
                purchases += 1;
              }
            }
          }
        }
      }
    }

    // 5. Upkeep-Safe Soldier Assignment / Disbandment:
    // Move idle city.manpower onto healthy commanders up to sustainable budget & troopCap;
    // return troops of incapacitated interior officers or unaffordable surpluses back to zero-upkeep manpower.
    const sustainable = computeSustainableCitySoldiers(city, info);
    const estUpkeep = estimateCityUpkeep(g, city);
    let currentSoldiers = estUpkeep.activeSoldiers;
    const lowStock = city.gold < Math.max(120, estUpkeep.goldCost * 1.5) || city.rice < Math.max(180, estUpkeep.riceCost * 1.5);

    if (!isFrontlineCity(info) || currentSoldiers > sustainable * 1.15 || lowStock) {
      const cashCap = Math.floor(
        Math.min(city.gold / Math.max(1, UPKEEP_GOLD_PER_1K), city.rice / Math.max(1, UPKEEP_RICE_PER_1K)) * 1000 * 0.75,
      );
      const targetCap = lowStock
        ? Math.max(0, Math.min(sustainable, Math.floor(cashCap / CONSCRIPT_STEP) * CONSCRIPT_STEP))
        : sustainable;

      const trimCandidates = [...garrison]
        .filter((o) => finiteOr(o.soldiers, 0) > 0)
        .sort((a, b) => {
          const incA = canDeploy(a) ? 0 : 1;
          const incB = canDeploy(b) ? 0 : 1;
          if (incB !== incA) return incB - incA;
          return scoreOfficerMilitary(g, a, info) - scoreOfficerMilitary(g, b, info);
        });

      for (const o of trimCandidates) {
        const cur = Math.max(0, Math.round(finiteOr(o.soldiers, 0)));
        if (cur <= 0) continue;
        if (!canDeploy(o) && !info?.isWarFront) {
          const dRes = disbandSoldiers(g, { cityId: city.id, officerId: o.id, amount: cur });
          if (dRes.ok && dRes.delta < 0) {
            currentSoldiers += dRes.delta;
            actions.push({ type: 'disband_soldiers', cityId: city.id, officerId: o.id, delta: dRes.delta });
          }
        } else if (currentSoldiers > targetCap) {
          const floorKeep = info?.isWarFront && !lowStock ? Math.min(cur, 2000) : (lowStock ? 0 : 1000);
          const excess = Math.max(0, currentSoldiers - targetCap);
          const removable = Math.min(excess, Math.max(0, cur - floorKeep));
          const stepped = Math.floor(removable / CONSCRIPT_STEP) * CONSCRIPT_STEP;
          if (stepped >= CONSCRIPT_STEP) {
            const dRes = disbandSoldiers(g, { cityId: city.id, officerId: o.id, amount: stepped });
            if (dRes.ok && dRes.delta < 0) {
              currentSoldiers += dRes.delta;
              actions.push({ type: 'disband_soldiers', cityId: city.id, officerId: o.id, delta: dRes.delta });
            }
          }
        }
      }
    }

    const freeManpower = Math.max(0, Math.floor(finiteOr(city.manpower, 0)));
    const budgetRoom = Math.max(0, sustainable - currentSoldiers);
    if (freeManpower >= CONSCRIPT_STEP && budgetRoom >= CONSCRIPT_STEP && city.rice >= 450 && city.gold >= 160) {
      let availToAssign = Math.min(freeManpower, budgetRoom);
      const deployable = [...garrison]
        .filter((o) => canDeploy(o))
        .sort((a, b) => scoreOfficerMilitary(g, b, info) - scoreOfficerMilitary(g, a, info));

      for (const o of deployable) {
        if (availToAssign < CONSCRIPT_STEP) break;
        const cap = troopCap(g, o);
        const cur = Math.max(0, Math.round(finiteOr(o.soldiers, 0)));
        const room = Math.max(0, cap - cur);
        const grant = Math.floor(Math.min(room, availToAssign) / CONSCRIPT_STEP) * CONSCRIPT_STEP;
        if (grant < CONSCRIPT_STEP) continue;
        const aRes = assignSoldiers(g, { cityId: city.id, officerId: o.id, delta: grant });
        if (aRes.ok && aRes.delta > 0) {
          availToAssign -= aRes.delta;
          actions.push({ type: 'assign_soldiers', cityId: city.id, officerId: o.id, delta: aRes.delta });
        }
      }
    }
  }

  return actions;
}

export function runFactionCourtManagement(g, factionId, { difficulty = null, analysis = null } = {}) {
  const fac = findFactionObj(g, factionId);
  if (!fac || !fac.alive) return { ok: false, code: 'missing_or_eliminated_faction', actions: [] };

  const profile = resolveDifficultyProfile(g, difficulty);
  const territory = analysis ?? analyzeFactionTerritory(g, factionId);

  const officeActions = runCourtOffices(g, factionId, profile, territory);
  const artifactActions = equipCapturedVaultArtifactsForCities(
    g,
    factionId,
    territory.ownedCities,
    territory,
    { allowReassign: profile.reassignArtifacts },
  );
  const govActions = runCourtGovernorsAndInspectors(g, factionId, territory);
  const cityActions = runFreeCityMaintenance(g, factionId, profile, territory);

  return {
    ok: true,
    factionId,
    difficulty: profile.level,
    actions: [...officeActions, ...artifactActions, ...govActions, ...cityActions],
  };
}

// ---------- Layer 2: Per-City Domestic AI (Reuses delegation.js) ----------

export function selectAiCityDelegationPolicy(g, city, info) {
  if (!city) return 'balanced';
  if (isPassCity(city)) return 'military';
  if (finiteOr(city.order, 500) < 460 || finiteOr(city.warTornMonths, 0) > 0) return 'order';
  if (info?.isWarFront || info?.isFrontier) return 'military';
  if (info?.isSafeInterior && finiteOr(city.order, 0) >= 500) return 'prosperity';
  return 'balanced';
}

export function runFactionDomesticAi(g, factionId, { difficulty = null, analysis = null, rng = null } = {}) {
  const fac = findFactionObj(g, factionId);
  if (!fac || !fac.alive) return { ok: false, code: 'missing_or_eliminated_faction', cityResults: [] };

  const profile = resolveDifficultyProfile(g, difficulty);
  const activeRng = getAiRng(g, rng);
  const territory = analysis ?? analyzeFactionTerritory(g, factionId);
  const isAiNonPlayer = g?.playerFactionId !== factionId;
  const cityResults = [];

  for (const city of territory.ownedCities) {
    if (isCityUnderSiege(g, city)) continue;
    const info = territory.cityInfo.get(city.id);
    const policy = selectAiCityDelegationPolicy(g, city, info);
    setCityDelegation(g, { cityId: city.id, factionId, enabled: true, policy, locks: null });
    const res = runCityDelegation(g, city.id, { rng: activeRng, reserveMonths: profile.reserveMonths });

    // Transparent, documented Level 3 conscript efficiency bonus (+18% strictly within ratio & manpower caps).
    if (res.executed && isAiNonPlayer && profile.conscriptEfficiencyBonusPct > 0) {
      for (const act of res.actions) {
        if (act.action === 'conscript' && act.result?.recruited > 0) {
          const cap = Math.min(MANPOWER_MAX, maxConscriptableManpower(city));
          const bonus = Math.round((act.result.recruited * profile.conscriptEfficiencyBonusPct) / 100);
          const prevMp = city.manpower;
          const nextMp = Math.min(cap, prevMp + Math.max(0, bonus));
          const actualDelta = Math.max(0, nextMp - prevMp);
          if (actualDelta > 0) {
            city.manpower = nextMp;
            act.level3EfficiencyBonus = actualDelta;
          }
        }
      }
    }

    cityResults.push(res);
  }

  return {
    ok: true,
    factionId,
    difficulty: profile.level,
    cityResults,
  };
}

// ---------- Layer 3: Strategic Command Books Pool (Logistics, Attacks, Pass Breaking, Diplomacy) ----------

function runStrategicWoundedPullbackAndGarrisonFix(g, factionId, analysis, actions, marchedOfficerIds) {
  const fac = findFactionObj(g, factionId);
  if (!fac || finiteOr(fac.strategicBooks, 0) <= 0) return;

  // 1. Pull high-value incapacitated generals & strategists from non-clinic cities into clinic cities with free slots.
  if (analysis.reachableClinicCities.length > 0) {
    let pulled = 0;
    for (const city of analysis.ownedCities) {
      if (pulled >= 2 || finiteOr(fac.strategicBooks, 0) <= 0) break;
      if (city.facilities?.clinic || isCityUnderSiege(g, city)) continue;
      const garrison = analysis.garrisonsByCity.get(city.id) ?? [];
      const minKeep = isPassCity(city) ? 1 : 2;
      if (garrison.length <= minKeep) continue;

      const coreSick = garrison
        .filter((o) => (
          (o.health === 'heavy_wound' || o.health === 'severe_ill')
          && !isOfficerLockedInBattle(g, o.id)
          && !marchedOfficerIds.has(o.id)
          && (
            (effStat(g, o, 'lead') + effStat(g, o, 'war')) >= 150
            || effStat(g, o, 'int') >= 95
            || isFactionRuler(g, o)
          )
        ))
        .sort((a, b) => (
          (effStat(g, b, 'lead') + effStat(g, b, 'war') + effStat(g, b, 'int') * 0.5)
          - (effStat(g, a, 'lead') + effStat(g, a, 'war') + effStat(g, a, 'int') * 0.5)
        ));

      const patient = coreSick[0];
      if (!patient) continue;

      const clinicDest = analysis.reachableClinicCities
        .map((cid) => analysis.cityById.get(cid))
        .find((dest) => (
          dest
          && dest.id !== city.id
          && !isCityUnderSiege(g, dest)
          && canEnterCityGarrison(g, dest, 1).ok
          && hasFriendlySupplyPath(g, city, dest, factionId)
        ));

      if (clinicDest) {
        const rd = redeployOfficer(g, { officerId: patient.id, fromCityId: city.id, toCityId: clinicDest.id });
        if (rd.ok) {
          marchedOfficerIds.add(patient.id);
          pulled += 1;
          actions.push({ type: 'pullback_clinic', officerId: patient.id, fromCityId: city.id, toCityId: clinicDest.id });
        }
      }
    }
  }

  // 2. Emergency garrison reinforce if an owned frontline city or pass has 0 deployable armed officers.
  if (finiteOr(fac.strategicBooks, 0) <= 0) return;
  for (const info of analysis.cityInfo.values()) {
    if (finiteOr(fac.strategicBooks, 0) <= 0) break;
    if (!info.isFrontier && !info.isPass) continue;
    const dest = info.city;
    if (isCityUnderSiege(g, dest) || !canEnterCityGarrison(g, dest, 1).ok) continue;

    const garrison = getCityGarrisonOfficers(g, dest);
    const hasArmedDefender = garrison.some((o) => canDeploy(o) && finiteOr(o.soldiers, 0) > 0);
    if (hasArmedDefender) continue;

    for (const srcInfo of analysis.cityInfo.values()) {
      if (srcInfo.cityId === dest.id || isCityUnderSiege(g, srcInfo.city)) continue;
      if (!hasFriendlySupplyPath(g, srcInfo.city, dest, factionId)) continue;
      const srcGarrison = getCityGarrisonOfficers(g, srcInfo.city);
      const minReserve = srcInfo.isPass ? 2 : 1;
      if (srcGarrison.length <= minReserve) continue;

      const helper = srcGarrison
        .filter((o) => canDeploy(o) && finiteOr(o.soldiers, 0) >= 1000 && !marchedOfficerIds.has(o.id) && !isOfficerLockedInBattle(g, o.id))
        .sort((a, b) => finiteOr(b.soldiers, 0) - finiteOr(a.soldiers, 0))[0];
      if (!helper) continue;

      const rd = redeployOfficer(g, { officerId: helper.id, fromCityId: srcInfo.city.id, toCityId: dest.id });
      if (rd.ok) {
        marchedOfficerIds.add(helper.id);
        actions.push({ type: 'reinforce_vulnerable_node', officerId: helper.id, fromCityId: srcInfo.city.id, toCityId: dest.id });
        break;
      }
    }
  }
}

function runStrategicUnownedCaptures(g, factionId, analysis, actions, capturedThisTurn, marchedOfficerIds, rng) {
  const fac = findFactionObj(g, factionId);
  if (!fac || finiteOr(fac.strategicBooks, 0) <= 0) return;

  const opportunities = [];
  for (const info of analysis.cityInfo.values()) {
    const fromCity = info.city;
    if (isCityUnderSiege(g, fromCity) || capturedThisTurn.has(fromCity.id)) continue;
    const fromGarrison = getCityGarrisonOfficers(g, fromCity);
    if (fromGarrison.length < 2) continue; // Keep at least 1 officer at home (and never vacate own pass!).

    for (const unownedId of info.unownedNeighbors) {
      const toCity = analysis.cityById.get(unownedId);
      if (!toCity || toCity.faction !== NONE) continue;
      const route = canMarchRoute(g, { fromCityId: fromCity.id, toCityId: toCity.id, factionId });
      if (!route.ok) continue;

      const isPass = isPassCity(toCity);
      const priority = (isPass ? 2000 : 0) + finiteOr(toCity.pop, 0) / 100 + finiteOr(toCity.commerce, 0);
      opportunities.push({ fromCity, toCity, priority });
    }
  }

  opportunities.sort((a, b) => (b.priority - a.priority) || (a.toCity.id - b.toCity.id));

  let capturesDone = 0;
  for (const opp of opportunities) {
    if (capturesDone >= 2 || finiteOr(fac.strategicBooks, 0) <= 0) break;
    if (opp.toCity.faction !== NONE) continue;
    const fromGarrison = getCityGarrisonOfficers(g, opp.fromCity);
    if (fromGarrison.length < 2) continue;

    // Select 1-2 armed deployable officers while leaving best governor behind.
    const gov = getCityGovernor(g, opp.fromCity);
    const eligible = fromGarrison
      .filter((o) => canDeploy(o) && finiteOr(o.soldiers, 0) >= 1000 && !marchedOfficerIds.has(o.id) && !isOfficerLockedInBattle(g, o.id))
      .sort((a, b) => {
        const aGovPen = gov && a.id === gov.id ? -40 : 0;
        const bGovPen = gov && b.id === gov.id ? -40 : 0;
        return (effStat(g, b, 'lead') + bGovPen) - (effStat(g, a, 'lead') + aGovPen);
      });

    const maxSend = Math.min(2, fromGarrison.length - 1, garrisonCapOf(opp.toCity));
    const attackers = eligible.slice(0, Math.max(0, maxSend));
    if (attackers.length === 0) continue;

    const totalTroops = attackers.reduce((s, o) => s + finiteOr(o.soldiers, 0), 0);
    const minRiceNeed = computeDailyRice(totalTroops) * 20;
    const safeMaxRice = Math.floor(finiteOr(opp.fromCity.rice, 0) * 0.55);
    if (safeMaxRice < minRiceNeed) continue;
    const riceCarried = Math.min(safeMaxRice, Math.max(minRiceNeed, computeDailyRice(totalTroops) * 25));
    const goldCarried = Math.min(300, Math.max(0, Math.floor(finiteOr(opp.fromCity.gold, 0) * 0.15)));

    const res = runAutoBattle(g, {
      fromCityId: opp.fromCity.id,
      toCityId: opp.toCity.id,
      attackerIds: attackers.map((o) => o.id),
      commanderId: attackers[0].id,
      goldCarried,
      riceCarried,
      rng,
    });

    if (res.ok && res.captured) {
      for (const o of attackers) marchedOfficerIds.add(o.id);
      capturedThisTurn.add(opp.toCity.id);
      checkEmptyPassRevert(g, opp.fromCity.id);
      const freshAnalysis = analyzeFactionTerritory(g, factionId);
      equipCapturedVaultArtifactsForCities(g, factionId, [opp.toCity], freshAnalysis, { allowReassign: false });
      capturesDone += 1;
      actions.push({
        type: 'capture_unowned',
        fromCityId: opp.fromCity.id,
        toCityId: opp.toCity.id,
        isPass: isPassCity(opp.toCity),
        attackerIds: attackers.map((o) => o.id),
      });
    }
  }
}

function runStrategicLogisticsAndForwarding(g, factionId, profile, analysis, actions, marchedOfficerIds) {
  const fac = findFactionObj(g, factionId);
  if (!fac || finiteOr(fac.strategicBooks, 0) <= 0) return;

  // 1. Supply rich interior -> starved frontline/pass cities.
  const needy = [...analysis.cityInfo.values()]
    .filter((i) => !isCityUnderSiege(g, i.city) && (i.isWarFront || i.isPass) && (i.city.rice < 1200 || i.city.gold < 400))
    .sort((a, b) => (a.city.rice - b.city.rice) || (a.cityId - b.cityId));

  const donors = [...analysis.cityInfo.values()]
    .filter((i) => !isCityUnderSiege(g, i.city) && !i.isWarFront && !i.isPass && (i.city.rice > 3800 || i.city.gold > 1600))
    .sort((a, b) => (b.city.rice + b.city.gold * 2) - (a.city.rice + a.city.gold * 2));

  let transports = 0;
  for (const destInfo of needy) {
    if (transports >= 1 || finiteOr(fac.strategicBooks, 0) <= 1) break;
    const dest = destInfo.city;
    for (const srcInfo of donors) {
      const src = srcInfo.city;
      if (src.id === dest.id || !hasFriendlySupplyPath(g, src, dest, factionId)) continue;
      const srcFloor = computeDelegationReserveFloor(g, src, { reserveMonths: profile.reserveMonths });
      const sendGold = dest.gold < 450 ? Math.min(800, Math.max(0, Math.floor((src.gold - srcFloor.goldReserve - 300) * 0.5))) : 0;
      const sendRice = dest.rice < 1400 ? Math.min(2400, Math.max(0, Math.floor((src.rice - srcFloor.riceReserve - 800) * 0.5))) : 0;
      const sendMp = isPassCity(dest) && dest.manpower < 3000 && src.manpower > 5000
        ? Math.min(3000, Math.floor((src.manpower - 3500) / 500) * 500)
        : 0;
      if (sendGold < 150 && sendRice < 600 && sendMp < 1000) continue;

      const tRes = transportResources(g, {
        fromCityId: src.id,
        toCityId: dest.id,
        gold: sendGold,
        rice: sendRice,
        manpower: sendMp,
      });
      if (tRes.ok) {
        transports += 1;
        actions.push({ type: 'transport_supply', fromCityId: src.id, toCityId: dest.id, moved: tRes.moved });
        break;
      }
    }
  }

  // 2. Forward healthy high-stat combat officers & top strategists from safe interior (>= 3 garrison) to frontline.
  if (finiteOr(fac.strategicBooks, 0) < 2) return;
  const frontTargets = [...analysis.cityInfo.values()]
    .filter((i) => !isCityUnderSiege(g, i.city) && i.isWarFront && !i.isPass && canEnterCityGarrison(g, i.city, 1).ok)
    .sort((a, b) => b.threatRatio - a.threatRatio);

  if (frontTargets.length === 0) return;
  const dest = frontTargets[0].city;

  const interiorSources = [...analysis.cityInfo.values()]
    .filter((i) => !isCityUnderSiege(g, i.city) && i.isSafeInterior && getCityGarrisonOfficers(g, i.city).length >= 3);

  let forwarded = 0;
  for (const srcInfo of interiorSources) {
    if (forwarded >= 2 || finiteOr(fac.strategicBooks, 0) < 2) break;
    if (!hasFriendlySupplyPath(g, srcInfo.city, dest, factionId)) continue;
    const gov = getCityGovernor(g, srcInfo.city);
    const movers = getCityGarrisonOfficers(g, srcInfo.city)
      .filter((o) => (
        o.id !== gov?.id
        && canDeploy(o)
        && !marchedOfficerIds.has(o.id)
        && !isOfficerLockedInBattle(g, o.id)
        && ((effStat(g, o, 'lead') + effStat(g, o, 'war')) >= 155 || effStat(g, o, 'int') >= 95)
      ))
      .sort((a, b) => (
        (effStat(g, b, 'lead') + effStat(g, b, 'war') + effStat(g, b, 'int') * 0.5)
        - (effStat(g, a, 'lead') + effStat(g, a, 'war') + effStat(g, a, 'int') * 0.5)
      ));

    const mover = movers[0];
    if (!mover) continue;
    const rd = redeployOfficer(g, { officerId: mover.id, fromCityId: srcInfo.city.id, toCityId: dest.id });
    if (rd.ok) {
      marchedOfficerIds.add(mover.id);
      forwarded += 1;
      actions.push({ type: 'forward_officer', officerId: mover.id, fromCityId: srcInfo.city.id, toCityId: dest.id });
    }
  }
}

function estimateTargetDefensePower(g, toCity) {
  const selection = selectBattleDefenders(g, toCity, { maxCount: BATTLE_DEPLOY_CAP });
  const armed = selection.deployed.filter((o) => Math.max(0, Math.round(finiteOr(o.soldiers, 0))) > 0);
  if (armed.length === 0) return { isUncontested: true, defScore: 0, defTroops: 0 };

  const basePow = officerCombatPower(g, armed);
  const defStat = finiteOr(toCity.defense, 50);
  const wallMult = (isPassCity(toCity) ? 1.40 : 1.20) + (clamp(defStat, 0, 999) / 999) * 0.26;
  return {
    isUncontested: false,
    defScore: basePow.score * wallMult,
    defTroops: basePow.totalTroops,
  };
}

function runStrategicOffensives(
  g,
  factionId,
  profile,
  analysis,
  actions,
  capturedThisTurn,
  marchedOfficerIds,
  rng,
  autoResolveAgainstPlayer,
  pendingPlayerBattles,
) {
  const fac = findFactionObj(g, factionId);
  if (!fac || finiteOr(fac.strategicBooks, 0) <= 0) return;

  const queuedPlayerTargets = new Set();

  for (let atkIdx = 0; atkIdx < profile.maxAttacksPerTurn && (finiteOr(fac.strategicBooks, 0) - pendingPlayerBattles.length) > 0; atkIdx++) {
    const candidates = [];

    for (const info of analysis.cityInfo.values()) {
      const fromCity = info.city;
      if (isCityUnderSiege(g, fromCity) || capturedThisTurn.has(fromCity.id)) continue;

      const garrison = getCityGarrisonOfficers(g, fromCity);
      const minKeep = isPassCity(fromCity) ? 1 : (info.enemyNeighbors.length > 1 || garrison.length >= 2 ? 1 : 0);
      if (garrison.length <= minKeep) continue;

      const available = garrison
        .filter((o) => canDeploy(o) && finiteOr(o.soldiers, 0) >= 1000 && !marchedOfficerIds.has(o.id) && !o.foughtThisMonth && !isOfficerLockedInBattle(g, o.id))
        .sort((a, b) => scoreOfficerMilitary(g, b, info) - scoreOfficerMilitary(g, a, info));
      if (available.length === 0) continue;

      const maxSend = Math.min(BATTLE_DEPLOY_CAP, garrison.length - minKeep);
      if (maxSend <= 0) continue;
      const roster = available.slice(0, maxSend);

      const attPow = officerCombatPower(g, roster, { excludeIds: marchedOfficerIds, forAttack: true, onlyDeployable: true });
      if (attPow.count === 0 || attPow.totalTroops <= 0) continue;

      // Require >= 22 days of battle rice while keeping a minimal rice buffer in fromCity.
      const riceBudget = Math.max(0, Math.floor(finiteOr(fromCity.rice, 0) - 250));
      let trimmedRoster = [...roster];
      let trimmedTroops = attPow.totalTroops;
      while (trimmedRoster.length > 1 && computeDailyRice(trimmedTroops) * 22 > riceBudget) {
        const dropped = trimmedRoster.pop();
        trimmedTroops -= finiteOr(dropped.soldiers, 0);
      }
      const needed22Days = computeDailyRice(trimmedTroops) * 22;
      if (riceBudget < needed22Days) continue;

      const trimmedPow = trimmedRoster.length === roster.length
        ? attPow
        : officerCombatPower(g, trimmedRoster, { excludeIds: marchedOfficerIds, forAttack: true, onlyDeployable: true });

      const carriedRice = Math.min(riceBudget, Math.max(needed22Days, computeDailyRice(trimmedTroops) * 28));
      const carriedGold = Math.min(400, Math.max(0, Math.floor((finiteOr(fromCity.gold, 0) - 200) * 0.25)));

      for (const targetId of info.enemyNeighbors) {
        const toCity = analysis.cityById.get(targetId);
        if (!toCity || toCity.faction === NONE || toCity.faction === factionId || areAllied(g, factionId, toCity.faction)) {
          continue;
        }
        if (queuedPlayerTargets.has(toCity.id)) continue;
        // Strictly validate road route & pass blocking via warcore.
        const route = canMarchRoute(g, { fromCityId: fromCity.id, toCityId: toCity.id, factionId });
        if (!route.ok) continue;

        const targetDef = estimateTargetDefensePower(g, toCity);
        // Avoid piecemeal trickle raids against defended cities; concentrate real expedition forces.
        const minExpeditionTroops = countFormalCities(g, factionId) <= 1 ? 2500 : 4500;
        if (!targetDef.isUncontested && trimmedTroops < minExpeditionTroops) continue;
        const ratioThreshold = isPassCity(toCity) ? profile.passAttackRatio : profile.attackPowerRatio;
        const combatRatio = targetDef.isUncontested ? 99 : trimmedPow.score / Math.max(1, targetDef.defScore);
        if (!targetDef.isUncontested && combatRatio < ratioThreshold) continue;

        // Prioritize enemy-held passes blocking expansion, exposed weak cities, and strong win ratios.
        const targetFac = findFactionObj(g, toCity.faction);
        const isCapital = targetFac && targetFac.capital === toCity.id ? 28 : 0;
        const isBlockingPass = isPassCity(toCity) ? 35 : 0;
        const uncontestedBonus = targetDef.isUncontested ? 55 : 0;
        const score = combatRatio * 40 + isBlockingPass + isCapital + uncontestedBonus - Math.min(20, toCity.defense / 50);

        candidates.push({
          fromCity,
          toCity,
          roster: trimmedRoster,
          carriedRice,
          carriedGold,
          combatRatio,
          score,
          targetFactionId: toCity.faction,
        });
      }
    }

    if (candidates.length === 0) break;
    candidates.sort((a, b) => (b.score - a.score) || (a.toCity.id - b.toCity.id));
    const best = candidates[0];

    if (!autoResolveAgainstPlayer && best.targetFactionId === g?.playerFactionId) {
      pendingPlayerBattles.push({
        attackerFaction: factionId,
        fromCityId: best.fromCity.id,
        toCityId: best.toCity.id,
        attackerIds: best.roster.map((o) => o.id),
        commanderId: best.roster[0].id,
        riceCarried: best.carriedRice,
        goldCarried: best.carriedGold,
        combatRatio: Number(best.combatRatio.toFixed(2)),
      });
      queuedPlayerTargets.add(best.toCity.id);
      for (const o of best.roster) marchedOfficerIds.add(o.id);
      continue;
    }

    const res = runAutoBattle(g, {
      fromCityId: best.fromCity.id,
      toCityId: best.toCity.id,
      attackerIds: best.roster.map((o) => o.id),
      commanderId: best.roster[0].id,
      goldCarried: best.carriedGold,
      riceCarried: best.carriedRice,
      rng,
    });

    if (!res.ok) break;
    for (const o of best.roster) marchedOfficerIds.add(o.id);
    if (res.captured) {
      capturedThisTurn.add(best.toCity.id);
      checkEmptyPassRevert(g, best.fromCity.id);
      const freshAnalysis = analyzeFactionTerritory(g, factionId);
      equipCapturedVaultArtifactsForCities(g, factionId, [best.toCity], freshAnalysis, { allowReassign: false });
    }
    actions.push({
      type: 'sortie_attack',
      fromCityId: best.fromCity.id,
      toCityId: best.toCity.id,
      isPass: isPassCity(best.toCity),
      captured: Boolean(res.captured),
      winner: res.winner ?? null,
    });
  }
}

function runStrategicDiplomacy(g, factionId, profile, analysis, actions, rng, { reservedBooks = 0 } = {}) {
  const fac = findFactionObj(g, factionId);
  const availBooks = () => Math.max(0, finiteOr(fac?.strategicBooks, 0) - reservedBooks);
  if (!fac || availBooks() <= 0) return;

  const alliedSet = new Set(analysis.alliedFactions);
  let hostileList = [...analysis.hostileFactions].filter((fid) => !alliedSet.has(fid));
  const hostileSet = new Set(hostileList);

  // Collect bordering allied faction IDs for deadlock breaking & anti-hegemon reassessment.
  const borderingAlliesSet = new Set();
  let totalOwnTroops = 0;
  for (const info of analysis.cityInfo.values()) {
    totalOwnTroops += info.ownTroops ?? 0;
    for (const aid of info.alliedNeighbors ?? []) {
      const nb = analysis.cityById.get(aid);
      if (nb && nb.faction != null && nb.faction !== NONE && alliedSet.has(nb.faction)) {
        borderingAlliesSet.add(nb.faction);
      }
    }
  }
  const borderingAllies = [...borderingAlliesSet].sort((a, b) => a - b);
  const ownFormal = countFormalCities(g, factionId);
  const myBreachPen = Math.max(0, Math.round(finiteOr(g?.diplomacy?.breachPenalty?.[factionId], 0)));

  // 0. Controlled alliance break: break out of all-allied expansion deadlocks or resist runaway hegemons.
  if (myBreachPen === 0 && borderingAllies.length > 0 && availBooks() > 0) {
    let breakTarget = null;
    let breakReason = null;

    if (hostileList.length === 0 && ownFormal >= 2 && totalOwnTroops >= 8000) {
      // Every neighbor is an ally: break with either the strongest hegemon or weakest neighbor to resume expansion.
      const ranked = borderingAllies
        .map((fid) => ({ fid, cities: countFormalCities(g, fid) }))
        .sort((a, b) => (b.cities >= 10 ? 1 : 0) - (a.cities >= 10 ? 1 : 0) || a.cities - b.cities || a.fid - b.fid);
      breakTarget = ranked[0]?.fid ?? null;
      breakReason = 'deadlock';
    } else if (ownFormal >= 3 && totalOwnTroops >= 10000) {
      const hegemonAlly = borderingAllies
        .map((fid) => ({ fid, cities: countFormalCities(g, fid) }))
        .filter((x) => x.cities >= 12 && (x.cities >= 14 || x.cities >= ownFormal * 2))
        .sort((a, b) => b.cities - a.cities || a.fid - b.fid)[0];
      if (hegemonAlly && rng.next() < 0.35) {
        breakTarget = hegemonAlly.fid;
        breakReason = 'anti_hegemon';
      }
    }

    if (breakTarget != null) {
      const bRes = breakAlliance(g, { factionId, targetFactionId: breakTarget });
      if (bRes.ok) {
        alliedSet.delete(breakTarget);
        hostileSet.add(breakTarget);
        if (!hostileList.includes(breakTarget)) hostileList.push(breakTarget);
        actions.push({ type: 'diplomacy_break', targetFactionId: breakTarget, reason: breakReason });
      }
    }
  }

  if (hostileList.length === 0 || availBooks() <= 0) return;

  const minHit = Math.max(MIN_AI_DIPLOMACY_HIT_PCT, profile.minDiplomacyHitPct);
  const freeOfficers = analysis.servingOfficers.filter((o) => {
    const city = analysis.cityById.get(o.city);
    return city && !isCityUnderSiege(g, city) && !isOfficerLockedInBattle(g, o.id);
  });
  if (freeOfficers.length === 0) return;

  const bestChaEnvoy = [...freeOfficers].sort((a, b) => effStat(g, b, 'cha') - effStat(g, a, 'cha') || (a.id - b.id))[0];
  const bestIntEnvoy = [...freeOfficers].sort((a, b) => effStat(g, b, 'int') - effStat(g, a, 'int') || (a.id - b.id))[0];
  const maxAllies = ownFormal <= 3 ? 2 : 1;

  for (let attempt = 0; attempt < profile.maxDiplomacyPerTurn && availBooks() > 0; attempt++) {
    if (hostileList.length === 0) break;
    if (rng.next() >= profile.diplomacyChance) continue;
    let acted = false;

    // 1. Alliance attempt when exposed on >= 2 hostile fronts and under dynamic alliance cap (never appease runaway hegemons).
    if (hostileList.length >= 2 && alliedSet.size < maxAllies && bestChaEnvoy) {
      const envoyCity = analysis.cityById.get(bestChaEnvoy.city);
      const giftGold = envoyCity && envoyCity.gold > 1400 ? 200 : 0;
      const rankedNeighbors = hostileList
        .filter((fid) => {
          const fc = countFormalCities(g, fid);
          return !(fc >= 12 && fc >= ownFormal * 2);
        })
        .map((fid) => {
          const prev = previewAlly(g, {
            factionId,
            targetFactionId: fid,
            envoyId: bestChaEnvoy.id,
            giftGold,
          });
          return prev.ok ? { fid, p: prev.p } : null;
        })
        .filter((x) => x && x.p >= minHit)
        .sort((a, b) => b.p - a.p || a.fid - b.fid);

      if (rankedNeighbors.length > 0) {
        const chosen = rankedNeighbors[0];
        const aRes = proposeAlliance(g, {
          factionId,
          targetFactionId: chosen.fid,
          envoyId: bestChaEnvoy.id,
          giftGold,
          rng,
        });
        if (aRes.ok) {
          actions.push({ type: 'diplomacy_ally', targetFactionId: chosen.fid, accepted: aRes.accepted, p: chosen.p });
          if (aRes.accepted) {
            alliedSet.add(chosen.fid);
            hostileSet.delete(chosen.fid);
            hostileList = hostileList.filter((fid) => fid !== chosen.fid);
          }
          acted = true;
        }
      }
    }

    // 2. Entice low-loyalty (< 80) enemy non-ruler officers in bordering hostile factions (skip high entice resistance).
    if (!acted && bestChaEnvoy && availBooks() > 0 && hostileSet.size > 0) {
      const envoyCity = analysis.cityById.get(bestChaEnvoy.city);
      if (envoyCity && canEnterCityGarrison(g, envoyCity, 1).ok) {
        const enticeCandidates = toValues(g?.officers)
          .filter((o) => (
            isAliveOfficer(o)
            && o.status === 'serving'
            && hostileSet.has(o.faction)
            && !o.isRuler
            && finiteOr(o.loyalty, 100) < ENTICE_MAX_TARGET_LOYALTY
            && finiteOr(g?.diplomacy?.enticeResistance?.[`${factionId}:${o.id}`], 0) < 2
          ))
          .sort((a, b) => (
            (effStat(g, b, 'lead') + effStat(g, b, 'war') + effStat(g, b, 'int') - finiteOr(b.loyalty, 80))
            - (effStat(g, a, 'lead') + effStat(g, a, 'war') + effStat(g, a, 'int') - finiteOr(a.loyalty, 80))
          ))
          .slice(0, 10);

        let bestEntice = null;
        const minEnticeHit = Math.max(45, minHit);
        for (const target of enticeCandidates) {
          const prev = previewEntice(g, { factionId, envoyId: bestChaEnvoy.id, targetOfficerId: target.id });
          if (!prev.ok || prev.p < minEnticeHit) continue;
          if (!bestEntice || prev.p > bestEntice.p) bestEntice = { target, p: prev.p };
        }
        if (bestEntice) {
          const eRes = enticeOfficer(g, {
            factionId,
            envoyId: bestChaEnvoy.id,
            targetOfficerId: bestEntice.target.id,
            rng,
          });
          if (eRes.ok) {
            if (eRes.defected && eRes.fromCityId != null) {
              checkEmptyPassRevert(g, eRes.fromCityId);
            }
            actions.push({
              type: 'diplomacy_entice',
              targetOfficerId: bestEntice.target.id,
              defected: eRes.defected,
              p: bestEntice.p,
            });
            acted = true;
          }
        }
      }
    }

    // 3. Alienate (sow discord) against high-value bordering enemy non-rulers to open future entice windows.
    if (!acted && bestIntEnvoy && availBooks() > 0 && hostileSet.size > 0) {
      const alienateCandidates = toValues(g?.officers)
        .filter((o) => (
          isAliveOfficer(o)
          && o.status === 'serving'
          && hostileSet.has(o.faction)
          && !o.isRuler
          && finiteOr(o.loyalty, 100) < 96
          && finiteOr(o.loyalty, 100) > 52
          && finiteOr(g?.diplomacy?.alienateResistance?.[`${factionId}:${o.id}`], 0) < 2
        ))
        .sort((a, b) => {
          const scoreO = (o) => {
            const loy = finiteOr(o.loyalty, 85);
            const nearWindow = loy >= 70 && loy <= 92 ? 35 : 0;
            return effStat(g, o, 'lead') + effStat(g, o, 'war') + effStat(g, o, 'int') + nearWindow;
          };
          return scoreO(b) - scoreO(a);
        })
        .slice(0, 10);

      let bestAlienate = null;
      for (const target of alienateCandidates) {
        const prev = previewAlienate(g, { factionId, envoyId: bestIntEnvoy.id, targetOfficerId: target.id });
        if (!prev.ok || prev.p < minHit) continue;
        if (!bestAlienate || prev.p > bestAlienate.p) bestAlienate = { target, p: prev.p };
      }
      if (bestAlienate) {
        const alRes = alienateOfficer(g, {
          factionId,
          envoyId: bestIntEnvoy.id,
          targetOfficerId: bestAlienate.target.id,
          rng,
        });
        if (alRes.ok) {
          actions.push({
            type: 'diplomacy_alienate',
            targetOfficerId: bestAlienate.target.id,
            succeeded: alRes.succeeded,
            p: bestAlienate.p,
          });
        }
      }
    }
  }
}

export function runFactionStrategicAi(g, factionId, {
  difficulty = null,
  analysis = null,
  rng = null,
  autoResolveAgainstPlayer = true,
} = {}) {
  const fac = findFactionObj(g, factionId);
  if (!fac || !fac.alive) {
    return { ok: false, code: 'missing_or_eliminated_faction', actions: [], pendingPlayerBattles: [] };
  }

  const profile = resolveDifficultyProfile(g, difficulty);
  const activeRng = getAiRng(g, rng);
  const actions = [];
  const pendingPlayerBattles = [];
  const capturedThisTurn = new Set();
  const marchedOfficerIds = new Set();

  let territory = analysis ?? analyzeFactionTerritory(g, factionId);
  runStrategicWoundedPullbackAndGarrisonFix(g, factionId, territory, actions, marchedOfficerIds);

  if (finiteOr(fac.strategicBooks, 0) > 0) {
    runStrategicUnownedCaptures(g, factionId, territory, actions, capturedThisTurn, marchedOfficerIds, activeRng);
  }
  if (finiteOr(fac.strategicBooks, 0) > 0) {
    territory = analyzeFactionTerritory(g, factionId);
    runStrategicLogisticsAndForwarding(g, factionId, profile, territory, actions, marchedOfficerIds);
  }
  if (finiteOr(fac.strategicBooks, 0) > 0) {
    territory = analyzeFactionTerritory(g, factionId);
    runStrategicOffensives(
      g,
      factionId,
      profile,
      territory,
      actions,
      capturedThisTurn,
      marchedOfficerIds,
      activeRng,
      autoResolveAgainstPlayer,
      pendingPlayerBattles,
    );
  }
  if ((finiteOr(fac.strategicBooks, 0) - pendingPlayerBattles.length) > 0) {
    territory = analyzeFactionTerritory(g, factionId);
    runStrategicDiplomacy(g, factionId, profile, territory, actions, activeRng, {
      reservedBooks: pendingPlayerBattles.length,
    });
  }

  return {
    ok: true,
    factionId,
    difficulty: profile.level,
    remainingStrategicBooks: finiteOr(fac.strategicBooks, 0),
    actions,
    pendingPlayerBattles,
  };
}

// ---------- Turn & Full-Campaign Drivers ----------

function applyLevel3TaxEfficiencyBonus(g, factionId, profile) {
  if (profile.taxEfficiencyBonusPct <= 0 || g?.playerFactionId === factionId) return 0;
  const month = finiteOr(g?.month, 0);
  const inTaxMonth = TAX_MONTHS.includes(month);
  const inHarvestMonth = month === HARVEST_MONTH;
  if (!inTaxMonth && !inHarvestMonth) return 0;

  // Guard per (turn, month, factionId) so repeated calls in the same month cannot double-apply.
  if (!g.aiTaxBonusApplied || typeof g.aiTaxBonusApplied !== 'object') g.aiTaxBonusApplied = {};
  const turnKey = `${finiteOr(g?.turn, 1)}:${month}:${factionId}`;
  if (g.aiTaxBonusApplied[turnKey]) return 0;
  g.aiTaxBonusApplied[turnKey] = true;

  let totalCitiesBoosted = 0;
  const pct = profile.taxEfficiencyBonusPct / 100;
  for (const city of toValues(g?.cities)) {
    if (!city || city.faction !== factionId || isCityUnderSiege(g, city)) continue;
    if (inTaxMonth) {
      city.gold = Math.min(GOLD_MAX, Math.round(finiteOr(city.gold, 0) + computeCityTaxGold(city) * pct));
    }
    if (inHarvestMonth) {
      city.rice = Math.min(RICE_MAX, Math.round(finiteOr(city.rice, 0) + computeCityHarvestRice(city) * pct));
    }
    totalCitiesBoosted += 1;
  }
  return totalCitiesBoosted;
}

export function runFactionAiTurn(g, factionId, {
  difficulty = null,
  rng = null,
  autoResolveAgainstPlayer = true,
} = {}) {
  const fac = findFactionObj(g, factionId);
  if (!fac || !fac.alive) return { ok: false, code: 'missing_or_eliminated_faction' };

  const profile = resolveDifficultyProfile(g, difficulty);
  const activeRng = getAiRng(g, rng);

  applyLevel3TaxEfficiencyBonus(g, factionId, profile);

  const initialAnalysis = analyzeFactionTerritory(g, factionId);
  const court = runFactionCourtManagement(g, factionId, {
    difficulty: profile.level,
    analysis: initialAnalysis,
  });

  const postCourtAnalysis = analyzeFactionTerritory(g, factionId);
  const domestic = runFactionDomesticAi(g, factionId, {
    difficulty: profile.level,
    analysis: postCourtAnalysis,
    rng: activeRng,
  });

  const strategic = runFactionStrategicAi(g, factionId, {
    difficulty: profile.level,
    analysis: postCourtAnalysis,
    rng: activeRng,
    autoResolveAgainstPlayer,
  });

  const artifactInvariants = validateArtifactInvariants(g);

  return {
    ok: true,
    factionId,
    difficulty: profile.level,
    court,
    domestic,
    strategic,
    artifactInvariants,
  };
}

export function runAllAiTurns(g, {
  skipPlayer = true,
  difficulty = null,
  rng = null,
  autoResolveAgainstPlayer = true,
} = {}) {
  if (!g) return { ok: false, code: 'missing_game', factionResults: [], pendingPlayerBattles: [] };
  const activeRng = getAiRng(g, rng);
  const factionResults = [];
  const pendingPlayerBattles = [];

  const factionIds = toValues(g.factions)
    .filter((f) => f && f.alive && !(skipPlayer && f.id === g.playerFactionId))
    .map((f) => f.id)
    .sort((a, b) => a - b);

  for (const fid of factionIds) {
    const fac = findFactionObj(g, fid);
    if (!fac || !fac.alive) continue;
    const res = runFactionAiTurn(g, fid, {
      difficulty,
      rng: activeRng,
      autoResolveAgainstPlayer,
    });
    factionResults.push(res);
    if (res.strategic?.pendingPlayerBattles?.length) {
      pendingPlayerBattles.push(...res.strategic.pendingPlayerBattles);
    }
  }

  return {
    ok: true,
    factionResults,
    pendingPlayerBattles,
  };
}

export function stepAiCampaignMonth(g, {
  skipPlayer = false,
  difficulty = null,
  rng = null,
  autoResolveAgainstPlayer = true,
} = {}) {
  if (!g) return { ok: false, code: 'missing_game' };
  const activeRng = getAiRng(g, rng);
  const aiTurn = runAllAiTurns(g, {
    skipPlayer,
    difficulty,
    rng: activeRng,
    autoResolveAgainstPlayer,
  });
  const monthReport = advanceMonth(g, { rng: activeRng });
  for (const d of monthReport.deaths ?? []) {
    if (d.cityId != null) {
      checkEmptyPassRevert(g, d.cityId);
    }
  }
  return {
    ok: true,
    aiTurn,
    monthReport,
    outcome: monthReport.outcome,
  };
}

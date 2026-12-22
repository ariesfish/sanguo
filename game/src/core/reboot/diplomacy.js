// 150-scale diplomacy engine: symmetric ruleset probability checks (zero 8-bit wraparound),
// 12-month alliances & unilateral breach penalties, sow discord (alienate) with repeat resistance,
// and officer defection (entice) carrying personal equipped unique artifacts.
// Every diplomatic action costs 1 national strategic command book and 0 domestic points.
// Pure core module: imports only from src/core/reboot/; no DOM, no three, no Node APIs, zero CJK.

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
  relationBonusWithRuler,
  LOYALTY_MIN,
  LOYALTY_MAX,
} from './officer.js';
import {
  getOfficerEffects,
  getFactionAuraEffects,
} from './items.js';
import {
  countFormalCities,
  getCityGarrisonOfficers,
  releaseOffice,
  canEnterCityGarrison,
  MANPOWER_MAX,
} from './office.js';
import {
  spendStrategicBook,
  getCityGovernor,
  computeCityDomesticPoints,
  DEFAULT_OFFICER_MORALE,
  GOLD_MAX,
  RICE_MAX,
} from './domestic.js';

export const ALLIANCE_DURATION = 12;
export const ALLY_BASE_MOD = -10;
export const BREACH_PENALTY_AMOUNT = 24;
export const BREACH_PENALTY_MAX = 48;
export const BREACH_PENALTY_DECAY = 4;
export const BREACH_REPUTATION_LOSS = 20;
export const PAIR_BREACH_PENALTY = 20;

export const ALIENATE_MAX_TARGET_LOYALTY = LOYALTY_MAX;
export const ALIENATE_MIN_DROP = 6;
export const ALIENATE_MAX_DROP = 18;
export const ALIENATE_RESISTANCE_MAX = 3;

export const ENTICE_MAX_TARGET_LOYALTY = 80;
export const ENTICE_BASE_MOD = -22;
export const ENTICE_RESISTANCE_MAX = 3;

export const GIFT_GOLD_UNIT = 100;
export const GIFT_RICE_UNIT = 200;
export const MAX_GIFT_MOD = 18;

const finiteOr = (v, fallback = 0) => {
  if (v == null || v === '') return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
};

function isValidNonNegativeNumber(v) {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0;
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

function isAliveOfficer(o) {
  return Boolean(o) && finiteOr(o.hp, 100) > 0;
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

function ensureDiplomacyState(g) {
  if (!g.diplomacy || typeof g.diplomacy !== 'object') {
    g.diplomacy = {
      alliances: [],
      breachPenalty: {},
      pairBreachPenalty: {},
      alienateResistance: {},
      enticeResistance: {},
    };
  }
  if (!Array.isArray(g.diplomacy.alliances)) g.diplomacy.alliances = [];
  if (!g.diplomacy.breachPenalty || typeof g.diplomacy.breachPenalty !== 'object') {
    g.diplomacy.breachPenalty = {};
  }
  if (!g.diplomacy.pairBreachPenalty || typeof g.diplomacy.pairBreachPenalty !== 'object') {
    g.diplomacy.pairBreachPenalty = {};
  }
  if (!g.diplomacy.alienateResistance || typeof g.diplomacy.alienateResistance !== 'object') {
    g.diplomacy.alienateResistance = {};
  }
  if (!g.diplomacy.enticeResistance || typeof g.diplomacy.enticeResistance !== 'object') {
    g.diplomacy.enticeResistance = {};
  }
  return g.diplomacy;
}

function canonicalPair(a, b) {
  return a < b ? [a, b] : [b, a];
}

function matchesDiploScope(scope, actionKind) {
  const sc = scope ?? 'all_diplo';
  if (sc === 'all_diplo') return true;
  if (actionKind === 'ally') {
    return sc === 'ally' || sc === 'diplo_sow' || sc === 'diplo_recruit';
  }
  if (actionKind === 'alienate') {
    return sc === 'alienate' || sc === 'diplo_sow';
  }
  if (actionKind === 'entice') {
    return sc === 'entice' || sc === 'diplo_recruit';
  }
  return false;
}

// Aggregates envoy scoped diplomatic item bonuses, same-city chaAura (for ally/entice),
// plus faction-wide imperial aura without double-counting.
function computeDiploBonuses(g, envoy, factionId, actionKind, envoyCity = null) {
  const { effects } = getOfficerEffects(g, envoy);
  let itemBonus = 0;
  for (const e of effects) {
    if (e.effect === 'imperial_aura') continue;
    const bonus = finiteOr(e.params?.diploHitBonus, 0);
    if (bonus !== 0 && matchesDiploScope(e.params?.scope, actionKind)) {
      itemBonus += bonus;
    }
  }
  const factionAuraBonus = finiteOr(getFactionAuraEffects(g, factionId)?.diploHitBonus, 0);
  let chaAuraBonus = 0;
  if (envoyCity && (actionKind === 'ally' || actionKind === 'entice')) {
    const hasChaAura = getCityGarrisonOfficers(g, envoyCity).some(
      (mate) => getOfficerEffects(g, mate).mods.chaAura === true,
    );
    if (hasChaAura) chaAuraBonus = 4;
  }
  return {
    itemBonus: Math.round(itemBonus),
    factionAuraBonus: Math.round(factionAuraBonus),
    chaAuraBonus,
    total: Math.round(itemBonus + factionAuraBonus + chaAuraBonus),
  };
}

function validateEnvoyContext(g, factionId, envoyId) {
  const fac = findFaction(g, factionId);
  if (!fac) return { ok: false, code: 'missing_faction' };
  if (!isFactionAlive(g, fac)) return { ok: false, code: 'faction_eliminated' };

  const envoy = findOfficer(g, envoyId);
  if (!envoy) return { ok: false, code: 'missing_envoy' };
  if (!isAliveOfficer(envoy)) return { ok: false, code: 'envoy_dead' };
  if (envoy.faction !== fac.id || (envoy.status != null && envoy.status !== 'serving')) {
    return { ok: false, code: 'wrong_faction' };
  }

  const envoyCity = findCity(g, envoy.city);
  if (!envoyCity || envoyCity.faction !== fac.id) {
    return { ok: false, code: 'envoy_not_in_friendly_city' };
  }
  if (isOfficerLockedInBattle(g, envoy.id) || isCityUnderSiege(g, envoyCity)) {
    return { ok: false, code: 'locked_in_battle' };
  }

  return { ok: true, fac, envoy, envoyCity };
}

function isTargetFactionRuler(target, targetFac) {
  if (!target) return false;
  if (target.isRuler === true) return true;
  if (targetFac && targetFac.ruler != null) {
    return targetFac.ruler === target.id || (Boolean(target.key) && targetFac.ruler === target.key);
  }
  return false;
}

// ---------- Alliance Query Helpers ----------

function resolveFactionId(g, ref) {
  if (ref == null || ref === NONE) return NONE;
  const fac = findFaction(g, ref);
  if (fac && fac.id != null && fac.id !== NONE) return fac.id;
  if (!g?.factions && typeof ref === 'number' && Number.isFinite(ref)) return ref;
  return NONE;
}

export function getAlliance(g, factionAId, factionBId) {
  const idA = resolveFactionId(g, factionAId);
  const idB = resolveFactionId(g, factionBId);
  if (idA === NONE || idB === NONE || idA === idB) return null;
  const list = g?.diplomacy?.alliances;
  if (!Array.isArray(list)) return null;
  const [lo, hi] = canonicalPair(idA, idB);
  for (const rec of list) {
    if (!rec || finiteOr(rec.monthsLeft, 0) <= 0) continue;
    const ra0 = typeof rec.a === 'number' ? rec.a : resolveFactionId(g, rec.a);
    const rb0 = typeof rec.b === 'number' ? rec.b : resolveFactionId(g, rec.b);
    if (ra0 === NONE || rb0 === NONE) continue;
    const [ra, rb] = canonicalPair(ra0, rb0);
    if (ra === lo && rb === hi) return rec;
  }
  return null;
}

export function areAllied(g, factionAId, factionBId) {
  return getAlliance(g, factionAId, factionBId) !== null;
}

export function countFactionAlliances(g, factionId) {
  const id = resolveFactionId(g, factionId);
  if (id === NONE) return 0;
  const list = g?.diplomacy?.alliances;
  if (!Array.isArray(list)) return 0;
  let count = 0;
  for (const rec of list) {
    if (!rec || finiteOr(rec.monthsLeft, 0) <= 0) continue;
    const ra = typeof rec.a === 'number' ? rec.a : resolveFactionId(g, rec.a);
    const rb = typeof rec.b === 'number' ? rec.b : resolveFactionId(g, rec.b);
    if (ra === id || rb === id) count += 1;
  }
  return count;
}

// ---------- Alliance Proposal (1 Strategic Book, 12 Months) ----------

export function previewAlly(
  g,
  { factionId, targetFactionId, envoyId, giftGold = 0, giftRice = 0 } = {},
) {
  const ctx = validateEnvoyContext(g, factionId, envoyId);
  if (!ctx.ok) return ctx;
  const { fac, envoy, envoyCity } = ctx;

  const targetFac = findFaction(g, targetFactionId);
  if (!targetFac) return { ok: false, code: 'missing_target_faction' };
  if (targetFac.id === fac.id) return { ok: false, code: 'same_faction' };
  if (!isFactionAlive(g, targetFac)) return { ok: false, code: 'target_faction_eliminated' };
  if (areAllied(g, fac.id, targetFac.id)) return { ok: false, code: 'already_allied' };

  if (!isValidNonNegativeNumber(giftGold) || !isValidNonNegativeNumber(giftRice)) {
    return { ok: false, code: 'invalid_amount' };
  }
  const goldGift = Math.floor(giftGold);
  const riceGift = Math.floor(giftRice);
  if (Math.floor(finiteOr(envoyCity.gold, 0)) < goldGift) {
    return { ok: false, code: 'insufficient_gold', available: envoyCity.gold, required: goldGift };
  }
  if (Math.floor(finiteOr(envoyCity.rice, 0)) < riceGift) {
    return { ok: false, code: 'insufficient_rice', available: envoyCity.rice, required: riceGift };
  }

  const targetRuler = findOfficer(g, targetFac.ruler);
  if (!targetRuler || !isAliveOfficer(targetRuler)) {
    return { ok: false, code: 'missing_target_ruler' };
  }
  if (
    isOfficerLockedInBattle(g, targetRuler.id)
    || isCityUnderSiege(g, targetRuler.city)
    || isCityUnderSiege(g, targetFac.capital)
  ) {
    return { ok: false, code: 'locked_in_battle' };
  }

  const myRuler = findOfficer(g, fac.ruler);
  const atkMain = effStat(g, envoy, 'cha');
  const atkSub = effStat(g, envoy, 'int');
  const defMain = effStat(g, targetRuler, 'int');
  const defSub = effStat(g, targetRuler, 'cha');

  const myCities = countFormalCities(g, fac.id);
  const theirCities = countFormalCities(g, targetFac.id);
  const cityDeltaMod = Math.round(clamp((myCities - theirCities) * 3, -15, 15));

  const rawRel = myRuler ? relationBonusWithRuler(g, myRuler.id, targetRuler.id) : 0;
  const relationMod = rawRel < 0 ? Math.round(rawRel * 1.8) : Math.round(rawRel * 1.2);

  const giftMod = Math.round(
    clamp(
      Math.floor(goldGift / GIFT_GOLD_UNIT) * 2 + Math.floor(riceGift / GIFT_RICE_UNIT) * 2,
      0,
      MAX_GIFT_MOD,
    ),
  );

  const diploBonuses = computeDiploBonuses(g, envoy, fac.id, 'ally', envoyCity);
  const breachPenalty = Math.max(0, Math.round(finiteOr(g?.diplomacy?.breachPenalty?.[fac.id], 0)));
  const [pairLo, pairHi] = canonicalPair(fac.id, targetFac.id);
  const pairBreachPenalty = Math.max(0, Math.round(finiteOr(g?.diplomacy?.pairBreachPenalty?.[`${pairLo}:${pairHi}`], 0)));
  const targetAllianceCount = countFactionAlliances(g, targetFac.id);
  const allyCrowdMod = targetAllianceCount > 0 ? -targetAllianceCount * 8 : 0;
  const hegemonMod = (myCities >= 8 && myCities >= Math.max(2, theirCities * 2)) ? -10 : 0;

  const mod = cityDeltaMod
    + relationMod
    + giftMod
    + diploBonuses.total
    + allyCrowdMod
    + hegemonMod
    - breachPenalty
    - pairBreachPenalty;
  const params = {
    atkMain,
    atkSub,
    defMain,
    defSub,
    base: ALLY_BASE_MOD,
    mod,
    atkLuck: effStat(g, envoy, 'luck'),
    defLuck: effStat(g, targetRuler, 'luck'),
  };

  return {
    ok: true,
    ...previewCheck(params),
    modifiers: {
      cityDeltaMod,
      relationMod,
      giftMod,
      itemBonus: diploBonuses.itemBonus,
      factionAuraBonus: diploBonuses.factionAuraBonus,
      allyCrowdMod,
      hegemonMod,
      breachPenalty,
      pairBreachPenalty,
    },
    gift: { gold: goldGift, rice: riceGift },
    params,
  };
}

export function proposeAlliance(
  g,
  { factionId, targetFactionId, envoyId, giftGold = 0, giftRice = 0, rng = null } = {},
) {
  const prev = previewAlly(g, { factionId, targetFactionId, envoyId, giftGold, giftRice });
  if (!prev.ok) return prev;

  const fac = findFaction(g, factionId);
  const targetFac = findFaction(g, targetFactionId);
  const envoy = findOfficer(g, envoyId);
  const envoyCity = findCity(g, envoy.city);

  const sb = spendStrategicBook(g, fac.id, 1);
  if (!sb.ok) return sb;

  const dip = ensureDiplomacyState(g);

  // Deduct sincerity gift from envoy's city on attempt; credit target capital when owned,
  // else target ruler's owned city, else first city owned by target faction.
  const goldSpent = prev.gift.gold;
  const riceSpent = prev.gift.rice;
  envoyCity.gold = Math.max(0, Math.floor(finiteOr(envoyCity.gold, 0)) - goldSpent);
  envoyCity.rice = Math.max(0, Math.floor(finiteOr(envoyCity.rice, 0)) - riceSpent);
  const targetCapital = findCity(g, targetFac.capital);
  const targetRuler = findOfficer(g, targetFac.ruler);
  const targetRulerCity = targetRuler ? findCity(g, targetRuler.city) : null;
  let giftRecipientCity = null;
  if (targetCapital && targetCapital.faction === targetFac.id) {
    giftRecipientCity = targetCapital;
  } else if (targetRulerCity && targetRulerCity.faction === targetFac.id) {
    giftRecipientCity = targetRulerCity;
  } else {
    giftRecipientCity = toValues(g?.cities)
      .filter((c) => c && c.faction === targetFac.id)
      .sort((a, b) => a.id - b.id)[0] ?? null;
  }
  if (giftRecipientCity) {
    giftRecipientCity.gold = Math.min(GOLD_MAX, Math.floor(finiteOr(giftRecipientCity.gold, 0)) + goldSpent);
    giftRecipientCity.rice = Math.min(RICE_MAX, Math.floor(finiteOr(giftRecipientCity.rice, 0)) + riceSpent);
  }

  const activeRng = getActiveRng(g, rng);
  const check = resolveCheck({ ...prev.params, rng: activeRng });
  const xpResult = awardDomesticAction(envoy, 'diplomacy');

  if (check.success) {
    const [a, b] = canonicalPair(fac.id, targetFac.id);
    const alliance = {
      a,
      b,
      monthsLeft: ALLIANCE_DURATION,
      formedYear: Math.floor(finiteOr(g?.year, 189)),
      formedMonth: Math.floor(finiteOr(g?.month, 0)),
    };
    dip.alliances.push(alliance);
    return {
      ok: true,
      accepted: true,
      alliance,
      modifiers: prev.modifiers,
      giftSpent: { gold: goldSpent, rice: riceSpent },
      check,
      remainingStrategicBooks: sb.remaining,
      xpResult,
    };
  }

  return {
    ok: true,
    accepted: false,
    alliance: null,
    modifiers: prev.modifiers,
    giftSpent: { gold: goldSpent, rice: riceSpent },
    check,
    remainingStrategicBooks: sb.remaining,
    xpResult,
  };
}

// ---------- Unilateral Break Alliance (1 Strategic Book, Reputation & Subordinate Loyalty Dip) ----------

export function breakAlliance(g, { factionId, targetFactionId } = {}) {
  const fac = findFaction(g, factionId);
  if (!fac) return { ok: false, code: 'missing_faction' };
  if (!isFactionAlive(g, fac)) return { ok: false, code: 'faction_eliminated' };

  const targetFac = findFaction(g, targetFactionId);
  if (!targetFac) return { ok: false, code: 'missing_target_faction' };
  if (targetFac.id === fac.id) return { ok: false, code: 'same_faction' };
  if (!isFactionAlive(g, targetFac)) return { ok: false, code: 'target_faction_eliminated' };
  if (g?.inBattle === true) return { ok: false, code: 'locked_in_battle' };

  const existing = getAlliance(g, fac.id, targetFac.id);
  if (!existing) return { ok: false, code: 'not_allied' };

  const sb = spendStrategicBook(g, fac.id, 1);
  if (!sb.ok) return sb;

  const dip = ensureDiplomacyState(g);
  const [lo, hi] = canonicalPair(fac.id, targetFac.id);
  dip.alliances = dip.alliances.filter((rec) => {
    if (!rec) return false;
    const ra0 = typeof rec.a === 'number' ? rec.a : resolveFactionId(g, rec.a);
    const rb0 = typeof rec.b === 'number' ? rec.b : resolveFactionId(g, rec.b);
    if (ra0 === NONE || rb0 === NONE) return true;
    const [ra, rb] = canonicalPair(ra0, rb0);
    return !(ra === lo && rb === hi);
  });

  const prevBreach = Math.max(0, Math.round(finiteOr(dip.breachPenalty[fac.id], 0)));
  dip.breachPenalty[fac.id] = Math.round(clamp(prevBreach + BREACH_PENALTY_AMOUNT, 0, BREACH_PENALTY_MAX));
  const pairKey = `${lo}:${hi}`;
  const prevPairBreach = Math.max(0, Math.round(finiteOr(dip.pairBreachPenalty[pairKey], 0)));
  dip.pairBreachPenalty[pairKey] = Math.round(clamp(prevPairBreach + PAIR_BREACH_PENALTY, 0, BREACH_PENALTY_MAX));

  const prevRep = Math.max(0, Math.round(finiteOr(fac.reputation, 100)));
  fac.reputation = Math.max(0, prevRep - BREACH_REPUTATION_LOSS);

  // Righteous / non-ruler subordinates suffer a 4..8 loyalty dip (clamped >= LOYALTY_MIN); rulers remain 100.
  const loyaltyDrops = [];
  for (const o of toValues(g?.officers)) {
    if (!isAliveOfficer(o) || o.faction !== fac.id) continue;
    if (o.status != null && o.status !== 'serving') continue;
    if (isTargetFactionRuler(o, fac)) {
      o.loyalty = LOYALTY_MAX;
      continue;
    }
    const cha = effStat(g, o, 'cha');
    const dipAmt = cha >= 100 ? 8 : (cha >= 75 ? 6 : 4);
    const prevLoy = Math.round(clamp(finiteOr(o.loyalty, 75), 0, LOYALTY_MAX));
    const nextLoy = Math.min(prevLoy, Math.max(LOYALTY_MIN, prevLoy - dipAmt));
    o.loyalty = nextLoy;
    if (nextLoy !== prevLoy) {
      loyaltyDrops.push({
        officerId: o.id,
        officerKey: o.key,
        prevLoyalty: prevLoy,
        loyalty: nextLoy,
        delta: nextLoy - prevLoy,
      });
    }
  }

  return {
    ok: true,
    factionId: fac.id,
    targetFactionId: targetFac.id,
    breachPenalty: dip.breachPenalty[fac.id],
    prevReputation: prevRep,
    reputation: fac.reputation,
    loyaltyDrops,
    remainingStrategicBooks: sb.remaining,
  };
}

// ---------- Alienate / Sow Discord (1 Strategic Book, Target Loyalty < 100 & Non-Ruler & Non-Allied) ----------

export function previewAlienate(g, { factionId, envoyId, targetOfficerId } = {}) {
  const ctx = validateEnvoyContext(g, factionId, envoyId);
  if (!ctx.ok) return ctx;
  const { fac, envoy } = ctx;

  const target = findOfficer(g, targetOfficerId);
  if (!target) return { ok: false, code: 'missing_target' };
  if (!isAliveOfficer(target)) return { ok: false, code: 'target_dead' };
  if (target.faction == null || target.faction === NONE || (target.status != null && target.status !== 'serving')) {
    return { ok: false, code: 'target_not_enemy' };
  }
  if (target.faction === fac.id) return { ok: false, code: 'same_faction' };

  const targetFac = findFaction(g, target.faction);
  if (!targetFac || !isFactionAlive(g, targetFac)) return { ok: false, code: 'target_faction_eliminated' };
  if (areAllied(g, fac.id, targetFac.id)) return { ok: false, code: 'target_faction_allied' };
  if (isTargetFactionRuler(target, targetFac)) return { ok: false, code: 'target_is_ruler' };
  const targetCity = findCity(g, target.city);
  if (isOfficerLockedInBattle(g, target.id) || isCityUnderSiege(g, targetCity)) {
    return { ok: false, code: 'locked_in_battle' };
  }

  const targetLoyalty = Math.round(clamp(finiteOr(target.loyalty, 75), 0, LOYALTY_MAX));
  if (targetLoyalty >= ALIENATE_MAX_TARGET_LOYALTY) {
    return { ok: false, code: 'target_loyalty_immune', loyalty: targetLoyalty };
  }
  if (targetLoyalty <= LOYALTY_MIN) {
    return { ok: false, code: 'target_loyalty_at_floor', loyalty: targetLoyalty };
  }

  const atkMain = effStat(g, envoy, 'int');
  const atkSub = effStat(g, envoy, 'cha');
  const defMain = effStat(g, target, 'int');
  const defSub = Math.round(targetLoyalty * 1.2);

  const resKey = `${fac.id}:${target.id}`;
  const priorUses = Math.max(0, Math.floor(finiteOr(g?.diplomacy?.alienateResistance?.[resKey], 0)));
  const diploBonuses = computeDiploBonuses(g, envoy, fac.id, 'alienate');

  // Target's bond/rivalry with their own ruler shifts susceptibility to sowing discord.
  const targetRuler = findOfficer(g, targetFac.ruler);
  const relWithOwnRuler = targetRuler ? relationBonusWithRuler(g, target.id, targetRuler.id) : 0;
  const targetRulerRelMod = relWithOwnRuler < 0 ? 8 : (relWithOwnRuler >= 12 ? -10 : 0);

  const mod = diploBonuses.total + targetRulerRelMod;
  const params = {
    atkMain,
    atkSub,
    defMain,
    defSub,
    base: 0,
    mod,
    priorUses,
    atkLuck: effStat(g, envoy, 'luck'),
    defLuck: effStat(g, target, 'luck'),
  };

  return {
    ok: true,
    ...previewCheck(params),
    targetLoyalty,
    priorUses,
    modifiers: {
      itemBonus: diploBonuses.itemBonus,
      factionAuraBonus: diploBonuses.factionAuraBonus,
      targetRulerRelMod,
    },
    params,
  };
}

export function alienateOfficer(g, { factionId, envoyId, targetOfficerId, rng = null } = {}) {
  const prev = previewAlienate(g, { factionId, envoyId, targetOfficerId });
  if (!prev.ok) return prev;

  const fac = findFaction(g, factionId);
  const envoy = findOfficer(g, envoyId);
  const target = findOfficer(g, targetOfficerId);

  const sb = spendStrategicBook(g, fac.id, 1);
  if (!sb.ok) return sb;

  const dip = ensureDiplomacyState(g);
  const activeRng = getActiveRng(g, rng);
  const check = resolveCheck({ ...prev.params, rng: activeRng });
  const xpResult = awardDomesticAction(envoy, 'diplomacy');

  const resKey = `${fac.id}:${target.id}`;
  const prevLoyalty = prev.targetLoyalty;

  if (check.success) {
    const margin = Math.max(0, finiteOr(check.margin, 0));
    const rawDrop = ALIENATE_MIN_DROP + Math.round(clamp(margin / 5, 0, 10)) + (check.crit ? 2 : 0);
    const drop = Math.round(clamp(rawDrop, ALIENATE_MIN_DROP, ALIENATE_MAX_DROP));
    const nextLoyalty = Math.min(prevLoyalty, Math.max(LOYALTY_MIN, prevLoyalty - drop));
    target.loyalty = nextLoyalty;
    const nextUses = Math.min(ALIENATE_RESISTANCE_MAX, prev.priorUses + 1);
    dip.alienateResistance[resKey] = nextUses;

    return {
      ok: true,
      succeeded: true,
      targetOfficerId: target.id,
      targetKey: target.key,
      prevLoyalty,
      loyalty: nextLoyalty,
      loyaltyDelta: nextLoyalty - prevLoyalty,
      priorUsesAfter: nextUses,
      modifiers: prev.modifiers,
      check,
      remainingStrategicBooks: sb.remaining,
      xpResult,
    };
  }

  return {
    ok: true,
    succeeded: false,
    targetOfficerId: target.id,
    targetKey: target.key,
    prevLoyalty,
    loyalty: prevLoyalty,
    loyaltyDelta: 0,
    priorUsesAfter: prev.priorUses,
    modifiers: prev.modifiers,
    check,
    remainingStrategicBooks: sb.remaining,
    xpResult,
  };
}

// ---------- Entice / Defection (1 Strategic Book, Loyalty < 80, Non-Ruler, Non-Allied, Garrison Space) ----------

export function previewEntice(g, { factionId, envoyId, targetOfficerId } = {}) {
  const ctx = validateEnvoyContext(g, factionId, envoyId);
  if (!ctx.ok) return ctx;
  const { fac, envoy, envoyCity } = ctx;

  const target = findOfficer(g, targetOfficerId);
  if (!target) return { ok: false, code: 'missing_target' };
  if (!isAliveOfficer(target)) return { ok: false, code: 'target_dead' };
  if (target.faction == null || target.faction === NONE || (target.status != null && target.status !== 'serving')) {
    return { ok: false, code: 'target_not_enemy' };
  }
  if (target.faction === fac.id) return { ok: false, code: 'same_faction' };

  const targetFac = findFaction(g, target.faction);
  if (!targetFac || !isFactionAlive(g, targetFac)) return { ok: false, code: 'target_faction_eliminated' };
  if (areAllied(g, fac.id, targetFac.id)) return { ok: false, code: 'target_faction_allied' };
  if (isTargetFactionRuler(target, targetFac)) return { ok: false, code: 'target_is_ruler' };

  const targetCity = findCity(g, target.city);
  if (isOfficerLockedInBattle(g, target.id) || isCityUnderSiege(g, targetCity)) {
    return { ok: false, code: 'locked_in_battle' };
  }

  const targetLoyalty = Math.round(clamp(finiteOr(target.loyalty, LOYALTY_MAX), 0, LOYALTY_MAX));
  if (targetLoyalty >= ENTICE_MAX_TARGET_LOYALTY) {
    return {
      ok: false,
      code: 'target_loyalty_too_high',
      loyalty: targetLoyalty,
      maxLoyalty: ENTICE_MAX_TARGET_LOYALTY,
    };
  }

  const room = canEnterCityGarrison(g, envoyCity, 1);
  if (!room.ok) {
    return { ok: false, code: 'garrison_full', current: room.current, cap: room.cap };
  }

  const myRuler = findOfficer(g, fac.ruler);
  const enemyRuler = findOfficer(g, targetFac.ruler);

  const atkMain = effStat(g, envoy, 'cha');
  const atkSub = effStat(g, envoy, 'int');
  const defMain = Math.round(targetLoyalty * 1.55);
  const defSub = enemyRuler ? effStat(g, enemyRuler, 'cha') : 80;

  const relWithMyRuler = myRuler ? relationBonusWithRuler(g, target.id, myRuler.id) : 0;
  const relWithEnemyRuler = enemyRuler ? relationBonusWithRuler(g, target.id, enemyRuler.id) : 0;
  const relationMod = relWithMyRuler - relWithEnemyRuler;

  const resKey = `${fac.id}:${target.id}`;
  const priorUses = Math.max(0, Math.floor(finiteOr(g?.diplomacy?.enticeResistance?.[resKey], 0)));
  const diploBonuses = computeDiploBonuses(g, envoy, fac.id, 'entice', envoyCity);
  const mod = relationMod + diploBonuses.total;

  const params = {
    atkMain,
    atkSub,
    defMain,
    defSub,
    base: ENTICE_BASE_MOD,
    mod,
    priorUses,
    atkLuck: effStat(g, envoy, 'luck'),
    defLuck: effStat(g, target, 'luck'),
  };

  return {
    ok: true,
    ...previewCheck(params),
    priorUses,
    modifiers: {
      relWithMyRuler,
      relWithEnemyRuler,
      relationMod,
      itemBonus: diploBonuses.itemBonus,
      factionAuraBonus: diploBonuses.factionAuraBonus,
    },
    params,
  };
}

export function enticeOfficer(g, { factionId, envoyId, targetOfficerId, rng = null } = {}) {
  const prev = previewEntice(g, { factionId, envoyId, targetOfficerId });
  if (!prev.ok) return prev;

  const fac = findFaction(g, factionId);
  const envoy = findOfficer(g, envoyId);
  const envoyCity = findCity(g, envoy.city);
  const target = findOfficer(g, targetOfficerId);

  const sb = spendStrategicBook(g, fac.id, 1);
  if (!sb.ok) return sb;

  const dip = ensureDiplomacyState(g);
  const activeRng = getActiveRng(g, rng);
  const check = resolveCheck({ ...prev.params, rng: activeRng });
  const xpResult = awardDomesticAction(envoy, 'diplomacy');
  const resKey = `${fac.id}:${target.id}`;

  if (!check.success) {
    const nextUses = Math.min(ENTICE_RESISTANCE_MAX, prev.priorUses + 1);
    dip.enticeResistance[resKey] = nextUses;
    return {
      ok: true,
      defected: false,
      targetOfficerId: target.id,
      targetKey: target.key,
      priorUsesAfter: nextUses,
      modifiers: prev.modifiers,
      check,
      remainingStrategicBooks: sb.remaining,
      xpResult,
    };
  }

  const oldFactionId = target.faction;
  const oldCityId = target.city;
  const oldCity = findCity(g, oldCityId);
  const oldSoldiers = Math.max(0, Math.round(finiteOr(target.soldiers, 0)));

  // 1. Release target's old military office seal (troops are returned directly to old city manpower below).
  const officeRelease = releaseOffice(g, target, { reason: 'other', reconcileOverflow: false });

  // 2. Return old soldiers to old city's manpower (clamped at MANPOWER_MAX) if old city still belongs to old faction.
  let returnedManpower = 0;
  if (oldSoldiers > 0 && oldCity && oldCity.faction === oldFactionId) {
    const prevMp = Math.max(0, Math.round(finiteOr(oldCity.manpower, 0)));
    oldCity.manpower = Math.min(MANPOWER_MAX, prevMp + oldSoldiers);
    returnedManpower = oldCity.manpower - prevMp;
  }
  target.soldiers = 0;

  // 3. Clear old province inspector appointment if target held one.
  if (g.provinceInspectors?.[oldFactionId]) {
    for (const [provId, inspId] of Object.entries(g.provinceInspectors[oldFactionId])) {
      if (inspId === target.id) delete g.provinceInspectors[oldFactionId][provId];
    }
  }

  // 4. Transfer officer to envoyCity under factionId — preserving all personal equipped unique artifacts!
  target.faction = fac.id;
  target.city = envoyCity.id;
  target.status = 'serving';
  target.isRuler = false;
  target.rewardsThisMonth = 0;
  target.morale = DEFAULT_OFFICER_MORALE;

  const hasCanonicalArtifacts = Boolean(
    g?.artifacts && typeof g.artifacts === 'object' && Object.keys(g.artifacts).length > 0,
  );
  const carriedArtifacts = hasCanonicalArtifacts
    ? Object.values(g.artifacts)
      .filter((rec) => rec && rec.holderType === 'officer' && rec.holderId === target.id && rec.id != null)
      .map((rec) => rec.id)
      .sort((a, b) => a - b)
    : Object.values(target.artifacts ?? {}).filter((id) => id != null);

  // 5. Recalculate loyalty under new ruler, strictly clamped <= computeLoyaltyCap (floor >=82 prevents immediate ping-pong defection).
  const myRuler = findOfficer(g, fac.ruler);
  const rulerCha = myRuler ? effStat(g, myRuler, 'cha') : 80;
  const capInfo = computeLoyaltyCap(g, target);
  const rawLoyalty = Math.round(70 + rulerCha * 0.14 + Math.max(0, prev.modifiers.relWithMyRuler));
  const floorLoy = Math.min(82, capInfo.cap);
  target.loyalty = Math.round(clamp(rawLoyalty, floorLoy, capInfo.cap));

  // 6. Reassign old city governor & clamp old city DP capacity; update envoyCity DP cap (no mid-month minting).
  if (oldCity && oldCity.faction === oldFactionId) {
    if (oldCity.governor === target.id) {
      const nextGov = getCityGovernor(g, oldCity);
      oldCity.governor = nextGov ? nextGov.id : NONE;
    }
    const nextOldMax = computeCityDomesticPoints(g, oldCity);
    oldCity.domesticPointsMax = nextOldMax;
    oldCity.domesticPoints = Math.min(nextOldMax, Math.floor(finiteOr(oldCity.domesticPoints, nextOldMax)));
  }
  envoyCity.domesticPointsMax = computeCityDomesticPoints(g, envoyCity);

  // 7. Clear all residual alienate & entice resistance entries for this officer across all factions.
  const suffix = `:${target.id}`;
  for (const map of [g.diplomacy?.alienateResistance, g.diplomacy?.enticeResistance]) {
    if (!map) continue;
    for (const key of Object.keys(map)) {
      if (key.endsWith(suffix)) {
        delete map[key];
      }
    }
  }

  return {
    ok: true,
    defected: true,
    targetOfficerId: target.id,
    targetKey: target.key,
    fromFactionId: oldFactionId,
    toFactionId: fac.id,
    fromCityId: oldCityId,
    toCityId: envoyCity.id,
    releasedOfficeRank: officeRelease.prevRank ?? 0,
    returnedManpower,
    carriedArtifacts,
    loyalty: target.loyalty,
    loyaltyCap: capInfo.cap,
    modifiers: prev.modifiers,
    check,
    remainingStrategicBooks: sb.remaining,
    xpResult,
  };
}

// ---------- Monthly Decay Helper ----------

export function tickDiplomacyMonthly(g) {
  const dip = ensureDiplomacyState(g);

  const nextBreach = {};
  for (const [facKey, val] of Object.entries(dip.breachPenalty)) {
    const left = Math.round(finiteOr(val, 0)) - BREACH_PENALTY_DECAY;
    if (left > 0) nextBreach[facKey] = left;
  }
  dip.breachPenalty = nextBreach;

  const nextPairBreach = {};
  for (const [pairKey, val] of Object.entries(dip.pairBreachPenalty)) {
    const left = Math.round(finiteOr(val, 0)) - BREACH_PENALTY_DECAY;
    if (left > 0) nextPairBreach[pairKey] = left;
  }
  dip.pairBreachPenalty = nextPairBreach;

  const nextRes = {};
  for (const [pairKey, uses] of Object.entries(dip.alienateResistance)) {
    const left = Math.floor(finiteOr(uses, 0)) - 1;
    if (left > 0) nextRes[pairKey] = left;
  }
  dip.alienateResistance = nextRes;

  const nextEnticeRes = {};
  for (const [pairKey, uses] of Object.entries(dip.enticeResistance)) {
    const left = Math.floor(finiteOr(uses, 0)) - 1;
    if (left > 0) nextEnticeRes[pairKey] = left;
  }
  dip.enticeResistance = nextEnticeRes;

  return {
    ok: true,
    breachPenalty: { ...dip.breachPenalty },
    pairBreachPenalty: { ...dip.pairBreachPenalty },
    alienateResistance: { ...dip.alienateResistance },
    enticeResistance: { ...dip.enticeResistance },
  };
}

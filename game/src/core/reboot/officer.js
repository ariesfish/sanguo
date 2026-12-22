// Six-stat two-tier officer engine for the 150-scale reboot ruleset.
// Covers personal qualification caps, standard vs artifact effective stats, 5-track per-behavior
// XP growth + Lv1-30 progression, 5-term loyalty cap + same-month reward decay, and uniform
// 100 HP / 5-state wound & illness system with strictly zero age coupling.
// Pure core module: imports only from src/core/reboot/ruleset.js; no DOM, no three, no Node APIs.

import {
  BASE_STAT_MIN,
  BASE_STAT_MAX,
  EFF_STAT_MAX,
  QUAL_CAPS,
  NONE,
  clamp,
  clampBaseStat,
  effectiveStat,
} from './ruleset.js';

export const STAT_KEYS = Object.freeze(['war', 'lead', 'int', 'pol', 'cha', 'luck']);
export const XP_TRACKS = Object.freeze(['lead', 'pol', 'cha', 'int', 'war']);
export const ARTIFACT_SLOTS = Object.freeze(['weapon', 'armor', 'mount', 'book', 'relic']);

export const GROWTH_BUDGETS = Object.freeze({
  lead: 32,
  pol: 30,
  cha: 14,
  int: 8,
  war: 6,
  luck: 0,
});

export const STAT_META = Object.freeze(
  STAT_KEYS.map((key) => Object.freeze({
    key,
    labelKey: `reboot_officer.stat_${key}`,
    abbrKey: `reboot_officer.stat_${key}_abbr`,
    baseMax: BASE_STAT_MAX,
    effMax: EFF_STAT_MAX,
    xpGrowable: GROWTH_BUDGETS[key] > 0,
    growthBudget: GROWTH_BUDGETS[key],
  })),
);

export const STAT_META_BY_KEY = Object.freeze(
  Object.fromEntries(STAT_META.map((meta) => [meta.key, meta])),
);

export const MAX_HP = 100;
export const MAX_LEVEL = 30;
export const CLINIC_COST = 50;

export const HEALTH_STATES = Object.freeze([
  'healthy',
  'light_wound',
  'minor_ill',
  'heavy_wound',
  'severe_ill',
]);

export const MONTHLY_DOMESTIC_XP_CAP = 60;
export const PER_BATTLE_XP_CAP = 120;

export const DOMESTIC_COMMANDS = Object.freeze([
  'develop',
  'flood',
  'order',
  'defense',
  'governor_month',
  'recruit',
  'diplomacy',
]);

export const BATTLE_ACTIONS = Object.freeze([
  'campaign',
  'skirmish_win',
  'siege_capture',
  'duel',
  'kill_general',
  'strategy_cast',
  'strategy_counter',
]);

// Explicitly removed classic commands (no study / school facility in reboot).
export const REMOVED_COMMANDS = Object.freeze(['study']);

export const LOYALTY_BASE = 60;
export const LOYALTY_MIN = 40;
export const LOYALTY_MAX = 100;
export const MERIT_MAX = 1000;
export const REWARD_DIMINISHING_MULTIPLIERS = Object.freeze([1.0, 0.5, 0.25]);

export const RELATION_LOYALTY_MOD = Object.freeze({
  sworn: 15,
  lord_vassal: 12,
  mentor: 10,
  comrade: 8,
  rival: -10,
});

const TRACK_STEP_CONFIG = Object.freeze({
  lead: Object.freeze({ base: 50, step: 6 }),
  pol: Object.freeze({ base: 50, step: 6 }),
  cha: Object.freeze({ base: 65, step: 15 }),
  int: Object.freeze({ base: 65, step: 20 }),
  war: Object.freeze({ base: 75, step: 30 }),
});

const DOMESTIC_XP_TABLE = Object.freeze({
  develop: Object.freeze([Object.freeze(['pol', 30])]),
  flood: Object.freeze([Object.freeze(['pol', 30])]),
  order: Object.freeze([Object.freeze(['pol', 28])]),
  defense: Object.freeze([Object.freeze(['pol', 30])]),
  governor_month: Object.freeze([Object.freeze(['pol', 14])]),
  recruit: Object.freeze([Object.freeze(['cha', 26])]),
  diplomacy: Object.freeze([Object.freeze(['cha', 34])]),
});

const BATTLE_XP_TABLE = Object.freeze({
  campaign: Object.freeze([Object.freeze(['lead', 50])]),
  skirmish_win: Object.freeze([Object.freeze(['war', 18]), Object.freeze(['lead', 60]), Object.freeze(['cha', 8])]),
  siege_capture: Object.freeze([Object.freeze(['lead', 75]), Object.freeze(['cha', 12])]),
  duel: Object.freeze([Object.freeze(['war', 35])]),
  kill_general: Object.freeze([Object.freeze(['war', 50])]),
  strategy_cast: Object.freeze([Object.freeze(['int', 30])]),
  strategy_counter: Object.freeze([Object.freeze(['int', 40])]),
});

const DOMESTIC_MERIT_TABLE = Object.freeze({
  develop: 10,
  flood: 10,
  order: 10,
  defense: 10,
  governor_month: 12,
  recruit: 15,
  diplomacy: 15,
});

const BATTLE_MERIT_TABLE = Object.freeze({
  campaign: 30,
  skirmish_win: 25,
  siege_capture: 60,
  duel: 20,
  kill_general: 45,
  strategy_cast: 10,
  strategy_counter: 10,
});

// Total 5-track XP reaching Lv30 (full-time dual-role / dedicated core across a 10-year campaign).
const LEVEL_30_TOTAL_XP = 8800;

const LEVEL_XP_THRESHOLDS = Object.freeze(
  Array.from({ length: MAX_LEVEL }, (_, idx) => (
    idx === 0 ? 0 : Math.round(LEVEL_30_TOTAL_XP * ((idx / (MAX_LEVEL - 1)) ** 1.35))
  )),
);

const finiteOr = (value, fallback) => {
  if (value == null || value === '') return fallback;
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
};

function nextFloat(rng) {
  if (!rng) return null;
  if (typeof rng.next === 'function') return rng.next();
  if (typeof rng === 'function') return rng();
  if (typeof rng.d100 === 'function') return (rng.d100() - 1) / 100;
  return null;
}

function resolveOfficer(g, idOrOfficer) {
  if (idOrOfficer == null) return null;
  if (typeof idOrOfficer === 'object') return idOrOfficer;
  const list = g?.officers;
  if (!list) return null;
  if (list instanceof Map) return list.get(idOrOfficer) ?? null;
  if (Array.isArray(list)) {
    if (typeof idOrOfficer === 'number' && list[idOrOfficer]?.id === idOrOfficer) {
      return list[idOrOfficer];
    }
    return list.find((o) => o && (o.id === idOrOfficer || o.key === idOrOfficer)) ?? null;
  }
  return list[idOrOfficer] ?? null;
}

function resolveFaction(g, factionId) {
  if (factionId == null || factionId === NONE) return null;
  const list = g?.factions;
  if (!list) return null;
  if (list instanceof Map) return list.get(factionId) ?? null;
  if (Array.isArray(list)) {
    if (typeof factionId === 'number' && list[factionId]?.id === factionId) {
      return list[factionId];
    }
    return list.find((f) => f && (f.id === factionId || f.key === factionId)) ?? null;
  }
  return list[factionId] ?? null;
}

function resolveItem(g, ref) {
  if (ref == null) return null;
  if (typeof ref === 'object') return ref;
  const items = g?.items;
  if (!items) return null;
  if (items instanceof Map) return items.get(ref) ?? null;
  if (Array.isArray(items)) {
    if (typeof ref === 'number' && items[ref]?.id === ref) return items[ref];
    return items.find((it) => it && (it.id === ref || it.key === ref)) ?? null;
  }
  return items[ref] ?? null;
}

function itemStatBonus(item, stat) {
  if (!item || typeof item !== 'object') return 0;
  if (item.stats && typeof item.stats === 'object') {
    return Math.round(finiteOr(item.stats[stat], 0));
  }
  return Math.round(finiteOr(item[stat], 0));
}

// ---------- Legacy 99-scale mapping ----------

export function mapLegacyStat(stat, oldVal) {
  const n = finiteOr(oldVal, 0);
  if (stat === 'war' || stat === 'int') {
    return Math.round(clamp(Math.round(n * 1.35 + 10), BASE_STAT_MIN, BASE_STAT_MAX));
  }
  if (stat === 'cha') {
    return Math.round(clamp(Math.round(n * 1.28 + 12), BASE_STAT_MIN, BASE_STAT_MAX));
  }
  throw new RangeError(`mapLegacyStat only supports legacy stats war, int, cha (got "${stat}")`);
}

// ---------- Officer runtime state constructor ----------

export function createOfficerState(template = {}, { loyalty = 75 } = {}) {
  const qual = {};
  const base = {};
  for (const st of STAT_KEYS) {
    const rawQ = template?.qual?.[st];
    const q = Object.hasOwn(QUAL_CAPS, rawQ) ? rawQ : 'S';
    qual[st] = q;
    base[st] = clampBaseStat(finiteOr(template?.base?.[st], 0), q);
  }

  return {
    id: template?.id ?? 0,
    key: template?.key ?? '',
    base,
    qual,
    // Uniform 100 HP across every officer, intentionally ignoring any legacy template HP.
    hp: MAX_HP,
    maxHp: MAX_HP,
    health: 'healthy',
    illMonths: 0,
    consecutiveBattleMonths: 0,
    officeRank: Math.round(clamp(finiteOr(template?.initOfficeRank ?? template?.officeRank, 0), 0, 9)),
    merit: Math.max(0, Math.round(finiteOr(template?.merit, 0))),
    loyalty: Math.round(clamp(finiteOr(loyalty, 75), 0, LOYALTY_MAX)),
    rewardsThisMonth: 0,
    xp: { lead: 0, pol: 0, cha: 0, int: 0, war: 0 },
    grown: { lead: 0, pol: 0, cha: 0, int: 0, war: 0 },
    monthlyDomesticXp: 0,
    battleXp: 0,
    level: 1,
    stdWeapon: null,
    stdArmor: null,
    artifacts: { weapon: null, armor: null, mount: null, book: null, relic: null },
    faction: template?.faction ?? template?.initFaction ?? NONE,
    city: template?.city ?? template?.initCity ?? NONE,
    soldiers: Math.max(0, Math.round(finiteOr(template?.soldiers ?? template?.initSoldiers, 0))),
    army: template?.army ?? 'plain',
  };
}

// ---------- Two-tier stat accessors ----------

export function qualCapOf(officer, stat) {
  const q = officer?.qual?.[stat];
  return QUAL_CAPS[q] ?? BASE_STAT_MAX;
}

export function getBaseStat(officer, stat) {
  if (!officer?.base || !STAT_META_BY_KEY[stat]) return 0;
  return clampBaseStat(finiteOr(officer.base[stat], 0), officer.qual?.[stat]);
}

export function setBaseStat(officer, stat, val) {
  if (!officer?.base || !STAT_META_BY_KEY[stat]) return 0;
  const clamped = Math.round(clamp(finiteOr(val, 0), BASE_STAT_MIN, qualCapOf(officer, stat)));
  officer.base[stat] = clamped;
  return clamped;
}

export function addBaseStat(officer, stat, delta) {
  if (!officer?.base || !STAT_META_BY_KEY[stat]) return 0;
  return setBaseStat(officer, stat, getBaseStat(officer, stat) + finiteOr(delta, 0));
}

export function collectEquipmentBonuses(g, officer, stat) {
  if (!officer || !STAT_META_BY_KEY[stat]) return { stdBonus: 0, artifactBonus: 0 };

  if (typeof g?.getItemBonuses === 'function') {
    const res = g.getItemBonuses(officer, stat) ?? {};
    return {
      stdBonus: Math.round(finiteOr(res.stdBonus, 0)),
      artifactBonus: Math.round(finiteOr(res.artifactBonus, 0)),
    };
  }

  let stdBonus = 0;
  let artifactBonus = 0;
  const seen = new Set();
  const usedSlots = new Set();

  const applyItem = (ref, defaultKind, explicitSlot = null) => {
    const item = resolveItem(g, ref);
    if (!item) return;
    const dedupeKey = item.id != null ? `id:${item.id}` : item;
    if (seen.has(dedupeKey)) return;
    // Enforce SPEC-items.md one-item-per-slot invariant: an artifact in weapon/armor supersedes standard gear in the same slot.
    const slot = explicitSlot ?? item.slot ?? null;
    if (slot && usedSlots.has(slot)) return;
    seen.add(dedupeKey);
    if (slot) usedSlots.add(slot);
    const bonus = itemStatBonus(item, stat);
    if (bonus === 0) return;
    const isStd = item.system === 'standard'
      || (item.system == null && (item.tier === 'standard' || defaultKind === 'standard'));
    if (isStd) stdBonus += bonus;
    else artifactBonus += bonus;
  };

  const hasExplicitSlots = Object.hasOwn(officer, 'stdWeapon')
    || Object.hasOwn(officer, 'stdArmor')
    || Object.hasOwn(officer, 'artifacts')
    || Object.hasOwn(officer, 'equipped');

  if (hasExplicitSlots) {
    // Artifacts take slot precedence over standard weapon/armor (never double-count the same slot).
    if (Array.isArray(officer.artifacts)) {
      for (const ref of officer.artifacts) applyItem(ref, 'artifact');
    } else if (officer.artifacts && typeof officer.artifacts === 'object') {
      for (const slot of ARTIFACT_SLOTS) applyItem(officer.artifacts[slot], 'artifact', slot);
    }

    if (Array.isArray(officer.equipped)) {
      for (const ref of officer.equipped) applyItem(ref, 'artifact');
    } else if (officer.equipped && typeof officer.equipped === 'object') {
      for (const [slot, ref] of Object.entries(officer.equipped)) applyItem(ref, 'artifact', slot);
    }

    applyItem(officer.stdWeapon, 'standard', 'weapon');
    applyItem(officer.stdArmor, 'standard', 'armor');
  } else if (Array.isArray(g?.items) && officer.id != null) {
    // Raw template fallback: read items directly owned by this officer in data tables.
    for (const item of g.items) {
      if (item && item.ownerType === 'officer' && item.ownerTarget === officer.id) {
        applyItem(item, item.system === 'standard' ? 'standard' : 'artifact');
      }
    }
  }

  return { stdBonus, artifactBonus };
}

export function effStat(g, idOrOfficer, stat, tempMod = 0) {
  const officer = resolveOfficer(g, idOrOfficer);
  if (!officer || !STAT_META_BY_KEY[stat]) return 0;
  const base = getBaseStat(officer, stat);
  const { stdBonus, artifactBonus } = collectEquipmentBonuses(g, officer, stat);
  return effectiveStat(base, { stdBonus, artifactBonus, tempMod });
}

// ---------- 5-Track Per-Behavior XP Growth & Composite Level Lv1-30 ----------

export function xpStepCost(track, alreadyGrown = 0) {
  const cfg = TRACK_STEP_CONFIG[track];
  if (!cfg) return Infinity;
  const g = Math.max(0, Math.floor(finiteOr(alreadyGrown, 0)));
  return cfg.base + cfg.step * g;
}

export function cumulativeXpForGrown(track, targetGrown) {
  const cfg = TRACK_STEP_CONFIG[track];
  if (!cfg) return Infinity;
  const n = Math.max(0, Math.floor(finiteOr(targetGrown, 0)));
  return n * cfg.base + cfg.step * ((n * (n - 1)) / 2);
}

export function levelXpThreshold(level) {
  const lv = Math.round(clamp(finiteOr(level, 1), 1, MAX_LEVEL));
  return LEVEL_XP_THRESHOLDS[lv - 1];
}

export function computeCompositeLevel(officer) {
  let totalXp = 0;
  for (const tr of XP_TRACKS) {
    totalXp += Math.max(0, finiteOr(officer?.xp?.[tr], 0));
  }
  let level = 1;
  for (let lv = 2; lv <= MAX_LEVEL; lv++) {
    if (totalXp >= LEVEL_XP_THRESHOLDS[lv - 1]) level = lv;
    else break;
  }
  return level;
}

export function gainBehaviorXp(officer, track, amount, { source = 'domestic' } = {}) {
  if (!officer) {
    return { gainedXp: 0, statDelta: 0, newBase: 0, level: 1, cappedReason: 'invalid_officer' };
  }
  if (track === 'luck') {
    return {
      gainedXp: 0,
      statDelta: 0,
      newBase: getBaseStat(officer, 'luck'),
      level: officer.level ?? computeCompositeLevel(officer),
      cappedReason: 'fixed_stat',
    };
  }
  if (!TRACK_STEP_CONFIG[track]) {
    return {
      gainedXp: 0,
      statDelta: 0,
      newBase: 0,
      level: officer.level ?? computeCompositeLevel(officer),
      cappedReason: 'invalid_track',
    };
  }

  const rawAmt = Math.max(0, Math.round(finiteOr(amount, 0)));
  if (rawAmt <= 0) {
    return {
      gainedXp: 0,
      statDelta: 0,
      newBase: getBaseStat(officer, track),
      level: officer.level ?? computeCompositeLevel(officer),
      cappedReason: null,
    };
  }

  let allowed = rawAmt;
  let sourceCapReason = null;
  if (source === 'domestic') {
    const used = Math.max(0, finiteOr(officer.monthlyDomesticXp, 0));
    const room = Math.max(0, MONTHLY_DOMESTIC_XP_CAP - used);
    if (room === 0) {
      return {
        gainedXp: 0,
        statDelta: 0,
        newBase: getBaseStat(officer, track),
        level: officer.level ?? computeCompositeLevel(officer),
        cappedReason: 'monthly_domestic_cap',
      };
    }
    if (allowed > room) {
      allowed = room;
      sourceCapReason = 'monthly_domestic_cap';
    }
  } else if (source === 'battle') {
    const used = Math.max(0, finiteOr(officer.battleXp, 0));
    const room = Math.max(0, PER_BATTLE_XP_CAP - used);
    if (room === 0) {
      return {
        gainedXp: 0,
        statDelta: 0,
        newBase: getBaseStat(officer, track),
        level: officer.level ?? computeCompositeLevel(officer),
        cappedReason: 'per_battle_cap',
      };
    }
    if (allowed > room) {
      allowed = room;
      sourceCapReason = 'per_battle_cap';
    }
  }

  const budget = GROWTH_BUDGETS[track];
  const qualCap = qualCapOf(officer, track);
  const maxTrackXp = cumulativeXpForGrown(track, budget);
  const currentXp = Math.max(0, finiteOr(officer.xp[track], 0));
  const trackRoom = Math.max(0, maxTrackXp - currentXp);

  if (trackRoom === 0) {
    const reason = (officer.grown[track] ?? 0) >= budget ? 'growth_budget' : 'qual_cap';
    return {
      gainedXp: 0,
      statDelta: 0,
      newBase: getBaseStat(officer, track),
      level: officer.level ?? computeCompositeLevel(officer),
      cappedReason: reason,
    };
  }

  const gainedXp = Math.min(allowed, trackRoom);
  officer.xp[track] = currentXp + gainedXp;
  if (source === 'domestic') officer.monthlyDomesticXp = (officer.monthlyDomesticXp ?? 0) + gainedXp;
  else if (source === 'battle') officer.battleXp = (officer.battleXp ?? 0) + gainedXp;

  let statDelta = 0;
  let currentBase = getBaseStat(officer, track);
  officer.base[track] = currentBase;

  while (
    officer.grown[track] < budget
    && currentBase < qualCap
    && officer.xp[track] >= cumulativeXpForGrown(track, officer.grown[track] + 1)
  ) {
    currentBase += 1;
    officer.base[track] = currentBase;
    officer.grown[track] += 1;
    statDelta += 1;
  }

  let cappedReason = sourceCapReason;
  if (officer.grown[track] >= budget) {
    cappedReason = 'growth_budget';
  } else if (
    currentBase >= qualCap
    && (statDelta === 0 || officer.xp[track] >= cumulativeXpForGrown(track, officer.grown[track] + 1))
  ) {
    cappedReason = 'qual_cap';
  }

  officer.level = computeCompositeLevel(officer);
  return {
    gainedXp,
    statDelta,
    newBase: currentBase,
    level: officer.level,
    cappedReason,
  };
}

export function addMerit(officer, amount) {
  if (!officer || typeof officer !== 'object') return 0;
  const grant = Math.max(0, Math.round(finiteOr(amount, 0)));
  if (grant <= 0) return 0;
  const prev = Math.max(0, Math.round(finiteOr(officer.merit, 0)));
  const next = Math.min(MERIT_MAX, prev + grant);
  officer.merit = next;
  return next - prev;
}

function applyActionTable(officer, actionType, table, source) {
  if (REMOVED_COMMANDS.includes(actionType)) {
    return {
      action: actionType,
      ok: false,
      gainedXp: 0,
      statDelta: 0,
      meritDelta: 0,
      changes: [],
      level: officer?.level ?? 1,
      cappedReason: 'removed_command',
    };
  }
  const grants = table[actionType];
  if (!grants) {
    return {
      action: actionType,
      ok: false,
      gainedXp: 0,
      statDelta: 0,
      meritDelta: 0,
      changes: [],
      level: officer?.level ?? 1,
      cappedReason: 'unknown_action',
    };
  }
  let totalXp = 0;
  let totalDelta = 0;
  let firstCap = null;
  const changes = [];
  for (const [track, amount] of grants) {
    const res = gainBehaviorXp(officer, track, amount, { source });
    totalXp += res.gainedXp;
    totalDelta += res.statDelta;
    if (!firstCap && res.cappedReason) firstCap = res.cappedReason;
    changes.push({ track, ...res });
  }
  const meritTable = source === 'domestic' ? DOMESTIC_MERIT_TABLE : BATTLE_MERIT_TABLE;
  const meritDelta = addMerit(officer, meritTable[actionType] ?? 0);
  return {
    action: actionType,
    ok: true,
    gainedXp: totalXp,
    statDelta: totalDelta,
    meritDelta,
    changes,
    level: officer.level,
    cappedReason: firstCap,
  };
}

export function awardDomesticAction(officer, actionType) {
  return applyActionTable(officer, actionType, DOMESTIC_XP_TABLE, 'domestic');
}

export function awardBattleAction(officer, actionType) {
  return applyActionTable(officer, actionType, BATTLE_XP_TABLE, 'battle');
}

export function resetMonthlyCounters(officer) {
  if (!officer) return;
  officer.monthlyDomesticXp = 0;
  officer.rewardsThisMonth = 0;
}

export function resetBattleCounters(officer) {
  if (!officer) return;
  officer.battleXp = 0;
}

// ---------- 5-Term Loyalty Cap & Same-Month Diminishing Rewards ----------

export function relationBonusWithRuler(g, officerId, rulerId) {
  if (officerId == null || rulerId == null || officerId === rulerId) return 0;
  const relations = g?.relations;
  if (!Array.isArray(relations) || relations.length === 0) return 0;

  let total = 0;
  for (const rel of relations) {
    if (!rel) continue;
    const matchForward = (rel.a === officerId || rel.aKey === officerId)
      && (rel.b === rulerId || rel.bKey === rulerId);
    const matchReverse = (rel.b === officerId || rel.bKey === officerId)
      && (rel.a === rulerId || rel.aKey === rulerId);
    if (!matchForward && !matchReverse) continue;
    const mod = Number.isFinite(rel.loyaltyMod)
      ? Math.round(rel.loyaltyMod)
      : (RELATION_LOYALTY_MOD[rel.type] ?? 0);
    total += mod;
  }
  return Math.round(clamp(total, -10, 15));
}

export function meritBonusOf(officer) {
  const merit = Math.max(0, finiteOr(officer?.merit, 0));
  return Math.round(clamp(Math.floor(merit / 100), 0, 10));
}

export function computeLoyaltyCap(g, idOrOfficer) {
  const officer = resolveOfficer(g, idOrOfficer);
  if (!officer) {
    return {
      cap: LOYALTY_MIN,
      base: LOYALTY_BASE,
      rulerChaBonus: 0,
      officeBonus: 0,
      meritBonus: 0,
      relationBonus: 0,
      isRuler: false,
    };
  }

  const factionId = officer.faction ?? officer.initFaction ?? NONE;
  const faction = resolveFaction(g, factionId);
  const rulerId = faction?.ruler ?? (factionId !== NONE ? (g?.rulerId ?? null) : null);
  const isRuler = Boolean(officer.isRuler)
    || (rulerId != null && (rulerId === officer.id || (officer.key && rulerId === officer.key)));

  if (isRuler) {
    return {
      cap: LOYALTY_MAX,
      base: LOYALTY_MAX,
      rulerChaBonus: 0,
      officeBonus: 0,
      meritBonus: 0,
      relationBonus: 0,
      isRuler: true,
    };
  }

  const ruler = rulerId != null ? resolveOfficer(g, rulerId) : null;
  const rulerEffCha = ruler
    ? effStat(g, ruler, 'cha')
    : Math.max(0, finiteOr(g?.rulerEffCha, 0));

  const rulerChaBonus = Math.floor(rulerEffCha * 0.15);
  const officeRank = Math.round(clamp(finiteOr(officer.officeRank ?? officer.initOfficeRank, 0), 0, 9));
  const officeBonus = officeRank * 2;
  const meritBonus = meritBonusOf(officer);
  const relTarget = ruler ? ruler.id : rulerId;
  const relationBonus = relTarget != null ? relationBonusWithRuler(g, officer.id, relTarget) : 0;
  const itemBonusInfo = typeof g?.getLoyaltyCapItemBonuses === 'function'
    ? g.getLoyaltyCapItemBonuses(officer)
    : null;
  const itemBonus = Math.max(0, Math.round(finiteOr(itemBonusInfo?.total, 0)));

  const raw = LOYALTY_BASE + rulerChaBonus + officeBonus + meritBonus + relationBonus + itemBonus;
  const cap = Math.round(clamp(raw, LOYALTY_MIN, LOYALTY_MAX));

  return {
    cap,
    base: LOYALTY_BASE,
    rulerChaBonus,
    officeBonus,
    meritBonus,
    relationBonus,
    ...(itemBonus > 0 ? { itemBonus } : {}),
    isRuler: false,
  };
}

export function rewardOfficer(g, idOrOfficer, baseGain = 10) {
  const officer = resolveOfficer(g, idOrOfficer);
  if (!officer) return { applied: 0, capped: true, loyalty: 0, cap: LOYALTY_MIN, multiplier: 0 };

  const { cap } = computeLoyaltyCap(g, officer);
  const current = Math.round(clamp(finiteOr(officer.loyalty, 0), 0, LOYALTY_MAX));
  officer.loyalty = current;

  const gainInput = finiteOr(baseGain, 10);
  if (current >= cap || gainInput <= 0) {
    return { applied: 0, capped: current >= cap, loyalty: current, cap, multiplier: 0 };
  }

  const count = Math.max(0, Math.floor(finiteOr(officer.rewardsThisMonth, 0)));
  const multiplier = REWARD_DIMINISHING_MULTIPLIERS[
    Math.min(count, REWARD_DIMINISHING_MULTIPLIERS.length - 1)
  ];
  const rawGain = Math.max(1, Math.round(gainInput * multiplier));
  const next = Math.min(cap, current + rawGain);
  const applied = next - current;

  officer.loyalty = next;
  officer.rewardsThisMonth = count + 1;

  return {
    applied,
    capped: next >= cap,
    loyalty: next,
    cap,
    multiplier,
  };
}

export function canBeCaptured(officer, { isRuler = false, allowRulerCapture = false } = {}) {
  if (!officer) return false;
  if (isRuler || officer.isRuler) return Boolean(allowRulerCapture);
  return finiteOr(officer.loyalty, 0) < LOYALTY_MAX;
}

// ---------- Uniform 100 HP & 5-State Wound / Illness (Zero Age Dependency) ----------

export function canDeploy(officer) {
  if (!officer) return false;
  const hp = finiteOr(officer.hp, 0);
  const health = officer.health ?? 'healthy';
  return hp > 0 && health !== 'heavy_wound' && health !== 'severe_ill';
}

export function healthCombatModifiers(officer) {
  const hp = Math.round(clamp(finiteOr(officer?.hp, MAX_HP), 0, MAX_HP));
  const health = officer?.health ?? 'healthy';
  const deployable = canDeploy(officer);
  const hpScale = hp <= 0 ? 0 : 0.5 + 0.5 * (hp / MAX_HP);

  let statusDmg = 1.0;
  let hitMod = 0;
  let statusDef = 1.0;
  let passiveSiegePenalty = 0;

  if (health === 'light_wound') {
    statusDmg = 0.9;
  } else if (health === 'minor_ill') {
    statusDmg = 0.9;
    hitMod = -10;
  } else if (health === 'heavy_wound') {
    statusDmg = 0.7;
    hitMod = -15;
    statusDef = 0.7;
    passiveSiegePenalty = 0.3;
  } else if (health === 'severe_ill') {
    statusDmg = 0.6;
    hitMod = -20;
    statusDef = 0.6;
    passiveSiegePenalty = 0.4;
  }

  return {
    canDeploy: deployable,
    dmgMult: Math.round(statusDmg * hpScale * 1000) / 1000,
    hitMod,
    defMult: Math.round(statusDef * hpScale * 1000) / 1000,
    passiveSiegePenalty,
    hpScale: Math.round(hpScale * 1000) / 1000,
  };
}

export function applyBattleWound(
  officer,
  hpAfter,
  { duelHeavyHit = false, noWarDeath = false, woundResistPct = 0, rng } = {},
) {
  const clampedHp = Math.round(clamp(finiteOr(hpAfter, 0), 0, MAX_HP));

  if (clampedHp <= 0) {
    if (noWarDeath) {
      officer.hp = 30;
      officer.health = 'heavy_wound';
      return { outcome: 'captured_spared', hp: 30, health: 'heavy_wound' };
    }
    officer.hp = 0;
    officer.health = 'heavy_wound';
    return { outcome: 'dead', hp: 0, health: 'heavy_wound' };
  }

  officer.hp = clampedHp;

  if (clampedHp <= 25 || duelHeavyHit) {
    officer.health = 'heavy_wound';
    return { outcome: 'heavy_wound', hp: clampedHp, health: 'heavy_wound' };
  }

  if (clampedHp <= 60) {
    // Never downgrade an already worse or existing status.
    if (officer.health !== 'healthy') {
      return { outcome: 'survived', hp: clampedHp, health: officer.health };
    }
    const baseChance = 0.5 + 0.35 * ((60 - clampedHp) / 35);
    const resist = clamp(finiteOr(woundResistPct, 0), 0, 80) / 100;
    const woundChance = clamp(baseChance * (1 - resist), 0.05, 0.95);
    const roll = nextFloat(rng);
    const triggered = roll == null ? true : roll < woundChance;
    if (triggered) {
      officer.health = 'light_wound';
      return { outcome: 'light_wound', hp: clampedHp, health: 'light_wound', woundChance };
    }
    return { outcome: 'survived', hp: clampedHp, health: 'healthy', woundChance };
  }

  return { outcome: 'survived', hp: clampedHp, health: officer.health };
}

// Monthly probability of contracting minor_ill, returned in [0.005, 0.12] (0.5%-12%).
// Strictly zero dependency on age, birthYear, appearYear, or deathYear.
export function monthlyIllnessChance(officer, { month = 0, itemIllnessReducePct = 0, hpOverride = null } = {}) {
  const m = ((Math.floor(finiteOr(month, 0)) % 12) + 12) % 12;
  const isWinter = m === 10 || m === 11 || m === 0;
  const luck = officer?.base?.luck != null ? getBaseStat(officer, 'luck') : 90;
  const hp = clamp(finiteOr(hpOverride ?? officer?.hp, MAX_HP), 0, MAX_HP);
  const streak = Math.max(0, Math.floor(finiteOr(officer?.consecutiveBattleMonths, 0)));

  let prob = 0.025;
  // Luck adjustment around baseline 90: low luck raises slightly, high luck lowers slightly.
  prob += clamp(((90 - luck) / 40) * 0.008, -0.01, 0.012);
  if (isWinter) prob += 0.015;
  prob += Math.min(0.03, streak * 0.0075);
  if (hp < 70) prob += 0.015;

  const reduce = clamp(finiteOr(itemIllnessReducePct, 0), 0, 90) / 100;
  prob *= (1 - reduce);

  return Math.round(clamp(prob, 0.005, 0.12) * 100000) / 100000;
}

export function tickMonthlyHealth(
  officer,
  {
    month = 0,
    foughtThisMonth = false,
    rng,
    itemRecoveryBoostPct = 0,
    itemIllnessReducePct = 0,
  } = {},
) {
  const prevHealth = officer.health ?? 'healthy';
  const prevHp = Math.round(clamp(finiteOr(officer.hp, MAX_HP), 0, MAX_HP));
  officer.hp = prevHp;

  // Dead officers (hp <= 0) never recover or resurrect on monthly ticks.
  if (prevHp <= 0) {
    return {
      prevHealth,
      health: prevHealth,
      prevHp: 0,
      hp: 0,
      hpDelta: 0,
      illMonths: officer.illMonths ?? 0,
      consecutiveBattleMonths: officer.consecutiveBattleMonths ?? 0,
      event: 'dead',
    };
  }

  officer.consecutiveBattleMonths = foughtThisMonth
    ? Math.max(0, Math.floor(finiteOr(officer.consecutiveBattleMonths, 0))) + 1
    : 0;

  const boost = 1 + Math.max(0, finiteOr(itemRecoveryBoostPct, 0)) / 100;
  let event = 'none';

  if (prevHealth === 'healthy') {
    officer.hp = Math.min(MAX_HP, prevHp + Math.round(15 * boost));
    officer.illMonths = 0;
  } else if (prevHealth === 'light_wound') {
    officer.hp = Math.min(MAX_HP, prevHp + Math.round(15 * boost));
    if (officer.hp >= MAX_HP) {
      officer.health = 'healthy';
      event = 'recovered';
    }
  } else if (prevHealth === 'minor_ill') {
    officer.hp = Math.min(MAX_HP, prevHp + Math.round(5 * boost));
    officer.illMonths = Math.max(0, Math.floor(finiteOr(officer.illMonths, 0))) + 1;

    // Self-heal in 1-3 months; if not healed next month, small chance to worsen to severe_ill.
    let healed = false;
    if (officer.illMonths >= 3) {
      healed = true;
    } else if (rng) {
      const healChance = officer.illMonths === 2 ? 0.6 : 0.35;
      const healRoll = nextFloat(rng);
      if (healRoll != null && healRoll < healChance) healed = true;
    }

    if (healed) {
      officer.health = 'healthy';
      officer.illMonths = 0;
      event = 'recovered';
    } else if (rng) {
      const worsenChance = prevHp < 85 ? 0.1 : 0.05;
      const worsenRoll = nextFloat(rng);
      if (worsenRoll != null && worsenRoll < worsenChance) {
        officer.health = 'severe_ill';
        event = 'worsened';
      }
    }
  } else if (prevHealth === 'heavy_wound') {
    officer.hp = Math.min(MAX_HP, prevHp + Math.round(2 * boost));
    // Never auto-downgrades before reaching full 100 HP.
    if (officer.hp >= MAX_HP) {
      officer.health = 'healthy';
      event = 'recovered';
    }
  } else if (prevHealth === 'severe_ill') {
    officer.hp = Math.min(MAX_HP, prevHp + Math.round(1 * boost));
    officer.illMonths = Math.max(0, Math.floor(finiteOr(officer.illMonths, 0))) + 1;
    // Never auto-downgrades before reaching full 100 HP.
    if (officer.hp >= MAX_HP) {
      officer.health = 'healthy';
      officer.illMonths = 0;
      event = 'recovered';
    }
  }

  // Evaluate illness probability using pre-recovery prevHp so low-HP risk (< 70) is not masked by +15 healing.
  if (prevHealth === 'healthy' && officer.health === 'healthy' && rng) {
    const chance = monthlyIllnessChance(officer, { month, itemIllnessReducePct, hpOverride: prevHp });
    const roll = nextFloat(rng);
    if (roll != null && roll < chance) {
      officer.health = 'minor_ill';
      officer.illMonths = 0;
      event = 'contracted_illness';
    }
  }

  return {
    prevHealth,
    health: officer.health,
    prevHp,
    hp: officer.hp,
    hpDelta: officer.hp - prevHp,
    illMonths: officer.illMonths,
    consecutiveBattleMonths: officer.consecutiveBattleMonths,
    event,
  };
}

export function treatAtClinic(officer, availableGold, { cost = CLINIC_COST } = {}) {
  const gold = Math.max(0, finiteOr(availableGold, 0));
  const fee = Math.max(0, Math.round(finiteOr(cost, CLINIC_COST)));
  const prevHealth = officer?.health ?? 'healthy';
  const prevHp = Math.round(clamp(finiteOr(officer?.hp, MAX_HP), 0, MAX_HP));

  if (!officer || prevHp <= 0) {
    return {
      treated: false,
      reason: 'dead',
      goldSpent: 0,
      remainingGold: gold,
      prevHealth,
      health: prevHealth,
      prevHp,
      hp: prevHp,
    };
  }

  if (prevHealth === 'healthy' && prevHp >= MAX_HP) {
    return {
      treated: false,
      reason: 'already_healthy',
      goldSpent: 0,
      remainingGold: gold,
      prevHealth,
      health: prevHealth,
      prevHp,
      hp: prevHp,
    };
  }

  if (gold < fee) {
    return {
      treated: false,
      reason: 'insufficient_gold',
      goldSpent: 0,
      remainingGold: gold,
      prevHealth,
      health: prevHealth,
      prevHp,
      hp: prevHp,
    };
  }

  if (prevHealth === 'heavy_wound') {
    officer.hp = Math.min(MAX_HP, prevHp + 50);
    officer.health = 'light_wound';
  } else if (prevHealth === 'severe_ill') {
    officer.hp = Math.min(MAX_HP, prevHp + 50);
    officer.health = 'minor_ill';
    officer.illMonths = 0;
  } else {
    officer.hp = MAX_HP;
    officer.health = 'healthy';
    officer.illMonths = 0;
  }

  return {
    treated: true,
    reason: null,
    goldSpent: fee,
    remainingGold: gold - fee,
    prevHealth,
    health: officer.health,
    prevHp,
    hp: officer.hp,
  };
}

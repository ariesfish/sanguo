// 32x19 field battle rules engine for the 150-scale reboot ruleset.
// Covers 10k-tier mobility pools (0..150,000), >5000 light/heavy movement costs, scaled daily rice
// & 30-day timeout, seasonal weather & wind modifiers, terrain & pass bonuses, 0-100 morale &
// wavering/rout risk, Manhattan <= 2 bond synergy & rival clashes, all 16 reformed field strategies
// (symmetric ruleset checks, -15/-30/-45 repeat resistance, cooldowns, use caps, failure backlash,
// fixed+percentage scaled damage, Qimen unlock gate, batch cast), field villages, and JSON snapshots.
// Pure core module: imports only from src/core/reboot/; zero DOM, zero three, zero Node APIs, zero CJK.

import {
  clamp,
  createRng,
  repeatPenalty,
  previewCheck,
  resolveCheck,
  rollSpread,
} from './ruleset.js';
import {
  MAX_HP,
  CLINIC_COST,
  effStat,
  awardBattleAction,
  computeLoyaltyCap,
  healthCombatModifiers,
  applyBattleWound,
  treatAtClinic,
} from './officer.js';
import {
  getOfficerEffects,
  buyStandardItem,
} from './items.js';
import {
  BATTLE_DEPLOY_CAP,
  isFactionRuler,
  troopCap,
} from './office.js';
import {
  FIELD_W,
  FIELD_H,
  TERRAIN,
  TERRAIN_NAMES,
  generateFieldMap,
} from './mapgen.js';

export { FIELD_W, FIELD_H, TERRAIN, TERRAIN_NAMES, BATTLE_DEPLOY_CAP };

export const MAX_BATTLE_DAYS = 30;
export const HEAVY_TROOP_THRESHOLD = 5000;
export const ATTACK_MOBILITY_COST = 2;
export const FIELD_CLINIC_COST = CLINIC_COST;
export const GOLD_MAX = 999999;
export const RICE_MAX = 999999;

export const MOBILITY_TIER_STEP = 10000;
export const MOBILITY_TIER_MAX = 15; // 16 tiers covering 0..150,000+ troops

// 16 tiers (0..150,000 per 10,000 troops): thicker pool as army grows while keeping turn pacing crisp.
export const MOBILITY_CAP_TABLE = Object.freeze([
  20, 26, 32, 37, 42, 46, 50, 54,
  58, 62, 66, 70, 74, 78, 82, 86,
]);

export const MOBILITY_RECOVER_TABLE = Object.freeze([
  12, 16, 20, 24, 27, 30, 33, 36,
  39, 42, 45, 48, 51, 54, 57, 60,
]);

// Movement cost by weight class (<=5000 light vs >5000 heavy), army affinity, and TERRAIN index:
// [forest(0), sand(1), plain(2), river(3), mountain(4), castle(5)].
export const MOVE_COST_TABLE = Object.freeze({
  light: Object.freeze({
    plain: Object.freeze([2, 3, 1, 3, 3, 4]),
    mountain: Object.freeze([3, 3, 2, 5, 2, 4]),
    water: Object.freeze([3, 3, 2, 2, 4, 4]),
  }),
  heavy: Object.freeze({
    plain: Object.freeze([3, 4, 2, 5, 5, 6]),
    mountain: Object.freeze([5, 4, 3, 6, 3, 6]),
    water: Object.freeze([5, 4, 3, 3, 6, 6]),
  }),
});

export const WEATHER_TYPES = Object.freeze(['clear', 'cloudy', 'rain', 'snow', 'gale']);
export const WIND_DIRS = Object.freeze(['N', 'E', 'S', 'W']);
export const WEATHER_UPDATE_INTERVAL = 3;

export const WIND_VECTORS = Object.freeze({
  N: Object.freeze({ dx: 0, dy: -1 }),
  E: Object.freeze({ dx: 1, dy: 0 }),
  S: Object.freeze({ dx: 0, dy: 1 }),
  W: Object.freeze({ dx: -1, dy: 0 }),
});

export const SEASON_WEATHER_WEIGHTS = Object.freeze({
  spring: Object.freeze({ clear: 35, cloudy: 25, rain: 22, snow: 3, gale: 15 }),
  summer: Object.freeze({ clear: 25, cloudy: 15, rain: 35, snow: 0, gale: 25 }),
  autumn: Object.freeze({ clear: 35, cloudy: 25, rain: 15, snow: 5, gale: 20 }),
  winter: Object.freeze({ clear: 20, cloudy: 20, rain: 5, snow: 40, gale: 15 }),
});

export const MORALE_MIN = 0;
export const MORALE_MAX = 100;
export const BOND_RANGE = 2;
export const BOND_BONUSES = Object.freeze({
  sworn: 8,
  lord_vassal: 6,
  mentor: 6,
  comrade: 5,
});
export const RIVAL_CLASH = Object.freeze({
  atkPct: 15,
  defPct: -10,
  hitBonus: 5,
  moraleSwing: 6,
});

const DIRS4 = Object.freeze([[0, -1], [0, 1], [-1, 0], [1, 0]]);
const ZHUGE_LIANG_ID = 109;
const ZHUGE_LIANG_KEY = 'zhuge_liang';

// Full 16-strategy reformed roster covering fire, water, stone/ambush, snare/link, morale/taunt,
// archery/crossbow, illusion/decoy, persuasion, supply raid, heal/rally, and qimen.
export const FIELD_STRATEGIES = Object.freeze([
  Object.freeze({
    id: 'fire_attack',
    labelKey: 'reboot_field.strat_fire_attack',
    element: 'fire',
    kind: 'damage',
    targetSide: 'enemy',
    cost: 6,
    range: 5,
    subStat: 'lead',
    minInt: 0,
    cooldown: 0,
    maxUses: null,
    highRisk: false,
    aoe: false,
    repeatScope: 'unit',
    fixedBase: 150,
    ratio: 0.095,
    moraleHit: -10,
    forbidTargetTerrains: Object.freeze([TERRAIN.river]),
    preferTerrains: Object.freeze([TERRAIN.forest]),
  }),
  Object.freeze({
    id: 'pitfall',
    labelKey: 'reboot_field.strat_pitfall',
    element: 'stone',
    kind: 'wound_damage',
    targetSide: 'enemy',
    cost: 5,
    range: 5,
    subStat: 'war',
    minInt: 0,
    cooldown: 0,
    maxUses: null,
    highRisk: false,
    aoe: false,
    repeatScope: 'unit',
    fixedBase: 120,
    ratio: 0.08,
    hpDamage: Object.freeze([8, 14]),
    moraleHit: -8,
    forbidTargetTerrains: Object.freeze([TERRAIN.river, TERRAIN.castle]),
    preferTerrains: Object.freeze([TERRAIN.forest, TERRAIN.mountain]),
  }),
  Object.freeze({
    id: 'decoy',
    labelKey: 'reboot_field.strat_decoy',
    element: 'illusion',
    kind: 'hold',
    targetSide: 'enemy',
    cost: 4,
    range: 5,
    subStat: 'lead',
    minInt: 0,
    cooldown: 0,
    maxUses: null,
    highRisk: false,
    aoe: false,
    repeatScope: 'unit',
    holdDays: 2,
    moraleHit: -6,
    forbidTargetTerrains: Object.freeze([TERRAIN.castle]),
    preferTerrains: Object.freeze([TERRAIN.forest, TERRAIN.mountain]),
  }),
  Object.freeze({
    id: 'ambush',
    labelKey: 'reboot_field.strat_ambush',
    element: 'ambush',
    kind: 'damage',
    targetSide: 'enemy',
    cost: 6,
    range: 5,
    subStat: 'war',
    minInt: 0,
    cooldown: 0,
    maxUses: null,
    highRisk: false,
    aoe: false,
    repeatScope: 'unit',
    fixedBase: 160,
    ratio: 0.12,
    moraleHit: -10,
    forbidTargetTerrains: Object.freeze([TERRAIN.castle]),
    preferTerrains: Object.freeze([TERRAIN.forest, TERRAIN.mountain]),
  }),
  Object.freeze({
    id: 'torrent',
    labelKey: 'reboot_field.strat_torrent',
    element: 'water',
    kind: 'damage',
    targetSide: 'enemy',
    cost: 6,
    range: 5,
    subStat: 'lead',
    minInt: 0,
    cooldown: 0,
    maxUses: null,
    highRisk: false,
    aoe: false,
    repeatScope: 'unit',
    fixedBase: 160,
    ratio: 0.12,
    moraleHit: -9,
    forbidTargetTerrains: Object.freeze([TERRAIN.castle]),
    preferTerrains: Object.freeze([TERRAIN.river]),
  }),
  Object.freeze({
    id: 'taunt',
    labelKey: 'reboot_field.strat_taunt',
    element: 'morale',
    kind: 'morale_debuff',
    targetSide: 'enemy',
    cost: 5,
    range: 5,
    subStat: 'cha',
    minInt: 0,
    cooldown: 0,
    maxUses: null,
    highRisk: false,
    aoe: false,
    repeatScope: 'unit',
    moraleHit: -16,
    tauntDays: 2,
    forbidTargetTerrains: Object.freeze([]),
    preferTerrains: Object.freeze([]),
  }),
  Object.freeze({
    id: 'rally',
    labelKey: 'reboot_field.strat_rally',
    element: 'morale',
    kind: 'heal_rally',
    targetSide: 'ally',
    cost: 6,
    range: 4,
    subStat: 'cha',
    minInt: 0,
    cooldown: 0,
    maxUses: null,
    highRisk: false,
    aoe: false,
    repeatScope: 'unit',
    moraleGain: 18,
    hpRestore: 5,
    forbidTargetTerrains: Object.freeze([]),
    preferTerrains: Object.freeze([]),
  }),
  Object.freeze({
    id: 'supply_raid',
    labelKey: 'reboot_field.strat_supply_raid',
    element: 'fire',
    kind: 'supply',
    targetSide: 'enemy',
    cost: 7,
    range: 5,
    subStat: 'lead',
    minInt: 60,
    cooldown: 1,
    maxUses: null,
    highRisk: true,
    aoe: false,
    repeatScope: 'side',
    riceBurnRatio: 0.12,
    riceBurnBase: 150,
    moraleHit: -10,
    forbidTargetTerrains: Object.freeze([]),
    preferTerrains: Object.freeze([TERRAIN.forest]),
  }),
  Object.freeze({
    id: 'persuade',
    labelKey: 'reboot_field.strat_persuade',
    element: 'persuasion',
    kind: 'persuade',
    targetSide: 'enemy',
    cost: 9,
    range: 5,
    subStat: 'cha',
    minInt: 60,
    cooldown: 1,
    maxUses: null,
    highRisk: true,
    aoe: false,
    repeatScope: 'unit',
    moraleHit: -22,
    loyaltyHit: -8,
    forbidTargetTerrains: Object.freeze([TERRAIN.castle]),
    preferTerrains: Object.freeze([]),
  }),
  Object.freeze({
    id: 'rockfall',
    labelKey: 'reboot_field.strat_rockfall',
    element: 'stone',
    kind: 'wound_damage',
    targetSide: 'enemy',
    cost: 9,
    range: 3,
    subStat: 'war',
    minInt: 75,
    cooldown: 2,
    maxUses: 3,
    highRisk: true,
    aoe: false,
    repeatScope: 'unit',
    fixedBase: 260,
    ratio: 0.18,
    hpDamage: Object.freeze([12, 20]),
    moraleHit: -12,
    forbidTargetTerrains: Object.freeze([TERRAIN.castle]),
    preferTerrains: Object.freeze([TERRAIN.mountain, TERRAIN.castle]),
  }),
  Object.freeze({
    id: 'chain_link',
    labelKey: 'reboot_field.strat_chain_link',
    element: 'snare',
    kind: 'aoe_hold',
    targetSide: 'enemy',
    cost: 9,
    range: 5,
    subStat: 'lead',
    minInt: 75,
    cooldown: 2,
    maxUses: 3,
    highRisk: true,
    aoe: true,
    repeatScope: 'side',
    holdDays: 2,
    moraleHit: -10,
    forbidTargetTerrains: Object.freeze([TERRAIN.castle]),
    preferTerrains: Object.freeze([TERRAIN.river]),
  }),
  Object.freeze({
    id: 'ambush_ten_sides',
    labelKey: 'reboot_field.strat_ambush_ten_sides',
    element: 'ambush',
    kind: 'set_ambush',
    targetSide: 'self',
    cost: 10,
    range: 0,
    subStat: 'lead',
    minInt: 85,
    cooldown: 3,
    maxUses: 2,
    highRisk: true,
    aoe: false,
    repeatScope: 'side',
    ambushDays: 5,
    ambushRadius: 2,
    minSoldiers: 500,
    fixedBase: 320,
    ratio: 0.20,
    moraleHit: -15,
    requireCasterTerrains: Object.freeze([TERRAIN.forest, TERRAIN.mountain]),
    forbidTargetTerrains: Object.freeze([]),
    preferTerrains: Object.freeze([TERRAIN.forest]),
  }),
  Object.freeze({
    id: 'flood_surge',
    labelKey: 'reboot_field.strat_flood_surge',
    element: 'water',
    kind: 'aoe_damage',
    targetSide: 'enemy',
    cost: 10,
    range: 5,
    subStat: 'lead',
    minInt: 85,
    cooldown: 3,
    maxUses: 2,
    highRisk: true,
    aoe: true,
    repeatScope: 'side',
    fixedBase: 300,
    ratio: 0.19,
    splashFactor: 0.75,
    moraleHit: -13,
    forbidTargetTerrains: Object.freeze([TERRAIN.castle]),
    preferTerrains: Object.freeze([TERRAIN.river]),
  }),
  Object.freeze({
    id: 'repeating_xbow',
    labelKey: 'reboot_field.strat_repeating_xbow',
    element: 'archery',
    kind: 'damage',
    targetSide: 'enemy',
    cost: 7,
    range: 3,
    subStat: 'war',
    minInt: 75,
    cooldown: 2,
    maxUses: 3,
    highRisk: true,
    aoe: false,
    repeatScope: 'unit',
    fixedBase: 240,
    ratio: 0.16,
    moraleHit: -10,
    forbidTargetTerrains: Object.freeze([]),
    preferTerrains: Object.freeze([TERRAIN.castle, TERRAIN.mountain]),
  }),
  Object.freeze({
    id: 'blazing_fire',
    labelKey: 'reboot_field.strat_blazing_fire',
    element: 'fire',
    kind: 'aoe_damage',
    targetSide: 'enemy',
    cost: 11,
    range: 5,
    subStat: 'lead',
    minInt: 85,
    cooldown: 3,
    maxUses: 2,
    highRisk: true,
    aoe: true,
    repeatScope: 'side',
    fixedBase: 300,
    ratio: 0.20,
    splashFactor: 0.75,
    moraleHit: -14,
    forbidTargetTerrains: Object.freeze([TERRAIN.river, TERRAIN.castle]),
    preferTerrains: Object.freeze([TERRAIN.forest]),
  }),
  Object.freeze({
    id: 'qimen',
    labelKey: 'reboot_field.strat_qimen',
    element: 'arcane',
    kind: 'qimen',
    targetSide: 'enemy',
    cost: 10,
    range: 5,
    subStat: 'lead',
    minInt: 0,
    requiresQimenUnlock: true,
    cooldown: 3,
    maxUses: 2,
    highRisk: true,
    aoe: false,
    repeatScope: 'unit',
    qimenDays: 4,
    fixedBase: 120,
    ratio: 0.07,
    moraleHit: -15,
    forbidTargetTerrains: Object.freeze([TERRAIN.river, TERRAIN.castle]),
    preferTerrains: Object.freeze([TERRAIN.plain, TERRAIN.sand, TERRAIN.forest]),
  }),
]);

export const FIELD_STRATEGY_BY_ID = Object.freeze(
  Object.fromEntries(FIELD_STRATEGIES.map((s) => [s.id, s])),
);

// ---------- Internal Helpers ----------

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

function attachGame(field, g) {
  Object.defineProperty(field, '_g', {
    value: g,
    writable: true,
    enumerable: false,
    configurable: true,
  });
  return field;
}

function getGame(field) {
  return field?._g ?? null;
}

function wrapRng(rngOverride) {
  if (!rngOverride) return null;
  if (typeof rngOverride.d100 === 'function' && typeof rngOverride.int === 'function' && typeof rngOverride.next === 'function') {
    return rngOverride;
  }
  if (typeof rngOverride === 'function' || typeof rngOverride.next === 'function') {
    const next = () => {
      const v = typeof rngOverride === 'function' ? rngOverride() : rngOverride.next();
      return clamp(finiteOr(v, 0.5), 0, 0.999999999);
    };
    return {
      next,
      int: (n) => Math.floor(next() * Math.max(1, Math.floor(finiteOr(n, 1)))),
      d100: () => 1 + Math.floor(next() * 100),
      state: () => 0,
    };
  }
  return null;
}

function withFieldRng(field, rngOverride, fn) {
  const custom = wrapRng(rngOverride);
  if (custom) return fn(custom);
  const internal = createRng(field.rngState >>> 0);
  const res = fn(internal);
  field.rngState = internal.state();
  return res;
}

function pushEvent(field, event) {
  const entry = { day: field.day, turn: field.turn, ...event };
  field.events.push(entry);
  return entry;
}

function manhattan(a, b) {
  return Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
}

function chebyshev(a, b) {
  return Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
}

function inBounds(x, y) {
  return x >= 0 && y >= 0 && x < FIELD_W && y < FIELD_H;
}

export function findFieldUnit(field, ref) {
  if (!field?.units || ref == null) return null;
  if (typeof ref === 'object') {
    if (field.units.includes(ref)) return ref;
    return field.units.find((u) => u.id === ref.id || u.officerId === ref.id) ?? null;
  }
  return field.units.find((u) => u.id === ref || u.officerId === ref || u.officerKey === ref) ?? null;
}

export function getAliveUnits(field, side = null) {
  if (!field?.units) return [];
  return field.units.filter((u) => !u.gone && (side == null || u.side === side));
}

export function getUnitAt(field, x, y) {
  if (!field?.units) return null;
  return field.units.find((u) => !u.gone && u.x === x && u.y === y) ?? null;
}

export function getVillageAt(field, x, y) {
  return field?.map?.villages?.find((v) => v.x === x && v.y === y) ?? null;
}

export function totalSideTroops(field, side) {
  let sum = 0;
  for (const u of getAliveUnits(field, side)) {
    sum += Math.max(0, Math.round(finiteOr(u.soldiers, 0)));
  }
  return sum;
}

function syncUnitToOfficer(field, unit) {
  const g = getGame(field);
  const o = findOfficer(g, unit.officerId);
  if (!o) return null;
  unit.soldiers = Math.max(0, Math.round(finiteOr(unit.soldiers, 0)));
  unit.hp = Math.round(clamp(finiteOr(unit.hp, MAX_HP), 0, MAX_HP));
  unit.morale = Math.round(clamp(finiteOr(unit.morale, 70), MORALE_MIN, MORALE_MAX));
  o.soldiers = unit.soldiers;
  o.hp = unit.hp;
  o.morale = unit.morale;
  return o;
}

function applyMoraleDelta(field, unit, delta) {
  const prev = Math.round(clamp(finiteOr(unit.morale, 70), MORALE_MIN, MORALE_MAX));
  const next = Math.round(clamp(prev + Math.round(finiteOr(delta, 0)), MORALE_MIN, MORALE_MAX));
  unit.morale = next;
  syncUnitToOfficer(field, unit);
  return next - prev;
}

function checkBattleEndConditions(field) {
  if (field.over) return field.over;
  for (const side of ['def', 'att']) {
    const alive = getAliveUnits(field, side);
    const hasCommander = alive.some((u) => u.commander);
    const other = side === 'att' ? 'def' : 'att';
    if (alive.length === 0) {
      field.over = { winner: other, loser: side, reason: 'annihilated' };
      pushEvent(field, { type: 'battle_ended', ...field.over });
      return field.over;
    }
    if (!hasCommander) {
      field.over = { winner: other, loser: side, reason: 'commander_lost' };
      pushEvent(field, { type: 'battle_ended', ...field.over });
      return field.over;
    }
  }
  return null;
}

// ---------- Rescaled 10x-15x Core Formulas ----------

// 16 tiers (0..15) per 10,000 total troops across 0..150,000+.
export function computeMobilityPool(totalTroops) {
  const troops = Math.max(0, Math.floor(finiteOr(totalTroops, 0)));
  const tier = Math.round(clamp(Math.floor(troops / MOBILITY_TIER_STEP), 0, MOBILITY_TIER_MAX));
  return {
    tier,
    cap: MOBILITY_CAP_TABLE[tier],
    recover: MOBILITY_RECOVER_TABLE[tier],
  };
}

// Daily rice consumption: 0 when totalTroops === 0, else max(1, floor(totalTroops * 1.5 / 1000)).
export function computeDailyRice(totalTroops) {
  const troops = Math.max(0, Math.floor(finiteOr(totalTroops, 0)));
  if (troops === 0) return 0;
  return Math.max(1, Math.floor((troops * 1.5) / 1000));
}

// Tile movement cost: <= 5000 light vs > 5000 heavy, army affinity, and equipped mount moveCostDelta.
export function getUnitMoveCost(g, officer, terrainId, { isVillage = false, soldiersOverride = null } = {}) {
  const soldiers = Math.max(0, Math.round(finiteOr(soldiersOverride ?? officer?.soldiers, 0)));
  const weightClass = soldiers > HEAVY_TROOP_THRESHOLD ? 'heavy' : 'light';
  const army = MOVE_COST_TABLE[weightClass][officer?.army] ? officer.army : 'plain';
  const effectiveTerrain = isVillage ? TERRAIN.plain : clamp(Math.floor(finiteOr(terrainId, TERRAIN.plain)), 0, 5);
  const baseCost = MOVE_COST_TABLE[weightClass][army][effectiveTerrain];
  const mountDelta = g && officer ? (getOfficerEffects(g, officer).mods.moveCostDelta ?? 0) : 0;
  return Math.max(1, baseCost + Math.round(mountDelta));
}

export function computeTileMoveCost(field, unitRef, x, y) {
  const unit = findFieldUnit(field, unitRef);
  if (!unit || !inBounds(x, y)) return Infinity;
  const g = getGame(field);
  const officer = findOfficer(g, unit.officerId);
  const isVillage = Boolean(getVillageAt(field, x, y));
  const terrainId = field.map.grid[y][x];
  return getUnitMoveCost(g, officer, terrainId, { isVillage, soldiersOverride: unit.soldiers });
}

// ---------- Weather, Wind & Terrain Modifiers ----------

export function seasonOfMonth(month = 0) {
  const m = ((Math.floor(finiteOr(month, 0)) % 12) + 12) % 12;
  if (m >= 2 && m <= 4) return 'spring';
  if (m >= 5 && m <= 7) return 'summer';
  if (m >= 8 && m <= 10) return 'autumn';
  return 'winter';
}

export function getSeasonalWeatherWeights(month = 0) {
  return SEASON_WEATHER_WEIGHTS[seasonOfMonth(month)];
}

export function rollWeather(month = 0, rng = createRng(1)) {
  const weights = getSeasonalWeatherWeights(month);
  let total = 0;
  for (const w of WEATHER_TYPES) total += weights[w] ?? 0;
  let roll = rng.int(Math.max(1, total));
  let weather = 'clear';
  for (const w of WEATHER_TYPES) {
    const wt = weights[w] ?? 0;
    if (roll < wt) {
      weather = w;
      break;
    }
    roll -= wt;
  }
  const windDir = WIND_DIRS[rng.int(WIND_DIRS.length)];
  return { weather, windDir, season: seasonOfMonth(month) };
}

export function isDownwindAligned(windDir, dx, dy) {
  const vec = WIND_VECTORS[windDir];
  if (!vec || (dx === 0 && dy === 0)) return false;
  return (dx * vec.dx + dy * vec.dy) > 0;
}

export function weatherModifiers(weather, windDir = 'E', { element = 'none', castDx = 0, castDy = 0 } = {}) {
  const w = WEATHER_TYPES.includes(weather) ? weather : 'clear';
  const dir = WIND_DIRS.includes(windDir) ? windDir : 'E';
  const aligned = isDownwindAligned(dir, castDx, castDy);
  let hitMod = 0;
  let dmgPct = 0;
  let splashExtended = false;

  if (element === 'fire') {
    if (w === 'rain' || w === 'snow') {
      hitMod = -20;
      dmgPct = -30;
    } else if (w === 'gale') {
      dmgPct = aligned ? 35 : 25;
      hitMod = aligned ? 5 : 0;
      splashExtended = true;
    } else if (aligned) {
      dmgPct = 5;
    }
  } else if (element === 'water') {
    if (w === 'rain' || w === 'snow') {
      dmgPct = 20;
    }
  }

  return {
    weather: w,
    windDir: dir,
    element,
    downwindAligned: aligned,
    hitMod,
    dmgPct,
    dmgMult: Number((1 + dmgPct / 100).toFixed(4)),
    splashExtended,
  };
}

export function terrainModifiers(
  terrainId,
  { army = 'plain', isDefender = false, cityDefense = 0, isPass = false } = {},
) {
  const tid = typeof terrainId === 'string'
    ? (TERRAIN[terrainId] ?? TERRAIN.plain)
    : clamp(Math.floor(finiteOr(terrainId, TERRAIN.plain)), 0, 5);
  const terrainName = TERRAIN_NAMES[tid] ?? 'plain';
  const out = {
    terrainId: tid,
    terrainName,
    defPct: 0,
    dmgPct: 0,
    cavDmgPct: 0,
    stratHitMod: 0,
    fireHitMod: 0,
    ambushHitMod: 0,
    waterBonusPct: 0,
    cityDefenseBonusPct: 0,
    isPass: Boolean(isPass),
  };

  if (tid === TERRAIN.forest) {
    out.stratHitMod = 10;
    out.fireHitMod = 10;
    out.ambushHitMod = 10;
    out.cavDmgPct = -15;
  } else if (tid === TERRAIN.mountain) {
    out.defPct = 15;
  } else if (tid === TERRAIN.river) {
    if (army === 'water') {
      out.defPct = 10;
      out.dmgPct = 10;
    } else {
      out.defPct = -15;
      out.dmgPct = -15;
    }
    out.waterBonusPct = 25;
  } else if (tid === TERRAIN.plain) {
    out.cavDmgPct = 15;
  } else if (tid === TERRAIN.castle) {
    if (isDefender) {
      const fortBonus = Math.round((clamp(finiteOr(cityDefense, 0), 0, 999) / 999) * 20);
      out.cityDefenseBonusPct = fortBonus;
      out.defPct = 25 + fortBonus;
    } else {
      out.defPct = 10;
    }
  }

  return out;
}

// ---------- Morale (0-100) & Bond Synergy (Manhattan <= 2) ----------

export function computeInitialMorale(g, officer, { commander = null, supplyRatio = 1, chaAuraBonus = 0 } = {}) {
  const lead = effStat(g, officer, 'lead');
  const cmd = commander ?? officer;
  const cmdCha = cmd ? effStat(g, cmd, 'cha') : 80;
  const commanderChaMod = Math.round(clamp((cmdCha - 80) / 15, -4, 6));
  const sr = finiteOr(supplyRatio, 1);
  const supplyMod = sr >= 1 ? 3 : sr >= 0.5 ? 0 : sr > 0 ? -5 : -10;
  const itemStartBonus = g && officer ? (getOfficerEffects(g, officer).mods.startMoraleBonus ?? 0) : 0;
  return Math.round(clamp(60 + Math.floor(lead / 4) + commanderChaMod + supplyMod + itemStartBonus + chaAuraBonus, 50, 95));
}

export function moraleModifiers(morale, { effLead = 80, moraleSteady = false } = {}) {
  const m = Math.round(clamp(finiteOr(morale, 70), MORALE_MIN, MORALE_MAX));
  if (m >= 80) {
    const smoothDmgMult = +(1.10 + (m - 80) * 0.0005).toFixed(4);
    return { tier: 'high', morale: m, dmgPct: 10, dmgMult: 1.1, smoothDmgMult, defMult: 0.95, hitMod: 5, wavering: false, routRisk: 0 };
  }
  if (m >= 40) {
    const smoothDmgMult = +(0.94 + (m - 40) * 0.004).toFixed(4);
    return { tier: 'steady', morale: m, dmgPct: 0, dmgMult: 1.0, smoothDmgMult, defMult: 1.0, hitMod: 0, wavering: false, routRisk: 0 };
  }
  if (m >= 20) {
    const smoothDmgMult = +(0.80 + (m - 20) * 0.003).toFixed(4);
    return { tier: 'low', morale: m, dmgPct: -15, dmgMult: 0.85, smoothDmgMult, defMult: 1.08, hitMod: -10, wavering: false, routRisk: 0 };
  }
  const lead = Math.max(0, finiteOr(effLead, 80));
  const leadScale = clamp(1 - (lead - 50) / 140, 0.2, 1.15);
  const rawRisk = (25 + (20 - m) * 2) * leadScale * (moraleSteady ? 0.5 : 1);
  const routRisk = Math.round(clamp(rawRisk, 5, 80));
  return { tier: 'wavering', morale: m, dmgPct: -30, dmgMult: 0.7, smoothDmgMult: 0.7, defMult: 1.18, hitMod: -15, wavering: true, routRisk };
}

function findRelationBetween(relations, idA, idB) {
  if (!Array.isArray(relations) || idA == null || idB == null || idA === idB) return null;
  for (const rel of relations) {
    if (!rel) continue;
    if ((rel.a === idA && rel.b === idB) || (rel.b === idA && rel.a === idB)) return rel;
  }
  return null;
}

// Scans friendly units within Manhattan <= 2 for positive bonds (sworn +8, lord_vassal +6, mentor +6,
// comrade +5) and detects rival clashes against an enemy target (+15% atk / -10% def volatile clash).
export function getFieldBondSynergy(field, casterRef, targetRef = null) {
  const caster = findFieldUnit(field, casterRef);
  const target = targetRef != null ? findFieldUnit(field, targetRef) : null;
  const g = getGame(field);
  const relations = g?.relations ?? [];

  const result = {
    hitBonus: 0,
    dmgBonusPct: 0,
    defPenaltyPct: 0,
    isRival: false,
    rivalRelation: null,
    allies: [],
    assistChance: 0,
  };
  if (!caster || caster.gone) return result;

  for (const u of getAliveUnits(field, caster.side)) {
    if (u.id === caster.id) continue;
    const dist = manhattan(caster, u);
    if (dist > BOND_RANGE) continue;
    const rel = findRelationBetween(relations, caster.officerId, u.officerId);
    if (!rel || !Object.hasOwn(BOND_BONUSES, rel.type)) continue;
    result.allies.push({
      unitId: u.id,
      officerId: u.officerId,
      officerKey: u.officerKey,
      type: rel.type,
      bonus: BOND_BONUSES[rel.type],
      distance: dist,
    });
  }

  result.allies.sort((a, b) => (b.bonus - a.bonus) || (a.distance - b.distance) || (a.officerId - b.officerId));
  if (result.allies.length > 0) {
    const primary = result.allies[0].bonus;
    const extra = Math.max(0, result.allies.length - 1) * 2;
    result.hitBonus = Math.min(12, primary + extra);
    result.dmgBonusPct = result.hitBonus;
    const casterOfficer = findOfficer(g, caster.officerId);
    const bondBoost = casterOfficer ? (getOfficerEffects(g, casterOfficer).mods.bondAssistPct ?? 0) : 0;
    result.assistChance = Math.round(clamp(25 + bondBoost, 0, 65));
  }

  if (target && !target.gone && target.side !== caster.side) {
    const rivalRel = findRelationBetween(relations, caster.officerId, target.officerId);
    if (rivalRel && rivalRel.type === 'rival') {
      result.isRival = true;
      result.rivalRelation = { id: rivalRel.id, a: rivalRel.a, b: rivalRel.b, type: 'rival' };
      result.dmgBonusPct += RIVAL_CLASH.atkPct;
      result.defPenaltyPct = RIVAL_CLASH.defPct;
      result.hitBonus += RIVAL_CLASH.hitBonus;
    }
  }

  return result;
}

// ---------- Field Battle Creation, Snapshot & Restore ----------

export function createFieldBattle(g, {
  cityId,
  fromCityId = null,
  approachDir = 'W',
  attackerFaction,
  defenderFaction,
  attackerIds = [],
  defenderIds = [],
  commanderId = null,
  defenderCommanderId = null,
  attChest = { gold: 0, rice: 0 },
  defChest = { gold: 0, rice: 0 },
  reserveDefenderIds = [],
  weatherOverride = null,
  windDirOverride = null,
  seed = null,
  rng = null,
} = {}) {
  const city = findCity(g, cityId);
  if (!city) throw new Error(`createFieldBattle: missing city ${cityId}`);
  if (!Array.isArray(attackerIds) || attackerIds.length === 0 || attackerIds.length > BATTLE_DEPLOY_CAP) {
    throw new RangeError(`createFieldBattle: attacker count must be 1..${BATTLE_DEPLOY_CAP}`);
  }
  if (!Array.isArray(defenderIds) || defenderIds.length === 0 || defenderIds.length > BATTLE_DEPLOY_CAP) {
    throw new RangeError(`createFieldBattle: defender count must be 1..${BATTLE_DEPLOY_CAP}`);
  }

  const map = generateFieldMap(city, { approachDir });
  const initSeed = seed != null
    ? (Math.floor(finiteOr(seed, 1)) >>> 0)
    : (((finiteOr(g?.rngState, finiteOr(g?.seed, 189)) ^ map.seed) >>> 0) || 189);
  const activeRng = wrapRng(rng) ?? createRng(initSeed);

  const buildSideUnits = (side, ids, explicitCmdId, chest) => {
    const slots = side === 'att' ? map.deploy.attacker : map.deploy.defender;
    const orderedIds = [...ids];
    const cmdOfficer = explicitCmdId != null ? findOfficer(g, explicitCmdId) : findOfficer(g, orderedIds[0]);
    const cmdId = cmdOfficer ? cmdOfficer.id : orderedIds[0];
    const idxCmd = orderedIds.findIndex((x) => {
      const o = findOfficer(g, x);
      return o ? o.id === cmdId : x === cmdId;
    });
    if (idxCmd > 0) {
      const [picked] = orderedIds.splice(idxCmd, 1);
      orderedIds.unshift(picked);
    }

    let sideTroops = 0;
    const resolved = orderedIds.map((ref) => {
      const o = findOfficer(g, ref);
      if (!o) throw new Error(`createFieldBattle: missing officer ${ref}`);
      const cap = troopCap(g, o);
      const soldiers = Math.max(0, Math.round(finiteOr(o.soldiers, 0)));
      if (soldiers > cap) {
        throw new RangeError(`createFieldBattle: officer ${o.key} soldiers ${soldiers} exceeds troopCap ${cap}`);
      }
      sideTroops += soldiers;
      return o;
    });

    const dailyRice = computeDailyRice(sideTroops);
    const supplyRatio = dailyRice > 0 ? Math.max(0, finiteOr(chest?.rice, 0)) / (dailyRice * 10) : 1;
    const commanderObj = resolved[0] ?? null;
    const chaAuraBonus = resolved.some((o) => getOfficerEffects(g, o).mods.chaAura === true) ? 3 : 0;

    return resolved.map((o, idx) => {
      const [x, y] = (side === 'def' && map.castle)
        ? (idx === 0 ? [map.castle.x, map.castle.y] : slots[idx - 1])
        : slots[idx];
      const morale = computeInitialMorale(g, o, { commander: commanderObj, supplyRatio, chaAuraBonus });
      o.morale = morale;
      return {
        id: o.id,
        officerId: o.id,
        officerKey: o.key,
        side,
        commander: idx === 0,
        x,
        y,
        soldiers: Math.max(0, Math.round(finiteOr(o.soldiers, 0))),
        hp: Math.round(clamp(finiteOr(o.hp, MAX_HP), 0, MAX_HP)),
        morale,
        army: o.army ?? 'plain',
        gone: false,
        fate: null,
        capturedBy: null,
        retreatTo: null,
        defected: false,
        holdDays: 0,
        holdBy: null,
        qimenDays: 0,
        qimenCasterId: null,
        tauntedDays: 0,
        cooldowns: {},
        lockouts: {},
        uses: {},
      };
    });
  };

  const attChestSafe = {
    gold: Math.round(clamp(finiteOr(attChest?.gold, 0), 0, GOLD_MAX)),
    rice: Math.round(clamp(finiteOr(attChest?.rice, 0), 0, RICE_MAX)),
  };
  const defChestSafe = {
    gold: Math.round(clamp(finiteOr(defChest?.gold, 0), 0, GOLD_MAX)),
    rice: Math.round(clamp(finiteOr(defChest?.rice, 0), 0, RICE_MAX)),
  };

  const attUnits = buildSideUnits('att', attackerIds, commanderId, attChestSafe);
  const defUnits = buildSideUnits('def', defenderIds, defenderCommanderId, defChestSafe);
  const units = [...attUnits, ...defUnits];

  const rolledWeather = rollWeather(g?.month ?? 0, activeRng);
  const weather = WEATHER_TYPES.includes(weatherOverride) ? weatherOverride : rolledWeather.weather;
  const windDir = WIND_DIRS.includes(windDirOverride) ? windDirOverride : rolledWeather.windDir;

  const attPool = computeMobilityPool(attUnits.reduce((s, u) => s + u.soldiers, 0));
  const defPool = computeMobilityPool(defUnits.reduce((s, u) => s + u.soldiers, 0));

  const field = {
    version: 1,
    cityId: city.id,
    cityKey: city.key,
    fromCityId: fromCityId ?? null,
    isPass: Boolean(city.isPass || city.tier === 'pass'),
    cityDefense: Math.round(clamp(finiteOr(city.defense, 0), 0, 999)),
    riceRate: Math.round(clamp(finiteOr(city.riceRate, 180), 100, 300)),
    approachDir: map.approachDir,
    attackerFaction,
    defenderFaction,
    reserveDefenderIds: [...reserveDefenderIds],
    day: 1,
    maxDays: MAX_BATTLE_DAYS,
    turn: 'att',
    weather,
    windDir,
    season: seasonOfMonth(g?.month ?? 0),
    weatherNextUpdateDay: 1 + WEATHER_UPDATE_INTERVAL,
    map,
    pool: {
      att: attPool.recover,
      def: defPool.recover,
    },
    chests: {
      att: attChestSafe,
      def: defChestSafe,
    },
    starveDays: { att: 0, def: 0 },
    units,
    ambushes: { att: null, def: null },
    repeatCounts: {},
    rngState: typeof activeRng.state === 'function' ? activeRng.state() : initSeed,
    over: null,
    settled: false,
    events: [],
  };

  attachGame(field, g);
  pushEvent(field, {
    type: 'battle_started',
    cityId: field.cityId,
    cityKey: field.cityKey,
    approachDir: field.approachDir,
    weather: field.weather,
    windDir: field.windDir,
    attUnits: attUnits.length,
    defUnits: defUnits.length,
  });

  return field;
}

export function snapshotField(field) {
  if (!field || typeof field !== 'object') throw new TypeError('snapshotField requires a field state');
  return JSON.parse(JSON.stringify({
    version: field.version ?? 1,
    cityId: field.cityId,
    cityKey: field.cityKey,
    fromCityId: field.fromCityId,
    isPass: field.isPass,
    cityDefense: field.cityDefense,
    riceRate: field.riceRate,
    approachDir: field.approachDir,
    attackerFaction: field.attackerFaction,
    defenderFaction: field.defenderFaction,
    reserveDefenderIds: field.reserveDefenderIds,
    day: field.day,
    maxDays: field.maxDays,
    turn: field.turn,
    weather: field.weather,
    windDir: field.windDir,
    season: field.season,
    weatherNextUpdateDay: field.weatherNextUpdateDay,
    map: field.map,
    pool: field.pool,
    chests: field.chests,
    starveDays: field.starveDays,
    units: field.units,
    ambushes: field.ambushes,
    repeatCounts: field.repeatCounts,
    rngState: field.rngState >>> 0,
    over: field.over,
    settled: Boolean(field.settled),
    events: field.events,
  }));
}

export function restoreField(snap, g) {
  if (!snap || typeof snap !== 'object') throw new TypeError('restoreField requires a snapshot object');
  const cloned = JSON.parse(JSON.stringify(snap));
  cloned.settled = Boolean(cloned.settled);
  attachGame(cloned, g);
  for (const unit of cloned.units ?? []) {
    const o = syncUnitToOfficer(cloned, unit);
    if (o && unit.defected === true) {
      o.faction = unit.side === 'att' ? cloned.attackerFaction : cloned.defenderFaction;
      o.officeRank = 0;
      o.isRuler = false;
    }
  }
  return cloned;
}

// ---------- Movement & Ambush Triggers ----------

export function getReachableCells(field, unitRef, { budget = null } = {}) {
  const unit = findFieldUnit(field, unitRef);
  const dist = new Map();
  const prev = new Map();
  if (!unit || unit.gone) return { dist, prev };

  const key0 = `${unit.x},${unit.y}`;
  dist.set(key0, 0);
  if ((unit.holdDays ?? 0) > 0 || (unit.qimenDays ?? 0) > 0) return { dist, prev };

  const maxBudget = budget != null ? Math.max(0, Math.floor(finiteOr(budget, 0))) : (field.pool[unit.side] ?? 0);
  const open = [[0, unit.x, unit.y]];

  while (open.length > 0) {
    open.sort((a, b) => a[0] - b[0]);
    const [d, x, y] = open.shift();
    if (d > dist.get(`${x},${y}`)) continue;
    for (const [dx, dy] of DIRS4) {
      const nx = x + dx;
      const ny = y + dy;
      if (!inBounds(nx, ny)) continue;
      const occ = getUnitAt(field, nx, ny);
      if (occ) continue;
      const stepCost = computeTileMoveCost(field, unit, nx, ny);
      const nd = d + stepCost;
      const k = `${nx},${ny}`;
      if (nd > maxBudget || nd >= (dist.get(k) ?? Infinity)) continue;
      dist.set(k, nd);
      prev.set(k, `${x},${y}`);
      open.push([nd, nx, ny]);
    }
  }
  return { dist, prev };
}

function triggerAmbushIfAny(field, mover) {
  const foeSide = mover.side === 'att' ? 'def' : 'att';
  const trap = field.ambushes?.[foeSide];
  if (!trap) return null;
  const caster = findFieldUnit(field, trap.casterId);
  if (!caster || caster.gone || caster.side !== foeSide) {
    field.ambushes[foeSide] = null;
    return null;
  }
  const moverTerr = field.map.grid[mover.y][mover.x];
  if (moverTerr !== TERRAIN.forest && moverTerr !== TERRAIN.mountain) return null;
  if (chebyshev(mover, trap) > (trap.radius ?? 2)) return null;

  const g = getGame(field);
  const strat = FIELD_STRATEGY_BY_ID.ambush_ten_sides;
  const casterOff = findOfficer(g, caster.officerId);
  const moverOff = findOfficer(g, mover.officerId);
  const intDiff = effStat(g, casterOff, 'int') - effStat(g, moverOff, 'int');
  const intMult = clamp(1 + intDiff / 180, 0.7, 1.5);
  const effectiveFixed = Math.min(strat.fixedBase, Math.max(50, Math.round(mover.soldiers * 0.12)));
  const crowdMult = mover.soldiers > 8000 ? (mover.soldiers >= 12000 ? 1.15 : 1.12) : 1.0;
  const moverLead = moverOff ? effStat(g, moverOff, 'lead') : 70;
  const leadDisciplineMult = 1 - Math.min(0.12, Math.max(0, moverLead - 100) * 0.002);
  const rawDmg = Math.round((effectiveFixed + mover.soldiers * strat.ratio) * intMult * crowdMult * leadDisciplineMult);
  const loss = Math.min(mover.soldiers, Math.max(0, rawDmg));
  mover.soldiers = Math.max(0, mover.soldiers - loss);
  const moraleDelta = applyMoraleDelta(field, mover, strat.moraleHit);
  syncUnitToOfficer(field, mover);

  field.ambushes[foeSide] = null;
  if (casterOff) awardBattleAction(casterOff, 'strategy_cast');
  if (mover.soldiers <= 0) {
    mover.gone = true;
    mover.fate = 'eliminated';
  }

  const ev = pushEvent(field, {
    type: 'ambush_triggered',
    casterId: caster.id,
    targetId: mover.id,
    x: mover.x,
    y: mover.y,
    damage: loss,
    moraleDelta,
    eliminated: mover.gone,
  });
  checkBattleEndConditions(field);
  return ev;
}

export function moveUnit(field, { unitId, toX, toY } = {}) {
  if (field.over) return { ok: false, code: 'battle_over', over: field.over };
  const unit = findFieldUnit(field, unitId);
  if (!unit) return { ok: false, code: 'missing_unit' };
  if (unit.gone) return { ok: false, code: 'unit_gone' };
  if (unit.side !== field.turn) return { ok: false, code: 'wrong_turn' };
  if ((unit.holdDays ?? 0) > 0 || (unit.qimenDays ?? 0) > 0) return { ok: false, code: 'unit_held' };
  if (!inBounds(toX, toY)) return { ok: false, code: 'out_of_bounds' };
  if (unit.x === toX && unit.y === toY) return { ok: true, moved: false, cost: 0, x: toX, y: toY };

  const { dist, prev } = getReachableCells(field, unit);
  const key = `${toX},${toY}`;
  if (!dist.has(key)) return { ok: false, code: 'unreachable' };

  const fromX = unit.x;
  const fromY = unit.y;
  const startKey = `${fromX},${fromY}`;
  const steps = [];
  let cur = key;
  while (cur && cur !== startKey) {
    const [sx, sy] = cur.split(',').map(Number);
    steps.unshift({ x: sx, y: sy, key: cur });
    cur = prev.get(cur);
  }

  let finalX = fromX;
  let finalY = fromY;
  let actualCost = 0;
  let ambush = null;
  const evIdx = field.events.length;

  for (const step of steps) {
    unit.x = step.x;
    unit.y = step.y;
    finalX = step.x;
    finalY = step.y;
    actualCost = dist.get(step.key) ?? actualCost;
    ambush = triggerAmbushIfAny(field, unit);
    if (ambush) break;
    if (!field.over && !unit.gone && unit.side === 'att'
      && step.x === field.map.castle.x && step.y === field.map.castle.y) {
      break;
    }
  }

  field.pool[unit.side] = Math.max(0, field.pool[unit.side] - actualCost);
  field.events.splice(evIdx, 0, {
    day: field.day,
    turn: field.turn,
    type: 'unit_moved',
    unitId: unit.id,
    side: unit.side,
    fromX,
    fromY,
    toX: finalX,
    toY: finalY,
    cost: actualCost,
    remainingMobility: field.pool[unit.side],
  });

  if (!field.over && !unit.gone && unit.side === 'att'
    && finalX === field.map.castle.x && finalY === field.map.castle.y) {
    field.over = { winner: 'att', loser: 'def', reason: 'castle_captured' };
    pushEvent(field, { type: 'battle_ended', ...field.over, capturerId: unit.id });
  }

  return {
    ok: true,
    moved: true,
    unitId: unit.id,
    fromX,
    fromY,
    toX: finalX,
    toY: finalY,
    cost: actualCost,
    remainingMobility: field.pool[unit.side],
    ambush,
    over: field.over,
  };
}

// ---------- 16 Reformed Field Strategies ----------

export function hasQimenUnlocked(g, officer) {
  if (!officer) return false;
  if (officer.id === ZHUGE_LIANG_ID || officer.key === ZHUGE_LIANG_KEY) return true;
  return Boolean(getOfficerEffects(g, officer).mods.unlocksQimen);
}

export function listAvailableStrategies(field, casterRef) {
  const unit = findFieldUnit(field, casterRef);
  if (!unit) return [];
  const g = getGame(field);
  const officer = findOfficer(g, unit.officerId);
  if (!officer) return [];
  const effInt = effStat(g, officer, 'int');
  const qimenUnlocked = hasQimenUnlocked(g, officer);
  return FIELD_STRATEGIES.filter((s) => {
    if (s.requiresQimenUnlock) return qimenUnlocked;
    return effInt >= (s.minInt ?? 0);
  });
}

function getRepeatKey(strat, caster, target) {
  if (strat.repeatScope === 'side') {
    const opp = caster.side === 'att' ? 'def' : 'att';
    return `side:${opp}:${strat.id}`;
  }
  const tid = target ? target.id : caster.id;
  return `unit:${tid}:${strat.id}`;
}

function getElementItemBonusPct(elementDmgByScope, element) {
  if (!elementDmgByScope || typeof elementDmgByScope !== 'object') return 0;
  let pct = elementDmgByScope.all ?? 0;
  if (element === 'fire' || element === 'water') {
    pct += (elementDmgByScope.wind_fire_water ?? 0) + (elementDmgByScope.arcane_fire_water ?? 0) + (elementDmgByScope[element] ?? 0);
  } else if (element === 'arcane' || element === 'illusion') {
    pct += (elementDmgByScope.arcane_fire_water ?? 0) + (elementDmgByScope.arcane ?? 0);
  } else if (elementDmgByScope[element]) {
    pct += elementDmgByScope[element];
  }
  return pct;
}

function computeAffectedTargets(field, strat, caster, target, weatherMod) {
  if (strat.targetSide === 'self') return [caster];
  if (!target) return [];
  const list = [target];
  if (!strat.aoe) return list;

  const seen = new Set([target.id]);
  for (const [dx, dy] of DIRS4) {
    const nx = target.x + dx;
    const ny = target.y + dy;
    if (!inBounds(nx, ny)) continue;
    const u = getUnitAt(field, nx, ny);
    if (!u || u.side !== target.side || seen.has(u.id)) continue;
    if (strat.forbidTargetTerrains?.includes(field.map.grid[ny][nx])) continue;
    seen.add(u.id);
    list.push(u);
  }

  // Gale downwind bonus extends fire AoE splash by 1 extra tile in the wind direction.
  if (strat.element === 'fire' && weatherMod.splashExtended && weatherMod.downwindAligned) {
    const vec = WIND_VECTORS[field.windDir];
    if (vec) {
      const ex = target.x + vec.dx * 2;
      const ey = target.y + vec.dy * 2;
      if (inBounds(ex, ey)) {
        const u = getUnitAt(field, ex, ey);
        if (u && u.side === target.side && !seen.has(u.id)
          && !strat.forbidTargetTerrains?.includes(field.map.grid[ey][ex])) {
          seen.add(u.id);
          list.push(u);
        }
      }
    }
  }

  return list;
}

// Per-day Qimen maze attrition scaled by caster-target intMult, arcane/arcane_fire_water itemElemPct,
// and target dmgReducePct so previewStrategy.estimatedDamage matches each daily tick cleanly.
function computeQimenTickDamage(field, caster, target) {
  const g = getGame(field);
  const qimenStrat = FIELD_STRATEGY_BY_ID.qimen;
  const casterOff = findOfficer(g, caster.officerId);
  const targetOff = findOfficer(g, target.officerId);
  const intDiff = effStat(g, casterOff, 'int') - effStat(g, targetOff, 'int');
  const intMult = clamp(1 + intDiff / 180, 0.65, 1.55);
  const casterEffects = casterOff ? getOfficerEffects(g, casterOff).mods : null;
  const itemElemPct = getElementItemBonusPct(casterEffects?.elementDmgByScope, qimenStrat.element);
  const itemElemMult = 1 + itemElemPct / 100;
  const targetEffects = targetOff ? getOfficerEffects(g, targetOff).mods : null;
  const itemDefMult = clamp(1 - (targetEffects?.dmgReducePct ?? 0) / 100, 0.5, 1.0);
  const effectiveFixed = Math.min(qimenStrat.fixedBase, Math.max(50, Math.round(target.soldiers * 0.12)));
  const baseRaw = effectiveFixed + Math.round(target.soldiers * qimenStrat.ratio);
  return Math.max(1, Math.round(baseRaw * intMult * itemElemMult * itemDefMult));
}

function computeStrategyDamageEstimate(field, strat, caster, target, mods, { isSplash = false, isCrit = false } = {}) {
  if (strat.fixedBase == null || strat.ratio == null) return null;
  if (strat.kind === 'qimen') {
    const perDay = computeQimenTickDamage(field, caster, target);
    return {
      fixedBase: strat.fixedBase,
      ratio: strat.ratio,
      perDay: true,
      durationDays: strat.qimenDays ?? 4,
      min: perDay,
      expected: perDay,
      max: perDay,
    };
  }

  const g = getGame(field);
  const casterOff = findOfficer(g, caster.officerId);
  const targetOff = findOfficer(g, target.officerId);
  const targetTerr = field.map.grid[target.y][target.x];
  const terrMod = terrainModifiers(targetTerr, {
    army: target.army,
    isDefender: target.side === 'def',
    cityDefense: field.cityDefense,
    isPass: field.isPass,
  });

  const intDiff = effStat(g, casterOff, 'int') - effStat(g, targetOff, 'int');
  const intMult = clamp(1 + intDiff / 180, 0.65, 1.55);

  let terrainDmgMult = clamp(1 - terrMod.defPct / 100, 0.5, 1.35);
  if (strat.id === 'fire_attack' && targetTerr === TERRAIN.castle) terrainDmgMult *= 0.80;
  if (strat.element === 'water' && targetTerr === TERRAIN.river) terrainDmgMult *= 1.25;
  if (strat.element === 'fire' && targetTerr === TERRAIN.forest) terrainDmgMult *= 1.1;
  if (strat.id === 'rockfall' && (field.map.grid[caster.y][caster.x] === TERRAIN.mountain
    || field.map.grid[caster.y][caster.x] === TERRAIN.castle)) {
    terrainDmgMult *= 1.2;
  }
  if (strat.id === 'repeating_xbow' && (field.map.grid[caster.y][caster.x] === TERRAIN.castle
    || field.map.grid[caster.y][caster.x] === TERRAIN.mountain)) {
    terrainDmgMult *= 1.15;
  }

  const defEffects = getOfficerEffects(g, targetOff).mods;
  let itemDefMult = clamp(1 - (defEffects.dmgReducePct ?? 0) / 100, 0.5, 1.0);
  if (strat.element === 'fire' && defEffects.fireDmgTakenPct) {
    itemDefMult *= (1 + defEffects.fireDmgTakenPct / 100);
  } else if ((strat.element === 'stone' || strat.element === 'archery' || strat.element === 'ambush')
    && defEffects.physDmgReducePct) {
    itemDefMult *= clamp(1 - defEffects.physDmgReducePct / 100, 0.5, 1.0);
  }
  if ((target.tauntedDays ?? 0) > 0) itemDefMult *= 1.1;

  // Evaluate rival clash per target unit so primary rival status never leaks onto non-rival AoE splash
  // targets and rivals caught in splash still receive the volatile rival clash modifier.
  const targetIsRival = target.side !== caster.side
    && findRelationBetween(g?.relations ?? [], caster.officerId, target.officerId)?.type === 'rival';
  if (targetIsRival) itemDefMult *= (1 - RIVAL_CLASH.defPct / 100);

  const baseAllyBondDmgPct = mods.allyBondDmgPct != null
    ? mods.allyBondDmgPct
    : ((mods.bondDmgPct ?? 0) - (mods.isRival ? RIVAL_CLASH.atkPct : 0));
  const bondMult = 1 + (baseAllyBondDmgPct + (targetIsRival ? RIVAL_CLASH.atkPct : 0)) / 100;
  const itemElemMult = 1 + (mods.itemElemPct ?? 0) / 100;
  const healthDmgMult = mods.healthDmgMult ?? healthCombatModifiers(casterOff).dmgMult;
  const splashMult = isSplash ? (strat.splashFactor ?? 0.75) : 1.0;
  const critMult = isCrit ? 1.25 : 1.0;

  // Large formations (>8,000 troops) are more exposed to fire, water, and ambush stratagems,
  // while high-leadership commanders (>100 lead) mitigate stratagem damage via tighter discipline.
  const crowdEligible = strat.element === 'fire' || strat.element === 'water' || strat.element === 'ambush';
  const crowdMult = crowdEligible && target.soldiers > 8000
    ? (target.soldiers >= 12000 ? 1.15 : 1.12)
    : 1.0;
  const targetLead = targetOff ? effStat(g, targetOff, 'lead') : 70;
  const disciplineEligible = crowdEligible || strat.element === 'stone' || strat.element === 'archery';
  const leadDisciplineMult = disciplineEligible
    ? (1 - Math.min(0.12, Math.max(0, targetLead - 100) * 0.002))
    : 1.0;

  const effectiveFixed = Math.min(strat.fixedBase, Math.max(50, Math.round(target.soldiers * 0.12)));
  const baseRaw = effectiveFixed + Math.round(target.soldiers * strat.ratio);
  const totalMult = intMult * terrainDmgMult * mods.weatherDmgMult * mods.moraleDmgMult
    * healthDmgMult * bondMult * itemElemMult * itemDefMult * splashMult * critMult
    * crowdMult * leadDisciplineMult;
  const expected = Math.max(1, Math.round(baseRaw * totalMult));
  return {
    fixedBase: effectiveFixed,
    ratio: strat.ratio,
    crowdDmgPct: Math.round((crowdMult - 1) * 100),
    leadDisciplinePct: Math.round((1 - leadDisciplineMult) * 100),
    min: Math.max(1, Math.round(expected * 0.9)),
    expected,
    max: Math.max(1, Math.round(expected * 1.1)),
  };
}

export function previewStrategy(field, { casterId, strategyId, targetId = null } = {}) {
  const fail = (code, extra = {}) => ({ ok: false, code, casterId, strategyId, targetId, ...extra });
  if (!field) return fail('missing_field');
  if (field.over) return fail('battle_over', { over: field.over });

  const strat = FIELD_STRATEGY_BY_ID[strategyId];
  if (!strat) return fail('unknown_strategy');

  const caster = findFieldUnit(field, casterId);
  if (!caster) return fail('missing_caster');
  if (caster.gone) return fail('unit_gone');
  if (caster.side !== field.turn) return fail('wrong_turn');
  if ((caster.qimenDays ?? 0) > 0) return fail('unit_trapped_qimen');

  const g = getGame(field);
  const casterOff = findOfficer(g, caster.officerId);
  if (!casterOff) return fail('missing_caster');

  if (strat.requiresQimenUnlock && !hasQimenUnlocked(g, casterOff)) {
    return fail('qimen_locked');
  }
  const casterInt = effStat(g, casterOff, 'int');
  if (!strat.requiresQimenUnlock && casterInt < (strat.minInt ?? 0)) {
    return fail('insufficient_int', { required: strat.minInt, current: casterInt });
  }

  const cdLeft = caster.cooldowns?.[strat.id] ?? 0;
  if (cdLeft > 0) return fail('on_cooldown', { cooldownLeft: cdLeft });

  const lockLeft = caster.lockouts?.[strat.id] ?? 0;
  if (lockLeft > 0) return fail('locked_out', { lockoutLeft: lockLeft });

  const usedCount = caster.uses?.[strat.id] ?? 0;
  if (strat.maxUses != null && usedCount >= strat.maxUses) {
    return fail('use_cap_reached', { used: usedCount, maxUses: strat.maxUses });
  }

  if ((field.pool[caster.side] ?? 0) < strat.cost) {
    return fail('insufficient_mobility', { required: strat.cost, available: field.pool[caster.side] ?? 0 });
  }

  const casterTerr = field.map.grid[caster.y][caster.x];
  if (strat.requireCasterTerrains?.length && !strat.requireCasterTerrains.includes(casterTerr)) {
    return fail('invalid_terrain', { casterTerrain: TERRAIN_NAMES[casterTerr] });
  }
  if (strat.minSoldiers && caster.soldiers < strat.minSoldiers) {
    return fail('insufficient_soldiers', { required: strat.minSoldiers, current: caster.soldiers });
  }

  let target = null;
  if (strat.targetSide === 'self') {
    target = caster;
    if (strat.id === 'ambush_ten_sides' && field.ambushes?.[caster.side]) {
      return fail('ambush_already_set');
    }
  } else {
    target = targetId != null ? findFieldUnit(field, targetId) : (strat.targetSide === 'ally' ? caster : null);
    if (!target) return fail('missing_target');
    if (target.gone) return fail('target_gone');
    if (strat.targetSide === 'enemy' && target.side === caster.side) return fail('invalid_target');
    if (strat.targetSide === 'ally' && target.side !== caster.side) return fail('invalid_target');
    const dist = chebyshev(caster, target);
    if (dist > strat.range) return fail('out_of_range', { distance: dist, maxRange: strat.range });
    const targetTerr = field.map.grid[target.y][target.x];
    if (strat.forbidTargetTerrains?.includes(targetTerr)) {
      return fail('invalid_terrain', { targetTerrain: TERRAIN_NAMES[targetTerr] });
    }
  }

  const targetOff = target ? findOfficer(g, target.officerId) : null;
  if (strat.id === 'persuade' && targetOff && (isFactionRuler(g, targetOff) || targetOff.isRuler || (targetOff.loyalty ?? 0) >= 100)) {
    return fail('ruler_immune');
  }
  if (strat.kind === 'supply' && target && (field.chests?.[target.side]?.rice ?? 0) <= 0) {
    return fail('target_rice_empty');
  }

  const casterEffects = getOfficerEffects(g, casterOff).mods;
  const targetEffects = targetOff && strat.targetSide === 'enemy' ? getOfficerEffects(g, targetOff).mods : null;

  const castDx = target ? (target.x - caster.x) : 0;
  const castDy = target ? (target.y - caster.y) : 0;
  const weatherMod = weatherModifiers(field.weather, field.windDir, {
    element: strat.element,
    castDx,
    castDy,
  });

  const targetTerr = target ? field.map.grid[target.y][target.x] : casterTerr;
  const targetTerrMod = terrainModifiers(targetTerr, {
    army: target?.army ?? caster.army,
    isDefender: target?.side === 'def',
    cityDefense: field.cityDefense,
    isPass: field.isPass,
  });

  let terrainHitMod = 0;
  if (strat.targetSide === 'enemy') {
    if (targetTerr === TERRAIN.forest) terrainHitMod += targetTerrMod.stratHitMod;
    if (strat.element === 'water' && targetTerr === TERRAIN.river) terrainHitMod += 10;
    if (strat.id === 'rockfall' && (casterTerr === TERRAIN.mountain || casterTerr === TERRAIN.castle)) {
      terrainHitMod += 10;
    }
  }

  const moraleMod = moraleModifiers(caster.morale, {
    effLead: effStat(g, casterOff, 'lead'),
    moraleSteady: casterEffects.moraleSteady,
  });
  const healthMod = healthCombatModifiers(casterOff);
  const bond = getFieldBondSynergy(field, caster, strat.targetSide === 'enemy' ? target : null);
  const allyBondDmgPct = bond.dmgBonusPct - (bond.isRival ? RIVAL_CLASH.atkPct : 0);

  const itemHitBonus = casterEffects.stratHitBonus ?? 0;
  const itemStratResist = targetEffects ? (targetEffects.stratResist ?? 0) : 0;
  const itemElemPct = getElementItemBonusPct(casterEffects.elementDmgByScope, strat.element);
  const tauntHitBonus = target && strat.targetSide === 'enemy' && (target.tauntedDays ?? 0) > 0 ? 10 : 0;

  let loyaltyMod = 0;
  if (strat.id === 'persuade' && targetOff) {
    loyaltyMod = Math.round((65 - finiteOr(targetOff.loyalty, 75)) * 1.2);
  }

  const repeatKey = getRepeatKey(strat, caster, target);
  const priorUses = strat.targetSide === 'enemy' ? (field.repeatCounts?.[repeatKey] ?? 0) : 0;
  const repeatMod = repeatPenalty(priorUses);
  const holdHitMod = (caster.holdDays ?? 0) > 0 ? -15 : 0;

  const atkMain = casterInt;
  const atkSub = effStat(g, casterOff, strat.subStat);
  const defMain = strat.targetSide === 'enemy' && targetOff ? effStat(g, targetOff, 'int') : 55;
  const defSub = strat.targetSide === 'enemy' && targetOff ? effStat(g, targetOff, 'lead') : 50;

  const totalExtraMod = terrainHitMod
    + weatherMod.hitMod
    + moraleMod.hitMod
    + healthMod.hitMod
    + bond.hitBonus
    + itemHitBonus
    - itemStratResist
    + tauntHitBonus
    + loyaltyMod
    + holdHitMod;

  const checkParams = {
    atkMain,
    atkSub,
    defMain,
    defSub,
    base: 0,
    mod: totalExtraMod,
    priorUses,
    atkLuck: effStat(g, casterOff, 'luck'),
    defLuck: targetOff ? effStat(g, targetOff, 'luck') : 75,
  };
  const checkPrev = previewCheck(checkParams);

  const effCooldown = strat.cooldown > 0
    ? Math.max(1, strat.cooldown + Math.round(casterEffects.cooldownDelta ?? 0))
    : 0;

  const mods = {
    terrainHitMod,
    weatherHitMod: weatherMod.hitMod,
    weatherDmgMult: weatherMod.dmgMult,
    downwindAligned: weatherMod.downwindAligned,
    splashExtended: weatherMod.splashExtended,
    moraleHitMod: moraleMod.hitMod,
    moraleDmgMult: moraleMod.dmgMult,
    healthHitMod: healthMod.hitMod,
    healthDmgMult: healthMod.dmgMult,
    bondHitBonus: bond.hitBonus,
    allyBondDmgPct,
    bondDmgPct: bond.dmgBonusPct,
    isRival: bond.isRival,
    bondAllies: bond.allies,
    bondAssistChance: bond.assistChance,
    itemHitBonus,
    itemStratResist,
    itemElemPct,
    tauntHitBonus,
    loyaltyMod,
    holdHitMod,
    effCooldown,
  };

  const affectedUnits = computeAffectedTargets(field, strat, caster, target, weatherMod);
  const estimatedDamage = strat.targetSide === 'enemy' && target
    ? computeStrategyDamageEstimate(field, strat, caster, target, mods)
    : null;

  return {
    ok: true,
    code: null,
    casterId: caster.id,
    targetId: target?.id ?? null,
    strategyId: strat.id,
    strategy: strat,
    cost: strat.cost,
    priorUses,
    repeatMod,
    p: checkPrev.p,
    rawP: checkPrev.rawP,
    critRate: checkPrev.critRate,
    fumbleRate: checkPrev.fumbleRate,
    rerollRate: checkPrev.rerollRate,
    breakdown: checkPrev.breakdown,
    checkParams,
    modifiers: mods,
    estimatedDamage,
    affectedTargetIds: affectedUnits.map((u) => u.id),
  };
}

export function castStrategy(field, { casterId, strategyId, targetId = null, rng = null } = {}) {
  const preview = previewStrategy(field, { casterId, strategyId, targetId });
  if (!preview.ok) return { ok: false, code: preview.code, preview };

  return withFieldRng(field, rng, (activeRng) => {
    const strat = preview.strategy;
    const caster = findFieldUnit(field, preview.casterId);
    const target = preview.targetId != null ? findFieldUnit(field, preview.targetId) : null;
    const g = getGame(field);
    const casterOff = findOfficer(g, caster.officerId);
    const targetOff = target ? findOfficer(g, target.officerId) : null;

    // Mobility, enemy repeat counter, and per-battle use counter commit on cast attempt (hit or miss).
    field.pool[caster.side] = Math.max(0, field.pool[caster.side] - strat.cost);
    if (strat.targetSide === 'enemy') {
      const repeatKey = getRepeatKey(strat, caster, target);
      field.repeatCounts[repeatKey] = (field.repeatCounts[repeatKey] ?? 0) + 1;
    }
    caster.uses[strat.id] = (caster.uses[strat.id] ?? 0) + 1;

    const check = resolveCheck(preview.checkParams, activeRng);

    if (!check.success) {
      // Failure backlash: mobility spent, morale -8 (-12 on rival clash, -5 on self-setup),
      // and high-risk enemy-targeted self-damage + 1-day lockout.
      const moraleLoss = strat.targetSide === 'self'
        ? -5
        : (preview.modifiers.isRival ? -(8 + 4) : -8);
      const moraleDelta = applyMoraleDelta(field, caster, moraleLoss);
      let selfTroopLoss = 0;
      let lockoutApplied = false;

      if (strat.highRisk && strat.targetSide !== 'self') {
        const pct = check.fumble ? 0.05 : (0.03 + activeRng.int(3) * 0.01);
        selfTroopLoss = Math.min(caster.soldiers, Math.max(1, Math.round(caster.soldiers * pct)));
        caster.soldiers = Math.max(0, caster.soldiers - selfTroopLoss);
        syncUnitToOfficer(field, caster);
        caster.lockouts[strat.id] = 1;
        lockoutApplied = true;
        if (preview.modifiers.effCooldown > 0) {
          caster.cooldowns[strat.id] = preview.modifiers.effCooldown;
        }
        if (caster.soldiers <= 0) {
          caster.gone = true;
          caster.fate = 'eliminated';
        }
      }

      if (strat.targetSide === 'enemy' && targetOff) {
        awardBattleAction(targetOff, 'strategy_counter');
      }

      const backlash = {
        moraleDelta,
        selfTroopLoss,
        lockoutDays: lockoutApplied ? 1 : 0,
        fumble: check.fumble,
      };
      pushEvent(field, {
        type: 'strategy_failed',
        casterId: caster.id,
        targetId: target?.id ?? null,
        strategyId: strat.id,
        p: check.p,
        roll: check.roll,
        priorUses: preview.priorUses,
        repeatMod: preview.repeatMod,
        backlash,
      });
      checkBattleEndConditions(field);

      return {
        ok: true,
        hit: false,
        strategyId: strat.id,
        casterId: caster.id,
        targetId: target?.id ?? null,
        p: check.p,
        roll: check.roll,
        priorUses: preview.priorUses,
        repeatMod: preview.repeatMod,
        check,
        preview,
        effects: [],
        totalDamage: 0,
        backlash,
        bondAssist: null,
        remainingMobility: field.pool[caster.side],
        over: field.over,
      };
    }

    // Cast succeeded: apply cooldown and execute effect.
    if (preview.modifiers.effCooldown > 0) {
      caster.cooldowns[strat.id] = preview.modifiers.effCooldown;
    }

    const effects = [];
    let totalDamage = 0;
    const affectedUnits = preview.affectedTargetIds.map((id) => findFieldUnit(field, id)).filter(Boolean);

    if (strat.kind === 'damage' || strat.kind === 'aoe_damage' || strat.kind === 'wound_damage') {
      affectedUnits.forEach((u, idx) => {
        const uOff = findOfficer(g, u.officerId);
        const est = computeStrategyDamageEstimate(field, strat, caster, u, preview.modifiers, {
          isSplash: idx > 0,
          isCrit: check.crit,
        });
        const defLuck = uOff ? effStat(g, uOff, 'luck') : preview.checkParams.defLuck;
        const rolled = rollSpread(activeRng, est.min, est.max, {
          atkLuck: preview.checkParams.atkLuck,
          defLuck,
        });
        const loss = Math.min(u.soldiers, Math.max(1, rolled));
        u.soldiers = Math.max(0, u.soldiers - loss);
        totalDamage += loss;

        let hpLoss = 0;
        let woundOutcome = null;
        if (strat.kind === 'wound_damage' && strat.hpDamage) {
          const rawHp = rollSpread(activeRng, strat.hpDamage[0], strat.hpDamage[1], {
            atkLuck: preview.checkParams.atkLuck,
            defLuck,
          });
          hpLoss = Math.min(u.hp, Math.max(1, rawHp));
          const nextHp = Math.max(0, u.hp - hpLoss);
          if (uOff) {
            const targetEffects = getOfficerEffects(g, uOff).mods;
            const wRes = applyBattleWound(uOff, nextHp, {
              noWarDeath: Boolean(g?.options?.noBattleDeath ?? g?.options?.noWarDeath),
              woundResistPct: targetEffects.woundRateReducePct ?? 0,
              rng: activeRng,
            });
            if (wRes.outcome === 'heavy_wound' && targetEffects.preventSevereWound) {
              uOff.health = 'light_wound';
              wRes.outcome = 'light_wound';
              wRes.health = 'light_wound';
            }
            u.hp = wRes.hp;
            woundOutcome = wRes.outcome;
            if (wRes.outcome === 'dead') {
              u.gone = true;
              u.fate = 'dead';
            } else if (wRes.outcome === 'captured_spared') {
              u.gone = true;
              u.fate = 'captured';
              u.capturedBy = caster.side;
            }
          } else {
            u.hp = nextHp;
          }
        }

        const mDelta = applyMoraleDelta(field, u, strat.moraleHit ?? -8);
        if (!u.gone && u.soldiers <= 0) {
          u.gone = true;
          u.fate = 'eliminated';
        }
        syncUnitToOfficer(field, u);
        effects.push({
          targetId: u.id,
          isSplash: idx > 0,
          troopLoss: loss,
          hpLoss,
          woundOutcome,
          moraleDelta: mDelta,
          eliminated: u.gone,
        });
      });
      applyMoraleDelta(field, caster, 6 + (preview.modifiers.isRival ? RIVAL_CLASH.moraleSwing : 0));
    } else if (strat.kind === 'hold' || strat.kind === 'aoe_hold') {
      for (const u of affectedUnits) {
        const extraRiver = strat.id === 'chain_link' && field.map.grid[u.y][u.x] === TERRAIN.river ? 1 : 0;
        const extraCrowd = strat.id === 'chain_link' && u.soldiers > 8000 ? 1 : 0;
        const days = (strat.holdDays ?? 2) + extraRiver + extraCrowd;
        u.holdDays = Math.max(u.holdDays ?? 0, days);
        u.holdBy = strat.id;
        const mDelta = applyMoraleDelta(field, u, strat.moraleHit ?? -8);
        effects.push({ targetId: u.id, holdDays: u.holdDays, moraleDelta: mDelta });
      }
      applyMoraleDelta(field, caster, 5);
    } else if (strat.kind === 'morale_debuff') {
      target.tauntedDays = Math.max(target.tauntedDays ?? 0, strat.tauntDays ?? 2);
      const mDelta = applyMoraleDelta(field, target, strat.moraleHit ?? -16);
      applyMoraleDelta(field, caster, 5);
      effects.push({ targetId: target.id, tauntedDays: target.tauntedDays, moraleDelta: mDelta });
    } else if (strat.kind === 'heal_rally') {
      const mDelta = applyMoraleDelta(field, target, strat.moraleGain ?? 18);
      target.holdDays = 0;
      target.holdBy = null;
      target.tauntedDays = 0;
      let hpGain = 0;
      if (target.hp > 0 && target.hp < MAX_HP) {
        const prevHp = target.hp;
        target.hp = Math.min(MAX_HP, target.hp + (strat.hpRestore ?? 5));
        hpGain = target.hp - prevHp;
        syncUnitToOfficer(field, target);
      }
      if (target.id !== caster.id) applyMoraleDelta(field, caster, 4);
      effects.push({ targetId: target.id, moraleDelta: mDelta, hpGain, clearedHold: true });
    } else if (strat.kind === 'supply') {
      const foeSide = target.side;
      const chest = field.chests[foeSide];
      const cappedBase = Math.min(strat.riceBurnBase ?? 150, Math.round(chest.rice * 0.10));
      const rawBurn = Math.round(
        (chest.rice * (strat.riceBurnRatio ?? 0.12) + cappedBase) * preview.modifiers.weatherDmgMult,
      );
      const burned = Math.min(chest.rice, Math.max(0, rawBurn));
      chest.rice = Math.max(0, chest.rice - burned);
      const mDelta = applyMoraleDelta(field, target, strat.moraleHit ?? -10);
      applyMoraleDelta(field, caster, 6);
      effects.push({ targetId: target.id, side: foeSide, riceBurned: burned, remainingRice: chest.rice, moraleDelta: mDelta });
    } else if (strat.kind === 'persuade') {
      const loyaltyBefore = finiteOr(targetOff?.loyalty, 75);
      const willDefect = !target.commander && (loyaltyBefore <= 55 || check.decisive || check.crit);
      if (willDefect) {
        const oldSide = target.side;
        target.side = caster.side;
        target.commander = false;
        target.defected = true;
        target.holdDays = 0;
        target.holdBy = null;
        target.qimenDays = 0;
        target.qimenCasterId = null;
        target.tauntedDays = 0;
        if (field.ambushes?.[oldSide]?.casterId === target.id) {
          field.ambushes[oldSide] = null;
        }
        for (const u of field.units) {
          if (u && u.side === target.side && u.qimenCasterId === target.id) {
            u.qimenDays = 0;
            u.qimenCasterId = null;
          }
        }
        if (targetOff) {
          const newFaction = caster.side === 'att' ? field.attackerFaction : field.defenderFaction;
          targetOff.faction = newFaction;
          targetOff.officeRank = 0;
          targetOff.isRuler = false;
          const capInfo = computeLoyaltyCap(g, targetOff);
          targetOff.loyalty = Math.min(capInfo.cap, 65);
        }
        syncUnitToOfficer(field, target);
        applyMoraleDelta(field, caster, 10);
        effects.push({ targetId: target.id, defected: true, newSide: caster.side });
      } else {
        const mDelta = applyMoraleDelta(field, target, strat.moraleHit ?? -22);
        target.holdDays = Math.max(target.holdDays ?? 0, 1);
        target.holdBy = strat.id;
        let loyaltyDelta = 0;
        if (targetOff) {
          const prevLoy = targetOff.loyalty;
          targetOff.loyalty = Math.max(0, prevLoy + (strat.loyaltyHit ?? -8));
          loyaltyDelta = targetOff.loyalty - prevLoy;
        }
        applyMoraleDelta(field, caster, 5);
        effects.push({ targetId: target.id, defected: false, moraleDelta: mDelta, loyaltyDelta, holdDays: target.holdDays });
      }
    } else if (strat.kind === 'set_ambush') {
      field.ambushes[caster.side] = {
        casterId: caster.id,
        x: caster.x,
        y: caster.y,
        daysLeft: strat.ambushDays ?? 5,
        radius: strat.ambushRadius ?? 2,
      };
      applyMoraleDelta(field, caster, 5);
      effects.push({ casterId: caster.id, ambushSet: { ...field.ambushes[caster.side] } });
    } else if (strat.kind === 'qimen') {
      const days = strat.qimenDays ?? 4;
      target.qimenDays = Math.max(target.qimenDays ?? 0, days);
      target.qimenCasterId = caster.id;
      const mDelta = applyMoraleDelta(field, target, strat.moraleHit ?? -15);
      applyMoraleDelta(field, caster, 8);
      effects.push({ targetId: target.id, qimenDays: target.qimenDays, moraleDelta: mDelta });
    }

    // Bond assist proc (friendly bonded ally within Manhattan <= 2).
    let bondAssist = null;
    if (preview.modifiers.bondAllies.length > 0 && activeRng.d100() <= preview.modifiers.bondAssistChance) {
      const helperInfo = preview.modifiers.bondAllies[0];
      const helper = findFieldUnit(field, helperInfo.unitId);
      if (helper && !helper.gone) {
        if (strat.targetSide === 'enemy' && target && !target.gone && target.side !== caster.side && target.soldiers > 0) {
          const chip = Math.min(target.soldiers, Math.max(50, Math.round(helper.soldiers * 0.03)));
          target.soldiers = Math.max(0, target.soldiers - chip);
          totalDamage += chip;
          if (target.soldiers <= 0) {
            target.gone = true;
            target.fate = 'eliminated';
          }
          syncUnitToOfficer(field, target);
          const casterMorale = applyMoraleDelta(field, caster, 5);
          bondAssist = {
            helperId: helper.id,
            relationType: helperInfo.type,
            kind: 'chip_and_morale',
            chipDamage: chip,
            casterMoraleDelta: casterMorale,
          };
        } else {
          const casterMorale = applyMoraleDelta(field, caster, 5);
          const helperMorale = applyMoraleDelta(field, helper, 5);
          bondAssist = {
            helperId: helper.id,
            relationType: helperInfo.type,
            kind: 'morale_rally',
            casterMoraleDelta: casterMorale,
            helperMoraleDelta: helperMorale,
          };
        }
      }
    }

    if (casterOff) awardBattleAction(casterOff, 'strategy_cast');
    pushEvent(field, {
      type: 'strategy_cast',
      casterId: caster.id,
      targetId: target?.id ?? null,
      strategyId: strat.id,
      p: check.p,
      roll: check.roll,
      crit: check.crit,
      priorUses: preview.priorUses,
      repeatMod: preview.repeatMod,
      totalDamage,
      effects,
      bondAssist,
    });
    checkBattleEndConditions(field);

    return {
      ok: true,
      hit: true,
      strategyId: strat.id,
      casterId: caster.id,
      targetId: target?.id ?? null,
      p: check.p,
      roll: check.roll,
      priorUses: preview.priorUses,
      repeatMod: preview.repeatMod,
      check,
      preview,
      effects,
      totalDamage,
      backlash: null,
      bondAssist,
      remainingMobility: field.pool[caster.side],
      over: field.over,
    };
  });
}

const SINGLE_TAKE_KINDS = new Set(['hold', 'aoe_hold', 'qimen', 'set_ambush', 'morale_debuff']);

export function castStrategyRun(field, { casterId, strategyId, targetId = null, maxCasts = 5, rng = null } = {}) {
  const limit = Math.max(1, Math.min(20, Math.floor(finiteOr(maxCasts, 1))));
  const casts = [];
  let hits = 0;
  let misses = 0;
  let totalDamage = 0;
  let stopReason = null;

  const strat = FIELD_STRATEGY_BY_ID[strategyId];
  const caster = findFieldUnit(field, casterId);

  for (let i = 0; i < limit; i++) {
    if (i > 0) {
      if (field.over) {
        stopReason = 'battle_over';
        break;
      }
      const target = targetId != null ? findFieldUnit(field, targetId) : (strat?.targetSide === 'ally' ? caster : null);
      if (strat?.targetSide === 'enemy' && target) {
        if (target.gone) {
          stopReason = 'target_eliminated';
          break;
        }
        if (caster && target.side === caster.side) {
          stopReason = 'target_converted';
          break;
        }
        if (strat.kind === 'supply' && (field.chests[target.side]?.rice ?? 0) <= 0) {
          stopReason = 'target_rice_empty';
          break;
        }
      }
      if (strat?.kind === 'heal_rally' && target && target.morale >= MORALE_MAX) {
        stopReason = 'morale_full';
        break;
      }
      const last = casts[i - 1];
      if (last.hit && strat && SINGLE_TAKE_KINDS.has(strat.kind)) {
        stopReason = 'effect_applied';
        break;
      }
    }

    const prev = previewStrategy(field, { casterId, strategyId, targetId });
    if (!prev.ok) {
      if (i === 0) {
        return {
          ok: false,
          code: prev.code,
          strategyId,
          casterId,
          targetId,
          count: 0,
          hits: 0,
          misses: 0,
          totalDamage: 0,
          casts: [],
          stopReason: prev.code,
          remainingMobility: caster ? (field.pool[caster.side] ?? 0) : 0,
        };
      }
      stopReason = prev.code;
      break;
    }

    const res = castStrategy(field, { casterId, strategyId, targetId, rng });
    casts.push({
      index: i,
      p: res.p,
      roll: res.roll,
      priorUses: res.priorUses,
      repeatMod: res.repeatMod,
      hit: res.hit,
      totalDamage: res.totalDamage,
      effects: res.effects,
      backlash: res.backlash,
      bondAssist: res.bondAssist,
    });
    if (res.hit) hits++;
    else misses++;
    totalDamage += res.totalDamage ?? 0;

    if (field.over) {
      stopReason = 'battle_over';
      break;
    }
  }

  return {
    ok: true,
    code: null,
    strategyId,
    casterId: caster?.id ?? casterId,
    targetId,
    count: casts.length,
    hits,
    misses,
    totalDamage,
    casts,
    stopReason,
    remainingMobility: caster ? (field.pool[caster.side] ?? 0) : 0,
    over: field.over,
  };
}

// ---------- Turn & Day Progression ----------

function stepUnitAwayFromEnemy(field, unit) {
  const foes = getAliveUnits(field, unit.side === 'att' ? 'def' : 'att');
  if (!foes.length) return null;
  let nearest = foes[0];
  let bestD = manhattan(unit, nearest);
  for (const f of foes) {
    const d = manhattan(unit, f);
    if (d < bestD) {
      bestD = d;
      nearest = f;
    }
  }
  let bestStep = null;
  let bestGain = bestD;
  for (const [dx, dy] of DIRS4) {
    const nx = unit.x + dx;
    const ny = unit.y + dy;
    if (!inBounds(nx, ny) || getUnitAt(field, nx, ny)) continue;
    if (unit.side === 'att' && field.map?.castle
      && nx === field.map.castle.x && ny === field.map.castle.y) continue;
    const d = Math.abs(nx - nearest.x) + Math.abs(ny - nearest.y);
    if (d > bestGain) {
      bestGain = d;
      bestStep = [nx, ny];
    }
  }
  if (!bestStep) return null;
  unit.x = bestStep[0];
  unit.y = bestStep[1];
  return { x: unit.x, y: unit.y };
}

export function endFieldTurn(field, { rng = null } = {}) {
  if (field.over) return { ok: false, code: 'battle_over', over: field.over };

  if (field.turn === 'att') {
    field.turn = 'def';
    pushEvent(field, { type: 'turn_ended', nextTurn: 'def' });
    return { ok: true, dayAdvanced: false, day: field.day, turn: field.turn, over: field.over };
  }

  return withFieldRng(field, rng, (activeRng) => {
    const g = getGame(field);
    field.day += 1;
    field.turn = 'att';

    // 1. 30-day limit forces attacker retreat.
    if (field.day > (field.maxDays ?? MAX_BATTLE_DAYS)) {
      field.over = { winner: 'def', loser: 'att', reason: 'day_limit_timeout' };
      pushEvent(field, { type: 'battle_ended', ...field.over });
      return {
        ok: true,
        dayAdvanced: true,
        day: field.day,
        turn: field.turn,
        weatherChanged: false,
        riceConsumed: { att: 0, def: 0 },
        starvation: [],
        qimenTicks: [],
        waveringEvents: [],
        over: field.over,
      };
    }

    // 2. Daily rice consumption & starvation attrition/collapse.
    const riceConsumed = { att: 0, def: 0 };
    const starvation = [];
    for (const side of ['att', 'def']) {
      const troops = totalSideTroops(field, side);
      const use = computeDailyRice(troops);
      const chest = field.chests[side];
      if (troops === 0) continue;

      if (chest.rice >= use && chest.rice > 0) {
        chest.rice -= use;
        riceConsumed[side] = use;
        field.starveDays[side] = 0;
      } else {
        riceConsumed[side] = chest.rice;
        chest.rice = 0;
        field.starveDays[side] = (field.starveDays[side] ?? 0) + 1;
        let totalLoss = 0;
        for (const u of getAliveUnits(field, side)) {
          const loss = Math.min(u.soldiers, Math.max(100, Math.round(u.soldiers * 0.12)));
          u.soldiers = Math.max(0, u.soldiers - loss);
          totalLoss += loss;
          applyMoraleDelta(field, u, -15);
          if (u.soldiers <= 0) {
            u.gone = true;
            u.fate = 'eliminated';
          }
          syncUnitToOfficer(field, u);
        }
        const stInfo = { side, starveDays: field.starveDays[side], troopLoss: totalLoss, moraleDelta: -15 };
        starvation.push(stInfo);
        pushEvent(field, { type: 'starvation', ...stInfo });

        const other = side === 'att' ? 'def' : 'att';
        if (field.starveDays[side] >= 2 || totalSideTroops(field, side) <= 0) {
          field.over = { winner: other, loser: side, reason: 'starvation' };
          pushEvent(field, { type: 'battle_ended', ...field.over });
          break;
        }
      }
    }

    checkBattleEndConditions(field);
    if (field.over) {
      return {
        ok: true,
        dayAdvanced: true,
        day: field.day,
        turn: field.turn,
        weather: field.weather,
        windDir: field.windDir,
        weatherChanged: false,
        riceConsumed,
        starvation,
        qimenTicks: [],
        waveringEvents: [],
        over: field.over,
      };
    }

    // 3. Weather update every 3 days.
    let weatherChanged = false;
    if (field.day >= field.weatherNextUpdateDay) {
      const next = rollWeather(g?.month ?? 0, activeRng);
      field.weather = next.weather;
      field.windDir = next.windDir;
      field.season = next.season;
      field.weatherNextUpdateDay = field.day + WEATHER_UPDATE_INTERVAL;
      weatherChanged = true;
      pushEvent(field, { type: 'weather_changed', weather: field.weather, windDir: field.windDir, season: field.season });
    }

    // 4. Mobility pool recovery (10k-tier scaled).
    for (const side of ['att', 'def']) {
      const { cap, recover } = computeMobilityPool(totalSideTroops(field, side));
      field.pool[side] = Math.min(cap, (field.pool[side] ?? 0) + recover);
    }

    // 5. Tick cooldowns, lockouts, holds, taunts, ambushes, and Qimen attrition.
    const qimenTicks = [];
    for (const u of field.units) {
      if (u.cooldowns) {
        for (const k of Object.keys(u.cooldowns)) {
          if (u.cooldowns[k] > 1) u.cooldowns[k] -= 1;
          else delete u.cooldowns[k];
        }
      }
      if (u.lockouts) {
        for (const k of Object.keys(u.lockouts)) {
          if (u.lockouts[k] > 1) u.lockouts[k] -= 1;
          else delete u.lockouts[k];
        }
      }
      if (u.gone) continue;
      if ((u.holdDays ?? 0) > 0) {
        u.holdDays -= 1;
        if (u.holdDays === 0) u.holdBy = null;
      }
      if ((u.tauntedDays ?? 0) > 0) u.tauntedDays -= 1;
      if ((u.qimenDays ?? 0) > 0) {
        const caster = findFieldUnit(field, u.qimenCasterId);
        if (!caster || caster.gone || caster.side === u.side) {
          u.qimenDays = 0;
          u.qimenCasterId = null;
        } else {
          u.qimenDays -= 1;
          const loss = Math.min(u.soldiers, computeQimenTickDamage(field, caster, u));
          u.soldiers = Math.max(0, u.soldiers - loss);
          applyMoraleDelta(field, u, -5);
          if (u.qimenDays <= 0) {
            u.qimenDays = 0;
            u.qimenCasterId = null;
          }
          if (u.soldiers <= 0) {
            u.gone = true;
            u.fate = 'eliminated';
            u.qimenDays = 0;
            u.qimenCasterId = null;
          }
          syncUnitToOfficer(field, u);
          qimenTicks.push({ unitId: u.id, loss, daysLeft: u.qimenDays });
          pushEvent(field, { type: 'qimen_tick', unitId: u.id, loss, daysLeft: u.qimenDays });
        }
      }
    }

    for (const side of ['att', 'def']) {
      const amb = field.ambushes?.[side];
      if (amb) {
        amb.daysLeft -= 1;
        if (amb.daysLeft <= 0) field.ambushes[side] = null;
      }
    }

    checkBattleEndConditions(field);
    if (field.over) {
      return {
        ok: true,
        dayAdvanced: true,
        day: field.day,
        turn: field.turn,
        weather: field.weather,
        windDir: field.windDir,
        weatherChanged,
        riceConsumed,
        starvation,
        qimenTicks,
        waveringEvents: [],
        over: field.over,
      };
    }

    // 6. <20 wavering / rout evaluation BEFORE passive daily morale stabilization.
    const waveringEvents = [];
    const sideAuraRec = { att: 0, def: 0 };
    for (const side of ['att', 'def']) {
      for (const u of getAliveUnits(field, side)) {
        const o = findOfficer(g, u.officerId);
        const rec = o ? (getOfficerEffects(g, o).mods.armyMoraleRecovery ?? 0) : 0;
        if (rec > sideAuraRec[side]) sideAuraRec[side] = rec;
      }
    }

    for (const u of getAliveUnits(field)) {
      if (field.over) break;
      if (u.gone) continue;
      const o = findOfficer(g, u.officerId);
      const effLead = o ? effStat(g, o, 'lead') : 70;
      const steady = o ? Boolean(getOfficerEffects(g, o).mods.moraleSteady) : false;

      let wavered = false;
      if (u.morale < 20) {
        const mod = moraleModifiers(u.morale, { effLead, moraleSteady: steady });
        if (activeRng.d100() <= mod.routRisk) {
          wavered = true;
          const desertLoss = Math.min(u.soldiers, Math.max(50, Math.round(u.soldiers * 0.05)));
          u.soldiers = Math.max(0, u.soldiers - desertLoss);
          const isPinned = (u.holdDays ?? 0) > 0 || (u.qimenDays ?? 0) > 0;
          let movedTo = null;
          let ambush = null;
          let routed = false;
          if (u.soldiers <= 0) {
            u.gone = true;
            u.fate = 'eliminated';
            routed = true;
          } else if (!isPinned) {
            movedTo = stepUnitAwayFromEnemy(field, u);
            if (movedTo) {
              ambush = triggerAmbushIfAny(field, u);
              if (u.gone) routed = true;
            } else if (u.morale <= 5) {
              u.gone = true;
              u.fate = 'retreat';
              routed = true;
            }
          }
          syncUnitToOfficer(field, u);
          const wEv = { unitId: u.id, routRisk: mod.routRisk, desertLoss, movedTo, routed, ambush };
          waveringEvents.push(wEv);
          pushEvent(field, { type: 'unit_wavering', ...wEv });
        }
      }

      if (!u.gone && !wavered && (field.starveDays[u.side] ?? 0) === 0 && u.morale < 95) {
        const leadRec = effLead >= 120 ? 4 : effLead >= 95 ? 3 : effLead >= 75 ? 2 : 0;
        const totalRec = leadRec + sideAuraRec[u.side];
        if (totalRec > 0) {
          const nextM = Math.min(95, u.morale + totalRec);
          u.morale = nextM;
          syncUnitToOfficer(field, u);
        }
      }
    }

    checkBattleEndConditions(field);
    return {
      ok: true,
      dayAdvanced: true,
      day: field.day,
      turn: field.turn,
      weather: field.weather,
      windDir: field.windDir,
      weatherChanged,
      riceConsumed,
      starvation,
      qimenTicks,
      waveringEvents,
      over: field.over,
    };
  });
}

// ---------- Field Villages (Clinic, Rice Shop, Standard-Only Weapon Shop) ----------

export function useFieldVillage(field, { unitId, action, itemId = null, goldAmount = 0, riceAmount = 0 } = {}) {
  if (!field) return { ok: false, code: 'missing_field' };
  if (field.over) return { ok: false, code: 'battle_over', over: field.over };

  const unit = findFieldUnit(field, unitId);
  if (!unit) return { ok: false, code: 'missing_unit' };
  if (unit.gone) return { ok: false, code: 'unit_gone' };
  if (unit.side !== field.turn) return { ok: false, code: 'wrong_turn' };

  const village = getVillageAt(field, unit.x, unit.y);
  if (!village) return { ok: false, code: 'not_on_village' };

  const g = getGame(field);
  const officer = findOfficer(g, unit.officerId);
  if (!officer) return { ok: false, code: 'missing_officer' };
  const chest = field.chests[unit.side];

  if (action === 'clinic' || action === 'heal') {
    if (village.kind !== 'clinic') return { ok: false, code: 'wrong_village_kind', villageKind: village.kind };
    syncUnitToOfficer(field, unit);
    const res = treatAtClinic(officer, chest.gold, { cost: FIELD_CLINIC_COST });
    if (!res.treated) return { ok: false, code: res.reason, ...res };
    chest.gold = res.remainingGold;
    unit.hp = officer.hp;
    pushEvent(field, {
      type: 'village_clinic',
      unitId: unit.id,
      goldSpent: res.goldSpent,
      hp: unit.hp,
      health: res.health,
    });
    return { ok: true, action: 'clinic', ...res, remainingGold: chest.gold };
  }

  if (action === 'buy_rice' || action === 'sell_rice') {
    if (village.kind !== 'rice_shop') return { ok: false, code: 'wrong_village_kind', villageKind: village.kind };
    const rate = clamp(finiteOr(field.riceRate, 180), 100, 300);

    if (action === 'buy_rice') {
      const spend = Math.floor(finiteOr(goldAmount, 0));
      if (spend <= 0) return { ok: false, code: 'invalid_amount' };
      if (chest.gold < spend) return { ok: false, code: 'insufficient_gold', available: chest.gold, required: spend };
      const room = RICE_MAX - chest.rice;
      if (room <= 0) return { ok: false, code: 'rice_full' };
      const rawRice = Math.floor((spend * rate) / 100);
      if (rawRice <= 0) return { ok: false, code: 'amount_too_small' };
      const gained = Math.min(room, rawRice);
      const actualGold = gained === rawRice ? spend : Math.ceil((gained * 100) / rate);
      chest.gold = Math.max(0, chest.gold - actualGold);
      chest.rice = Math.min(RICE_MAX, chest.rice + gained);
      pushEvent(field, {
        type: 'village_rice_trade',
        unitId: unit.id,
        mode: 'buy',
        goldDelta: -actualGold,
        riceDelta: gained,
      });
      return { ok: true, action: 'buy_rice', goldDelta: -actualGold, riceDelta: gained, gold: chest.gold, rice: chest.rice, rate };
    }

    const sell = Math.floor(finiteOr(riceAmount, 0));
    if (sell <= 0) return { ok: false, code: 'invalid_amount' };
    if (chest.rice < sell) return { ok: false, code: 'insufficient_rice', available: chest.rice, required: sell };
    const room = GOLD_MAX - chest.gold;
    if (room <= 0) return { ok: false, code: 'gold_full' };
    const sellRate = Math.ceil(rate * 1.12);
    const rawGold = Math.floor((sell * 100) / sellRate);
    if (rawGold <= 0) return { ok: false, code: 'amount_too_small' };
    const gained = Math.min(room, rawGold);
    const actualRice = gained === rawGold ? sell : Math.ceil((gained * sellRate) / 100);
    chest.rice = Math.max(0, chest.rice - actualRice);
    chest.gold = Math.min(GOLD_MAX, chest.gold + gained);
    pushEvent(field, {
      type: 'village_rice_trade',
      unitId: unit.id,
      mode: 'sell',
      goldDelta: gained,
      riceDelta: -actualRice,
    });
    return { ok: true, action: 'sell_rice', goldDelta: gained, riceDelta: -actualRice, gold: chest.gold, rice: chest.rice, rate: sellRate };
  }

  if (action === 'weapon_shop' || action === 'buy_item') {
    if (village.kind !== 'weapon_shop') return { ok: false, code: 'wrong_village_kind', villageKind: village.kind };
    syncUnitToOfficer(field, unit);
    const res = buyStandardItem(g, {
      cityId: field.cityId,
      officerId: officer.id,
      itemId,
      inFieldShop: true,
      treasury: chest,
    });
    if (!res.ok) return res;
    unit.soldiers = Math.min(unit.soldiers, Math.max(0, Math.round(finiteOr(officer.soldiers, unit.soldiers))));
    if (unit.soldiers <= 0) {
      unit.gone = true;
      unit.fate = 'eliminated';
      checkBattleEndConditions(field);
    }
    syncUnitToOfficer(field, unit);
    pushEvent(field, {
      type: 'village_weapon_purchase',
      unitId: unit.id,
      itemId: res.itemId,
      slot: res.slot,
      price: res.price,
      soldiers: unit.soldiers,
    });
    return { ok: true, action: 'weapon_shop', ...res, soldiers: unit.soldiers, over: field.over };
  }

  return { ok: false, code: 'invalid_action', action };
}

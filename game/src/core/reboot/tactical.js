// 16x10 grid tactical skirmish engine for the 150-scale reboot ruleset.
// Features configurable 18-24 round cap (default 20), up to 10 squads/side (<=1,500 troops/squad),
// composite level + effLead composition, 1.25/0.80 inf-cav-arc triangle, 4 formations + 1 mid-battle
// switch (4 TP, 4-round cooldown), 0-100 morale & <20 wavering/rout, 10 tactics (6 reworked + 4
// exclusives) with unified TP/cooldowns, off-field Manhattan <=2 bond aura & support, rival +/-
// clash (+15% atk / -10% def / +/-15 morale), and embedded 150-scale duel bridge.
// Pure core module: imports only from src/core/reboot/; zero DOM, zero three, zero Node APIs, zero CJK.

import {
  NONE,
  clamp,
  createRng,
  previewCheck,
  resolveCheck,
  rollSpread,
  critChance,
} from './ruleset.js';
import {
  MAX_HP,
  effStat,
  awardBattleAction,
  applyBattleWound,
  canBeCaptured,
  computeCompositeLevel,
  computeLoyaltyCap,
  healthCombatModifiers,
} from './officer.js';
import {
  getOfficerEffects,
  getCityAuraEffects,
  lootBattleArtifacts,
  validateArtifactInvariants,
} from './items.js';
import {
  isFactionRuler,
  releaseOffice,
} from './office.js';
import {
  TACTICAL_W,
  TACTICAL_H,
  TACTICAL_TILE,
  TERRAIN,
  TERRAIN_NAMES,
  generateTacticalMap,
} from './mapgen.js';
import {
  ATTACK_MOBILITY_COST,
  BOND_RANGE,
  BOND_BONUSES,
  moraleModifiers,
  terrainModifiers,
  weatherModifiers,
  computeInitialMorale,
  getAliveUnits,
  getFieldBondSynergy,
  findFieldUnit,
} from './field.js';
import {
  createDuel,
  snapshotDuel,
  restoreDuel,
  runDuelAuto,
  settleDuel,
} from './duel.js';

export { TACTICAL_W, TACTICAL_H, TACTICAL_TILE };

export const TACTICAL_ROUNDS_MIN = 18;
export const TACTICAL_ROUNDS_MAX = 24;
export const DEFAULT_TACTICAL_ROUNDS = 20;

export const MAX_SQUADS_PER_SIDE = 10;
export const MAX_TROOPS_PER_SQUAD = 1500;

export const UNIT_KINDS = Object.freeze(['inf', 'arc', 'cav', 'gen']);
export const STANDING_ORDERS = Object.freeze(['advance', 'retreat', 'wait', 'surround']);

export const UNIT_TRIANGLE_ADV = 1.25;
export const UNIT_TRIANGLE_DISADV = 0.80;

export const FORMATION_SWITCH_TP_COST = 4;
export const FORMATION_SWITCH_COOLDOWN = 4;
export const MAX_FORMATION_SWITCHES = 1;

export const TACTICAL_RIVAL_ATK_PCT = 15;
export const TACTICAL_RIVAL_DEF_PENALTY_PCT = 10;
export const TACTICAL_RIVAL_MORALE_SWING = 15;

const DIRS4 = Object.freeze([[1, 0], [-1, 0], [0, 1], [0, -1]]);

const PASSABLE_BY_ARMY = Object.freeze({
  plain: new Set([TACTICAL_TILE.passable]),
  mountain: new Set([TACTICAL_TILE.passable, TACTICAL_TILE.mountain]),
  water: new Set([TACTICAL_TILE.passable, TACTICAL_TILE.shallow, TACTICAL_TILE.deep]),
});

const ARROW_CLEAR_TILES = new Set([
  TACTICAL_TILE.passable,
  TACTICAL_TILE.shallow,
  TACTICAL_TILE.deep,
  TACTICAL_TILE.castleWall,
]);

export const FORMATIONS = Object.freeze([
  Object.freeze({
    id: 'long_snake',
    index: 0,
    siegeOnly: false,
    counters: null,
    counterBonusPct: 0,
    cavDmgPct: 0,
    arcDmgPct: 0,
    dmgReducePct: 0,
    terrainPenaltyReduce: 0.5,
    coords: Object.freeze([[1, 5], [4, 4], [4, 6], [3, 3], [3, 7], [2, 5], [2, 3], [2, 7], [3, 5], [5, 3], [5, 7]]),
  }),
  Object.freeze({
    id: 'wild_geese',
    index: 1,
    siegeOnly: false,
    counters: 'fish_scale',
    counterBonusPct: 10,
    cavDmgPct: 0,
    arcDmgPct: 15,
    dmgReducePct: 0,
    terrainPenaltyReduce: 0,
    coords: Object.freeze([[1, 5], [4, 4], [4, 6], [2, 4], [2, 6], [3, 3], [3, 7], [4, 2], [4, 8], [5, 1], [5, 9]]),
  }),
  Object.freeze({
    id: 'wedge',
    index: 2,
    siegeOnly: false,
    counters: 'wild_geese',
    counterBonusPct: 10,
    cavDmgPct: 15,
    arcDmgPct: 0,
    dmgReducePct: 0,
    terrainPenaltyReduce: 0,
    coords: Object.freeze([[1, 5], [3, 5], [2, 4], [2, 6], [2, 2], [2, 8], [3, 3], [3, 7], [4, 4], [4, 6], [5, 5]]),
  }),
  Object.freeze({
    id: 'fish_scale',
    index: 3,
    siegeOnly: false,
    counters: 'wedge',
    counterBonusPct: 10,
    cavDmgPct: 0,
    arcDmgPct: 0,
    dmgReducePct: 12,
    terrainPenaltyReduce: 0,
    coords: Object.freeze([[1, 5], [3, 4], [3, 6], [4, 4], [4, 6], [2, 5], [2, 3], [2, 7], [3, 5], [5, 4], [5, 6]]),
  }),
  Object.freeze({
    id: 'castle_defense',
    index: 4,
    siegeOnly: true,
    counters: null,
    counterBonusPct: 0,
    cavDmgPct: 0,
    arcDmgPct: 5,
    dmgReducePct: 10,
    terrainPenaltyReduce: 0.5,
    coords: Object.freeze([[1, 5], [3, 4], [3, 6], [8, 2], [8, 8], [6, 2], [6, 8], [7, 1], [7, 9], [7, 2], [7, 8]]),
  }),
]);

export const FORMATION_BY_ID = Object.freeze(
  Object.fromEntries(FORMATIONS.map((f) => [f.id, f])),
);

export const TACTICAL_TACTICS = Object.freeze([
  Object.freeze({ id: 'bind', cost: 3, cooldown: 2, duration: 3, exclusive: false, contested: true }),
  Object.freeze({ id: 'taunt', cost: 5, cooldown: 3, duration: 0, exclusive: false, contested: true }),
  Object.freeze({ id: 'xbow', cost: 6, cooldown: 3, duration: 3, exclusive: false, contested: false }),
  Object.freeze({ id: 'morale', cost: 6, cooldown: 3, duration: 3, exclusive: false, contested: false }),
  Object.freeze({ id: 'fire', cost: 7, cooldown: 3, duration: 3, exclusive: false, contested: false }),
  Object.freeze({ id: 'blast', cost: 9, cooldown: 4, duration: 0, exclusive: false, contested: false }),
  Object.freeze({ id: 'charge', cost: 7, cooldown: 4, duration: 2, exclusive: true, contested: false }),
  Object.freeze({ id: 'volley', cost: 7, cooldown: 4, duration: 2, exclusive: true, contested: false }),
  Object.freeze({ id: 'hold_line', cost: 6, cooldown: 4, duration: 2, exclusive: true, contested: false }),
  Object.freeze({ id: 'break_formation', cost: 8, cooldown: 4, duration: 3, exclusive: true, contested: true }),
]);

export const TACTICAL_TACTIC_BY_ID = Object.freeze(
  Object.fromEntries(TACTICAL_TACTICS.map((t) => [t.id, t])),
);

// 8 level bands (Lv1-30) x 3 effective leadership tiers -> 10-squad composition.
const COMPOSITION_TABLE = Object.freeze([
  Object.freeze({ low: [7, 2, 1], mid: [6, 2, 2], high: [5, 3, 2] }), // Lv 1..4
  Object.freeze({ low: [7, 2, 1], mid: [5, 3, 2], high: [5, 2, 3] }), // Lv 5..8
  Object.freeze({ low: [6, 3, 1], mid: [5, 3, 2], high: [4, 3, 3] }), // Lv 9..12
  Object.freeze({ low: [6, 2, 2], mid: [4, 3, 3], high: [4, 3, 3] }), // Lv 13..16
  Object.freeze({ low: [5, 3, 2], mid: [4, 3, 3], high: [4, 2, 4] }), // Lv 17..20
  Object.freeze({ low: [5, 3, 2], mid: [4, 3, 3], high: [3, 4, 3] }), // Lv 21..24
  Object.freeze({ low: [5, 3, 2], mid: [4, 2, 4], high: [3, 3, 4] }), // Lv 25..28
  Object.freeze({ low: [4, 3, 3], mid: [3, 4, 3], high: [3, 3, 4] }), // Lv 29..30
]);

const BOND_PRIORITY = Object.freeze({
  sworn: 4,
  lord_vassal: 3,
  mentor: 2,
  comrade: 1,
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

function attachGame(tactical, g) {
  Object.defineProperty(tactical, '_g', {
    value: g,
    writable: true,
    enumerable: false,
    configurable: true,
  });
  return tactical;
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

function withTacticalRng(tactical, rngOverride, fn) {
  const custom = wrapRng(rngOverride);
  if (custom) return fn(custom);
  const internal = createRng(tactical.rngState >>> 0);
  const res = fn(internal);
  tactical.rngState = internal.state();
  return res;
}

function pushEvent(tactical, event) {
  const entry = { round: tactical.round, ...event };
  tactical.events.push(entry);
  return entry;
}

function findRelationBetween(relations, offA, offB) {
  const idA = typeof offA === 'object' ? offA?.id : offA;
  const keyA = typeof offA === 'object' ? offA?.key : offA;
  const idB = typeof offB === 'object' ? offB?.id : offB;
  const keyB = typeof offB === 'object' ? offB?.key : offB;
  if (!Array.isArray(relations) || idA == null || idB == null || idA === idB) return null;
  for (const rel of relations) {
    if (!rel) continue;
    const matchF = (rel.a === idA || (keyA != null && rel.aKey === keyA))
      && (rel.b === idB || (keyB != null && rel.bKey === keyB));
    const matchR = (rel.b === idA || (keyA != null && rel.bKey === keyA))
      && (rel.a === idB || (keyB != null && rel.aKey === keyB));
    if (matchF || matchR) return rel;
  }
  return null;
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

function normalizeTerrainName(terrain) {
  if (typeof terrain === 'number') return TERRAIN_NAMES[terrain] ?? 'plain';
  const key = String(terrain ?? 'plain').toLowerCase();
  return Object.hasOwn(TERRAIN, key) ? key : 'plain';
}

function queueSideXp(tactical, side, action) {
  const S = tactical?.side?.[side];
  if (!S) return;
  if (!Array.isArray(S.pendingXpActions)) S.pendingXpActions = [];
  S.pendingXpActions.push(action);
}

function inBounds(x, y) {
  return x >= 0 && y >= 0 && x < TACTICAL_W && y < TACTICAL_H;
}

// ---------- Pure Rule Helpers ----------

export function unitTypeMatchup(atkKind, defKind) {
  if (atkKind === 'inf' && defKind === 'cav') return UNIT_TRIANGLE_ADV;
  if (atkKind === 'cav' && defKind === 'inf') return UNIT_TRIANGLE_DISADV;
  if (atkKind === 'cav' && defKind === 'arc') return UNIT_TRIANGLE_ADV;
  if (atkKind === 'arc' && defKind === 'cav') return UNIT_TRIANGLE_DISADV;
  if (atkKind === 'arc' && defKind === 'inf') return UNIT_TRIANGLE_ADV;
  if (atkKind === 'inf' && defKind === 'arc') return UNIT_TRIANGLE_DISADV;
  return 1.0;
}

export function formationMatchup(atkFormationId, defFormationId) {
  const atk = FORMATION_BY_ID[atkFormationId];
  if (!atk || !atk.counters) return { counters: false, bonusPct: 0 };
  if (atk.counters === defFormationId) {
    return { counters: true, bonusPct: atk.counterBonusPct };
  }
  return { counters: false, bonusPct: 0 };
}

export function computeSquadComposition(level = 1, effLead = 70) {
  const lv = Math.round(clamp(finiteOr(level, 1), 1, 30));
  const bandIdx = Math.round(clamp(Math.floor((lv - 1) / 4), 0, COMPOSITION_TABLE.length - 1));
  const lead = finiteOr(effLead, 70);
  const tier = lead >= 110 ? 'high' : lead >= 75 ? 'mid' : 'low';
  const [inf, arc, cav] = COMPOSITION_TABLE[bandIdx][tier];
  return { inf, arc, cav };
}

export function splitSquadTroops(totalSoldiers) {
  const total = Math.min(
    MAX_SQUADS_PER_SIDE * MAX_TROOPS_PER_SQUAD,
    Math.max(0, Math.round(finiteOr(totalSoldiers, 0))),
  );
  if (total <= 0) return [];
  const k = Math.min(MAX_SQUADS_PER_SIDE, Math.max(1, Math.ceil(total / 100)));
  const q = Math.floor(total / k);
  const rem = total % k;
  const out = [];
  for (let i = 0; i < k; i++) {
    out.push(Math.min(MAX_TROOPS_PER_SQUAD, q + (i < rem ? 1 : 0)));
  }
  return out;
}

function buildSquadKinds(comp, count, castleDef) {
  if (count <= 0) return [];
  if (count === MAX_SQUADS_PER_SIDE) {
    const out = [];
    for (let i = 0; i < comp.inf; i++) out.push(castleDef ? 'arc' : 'inf');
    for (let i = 0; i < comp.arc; i++) out.push('arc');
    for (let i = 0; i < comp.cav; i++) out.push('cav');
    return out;
  }
  // Proportional allocation when a depleted unit fields < 10 squads so elite mix stays represented.
  const entries = [
    ['inf', comp.inf],
    ['arc', comp.arc],
    ['cav', comp.cav],
  ];
  const rawCounts = entries.map(([kind, wt]) => {
    const exact = (wt * count) / MAX_SQUADS_PER_SIDE;
    return { kind, n: Math.floor(exact), frac: exact - Math.floor(exact) };
  });
  let sum = rawCounts.reduce((s, r) => s + r.n, 0);
  const sorted = [...rawCounts].sort((a, b) => b.frac - a.frac);
  let idx = 0;
  while (sum < count) {
    sorted[idx % sorted.length].n += 1;
    sum += 1;
    idx += 1;
  }
  const out = [];
  for (const r of rawCounts) {
    const k = castleDef && r.kind === 'inf' ? 'arc' : r.kind;
    for (let i = 0; i < r.n; i++) out.push(k);
  }
  return out;
}

// ---------- Tactical Map Queries & Unit Accessors ----------

export function getLiveTacticalUnits(tactical, side = null) {
  if (!tactical?.units) return [];
  return tactical.units.filter((u) => !u.dead && !u.out && (side == null || u.side === side));
}

export function getTacticalUnitAt(tactical, x, y) {
  return getLiveTacticalUnits(tactical).find((u) => u.x === x && u.y === y) ?? null;
}

export function getTacticalGeneral(tactical, side) {
  return tactical?.units?.find((u) => u.side === side && u.kind === 'gen') ?? null;
}

export function getSideSquadTroops(tactical, side) {
  if (!tactical?.units) return 0;
  return tactical.units
    .filter((u) => u.side === side && u.kind !== 'gen' && !u.dead)
    .reduce((sum, u) => sum + Math.max(0, u.soldiers), 0);
}

export function getFieldedSquadTroops(tactical, side) {
  return getLiveTacticalUnits(tactical, side)
    .filter((u) => u.kind !== 'gen')
    .reduce((sum, u) => sum + Math.max(0, u.soldiers), 0);
}

export function isTacticalTilePassable(tactical, army, x, y) {
  if (!inBounds(x, y)) return false;
  const tile = tactical.map?.grid?.[y]?.[x] ?? TACTICAL_TILE.passable;
  const allowed = PASSABLE_BY_ARMY[army] ?? PASSABLE_BY_ARMY.plain;
  if (!allowed.has(tile)) return false;
  return !getTacticalUnitAt(tactical, x, y);
}

function findSpawnCell(tactical, army, preferred, fallbackList, takenKeys) {
  const [px, py] = preferred ?? [0, 0];
  const grid = tactical.map.grid;
  const allowed = PASSABLE_BY_ARMY[army] ?? PASSABLE_BY_ARMY.plain;
  const tryCell = (x, y) => {
    if (!inBounds(x, y)) return false;
    const k = `${x},${y}`;
    if (takenKeys.has(k)) return false;
    return allowed.has(grid[y][x]);
  };

  if (tryCell(px, py)) {
    takenKeys.add(`${px},${py}`);
    return [px, py];
  }
  for (const [fx, fy] of fallbackList ?? []) {
    if (tryCell(fx, fy)) {
      takenKeys.add(`${fx},${fy}`);
      return [fx, fy];
    }
  }
  for (let dist = 1; dist < TACTICAL_W + TACTICAL_H; dist++) {
    for (let y = 0; y < TACTICAL_H; y++) {
      for (let x = 0; x < TACTICAL_W; x++) {
        if (Math.abs(x - px) + Math.abs(y - py) === dist && tryCell(x, y)) {
          takenKeys.add(`${x},${y}`);
          return [x, y];
        }
      }
    }
  }
  return [px, py];
}

function buildPassGateCoords(tactical) {
  const grid = tactical.map?.grid ?? [];
  const gateRows = [];
  for (let y = 0; y < TACTICAL_H; y++) {
    if (grid[y]?.[9] === TACTICAL_TILE.passable) gateRows.push(y);
  }
  const rows = gateRows.length ? gateRows : [4, 5];
  const r0 = rows[0];
  const rLast = rows[rows.length - 1];
  const rMid = rows[Math.floor(rows.length / 2)];
  const above1 = Math.max(0, r0 - 1);
  const above2 = Math.max(0, r0 - 2);
  const above3 = Math.max(0, r0 - 3);
  const below1 = Math.min(TACTICAL_H - 1, rLast + 1);
  const below2 = Math.min(TACTICAL_H - 1, rLast + 2);
  const below3 = Math.min(TACTICAL_H - 1, rLast + 3);
  return [
    [15, rMid],
    [11, above1], [11, below1],
    [11, above2], [11, below2],
    [13, r0], [13, rLast],
    [12, above1], [12, below1],
    [11, above3], [11, below3],
  ];
}

function deploySideUnits(tactical, sideKey, g) {
  const S = tactical.side[sideKey];
  const off = findOfficer(g, S.officerId);
  const castleDef = sideKey === 'd' && tactical.isCastle;
  const form = FORMATION_BY_ID[S.formation] ?? FORMATION_BY_ID.wedge;
  const fallbackPool = sideKey === 'a' ? tactical.map.attackerSpawn : tactical.map.defenderSpawn;
  const passCoords = castleDef && tactical.isPass ? buildPassGateCoords(tactical) : null;
  const face = sideKey === 'a' ? [1, 0] : [-1, 0];
  const taken = new Set(
    tactical.units
      .filter((u) => !u.dead && !u.out)
      .map((u) => `${u.x},${u.y}`),
  );

  const placeCoord = (idx) => {
    if (passCoords) {
      const coord = passCoords[idx] ?? passCoords[0];
      return findSpawnCell(tactical, S.army, coord, fallbackPool, taken);
    }
    const [ax, y] = form.coords[idx] ?? [1, 5];
    const x = sideKey === 'a' ? ax : TACTICAL_W - 1 - ax;
    return findSpawnCell(tactical, S.army, [x, y], fallbackPool, taken);
  };

  // Place general at slot 0.
  const [gx, gy] = placeCoord(0);
  tactical.units.push({
    id: `${sideKey}_gen`,
    side: sideKey,
    kind: 'gen',
    idx: 0,
    officerId: S.officerId,
    x: gx,
    y: gy,
    hp: S.hp,
    soldiers: 0,
    maxSoldiers: 0,
    face: [...face],
    dead: false,
    out: false,
    attackedRound: 0,
  });

  const level = off?.level ?? computeCompositeLevel(off);
  const effLead = off ? effStat(g, off, 'lead') : 70;
  const comp = computeSquadComposition(level, effLead);
  const sizes = splitSquadTroops(S.startSoldiers);
  const kinds = buildSquadKinds(comp, sizes.length, castleDef);
  S.squadCount = sizes.length;
  S.composition = comp;

  for (let i = 0; i < sizes.length; i++) {
    const kind = kinds[i];
    const [ux, uy] = placeCoord(i + 1);
    tactical.units.push({
      id: `${sideKey}_sq_${i + 1}`,
      side: sideKey,
      kind,
      idx: i + 1,
      officerId: S.officerId,
      x: ux,
      y: uy,
      hp: sizes[i],
      soldiers: sizes[i],
      maxSoldiers: sizes[i],
      face: [...face],
      dead: false,
      out: false,
      attackedRound: 0,
    });
  }
}

function buildActionQueue(tactical, rng = null) {
  const queue = [];
  if (rng && typeof rng.d100 === 'function') {
    tactical.roundOrder = rng.d100() <= 50 ? ['a', 'd'] : ['d', 'a'];
  } else if (!Array.isArray(tactical.roundOrder) || tactical.roundOrder.length !== 2) {
    tactical.roundOrder = ['a', 'd'];
  }
  const sideOrder = tactical.roundOrder;
  for (const kind of UNIT_KINDS) {
    const acts = kind === 'cav' || kind === 'gen' ? 2 : 1;
    const bySide = {
      a: tactical.units.filter((u) => u.side === 'a' && u.kind === kind && !u.dead && !u.out).sort((x, y) => x.idx - y.idx),
      d: tactical.units.filter((u) => u.side === 'd' && u.kind === kind && !u.dead && !u.out).sort((x, y) => x.idx - y.idx),
    };
    const maxLen = Math.max(bySide.a.length, bySide.d.length);
    for (let i = 0; i < maxLen; i++) {
      for (const s of sideOrder) {
        const u = bySide[s][i];
        if (!u) continue;
        for (let k = 0; k < acts; k++) queue.push(u.id);
      }
    }
  }
  tactical.queue = queue;
}

function resolveOffFieldBonds(g, field, sideOfficerId, enemyOfficerId, explicitAllies) {
  if (Array.isArray(explicitAllies)) {
    const filtered = explicitAllies
      .filter((a) => (
        a
        && a.officerId !== sideOfficerId
        && a.officerId !== enemyOfficerId
        && Object.hasOwn(BOND_BONUSES, a.type)
        && (a.distance == null || (Number.isFinite(Number(a.distance)) && Number(a.distance) >= 0 && Number(a.distance) <= BOND_RANGE))
      ))
      .map((a) => ({
        officerId: a.officerId,
        officerKey: a.officerKey ?? String(a.officerId),
        type: a.type,
        bonus: BOND_BONUSES[a.type],
        distance: finiteOr(a.distance, 1),
      }));
    filtered.sort((x, y) => (BOND_PRIORITY[y.type] - BOND_PRIORITY[x.type]) || (x.distance - y.distance));
    return filtered;
  }
  if (!field) return [];
  const fUnit = findFieldUnit(field, sideOfficerId);
  if (!fUnit) return [];
  const syn = getFieldBondSynergy(field, fUnit, null);
  return (syn.allies ?? []).map((a) => ({
    officerId: a.officerId,
    officerKey: a.officerKey ?? String(a.officerId),
    type: a.type,
    bonus: a.bonus,
    distance: a.distance,
  }));
}

function buildSideState(g, officer, sideKey, {
  formation,
  isCastle,
  field,
  enemyOfficer,
  explicitAllies,
  soldiersOverride,
  hpOverride,
  moraleOverride,
  isRival,
}) {
  const mods = getOfficerEffects(g, officer).mods;
  const effInt = effStat(g, officer, 'int');
  const effLead = effStat(g, officer, 'lead');
  const startHp = Math.round(clamp(finiteOr(hpOverride ?? officer.hp, MAX_HP), 1, MAX_HP));
  const startSoldiers = Math.min(
    MAX_SQUADS_PER_SIDE * MAX_TROOPS_PER_SQUAD,
    Math.max(0, Math.round(finiteOr(soldiersOverride ?? officer.soldiers, 0))),
  );

  const bondAllies = resolveOffFieldBonds(g, field, officer.id, enemyOfficer?.id, explicitAllies);
  const bondAssistPct = Math.max(0, finiteOr(mods.bondAssistPct, 0));
  const bondAura = bondAllies.length > 0
    ? {
      moraleBonus: Math.min(12, 4 + bondAllies.length + Math.round(bondAssistPct * 0.5)),
      defBonusPct: Math.min(14, 5 + (bondAllies.length - 1) * 2 + Math.round(bondAssistPct * 0.5)),
      moraleRegen: 1,
    }
    : { moraleBonus: 0, defBonusPct: 0, moraleRegen: 0 };

  const fUnit = field ? findFieldUnit(field, officer.id) : null;
  const foeMods = enemyOfficer ? getOfficerEffects(g, enemyOfficer).mods : {};
  const baseMorale = moraleOverride != null
    ? finiteOr(moraleOverride, 70)
    : fUnit != null
      ? finiteOr(fUnit.morale, 70)
      : computeInitialMorale(g, officer);
  const initMorale = Math.round(clamp(
    baseMorale + bondAura.moraleBonus + (foeMods.enemyMoraleDelta ?? 0),
    0,
    100,
  ));

  const pickedForm = sideKey === 'd' && isCastle
    ? 'castle_defense'
    : (FORMATION_BY_ID[formation] && !FORMATION_BY_ID[formation].siegeOnly ? formation : 'wedge');

  const tpMax = Math.round(clamp(12 + Math.floor(effInt / 10), 15, 35));
  const tpStart = Math.round(clamp(6 + Math.floor(effInt / 12), 8, 22));
  const tpRegen = Math.round(clamp(2 + Math.floor((effInt + effLead * 0.5) / 55), 2, 6));

  let sideArmyAtkPct = mods.armyAtkPct ?? 0;
  if (field) {
    const fSide = sideKey === 'a' ? 'att' : 'def';
    for (const u of getAliveUnits(field, fSide)) {
      const uOff = findOfficer(g, u.officerId);
      const pct = uOff ? (getOfficerEffects(g, uOff).mods.armyAtkPct ?? 0) : 0;
      if (pct > sideArmyAtkPct) sideArmyAtkPct = pct;
    }
  }

  return {
    key: sideKey,
    officerId: officer.id,
    officerKey: officer.key ?? String(officer.id),
    army: officer.army ?? 'plain',
    startHp,
    hp: startHp,
    startSoldiers,
    squadCount: 0,
    composition: null,
    formation: pickedForm,
    formationSwitchesUsed: 0,
    formationSwitchCooldown: 0,
    reorganizing: 0,
    morale: initMorale,
    tp: tpStart,
    tpMax,
    tpRegen,
    sideArmyAtkPct,
    cooldowns: {},
    fx: {},
    orders: { inf: 'advance', arc: 'advance', cav: 'advance', gen: 'advance' },
    bondAllies,
    bondAura,
    bondSupportUsed: false,
    isRival,
    panicCount: 0,
    brokeOff: false,
    sparedByNoWarDeath: false,
    fate: null,
    pursuit: null,
    pendingXpActions: [],
  };
}

// ---------- Lifecycle: Create, Snapshot, Restore ----------

export function createTacticalBattle(g, {
  attackerId,
  defenderId,
  terrain = 'plain',
  isCastle = false,
  isPass = false,
  cityDefense = 0,
  weather = 'clear',
  windDir = 'E',
  maxRounds = DEFAULT_TACTICAL_ROUNDS,
  formationA = 'wedge',
  formationD = 'fish_scale',
  soldiersA = null,
  soldiersD = null,
  hpA = null,
  hpD = null,
  moraleA = null,
  moraleD = null,
  field = null,
  offFieldAlliesA = null,
  offFieldAlliesD = null,
  humanSide = null,
  seed = null,
  rng = null,
  noWarDeath = null,
} = {}) {
  const offA = findOfficer(g, attackerId);
  const offD = findOfficer(g, defenderId);
  if (!offA) throw new Error(`createTacticalBattle: missing attacker ${attackerId}`);
  if (!offD) throw new Error(`createTacticalBattle: missing defender ${defenderId}`);
  if (offA.id === offD.id) throw new Error('createTacticalBattle: attacker and defender must differ');

  const terrainName = normalizeTerrainName(terrain);
  const castleMode = Boolean(isCastle || terrainName === 'castle');
  const passMode = Boolean(isPass || field?.isPass);
  const roundsCap = Math.round(clamp(finiteOr(maxRounds, DEFAULT_TACTICAL_ROUNDS), TACTICAL_ROUNDS_MIN, TACTICAL_ROUNDS_MAX));

  const initSeed = seed != null
    ? (Math.floor(finiteOr(seed, 1)) >>> 0) || 1
    : (((finiteOr(field?.rngState, finiteOr(g?.rngState, finiteOr(g?.seed, 189))) ^ (offA.id * 2654435761) ^ (offD.id * 2246822519)) >>> 0) || 189);
  const activeRng = wrapRng(rng) ?? createRng(initSeed);

  const map = generateTacticalMap(terrainName, {
    isCastle: castleMode,
    isPass: passMode,
    seed: initSeed,
  });

  const relBetween = findRelationBetween(g?.relations ?? [], offA, offD);
  const isRival = Boolean(relBetween && relBetween.type === 'rival');

  const citySiegeDefPct = (castleMode && field?.cityId != null)
    ? (getCityAuraEffects(g, field.cityId).siegeDefPct ?? 0)
    : 0;

  const tactical = {
    version: 1,
    terrain: terrainName,
    terrainId: TERRAIN[terrainName] ?? TERRAIN.plain,
    isCastle: castleMode,
    isPass: passMode,
    cityDefense: Math.round(clamp(finiteOr(cityDefense ?? field?.cityDefense, 0), 0, 999)),
    citySiegeDefPct,
    weather: weather ?? field?.weather ?? 'clear',
    windDir: windDir ?? field?.windDir ?? 'E',
    humanSide: humanSide === 'a' || humanSide === 'd' ? humanSide : null,
    noWarDeath: noWarDeath != null
      ? Boolean(noWarDeath)
      : Boolean(field ? (g?.options?.noBattleDeath ?? g?.options?.noWarDeath) : (g?.options?.noWarDeath ?? g?.options?.noBattleDeath)),
    round: 1,
    maxRounds: roundsCap,
    stepCount: 0,
    duelCount: 0,
    isRival,
    roundOrder: ['a', 'd'],
    map,
    side: {
      a: buildSideState(g, offA, 'a', {
        formation: formationA,
        isCastle: castleMode,
        field,
        enemyOfficer: offD,
        explicitAllies: offFieldAlliesA,
        soldiersOverride: soldiersA,
        hpOverride: hpA,
        moraleOverride: moraleA,
        isRival,
      }),
      d: buildSideState(g, offD, 'd', {
        formation: formationD,
        isCastle: castleMode,
        field,
        enemyOfficer: offA,
        explicitAllies: offFieldAlliesD,
        soldiersOverride: soldiersD,
        hpOverride: hpD,
        moraleOverride: moraleD,
        isRival,
      }),
    },
    units: [],
    queue: [],
    duel: null,
    over: null,
    settled: false,
    rngState: initSeed,
    events: [],
  };

  attachGame(tactical, g);
  deploySideUnits(tactical, 'a', g);
  deploySideUnits(tactical, 'd', g);
  buildActionQueue(tactical, activeRng);
  tactical.rngState = typeof activeRng.state === 'function' ? activeRng.state() : initSeed;

  pushEvent(tactical, {
    type: 'tactical_started',
    attackerId: offA.id,
    defenderId: offD.id,
    terrain: terrainName,
    isCastle: castleMode,
    isPass: passMode,
    maxRounds: roundsCap,
    soldiersA: tactical.side.a.startSoldiers,
    soldiersD: tactical.side.d.startSoldiers,
    isRival,
  });

  return tactical;
}

export function snapshotTactical(tactical) {
  if (!tactical || typeof tactical !== 'object') throw new TypeError('snapshotTactical requires a tactical state');
  return JSON.parse(JSON.stringify({
    version: tactical.version ?? 1,
    terrain: tactical.terrain,
    terrainId: tactical.terrainId,
    isCastle: Boolean(tactical.isCastle),
    isPass: Boolean(tactical.isPass),
    cityDefense: tactical.cityDefense ?? 0,
    citySiegeDefPct: tactical.citySiegeDefPct ?? 0,
    weather: tactical.weather,
    windDir: tactical.windDir,
    humanSide: tactical.humanSide ?? null,
    noWarDeath: Boolean(tactical.noWarDeath),
    round: tactical.round,
    maxRounds: tactical.maxRounds,
    stepCount: tactical.stepCount ?? 0,
    duelCount: tactical.duelCount ?? 0,
    isRival: Boolean(tactical.isRival),
    roundOrder: tactical.roundOrder ?? ['a', 'd'],
    map: tactical.map,
    side: tactical.side,
    units: tactical.units,
    queue: tactical.queue,
    duel: tactical.duel ? snapshotDuel(tactical.duel) : null,
    over: tactical.over,
    settled: Boolean(tactical.settled),
    rngState: tactical.rngState >>> 0,
    events: tactical.events ?? [],
  }));
}

export function restoreTactical(snap, g) {
  if (!snap || typeof snap !== 'object') throw new TypeError('restoreTactical requires a snapshot object');
  const cloned = JSON.parse(JSON.stringify(snap));
  cloned.settled = Boolean(cloned.settled);
  if (cloned.duel) cloned.duel = restoreDuel(cloned.duel, g);
  return attachGame(cloned, g);
}

// ---------- Formation, Orders, Tactics & Off-Field Bond Controls ----------

export function setInitialFormation(tactical, side, formationId) {
  if (!tactical || tactical.over) return { ok: false, code: 'battle_over' };
  if (side !== 'a' && side !== 'd') return { ok: false, code: 'invalid_side' };
  const S = tactical.side[side];
  if (
    tactical.round > 1
    || tactical.stepCount > 0
    || tactical.duel
    || tactical.settled
    || S.formationSwitchesUsed > 0
    || Object.keys(S.cooldowns ?? {}).length > 0
    || Object.keys(S.fx ?? {}).length > 0
  ) {
    return { ok: false, code: 'battle_already_started' };
  }

  if (side === 'd' && tactical.isCastle) return { ok: false, code: 'castle_formation_locked' };
  const form = FORMATION_BY_ID[formationId];
  if (!form || form.siegeOnly) return { ok: false, code: 'invalid_formation' };

  S.formation = formationId;
  // Re-deploy this side's live units cleanly into the chosen pre-battle formation.
  tactical.units = tactical.units.filter((u) => u.side !== side);
  deploySideUnits(tactical, side, tactical._g);
  buildActionQueue(tactical, null);

  pushEvent(tactical, { type: 'formation_selected', side, formation: formationId });
  return { ok: true, side, formation: formationId };
}

export function switchFormation(tactical, side, newFormationId) {
  if (!tactical || tactical.over) return { ok: false, code: 'battle_over' };
  if (side !== 'a' && side !== 'd') return { ok: false, code: 'invalid_side' };

  const S = tactical.side[side];
  if (S.formation === 'castle_defense') return { ok: false, code: 'castle_formation_locked' };
  const form = FORMATION_BY_ID[newFormationId];
  if (!form || form.siegeOnly) return { ok: false, code: 'invalid_formation' };
  if (S.formation === newFormationId) return { ok: false, code: 'same_formation' };
  if (S.formationSwitchesUsed >= MAX_FORMATION_SWITCHES) {
    return { ok: false, code: 'switch_limit_reached', used: S.formationSwitchesUsed, max: MAX_FORMATION_SWITCHES };
  }
  if (S.formationSwitchCooldown > 0) {
    return { ok: false, code: 'on_cooldown', cooldownLeft: S.formationSwitchCooldown };
  }
  if (S.tp < FORMATION_SWITCH_TP_COST) {
    return { ok: false, code: 'insufficient_tp', required: FORMATION_SWITCH_TP_COST, available: S.tp };
  }

  const prev = S.formation;
  S.tp -= FORMATION_SWITCH_TP_COST;
  S.formation = newFormationId;
  S.formationSwitchesUsed += 1;
  S.formationSwitchCooldown = FORMATION_SWITCH_COOLDOWN;
  S.reorganizing = 1;

  pushEvent(tactical, {
    type: 'formation_switched',
    side,
    from: prev,
    to: newFormationId,
    tpCost: FORMATION_SWITCH_TP_COST,
    tpLeft: S.tp,
    cooldown: S.formationSwitchCooldown,
  });

  return {
    ok: true,
    side,
    from: prev,
    to: newFormationId,
    tpLeft: S.tp,
    cooldown: S.formationSwitchCooldown,
    reorganizing: true,
  };
}

export function setStandingOrder(tactical, side, unitKindOrAll, order) {
  if (!tactical || tactical.over) return { ok: false, code: 'battle_over' };
  if (side !== 'a' && side !== 'd') return { ok: false, code: 'invalid_side' };
  if (!STANDING_ORDERS.includes(order)) return { ok: false, code: 'invalid_order' };

  const S = tactical.side[side];
  if (unitKindOrAll === 'all') {
    for (const k of UNIT_KINDS) S.orders[k] = order;
  } else if (UNIT_KINDS.includes(unitKindOrAll)) {
    S.orders[unitKindOrAll] = order;
  } else {
    return { ok: false, code: 'invalid_unit_kind' };
  }
  return { ok: true, side, orders: { ...S.orders } };
}

function isTacticUnlocked(tactical, side, tacticId) {
  const g = tactical._g ?? null;
  const S = tactical.side[side];
  const def = TACTICAL_TACTIC_BY_ID[tacticId];
  if (!def) return false;
  if (!def.exclusive) return true;

  const off = findOfficer(g, S.officerId);
  const mods = off ? getOfficerEffects(g, off).mods : {};
  const effLead = off ? effStat(g, off, 'lead') : 70;
  const effWar = off ? effStat(g, off, 'war') : 70;
  const live = getLiveTacticalUnits(tactical, side);
  const cavCount = live.filter((u) => u.kind === 'cav').length;
  const arcCount = live.filter((u) => u.kind === 'arc').length;
  const infCount = live.filter((u) => u.kind === 'inf').length;

  if (tacticId === 'charge') return cavCount >= 2 || (mods.cavalryDmgPct ?? 0) > 0 || effLead >= 100;
  if (tacticId === 'volley') return arcCount >= 2 || (mods.archerDmgPct ?? 0) > 0 || effWar >= 100;
  if (tacticId === 'hold_line') return infCount >= 3 || (mods.dmgReducePct ?? 0) >= 8 || effLead >= 105;
  if (tacticId === 'break_formation') {
    return (mods.breakFormationPct ?? 0) > 0 || effLead >= 115 || effWar >= 115;
  }
  return false;
}

export function listAvailableTactics(tactical, side) {
  if (!tactical || (side !== 'a' && side !== 'd')) return [];
  const S = tactical.side[side];
  return TACTICAL_TACTICS
    .filter((t) => isTacticUnlocked(tactical, side, t.id))
    .map((t) => ({
      ...t,
      cooldownLeft: S.cooldowns?.[t.id] ?? 0,
      affordable: S.tp >= t.cost,
      active: (S.fx?.[t.id] ?? 0) > 0,
    }));
}

export function previewTactic(tactical, side, tacticId) {
  if (!tactical) return { ok: false, code: 'missing_tactical' };
  if (tactical.over) return { ok: false, code: 'battle_over' };
  if (side !== 'a' && side !== 'd') return { ok: false, code: 'invalid_side' };

  const def = TACTICAL_TACTIC_BY_ID[tacticId];
  if (!def) return { ok: false, code: 'unknown_tactic' };
  if (!isTacticUnlocked(tactical, side, tacticId)) return { ok: false, code: 'tactic_locked' };

  const S = tactical.side[side];
  const foeSide = side === 'a' ? 'd' : 'a';
  const F = tactical.side[foeSide];
  if (S.reorganizing > 0) return { ok: false, code: 'reorganizing' };

  const cdLeft = S.cooldowns?.[tacticId] ?? 0;
  if (cdLeft > 0) return { ok: false, code: 'on_cooldown', cooldownLeft: cdLeft };
  if (S.tp < def.cost) return { ok: false, code: 'insufficient_tp', required: def.cost, available: S.tp };

  if (tacticId === 'taunt' && side === 'a' && tactical.isCastle) {
    return { ok: false, code: 'taunt_blocked_in_siege' };
  }
  if (tacticId === 'taunt' && tactical.duel) {
    return { ok: false, code: 'duel_already_active' };
  }

  const g = tactical._g ?? null;
  const off = findOfficer(g, S.officerId);
  const foeOff = findOfficer(g, F.officerId);
  const mods = off ? getOfficerEffects(g, off).mods : {};
  const foeMods = foeOff ? getOfficerEffects(g, foeOff).mods : {};
  const effCooldown = Math.max(1, def.cooldown + Math.round(mods.cooldownDelta ?? 0));

  if (!def.contested) {
    return {
      ok: true,
      code: null,
      tacticId,
      cost: def.cost,
      effCooldown,
      p: 100,
      guaranteed: true,
      checkParams: null,
    };
  }

  const intA = off ? effStat(g, off, 'int') : 75;
  const leadA = off ? effStat(g, off, 'lead') : 75;
  const warA = off ? effStat(g, off, 'war') : 75;
  const chaA = off ? effStat(g, off, 'cha') : 75;
  const luckA = off ? effStat(g, off, 'luck') : 90;

  const intD = foeOff ? effStat(g, foeOff, 'int') : 75;
  const leadD = foeOff ? effStat(g, foeOff, 'lead') : 75;
  const luckD = foeOff ? effStat(g, foeOff, 'luck') : 90;

  const moraleMod = moraleModifiers(S.morale, { effLead: leadA, moraleSteady: mods.moraleSteady });
  const stratMod = (mods.stratHitBonus ?? 0) - (foeMods.stratResist ?? 0) + moraleMod.hitMod;

  let checkParams;
  if (tacticId === 'bind') {
    checkParams = {
      atkMain: intA,
      atkSub: leadA,
      defMain: intD,
      defSub: leadD,
      base: 5,
      mod: stratMod,
      scale: 2,
      atkLuck: luckA,
      defLuck: luckD,
    };
  } else if (tacticId === 'taunt') {
    checkParams = {
      atkMain: chaA,
      atkSub: intA,
      defMain: intD,
      defSub: leadD,
      base: -5,
      mod: stratMod,
      scale: 2,
      atkLuck: luckA,
      defLuck: luckD,
    };
  } else {
    // break_formation
    checkParams = {
      atkMain: leadA,
      atkSub: warA,
      defMain: leadD,
      defSub: intD,
      base: 10,
      mod: stratMod + (mods.breakFormationPct ?? 0),
      scale: 2,
      atkLuck: luckA,
      defLuck: luckD,
    };
  }

  const chk = previewCheck(checkParams);
  return {
    ok: true,
    code: null,
    tacticId,
    cost: def.cost,
    effCooldown,
    ...chk,
    guaranteed: false,
    checkParams,
  };
}

function blastTargetCell(tactical, side) {
  const gu = getTacticalGeneral(tactical, side);
  if (!gu) return null;
  const [fx, fy] = gu.face ?? (side === 'a' ? [1, 0] : [-1, 0]);
  const cx = gu.x + fx * 2;
  const cy = gu.y + fy * 2;
  return inBounds(cx, cy) ? [cx, cy] : null;
}

function adjustSideMorale(tactical, side, delta) {
  const S = tactical.side[side];
  const prev = S.morale;
  S.morale = Math.round(clamp(prev + Math.round(finiteOr(delta, 0)), 0, 100));
  return S.morale - prev;
}

function checkTacticalVictory(tactical) {
  if (tactical.over) return tactical.over;
  for (const s of ['a', 'd']) {
    const other = s === 'a' ? 'd' : 'a';
    const gu = getTacticalGeneral(tactical, s);
    if (!gu || gu.dead || gu.out) {
      const fate = tactical.side[s].fate;
      const reason = fate === 'captured' ? 'capture' : fate === 'retreat' ? 'retreat' : (fate || 'general_fell');
      tactical.over = {
        winner: other,
        loser: s,
        reason,
      };
      pushEvent(tactical, { type: 'tactical_ended', ...tactical.over });
      return tactical.over;
    }
  }
  return null;
}

export function useTactic(tactical, side, tacticId, { rng = null } = {}) {
  const prev = previewTactic(tactical, side, tacticId);
  if (!prev.ok) return { ok: false, code: prev.code, preview: prev };

  const g = tactical._g ?? null;
  const S = tactical.side[side];
  const foeSide = side === 'a' ? 'd' : 'a';
  const F = tactical.side[foeSide];
  const def = TACTICAL_TACTIC_BY_ID[tacticId];
  const off = findOfficer(g, S.officerId);
  const foeOff = findOfficer(g, F.officerId);

  return withTacticalRng(tactical, rng, (activeRng) => {
    S.tp -= def.cost;
    S.cooldowns[tacticId] = prev.effCooldown;

    let hit = true;
    let check = null;
    if (def.contested) {
      check = resolveCheck(prev.checkParams, activeRng);
      hit = check.success;
    }

    const ev = {
      type: 'tactic',
      side,
      tacticId,
      hit,
      cost: def.cost,
      tpLeft: S.tp,
      cooldown: prev.effCooldown,
      p: prev.p,
      roll: check?.roll ?? null,
    };

    if (!hit) {
      if (def.contested) queueSideXp(tactical, foeSide, 'strategy_counter');
      pushEvent(tactical, ev);
      return { ok: true, hit: false, tacticId, check, tpLeft: S.tp, event: ev };
    }

    if (tacticId === 'bind') {
      F.fx.bind = def.duration;
    } else if (tacticId === 'xbow') {
      S.fx.xbow = def.duration;
    } else if (tacticId === 'fire') {
      S.fx.fire = def.duration;
    } else if (tacticId === 'morale') {
      S.fx.morale = def.duration;
      ev.moraleDelta = adjustSideMorale(tactical, side, 15);
    } else if (tacticId === 'charge') {
      S.fx.charge = def.duration;
    } else if (tacticId === 'volley') {
      S.fx.volley = def.duration;
    } else if (tacticId === 'hold_line') {
      S.fx.hold_line = def.duration;
    } else if (tacticId === 'break_formation') {
      F.fx.broken = def.duration;
      ev.enemyMoraleDelta = adjustSideMorale(tactical, foeSide, -10);
    } else if (tacticId === 'taunt') {
      const duel = startEmbeddedDuel(tactical, side, { rng: activeRng });
      ev.duel = true;
      pushEvent(tactical, ev);
      return { ok: true, hit: true, tacticId, check, tpLeft: S.tp, duel, event: ev };
    } else if (tacticId === 'blast') {
      const center = blastTargetCell(tactical, side);
      ev.center = center;
      ev.hits = [];
      if (center) {
        const [cx, cy] = center;
        const aGen = getTacticalGeneral(tactical, side);
        const effInt = off ? effStat(g, off, 'int') : 80;
        const mods = off ? getOfficerEffects(g, off).mods : {};
        const wMod = weatherModifiers(tactical.weather, tactical.windDir, {
          element: 'fire',
          castDx: aGen ? (cx - aGen.x) : 0,
          castDy: aGen ? (cy - aGen.y) : 0,
        });
        const elemPct = (mods.elementDmgByScope?.all ?? 0)
          + (mods.elementDmgByScope?.arcane_fire_water ?? 0)
          + (mods.elementDmgByScope?.wind_fire_water ?? 0);
        const blastMult = wMod.dmgMult * (1 + elemPct / 100);
        const foeMods = foeOff ? getOfficerEffects(g, foeOff).mods : {};
        const targetFireMult = 1 + (foeMods.fireDmgTakenPct ?? 0) / 100;

        for (const e of getLiveTacticalUnits(tactical, foeSide)) {
          if (Math.abs(e.x - cx) > 1 || Math.abs(e.y - cy) > 1) continue;
          if (e.kind === 'gen') {
            const rawHp = Math.max(4, Math.round((8 + effInt * 0.06) * blastMult * targetFireMult));
            const dealt = Math.min(e.hp, rawHp);
            e.hp = Math.max(0, e.hp - dealt);
            F.hp = e.hp;
            ev.hits.push({ unitId: e.id, kind: 'gen', dmg: dealt });
            if (e.hp <= 0) {
              e.dead = true;
              if (tactical.noWarDeath) {
                e.hp = 30;
                F.hp = 30;
                F.fate = 'captured';
                F.sparedByNoWarDeath = true;
              } else {
                F.fate = 'dead';
                queueSideXp(tactical, side, 'kill_general');
              }
            }
          } else {
            const rawBase = e.maxSoldiers * (0.20 + effInt / 700) + Math.min(e.maxSoldiers * 0.14, effInt * 0.6);
            const rawSquad = Math.min(
              Math.max(1, Math.round(e.maxSoldiers * 0.55)),
              Math.max(20, Math.round(rawBase * blastMult * targetFireMult * (e.kind === 'cav' ? 0.75 : 1))),
            );
            const dealt = Math.min(e.soldiers, rawSquad);
            e.soldiers = Math.max(0, e.soldiers - dealt);
            e.hp = e.soldiers;
            ev.hits.push({ unitId: e.id, kind: e.kind, dmg: dealt });
            if (e.soldiers <= 0) e.dead = true;
          }
        }
        if (ev.hits.length > 0) {
          adjustSideMorale(tactical, foeSide, -10);
          adjustSideMorale(tactical, side, 6);
        }
      }
      queueSideXp(tactical, side, 'strategy_cast');
      checkTacticalVictory(tactical);
    }

    pushEvent(tactical, ev);
    return { ok: true, hit: true, tacticId, check, tpLeft: S.tp, event: ev, over: tactical.over };
  });
}

export function triggerBondSupport(tactical, side) {
  if (!tactical || tactical.over) return { ok: false, code: 'battle_over' };
  if (side !== 'a' && side !== 'd') return { ok: false, code: 'invalid_side' };
  const S = tactical.side[side];
  if (!S.bondAllies || S.bondAllies.length === 0) {
    return { ok: false, code: 'no_bonded_ally' };
  }
  if (S.bondSupportUsed) {
    return { ok: false, code: 'bond_support_already_used' };
  }

  S.bondSupportUsed = true;
  S.fx.bond_support = 2;
  const primary = S.bondAllies[0];
  const moraleGain = primary.type === 'sworn' ? 12 : 10;
  const moraleDelta = adjustSideMorale(tactical, side, moraleGain);
  const prevTp = S.tp;
  S.tp = Math.min(S.tpMax, S.tp + 3);
  const tpGain = S.tp - prevTp;

  const ev = pushEvent(tactical, {
    type: 'bond_support',
    side,
    ally: primary,
    relationType: primary.type,
    moraleDelta,
    tpGain,
    duration: 2,
  });

  return {
    ok: true,
    side,
    ally: primary,
    moraleDelta,
    tpGain,
    duration: 2,
    event: ev,
  };
}

// ---------- Combat Math & 150-Scale Scaling ----------

export function computeSquadAttackDamage(tactical, atkUnit, defUnit, {
  ranged = false,
  fire = false,
  rng = null,
} = {}) {
  const g = tactical._g ?? null;
  const S = tactical.side[atkUnit.side];
  const F = tactical.side[defUnit.side];
  const atkOff = findOfficer(g, S.officerId);
  const defOff = findOfficer(g, F.officerId);

  const atkLead = atkOff ? effStat(g, atkOff, 'lead') : 75;
  const atkWar = atkOff ? effStat(g, atkOff, 'war') : 75;
  const atkLuck = atkOff ? effStat(g, atkOff, 'luck') : 90;
  const defLead = defOff ? effStat(g, defOff, 'lead') : 75;
  const defWar = defOff ? effStat(g, defOff, 'war') : 75;
  const defLuck = defOff ? effStat(g, defOff, 'luck') : 90;

  const atkMods = atkOff ? getOfficerEffects(g, atkOff).mods : {};
  const defMods = defOff ? getOfficerEffects(g, defOff).mods : {};

  // Officer attack/defense ratings (attack blends lead+war; defense relies heavily on leadership),
  // command-span efficiency (every officer commands up to 5,000 cleanly; above 5,000 requires high leadership
  // so 140-lead handles 14k-15k while low-lead 10k mobs lose cohesion), and 3-unit triangle (1.25 / 0.80).
  const atkRating = atkLead * 0.50 + atkWar * 0.50;
  const defRating = defLead * 0.80 + defWar * 0.20;
  const statMult = clamp((atkRating + 2000) / (defRating + 2000), 0.72, 1.38);
  const atkOptTroops = Math.max(5000, (atkLead - 45) * 150);
  const defOptTroops = Math.max(5000, (defLead - 45) * 150);
  const atkOverRatio = Math.max(0, ((S.startSoldiers ?? 0) - atkOptTroops) / atkOptTroops);
  const defOverRatio = Math.max(0, ((F.startSoldiers ?? 0) - defOptTroops) / defOptTroops);
  const spanAtkMult = 1 - Math.min(0.35, atkOverRatio * 0.39);
  const spanDefMult = 1 + Math.min(0.40, defOverRatio * 0.44);
  const triMult = unitTypeMatchup(atkUnit.kind, defUnit.kind);

  // Formation bonuses & counter ring (negated if fx.broken > 0)
  const atkForm = (S.fx.broken ?? 0) > 0 ? null : FORMATION_BY_ID[S.formation];
  const defForm = (F.fx.broken ?? 0) > 0 ? null : FORMATION_BY_ID[F.formation];
  let formAtkPct = 0;
  if (atkForm) {
    if (atkUnit.kind === 'cav') formAtkPct += atkForm.cavDmgPct ?? 0;
    if (atkUnit.kind === 'arc') formAtkPct += atkForm.arcDmgPct ?? 0;
    if (defForm) {
      const fm = formationMatchup(atkForm.id, defForm.id);
      formAtkPct += fm.bonusPct;
    }
  }
  let formDefPct = defForm ? (defForm.dmgReducePct ?? 0) : 0;
  if (S.reorganizing > 0) formAtkPct -= 8;
  if (F.reorganizing > 0) formDefPct = Math.max(0, formDefPct - 10);

  // Morale & health (attacker uses continuous morale curve; defender morale adds defense toughness)
  const mMod = moraleModifiers(S.morale, { effLead: atkLead, moraleSteady: atkMods.moraleSteady });
  const defMMod = moraleModifiers(F.morale, { effLead: defLead, moraleSteady: defMods.moraleSteady });
  const hMod = healthCombatModifiers(atkOff);

  // Terrain & weather (with long_snake terrain penalty reduction)
  const mapTileTerrain = (tile) => {
    if (tile === TACTICAL_TILE.mountain) return TERRAIN.mountain;
    if (tile === TACTICAL_TILE.shallow || tile === TACTICAL_TILE.deep) return TERRAIN.river;
    if (tile === TACTICAL_TILE.passable && tactical.terrainId === TERRAIN.river) return TERRAIN.plain;
    return tactical.terrainId;
  };
  const atkTile = tactical.map?.grid?.[atkUnit.y]?.[atkUnit.x] ?? TACTICAL_TILE.passable;
  const defTile = tactical.map?.grid?.[defUnit.y]?.[defUnit.x] ?? TACTICAL_TILE.passable;
  const atkTerrMod = terrainModifiers(mapTileTerrain(atkTile), {
    army: atkOff?.army ?? 'plain',
    isDefender: atkUnit.side === 'd',
    cityDefense: tactical.cityDefense,
    isPass: tactical.isPass,
  });
  const terrMod = terrainModifiers(mapTileTerrain(defTile), {
    army: defOff?.army ?? 'plain',
    isDefender: defUnit.side === 'd',
    cityDefense: tactical.cityDefense,
    isPass: tactical.isPass,
  });

  let terrAtkPct = atkTerrMod.dmgPct ?? 0;
  if (terrAtkPct < 0 && atkForm?.terrainPenaltyReduce) {
    terrAtkPct = Math.round(terrAtkPct * (1 - atkForm.terrainPenaltyReduce));
  }
  if (atkUnit.kind === 'cav') {
    const rawCavTerr = atkTerrMod.cavDmgPct ?? 0;
    terrAtkPct += rawCavTerr < 0 && atkForm?.terrainPenaltyReduce
      ? Math.round(rawCavTerr * (1 - atkForm.terrainPenaltyReduce))
      : rawCavTerr;
  }
  let terrDefPct = terrMod.defPct ?? 0;
  if (terrDefPct < 0 && defForm?.terrainPenaltyReduce) {
    terrDefPct = Math.round(terrDefPct * (1 - defForm.terrainPenaltyReduce));
  }

  let fireWeatherMult = 1.0;
  if (fire) {
    const wMod = weatherModifiers(tactical.weather, tactical.windDir, {
      element: 'fire',
      castDx: defUnit.x - atkUnit.x,
      castDy: defUnit.y - atkUnit.y,
    });
    const fireElemPct = (atkMods.elementDmgByScope?.all ?? 0)
      + (atkMods.elementDmgByScope?.wind_fire_water ?? 0)
      + (atkMods.elementDmgByScope?.arcane_fire_water ?? 0)
      + (atkMods.elementDmgByScope?.fire ?? 0);
    fireWeatherMult = wMod.dmgMult * (1 + (defMods.fireDmgTakenPct ?? 0) / 100) * (1 + fireElemPct / 100);
  }

  // Tactics buffs, item buffs, off-field bonds & rival clash
  let tacticAtkPct = 0;
  if ((S.fx.morale ?? 0) > 0) tacticAtkPct += 12;
  if ((S.fx.charge ?? 0) > 0 && atkUnit.kind === 'cav') {
    tacticAtkPct += defUnit.kind === 'arc' ? 35 : 25;
  }
  if ((S.fx.volley ?? 0) > 0 && atkUnit.kind === 'arc' && ranged) tacticAtkPct += 25;
  if (fire) tacticAtkPct += 18;
  if ((S.fx.bond_support ?? 0) > 0) tacticAtkPct += 15 + (atkMods.bondAssistPct ?? 0);
  if (tactical.isRival) tacticAtkPct += TACTICAL_RIVAL_ATK_PCT;

  let itemAtkPct = Math.max(atkMods.armyAtkPct ?? 0, S.sideArmyAtkPct ?? 0);
  if (atkUnit.kind === 'cav') itemAtkPct += atkMods.cavalryDmgPct ?? 0;
  if (atkUnit.kind === 'arc') itemAtkPct += atkMods.archerDmgPct ?? 0;
  if (!ranged && (atkMods.shockPct ?? 0) > 0) itemAtkPct += atkMods.shockPct;

  const effectiveSiegeDefPct = defUnit.side === 'd' && tactical.isCastle
    ? Math.max(defMods.siegeDefPct ?? 0, tactical.citySiegeDefPct ?? 0)
    : 0;

  let defMitPct = Math.min(45,
    formDefPct
    + ((F.fx.hold_line ?? 0) > 0 ? 22 : 0)
    + ((F.fx.bond_support ?? 0) > 0 ? 10 : 0)
    + (F.bondAura?.defBonusPct ?? 0)
    + (defMods.dmgReducePct ?? 0)
    + (defMods.physDmgReducePct ?? 0)
    + effectiveSiegeDefPct);

  if (defUnit.kind !== 'gen') {
    if (defUnit.side === 'd' && tactical.isCastle) {
      const castleFortPct = 4
        + Math.round((clamp(finiteOr(tactical.cityDefense, 0), 0, 999) / 999) * 34)
        + (tactical.isPass ? 8 : 0);
      defMitPct += castleFortPct;
    } else {
      defMitPct += Math.round(clamp(terrDefPct * 0.5, -15, 25));
    }
  }
  const pierce = clamp(atkMods.ignoreArmorPct ?? 0, 0, 80) / 100;
  const mitigatedDef = defMitPct > 0 ? defMitPct * (1 - pierce) : defMitPct;
  const effectiveMit = mitigatedDef - (tactical.isRival ? TACTICAL_RIVAL_DEF_PENALTY_PCT : 0);
  const defHMod = healthCombatModifiers(defOff);
  const passivePen = defUnit.side === 'd' ? (defHMod.passiveSiegePenalty ?? 0) : 0;
  const effDefFloor = defUnit.side === 'd' && tactical.isCastle ? 0.34 : 0.45;
  const effDefMult = clamp((1 - effectiveMit / 100) * (1 + passivePen) * (defMMod.defMult ?? 1.0) * spanDefMult, effDefFloor, 1.75);

  const atkTotalMult = statMult
    * spanAtkMult
    * triMult
    * (mMod.smoothDmgMult ?? mMod.dmgMult)
    * hMod.dmgMult
    * fireWeatherMult
    * (1 + (formAtkPct + terrAtkPct + tacticAtkPct + itemAtkPct) / 100);

  let baseExpected;
  if (defUnit.kind === 'gen') {
    // General unit takes 0..100 HP damage scaled cleanly by squad size so 100-man & 1,500-man squads differ naturally.
    const fullness = atkUnit.kind === 'gen'
      ? (atkUnit.hp / MAX_HP)
      : (atkUnit.soldiers / Math.max(100, atkUnit.maxSoldiers));
    const sizeScale = atkUnit.kind === 'gen'
      ? 1.0
      : clamp(Math.sqrt(Math.max(1, atkUnit.soldiers) / 500), 0.45, 1.35);
    const genBase = atkUnit.kind === 'gen' ? 14 : (5.5 + 5.5 * fullness) * sizeScale;
    baseExpected = genBase * (ranged ? 0.85 : 1.0) * atkTotalMult * effDefMult;
  } else {
    // Squad target: tile frontage scales up to 500/squad then saturates into depth/reserves;
    // denser target squares (>500/squad) also expose more soldiers per incoming strike.
    const avgSideSquad = Math.max(150, Math.round(S.startSoldiers / Math.max(1, S.squadCount || 1)));
    const rawStrength = atkUnit.kind === 'gen'
      ? avgSideSquad * (0.45 + 0.55 * (atkUnit.hp / MAX_HP))
      : (0.30 * atkUnit.maxSoldiers + 0.70 * atkUnit.soldiers);
    const clampedRaw = Math.max(1, rawStrength);
    const effStrength = clampedRaw <= 500
      ? 500 * Math.pow(clampedRaw / 500, 0.78)
      : 500 * Math.pow(clampedRaw / 500, 0.27);
    const defDensity = clamp(Math.pow(Math.max(50, defUnit.maxSoldiers || defUnit.soldiers) / 500, 0.22), 0.65, 1.28);
    const rangedScale = atkUnit.kind === 'arc' ? (ranged ? 0.90 : 0.75) : 1.0;
    baseExpected = effStrength * 0.148 * defDensity * rangedScale * atkTotalMult * effDefMult;
  }

  const expected = Math.max(1, Math.round(baseExpected));
  if (!rng) {
    return { expected, min: Math.max(1, Math.round(expected * 0.72)), max: Math.max(1, Math.round(expected * 1.28)), crit: false };
  }

  const lo = Math.max(1, Math.round(expected * 0.72));
  const hi = Math.max(lo, Math.round(expected * 1.28));
  let rolled = rollSpread(rng, lo, hi, { atkLuck, defLuck });
  const cRate = Math.min(8, critChance(atkLuck) + (atkMods.critBonusPct ?? 0));
  const crit = rng.d100() <= cRate;
  if (crit) rolled = Math.max(1, Math.round(rolled * 1.25));
  return { expected, min: lo, max: hi, rolled, crit };
}

// ---------- Embedded Duel Bridge ----------

function startEmbeddedDuel(tactical, starterSide, { rng = null } = {}) {
  const g = tactical._g ?? null;
  const duel = createDuel(g, {
    attackerId: tactical.side.a.officerId,
    defenderId: tactical.side.d.officerId,
    hpA: tactical.side.a.hp,
    hpD: tactical.side.d.hp,
    humanSide: tactical.humanSide,
    noWarDeath: tactical.noWarDeath,
    seed: (tactical.rngState ^ (tactical.duelCount + 1) * 7919) >>> 0,
    rng,
  });
  tactical.duel = duel;
  tactical.duelCount += 1;
  pushEvent(tactical, { type: 'duel_started', starter: starterSide, duelCount: tactical.duelCount });
  return duel;
}

export function resolveTacticalDuel(tactical, { rng = null } = {}) {
  if (!tactical?.duel) return null;
  const duel = tactical.duel;
  if (!duel.over) return { ok: false, code: 'duel_not_over' };
  tactical.duel = null;

  const winSide = duel.over.winner;
  const loseSide = duel.over.loser;

  for (const s of ['a', 'd']) {
    const gu = getTacticalGeneral(tactical, s);
    tactical.side[s].hp = duel.side[s].hp;
    if (gu) gu.hp = duel.side[s].hp;
  }

  const moraleSwing = tactical.isRival ? TACTICAL_RIVAL_MORALE_SWING : 12;
  if (winSide && loseSide) {
    adjustSideMorale(tactical, winSide, moraleSwing);
    adjustSideMorale(tactical, loseSide, -moraleSwing);
  }

  const reason = duel.over.reason;
  if (reason === 'ko' || reason === 'recoil_ko' || reason === 'retreat_slain') {
    const gu = getTacticalGeneral(tactical, loseSide);
    if (tactical.noWarDeath) {
      tactical.side[loseSide].hp = 30;
      tactical.side[loseSide].fate = 'captured';
      tactical.side[loseSide].sparedByNoWarDeath = true;
      if (gu) {
        gu.hp = 30;
        gu.dead = true;
      }
      tactical.over = { winner: winSide, loser: loseSide, reason: 'capture' };
    } else {
      tactical.side[loseSide].hp = 0;
      tactical.side[loseSide].fate = 'dead';
      if (gu) {
        gu.hp = 0;
        gu.dead = true;
      }
      tactical.over = { winner: winSide, loser: loseSide, reason: 'duel_kill' };
    }
    pushEvent(tactical, { type: 'tactical_ended', ...tactical.over });
  } else if (reason === 'surrender') {
    const gu = getTacticalGeneral(tactical, loseSide);
    tactical.side[loseSide].fate = 'captured';
    if (gu) gu.dead = true;
    tactical.over = { winner: winSide, loser: loseSide, reason: 'capture' };
    pushEvent(tactical, { type: 'tactical_ended', ...tactical.over });
  } else if (reason === 'persuade_defect') {
    const gu = getTacticalGeneral(tactical, loseSide);
    tactical.side[loseSide].fate = 'defected';
    if (gu) gu.dead = true;
    tactical.over = { winner: winSide, loser: loseSide, reason: 'defect' };
    pushEvent(tactical, { type: 'tactical_ended', ...tactical.over });
  } else if (reason === 'parley') {
    tactical.over = { winner: winSide, loser: loseSide, reason: 'parley' };
    pushEvent(tactical, { type: 'tactical_ended', ...tactical.over });
  } else if (reason === 'retreat' || reason === 'persuade_withdraw' || reason === 'timeout') {
    tactical.side[loseSide].orders.gen = 'retreat';
    tactical.side[loseSide].brokeOff = true;
  }

  if (winSide && tactical.side[winSide].hp > 0) {
    queueSideXp(tactical, winSide, 'duel');
    if (loseSide && tactical.side[loseSide]?.fate === 'dead') {
      queueSideXp(tactical, winSide, 'kill_general');
    }
  }
  if (loseSide && tactical.side[loseSide].hp > 0 && tactical.side[loseSide].fate !== 'dead') {
    queueSideXp(tactical, loseSide, 'duel');
  }

  const ev = pushEvent(tactical, { type: 'duel_resolved', duelOver: duel.over, tacticalOver: tactical.over });
  return { ok: true, duelOver: duel.over, over: tactical.over, event: ev };
}

// ---------- Unit Stepping, Movement, Attack & Round Progression ----------

function pickTargetForUnit(tactical, u, order, rng) {
  const skipGen = order === 'surround';
  const S = tactical.side[u.side];
  const foeSide = u.side === 'a' ? 'd' : 'a';

  if (u.kind === 'arc') {
    const range = (S.fx.xbow ?? 0) > 0 ? 6 : 4;
    for (const [dx, dy] of DIRS4) {
      for (let d = 1; d <= range; d++) {
        const nx = u.x + dx * d;
        const ny = u.y + dy * d;
        if (!inBounds(nx, ny)) break;
        const foe = getTacticalUnitAt(tactical, nx, ny);
        if (foe && foe.side === foeSide) {
          if (d > 1 && !(skipGen && foe.kind === 'gen')) {
            return { target: foe, ranged: true };
          }
          break;
        }
        const tile = tactical.map.grid[ny][nx];
        if (!ARROW_CLEAR_TILES.has(tile)) break;
      }
    }
  }

  const dirs = rng.d100() <= 50 ? [[1, 0], [-1, 0], [0, 1], [0, -1]] : [[0, 1], [0, -1], [1, 0], [-1, 0]];
  for (const [dx, dy] of dirs) {
    const foe = getTacticalUnitAt(tactical, u.x + dx, u.y + dy);
    if (!foe || foe.side !== foeSide) continue;
    if (skipGen && foe.kind === 'gen') continue;
    if (u.kind === 'gen' && foe.kind === 'gen') continue;
    return { target: foe, ranged: false };
  }
  return null;
}

function executeSquadAttack(tactical, atkUnit, defUnit, ranged, rng) {
  const S = tactical.side[atkUnit.side];
  const F = tactical.side[defUnit.side];
  const fire = atkUnit.kind === 'arc' && ranged && (S.fx.fire ?? 0) > 0;

  atkUnit.attackedRound = tactical.round;
  const dmgRes = computeSquadAttackDamage(tactical, atkUnit, defUnit, { ranged, fire, rng });
  const rawDmg = dmgRes.rolled;
  let dealt;

  let genSpared = false;
  if (defUnit.kind === 'gen') {
    dealt = Math.min(defUnit.hp, rawDmg);
    defUnit.hp = Math.max(0, defUnit.hp - dealt);
    F.hp = defUnit.hp;
    if (defUnit.hp <= 0) {
      defUnit.dead = true;
      if (tactical.noWarDeath) {
        defUnit.hp = 30;
        F.hp = 30;
        F.fate = 'captured';
        F.sparedByNoWarDeath = true;
        genSpared = true;
      } else {
        F.fate = 'dead';
      }
    }
  } else {
    dealt = Math.min(defUnit.soldiers, rawDmg);
    defUnit.soldiers = Math.max(0, defUnit.soldiers - dealt);
    defUnit.hp = defUnit.soldiers;
    if (defUnit.soldiers <= 0) {
      defUnit.dead = true;
    }
  }

  const ev = pushEvent(tactical, {
    type: 'attack',
    attackerId: atkUnit.id,
    targetId: defUnit.id,
    side: atkUnit.side,
    ranged,
    fire,
    crit: dmgRes.crit,
    dmg: dealt,
    kill: defUnit.dead && !genSpared,
    ...(genSpared ? { spared: 'captured' } : {}),
  });

  if (defUnit.dead && defUnit.kind !== 'gen') {
    const g = tactical._g ?? null;
    const atkOff = findOfficer(g, atkUnit.officerId);
    const shockBonus = (!ranged && atkOff && (getOfficerEffects(g, atkOff).mods.shockPct ?? 0) > 0) ? 4 : 0;
    const swing = tactical.isRival ? TACTICAL_RIVAL_MORALE_SWING : 8;
    const killerAvg = Math.max(100, Math.round(S.startSoldiers / Math.max(1, S.squadCount || 1)));
    const gainSwing = Math.max(2, Math.round(swing * clamp((defUnit.maxSoldiers || 500) / killerAvg, 0.45, 1.60)));
    adjustSideMorale(tactical, atkUnit.side, gainSwing);
    adjustSideMorale(tactical, defUnit.side, -(swing + shockBonus));
  }
  if (defUnit.dead && defUnit.kind === 'gen') {
    if (!genSpared) queueSideXp(tactical, atkUnit.side, 'kill_general');
    checkTacticalVictory(tactical);
  }

  return ev;
}

function pursueGeneralOnExit(tactical, side, rng) {
  const g = tactical._g ?? null;
  const S = tactical.side[side];
  const off = findOfficer(g, S.officerId);
  const mods = off ? getOfficerEffects(g, off).mods : {};
  const gu = getTacticalGeneral(tactical, side);
  const other = side === 'a' ? 'd' : 'a';

  if (mods.guaranteedRetreat || rng.d100() <= Math.min(85, 32 + (mods.retreatBonusPct ?? 0))) {
    S.pursuit = { hit: false, dmg: 0 };
    S.fate = 'retreat';
    tactical.over = { winner: other, loser: side, reason: 'retreat' };
    pushEvent(tactical, { type: 'tactical_ended', ...tactical.over });
    return S.pursuit;
  }

  const rolled = 5 + rng.int(11);
  const dmg = Math.min(S.hp, rolled);
  S.hp = Math.max(0, S.hp - dmg);
  if (gu) gu.hp = S.hp;
  S.pursuit = { hit: true, dmg, rolled };

  if (S.hp <= 0) {
    if (tactical.noWarDeath) {
      S.hp = 30;
      if (gu) gu.hp = 30;
      S.fate = 'captured';
      S.sparedByNoWarDeath = true;
      tactical.over = { winner: other, loser: side, reason: 'capture' };
    } else {
      S.fate = 'dead';
      if (gu) gu.dead = true;
      tactical.over = { winner: other, loser: side, reason: 'pursuit_kill' };
      queueSideXp(tactical, other, 'kill_general');
    }
  } else {
    S.fate = 'retreat';
    tactical.over = { winner: other, loser: side, reason: 'retreat' };
  }
  pushEvent(tactical, { type: 'tactical_ended', ...tactical.over });
  return S.pursuit;
}

function findBfsFirstStep(tactical, u, tx, ty) {
  const S = tactical.side[u.side];
  const grid = tactical.map?.grid;
  if (!grid) return null;
  const allowed = PASSABLE_BY_ARMY[S.army] ?? PASSABLE_BY_ARMY.plain;

  const occ = new Int8Array(TACTICAL_W * TACTICAL_H);
  for (const other of getLiveTacticalUnits(tactical)) {
    if (other.id === u.id) continue;
    occ[other.y * TACTICAL_W + other.x] = other.side === u.side ? 1 : 2;
  }

  const visited = new Uint8Array(TACTICAL_W * TACTICAL_H);
  visited[u.y * TACTICAL_W + u.x] = 1;
  const queue = [];

  for (let d = 0; d < DIRS4.length; d++) {
    const [sx, sy] = DIRS4[d];
    const nx = u.x + sx;
    const ny = u.y + sy;
    if (!inBounds(nx, ny)) continue;
    const idx = ny * TACTICAL_W + nx;
    if (!allowed.has(grid[ny][nx]) || occ[idx] !== 0) continue;
    visited[idx] = 1;
    queue.push([nx, ny, sx, sy, 1]);
  }
  if (!queue.length) return null;

  let head = 0;
  let bestStep = null;
  let bestDist = Math.abs(u.x - tx) + Math.abs(u.y - ty);
  let bestSteps = Infinity;

  while (head < queue.length) {
    const [cx, cy, fx, fy, dist] = queue[head++];
    const mDist = Math.abs(cx - tx) + Math.abs(cy - ty);
    if (mDist === 0) return [fx, fy];
    if (mDist < bestDist || (mDist === bestDist && dist < bestSteps)) {
      bestDist = mDist;
      bestSteps = dist;
      bestStep = [fx, fy];
    }
    for (let d = 0; d < DIRS4.length; d++) {
      const [dx, dy] = DIRS4[d];
      const nx = cx + dx;
      const ny = cy + dy;
      if (!inBounds(nx, ny)) continue;
      const idx = ny * TACTICAL_W + nx;
      if (visited[idx]) continue;
      if (!allowed.has(grid[ny][nx])) continue;
      // Allow reaching the goal cell even if enemy-occupied, and allow routing through allies beyond step 1.
      if (occ[idx] === 2 && (nx !== tx || ny !== ty)) continue;
      visited[idx] = 1;
      queue.push([nx, ny, fx, fy, dist + 1]);
    }
  }
  return bestStep;
}

function moveTacticalUnit(tactical, u, tx, ty, retreat, rng) {
  const S = tactical.side[u.side];
  const dx = tx - u.x;
  const dy = ty - u.y;
  const rs = () => (rng.d100() <= 50 ? 1 : -1);

  let horizFirst;
  if (u.kind === 'cav' && Math.abs(dx) >= 2) horizFirst = true;
  else if (u.kind === 'arc' && Math.abs(dy) >= 2) horizFirst = false;
  else horizFirst = Math.abs(dx) === Math.abs(dy) ? rng.d100() <= 50 : Math.abs(dx) > Math.abs(dy);

  const h = [Math.sign(dx) || rs(), 0];
  const v = [0, Math.sign(dy) || rs()];

  for (const [sx, sy] of horizFirst ? [h, v] : [v, h]) {
    if (!sx && !sy) continue;
    const nx = u.x + sx;
    const ny = u.y + sy;
    if (retreat && (nx < 0 || nx >= TACTICAL_W)) {
      u.out = true;
      const ev = pushEvent(tactical, { type: 'exit', unitId: u.id, side: u.side, from: [u.x, u.y] });
      if (u.kind === 'gen') {
        ev.pursuit = pursueGeneralOnExit(tactical, u.side, rng);
      }
      return ev;
    }
    if (isTacticalTilePassable(tactical, S.army, nx, ny)) {
      const from = [u.x, u.y];
      u.x = nx;
      u.y = ny;
      u.face = [sx, sy];
      return pushEvent(tactical, { type: 'move', unitId: u.id, side: u.side, from, to: [nx, ny] });
    }
  }

  // Fallback BFS around castle walls, rivers, and mountains when terrain blocks greedy stepping.
  if (!retreat) {
    const allowed = PASSABLE_BY_ARMY[S.army] ?? PASSABLE_BY_ARMY.plain;
    const greedyTerrainBlocked = (horizFirst ? [h, v] : [v, h]).some(([sx, sy]) => {
      if (!sx && !sy) return false;
      const nx = u.x + sx;
      const ny = u.y + sy;
      if (!inBounds(nx, ny)) return true;
      const tile = tactical.map?.grid?.[ny]?.[nx] ?? TACTICAL_TILE.passable;
      return !allowed.has(tile);
    });
    if (tactical.isCastle || greedyTerrainBlocked) {
      const bfsStep = findBfsFirstStep(tactical, u, tx, ty);
      if (bfsStep) {
        const [sx, sy] = bfsStep;
        const nx = u.x + sx;
        const ny = u.y + sy;
        if (isTacticalTilePassable(tactical, S.army, nx, ny)) {
          const from = [u.x, u.y];
          u.x = nx;
          u.y = ny;
          u.face = [sx, sy];
          return pushEvent(tactical, { type: 'move', unitId: u.id, side: u.side, from, to: [nx, ny] });
        }
      }
    }
  }
  return pushEvent(tactical, { type: 'idle', unitId: u.id, side: u.side });
}

function panicStepAway(tactical, u, foeGen) {
  const S = tactical.side[u.side];
  const curDist = Math.abs(u.x - foeGen.x) + Math.abs(u.y - foeGen.y);
  let best = null;
  let bestDist = curDist;
  for (const [dx, dy] of DIRS4) {
    const nx = u.x + dx;
    const ny = u.y + dy;
    if (!isTacticalTilePassable(tactical, S.army, nx, ny)) continue;
    const d = Math.abs(nx - foeGen.x) + Math.abs(ny - foeGen.y);
    if (d > bestDist) {
      bestDist = d;
      best = [nx, ny];
    }
  }
  if (best) {
    u.x = best[0];
    u.y = best[1];
    return best;
  }
  return null;
}

export function endTacticalRound(tactical, { rng = null } = {}) {
  if (!tactical || tactical.over) return null;
  const g = tactical._g ?? null;

  return withTacticalRng(tactical, rng, (activeRng) => {
    const ev = { type: 'round', round: tactical.round, wavering: [] };

    // 1. Encirclement capture check from round 4 (AI general hp < 35 with >= 2 adjacent foes).
    if (tactical.round >= 4) {
      for (const s of ['a', 'd']) {
        if (tactical.humanSide === s) continue;
        const S = tactical.side[s];
        const gu = getTacticalGeneral(tactical, s);
        const off = findOfficer(g, S.officerId);
        if (!gu || gu.dead || gu.out || !off) continue;
        const isRuler = isFactionRuler(g, off) || Boolean(off.isRuler);
        if (!canBeCaptured(off, { isRuler, allowRulerCapture: tactical.noWarDeath })) continue;
        const foeSide = s === 'a' ? 'd' : 'a';
        const adjFoes = DIRS4
          .map(([dx, dy]) => getTacticalUnitAt(tactical, gu.x + dx, gu.y + dy))
          .filter((u) => u && u.side === foeSide).length;
        if (S.hp < 35 && adjFoes >= 2 && activeRng.d100() <= 45) {
          gu.dead = true;
          S.fate = 'captured';
          tactical.over = { winner: foeSide, loser: s, reason: 'capture' };
          pushEvent(tactical, { type: 'capture', side: s, officerId: S.officerId });
          pushEvent(tactical, { type: 'tactical_ended', ...tactical.over });
          return tactical.events[tactical.events.length - 1];
        }
      }
    }

    // 2. <20 morale wavering / rout check BEFORE passive leadership stabilization.
    for (const s of ['a', 'd']) {
      if (tactical.over) break;
      const S = tactical.side[s];
      const foeSide = s === 'a' ? 'd' : 'a';
      const off = findOfficer(g, S.officerId);
      const effLead = off ? effStat(g, off, 'lead') : 75;
      const mods = off ? getOfficerEffects(g, off).mods : {};
      let wavered = false;

      if (S.morale < 20) {
        const mMod = moraleModifiers(S.morale, { effLead, moraleSteady: mods.moraleSteady });
        if (activeRng.d100() <= mMod.routRisk) {
          wavered = true;
          S.panicCount += 1;
          let desertLoss = 0;
          const foeGen = getTacticalGeneral(tactical, foeSide);
          for (const sq of getLiveTacticalUnits(tactical, s).filter((u) => u.kind !== 'gen')) {
            const loss = Math.min(sq.soldiers, Math.max(10, Math.round(sq.soldiers * 0.08)));
            sq.soldiers = Math.max(0, sq.soldiers - loss);
            sq.hp = sq.soldiers;
            desertLoss += loss;
            if (sq.soldiers <= 0) sq.dead = true;
            else if (foeGen) panicStepAway(tactical, sq, foeGen);
          }
          const routed = S.morale <= 10 || S.panicCount >= 2;
          ev.wavering.push({ side: s, routRisk: mMod.routRisk, desertLoss, routed });
          if (routed) {
            S.fate = 'retreat';
            tactical.over = { winner: foeSide, loser: s, reason: 'morale_rout' };
            pushEvent(tactical, ev);
            pushEvent(tactical, { type: 'tactical_ended', ...tactical.over });
            return ev;
          }
        }
      }

      // Passive morale stabilization by effective leadership & artifact/bond auras.
      if (!wavered && S.morale < 95) {
        const leadRec = effLead >= 120 ? 4 : effLead >= 95 ? 3 : effLead >= 75 ? 2 : 0;
        const rec = leadRec + (mods.armyMoraleRecovery ?? 0) + (S.bondAura?.moraleRegen ?? 0);
        if (rec > 0) {
          S.morale = Math.min(95, S.morale + rec);
        }
      }
    }

    // 3. Tick effects, cooldowns, reorganization, formation cooldown, and TP recovery.
    for (const s of ['a', 'd']) {
      const S = tactical.side[s];
      S.reorganizing = 0;
      if (S.formationSwitchCooldown > 0) S.formationSwitchCooldown -= 1;
      for (const k of Object.keys(S.fx)) {
        if (S.fx[k] > 1) S.fx[k] -= 1;
        else delete S.fx[k];
      }
      for (const k of Object.keys(S.cooldowns)) {
        if (S.cooldowns[k] > 1) S.cooldowns[k] -= 1;
        else delete S.cooldowns[k];
      }
      S.tp = Math.min(S.tpMax, S.tp + S.tpRegen);
    }

    // 4. Advance round or settle at configured 18-24 round limit.
    tactical.round += 1;
    if (tactical.round > tactical.maxRounds) {
      const remA = getSideSquadTroops(tactical, 'a');
      const remD = getSideSquadTroops(tactical, 'd');
      const ratioA = tactical.side.a.startSoldiers > 0 ? remA / tactical.side.a.startSoldiers : 1;
      const ratioD = tactical.side.d.startSoldiers > 0 ? remD / tactical.side.d.startSoldiers : 1;

      let winner = null;
      let loser = null;
      if (remA === 0 && remD > 0) {
        winner = 'd';
        loser = 'a';
      } else if (remD === 0 && remA > 0) {
        winner = 'a';
        loser = 'd';
      } else if (Math.abs(ratioA - ratioD) >= 0.001) {
        winner = ratioA > ratioD ? 'a' : 'd';
        loser = winner === 'a' ? 'd' : 'a';
      } else if (tactical.side.a.hp !== tactical.side.d.hp) {
        winner = tactical.side.a.hp > tactical.side.d.hp ? 'a' : 'd';
        loser = winner === 'a' ? 'd' : 'a';
      }
      tactical.over = { winner, loser, reason: 'round_limit', draw: winner == null };
      pushEvent(tactical, ev);
      pushEvent(tactical, { type: 'tactical_ended', ...tactical.over });
      return ev;
    }

    buildActionQueue(tactical, activeRng);
    pushEvent(tactical, ev);
    return ev;
  });
}

export function stepTactical(tactical, { rng = null } = {}) {
  if (!tactical || tactical.over || tactical.duel) return null;

  return withTacticalRng(tactical, rng, (activeRng) => {
    while (tactical.queue.length > 0) {
      const uid = tactical.queue.shift();
      const u = tactical.units.find((x) => x.id === uid);
      if (!u || u.dead || u.out) continue;

      const S = tactical.side[u.side];
      const order = S.orders[u.kind] ?? 'advance';
      if (u.attackedRound === tactical.round && order !== 'retreat') continue;

      tactical.stepCount += 1;
      const foeSide = u.side === 'a' ? 'd' : 'a';
      const foeGen = getTacticalGeneral(tactical, foeSide);

      if (u.kind === 'gen') S.brokeOff = false;
      const fleeing = Boolean(tactical.side[foeSide].brokeOff);

      // General contact initiates embedded 150-scale duel.
      if (
        u.kind === 'gen'
        && foeGen
        && !foeGen.dead
        && !foeGen.out
        && Math.abs(u.x - foeGen.x) + Math.abs(u.y - foeGen.y) === 1
        && order !== 'retreat'
        && !fleeing
      ) {
        const duel = startEmbeddedDuel(tactical, u.side, { rng: activeRng });
        return { type: 'duel', starter: u.side, duel };
      }

      if (order !== 'retreat') {
        const picked = pickTargetForUnit(tactical, u, order, activeRng);
        if (picked) {
          return executeSquadAttack(tactical, u, picked.target, picked.ranged, activeRng);
        }
      }

      if (order === 'wait') {
        return pushEvent(tactical, { type: 'idle', unitId: u.id, side: u.side });
      }
      if (u.kind === 'gen' && (S.fx.bind ?? 0) > 0) {
        return pushEvent(tactical, { type: 'idle', unitId: u.id, side: u.side, bound: true });
      }

      const tx = order === 'retreat' ? (u.side === 'a' ? -1 : TACTICAL_W) : (foeGen?.x ?? (u.side === 'a' ? TACTICAL_W - 1 : 0));
      const ty = order === 'retreat' ? u.y : (foeGen?.y ?? u.y);
      return moveTacticalUnit(tactical, u, tx, ty, order === 'retreat', activeRng);
    }

    return endTacticalRound(tactical, { rng: activeRng });
  });
}

// ---------- Built-In Default AI & Auto-Runner ----------

function applyDefaultAiDecisions(tactical, side, rng) {
  if (tactical.humanSide === side || tactical.over) return;
  const g = tactical._g ?? null;
  const S = tactical.side[side];
  const foeSide = side === 'a' ? 'd' : 'a';
  const F = tactical.side[foeSide];
  const myTroops = getFieldedSquadTroops(tactical, side);
  const foeTroops = getFieldedSquadTroops(tactical, foeSide);

  const mySquads = getLiveTacticalUnits(tactical, side).filter((u) => u.kind !== 'gen').length;
  const foeSquads = getLiveTacticalUnits(tactical, foeSide).filter((u) => u.kind !== 'gen').length;
  if (mySquads === 0 && foeSquads > 0 && tactical.round >= 3) {
    setStandingOrder(tactical, side, 'all', 'retreat');
    return;
  }
  if (tactical.round >= 4 && myTroops < 350 && foeTroops > myTroops + 700 && rng.d100() <= 45) {
    setStandingOrder(tactical, side, 'all', 'retreat');
    return;
  }

  const off = findOfficer(g, S.officerId);
  const foeOff = findOfficer(g, F.officerId);
  const myWar = off ? effStat(g, off, 'war') : 75;
  const foeWar = foeOff ? effStat(g, foeOff, 'war') : 75;
  const liveSquadCount = getLiveTacticalUnits(tactical, side).filter((u) => u.kind !== 'gen').length;

  const early = tactical.round <= 4;
  if (side === 'd' && tactical.isCastle) {
    if (!S.brokeOff && S.orders.gen !== 'retreat') S.orders.gen = 'wait';
    S.orders.arc = 'wait';
    S.orders.cav = tactical.round > 5 ? 'advance' : 'wait';
    S.orders.inf = 'wait';
  } else {
    if (!S.brokeOff && S.orders.gen !== 'retreat') {
      if (early) {
        S.orders.gen = 'wait';
      } else if (liveSquadCount <= 3) {
        S.orders.gen = rng.d100() <= 45 ? 'advance' : 'wait';
      } else {
        S.orders.gen = 'wait';
      }
    }
    S.orders.inf = 'advance';
    S.orders.arc = 'advance';
    S.orders.cav = 'advance';
  }

  // Trigger off-field bond support once when lines engage or morale dips.
  if (!S.bondSupportUsed && S.bondAllies.length > 0 && (tactical.round >= 4 || S.morale < 65)) {
    triggerBondSupport(tactical, side);
  }

  // Consider mid-battle formation counter-switch once if countered by enemy.
  if (S.formationSwitchesUsed === 0 && S.formation !== 'castle_defense' && S.tp >= FORMATION_SWITCH_TP_COST) {
    const fm = formationMatchup(F.formation, S.formation);
    if (fm.counters && tactical.round >= 3) {
      const counterChoice = FORMATIONS.find((f) => !f.siegeOnly && f.counters === F.formation);
      if (counterChoice) {
        switchFormation(tactical, side, counterChoice.id);
        return;
      }
    }
  }

  if (S.reorganizing > 0) return;

  if (S.morale < 45) {
    const pMor = previewTactic(tactical, side, 'morale');
    if (pMor.ok) {
      useTactic(tactical, side, 'morale', { rng });
      return;
    }
  }

  const pBreak = previewTactic(tactical, side, 'break_formation');
  if (pBreak.ok && pBreak.p >= 50 && (F.fx.broken ?? 0) === 0) {
    useTactic(tactical, side, 'break_formation', { rng });
    return;
  }

  const live = getLiveTacticalUnits(tactical, side);
  const foeLive = getLiveTacticalUnits(tactical, foeSide);
  const center = blastTargetCell(tactical, side);
  if (center) {
    const [cx, cy] = center;
    const hitCount = foeLive.filter((e) => Math.abs(e.x - cx) <= 1 && Math.abs(e.y - cy) <= 1).length;
    if (hitCount >= 2 && previewTactic(tactical, side, 'blast').ok) {
      useTactic(tactical, side, 'blast', { rng });
      return;
    }
  }

  const arcCount = live.filter((u) => u.kind === 'arc').length;
  const cavCount = live.filter((u) => u.kind === 'cav').length;
  if (cavCount >= 2 && tactical.round >= 3 && previewTactic(tactical, side, 'charge').ok) {
    useTactic(tactical, side, 'charge', { rng });
    return;
  }
  if (arcCount >= 2 && tactical.round >= 3 && previewTactic(tactical, side, 'volley').ok) {
    useTactic(tactical, side, 'volley', { rng });
    return;
  }
  if (arcCount >= 2 && previewTactic(tactical, side, 'fire').ok && tactical.weather !== 'rain' && tactical.weather !== 'snow') {
    useTactic(tactical, side, 'fire', { rng });
    return;
  }
  if (off && foeOff && myWar > foeWar + 35) {
    const pTaunt = previewTactic(tactical, side, 'taunt');
    if (pTaunt.ok && pTaunt.p >= 50 && rng.d100() <= 10) {
      useTactic(tactical, side, 'taunt', { rng });
    }
  }
}

export function runTacticalAuto(tactical, { rng = null, maxSteps = 3000 } = {}) {
  if (!tactical) return { ok: false, code: 'missing_tactical' };
  return withTacticalRng(tactical, rng, (activeRng) => {
    let lastRoundPrepared = 0;
    for (let i = 0; i < maxSteps && !tactical.over; i++) {
      if (tactical.duel) {
        runDuelAuto(tactical.duel, { rng: activeRng });
        resolveTacticalDuel(tactical, { rng: activeRng });
        continue;
      }
      if (tactical.round !== lastRoundPrepared) {
        lastRoundPrepared = tactical.round;
        applyDefaultAiDecisions(tactical, 'a', activeRng);
        if (!tactical.over && !tactical.duel) {
          applyDefaultAiDecisions(tactical, 'd', activeRng);
        }
      }
      if (tactical.duel) {
        runDuelAuto(tactical.duel, { rng: activeRng });
        resolveTacticalDuel(tactical, { rng: activeRng });
        continue;
      }
      const ev = stepTactical(tactical, { rng: activeRng });
      if (!ev && !tactical.over && !tactical.duel) break;
    }
    return getTacticalSummary(tactical);
  });
}

export function getTacticalSummary(tactical) {
  const remA = getSideSquadTroops(tactical, 'a');
  const remD = getSideSquadTroops(tactical, 'd');
  return {
    ok: true,
    over: tactical.over,
    winner: tactical.over?.winner ?? null,
    loser: tactical.over?.loser ?? null,
    reason: tactical.over?.reason ?? null,
    rounds: Math.min(tactical.round, tactical.maxRounds),
    maxRounds: tactical.maxRounds,
    duelCount: tactical.duelCount,
    a: {
      officerId: tactical.side.a.officerId,
      startSoldiers: tactical.side.a.startSoldiers,
      soldiers: remA,
      losses: Math.max(0, tactical.side.a.startSoldiers - remA),
      hp: tactical.side.a.hp,
      morale: tactical.side.a.morale,
      formation: tactical.side.a.formation,
      fate: tactical.side.a.fate,
    },
    d: {
      officerId: tactical.side.d.officerId,
      startSoldiers: tactical.side.d.startSoldiers,
      soldiers: remD,
      losses: Math.max(0, tactical.side.d.startSoldiers - remD),
      hp: tactical.side.d.hp,
      morale: tactical.side.d.morale,
      formation: tactical.side.d.formation,
      fate: tactical.side.d.fate,
    },
  };
}

// ---------- Post-Skirmish Settlement & Field Writeback ----------

export function settleTacticalBattle(g, tactical, {
  field = null,
  fallbackCityId = null,
  spendAttackMobility = false,
  noWarDeath = null,
  rng = null,
} = {}) {
  if (!tactical) return { ok: false, code: 'missing_tactical' };
  if (!tactical.over) return { ok: false, code: 'tactical_not_over' };
  if (tactical.settled) return { ok: false, code: 'already_settled' };

  const activeGame = g ?? tactical._g ?? null;
  const effectiveNoWarDeath = Boolean(
    noWarDeath ?? (field ? (activeGame?.options?.noBattleDeath ?? tactical.noWarDeath) : (tactical.noWarDeath ?? activeGame?.options?.noWarDeath ?? activeGame?.options?.noBattleDeath)),
  );
  tactical.settled = true;

  const summary = getTacticalSummary(tactical);
  const winSide = tactical.over.winner;
  const loseSide = tactical.over.loser;

  const woundedReports = [];
  const lootedArtifacts = [];
  const xpReports = [];

  return withTacticalRng(tactical, rng, (activeRng) => {
    const winSnap = winSide ? tactical.side[winSide] : null;
    const winOff = winSnap ? findOfficer(activeGame, winSnap.officerId) : null;
    const resolvedCityId = fallbackCityId
      ?? (winOff && winOff.city != null && winOff.city !== NONE ? winOff.city : null)
      ?? (winSide === 'a' ? field?.fromCityId : field?.cityId)
      ?? field?.cityId
      ?? null;

    for (const s of ['a', 'd']) {
      const snap = tactical.side[s];
      const sumSide = summary[s];
      const off = findOfficer(activeGame, snap.officerId);
      const other = s === 'a' ? 'd' : 'a';
      const foeOff = findOfficer(activeGame, tactical.side[other].officerId);
      const fUnit = field ? findFieldUnit(field, snap.officerId) : null;

      if (off) {
        off.soldiers = sumSide.soldiers;
        off.morale = sumSide.morale;

        if (snap.fate === 'dead' || snap.hp <= 0 || snap.sparedByNoWarDeath) {
          const wRes = applyBattleWound(off, 0, {
            noWarDeath: effectiveNoWarDeath,
            rng: activeRng,
          });
          if (wRes.outcome === 'dead') {
            off.status = 'dead';
            off.hp = 0;
            off.soldiers = 0;
            off.isRuler = false;
            snap.fate = 'dead';
            const loot = lootBattleArtifacts(activeGame, {
              loserId: off.id,
              winnerId: foeOff && foeOff.id !== off.id ? foeOff.id : null,
              fallbackCityId: resolvedCityId,
              autoEquipEmptySlot: !field && activeGame?.inBattle !== true,
            });
            if (loot.looted?.length) {
              lootedArtifacts.push(...loot.looted.map((l) => ({ ...l, fromOfficerId: off.id })));
            }
            releaseOffice(activeGame, off, { reason: 'death', reconcileOverflow: false });
            scrubOfficerFromInspectors(activeGame, off.id);
          } else {
            snap.hp = off.hp;
            snap.fate = 'captured';
            woundedReports.push({ officerId: off.id, side: s, ...wRes });
          }
        } else if (!field || snap.hp <= 25) {
          const mods = getOfficerEffects(activeGame, off).mods;
          const prevHealth = off.health ?? 'healthy';
          let wRes = applyBattleWound(off, snap.hp, {
            woundResistPct: mods.woundRateReducePct ?? 0,
            noWarDeath: effectiveNoWarDeath,
            rng: activeRng,
          });
          if (mods.preventSevereWound && off.hp > 0 && wRes.health === 'heavy_wound' && prevHealth !== 'heavy_wound') {
            off.health = 'light_wound';
            wRes = { ...wRes, outcome: 'light_wound', health: 'light_wound', preventedSevere: true };
          }
          snap.hp = off.hp;
          if (wRes.outcome !== 'survived') {
            woundedReports.push({ officerId: off.id, side: s, ...wRes });
          }
        } else {
          // Defer random 26..60 HP light-wound roll to warcore.settleFieldBattle to prevent double rolling.
          off.hp = Math.round(clamp(snap.hp, 1, MAX_HP));
          snap.hp = off.hp;
        }

        if (snap.fate === 'defected' && foeOff && foeOff.faction != null && foeOff.faction !== NONE) {
          const targetIsRuler = isFactionRuler(activeGame, off) || Boolean(off.isRuler);
          if (canBeCaptured(off, { isRuler: targetIsRuler, allowRulerCapture: false })) {
            off.faction = foeOff.faction;
            off.isRuler = false;
            if (!field && foeOff.city != null && foeOff.city !== NONE) {
              off.city = foeOff.city;
            }
            releaseOffice(activeGame, off, { reason: 'captured', reconcileOverflow: !field });
            scrubOfficerFromInspectors(activeGame, off.id);
            const capInfo = computeLoyaltyCap(activeGame, off);
            off.loyalty = Math.min(capInfo.cap, 65);
          }
        }
      }

      if (fUnit) {
        fUnit.soldiers = off ? off.soldiers : sumSide.soldiers;
        fUnit.hp = off ? off.hp : snap.hp;
        fUnit.morale = off ? off.morale : sumSide.morale;

        if (snap.fate === 'dead') {
          fUnit.gone = true;
          fUnit.fate = 'dead';
        } else if (snap.fate === 'captured') {
          fUnit.gone = true;
          fUnit.fate = 'captured';
          fUnit.capturedBy = fUnit.side === 'att' ? 'def' : 'att';
        } else if (snap.fate === 'defected') {
          const otherUnit = findFieldUnit(field, tactical.side[other].officerId);
          if (otherUnit) {
            fUnit.side = otherUnit.side;
            fUnit.commander = false;
            fUnit.defected = true;
          }
        } else if (fUnit.soldiers <= 0) {
          fUnit.gone = true;
          fUnit.fate = 'eliminated';
        }
      }
    }

    for (const s of ['a', 'd']) {
      const off = findOfficer(activeGame, tactical.side[s].officerId);
      const actions = [...(tactical.side[s].pendingXpActions ?? [])];
      if (s === winSide) actions.push('skirmish_win');
      tactical.side[s].pendingXpActions = [];
      if (!off || off.hp <= 0 || actions.length === 0) continue;
      let totalGained = 0;
      for (const act of actions) {
        const res = awardBattleAction(off, act);
        totalGained += res?.gainedXp ?? 0;
      }
      if (totalGained > 0) {
        xpReports.push({ officerId: off.id, gainedXp: totalGained, level: off.level });
      }
    }

    if (field) {
      if (spendAttackMobility && field.pool) {
        const attFieldUnit = findFieldUnit(field, tactical.side.a.officerId);
        if (attFieldUnit) {
          field.pool[attFieldUnit.side] = Math.max(0, (field.pool[attFieldUnit.side] ?? 0) - ATTACK_MOBILITY_COST);
        }
      }
      field.events?.push({
        day: field.day,
        turn: field.turn,
        type: 'skirmish_resolved',
        attackerId: tactical.side.a.officerId,
        defenderId: tactical.side.d.officerId,
        winner: winSide,
        loser: loseSide,
        reason: tactical.over.reason,
        lossesA: summary.a.losses,
        lossesD: summary.d.losses,
      });

      // Check field victory condition if a commander or whole side fell during skirmish.
      // Check 'att' before 'def' so a simultaneous mutual wipeout leaves the defender holding the city.
      if (!field.over && Array.isArray(field.units)) {
        for (const fSide of ['att', 'def']) {
          const alive = field.units.filter((u) => !u.gone && u.side === fSide);
          const hasCmd = alive.some((u) => u.commander);
          const fOther = fSide === 'att' ? 'def' : 'att';
          if (alive.length === 0 || !hasCmd) {
            field.over = {
              winner: fOther,
              loser: fSide,
              reason: alive.length === 0 ? 'annihilated' : 'commander_lost',
            };
            field.events?.push({ day: field.day, turn: field.turn, type: 'battle_ended', ...field.over });
            break;
          }
        }
      }
    }

    const artifactInvariants = activeGame?.artifacts ? validateArtifactInvariants(activeGame) : null;

    return {
      ok: true,
      over: tactical.over,
      summary,
      woundedReports,
      lootedArtifacts,
      xpReports,
      artifactInvariants,
    };
  });
}

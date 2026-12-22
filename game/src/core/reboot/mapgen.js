// Procedural 2D 32x19 field map generator, 9 pass chokepoint templates, 16x10 tactical map templates,
// and scaled reboot content helpers (unification talent score, talent depletion line, pass blocking).
// Pure core module: imports only from src/core/, zero DOM, zero three.js, zero Node built-ins, zero CJK.

import { NONE, clamp, createRng } from './ruleset.js';

export const FIELD_W = 32;
export const FIELD_H = 19;
export const TERRAIN = Object.freeze({
  forest: 0,
  sand: 1,
  plain: 2,
  river: 3,
  mountain: 4,
  castle: 5,
});
export const TERRAIN_NAMES = Object.freeze(['forest', 'sand', 'plain', 'river', 'mountain', 'castle']);

export const TACTICAL_W = 16;
export const TACTICAL_H = 10;
export const TACTICAL_TILE = Object.freeze({
  passable: 0,
  wall: 1,
  mountain: 2,
  shallow: 3,
  deep: 4,
  castleWall: 5,
});

export const APPROACH_DIRS = Object.freeze(['W', 'E', 'N', 'S']);

const DIRS4 = Object.freeze([[1, 0], [-1, 0], [0, 1], [0, -1]]);
const DEPLOY_COUNT = 10;

// Deterministic unsigned 32-bit seed from an arbitrary string (FNV-1a + Murmur3 avalanche).
export function hashKey(str) {
  const text = String(str ?? '');
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

// Cardinal approach edge ('W' | 'E' | 'N' | 'S') when marching from fromCity into toCity.
export function approachFromCoords(fromCity, toCity) {
  if (!fromCity || !toCity) return 'W';
  const dlon = Number(fromCity.lon) - Number(toCity.lon);
  const dlat = Number(fromCity.lat) - Number(toCity.lat);
  if (!Number.isFinite(dlon) || !Number.isFinite(dlat) || (dlon === 0 && dlat === 0)) return 'W';
  if (Math.abs(dlon) >= Math.abs(dlat)) return dlon > 0 ? 'E' : 'W';
  return dlat > 0 ? 'N' : 'S';
}

function normalizeApproach(approachDir) {
  const up = String(approachDir ?? 'W').toUpperCase();
  return APPROACH_DIRS.includes(up) ? up : 'W';
}

function normalizeTerrain(terrainType) {
  if (typeof terrainType === 'number' && Number.isInteger(terrainType) && terrainType >= 0 && terrainType < TERRAIN_NAMES.length) {
    return { name: TERRAIN_NAMES[terrainType], id: terrainType };
  }
  const key = String(terrainType ?? 'plain').toLowerCase();
  if (Object.prototype.hasOwnProperty.call(TERRAIN, key)) {
    return { name: key, id: TERRAIN[key] };
  }
  return { name: 'plain', id: TERRAIN.plain };
}

function isFieldDeployable(tile) {
  return tile === TERRAIN.forest || tile === TERRAIN.sand || tile === TERRAIN.plain;
}

function isFieldPassable(tile) {
  return isFieldDeployable(tile) || tile === TERRAIN.castle;
}

function inField(x, y) {
  return x >= 0 && y >= 0 && x < FIELD_W && y < FIELD_H;
}

function inTactical(x, y) {
  return x >= 0 && y >= 0 && x < TACTICAL_W && y < TACTICAL_H;
}

function makeGrid(w, h, fill) {
  return Array.from({ length: h }, () => Array(w).fill(fill));
}

function coordKey(x, y) {
  return `${x},${y}`;
}

// Smooth 2D lattice value noise (2-octave fBm) seeded from mulberry32 rng.
function createNoise2D(rng) {
  const N = 16;
  const table = new Float64Array(N * N);
  for (let i = 0; i < table.length; i++) table[i] = rng.next();
  const sample = (x, y) => {
    const gx = Math.floor(x);
    const gy = Math.floor(y);
    const fx = x - gx;
    const fy = y - gy;
    const ux = fx * fx * (3 - 2 * fx);
    const uy = fy * fy * (3 - 2 * fy);
    const x0 = ((gx % N) + N) % N;
    const y0 = ((gy % N) + N) % N;
    const x1 = (x0 + 1) % N;
    const y1 = (y0 + 1) % N;
    const a = table[y0 * N + x0];
    const b = table[y0 * N + x1];
    const c = table[y1 * N + x0];
    const d = table[y1 * N + x1];
    const top = a + (b - a) * ux;
    const bot = c + (d - c) * ux;
    return top + (bot - top) * uy;
  };
  return (x, y, scale = 5) => 0.65 * sample(x / scale, y / scale) + 0.35 * sample((x + 17) / (scale * 0.5), (y + 31) / (scale * 0.5));
}

// Carve a gently meandering road between two points using given terrain tile (never overwrites castle).
function carveRoad(grid, x0, y0, x1, y1, tile, wobble = 0, phase = 0, widen = false) {
  const steps = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0), 1) * 2;
  const dx = x1 - x0;
  const dy = y1 - y0;
  const horiz = Math.abs(dx) >= Math.abs(dy);
  let prevX = x0;
  let prevY = y0;
  const paint = (x, y) => {
    if (!inField(x, y)) return;
    if (grid[y][x] !== TERRAIN.castle) grid[y][x] = tile;
  };
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const env = Math.sin(Math.PI * t);
    const offset = Math.round(Math.sin(t * Math.PI * 2 + phase) * wobble * env);
    const cx = clamp(Math.round(x0 + dx * t) + (horiz ? 0 : offset), 1, FIELD_W - 2);
    const cy = clamp(Math.round(y0 + dy * t) + (horiz ? offset : 0), 1, FIELD_H - 2);
    // Bridge orthogonally from previous step to guarantee 4-connectivity.
    let x = prevX;
    let y = prevY;
    while (x !== cx || y !== cy) {
      paint(x, y);
      if (widen) paint(x + (horiz ? 0 : 1), y + (horiz ? 1 : 0));
      if (x !== cx) x += Math.sign(cx - x);
      else if (y !== cy) y += Math.sign(cy - y);
    }
    paint(cx, cy);
    if (widen) paint(cx + (horiz ? 0 : 1), cy + (horiz ? 1 : 0));
    prevX = cx;
    prevY = cy;
  }
}

// BFS on passable field tiles (plain | forest | sand | castle) starting at (sx, sy).
function bfsFieldPassable(grid, sx, sy) {
  const visited = new Set();
  if (!inField(sx, sy) || !isFieldPassable(grid[sy][sx])) return visited;
  const queue = [[sx, sy]];
  visited.add(coordKey(sx, sy));
  let head = 0;
  while (head < queue.length) {
    const [x, y] = queue[head++];
    for (const [dx, dy] of DIRS4) {
      const nx = x + dx;
      const ny = y + dy;
      if (!inField(nx, ny)) continue;
      if (!isFieldPassable(grid[ny][nx])) continue;
      const k = coordKey(nx, ny);
      if (visited.has(k)) continue;
      visited.add(k);
      queue.push([nx, ny]);
    }
  }
  return visited;
}

// Carve an orthogonal passable path from (tx, ty) to the nearest tile already in targetSet.
function carveToConnected(grid, tx, ty, targetSet, forbidden = null) {
  if (!targetSet.size) return;
  let best = null;
  let bestDist = Infinity;
  for (const k of targetSet) {
    const [rx, ry] = k.split(',').map(Number);
    const d = Math.abs(rx - tx) + Math.abs(ry - ty);
    if (d < bestDist) {
      bestDist = d;
      best = [rx, ry];
    }
  }
  if (!best) return;
  let [x, y] = [tx, ty];
  const [gx, gy] = best;
  while (x !== gx || y !== gy) {
    if (inField(x, y) && grid[y][x] !== TERRAIN.castle && !(forbidden && forbidden.has(coordKey(x, y)))) {
      if (!isFieldPassable(grid[y][x])) grid[y][x] = TERRAIN.plain;
    }
    if (x !== gx && (y === gy || Math.abs(gx - x) >= Math.abs(gy - y))) x += Math.sign(gx - x);
    else if (y !== gy) y += Math.sign(gy - y);
  }
}

// Verify field map invariants & passable connectivity from castle to every attacker/defender deploy tile.
export function verifyFieldConnectivity(map) {
  const reasons = [];
  if (!map || !Array.isArray(map.grid) || map.grid.length !== FIELD_H) {
    return {
      ok: false,
      reachableAttackers: 0,
      reachableDefenders: 0,
      unreachableAttackers: [],
      unreachableDefenders: [],
      visitedCount: 0,
      reasons: ['invalid grid height'],
    };
  }
  for (let y = 0; y < FIELD_H; y++) {
    if (!Array.isArray(map.grid[y]) || map.grid[y].length !== FIELD_W) {
      reasons.push(`invalid row width at y=${y}`);
    }
  }
  const { grid, castle, deploy, villages = [] } = map;
  if (!castle || !inField(castle.x, castle.y) || grid[castle.y]?.[castle.x] !== TERRAIN.castle) {
    reasons.push('castle missing or tile is not TERRAIN.castle');
  }
  let castleCount = 0;
  for (let y = 0; y < FIELD_H; y++) {
    for (let x = 0; x < FIELD_W; x++) {
      const v = grid[y]?.[x];
      if (!Number.isInteger(v) || v < 0 || v > 5) reasons.push(`invalid terrain value at (${x},${y})`);
      if (v === TERRAIN.castle) castleCount++;
    }
  }
  if (castleCount !== 1) reasons.push(`expected exactly 1 castle tile, found ${castleCount}`);

  const atk = Array.isArray(deploy?.attacker) ? deploy.attacker : [];
  const def = Array.isArray(deploy?.defender) ? deploy.defender : [];
  if (atk.length !== DEPLOY_COUNT) reasons.push(`expected ${DEPLOY_COUNT} attacker slots, found ${atk.length}`);
  if (def.length !== DEPLOY_COUNT) reasons.push(`expected ${DEPLOY_COUNT} defender slots, found ${def.length}`);

  const castleKey = castle ? coordKey(castle.x, castle.y) : '';
  const villageKeys = new Set();
  for (const v of villages) {
    const vk = coordKey(v.x, v.y);
    if (villageKeys.has(vk)) reasons.push(`duplicate village coordinate (${v.x},${v.y})`);
    villageKeys.add(vk);
  }
  const atkKeys = new Set();
  const defKeys = new Set();

  for (const [x, y] of atk) {
    const k = coordKey(x, y);
    if (!inField(x, y)) reasons.push(`attacker deploy out of bounds (${x},${y})`);
    else if (!isFieldDeployable(grid[y][x])) reasons.push(`attacker deploy not passable (${x},${y}) tile=${grid[y][x]}`);
    if (atkKeys.has(k)) reasons.push(`duplicate attacker deploy (${x},${y})`);
    if (k === castleKey) reasons.push(`attacker deploy on castle (${x},${y})`);
    if (villageKeys.has(k)) reasons.push(`attacker deploy on village (${x},${y})`);
    atkKeys.add(k);
  }
  for (const [x, y] of def) {
    const k = coordKey(x, y);
    if (!inField(x, y)) reasons.push(`defender deploy out of bounds (${x},${y})`);
    else if (!isFieldDeployable(grid[y][x])) reasons.push(`defender deploy not passable (${x},${y}) tile=${grid[y][x]}`);
    if (defKeys.has(k)) reasons.push(`duplicate defender deploy (${x},${y})`);
    if (atkKeys.has(k)) reasons.push(`deploy overlap between attacker and defender (${x},${y})`);
    if (k === castleKey) reasons.push(`defender deploy on castle (${x},${y})`);
    if (villageKeys.has(k)) reasons.push(`defender deploy on village (${x},${y})`);
    defKeys.add(k);
  }

  const visited = castle && inField(castle.x, castle.y) ? bfsFieldPassable(grid, castle.x, castle.y) : new Set();
  const unreachableAttackers = [];
  const unreachableDefenders = [];
  const unreachableVillages = [];
  for (const pt of atk) {
    if (!visited.has(coordKey(pt[0], pt[1]))) unreachableAttackers.push(pt);
  }
  for (const pt of def) {
    if (!visited.has(coordKey(pt[0], pt[1]))) unreachableDefenders.push(pt);
  }
  for (const v of villages) {
    const vk = coordKey(v.x, v.y);
    if (!inField(v.x, v.y)) reasons.push(`village out of bounds (${v.x},${v.y})`);
    else if (vk === castleKey) reasons.push(`village on castle (${v.x},${v.y})`);
    else if (!isFieldDeployable(grid[v.y][v.x])) reasons.push(`village not on passable tile (${v.x},${v.y})`);
    else if (!visited.has(vk)) unreachableVillages.push(v);
  }
  if (unreachableAttackers.length) reasons.push(`${unreachableAttackers.length} attacker deploy slot(s) unreachable from castle`);
  if (unreachableDefenders.length) reasons.push(`${unreachableDefenders.length} defender deploy slot(s) unreachable from castle`);
  if (unreachableVillages.length) reasons.push(`${unreachableVillages.length} village(s) unreachable from castle`);

  return {
    ok: reasons.length === 0,
    reachableAttackers: atk.length - unreachableAttackers.length,
    reachableDefenders: def.length - unreachableDefenders.length,
    unreachableAttackers,
    unreachableDefenders,
    unreachableVillages,
    visitedCount: visited.size,
    reasons,
  };
}

// Pick 10 unique deployable tiles inside a bounding box, centered near anchors and preferring reachable passable tiles.
function pickDeploySlots(grid, anchors, box, excludedKeys, preferredSet) {
  const chosen = [];
  const used = new Set(excludedKeys);

  const tryPick = (x, y, requirePreferred) => {
    if (!inField(x, y)) return false;
    if (x < box.x0 || x > box.x1 || y < box.y0 || y > box.y1) return false;
    const k = coordKey(x, y);
    if (used.has(k)) return false;
    if (!isFieldDeployable(grid[y][x])) return false;
    if (requirePreferred && preferredSet && !preferredSet.has(k)) return false;
    used.add(k);
    chosen.push([x, y]);
    return true;
  };

  for (const [ax, ay] of anchors) {
    if (chosen.length >= DEPLOY_COUNT) break;
    if (tryPick(ax, ay, true)) continue;
    // Search expanding Manhattan rings around anchor within the box.
    let found = false;
    for (let r = 1; r <= 6 && !found; r++) {
      for (let dy = -r; dy <= r && !found; dy++) {
        const rem = r - Math.abs(dy);
        const dxs = rem === 0 ? [0] : [-rem, rem];
        for (const dx of dxs) {
          if (tryPick(ax + dx, ay + dy, true)) {
            found = true;
            break;
          }
        }
      }
    }
    if (!found) tryPick(ax, ay, false);
  }

  // Fallback scan inside box (passable tiles first, then clear terrain if needed).
  for (let pass = 0; pass < 2 && chosen.length < DEPLOY_COUNT; pass++) {
    for (let y = box.y0; y <= box.y1 && chosen.length < DEPLOY_COUNT; y++) {
      for (let x = box.x0; x <= box.x1 && chosen.length < DEPLOY_COUNT; x++) {
        const k = coordKey(x, y);
        if (used.has(k)) continue;
        if (pass === 0 && !isFieldDeployable(grid[y][x])) continue;
        if (grid[y][x] === TERRAIN.castle) continue;
        if (!isFieldDeployable(grid[y][x])) grid[y][x] = TERRAIN.plain;
        used.add(k);
        chosen.push([x, y]);
      }
    }
  }
  return chosen;
}

function buildNonPassField(city, approachDir, rng) {
  const grid = makeGrid(FIELD_W, FIELD_H, TERRAIN.plain);
  const terrain = String(city?.terrain ?? 'plain').toLowerCase();
  const tier = String(city?.tier ?? 'county').toLowerCase();
  const horiz = approachDir === 'W' || approachDir === 'E';

  const n1 = createNoise2D(rng);
  const n2 = createNoise2D(rng);
  const phase = rng.next() * Math.PI * 2;

  // Place castle offset toward defender's side (opposite approachDir).
  let castleX;
  let castleY;
  if (approachDir === 'W') {
    castleX = 25 + rng.int(3);
    castleY = 7 + rng.int(5);
  } else if (approachDir === 'E') {
    castleX = 4 + rng.int(3);
    castleY = 7 + rng.int(5);
  } else if (approachDir === 'N') {
    castleX = 13 + rng.int(6);
    castleY = 14 + rng.int(2);
  } else {
    castleX = 13 + rng.int(6);
    castleY = 3 + rng.int(2);
  }

  // Attacker entry focal point on the approach edge.
  const entryX = approachDir === 'W' ? 2 : approachDir === 'E' ? FIELD_W - 3 : Math.floor(FIELD_W / 2);
  const entryY = approachDir === 'N' ? 2 : approachDir === 'S' ? FIELD_H - 3 : Math.floor(FIELD_H / 2);

  if (terrain === 'mountain') {
    // Flanking mountain ridges + interior outcrops + navigable valley paths + foothill forest cover.
    for (let y = 0; y < FIELD_H; y++) {
      for (let x = 0; x < FIELD_W; x++) {
        const edgeDist = horiz ? Math.min(y, FIELD_H - 1 - y) : Math.min(x, FIELD_W - 1 - x);
        const flankDepth = horiz ? 3.4 : 5.4;
        const v1 = n1(x, y, 4.6);
        const v2 = n2(x, y, 5.2);
        if (edgeDist < flankDepth + (v1 - 0.5) * 2.5 || v1 > 0.61) {
          grid[y][x] = TERRAIN.mountain;
        } else if (v2 > 0.56) {
          grid[y][x] = TERRAIN.forest;
        }
      }
    }
    // Carve main valley road and two flanking valley trails.
    carveRoad(grid, entryX, entryY, castleX, castleY, TERRAIN.plain, 1.8, phase, true);
    carveRoad(grid, entryX, entryY, castleX, castleY, TERRAIN.sand, 1.8, phase, false);
    if (horiz) {
      carveRoad(grid, entryX, 5, castleX, Math.max(4, castleY - 3), TERRAIN.plain, 1.2, phase + 1.4, false);
      carveRoad(grid, entryX, 13, castleX, Math.min(14, castleY + 3), TERRAIN.plain, 1.2, phase + 2.8, false);
    } else {
      carveRoad(grid, 9, entryY, Math.max(8, castleX - 5), castleY, TERRAIN.plain, 1.5, phase + 1.4, false);
      carveRoad(grid, 22, entryY, Math.min(23, castleX + 5), castleY, TERRAIN.plain, 1.5, phase + 2.8, false);
    }
    // Add forest cover along mountain foothills.
    for (let y = 1; y < FIELD_H - 1; y++) {
      for (let x = 1; x < FIELD_W - 1; x++) {
        if (grid[y][x] !== TERRAIN.plain) continue;
        const nearMtn = DIRS4.some(([dx, dy]) => grid[y + dy][x + dx] === TERRAIN.mountain);
        if (nearMtn && n2(x + 7, y + 3, 3.8) > 0.54) grid[y][x] = TERRAIN.forest;
      }
    }
  } else if (terrain === 'river') {
    // Winding river channel perpendicular to approach + 2-3 ford/plain crossings + sandy banks.
    const riverCells = new Set();
    if (horiz) {
      const baseX = approachDir === 'W' ? 14 + rng.int(3) : 15 + rng.int(3);
      for (let y = 0; y < FIELD_H; y++) {
        const cx = clamp(Math.round(baseX + Math.sin(y * 0.42 + phase) * 2.2), 10, 21);
        const halfW = n1(cx, y, 4.0) > 0.52 ? 1 : 0;
        for (let x = cx - 1; x <= cx + halfW; x++) {
          if (inField(x, y)) {
            grid[y][x] = TERRAIN.river;
            riverCells.add(coordKey(x, y));
          }
        }
      }
    } else {
      const baseY = approachDir === 'N' ? 8 + rng.int(2) : 9 + rng.int(2);
      for (let x = 0; x < FIELD_W; x++) {
        const cy = clamp(Math.round(baseY + Math.sin(x * 0.30 + phase) * 1.6), 6, 12);
        const extra = n1(x, cy, 4.5) > 0.55 ? 1 : 0;
        for (let y = cy; y <= cy + 1 + extra; y++) {
          if (inField(x, y)) {
            grid[y][x] = TERRAIN.river;
            riverCells.add(coordKey(x, y));
          }
        }
      }
    }
    // Sandy banks adjacent to river + scattered groves away from river.
    for (let y = 0; y < FIELD_H; y++) {
      for (let x = 0; x < FIELD_W; x++) {
        if (grid[y][x] === TERRAIN.river) continue;
        const nearRiver = DIRS4.some(([dx, dy]) => inField(x + dx, y + dy) && riverCells.has(coordKey(x + dx, y + dy)));
        if (nearRiver && n2(x, y, 3.5) > 0.25) {
          grid[y][x] = TERRAIN.sand;
        } else if (!nearRiver && n1(x + 11, y + 5, 5.2) > 0.66) {
          grid[y][x] = TERRAIN.forest;
        }
      }
    }
    // Carve 2-3 ford/plain crossings across the river channel.
    const fordCount = 2 + rng.int(2); // 2 or 3 crossings
    if (horiz) {
      const rows = fordCount === 2 ? [5 + rng.int(2), 12 + rng.int(2)] : [4, 9 + rng.int(2) - 1, 14];
      for (const fy of rows) {
        for (let dy = 0; dy <= 1; dy++) {
          const y = clamp(fy + dy, 2, FIELD_H - 3);
          for (let x = 8; x <= 23; x++) {
            if (grid[y][x] === TERRAIN.river) grid[y][x] = dy === 0 ? TERRAIN.plain : TERRAIN.sand;
          }
        }
      }
    } else {
      const cols = fordCount === 2 ? [10 + rng.int(2), 20 + rng.int(2)] : [8, 15 + rng.int(2), 23];
      for (const fx of cols) {
        for (let dx = 0; dx <= 1; dx++) {
          const x = clamp(fx + dx, 3, FIELD_W - 4);
          for (let y = 5; y <= 15; y++) {
            if (grid[y][x] === TERRAIN.river) grid[y][x] = dx === 0 ? TERRAIN.plain : TERRAIN.sand;
          }
        }
      }
    }
  } else if (terrain === 'forest') {
    // Dense forest patches with clear roads.
    for (let y = 0; y < FIELD_H; y++) {
      for (let x = 0; x < FIELD_W; x++) {
        const v1 = n1(x, y, 4.4);
        const v2 = n2(x, y, 4.2);
        const edge = y <= 1 || y >= FIELD_H - 2 || x <= 1 || x >= FIELD_W - 2;
        if (edge && v2 > 0.72) grid[y][x] = TERRAIN.mountain;
        else if (v1 > 0.43) grid[y][x] = TERRAIN.forest;
      }
    }
    carveRoad(grid, entryX, entryY, castleX, castleY, TERRAIN.plain, 2.0, phase, true);
    carveRoad(grid, entryX, entryY, castleX, castleY, TERRAIN.sand, 2.0, phase, false);
    if (horiz) {
      carveRoad(grid, entryX, castleY < 9 ? 13 : 5, castleX, castleY, TERRAIN.plain, 1.4, phase + 1.9, false);
    } else {
      carveRoad(grid, castleX < 16 ? 22 : 9, entryY, castleX, castleY, TERRAIN.plain, 1.8, phase + 1.9, false);
    }
  } else {
    // Plain (default): open central plain + scattered groves/hills + sandy road.
    for (let y = 0; y < FIELD_H; y++) {
      for (let x = 0; x < FIELD_W; x++) {
        const v1 = n1(x, y, 5.2);
        const v2 = n2(x, y, 4.4);
        const flank = horiz ? (y <= 3 || y >= FIELD_H - 4) : (x <= 5 || x >= FIELD_W - 6);
        if (flank && v2 > 0.65) grid[y][x] = TERRAIN.mountain;
        else if (v1 > 0.63) grid[y][x] = TERRAIN.forest;
      }
    }
    carveRoad(grid, entryX, entryY, castleX, castleY, TERRAIN.sand, 1.6, phase, false);
    if (horiz) {
      carveRoad(grid, entryX, castleY < 9 ? 13 : 5, castleX, castleY, TERRAIN.plain, 1.2, phase + 2.1, false);
    } else {
      carveRoad(grid, castleX < 16 ? 22 : 9, entryY, castleX, castleY, TERRAIN.plain, 1.4, phase + 2.1, false);
    }
  }

  // Cleared defensive apron around the castle (larger for capitals).
  const apronR = tier === 'capital' ? 3 : 2;
  for (let dy = -apronR; dy <= apronR; dy++) {
    for (let dx = -apronR; dx <= apronR; dx++) {
      if (Math.abs(dx) + Math.abs(dy) > apronR + 1) continue;
      const nx = castleX + dx;
      const ny = castleY + dy;
      if (!inField(nx, ny)) continue;
      if (!isFieldDeployable(grid[ny][nx]) || (tier === 'capital' && Math.abs(dx) + Math.abs(dy) <= 2)) {
        grid[ny][nx] = (tier === 'capital' && Math.abs(dx) + Math.abs(dy) === 1) ? TERRAIN.sand : TERRAIN.plain;
      }
    }
  }

  // Guarantee exactly one castle tile.
  grid[castleY][castleX] = TERRAIN.castle;
  const castle = { x: castleX, y: castleY };

  // Determine deployment boxes & formation anchors by approachDir.
  let atkBox;
  let defBox;
  let atkAnchors;
  let defAnchors;
  if (approachDir === 'W') {
    atkBox = { x0: 1, x1: 5, y0: 2, y1: 16 };
    defBox = { x0: 20, x1: 29, y0: 2, y1: 16 };
    atkAnchors = [
      [4, 9], [4, 6], [4, 12], [5, 7], [5, 11],
      [2, 5], [2, 9], [2, 13], [3, 4], [3, 14],
    ];
    defAnchors = [
      [castleX - 2, castleY], [castleX - 2, castleY - 2], [castleX - 2, castleY + 2],
      [castleX - 1, castleY - 3], [castleX - 1, castleY + 3],
      [castleX, castleY - 2], [castleX, castleY + 2],
      [castleX + 1, castleY - 1], [castleX + 1, castleY + 1], [castleX - 3, castleY],
    ];
  } else if (approachDir === 'E') {
    atkBox = { x0: 26, x1: 30, y0: 2, y1: 16 };
    defBox = { x0: 2, x1: 11, y0: 2, y1: 16 };
    atkAnchors = [
      [27, 9], [27, 6], [27, 12], [26, 7], [26, 11],
      [29, 5], [29, 9], [29, 13], [28, 4], [28, 14],
    ];
    defAnchors = [
      [castleX + 2, castleY], [castleX + 2, castleY - 2], [castleX + 2, castleY + 2],
      [castleX + 1, castleY - 3], [castleX + 1, castleY + 3],
      [castleX, castleY - 2], [castleX, castleY + 2],
      [castleX - 1, castleY - 1], [castleX - 1, castleY + 1], [castleX + 3, castleY],
    ];
  } else if (approachDir === 'N') {
    atkBox = { x0: 6, x1: 25, y0: 1, y1: 4 };
    defBox = { x0: 6, x1: 25, y0: 11, y1: 17 };
    atkAnchors = [
      [15, 3], [12, 3], [18, 3], [9, 3], [21, 3],
      [14, 1], [17, 1], [10, 2], [20, 2], [23, 2],
    ];
    defAnchors = [
      [castleX, castleY - 2], [castleX - 2, castleY - 2], [castleX + 2, castleY - 2],
      [castleX - 4, castleY - 1], [castleX + 4, castleY - 1],
      [castleX - 2, castleY], [castleX + 2, castleY],
      [castleX - 1, castleY + 1], [castleX + 1, castleY + 1], [castleX, castleY - 3],
    ];
  } else {
    atkBox = { x0: 6, x1: 25, y0: 14, y1: 17 };
    defBox = { x0: 6, x1: 25, y0: 1, y1: 7 };
    atkAnchors = [
      [15, 15], [12, 15], [18, 15], [9, 15], [21, 15],
      [14, 17], [17, 17], [10, 16], [20, 16], [23, 16],
    ];
    defAnchors = [
      [castleX, castleY + 2], [castleX - 2, castleY + 2], [castleX + 2, castleY + 2],
      [castleX - 4, castleY + 1], [castleX + 4, castleY + 1],
      [castleX - 2, castleY], [castleX + 2, castleY],
      [castleX - 1, castleY - 1], [castleX + 1, castleY - 1], [castleX, castleY + 3],
    ];
  }

  const reachable0 = bfsFieldPassable(grid, castleX, castleY);
  const baseExcluded = new Set([coordKey(castleX, castleY)]);
  const defender = pickDeploySlots(grid, defAnchors, defBox, baseExcluded, reachable0);
  const afterDef = new Set([...baseExcluded, ...defender.map(([x, y]) => coordKey(x, y))]);
  const attacker = pickDeploySlots(grid, atkAnchors, atkBox, afterDef, reachable0);

  // Repair connectivity if any deploy tile is cut off from castle.
  let reachable = bfsFieldPassable(grid, castleX, castleY);
  for (const [x, y] of [...defender, ...attacker]) {
    if (!reachable.has(coordKey(x, y))) {
      carveToConnected(grid, x, y, reachable);
      reachable = bfsFieldPassable(grid, castleX, castleY);
    }
  }

  // Place facility villages on reachable, passable, non-castle, non-deploy tiles.
  const fac = city?.facilities ?? {};
  const wantedKinds = [];
  if (fac.clinic) wantedKinds.push('clinic');
  if (fac.market || fac.riceShop || fac.rice_shop) wantedKinds.push('rice_shop');
  if (fac.weaponShop || fac.weapon_shop) wantedKinds.push('weapon_shop');

  const occupied = new Set([
    coordKey(castleX, castleY),
    ...attacker.map(([x, y]) => coordKey(x, y)),
    ...defender.map(([x, y]) => coordKey(x, y)),
  ]);
  const villages = [];

  for (const kind of wantedKinds) {
    let chosen = null;
    for (const [minCastleDist, minVillageDist] of [[4, 5], [3, 4], [2, 2], [1, 1]]) {
      const candidates = [];
      for (let y = 2; y < FIELD_H - 2; y++) {
        for (let x = 2; x < FIELD_W - 2; x++) {
          const k = coordKey(x, y);
          if (occupied.has(k) || !isFieldDeployable(grid[y][x]) || !reachable.has(k)) continue;
          const dc = Math.abs(x - castleX) + Math.abs(y - castleY);
          if (dc < minCastleDist) continue;
          if (villages.some((v) => Math.abs(x - v.x) + Math.abs(y - v.y) < minVillageDist)) continue;
          candidates.push([x, y]);
        }
      }
      if (candidates.length) {
        chosen = candidates[rng.int(candidates.length)];
        break;
      }
    }
    if (chosen) {
      const [vx, vy] = chosen;
      occupied.add(coordKey(vx, vy));
      villages.push({ kind, x: vx, y: vy });
    }
  }

  return {
    grid,
    castle,
    deploy: { attacker, defender },
    villages,
    chokepoint: null,
  };
}

// Dedicated narrow-corridor chokepoint template for the 9 passes.
function buildPassField(city, approachDir, rng) {
  const isRiverPass = String(city?.terrain ?? 'mountain').toLowerCase() === 'river';
  const barrierTile = isRiverPass ? TERRAIN.river : TERRAIN.mountain;
  const roadTile = isRiverPass ? TERRAIN.sand : TERRAIN.plain;
  const grid = makeGrid(FIELD_W, FIELD_H, barrierTile);
  const n1 = createNoise2D(rng);

  // Corridor width strictly in 2..4.
  const corridorWidth = 2 + rng.int(3);
  const horiz = approachDir === 'W' || approachDir === 'E';

  if (horiz) {
    const mirror = approachDir === 'E';
    const mx = (x) => (mirror ? FIELD_W - 1 - x : x);
    const cy = 8 + rng.int(3); // 8..10
    const y0 = cy - Math.floor(corridorWidth / 2);
    const y1 = y0 + corridorWidth - 1;
    const canonicalBand = [12, 13, 14, 15, 16, 17];

    // Carve attacker staging camp (canonical x: 1..9, y: 3..15) and defender camp (canonical x: 21..30, y: 3..15).
    for (let y = 3; y <= 15; y++) {
      for (let x = 1; x <= 9; x++) {
        const gx = mx(x);
        const v = n1(gx, y, 4.2);
        grid[y][gx] = v > 0.68 ? TERRAIN.forest : v < 0.22 ? TERRAIN.sand : TERRAIN.plain;
      }
      for (let x = 21; x <= 30; x++) {
        const gx = mx(x);
        const v = n1(gx, y, 4.2);
        grid[y][gx] = v > 0.68 ? TERRAIN.forest : v < 0.22 ? TERRAIN.sand : TERRAIN.plain;
      }
    }

    // Tapered funnel shoulders into and out of the narrow pass.
    const funnel = [
      [10, 2], [11, 1],
      [19, 1], [20, 2],
    ];
    for (const [cx, pad] of funnel) {
      const gx = mx(cx);
      const fy0 = clamp(y0 - pad, 3, 15);
      const fy1 = clamp(y1 + pad, 3, 15);
      for (let y = fy0; y <= fy1; y++) {
        grid[y][gx] = (y >= y0 && y <= y1) ? roadTile : TERRAIN.plain;
      }
    }

    // Approach road lines inside camps.
    for (let x = 2; x <= 9; x++) grid[cy][mx(x)] = TERRAIN.sand;
    for (let x = 21; x <= 29; x++) grid[cy][mx(x)] = TERRAIN.sand;

    // Exact narrow corridor across full perpendicular band (canonical x: 12..17).
    for (const bx of canonicalBand) {
      const gx = mx(bx);
      for (let y = y0; y <= y1; y++) {
        grid[y][gx] = (y === cy) ? roadTile : TERRAIN.plain;
      }
    }

    // Fortified gatehouse at canonical x = 18, wedged into the corridor mouth.
    const gateX = mx(18);
    for (let y = y0; y <= y1; y++) {
      grid[y][gateX] = roadTile;
    }
    grid[cy][gateX] = TERRAIN.castle;

    const bandIndices = canonicalBand.map(mx).sort((a, b) => a - b);
    let bandBarriers = 0;
    for (const col of bandIndices) {
      for (let y = 0; y < FIELD_H; y++) {
        if (grid[y][col] === barrierTile) bandBarriers++;
      }
    }
    const barrierRatio = Number((bandBarriers / (bandIndices.length * FIELD_H)).toFixed(4));

    const attacker = [
      [6, cy], [6, 5], [6, 13], [5, 7], [5, 11],
      [3, 4], [3, 6], [3, 12], [3, 14], [2, cy],
    ].map(([x, y]) => [mx(x), y]);

    const defender = [
      [22, cy], [22, 5], [22, 13], [23, 7], [23, 11],
      [26, 4], [26, 6], [26, 12], [26, 14], [28, cy],
    ].map(([x, y]) => [mx(x), y]);

    const castle = { x: gateX, y: cy };
    return {
      grid,
      castle,
      deploy: { attacker, defender },
      villages: [],
      chokepoint: {
        axis: 'x',
        bandIndices,
        corridorWidth,
        barrierRatio,
        gate: { x: castle.x, y: castle.y },
      },
    };
  }

  // Vertical pass orientation ('N' or 'S').
  const mirror = approachDir === 'S';
  const my = (y) => (mirror ? FIELD_H - 1 - y : y);
  const cx = 14 + rng.int(4); // 14..17
  const x0 = cx - Math.floor(corridorWidth / 2);
  const x1 = x0 + corridorWidth - 1;
  const canonicalBand = [6, 7, 8, 9, 10];

  // Attacker camp (canonical y: 1..4, x: 7..24) and defender camp (canonical y: 13..17, x: 7..24).
  for (let x = 7; x <= 24; x++) {
    for (let y = 1; y <= 4; y++) {
      const gy = my(y);
      const v = n1(x, gy, 4.2);
      grid[gy][x] = v > 0.68 ? TERRAIN.forest : v < 0.22 ? TERRAIN.sand : TERRAIN.plain;
    }
    for (let y = 13; y <= 17; y++) {
      const gy = my(y);
      const v = n1(x, gy, 4.2);
      grid[gy][x] = v > 0.68 ? TERRAIN.forest : v < 0.22 ? TERRAIN.sand : TERRAIN.plain;
    }
  }

  // Tapered funnels at canonical y = 5 and y = 12.
  for (const cyRow of [5, 12]) {
    const gy = my(cyRow);
    const fx0 = clamp(x0 - 2, 7, 24);
    const fx1 = clamp(x1 + 2, 7, 24);
    for (let x = fx0; x <= fx1; x++) {
      grid[gy][x] = (x >= x0 && x <= x1) ? roadTile : TERRAIN.plain;
    }
  }

  // Approach road lines inside camps.
  for (let y = 1; y <= 4; y++) grid[my(y)][cx] = TERRAIN.sand;
  for (let y = 13; y <= 17; y++) grid[my(y)][cx] = TERRAIN.sand;

  // Exact narrow corridor across full perpendicular band (canonical y: 6..10).
  for (const by of canonicalBand) {
    const gy = my(by);
    for (let x = x0; x <= x1; x++) {
      grid[gy][x] = (x === cx) ? roadTile : TERRAIN.plain;
    }
  }

  // Fortified gatehouse at canonical y = 11, wedged into the corridor mouth.
  const gateY = my(11);
  for (let x = x0; x <= x1; x++) {
    grid[gateY][x] = roadTile;
  }
  grid[gateY][cx] = TERRAIN.castle;

  const bandIndices = canonicalBand.map(my).sort((a, b) => a - b);
  let bandBarriers = 0;
  for (const row of bandIndices) {
    for (let x = 0; x < FIELD_W; x++) {
      if (grid[row][x] === barrierTile) bandBarriers++;
    }
  }
  const barrierRatio = Number((bandBarriers / (bandIndices.length * FIELD_W)).toFixed(4));

  const cols5 = [9, 12, cx, 19, 22];
  const attacker = [
    ...cols5.map((x) => [x, my(4)]),
    ...cols5.map((x) => [x, my(2)]),
  ];
  const defender = [
    ...cols5.map((x) => [x, my(14)]),
    ...cols5.map((x) => [x, my(16)]),
  ];

  const castle = { x: cx, y: gateY };
  return {
    grid,
    castle,
    deploy: { attacker, defender },
    villages: [],
    chokepoint: {
      axis: 'y',
      bandIndices,
      corridorWidth,
      barrierRatio,
      gate: { x: castle.x, y: castle.y },
    },
  };
}

// Generate a deterministic 32x19 2D battlefield map for any city or pass and approach direction.
export function generateFieldMap(city, { approachDir = 'W' } = {}) {
  const dir = normalizeApproach(approachDir);
  const cityKey = String(city?.key ?? `city_${city?.id ?? 0}`);
  const isPass = Boolean(city?.isPass || city?.tier === 'pass');
  const tier = String(city?.tier ?? (isPass ? 'pass' : 'county'));
  const terrain = String(city?.terrain ?? 'plain');
  const seed = hashKey(`field:${cityKey}:${dir}`);
  const rng = createRng(seed);

  const built = isPass
    ? buildPassField(city, dir, rng)
    : buildNonPassField(city, dir, rng);

  return {
    width: FIELD_W,
    height: FIELD_H,
    seed,
    cityId: city?.id ?? null,
    cityKey,
    tier,
    isPass,
    terrain,
    approachDir: dir,
    grid: built.grid,
    castle: built.castle,
    deploy: built.deploy,
    villages: built.villages,
    chokepoint: built.chokepoint,
  };
}

// Verify 16x10 tactical map spawn validity and plain-army (tile 0) connectivity between spawns.
export function verifyTacticalConnectivity(tmap) {
  const reasons = [];
  if (!tmap || !Array.isArray(tmap.grid) || tmap.grid.length !== TACTICAL_H) {
    return { ok: false, reachableAttackers: 0, reachableDefenders: 0, visitedCount: 0, reasons: ['invalid tactical grid height'] };
  }
  const { grid, attackerSpawn = [], defenderSpawn = [] } = tmap;
  for (let y = 0; y < TACTICAL_H; y++) {
    if (!Array.isArray(grid[y]) || grid[y].length !== TACTICAL_W) {
      reasons.push(`invalid tactical row width at y=${y}`);
      continue;
    }
    for (let x = 0; x < TACTICAL_W; x++) {
      const v = grid[y][x];
      if (!Number.isInteger(v) || v < 0 || v > 5) reasons.push(`invalid tactical tile (${x},${y})=${v}`);
    }
  }
  if (attackerSpawn.length < DEPLOY_COUNT) reasons.push(`attackerSpawn needs >= ${DEPLOY_COUNT}, found ${attackerSpawn.length}`);
  if (defenderSpawn.length < DEPLOY_COUNT) reasons.push(`defenderSpawn needs >= ${DEPLOY_COUNT}, found ${defenderSpawn.length}`);

  const atkKeys = new Set();
  const defKeys = new Set();
  for (const [x, y] of attackerSpawn) {
    const k = coordKey(x, y);
    if (!inTactical(x, y) || x > 4) reasons.push(`attackerSpawn out of cols 0..4: (${x},${y})`);
    else if (grid[y]?.[x] !== TACTICAL_TILE.passable) reasons.push(`attackerSpawn blocked at (${x},${y})`);
    if (atkKeys.has(k)) reasons.push(`duplicate attackerSpawn (${x},${y})`);
    atkKeys.add(k);
  }
  for (const [x, y] of defenderSpawn) {
    const k = coordKey(x, y);
    if (!inTactical(x, y) || x < 11) reasons.push(`defenderSpawn out of cols 11..15: (${x},${y})`);
    else if (grid[y]?.[x] !== TACTICAL_TILE.passable) reasons.push(`defenderSpawn blocked at (${x},${y})`);
    if (defKeys.has(k)) reasons.push(`duplicate defenderSpawn (${x},${y})`);
    if (atkKeys.has(k)) reasons.push(`spawn overlap at (${x},${y})`);
    defKeys.add(k);
  }

  const visited = new Set();
  if (attackerSpawn.length && inTactical(attackerSpawn[0][0], attackerSpawn[0][1]) && grid[attackerSpawn[0][1]]?.[attackerSpawn[0][0]] === TACTICAL_TILE.passable) {
    const queue = [attackerSpawn[0]];
    visited.add(coordKey(attackerSpawn[0][0], attackerSpawn[0][1]));
    let head = 0;
    while (head < queue.length) {
      const [x, y] = queue[head++];
      for (const [dx, dy] of DIRS4) {
        const nx = x + dx;
        const ny = y + dy;
        if (!inTactical(nx, ny)) continue;
        if (grid[ny][nx] !== TACTICAL_TILE.passable) continue;
        const k = coordKey(nx, ny);
        if (visited.has(k)) continue;
        visited.add(k);
        queue.push([nx, ny]);
      }
    }
  }

  const reachableAttackers = attackerSpawn.filter(([x, y]) => visited.has(coordKey(x, y))).length;
  const reachableDefenders = defenderSpawn.filter(([x, y]) => visited.has(coordKey(x, y))).length;
  if (reachableAttackers < attackerSpawn.length) reasons.push('not all attackerSpawn tiles are connected');
  if (reachableDefenders < defenderSpawn.length) reasons.push('not all defenderSpawn tiles are reachable from attackerSpawn');

  return {
    ok: reasons.length === 0,
    reachableAttackers,
    reachableDefenders,
    visitedCount: visited.size,
    reasons,
  };
}

// Generate deterministic 16x10 tactical skirmish maps for all 6 terrains + castle & pass variants.
export function generateTacticalMap(terrainType, { isCastle = false, isPass = false, seed = 1 } = {}) {
  const { name: terrain, id: terrainId } = normalizeTerrain(terrainType);
  const castleMode = Boolean(isCastle || terrainId === TERRAIN.castle);
  const passMode = Boolean(isPass);
  const effectiveSeed = hashKey(`tactical:${terrain}:${castleMode ? 1 : 0}:${passMode ? 1 : 0}:${seed}`);
  const rng = createRng(effectiveSeed);

  const grid = makeGrid(TACTICAL_W, TACTICAL_H, TACTICAL_TILE.passable);
  let chokepoint = null;

  if (passMode) {
    const bandIndices = [6, 7, 8, 9];
    const corridorWidth = 2 + rng.int(2); // 2 or 3 rows wide
    const y0 = corridorWidth === 2 ? 3 + rng.int(3) : 3 + rng.int(2);
    const y1 = y0 + corridorWidth - 1;

    const mainBarrier = terrain === 'river'
      ? TACTICAL_TILE.deep
      : terrain === 'forest'
        ? TACTICAL_TILE.wall
        : TACTICAL_TILE.mountain;
    const gateWall = terrain === 'river' && !castleMode ? TACTICAL_TILE.deep : TACTICAL_TILE.castleWall;

    for (const x of bandIndices) {
      for (let y = 0; y < TACTICAL_H; y++) {
        if (y >= y0 && y <= y1) continue;
        if (castleMode) grid[y][x] = TACTICAL_TILE.castleWall;
        else grid[y][x] = x === 9 ? gateWall : mainBarrier;
      }
    }
    // Flanking approach ledges on col 5 (and gatehouse wings on col 10 outside corridor).
    const flankTile = terrain === 'river' ? TACTICAL_TILE.shallow : mainBarrier;
    for (let y = 0; y < TACTICAL_H; y++) {
      if (y < y0 - 1 || y > y1 + 1) {
        grid[y][5] = flankTile;
        if (!castleMode) grid[y][10] = flankTile;
      }
      if (castleMode && (y < y0 || y > y1)) {
        grid[y][10] = TACTICAL_TILE.castleWall;
      }
    }

    let bandBarriers = 0;
    for (const x of bandIndices) {
      for (let y = 0; y < TACTICAL_H; y++) {
        if (grid[y][x] !== TACTICAL_TILE.passable) bandBarriers++;
      }
    }
    chokepoint = {
      axis: 'x',
      bandIndices,
      corridorWidth,
      barrierRatio: Number((bandBarriers / (bandIndices.length * TACTICAL_H)).toFixed(4)),
    };
  } else if (castleMode) {
    // Siege parapet walls along cols 6..10 with fortified central gate corridor (rows 4..5).
    const wallCoords = [
      [6, 0], [6, 2], [6, 3], [6, 6], [6, 7], [6, 9],
      [7, 3], [8, 3], [9, 3],
      [7, 6], [8, 6], [9, 6],
      [10, 0], [10, 1], [10, 2], [10, 3],
      [10, 6], [10, 7], [10, 8], [10, 9],
    ];
    for (const [x, y] of wallCoords) grid[y][x] = TACTICAL_TILE.castleWall;
    if (terrain === 'river') {
      for (const y of [0, 2, 7, 9]) grid[y][5] = TACTICAL_TILE.shallow;
      grid[3][5] = TACTICAL_TILE.deep;
      grid[6][5] = TACTICAL_TILE.deep;
    } else if (terrain === 'mountain') {
      for (const y of [0, 1, 8, 9]) grid[y][5] = TACTICAL_TILE.mountain;
    } else if (terrain === 'forest') {
      for (const y of [0, 1, 8, 9]) grid[y][5] = TACTICAL_TILE.wall;
    }
  } else if (terrain === 'forest') {
    // Staggered dense tree copses across cols 6..9 leaving winding clearings.
    const shift = rng.int(2);
    const blocks = [
      [6 + shift, 0], [7 + shift, 0],
      [7, 3], [8, 3], [7, 4], [8, 4],
      [7, 6], [8, 6], [7, 7], [8, 7],
      [8 - shift, 9], [9 - shift, 9],
    ];
    for (const [x, y] of blocks) grid[y][x] = TACTICAL_TILE.wall;
  } else if (terrain === 'river') {
    // Vertical stream with deep center, shallow margins, and two passable crossings.
    const bridgeA = 2 + rng.int(2); // 2 or 3
    const bridgeB = 6 + rng.int(2); // 6 or 7
    const shift = rng.int(2);
    for (let y = 0; y < TACTICAL_H; y++) {
      const cx = 7 + ((y + shift) % 3 === 0 ? 1 : 0);
      grid[y][cx] = TACTICAL_TILE.deep;
      grid[y][cx - 1] = TACTICAL_TILE.shallow;
      grid[y][cx + 1] = TACTICAL_TILE.shallow;
    }
    for (const by of [bridgeA, bridgeB]) {
      for (let x = 5; x <= 10; x++) grid[by][x] = TACTICAL_TILE.passable;
    }
  } else if (terrain === 'mountain') {
    // Flanking crags and midfield ridges (tile 2: mountain armies pass, plain armies use valleys).
    const laneA = 2 + rng.int(2);
    const laneB = 6 + rng.int(2);
    for (let y = 0; y < TACTICAL_H; y++) {
      if (y === laneA || y === laneB) continue;
      for (let x = 6; x <= 9; x++) {
        if ((x + y + rng.int(3)) % 2 === 0) grid[y][x] = TACTICAL_TILE.mountain;
      }
    }
    for (const y of [0, 9]) {
      grid[y][5] = TACTICAL_TILE.mountain;
      grid[y][10] = TACTICAL_TILE.mountain;
    }
  } else if (terrain === 'sand') {
    // Open sandy flat with light flanking dunes/rocks on top and bottom edges.
    const ox = 6 + rng.int(2);
    grid[0][ox] = TACTICAL_TILE.mountain;
    grid[0][ox + 1] = TACTICAL_TILE.mountain;
    grid[9][15 - ox] = TACTICAL_TILE.mountain;
    grid[9][14 - ox] = TACTICAL_TILE.mountain;
  }
  // 'plain' remains completely open TACTICAL_TILE.passable (0).

  const attackerSpawn = [
    [1, 4], [2, 2], [2, 4], [2, 6], [2, 7], [3, 1],
    [3, 3], [3, 5], [3, 8], [4, 2], [4, 5], [4, 7],
  ];
  const defenderSpawn = [
    [14, 5], [13, 2], [13, 4], [13, 6], [13, 7], [12, 1],
    [12, 3], [12, 5], [12, 8], [11, 2], [11, 5], [11, 7],
  ];

  // Guarantee all spawn tiles are passable.
  for (const [x, y] of [...attackerSpawn, ...defenderSpawn]) {
    grid[y][x] = TACTICAL_TILE.passable;
  }

  const tmap = {
    width: TACTICAL_W,
    height: TACTICAL_H,
    seed: effectiveSeed,
    terrain,
    terrainId,
    isCastle: castleMode,
    isPass: passMode,
    grid,
    attackerSpawn,
    defenderSpawn,
    chokepoint,
  };

  if (!passMode && !verifyTacticalConnectivity(tmap).ok) {
    for (let x = 4; x <= 11; x++) grid[4][x] = TACTICAL_TILE.passable;
  }

  return tmap;
}

// Scaled unification talent score (SPEC-content.md): adapts cleanly to 237 / 300 / 450+ officers.
export function unificationTalentScore(aliveServing, totalOfficers, ratio = 0.55) {
  const alive = Number(aliveServing);
  const total = Number(totalOfficers);
  const r = Number(ratio);
  if (!Number.isFinite(alive) || !Number.isFinite(total) || !Number.isFinite(r) || total <= 0 || r <= 0 || alive <= 0) {
    return 0;
  }
  return Math.min(100, Math.floor((alive / (total * r)) * 100 + 1e-9));
}

// Scaled talent-depletion failure threshold (SPEC-content.md): max(30, floor(totalOfficers * 0.12)).
export function talentFailureThreshold(totalOfficers, ratio = 0.12, floor = 30) {
  const total = Number(totalOfficers);
  const r = Number(ratio);
  const f = Number.isFinite(Number(floor)) ? Number(floor) : 30;
  if (!Number.isFinite(total) || !Number.isFinite(r) || total <= 0 || r <= 0) return f;
  return Math.max(f, Math.floor(total * r + 1e-9));
}

// Enemy-held pass blocks transit; own-held or unowned (NONE = -1) pass allows entry/capture.
export function isPassBlocking(city, movingFactionId) {
  if (!city) return false;
  const isPass = Boolean(city.isPass || city.tier === 'pass');
  if (!isPass) return false;
  const owner = city.faction !== undefined ? city.faction : (city.init?.faction ?? NONE);
  return owner !== NONE && owner != null && owner !== movingFactionId;
}

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { NONE } from '../src/core/reboot/ruleset.js';
import {
  APPROACH_DIRS,
  FIELD_H,
  FIELD_W,
  TACTICAL_H,
  TACTICAL_TILE,
  TACTICAL_W,
  TERRAIN,
  TERRAIN_NAMES,
  approachFromCoords,
  generateFieldMap,
  generateTacticalMap,
  hashKey,
  isPassBlocking,
  talentFailureThreshold,
  unificationTalentScore,
  verifyFieldConnectivity,
  verifyTacticalConnectivity,
} from '../src/core/reboot/mapgen.js';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const DATA_DIR = resolve(HERE, '../data/reboot');
const loadJson = (rel) => JSON.parse(readFileSync(join(DATA_DIR, rel), 'utf8'));

const meta = loadJson('meta.json');
const cities = loadJson('cities.json');
const factions = loadJson('factions.json');
const officers = loadJson('officers.json');
const scenario = loadJson('scenarios/189_coalition.json');
const cityById = new Map(cities.map((c) => [c.id, c]));
const cityByKey = new Map(cities.map((c) => [c.key, c]));

const PASSABLE_DEPLOY_TILES = new Set([TERRAIN.forest, TERRAIN.sand, TERRAIN.plain]);
const EXPECTED_PASS_KEYS = [
  'tong_guan',
  'hu_lao_guan',
  'hu_guan',
  'ru_xu_kou',
  'wu_guan',
  'bai_di_guan',
  'san_guan',
  'jian_ge',
  'xi_ping_guan',
];

function assertValidFieldMap(city, map, expectedDir) {
  assert.equal(map.width, FIELD_W);
  assert.equal(map.height, FIELD_H);
  assert.equal(map.cityId, city.id);
  assert.equal(map.cityKey, city.key);
  assert.equal(map.tier, city.tier);
  assert.equal(map.isPass, Boolean(city.isPass));
  assert.equal(map.terrain, city.terrain);
  assert.equal(map.approachDir, expectedDir);
  assert.equal(map.grid.length, FIELD_H);

  let castleCount = 0;
  let castlePos = null;
  for (let y = 0; y < FIELD_H; y++) {
    assert.equal(map.grid[y].length, FIELD_W, `${city.key}:${expectedDir} row ${y} width`);
    for (let x = 0; x < FIELD_W; x++) {
      const tile = map.grid[y][x];
      assert.ok(Number.isInteger(tile) && tile >= 0 && tile <= 5, `${city.key}:${expectedDir} invalid tile ${tile} at (${x},${y})`);
      if (tile === TERRAIN.castle) {
        castleCount++;
        castlePos = { x, y };
      }
    }
  }
  assert.equal(castleCount, 1, `${city.key}:${expectedDir} must have exactly 1 castle tile`);
  assert.deepEqual(map.castle, castlePos, `${city.key}:${expectedDir} castle coords match grid`);

  // Villages match city.facilities for non-pass cities, empty for passes
  const villageKeys = new Set();
  if (city.isPass) {
    assert.equal(map.villages.length, 0, `${city.key}:${expectedDir} pass must have 0 villages`);
  } else {
    const expectedKinds = [];
    if (city.facilities?.clinic) expectedKinds.push('clinic');
    if (city.facilities?.market) expectedKinds.push('rice_shop');
    if (city.facilities?.weaponShop) expectedKinds.push('weapon_shop');
    assert.deepEqual(
      map.villages.map((v) => v.kind).sort(),
      expectedKinds.sort(),
      `${city.key}:${expectedDir} villages must match city.facilities`,
    );
    for (const v of map.villages) {
      assert.ok(v.x >= 0 && v.x < FIELD_W && v.y >= 0 && v.y < FIELD_H);
      assert.ok(PASSABLE_DEPLOY_TILES.has(map.grid[v.y][v.x]), `${city.key}:${expectedDir} village on non-passable tile`);
      assert.notDeepEqual({ x: v.x, y: v.y }, map.castle);
      const vk = `${v.x},${v.y}`;
      assert.equal(villageKeys.has(vk), false, `${city.key}:${expectedDir} duplicate village coord`);
      villageKeys.add(vk);
    }
  }

  // Exact 10 unique attacker & 10 unique defender deploy tiles, 0 overlap, passable, never on castle or village
  const atk = map.deploy.attacker;
  const def = map.deploy.defender;
  assert.equal(atk.length, 10, `${city.key}:${expectedDir} attacker deploy count`);
  assert.equal(def.length, 10, `${city.key}:${expectedDir} defender deploy count`);

  const atkSet = new Set();
  const defSet = new Set();
  const castleKey = `${map.castle.x},${map.castle.y}`;
  for (const [x, y] of atk) {
    assert.ok(x >= 0 && x < FIELD_W && y >= 0 && y < FIELD_H);
    assert.ok(PASSABLE_DEPLOY_TILES.has(map.grid[y][x]), `${city.key}:${expectedDir} attacker (${x},${y}) tile=${map.grid[y][x]}`);
    const k = `${x},${y}`;
    assert.equal(atkSet.has(k), false, `${city.key}:${expectedDir} duplicate attacker slot ${k}`);
    assert.notEqual(k, castleKey, `${city.key}:${expectedDir} attacker on castle`);
    assert.equal(villageKeys.has(k), false, `${city.key}:${expectedDir} attacker on village`);
    atkSet.add(k);
  }
  for (const [x, y] of def) {
    assert.ok(x >= 0 && x < FIELD_W && y >= 0 && y < FIELD_H);
    assert.ok(PASSABLE_DEPLOY_TILES.has(map.grid[y][x]), `${city.key}:${expectedDir} defender (${x},${y}) tile=${map.grid[y][x]}`);
    const k = `${x},${y}`;
    assert.equal(defSet.has(k), false, `${city.key}:${expectedDir} duplicate defender slot ${k}`);
    assert.equal(atkSet.has(k), false, `${city.key}:${expectedDir} attacker/defender deploy overlap at ${k}`);
    assert.notEqual(k, castleKey, `${city.key}:${expectedDir} defender on castle`);
    assert.equal(villageKeys.has(k), false, `${city.key}:${expectedDir} defender on village`);
    defSet.add(k);
  }

  // Connectivity guarantee: every attacker & defender deploy slot reaches castle on passable tiles
  const conn = verifyFieldConnectivity(map);
  assert.equal(conn.ok, true, `${city.key}:${expectedDir} connectivity failed: ${conn.reasons.join('; ')}`);
  assert.equal(conn.reachableAttackers, 10);
  assert.equal(conn.reachableDefenders, 10);
}

test('real reboot data sanity: 50 cities (9 passes), 12 factions, 300 officers, connected road graph', () => {
  assert.equal(cities.length, 50);
  assert.equal(factions.length, 12);
  assert.equal(officers.length, 300);
  assert.equal(scenario.id, '189_coalition');

  const passes = cities.filter((c) => c.isPass);
  assert.equal(passes.length, 9);
  assert.deepEqual(passes.map((p) => p.key).sort(), [...EXPECTED_PASS_KEYS].sort());

  // BFS confirms all 50 cities are mutually reachable over roads
  const seen = new Set([cities[0].id]);
  const q = [cities[0].id];
  while (q.length) {
    const id = q.shift();
    for (const nb of cityById.get(id).roads) {
      if (!seen.has(nb)) {
        seen.add(nb);
        q.push(nb);
      }
    }
  }
  assert.equal(seen.size, 50);
});

test('hashKey and approachFromCoords are deterministic and geographically accurate', () => {
  const s1 = hashKey('luo_yang:W');
  const s2 = hashKey('luo_yang:W');
  const s3 = hashKey('luo_yang:E');
  assert.equal(s1, s2);
  assert.notEqual(s1, s3);
  assert.ok(Number.isInteger(s1) && s1 >= 0 && s1 <= 0xffffffff);

  const luoYang = cityByKey.get('luo_yang');
  const changAn = cityByKey.get('chang_an');
  const tongGuan = cityByKey.get('tong_guan');
  const youZhou = cityByKey.get('you_zhou');
  const jiZhou = cityByKey.get('ji_zhou');
  const hanZhong = cityByKey.get('han_zhong');
  const chengDu = cityByKey.get('cheng_du');

  // Luoyang is east of Tongguan; Chang'an is west of Tongguan
  assert.equal(approachFromCoords(luoYang, tongGuan), 'E');
  assert.equal(approachFromCoords(changAn, tongGuan), 'W');
  // Youzhou is north of Jizhou; Jizhou is south of Youzhou
  assert.equal(approachFromCoords(youZhou, jiZhou), 'N');
  assert.equal(approachFromCoords(jiZhou, youZhou), 'S');
  // Hanzhong is northeast (primarily east/north) of Chengdu
  assert.ok(APPROACH_DIRS.includes(approachFromCoords(hanZhong, chengDu)));
});

test('exhaustive 50 cities x all adjacent road directions + all 4 cardinal directions (200 maps) + determinism', () => {
  let roadMapsChecked = 0;
  let cardinalMapsChecked = 0;

  for (const city of cities) {
    // 1. Every real adjacent road neighbor
    for (const nbId of city.roads) {
      const nb = cityById.get(nbId);
      assert.ok(nb, `missing neighbor ${nbId} for ${city.key}`);
      const dir = approachFromCoords(nb, city);
      assert.ok(APPROACH_DIRS.includes(dir));
      const map = generateFieldMap(city, { approachDir: dir });
      assertValidFieldMap(city, map, dir);
      roadMapsChecked++;
    }

    // 2. All 4 cardinal directions (50 * 4 = 200 maps) + strict determinism
    for (const dir of APPROACH_DIRS) {
      const m1 = generateFieldMap(city, { approachDir: dir });
      const m2 = generateFieldMap(city, { approachDir: dir });
      assert.deepEqual(m1, m2, `${city.key}:${dir} must be strictly deterministic`);
      assertValidFieldMap(city, m1, dir);
      cardinalMapsChecked++;
    }
  }

  assert.equal(cardinalMapsChecked, 200);
  assert.ok(roadMapsChecked >= 100, `expected >= 100 directed road pairs, got ${roadMapsChecked}`);
});

test('non-pass cities reflect their terrain tag (plain / mountain / river / forest) in 32x19 grids', () => {
  for (const city of cities.filter((c) => !c.isPass)) {
    const map = generateFieldMap(city, { approachDir: 'W' });
    const counts = [0, 0, 0, 0, 0, 0];
    for (const row of map.grid) for (const t of row) counts[t]++;

    if (city.terrain === 'plain') {
      assert.ok(counts[TERRAIN.plain] >= 250, `${city.key} plain count ${counts[TERRAIN.plain]}`);
      assert.ok(counts[TERRAIN.sand] >= 8, `${city.key} plain should include sandy road`);
    } else if (city.terrain === 'mountain') {
      assert.ok(counts[TERRAIN.mountain] >= 120, `${city.key} mountain count ${counts[TERRAIN.mountain]}`);
      assert.ok(counts[TERRAIN.forest] >= 20, `${city.key} mountain should include forest cover`);
    } else if (city.terrain === 'river') {
      assert.ok(counts[TERRAIN.river] >= 20, `${city.key} river count ${counts[TERRAIN.river]}`);
      assert.ok(counts[TERRAIN.sand] >= 15, `${city.key} river should include sandy banks`);
    } else if (city.terrain === 'forest') {
      assert.ok(counts[TERRAIN.forest] >= 180, `${city.key} forest count ${counts[TERRAIN.forest]}`);
    }
  }
});

test('all 9 pass chokepoints enforce narrow 2-4 corridor, >=0.45 barrier ratio, and barrier cross-section scan', () => {
  const passes = EXPECTED_PASS_KEYS.map((k) => {
    const c = cityByKey.get(k);
    assert.ok(c, `expected pass ${k} in cities.json`);
    return c;
  });

  for (const pass of passes) {
    const expectedBarrier = pass.terrain === 'river' ? TERRAIN.river : TERRAIN.mountain;
    const dirsToCheck = new Set([
      ...pass.roads.map((nbId) => approachFromCoords(cityById.get(nbId), pass)),
      ...APPROACH_DIRS,
    ]);

    for (const dir of dirsToCheck) {
      const map = generateFieldMap(pass, { approachDir: dir });
      assert.equal(map.isPass, true);
      assert.equal(map.villages.length, 0);
      assert.ok(map.chokepoint, `${pass.key}:${dir} missing chokepoint metadata`);

      const cp = map.chokepoint;
      const expectedAxis = dir === 'W' || dir === 'E' ? 'x' : 'y';
      assert.equal(cp.axis, expectedAxis);
      assert.ok(Array.isArray(cp.bandIndices) && cp.bandIndices.length >= 4);
      assert.ok(cp.corridorWidth >= 2 && cp.corridorWidth <= 4, `${pass.key}:${dir} corridorWidth=${cp.corridorWidth}`);
      assert.ok(cp.barrierRatio >= 0.45, `${pass.key}:${dir} barrierRatio=${cp.barrierRatio}`);
      assert.deepEqual(cp.gate, map.castle);

      // Direct cross-section scan of map.grid across every slice in bandIndices
      let totalBandCells = 0;
      let totalBandBarriers = 0;
      for (const idx of cp.bandIndices) {
        const slice = cp.axis === 'x'
          ? Array.from({ length: FIELD_H }, (_, y) => map.grid[y][idx])
          : map.grid[idx];
        const passableIndices = [];
        let barrierCells = 0;
        for (let i = 0; i < slice.length; i++) {
          if (PASSABLE_DEPLOY_TILES.has(slice[i])) passableIndices.push(i);
          else if (slice[i] === expectedBarrier) barrierCells++;
        }
        assert.equal(
          passableIndices.length,
          cp.corridorWidth,
          `${pass.key}:${dir} band slice ${idx} passable width ${passableIndices.length} != ${cp.corridorWidth}`,
        );
        // Passable corridor cells in the slice must be contiguous (no hidden flank bypass)
        assert.equal(
          passableIndices[passableIndices.length - 1] - passableIndices[0] + 1,
          cp.corridorWidth,
          `${pass.key}:${dir} band slice ${idx} corridor is split`,
        );
        assert.equal(
          barrierCells,
          slice.length - cp.corridorWidth,
          `${pass.key}:${dir} band slice ${idx} expected ${slice.length - cp.corridorWidth} barrier tiles (${expectedBarrier}), got ${barrierCells}`,
        );
        totalBandCells += slice.length;
        totalBandBarriers += barrierCells;
      }

      const scannedBandRatio = totalBandBarriers / totalBandCells;
      assert.ok(scannedBandRatio >= 0.45, `${pass.key}:${dir} scanned band ratio ${scannedBandRatio}`);
      assert.ok(Math.abs(scannedBandRatio - cp.barrierRatio) < 1e-3);

      // Whole-map barrier ratio also >= 0.45
      let mapBarriers = 0;
      for (const row of map.grid) for (const t of row) if (t === expectedBarrier) mapBarriers++;
      assert.ok(mapBarriers / (FIELD_W * FIELD_H) >= 0.45, `${pass.key}:${dir} whole-map barrier ratio < 0.45`);
    }
  }
});

test('verifyFieldConnectivity detects broken / deadlocked maps (negative check)', () => {
  const luoYang = cityByKey.get('luo_yang');
  const map = generateFieldMap(luoYang, { approachDir: 'W' });
  assert.equal(verifyFieldConnectivity(map).ok, true);

  // Seal a solid mountain wall across column 15 so attacker cannot reach castle
  for (let y = 0; y < FIELD_H; y++) map.grid[y][15] = TERRAIN.mountain;
  const broken = verifyFieldConnectivity(map);
  assert.equal(broken.ok, false);
  assert.equal(broken.reachableAttackers, 0);
  assert.ok(broken.reasons.length > 0);
});

test('isPassBlocking enforces enemy-held pass blocking, own-held & unowned pass transit, and ignores formal cities', () => {
  // Synthetic checks
  assert.equal(isPassBlocking({ isPass: true, faction: 0 }, 2), true);
  assert.equal(isPassBlocking({ isPass: true, faction: 0 }, 0), false);
  assert.equal(isPassBlocking({ isPass: true, faction: NONE }, 2), false);
  assert.equal(isPassBlocking({ isPass: false, faction: 0 }, 2), false);

  // Real 189_coalition scenario cityControl checks
  const controlByKey = new Map(scenario.cityControl.map((c) => [c.cityKey, c]));
  const tongGuan = controlByKey.get('tong_guan'); // Dong Zhuo (0)
  const huGuan = controlByKey.get('hu_guan'); // Unowned (-1)
  const ruXuKou = controlByKey.get('ru_xu_kou'); // Sun Jian (3)
  const luoYang = controlByKey.get('luo_yang'); // Formal capital, Dong Zhuo (0)

  assert.equal(isPassBlocking(tongGuan, 2), true, 'enemy Dong Zhuo pass blocks Cao Cao');
  assert.equal(isPassBlocking(tongGuan, 0), false, 'own pass does not block Dong Zhuo');
  assert.equal(isPassBlocking(huGuan, 1), false, 'unowned pass allows entry/capture');
  assert.equal(isPassBlocking(huGuan, 2), false, 'unowned pass allows entry/capture for any faction');
  assert.equal(isPassBlocking(ruXuKou, 8), true, 'Sun Jian river pass blocks Yuan Shu');
  assert.equal(isPassBlocking(ruXuKou, 3), false, 'Sun Jian own river pass is open');
  assert.equal(isPassBlocking(luoYang, 2), false, 'non-pass formal city is not a pass blocker');
});

test('16x10 tactical maps cover all 6 terrains + castle & pass variants with valid spawns and connectivity', () => {
  for (let id = 0; id < TERRAIN_NAMES.length; id++) {
    const name = TERRAIN_NAMES[id];
    const byName = generateTacticalMap(name, { seed: 42 });
    const byId = generateTacticalMap(id, { seed: 42 });
    assert.deepEqual(byName, byId, `tactical terrain ${name} and id ${id} must match`);

    for (const opts of [
      { isCastle: false, isPass: false, seed: 11 },
      { isCastle: true, isPass: false, seed: 11 },
      { isCastle: false, isPass: true, seed: 11 },
      { isCastle: true, isPass: true, seed: 11 },
    ]) {
      const tmap = generateTacticalMap(name, opts);
      assert.equal(tmap.width, TACTICAL_W);
      assert.equal(tmap.height, TACTICAL_H);
      assert.equal(tmap.grid.length, TACTICAL_H);
      for (const row of tmap.grid) {
        assert.equal(row.length, TACTICAL_W);
        for (const tile of row) {
          assert.ok(Number.isInteger(tile) && tile >= 0 && tile <= 5);
        }
      }
      assert.ok(tmap.attackerSpawn.length >= 10);
      assert.ok(tmap.defenderSpawn.length >= 10);
      const check = verifyTacticalConnectivity(tmap);
      assert.equal(check.ok, true, `tactical ${name} ${JSON.stringify(opts)} failed: ${check.reasons.join('; ')}`);

      if (opts.isPass) {
        assert.ok(tmap.chokepoint, `pass tactical map ${name} missing chokepoint`);
        assert.ok(tmap.chokepoint.corridorWidth >= 2 && tmap.chokepoint.corridorWidth <= 4);
        assert.ok(tmap.chokepoint.barrierRatio >= 0.45);
        // Cross-section scan of tactical band verifies narrow passable corridor
        for (const col of tmap.chokepoint.bandIndices) {
          let passableCount = 0;
          for (let y = 0; y < TACTICAL_H; y++) {
            if (tmap.grid[y][col] === TACTICAL_TILE.passable) passableCount++;
          }
          assert.equal(passableCount, tmap.chokepoint.corridorWidth, `tactical pass ${name} col ${col}`);
        }
      }
    }
  }

  // Terrain-specific tile presence verification
  const flat = (m) => m.grid.flat();
  assert.ok(flat(generateTacticalMap('forest', { seed: 7 })).includes(TACTICAL_TILE.wall));
  assert.ok(flat(generateTacticalMap('river', { seed: 7 })).includes(TACTICAL_TILE.shallow));
  assert.ok(flat(generateTacticalMap('river', { seed: 7 })).includes(TACTICAL_TILE.deep));
  assert.ok(flat(generateTacticalMap('mountain', { seed: 7 })).includes(TACTICAL_TILE.mountain));
  assert.ok(flat(generateTacticalMap('castle', { seed: 7 })).includes(TACTICAL_TILE.castleWall));
  assert.ok(flat(generateTacticalMap('plain', { isCastle: true, seed: 7 })).includes(TACTICAL_TILE.castleWall));

  // Negative check: sealing a wall across column 7 breaks tactical connectivity
  const plainTmap = generateTacticalMap('plain', { seed: 1 });
  for (let y = 0; y < TACTICAL_H; y++) plainTmap.grid[y][7] = TACTICAL_TILE.wall;
  assert.equal(verifyTacticalConnectivity(plainTmap).ok, false);
});

test('scaled unification talent score and talent-depletion threshold match SPEC-content and scenario rules', () => {
  assert.equal(talentFailureThreshold(300), 36);
  assert.equal(talentFailureThreshold(237), 30);
  assert.equal(talentFailureThreshold(400), 48);
  assert.equal(talentFailureThreshold(450), 54);

  assert.equal(unificationTalentScore(165, 300), 100);
  assert.equal(unificationTalentScore(83, 300), 50);
  assert.equal(unificationTalentScore(250, 300), 100);
  assert.equal(unificationTalentScore(220, 400), 100);
  assert.equal(unificationTalentScore(0, 300), 0);

  // Aligns exactly with game/data/reboot/meta.json and scenarios/189_coalition.json
  assert.equal(
    talentFailureThreshold(officers.length, meta.talentFailureRatio, meta.talentFailureFloor),
    scenario.rules.talentFailureThreshold,
  );
  assert.equal(
    unificationTalentScore(scenario.rules.unificationTalentDenominator, officers.length, meta.unificationTalentRatio),
    100,
  );
});

test('river N/S ford stress test (400 synthetic river cities) and duplicate village check', () => {
  for (let i = 0; i < 200; i++) {
    for (const dir of ['N', 'S']) {
      const fakeCity = {
        id: 1000 + i,
        key: `synth_river_${i}`,
        tier: 'major',
        isPass: false,
        terrain: 'river',
        facilities: { clinic: true, market: true, weaponShop: true },
      };
      const map = generateFieldMap(fakeCity, { approachDir: dir });
      const check = verifyFieldConnectivity(map);
      assert.equal(check.ok, true, `synth_river_${i}:${dir} failed: ${check.reasons.join('; ')}`);
    }
  }
  const sample = generateFieldMap(cities[0], { approachDir: 'W' });
  const dupMap = {
    ...sample,
    villages: [
      { kind: 'clinic', x: 10, y: 9 },
      { kind: 'rice_shop', x: 10, y: 9 },
    ],
  };
  const dupRes = verifyFieldConnectivity(dupMap);
  assert.equal(dupRes.ok, false);
  assert.ok(dupRes.reasons.some((r) => r.includes('duplicate village')));
});

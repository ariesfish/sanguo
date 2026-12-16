#!/usr/bin/env node
// Offline 4-season terrain-only flat strategy map bake pipeline for the 150-scale Reboot ruleset.
// Never touches game/assets/ai/sandtable/flat/; targets game/assets/reboot/flat/ by default (--dest).
//
// Usage:
//   node game/tools/bake_reboot_flat.mjs [--mode=procedural|sandtable] [--dest <dir>] [--render-images] [--format=png|webp] [--only <season>]
//
// Modes:
//   --mode=procedural (default): zero external binary dependency; writes terrain-only 4-season metadata +
//     procedural raster config (board.json) from game/src/china.js (zero baked old 30 cities, zero baked old roads).
//     With --render-images, also renders 4 seasonal 1600x1200 terrain-only images via headless Chromium Canvas 2D
//     when Playwright + Chromium are available locally (optional WebP conversion if cwebp is installed).
//   --mode=sandtable: orchestrates tools/sandtable_deroad.py + tools/bake_strategy_flat.mjs without cities/roads
//     when external 3D sandtable release assets (assets/ai/sandtable/board/albedo.webp) are unpacked locally.

import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import { homedir, tmpdir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { LAND, RIVERS, LAKES, RANGES, plateaus, aridity } from '../src/china.js';
import {
  SEASONS,
  MAP_BOUNDS,
  SEASON_PALETTES,
  projectLonLat,
  unprojectXY,
  layoutCityLabels,
  computeLabelLayout,
} from '../src/reboot/strategy2d.js';

export {
  SEASONS,
  MAP_BOUNDS,
  SEASON_PALETTES,
  projectLonLat,
  unprojectXY,
  layoutCityLabels,
  computeLabelLayout,
};

const HERE = dirname(fileURLToPath(import.meta.url));
const GAME_DIR = resolve(HERE, '..');
const ROOT_DIR = resolve(GAME_DIR, '..');
const CLASSIC_FLAT_DIR = resolve(GAME_DIR, 'assets/ai/sandtable/flat');
const DEFAULT_DEST_DIR = resolve(GAME_DIR, 'assets/reboot/flat');
const SANDTABLE_BOARD_DIR = resolve(GAME_DIR, 'assets/ai/sandtable/board');

export function assertSafeDest(destDir) {
  const resolvedDest = resolve(destDir);
  const rel = relative(CLASSIC_FLAT_DIR, resolvedDest);
  if (rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))) {
    throw new Error(`Refusing to write into classic flat asset directory: ${resolvedDest}`);
  }
  return resolvedDest;
}

function isRealAssetFile(filePath) {
  if (!existsSync(filePath)) return false;
  try {
    const st = statSync(filePath);
    if (!st.isFile() || st.size < 64) return false;
    const head = readFileSync(filePath).subarray(0, 32).toString('utf8');
    if (head.startsWith('version https://git-lfs.')) return false;
    return true;
  } catch {
    return false;
  }
}

function geographyDigest() {
  const h = createHash('sha256');
  h.update(JSON.stringify({
    bounds: MAP_BOUNDS,
    land: LAND.map((p) => p.length),
    rivers: RIVERS.map((r) => [r.key, r.w, r.pts.length]),
    lakes: LAKES.map((l) => [l.key, l.lon, l.lat, l.rx, l.ry]),
    ranges: RANGES.map((r) => [r.key, r.h, r.r, r.pts.length]),
  }));
  return h.digest('hex').slice(0, 16);
}

// Compute terrain elevation/aridity summary samples over MAP_BOUNDS so board.json encodes pure geography metadata.
export function buildProceduralBoardMeta({
  bounds = MAP_BOUNDS,
  seasons = SEASONS,
  images = null,
} = {}) {
  let maxPlateauH = 0;
  let maxAridity = 0;
  for (let lat = bounds.latMin; lat <= bounds.latMax; lat += 1.5) {
    for (let lon = bounds.lonMin; lon <= bounds.lonMax; lon += 1.5) {
      const p = plateaus(lon, lat);
      const a = aridity(lon, lat);
      if (p.h > maxPlateauH) maxPlateauH = p.h;
      if (a > maxAridity) maxAridity = a;
    }
  }

  return {
    schema: 'reboot-flat-board/v1',
    ruleset: 'reboot',
    mode: 'procedural',
    terrainOnly: true,
    bakedCities: false,
    bakedRoads: false,
    size: [bounds.width, bounds.height],
    bounds: { ...bounds },
    seasons: [...seasons],
    palettes: SEASON_PALETTES,
    geography: {
      source: 'src/china.js',
      digest: geographyDigest(),
      landPolygons: LAND.length,
      rivers: RIVERS.map((r) => r.key),
      lakes: LAKES.map((l) => l.key),
      ranges: RANGES.map((r) => r.key),
      maxPlateauHeight: Math.round(maxPlateauH * 1000) / 1000,
      maxAridity: Math.round(maxAridity * 1000) / 1000,
    },
    images: images ?? {},
  };
}

// Auto-locate Playwright (standard require, Homebrew MCP install, or ~/.npm/_npx cache).
export function resolvePlaywright() {
  const require = createRequire(import.meta.url);
  const candidates = [
    'playwright',
    '/opt/homebrew/lib/node_modules/@playwright/mcp/node_modules/playwright',
  ];
  const npxDir = join(homedir(), '.npm', '_npx');
  if (existsSync(npxDir)) {
    try {
      for (const entry of readdirSync(npxDir).sort()) {
        const mod = join(npxDir, entry, 'node_modules', 'playwright');
        if (existsSync(mod)) candidates.push(mod);
      }
    } catch {}
  }
  for (const p of candidates) {
    try {
      const pw = require(p);
      if (pw?.chromium) return { pw, from: p };
    } catch {}
  }
  return null;
}

export function resolveChromiumExecutable() {
  const candidates = [
    process.env.PLAYWRIGHT_BROWSERS_PATH,
    join(homedir(), 'Library', 'Caches', 'ms-playwright'),
    join(homedir(), '.cache', 'ms-playwright'),
  ].filter(Boolean);
  for (const cacheDir of candidates) {
    if (!existsSync(cacheDir)) continue;
    try {
      const dirs = readdirSync(cacheDir)
        .filter((d) => /^chromium-\d+$/.test(d))
        .sort((a, b) => Number(b.split('-')[1]) - Number(a.split('-')[1]));
      for (const d of dirs) {
        const macArm = join(cacheDir, d, 'chrome-mac-arm64', 'Google Chrome for Testing.app', 'Contents', 'MacOS', 'Google Chrome for Testing');
        const macX64 = join(cacheDir, d, 'chrome-mac', 'Chromium.app', 'Contents', 'MacOS', 'Chromium');
        const linux = join(cacheDir, d, 'chrome-linux', 'chrome');
        for (const bin of [macArm, macX64, linux]) {
          if (existsSync(bin)) return bin;
        }
      }
    } catch {}
  }
  return null;
}

async function renderProceduralImagesWithChromium({ destDir, seasons, format = 'png', bounds = MAP_BOUNDS }) {
  const found = resolvePlaywright();
  if (!found) {
    throw new Error('Playwright is not installed locally; omit --render-images or install Playwright to rasterize procedural terrain images.');
  }

  const port = await new Promise((res, rej) => {
    const s = createServer().once('error', rej).listen(0, '127.0.0.1', () => {
      const { port: p } = s.address();
      s.close(() => res(p));
    });
  });
  const baseUrl = `http://127.0.0.1:${port}/game/`;
  const server = spawn(process.env.PYTHON || 'python3', ['game/tools/serve.py', String(port)], {
    cwd: ROOT_DIR,
    stdio: 'ignore',
  });

  let browser = null;
  const written = {};
  try {
    for (let i = 0; ; i++) {
      try { if ((await fetch(baseUrl)).ok) break; } catch {}
      if (i > 100) throw new Error('Local dev server did not start in time');
      await new Promise((r) => setTimeout(r, 100));
    }

    const execPath = resolveChromiumExecutable();
    browser = await found.pw.chromium.launch({
      headless: true,
      ...(execPath ? { executablePath: execPath } : {}),
      args: ['--disable-webgl', '--disable-webgl2'],
    });
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await ctx.newPage();
    await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });

    for (const season of seasons) {
      const b64 = await page.evaluate(async ({ sz, b }) => {
        const mod = await import('/game/src/reboot/strategy2d.js');
        const c = document.createElement('canvas');
        c.width = b.width;
        c.height = b.height;
        const g = c.getContext('2d');
        mod.renderProceduralTerrain(g, sz, b, { doc: document });
        return c.toDataURL('image/png').split(',')[1];
      }, { sz: season, b: bounds });

      const pngPath = join(destDir, `${season}.png`);
      writeFileSync(pngPath, Buffer.from(b64, 'base64'));
      if (format === 'webp') {
        const webpPath = join(destDir, `${season}.webp`);
        execFileSync('cwebp', ['-quiet', '-q', '86', '-m', '6', pngPath, '-o', webpPath]);
        rmSync(pngPath, { force: true });
        written[season] = `${season}.webp`;
      } else {
        written[season] = `${season}.png`;
      }
    }
    return written;
  } finally {
    await browser?.close().catch(() => {});
    server.kill();
  }
}

export async function bakeProcedural({
  dest = DEFAULT_DEST_DIR,
  only = null,
  renderImages = false,
  format = 'png',
  bounds = MAP_BOUNDS,
} = {}) {
  const destDir = assertSafeDest(dest);
  const seasons = only ? SEASONS.filter((s) => s === only) : [...SEASONS];
  if (!seasons.length) {
    throw new Error(`Unknown season "${only}". Expected one of: ${SEASONS.join(', ')}`);
  }
  mkdirSync(destDir, { recursive: true });

  let images = {};
  if (renderImages) {
    images = await renderProceduralImagesWithChromium({ destDir, seasons, format, bounds });
  }

  const meta = buildProceduralBoardMeta({ bounds, seasons, images });
  const boardPath = join(destDir, 'board.json');
  writeFileSync(boardPath, `${JSON.stringify(meta, null, 2)}\n`, 'utf8');
  return { destDir, boardPath, meta, images };
}

export async function bakeSandtable({
  dest = DEFAULT_DEST_DIR,
  boardDir = SANDTABLE_BOARD_DIR,
  only = null,
  ss = 1.5,
} = {}) {
  const destDir = assertSafeDest(dest);
  const srcDir = resolve(boardDir);
  const albedoPath = join(srcDir, 'albedo.webp');
  const lightPath = join(srcDir, 'light.webp');
  const maskPath = join(srcDir, 'mask.png');
  const srcBoardJson = join(srcDir, 'board.json');

  const missing = [albedoPath, lightPath, maskPath, srcBoardJson].filter((p) => !isRealAssetFile(p));
  if (missing.length) {
    throw new Error(
      `Sandtable bake requires unpacked 3D release assets (missing or LFS pointer: ${missing.map((p) => relative(ROOT_DIR, p)).join(', ')}). `
      + 'Unpack the Release asset pack into game/assets/ai/sandtable/board/ before running --mode=sandtable, '
      + 'or run with --mode=procedural (default) for zero-dependency 4-season terrain generation.',
    );
  }

  mkdirSync(destDir, { recursive: true });
  const workDir = mkdtempSync(join(tmpdir(), 'reboot-sandtable-bake-'));
  const deroadDir = join(workDir, 'deroaded');
  const scratchDir = join(workDir, 'scratch');
  mkdirSync(deroadDir, { recursive: true });
  mkdirSync(scratchDir, { recursive: true });

  try {
    // Step 1: Strip baked old roads from albedo/light textures into isolated deroadDir (never mutates classic assets).
    execFileSync(process.env.PYTHON || 'python3', ['-I', join(HERE, 'sandtable_deroad.py'), srcDir, deroadDir], {
      cwd: ROOT_DIR,
      stdio: 'inherit',
    });

    // Step 2: Project deroaded terrain-only albedo/light/mask orthographically onto MAP_BOUNDS for each season
    // (zero 3D city meshes, zero perspective skew, exact lon/lat alignment with strategy2d.js MAP_BOUNDS).
    const seasons = only ? SEASONS.filter((s) => s === only) : [...SEASONS];
    if (!seasons.length) {
      throw new Error(`Unknown season "${only}". Expected one of: ${SEASONS.join(', ')}`);
    }
    const pyScript = `
import json, os, sys
from PIL import Image, ImageEnhance
deroad_dir, src_dir, dest_dir = sys.argv[1], sys.argv[2], sys.argv[3]
bounds = json.loads(sys.argv[4])
seasons = json.loads(sys.argv[5])
board = json.load(open(os.path.join(src_dir, 'board.json')))
albedo = Image.open(os.path.join(deroad_dir, 'albedo.webp')).convert('RGB')
light = Image.open(os.path.join(deroad_dir, 'light.webp')).convert('RGB').resize(albedo.size)
# Orthographic crop matching MAP_BOUNDS lon/lat against classic worldmap toX/toZ extent
x0, x1, z0, z1 = board.get('box', [-12.6, 12.15, -11.5, 11.5])
src_lon0, src_lon1 = x0 / 0.9 + 111.5, x1 / 0.9 + 111.5
src_lat1, src_lat0 = 31.5 - z0, 31.5 - z1
w, h = albedo.size
u0 = max(0, min(w, int(round((bounds['lon0'] - src_lon0) / (src_lon1 - src_lon0) * w))))
u1 = max(u0 + 1, min(w, int(round((bounds['lon1'] - src_lon0) / (src_lon1 - src_lon0) * w))))
v0 = max(0, min(h, int(round((src_lat1 - bounds['lat1']) / (src_lat1 - src_lat0) * h))))
v1 = max(v0 + 1, min(h, int(round((src_lat1 - bounds['lat0']) / (src_lat1 - src_lat0) * h))))
base = Image.blend(albedo, light, 0.28).crop((u0, v0, u1, v1)).resize((bounds['width'], bounds['height']), Image.Resampling.LANCZOS)
tints = {'spring': (1.0, 1.04, 0.96), 'summer': (0.94, 1.06, 0.92), 'autumn': (1.10, 0.97, 0.84), 'winter': (0.94, 0.97, 1.08)}
for sz in seasons:
    r_k, g_k, b_k = tints[sz]
    r, g, b = base.split()
    out = Image.merge('RGB', (
        r.point(lambda p: min(255, int(p * r_k))),
        g.point(lambda p: min(255, int(p * g_k))),
        b.point(lambda p: min(255, int(p * b_k))),
    ))
    out.save(os.path.join(dest_dir, f'{sz}.webp'), 'WEBP', quality=86, method=6)
`;
    execFileSync(
      process.env.PYTHON || 'python3',
      ['-I', '-c', pyScript, deroadDir, srcDir, destDir, JSON.stringify(MAP_BOUNDS), JSON.stringify(seasons)],
      { cwd: ROOT_DIR, stdio: 'inherit' },
    );

    const boardPath = join(destDir, 'board.json');
    const terrainBoard = {
      schema: 'reboot-flat-board/v1',
      ruleset: 'reboot',
      mode: 'sandtable',
      terrainOnly: true,
      bakedCities: false,
      bakedRoads: false,
      size: [MAP_BOUNDS.width, MAP_BOUNDS.height],
      bounds: { ...MAP_BOUNDS },
      seasons,
      images: Object.fromEntries(seasons.map((s) => [s, `${s}.webp`])),
    };
    writeFileSync(boardPath, `${JSON.stringify(terrainBoard, null, 2)}\n`, 'utf8');
    return { destDir, boardPath, meta: terrainBoard };
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
}

function parseCliArgs(argv) {
  const out = {
    mode: 'procedural',
    dest: DEFAULT_DEST_DIR,
    only: null,
    renderImages: false,
    format: 'png',
    ss: 1.5,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--mode=')) out.mode = a.slice('--mode='.length);
    else if (a === '--mode' && argv[i + 1]) out.mode = argv[++i];
    else if (a.startsWith('--dest=')) out.dest = resolve(a.slice('--dest='.length));
    else if (a === '--dest' && argv[i + 1]) out.dest = resolve(argv[++i]);
    else if (a.startsWith('--only=')) out.only = a.slice('--only='.length);
    else if (a === '--only' && argv[i + 1]) out.only = argv[++i];
    else if (a === '--render-images') out.renderImages = true;
    else if (a.startsWith('--format=')) out.format = a.slice('--format='.length);
    else if (a === '--format' && argv[i + 1]) out.format = argv[++i];
    else if (a.startsWith('--ss=')) out.ss = Number(a.slice('--ss='.length));
    else if (a === '--ss' && argv[i + 1]) out.ss = Number(argv[++i]);
  }
  return out;
}

async function main() {
  const opts = parseCliArgs(process.argv.slice(2));
  if (opts.mode === 'procedural') {
    const res = await bakeProcedural(opts);
    console.log(`bake_reboot_flat [procedural]: wrote ${res.boardPath} (seasons: ${res.meta.seasons.join(', ')}, images: ${Object.keys(res.images).length})`);
  } else if (opts.mode === 'sandtable') {
    const res = await bakeSandtable(opts);
    console.log(`bake_reboot_flat [sandtable]: wrote ${res.boardPath} (seasons: ${res.meta.seasons.join(', ')})`);
  } else {
    throw new Error(`Unknown --mode="${opts.mode}". Expected "procedural" or "sandtable".`);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(`bake_reboot_flat error: ${err.message}`);
    process.exit(1);
  });
}

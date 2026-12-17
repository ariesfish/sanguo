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

function runImagingPython(args) {
  const customPy = process.env.PYTHON;
  const check = (cmd, prefixArgs) => {
    try {
      execFileSync(cmd, [...prefixArgs, '-c', 'import numpy, PIL'], { cwd: ROOT_DIR, stdio: 'ignore' });
      return true;
    } catch {
      return false;
    }
  };
  if (customPy && check(customPy, ['-I'])) {
    execFileSync(customPy, ['-I', ...args], { cwd: ROOT_DIR, stdio: 'inherit' });
    return;
  }
  if (check('python3', ['-I'])) {
    execFileSync('python3', ['-I', ...args], { cwd: ROOT_DIR, stdio: 'inherit' });
    return;
  }
  if (check('uv', ['run', '--no-project', '--with', 'numpy', '--with', 'pillow', 'python'])) {
    execFileSync('uv', ['run', '--no-project', '--with', 'numpy', '--with', 'pillow', 'python', ...args], {
      cwd: ROOT_DIR,
      stdio: 'inherit',
    });
    return;
  }
  throw new Error('Sandtable bake requires Python with numpy and Pillow (install them or install uv).');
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
    runImagingPython([join(HERE, 'sandtable_deroad.py'), srcDir, deroadDir]);

    // Step 2: Project deroaded terrain-only albedo/light/mask orthographically onto MAP_BOUNDS for each season
    // (zero 3D city meshes, zero perspective skew, exact lon/lat alignment with strategy2d.js MAP_BOUNDS).
    const seasons = only ? SEASONS.filter((s) => s === only) : [...SEASONS];
    if (!seasons.length) {
      throw new Error(`Unknown season "${only}". Expected one of: ${SEASONS.join(', ')}`);
    }
    const pyScript = `
import json, os, sys
import numpy as np
from PIL import Image, ImageChops, ImageDraw, ImageEnhance, ImageFilter
Image.MAX_IMAGE_PIXELS = None
deroad_dir, src_dir, dest_dir = sys.argv[1], sys.argv[2], sys.argv[3]
bounds = json.loads(sys.argv[4])
seasons = json.loads(sys.argv[5])
board = json.load(open(os.path.join(src_dir, 'board.json')))
albedo = Image.open(os.path.join(deroad_dir, 'albedo.webp')).convert('RGB')
light = Image.open(os.path.join(deroad_dir, 'light.webp')).convert('RGB').resize(albedo.size, Image.Resampling.BILINEAR)
x0, x1, z0, z1 = board.get('box', [-12.6, 12.15, -11.5, 11.5])
sw, sh = albedo.size

def blurf(arr, r):
    top = max(float(arr.max()), 1e-6)
    return np.asarray(
        Image.fromarray(np.clip(arr / top * 255, 0, 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(r)),
        dtype=np.float32,
    ) / 255 * top

def inpaint_mask(im, mask_img, radii, grainy=True):
    m = np.asarray(mask_img, dtype=np.float32) / 255.0
    a = np.asarray(im, dtype=np.float32)
    C = a.shape[2]
    fill = a.copy()
    known = 1.0 - m
    for rad in radii:
        wsum = blurf(known, rad)
        est = np.stack([blurf(fill[..., c] * known, rad) for c in range(C)], -1) / np.maximum(wsum, 1e-4)[..., None]
        ok = (wsum > 0.05) & (known < 0.999)
        fill[ok] = est[ok]
        known = np.maximum(known, ok.astype(np.float32))
    grain = np.zeros_like(a)
    if grainy:
        hf = a - np.stack([blurf(a[..., c], 4) for c in range(C)], -1)
        wide = np.asarray(mask_img.filter(ImageFilter.MaxFilter(9)), dtype=np.float32) / 255.0
        got = np.zeros((a.shape[0], a.shape[1]), bool)
        S = max(24, int(round(0.65 * sw / (x1 - x0))))
        for dx, dy in ((S, 0), (-S, 0), (0, S), (0, -S), (S, S), (-S, -S), (S, -S), (-S, S), (2 * S, 0), (0, 2 * S)):
            take = (np.roll(wide, (dy, dx), (0, 1)) < 0.5) & ~got
            grain[take] = np.roll(hf, (dy, dx), (0, 1))[take]
            got |= take
    soft = blurf(m, 5.0)[..., None]
    out = a * (1.0 - soft) + np.clip(fill + grain * 0.75, 0, 255) * soft
    return Image.fromarray(np.clip(out, 0, 255).astype(np.uint8), 'RGB')

# Paint out the 31 baked classic city pads AND wider road footprints so reboot's 50 cities + 9 passes sit on clean terrain.
M = Image.new('L', (sw, sh), 0)
draw = ImageDraw.Draw(M)
tier_pad = {'capital': 0.92, 'major': 0.72, 'county': 0.56}
for c in board.get('cities', []):
    rad_w = tier_pad.get(c.get('tier', 'county'), 0.60)
    cx = (c['x'] - x0) / (x1 - x0) * sw
    cz = (c['z'] - z0) / (z1 - z0) * sh
    rx = rad_w * sw / (x1 - x0)
    rz = rad_w * sh / (z1 - z0)
    draw.ellipse([cx - rx, cz - rz, cx + rx, cz + rz], fill=255)
road_w = max(8, int(round(0.24 * sw / (x1 - x0))))
for r in board.get('roads', []):
    pts = np.array(r['p'], dtype=np.float64).reshape(-1, 3)
    xy = [((px - x0) / (x1 - x0) * sw, (pz - z0) / (z1 - z0) * sh) for px, _, pz in pts]
    draw.line(xy, fill=255, width=road_w, joint='curve')
    for q in xy:
        draw.ellipse([q[0] - road_w / 2, q[1] - road_w / 2, q[0] + road_w / 2, q[1] + road_w / 2], fill=255)

clean_albedo = inpaint_mask(albedo, M, radii=(18, 42, 85), grainy=True)
clean_light = inpaint_mask(light, M, radii=(24, 56, 100), grainy=False)

# Compose clean relief lighting over clean terrain albedo
lit = ImageChops.multiply(clean_albedo, clean_light)
base_full = Image.blend(clean_albedo, lit, 0.45)
base_full = ImageEnhance.Brightness(base_full).enhance(1.18)
base_full = ImageEnhance.Contrast(base_full).enhance(1.04)

# Softly blend sea areas from height.bin (two <u2 planes: sculpted heights over board['h'], then game heights over board['h0'])
gnx, gnz = board.get('grid', [413, 346])
sea_y = float(board.get('sea', 0.14))
h_lo, h_hi = board.get('h', [0.0, 2.5])
h_u16 = np.fromfile(os.path.join(src_dir, 'height.bin'), dtype='<u2')
if h_u16.size >= gnx * gnz:
    h_grid = h_lo + (h_u16[:gnx * gnz].reshape((gnz, gnx)).astype(np.float32) / 65535.0) * (h_hi - h_lo)
    h_norm = np.clip((h_grid - h_lo) / max(float(h_hi - h_lo), 1e-4), 0.0, 1.0)
    h_img = Image.fromarray((h_norm * 255.0).astype(np.uint8), 'L')
    h_full = h_lo + (np.asarray(h_img.resize((sw, sh), Image.Resampling.BILINEAR), dtype=np.float32) / 255.0) * (h_hi - h_lo)
    sea_mask = np.clip((sea_y + 0.025 - h_full) / 0.04, 0.0, 1.0)
else:
    sea_mask = np.zeros((sh, sw), dtype=np.float32)

# Exact affine projection matching strategy2d.js project(lon, lat) -> MAP_BOUNDS (0..width, 0..height)
src_lon0, src_lon1 = x0 / 0.9 + 111.5, x1 / 0.9 + 111.5
src_lat1, src_lat0 = 31.5 - z0, 31.5 - z1
lon_min, lon_max = bounds['lonMin'], bounds['lonMax']
lat_min, lat_max = bounds['latMin'], bounds['latMax']
out_w, out_h = int(bounds['width']), int(bounds['height'])

xs = (np.arange(out_w, dtype=np.float64) + 0.5) / out_w
ys = (np.arange(out_h, dtype=np.float64) + 0.5) / out_h
lons = lon_min + xs * (lon_max - lon_min)
lats = lat_max - ys * (lat_max - lat_min)
u_raw = (lons - src_lon0) / (src_lon1 - src_lon0) * (sw - 1)
v_raw = (src_lat1 - lats) / (src_lat1 - src_lat0) * (sh - 1)
u = np.clip(u_raw, 0, sw - 1)
v = np.clip(v_raw, 0, sh - 1)

def resample_arr(arr):
    u0 = np.floor(u).astype(np.int32)
    u1 = np.minimum(u0 + 1, sw - 1)
    v0 = np.floor(v).astype(np.int32)
    v1 = np.minimum(v0 + 1, sh - 1)
    du = (u - u0).astype(np.float32)[None, :, None] if arr.ndim == 3 else (u - u0).astype(np.float32)[None, :]
    dv = (v - v0).astype(np.float32)[:, None, None] if arr.ndim == 3 else (v - v0).astype(np.float32)[:, None]
    c00 = arr[v0[:, None], u0[None, :]]
    c10 = arr[v0[:, None], u1[None, :]]
    c01 = arr[v1[:, None], u0[None, :]]
    c11 = arr[v1[:, None], u1[None, :]]
    return (c00 * (1 - du) + c10 * du) * (1 - dv) + (c01 * (1 - du) + c11 * du) * dv

rgb = resample_arr(np.asarray(base_full, dtype=np.float32))
sea_out = resample_arr(sea_mask)
# Softly blur sea_out for seamless coastline/border blending (eliminates sharp rectangular margin seam near Liaodong).
sea_soft = np.asarray(
    Image.fromarray(np.clip(sea_out * 255.0, 0, 255).astype(np.uint8), 'L').filter(ImageFilter.GaussianBlur(18)),
    dtype=np.float32,
) / 255.0

# Smoothly feather outside-box margins (avoiding edge-pixel stretch streaks)
in_u = np.clip(np.minimum(u_raw / 36.0, (sw - 1 - u_raw) / 36.0), 0.0, 1.0)[None, :]
in_v = np.clip(np.minimum(v_raw / 36.0, (sh - 1 - v_raw) / 36.0), 0.0, 1.0)[:, None]
inside_w = (in_u * in_v)[..., None]

# Latitude snow gradient for winter northern plains & highlands (visual seasonal distinction)
lat_grid = lats[:, None].astype(np.float32)
winter_snow_k = np.clip((lat_grid - 32.5) / 9.5, 0.0, 1.0) * (1.0 - sea_out) * 0.42
winter_snow_col = np.array([218, 224, 232], dtype=np.float32)[None, None, :]

# Subtle cartographic paper tinting per season (desaturated slightly so dynamic 50 cities/roads/labels pop cleanly)
season_cfg = {
    'spring': {'tint': (0.98, 1.04, 0.94), 'sat': 0.80, 'sea': np.array([29, 50, 62], dtype=np.float32), 'margin': np.array([58, 66, 50], dtype=np.float32)},
    'summer': {'tint': (0.91, 1.07, 0.90), 'sat': 0.84, 'sea': np.array([24, 46, 59], dtype=np.float32), 'margin': np.array([50, 63, 46], dtype=np.float32)},
    'autumn': {'tint': (1.13, 0.96, 0.80), 'sat': 0.80, 'sea': np.array([28, 46, 56], dtype=np.float32), 'margin': np.array([76, 63, 46], dtype=np.float32)},
    'winter': {'tint': (0.95, 0.98, 1.06), 'sat': 0.50, 'sea': np.array([25, 41, 53], dtype=np.float32), 'margin': np.array([86, 92, 96], dtype=np.float32)},
}

for sz in seasons:
    cfg = season_cfg[sz]
    sea_k = sea_out[..., None]
    sea_border_k = sea_soft[..., None]
    land_toned = rgb * np.array(cfg['tint'], dtype=np.float32)[None, None, :]
    lum = (0.299 * land_toned[..., 0] + 0.587 * land_toned[..., 1] + 0.114 * land_toned[..., 2])[..., None]
    land_toned = lum + (land_toned - lum) * cfg['sat']
    if sz == 'winter':
        sk = winter_snow_k[..., None]
        land_toned = land_toned * (1.0 - sk) + winter_snow_col * sk
    margin_col = cfg['margin'][None, None, :] * (1.0 - sea_border_k) + cfg['sea'][None, None, :] * sea_border_k
    composed = land_toned * (1.0 - sea_k * 0.85) + cfg['sea'][None, None, :] * (sea_k * 0.85)
    composed = composed * inside_w + margin_col * (1.0 - inside_w)
    out = Image.fromarray(np.clip(composed, 0, 255).astype(np.uint8), 'RGB')
    out.save(os.path.join(dest_dir, f'{sz}.webp'), 'WEBP', quality=86, method=6)
`;
    runImagingPython(['-c', pyScript, deroadDir, srcDir, destDir, JSON.stringify(MAP_BOUNDS), JSON.stringify(seasons)]);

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

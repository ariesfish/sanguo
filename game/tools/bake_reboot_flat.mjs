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
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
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

  const seasons = only ? SEASONS.filter((s) => s === only) : [...SEASONS];
  if (!seasons.length) {
    throw new Error(`Unknown season "${only}". Expected one of: ${SEASONS.join(', ')}`);
  }

  mkdirSync(destDir, { recursive: true });
  const workDir = mkdtempSync(join(tmpdir(), 'reboot-sandtable-bake-'));
  const deroadDir = join(workDir, 'deroaded');
  const cleanDir = join(workDir, 'cleaned');
  const scratchDir = join(workDir, 'scratch');
  mkdirSync(deroadDir, { recursive: true });
  mkdirSync(cleanDir, { recursive: true });
  mkdirSync(scratchDir, { recursive: true });

  let server = null;
  let browser = null;
  try {
    // Step 1: Strip baked old roads and 31 old city earth pads from albedo, light, and vegetation mask (never mutates classic assets).
    runImagingPython([join(HERE, 'sandtable_deroad.py'), srcDir, deroadDir]);

    const cleanScript = `
import json, os, sys
import numpy as np
from PIL import Image, ImageDraw, ImageFilter
Image.MAX_IMAGE_PIXELS = None
deroad_dir, src_dir, out_dir = sys.argv[1], sys.argv[2], sys.argv[3]
board = json.load(open(os.path.join(src_dir, 'board.json')))
albedo = Image.open(os.path.join(deroad_dir, 'albedo.webp')).convert('RGB')
light = Image.open(os.path.join(deroad_dir, 'light.webp')).convert('RGB').resize(albedo.size, Image.Resampling.BILINEAR)
mask_tex = Image.open(os.path.join(deroad_dir, 'mask.png')).convert('RGB').resize(albedo.size, Image.Resampling.BILINEAR)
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

inpaint_mask(albedo, M, radii=(18, 42, 85), grainy=True).save(os.path.join(out_dir, 'albedo.webp'), quality=90, method=6)
inpaint_mask(light, M, radii=(24, 56, 100), grainy=False).save(os.path.join(out_dir, 'light.webp'), quality=92, method=6)
mk = inpaint_mask(mask_tex, M, radii=(16, 36, 72), grainy=False).convert('RGBA')
mk.putalpha(255)
mk.save(os.path.join(out_dir, 'mask.png'), optimize=True)
`;
    runImagingPython(['-c', cleanScript, deroadDir, srcDir, cleanDir]);

    // Step 2: Photograph the classic 3D HD-2D sandtable from a frameless top-down quasi-ortho camera
    // with cleaned terrain textures and classic city meshes, frame rails, and wisps hidden.
    const srcBoard = JSON.parse(readFileSync(srcBoardJson, 'utf8'));
    const srcBox = srcBoard.box ?? [-12.6, 12.15, -11.5, 11.5];
    const EDGE_INSET = 0.08;
    const bx0 = srcBox[0] + EDGE_INSET;
    const bx1 = srcBox[1] - EDGE_INSET;
    const bz0 = srcBox[2] + EDGE_INSET;
    const bz1 = srcBox[3] - EDGE_INSET;
    const spanX = bx1 - bx0;
    const spanZ = bz1 - bz0;
    const midX = (bx0 + bx1) * 0.5;
    const midZ = (bz0 + bz1) * 0.5;

    const rebootCities = JSON.parse(readFileSync(join(GAME_DIR, 'data', 'reboot', 'cities.json'), 'utf8'));
    const OUT_W = 2600;
    const OUT_H = Math.round(OUT_W * (spanZ / spanX));
    const FRAME = [OUT_W, OUT_H];
    const SEASON_MONTHS = { spring: 1, summer: 3, autumn: 8, winter: 10 };

    const port = await new Promise((res, rej) => {
      const s = createServer().once('error', rej).listen(0, '127.0.0.1', () => {
        const { port: p } = s.address();
        s.close(() => res(p));
      });
    });
    const url = `http://127.0.0.1:${port}/game/?ruleset=classic&mute`;
    server = spawn(process.env.PYTHON || 'python3', ['game/tools/serve.py', String(port)], {
      cwd: ROOT_DIR,
      stdio: 'ignore',
    });

    for (let i = 0; ; i++) {
      try { if ((await fetch(url)).ok) break; } catch {}
      if (i > 100) throw new Error('dev server failed to start for sandtable bake');
      await new Promise((r) => setTimeout(r, 100));
    }

    // headless.mjs throws at import time when Playwright lives only in the npx cache: fall back to resolvePlaywright().
    let headlessMod = null;
    try { headlessMod = await import('./headless.mjs'); } catch {}
    try {
      if (!headlessMod) throw new Error('headless.mjs unavailable');
      browser = await headlessMod.launchChrome(url, ['--disable-gpu-watchdog']);
    } catch {
      const pwFound = resolvePlaywright();
      if (!pwFound) throw new Error('Playwright is required for sandtable Chromium photograph');
      const execPath = resolveChromiumExecutable();
      const angle = process.platform === 'darwin' ? ['--use-angle=metal'] : [];
      const offline = headlessMod?.offlineArgs
        ? headlessMod.offlineArgs(url)
        : ['--no-pings', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1'];
      browser = await pwFound.pw.chromium.launch({
        headless: true,
        executablePath: execPath || undefined,
        args: ['--mute-audio', ...angle, '--enable-gpu', '--ignore-gpu-blocklist', '--disable-gpu-watchdog', ...offline],
      });
    }

    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    await context.route(/\/assets\/ai\/sandtable\/board\/(albedo\.webp|light\.webp|mask\.png)(\?.*)?$/, async (route) => {
      const u = route.request().url();
      const fname = u.includes('albedo.webp') ? 'albedo.webp' : u.includes('light.webp') ? 'light.webp' : 'mask.png';
      const ctype = fname.endsWith('.png') ? 'image/png' : 'image/webp';
      await route.fulfill({ status: 200, contentType: ctype, body: readFileSync(join(cleanDir, fname)) });
    });

    const page = await context.newPage();
    page.on('pageerror', (err) => console.error('bake page error:', err.message));
    await page.goto(url, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.__game?.debug && window.__game?.strategy, null, { timeout: 120000 });

    const ssChosen = await page.evaluate(([W, H, targetSs, boxInfo]) => {
      const { strategy, debug: { renderer, post, show } } = window.__game;
      show('strategy');
      renderer.setAnimationLoop(null);
      renderer.domElement.addEventListener('webglcontextlost', () => { window.__contextLost = true; });
      post.setQuality({ ao: 'auto', msaa: false });
      renderer.setPixelRatio(1);

      let activeSs = targetSs;
      for (const candidateSs of [targetSs, 1.25, 1.0]) {
        const sw = Math.round(W * candidateSs);
        const sh = Math.round(H * candidateSs);
        renderer.setSize(sw, sh, false);
        post.setSize(sw, sh);
        const gl = renderer.getContext();
        if (gl && gl.drawingBufferWidth === sw && gl.drawingBufferHeight === sh) {
          activeSs = candidateSs;
          break;
        }
      }
      post.setProfile('strategy');
      post.setDof({ strength: 0, band: 1 });
      const gradePass = post.composer.passes.find((p) => p.uniforms?.vignette);
      if (gradePass?.uniforms) {
        gradePass.uniforms.vignette.value = 0;
        gradePass.uniforms.grain.value = 0;
        gradePass.uniforms.sat.value = 0.90;
        gradePass.uniforms.warmth.value = 0.016;
        gradePass.uniforms.contrast.value = 1.04;
        if (gradePass.uniforms.shadowTint?.value?.setRGB) {
          gradePass.uniforms.shadowTint.value.setRGB(0.005, 0.008, 0.036);
        }
      }
      renderer.localClippingEnabled = true;

      const SW = Math.round(W * activeSs);
      const SH = Math.round(H * activeSs);
      const copy = () => {
        const c = new OffscreenCanvas(SW, SH);
        c.getContext('2d').drawImage(renderer.domElement, 0, 0);
        return c;
      };

      const hideClassicCitiesAndFrame = () => {
        const cityMats = new Set();
        for (const tier of ['capital', 'major', 'county', 'pass']) {
          for (const item of (strategy.world.cityModel?.(tier) ?? [])) {
            if (item?.mat) cityMats.add(item.mat);
          }
        }
        const cityPositions = (strategy.world.cities ?? []).map((c) => c.pos);
        for (const obj of strategy.scene.children) {
          if (obj.isMesh && obj.geometry?.type === 'BoxGeometry') {
            obj.visible = false;
            continue;
          }
          if (obj.isMesh && cityMats.has(obj.material)) {
            obj.visible = false;
            continue;
          }
          if (obj.isMesh && !obj.isInstancedMesh && obj.material?.isMeshStandardMaterial
            && !obj.material.map && obj.material.color?.getHex?.() === 0x4a3826) {
            obj.visible = false;
            continue;
          }
          if (obj.isGroup && cityPositions.some((p) => p && Math.hypot(obj.position.x - p.x, obj.position.z - p.z) < 0.08)) {
            obj.visible = false;
          }
        }
        if (strategy.world?.table) strategy.world.table.visible = false;
        for (const ch of strategy.camera.children) ch.visible = false;
      };

      const setupTopDownCamera = () => {
        const cam = strategy.camera;
        const fovDeg = 2.0;
        const halfFovRad = (fovDeg * Math.PI) / 360;
        const camDist = (boxInfo.spanZ * 0.5) / Math.tan(halfFovRad);
        const refY = 0.25;
        cam.fov = fovDeg;
        cam.aspect = W / H;
        cam.near = Math.max(1, camDist - 35);
        cam.far = camDist + 35;
        cam.up.set(0, 0, -1); // North (-Z) strictly up, avoids lookAt gimbal lock
        cam.position.set(boxInfo.midX, refY + camDist, boxInfo.midZ);
        cam.lookAt(boxInfo.midX, refY, boxInfo.midZ);
        cam.updateProjectionMatrix();
        cam.updateMatrixWorld(true);
        post.setFocus(camDist);
      };

      const relaxCityCoords = (cities, rawPts, tintAt) => {
        const nodes = cities.map((c, i) => {
          const [x0, y0, wz] = rawPts[i];
          return {
            key: c.key,
            tier: c.tier ?? (c.isPass ? 'pass' : 'county'),
            isPass: Boolean(c.isPass || c.tier === 'pass'),
            x0,
            y0,
            x: x0,
            y: y0,
            wz,
            origLand: tintAt(x0, y0).land === 1,
          };
        });

        const minPairDist = (arr) => {
          let best = Infinity;
          for (let i = 0; i < arr.length; i++) {
            for (let j = i + 1; j < arr.length; j++) {
              const d = Math.hypot(arr[i].x - arr[j].x, arr[i].y - arr[j].y);
              if (d < best) best = d;
            }
          }
          return best;
        };
        const minBefore = minPairDist(nodes);

        const targetDist = (a, b) => {
          if (a.tier === 'capital' || b.tier === 'capital') return 118;
          if (a.isPass || b.isPass || a.tier === 'major' || b.tier === 'major') return 108;
          return 100;
        };
        const MAX_SHIFT = 44;
        const MARGIN = 56;

        for (let iter = 0; iter < 50; iter++) {
          const fx = new Float64Array(nodes.length);
          const fy = new Float64Array(nodes.length);
          for (let i = 0; i < nodes.length; i++) {
            for (let j = i + 1; j < nodes.length; j++) {
              const dx = nodes[i].x - nodes[j].x;
              const dy = nodes[i].y - nodes[j].y;
              const dist = Math.hypot(dx, dy);
              const req = targetDist(nodes[i], nodes[j]);
              if (dist < req) {
                const ux = dist > 1e-4 ? dx / dist : Math.cos(i * 1.7 + j);
                const uy = dist > 1e-4 ? dy / dist : Math.sin(i * 1.7 + j);
                const push = (req - dist) * 0.45;
                fx[i] += ux * push;
                fy[i] += uy * push;
                fx[j] -= ux * push;
                fy[j] -= uy * push;
              }
            }
          }
          for (let i = 0; i < nodes.length; i++) {
            const n = nodes[i];
            fx[i] += 0.06 * (n.x0 - n.x);
            fy[i] += 0.06 * (n.y0 - n.y);

            let stepScale = 1.0;
            for (let attempt = 0; attempt < 5; attempt++) {
              let nx = n.x + fx[i] * stepScale;
              let ny = n.y + fy[i] * stepScale;
              const sdx = nx - n.x0;
              const sdy = ny - n.y0;
              const sdist = Math.hypot(sdx, sdy);
              if (sdist > MAX_SHIFT) {
                nx = n.x0 + (sdx / sdist) * MAX_SHIFT;
                ny = n.y0 + (sdy / sdist) * MAX_SHIFT;
              }
              nx = Math.max(MARGIN, Math.min(W - MARGIN, nx));
              ny = Math.max(MARGIN, Math.min(H - MARGIN, ny));
              if (!n.origLand || tintAt(nx, ny).land === 1) {
                n.x = nx;
                n.y = ny;
                break;
              }
              stepScale *= 0.5;
            }
          }
        }
        return { nodes, minBefore, minAfter: minPairDist(nodes) };
      };

      window.__shootReboot = async ({ month, cities, bounds }) => {
        const view = strategy.bakeView({ month, size: [W, H] });
        const woodsBySeason = month < 3
          ? [0.32, 0.40, 0.23]
          : month < 6
            ? [0.28, 0.40, 0.23]
            : month < 9
              ? [0.54, 0.39, 0.16]
              : [0.40, 0.38, 0.24];
        strategy.world?.uWoodsFloor?.value?.setRGB?.(...woodsBySeason);
        hideClassicCitiesAndFrame();
        setupTopDownCamera();

        renderer.setClearColor('#16212e', 1);
        post.render();
        const rawShot = copy();

        const pic = new OffscreenCanvas(W, H);
        const pg = pic.getContext('2d');
        pg.imageSmoothingQuality = 'high';
        pg.drawImage(rawShot, 0, 0, SW, SH, 0, 0, W, H);
        const png = await new Promise(async (res) => {
          const r = new FileReader();
          r.onload = () => res(r.result.split(',')[1]);
          r.readAsDataURL(await pic.convertToBlob({ type: 'image/png' }));
        });

        const round1 = (v) => Math.round(v * 10) / 10;
        const toX = (lon) => (lon - 111.5) * 0.9;
        const toZ = (lat) => -(lat - 31.5);

        const rawPts = cities.map((c) => {
          const wx = toX(c.lon);
          const wz = toZ(c.lat);
          const wy = Math.max(0.14, strategy.world.heightAt(wx, wz));
          const [px, py] = view.project(wx, wy, wz);
          return [px, py, wz];
        });

        const relaxed = relaxCityCoords(cities, rawPts, view.tintAt);
        const cityCoords = {};
        for (const n of relaxed.nodes) {
          cityCoords[n.key] = [round1(n.x), round1(n.y), round1(n.wz)];
        }

        const cols = 33;
        const rows = 27;
        const gridPts = [];
        for (let r = 0; r < rows; r++) {
          const lat = bounds.latMax - (r / (rows - 1)) * (bounds.latMax - bounds.latMin);
          for (let col = 0; col < cols; col++) {
            const lon = bounds.lonMin + (col / (cols - 1)) * (bounds.lonMax - bounds.lonMin);
            const wx = toX(lon);
            const wz = toZ(lat);
            const wy = Math.max(0.14, strategy.world.heightAt(wx, wz));
            const [px, py] = view.project(wx, wy, wz);
            gridPts.push(round1(px), round1(py));
          }
        }

        const lw = 240;
        const lh = 220;
        const rle = [];
        let curVal = -1;
        let curRun = 0;
        for (let j = 0; j < lh; j++) {
          const py = ((j + 0.5) / lh) * H;
          for (let i = 0; i < lw; i++) {
            const px = ((i + 0.5) / lw) * W;
            const val = view.tintAt(px, py).land ? 1 : 0;
            if (val === curVal) {
              curRun++;
            } else {
              if (curRun > 0) rle.push(curVal, curRun);
              curVal = val;
              curRun = 1;
            }
          }
        }
        if (curRun > 0) rle.push(curVal, curRun);

        return {
          png,
          lost: Boolean(window.__contextLost),
          minDistBefore: round1(relaxed.minBefore),
          minDistAfter: round1(relaxed.minAfter),
          meta: {
            size: [W, H],
            bounds: { ...bounds, x0: 0, y0: 0, x1: W, y1: H },
            cityCoords,
            projectionGrid: {
              cols,
              rows,
              lonMin: bounds.lonMin,
              lonMax: bounds.lonMax,
              latMin: bounds.latMin,
              latMax: bounds.latMax,
              pts: gridPts,
            },
            landMask: { w: lw, h: lh, rle },
          },
        };
      };

      return activeSs;
    }, [...FRAME, ss, { bx0, bx1, bz0, bz1, midX, midZ, spanZ }]);

    let latestMeta = null;
    for (const season of seasons) {
      const t0 = Date.now();
      const res = await page.evaluate(
        (payload) => window.__shootReboot(payload),
        { month: SEASON_MONTHS[season], cities: rebootCities, bounds: MAP_BOUNDS },
      );
      if (res.lost) throw new Error(`WebGL context lost during ${season} photograph (ss=${ssChosen})`);
      latestMeta = res.meta;
      const pngPath = join(scratchDir, `${season}.png`);
      const webpPath = join(destDir, `${season}.webp`);
      writeFileSync(pngPath, Buffer.from(res.png, 'base64'));
      execFileSync('cwebp', ['-quiet', '-q', '85', '-m', '6', pngPath, '-o', webpPath]);
      console.log(`baked ${season} top-down sandtable (${res.meta.size.join('x')}, ss=${ssChosen}, minDist=${res.minDistBefore}->${res.minDistAfter}px) in ${Date.now() - t0} ms`);
    }

    // Copy pre-rendered 3D city miniature atlases from classic flat pack into isolated reboot directory
    const townsMetaSrc = join(CLASSIC_FLAT_DIR, 'towns.json');
    if (isRealAssetFile(townsMetaSrc)) {
      copyFileSync(townsMetaSrc, join(destDir, 'towns.json'));
    }
    const townsAtlasImages = {};
    for (const sz of SEASONS) {
      const srcTown = join(CLASSIC_FLAT_DIR, `towns-${sz}.webp`);
      if (isRealAssetFile(srcTown)) {
        copyFileSync(srcTown, join(destDir, `towns-${sz}.webp`));
        townsAtlasImages[sz] = `towns-${sz}.webp`;
      }
    }

    const boardPath = join(destDir, 'board.json');
    const terrainBoard = {
      schema: 'reboot-flat-board/v2',
      ruleset: 'reboot',
      mode: 'sandtable',
      frameless: true,
      projection: 'topdown-ortho',
      terrainOnly: true,
      bakedCities: false,
      bakedRoads: false,
      size: latestMeta.size,
      bounds: latestMeta.bounds,
      seasons,
      images: Object.fromEntries(seasons.map((s) => [s, `${s}.webp`])),
      townsAtlas: {
        meta: 'towns.json',
        images: townsAtlasImages,
      },
      cityCoords: latestMeta.cityCoords,
      projectionGrid: latestMeta.projectionGrid,
      landMask: latestMeta.landMask,
    };
    writeFileSync(boardPath, `${JSON.stringify(terrainBoard)}\n`, 'utf8');
    return { destDir, boardPath, meta: terrainBoard };
  } finally {
    await browser?.close().catch(() => {});
    server?.kill?.();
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

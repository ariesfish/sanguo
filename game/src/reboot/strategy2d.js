// Pure 2D Strategy Map for the 150-scale Reboot ruleset.
// Strictly zero Three.js, zero WebGL, zero height.bin: 2D Canvas + pure geography (../china.js) + data/reboot/*.json.
import { LAND, RIVERS, LAKES, RANGES, ranges, plateaus, aridity } from '../china.js';
import { t, has, locale, setLocale } from '../core/i18n.js';
import { setLang } from '../lang.js';
import { tagInk } from '../citytags.js';

const CSS_HREF = 'src/reboot/strategy2d.css';

export const SEASONS = Object.freeze(['spring', 'summer', 'autumn', 'winter']);

export const MAP_BOUNDS = Object.freeze({
  lonMin: 96.5,
  lonMax: 126.0,
  latMin: 19.5,
  latMax: 43.2,
  width: 1600,
  height: 1200,
});

export const LOW_ZOOM_THRESHOLD = 1.35;
const MIN_ZOOM = 0.65;
const MAX_ZOOM = 4.0;
const DEFAULT_CENTER = Object.freeze({ cx: 815, cy: 595 });

// Distinct antique East-Han cartographic palettes for all four seasons (mineral pigment + ink relief).
export const SEASON_PALETTES = Object.freeze({
  spring: Object.freeze({
    seasonClass: 's0',
    seaDeep: '#1b3440',
    seaMid: '#284b58',
    seaShallow: '#3d6974',
    seaShelf: 'rgba(130, 178, 178, 0.24)',
    coastInk: '#2f3d32',
    plainLow: [152, 168, 114],
    plainMid: [168, 180, 122],
    plainSouth: [122, 150, 96],
    loess: [186, 165, 116],
    highland: [124, 140, 92],
    mountain: [108, 104, 86],
    steppe: [188, 170, 128],
    snow: [236, 241, 238],
    river: '#49869b',
    riverEdge: 'rgba(30, 58, 66, 0.55)',
    riverSheen: 'rgba(182, 224, 234, 0.42)',
    lake: '#3d798f',
    lakeRim: 'rgba(28, 56, 66, 0.62)',
    ridgeInk: 'rgba(54, 48, 34, 0.52)',
    ridgeHi: 'rgba(244, 234, 194, 0.34)',
    graticule: 'rgba(218, 200, 156, 0.08)',
    frameGold: 'rgba(214, 178, 108, 0.45)',
    snowLat: 44.5,
    snowStrength: 0.12,
    snowTibet: 0.72,
  }),
  summer: Object.freeze({
    seasonClass: 's1',
    seaDeep: '#122c38',
    seaMid: '#1d4352',
    seaShallow: '#316470',
    seaShelf: 'rgba(104, 172, 174, 0.24)',
    coastInk: '#203326',
    plainLow: [106, 140, 86],
    plainMid: [122, 154, 96],
    plainSouth: [80, 118, 72],
    loess: [166, 146, 98],
    highland: [80, 112, 72],
    mountain: [82, 92, 74],
    steppe: [176, 156, 108],
    snow: [234, 240, 236],
    river: '#34738e',
    riverEdge: 'rgba(18, 46, 58, 0.58)',
    riverSheen: 'rgba(156, 214, 228, 0.38)',
    lake: '#28627c',
    lakeRim: 'rgba(18, 46, 58, 0.65)',
    ridgeInk: 'rgba(30, 44, 28, 0.58)',
    ridgeHi: 'rgba(216, 234, 184, 0.28)',
    graticule: 'rgba(196, 214, 180, 0.07)',
    frameGold: 'rgba(164, 190, 142, 0.42)',
    snowLat: 46.0,
    snowStrength: 0.06,
    snowTibet: 0.84,
  }),
  autumn: Object.freeze({
    seasonClass: 's2',
    seaDeep: '#1d2934',
    seaMid: '#2b3d4c',
    seaShallow: '#455a68',
    seaShelf: 'rgba(168, 160, 134, 0.22)',
    coastInk: '#3e2d1e',
    plainLow: [184, 149, 96],
    plainMid: [198, 162, 104],
    plainSouth: [152, 122, 76],
    loess: [196, 146, 88],
    highland: [144, 110, 68],
    mountain: [112, 86, 60],
    steppe: [204, 178, 132],
    snow: [238, 235, 226],
    river: '#446e82',
    riverEdge: 'rgba(42, 34, 26, 0.54)',
    riverSheen: 'rgba(198, 212, 218, 0.36)',
    lake: '#375d70',
    lakeRim: 'rgba(38, 32, 24, 0.62)',
    ridgeInk: 'rgba(64, 38, 20, 0.56)',
    ridgeHi: 'rgba(250, 222, 164, 0.34)',
    graticule: 'rgba(232, 198, 142, 0.08)',
    frameGold: 'rgba(220, 172, 92, 0.48)',
    snowLat: 42.5,
    snowStrength: 0.18,
    snowTibet: 0.66,
  }),
  winter: Object.freeze({
    seasonClass: 's3',
    seaDeep: '#16212e',
    seaMid: '#233446',
    seaShallow: '#3e566c',
    seaShelf: 'rgba(176, 202, 222, 0.26)',
    coastInk: '#2c3846',
    plainLow: [156, 166, 170],
    plainMid: [170, 176, 174],
    plainSouth: [134, 146, 138],
    loess: [182, 178, 168],
    highland: [126, 138, 144],
    mountain: [186, 198, 208],
    steppe: [204, 212, 218],
    snow: [236, 242, 248],
    river: '#4c6f88',
    riverEdge: 'rgba(26, 40, 56, 0.58)',
    riverSheen: 'rgba(214, 232, 246, 0.48)',
    lake: '#42647d',
    lakeRim: 'rgba(26, 40, 56, 0.65)',
    ridgeInk: 'rgba(34, 46, 62, 0.56)',
    ridgeHi: 'rgba(244, 248, 255, 0.52)',
    graticule: 'rgba(196, 216, 234, 0.08)',
    frameGold: 'rgba(168, 192, 214, 0.45)',
    snowLat: 32.8,
    snowStrength: 0.78,
    snowTibet: 0.36,
  }),
});

export function projectLonLat(lon, lat, bounds = MAP_BOUNDS) {
  const x = ((lon - bounds.lonMin) / (bounds.lonMax - bounds.lonMin)) * bounds.width;
  const y = ((bounds.latMax - lat) / (bounds.latMax - bounds.latMin)) * bounds.height;
  return { x, y };
}

export function unprojectXY(x, y, bounds = MAP_BOUNDS) {
  const lon = bounds.lonMin + (x / bounds.width) * (bounds.lonMax - bounds.lonMin);
  const lat = bounds.latMax - (y / bounds.height) * (bounds.latMax - bounds.latMin);
  return { lon, lat };
}

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function mix(a, b, k) {
  return a + (b - a) * k;
}

function mixRgb(a, b, k) {
  const t0 = clamp(k, 0, 1);
  return [
    a[0] + (b[0] - a[0]) * t0,
    a[1] + (b[1] - a[1]) * t0,
    a[2] + (b[2] - a[2]) * t0,
  ];
}

function parseHexRgb(hex) {
  const clean = String(hex || '#7a7468').replace('#', '').trim();
  const full = clean.length === 3
    ? `${clean[0]}${clean[0]}${clean[1]}${clean[1]}${clean[2]}${clean[2]}`
    : clean.padEnd(6, '0').slice(0, 6);
  const n = parseInt(full, 16);
  if (Number.isNaN(n)) return [122, 116, 104];
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

// Fast deterministic 2D value noise for subtle parchment & relief micro-variation.
function hash2(ix, iy) {
  let h = (ix * 374761393 + iy * 668265263) | 0;
  h = ((h ^ (h >> 13)) * 1274126177) | 0;
  return ((h ^ (h >> 16)) >>> 0) / 4294967295;
}

function smoothNoise(x, y) {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = hash2(ix, iy);
  const b = hash2(ix + 1, iy);
  const c = hash2(ix, iy + 1);
  const d = hash2(ix + 1, iy + 1);
  return mix(mix(a, b, ux), mix(c, d, ux), uy);
}

function fbm(x, y) {
  return smoothNoise(x, y) * 0.62 + smoothNoise(x * 2.13 + 7.1, y * 2.13 - 3.7) * 0.38;
}

function tracePoly(ctx, poly, bounds) {
  if (!poly.length) return;
  const p0 = projectLonLat(poly[0][0], poly[0][1], bounds);
  ctx.moveTo(p0.x, p0.y);
  for (let i = 1; i < poly.length; i++) {
    const p = projectLonLat(poly[i][0], poly[i][1], bounds);
    ctx.lineTo(p.x, p.y);
  }
  ctx.closePath();
}

function traceLandPath(ctx, bounds) {
  ctx.beginPath();
  for (const poly of LAND) tracePoly(ctx, poly, bounds);
}

function traceSmoothLine(ctx, pts, bounds) {
  if (pts.length < 2) return;
  const proj = pts.map(([lon, lat]) => projectLonLat(lon, lat, bounds));
  ctx.beginPath();
  ctx.moveTo(proj[0].x, proj[0].y);
  if (proj.length === 2) {
    ctx.lineTo(proj[1].x, proj[1].y);
    return;
  }
  for (let i = 1; i < proj.length - 1; i++) {
    const mx = (proj[i].x + proj[i + 1].x) * 0.5;
    const my = (proj[i].y + proj[i + 1].y) * 0.5;
    ctx.quadraticCurveTo(proj[i].x, proj[i].y, mx, my);
  }
  const last = proj[proj.length - 1];
  ctx.lineTo(last.x, last.y);
}

function traceLakePath(ctx, lake, bounds) {
  const c = projectLonLat(lake.lon, lake.lat, bounds);
  const rx = (lake.rx / (bounds.lonMax - bounds.lonMin)) * bounds.width;
  const ry = (lake.ry / (bounds.latMax - bounds.latMin)) * bounds.height;
  const steps = 28;
  ctx.beginPath();
  for (let i = 0; i <= steps; i++) {
    const ang = (i / steps) * Math.PI * 2;
    const wob = 1 + 0.14 * Math.sin(ang * 3 + lake.lon) + 0.08 * Math.cos(ang * 5 - lake.lat);
    const x = c.x + Math.cos(ang) * rx * wob;
    const y = c.y + Math.sin(ang) * ry * wob;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
}

function makeScratchCanvas(w, h, doc) {
  if (doc?.createElement) {
    const c = doc.createElement('canvas');
    c.width = w;
    c.height = h;
    return c;
  }
  if (typeof OffscreenCanvas !== 'undefined') {
    return new OffscreenCanvas(w, h);
  }
  return null;
}

// Render a complete antique East-Han cartographic pure-terrain seasonal backdrop (zero cities, zero roads).
export function renderProceduralTerrain(ctx, season = 'spring', bounds = MAP_BOUNDS, opts = {}) {
  const pal = SEASON_PALETTES[season] ?? SEASON_PALETTES.spring;
  const W = bounds.width;
  const H = bounds.height;
  const doc = opts.doc ?? globalThis.document;

  ctx.save();

  // 1. Ocean gradient
  const seaGrad = ctx.createLinearGradient(0, 0, W, H);
  seaGrad.addColorStop(0, pal.seaMid);
  seaGrad.addColorStop(0.55, pal.seaDeep);
  seaGrad.addColorStop(1, pal.seaDeep);
  ctx.fillStyle = seaGrad;
  ctx.fillRect(0, 0, W, H);

  // Subtle open-ocean wave texture arcs
  ctx.strokeStyle = pal.graticule;
  ctx.lineWidth = 1;
  for (let lat = 20; lat <= 42; lat += 2) {
    const p1 = projectLonLat(bounds.lonMin, lat, bounds);
    const p2 = projectLonLat(bounds.lonMax, lat, bounds);
    ctx.beginPath();
    ctx.moveTo(p1.x, p1.y);
    ctx.lineTo(p2.x, p2.y);
    ctx.stroke();
  }
  for (let lon = 98; lon <= 124; lon += 2) {
    const p1 = projectLonLat(lon, bounds.latMax, bounds);
    const p2 = projectLonLat(lon, bounds.latMin, bounds);
    ctx.beginPath();
    ctx.moveTo(p1.x, p1.y);
    ctx.lineTo(p2.x, p2.y);
    ctx.stroke();
  }

  // 2. Coastal shelf halos around land polygons
  traceLandPath(ctx, bounds);
  ctx.lineJoin = 'round';
  ctx.strokeStyle = pal.seaShelf;
  ctx.lineWidth = 30;
  ctx.stroke();
  ctx.strokeStyle = pal.seaShallow;
  ctx.lineWidth = 13;
  ctx.stroke();

  // 3. Clipped land shaded relief + seasonal biomes
  ctx.save();
  traceLandPath(ctx, bounds);
  ctx.clip();

  // Solid base fill fallback (ensures clean output even on stubbed canvas contexts)
  ctx.fillStyle = `rgb(${pal.plainMid.join(',')})`;
  ctx.fillRect(0, 0, W, H);

  const gw = opts.gridW ?? 240;
  const gh = opts.gridH ?? 180;
  const reliefCanvas = makeScratchCanvas(gw, gh, doc);
  const rctx = reliefCanvas?.getContext?.('2d');
  if (rctx && typeof rctx.createImageData === 'function') {
    const elev = new Float32Array(gw * gh);
    const tibetArr = new Float32Array(gw * gh);
    const loessArr = new Float32Array(gw * gh);
    const aridArr = new Float32Array(gw * gh);
    const noiseArr = new Float32Array(gw * gh);

    for (let j = 0; j < gh; j++) {
      const lat = bounds.latMax - ((j + 0.5) / gh) * (bounds.latMax - bounds.latMin);
      for (let i = 0; i < gw; i++) {
        const lon = bounds.lonMin + ((i + 0.5) / gw) * (bounds.lonMax - bounds.lonMin);
        const idx = j * gw + i;
        const p = plateaus(lon, lat);
        const r = ranges(lon, lat);
        const n = fbm(lon * 1.45, lat * 1.45);
        elev[idx] = Math.max(0, 0.14 + p.h + r * 1.05 + (n - 0.5) * 0.22);
        tibetArr[idx] = p.tibet;
        loessArr[idx] = p.loess;
        aridArr[idx] = aridity(lon, lat);
        noiseArr[idx] = n;
      }
    }

    const img = rctx.createImageData(gw, gh);
    const data = img.data;
    for (let j = 0; j < gh; j++) {
      const lat = bounds.latMax - ((j + 0.5) / gh) * (bounds.latMax - bounds.latMin);
      const southBlend = clamp((32.2 - lat) / 9.0, 0, 1);
      const northBlend = clamp((lat - 35.0) / 7.0, 0, 1);
      for (let i = 0; i < gw; i++) {
        const idx = j * gw + i;
        const hL = elev[j * gw + Math.max(0, i - 1)];
        const hR = elev[j * gw + Math.min(gw - 1, i + 1)];
        const hU = elev[Math.max(0, j - 1) * gw + i];
        const hD = elev[Math.min(gh - 1, j + 1) * gw + i];
        const dx = (hR - hL) * 0.5;
        const dy = (hD - hU) * 0.5;
        // Northwest directional illumination for cartographic relief depth
        const shade = clamp(0.95 + (-dx * 1.35 - dy * 1.35) * 0.85, 0.64, 1.22);

        const e = elev[idx];
        const n = noiseArr[idx];
        let col = mixRgb(pal.plainMid, pal.plainSouth, southBlend * 0.78);
        col = mixRgb(col, pal.plainLow, northBlend * 0.45);
        if (loessArr[idx] > 0.02) col = mixRgb(col, pal.loess, loessArr[idx] * 0.72);
        if (aridArr[idx] > 0.02) col = mixRgb(col, pal.steppe, aridArr[idx] * 0.78);
        const hiK = clamp((e - 0.36) / 0.75, 0, 1);
        if (hiK > 0) col = mixRgb(col, pal.highland, hiK * 0.72);
        const mtK = clamp((e - 0.85) / 1.05, 0, 1);
        if (mtK > 0) col = mixRgb(col, pal.mountain, mtK * 0.85);

        // Seasonal snow cover (Tibet high plateau + winter northern latitude snow)
        const tibetSnow = clamp((tibetArr[idx] - pal.snowTibet) / (1 - pal.snowTibet + 0.01), 0, 1);
        const latSnow = clamp((lat - pal.snowLat + (e - 0.35) * 3.5 + (n - 0.5) * 2.4) / 7.5, 0, 1) * pal.snowStrength;
        const snowK = clamp(Math.max(tibetSnow * 0.78, latSnow), 0, 0.88);
        if (snowK > 0.01) col = mixRgb(col, pal.snow, snowK);

        const grain = (hash2(i * 3 + 11, j * 3 + 17) - 0.5) * 7;
        const o = idx * 4;
        data[o] = clamp(Math.round(col[0] * shade + grain), 0, 255);
        data[o + 1] = clamp(Math.round(col[1] * shade + grain), 0, 255);
        data[o + 2] = clamp(Math.round(col[2] * shade + grain), 0, 255);
        data[o + 3] = 255;
      }
    }
    rctx.putImageData(img, 0, 0);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(reliefCanvas, 0, 0, W, H);
  }

  // 4. Antique cartographic ink-wash mountain silhouettes along RANGES
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const R of RANGES) {
    const pts = R.pts.map(([lon, lat]) => projectLonLat(lon, lat, bounds));
    const crestScale = clamp(R.h, 0.55, 1.45);
    // Soft atmospheric ridge shadow wash underneath the peaks
    ctx.strokeStyle = pal.ridgeInk;
    ctx.globalAlpha = 0.22;
    ctx.lineWidth = 8.5 * crestScale;
    traceSmoothLine(ctx, R.pts, bounds);
    ctx.stroke();
    ctx.globalAlpha = 1;

    // Varied organic twin-slope classical map mountain peaks along the ridge
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      const segLen = Math.hypot(b.x - a.x, b.y - a.y);
      const count = Math.max(1, Math.floor(segLen / 24));
      for (let k = 0; k < count; k++) {
        const f = (k + 0.5) / count;
        const px = mix(a.x, b.x, f);
        const py = mix(a.y, b.y, f);
        const rnd1 = hash2(Math.round(px * 0.7) + 3, Math.round(py * 0.7) + 9);
        const rnd2 = hash2(Math.round(px * 0.7) + 19, Math.round(py * 0.7) + 29);
        const mx = px + (rnd1 - 0.5) * 9;
        const my = py + (rnd2 - 0.5) * 7;
        const pw = (9 + rnd1 * 7) * crestScale;
        const ph = (6.5 + rnd2 * 6) * crestScale;

        // Soft curved sunlit west slope
        ctx.beginPath();
        ctx.moveTo(mx - pw, my + ph * 0.35);
        ctx.quadraticCurveTo(mx - pw * 0.38, my - ph * 0.3, mx, my - ph);
        ctx.strokeStyle = pal.ridgeHi;
        ctx.lineWidth = 1.6;
        ctx.stroke();

        // Curved ink east contour slope
        ctx.beginPath();
        ctx.moveTo(mx - pw * 0.85, my + ph * 0.38);
        ctx.quadraticCurveTo(mx - pw * 0.32, my - ph * 0.25, mx, my - ph);
        ctx.quadraticCurveTo(mx + pw * 0.36, my - ph * 0.22, mx + pw, my + ph * 0.4);
        ctx.strokeStyle = pal.ridgeInk;
        ctx.lineWidth = 1.25;
        ctx.stroke();
      }
    }
  }

  // 5. Lakes
  for (const lake of LAKES) {
    traceLakePath(ctx, lake, bounds);
    ctx.fillStyle = pal.lake;
    ctx.fill();
    ctx.strokeStyle = pal.lakeRim;
    ctx.lineWidth = 1.4;
    ctx.stroke();
  }

  // 6. Rivers (layered bank shadow, main flow, central water sheen)
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const rv of RIVERS) {
    const baseW = Math.max(2.1, rv.w * 42);
    traceSmoothLine(ctx, rv.pts, bounds);
    ctx.strokeStyle = pal.riverEdge;
    ctx.lineWidth = baseW + 2.4;
    ctx.stroke();

    traceSmoothLine(ctx, rv.pts, bounds);
    ctx.strokeStyle = pal.river;
    ctx.lineWidth = baseW;
    ctx.stroke();

    traceSmoothLine(ctx, rv.pts, bounds);
    ctx.strokeStyle = pal.riverSheen;
    ctx.lineWidth = Math.max(0.8, baseW * 0.28);
    ctx.stroke();
  }

  ctx.restore(); // end land clip

  // 7. Crisp coastline ink outline
  traceLandPath(ctx, bounds);
  ctx.lineJoin = 'round';
  ctx.strokeStyle = pal.coastInk;
  ctx.lineWidth = 1.6;
  ctx.stroke();

  // 8. Subtle antique cartographic double frame around board perimeter
  ctx.strokeStyle = pal.frameGold;
  ctx.lineWidth = 2;
  ctx.strokeRect(8, 8, W - 16, H - 16);
  ctx.lineWidth = 1;
  ctx.strokeRect(14, 14, W - 28, H - 28);

  ctx.restore();
}

// ---------- Zoom-tiered deterministic label de-overlapping ----------

function estimateTextWidth(text, fontSize) {
  let width = 0;
  for (const ch of String(text ?? '')) {
    const code = ch.charCodeAt(0);
    width += code > 0x2e80 ? fontSize * 1.02 : fontSize * 0.62;
  }
  return Math.ceil(width);
}

function labelPriority(item, selectedId, hoveredId) {
  if (selectedId != null && item.id === selectedId) return 100;
  if (hoveredId != null && item.id === hoveredId) return 90;
  if (item.tier === 'capital') return 80;
  if (item.tier === 'pass' || item.isPass) return 68;
  if (item.tier === 'major') return 60;
  return 30;
}

function anchorRadiusForTier(tier, isPass) {
  if (tier === 'capital') return 12;
  if (tier === 'pass' || isPass) return 10;
  if (tier === 'major') return 9;
  return 7;
}

function boxesOverlapArea(a, b, pad = 0) {
  const ox = Math.min(a.right + pad, b.right + pad) - Math.max(a.left - pad, b.left - pad);
  if (ox <= 0) return 0;
  const oy = Math.min(a.bottom + pad, b.bottom + pad) - Math.max(a.top - pad, b.top - pad);
  return oy > 0 ? ox * oy : 0;
}

export function computeLabelOverlapArea(labels) {
  let total = 0;
  for (let i = 0; i < labels.length; i++) {
    for (let j = i + 1; j < labels.length; j++) {
      total += boxesOverlapArea(labels[i], labels[j], 0);
    }
  }
  return total;
}

function nearestPointOnBox(ax, ay, box) {
  return {
    x: clamp(ax, box.left, box.right),
    y: clamp(ay, box.top, box.bottom),
  };
}

// Pure deterministic 2D bounding-box collision-avoiding label placer.
export function layoutCityLabels(items, opts = {}) {
  const zoom = opts.zoom ?? 1.0;
  const lowZoomThreshold = opts.lowZoomThreshold ?? LOW_ZOOM_THRESHOLD;
  const isLowZoom = zoom < lowZoomThreshold;
  const selectedId = opts.selectedId ?? null;
  const hoveredId = opts.hoveredId ?? null;
  const pad = opts.pad ?? 3;
  const margin = opts.margin ?? 6;
  const topMargin = opts.topMargin ?? margin;
  const leftMargin = opts.leftMargin ?? margin;
  const rightMargin = opts.rightMargin ?? margin;
  const bottomMargin = opts.bottomMargin ?? margin;
  const hasViewport = Number.isFinite(opts.viewportWidth) && Number.isFinite(opts.viewportHeight);
  const vw = hasViewport ? opts.viewportWidth : Infinity;
  const vh = hasViewport ? opts.viewportHeight : Infinity;

  const eligible = [];
  const allAnchors = [];
  for (const item of items ?? []) {
    const ax = Number(item.x ?? item.anchorX ?? 0);
    const ay = Number(item.y ?? item.anchorY ?? 0);
    const isPass = Boolean(item.isPass || item.tier === 'pass');
    const tier = isPass ? 'pass' : (item.tier ?? 'county');
    const isSpecial = (selectedId != null && item.id === selectedId) || (hoveredId != null && item.id === hoveredId);
    if (hasViewport && (ax < -42 || ax > vw + 42 || ay < -42 || ay > vh + 42)) continue;
    allAnchors.push({ id: item.id, x: ax, y: ay, r: anchorRadiusForTier(tier, isPass) });
    if (isLowZoom && tier === 'county' && !isSpecial) continue;

    const text = String(item.text ?? item.label ?? item.key ?? '');
    const fontSize = item.fontSize ?? (tier === 'capital' ? 13 : (tier === 'major' || tier === 'pass') ? 12 : 11);
    const width = Math.ceil(item.width ?? (estimateTextWidth(text, fontSize) + (tier === 'capital' ? 16 : 12)));
    const height = Math.ceil(item.height ?? (tier === 'capital' ? 22 : (tier === 'major' || tier === 'pass') ? 20 : 18));
    eligible.push({
      ...item,
      tier,
      isPass,
      text,
      fontSize,
      anchorX: ax,
      anchorY: ay,
      anchorR: anchorRadiusForTier(tier, isPass),
      width,
      height,
      isSpecial,
      priority: labelPriority({ id: item.id, tier, isPass }, selectedId, hoveredId),
    });
  }

  eligible.sort((a, b) => b.priority - a.priority || (a.id ?? 0) - (b.id ?? 0));

  const placed = [];
  for (const item of eligible) {
    const { anchorX: ax, anchorY: ay, anchorR: ar, width: w, height: h } = item;
    const hw = w * 0.5;
    const hh = h * 0.5;
    const stepY = ar + hh + 5;
    const stepX = ar + hw + 6;

    // Candidate center offsets tried in deterministic preference order (immediate cardinal -> diagonals -> stepped rings)
    const candidates = [
      [0, -stepY, false],
      [0, stepY, false],
      [stepX, 0, false],
      [-stepX, 0, false],
      [stepX * 0.78, -stepY * 0.9, true],
      [-stepX * 0.78, -stepY * 0.9, true],
      [stepX * 0.78, stepY * 0.9, true],
      [-stepX * 0.78, stepY * 0.9, true],
      [0, -(stepY + h + 4), true],
      [0, stepY + h + 4, true],
      [stepX + w * 0.45, -hh - 3, true],
      [-(stepX + w * 0.45), -hh - 3, true],
      [stepX + w * 0.45, hh + 3, true],
      [-(stepX + w * 0.45), hh + 3, true],
      [stepX * 0.7, -(stepY + h + 5), true],
      [-stepX * 0.7, -(stepY + h + 5), true],
      [stepX * 0.7, stepY + h + 5, true],
      [-stepX * 0.7, stepY + h + 5, true],
      [0, -(stepY + h * 2 + 8), true],
      [0, stepY + h * 2 + 8, true],
      [stepX + w * 0.85, 0, true],
      [-(stepX + w * 0.85), 0, true],
      [stepX + w * 0.7, -(stepY + h + 2), true],
      [-(stepX + w * 0.7), -(stepY + h + 2), true],
      [stepX + w * 0.7, stepY + h + 2, true],
      [-(stepX + w * 0.7), stepY + h + 2, true],
      [0, -(stepY + h * 3 + 12), true],
      [0, stepY + h * 3 + 12, true],
      [stepX + w * 1.15, -h, true],
      [-(stepX + w * 1.15), -h, true],
      [stepX + w * 1.15, h, true],
      [-(stepX + w * 1.15), h, true],
    ];

    let bestClean = null;
    let bestTight = null;
    let bestFallback = null;

    for (let idx = 0; idx < candidates.length; idx++) {
      const [dx, dy, nudged] = candidates[idx];
      const cx = ax + dx;
      const cy = ay + dy;
      const box = {
        left: cx - hw,
        right: cx + hw,
        top: cy - hh,
        bottom: cy + hh,
      };
      if (hasViewport) {
        if (box.left < leftMargin || box.right > vw - rightMargin || box.top < topMargin || box.bottom > vh - bottomMargin) {
          continue;
        }
      }

      let paddedOverlap = 0;
      let rawOverlap = 0;
      for (const p of placed) {
        const po = boxesOverlapArea(box, p, pad * 0.5);
        if (po > 0) {
          paddedOverlap += po;
          rawOverlap += boxesOverlapArea(box, p, 0);
        }
      }

      let iconHits = 0;
      for (const a of allAnchors) {
        if (a.id === item.id) continue;
        const near = nearestPointOnBox(a.x, a.y, box);
        if (Math.hypot(near.x - a.x, near.y - a.y) < a.r - 1) iconHits++;
      }

      const dist = Math.hypot(dx, dy);
      const score = dist * 0.55 + idx * 1.4 + iconHits * 36;
      const cand = { cx, cy, box, nudged, score, rawOverlap, paddedOverlap };

      if (paddedOverlap === 0) {
        if (!bestClean || score < bestClean.score) bestClean = cand;
      } else if (rawOverlap === 0) {
        if (!bestTight || score < bestTight.score) bestTight = cand;
      } else if (item.isSpecial) {
        if (!bestFallback || rawOverlap < bestFallback.rawOverlap || (rawOverlap === bestFallback.rawOverlap && score < bestFallback.score)) {
          bestFallback = cand;
        }
      }
    }

    const chosen = bestClean ?? bestTight ?? (item.isSpecial ? bestFallback : null);
    if (!chosen) continue;

    const edge = nearestPointOnBox(ax, ay, chosen.box);
    const leaderDist = Math.hypot(edge.x - ax, edge.y - ay);
    const showLeader = chosen.nudged || leaderDist > ar + 7;
    let leader = null;
    if (showLeader && leaderDist > 1) {
      const ux = (edge.x - ax) / leaderDist;
      const uy = (edge.y - ay) / leaderDist;
      leader = {
        x1: ax + ux * (ar + 1),
        y1: ay + uy * (ar + 1),
        x2: edge.x,
        y2: edge.y,
      };
    }

    placed.push({
      id: item.id,
      key: item.key,
      tier: item.tier,
      isPass: item.isPass,
      text: item.text,
      fontSize: item.fontSize,
      faction: item.faction,
      anchorX: ax,
      anchorY: ay,
      x: chosen.cx,
      y: chosen.cy,
      left: chosen.box.left,
      top: chosen.box.top,
      right: chosen.box.right,
      bottom: chosen.box.bottom,
      width: w,
      height: h,
      priority: item.priority,
      nudged: chosen.nudged,
      leader,
    });
  }

  return placed;
}

export const computeLabelLayout = layoutCityLabels;

// ---------- Runtime dynamic layer builders (arbitrary N factions, 13 provinces) ----------

function buildLandMask(gw, gh, bounds, doc) {
  const c = makeScratchCanvas(gw, gh, doc);
  const g = c?.getContext?.('2d');
  if (!g || typeof g.getImageData !== 'function') return null;
  g.save();
  g.scale(gw / bounds.width, gh / bounds.height);
  traceLandPath(g, bounds);
  g.fillStyle = '#ffffff';
  g.fill();
  g.restore();
  const data = g.getImageData(0, 0, gw, gh).data;
  const mask = new Uint8Array(gw * gh);
  for (let i = 0; i < mask.length; i++) mask[i] = data[i * 4 + 3] > 128 ? 1 : 0;
  return mask;
}

function buildTerritoryLayer(cities, factionMap, landMask, gw, gh, bounds, doc, {
  maskW = gw,
  maskH = gh,
  radiusScale = 1,
  interiorAlpha = 14,
  rimAlpha = 76,
  borderAlpha = 215,
} = {}) {
  const c = makeScratchCanvas(gw, gh, doc);
  const g = c?.getContext?.('2d');
  if (!g || typeof g.createImageData !== 'function' || !cities.length) return null;

  const isLand = (i, j) => {
    if (!landMask) return true;
    const mx = clamp(Math.floor(((i + 0.5) * maskW) / gw), 0, maskW - 1);
    const my = clamp(Math.floor(((j + 0.5) * maskH) / gh), 0, maskH - 1);
    return Boolean(landMask[my * maskW + mx]);
  };

  const owner = new Int32Array(gw * gh).fill(-1);
  const distSq = new Float32Array(gw * gh);
  const maxR = 178 * radiusScale;
  const maxR2 = maxR * maxR;

  const pts = cities.map((city) => ({
    x: city.bx,
    y: city.by,
    faction: city.faction,
  }));

  for (let j = 0; j < gh; j++) {
    const by = ((j + 0.5) / gh) * bounds.height;
    for (let i = 0; i < gw; i++) {
      const idx = j * gw + i;
      if (!isLand(i, j)) continue;
      const bx = ((i + 0.5) / gw) * bounds.width;
      let bestD2 = Infinity;
      let bestFaction = -1;
      for (let k = 0; k < pts.length; k++) {
        const dx = bx - pts[k].x;
        const dy = by - pts[k].y;
        const d2 = dx * dx + dy * dy;
        if (d2 < bestD2) {
          bestD2 = d2;
          bestFaction = pts[k].faction;
        }
      }
      if (bestD2 <= maxR2 && bestFaction >= 0) {
        owner[idx] = bestFaction;
        distSq[idx] = bestD2;
      }
    }
  }

  const bDist = new Float32Array(gw * gh).fill(99);
  for (let j = 0; j < gh; j++) {
    for (let i = 0; i < gw; i++) {
      const idx = j * gw + i;
      const fid = owner[idx];
      if (fid < 0) continue;
      if (
        (i > 0 && owner[idx - 1] !== fid && isLand(i - 1, j))
        || (i < gw - 1 && owner[idx + 1] !== fid && isLand(i + 1, j))
        || (j > 0 && owner[idx - gw] !== fid && isLand(i, j - 1))
        || (j < gh - 1 && owner[idx + gw] !== fid && isLand(i, j + 1))
      ) {
        bDist[idx] = 0;
      }
    }
  }
  for (let j = 0; j < gh; j++) {
    for (let i = 0; i < gw; i++) {
      const idx = j * gw + i;
      if (owner[idx] < 0) continue;
      let d0 = bDist[idx];
      if (i > 0) d0 = Math.min(d0, bDist[idx - 1] + 1);
      if (j > 0) {
        d0 = Math.min(d0, bDist[idx - gw] + 1);
        if (i > 0) d0 = Math.min(d0, bDist[idx - gw - 1] + 1.414);
        if (i < gw - 1) d0 = Math.min(d0, bDist[idx - gw + 1] + 1.414);
      }
      bDist[idx] = Math.min(10, d0);
    }
  }
  for (let j = gh - 1; j >= 0; j--) {
    for (let i = gw - 1; i >= 0; i--) {
      const idx = j * gw + i;
      if (owner[idx] < 0) continue;
      let d0 = bDist[idx];
      if (i < gw - 1) d0 = Math.min(d0, bDist[idx + 1] + 1);
      if (j < gh - 1) {
        d0 = Math.min(d0, bDist[idx + gw] + 1);
        if (i > 0) d0 = Math.min(d0, bDist[idx + gw - 1] + 1.414);
        if (i < gw - 1) d0 = Math.min(d0, bDist[idx + gw + 1] + 1.414);
      }
      bDist[idx] = Math.min(10, d0);
    }
  }

  const colorCache = new Map();
  const rgbOf = (fid) => {
    if (!colorCache.has(fid)) {
      const f = factionMap.get(fid);
      colorCache.set(fid, parseHexRgb(f?.color ?? '#6c8aa6'));
    }
    return colorCache.get(fid);
  };

  const img = g.createImageData(gw, gh);
  const d = img.data;
  for (let j = 0; j < gh; j++) {
    for (let i = 0; i < gw; i++) {
      const idx = j * gw + i;
      const fid = owner[idx];
      if (fid < 0) continue;
      const rgb = rgbOf(fid);
      const rgbLine = [
        Math.min(255, Math.round(rgb[0] * 1.18 + 24)),
        Math.min(255, Math.round(rgb[1] * 1.18 + 24)),
        Math.min(255, Math.round(rgb[2] * 1.18 + 24)),
      ];
      const rNorm = Math.sqrt(distSq[idx]) / maxR;
      const fade = clamp(1 - Math.max(0, (rNorm - 0.62) / 0.38), 0, 1);
      const bd = bDist[idx];

      const o = idx * 4;
      if (bd <= 1.25) {
        d[o] = rgbLine[0];
        d[o + 1] = rgbLine[1];
        d[o + 2] = rgbLine[2];
        d[o + 3] = Math.round(borderAlpha * Math.max(0.5, fade));
      } else if (bd <= 7.5) {
        d[o] = rgb[0];
        d[o + 1] = rgb[1];
        d[o + 2] = rgb[2];
        d[o + 3] = Math.round((interiorAlpha + rimAlpha * Math.exp(-(bd - 1.25) / 2.4)) * fade);
      } else {
        d[o] = rgb[0];
        d[o + 1] = rgb[1];
        d[o + 2] = rgb[2];
        d[o + 3] = Math.round(interiorAlpha * fade);
      }
    }
  }
  g.putImageData(img, 0, 0);
  return c;
}

const PROVINCE_TINTS = Object.freeze([
  [208, 174, 114], [142, 168, 186], [176, 152, 134], [198, 166, 128],
  [148, 178, 146], [186, 164, 116], [194, 156, 122], [156, 176, 158],
  [134, 170, 168], [164, 152, 180], [172, 156, 132], [188, 168, 134],
  [140, 168, 138],
]);

function buildProvinceLayer(cities, landMask, gw, gh, bounds, doc, { radiusScale = 1 } = {}) {
  const c = makeScratchCanvas(gw, gh, doc);
  const g = c?.getContext?.('2d');
  if (!g || typeof g.createImageData !== 'function' || !cities.length) return null;

  const provGrid = new Int16Array(gw * gh).fill(-1);
  const maxR2 = (215 * radiusScale) ** 2;

  for (let j = 0; j < gh; j++) {
    const by = ((j + 0.5) / gh) * bounds.height;
    for (let i = 0; i < gw; i++) {
      const idx = j * gw + i;
      if (landMask && !landMask[idx]) continue;
      const bx = ((i + 0.5) / gw) * bounds.width;
      let bestD2 = Infinity;
      let bestProv = -1;
      for (let k = 0; k < cities.length; k++) {
        const dx = bx - cities[k].bx;
        const dy = by - cities[k].by;
        const d2 = dx * dx + dy * dy;
        if (d2 < bestD2) {
          bestD2 = d2;
          bestProv = cities[k].province ?? -1;
        }
      }
      if (bestD2 <= maxR2 && bestProv >= 0) provGrid[idx] = bestProv;
    }
  }

  const img = g.createImageData(gw, gh);
  const d = img.data;
  for (let j = 0; j < gh; j++) {
    for (let i = 0; i < gw; i++) {
      const idx = j * gw + i;
      const pid = provGrid[idx];
      if (pid < 0) continue;
      const isEdge = (
        (i > 0 && provGrid[idx - 1] >= 0 && provGrid[idx - 1] !== pid)
        || (i < gw - 1 && provGrid[idx + 1] >= 0 && provGrid[idx + 1] !== pid)
        || (j > 0 && provGrid[idx - gw] >= 0 && provGrid[idx - gw] !== pid)
        || (j < gh - 1 && provGrid[idx + gw] >= 0 && provGrid[idx + gw] !== pid)
      );
      const o = idx * 4;
      if (isEdge) {
        // Subtle dashed antique province frontier line
        const dash = ((i + j) % 7) < 4;
        d[o] = 58;
        d[o + 1] = 40;
        d[o + 2] = 24;
        d[o + 3] = dash ? 112 : 24;
      } else {
        const tint = PROVINCE_TINTS[pid % PROVINCE_TINTS.length];
        d[o] = tint[0];
        d[o + 1] = tint[1];
        d[o + 2] = tint[2];
        d[o + 3] = 18;
      }
    }
  }
  g.putImageData(img, 0, 0);
  return c;
}

// ---------- Icon drawing (capital, major, county, pass) ----------

function drawCityIcon(ctx, city, sx, sy, factionColor, { selected, hovered, reachable, iconScale }) {
  const isPass = Boolean(city.isPass || city.tier === 'pass');
  const tier = isPass ? 'pass' : (city.tier ?? 'county');
  const owned = city.faction >= 0;
  const fillCol = owned ? factionColor : '#7a7468';

  ctx.save();
  ctx.translate(sx, sy);

  // Reachable adjacent target halo
  if (reachable && !selected) {
    ctx.beginPath();
    ctx.arc(0, 0, (tier === 'capital' ? 17 : 13.5) * iconScale, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(255, 224, 130, 0.92)';
    ctx.lineWidth = 2.2;
    ctx.setLineDash([4, 3]);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  // Hover halo
  if (hovered && !selected) {
    ctx.beginPath();
    ctx.arc(0, 0, (tier === 'capital' ? 16 : 12.5) * iconScale, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(255, 240, 196, 0.22)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 228, 158, 0.85)';
    ctx.lineWidth = 1.6;
    ctx.stroke();
  }

  // Selected double imperial golden ring
  if (selected) {
    const sr = (tier === 'capital' ? 18.5 : 15) * iconScale;
    ctx.beginPath();
    ctx.arc(0, 0, sr, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(255, 214, 112, 0.2)';
    ctx.fill();
    ctx.strokeStyle = '#ffe082';
    ctx.lineWidth = 2.4;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(0, 0, sr + 3.5, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(255, 224, 130, 0.55)';
    ctx.lineWidth = 1.1;
    ctx.stroke();
  }

  // Ground shadow
  ctx.beginPath();
  ctx.ellipse(0, 2.5 * iconScale, (tier === 'capital' ? 11 : 8) * iconScale, (tier === 'capital' ? 5.5 : 4) * iconScale, 0, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(10, 8, 6, 0.42)';
  ctx.fill();

  if (tier === 'capital') {
    const r = 10.5 * iconScale;
    // Double gold-ringed imperial seal
    ctx.beginPath();
    ctx.arc(0, 0, r + 2.5, 0, Math.PI * 2);
    ctx.fillStyle = '#24170c';
    ctx.fill();
    ctx.strokeStyle = '#f2c868';
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(0, 0, r - 0.6, 0, Math.PI * 2);
    ctx.fillStyle = fillCol;
    ctx.fill();
    ctx.strokeStyle = '#ffe7a6';
    ctx.lineWidth = 1.3;
    ctx.stroke();

    // Inner imperial palace roof glyph
    ctx.fillStyle = '#fff5d6';
    ctx.beginPath();
    ctx.moveTo(-4.8 * iconScale, 0.5 * iconScale);
    ctx.lineTo(0, -4.6 * iconScale);
    ctx.lineTo(4.8 * iconScale, 0.5 * iconScale);
    ctx.closePath();
    ctx.fill();
    ctx.fillRect(-3.4 * iconScale, 0.5 * iconScale, 6.8 * iconScale, 3.4 * iconScale);
  } else if (tier === 'pass') {
    // Battlemented mountain/river gate fort silhouette
    const w = 15 * iconScale;
    const h = 11 * iconScale;
    const x0 = -w * 0.5;
    const y0 = -h * 0.5;
    ctx.beginPath();
    // Crenellated top with 3 merlons
    const m = w / 5;
    ctx.moveTo(x0, y0 + h);
    ctx.lineTo(x0, y0);
    ctx.lineTo(x0 + m, y0);
    ctx.lineTo(x0 + m, y0 + 3 * iconScale);
    ctx.lineTo(x0 + m * 2, y0 + 3 * iconScale);
    ctx.lineTo(x0 + m * 2, y0);
    ctx.lineTo(x0 + m * 3, y0);
    ctx.lineTo(x0 + m * 3, y0 + 3 * iconScale);
    ctx.lineTo(x0 + m * 4, y0 + 3 * iconScale);
    ctx.lineTo(x0 + m * 4, y0);
    ctx.lineTo(x0 + w, y0);
    ctx.lineTo(x0 + w, y0 + h);
    ctx.closePath();
    ctx.fillStyle = fillCol;
    ctx.fill();
    ctx.strokeStyle = owned ? '#f2cc82' : '#cfc5b2';
    ctx.lineWidth = 1.6;
    ctx.stroke();

    // Arched gate tunnel
    ctx.beginPath();
    ctx.arc(0, y0 + h, 2.7 * iconScale, Math.PI, 0);
    ctx.closePath();
    ctx.fillStyle = '#1a120b';
    ctx.fill();
  } else if (tier === 'major') {
    // Walled square seat
    const s = 13.5 * iconScale;
    const hs = s * 0.5;
    ctx.fillStyle = '#20150c';
    ctx.fillRect(-hs - 1.5, -hs - 1.5, s + 3, s + 3);
    ctx.fillStyle = fillCol;
    ctx.fillRect(-hs, -hs, s, s);
    ctx.strokeStyle = owned ? '#e8c47a' : '#cfc6b4';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(-hs, -hs, s, s);
    // Inner keep dot
    ctx.fillStyle = owned ? '#fff4d4' : '#2a241d';
    ctx.fillRect(-2.2 * iconScale, -2.2 * iconScale, 4.4 * iconScale, 4.4 * iconScale);
  } else {
    // County circular town marker
    const r = 5.4 * iconScale;
    ctx.beginPath();
    ctx.arc(0, 0, r + 1.2, 0, Math.PI * 2);
    ctx.fillStyle = '#1e140c';
    ctx.fill();
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.fillStyle = fillCol;
    ctx.fill();
    ctx.strokeStyle = owned ? '#e6cca0' : '#bdb4a2';
    ctx.lineWidth = owned ? 1.2 : 1.1;
    if (!owned) ctx.setLineDash([2.2, 1.8]);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.beginPath();
    ctx.arc(0, 0, 1.7 * iconScale, 0, Math.PI * 2);
    ctx.fillStyle = owned ? '#fff4d8' : '#2c261f';
    ctx.fill();
  }

  // Tiny pennant banner on owned capitals & major seats
  if (owned && (tier === 'capital' || tier === 'major')) {
    const px = (tier === 'capital' ? 8.5 : 6.5) * iconScale;
    const py = (tier === 'capital' ? -11 : -8.5) * iconScale;
    ctx.strokeStyle = '#f5d996';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(px, py + 7 * iconScale);
    ctx.lineTo(px, py - 4 * iconScale);
    ctx.stroke();
    ctx.fillStyle = fillCol;
    ctx.beginPath();
    ctx.moveTo(px, py - 4 * iconScale);
    ctx.lineTo(px + 6.5 * iconScale, py - 1.5 * iconScale);
    ctx.lineTo(px, py + 1.2 * iconScale);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = '#24170c';
    ctx.lineWidth = 0.7;
    ctx.stroke();
  }

  ctx.restore();
}

function drawRoundedRect(ctx, x, y, w, h, r) {
  const rad = Math.min(r, w * 0.5, h * 0.5);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.lineTo(x + w - rad, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
  ctx.lineTo(x + w, y + h - rad);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
  ctx.lineTo(x + rad, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
  ctx.lineTo(x, y + rad);
  ctx.quadraticCurveTo(x, y, x + rad, y);
  ctx.closePath();
}

// ---------- DOM helpers ----------

function clearNode(node) {
  if (!node) return;
  if (typeof node.replaceChildren === 'function') {
    node.replaceChildren();
    return;
  }
  while (node.firstChild) node.removeChild(node.firstChild);
}

function makeEl(doc, tag, attrs = {}, ...kids) {
  const node = doc.createElement(tag);
  for (const [k, v] of Object.entries(attrs ?? {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on') && typeof v === 'function') {
      node.addEventListener(k.slice(2), v);
    } else if (k === 'class') {
      node.className = v;
    } else if (k === 'style' && typeof v === 'object') {
      if (node.style) Object.assign(node.style, v);
    } else {
      node.setAttribute(k, v === true ? '' : String(v));
    }
  }
  for (const child of kids.flat(Infinity)) {
    if (child == null || child === false) continue;
    if (typeof child === 'string' || typeof child === 'number') {
      node.appendChild(doc.createTextNode(String(child)));
    } else {
      node.appendChild(child);
    }
  }
  return node;
}

function ensureStylesheet(doc, onLoad = null) {
  if (!doc?.head) return () => {};
  const existing = doc.head.querySelector?.(`link[href="${CSS_HREF}"]`)
    ?? (Array.isArray(doc.head.children)
      ? doc.head.children.find((n) => String(n.tagName ?? '').toLowerCase() === 'link' && n.getAttribute?.('href') === CSS_HREF)
      : null);
  if (existing) {
    if (onLoad && !existing.sheet) {
      existing.addEventListener?.('load', onLoad, { once: true });
      return () => existing.removeEventListener?.('load', onLoad);
    }
    return () => {};
  }
  const link = doc.createElement('link');
  link.setAttribute('rel', 'stylesheet');
  link.setAttribute('href', CSS_HREF);
  if (onLoad) link.addEventListener?.('load', onLoad, { once: true });
  doc.head.appendChild(link);
  return onLoad ? () => link.removeEventListener?.('load', onLoad) : () => {};
}

function defaultFetchJson(url) {
  return fetch(url, { cache: 'no-store' }).then((r) => {
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return r.json();
  });
}

function localizedCityName(key) {
  if (!key) return '';
  if (has(`reboot_cities.${key}`)) return t(`reboot_cities.${key}`);
  if (has(`city.${key}`)) return t(`city.${key}`);
  return key;
}

function localizedProvinceName(key) {
  if (!key) return '';
  if (has(`reboot_provinces.${key}`)) return t(`reboot_provinces.${key}`);
  return key;
}

function localizedFactionName(faction) {
  if (!faction) return t('reboot_map2d.unowned');
  if (faction.name) return faction.name;
  const key = faction.key ?? '';
  if (has(`reboot_factions.${key}`)) return t(`reboot_factions.${key}`);
  if (has(`faction.${key}`)) return t(`faction.${key}`);
  if (has(`officer.${key}`)) return t(`officer.${key}`);
  return key || t('reboot_map2d.unowned');
}

// ---------- Main View Factory (compatible with shell.registerView('strategy', createStrategy2d)) ----------

// ---------- Baked 3D sandtable board (reboot-flat-board/v2, tools/bake_reboot_flat.mjs --mode=sandtable) ----------

const SANDTABLE_SCHEMA = 'reboot-flat-board/v2';
// The classic flat pictures the town atlas was photographed for are 3698 px across; ours are taken by the same lens.
const CLASSIC_BOARD_WIDTH = 3698;
const TOWN_TIERS = Object.freeze(['capital', 'major', 'county', 'pass']);
const TABLE_BG = Object.freeze({ spring: '#19120c', summer: '#111a18', autumn: '#1f130a', winter: '#131922' });

function decodeLandMask(meta) {
  if (!meta || !Array.isArray(meta.rle) || !(meta.w > 0) || !(meta.h > 0)) return null;
  const out = new Uint8Array(meta.w * meta.h);
  let at = 0;
  for (let i = 0; i + 1 < meta.rle.length; i += 2) {
    const val = meta.rle[i] ? 1 : 0;
    const run = meta.rle[i + 1];
    out.fill(val, at, Math.min(out.length, at + run));
    at += run;
  }
  return out;
}

// Bilinear lookup of (lon, lat) on the bake's projection grid: board px through the real sandtable camera.
function projectOnGrid(grid, lon, lat) {
  if (!grid || !Array.isArray(grid.pts)) return null;
  const { cols, rows, lonMin, lonMax, latMin, latMax, pts } = grid;
  const fx = clamp((lon - lonMin) / (lonMax - lonMin), 0, 1) * (cols - 1);
  const fy = clamp((latMax - lat) / (latMax - latMin), 0, 1) * (rows - 1);
  const c0 = Math.min(cols - 2, Math.floor(fx));
  const r0 = Math.min(rows - 2, Math.floor(fy));
  const tx = fx - c0;
  const ty = fy - r0;
  const at = (r, c) => [pts[(r * cols + c) * 2], pts[(r * cols + c) * 2 + 1]];
  const p00 = at(r0, c0);
  const p10 = at(r0, c0 + 1);
  const p01 = at(r0 + 1, c0);
  const p11 = at(r0 + 1, c0 + 1);
  return {
    x: (p00[0] * (1 - tx) + p10[0] * tx) * (1 - ty) + (p01[0] * (1 - tx) + p11[0] * tx) * ty,
    y: (p00[1] * (1 - tx) + p10[1] * tx) * (1 - ty) + (p01[1] * (1 - tx) + p11[1] * tx) * ty,
  };
}

function townBandOf(worldZ) {
  if (!Number.isFinite(worldZ)) return 1;
  if (worldZ <= -3.5) return 0;
  if (worldZ <= 3.0) return 1;
  return 2;
}

export function createStrategy2d({
  stageEl,
  rootEl,
  campaign = null,
  shell = null,
  doc = globalThis.document,
  win = globalThis.window ?? globalThis,
  fetchJson = defaultFetchJson,
  switchRuleset = null,
  params = {},
  data = null,
} = {}) {
  const bounds = MAP_BOUNDS;
  // Board-space geometry the camera, layers and backdrop work in: MAP_BOUNDS (procedural), or the baked sandtable's picture.
  const geom = { width: bounds.width, height: bounds.height };
  let boardMeta = null;
  let townsMeta = null;
  let sandtable = false;
  // 'pending' while board.json is fetched: an external picture is never drawn on the wrong geometry.
  let boardState = params?.proceduralOnly ? 'v1' : 'pending';
  let defaultCenter = { ...DEFAULT_CENTER };
  let focusedCityId = null;
  let userPanned = false;
  const townImages = new Map();
  const townAttempted = new Set();
  const initialSeason = (() => {
    if (params?.season && SEASONS.includes(params.season)) return params.season;
    const m = Number.isInteger(campaign?.month) ? campaign.month : 0;
    return SEASONS[Math.floor(((m % 12) + 12) % 12 / 3)] ?? 'spring';
  })();

  const externalUi = Boolean(params?.externalUi);
  const parsedZoom = Number(params?.zoom ?? 1.0);
  const state = {
    season: initialSeason,
    zoom: clamp(Number.isFinite(parsedZoom) ? parsedZoom : 1.0, MIN_ZOOM, MAX_ZOOM),
    cx: DEFAULT_CENTER.cx,
    cy: DEFAULT_CENTER.cy,
    selectedCityId: null,
    hoveredCityId: null,
    layers: {
      territory: params?.territory === true,
      provinces: params?.provinces !== false,
      roads: params?.roads !== false,
    },
    legendOpen: (win?.innerWidth ?? 1280) > 720,
    destroyed: false,
  };
  const uiInsets = { left: 0, right: 0, top: null, bottom: null };
  const selectionListeners = new Set();
  let seasonTimer = null;

  let cities = [];
  let cityById = new Map();
  let provinces = [];
  let provinceById = new Map();
  let provinceCentroids = [];
  let factions = [];
  let factionById = new Map();
  let roadEdges = [];
  let visibleLabels = [];
  let cityScreenPos = new Map();

  // Cached per-season canvases & optional external baked images
  const proceduralCache = new Map();
  const externalImages = new Map();
  const externalAttempted = new Set();
  let landMask = null;
  let territoryCanvas = null;
  let provinceCanvas = null;

  // Viewport geometry
  let viewW = Math.max(320, win?.innerWidth ?? 1280);
  let viewH = Math.max(240, win?.innerHeight ?? 720);
  let dpr = Math.min(2, win?.devicePixelRatio ?? 1);

  const h = (tag, attrs, ...kids) => makeEl(doc, tag, attrs, ...kids);

  // Mount canvas inside stageEl (inline fixed inset prevents 300x150 default canvas box before stylesheet finishes loading)
  const stageWrap = h('div', {
    class: 's2d-stage-wrap',
    'data-strategy-2d': 'true',
    style: { position: 'fixed', inset: '0' },
  });
  const canvas = h('canvas', {
    class: 's2d-canvas',
    role: 'img',
    'data-map-mode': 'procedural',
    'data-backdrop-source': 'procedural',
    'aria-label': t('reboot_map2d.map_aria_label'),
    style: { display: 'block', width: '100%', height: '100%' },
  });
  stageWrap.appendChild(canvas);
  if (stageEl) {
    clearNode(stageEl);
    stageEl.appendChild(stageWrap);
  }

  const ctx2d = canvas.getContext?.('2d') ?? null;

  // Mount HUD inside rootEl (skipped when externalUi mounts its own Strategy Workspace HUD)
  const hudRoot = externalUi ? null : h('div', { class: 's2d-hud', 'data-reboot-screen': 'strategy', 'data-strategy-2d-hud': 'true' });
  const toolbarEl = externalUi ? null : h('header', { class: 's2d-toolbar' });
  const bodyEl = externalUi ? null : h('div', { class: 's2d-body' });
  const legendWrapEl = externalUi ? null : h('div', { class: 's2d-legend-wrap' });
  const drawerSlotEl = externalUi ? null : h('div', {});
  const hintEl = externalUi ? null : h('div', { class: 's2d-hint' });
  if (hudRoot) {
    bodyEl.appendChild(legendWrapEl);
    bodyEl.appendChild(drawerSlotEl);
    hudRoot.appendChild(toolbarEl);
    hudRoot.appendChild(bodyEl);
    hudRoot.appendChild(hintEl);
    if (rootEl) {
      clearNode(rootEl);
      rootEl.appendChild(hudRoot);
    }
  }

  function toolbarClearance() {
    if (externalUi && uiInsets.top != null) return uiInsets.top;
    return viewW <= 720 ? 78 : 54;
  }

  function baseScale() {
    if (sandtable) {
      return Math.max(viewW / geom.width, viewH / geom.height) * 1.25;
    }
    const availW = externalUi ? Math.max(240, viewW - uiInsets.left - uiInsets.right - 16) : (viewW - 16);
    const bottomPad = externalUi ? (uiInsets.bottom ?? 0) : 0;
    const availH = Math.max(200, viewH - toolbarClearance() - bottomPad);
    return Math.min(availW / geom.width, availH / geom.height);
  }

  function minZoom() {
    if (!sandtable) return MIN_ZOOM;
    const availW = externalUi ? Math.max(240, viewW - uiInsets.left - uiInsets.right - 16) : (viewW - 16);
    const bottomPad = externalUi ? (uiInsets.bottom ?? 0) : 0;
    const availH = Math.max(200, viewH - toolbarClearance() - bottomPad);
    const containScale = Math.min(availW / geom.width, availH / geom.height);
    return clamp(Math.min(0.45, containScale / Math.max(1e-4, baseScale())), 0.35, MIN_ZOOM);
  }

  function currentScale() {
    return baseScale() * state.zoom;
  }

  function viewCenterX() {
    if (!externalUi) return viewW * 0.5;
    const usableW = Math.max(200, viewW - uiInsets.left - uiInsets.right);
    return uiInsets.left + usableW * 0.5;
  }

  function viewCenterY() {
    const topPad = toolbarClearance();
    const bottomReserve = externalUi
      ? (uiInsets.bottom ?? 0)
      : ((viewW <= 720 && state.selectedCityId != null) ? Math.round(viewH * 0.42) : 0);
    return topPad + Math.max(120, viewH - topPad - bottomReserve) * 0.5;
  }

  function boardToScreen(bx, by) {
    const s = currentScale();
    return {
      x: viewCenterX() + (bx - state.cx) * s,
      y: viewCenterY() + (by - state.cy) * s,
    };
  }

  function screenToBoard(sx, sy) {
    const s = currentScale();
    return {
      x: state.cx + (sx - viewCenterX()) / s,
      y: state.cy + (sy - viewCenterY()) / s,
    };
  }

  function clampCamera() {
    if (!sandtable) {
      state.cx = clamp(state.cx, geom.width * 0.06, geom.width * 0.94);
      state.cy = clamp(state.cy, geom.height * 0.06, geom.height * 0.94);
      return;
    }
    const s = currentScale();
    const leftInset = externalUi ? uiInsets.left : 0;
    const rightInset = externalUi ? uiInsets.right : 0;
    const topPad = toolbarClearance();
    const bottomPad = externalUi ? (uiInsets.bottom ?? 0) : 0;
    const vcx = viewCenterX();
    const vcy = viewCenterY();

    const minCx = (vcx - leftInset) / s;
    const maxCx = geom.width - (viewW - rightInset - vcx) / s;
    state.cx = minCx > maxCx ? geom.width * 0.5 : clamp(state.cx, minCx, maxCx);

    const minCy = (vcy - topPad) / s;
    const maxCy = geom.height - (viewH - bottomPad - vcy) / s;
    state.cy = minCy > maxCy ? geom.height * 0.5 : clamp(state.cy, minCy, maxCy);
  }

  function syncBodySeason() {
    const pal = SEASON_PALETTES[state.season] ?? SEASON_PALETTES.spring;
    if (doc?.body?.dataset) doc.body.dataset.season = pal.seasonClass;
  }

  function resizeCanvas() {
    const rect = stageWrap.getBoundingClientRect?.();
    if (rect && rect.width >= 200 && rect.height >= 200) {
      viewW = Math.round(rect.width);
      viewH = Math.round(rect.height);
    } else {
      viewW = Math.max(320, win?.innerWidth ?? 1280);
      viewH = Math.max(240, win?.innerHeight ?? 720);
    }
    dpr = Math.min(2, win?.devicePixelRatio ?? 1);
    canvas.width = Math.round(viewW * dpr);
    canvas.height = Math.round(viewH * dpr);
  }

  function getProceduralBackdrop(season) {
    if (proceduralCache.has(season)) return proceduralCache.get(season);
    const off = makeScratchCanvas(bounds.width, bounds.height, doc);
    const g = off?.getContext?.('2d');
    if (g) {
      renderProceduralTerrain(g, season, bounds, { doc });
      proceduralCache.set(season, off);
      return off;
    }
    return null;
  }

  function tryLoadExternalSeason(season) {
    if (params?.proceduralOnly || externalAttempted.has(season)) return;
    externalAttempted.add(season);
    if (typeof win?.Image !== 'function') return;
    const candidates = [`assets/reboot/flat/${season}.webp`, `assets/reboot/flat/${season}.png`];
    const attempt = (idx) => {
      if (state.destroyed || idx >= candidates.length) return;
      const img = new win.Image();
      img.decoding = 'async';
      img.onload = () => {
        if (state.destroyed) return;
        if (img.naturalWidth > 0 && img.naturalHeight > 0) {
          externalImages.set(season, img);
          if (state.season === season) render();
        }
      };
      img.onerror = () => attempt(idx + 1);
      img.src = candidates[idx];
    };
    attempt(0);
  }

  function tryLoadTownAtlas(season) {
    if (!sandtable || townAttempted.has(season) || typeof win?.Image !== 'function') return;
    const file = boardMeta?.townsAtlas?.images?.[season];
    if (!file) return;
    townAttempted.add(season);
    const img = new win.Image();
    img.decoding = 'async';
    img.onload = () => {
      if (state.destroyed || !(img.naturalWidth > 0)) return;
      townImages.set(season, img);
      if (state.season === season) render();
    };
    img.src = `assets/reboot/flat/${file}`;
  }

  function cityBoardPos(c) {
    if (sandtable) {
      const cc = boardMeta?.cityCoords?.[c.key];
      if (Array.isArray(cc)) return { x: cc[0], y: cc[1], z: cc[2] };
      const gp = projectOnGrid(boardMeta?.projectionGrid, c.lon, c.lat);
      if (gp) return { x: gp.x, y: gp.y, z: -(c.lat - 31.5) };
    }
    const pos = projectLonLat(c.lon, c.lat, bounds);
    return { x: pos.x, y: pos.y, z: -(c.lat - 31.5) };
  }

  function relayoutCities() {
    for (const c of cities) {
      const p = cityBoardPos(c);
      c.bx = p.x;
      c.by = p.y;
      c.worldZ = p.z;
    }
    provinceCentroids = provinces.map((p) => {
      const members = cities.filter((c) => c.province === p.id);
      if (!members.length) return null;
      const bx = members.reduce((s, c) => s + c.bx, 0) / members.length;
      const by = members.reduce((s, c) => s + c.by, 0) / members.length;
      return { id: p.id, key: p.key, bx, by };
    }).filter(Boolean);
  }

  function applyBoardMeta(meta, towns) {
    if (state.destroyed) return;
    if (meta?.schema !== SANDTABLE_SCHEMA || !Array.isArray(meta.size)) {
      boardState = 'v1';
      render();
      return;
    }
    boardMeta = meta;
    townsMeta = towns && Array.isArray(towns.towns) ? towns : null;
    sandtable = true;
    boardState = 'v2';
    geom.width = meta.size[0];
    geom.height = meta.size[1];
    defaultCenter = {
      cx: geom.width * (meta.frameless ? 0.52 : 0.5),
      cy: geom.height * (meta.frameless ? 0.39 : 0.47),
    };
    landMask = null;
    if (cities.length) {
      relayoutCities();
      rebuildDynamicCaches();
    }
    const targetFocusId = focusedCityId ?? (!userPanned ? state.selectedCityId : null);
    const focusCity = targetFocusId != null ? cityById.get(targetFocusId) : null;
    if (focusCity) {
      state.cx = focusCity.bx;
      state.cy = focusCity.by;
    } else if (!userPanned) {
      state.cx = defaultCenter.cx;
      state.cy = defaultCenter.cy;
    }
    clampCamera();
    if (canvas.dataset) canvas.dataset.mapMode = 'sandtable';
    tryLoadTownAtlas(state.season);
    render();
  }

  function loadBoardMeta() {
    if (boardState !== 'pending') return;
    Promise.resolve()
      .then(() => Promise.all([
        fetchJson('assets/reboot/flat/board.json'),
        Promise.resolve().then(() => fetchJson('assets/reboot/flat/towns.json')).catch(() => null),
      ]))
      .then(([meta, towns]) => applyBoardMeta(meta, towns))
      .catch(() => {
        if (state.destroyed) return;
        boardState = 'v1';
        render();
      });
  }

  function rebuildDynamicCaches() {
    if (sandtable) {
      const mm = boardMeta?.landMask;
      const maskW = mm?.w ?? 160;
      const maskH = mm?.h ?? 128;
      if (!landMask) landMask = decodeLandMask(mm);
      const gw = 480;
      const gh = Math.max(240, Math.round(gw * (geom.height / geom.width)));
      const radiusScale = geom.width / bounds.width;
      territoryCanvas = buildTerritoryLayer(cities, factionById, landMask, gw, gh, geom, doc, {
        maskW,
        maskH,
        radiusScale,
        interiorAlpha: 14,
        rimAlpha: 78,
        borderAlpha: 215,
      });
      provinceCanvas = buildProvinceLayer(cities, landMask, maskW, maskH, geom, doc, { radiusScale });
      return;
    }
    const gw = 480;
    const gh = 360;
    if (!landMask) landMask = buildLandMask(gw, gh, bounds, doc);
    territoryCanvas = buildTerritoryLayer(cities, factionById, landMask, gw, gh, bounds, doc);
    provinceCanvas = buildProvinceLayer(cities, landMask, gw, gh, bounds, doc);
  }

  function ingestData({ cities: rawCities, provinces: rawProvinces, factions: rawFactions }) {
    const campaignCityFaction = new Map();
    for (const cc of campaign?.cities ?? []) {
      const cid = cc.id ?? cc.cityId;
      if (Number.isInteger(cid) && Number.isInteger(cc.faction)) {
        campaignCityFaction.set(cid, cc.faction);
      }
    }

    const mergedFactions = new Map();
    for (const f of rawFactions ?? []) {
      mergedFactions.set(f.id, { ...f });
    }
    for (const cf of campaign?.factions ?? []) {
      const prev = mergedFactions.get(cf.id) ?? {};
      mergedFactions.set(cf.id, { ...prev, ...cf });
    }
    factions = [...mergedFactions.values()].sort((a, b) => a.id - b.id);
    factionById = new Map(factions.map((f) => [f.id, f]));

    provinces = (rawProvinces ?? []).map((p) => ({ ...p }));
    provinceById = new Map(provinces.map((p) => [p.id, p]));

    cities = (rawCities ?? []).map((c) => {
      const pos = cityBoardPos(c);
      const faction = campaignCityFaction.has(c.id)
        ? campaignCityFaction.get(c.id)
        : (Number.isInteger(c.faction) ? c.faction : (c.init?.faction ?? -1));
      const isPass = Boolean(c.isPass || c.tier === 'pass');
      return {
        ...c,
        isPass,
        tier: isPass ? 'pass' : (c.tier ?? 'county'),
        faction,
        bx: pos.x,
        by: pos.y,
        worldZ: pos.z,
        roads: Array.isArray(c.roads) ? [...c.roads] : [],
      };
    });
    cityById = new Map(cities.map((c) => [c.id, c]));

    // Deduplicated symmetric undirected road edges
    const seenEdge = new Set();
    roadEdges = [];
    for (const c of cities) {
      for (const nid of c.roads) {
        if (!cityById.has(nid) || nid === c.id) continue;
        const a = Math.min(c.id, nid);
        const b = Math.max(c.id, nid);
        const key = `${a}:${b}`;
        if (seenEdge.has(key)) continue;
        seenEdge.add(key);
        const ca = cityById.get(a);
        const cb = cityById.get(b);
        roadEdges.push({ a, b, ca, cb, isPassEdge: ca.isPass || cb.isPass });
      }
    }

    // Province centroids for watermark labels
    provinceCentroids = provinces.map((p) => {
      const members = cities.filter((c) => c.province === p.id);
      if (!members.length) return null;
      const bx = members.reduce((s, c) => s + c.bx, 0) / members.length;
      const by = members.reduce((s, c) => s + c.by, 0) / members.length;
      return { id: p.id, key: p.key, bx, by };
    }).filter(Boolean);

    rebuildDynamicCaches();
  }

  function adjacentIdsOf(cityId) {
    if (cityId == null) return [];
    const c = cityById.get(cityId);
    if (!c) return [];
    return c.roads.filter((nid) => cityById.has(nid));
  }

  function computeCurrentVisibleLabels(ctx = null) {
    cityScreenPos = new Map();
    const labelInputs = [];
    for (const c of cities) {
      const sp = boardToScreen(c.bx, c.by);
      cityScreenPos.set(c.id, sp);
      if (sp.x < -40 || sp.x > viewW + 40 || sp.y < -40 || sp.y > viewH + 40) continue;
      const name = localizedCityName(c.key);
      const fontSize = c.tier === 'capital' ? 13 : (c.tier === 'major' || c.isPass) ? 12 : 11;
      let measuredW;
      if (ctx && typeof ctx.measureText === 'function') {
        ctx.font = `${c.tier === 'capital' ? '700' : '600'} ${fontSize}px "Noto Serif SC", "Songti SC", sans-serif`;
        measuredW = Math.ceil(ctx.measureText(name).width);
      } else {
        measuredW = estimateTextWidth(name, fontSize);
      }
      const pillW = Math.max(measuredW + (c.tier === 'capital' ? 16 : 12) + (c.isPass ? 13 : 0), c.isPass ? 42 : 28);
      const pillH = c.tier === 'capital' ? 22 : (c.tier === 'major' || c.isPass) ? 20 : 18;
      labelInputs.push({
        id: c.id,
        key: c.key,
        tier: c.tier,
        isPass: c.isPass,
        faction: c.faction,
        x: sp.x,
        y: sp.y,
        text: name,
        fontSize,
        width: pillW,
        height: pillH,
      });
    }
    const s = currentScale();
    const effectiveLabelZoom = sandtable
      ? state.zoom
      : ((viewW <= 720 || viewH <= 480) ? Math.min(state.zoom, s / 0.58) : state.zoom);
    const leftReserve = externalUi ? Math.max(8, uiInsets.left + 8) : 8;
    const rightReserve = externalUi
      ? Math.max(8, uiInsets.right + 8)
      : ((viewW > 720 && state.selectedCityId != null) ? 324 : 8);
    const bottomReserve = externalUi
      ? Math.max(8, (uiInsets.bottom ?? 0) + 8)
      : ((viewW <= 720 && state.selectedCityId != null) ? Math.round(viewH * 0.42) + 8 : 8);
    visibleLabels = layoutCityLabels(labelInputs, {
      zoom: effectiveLabelZoom,
      selectedId: state.selectedCityId,
      hoveredId: state.hoveredCityId,
      viewportWidth: Math.max(240, viewW),
      viewportHeight: Math.max(160, viewH),
      margin: 8,
      leftMargin: leftReserve,
      rightMargin: rightReserve,
      topMargin: toolbarClearance() + 4,
      bottomMargin: bottomReserve,
      pad: 4,
    });
  }

  function render() {
    if (state.destroyed) return;
    if (!ctx2d || typeof ctx2d.save !== 'function') {
      computeCurrentVisibleLabels(null);
      return;
    }
    const ctx = ctx2d;
    const pal = SEASON_PALETTES[state.season] ?? SEASON_PALETTES.spring;
    const s = currentScale();

    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // Fill outer viewport: frameless HD-2D blends into deep ocean; framed/v1 keeps table/deep sea
    const seamlessBg = boardState === 'v1' || Boolean(sandtable && boardMeta?.frameless);
    ctx.fillStyle = seamlessBg ? pal.seaDeep : (TABLE_BG[state.season] ?? TABLE_BG.spring);
    ctx.fillRect(0, 0, viewW, viewH);

    if (boardState === 'pending') {
      // board.json is on its way: never draw a picture or a town on the wrong geometry
      computeCurrentVisibleLabels(ctx);
      ctx.restore();
      return;
    }

    // Board-space transform
    const originX = viewCenterX() - state.cx * s;
    const originY = viewCenterY() - state.cy * s;

    ctx.save();
    ctx.translate(originX, originY);
    ctx.scale(s, s);

    // 1. Seasonal terrain-only backdrop (baked 3D sandtable picture, else cached procedural canvas)
    const ext = externalImages.get(state.season)
      ?? (sandtable ? SEASONS.map((sz) => externalImages.get(sz)).find(Boolean) : null);
    if (canvas.dataset) {
      canvas.dataset.mapMode = sandtable ? 'sandtable' : 'procedural';
      canvas.dataset.backdropSource = ext ? 'external' : 'procedural';
    }
    const backdrop = ext ?? (sandtable ? null : getProceduralBackdrop(state.season));
    if (backdrop) {
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(backdrop, 0, 0, geom.width, geom.height);
    } else if (!sandtable) {
      renderProceduralTerrain(ctx, state.season, bounds, { doc });
    }

    // 2. Dynamic territory influence layer (arbitrary N factions, crisp frontier ribbons)
    if (state.layers.territory && territoryCanvas) {
      ctx.save();
      if (sandtable) {
        ctx.globalAlpha = 0.85;
      } else {
        traceLandPath(ctx, bounds);
        ctx.clip();
      }
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(territoryCanvas, 0, 0, geom.width, geom.height);
      ctx.restore();
    }

    // 3. Toggleable 13 Provinces boundary & subtle tint layer (procedural map; the sandtable keeps province names only)
    if (state.layers.provinces && provinceCanvas && !sandtable) {
      ctx.save();
      traceLandPath(ctx, bounds);
      ctx.clip();
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(provinceCanvas, 0, 0, bounds.width, bounds.height);
      ctx.restore();
    }

    // 4. Symmetric Road Network layer
    const selId = state.selectedCityId;
    const adjSet = new Set(adjacentIdsOf(selId));
    if (state.layers.roads || selId != null) {
      ctx.lineCap = 'round';
      for (const edge of roadEdges) {
        const isActive = selId != null && (edge.a === selId || edge.b === selId);
        if (!state.layers.roads && !isActive) continue;

        const { ca, cb } = edge;
        const mx = (ca.bx + cb.bx) * 0.5;
        const my = (ca.by + cb.by) * 0.5;
        const dx = cb.bx - ca.bx;
        const dy = cb.by - ca.by;
        const len = Math.hypot(dx, dy) || 1;
        const curveSign = ((edge.a * 7 + edge.b * 13) % 2 === 0 ? 1 : -1);
        const curveAmt = Math.min(18 * (geom.width / bounds.width), len * 0.09) * curveSign;
        const qx = mx - (dy / len) * curveAmt;
        const qy = my + (dx / len) * curveAmt;

        ctx.beginPath();
        ctx.moveTo(ca.bx, ca.by);
        ctx.quadraticCurveTo(qx, qy, cb.bx, cb.by);

        if (isActive) {
          // Bright highlighted road from selected city
          ctx.strokeStyle = 'rgba(28, 18, 8, 0.72)';
          ctx.lineWidth = 5.4 / s;
          ctx.stroke();

          ctx.strokeStyle = '#ffe082';
          ctx.lineWidth = 3.0 / s;
          ctx.stroke();

          ctx.save();
          ctx.setLineDash([5 / s, 5 / s]);
          ctx.strokeStyle = '#fff9de';
          ctx.lineWidth = 1.4 / s;
          ctx.stroke();
          ctx.restore();
        } else if (sandtable) {
          // Post roads drawn on the sandtable as a soft parchment trail (the 3D board bakes no roads of its own)
          ctx.strokeStyle = 'rgba(30, 20, 10, 0.34)';
          ctx.lineWidth = (edge.isPassEdge ? 3.0 : 2.6) / s;
          ctx.stroke();
          ctx.strokeStyle = edge.isPassEdge ? 'rgba(250, 214, 150, 0.7)' : 'rgba(245, 224, 174, 0.62)';
          ctx.lineWidth = (edge.isPassEdge ? 1.5 : 1.3) / s;
          ctx.setLineDash(edge.isPassEdge ? [3 / s, 3 / s] : [6 / s, 4 / s]);
          ctx.stroke();
          ctx.setLineDash([]);
        } else {
          ctx.strokeStyle = 'rgba(34, 24, 14, 0.52)';
          ctx.lineWidth = (edge.isPassEdge ? 3.2 : 2.6) / s;
          ctx.stroke();

          ctx.strokeStyle = edge.isPassEdge ? 'rgba(222, 182, 118, 0.78)' : 'rgba(218, 194, 146, 0.72)';
          ctx.lineWidth = (edge.isPassEdge ? 1.6 : 1.3) / s;
          if (edge.isPassEdge) ctx.setLineDash([4 / s, 3 / s]);
          ctx.stroke();
          ctx.setLineDash([]);
        }
      }
    }

    ctx.restore(); // back to screen space (1:1 CSS px)

    // 5. Province watermark names (screen-space typography so crisp at every zoom)
    if (state.layers.provinces && provinceCentroids.length) {
      ctx.save();
      const wmSize = Math.round(clamp(12 + state.zoom * 3.5, 13, 22));
      ctx.font = `700 ${wmSize}px "Noto Serif SC", "Songti SC", serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      for (const p of provinceCentroids) {
        const sp = boardToScreen(p.bx, p.by);
        if (sp.x < -80 || sp.x > viewW + 80 || sp.y < -40 || sp.y > viewH + 40) continue;
        const name = localizedProvinceName(p.key);
        ctx.lineWidth = 3;
        ctx.strokeStyle = 'rgba(246, 236, 212, 0.42)';
        ctx.strokeText(name, sp.x, sp.y - 12);
        ctx.fillStyle = 'rgba(54, 34, 16, 0.56)';
        ctx.fillText(name, sp.x, sp.y - 12);
      }
      ctx.restore();
    }

    // 6. Cities & Passes: the classic 3D-photographed town miniatures on the sandtable, else crisp 2D iconography
    computeCurrentVisibleLabels(ctx);
    const iconScale = clamp(Math.pow(state.zoom, 0.28), 0.88, 1.42);
    const townAtlas = sandtable && townsMeta ? (townImages.get(state.season) ?? SEASONS.map((sz) => townImages.get(sz)).find(Boolean)) : null;

    // Draw counties first, then major/pass, then capitals & selected on top; towns north to south so nearer roofs overlap
    const drawOrder = [...cities].sort((a, b) => {
      if (townAtlas) return a.by - b.by || a.id - b.id;
      const rank = (c) => (c.id === selId ? 5 : c.tier === 'capital' ? 4 : c.isPass ? 3 : c.tier === 'major' ? 2 : 1);
      return rank(a) - rank(b) || a.id - b.id;
    });

    const s0 = baseScale();
    const townScale = sandtable
      ? clamp((geom.width / CLASSIC_BOARD_WIDTH) * 0.68 * s0 * Math.pow(Math.max(0.4, state.zoom), 0.52), 0.17, 0.46)
      : Math.max((geom.width / CLASSIC_BOARD_WIDTH) * 1.02 * s, 0.13);
    const traceDiamond = (cx, cy, rx, ry) => {
      ctx.beginPath();
      ctx.moveTo(cx, cy - ry);
      ctx.lineTo(cx + rx, cy);
      ctx.lineTo(cx, cy + ry);
      ctx.lineTo(cx - rx, cy);
      ctx.closePath();
    };
    const drawTown = (c, sp, color) => {
      const tierIdx = Math.max(0, TOWN_TIERS.indexOf(c.isPass ? 'pass' : c.tier));
      const band = townBandOf(c.worldZ);
      const meta = townsMeta.towns.find((tm) => tm.tier === TOWN_TIERS[tierIdx] && tm.band === band) ?? townsMeta.towns[tierIdx];
      const [cw, ch] = townsMeta.cell ?? [260, 230];
      const [ax, ay] = townsMeta.anchor ?? [130, 135];
      const k = townAtlas.naturalWidth / (cw * TOWN_TIERS.length);
      const sel = c.id === selId;
      const hov = c.id === state.hoveredCityId;
      const reach = adjSet.has(c.id);
      const rx = Math.max(9, (meta?.rx ?? 70) * townScale * 0.95);
      const ry = Math.max(6, (meta?.ry ?? 58) * townScale * 0.95);

      // Bronze-rimmed octagonal bastion plinth beneath fortified passes so they visually pop from cities
      if (c.isPass) {
        const prx = Math.max(11, 56 * townScale);
        const pry = Math.max(8, 36 * townScale);
        ctx.save();
        ctx.beginPath();
        ctx.moveTo(sp.x, sp.y - pry);
        ctx.lineTo(sp.x + prx * 0.72, sp.y - pry * 0.48);
        ctx.lineTo(sp.x + prx, sp.y);
        ctx.lineTo(sp.x + prx * 0.72, sp.y + pry * 0.48);
        ctx.lineTo(sp.x, sp.y + pry);
        ctx.lineTo(sp.x - prx * 0.72, sp.y + pry * 0.48);
        ctx.lineTo(sp.x - prx, sp.y);
        ctx.lineTo(sp.x - prx * 0.72, sp.y - pry * 0.48);
        ctx.closePath();
        ctx.fillStyle = 'rgba(32, 22, 12, 0.42)';
        ctx.fill();
        ctx.strokeStyle = sel ? '#ffe082' : 'rgba(218, 164, 78, 0.72)';
        ctx.lineWidth = sel ? 2.2 : 1.4;
        ctx.stroke();
        ctx.restore();
      }

      // Ground ring under the walls: selected gold seal, dashed reachable road end, soft hover glow
      if (sel || hov || reach) {
        if (c.isPass) {
          traceDiamond(sp.x, sp.y, rx * 1.05, ry * 0.88);
        } else {
          ctx.beginPath();
          ctx.ellipse(sp.x, sp.y, rx, ry, 0, 0, Math.PI * 2);
        }
        ctx.fillStyle = sel ? 'rgba(255, 214, 112, 0.26)' : hov ? 'rgba(255, 240, 196, 0.2)' : 'rgba(255, 224, 130, 0.1)';
        ctx.fill();
        ctx.strokeStyle = sel ? '#ffe082' : 'rgba(255, 228, 158, 0.9)';
        ctx.lineWidth = sel ? 2.4 : 1.6;
        if (reach && !sel && !hov) ctx.setLineDash([4, 3]);
        ctx.stroke();
        ctx.setLineDash([]);
      }

      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(
        townAtlas,
        tierIdx * cw * k, band * ch * k, cw * k, ch * k,
        sp.x - ax * townScale, sp.y - ay * townScale, cw * townScale, ch * townScale,
      );

      // The owner's banner on the town's north-east corner, crisp even with territory frontier overlay off
      if (c.faction >= 0) {
        const [fx, fy] = meta?.flag ?? [50, -48];
        const px = sp.x + fx * townScale;
        const py = sp.y + fy * townScale;
        const pole = Math.max(9, 34 * townScale);
        const fw = Math.max(8, 28 * townScale);
        const fh = Math.max(5, 17 * townScale);
        ctx.strokeStyle = '#3a2a1a';
        ctx.lineWidth = Math.max(1.2, 2.4 * townScale);
        ctx.beginPath();
        ctx.moveTo(px, py + pole);
        ctx.lineTo(px, py - 1);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(px, py - 1.5, Math.max(1.3, 2.2 * townScale), 0, Math.PI * 2);
        ctx.fillStyle = '#f2c868';
        ctx.fill();
        ctx.beginPath();
        ctx.moveTo(px, py);
        ctx.quadraticCurveTo(px + fw * 0.55, py + fh * 0.15, px + fw, py + fh * 0.45);
        ctx.lineTo(px, py + fh);
        ctx.closePath();
        ctx.fillStyle = color;
        ctx.fill();
        ctx.strokeStyle = 'rgba(16, 10, 6, 0.82)';
        ctx.lineWidth = 0.9;
        ctx.stroke();
      }
    };

    for (const c of drawOrder) {
      const sp = cityScreenPos.get(c.id);
      if (!sp || sp.x < -60 || sp.x > viewW + 60 || sp.y < -60 || sp.y > viewH + 60) continue;
      const fac = factionById.get(c.faction);
      if (townAtlas) {
        drawTown(c, sp, fac?.color ?? '#7a7468');
        continue;
      }
      drawCityIcon(ctx, c, sp.x, sp.y, fac?.color ?? '#7a7468', {
        selected: c.id === selId,
        hovered: c.id === state.hoveredCityId,
        reachable: adjSet.has(c.id),
        iconScale,
      });
    }

    // 7. Zoom-tiered collision-avoiding labels with leader ticks (computed above), classic .ctag plates
    const playerFactionId = Number.isInteger(campaign?.player) ? campaign.player : null;
    for (const lb of visibleLabels) {
      const fac = factionById.get(lb.faction);
      const isSelected = lb.id === selId;
      const isHovered = lb.id === state.hoveredCityId;
      const isReachable = adjSet.has(lb.id);
      const isMine = playerFactionId != null && lb.faction === playerFactionId;

      // Leader tick when displaced
      if (lb.leader) {
        ctx.beginPath();
        ctx.moveTo(lb.leader.x1, lb.leader.y1);
        ctx.lineTo(lb.leader.x2, lb.leader.y2);
        ctx.strokeStyle = isSelected ? 'rgba(255, 224, 130, 0.92)' : 'rgba(232, 206, 152, 0.65)';
        ctx.lineWidth = isSelected ? 1.6 : 1.1;
        ctx.stroke();
      }

      // Plate: warm bronze-obsidian for passes with battlements emblem, dark lacquer with owner stripe for cities
      drawRoundedRect(ctx, lb.left, lb.top, lb.width, lb.height, 3);
      if (lb.isPass) {
        ctx.fillStyle = isSelected
          ? 'rgba(84, 56, 18, 0.96)'
          : isHovered
            ? 'rgba(64, 42, 16, 0.94)'
            : 'rgba(34, 24, 14, 0.88)';
      } else {
        ctx.fillStyle = isSelected
          ? 'rgba(74, 50, 20, 0.95)'
          : isHovered
            ? 'rgba(58, 38, 16, 0.92)'
            : 'rgba(18, 12, 8, 0.8)';
      }
      ctx.shadowColor = 'rgba(0, 0, 0, 0.45)';
      ctx.shadowBlur = 5;
      ctx.shadowOffsetY = 1.5;
      ctx.fill();
      ctx.shadowColor = 'transparent';
      ctx.shadowBlur = 0;
      ctx.shadowOffsetY = 0;

      ctx.save();
      drawRoundedRect(ctx, lb.left, lb.top, lb.width, lb.height, 3);
      ctx.clip();
      ctx.fillStyle = fac?.color ?? '#8a8070';
      ctx.fillRect(lb.left, lb.bottom - 2.2, lb.width, 2.2);
      ctx.restore();

      if (lb.isPass || isSelected || isHovered || isReachable || isMine || lb.tier === 'capital') {
        drawRoundedRect(ctx, lb.left + 0.5, lb.top + 0.5, lb.width - 1, lb.height - 1, 3);
        ctx.strokeStyle = isSelected
          ? '#ffe890'
          : lb.isPass
            ? 'rgba(218, 162, 76, 0.85)'
            : isHovered || isReachable
              ? 'rgba(255, 216, 144, 0.85)'
              : isMine
                ? 'rgba(255, 216, 144, 0.5)'
                : 'rgba(216, 180, 106, 0.42)';
        ctx.lineWidth = isSelected ? 1.6 : (lb.isPass ? 1.1 : 1);
        ctx.stroke();
      }

      if (lb.isPass) {
        // Inline 3-merlon battlement fortress gate emblem on pass plate left
        const gx = lb.left + 5;
        const gy = lb.top + (lb.height - 8) * 0.5;
        ctx.fillStyle = isSelected ? '#ffe890' : '#f0c474';
        ctx.fillRect(gx, gy, 2, 2);
        ctx.fillRect(gx + 3, gy, 2, 2);
        ctx.fillRect(gx + 6, gy, 2, 2);
        ctx.fillRect(gx, gy + 2, 8, 6);
        ctx.fillStyle = '#22160c';
        ctx.fillRect(gx + 2.8, gy + 4.4, 2.4, 3.6);
      }

      // Name in the owner's lifted ink (warm parchment for unowned towns)
      const ink = fac ? tagInk(fac.color) : '#d8ccb8';
      ctx.font = `${lb.tier === 'capital' || isSelected || isMine ? '700' : '600'} ${lb.fontSize}px "Noto Serif SC", "Songti SC", sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = isSelected ? '#fff6d8' : ink;
      ctx.shadowColor = 'rgba(0, 0, 0, 0.85)';
      ctx.shadowBlur = 2;
      const textCx = lb.isPass ? (lb.left + 14 + (lb.width - 17) * 0.5) : lb.x;
      ctx.fillText(lb.text, textCx, lb.y - 0.5);
      ctx.shadowColor = 'transparent';
      ctx.shadowBlur = 0;
    }

    ctx.restore();
  }

  // ---------- HUD Rendering ----------

  function toggleLang() {
    const next = locale() === 'en' ? 'zh-Hans' : 'en';
    setLocale(next);
    try { setLang(next === 'en' ? 'en' : 'hans'); } catch {}
    if (doc?.documentElement) doc.documentElement.lang = next;
    onLocaleChange(next);
  }

  function renderToolbar() {
    if (externalUi || !toolbarEl) {
      canvas.setAttribute('aria-label', t('reboot_map2d.map_aria_label'));
      return;
    }
    clearNode(toolbarEl);
    const activeFaction = factionById.get(campaign?.player)
      ?? factions.find((f) => f.key === campaign?.playerFactionKey)
      ?? null;
    const dateText = t('reboot_map2d.date_ym', {
      year: campaign?.year ?? 189,
      month: (campaign?.month ?? 0) + 1,
    });

    const leftMeta = h('div', { class: 's2d-tb-group s2d-meta' },
      h('span', { class: 's2d-date' }, dateText),
      activeFaction ? h('span', { class: 's2d-ruler' },
        h('span', { class: 's2d-dot', style: { background: activeFaction.color } }),
        h('span', {}, t('reboot_map2d.ruler_active', { ruler: localizedFactionName(activeFaction) })),
      ) : null,
      h('span', { class: 's2d-badge' }, t('reboot_map2d.badge_pure2d')),
    );

    const seasonBtns = SEASONS.map((sz) => h('button', {
      class: `s2d-btn${state.season === sz ? ' on' : ''}`,
      type: 'button',
      'data-season': sz,
      'aria-pressed': String(state.season === sz),
      onclick: () => setSeason(sz),
    }, t(`reboot_map2d.season_${sz}`)));

    const layerBtns = [
      ['territory', 'reboot_map2d.layer_territory'],
      ['provinces', 'reboot_map2d.layer_provinces'],
      ['roads', 'reboot_map2d.layer_roads'],
    ].map(([layerKey, i18nKey]) => h('button', {
      class: `s2d-btn${state.layers[layerKey] ? ' on' : ''}`,
      type: 'button',
      'data-toggle': layerKey,
      'aria-pressed': String(state.layers[layerKey]),
      onclick: () => setLayer(layerKey, !state.layers[layerKey]),
    }, t(i18nKey)));

    const zoomGroup = h('div', { class: 's2d-seg' },
      h('button', {
        class: 's2d-btn',
        type: 'button',
        'data-action': 'zoom-out',
        'aria-label': t('reboot_map2d.btn_zoom_out'),
        onclick: () => setZoom(state.zoom / 1.25),
      }, '-'),
      h('span', { class: 's2d-zoom-val', 'data-zoom-readout': 'true' }, t('reboot_map2d.zoom_label', { pct: Math.round(state.zoom * 100) })),
      h('button', {
        class: 's2d-btn',
        type: 'button',
        'data-action': 'zoom-in',
        'aria-label': t('reboot_map2d.btn_zoom_in'),
        onclick: () => setZoom(state.zoom * 1.25),
      }, '+'),
      h('button', {
        class: 's2d-btn',
        type: 'button',
        'data-action': 'reset-view',
        onclick: () => resetView(),
      }, t('reboot_map2d.btn_reset_view')),
    );

    const navBtns = [
      h('button', {
        class: 's2d-btn',
        type: 'button',
        'data-action': 'toggle-lang',
        onclick: () => toggleLang(),
      }, t('reboot_map2d.btn_lang')),
    ];
    if (switchRuleset) {
      navBtns.push(h('button', {
        class: 's2d-btn',
        type: 'button',
        'data-action': 'switch-classic',
        onclick: () => switchRuleset('classic'),
      }, t('reboot_map2d.btn_switch_classic')));
    }
    if (shell?.openTitle) {
      navBtns.push(h('button', {
        class: 's2d-btn',
        type: 'button',
        'data-action': 'back-title',
        onclick: () => shell.openTitle(),
      }, t('reboot_map2d.btn_back_title')));
    }

    toolbarEl.appendChild(leftMeta);
    toolbarEl.appendChild(h('div', { class: 's2d-tb-group' },
      h('div', { class: 's2d-seg', 'data-season-bar': 'true' }, ...seasonBtns),
      h('div', { class: 's2d-seg', 'data-layer-bar': 'true' }, ...layerBtns),
      zoomGroup,
    ));
    toolbarEl.appendChild(h('div', { class: 's2d-tb-group' }, ...navBtns));

    hintEl.textContent = t('reboot_map2d.hint_controls');
    canvas.setAttribute('aria-label', t('reboot_map2d.map_aria_label'));
  }

  function renderLegend() {
    if (externalUi || !legendWrapEl) return;
    clearNode(legendWrapEl);
    const counts = new Map();
    let unownedCount = 0;
    for (const c of cities) {
      if (c.faction >= 0) counts.set(c.faction, (counts.get(c.faction) ?? 0) + 1);
      else unownedCount++;
    }

    const toggleBtn = h('button', {
      class: `s2d-btn${state.legendOpen ? ' on' : ''}`,
      type: 'button',
      'data-action': 'toggle-legend',
      'aria-pressed': String(state.legendOpen),
      onclick: () => {
        state.legendOpen = !state.legendOpen;
        renderLegend();
      },
    }, t('reboot_map2d.btn_legend'));

    if (state.legendOpen && factions.length) {
      const items = factions.map((f) => {
        const n = counts.get(f.id) ?? 0;
        return h('button', {
          class: 's2d-legend-item',
          type: 'button',
          'data-legend-faction': String(f.id),
          onclick: () => {
            const cap = cityById.get(f.capital) ?? cities.find((c) => c.faction === f.id);
            if (cap) {
              panToCity(cap.id, Math.max(state.zoom, 1.55));
              selectCity(cap.id);
            }
          },
        },
        h('span', { class: 's2d-legend-name' },
          h('span', { class: 's2d-dot', style: { background: f.color } }),
          h('span', {}, localizedFactionName(f)),
        ),
        h('span', { class: 's2d-legend-count' }, t('reboot_map2d.legend_cities', { n })));
      });
      if (unownedCount > 0) {
        items.push(h('div', { class: 's2d-legend-item s2d-legend-full' },
          h('span', { class: 's2d-legend-name' },
            h('span', { class: 's2d-dot', style: { background: '#7a7468' } }),
            h('span', {}, t('reboot_map2d.legend_unowned')),
          ),
          h('span', { class: 's2d-legend-count' }, t('reboot_map2d.legend_cities', { n: unownedCount })),
        ));
      }
      legendWrapEl.appendChild(h('div', { class: 's2d-legend', 'data-legend-panel': 'true' },
        h('div', { class: 's2d-legend-head' },
          h('span', {}, t('reboot_map2d.legend_title')),
          h('span', {}, String(factions.length)),
        ),
        h('div', { class: 's2d-legend-list' }, ...items),
      ));
    }
    legendWrapEl.appendChild(toggleBtn);
  }

  function renderDrawer() {
    if (externalUi || !drawerSlotEl) return;
    clearNode(drawerSlotEl);
    if (state.selectedCityId == null) return;
    const city = cityById.get(state.selectedCityId);
    if (!city) return;

    const prov = provinceById.get(city.province);
    const fac = factionById.get(city.faction);
    const stats = city.init ?? {};
    const facilities = city.facilities ?? {};
    const facList = [];
    if (facilities.weaponShop) facList.push(t('reboot_map2d.facility_weapon_shop'));
    if (facilities.market) facList.push(t('reboot_map2d.facility_market'));
    if (facilities.clinic) facList.push(t('reboot_map2d.facility_clinic'));

    const adjChips = adjacentIdsOf(city.id).map((nid) => {
      const nb = cityById.get(nid);
      const nFac = factionById.get(nb.faction);
      return h('button', {
        class: 's2d-road-chip',
        type: 'button',
        'data-adjacent-city': String(nb.id),
        'data-adjacent-key': nb.key,
        onclick: () => {
          selectCity(nb.id);
          panToCity(nb.id);
        },
      },
      h('span', { class: 's2d-dot', style: { background: nFac?.color ?? '#7a7468' } }),
      h('span', {}, localizedCityName(nb.key)));
    });

    const statItems = [
      ['reboot_map2d.stat_commerce', stats.commerce],
      ['reboot_map2d.stat_agriculture', stats.agriculture],
      ['reboot_map2d.stat_defense', stats.defense],
      ['reboot_map2d.stat_order', stats.order],
      ['reboot_map2d.stat_flood', stats.flood],
      ['reboot_map2d.stat_pop', stats.pop],
      ['reboot_map2d.stat_manpower', stats.manpower],
      ['reboot_map2d.stat_gold', stats.gold],
      ['reboot_map2d.stat_rice', stats.rice],
    ].map(([labelKey, val]) => h('div', { class: 's2d-stat' },
      h('span', { class: 's2d-stat-k' }, t(labelKey)),
      h('span', { class: 's2d-stat-v' }, val != null ? String(val) : '-'),
    ));

    const drawer = h('aside', {
      class: 's2d-drawer',
      'data-city-drawer': 'true',
      'data-city-id': String(city.id),
      'data-city-key': city.key,
    },
    h('div', { class: 's2d-drawer-head' },
      h('div', {},
        h('h3', { class: 's2d-drawer-title' }, localizedCityName(city.key)),
        h('div', { class: 's2d-drawer-sub' },
          h('span', { class: `s2d-pill${city.isPass ? ' pass' : city.tier === 'capital' ? ' capital' : ''}` }, t(`reboot_map2d.tier_${city.tier}`)),
          prov ? h('span', { class: 's2d-pill' }, localizedProvinceName(prov.key)) : null,
          city.terrain ? h('span', { class: 's2d-pill' }, t(`reboot_map2d.terrain_${city.terrain}`)) : null,
        ),
      ),
      h('button', {
        class: 's2d-btn',
        type: 'button',
        'data-action': 'close-drawer',
        onclick: () => selectCity(null),
      }, t('reboot_map2d.btn_close')),
    ),
    h('div', { class: 's2d-owner-row' },
      h('span', { class: 's2d-owner-label' }, t('reboot_map2d.drawer_owner')),
      h('span', { class: 's2d-owner-val' },
        h('span', { class: 's2d-dot', style: { background: fac?.color ?? '#7a7468' } }),
        h('span', {}, localizedFactionName(fac)),
      ),
    ),
    h('div', { class: 's2d-stats-grid' }, ...statItems),
    h('div', {},
      h('div', { class: 's2d-section-label' }, t('reboot_map2d.drawer_facilities')),
      facList.length
        ? h('div', { class: 's2d-facilities' }, ...facList.map((f) => h('span', { class: 's2d-pill' }, f)))
        : h('div', { class: 's2d-empty' }, t('reboot_map2d.drawer_no_facilities')),
    ),
    h('div', {},
      h('div', { class: 's2d-section-label' }, t('reboot_map2d.drawer_adjacent')),
      h('div', { class: 's2d-roads-list' }, ...adjChips),
    ));

    drawerSlotEl.appendChild(drawer);
  }

  function refreshZoomReadout() {
    if (externalUi || !toolbarEl) return;
    const el = toolbarEl.querySelector?.('[data-zoom-readout="true"]');
    if (el) el.textContent = t('reboot_map2d.zoom_label', { pct: Math.round(state.zoom * 100) });
  }

  // ---------- Pointer (Mouse Drag + Wheel + Multi-Touch Pinch) & Keyboard Controls ----------

  function hitTestCity(sx, sy) {
    // 1. Check visible label pills first (reverse priority order = topmost drawn)
    for (let i = visibleLabels.length - 1; i >= 0; i--) {
      const lb = visibleLabels[i];
      if (sx >= lb.left - 2 && sx <= lb.right + 2 && sy >= lb.top - 2 && sy <= lb.bottom + 2) {
        return lb.id;
      }
    }
    // 2. Check city/pass anchor icons with generous touch/mouse hit radius
    let bestId = null;
    let bestDist = 24;
    for (const [id, sp] of cityScreenPos) {
      const d = Math.hypot(sx - sp.x, sy - sp.y);
      if (d < bestDist) {
        bestDist = d;
        bestId = id;
      }
    }
    return bestId;
  }

  function pointerCoords(ev) {
    const rect = canvas.getBoundingClientRect?.() ?? { left: 0, top: 0 };
    return { x: ev.clientX - rect.left, y: ev.clientY - rect.top };
  }

  const activePointers = new Map();
  let dragStart = null;
  let dragMoved = false;
  let pinchPrev = null;

  function onPointerDown(ev) {
    if (ev.button != null && ev.button !== 0 && ev.pointerType === 'mouse') return;
    const pt = pointerCoords(ev);
    activePointers.set(ev.pointerId ?? 0, pt);
    try { canvas.setPointerCapture?.(ev.pointerId); } catch {}

    if (activePointers.size === 1) {
      dragStart = { x: pt.x, y: pt.y, cx: state.cx, cy: state.cy };
      dragMoved = false;
      pinchPrev = null;
    } else if (activePointers.size === 2) {
      const [p1, p2] = [...activePointers.values()];
      pinchPrev = {
        dist: Math.max(1, Math.hypot(p2.x - p1.x, p2.y - p1.y)),
        midX: (p1.x + p2.x) * 0.5,
        midY: (p1.y + p2.y) * 0.5,
      };
      dragMoved = true;
    }
  }

  function onPointerMove(ev) {
    const pt = pointerCoords(ev);
    const pid = ev.pointerId ?? 0;

    if (activePointers.has(pid)) {
      activePointers.set(pid, pt);
      if (activePointers.size >= 2) {
        const [p1, p2] = [...activePointers.values()];
        const dist = Math.max(1, Math.hypot(p2.x - p1.x, p2.y - p1.y));
        const midX = (p1.x + p2.x) * 0.5;
        const midY = (p1.y + p2.y) * 0.5;
        if (pinchPrev) {
          userPanned = true;
          focusedCityId = null;
          const s = currentScale();
          state.cx -= (midX - pinchPrev.midX) / s;
          state.cy -= (midY - pinchPrev.midY) / s;
          clampCamera();
          const factor = dist / pinchPrev.dist;
          setZoom(state.zoom * factor, midX, midY);
        }
        pinchPrev = { dist, midX, midY };
        return;
      }

      if (dragStart) {
        const dx = pt.x - dragStart.x;
        const dy = pt.y - dragStart.y;
        if (Math.hypot(dx, dy) > 5) {
          dragMoved = true;
          canvas.classList?.add?.('is-dragging');
        }
        if (dragMoved) {
          userPanned = true;
          focusedCityId = null;
          const s = currentScale();
          state.cx = dragStart.cx - dx / s;
          state.cy = dragStart.cy - dy / s;
          clampCamera();
          render();
        }
      }
      return;
    }

    // Mouse hover feedback
    const hit = hitTestCity(pt.x, pt.y);
    if (hit !== state.hoveredCityId) {
      state.hoveredCityId = hit;
      if (canvas.classList) canvas.classList.toggle('is-hovering', hit != null);
      render();
    }
  }

  function onPointerUp(ev) {
    const pid = ev.pointerId ?? 0;
    if (!activePointers.has(pid)) return;
    const pt = pointerCoords(ev);
    const wasSingle = activePointers.size === 1;
    const canceled = ev.type === 'pointercancel';
    activePointers.delete(pid);
    try { canvas.releasePointerCapture?.(pid); } catch {}
    canvas.classList?.remove?.('is-dragging');

    if (activePointers.size < 2) pinchPrev = null;
    if (activePointers.size === 1) {
      const [rem] = [...activePointers.values()];
      dragStart = { x: rem.x, y: rem.y, cx: state.cx, cy: state.cy };
      return;
    }

    if (!canceled && wasSingle && !dragMoved) {
      const hit = hitTestCity(pt.x, pt.y);
      selectCity(hit);
    }
    dragStart = null;
    dragMoved = false;
  }

  function onWheel(ev) {
    ev.preventDefault?.();
    const pt = pointerCoords(ev);
    const delta = clamp(ev.deltaY ?? 0, -180, 180);
    const factor = Math.exp(-delta * 0.0016);
    setZoom(state.zoom * factor, pt.x, pt.y);
  }

  function onKeyDown(ev) {
    if (doc?.querySelector?.('.rb-modal-backdrop')) return;
    const tag = String(ev.target?.tagName ?? '').toUpperCase();
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    const key = ev.key;
    const step = 110 / state.zoom;
    if (key === 'w' || key === 'W' || key === 'ArrowUp') {
      ev.preventDefault?.();
      userPanned = true;
      focusedCityId = null;
      state.cy -= step;
      clampCamera();
      render();
    } else if (key === 's' || key === 'S' || key === 'ArrowDown') {
      ev.preventDefault?.();
      userPanned = true;
      focusedCityId = null;
      state.cy += step;
      clampCamera();
      render();
    } else if (key === 'a' || key === 'A' || key === 'ArrowLeft') {
      ev.preventDefault?.();
      userPanned = true;
      focusedCityId = null;
      state.cx -= step;
      clampCamera();
      render();
    } else if (key === 'd' || key === 'D' || key === 'ArrowRight') {
      ev.preventDefault?.();
      userPanned = true;
      focusedCityId = null;
      state.cx += step;
      clampCamera();
      render();
    } else if (key === '+' || key === '=' || key === 'Add') {
      ev.preventDefault?.();
      setZoom(state.zoom * 1.25);
    } else if (key === '-' || key === '_' || key === 'Subtract') {
      ev.preventDefault?.();
      setZoom(state.zoom / 1.25);
    } else if (key === 'r' || key === 'R') {
      ev.preventDefault?.();
      resetView();
    } else if (key === 'Escape' && state.selectedCityId != null) {
      ev.preventDefault?.();
      selectCity(null);
    }
  }

  function onResize() {
    if (state.destroyed) return;
    const prevNarrow = viewW <= 720;
    resizeCanvas();
    const nowNarrow = viewW <= 720;
    if (!prevNarrow && nowNarrow && state.legendOpen) {
      state.legendOpen = false;
      renderLegend();
    }
    render();
  }

  let resizeObserver = null;
  if (typeof win?.ResizeObserver === 'function') {
    resizeObserver = new win.ResizeObserver(() => onResize());
    try { resizeObserver.observe(stageWrap); } catch {}
  }

  canvas.addEventListener?.('pointerdown', onPointerDown);
  canvas.addEventListener?.('pointermove', onPointerMove);
  canvas.addEventListener?.('pointerup', onPointerUp);
  canvas.addEventListener?.('pointercancel', onPointerUp);
  canvas.addEventListener?.('wheel', onWheel, { passive: false });
  win?.addEventListener?.('keydown', onKeyDown);
  win?.addEventListener?.('resize', onResize);

  // ---------- Public Imperative Controls ----------

  function setSeason(season) {
    if (!SEASONS.includes(season)) return;
    state.season = season;
    syncBodySeason();
    tryLoadExternalSeason(season);
    tryLoadTownAtlas(season);
    renderToolbar();
    render();
  }

  function setZoom(nextZoom, anchorSx = null, anchorSy = null) {
    const clamped = clamp(Number(nextZoom), minZoom(), MAX_ZOOM);
    if (!Number.isFinite(clamped)) return;
    if (anchorSx != null && anchorSy != null) {
      const before = screenToBoard(anchorSx, anchorSy);
      state.zoom = clamped;
      const after = screenToBoard(anchorSx, anchorSy);
      state.cx += before.x - after.x;
      state.cy += before.y - after.y;
      clampCamera();
    } else {
      state.zoom = clamped;
      clampCamera();
    }
    refreshZoomReadout();
    render();
  }

  function setLayer(name, enabled) {
    if (!(name in state.layers)) return;
    state.layers[name] = Boolean(enabled);
    renderToolbar();
    render();
  }

  function resetView() {
    state.zoom = 1.0;
    userPanned = false;
    const playerFac = factionById.get(campaign?.player);
    const cap = playerFac ? (cityById.get(playerFac.capital) ?? cities.find((c) => c.faction === playerFac.id)) : null;
    if (sandtable && cap) {
      focusedCityId = cap.id;
      state.cx = cap.bx;
      state.cy = cap.by;
    } else {
      focusedCityId = null;
      state.cx = defaultCenter.cx;
      state.cy = defaultCenter.cy;
    }
    clampCamera();
    refreshZoomReadout();
    render();
  }

  function panToCity(cityRef, targetZoom = null) {
    const city = typeof cityRef === 'string'
      ? cities.find((c) => c.key === cityRef)
      : cityById.get(cityRef);
    if (!city) return false;
    focusedCityId = city.id;
    userPanned = false;
    state.cx = city.bx;
    state.cy = city.by;
    if (targetZoom != null && Number.isFinite(Number(targetZoom))) {
      state.zoom = clamp(Number(targetZoom), minZoom(), MAX_ZOOM);
    }
    clampCamera();
    refreshZoomReadout();
    render();
    return true;
  }

  function selectCity(cityRef) {
    if (cityRef == null) {
      state.selectedCityId = null;
      renderDrawer();
      render();
      for (const fn of selectionListeners) {
        try { fn(null); } catch {}
      }
      return null;
    }
    const city = typeof cityRef === 'string'
      ? cities.find((c) => c.key === cityRef)
      : cityById.get(cityRef);
    state.selectedCityId = city ? city.id : null;
    renderDrawer();
    render();
    for (const fn of selectionListeners) {
      try { fn(city ?? null); } catch {}
    }
    return city ?? null;
  }

  function setUiInsets(next = {}) {
    if (!next || typeof next !== 'object') return;
    if ('left' in next) uiInsets.left = Math.max(0, Number(next.left) || 0);
    if ('right' in next) uiInsets.right = Math.max(0, Number(next.right) || 0);
    if ('top' in next) uiInsets.top = next.top == null ? null : Math.max(0, Number(next.top) || 0);
    if ('bottom' in next) uiInsets.bottom = next.bottom == null ? null : Math.max(0, Number(next.bottom) || 0);
    clampCamera();
    render();
  }

  function onSelectionChange(cb) {
    if (typeof cb !== 'function') return () => {};
    selectionListeners.add(cb);
    return () => selectionListeners.delete(cb);
  }

  function syncCampaign(nextCampaign = campaign) {
    campaign = nextCampaign ?? campaign;
    if (campaign?.cities) {
      const cmap = new Map();
      for (const cc of campaign.cities) {
        const cid = cc.id ?? cc.cityId;
        if (Number.isInteger(cid) && Number.isInteger(cc.faction)) cmap.set(cid, cc.faction);
      }
      for (const c of cities) {
        if (cmap.has(c.id)) c.faction = cmap.get(c.id);
      }
    }
    if (campaign?.factions) {
      for (const cf of campaign.factions) {
        const prev = factionById.get(cf.id);
        if (prev) Object.assign(prev, cf);
      }
    }
    const m = Number.isInteger(campaign?.month) ? campaign.month : null;
    if (m != null) {
      const nextSeason = SEASONS[Math.floor(((m % 12) + 12) % 12 / 3)] ?? state.season;
      if (nextSeason !== state.season) {
        if (doc?.body?.classList) {
          doc.body.classList.add('season-turning');
          if (seasonTimer) clearTimeout(seasonTimer);
          seasonTimer = setTimeout(() => doc.body.classList?.remove?.('season-turning'), 2400);
        }
        setSeason(nextSeason);
      }
    }
    rebuildDynamicCaches();
    renderToolbar();
    renderLegend();
    render();
  }

  function onLocaleChange() {
    renderToolbar();
    renderLegend();
    renderDrawer();
    render();
  }

  function getState() {
    return {
      season: state.season,
      zoom: state.zoom,
      cx: state.cx,
      cy: state.cy,
      selectedCityId: state.selectedCityId,
      hoveredCityId: state.hoveredCityId,
      layers: { ...state.layers },
      cityCount: cities.length,
      passCount: cities.filter((c) => c.isPass).length,
      factionCount: factions.length,
      provinceCount: provinces.length,
      locale: locale(),
      backdropSource: externalImages.has(state.season) ? 'external' : 'procedural',
      adjacentCityIds: adjacentIdsOf(state.selectedCityId),
    };
  }

  function getVisibleLabels() {
    return visibleLabels.map((lb) => ({ ...lb }));
  }

  function destroy() {
    if (state.destroyed) return;
    state.destroyed = true;
    if (seasonTimer) {
      clearTimeout(seasonTimer);
      seasonTimer = null;
    }
    doc?.body?.classList?.remove?.('season-turning');
    selectionListeners.clear();
    detachStylesheetListener?.();
    resizeObserver?.disconnect?.();
    activePointers.clear();
    canvas.removeEventListener?.('pointerdown', onPointerDown);
    canvas.removeEventListener?.('pointermove', onPointerMove);
    canvas.removeEventListener?.('pointerup', onPointerUp);
    canvas.removeEventListener?.('pointercancel', onPointerUp);
    canvas.removeEventListener?.('wheel', onWheel);
    win?.removeEventListener?.('keydown', onKeyDown);
    win?.removeEventListener?.('resize', onResize);
    if (stageWrap.parentNode) stageWrap.parentNode.removeChild(stageWrap);
    if (hudRoot?.parentNode) hudRoot.parentNode.removeChild(hudRoot);
    proceduralCache.clear();
    externalImages.clear();
    townImages.clear();
    territoryCanvas = null;
    provinceCanvas = null;
    landMask = null;
  }

  // Initial layout & data load
  const detachStylesheetListener = ensureStylesheet(doc, () => onResize());
  syncBodySeason();
  resizeCanvas();
  renderToolbar();
  tryLoadExternalSeason(state.season);
  loadBoardMeta();

  let ready;
  if (data) {
    ingestData(data);
    renderToolbar();
    renderLegend();
    render();
    ready = Promise.resolve();
  } else {
    ready = Promise.all([
      Promise.resolve().then(() => fetchJson('data/reboot/cities.json')),
      Promise.resolve().then(() => fetchJson('data/reboot/provinces.json')),
      Promise.resolve().then(() => fetchJson('data/reboot/factions.json')),
    ]).then(([citiesJson, provincesJson, factionsJson]) => {
      if (state.destroyed) return;
      ingestData({ cities: citiesJson, provinces: provincesJson, factions: factionsJson });
      renderToolbar();
      renderLegend();
      render();
    }).catch((err) => {
      if (state.destroyed) return;
      console.error('strategy2d: failed to load reboot map data', err);
      render();
    });
  }

  return {
    destroy,
    onLocaleChange,
    setSeason,
    setZoom,
    setLayer,
    resetView,
    panToCity,
    selectCity,
    setUiInsets,
    onSelectionChange,
    syncCampaign,
    getData: () => ({ cities, provinces, factions }),
    getState,
    getVisibleLabels,
    ready,
    canvas,
  };
}

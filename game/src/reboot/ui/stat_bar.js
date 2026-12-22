// Data-driven STAT_META 150-scale hexagonal radar & dual-segment stat bar renderer.
// Displays base fill + std gear steel + artifact gold + >150 overflow rail (qualifications remain hidden).
import { t } from '../../core/i18n.js';
import { BASE_STAT_MAX, clamp } from '../../core/reboot/ruleset.js';
import {
  STAT_META,
  getBaseStat,
  collectEquipmentBonuses,
  effStat,
} from '../../core/reboot/officer.js';
import { h, statLabel } from './dom.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

function svgEl(doc, tag, attrs = {}, ...kids) {
  const node = typeof doc.createElementNS === 'function'
    ? doc.createElementNS(SVG_NS, tag)
    : doc.createElement(tag);
  for (const [k, v] of Object.entries(attrs ?? {})) {
    if (v == null || v === false) continue;
    node.setAttribute(k, v === true ? '' : String(v));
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

function radarRadiusFor(val, r150, rMax) {
  const v = Math.max(0, Number(val ?? 0));
  if (v <= BASE_STAT_MAX) return (v / BASE_STAT_MAX) * r150;
  const extra = clamp((v - BASE_STAT_MAX) / 40, 0, 1);
  return r150 + extra * (rMax - r150);
}

function radarPoint(cx, cy, idx, count, radius) {
  const angle = -Math.PI / 2 + (idx * Math.PI * 2) / count;
  return [
    Number((cx + Math.cos(angle) * radius).toFixed(2)),
    Number((cy + Math.sin(angle) * radius).toFixed(2)),
  ];
}

function toPointsStr(pts) {
  return pts.map(([x, y]) => `${x},${y}`).join(' ');
}

export function renderStatBarRow(doc, g, officer, meta) {
  const key = meta.key;
  const base = getBaseStat(officer, key);
  const bonuses = collectEquipmentBonuses(g, officer, key);
  const effVal = effStat(g, officer, key);
  const stdBonus = bonuses.stdBonus ?? 0;
  const artifactBonus = bonuses.artifactBonus ?? 0;
  const itemTotal = bonuses.total ?? (stdBonus + artifactBonus);
  const isOver150 = effVal > BASE_STAT_MAX;

  const pct = (v) => `${clamp((v / BASE_STAT_MAX) * 100, 0, 100).toFixed(2)}%`;

  const baseMainEnd = Math.min(BASE_STAT_MAX, base);
  const stdMainEnd = Math.min(BASE_STAT_MAX, base + stdBonus);
  const artMainStart = Math.max(baseMainEnd, stdMainEnd);
  const artMainEnd = Math.min(BASE_STAT_MAX, effVal);

  const mainChildren = [
    h(doc, 'span', {
      class: 'rb-seg-base',
      style: { width: pct(baseMainEnd) },
    }),
  ];

  if (stdMainEnd > baseMainEnd) {
    mainChildren.push(h(doc, 'span', {
      class: 'rb-seg-std',
      style: { left: pct(baseMainEnd), width: pct(stdMainEnd - baseMainEnd) },
    }));
  }

  if (artMainEnd > artMainStart) {
    mainChildren.push(h(doc, 'span', {
      class: 'rb-seg-art',
      style: { left: pct(artMainStart), width: pct(artMainEnd - artMainStart) },
    }));
  }

  const overChildren = [];
  if (isOver150) {
    const overPct = clamp(((effVal - BASE_STAT_MAX) / 50) * 100, 10, 100);
    overChildren.push(h(doc, 'span', {
      class: 'rb-seg-over',
      style: { width: `${overPct.toFixed(2)}%` },
    }));
    overChildren.push(h(doc, 'span', {
      class: 'rb-over150-tag',
    }, t('reboot_ui.stat_over_150_badge')));
  }

  const formulaParts = itemTotal > 0
    ? [
      h(doc, 'span', { class: 'is-dim' }, String(base)),
      h(doc, 'span', { class: 'is-bonus' }, `(+${itemTotal})`),
      h(doc, 'span', { class: 'is-dim' }, '='),
      h(doc, 'span', { class: `is-eff${isOver150 ? ' is-gold' : ''}` }, String(effVal)),
    ]
    : [
      h(doc, 'span', { class: 'is-eff' }, String(effVal)),
    ];

  return h(doc, 'div', {
    class: `rb-stat-row${isOver150 ? ' is-over150' : ''}`,
    'data-stat-key': key,
    'data-over-150': isOver150 ? 'true' : 'false',
    title: isOver150 ? t('reboot_ui.stat_over_150_note') : statLabel(meta),
  },
  h(doc, 'span', { class: 'rb-stat-name' }, statLabel(meta)),
  h(doc, 'div', { class: 'rb-stat-track' },
    h(doc, 'div', { class: 'rb-stat-main' }, ...mainChildren),
    h(doc, 'span', { class: 'rb-stat-divider-150' }),
    h(doc, 'div', { class: 'rb-stat-over' }, ...overChildren),
  ),
  h(doc, 'span', { class: 'rb-stat-formula', 'data-stat-formula': 'true' }, ...formulaParts));
}

export function renderStatRadarChart(doc, g, officer) {
  const cx = 140;
  const cy = 128;
  const r150 = 76;
  const rMax = 92;
  const count = STAT_META.length;

  const entries = STAT_META.map((meta, idx) => {
    const key = meta.key;
    const base = getBaseStat(officer, key);
    const effVal = effStat(g, officer, key);
    return {
      idx,
      meta,
      key,
      base,
      effVal,
      isOver150: effVal > BASE_STAT_MAX,
      hasItemBoost: effVal > base,
    };
  });

  const anyOver150 = entries.some((e) => e.isOver150);
  const anyBoost = entries.some((e) => e.hasItemBoost);

  const webChildren = [];

  // Optional outer 150+ gold breakthrough halo ring
  if (anyOver150) {
    const haloPts = entries.map((e) => radarPoint(cx, cy, e.idx, count, 89));
    webChildren.push(svgEl(doc, 'polygon', {
      class: 'rb-radar-ring is-over150',
      points: toPointsStr(haloPts),
    }));
  }

  // Concentric 150 / 100 / 50 hexagonal guide webs
  for (const level of [150, 100, 50]) {
    const r = radarRadiusFor(level, r150, rMax);
    const pts = entries.map((e) => radarPoint(cx, cy, e.idx, count, r));
    webChildren.push(svgEl(doc, 'polygon', {
      class: `rb-radar-ring${level === 150 ? ' is-outer' : ''}`,
      points: toPointsStr(pts),
    }));
  }

  // 6 radial axis spokes
  for (const e of entries) {
    const outerR = e.isOver150 ? 89 : r150;
    const [x2, y2] = radarPoint(cx, cy, e.idx, count, outerR);
    webChildren.push(svgEl(doc, 'line', {
      class: `rb-radar-spoke${e.isOver150 ? ' is-over150' : ''}`,
      x1: cx,
      y1: cy,
      x2,
      y2,
    }));
  }

  // Subtle vertical scale ticks (50 / 100 / 150) placed cleanly off the top spoke
  for (const level of [50, 100, 150]) {
    const ty = cy - radarRadiusFor(level, r150, rMax) + 8;
    webChildren.push(svgEl(doc, 'text', {
      class: 'rb-radar-scale',
      x: cx + 5,
      y: ty.toFixed(1),
    }, String(level)));
  }

  // Effective stat gold polygon (when equipped gear/artifacts raise any stat)
  if (anyBoost) {
    const effPts = entries.map((e) => radarPoint(cx, cy, e.idx, count, radarRadiusFor(e.effVal, r150, rMax)));
    webChildren.push(svgEl(doc, 'polygon', {
      class: 'rb-radar-poly-eff',
      points: toPointsStr(effPts),
    }));
  }

  // Base stat polygon
  const basePts = entries.map((e) => radarPoint(cx, cy, e.idx, count, radarRadiusFor(e.base, r150, rMax)));
  webChildren.push(svgEl(doc, 'polygon', {
    class: 'rb-radar-poly-base',
    points: toPointsStr(basePts),
  }));

  // Vertex dots & crisp 2-line localized axis labels
  for (const e of entries) {
    const [vx, vy] = radarPoint(cx, cy, e.idx, count, radarRadiusFor(e.effVal, r150, rMax));
    if (e.isOver150) {
      webChildren.push(svgEl(doc, 'circle', {
        class: 'rb-radar-dot-halo',
        cx: vx,
        cy: vy,
        r: 7,
      }));
    }
    webChildren.push(svgEl(doc, 'circle', {
      class: `rb-radar-dot${e.isOver150 ? ' is-over150' : (e.hasItemBoost ? ' is-boosted' : '')}`,
      'data-radar-vertex': e.key,
      'data-over-150': e.isOver150 ? 'true' : 'false',
      cx: vx,
      cy: vy,
      r: e.isOver150 ? 4 : 3.2,
    }));

    const labelR = (e.idx === 0 || e.idx === 3) ? 105 : 102;
    const [lxRaw, lyRaw] = radarPoint(cx, cy, e.idx, count, labelR);
    let anchor = 'middle';
    let lx = lxRaw;
    let ly = lyRaw;
    if (e.idx === 0) {
      ly = 16;
    } else if (e.idx === 3) {
      ly = 236;
    } else if (e.idx === 1 || e.idx === 2) {
      anchor = 'start';
      lx = lxRaw + 4;
      ly = e.idx === 1 ? lyRaw - 4 : lyRaw + 6;
    } else {
      anchor = 'end';
      lx = lxRaw - 4;
      ly = e.idx === 5 ? lyRaw - 4 : lyRaw + 6;
    }

    webChildren.push(svgEl(doc, 'text', {
      class: 'rb-radar-label',
      x: lx.toFixed(1),
      y: ly.toFixed(1),
      'text-anchor': anchor,
    }, statLabel(e.meta)));

    webChildren.push(svgEl(doc, 'text', {
      class: `rb-radar-val${e.isOver150 ? ' is-gold' : ''}`,
      x: lx.toFixed(1),
      y: (ly + 13).toFixed(1),
      'text-anchor': anchor,
    }, String(e.effVal)));
  }

  const svg = svgEl(doc, 'svg', {
    class: 'rb-radar-svg',
    viewBox: '0 0 280 256',
    role: 'img',
    'aria-label': t('reboot_ui.radar_title'),
    'data-stat-radar': 'true',
  }, ...webChildren);

  const legend = h(doc, 'div', { class: 'rb-radar-legend' },
    h(doc, 'span', { class: 'rb-radar-leg-item' },
      h(doc, 'span', { class: 'rb-radar-swatch is-base' }),
      h(doc, 'span', {}, t('reboot_ui.radar_legend_base')),
    ),
    h(doc, 'span', { class: 'rb-radar-leg-item' },
      h(doc, 'span', { class: 'rb-radar-swatch is-art' }),
      h(doc, 'span', {}, t('reboot_ui.radar_legend_art')),
    ),
  );

  return h(doc, 'div', { class: 'rb-radar-card' }, svg, legend);
}

export function renderStatBarsList(doc, g, officer) {
  return h(doc, 'div', { class: 'rb-stat-list', 'data-stat-bars': 'true' },
    ...STAT_META.map((meta) => renderStatBarRow(doc, g, officer, meta)),
  );
}

export function renderStatShowcase(doc, g, officer) {
  return h(doc, 'div', { class: 'rb-stats-showcase', 'data-stat-showcase': 'true' },
    renderStatRadarChart(doc, g, officer),
    renderStatBarsList(doc, g, officer),
  );
}

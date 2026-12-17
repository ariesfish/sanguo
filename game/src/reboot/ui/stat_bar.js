// Data-driven STAT_META 150-scale dual-segment stat bar renderer (DESIGN.md Sec 3).
// Displays base fill + crisp white qualCap tick + std gear steel + artifact gold + >150 overflow rail.
import { t } from '../../core/i18n.js';
import { BASE_STAT_MAX, clamp } from '../../core/reboot/ruleset.js';
import {
  STAT_META,
  getBaseStat,
  qualCapOf,
  collectEquipmentBonuses,
  effStat,
} from '../../core/reboot/officer.js';
import { h, statLabel } from './dom.js';

const QUAL_VALID = new Set(['S', 'A', 'B', 'C', 'D']);

export function renderStatBarRow(doc, g, officer, meta) {
  const key = meta.key;
  const base = getBaseStat(officer, key);
  const rawQual = String(officer?.qual?.[key] ?? 'C').toUpperCase();
  const qual = QUAL_VALID.has(rawQual) ? rawQual : 'C';
  const qCap = qualCapOf(officer, key);
  const bonuses = collectEquipmentBonuses(g, officer, key);
  const effVal = effStat(g, officer, key);
  const stdBonus = bonuses.stdBonus ?? 0;
  const artifactBonus = bonuses.artifactBonus ?? 0;
  const itemTotal = bonuses.total ?? (stdBonus + artifactBonus);
  const isOver150 = effVal > BASE_STAT_MAX;
  const breaksQual = effVal > qCap;

  const pct = (v) => `${clamp((v / BASE_STAT_MAX) * 100, 0, 100).toFixed(2)}%`;

  const baseMainEnd = Math.min(BASE_STAT_MAX, base);
  const stdMainEnd = Math.min(BASE_STAT_MAX, qCap, base + stdBonus);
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

  // Crisp 2px white qualification cap tick across 0..150 main track
  mainChildren.push(h(doc, 'span', {
    class: 'rb-qual-tick',
    style: { left: pct(qCap) },
    title: t('reboot_ui.stat_qual_prefix', { q: qual, cap: qCap }),
  }));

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
      h(doc, 'span', { class: `is-eff${(breaksQual || isOver150) ? ' is-gold' : ''}` }, String(effVal)),
    ]
    : [
      h(doc, 'span', { class: 'is-eff' }, String(effVal)),
    ];

  return h(doc, 'div', {
    class: `rb-stat-row${isOver150 ? ' is-over150' : ''}`,
    'data-stat-key': key,
    'data-over-150': isOver150 ? 'true' : 'false',
    title: isOver150
      ? t('reboot_ui.stat_over_150_note')
      : t('reboot_ui.stat_qual_prefix', { q: qual, cap: qCap }),
  },
  h(doc, 'span', { class: `rb-qual-badge is-${qual}` }, qual),
  h(doc, 'span', { class: 'rb-stat-name' }, statLabel(meta)),
  h(doc, 'div', { class: 'rb-stat-track' },
    h(doc, 'div', { class: 'rb-stat-main' }, ...mainChildren),
    h(doc, 'span', { class: 'rb-stat-divider-150' }),
    h(doc, 'div', { class: 'rb-stat-over' }, ...overChildren),
  ),
  h(doc, 'span', { class: 'rb-stat-formula', 'data-stat-formula': 'true' }, ...formulaParts));
}

export function renderStatBarsList(doc, g, officer) {
  return h(doc, 'div', { class: 'rb-stat-list', 'data-stat-bars': 'true' },
    ...STAT_META.map((meta) => renderStatBarRow(doc, g, officer, meta)),
  );
}

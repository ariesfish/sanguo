// Compact Roster Modal: default 3-stat preset (swappable across all 6 STAT_META),
// dynamic column sorting, Deployable Only filter, and city/faction/ronin scopes.
import { t } from '../../core/i18n.js';
import { NONE } from '../../core/reboot/ruleset.js';
import {
  STAT_META,
  MAX_HP,
  effStat,
  canDeploy,
} from '../../core/reboot/officer.js';
import { troopCap } from '../../core/reboot/office.js';
import {
  h,
  clearNode,
  formatNum,
  playerFactionIdOf,
  getCityById,
  cityName,
  officerName,
  officeName,
  officerAvatar,
  healthLabel,
  healthToneClass,
  statAbbr,
} from './dom.js';

const PRESETS = {
  combat: ['war', 'lead', 'int'],
  civil: ['pol', 'cha', 'luck'],
};

export function openRosterModal({
  doc,
  g: gArg,
  gRef = null,
  selectedCityId = null,
  initialScope = null,
  modals,
  onSelectOfficer,
}) {
  const curG = () => (typeof gRef === 'function' ? gRef() : gArg);
  let scope = initialScope ?? (selectedCityId != null ? 'city' : 'player');
  let preset = 'combat';
  let deployableOnly = false;
  let searchText = '';
  let sortKey = 'war';
  let sortDir = -1; // -1 desc, 1 asc

  function filterOfficers(g, playerFac) {
    const alive = (g?.officers ?? []).filter((o) => o && (o.hp ?? MAX_HP) > 0 && o.status !== 'future' && o.status !== 'undiscovered');
    const byScope = alive.filter((o) => {
      if (scope === 'player') return o.faction === playerFac && o.status === 'serving';
      if (scope === 'city') return selectedCityId != null && o.city === selectedCityId && o.status === 'serving';
      if (scope === 'ronin') return o.faction === NONE && o.status === 'ronin';
      return o.faction !== NONE && o.status === 'serving';
    });

    const q = searchText.trim().toLowerCase();
    const filtered = byScope.filter((o) => {
      if (deployableOnly && !canDeploy(o)) return false;
      if (q) {
        const nm = officerName(o).toLowerCase();
        const k = String(o.key ?? '').toLowerCase();
        if (!nm.includes(q) && !k.includes(q)) return false;
      }
      return true;
    });

    filtered.sort((a, b) => {
      let va;
      let vb;
      if (sortKey === 'soldiers') {
        va = Number(a.soldiers ?? 0);
        vb = Number(b.soldiers ?? 0);
      } else if (sortKey === 'hp') {
        va = Number(a.hp ?? MAX_HP);
        vb = Number(b.hp ?? MAX_HP);
      } else {
        va = effStat(g, a, sortKey);
        vb = effStat(g, b, sortKey);
      }
      if (va !== vb) return (va - vb) * sortDir;
      return a.id - b.id;
    });
    return filtered;
  }

  return modals.open({
    id: 'roster',
    build: ({ rerender }) => {
      const g = curG();
      const playerFac = playerFactionIdOf(g);
      const alive = (g?.officers ?? []).filter((o) => o && (o.hp ?? MAX_HP) > 0 && o.status !== 'future' && o.status !== 'undiscovered');
      const counts = {
        player: alive.filter((o) => o.faction === playerFac && o.status === 'serving').length,
        city: selectedCityId != null ? alive.filter((o) => o.city === selectedCityId && o.status === 'serving').length : 0,
        ronin: alive.filter((o) => o.faction === NONE && o.status === 'ronin').length,
        all: alive.filter((o) => o.faction !== NONE && o.status === 'serving').length,
      };
      const rows = filterOfficers(g, playerFac);
      const visibleStatKeys = PRESETS[preset] ?? PRESETS.combat;
      const visibleMeta = visibleStatKeys
        .map((k) => STAT_META.find((m) => m.key === k))
        .filter(Boolean);

      const toggleSort = (k) => {
        if (sortKey === k) sortDir *= -1;
        else {
          sortKey = k;
          sortDir = -1;
        }
        rerender();
      };

      const tableSlot = h(doc, 'div', { 'data-roster-table-slot': 'true' });

      const buildTableNode = () => {
        const currentRows = filterOfficers(g, playerFac);
        const sortArrow = (k) => (sortKey === k ? (sortDir < 0 ? ' v' : ' ^') : '');
        return currentRows.length
          ? h(doc, 'div', { class: 'rb-table-wrap' },
            h(doc, 'table', { class: 'rb-table', 'data-roster-table': 'true' },
              h(doc, 'thead', {},
                h(doc, 'tr', {},
                  h(doc, 'th', {}, t('reboot_ui.roster_col_officer')),
                  ...visibleMeta.map((m) => h(doc, 'th', {},
                    h(doc, 'button', {
                      class: `rb-sort-btn${sortKey === m.key ? ' is-active' : ''}`,
                      type: 'button',
                      'data-sort-stat': m.key,
                      onclick: () => toggleSort(m.key),
                    }, `${statAbbr(m)}${sortArrow(m.key)}`),
                  )),
                  h(doc, 'th', {},
                    h(doc, 'button', {
                      class: `rb-sort-btn${sortKey === 'soldiers' ? ' is-active' : ''}`,
                      type: 'button',
                      'data-sort-stat': 'soldiers',
                      onclick: () => toggleSort('soldiers'),
                    }, `${t('reboot_ui.roster_col_office')}${sortArrow('soldiers')}`),
                  ),
                  h(doc, 'th', {},
                    h(doc, 'button', {
                      class: `rb-sort-btn${sortKey === 'hp' ? ' is-active' : ''}`,
                      type: 'button',
                      'data-sort-stat': 'hp',
                      onclick: () => toggleSort('hp'),
                    }, `${t('reboot_ui.roster_col_health')}${sortArrow('hp')}`),
                  ),
                ),
              ),
              h(doc, 'tbody', {},
                ...currentRows.map((o) => {
                  const c = getCityById(g, o.city);
                  const cap = troopCap(g, o);
                  const hp = Math.round(Number(o.hp ?? MAX_HP));
                  const hl = o.health ?? 'healthy';
                  const tone = healthToneClass(hl);
                  return h(doc, 'tr', {
                    'data-officer-row': String(o.id),
                    'data-officer-key': o.key,
                    onclick: () => onSelectOfficer?.(o.id),
                  },
                  h(doc, 'td', { class: 'rb-td-name' },
                    officerAvatar(doc, g, o, { size: 'xs' }),
                    h(doc, 'strong', {}, officerName(o)),
                    ' ',
                    c ? h(doc, 'span', { class: 'rb-pill' }, cityName(c)) : null,
                  ),
                  ...visibleMeta.map((m) => {
                    const val = effStat(g, o, m.key);
                    return h(doc, 'td', { style: val > 150 ? { color: '#ffe38a', fontWeight: '800' } : null }, String(val));
                  }),
                  h(doc, 'td', {},
                    `${officeName(o.officeRank ?? 0)} · ${formatNum(o.soldiers ?? 0)}/${formatNum(cap)}`),
                  h(doc, 'td', {},
                    h(doc, 'span', { class: `rb-pill ${tone}` }, `${hp} · ${healthLabel(hl)}`)),
                  );
                }),
              ),
            ),
          )
          : h(doc, 'div', { class: 'rb-note' }, t('reboot_ui.roster_empty'));
      };

      const scopeBtns = [
        ['player', t('reboot_ui.roster_scope_player', { n: counts.player })],
        selectedCityId != null ? ['city', t('reboot_ui.roster_scope_city', { n: counts.city })] : null,
        ['ronin', t('reboot_ui.roster_scope_ronin', { n: counts.ronin })],
        ['all', t('reboot_ui.roster_scope_all', { n: counts.all })],
      ].filter(Boolean).map(([k, label]) => h(doc, 'button', {
        class: `rb-btn is-sm${scope === k ? ' is-active' : ''}`,
        type: 'button',
        'data-roster-scope': k,
        onclick: () => { scope = k; rerender(); },
      }, label));

      const controls = h(doc, 'div', { class: 'rb-form-row' },
        h(doc, 'div', { class: 'rb-row-wrap' }, ...scopeBtns),
        h(doc, 'div', { class: 'rb-row-wrap' },
          h(doc, 'button', {
            class: `rb-btn is-sm${deployableOnly ? ' is-active' : ''}`,
            type: 'button',
            'data-action': 'toggle-deployable',
            'aria-pressed': String(deployableOnly),
            onclick: () => { deployableOnly = !deployableOnly; rerender(); },
          }, t('reboot_ui.roster_deployable_only')),
          h(doc, 'button', {
            class: 'rb-btn is-sm',
            type: 'button',
            'data-action': 'cycle-stat-preset',
            onclick: () => { preset = preset === 'combat' ? 'civil' : 'combat'; rerender(); },
          }, t('reboot_ui.roster_stat_preset', {
            cols: t(preset === 'combat' ? 'reboot_ui.roster_preset_combat' : 'reboot_ui.roster_preset_civil'),
          })),
          h(doc, 'input', {
            class: 'rb-input',
            type: 'search',
            placeholder: t('reboot_ui.roster_search_ph'),
            value: searchText,
            'data-roster-search': 'true',
            oninput: (ev) => {
              searchText = ev.target?.value ?? '';
              clearNode(tableSlot);
              tableSlot.appendChild(buildTableNode());
            },
          }),
        ),
      );

      tableSlot.appendChild(buildTableNode());

      return {
        title: t('reboot_ui.roster_title'),
        body: [controls, tableSlot],
      };
    },
  });
}

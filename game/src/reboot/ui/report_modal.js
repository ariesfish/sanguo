// Monthly Report (4 structured sections from advanceMonth + delegation log) &
// Rescaled Unification Victory / Talent-Depletion Outcome Modal.
import { t, has } from '../../core/i18n.js';
import {
  h,
  formatNum,
  getCityById,
  getFactionById,
  getOfficerById,
  cityName,
  factionName,
  officerName,
  itemName,
  healthLabel,
} from './dom.js';

function localizedDelegTask(task) {
  if (!task) return '-';
  if (has(`reboot_map2d.stat_${task}`)) return t(`reboot_map2d.stat_${task}`);
  if (task === 'conscript') return t('reboot_ui.cmd_conscript');
  if (task === 'search') return t('reboot_ui.deleg_task_search');
  if (task === 'recruit') return t('reboot_ui.deleg_task_recruit');
  return task;
}

function localizedHealthEvent(ev) {
  const key = `reboot_ui.health_event_${ev || 'none'}`;
  return has(key) ? t(key) : (ev || '');
}

export function openReportModal({
  doc,
  g: gArg,
  gRef = null,
  modals,
  onReturnTitle = null,
}) {
  const initG = typeof gRef === 'function' ? gRef() : gArg;
  let lastCount = Array.isArray(initG?.reports) ? initG.reports.length : 0;
  let selectedIdx = Math.max(0, lastCount - 1);

  return modals.open({
    id: 'monthly-report',
    build: ({ rerender, close }) => {
      const curG = typeof gRef === 'function' ? gRef() : gArg;
      const reports = Array.isArray(curG?.reports) ? curG.reports : [];
      if (reports.length !== lastCount) {
        lastCount = reports.length;
        selectedIdx = Math.max(0, reports.length - 1);
      } else if (selectedIdx >= reports.length) {
        selectedIdx = Math.max(0, reports.length - 1);
      }
      const rep = reports[selectedIdx] ?? null;
      const outcome = rep?.outcome ?? curG?.ended ?? null;

      let outcomeCard = null;
      if (outcome?.ended) {
        let heading = t('reboot_ui.report_outcome_elim');
        if (outcome.outcome === 'victory_unification') heading = t('reboot_ui.report_outcome_victory');
        else if (outcome.outcome === 'defeat_rival_unified') {
          heading = t('reboot_ui.report_outcome_rival', { faction: factionName(getFactionById(curG, outcome.winnerFactionId)) });
        } else if (outcome.outcome === 'defeat_talent_depletion') {
          heading = t('reboot_ui.report_outcome_talent', { alive: outcome.aliveTotal, thresh: outcome.threshold });
        }
        outcomeCard = h(doc, 'div', { class: 'rb-overflow-banner', 'data-campaign-outcome': outcome.outcome },
          h(doc, 'div', { style: { fontSize: '16px' } }, heading),
          outcome.totalScore != null
            ? h(doc, 'div', { style: { marginTop: '4px' } }, t('reboot_ui.report_score_line', {
              total: outcome.totalScore,
              talent: outcome.talentScore,
              speed: outcome.speedBonus,
            }))
            : null,
        );
      }

      if (!rep) {
        return {
          title: t('reboot_ui.report_sec_deleg'),
          body: [
            outcomeCard,
            h(doc, 'div', { class: 'rb-note' }, t('reboot_ui.report_empty')),
          ],
          footer: outcome?.ended && onReturnTitle ? [
            h(doc, 'button', { class: 'rb-btn is-primary', type: 'button', onclick: () => { close(); onReturnTitle(); } }, t('reboot_ui.btn_title')),
          ] : null,
        };
      }

      const delegActions = rep?.delegation?.actions
        ?? (selectedIdx === reports.length - 1 ? curG?.lastDelegationReport?.actions : null)
        ?? [];

      const sec1Items = [
        ...delegActions.slice(0, 10).map((a) => {
          const cityLabel = cityName(getCityById(curG, a.cityId));
          const taskLabel = localizedDelegTask(a.stat ?? a.item ?? a.action);
          const offLabel = a.officerId != null ? ` (${officerName(getOfficerById(curG, a.officerId))})` : '';
          let detail = '';
          if (typeof a.result?.delta === 'number') {
            detail = ` +${formatNum(a.result.delta)}`;
          } else if (a.action === 'conscript' && typeof a.result?.recruited === 'number') {
            detail = ` +${formatNum(a.result.recruited)}`;
          } else if (a.action === 'recruit') {
            const targetId = a.result?.officerId ?? a.result?.targetOfficerId;
            const targetName = officerName(getOfficerById(curG, targetId));
            detail = ` · ${a.result?.recruited
              ? t('reboot_ui.recruit_ok', { name: targetName, loyalty: a.result?.loyalty ?? 70 })
              : t('reboot_ui.recruit_fail', { name: targetName })}`;
          } else if (a.action === 'search') {
            const found = a.result?.found;
            if (found === 'artifact') {
              detail = ` · ${t('reboot_ui.search_artifact', { item: itemName(a.result.artifactKey), city: cityLabel })}`;
            } else if (found === 'officer_joined') {
              detail = ` · ${t('reboot_ui.search_officer_joined', {
                name: officerName(getOfficerById(curG, a.result.officerId)),
                loyalty: a.result?.loyalty ?? 70,
              })}`;
            } else if (found === 'officer_discovered') {
              detail = ` · ${t('reboot_ui.search_officer_discovered', {
                name: officerName(getOfficerById(curG, a.result.officerId)),
              })}`;
            } else if (found === 'gold') {
              detail = ` · ${t('reboot_ui.search_gold', { amount: formatNum(a.result.amount ?? 0) })}`;
            } else if (found === 'rice') {
              detail = ` · ${t('reboot_ui.search_rice', { amount: formatNum(a.result.amount ?? 0) })}`;
            }
          }
          return `${cityLabel} · ${taskLabel}${detail}${offLabel}`;
        }),
        ...(rep.arrivals ?? []).map((arr) =>
          t('reboot_ui.report_line_arrival', {
            name: officerName(getOfficerById(curG, arr.officerId)),
            city: cityName(getCityById(curG, arr.cityId)),
          })),
        ...(rep.unlocked ?? []).map((un) =>
          t('reboot_ui.report_line_search_unlock', {
            name: officerName(getOfficerById(curG, un.officerId)),
            city: cityName(getCityById(curG, un.cityId)),
          })),
      ];

      const sec2Items = [
        ...(rep.taxes ?? []).map((tx) =>
          `${cityName(getCityById(curG, tx.cityId))}: +${formatNum(tx.goldGain)} ${t('reboot_map2d.stat_gold')}`),
        ...(rep.harvest ?? []).map((hv) =>
          `${cityName(getCityById(curG, hv.cityId))}: +${formatNum(hv.riceGain)} ${t('reboot_map2d.stat_rice')}`),
        ...(rep.upkeep ?? []).filter((u) => u.shortfallRatio > 0).map((u) =>
          t('reboot_ui.report_shortfall_warn', {
            city: cityName(getCityById(curG, u.cityId)),
            ratio: Math.round(u.shortfallRatio * 100),
            morale: -u.moralePenalty,
            loss: formatNum(u.attritionReturnedToManpower),
          })),
        ...(rep.upkeep ?? []).filter((u) => u.shortfallRatio === 0).slice(0, 6).map((u) =>
          t('reboot_ui.report_line_upkeep', {
            city: cityName(getCityById(curG, u.cityId)),
            gold: formatNum(u.goldPaid),
            rice: formatNum(u.ricePaid),
          })),
      ];

      const sec3Items = (rep.health ?? []).slice(0, 14).map((hl) => {
        const off = getOfficerById(curG, hl.officerId);
        return `${officerName(off)} · ${healthLabel(hl.health)} (HP ${hl.hp ?? off?.hp ?? 100}) · ${localizedHealthEvent(hl.event)}`;
      });

      const sec4Items = [
        ...(rep.deaths ?? []).map((d) => t('reboot_ui.report_line_death', {
          name: officerName(getOfficerById(curG, d.officerId)),
          year: d.year ?? rep.year ?? curG?.year ?? 189,
        })),
        ...(rep.successions ?? []).map((sc) => (sc.fell || sc.newRulerId == null || sc.newRulerId < 0)
          ? t('reboot_ui.report_line_fell', { faction: factionName(getFactionById(curG, sc.factionId)) })
          : t('reboot_ui.report_line_succession', {
            faction: factionName(getFactionById(curG, sc.factionId)),
            ruler: officerName(getOfficerById(curG, sc.newRulerId)),
          })),
        ...(rep.expiredAlliances ?? []).map((al) => t('reboot_ui.report_line_alliance_exp', {
          a: factionName(getFactionById(curG, al.a)),
          b: factionName(getFactionById(curG, al.b)),
        })),
        ...(rep.disasters ?? []).map((ds) => t('reboot_ui.report_line_disaster', {
          city: cityName(getCityById(curG, ds.cityId)),
          kind: has(`reboot_ui.report_kind_${ds.kind}`) ? t(`reboot_ui.report_kind_${ds.kind}`) : ds.kind,
        })),
        ...(rep.rebellions ?? []).map((rb) => t('reboot_ui.report_line_rebellion', {
          city: cityName(getCityById(curG, rb.cityId)),
          pop: formatNum(rb.popLoss),
        })),
      ];

      const renderSection = (secTitle, items) => h(doc, 'div', { class: 'rb-card', 'data-report-section': 'true' },
        h(doc, 'div', { class: 'rb-card-head' }, secTitle),
        items.length
          ? h(doc, 'div', { class: 'rb-garrison-list' },
            ...items.slice(0, 12).map((line) => h(doc, 'div', { class: 'rb-note' }, line)),
          )
          : h(doc, 'div', { class: 'rb-note' }, t('reboot_ui.report_none_events')),
      );

      return {
        title: t('reboot_ui.report_title', {
          turn: rep.turn,
          year: rep.year,
          month: (rep.month ?? 0) + 1,
        }),
        subtitle: reports.length > 1 ? h(doc, 'div', { class: 'rb-row-wrap' },
          ...reports.slice(-6).map((r, idx, arr) => {
            const actualIdx = reports.length - arr.length + idx;
            return h(doc, 'button', {
              class: `rb-btn is-sm${actualIdx === selectedIdx ? ' is-active' : ''}`,
              type: 'button',
              onclick: () => { selectedIdx = actualIdx; rerender(); },
            }, t('reboot_ui.date_ym', { year: r.year, month: (r.month ?? 0) + 1 }));
          }),
        ) : null,
        body: [
          outcomeCard,
          h(doc, 'div', { class: 'rb-grid-2' },
            renderSection(t('reboot_ui.report_sec_deleg'), sec1Items),
            renderSection(t('reboot_ui.report_sec_econ'), sec2Items),
            renderSection(t('reboot_ui.report_sec_health'), sec3Items),
            renderSection(t('reboot_ui.report_sec_realm'), sec4Items),
          ),
        ],
        footer: outcome?.ended && onReturnTitle ? [
          h(doc, 'button', { class: 'rb-btn is-primary', type: 'button', onclick: () => { close(); onReturnTitle(); } }, t('reboot_ui.btn_title')),
        ] : null,
      };
    },
  });
}

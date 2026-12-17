// Imperial Court 10-Rank Modal: Formal-city unlock milestones (1/3/6/10/15),
// zero-cost appoint/demote/swap/reclaim, and explicit Troop Overflow Return Banner.
import { t } from '../../core/i18n.js';
import {
  OFFICE_RANKS,
  getFactionOfficeSummary,
  rulerTroopBonus,
  troopCapBreakdown,
  appointOffice,
  swapOffices,
  reclaimExcessOffices,
} from '../../core/reboot/office.js';
import {
  h,
  formatNum,
  playerFactionIdOf,
  getCityById,
  getOfficerById,
  cityName,
  officerName,
  officeName,
  formatCoreError,
} from './dom.js';

export function openCourtModal({
  doc,
  g: gArg,
  gRef = null,
  modals,
  toast,
  onMutate,
  onOpenOfficer,
}) {
  const curG = () => (typeof gRef === 'function' ? gRef() : gArg);
  let selectedOfficerId = null;
  let targetRank = 1;
  let swapAId = null;
  let swapBId = null;
  let lastOverflowBanner = null;

  return modals.open({
    id: 'court',
    build: ({ rerender }) => {
      const g = curG();
      const playerFac = playerFactionIdOf(g);
      const summary = getFactionOfficeSummary(g, playerFac);
      const serving = (g?.officers ?? [])
        .filter((o) => o && o.faction === playerFac && o.status === 'serving' && (o.hp ?? 100) > 0)
        .sort((a, b) => (b.officeRank ?? 0) - (a.officeRank ?? 0) || a.id - b.id);

      if (selectedOfficerId == null || !serving.some((o) => o.id === selectedOfficerId)) {
        selectedOfficerId = serving[0]?.id ?? null;
      }
      if (swapAId == null || !serving.some((o) => o.id === swapAId)) {
        swapAId = serving[0]?.id ?? null;
      }
      if (swapBId == null || !serving.some((o) => o.id === swapBId)) {
        swapBId = serving[1]?.id ?? serving[0]?.id ?? null;
      }

      const unlockedRanks = summary.ranks.filter((r) => r.rank > 0 && r.unlocked).length;
      const milestonePct = Math.min(100, (summary.formalCities / 15) * 100);

      const selOfficer = getOfficerById(g, selectedOfficerId);
      const previewBreakdown = selOfficer
        ? troopCapBreakdown(g, selOfficer, {
          rankOverride: targetRank,
          rulerBonusOverride: rulerTroopBonus(g, selOfficer, targetRank),
        })
        : null;
      const selSoldiers = Math.round(Number(selOfficer?.soldiers ?? 0));
      const previewOverflow = previewBreakdown && selSoldiers > previewBreakdown.cap
        ? selSoldiers - previewBreakdown.cap
        : 0;
      const curCap = selOfficer ? troopCapBreakdown(g, selOfficer).cap : 1000;

      const ladderRows = summary.ranks.map((info) => {
        const slotsLabel = info.totalSlots === Infinity
          ? t('reboot_ui.court_slots_unlimited')
          : info.unlocked
            ? t('reboot_ui.court_slots_ratio', { used: info.usedSlots, total: info.totalSlots })
            : t('reboot_ui.court_locked_req', { n: info.formalCitiesRequired });

        const holderChips = info.holders.map((holderId) => {
          const holder = getOfficerById(g, holderId);
          if (!holder) return null;
          return h(doc, 'button', {
            class: 'rb-btn is-sm',
            type: 'button',
            'data-court-holder': String(holder.id),
            onclick: () => {
              selectedOfficerId = holder.id;
              rerender();
            },
          },
          h(doc, 'span', {}, officerName(holder)),
          holder.officeChangedThisMonth ? h(doc, 'span', { class: 'rb-pill is-warn' }, t('reboot_ui.court_changed_badge')) : null);
        }).filter(Boolean);

        return h(doc, 'div', {
          class: `rb-rank-row${info.unlocked ? '' : ' is-locked'}`,
          'data-office-rank': String(info.rank),
        },
        h(doc, 'div', {},
          h(doc, 'strong', {}, `${info.rank}. ${officeName(info.rank)}`),
          h(doc, 'div', { style: { fontSize: '11px', color: 'var(--dim)' } }, t('reboot_ui.court_rank_bonus', {
            troops: formatNum(info.baseTroops),
            loy: info.loyaltyBonus,
          })),
        ),
        h(doc, 'div', {},
          h(doc, 'span', { class: `rb-pill ${info.unlocked ? (info.freeSlots > 0 || info.totalSlots === Infinity ? 'is-good' : 'is-warn') : ''}` }, slotsLabel),
        ),
        h(doc, 'div', { class: 'rb-row-wrap' }, ...holderChips));
      });

      const doAppoint = () => {
        if (selectedOfficerId == null) return;
        const res = appointOffice(g, { factionId: playerFac, officerId: selectedOfficerId, rank: targetRank });
        if (!res.ok) {
          toast.show(formatCoreError(res), { isError: true });
          return;
        }
        const off = getOfficerById(g, selectedOfficerId);
        if (res.overflow?.overflow) {
          const retCity = getCityById(g, res.overflow.cityId ?? off?.city);
          lastOverflowBanner = t('reboot_ui.court_overflow_banner', {
            name: officerName(off),
            prevCap: formatNum(res.prevCap),
            cap: formatNum(res.cap),
            returned: formatNum(res.overflow.returnedToManpower ?? res.overflow.excess),
            city: cityName(retCity),
          });
        } else {
          lastOverflowBanner = null;
        }
        toast.show(t('reboot_ui.court_appoint_ok', {
          name: officerName(off),
          rank: officeName(res.rank),
          cap: formatNum(res.cap),
        }));
        onMutate?.();
        rerender();
      };

      const doSwap = () => {
        if (swapAId == null || swapBId == null) return;
        const res = swapOffices(g, { factionId: playerFac, officerAId: swapAId, officerBId: swapBId });
        if (!res.ok) {
          toast.show(formatCoreError(res), { isError: true });
          return;
        }
        const over = res.a?.overflow?.overflow ? res.a : (res.b?.overflow?.overflow ? res.b : null);
        if (over) {
          const off = getOfficerById(g, over.officerId);
          lastOverflowBanner = t('reboot_ui.court_overflow_banner', {
            name: officerName(off),
            prevCap: formatNum(over.prevCap),
            cap: formatNum(over.cap),
            returned: formatNum(over.overflow.returnedToManpower ?? over.overflow.excess),
            city: cityName(getCityById(g, over.overflow.cityId ?? off?.city)),
          });
        }
        toast.show(t('reboot_ui.court_swap_ok', {
          a: officerName(getOfficerById(g, swapAId)),
          b: officerName(getOfficerById(g, swapBId)),
        }));
        onMutate?.();
        rerender();
      };

      const doReclaim = () => {
        const res = reclaimExcessOffices(g, playerFac);
        if (!res.reclaimed?.length) {
          toast.show(t('reboot_ui.court_reclaim_none'));
          return;
        }
        const firstOver = res.reclaimed.find((r) => r.overflow?.overflow);
        if (firstOver) {
          const off = getOfficerById(g, firstOver.officerId);
          lastOverflowBanner = t('reboot_ui.court_overflow_banner', {
            name: officerName(off),
            prevCap: formatNum(firstOver.prevCap),
            cap: formatNum(firstOver.cap),
            returned: formatNum(firstOver.overflow.returnedToManpower ?? firstOver.overflow.excess),
            city: cityName(getCityById(g, firstOver.overflow.cityId ?? off?.city)),
          });
        }
        toast.show(t('reboot_ui.court_reclaim_ok', { n: res.reclaimed.length }));
        onMutate?.();
        rerender();
      };

      return {
        title: t('reboot_ui.court_title'),
        body: [
          h(doc, 'div', { class: 'rb-card' },
            h(doc, 'div', { class: 'rb-form-row' },
              h(doc, 'strong', {}, t('reboot_ui.court_formal_progress', { cities: summary.formalCities, unlocked: unlockedRanks })),
              h(doc, 'button', {
                class: 'rb-btn is-sm',
                type: 'button',
                'data-action': 'reclaim-excess',
                onclick: doReclaim,
              }, t('reboot_ui.court_btn_reclaim')),
            ),
            h(doc, 'div', { class: 'rb-bar-meter' },
              h(doc, 'div', { class: 'rb-bar-fill is-gold', style: { width: `${milestonePct.toFixed(1)}%` } }),
            ),
            h(doc, 'div', { class: 'rb-note' }, t('reboot_ui.court_milestone')),
          ),
          lastOverflowBanner
            ? h(doc, 'div', { class: 'rb-overflow-banner', 'data-overflow-banner': 'true' }, lastOverflowBanner)
            : null,
          h(doc, 'div', { class: 'rb-grid-2' },
            h(doc, 'div', { class: 'rb-card' },
              h(doc, 'div', { class: 'rb-card-head' }, t('reboot_ui.court_appoint_title')),
              h(doc, 'div', { class: 'rb-form-row' },
                h(doc, 'select', {
                  class: 'rb-select',
                  'data-court-officer': 'true',
                  onchange: (ev) => { selectedOfficerId = Number(ev.target.value); rerender(); },
                }, ...serving.map((o) => h(doc, 'option', {
                  value: String(o.id),
                  selected: o.id === selectedOfficerId,
                }, `${officerName(o)} (${officeName(o.officeRank ?? 0)} · ${formatNum(o.soldiers ?? 0)})`))),
                h(doc, 'select', {
                  class: 'rb-select',
                  'data-court-rank': 'true',
                  onchange: (ev) => { targetRank = Number(ev.target.value); rerender(); },
                }, ...OFFICE_RANKS.map((r) => h(doc, 'option', {
                  value: String(r.rank),
                  selected: r.rank === targetRank,
                }, `${r.rank}. ${officeName(r.rank)}`))),
              ),
              previewOverflow > 0 ? h(doc, 'div', { class: 'rb-overflow-banner', 'data-overflow-preview': 'true' },
                t('reboot_ui.court_preview_overflow', {
                  name: officerName(selOfficer),
                  before: formatNum(curCap),
                  after: formatNum(previewBreakdown.cap),
                  excess: formatNum(previewOverflow),
                }),
              ) : null,
              h(doc, 'div', { class: 'rb-row-wrap' },
                h(doc, 'button', {
                  class: 'rb-btn is-sm is-primary',
                  type: 'button',
                  'data-action': 'appoint-office',
                  onclick: doAppoint,
                }, t('reboot_ui.court_btn_appoint')),
                selOfficer ? h(doc, 'button', {
                  class: 'rb-btn is-sm',
                  type: 'button',
                  onclick: () => onOpenOfficer?.(selOfficer.id),
                }, t('reboot_ui.officer_tab_stats')) : null,
              ),
            ),
            h(doc, 'div', { class: 'rb-card' },
              h(doc, 'div', { class: 'rb-card-head' }, t('reboot_ui.court_swap_title')),
              h(doc, 'div', { class: 'rb-form-row' },
                h(doc, 'select', {
                  class: 'rb-select',
                  'data-court-swap-a': 'true',
                  onchange: (ev) => { swapAId = Number(ev.target.value); rerender(); },
                }, ...serving.map((o) => h(doc, 'option', {
                  value: String(o.id),
                  selected: o.id === swapAId,
                }, `${officerName(o)} (${officeName(o.officeRank ?? 0)})`))),
                h(doc, 'select', {
                  class: 'rb-select',
                  'data-court-swap-b': 'true',
                  onchange: (ev) => { swapBId = Number(ev.target.value); rerender(); },
                }, ...serving.map((o) => h(doc, 'option', {
                  value: String(o.id),
                  selected: o.id === swapBId,
                }, `${officerName(o)} (${officeName(o.officeRank ?? 0)})`))),
              ),
              h(doc, 'button', {
                class: 'rb-btn is-sm',
                type: 'button',
                'data-action': 'swap-office',
                disabled: serving.length < 2 || swapAId === swapBId,
                onclick: doSwap,
              }, t('reboot_ui.court_btn_swap')),
            ),
          ),
          h(doc, 'div', { class: 'rb-court-ladder' }, ...ladderRows),
        ],
      };
    },
  });
}

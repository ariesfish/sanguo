// Diplomacy & City Recruit Modal powered by transparent PreviewCheckCard.
// Supports Alliance (+gift sliders + break), Alienate (repeat resistance badge), Entice (pass revert check), and Recruit.
import { t } from '../../core/i18n.js';
import { NONE } from '../../core/reboot/ruleset.js';
import { effStat } from '../../core/reboot/officer.js';
import { previewRecruit, recruitOfficer } from '../../core/reboot/domestic.js';
import {
  areAllied,
  previewAlly,
  proposeAlliance,
  breakAlliance,
  previewAlienate,
  alienateOfficer,
  previewEntice,
  enticeOfficer,
} from '../../core/reboot/diplomacy.js';
import { checkEmptyPassRevert } from '../../core/reboot/warcore.js';
import {
  h,
  clearNode,
  formatNum,
  formatSigned,
  playerFactionIdOf,
  getCityById,
  getFactionById,
  getOfficerById,
  cityName,
  factionName,
  officerName,
  statAbbr,
  formatCoreError,
} from './dom.js';
import { renderPreviewCheckCard } from './preview_card.js';

export function openDiplomacyModal({
  doc,
  g: gArg,
  gRef = null,
  selectedCityId = null,
  initialTab = 'ally',
  modals,
  toast,
  onMutate,
}) {
  const curG = () => (typeof gRef === 'function' ? gRef() : gArg);
  let envoyId = null;
  let targetFactionId = null;
  let targetOfficerId = null;
  let recruitTargetId = null;
  let giftGold = 200;
  let giftRice = 0;

  return modals.open({
    id: 'diplomacy',
    initialTab,
    build: ({ activeTab, rerender }) => {
      const g = curG();
      const playerFacId = playerFactionIdOf(g);
      const tab = activeTab || 'ally';
      const playerFac = getFactionById(g, playerFacId);
      const city = selectedCityId != null
        ? getCityById(g, selectedCityId)
        : (g.cities ?? []).find((c) => c && c.faction === playerFacId);

      const envoys = (g.officers ?? [])
        .filter((o) => o && o.faction === playerFacId && o.status === 'serving' && (o.hp ?? 100) > 0)
        .sort((a, b) => {
          const stat = tab === 'alienate' ? 'int' : 'cha';
          return effStat(g, b, stat) - effStat(g, a, stat) || a.id - b.id;
        });

      const cityEnvoys = city
        ? envoys.filter((o) => o.city === city.id)
        : [];

      if (tab === 'recruit') {
        if (envoyId == null || !cityEnvoys.some((o) => o.id === envoyId)) {
          envoyId = cityEnvoys[0]?.id ?? null;
        }
      } else if (envoyId == null || !envoys.some((o) => o.id === envoyId)) {
        envoyId = envoys[0]?.id ?? null;
      }

      const envoy = getOfficerById(g, envoyId);
      const envoyCity = tab === 'recruit' ? city : getCityById(g, envoy?.city);

      const activeAlliances = (g.diplomacy?.alliances ?? [])
        .filter((a) => a && (a.a === playerFacId || a.b === playerFacId))
        .map((a) => {
          const otherId = a.a === playerFacId ? a.b : a.a;
          return { faction: getFactionById(g, otherId), monthsLeft: a.monthsLeft };
        })
        .filter((x) => x.faction);

      const eligibleFactions = (g.factions ?? []).filter(
        (f) => f && f.id !== playerFacId && f.alive !== false && !areAllied(g, playerFacId, f.id),
      );
      if (targetFactionId == null || !eligibleFactions.some((f) => f.id === targetFactionId)) {
        targetFactionId = eligibleFactions[0]?.id ?? null;
      }

      const enemyOfficers = (g.officers ?? []).filter((o) => {
        if (!o || o.faction === NONE || o.faction === playerFacId || o.status !== 'serving' || (o.hp ?? 100) <= 0) return false;
        const tf = getFactionById(g, o.faction);
        if (!tf || tf.alive === false || tf.ruler === o.id || o.isRuler) return false;
        if (areAllied(g, playerFacId, tf.id)) return false;
        if (tab === 'alienate') return (o.loyalty ?? 75) > 40 && (o.loyalty ?? 75) < 100;
        if (tab === 'entice') return (o.loyalty ?? 75) < 80;
        return false;
      }).sort((a, b) => (a.loyalty ?? 75) - (b.loyalty ?? 75) || a.id - b.id);

      if (targetOfficerId == null || !enemyOfficers.some((o) => o.id === targetOfficerId)) {
        targetOfficerId = enemyOfficers[0]?.id ?? null;
      }

      const roninCandidates = (g.officers ?? []).filter((o) => {
        if (!o || o.faction !== NONE || o.status !== 'ronin' || (o.hp ?? 100) <= 0) return false;
        if (!envoyCity) return false;
        if (o.city === envoyCity.id) return true;
        const tc = getCityById(g, o.city);
        return tc && (envoyCity.roads ?? []).includes(tc.id) && (tc.faction === playerFacId || tc.faction === NONE);
      }).sort((a, b) => effStat(g, b, 'lead') - effStat(g, a, 'lead'));

      if (recruitTargetId == null || !roninCandidates.some((o) => o.id === recruitTargetId)) {
        recruitTargetId = roninCandidates[0]?.id ?? null;
      }

      const breachPen = Math.round(Number(g.diplomacy?.breachPenalty?.[playerFacId] ?? 0));
      const rep = Math.round(Number(playerFac?.reputation ?? 100));

      const allianceBar = h(doc, 'div', { class: 'rb-card' },
        h(doc, 'div', { class: 'rb-card-head' },
          h(doc, 'span', {}, t('reboot_ui.diplo_active_alliances')),
          h(doc, 'span', { class: 'rb-pill' }, t('reboot_ui.diplo_rep_status', { rep, penalty: breachPen })),
        ),
        activeAlliances.length
          ? h(doc, 'div', { class: 'rb-row-wrap' },
            ...activeAlliances.map((al) => h(doc, 'div', { class: 'rb-pill is-gold' },
              h(doc, 'span', { class: 'rb-dot', style: { background: al.faction.color } }),
              h(doc, 'span', {}, t('reboot_ui.diplo_alliance_row', { faction: factionName(al.faction), months: al.monthsLeft })),
              h(doc, 'button', {
                class: 'rb-btn is-sm is-crimson',
                type: 'button',
                'data-action': `break-alliance-${al.faction.id}`,
                onclick: () => {
                  const res = breakAlliance(g, { factionId: playerFacId, targetFactionId: al.faction.id });
                  if (!res.ok) {
                    toast.show(formatCoreError(res), { isError: true });
                    return;
                  }
                  toast.show(t('reboot_ui.diplo_break_ok', { faction: factionName(al.faction), rep: res.reputation }));
                  onMutate?.();
                  rerender();
                },
              }, t('reboot_ui.diplo_btn_break')),
            )),
          )
          : h(doc, 'div', { class: 'rb-note' }, t('reboot_ui.diplo_no_alliances')),
      );

      let actionPanel = null;
      const envoyList = tab === 'recruit' ? cityEnvoys : envoys;

      if (tab === 'ally') {
        const maxGoldGift = Math.min(900, Math.floor((envoyCity?.gold ?? 0) / 100) * 100);
        const maxRiceGift = Math.min(1800, Math.floor((envoyCity?.rice ?? 0) / 200) * 200);
        let effGiftGold = Math.min(giftGold, maxGoldGift);
        let effGiftRice = Math.min(giftRice, maxRiceGift);

        const goldLabel = h(doc, 'span', {}, t('reboot_ui.diplo_gift_gold', { n: effGiftGold }));
        const riceLabel = h(doc, 'span', {}, t('reboot_ui.diplo_gift_rice', { n: effGiftRice }));
        const previewSlot = h(doc, 'div', {});

        const updateAllyPreview = () => {
          clearNode(previewSlot);
          effGiftGold = Math.min(giftGold, maxGoldGift);
          effGiftRice = Math.min(giftRice, maxRiceGift);
          const prev = (envoy && targetFactionId != null)
            ? previewAlly(g, {
              factionId: playerFacId,
              targetFactionId,
              envoyId: envoy.id,
              giftGold: effGiftGold,
              giftRice: effGiftRice,
            })
            : null;
          previewSlot.appendChild(renderPreviewCheckCard(doc, {
            preview: prev?.ok ? prev : null,
            errorText: prev && !prev.ok ? formatCoreError(prev) : null,
            confirmLabel: t('reboot_ui.diplo_tab_ally'),
            bare: true,
            onConfirm: (prev?.ok && envoy && targetFactionId != null) ? () => {
              const res = proposeAlliance(g, {
                factionId: playerFacId,
                targetFactionId,
                envoyId: envoy.id,
                giftGold: effGiftGold,
                giftRice: effGiftRice,
              });
              if (!res.ok) {
                toast.show(formatCoreError(res), { isError: true });
                return;
              }
              const tFac = getFactionById(g, targetFactionId);
              toast.show(res.accepted
                ? t('reboot_ui.diplo_ally_ok', { faction: factionName(tFac) })
                : t('reboot_ui.diplo_ally_fail', { faction: factionName(tFac) }), { isError: !res.accepted });
              onMutate?.();
              rerender();
            } : null,
          }));
        };

        const selectorBox = h(doc, 'div', { class: 'rb-grid-2' },
          h(doc, 'div', {},
            h(doc, 'div', { class: 'rb-sec-label' }, t('reboot_ui.diplo_envoy')),
            h(doc, 'select', {
              class: 'rb-select',
              'data-diplo-envoy': 'true',
              onchange: (ev) => { envoyId = Number(ev.target.value); rerender(); },
            }, ...envoyList.map((o) => h(doc, 'option', {
              value: String(o.id),
              selected: o.id === envoyId,
            }, `${officerName(o)} (${statAbbr('cha')} ${effStat(g, o, 'cha')} · ${cityName(getCityById(g, o.city))})`))),
          ),
          h(doc, 'div', {},
            h(doc, 'div', { class: 'rb-sec-label' }, t('reboot_ui.diplo_target_faction')),
            h(doc, 'select', {
              class: 'rb-select',
              'data-diplo-target-faction': 'true',
              onchange: (ev) => { targetFactionId = Number(ev.target.value); rerender(); },
            }, ...eligibleFactions.map((f) => h(doc, 'option', {
              value: String(f.id),
              selected: f.id === targetFactionId,
            }, factionName(f)))),
          ),
          h(doc, 'label', { class: 'rb-kv-box' },
            goldLabel,
            h(doc, 'input', {
              type: 'range',
              min: '0',
              max: String(maxGoldGift),
              step: '100',
              value: String(effGiftGold),
              'data-gift-gold': 'true',
              oninput: (ev) => {
                giftGold = Number(ev.target.value);
                goldLabel.textContent = t('reboot_ui.diplo_gift_gold', { n: Math.min(giftGold, maxGoldGift) });
                updateAllyPreview();
              },
            }),
          ),
          h(doc, 'label', { class: 'rb-kv-box' },
            riceLabel,
            h(doc, 'input', {
              type: 'range',
              min: '0',
              max: String(maxRiceGift),
              step: '200',
              value: String(effGiftRice),
              'data-gift-rice': 'true',
              oninput: (ev) => {
                giftRice = Number(ev.target.value);
                riceLabel.textContent = t('reboot_ui.diplo_gift_rice', { n: Math.min(giftRice, maxRiceGift) });
                updateAllyPreview();
              },
            }),
          ),
        );

        updateAllyPreview();
        actionPanel = h(doc, 'div', { class: 'rb-preview-card', 'data-preview-check-card': 'true' },
          h(doc, 'div', { class: 'rb-card-head' },
            h(doc, 'span', {}, t('reboot_ui.preview_title')),
            h(doc, 'span', { class: 'rb-pill is-gold' }, t('reboot_ui.cost_book_1')),
          ),
          selectorBox,
          previewSlot,
        );
      } else if (tab === 'alienate' || tab === 'entice') {
        const isAlienate = tab === 'alienate';
        const prev = (envoy && targetOfficerId != null)
          ? (isAlienate
            ? previewAlienate(g, { factionId: playerFacId, envoyId: envoy.id, targetOfficerId })
            : previewEntice(g, { factionId: playerFacId, envoyId: envoy.id, targetOfficerId }))
          : null;

        const selectorBox = h(doc, 'div', { class: 'rb-grid-2' },
          h(doc, 'div', {},
            h(doc, 'div', { class: 'rb-sec-label' }, t('reboot_ui.diplo_envoy')),
            h(doc, 'select', {
              class: 'rb-select',
              'data-diplo-envoy': 'true',
              onchange: (ev) => { envoyId = Number(ev.target.value); rerender(); },
            }, ...envoyList.map((o) => h(doc, 'option', {
              value: String(o.id),
              selected: o.id === envoyId,
            }, `${officerName(o)} (${statAbbr(isAlienate ? 'int' : 'cha')} ${effStat(g, o, isAlienate ? 'int' : 'cha')})`))),
          ),
          h(doc, 'div', {},
            h(doc, 'div', { class: 'rb-sec-label' }, t('reboot_ui.diplo_target_officer')),
            h(doc, 'select', {
              class: 'rb-select',
              'data-diplo-target-officer': 'true',
              onchange: (ev) => { targetOfficerId = Number(ev.target.value); rerender(); },
            }, ...enemyOfficers.map((o) => h(doc, 'option', {
              value: String(o.id),
              selected: o.id === targetOfficerId,
            }, `${officerName(o)} · ${factionName(getFactionById(g, o.faction))} (${t('reboot_ui.loyalty_short')} ${o.loyalty ?? 75})`))),
          ),
        );

        actionPanel = renderPreviewCheckCard(doc, {
          preview: prev?.ok ? prev : null,
          errorText: prev && !prev.ok ? formatCoreError(prev) : null,
          costLabel: t('reboot_ui.cost_book_1'),
          extraNode: selectorBox,
          confirmLabel: t(isAlienate ? 'reboot_ui.diplo_tab_alienate' : 'reboot_ui.diplo_tab_entice'),
          onConfirm: (prev?.ok && envoy && targetOfficerId != null) ? () => {
            const targetOff = getOfficerById(g, targetOfficerId);
            const oldCityId = targetOff?.city;
            const res = isAlienate
              ? alienateOfficer(g, { factionId: playerFacId, envoyId: envoy.id, targetOfficerId })
              : enticeOfficer(g, { factionId: playerFacId, envoyId: envoy.id, targetOfficerId });
            if (!res.ok) {
              toast.show(formatCoreError(res), { isError: true });
              return;
            }
            if (isAlienate) {
              toast.show(res.succeeded
                ? t('reboot_ui.diplo_alienate_ok', {
                  name: officerName(targetOff),
                  delta: formatSigned(res.loyaltyDelta),
                  loyalty: res.loyalty,
                })
                : t('reboot_ui.diplo_alienate_fail', { name: officerName(targetOff) }), { isError: !res.succeeded });
            } else {
              if (res.defected && oldCityId != null) checkEmptyPassRevert(g, oldCityId);
              toast.show(res.defected
                ? t('reboot_ui.diplo_entice_ok', {
                  name: officerName(targetOff),
                  art: res.carriedArtifacts?.length ?? 0,
                })
                : t('reboot_ui.diplo_entice_fail', { name: officerName(targetOff) }), { isError: !res.defected });
            }
            onMutate?.();
            rerender();
          } : null,
        });
      } else {
        // City Recruit (1 DP)
        const noCityEnvoy = !cityEnvoys.length;
        const prev = (city && envoy && recruitTargetId != null)
          ? previewRecruit(g, { cityId: city.id, officerId: envoy.id, targetOfficerId: recruitTargetId })
          : null;

        const selectorBox = h(doc, 'div', { class: 'rb-grid-2' },
          h(doc, 'div', {},
            h(doc, 'div', { class: 'rb-sec-label' }, t('reboot_ui.diplo_envoy')),
            h(doc, 'select', {
              class: 'rb-select',
              'data-diplo-envoy': 'true',
              disabled: noCityEnvoy,
              onchange: (ev) => { envoyId = Number(ev.target.value); rerender(); },
            }, ...(cityEnvoys.length
              ? cityEnvoys.map((o) => h(doc, 'option', {
                value: String(o.id),
                selected: o.id === envoyId,
              }, `${officerName(o)} (${statAbbr('cha')} ${effStat(g, o, 'cha')})`))
              : [h(doc, 'option', { value: '', selected: true }, t('reboot_ui.err_no_city_envoy'))])),
          ),
          h(doc, 'div', {},
            h(doc, 'div', { class: 'rb-sec-label' }, t('reboot_ui.diplo_recruit_target')),
            h(doc, 'select', {
              class: 'rb-select',
              'data-recruit-target': 'true',
              onchange: (ev) => { recruitTargetId = Number(ev.target.value); rerender(); },
            }, ...roninCandidates.map((o) => h(doc, 'option', {
              value: String(o.id),
              selected: o.id === recruitTargetId,
            }, `${officerName(o)} · ${cityName(getCityById(g, o.city))}`))),
          ),
        );

        actionPanel = renderPreviewCheckCard(doc, {
          preview: prev?.ok ? prev : null,
          errorText: noCityEnvoy
            ? t('reboot_ui.err_no_city_envoy')
            : (prev && !prev.ok ? formatCoreError(prev) : null),
          costLabel: t('reboot_ui.cost_dp_1'),
          extraNode: selectorBox,
          confirmLabel: t('reboot_ui.diplo_tab_recruit'),
          onConfirm: (!noCityEnvoy && prev?.ok && city && envoy && recruitTargetId != null) ? () => {
            const targetOff = getOfficerById(g, recruitTargetId);
            const res = recruitOfficer(g, { cityId: city.id, officerId: envoy.id, targetOfficerId: recruitTargetId });
            if (!res.ok) {
              toast.show(formatCoreError(res), { isError: true });
              return;
            }
            toast.show(res.recruited
              ? t('reboot_ui.recruit_ok', { name: officerName(targetOff), loyalty: res.loyalty })
              : t('reboot_ui.recruit_fail', { name: officerName(targetOff) }), { isError: !res.recruited });
            onMutate?.();
            rerender();
          } : null,
        });
      }

      return {
        title: t('reboot_ui.diplo_title'),
        tabs: [
          { id: 'ally', label: t('reboot_ui.diplo_tab_ally') },
          { id: 'alienate', label: t('reboot_ui.diplo_tab_alienate') },
          { id: 'entice', label: t('reboot_ui.diplo_tab_entice') },
          { id: 'recruit', label: t('reboot_ui.diplo_tab_recruit') },
        ],
        body: [allianceBar, actionPanel],
      };
    },
  });
}

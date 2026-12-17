// City Vault Modal: vault unique artifacts, hidden artifact count hint, recall from garrison,
// Grant with live previewEquipDiff (0 cost), and Connected-City Transfer (1 Strategic Book).
import { t } from '../../core/i18n.js';
import { STAT_META } from '../../core/reboot/officer.js';
import { troopCap } from '../../core/reboot/office.js';
import {
  getCityVault,
  getHiddenCityArtifacts,
  getOfficerEquippedItems,
  previewEquipDiff,
} from '../../core/reboot/items.js';
import {
  equipCityArtifact,
  unequipCityArtifact,
  hasFriendlySupplyPath,
  transportResources,
} from '../../core/reboot/domestic.js';
import {
  h,
  formatNum,
  formatSigned,
  playerFactionIdOf,
  getCityById,
  getOfficerById,
  cityName,
  officerName,
  itemName,
  itemEffectName,
  statLabel,
  formatCoreError,
} from './dom.js';

export function openVaultModal({
  doc,
  g: gArg,
  gRef = null,
  cityId,
  modals,
  toast,
  onMutate,
}) {
  const curG = () => (typeof gRef === 'function' ? gRef() : gArg);
  let selectedArtId = null;
  let targetOfficerId = null;
  let destCityId = null;

  return modals.open({
    id: `vault-${cityId}`,
    build: ({ rerender }) => {
      const g = curG();
      const playerFac = playerFactionIdOf(g);
      const city = getCityById(g, cityId);
      if (!city) return { title: '-', body: [h(doc, 'div', { class: 'rb-note' }, '-')] };

      const isPlayerCity = city.faction === playerFac;
      const vaultItems = getCityVault(g, city);
      const hiddenCount = getHiddenCityArtifacts(g, city).length;
      const serving = (g.officers ?? [])
        .filter((o) => o && o.faction === playerFac && o.status === 'serving' && (o.hp ?? 100) > 0)
        .sort((a, b) => (a.city === city.id ? -1 : 1) - (b.city === city.id ? -1 : 1) || a.id - b.id);

      const garrisonEquipped = (g.officers ?? [])
        .filter((o) => o && o.faction === playerFac && o.city === city.id && o.status === 'serving' && (o.hp ?? 100) > 0)
        .flatMap((o) => {
          const eq = getOfficerEquippedItems(g, o);
          return Object.entries(eq)
            .filter(([, it]) => it && it.system === 'artifact')
            .map(([slot, it]) => ({ officer: o, slot, item: it }));
        });

      const reachableCities = isPlayerCity
        ? (g.cities ?? []).filter((c) => c && c.id !== city.id && c.faction === playerFac && hasFriendlySupplyPath(g, city, c, playerFac))
        : [];

      if (selectedArtId == null || !vaultItems.some((v) => v.id === selectedArtId)) {
        selectedArtId = vaultItems[0]?.id ?? null;
      }
      if (targetOfficerId == null || !serving.some((o) => o.id === targetOfficerId)) {
        targetOfficerId = serving[0]?.id ?? null;
      }
      if (destCityId == null || !reachableCities.some((c) => c.id === destCityId)) {
        destCityId = reachableCities[0]?.id ?? null;
      }

      const selectedEntry = vaultItems.find((v) => v.id === selectedArtId) ?? null;
      const targetOfficer = getOfficerById(g, targetOfficerId);
      const diff = (selectedEntry && targetOfficer) ? previewEquipDiff(g, targetOfficer, selectedEntry.id) : null;
      const capBefore = targetOfficer ? troopCap(g, targetOfficer) : 1000;
      const capAfter = (diff && targetOfficer) ? troopCap(g, targetOfficer, { effLeadOverride: diff.stats.lead.after }) : capBefore;

      return {
        title: t('reboot_ui.vault_title', { city: cityName(city) }),
        body: [
          hiddenCount > 0
            ? h(doc, 'div', { class: 'rb-pill is-gold' }, t('reboot_ui.vault_hidden_hint', { n: hiddenCount }))
            : null,
          h(doc, 'div', { class: 'rb-card' },
            h(doc, 'div', { class: 'rb-card-head' }, t('reboot_ui.vault_list_section')),
            vaultItems.length
              ? h(doc, 'div', { class: 'rb-garrison-list' },
                ...vaultItems.map((entry) => {
                  const it = entry.item;
                  return h(doc, 'button', {
                    class: `rb-officer-chip${selectedArtId === entry.id ? ' is-active' : ''}`,
                    type: 'button',
                    'data-vault-item': String(entry.id),
                    onclick: () => { selectedArtId = entry.id; rerender(); },
                  },
                  h(doc, 'span', {}, `${itemName(it)} (${t(`reboot_ui.equip_slot_${it.slot}`)})`),
                  h(doc, 'span', { class: 'rb-pill is-gold' }, it.effect && it.effect !== 'none' ? itemEffectName(it.effect) : t('reboot_ui.equip_unsellable')));
                }),
              )
              : h(doc, 'div', { class: 'rb-note' }, t('reboot_ui.vault_empty')),
          ),
          (selectedEntry && isPlayerCity) ? h(doc, 'div', { class: 'rb-grid-2' },
            h(doc, 'div', { class: 'rb-card', 'data-vault-grant-panel': 'true' },
              h(doc, 'div', { class: 'rb-card-head' }, t('reboot_ui.vault_grant_section')),
              h(doc, 'select', {
                class: 'rb-select',
                'data-vault-officer': 'true',
                onchange: (ev) => { targetOfficerId = Number(ev.target.value); rerender(); },
              }, ...serving.map((o) => h(doc, 'option', {
                value: String(o.id),
                selected: o.id === targetOfficerId,
              }, `${officerName(o)} · ${cityName(getCityById(g, o.city))}`))),
              diff ? h(doc, 'div', { class: 'rb-diff-grid', 'data-vault-diff': 'true' },
                ...STAT_META.map((m) => {
                  const st = diff.stats[m.key];
                  return h(doc, 'div', { class: 'rb-diff-cell' },
                    h(doc, 'span', {}, statLabel(m)),
                    h(doc, 'span', { class: st.delta > 0 ? 'rb-pill is-good' : '' }, `${st.before}->${st.after} (${formatSigned(st.delta)})`),
                  );
                }),
              ) : null,
              diff ? h(doc, 'div', { class: 'rb-pill' }, t('reboot_ui.equip_diff_troop_cap', {
                before: formatNum(capBefore),
                after: formatNum(capAfter),
                delta: formatSigned(capAfter - capBefore),
              })) : null,
              h(doc, 'button', {
                class: 'rb-btn is-sm is-primary',
                type: 'button',
                'data-action': 'vault-grant',
                disabled: !targetOfficer,
                onclick: () => {
                  const res = equipCityArtifact(g, {
                    cityId: city.id,
                    officerId: targetOfficer.id,
                    artifactId: selectedEntry.id,
                  });
                  if (!res.ok) {
                    toast.show(formatCoreError(res), { isError: true });
                    return;
                  }
                  toast.show(t('reboot_ui.equip_done', { officer: officerName(targetOfficer), item: itemName(selectedEntry.item) }));
                  onMutate?.();
                  rerender();
                },
              }, t('reboot_ui.vault_btn_grant')),
            ),
            h(doc, 'div', { class: 'rb-card' },
              h(doc, 'div', { class: 'rb-card-head' }, t('reboot_ui.vault_transfer_section')),
              reachableCities.length ? [
                h(doc, 'select', {
                  class: 'rb-select',
                  'data-vault-dest': 'true',
                  onchange: (ev) => { destCityId = Number(ev.target.value); rerender(); },
                }, ...reachableCities.map((c) => h(doc, 'option', {
                  value: String(c.id),
                  selected: c.id === destCityId,
                }, cityName(c)))),
                h(doc, 'button', {
                  class: 'rb-btn is-sm',
                  type: 'button',
                  'data-action': 'vault-transfer',
                  onclick: () => {
                    const res = transportResources(g, {
                      fromCityId: city.id,
                      toCityId: destCityId,
                      artifactId: selectedEntry.id,
                    });
                    if (!res.ok) {
                      toast.show(formatCoreError(res), { isError: true });
                      return;
                    }
                    toast.show(t('reboot_ui.dlg_transport_ok', { city: cityName(getCityById(g, destCityId)) }));
                    onMutate?.();
                    rerender();
                  },
                }, t('reboot_ui.vault_btn_transfer')),
              ] : h(doc, 'div', { class: 'rb-note' }, t('reboot_ui.no_friendly_target')),
            ),
          ) : null,
          garrisonEquipped.length ? h(doc, 'div', { class: 'rb-card' },
            h(doc, 'div', { class: 'rb-card-head' }, t('reboot_ui.vault_recall_section')),
            h(doc, 'div', { class: 'rb-garrison-list' },
              ...garrisonEquipped.map(({ officer, slot, item }) => h(doc, 'div', { class: 'rb-form-row' },
                h(doc, 'span', {}, `${officerName(officer)} · ${itemName(item)} (${t(`reboot_ui.equip_slot_${slot}`)})`),
                h(doc, 'button', {
                  class: 'rb-btn is-sm',
                  type: 'button',
                  'data-vault-recall': String(item.id),
                  onclick: () => {
                    const res = unequipCityArtifact(g, { cityId: city.id, officerId: officer.id, slot });
                    if (!res.ok) {
                      toast.show(formatCoreError(res), { isError: true });
                      return;
                    }
                    toast.show(t('reboot_ui.unequip_done'));
                    onMutate?.();
                    rerender();
                  },
                }, t('reboot_ui.vault_btn_recall')),
              )),
            ),
          ) : null,
        ],
      };
    },
  });
}

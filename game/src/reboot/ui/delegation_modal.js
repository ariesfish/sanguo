// City Delegation & 13-Province Inspector (Zhou Mu) Modal:
// 4 policy cards, 8 per-item lock toggles, 2-month upkeep safety floor, and province inspector control.
import { t } from '../../core/i18n.js';
import { NONE } from '../../core/reboot/ruleset.js';
import { effStat } from '../../core/reboot/officer.js';
import { GOVERNOR_BONUS_POL_THRESHOLD } from '../../core/reboot/domestic.js';
import {
  DELEGATION_POLICIES,
  DELEGATION_LOCK_ITEMS,
  getCityDelegation,
  setCityDelegation,
  toggleDelegationLock,
  getProvinceInspector,
  appointProvinceInspector,
  applyProvinceDelegation,
  computeDelegationReserveFloor,
} from '../../core/reboot/delegation.js';
import {
  h,
  formatNum,
  playerFactionIdOf,
  getCityById,
  getProvinceById,
  cityName,
  provinceName,
  officerName,
  statAbbr,
  formatCoreError,
} from './dom.js';

export function openDelegationModal({
  doc,
  g: gArg,
  gRef = null,
  cityId,
  modals,
  toast,
  onMutate,
}) {
  const curG = () => (typeof gRef === 'function' ? gRef() : gArg);

  return modals.open({
    id: `delegation-${cityId}`,
    build: ({ rerender }) => {
      const g = curG();
      const playerFac = playerFactionIdOf(g);
      const city = getCityById(g, cityId) ?? (g.cities ?? []).find((c) => c && c.faction === playerFac);
      if (!city) {
        return { title: t('reboot_ui.deleg_title'), body: [h(doc, 'div', { class: 'rb-note' }, t('reboot_ui.no_city_selected'))] };
      }

      const deleg = getCityDelegation(g, city);
      const floor = computeDelegationReserveFloor(g, city);
      const prov = getProvinceById(g, city.province);
      const currentInsp = prov ? getProvinceInspector(g, playerFac, prov.id) : null;
      const inspCity = currentInsp ? getCityById(g, currentInsp.city) : null;
      const provOfficers = prov
        ? (g.officers ?? []).filter((o) => {
          if (!o || o.faction !== playerFac || o.status !== 'serving' || (o.hp ?? 100) <= 0) return false;
          const oc = getCityById(g, o.city);
          return oc && oc.faction === playerFac && oc.province === prov.id;
        }).sort((a, b) => effStat(g, b, 'pol') - effStat(g, a, 'pol'))
        : [];

      const toggleDeleg = () => {
        const res = setCityDelegation(g, { cityId: city.id, factionId: playerFac, enabled: !deleg.enabled });
        if (!res.ok) toast.show(formatCoreError(res), { isError: true });
        onMutate?.();
        rerender();
      };

      const pickPolicy = (policy) => {
        const res = setCityDelegation(g, { cityId: city.id, factionId: playerFac, policy });
        if (!res.ok) toast.show(formatCoreError(res), { isError: true });
        onMutate?.();
        rerender();
      };

      const toggleLock = (item) => {
        const res = toggleDelegationLock(g, { cityId: city.id, factionId: playerFac, item });
        if (!res.ok) toast.show(formatCoreError(res), { isError: true });
        onMutate?.();
        rerender();
      };

      const playerProvs = (g.provinces ?? []).filter((p) =>
        (g.cities ?? []).some((c) => c && c.faction === playerFac && c.province === p.id),
      );

      return {
        title: `${t('reboot_ui.deleg_title')} · ${cityName(city)}`,
        body: [
          h(doc, 'div', { class: 'rb-card' },
            h(doc, 'div', { class: 'rb-form-row' },
              h(doc, 'div', {},
                h(doc, 'strong', {}, t('reboot_ui.deleg_toggle')),
                h(doc, 'div', { style: { fontSize: '11px', color: 'var(--dim)' } },
                  deleg.enabled ? t('reboot_ui.deleg_state_on') : t('reboot_ui.deleg_state_off')),
              ),
              h(doc, 'button', {
                class: `rb-btn${deleg.enabled ? ' is-primary' : ''}`,
                type: 'button',
                'data-action': 'toggle-delegation',
                'aria-pressed': String(deleg.enabled),
                onclick: toggleDeleg,
              }, deleg.enabled ? t('reboot_ui.deleg_state_on') : t('reboot_ui.deleg_state_off')),
            ),
            h(doc, 'div', { class: 'rb-policy-grid' },
              ...DELEGATION_POLICIES.map((pol) => h(doc, 'button', {
                class: `rb-policy-card${deleg.policy === pol ? ' is-active' : ''}`,
                type: 'button',
                'data-deleg-policy': pol,
                onclick: () => pickPolicy(pol),
              },
              h(doc, 'strong', {}, t(`reboot_ui.deleg_policy_${pol}`)),
              h(doc, 'span', { style: { fontSize: '11px', color: 'var(--dim)' } }, t(`reboot_ui.deleg_policy_${pol}_desc`)))),
            ),
          ),
          h(doc, 'div', { class: 'rb-card' },
            h(doc, 'div', { class: 'rb-card-head' }, t('reboot_ui.deleg_locks_title')),
            h(doc, 'div', { class: 'rb-locks-grid' },
              ...DELEGATION_LOCK_ITEMS.map((item) => {
                const locked = Boolean(deleg.locks?.[item]);
                return h(doc, 'button', {
                  class: `rb-btn is-sm${locked ? ' is-active' : ''}`,
                  type: 'button',
                  'data-deleg-lock': item,
                  'aria-pressed': String(locked),
                  onclick: () => toggleLock(item),
                }, t(`reboot_ui.deleg_lock_${item}`));
              }),
            ),
          ),
          h(doc, 'div', { class: 'rb-card', 'data-reserve-floor': 'true' },
            h(doc, 'div', { class: 'rb-card-head' }, t('reboot_ui.deleg_reserve_title')),
            h(doc, 'div', { class: 'rb-note' }, t('reboot_ui.deleg_reserve_desc', {
              gold: formatNum(floor.goldReserve ?? floor.goldFloor ?? 200),
              rice: formatNum(floor.riceReserve ?? floor.riceFloor ?? 0),
            })),
          ),
          prov ? h(doc, 'div', { class: 'rb-card', 'data-province-inspector': String(prov.id) },
            h(doc, 'div', { class: 'rb-card-head' },
              h(doc, 'span', {}, `${t('reboot_ui.deleg_prov_title')} · ${provinceName(prov)}`),
              currentInsp && inspCity && !inspCity.isPass && inspCity.tier !== 'pass' && effStat(g, currentInsp, 'pol') >= GOVERNOR_BONUS_POL_THRESHOLD
                ? h(doc, 'span', { class: 'rb-pill is-gold' }, t('reboot_ui.city_gov_pol_bonus'))
                : null,
            ),
            h(doc, 'div', { class: 'rb-note' }, t('reboot_ui.deleg_prov_hint')),
            h(doc, 'div', { class: 'rb-form-row' },
              h(doc, 'select', {
                class: 'rb-select',
                'data-inspector-select': 'true',
                onchange: (ev) => {
                  const raw = Number(ev.target.value);
                  const res = appointProvinceInspector(g, {
                    factionId: playerFac,
                    provinceId: prov.id,
                    officerId: raw < 0 ? NONE : raw,
                  });
                  if (!res.ok) {
                    toast.show(formatCoreError(res), { isError: true });
                    rerender();
                    return;
                  }
                  if (res.dismissed) {
                    toast.show(t('reboot_ui.deleg_prov_dismissed', { province: provinceName(prov) }));
                  } else {
                    toast.show(t('reboot_ui.deleg_prov_ok', {
                      name: officerName(res.officerKey),
                      province: provinceName(prov),
                    }));
                  }
                  onMutate?.();
                  rerender();
                },
              },
              h(doc, 'option', { value: String(NONE), selected: !currentInsp }, t('reboot_ui.deleg_prov_none')),
              ...provOfficers.map((o) => h(doc, 'option', {
                value: String(o.id),
                selected: currentInsp?.id === o.id,
              }, `${officerName(o)} (${statAbbr('pol')} ${effStat(g, o, 'pol')})`))),
              h(doc, 'button', {
                class: 'rb-btn is-sm is-primary',
                type: 'button',
                'data-action': 'apply-province-delegation',
                disabled: !currentInsp,
                onclick: () => {
                  const res = applyProvinceDelegation(g, {
                    factionId: playerFac,
                    provinceId: prov.id,
                    enabled: deleg.enabled,
                    policy: deleg.policy,
                    locks: deleg.locks,
                  });
                  if (!res.ok) {
                    toast.show(formatCoreError(res), { isError: true });
                    return;
                  }
                  toast.show(t('reboot_ui.deleg_batch_ok', {
                    province: provinceName(prov),
                    n: res.updatedCities?.length ?? 0,
                  }));
                  onMutate?.();
                  rerender();
                },
              }, t('reboot_ui.deleg_prov_apply')),
            ),
            playerProvs.length ? h(doc, 'div', { class: 'rb-row-wrap' },
              ...playerProvs.map((pp) => {
                const pi = getProvinceInspector(g, playerFac, pp.id);
                return h(doc, 'span', { class: `rb-pill ${pi ? 'is-gold' : ''}` },
                  `${provinceName(pp)}: ${pi ? officerName(pi) : t('reboot_ui.deleg_prov_none')}`);
              }),
            ) : null,
          ) : null,
        ],
      };
    },
  });
}

// Collapsible Left City Drawer (360px desktop) / Expandable Bottom Sheet (mobile <= 720px).
// Preserves [data-city-drawer="true"], [data-adjacent-city], and [data-action="close-drawer"].
import { t } from '../../core/i18n.js';
import { clamp, NONE } from '../../core/reboot/ruleset.js';
import { CLINIC_COST, MAX_HP, effStat, canDeploy } from '../../core/reboot/officer.js';
import {
  troopCap,
  garrisonCapOf,
  getCityGarrisonOfficers,
  validateSortieDeployment,
} from '../../core/reboot/office.js';
import { evaluateCampaignOutcome } from '../../core/reboot/campaign.js';
import { isPassBlocking } from '../../core/reboot/mapgen.js';
import {
  CITY_STAT_MAX,
  DEVELOP_GOLD_COST,
  CONSCRIPT_STEP,
  CONSCRIPT_GOLD_PER_500,
  GOVERNOR_BONUS_POL_THRESHOLD,
  getCityGovernor,
  appointGovernor,
  developCity,
  maxConscriptableManpower,
  maxSingleConscriptAmount,
  conscript,
  estimateCityUpkeep,
  searchCity,
  tradeRice,
  healOfficerAtCityClinic,
  hasFriendlySupplyPath,
  redeployOfficer,
  transportResources,
} from '../../core/reboot/domestic.js';
import { areAllied } from '../../core/reboot/diplomacy.js';
import { canMarchRoute, checkEmptyPassRevert, launchSortie } from '../../core/reboot/warcore.js';
import { runAutoBattle } from '../../core/reboot/autobattle.js';
import { getCityVault } from '../../core/reboot/items.js';
import {
  h,
  clearNode,
  formatNum,
  formatSigned,
  playerFactionIdOf,
  getCityById,
  getFactionById,
  getOfficerById,
  getProvinceById,
  cityName,
  provinceName,
  factionName,
  officerName,
  itemName,
  officeName,
  officerAvatar,
  healthLabel,
  healthToneClass,
  statAbbr,
  formatCoreError,
} from './dom.js';

const DIM_KEYS = ['commerce', 'agriculture', 'flood', 'order', 'defense'];

export function createCityDrawer({
  doc,
  gRef,
  mountRoot,
  mapView,
  shell = null,
  modals,
  toast,
  onMutate,
  onOpenOfficer,
  onOpenRoster,
  onOpenDelegation,
  onOpenVault,
  onOpenRecruit,
  onCampaignEnded = null,
  onBeforeExpandLeft = null,
  onInsetChange = null,
}) {
  const drawer = h(doc, 'aside', {
    class: 'rb-surface rb-city-drawer',
    'data-city-drawer': 'true',
    hidden: true,
  });
  mountRoot.appendChild(drawer);

  let selectedCityId = null;
  let collapsed = false;
  let sheetTab = 'overview';

  function isPhoneMode() {
    return Boolean(doc?.body?.classList?.contains?.('phone'));
  }

  function getLeftInset() {
    const winW = doc?.defaultView?.innerWidth ?? 1280;
    if (selectedCityId == null) return 0;
    if (isPhoneMode()) {
      return collapsed ? 52 : (winW <= 700 ? 216 : 236);
    }
    if (winW <= 720) {
      return collapsed ? 52 : 248;
    }
    return collapsed ? 48 : 374;
  }

  function applyDrawerClasses(city) {
    drawer.className = `rb-surface rb-city-drawer${collapsed ? ' is-collapsed' : ''}`;
    if (city) {
      drawer.hidden = false;
      drawer.removeAttribute('hidden');
      drawer.setAttribute('data-city-id', String(city.id));
      drawer.setAttribute('data-city-key', city.key);
    } else {
      drawer.hidden = true;
      drawer.setAttribute('hidden', '');
      drawer.removeAttribute('data-city-id');
      drawer.removeAttribute('data-city-key');
    }
    onInsetChange?.({ left: getLeftInset(), right: 0, bottom: 0 });
  }

  function openGovernorDialog(city) {
    const g = gRef();
    const garrison = getCityGarrisonOfficers(g, city);
    const curGov = getCityGovernor(g, city);
    let pickId = curGov?.id ?? garrison[0]?.id ?? null;

    modals.open({
      id: 'governor',
      narrow: true,
      build: ({ close }) => ({
        title: `${t('reboot_ui.city_gov_change')} · ${cityName(city)}`,
        body: [
          h(doc, 'select', {
            class: 'rb-select',
            'data-gov-select': 'true',
            onchange: (ev) => { pickId = Number(ev.target.value); },
          }, ...garrison.map((o) => h(doc, 'option', {
            value: String(o.id),
            selected: o.id === pickId,
          }, `${officerName(o)} (${statAbbr('pol')} ${effStat(g, o, 'pol')})`))),
        ],
        footer: [
          h(doc, 'button', { class: 'rb-btn', type: 'button', onclick: close }, t('reboot_ui.action_cancel')),
          h(doc, 'button', {
            class: 'rb-btn is-primary',
            type: 'button',
            'data-action': 'confirm-governor',
            disabled: pickId == null,
            onclick: () => {
              const res = appointGovernor(g, { cityId: city.id, officerId: pickId });
              if (!res.ok) {
                toast.show(formatCoreError(res), { isError: true });
                return;
              }
              toast.show(t('reboot_ui.city_gov_changed', {
                name: officerName(getOfficerById(g, pickId)),
                city: cityName(city),
              }));
              close();
              onMutate?.();
            },
          }, t('reboot_ui.action_apply')),
        ],
      }),
    });
  }

  function openDevelopDialog(city) {
    const g = gRef();
    const garrison = getCityGarrisonOfficers(g, city)
      .slice()
      .sort((a, b) => effStat(g, b, 'pol') - effStat(g, a, 'pol'));
    let actorId = garrison[0]?.id ?? null;
    let stat = DIM_KEYS.find((k) => (city[k] ?? 0) < CITY_STAT_MAX) ?? 'commerce';

    modals.open({
      id: 'develop',
      narrow: true,
      build: ({ close }) => ({
        title: t('reboot_ui.dlg_develop_title', { city: cityName(city) }),
        body: [
          h(doc, 'div', { class: 'rb-pill is-dp' }, t('reboot_ui.dlg_develop_cost', { gold: DEVELOP_GOLD_COST })),
          h(doc, 'div', { class: 'rb-grid-2' },
            h(doc, 'div', {},
              h(doc, 'div', { class: 'rb-sec-label' }, t('reboot_ui.dlg_develop_target')),
              h(doc, 'select', {
                class: 'rb-select',
                'data-develop-stat': 'true',
                onchange: (ev) => { stat = ev.target.value; },
              }, ...DIM_KEYS.map((k) => h(doc, 'option', {
                value: k,
                selected: k === stat,
              }, `${t(`reboot_map2d.stat_${k}`)} (${city[k] ?? 0}/999)`))),
            ),
            h(doc, 'div', {},
              h(doc, 'div', { class: 'rb-sec-label' }, t('reboot_ui.actor_officer')),
              h(doc, 'select', {
                class: 'rb-select',
                'data-develop-officer': 'true',
                onchange: (ev) => { actorId = Number(ev.target.value); },
              }, ...garrison.map((o) => h(doc, 'option', {
                value: String(o.id),
                selected: o.id === actorId,
              }, `${officerName(o)} (${statAbbr('pol')} ${effStat(g, o, 'pol')})`))),
            ),
          ),
        ],
        footer: [
          h(doc, 'button', { class: 'rb-btn', type: 'button', onclick: close }, t('reboot_ui.action_cancel')),
          h(doc, 'button', {
            class: 'rb-btn is-primary',
            type: 'button',
            'data-action': 'confirm-develop',
            disabled: actorId == null,
            onclick: () => {
              const res = developCity(g, { cityId: city.id, officerId: actorId, stat });
              if (!res.ok) {
                toast.show(formatCoreError(res), { isError: true });
                return;
              }
              toast.show(t('reboot_ui.dlg_develop_ok', {
                officer: officerName(getOfficerById(g, actorId)),
                stat: t(`reboot_map2d.stat_${stat}`),
                delta: res.delta,
                val: res.value,
              }));
              close();
              onMutate?.();
            },
          }, t('reboot_ui.action_apply')),
        ],
      }),
    });
  }

  function openConscriptDialog(city) {
    const g = gRef();
    const garrison = getCityGarrisonOfficers(g, city)
      .slice()
      .sort((a, b) => (effStat(g, b, 'lead') + effStat(g, b, 'cha')) - (effStat(g, a, 'lead') + effStat(g, a, 'cha')));
    let actorId = garrison[0]?.id ?? null;
    let amount = CONSCRIPT_STEP * 2;

    modals.open({
      id: 'conscript',
      narrow: true,
      build: ({ close, rerender }) => {
        const actor = getOfficerById(g, actorId);
        const actionCap = actor ? maxSingleConscriptAmount(g, actor) : CONSCRIPT_STEP;
        const poolCap = maxConscriptableManpower(city);
        const clampedAmt = Math.min(amount, actionCap);
        const fmtReadout = (val) => `${formatNum(val)} (${Math.round((val / CONSCRIPT_STEP) * CONSCRIPT_GOLD_PER_500)}g)`;
        const amtReadout = h(doc, 'strong', { 'data-conscript-readout': 'true' }, fmtReadout(clampedAmt));

        return {
          title: t('reboot_ui.dlg_conscript_title', { city: cityName(city) }),
          body: [
            h(doc, 'div', { class: 'rb-row-wrap' },
              h(doc, 'span', { class: 'rb-pill is-dp' }, t('reboot_ui.cost_dp_1')),
              h(doc, 'span', { class: 'rb-pill' }, t('reboot_ui.dlg_conscript_max', { n: formatNum(actionCap), cap: formatNum(poolCap) })),
            ),
            h(doc, 'div', {},
              h(doc, 'div', { class: 'rb-sec-label' }, t('reboot_ui.actor_officer')),
              h(doc, 'select', {
                class: 'rb-select',
                'data-conscript-officer': 'true',
                onchange: (ev) => { actorId = Number(ev.target.value); rerender(); },
              }, ...garrison.map((o) => h(doc, 'option', {
                value: String(o.id),
                selected: o.id === actorId,
              }, `${officerName(o)} (${statAbbr('lead')} ${effStat(g, o, 'lead')} / ${statAbbr('cha')} ${effStat(g, o, 'cha')})`))),
            ),
            h(doc, 'div', { class: 'rb-card' },
              h(doc, 'div', { class: 'rb-form-row' },
                h(doc, 'span', {}, t('reboot_ui.dlg_conscript_amount')),
                amtReadout,
              ),
              h(doc, 'input', {
                type: 'range',
                min: String(CONSCRIPT_STEP),
                max: String(Math.max(CONSCRIPT_STEP, actionCap)),
                step: String(CONSCRIPT_STEP),
                value: String(clampedAmt),
                'data-conscript-amount': 'true',
                oninput: (ev) => {
                  amount = Number(ev.target.value);
                  const liveCap = actor ? maxSingleConscriptAmount(g, actor) : CONSCRIPT_STEP;
                  amtReadout.textContent = fmtReadout(Math.min(amount, liveCap));
                },
              }),
            ),
          ],
          footer: [
            h(doc, 'button', { class: 'rb-btn', type: 'button', onclick: close }, t('reboot_ui.action_cancel')),
            h(doc, 'button', {
              class: 'rb-btn is-primary',
              type: 'button',
              'data-action': 'confirm-conscript',
              disabled: actorId == null,
              onclick: () => {
                const liveActor = getOfficerById(g, actorId);
                const liveCap = liveActor ? maxSingleConscriptAmount(g, liveActor) : CONSCRIPT_STEP;
                const finalAmt = Math.min(amount, liveCap);
                const res = conscript(g, { cityId: city.id, officerId: actorId, amount: finalAmt });
                if (!res.ok) {
                  toast.show(formatCoreError(res), { isError: true });
                  return;
                }
                toast.show(t('reboot_ui.dlg_conscript_ok', {
                  officer: officerName(getOfficerById(g, actorId)),
                  recruited: formatNum(res.recruited),
                  orderDelta: formatSigned(res.orderDelta),
                  gold: formatNum(res.goldSpent),
                }));
                close();
                onMutate?.();
              },
            }, t('reboot_ui.action_apply')),
          ],
        };
      },
    });
  }

  function openSearchDialog(city) {
    const g = gRef();
    const garrison = getCityGarrisonOfficers(g, city)
      .slice()
      .sort((a, b) => effStat(g, b, 'int') - effStat(g, a, 'int'));
    let actorId = garrison[0]?.id ?? null;

    modals.open({
      id: 'search',
      narrow: true,
      build: ({ close }) => ({
        title: t('reboot_ui.dlg_search_title', { city: cityName(city) }),
        body: [
          h(doc, 'div', { class: 'rb-note' }, t('reboot_ui.dlg_search_hint')),
          h(doc, 'select', {
            class: 'rb-select',
            'data-search-officer': 'true',
            onchange: (ev) => { actorId = Number(ev.target.value); },
          }, ...garrison.map((o) => h(doc, 'option', {
            value: String(o.id),
            selected: o.id === actorId,
          }, `${officerName(o)} (${statAbbr('int')} ${effStat(g, o, 'int')})`))),
        ],
        footer: [
          h(doc, 'button', { class: 'rb-btn', type: 'button', onclick: close }, t('reboot_ui.action_cancel')),
          h(doc, 'button', {
            class: 'rb-btn is-primary',
            type: 'button',
            'data-action': 'confirm-search',
            disabled: actorId == null,
            onclick: () => {
              const res = searchCity(g, { cityId: city.id, officerId: actorId });
              if (!res.ok) {
                toast.show(formatCoreError(res), { isError: true });
                return;
              }
              if (res.found === 'officer_joined') {
                toast.show(t('reboot_ui.search_officer_joined', {
                  name: officerName(getOfficerById(g, res.officerId)),
                  loyalty: res.loyalty,
                }));
              } else if (res.found === 'officer_discovered') {
                toast.show(t('reboot_ui.search_officer_discovered', {
                  name: officerName(getOfficerById(g, res.officerId)),
                }));
              } else if (res.found === 'artifact') {
                toast.show(t('reboot_ui.search_artifact', {
                  item: itemName(res.artifactKey),
                  city: cityName(city),
                }));
              } else if (res.found === 'gold') {
                toast.show(t('reboot_ui.search_gold', { amount: formatNum(res.amount) }));
              } else if (res.found === 'rice') {
                toast.show(t('reboot_ui.search_rice', { amount: formatNum(res.amount) }));
              } else {
                toast.show(t('reboot_ui.search_nothing'));
              }
              close();
              onMutate?.();
            },
          }, t('reboot_ui.cmd_search')),
        ],
      }),
    });
  }

  function openMarketDialog(city) {
    const g = gRef();
    let mode = 'buy';
    let amount = 200;

    modals.open({
      id: 'market',
      narrow: true,
      build: ({ close, rerender }) => ({
        title: t('reboot_ui.dlg_market_title', { city: cityName(city) }),
        body: [
          h(doc, 'div', { class: 'rb-pill is-gold' }, t('reboot_ui.market_rate', { rate: city.riceRate ?? 180 })),
          h(doc, 'div', { class: 'rb-row-wrap' },
            h(doc, 'button', {
              class: `rb-btn is-sm${mode === 'buy' ? ' is-active' : ''}`,
              type: 'button',
              onclick: () => { mode = 'buy'; amount = Math.min(amount, Math.max(100, city.gold ?? 0)); rerender(); },
            }, t('reboot_ui.market_buy')),
            h(doc, 'button', {
              class: `rb-btn is-sm${mode === 'sell' ? ' is-active' : ''}`,
              type: 'button',
              onclick: () => { mode = 'sell'; amount = Math.min(Math.max(200, amount), Math.max(200, city.rice ?? 0)); rerender(); },
            }, t('reboot_ui.market_sell')),
          ),
          h(doc, 'div', { class: 'rb-form-row' },
            h(doc, 'span', {}, t(mode === 'buy' ? 'reboot_ui.market_amount_gold' : 'reboot_ui.market_amount_rice')),
            h(doc, 'input', {
              class: 'rb-input',
              type: 'number',
              min: '50',
              step: '50',
              value: String(amount),
              onchange: (ev) => { amount = Math.max(0, Number(ev.target.value) || 0); },
            }),
          ),
        ],
        footer: [
          h(doc, 'button', { class: 'rb-btn', type: 'button', onclick: close }, t('reboot_ui.action_cancel')),
          h(doc, 'button', {
            class: 'rb-btn is-primary',
            type: 'button',
            onclick: () => {
              const res = tradeRice(g, mode === 'buy'
                ? { cityId: city.id, mode, goldAmount: amount }
                : { cityId: city.id, mode, riceAmount: amount });
              if (!res.ok) {
                toast.show(formatCoreError(res), { isError: true });
                return;
              }
              toast.show(t('reboot_ui.market_ok', {
                goldDelta: formatSigned(res.goldDelta),
                riceDelta: formatSigned(res.riceDelta),
              }));
              close();
              onMutate?.();
            },
          }, t('reboot_ui.action_apply')),
        ],
      }),
    });
  }

  function openRedeployDialog(city) {
    const g = gRef();
    const playerFac = playerFactionIdOf(g);
    const garrison = getCityGarrisonOfficers(g, city);
    const targets = (g.cities ?? []).filter(
      (c) => c && c.id !== city.id && c.faction === playerFac && hasFriendlySupplyPath(g, city, c, playerFac),
    );
    let officerId = garrison[0]?.id ?? null;
    let toCityId = targets[0]?.id ?? null;

    modals.open({
      id: 'redeploy',
      narrow: true,
      build: ({ close }) => ({
        title: t('reboot_ui.dlg_redeploy_title', { city: cityName(city) }),
        body: targets.length && garrison.length ? [
          h(doc, 'div', { class: 'rb-pill is-gold' }, t('reboot_ui.cost_book_1')),
          h(doc, 'div', {},
            h(doc, 'div', { class: 'rb-sec-label' }, t('reboot_ui.actor_officer')),
            h(doc, 'select', {
              class: 'rb-select',
              onchange: (ev) => { officerId = Number(ev.target.value); },
            }, ...garrison.map((o) => h(doc, 'option', {
              value: String(o.id),
              selected: o.id === officerId,
            }, `${officerName(o)} (${formatNum(o.soldiers ?? 0)})`))),
          ),
          h(doc, 'div', {},
            h(doc, 'div', { class: 'rb-sec-label' }, t('reboot_ui.dlg_redeploy_dest')),
            h(doc, 'select', {
              class: 'rb-select',
              onchange: (ev) => { toCityId = Number(ev.target.value); },
            }, ...targets.map((c) => h(doc, 'option', {
              value: String(c.id),
              selected: c.id === toCityId,
            }, cityName(c)))),
          ),
        ] : [h(doc, 'div', { class: 'rb-note' }, t('reboot_ui.no_friendly_target'))],
        footer: [
          h(doc, 'button', { class: 'rb-btn', type: 'button', onclick: close }, t('reboot_ui.action_cancel')),
          targets.length && garrison.length ? h(doc, 'button', {
            class: 'rb-btn is-primary',
            type: 'button',
            onclick: () => {
              const res = redeployOfficer(g, { officerId, fromCityId: city.id, toCityId });
              if (!res.ok) {
                toast.show(formatCoreError(res), { isError: true });
                return;
              }
              if (city.isPass || city.tier === 'pass') checkEmptyPassRevert(g, city.id);
              toast.show(t('reboot_ui.dlg_redeploy_ok', {
                officer: officerName(getOfficerById(g, officerId)),
                city: cityName(getCityById(g, toCityId)),
              }));
              close();
              onMutate?.();
            },
          }, t('reboot_ui.cmd_redeploy')) : null,
        ],
      }),
    });
  }

  function openTransportDialog(city) {
    const g = gRef();
    const playerFac = playerFactionIdOf(g);
    const targets = (g.cities ?? []).filter(
      (c) => c && c.id !== city.id && c.faction === playerFac && hasFriendlySupplyPath(g, city, c, playerFac),
    );
    const vaultItems = getCityVault(g, city);
    let toCityId = targets[0]?.id ?? null;
    let gold = Math.min(300, Math.floor((city.gold ?? 0) / 2));
    let rice = Math.min(600, Math.floor((city.rice ?? 0) / 2));
    let manpower = 0;
    let artifactId = '';

    modals.open({
      id: 'transport',
      narrow: true,
      build: ({ close }) => ({
        title: t('reboot_ui.dlg_transport_title', { city: cityName(city) }),
        body: targets.length ? [
          h(doc, 'div', { class: 'rb-pill is-gold' }, t('reboot_ui.cost_book_1')),
          h(doc, 'div', {},
            h(doc, 'div', { class: 'rb-sec-label' }, t('reboot_ui.dlg_redeploy_dest')),
            h(doc, 'select', {
              class: 'rb-select',
              onchange: (ev) => { toCityId = Number(ev.target.value); },
            }, ...targets.map((c) => h(doc, 'option', { value: String(c.id), selected: c.id === toCityId }, cityName(c)))),
          ),
          h(doc, 'div', { class: 'rb-grid-2' },
            h(doc, 'label', { class: 'rb-kv-box' },
              h(doc, 'span', {}, t('reboot_ui.dlg_transport_gold')),
              h(doc, 'input', {
                class: 'rb-input',
                type: 'number',
                min: '0',
                max: String(city.gold ?? 0),
                step: '100',
                value: String(gold),
                onchange: (ev) => { gold = Math.max(0, Number(ev.target.value) || 0); },
              }),
            ),
            h(doc, 'label', { class: 'rb-kv-box' },
              h(doc, 'span', {}, t('reboot_ui.dlg_transport_rice')),
              h(doc, 'input', {
                class: 'rb-input',
                type: 'number',
                min: '0',
                max: String(city.rice ?? 0),
                step: '200',
                value: String(rice),
                onchange: (ev) => { rice = Math.max(0, Number(ev.target.value) || 0); },
              }),
            ),
            h(doc, 'label', { class: 'rb-kv-box' },
              h(doc, 'span', {}, t('reboot_ui.dlg_transport_manpower')),
              h(doc, 'input', {
                class: 'rb-input',
                type: 'number',
                min: '0',
                max: String(city.manpower ?? 0),
                step: '500',
                value: String(manpower),
                onchange: (ev) => { manpower = Math.max(0, Number(ev.target.value) || 0); },
              }),
            ),
            h(doc, 'label', { class: 'rb-kv-box' },
              h(doc, 'span', {}, t('reboot_ui.dlg_transport_artifact')),
              h(doc, 'select', {
                class: 'rb-select',
                onchange: (ev) => { artifactId = ev.target.value; },
              },
              h(doc, 'option', { value: '', selected: artifactId === '' }, t('reboot_ui.dlg_transport_none_art')),
              ...vaultItems.map((v) => h(doc, 'option', { value: String(v.id), selected: String(v.id) === artifactId }, itemName(v.item)))),
            ),
          ),
        ] : [h(doc, 'div', { class: 'rb-note' }, t('reboot_ui.no_friendly_target'))],
        footer: [
          h(doc, 'button', { class: 'rb-btn', type: 'button', onclick: close }, t('reboot_ui.action_cancel')),
          targets.length ? h(doc, 'button', {
            class: 'rb-btn is-primary',
            type: 'button',
            onclick: () => {
              const res = transportResources(g, {
                fromCityId: city.id,
                toCityId,
                gold,
                rice,
                manpower,
                artifactId: artifactId !== '' ? Number(artifactId) : null,
              });
              if (!res.ok) {
                toast.show(formatCoreError(res), { isError: true });
                return;
              }
              toast.show(t('reboot_ui.dlg_transport_ok', { city: cityName(getCityById(g, toCityId)) }));
              close();
              onMutate?.();
            },
          }, t('reboot_ui.cmd_transport')) : null,
        ],
      }),
    });
  }

  function openClinicDialog(city) {
    modals.open({
      id: 'clinic',
      narrow: true,
      build: ({ close, rerender }) => {
        const g = gRef();
        const liveCity = getCityById(g, city.id) ?? city;
        const patients = getCityGarrisonOfficers(g, liveCity)
          .filter((o) => (o.hp ?? MAX_HP) < MAX_HP || (o.health && o.health !== 'healthy'))
          .sort((a, b) => (a.hp ?? MAX_HP) - (b.hp ?? MAX_HP) || a.id - b.id);

        return {
          title: t('reboot_ui.dlg_clinic_title', { city: cityName(liveCity) }),
          body: [
            h(doc, 'div', { class: 'rb-pill is-gold' }, t('reboot_ui.heal_clinic_btn', { cost: CLINIC_COST })),
            patients.length
              ? h(doc, 'div', { class: 'rb-garrison-list' },
                ...patients.map((o) => h(doc, 'div', { class: 'rb-officer-chip', 'data-clinic-officer': String(o.id) },
                  h(doc, 'span', {},
                    h(doc, 'strong', {}, officerName(o)),
                    ' · ',
                    h(doc, 'span', { class: `rb-pill ${healthToneClass(o.health ?? 'healthy')}` },
                      `${healthLabel(o.health ?? 'healthy')} (${o.hp ?? MAX_HP}/${MAX_HP})`),
                  ),
                  h(doc, 'button', {
                    class: 'rb-btn is-sm is-primary',
                    type: 'button',
                    'data-action': `treat-officer-${o.id}`,
                    onclick: () => {
                      const res = healOfficerAtCityClinic(g, { cityId: liveCity.id, officerId: o.id });
                      if (!res.ok) {
                        toast.show(formatCoreError(res), { isError: true });
                        return;
                      }
                      toast.show(t('reboot_ui.heal_ok', {
                        name: officerName(o),
                        hp: res.hp,
                        health: healthLabel(res.health),
                      }));
                      onMutate?.();
                      rerender();
                    },
                  }, t('reboot_ui.heal_clinic_btn', { cost: CLINIC_COST })),
                )),
              )
              : h(doc, 'div', { class: 'rb-note' }, t('reboot_ui.dlg_clinic_empty')),
          ],
          footer: [
            h(doc, 'button', { class: 'rb-btn', type: 'button', onclick: close }, t('reboot_ui.action_close')),
          ],
        };
      },
    });
  }

  function openSortieDialog(city) {
    const g = gRef();
    const playerFac = playerFactionIdOf(g);
    const eligibleTargets = (g.cities ?? []).filter((c) => {
      if (!c || c.id === city.id || c.faction === playerFac) return false;
      if (playerFac >= 0 && c.faction >= 0 && areAllied(g, playerFac, c.faction)) return false;
      const route = canMarchRoute(g, { fromCityId: city.id, toCityId: c.id, factionId: playerFac });
      return route.ok;
    });
    const armed = getCityGarrisonOfficers(g, city)
      .filter((o) => canDeploy(o) && (o.soldiers ?? 0) > 0)
      .sort((a, b) => (b.soldiers ?? 0) - (a.soldiers ?? 0) || effStat(g, b, 'lead') - effStat(g, a, 'lead'));

    let toCityId = eligibleTargets[0]?.id ?? null;
    const pickedIds = new Set(armed.slice(0, 3).map((o) => o.id));
    let carryRice = Math.min(city.rice ?? 0, 2000);
    let carryGold = Math.min(city.gold ?? 0, 200);

    modals.open({
      id: 'sortie',
      build: ({ close, rerender }) => {
        const canLaunch = toCityId != null && pickedIds.size > 0;
        const selectedArr = [...pickedIds];
        return {
          title: t('reboot_ui.dlg_sortie_title', { city: cityName(city) }),
          body: [
            h(doc, 'div', { class: 'rb-row-wrap' },
              h(doc, 'span', { class: 'rb-pill is-gold' }, t('reboot_ui.cost_book_1')),
              h(doc, 'div', { class: 'rb-note' }, t('reboot_ui.dlg_sortie_note')),
            ),
            eligibleTargets.length ? h(doc, 'div', {},
              h(doc, 'div', { class: 'rb-sec-label' }, t('reboot_ui.dlg_sortie_target')),
              h(doc, 'select', {
                class: 'rb-select',
                'data-sortie-target': 'true',
                onchange: (ev) => { toCityId = Number(ev.target.value); rerender(); },
              }, ...eligibleTargets.map((tc) => h(doc, 'option', {
                value: String(tc.id),
                selected: tc.id === toCityId,
              }, `${cityName(tc)} (${tc.faction >= 0 ? factionName(getFactionById(g, tc.faction)) : t('reboot_map2d.unowned')})`))),
            ) : h(doc, 'div', { class: 'rb-note' }, t('reboot_ui.no_sortie_target')),
            armed.length ? h(doc, 'div', { class: 'rb-card' },
              h(doc, 'div', { class: 'rb-card-head' }, t('reboot_ui.dlg_sortie_officers')),
              h(doc, 'div', { class: 'rb-garrison-list' },
                ...armed.map((o) => {
                  const checked = pickedIds.has(o.id);
                  return h(doc, 'button', {
                    class: `rb-officer-chip${checked ? ' is-active' : ''}`,
                    type: 'button',
                    'aria-pressed': String(checked),
                    onclick: () => {
                      if (checked) pickedIds.delete(o.id);
                      else if (pickedIds.size < 10) pickedIds.add(o.id);
                      rerender();
                    },
                  },
                  h(doc, 'span', {}, `${checked ? '[x] ' : '[ ] '}${officerName(o)}`),
                  h(doc, 'span', { class: 'rb-pill' }, `${formatNum(o.soldiers)} · ${statAbbr('lead')} ${effStat(g, o, 'lead')}`));
                }),
              ),
              h(doc, 'div', { class: 'rb-grid-2' },
                h(doc, 'label', { class: 'rb-kv-box' },
                  h(doc, 'span', {}, t('reboot_ui.dlg_sortie_rice')),
                  h(doc, 'input', {
                    class: 'rb-input',
                    type: 'number',
                    min: '0',
                    max: String(city.rice ?? 0),
                    step: '500',
                    value: String(carryRice),
                    onchange: (ev) => { carryRice = Math.max(0, Number(ev.target.value) || 0); },
                  }),
                ),
                h(doc, 'label', { class: 'rb-kv-box' },
                  h(doc, 'span', {}, t('reboot_ui.dlg_sortie_gold')),
                  h(doc, 'input', {
                    class: 'rb-input',
                    type: 'number',
                    min: '0',
                    max: String(city.gold ?? 0),
                    step: '100',
                    value: String(carryGold),
                    onchange: (ev) => { carryGold = Math.max(0, Number(ev.target.value) || 0); },
                  }),
                ),
              ),
            ) : h(doc, 'div', { class: 'rb-note' }, t('reboot_ui.no_deployable_armed')),
          ],
          footer: [
            h(doc, 'button', { class: 'rb-btn', type: 'button', onclick: close }, t('reboot_ui.action_cancel')),
            h(doc, 'button', {
              class: 'rb-btn',
              type: 'button',
              'data-action': 'confirm-sortie',
              disabled: !canLaunch,
              onclick: () => {
                const check = validateSortieDeployment(g, { cityId: city.id, officerIds: selectedArr });
                if (!check.ok) {
                  toast.show(formatCoreError(check), { isError: true });
                  return;
                }
                const res = runAutoBattle(g, {
                  fromCityId: city.id,
                  toCityId,
                  attackerIds: selectedArr,
                  commanderId: selectedArr[0],
                  goldCarried: carryGold,
                  riceCarried: carryRice,
                });
                if (!res.ok) {
                  toast.show(formatCoreError(res), { isError: true });
                  return;
                }
                const targetCity = getCityById(g, toCityId);
                const won = Boolean(res.captured || res.mode === 'direct_capture');
                toast.show(t(won ? 'reboot_ui.sortie_win' : 'reboot_ui.sortie_lose', {
                  target: cityName(targetCity),
                  days: res.daysElapsed ?? res.days ?? 1,
                }), { isError: !won });
                const outcome = evaluateCampaignOutcome(g);
                if (outcome?.ended) g.ended = outcome;
                close();
                if (won && targetCity) {
                  mapView?.selectCity?.(targetCity.id);
                }
                onMutate?.();
                if (outcome?.ended) onCampaignEnded?.(outcome);
              },
            }, t('reboot_war2d.btn_sortie_auto')),
            shell?.openView ? h(doc, 'button', {
              class: 'rb-btn is-crimson',
              type: 'button',
              'data-action': 'launch-war2d',
              disabled: !canLaunch,
              onclick: () => {
                const check = validateSortieDeployment(g, { cityId: city.id, officerIds: selectedArr });
                if (!check.ok) {
                  toast.show(formatCoreError(check), { isError: true });
                  return;
                }
                const res = launchSortie(g, {
                  fromCityId: city.id,
                  toCityId,
                  officerIds: selectedArr,
                  commanderId: selectedArr[0],
                  goldCarried: carryGold,
                  riceCarried: carryRice,
                });
                if (!res.ok) {
                  toast.show(formatCoreError(res), { isError: true });
                  return;
                }
                const targetCity = getCityById(g, toCityId);
                if (res.mode === 'direct_capture') {
                  toast.show(t('reboot_ui.sortie_win', { target: cityName(targetCity), days: 1 }));
                  const outcome = evaluateCampaignOutcome(g);
                  if (outcome?.ended) g.ended = outcome;
                  close();
                  if (targetCity) mapView?.selectCity?.(targetCity.id);
                  onMutate?.();
                  if (outcome?.ended) onCampaignEnded?.(outcome);
                  return;
                }
                close();
                shell.openView('war', {
                  field: res.field,
                  humanSide: 'att',
                  fromCityId: city.id,
                  toCityId,
                });
              },
            }, t('reboot_war2d.btn_sortie_manual')) : null,
          ],
        };
      },
    });
  }

  function render() {
    clearNode(drawer);
    const g = gRef();
    const city = selectedCityId != null ? getCityById(g, selectedCityId) : null;
    applyDrawerClasses(city);
    if (!city) return;

    const playerFac = playerFactionIdOf(g);
    const isPlayerCity = city.faction === playerFac;
    const fac = getFactionById(g, city.faction);
    const isPass = Boolean(city.isPass || city.tier === 'pass');
    const prov = getProvinceById(g, city.province);
    const gov = getCityGovernor(g, city);
    const govPol = gov ? effStat(g, gov, 'pol') : 0;
    const upkeep = estimateCityUpkeep(g, city);
    const garrison = getCityGarrisonOfficers(g, city)
      .slice()
      .sort((a, b) => (b.soldiers ?? 0) - (a.soldiers ?? 0) || effStat(g, b, 'lead') - effStat(g, a, 'lead'));
    const garCap = garrisonCapOf(g, city);
    const poolCap = maxConscriptableManpower(city);

    // Slim vertical rail when collapsed on left edge (desktop & landscape phone)
    const rail = h(doc, 'div', { class: 'rb-drawer-rail' },
      h(doc, 'button', {
        class: 'rb-btn is-sm',
        type: 'button',
        'data-action': 'expand-drawer',
        title: t('reboot_ui.action_expand'),
        onclick: () => {
          onBeforeExpandLeft?.();
          collapsed = false;
          render();
        },
      }, '>'),
      h(doc, 'span', { style: { writingMode: 'vertical-rl', fontSize: '12px', color: '#ffe9b8' } }, cityName(city)),
    );

    const head = h(doc, 'header', { class: 'rb-drawer-head' },
      h(doc, 'div', {},
        h(doc, 'h2', { class: 'rb-drawer-title' }, cityName(city)),
        h(doc, 'div', { class: 'rb-drawer-badges' },
          h(doc, 'span', { class: 'rb-pill' },
            h(doc, 'span', { class: 'rb-dot', style: { background: fac?.color ?? '#7a7468' } }),
            h(doc, 'span', {}, fac ? factionName(fac) : t('reboot_map2d.unowned')),
          ),
          h(doc, 'span', { class: `rb-pill${isPass ? ' is-warn' : city.tier === 'capital' ? ' is-gold' : ''}` },
            t(`reboot_map2d.tier_${city.tier}`)),
          prov ? h(doc, 'span', { class: 'rb-pill' }, provinceName(prov)) : null,
          city.terrain ? h(doc, 'span', { class: 'rb-pill' }, t(`reboot_map2d.terrain_${city.terrain}`)) : null,
        ),
      ),
      h(doc, 'div', { class: 'rb-row-wrap' },
        h(doc, 'button', {
          class: 'rb-btn is-sm',
          type: 'button',
          'data-action': 'collapse-drawer',
          onclick: () => { collapsed = true; render(); },
        }, '<'),
        h(doc, 'button', {
          class: 'rb-btn is-sm',
          type: 'button',
          'data-action': 'close-drawer',
          onclick: () => mapView?.selectCity?.(null),
        }, t('reboot_ui.action_close')),
      ),
    );

    const sheetTabs = h(doc, 'div', { class: 'rb-sheet-tabs' },
      h(doc, 'button', {
        class: `rb-tab${sheetTab === 'overview' ? ' is-active' : ''}`,
        type: 'button',
        'data-sheet-tab-btn': 'overview',
        onclick: () => { sheetTab = 'overview'; render(); },
      }, t('reboot_ui.city_tab_overview')),
      h(doc, 'button', {
        class: `rb-tab${sheetTab === 'garrison' ? ' is-active' : ''}`,
        type: 'button',
        'data-sheet-tab-btn': 'garrison',
        onclick: () => { sheetTab = 'garrison'; render(); },
      }, t('reboot_ui.city_tab_garrison', { n: garrison.length })),
    );

    const dimBars = h(doc, 'div', { class: 'rb-dim-list' },
      ...DIM_KEYS.map((k) => {
        const val = Math.round(Number(city[k] ?? 0));
        const pct = clamp((val / CITY_STAT_MAX) * 100, 0, 100);
        const warnFlood = k === 'flood' && val < 350;
        const warnOrder = k === 'order' && !isPass && val < 450;
        return h(doc, 'div', { class: 'rb-dim-row' },
          h(doc, 'span', { class: 'rb-dim-label' }, t(`reboot_map2d.stat_${k}`)),
          h(doc, 'div', { class: 'rb-dim-track' },
            h(doc, 'div', {
              class: `rb-dim-fill${warnOrder ? ' is-bad' : warnFlood ? ' is-warn' : ''}`,
              style: { width: `${pct.toFixed(1)}%` },
            }),
          ),
          h(doc, 'span', { class: 'rb-dim-val' }, String(val)),
        );
      }),
    );

    const facilities = [];
    if (city.facilities?.clinic) facilities.push(t('reboot_map2d.facility_clinic'));
    if (city.facilities?.weaponShop) facilities.push(t('reboot_map2d.facility_weapon_shop'));
    if (city.facilities?.market) facilities.push(t('reboot_map2d.facility_market'));

    const cmdGroups = isPhoneMode() ? null : renderCityCommandGroups(city);

    const roadChips = (city.roads ?? []).map((nid) => {
      const nb = getCityById(g, nid);
      if (!nb) return null;
      const nFac = getFactionById(g, nb.faction);
      const blocked = isPassBlocking(nb, playerFac);
      const tag = blocked
        ? t('reboot_ui.road_pass_blocked')
        : nb.faction === playerFac
          ? t('reboot_ui.road_friendly')
          : nb.faction === NONE
            ? t('reboot_ui.road_unowned')
            : t('reboot_ui.road_enemy');
      return h(doc, 'button', {
        class: `rb-road-chip${blocked ? ' is-blocked' : ''}`,
        type: 'button',
        'data-adjacent-city': String(nb.id),
        'data-adjacent-key': nb.key,
        onclick: () => {
          mapView?.selectCity?.(nb.id);
          mapView?.panToCity?.(nb.id);
        },
      },
      h(doc, 'span', { class: 'rb-dot', style: { background: nFac?.color ?? '#7a7468' } }),
      h(doc, 'span', {}, cityName(nb)),
      h(doc, 'span', { style: { color: 'var(--dim)', fontSize: '10px' } }, tag));
    }).filter(Boolean);

    const garrisonChips = garrison.map((o) => {
      const cap = troopCap(g, o);
      const hl = o.health ?? 'healthy';
      return h(doc, 'button', {
        class: 'rb-officer-chip has-avatar',
        type: 'button',
        'data-drawer-officer': String(o.id),
        'data-officer-key': o.key,
        onclick: () => onOpenOfficer?.(o.id, 'stats'),
      },
      officerAvatar(doc, g, o, { size: 'sm' }),
      h(doc, 'span', { class: 'rb-off-main' },
        h(doc, 'strong', { class: 'rb-off-name' }, officerName(o)),
        h(doc, 'span', { class: 'rb-off-sub' }, `${officeName(o.officeRank ?? 0)}`),
      ),
      h(doc, 'span', { class: 'rb-off-side' },
        h(doc, 'span', { class: 'rb-off-troops' }, `${formatNum(o.soldiers ?? 0)}/${formatNum(cap)}`),
        h(doc, 'span', { class: `rb-pill ${healthToneClass(hl)}` }, healthLabel(hl)),
      ));
    });

    const bodyEl = h(doc, 'div', { class: 'rb-drawer-body', 'data-sheet-tab': sheetTab },
      h(doc, 'div', { class: 'rb-overview-sec rb-gov-card' },
        h(doc, 'div', { class: 'rb-row-wrap' },
          h(doc, 'span', {}, gov ? t('reboot_ui.city_governor', { name: officerName(gov) }) : t('reboot_ui.city_gov_none')),
          isPass
            ? h(doc, 'span', { class: 'rb-pill is-warn' }, t('reboot_ui.city_pass_dp_lock'))
            : (govPol >= GOVERNOR_BONUS_POL_THRESHOLD ? h(doc, 'span', { class: 'rb-pill is-gold' }, t('reboot_ui.city_gov_pol_bonus')) : null),
        ),
        (isPlayerCity && garrison.length > 1)
          ? h(doc, 'button', { class: 'rb-btn is-sm', type: 'button', 'data-action': 'change-gov', onclick: () => openGovernorDialog(city) }, t('reboot_ui.city_gov_change'))
          : null,
      ),
      h(doc, 'div', { class: 'rb-overview-sec rb-row-wrap' },
        isPlayerCity ? h(doc, 'span', {
          class: 'rb-pill is-dp',
          'data-city-dp': `${city.domesticPoints ?? 0}/${city.domesticPointsMax ?? 0}`,
          title: t('reboot_ui.city_dp_tip'),
        }, t('reboot_ui.city_dp', { cur: city.domesticPoints ?? 0, max: city.domesticPointsMax ?? 0 })) : null,
        isPlayerCity ? h(doc, 'span', { class: 'rb-pill' }, t('reboot_ui.city_upkeep', {
          gold: formatNum(upkeep.goldCost),
          rice: formatNum(upkeep.riceCost),
        })) : null,
        (city.flood ?? 0) < 350 ? h(doc, 'span', { class: 'rb-pill is-warn' }, t('reboot_ui.city_risk_flood')) : null,
        (!isPass && (city.order ?? 0) < 450) ? h(doc, 'span', { class: 'rb-pill is-bad' }, t('reboot_ui.city_risk_rebel')) : null,
      ),
      h(doc, 'div', { class: 'rb-overview-sec rb-econ-grid' },
        h(doc, 'div', { class: 'rb-kv-box' }, h(doc, 'span', {}, t('reboot_map2d.stat_gold')), h(doc, 'strong', {}, formatNum(city.gold ?? 0))),
        h(doc, 'div', { class: 'rb-kv-box' }, h(doc, 'span', {}, t('reboot_map2d.stat_rice')), h(doc, 'strong', {}, formatNum(city.rice ?? 0))),
        h(doc, 'div', { class: 'rb-kv-box' }, h(doc, 'span', {}, t('reboot_map2d.stat_pop')), h(doc, 'strong', {}, formatNum(city.pop ?? 0))),
        h(doc, 'div', { class: 'rb-kv-box' }, h(doc, 'span', {}, t('reboot_map2d.stat_manpower')), h(doc, 'strong', { 'data-city-manpower': String(city.manpower ?? 0) }, `${formatNum(city.manpower ?? 0)} / ${formatNum(poolCap)}`)),
        h(doc, 'div', { class: 'rb-kv-box' }, h(doc, 'span', {}, t('reboot_ui.city_army_active', { n: '' }).trim()), h(doc, 'strong', {}, formatNum(upkeep.activeSoldiers))),
        h(doc, 'div', { class: 'rb-kv-box' }, h(doc, 'span', {}, t('reboot_ui.garrison_label')), h(doc, 'strong', {}, `${garrison.length}/${garCap}`)),
      ),
      h(doc, 'div', { class: 'rb-overview-sec' }, dimBars),
      h(doc, 'div', { class: 'rb-overview-sec rb-row-wrap' },
        ...(facilities.length
          ? facilities.map((f) => h(doc, 'span', { class: 'rb-pill' }, f))
          : [h(doc, 'span', { class: 'rb-pill' }, t('reboot_map2d.drawer_no_facilities'))]),
      ),
      cmdGroups,
      h(doc, 'div', { class: 'rb-garrison-sec' },
        h(doc, 'div', { class: 'rb-sec-label' }, t('reboot_ui.city_tab_garrison', { n: garrison.length })),
        h(doc, 'div', { class: 'rb-garrison-list' }, ...garrisonChips),
      ),
      h(doc, 'div', { class: 'rb-overview-sec' },
        h(doc, 'div', { class: 'rb-sec-label' }, t('reboot_map2d.drawer_adjacent')),
        h(doc, 'div', { class: 'rb-road-list' }, ...roadChips),
      ),
    );

    drawer.appendChild(rail);
    drawer.appendChild(h(doc, 'div', { class: 'rb-drawer-main' }, head, sheetTabs, bodyEl));
  }

  function renderCityCommandGroups(city) {
    if (!city) {
      return h(doc, 'div', { class: 'rb-note' }, t('reboot_ui.no_city_selected'));
    }
    const g = gRef();
    const playerFac = playerFactionIdOf(g);
    const isPlayerCity = city.faction === playerFac;
    const garrison = getCityGarrisonOfficers(g, city);
    if (!isPlayerCity) {
      return h(doc, 'div', { class: 'rb-overview-sec rb-note' }, t('reboot_ui.city_foreign_note'));
    }
    return h(doc, 'div', { class: 'rb-overview-sec rb-cmd-group' },
      h(doc, 'div', { class: 'rb-sec-label' }, t('reboot_ui.group_domestic')),
      h(doc, 'div', { class: 'rb-cmd-grid' },
        h(doc, 'button', { class: 'rb-btn is-sm is-primary', type: 'button', 'data-cmd': 'develop', disabled: (city.domesticPoints ?? 0) < 1 || !garrison.length, onclick: () => openDevelopDialog(city) }, t('reboot_ui.cmd_develop')),
        h(doc, 'button', { class: 'rb-btn is-sm is-primary', type: 'button', 'data-cmd': 'conscript', disabled: (city.domesticPoints ?? 0) < 1 || !garrison.length, onclick: () => openConscriptDialog(city) }, t('reboot_ui.cmd_conscript')),
        h(doc, 'button', { class: 'rb-btn is-sm', type: 'button', 'data-cmd': 'search', disabled: (city.domesticPoints ?? 0) < 1 || !garrison.length, onclick: () => openSearchDialog(city) }, t('reboot_ui.cmd_search')),
        h(doc, 'button', { class: 'rb-btn is-sm', type: 'button', 'data-cmd': 'recruit', disabled: (city.domesticPoints ?? 0) < 1 || !garrison.length, onclick: () => onOpenRecruit?.(city.id) }, t('reboot_ui.cmd_recruit')),
      ),
      h(doc, 'div', { class: 'rb-sec-label', style: { marginTop: '4px' } }, t('reboot_ui.group_strategic')),
      h(doc, 'div', { class: 'rb-cmd-grid' },
        h(doc, 'button', { class: 'rb-btn is-sm is-crimson', type: 'button', 'data-cmd': 'sortie', disabled: (getFactionById(g, playerFac)?.strategicBooks ?? 0) < 1, onclick: () => openSortieDialog(city) }, t('reboot_ui.cmd_sortie')),
        h(doc, 'button', { class: 'rb-btn is-sm', type: 'button', 'data-cmd': 'redeploy', disabled: (getFactionById(g, playerFac)?.strategicBooks ?? 0) < 1 || !garrison.length, onclick: () => openRedeployDialog(city) }, t('reboot_ui.cmd_redeploy')),
        h(doc, 'button', { class: 'rb-btn is-sm', type: 'button', 'data-cmd': 'transport', disabled: (getFactionById(g, playerFac)?.strategicBooks ?? 0) < 1, onclick: () => openTransportDialog(city) }, t('reboot_ui.cmd_transport')),
      ),
      h(doc, 'div', { class: 'rb-sec-label', style: { marginTop: '4px' } }, t('reboot_ui.group_free')),
      h(doc, 'div', { class: 'rb-cmd-grid' },
        h(doc, 'button', { class: 'rb-btn is-sm', type: 'button', 'data-cmd': 'delegation', onclick: () => onOpenDelegation?.(city.id) }, t('reboot_ui.cmd_delegation')),
        h(doc, 'button', { class: 'rb-btn is-sm', type: 'button', 'data-cmd': 'vault', onclick: () => onOpenVault?.(city.id) }, t('reboot_ui.cmd_vault')),
        h(doc, 'button', { class: 'rb-btn is-sm', type: 'button', 'data-cmd': 'city-roster', onclick: () => onOpenRoster?.(city.id) }, t('reboot_ui.cmd_city_roster')),
        city.facilities?.market ? h(doc, 'button', { class: 'rb-btn is-sm', type: 'button', 'data-cmd': 'market', onclick: () => openMarketDialog(city) }, t('reboot_ui.cmd_market')) : null,
        city.facilities?.clinic ? h(doc, 'button', { class: 'rb-btn is-sm', type: 'button', 'data-cmd': 'clinic', onclick: () => openClinicDialog(city) }, t('reboot_ui.heal_clinic_btn', { cost: CLINIC_COST })) : null,
        city.facilities?.weaponShop && garrison[0] ? h(doc, 'button', { class: 'rb-btn is-sm', type: 'button', 'data-cmd': 'shop', onclick: () => onOpenOfficer?.(garrison[0].id, 'equipment') }, t('reboot_ui.cmd_shop')) : null,
      ),
    );
  }

  function buildCommandGroups() {
    const g = gRef();
    const city = selectedCityId != null ? getCityById(g, selectedCityId) : null;
    return renderCityCommandGroups(city);
  }

  function selectCity(cityId) {
    selectedCityId = cityId;
    if (cityId != null) collapsed = false;
    render();
  }

  function setCollapsed(nextCollapsed) {
    collapsed = Boolean(nextCollapsed);
    render();
  }

  function destroy() {
    if (drawer.parentNode) drawer.parentNode.removeChild(drawer);
  }

  return {
    selectCity,
    setCollapsed,
    getLeftInset,
    buildCommandGroups,
    render,
    destroy,
    get selectedCityId() { return selectedCityId; },
    get collapsed() { return collapsed; },
  };
}

// Top-level Pure-2D Strategy UI Coordinator (DESIGN.md) & Workspace Assembler.
// Coordinates Top Bar, Floating Map Controls, Left City Drawer / Bottom Sheet, Modals, and End Month.
import { t, locale, setLocale } from '../../core/i18n.js';
import { setLang } from '../../lang.js';
import { SLOTS, saveSlot, loadSlot, saveQuick, loadQuick, saveAuto } from '../../core/reboot/save.js';
import { rebindCampaignHooks, advanceMonth, evaluateCampaignOutcome } from '../../core/reboot/campaign.js';
import { countFormalCities } from '../../core/reboot/office.js';
import { runFactionDelegation } from '../../core/reboot/delegation.js';
import { runAllAiTurns } from '../../core/reboot/ai.js';
import { checkEmptyPassRevert } from '../../core/reboot/warcore.js';
import { createStrategy2d, SEASONS } from '../strategy2d.js';
import {
  h,
  clearNode,
  ensureRebootCss,
  formatNum,
  playerFactionIdOf,
  getPlayerFaction,
  getFactionById,
  getCityById,
  factionName,
  createToastHost,
  createModalManager,
  registerOfficerPortraits,
} from './dom.js';
import { openOfficerDetailModal } from './officer_modal.js';
import { openRosterModal } from './roster_modal.js';
import { openCourtModal } from './court_modal.js';
import { openDelegationModal } from './delegation_modal.js';
import { openVaultModal } from './vault_modal.js';
import { openDiplomacyModal } from './diplomacy_modal.js';
import { openReportModal } from './report_modal.js';
import { createCityDrawer } from './city_drawer.js';

export function createStrategyUi({
  rootEl,
  mapView,
  campaign,
  shell = null,
  doc = globalThis.document,
  win = globalThis.window ?? globalThis,
  storage = null,
  switchRuleset = null,
  focusCityId = null,
}) {
  let g = campaign;
  ensureRebootCss(doc);

  const wsRoot = h(doc, 'div', {
    class: 'rb-ws',
    'data-reboot-screen': 'strategy',
    'data-strategy-ui': 'true',
  });
  clearNode(rootEl);
  rootEl.appendChild(wsRoot);

  const topbar = h(doc, 'header', { class: 'rb-surface rb-topbar', 'data-topbar': 'true' });
  const rightDrawer = h(doc, 'aside', {
    class: 'rb-surface rb-action-drawer is-collapsed',
    'data-action-drawer': 'true',
    hidden: true,
  });
  const mapControls = h(doc, 'div', { class: 'rb-map-controls', 'data-map-controls': 'true' });
  wsRoot.appendChild(topbar);
  wsRoot.appendChild(rightDrawer);
  wsRoot.appendChild(mapControls);

  const toast = createToastHost(doc, wsRoot);
  const modals = createModalManager(doc, wsRoot, win);

  let mobileControlsOpen = false;
  let rightDrawerOpen = false;
  let legendOpen = false;
  const bootedHant = Boolean(doc?.documentElement?.lang?.startsWith('zh-Hant'));
  const gRef = () => g;

  const openOfficer = (officerId, initialTab = 'stats') => openOfficerDetailModal({
    doc,
    g,
    gRef,
    officerId,
    initialTab,
    modals,
    toast,
    onMutate: refreshAll,
    onOpenOfficer: (nextId, nextTab) => openOfficer(nextId, nextTab),
  });

  const openRoster = (cityId = null) => openRosterModal({
    doc,
    g,
    gRef,
    selectedCityId: cityId ?? drawer.selectedCityId,
    initialScope: cityId != null ? 'city' : 'player',
    modals,
    onSelectOfficer: (id) => openOfficer(id, 'stats'),
  });

  const openCourt = () => openCourtModal({
    doc,
    g,
    gRef,
    modals,
    toast,
    onMutate: refreshAll,
    onOpenOfficer: (id) => openOfficer(id, 'stats'),
  });

  const openDelegation = (cityId) => openDelegationModal({
    doc,
    g,
    gRef,
    cityId: cityId ?? drawer.selectedCityId,
    modals,
    toast,
    onMutate: refreshAll,
  });

  const openVault = (cityId) => openVaultModal({
    doc,
    g,
    gRef,
    cityId: cityId ?? drawer.selectedCityId,
    modals,
    toast,
    onMutate: refreshAll,
  });

  const openDiplomacy = (initialTab = 'ally', cityId = null) => openDiplomacyModal({
    doc,
    g,
    gRef,
    selectedCityId: cityId ?? drawer.selectedCityId,
    initialTab,
    modals,
    toast,
    onMutate: () => {
      mapView?.syncCampaign?.(g);
      refreshAll();
    },
  });

  const openReport = () => openReportModal({
    doc,
    g,
    gRef,
    modals,
    onReturnTitle: shell?.openTitle ? () => shell.openTitle() : null,
  });

  function switchLanguage(nextLoc) {
    setLocale(nextLoc);
    if (nextLoc === 'en' || nextLoc === 'zh-Hans') {
      try { setLang(nextLoc === 'en' ? 'en' : 'hans'); } catch {}
    }
    if (bootedHant && win?.location?.reload) {
      try { win.location.reload(); return; } catch {}
    }
    if (doc?.documentElement) doc.documentElement.lang = nextLoc;
    const nextTitle = t('page.title');
    if (doc && nextTitle && nextTitle !== 'page.title') doc.title = nextTitle;
    shell?.refreshChrome?.();
    onLocaleChange(nextLoc);
  }

  function applyLoadedCampaign(rec) {
    modals.closeAll();
    rebindCampaignHooks(rec);
    if (!Number.isInteger(rec.player) && Number.isInteger(rec.playerFactionId)) rec.player = rec.playerFactionId;
    if (!Number.isInteger(rec.playerFactionId) && Number.isInteger(rec.player)) rec.playerFactionId = rec.player;
    g = rec;
    shell?.setCampaign?.(rec);
    const pFac = getPlayerFaction(g);
    const nextCity = getCityById(g, pFac?.capital) ?? (g.cities ?? []).find((c) => c && c.faction === playerFactionIdOf(g));
    drawer.selectCity(nextCity?.id ?? null);
    if (nextCity) mapView?.selectCity?.(nextCity.id);
    mapView?.syncCampaign?.(g);
    refreshAll();
  }

  function openSystemModal() {
    modals.open({
      id: 'system-save',
      narrow: true,
      build: ({ rerender, close }) => {
        const curLoc = locale();
        const slots = [];
        for (let slot = 1; slot <= SLOTS; slot++) {
          const rec = storage ? loadSlot(slot, storage) : null;
          const label = rec
            ? `${t('reboot_ui.date_ym', { year: rec.year, month: (rec.month ?? 0) + 1 })} · ${factionName(rec.playerFactionKey ?? getFactionById(g, rec.player ?? rec.playerFactionId))}`
            : t('reboot_ui.save_empty');
          slots.push(h(doc, 'div', { class: 'rb-form-row', style: { padding: '4px 0', borderBottom: '1px solid rgb(var(--rule-rgb, 90 68 40) / 0.4)' } },
            h(doc, 'span', {},
              h(doc, 'strong', {}, t('reboot_ui.save_slot', { slot })),
              ' · ',
              h(doc, 'span', { style: { color: 'var(--dim)' } }, label),
            ),
            h(doc, 'div', { class: 'rb-row-wrap' },
              h(doc, 'button', {
                class: 'rb-btn is-sm is-primary',
                type: 'button',
                'data-save-slot': String(slot),
                disabled: !storage,
                onclick: () => {
                  g.player = playerFactionIdOf(g);
                  g.playerFactionKey = getPlayerFaction(g)?.key ?? g.playerFactionKey;
                  if (saveSlot(g, slot, storage)) {
                    toast.show(t('reboot_ui.save_saved_toast', { slot }));
                    rerender();
                  }
                },
              }, t('reboot_ui.save_btn_save')),
              h(doc, 'button', {
                class: 'rb-btn is-sm',
                type: 'button',
                'data-load-slot': String(slot),
                disabled: !rec,
                onclick: () => {
                  const loaded = loadSlot(slot, storage);
                  if (!loaded) return;
                  close();
                  applyLoadedCampaign(loaded);
                  toast.show(t('reboot_ui.save_loaded_toast', { slot }));
                },
              }, t('reboot_ui.save_btn_load')),
            ),
          ));
        }

        const quickRec = storage ? loadQuick(storage) : null;

        return {
          title: t('reboot_ui.save_title'),
          body: [
            h(doc, 'div', { class: 'rb-card' },
              h(doc, 'div', { class: 'rb-card-head' }, t('reboot_ui.menu_quick_nav')),
              h(doc, 'div', { class: 'rb-row-wrap' },
                h(doc, 'button', { class: 'rb-btn is-sm', type: 'button', onclick: () => { close(); openCourt(); } }, t('reboot_ui.btn_court')),
                h(doc, 'button', { class: 'rb-btn is-sm', type: 'button', onclick: () => { close(); openRoster(null); } }, t('reboot_ui.btn_roster')),
                h(doc, 'button', { class: 'rb-btn is-sm', type: 'button', onclick: () => { close(); openDiplomacy('ally'); } }, t('reboot_ui.btn_diplomacy')),
                h(doc, 'button', { class: 'rb-btn is-sm', type: 'button', onclick: () => { close(); openReport(); } }, t('reboot_ui.btn_report')),
                h(doc, 'button', {
                  class: 'rb-btn is-sm',
                  type: 'button',
                  onclick: () => { close(); mobileControlsOpen = !mobileControlsOpen; renderMapControls(); },
                }, t('reboot_ui.btn_map_controls')),
              ),
            ),
            h(doc, 'div', { class: 'rb-card' },
              h(doc, 'div', { class: 'rb-form-row' },
                h(doc, 'strong', {}, t('reboot_ui.btn_lang')),
                h(doc, 'div', { class: 'rb-row-wrap' },
                  ['zh-Hans', 'en', 'ja'].map((locCode) => h(doc, 'button', {
                    class: `rb-btn is-sm${curLoc === locCode ? ' is-active' : ''}`,
                    type: 'button',
                    'data-set-locale': locCode,
                    onclick: () => switchLanguage(locCode),
                  }, t(locCode === 'en' ? 'reboot_ui.lang_switch_en' : locCode === 'ja' ? 'reboot_ui.lang_switch_ja' : 'reboot_ui.lang_switch_zh'))),
                ),
              ),
              h(doc, 'div', { class: 'rb-row-wrap' },
                h(doc, 'button', {
                  class: 'rb-btn is-sm',
                  type: 'button',
                  disabled: !storage,
                  onclick: () => {
                    g.player = playerFactionIdOf(g);
                    g.playerFactionKey = getPlayerFaction(g)?.key ?? g.playerFactionKey;
                    if (saveQuick(g, storage)) toast.show(t('reboot_ui.save_quick_toast'));
                    rerender();
                  },
                }, t('reboot_ui.save_btn_quick')),
                quickRec ? h(doc, 'button', {
                  class: 'rb-btn is-sm',
                  type: 'button',
                  onclick: () => {
                    const q = loadQuick(storage);
                    if (!q) return;
                    close();
                    applyLoadedCampaign(q);
                  },
                }, t('reboot_ui.save_btn_load')) : null,
                switchRuleset ? h(doc, 'button', {
                  class: 'rb-btn is-sm',
                  type: 'button',
                  'data-action': 'switch-classic',
                  onclick: () => switchRuleset('classic'),
                }, t('reboot_ui.switch_classic')) : null,
                shell?.openTitle ? h(doc, 'button', {
                  class: 'rb-btn is-sm is-crimson',
                  type: 'button',
                  'data-action': 'back-title',
                  onclick: () => { close(); shell.openTitle(); },
                }, t('reboot_ui.btn_title')) : null,
              ),
            ),
            h(doc, 'div', { class: 'rb-card' }, ...slots),
          ],
        };
      },
    });
  }

  function runEndMonth() {
    const playerId = playerFactionIdOf(g);
    const diff = g.options?.difficulty ?? g.difficulty ?? 2;

    if (!g.ended?.ended) {
      const delegRes = runFactionDelegation(g, playerId);
      g.lastDelegationReport = delegRes;
      runAllAiTurns(g, { skipPlayer: true, difficulty: diff, autoResolveAgainstPlayer: true });
      const report = advanceMonth(g);
      if (report && typeof report === 'object') report.delegation = delegRes;
      for (const c of g.cities ?? []) {
        if (c && (c.isPass || c.tier === 'pass')) checkEmptyPassRevert(g, c.id);
      }
      const outcome = evaluateCampaignOutcome(g);
      if (outcome?.ended) {
        g.ended = outcome;
        if (report && typeof report === 'object') report.outcome = outcome;
      }
      g.player = playerId;
      if (storage) saveAuto(g, storage);
    }

    mapView?.syncCampaign?.(g);
    refreshAll();
    openReport();
  }

  let drawer = null;

  function syncMapInsets() {
    if (!drawer) return;
    const winW = win?.innerWidth ?? 1280;
    const isPhone = Boolean(doc?.body?.classList?.contains?.('phone'));
    const left = drawer.getLeftInset();
    const right = isPhone
      ? (rightDrawerOpen ? (winW <= 700 ? 176 : 194) : 62)
      : 0;
    mapView?.setUiInsets?.({
      top: isPhone ? 52 : 56,
      left,
      right,
      bottom: 0,
    });
  }

  drawer = createCityDrawer({
    doc,
    gRef: () => g,
    mountRoot: wsRoot,
    mapView,
    shell,
    modals,
    toast,
    onMutate: () => {
      mapView?.syncCampaign?.(g);
      refreshAll();
    },
    onOpenOfficer: (id, tab) => openOfficer(id, tab),
    onOpenRoster: (cityId) => openRoster(cityId),
    onOpenDelegation: (cityId) => openDelegation(cityId),
    onOpenVault: (cityId) => openVault(cityId),
    onOpenRecruit: (cityId) => openDiplomacy('recruit', cityId),
    onCampaignEnded: () => openReport(),
    onBeforeExpandLeft: () => {
      const winW = win?.innerWidth ?? 1280;
      if (doc?.body?.classList?.contains?.('phone') && winW <= 680 && rightDrawerOpen) {
        rightDrawerOpen = false;
        renderRightDrawer();
      }
    },
    onInsetChange: () => syncMapInsets(),
  });

  function renderTopbar() {
    clearNode(topbar);
    const playerId = playerFactionIdOf(g);
    const pFac = getPlayerFaction(g);
    const ownedCities = (g?.cities ?? []).filter((c) => c && c.faction === playerId);
    const formalCount = countFormalCities(g, playerId);
    const passCount = ownedCities.filter((c) => c.isPass || c.tier === 'pass').length;
    const totalGold = ownedCities.reduce((s, c) => s + Number(c.gold ?? 0), 0);
    const totalRice = ownedCities.reduce((s, c) => s + Number(c.rice ?? 0), 0);
    const servingOfficers = (g?.officers ?? []).filter((o) => o && o.faction === playerId && o.status === 'serving' && (o.hp ?? 100) > 0);
    const totalSoldiers = servingOfficers.reduce((s, o) => s + Number(o.soldiers ?? 0), 0);

    const mapState = mapView?.getState?.();
    const seasonKey = mapState?.season ?? SEASONS[Math.floor((((g?.month ?? 0) % 12) + 12) % 12 / 3)] ?? 'spring';

    topbar.appendChild(h(doc, 'div', { class: 'rb-topbar-left' },
      h(doc, 'span', { class: 'rb-date-chip', 'data-date-readout': 'true' },
        t('reboot_ui.date_ym', { year: g?.year ?? 189, month: (g?.month ?? 0) + 1 }),
      ),
      h(doc, 'span', {
        class: `rb-season-chip s${Math.max(0, SEASONS.indexOf(seasonKey))} rb-desktop-only`,
        'data-season-chip': seasonKey,
      }, t(`reboot_map2d.season_${seasonKey}`)),
      pFac ? h(doc, 'span', { class: 'rb-faction-badge' },
        h(doc, 'span', { class: 'rb-dot', style: { background: pFac.color } }),
        h(doc, 'span', {}, factionName(pFac)),
        h(doc, 'span', { class: 'rb-pill rb-desktop-only' }, t('reboot_ui.city_pass_counts', { formal: formalCount, passes: passCount })),
      ) : null,
      h(doc, 'span', {
        class: 'rb-pill is-gold rb-books-pill',
        'data-books-pill': `${pFac?.strategicBooks ?? 0}/${pFac?.strategicBooksMax ?? 0}`,
        title: t('reboot_ui.books_title'),
      },
      h(doc, 'span', { class: 'rb-books', 'aria-hidden': 'true' },
        ...Array.from({ length: Math.min(12, Math.max(0, pFac?.strategicBooksMax ?? 0)) }, (_, i) =>
          h(doc, 'i', { class: i < (pFac?.strategicBooks ?? 0) ? 'is-lit' : '' }))),
      h(doc, 'span', {}, t('reboot_ui.books_label', { cur: pFac?.strategicBooks ?? 0, max: pFac?.strategicBooksMax ?? 0 }))),
    ));

    topbar.appendChild(h(doc, 'div', { class: 'rb-topbar-totals' },
      h(doc, 'span', { class: 'rb-stat-chip' }, t('reboot_ui.total_soldiers', { n: formatNum(totalSoldiers) })),
      h(doc, 'span', { class: 'rb-stat-chip' }, t('reboot_ui.total_gold', { n: formatNum(totalGold) })),
      h(doc, 'span', { class: 'rb-stat-chip' }, t('reboot_ui.total_rice', { n: formatNum(totalRice) })),
      h(doc, 'span', { class: 'rb-stat-chip' }, t('reboot_ui.total_officers', { n: servingOfficers.length })),
    ));

    topbar.appendChild(h(doc, 'div', { class: 'rb-topbar-right' },
      h(doc, 'button', { class: 'rb-btn is-sm', type: 'button', 'data-nav-modal': 'court', onclick: openCourt }, t('reboot_ui.btn_court')),
      h(doc, 'button', { class: 'rb-btn is-sm', type: 'button', 'data-nav-modal': 'roster', onclick: () => openRoster(null) }, t('reboot_ui.btn_roster')),
      h(doc, 'button', { class: 'rb-btn is-sm', type: 'button', 'data-nav-modal': 'diplomacy', onclick: () => openDiplomacy('ally') }, t('reboot_ui.btn_diplomacy')),
      h(doc, 'button', { class: 'rb-btn is-sm rb-desktop-only', type: 'button', 'data-nav-modal': 'report', onclick: openReport }, t('reboot_ui.btn_report')),
      h(doc, 'button', { class: 'rb-btn is-sm', type: 'button', 'data-nav-modal': 'system', onclick: openSystemModal }, t('reboot_ui.btn_system')),
      h(doc, 'button', { class: 'rb-btn is-sm is-crimson', type: 'button', 'data-action': 'end-month', onclick: runEndMonth }, t('reboot_ui.btn_end_month')),
    ));
  }

  function renderRightDrawer() {
    clearNode(rightDrawer);
    const isPhone = Boolean(doc?.body?.classList?.contains?.('phone'));
    if (!isPhone) {
      rightDrawer.hidden = true;
      rightDrawer.setAttribute('hidden', '');
      return;
    }

    rightDrawer.hidden = false;
    rightDrawer.removeAttribute('hidden');
    rightDrawer.className = `rb-surface rb-action-drawer${rightDrawerOpen ? '' : ' is-collapsed'}`;

    const city = drawer.selectedCityId != null ? getCityById(g, drawer.selectedCityId) : null;

    const rail = h(doc, 'div', { class: 'rb-action-rail' },
      h(doc, 'button', {
        class: 'rb-btn is-sm is-primary',
        type: 'button',
        'data-action': 'expand-right-drawer',
        onclick: () => {
          const winW = win?.innerWidth ?? 1280;
          rightDrawerOpen = true;
          if (winW <= 680 && !drawer.collapsed) drawer.setCollapsed(true);
          renderRightDrawer();
          syncMapInsets();
        },
      }, t('reboot_ui.drawer_commands')),
      h(doc, 'button', {
        class: `rb-btn is-sm${mobileControlsOpen ? ' is-active' : ''}`,
        type: 'button',
        'data-action': 'toggle-map-controls',
        onclick: () => {
          mobileControlsOpen = !mobileControlsOpen;
          renderRightDrawer();
          renderMapControls();
        },
      }, t('reboot_ui.btn_map_controls')),
      h(doc, 'button', {
        class: 'rb-btn is-sm',
        type: 'button',
        'data-nav-modal': 'report-rail',
        onclick: openReport,
      }, t('reboot_ui.btn_report')),
    );

    const head = h(doc, 'header', { class: 'rb-drawer-head' },
      h(doc, 'div', {},
        h(doc, 'h2', { class: 'rb-drawer-title', style: { fontSize: '15px' } }, t('reboot_ui.drawer_commands')),
        city ? h(doc, 'div', { class: 'rb-note' }, factionName(getFactionById(g, city.faction)) || t('reboot_map2d.unowned')) : null,
      ),
      h(doc, 'button', {
        class: 'rb-btn is-sm',
        type: 'button',
        'data-action': 'collapse-right-drawer',
        onclick: () => {
          rightDrawerOpen = false;
          renderRightDrawer();
          syncMapInsets();
        },
      }, '>'),
    );

    const body = h(doc, 'div', { class: 'rb-action-body' },
      drawer.buildCommandGroups(),
      h(doc, 'div', { class: 'rb-row-wrap', style: { marginTop: '4px' } },
        h(doc, 'button', {
          class: `rb-btn is-sm${mobileControlsOpen ? ' is-active' : ''}`,
          type: 'button',
          'data-action': 'toggle-map-controls-drawer',
          onclick: () => {
            mobileControlsOpen = !mobileControlsOpen;
            renderRightDrawer();
            renderMapControls();
          },
        }, t('reboot_ui.btn_map_controls')),
        h(doc, 'button', {
          class: 'rb-btn is-sm',
          type: 'button',
          'data-nav-modal': 'report-drawer',
          onclick: openReport,
        }, t('reboot_ui.btn_report')),
      ),
    );

    rightDrawer.appendChild(rail);
    rightDrawer.appendChild(h(doc, 'div', { class: 'rb-action-main' }, head, body));
  }

  function renderMapControls() {
    clearNode(mapControls);
    mapControls.className = `rb-map-controls${mobileControlsOpen ? ' is-open' : ''}`;
    const mState = mapView?.getState?.();
    if (!mState) return;

    if (legendOpen) {
      const counts = new Map();
      for (const c of g?.cities ?? []) {
        if (c && c.faction >= 0) counts.set(c.faction, (counts.get(c.faction) ?? 0) + 1);
      }
      const items = (g?.factions ?? []).filter((f) => f.alive !== false || (counts.get(f.id) ?? 0) > 0).map((f) => {
        const n = counts.get(f.id) ?? 0;
        return h(doc, 'button', {
          class: 'rb-legend-item',
          type: 'button',
          onclick: () => {
            const cap = getCityById(g, f.capital) ?? (g.cities ?? []).find((c) => c.faction === f.id);
            if (cap) {
              mapView?.panToCity?.(cap.id, Math.max(mState.zoom, 1.15));
              mapView?.selectCity?.(cap.id);
            }
          },
        },
        h(doc, 'span', { class: 'rb-row-wrap' },
          h(doc, 'span', { class: 'rb-dot', style: { background: f.color } }),
          h(doc, 'span', {}, factionName(f)),
        ),
        h(doc, 'span', { style: { color: 'var(--dim)' } }, t('reboot_map2d.legend_cities', { n })));
      });
      mapControls.appendChild(h(doc, 'div', { class: 'rb-surface rb-legend-panel', 'data-legend-panel': 'true' },
        h(doc, 'div', { class: 'rb-card-head' },
          h(doc, 'span', {}, t('reboot_map2d.legend_title')),
          h(doc, 'span', {}, String(items.length)),
        ),
        h(doc, 'div', { class: 'rb-legend-list' }, ...items),
      ));
    }

    const bar = h(doc, 'div', { class: 'rb-surface rb-map-bar' },
      h(doc, 'div', { class: 'rb-seg' },
        ...SEASONS.map((sz) => h(doc, 'button', {
          class: `rb-btn${mState.season === sz ? ' is-active' : ''}`,
          type: 'button',
          'data-season': sz,
          onclick: () => { mapView?.setSeason?.(sz); renderTopbar(); renderMapControls(); },
        }, t(`reboot_map2d.season_${sz}`))),
      ),
      h(doc, 'div', { class: 'rb-seg' },
        ...['territory', 'provinces', 'roads'].map((lk) => h(doc, 'button', {
          class: `rb-btn${mState.layers[lk] ? ' is-active' : ''}`,
          type: 'button',
          'data-toggle': lk,
          onclick: () => { mapView?.setLayer?.(lk, !mState.layers[lk]); renderMapControls(); },
        }, t(`reboot_map2d.layer_${lk}`))),
      ),
      h(doc, 'div', { class: 'rb-seg' },
        h(doc, 'button', { class: 'rb-btn', type: 'button', 'data-action': 'zoom-out', onclick: () => { mapView?.setZoom?.(mState.zoom / 1.25); renderMapControls(); } }, '-'),
        h(doc, 'span', { class: 'rb-pill' }, t('reboot_map2d.zoom_label', { pct: Math.round(mState.zoom * 100) })),
        h(doc, 'button', { class: 'rb-btn', type: 'button', 'data-action': 'zoom-in', onclick: () => { mapView?.setZoom?.(mState.zoom * 1.25); renderMapControls(); } }, '+'),
        h(doc, 'button', { class: 'rb-btn', type: 'button', 'data-action': 'reset-view', onclick: () => { mapView?.resetView?.(); renderMapControls(); } }, t('reboot_map2d.btn_reset_view')),
      ),
      h(doc, 'button', {
        class: `rb-btn is-sm${legendOpen ? ' is-active' : ''}`,
        type: 'button',
        'data-action': 'toggle-legend',
        onclick: () => { legendOpen = !legendOpen; renderMapControls(); },
      }, t('reboot_map2d.btn_legend')),
    );
    mapControls.appendChild(bar);
  }

  function refreshAll() {
    renderTopbar();
    drawer.render();
    renderRightDrawer();
    renderMapControls();
    syncMapInsets();
    modals.refreshAll();
  }

  function onLocaleChange() {
    mapView?.onLocaleChange?.();
    refreshAll();
  }

  const detachSel = mapView?.onSelectionChange?.((city) => {
    drawer.selectCity(city ? city.id : null);
    renderRightDrawer();
    syncMapInsets();
  });

  const onResize = () => {
    drawer.render();
    renderTopbar();
    renderRightDrawer();
    renderMapControls();
    syncMapInsets();
  };
  win?.addEventListener?.('resize', onResize);

  refreshAll();

  return {
    get selectedCityId() { return drawer.selectedCityId; },
    getCampaign: () => g,
    refreshAll,
    onLocaleChange,
    selectCity: (cid) => drawer.selectCity(cid),
    syncCampaign: (next) => {
      g = next ?? g;
      mapView?.syncCampaign?.(g);
      refreshAll();
    },
    openOfficer,
    openRoster,
    openCourt,
    openDelegation,
    openVault,
    openDiplomacy,
    openReport,
    openSystemModal,
    runEndMonth,
    destroy: () => {
      detachSel?.();
      win?.removeEventListener?.('resize', onResize);
      modals.destroy();
      toast.destroy();
      drawer.destroy();
      if (wsRoot.parentNode) wsRoot.parentNode.removeChild(wsRoot);
    },
  };
}

export function createStrategyWorkspace({
  stageEl,
  rootEl,
  campaign = null,
  shell = null,
  doc = globalThis.document,
  win = globalThis.window ?? globalThis,
  storage = null,
  fetchJson,
  switchRuleset = null,
  params = {},
  data = null,
} = {}) {
  registerOfficerPortraits(data?.officers);
  const mapView = createStrategy2d({
    stageEl,
    rootEl,
    campaign,
    shell,
    doc,
    win,
    fetchJson,
    switchRuleset,
    params: { ...params, externalUi: true },
    data,
  });

  const ui = createStrategyUi({
    rootEl,
    mapView,
    campaign,
    shell,
    doc,
    win,
    storage,
    switchRuleset,
    focusCityId: params?.focusCityId ?? null,
  });

  let destroyed = false;

  // Automatically focus requested battle city or player's capital once map data is ready so strategy screen opens actionable
  const selectInitialCapital = () => {
    if (destroyed || ui.selectedCityId != null) return;
    const curG = ui.getCampaign();
    const pId = playerFactionIdOf(curG);
    const pFac = getPlayerFaction(curG);
    const capCity = pFac?.capital != null ? getCityById(curG, pFac.capital) : null;
    const startCity = (params?.focusCityId != null ? getCityById(curG, params.focusCityId) : null)
      ?? (capCity && capCity.faction === pId ? capCity : null)
      ?? (curG?.cities ?? []).find((c) => c && c.faction === pId)
      ?? (curG?.cities ?? [])[0];
    if (startCity) {
      mapView.selectCity(startCity.id);
      mapView.panToCity(startCity.id);
    }
  };

  if (mapView.ready && typeof mapView.ready.then === 'function') {
    mapView.ready.then(() => selectInitialCapital());
  }

  return {
    destroy: () => {
      destroyed = true;
      ui.destroy();
      mapView.destroy();
    },
    onLocaleChange: (next) => ui.onLocaleChange(next),
    syncCampaign: (next) => ui.syncCampaign(next),
    selectCity: (cid) => mapView.selectCity(cid),
    mapView,
    ui,
    ready: mapView.ready,
  };
}

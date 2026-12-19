// Pure 2D Reboot Shell (150-scale ruleset): zero Three.js imports, zero WebGL API calls.
// Provides title, setup, strategy landing stage, and an extensible view registry
// (strategy | war | tactical | duel) so future 2D views mount without modifying app.js.
import { t, has, locale, setLocale } from '../core/i18n.js';
import { RULESET_ID, SCHEMA_VERSION, createRng } from '../core/reboot/ruleset.js';
import { SLOTS, loadSlot, loadQuick, loadAuto, saveAuto, loadSuspend } from '../core/reboot/save.js';
import { setLang } from '../lang.js';
import { createStrategy2d } from './strategy2d.js';

const SHELL_CSS_HREF = 'src/reboot/shell.css';
const VALID_VIEWS = Object.freeze(['strategy', 'war', 'tactical', 'duel']);
const VALID_VIEW_SET = new Set(VALID_VIEWS);
const DEFAULT_COLORS = Object.freeze(['#4b86d4', '#4db879', '#d9534f', '#d9a441', '#9b59b6', '#3aa8b8', '#e07b39', '#6d8f4f']);

const FALLBACK_SCENARIO = Object.freeze({
  id: '189_coalition',
  year: 189,
  month: 0,
  factions: Object.freeze([
    Object.freeze({ id: 0, key: 'dong_zhuo', rulerKey: 'dong_zhuo', capitalKey: 'luo_yang', color: '#8f3f9e', cityCount: 5, officerCount: 10 }),
    Object.freeze({ id: 1, key: 'yuan_shao', rulerKey: 'yuan_shao', capitalKey: 'ye_cheng', color: '#d4a63a', cityCount: 2, officerCount: 11 }),
    Object.freeze({ id: 2, key: 'cao_cao', rulerKey: 'cao_cao', capitalKey: 'chen_liu', color: '#3b7ddd', cityCount: 2, officerCount: 8 }),
    Object.freeze({ id: 3, key: 'sun_jian', rulerKey: 'sun_jian', capitalKey: 'chang_sha', color: '#cf4842', cityCount: 3, officerCount: 8 }),
    Object.freeze({ id: 4, key: 'liu_bei', rulerKey: 'liu_bei', capitalKey: 'ping_yuan', color: '#39a86b', cityCount: 1, officerCount: 5 }),
    Object.freeze({ id: 9, key: 'liu_biao', rulerKey: 'liu_biao', capitalKey: 'xiang_yang', color: '#35a3b0', cityCount: 3, officerCount: 7 }),
  ]),
});

function defaultSwitchRuleset(target, win, storage) {
  const next = target === 'classic' ? 'classic' : RULESET_ID;
  try { storage?.setItem?.('haou-ruleset', next); } catch {}
  try {
    if (win?.location?.href) {
      const url = new URL(win.location.href);
      url.searchParams.set('ruleset', next);
      win.location.assign(url.toString());
    }
  } catch {}
}

function defaultFetchJson(url) {
  return fetch(url, { cache: 'no-store' }).then((r) => {
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return r.json();
  });
}

function clearNode(node) {
  if (!node) return;
  if (typeof node.replaceChildren === 'function') {
    node.replaceChildren();
    return;
  }
  while (node.firstChild) node.removeChild(node.firstChild);
}

function makeEl(doc, tag, attrs = {}, ...kids) {
  const node = doc.createElement(tag);
  for (const [k, v] of Object.entries(attrs ?? {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on') && typeof v === 'function') {
      node.addEventListener(k.slice(2), v);
    } else if (k === 'class') {
      node.className = v;
    } else if (k === 'style' && typeof v === 'object') {
      if (node.style) Object.assign(node.style, v);
    } else if (k === 'disabled') {
      node.disabled = Boolean(v);
      if (v) node.setAttribute('disabled', '');
    } else {
      node.setAttribute(k, v === true ? '' : String(v));
    }
  }
  const flat = kids.flat(Infinity);
  for (const child of flat) {
    if (child == null || child === false) continue;
    if (typeof child === 'string' || typeof child === 'number') {
      node.appendChild(doc.createTextNode(String(child)));
    } else {
      node.appendChild(child);
    }
  }
  return node;
}

function ensureStylesheet(doc) {
  if (!doc?.head) return;
  const existing = doc.head.querySelector?.(`link[href="${SHELL_CSS_HREF}"]`)
    ?? (Array.isArray(doc.head.children)
      ? doc.head.children.find((n) => String(n.tagName ?? '').toLowerCase() === 'link' && n.getAttribute?.('href') === SHELL_CSS_HREF)
      : null);
  if (existing) return;
  const link = doc.createElement('link');
  link.setAttribute('rel', 'stylesheet');
  link.setAttribute('href', SHELL_CSS_HREF);
  doc.head.appendChild(link);
}

function factionLabel(key) {
  if (!key) return '';
  if (has(`reboot_factions.${key}`)) return t(`reboot_factions.${key}`);
  if (has(`faction.${key}`)) return t(`faction.${key}`);
  if (has(`officer.${key}`)) return t(`officer.${key}`);
  if (has(`reboot_shell.faction_${key}`)) return t(`reboot_shell.faction_${key}`);
  return t(`reboot_factions.${key}`);
}

function cityLabel(key) {
  if (!key) return '';
  if (has(`reboot_cities.${key}`)) return t(`reboot_cities.${key}`);
  if (has(`city.${key}`)) return t(`city.${key}`);
  if (has(`reboot_shell.city_${key}`)) return t(`reboot_shell.city_${key}`);
  return t(`reboot_cities.${key}`);
}

function findLatestSave(storage) {
  if (!storage || typeof storage.getItem !== 'function') return null;
  const found = [];
  for (let slot = 1; slot <= SLOTS; slot++) {
    const rec = loadSlot(slot, storage);
    if (rec) found.push(rec);
  }
  const quick = loadQuick(storage);
  if (quick) found.push(quick);
  const auto = loadAuto(storage);
  if (auto) found.push(auto);
  if (!found.length) return null;
  found.sort((a, b) => (b.savedAt ?? 0) - (a.savedAt ?? 0));
  return found[0];
}

function normalizeScenario(factionsData, scenarioData) {
  const rawFactions = Array.isArray(factionsData)
    ? factionsData
    : Array.isArray(factionsData?.factions)
      ? factionsData.factions
      : null;

  if (!rawFactions || !rawFactions.length) {
    return {
      id: FALLBACK_SCENARIO.id,
      year: FALLBACK_SCENARIO.year,
      month: FALLBACK_SCENARIO.month,
      factions: FALLBACK_SCENARIO.factions.map((f) => ({ ...f })),
      cities: [],
      startingOfficers: [],
      source: 'fallback',
    };
  }

  const cityCounts = new Map();
  const officerCounts = new Map();
  const cityKeyById = new Map();
  const rawCityControl = Array.isArray(scenarioData?.cityControl) ? scenarioData.cityControl : [];
  const rawCities = Array.isArray(scenarioData?.cities) ? scenarioData.cities : [];
  const rawStartingOfficers = Array.isArray(scenarioData?.startingOfficers) ? scenarioData.startingOfficers : [];

  for (const c of rawCityControl) {
    const cid = c.cityId ?? c.id;
    if (Number.isInteger(cid) && c.cityKey) cityKeyById.set(cid, String(c.cityKey));
    const fid = c.faction ?? c.factionId;
    if (Number.isInteger(fid) && fid >= 0) {
      cityCounts.set(fid, (cityCounts.get(fid) ?? 0) + 1);
    }
  }
  for (const c of rawCities) {
    const cid = c.id ?? c.cityId;
    if (Number.isInteger(cid) && (c.key || c.cityKey)) cityKeyById.set(cid, String(c.key ?? c.cityKey));
    const fid = c.faction ?? c.factionId;
    if (Number.isInteger(fid) && fid >= 0) {
      if (!rawCityControl.length) cityCounts.set(fid, (cityCounts.get(fid) ?? 0) + 1);
      if (Array.isArray(c.officers)) {
        officerCounts.set(fid, (officerCounts.get(fid) ?? 0) + c.officers.length);
      }
    }
  }
  for (const o of rawStartingOfficers) {
    const fid = o.faction ?? o.factionId;
    if (Number.isInteger(fid) && fid >= 0) {
      officerCounts.set(fid, (officerCounts.get(fid) ?? 0) + 1);
    }
  }

  const scenFactions = Array.isArray(scenarioData?.factions) ? scenarioData.factions : [];
  const scenFactionById = new Map();
  for (const sf of scenFactions) {
    if (sf && typeof sf === 'object') {
      const fid = sf.id ?? sf.factionId;
      if (fid != null) scenFactionById.set(fid, sf);
      if (sf.key) scenFactionById.set(sf.key, sf);
    }
  }

  const factions = rawFactions.map((f, idx) => {
    const id = Number.isInteger(f.id) ? f.id : idx;
    const key = String(f.key ?? f.id ?? `faction_${idx}`);
    const sf = scenFactionById.get(id) ?? scenFactionById.get(key) ?? null;
    const rulerKey = String(sf?.rulerKey ?? f.rulerKey ?? (typeof f.ruler === 'string' ? f.ruler : key));
    const capRaw = sf?.capital ?? f.capital;
    const capitalKey = String(
      sf?.capitalKey
      ?? f.capitalKey
      ?? (typeof capRaw === 'number' ? (cityKeyById.get(capRaw) ?? '') : (typeof capRaw === 'string' ? capRaw : '')),
    );
    const color = f.color ?? sf?.color ?? DEFAULT_COLORS[idx % DEFAULT_COLORS.length];
    const cityCount = (Array.isArray(sf?.cities) ? sf.cities.length : null)
      ?? cityCounts.get(id)
      ?? (Array.isArray(f.cities) ? f.cities.length : null)
      ?? (Number.isInteger(f.cityCount) ? f.cityCount : 1);
    const officerCount = officerCounts.get(id)
      ?? (Array.isArray(sf?.officers) ? sf.officers.length : null)
      ?? (Array.isArray(f.officers) ? f.officers.length : null)
      ?? (Number.isInteger(f.officerCount) ? f.officerCount : 4);
    return { id, key, rulerKey, capitalKey, color, cityCount, officerCount };
  });

  const year = Number.isInteger(scenarioData?.year) ? scenarioData.year : 189;
  let month = 0;
  if (Number.isInteger(scenarioData?.month)) {
    month = Math.max(0, Math.min(11, scenarioData.month));
  } else if (Number.isInteger(scenarioData?.startMonth)) {
    month = Math.max(0, Math.min(11, scenarioData.startMonth - 1));
  }

  const officersByCity = new Map();
  for (const o of rawStartingOfficers) {
    if (Number.isInteger(o.city)) {
      if (!officersByCity.has(o.city)) officersByCity.set(o.city, []);
      officersByCity.get(o.city).push(o.officerId ?? o.id);
    }
  }
  const normalizedCities = rawCityControl.length
    ? rawCityControl.map((c, idx) => {
      const id = Number.isInteger(c.cityId) ? c.cityId : idx;
      return { id, key: c.cityKey ?? `city_${id}`, faction: c.faction ?? -1, isPass: Boolean(c.isPass), officers: officersByCity.get(id) ?? [] };
    })
    : rawCities.map((c, idx) => ({ ...c, id: Number.isInteger(c.id) ? c.id : idx }));

  return {
    id: String(scenarioData?.id ?? scenarioData?.key ?? '189_coalition'),
    year,
    month,
    factions,
    cities: normalizedCities,
    startingOfficers: rawStartingOfficers,
    source: 'data',
  };
}

export async function bootReboot({
  switchRuleset,
  rootEl,
  stageEl,
  storage,
  fetchJson,
  doc = globalThis.document,
  win = globalThis.window ?? globalThis,
} = {}) {
  const activeStorage = storage !== undefined
    ? storage
    : (() => { try { return globalThis.localStorage; } catch { return null; } })();
  const activeFetchJson = fetchJson ?? defaultFetchJson;
  const activeSwitch = switchRuleset ?? ((target) => defaultSwitchRuleset(target, win, activeStorage));
  const uiRoot = rootEl ?? doc?.getElementById?.('ui') ?? doc?.querySelector?.('#ui');
  const stageRoot = stageEl ?? doc?.getElementById?.('stage') ?? doc?.querySelector?.('#stage');

  ensureStylesheet(doc);
  if (doc?.body?.dataset) doc.body.dataset.ruleset = RULESET_ID;

  const views = new Map();
  let activeView = null;
  let scenarioCache = null;
  let fullDataCache = null;
  let runtimeCache = null;
  let renderSeq = 0;
  let destroyed = false;

  const isFullCampaign = (c) => Boolean(c && Array.isArray(c.officers) && c.officers.length > 0 && c.artifacts && typeof c.artifacts === 'object');

  const h = (tag, attrs, ...kids) => makeEl(doc, tag, attrs, ...kids);

  // Detect phone touch devices (< 600px short side) or ?phone override matching src/phone.js,
  // apply safe-area CSS tokens, and mount a persistent portrait rotate-to-landscape guard.
  const query = new URLSearchParams(win?.location?.search ?? '');
  const matchMediaFn = (s) => Boolean(win?.matchMedia?.(s)?.matches);
  const touchOnly = matchMediaFn('(pointer: coarse)') && !matchMediaFn('(any-pointer: fine)');
  const ua = win?.navigator?.userAgent ?? '';
  const mobileUa = win?.navigator?.userAgentData?.mobile === true || /\b(Android|iPhone|iPad|iPod)\b/i.test(ua);
  const touchSeen = touchOnly || (mobileUa && (matchMediaFn('(pointer: coarse)') || matchMediaFn('(any-pointer: coarse)')));
  const shortSide = Math.min(win?.screen?.width ?? 9999, win?.screen?.height ?? 9999);
  const phoneBooted = query.has('phone') ? query.get('phone') !== '0' : (touchSeen && shortSide < 600);
  const touchBooted = phoneBooted || (query.has('touch') ? query.get('touch') !== '0' : touchSeen);

  if (touchBooted) doc?.body?.classList?.add?.('touch');
  if (phoneBooted) {
    doc?.body?.classList?.add?.('phone');
    doc?.documentElement?.classList?.add?.('phone');
  }

  let safeProbe = null;
  const forcedSafe = query.get('safe')?.split(',').map(Number);
  function readSafeArea() {
    if (Array.isArray(forcedSafe) && forcedSafe.length) {
      const [l = 0, r = 0, tPad = 0, b = 0] = forcedSafe;
      return { l: l || 0, r: r || 0, t: tPad || 0, b: b || 0 };
    }
    if (!doc?.body?.appendChild || typeof win?.getComputedStyle !== 'function') {
      return { l: 0, r: 0, t: 0, b: 0 };
    }
    if (!safeProbe && typeof doc.createElement === 'function') {
      safeProbe = doc.createElement('div');
      safeProbe.style.cssText = 'position:fixed;inset:0;visibility:hidden;pointer-events:none;z-index:-1;padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)';
      doc.body.appendChild(safeProbe);
    }
    if (!safeProbe) return { l: 0, r: 0, t: 0, b: 0 };
    const cs = win.getComputedStyle(safeProbe);
    const px = (prop) => parseFloat(cs?.[prop]) || 0;
    return { l: px('paddingLeft'), r: px('paddingRight'), t: px('paddingTop'), b: px('paddingBottom') };
  }

  function applyPhoneMetrics() {
    const activePhone = phoneBooted || Boolean(doc?.body?.classList?.contains?.('phone'));
    if (!activePhone || !doc?.body?.style?.setProperty) return;
    doc.body.classList?.add?.('touch');
    doc.documentElement?.classList?.add?.('phone');
    const sa = readSafeArea();
    const st = doc.body.style;
    st.setProperty('--g', `${Math.max(8, sa.l)}px`);
    st.setProperty('--gr', `${Math.max(8, sa.r)}px`);
    st.setProperty('--gt', `${Math.max(4, sa.t)}px`);
    st.setProperty('--gb', `${Math.max(6, sa.b)}px`);
    st.setProperty('--vh', `${win?.innerHeight ?? 450}px`);
    st.setProperty('--hit', '44px');
  }

  applyPhoneMetrics();
  const onViewportMetrics = () => applyPhoneMetrics();
  const tryLockLandscape = () => {
    const activePhone = phoneBooted || Boolean(doc?.body?.classList?.contains?.('phone'));
    if (!activePhone) return;
    try {
      const p = win?.screen?.orientation?.lock?.('landscape');
      if (p && typeof p.catch === 'function') p.catch(() => {});
    } catch {}
  };
  win?.addEventListener?.('resize', onViewportMetrics);
  win?.addEventListener?.('orientationchange', onViewportMetrics);
  win?.addEventListener?.('pointerdown', tryLockLandscape, { passive: true });

  const rotateTitleEl = doc?.createElement ? h('h2', { class: 'rb-rotate-title' }, t('reboot_ui.phone_rotate_title')) : null;
  const rotateDescEl = doc?.createElement ? h('p', { class: 'rb-rotate-desc' }, t('reboot_ui.phone_rotate_desc')) : null;
  const rotateGuardEl = (doc?.createElement && doc?.body?.appendChild)
    ? h('div', { class: 'rb-rotate-guard', 'data-rotate-guard': 'true', role: 'alert' },
      h('div', { class: 'rb-rotate-card' },
        h('div', { class: 'rb-rotate-icon', 'aria-hidden': 'true' }, '\u27F3'),
        rotateTitleEl,
        rotateDescEl,
      ),
    )
    : null;
  if (rotateGuardEl) doc.body.appendChild(rotateGuardEl);

  function refreshRotateGuard() {
    if (rotateTitleEl) rotateTitleEl.textContent = t('reboot_ui.phone_rotate_title');
    if (rotateDescEl) rotateDescEl.textContent = t('reboot_ui.phone_rotate_desc');
  }

  const state = {
    screen: 'title',
    selectedFactionId: 0,
    difficulty: 2,
    noWarDeath: false,
    ageless: false,
    campaign: null,
  };

  function unmountActiveView() {
    if (activeView?.handle) {
      try { activeView.handle.destroy?.(); } catch {}
      try { activeView.handle.unmount?.(); } catch {}
    }
    activeView = null;
    clearNode(stageRoot);
    clearNode(uiRoot);
  }

  function setScreen(screen) {
    state.screen = screen;
    if (doc?.body?.dataset) doc.body.dataset.screen = screen;
  }

  function mountStageBackdrop() {
    if (!stageRoot || !doc) return;
    clearNode(stageRoot);
    stageRoot.appendChild(h('div', { class: 'rb-stage-bg', 'aria-hidden': 'true' }));
  }

  async function ensureScenario() {
    if (scenarioCache) return scenarioCache;
    const [factionsData, scenarioData] = await Promise.all([
      Promise.resolve().then(() => activeFetchJson('data/reboot/factions.json')).catch(() => null),
      Promise.resolve().then(() => activeFetchJson('data/reboot/scenarios/189_coalition.json')).catch(() => null),
    ]);
    const normalized = normalizeScenario(factionsData, scenarioData);
    // Only cache when both live data files loaded; transient failures can retry on next setup visit.
    if (factionsData && scenarioData && normalized.source === 'data') {
      scenarioCache = normalized;
    }
    if (!normalized.factions.some((f) => f.id === state.selectedFactionId)) {
      state.selectedFactionId = normalized.factions[0]?.id ?? 0;
    }
    return normalized;
  }

  async function ensureFullData() {
    if (fullDataCache) return fullDataCache;
    try {
      const [cities, provinces, factions, officers, items, relations, scenario] = await Promise.all([
        Promise.resolve().then(() => activeFetchJson('data/reboot/cities.json')),
        Promise.resolve().then(() => activeFetchJson('data/reboot/provinces.json')),
        Promise.resolve().then(() => activeFetchJson('data/reboot/factions.json')),
        Promise.resolve().then(() => activeFetchJson('data/reboot/officers.json')),
        Promise.resolve().then(() => activeFetchJson('data/reboot/items.json')),
        Promise.resolve().then(() => activeFetchJson('data/reboot/relations.json')),
        Promise.resolve().then(() => activeFetchJson('data/reboot/scenarios/189_coalition.json')),
      ]);
      if (!Array.isArray(cities) || !Array.isArray(officers) || !Array.isArray(factions)) {
        return null;
      }
      fullDataCache = { cities, provinces, factions, officers, items, relations, scenario };
      return fullDataCache;
    } catch {
      return null;
    }
  }

  async function ensureRuntime() {
    if (runtimeCache) return runtimeCache;
    const [campaignMod, fieldMod, uiMod, warMod, tacMod, duelMod] = await Promise.all([
      import('../core/reboot/campaign.js'),
      import('../core/reboot/field.js'),
      import('./ui/strategy_ui.js'),
      import('./war2d.js'),
      import('./tactical2d.js'),
      import('./duel2d.js'),
    ]);
    runtimeCache = {
      createRebootCampaign: campaignMod.createRebootCampaign,
      rebindCampaignHooks: campaignMod.rebindCampaignHooks,
      restoreField: fieldMod.restoreField,
      createStrategyWorkspace: uiMod.createStrategyWorkspace,
      createWar2d: warMod.createWar2d,
      createTactical2d: tacMod.createTactical2d,
      createDuel2d: duelMod.createDuel2d,
    };
    return runtimeCache;
  }

  const bootedHant = Boolean(doc?.documentElement?.lang?.startsWith('zh-Hant'));
  const showLabLink = !(win?.desktop || win?.NativeShell);

  function toggleLanguage() {
    const next = locale() === 'en' ? 'zh-Hans' : 'en';
    setLocale(next);
    try { setLang(next === 'en' ? 'en' : 'hans'); } catch {}
    if (bootedHant && win?.location?.reload) {
      try { win.location.reload(); return; } catch {}
    }
    if (doc?.documentElement) doc.documentElement.lang = next;
    if (doc) doc.title = t('page.title');
    refreshRotateGuard();
    if (state.screen === 'title') openTitle();
    else if (state.screen === 'setup') openSetup();
    else if (activeView?.handle?.onLocaleChange) activeView.handle.onLocaleChange(next);
    else if (state.screen) renderViewPlaceholder(state.screen);
  }

  function buildCampaign(scenario, opts = {}) {
    const pick = (opts.factionKey
      ? scenario.factions.find((f) => f.key === opts.factionKey)
      : scenario.factions.find((f) => f.id === (opts.factionId ?? state.selectedFactionId)))
      ?? scenario.factions[0];
    const seed = Number.isInteger(opts.seed) ? opts.seed : 18901;
    const rng = createRng(seed);
    const cities = scenario.cities.length
      ? scenario.cities.map((c, idx) => ({ ...c, id: Number.isInteger(c.id) ? c.id : idx }))
      : scenario.factions.map((f, idx) => ({ id: idx, key: f.capitalKey || f.key, faction: f.id, officers: [idx] }));
    const officers = scenario.startingOfficers?.length
      ? scenario.startingOfficers.map((o) => ({
        id: o.officerId ?? o.id,
        key: o.key,
        faction: o.faction,
        city: o.city,
        soldiers: o.soldiers ?? 0,
        troopCap: o.troopCap ?? 0,
      }))
      : scenario.factions.map((f, idx) => ({
        id: idx,
        key: f.rulerKey || f.key,
        faction: f.id,
        base: { war: 110, lead: 110, int: 110, pol: 110, cha: 110, luck: 90 },
      }));
    return {
      ruleset: RULESET_ID,
      schemaVersion: SCHEMA_VERSION,
      scenario: opts.scenarioId ?? scenario.id,
      year: scenario.year,
      month: scenario.month,
      player: pick.id,
      playerFactionKey: pick.key,
      playerRulerKey: pick.rulerKey,
      playerColor: pick.color,
      difficulty: opts.difficulty ?? state.difficulty,
      seed,
      rngState: rng.state(),
      options: {
        noWarDeath: Boolean(opts.noWarDeath ?? state.noWarDeath),
        ageless: Boolean(opts.ageless ?? state.ageless),
      },
      factions: scenario.factions.map((f) => ({ id: f.id, key: f.key, rulerKey: f.rulerKey, color: f.color, capitalKey: f.capitalKey })),
      cities,
      officers,
    };
  }

  function openTitle() {
    if (destroyed) return;
    renderSeq++;
    unmountActiveView();
    setScreen('title');
    mountStageBackdrop();
    if (!uiRoot || !doc) return;

    const latest = findLatestSave(activeStorage);
    const latestRuler = latest
      ? factionLabel(latest.playerFactionKey ?? latest.factions?.[latest.player]?.key ?? '')
      : '';

    const menuItems = [
      h('button', {
        class: 'rb-btn primary',
        type: 'button',
        'data-action': 'new-game',
        onclick: () => openSetup(),
      }, t('reboot_shell.btn_new_game')),
    ];

    const suspended = loadSuspend(activeStorage);
    if (suspended?.battle?.field && suspended?.game) {
      const bf = suspended.battle.field;
      const bCity = bf.cityKey ? cityLabel(bf.cityKey) : `#${bf.cityId ?? ''}`;
      menuItems.push(
        h('button', {
          class: 'rb-btn primary',
          type: 'button',
          'data-action': 'resume-suspend',
          onclick: async () => {
            const [, rt] = await Promise.all([ensureFullData(), ensureRuntime()]);
            if (destroyed) return;
            const rec = suspended.game;
            rt.rebindCampaignHooks(rec);
            if (!Number.isInteger(rec.player) && Number.isInteger(rec.playerFactionId)) {
              rec.player = rec.playerFactionId;
            }
            if (!Number.isInteger(rec.playerFactionId) && Number.isInteger(rec.player)) {
              rec.playerFactionId = rec.player;
            }
            state.campaign = rec;
            const restoredField = rt.restoreField(bf, rec);
            openView('war', {
              field: restoredField,
              humanSide: suspended.battle.humanSide ?? 'att',
              resumed: true,
            });
          },
        },
        t('reboot_war2d.btn_resume_suspend'),
        h('small', {}, t('reboot_war2d.suspend_meta', {
          city: bCity,
          day: bf.day ?? 1,
        }))),
      );
    }

    if (latest) {
      menuItems.push(
        h('button', {
          class: 'rb-btn',
          type: 'button',
          'data-action': 'continue',
          onclick: () => {
            runtimeCache?.rebindCampaignHooks?.(latest);
            if (!Number.isInteger(latest.player) && Number.isInteger(latest.playerFactionId)) {
              latest.player = latest.playerFactionId;
            }
            if (!Number.isInteger(latest.playerFactionId) && Number.isInteger(latest.player)) {
              latest.playerFactionId = latest.player;
            }
            state.campaign = latest;
            openView('strategy');
          },
        },
        t('reboot_shell.btn_continue'),
        h('small', {}, t('reboot_shell.continue_meta', {
          year: latest.year,
          month: (latest.month ?? 0) + 1,
          ruler: latestRuler || `#${latest.player}`,
        }))),
      );
    }

    if (showLabLink) {
      menuItems.push(
        h('a', {
          class: 'rb-btn',
          href: 'reboot-lab.html',
          'data-action': 'open-lab',
        }, t('reboot_shell.btn_lab')),
      );
    }
    menuItems.push(
      h('button', {
        class: 'rb-btn',
        type: 'button',
        'data-action': 'switch-classic',
        onclick: () => activeSwitch('classic'),
      }, t('reboot_shell.btn_switch_classic')),
    );

    const view = h('div', { class: 'rb-shell rb-title', 'data-reboot-screen': 'title' },
      h('div', { class: 'rb-topbar-actions' },
        h('button', {
          class: 'rb-btn compact',
          type: 'button',
          'data-action': 'toggle-lang',
          onclick: () => toggleLanguage(),
        }, t('reboot_shell.btn_lang')),
      ),
      h('div', { class: 'rb-title-body' },
        h('span', { class: 'rb-badge rb-badge-ok' }, t('reboot_shell.badge_mode')),
        h('h1', { class: 'rb-title-heading' }, t('reboot_shell.title')),
        h('p', { class: 'rb-title-sub' }, t('reboot_shell.subtitle')),
        h('div', { class: 'rb-menu' }, ...menuItems),
      ),
      h('footer', { class: 'rb-title-foot' }, t('reboot_shell.title_foot')),
    );

    uiRoot.appendChild(view);
  }

  function renderSetup(scenario) {
    if (!uiRoot || !doc) return;
    clearNode(uiRoot);
    mountStageBackdrop();

    const setPressed = (btn, on) => {
      btn.className = btn.className.replace(/\bon\b/g, '').trim() + (on ? ' on' : '');
      btn.setAttribute('aria-pressed', String(on));
    };

    const cardEls = new Map();
    const cards = scenario.factions.map((f) => {
      const selected = f.id === state.selectedFactionId;
      const cap = f.capitalKey ? cityLabel(f.capitalKey) : '-';
      const card = h('button', {
        class: `rb-faction-card${selected ? ' on' : ''}`,
        type: 'button',
        'data-faction-id': String(f.id),
        'data-faction-key': f.key,
        'aria-pressed': String(selected),
        onclick: () => {
          state.selectedFactionId = f.id;
          for (const [id, elNode] of cardEls) setPressed(elNode, id === f.id);
        },
      },
      h('div', { class: 'rb-faction-head' },
        h('span', { class: 'rb-dot', style: { background: f.color } }),
        h('span', {}, factionLabel(f.key)),
      ),
      h('div', { class: 'rb-faction-meta' }, t('reboot_shell.faction_meta', {
        capital: cap,
        cities: f.cityCount,
        officers: f.officerCount,
      })));
      cardEls.set(f.id, card);
      return card;
    });

    const diffEls = new Map();
    const diffButtons = [1, 2, 3].map((lvl) => {
      const btn = h('button', {
        class: `rb-chip${state.difficulty === lvl ? ' on' : ''}`,
        type: 'button',
        'data-difficulty': String(lvl),
        'aria-pressed': String(state.difficulty === lvl),
        onclick: () => {
          state.difficulty = lvl;
          for (const [k, elNode] of diffEls) setPressed(elNode, k === lvl);
        },
      }, t(`reboot_shell.diff_${lvl}`));
      diffEls.set(lvl, btn);
      return btn;
    });

    const noDeathBtn = h('button', {
      class: `rb-chip${state.noWarDeath ? ' on' : ''}`,
      type: 'button',
      'data-opt': 'noWarDeath',
      'aria-pressed': String(state.noWarDeath),
      onclick: () => {
        state.noWarDeath = !state.noWarDeath;
        setPressed(noDeathBtn, state.noWarDeath);
      },
    }, t('reboot_shell.opt_no_war_death'));

    const agelessBtn = h('button', {
      class: `rb-chip${state.ageless ? ' on' : ''}`,
      type: 'button',
      'data-opt': 'ageless',
      'aria-pressed': String(state.ageless),
      onclick: () => {
        state.ageless = !state.ageless;
        setPressed(agelessBtn, state.ageless);
      },
    }, t('reboot_shell.opt_ageless'));

    const view = h('div', { class: 'rb-shell rb-setup', 'data-reboot-screen': 'setup' },
      h('div', { class: 'rb-setup-wrap' },
        h('div', { class: 'rb-setup-head' },
          h('h2', {}, t('reboot_shell.setup_title')),
          h('div', { class: 'rb-topbar-actions' },
            h('span', { class: 'rb-badge' }, t('reboot_shell.scenario_189')),
            h('button', {
              class: 'rb-btn compact',
              type: 'button',
              'data-action': 'toggle-lang',
              onclick: () => toggleLanguage(),
            }, t('reboot_shell.btn_lang')),
          ),
        ),
        h('p', { class: 'rb-setup-hint' }, t('reboot_shell.setup_hint')),
        h('div', { class: 'rb-factions' }, ...cards),
        h('div', { class: 'rb-options-bar' },
          h('div', { class: 'rb-option-group' },
            h('span', { class: 'rb-option-label' }, t('reboot_shell.diff_label')),
            ...diffButtons,
          ),
          h('div', { class: 'rb-option-group' }, noDeathBtn, agelessBtn),
        ),
        h('div', { class: 'rb-setup-foot' },
          h('button', {
            class: 'rb-btn',
            type: 'button',
            'data-action': 'back-title',
            onclick: () => openTitle(),
          }, t('reboot_shell.btn_back_title')),
          h('button', {
            class: 'rb-btn primary',
            type: 'button',
            'data-action': 'start-campaign',
            onclick: () => startNewGame({
              factionId: state.selectedFactionId,
              difficulty: state.difficulty,
              noWarDeath: state.noWarDeath,
              ageless: state.ageless,
            }),
          }, t('reboot_shell.btn_start_campaign')),
        ),
      ),
    );

    uiRoot.appendChild(view);
  }

  async function openSetup() {
    if (destroyed) return;
    const seq = ++renderSeq;
    unmountActiveView();
    setScreen('setup');
    const scenario = await ensureScenario();
    if (destroyed || seq !== renderSeq) return;
    renderSetup(scenario);
    return scenario;
  }

  function renderViewPlaceholder(viewName = 'strategy') {
    if (!uiRoot || !doc) return;
    clearNode(uiRoot);
    mountStageBackdrop();
    const g = state.campaign;
    const factionKey = g?.playerFactionKey ?? g?.factions?.[g?.player]?.key ?? 'dong_zhuo';
    const rulerName = factionLabel(factionKey);
    const factionColor = g?.playerColor ?? g?.factions?.[g?.player]?.color ?? '#4b86d4';
    const dateLabel = t('reboot_shell.date_ym', { year: g?.year ?? 189, month: (g?.month ?? 0) + 1 });

    const view = h('div', { class: 'rb-shell rb-strategy', 'data-reboot-screen': viewName },
      h('header', { class: 'rb-hud-bar' },
        h('div', { class: 'rb-hud-meta' },
          h('span', { class: 'rb-hud-date' }, dateLabel),
          h('span', { class: 'rb-hud-ruler' },
            h('span', { class: 'rb-dot', style: { background: factionColor } }),
            h('span', {}, t('reboot_shell.strategy_active_ruler', { ruler: rulerName })),
          ),
          h('span', { class: 'rb-badge rb-badge-ok' }, t('reboot_shell.badge_no3d')),
        ),
        h('div', { class: 'rb-topbar-actions' },
          h('button', {
            class: 'rb-btn compact',
            type: 'button',
            'data-action': 'toggle-lang',
            onclick: () => toggleLanguage(),
          }, t('reboot_shell.btn_lang')),
          showLabLink ? h('a', {
            class: 'rb-btn compact',
            href: 'reboot-lab.html',
            'data-action': 'open-lab',
          }, t('reboot_shell.btn_lab')) : null,
          h('button', {
            class: 'rb-btn compact',
            type: 'button',
            'data-action': 'switch-classic',
            onclick: () => activeSwitch('classic'),
          }, t('reboot_shell.btn_switch_classic')),
          h('button', {
            class: 'rb-btn compact',
            type: 'button',
            'data-action': 'back-title',
            onclick: () => openTitle(),
          }, t('reboot_shell.btn_back_title')),
        ),
      ),
      h('main', { class: 'rb-strategy-stage' },
        h('section', { class: 'rb-strategy-card' },
          h('h2', {}, t('reboot_shell.strategy_placeholder_title')),
          h('p', {}, t('reboot_shell.strategy_placeholder_body')),
          h('p', {}, t('reboot_shell.strategy_slots_ready', { slots: VALID_VIEWS.join(' / ') })),
          h('div', { class: 'rb-slot-row' },
            ...VALID_VIEWS.map((slot) => h('span', { class: `rb-slot-pill${slot === viewName ? ' active' : ''}`, 'data-view-slot': slot }, slot)),
          ),
        ),
      ),
    );

    uiRoot.appendChild(view);
  }

  function hasCanvas2dSupport() {
    try {
      const probe = doc?.createElement?.('canvas');
      const ctx = probe?.getContext?.('2d');
      return Boolean(ctx && typeof ctx.fillRect === 'function');
    } catch {
      return false;
    }
  }

  function openView(name, params = {}) {
    if (destroyed) return null;
    if (!VALID_VIEW_SET.has(name)) {
      throw new RangeError(`Unknown reboot view "${name}". Expected one of: ${VALID_VIEWS.join(', ')}`);
    }
    renderSeq++;
    unmountActiveView();
    setScreen(name);

    if (views.has(name)) {
      const factory = views.get(name);
      const handle = factory({
        stageEl: stageRoot,
        rootEl: uiRoot,
        campaign: state.campaign,
        shell,
        doc,
        win,
        storage: activeStorage,
        fetchJson: activeFetchJson,
        switchRuleset: activeSwitch,
        params,
        data: fullDataCache,
      });
      activeView = { name, handle: handle ?? null };
      return activeView.handle;
    }

    if (name === 'strategy' && hasCanvas2dSupport()) {
      if (isFullCampaign(state.campaign)) {
        if (!runtimeCache) {
          const seq = renderSeq;
          ensureRuntime().then(() => {
            if (destroyed || seq !== renderSeq || state.screen !== 'strategy') return;
            runtimeCache.rebindCampaignHooks(state.campaign);
            openView('strategy', params);
          }).catch(() => {});
          renderViewPlaceholder(name);
          return null;
        }
        const handle = runtimeCache.createStrategyWorkspace({
          stageEl: stageRoot,
          rootEl: uiRoot,
          campaign: state.campaign,
          shell,
          doc,
          win,
          storage: activeStorage,
          fetchJson: activeFetchJson,
          switchRuleset: activeSwitch,
          params,
          data: fullDataCache,
        });
        activeView = { name, handle: handle ?? null };
        return activeView.handle;
      }

      const handle = createStrategy2d({
        stageEl: stageRoot,
        rootEl: uiRoot,
        campaign: state.campaign,
        shell,
        doc,
        win,
        storage: activeStorage,
        fetchJson: activeFetchJson,
        switchRuleset: activeSwitch,
        params,
        data: fullDataCache,
      });
      activeView = { name, handle: handle ?? null };
      return activeView.handle;
    }

    const runtimeViewFactory = (name === 'war' && params?.field)
      ? 'createWar2d'
      : (name === 'tactical' && params?.tactical)
        ? 'createTactical2d'
        : (name === 'duel' && params?.duel)
          ? 'createDuel2d'
          : null;

    if (runtimeViewFactory && hasCanvas2dSupport()) {
      if (!runtimeCache) {
        const seq = renderSeq;
        ensureRuntime().then(() => {
          if (destroyed || seq !== renderSeq || state.screen !== name) return;
          runtimeCache.rebindCampaignHooks(state.campaign);
          openView(name, params);
        }).catch(() => {});
        renderViewPlaceholder(name);
        return null;
      }
      const handle = runtimeCache[runtimeViewFactory]({
        stageEl: stageRoot,
        rootEl: uiRoot,
        campaign: state.campaign,
        shell,
        doc,
        win,
        storage: activeStorage,
        fetchJson: activeFetchJson,
        switchRuleset: activeSwitch,
        params,
        data: fullDataCache,
      });
      activeView = { name, handle: handle ?? null };
      return activeView.handle;
    }

    renderViewPlaceholder(name);
    return null;
  }

  async function startNewGame(opts = {}) {
    if (destroyed) return null;
    const [scenario, fullData] = await Promise.all([
      ensureScenario(),
      ensureFullData(),
    ]);
    if (destroyed) return null;

    let campaign;
    if (fullData) {
      const rt = await ensureRuntime();
      if (destroyed) return null;
      const pick = (opts.factionKey
        ? scenario.factions.find((f) => f.key === opts.factionKey)
        : scenario.factions.find((f) => f.id === (opts.factionId ?? state.selectedFactionId)))
        ?? scenario.factions[0];
      const seed = Number.isInteger(opts.seed) ? opts.seed : 18901;
      const difficulty = opts.difficulty ?? state.difficulty;
      const ageless = Boolean(opts.ageless ?? state.ageless);
      const noWarDeath = Boolean(opts.noWarDeath ?? state.noWarDeath);
      campaign = rt.createRebootCampaign(fullData, {
        playerFactionId: pick.id,
        difficulty,
        ageless,
        noBattleDeath: noWarDeath,
        seed,
      });
      campaign.player = pick.id;
      campaign.playerFactionKey = pick.key;
      campaign.playerRulerKey = pick.rulerKey;
      campaign.playerColor = pick.color;
      campaign.difficulty = difficulty;
      campaign.options.noWarDeath = noWarDeath;
    } else {
      campaign = buildCampaign(scenario, opts);
    }

    state.campaign = campaign;
    state.selectedFactionId = campaign.player;
    openView('strategy', { fresh: true });
    return campaign;
  }

  function registerView(name, factory) {
    if (!VALID_VIEW_SET.has(name)) {
      throw new RangeError(`Unknown reboot view "${name}". Expected one of: ${VALID_VIEWS.join(', ')}`);
    }
    if (typeof factory !== 'function') {
      throw new TypeError(`View factory for "${name}" must be a function`);
    }
    views.set(name, factory);
    if (!destroyed && state.screen === name && state.campaign) {
      openView(name);
    }
    return () => {
      if (views.get(name) === factory) views.delete(name);
    };
  }

  function getState() {
    return {
      ruleset: RULESET_ID,
      no3d: true,
      screen: state.screen,
      selectedFactionId: state.selectedFactionId,
      difficulty: state.difficulty,
      campaign: state.campaign,
      registeredViews: [...views.keys()],
      locale: locale(),
    };
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    renderSeq++;
    win?.removeEventListener?.('resize', onViewportMetrics);
    win?.removeEventListener?.('orientationchange', onViewportMetrics);
    win?.removeEventListener?.('pointerdown', tryLockLandscape);
    if (safeProbe?.parentNode) safeProbe.parentNode.removeChild(safeProbe);
    safeProbe = null;
    if (rotateGuardEl?.parentNode) rotateGuardEl.parentNode.removeChild(rotateGuardEl);
    unmountActiveView();
    state.campaign = null;
    state.screen = null;
    if (win) {
      if (win.__rebootShell === shell) delete win.__rebootShell;
      if (win.__game?.shell === shell) delete win.__game;
    }
  }

  const shell = {
    ruleset: RULESET_ID,
    no3d: true,
    registerView,
    hasView: (name) => views.has(name) || ((name === 'strategy' || name === 'war' || name === 'tactical' || name === 'duel') && hasCanvas2dSupport()),
    openView,
    openTitle,
    openSetup,
    startNewGame,
    refreshChrome: refreshRotateGuard,
    switchRuleset: (target) => activeSwitch(target),
    setCampaign: (rec) => {
      if (!rec || typeof rec !== 'object') return false;
      runtimeCache?.rebindCampaignHooks?.(rec);
      if (!Number.isInteger(rec.player) && Number.isInteger(rec.playerFactionId)) rec.player = rec.playerFactionId;
      if (!Number.isInteger(rec.playerFactionId) && Number.isInteger(rec.player)) rec.playerFactionId = rec.player;
      state.campaign = rec;
      state.selectedFactionId = rec.player ?? state.selectedFactionId;
      return true;
    },
    saveAuto: (rec = state.campaign) => (rec ? saveAuto(rec, activeStorage) : false),
    getState,
    destroy,
  };

  if (win) {
    win.__rebootShell = shell;
    win.__game = {
      ruleset: RULESET_ID,
      no3d: true,
      get mode() { return doc?.body?.dataset?.screen ?? state.screen; },
      get g() { return state.campaign; },
      shell,
    };
  }

  openTitle();
  return shell;
}

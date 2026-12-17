// Interactive Mechanics & Content Verification Lab driven directly by real src/core/reboot/ and data/reboot/ files.
// Builds control DOM once per tab/language switch and updates readouts in place so range dragging & search typing stay smooth.
import { t, locale, setLocale } from '../core/i18n.js';
import {
  RULESET_ID, SCHEMA_VERSION, QUAL_CAPS, BASE_STAT_MAX,
  createRng, clampBaseStat, effectiveStat, previewCheck, resolveCheck, rollSpread,
} from '../core/reboot/ruleset.js';
import {
  REBOOT_SAVE_PREFIX, createMemoryStorage, inspectRebootSave, inspectClassicImport,
  saveSlot, loadSlot,
} from '../core/reboot/save.js';
import {
  STAT_KEYS, createOfficerState, qualCapOf, effStat,
  awardDomesticAction, awardBattleAction, resetMonthlyCounters, resetBattleCounters,
  computeLoyaltyCap, rewardOfficer, canDeploy, applyBattleWound, tickMonthlyHealth, treatAtClinic,
} from '../core/reboot/officer.js';
import {
  FIELD_W, FIELD_H, TACTICAL_W, TACTICAL_H, APPROACH_DIRS,
  generateFieldMap, generateTacticalMap, verifyFieldConnectivity,
} from '../core/reboot/mapgen.js';
import {
  ITEM_SLOTS, initArtifactState, getOfficerEquippedItems, getOfficerEffects,
  getCityVault, getHiddenCityArtifacts, buyStandardItem, equipArtifact, unequipArtifact,
  discoverHiddenArtifact, validateArtifactInvariants,
} from '../core/reboot/items.js';
import {
  OFFICE_RANKS, countFormalCities, getFactionOfficeSummary, troopCap,
  bindOfficeEquipmentHook, resetMonthlyOfficeChanges, appointOffice, reclaimExcessOffices,
} from '../core/reboot/office.js';
import {
  developCity, conscript, searchCity, tradeRice, estimateCityUpkeep, maxConscriptableManpower, getCityGovernor,
} from '../core/reboot/domestic.js';
import { createRebootCampaign, advanceMonth } from '../core/reboot/campaign.js';
import { setCityDelegation, runFactionDelegation } from '../core/reboot/delegation.js';
import { areAllied, previewAlly, proposeAlliance, breakAlliance, previewAlienate, alienateOfficer, previewEntice, enticeOfficer } from '../core/reboot/diplomacy.js';
import { computeMobilityPool, computeDailyRice, totalSideTroops, previewStrategy, castStrategy, endFieldTurn, snapshotField, restoreField } from '../core/reboot/field.js';
import { launchSortie } from '../core/reboot/warcore.js';
import * as ClassicGame from '../core/game.js';

const initLang = new URLSearchParams(location.search).get('lang');
if (initLang === 'en' || initLang === 'zh-Hans') setLocale(initLang);

const el = (tag, attrs = {}, ...kids) => {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
    else if (k === 'class') n.className = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(n.style, v);
    else n.setAttribute(k, v === true ? '' : String(v));
  }
  for (const k of kids.flat()) if (k != null && k !== false) n.append(k instanceof Node ? k : document.createTextNode(String(k)));
  return n;
};

const urlTab = new URLSearchParams(location.search).get('tab');
const state = {
  tab: ['ruleset', 'content', 'officer', 'items', 'office', 'domestic', 'diplomacy', 'field', 'mapgen'].includes(urlTab) ? urlTab : 'ruleset',
  atkMain: 140, atkSub: 100, defMain: 80, defSub: 80,
  atkLuck: 90, defLuck: 90, base: 0, mod: 0, priorUses: 0, scale: 2, seed: 20261216,
  mc: null,
  qual: 'S', rawBase: 148, stdBonus: 6, artifactBonus: 26,
  saveResult: null,
  // Content inspector state
  content: null,
  contentErr: null,
  contentSub: 'officers',
  query: '',
  filterFaction: 'all',
  filterSlot: 'all',
  passOnly: false,
  // Officer sandbox state (T-005)
  officerKey: 'guan_yu',
  officerSim: null,
  officerMonth: 0,
  officerLog: '',
  // Mapgen preview state (T-010)
  mapCityId: 3, // default: Hulao Pass to showcase chokepoint immediately
  mapApproach: 'E',
  // Items sandbox state (T-006)
  itemsGame: null,
  itemsOfficerKey: 'lv_bu',
  itemsLog: '',
  // Office sandbox state (T-007)
  officeGame: null,
  officeFactionId: 4, // Liu Bei default to showcase Guan Yu overflow & small-ruler subsidy
  officeLog: '',
  // Domestic & Campaign sandbox state (T-008)
  domGame: null,
  domCityId: 13, // Cao Cao's Yan Zhou (major seat + >=110 pol governor => 3 DP)
  domLog: '',
  // Delegation & Diplomacy sandbox state (T-009)
  dipGame: null,
  dipLog: '',
  // Field Battle sandbox state (T-011)
  fldGame: null,
  fldBattle: null,
  fldLog: '',
};

const PRESETS = [
  { key: 'preset_equal',   vals: { atkMain: 100, atkSub: 100, defMain: 100, defSub: 100, atkLuck: 90, defLuck: 90, base: 0, mod: 0, priorUses: 0, scale: 2 } },
  { key: 'preset_duel',    vals: { atkMain: 174, atkSub: 110, defMain: 160, defSub: 117, atkLuck: 50, defLuck: 74, base: 0, mod: 0, priorUses: 0, scale: 2 } },
  { key: 'preset_strat',   vals: { atkMain: 168, atkSub: 125, defMain: 142, defSub: 118, atkLuck: 84, defLuck: 128, base: 0, mod: 0, priorUses: 0, scale: 2 } },
  { key: 'preset_extreme', vals: { atkMain: 170, atkSub: 100, defMain: 0,   defSub: 0,   atkLuck: 90, defLuck: 90, base: 0, mod: 0, priorUses: 0, scale: 2 } },
  { key: 'preset_luck',    vals: { atkMain: 100, atkSub: 100, defMain: 100, defSub: 100, atkLuck: 150, defLuck: 40, base: 0, mod: 0, priorUses: 0, scale: 2 } },
  { key: 'preset_repeat',  vals: { atkMain: 168, atkSub: 120, defMain: 142, defSub: 118, atkLuck: 84, defLuck: 128, base: 0, mod: 0, priorUses: 3, scale: 2 } },
];

const refs = {
  sliders: new Map(), seedInput: null, formulaEl: null, mcWrap: null,
  qualSelect: null, capFormulaEl: null, barBase: null, barStd: null, barArt: null, barCapLine: null, bar150Line: null,
  saveLogEl: null,
  contentTableWrap: null, contentCountEl: null,
};

async function ensureContentLoaded() {
  if (state.content || state.contentErr) return;
  try {
    const load = (p) => fetch(`data/reboot/${p}`, { cache: 'no-store' }).then((r) => {
      if (!r.ok) throw new Error(`${p}: HTTP ${r.status}`);
      return r.json();
    });
    const [meta, provinces, cities, factions, officers, items, relations, scenario] = await Promise.all([
      load('meta.json'), load('provinces.json'), load('cities.json'),
      load('factions.json'), load('officers.json'), load('items.json'), load('relations.json'),
      load('scenarios/189_coalition.json'),
    ]);
    state.content = { meta, provinces, cities, factions, officers, items, relations, scenario };
  } catch (err) {
    state.contentErr = err?.message || String(err);
  }
  if (state.tab === 'content' || state.tab === 'officer' || state.tab === 'items' || state.tab === 'office' || state.tab === 'domestic' || state.tab === 'diplomacy' || state.tab === 'field' || state.tab === 'mapgen') mount();
}

function computeMonteCarlo() {
  const N = 10000;
  const rng = createRng(state.seed);
  const lowRefRng = createRng(state.seed);
  let hits = 0, crits = 0, fumbles = 0, decisive = 0, spreadSum = 0, lowSpreadSum = 0;
  for (let i = 0; i < N; i++) {
    const r = resolveCheck({ ...state, rng });
    if (r.success) hits++;
    if (r.crit) crits++;
    if (r.fumble) fumbles++;
    if (r.success && r.decisive) decisive++;
    spreadSum += rollSpread(rng, 10, 30, { atkLuck: state.atkLuck, defLuck: state.defLuck });
    lowSpreadSum += rollSpread(lowRefRng, 10, 30, { atkLuck: 40, defLuck: 150 });
  }
  state.mc = {
    hitPct: ((hits / N) * 100).toFixed(2),
    condCritPct: hits ? ((crits / hits) * 100).toFixed(2) : '0.00',
    allCritPct: ((crits / N) * 100).toFixed(2),
    fumblePct: ((fumbles / N) * 100).toFixed(2),
    decisivePct: ((decisive / N) * 100).toFixed(2),
    spreadAvg: (spreadSum / N).toFixed(2),
    lowSpreadAvg: (lowSpreadSum / N).toFixed(2),
  };
}

function updateRulesetReadouts() {
  const prev = previewCheck(state);
  const b = prev.breakdown;
  const fmtSigned = (n) => (n >= 0 ? `+${n}` : `${n}`);

  for (const [prop, { input, valEl }] of refs.sliders) {
    if (Number(input.value) !== state[prop]) input.value = String(state[prop]);
    valEl.textContent = String(state[prop]);
  }
  if (refs.seedInput && Number(refs.seedInput.value) !== state.seed) refs.seedInput.value = String(state.seed);
  if (refs.qualSelect) refs.qualSelect.value = state.qual;

  refs.formulaEl.textContent = t('reboot_lab.formula_line', {
    base: fmtSigned(b.base), main: fmtSigned(b.mainDiff), sub: fmtSigned(b.subDiff),
    mod: fmtSigned(b.mod), rep: fmtSigned(b.repeatMod), scale: b.scale, raw: prev.rawP, p: prev.p,
  });

  if (state.mc) {
    refs.mcWrap.replaceChildren(
      el('div', { class: 'metric' }, el('div', { class: 'k' }, t('reboot_lab.metric_hit', { p: prev.p })), el('div', { class: 'v' }, `${state.mc.hitPct}%`)),
      el('div', { class: 'metric' }, el('div', { class: 'k' }, t('reboot_lab.metric_crit')), el('div', { class: 'v' }, `${state.mc.condCritPct}% / ${state.mc.allCritPct}%`)),
      el('div', { class: 'metric' }, el('div', { class: 'k' }, t('reboot_lab.metric_decisive')), el('div', { class: 'v' }, `${state.mc.decisivePct}%`)),
      el('div', { class: 'metric' }, el('div', { class: 'k' }, t('reboot_lab.metric_fumble')), el('div', { class: 'v' }, `${state.mc.fumblePct}%`)),
      el('div', { class: 'metric' }, el('div', { class: 'k' }, t('reboot_lab.metric_spread', { low: state.mc.lowSpreadAvg })), el('div', { class: 'v' }, state.mc.spreadAvg)),
    );
  } else {
    refs.mcWrap.replaceChildren();
  }

  const baseClamped = clampBaseStat(state.rawBase, state.qual);
  const withStd = Math.min(BASE_STAT_MAX, baseClamped + state.stdBonus);
  const eff = effectiveStat(baseClamped, { stdBonus: state.stdBonus, artifactBonus: state.artifactBonus });
  const maxAxis = 200;
  const qualCap = QUAL_CAPS[state.qual];

  refs.capFormulaEl.textContent = t('reboot_lab.stat_result', { base: baseClamped, cap: qualCap, withStd, eff })
    + (eff > BASE_STAT_MAX ? ` ${t('reboot_lab.stat_result_break', { over: eff - BASE_STAT_MAX })}` : '');
  refs.barBase.style.width = `${(baseClamped / maxAxis) * 100}%`;
  refs.barStd.style.left = `${(baseClamped / maxAxis) * 100}%`;
  refs.barStd.style.width = `${((withStd - baseClamped) / maxAxis) * 100}%`;
  refs.barArt.style.left = `${(withStd / maxAxis) * 100}%`;
  refs.barArt.style.width = `${((eff - withStd) / maxAxis) * 100}%`;
  refs.barCapLine.style.left = `${(qualCap / maxAxis) * 100}%`;
  refs.bar150Line.style.left = `${(BASE_STAT_MAX / maxAxis) * 100}%`;

  if (state.saveResult) {
    refs.saveLogEl.replaceChildren(
      el('span', { class: `badge ${state.saveResult.kind === 'ok' ? 'ok' : 'refuse'}` }, t(state.saveResult.kind === 'ok' ? 'reboot_lab.pass_tag' : 'reboot_lab.refuse_tag')),
      state.saveResult.text,
    );
  } else {
    refs.saveLogEl.textContent = '—';
  }
}

function runSaveTest(kind) {
  const mem = createMemoryStorage();
  const sampleReboot = {
    ruleset: RULESET_ID, schemaVersion: SCHEMA_VERSION, year: 189, month: 0, player: 0, seed: 1,
    cities: [{ id: 0, faction: 0, officers: [0] }], factions: [{ id: 0, ruler: 0 }], officers: [{ id: 0 }],
  };
  const sampleClassic = {
    version: 2, year: 189, month: 0, player: 4,
    cities: Array.from({ length: 30 }, (_, id) => ({ id, faction: 7, officers: [] })),
    factions: [{ id: 0, ruler: 0 }], officers: [{ id: 0, war: 70, int: 50 }],
  };
  if (kind === 'classic_in_reboot') {
    const res = inspectRebootSave(JSON.stringify(sampleClassic));
    state.saveResult = { kind: 'refuse', text: `[${res.code}] ${res.message}` };
  } else if (kind === 'reboot_in_classic') {
    const res = inspectClassicImport(JSON.stringify(sampleReboot));
    const upgraded = ClassicGame.upgrade(sampleReboot);
    state.saveResult = { kind: 'refuse', text: `[${res.code}, ClassicGame.upgrade=${String(upgraded)}] ${res.message}` };
  } else if (kind === 'future_schema') {
    const res = inspectRebootSave(JSON.stringify({ ...sampleReboot, schemaVersion: SCHEMA_VERSION + 1 }));
    state.saveResult = { kind: 'refuse', text: `[${res.code}] ${res.message}` };
  } else if (kind === 'corrupt_fallback') {
    saveSlot(sampleReboot, 1, mem);
    saveSlot({ ...sampleReboot, year: 190 }, 1, mem);
    mem.setItem(`${REBOOT_SAVE_PREFIX}:1`, '{corrupted');
    const rec = loadSlot(1, mem);
    state.saveResult = { kind: 'ok', text: t('reboot_lab.save_restored', { year: rec?.year ?? 'N/A' }) };
  }
  updateRulesetReadouts();
}

function makeSlider(labelKey, prop, min, max, step = 1, clearMc = true) {
  const valEl = el('span', { class: 'ctrl-val' }, state[prop]);
  const input = el('input', {
    type: 'range', min, max, step, value: state[prop],
    oninput: (e) => {
      state[prop] = Number(e.target.value);
      if (clearMc) state.mc = null;
      updateRulesetReadouts();
    },
  });
  refs.sliders.set(prop, { input, valEl });
  return el('div', { class: 'ctrl' },
    el('div', { class: 'ctrl-row' }, el('span', {}, t(`reboot_lab.${labelKey}`)), valEl),
    input,
  );
}

function renderContentTable() {
  const d = state.content;
  if (!d || !refs.contentTableWrap) return;
  const q = state.query.trim().toLowerCase();
  const facName = (id) => (id < 0 ? t('reboot_lab.data_unowned') : t(`reboot_factions.${d.factions[id].key}`));
  const cityName = (id) => (id < 0 || !d.cities[id] ? '—' : t(`reboot_cities.${d.cities[id].key}`));
  const provName = (id) => t(`reboot_provinces.${d.provinces[id].key}`);
  const offName = (id) => t(`reboot_officers.${d.officers[id].key}`);
  const officeName = (rank) => t(`reboot_offices.${d.meta.officeRanks[rank]?.rankKey ?? 'none'}`);
  const armyLabel = (a) => t(`reboot_lab.enum_army_${a}`);
  const tierLabel = (tr) => t(`reboot_lab.enum_tier_${tr}`);
  const terrainLabel = (tr) => t(`reboot_lab.enum_terrain_${tr}`);
  const slotLabel = (s) => t(`reboot_lab.enum_slot_${s}`);

  let headers = [];
  let rows = [];
  let total = 0;

  if (state.contentSub === 'officers') {
    total = d.officers.length;
    headers = [t('reboot_lab.data_col_name'), t('reboot_lab.data_col_faction'), t('reboot_lab.data_col_city'), t('reboot_lab.data_col_army'), t('reboot_lab.data_col_stats'), t('reboot_lab.data_col_office')];
    const filtered = d.officers.filter((o) => {
      if (state.filterFaction !== 'all' && String(o.initFaction) !== state.filterFaction) return false;
      if (!q) return true;
      return `${o.key} ${offName(o.id)} ${cityName(o.initCity)} ${facName(o.initFaction)}`.toLowerCase().includes(q);
    });
    rows = filtered.map((o) => {
      const statCell = el('td', { class: 'mono' },
        ...['war', 'lead', 'int', 'pol', 'cha', 'luck'].flatMap((k, idx) => [
          idx ? ' / ' : '',
          el('span', { class: `qual-${o.qual[k]}` }, `${o.base[k]}(${o.qual[k]})`),
        ]),
      );
      return el('tr', {},
        el('td', {}, offName(o.id), ' ', el('small', { style: { color: '#798399' } }, o.key)),
        el('td', {}, o.initFaction >= 0 ? el('span', { class: 'swatch', style: { background: d.factions[o.initFaction].color } }) : null, facName(o.initFaction)),
        el('td', {}, cityName(o.initCity)),
        el('td', {}, armyLabel(o.army)),
        statCell,
        el('td', { class: 'mono' }, `${officeName(o.initOfficeRank)} · ${o.initSoldiers}/${o.initTroopCap}`),
      );
    });
  } else if (state.contentSub === 'cities') {
    total = d.cities.length;
    headers = [t('reboot_lab.data_col_name'), t('reboot_lab.data_col_prov'), t('reboot_lab.data_col_tier'), t('reboot_lab.data_col_faction'), t('reboot_lab.data_col_econ'), t('reboot_lab.data_col_roads')];
    const filtered = d.cities.filter((c) => {
      if (state.passOnly && !c.isPass) return false;
      if (state.filterFaction !== 'all' && String(c.init.faction) !== state.filterFaction) return false;
      if (!q) return true;
      return `${c.key} ${cityName(c.id)} ${provName(c.province)} ${facName(c.init.faction)}`.toLowerCase().includes(q);
    });
    rows = filtered.map((c) => el('tr', {},
      el('td', {}, c.isPass ? el('span', { class: 'badge pass' }, t('reboot_lab.data_pass_badge')) : null, cityName(c.id)),
      el('td', {}, provName(c.province)),
      el('td', {}, `${tierLabel(c.tier)} / ${terrainLabel(c.terrain)}`),
      el('td', {}, c.init.faction >= 0 ? el('span', { class: 'swatch', style: { background: d.factions[c.init.faction].color } }) : null, facName(c.init.faction)),
      el('td', { class: 'mono' }, `${c.init.commerce}/${c.init.agriculture}/${c.init.defense}`),
      el('td', {}, c.roads.map((r) => cityName(r)).join(', ')),
    ));
  } else if (state.contentSub === 'items') {
    total = d.items.length;
    headers = [t('reboot_lab.data_col_name'), t('reboot_lab.data_col_slot'), t('reboot_lab.data_col_bonus'), t('reboot_lab.data_col_owner')];
    const filtered = d.items.filter((it) => {
      if (state.filterSlot !== 'all' && it.slot !== state.filterSlot) return false;
      if (!q) return true;
      const ownerStr = it.ownerType === 'officer' ? offName(it.ownerTarget) : it.ownerTarget != null ? cityName(it.ownerTarget) : t('reboot_lab.data_owner_shop', { price: it.price });
      return `${it.key} ${t(`reboot_items.${it.key}`)} ${slotLabel(it.slot)} ${tierLabel(it.tier)} ${ownerStr}`.toLowerCase().includes(q);
    });
    rows = filtered.map((it) => {
      const statsStr = Object.entries(it.stats).filter(([, v]) => v > 0).map(([k, v]) => `${k}+${v}`).join(' ');
      const effStr = it.effect && it.effect !== 'none' ? ` · ${t(`reboot_item_effects.${it.effect}`)}` : '';
      const ownerStr = it.ownerType === 'shop' ? t('reboot_lab.data_owner_shop', { price: it.price })
        : it.ownerType === 'officer' ? offName(it.ownerTarget)
        : it.ownerType === 'vault' ? t('reboot_lab.data_owner_vault', { city: cityName(it.ownerTarget) })
        : t('reboot_lab.data_owner_hidden', { city: cityName(it.ownerTarget) });
      const tierCls = it.tier === 'standard' ? 'std' : it.tier;
      return el('tr', {},
        el('td', {}, t(`reboot_items.${it.key}`)),
        el('td', {}, el('span', { class: `badge ${tierCls}` }, tierLabel(it.tier)), slotLabel(it.slot)),
        el('td', { class: 'mono' }, `${statsStr}${effStr}`),
        el('td', {}, ownerStr),
      );
    });
  } else if (state.contentSub === 'relations') {
    total = d.relations.length;
    headers = [t('reboot_lab.data_col_pair'), t('reboot_lab.data_col_type'), t('reboot_lab.data_col_loy_mod')];
    const filtered = d.relations.filter((r) => {
      if (!q) return true;
      return `${offName(r.a)} ${offName(r.b)} ${r.aKey} ${r.bKey} ${r.type}`.toLowerCase().includes(q);
    });
    rows = filtered.map((r) => el('tr', {},
      el('td', {}, `${offName(r.a)} ↔ ${offName(r.b)}`),
      el('td', {}, t(`reboot_relations.${r.type}`)),
      el('td', { class: 'mono' }, r.loyaltyMod >= 0 ? `+${r.loyaltyMod}` : String(r.loyaltyMod)),
    ));
  } else if (state.contentSub === 'factions') {
    total = d.factions.length;
    headers = [
      t('reboot_lab.data_col_faction'), t('reboot_lab.data_col_ruler'),
      t('reboot_lab.data_col_formal_pass'), t('reboot_lab.data_col_start_officers'),
      t('reboot_lab.data_col_soldiers'), t('reboot_lab.data_col_gold_rice'),
    ];
    rows = d.factions.map((f) => {
      const fCities = d.cities.filter((c) => c.init.faction === f.id);
      const formal = fCities.filter((c) => !c.isPass).length;
      const pass = fCities.length - formal;
      const fOffs = d.officers.filter((o) => o.initFaction === f.id && o.entryMode === 'starting');
      const soldiers = fOffs.reduce((s, o) => s + o.initSoldiers, 0);
      const cap = fOffs.reduce((s, o) => s + o.initTroopCap, 0);
      const gold = fCities.reduce((s, c) => s + c.init.gold, 0);
      const rice = fCities.reduce((s, c) => s + c.init.rice, 0);
      return el('tr', {},
        el('td', {}, el('span', { class: 'swatch', style: { background: f.color } }), t(`reboot_factions.${f.key}`)),
        el('td', {}, offName(f.ruler)),
        el('td', { class: 'mono' }, `${formal} / ${pass}`),
        el('td', { class: 'mono' }, String(fOffs.length)),
        el('td', { class: 'mono' }, `${soldiers} / ${cap}`),
        el('td', { class: 'mono' }, `${gold} / ${rice}`),
      );
    });
  }

  refs.contentCountEl.textContent = t('reboot_lab.data_showing', { shown: rows.length, total });
  refs.contentTableWrap.replaceChildren(
    el('table', { class: 'lab-table' },
      el('thead', {}, el('tr', {}, ...headers.map((h) => el('th', {}, h)))),
      el('tbody', {}, ...rows),
    ),
  );
}

function buildRulesetCards() {
  refs.sliders.clear();
  refs.seedInput = el('input', {
    type: 'number', value: state.seed, step: 1,
    oninput: (e) => { state.seed = Number(e.target.value) || 0; state.mc = null; updateRulesetReadouts(); },
  });
  refs.formulaEl = el('div', { class: 'formula' });
  refs.mcWrap = el('div', { class: 'metrics' });

  const cardCheck = el('section', { class: 'lab-card' },
    el('h2', {}, t('reboot_lab.card_check_title')),
    el('div', { class: 'presets' },
      ...PRESETS.map((p) => el('button', {
        class: 'btn',
        onclick: () => { Object.assign(state, p.vals); computeMonteCarlo(); updateRulesetReadouts(); },
      }, t(`reboot_lab.${p.key}`))),
    ),
    el('div', { class: 'grid2' },
      makeSlider('atk_main', 'atkMain', 0, 200),
      makeSlider('def_main', 'defMain', 0, 200),
      makeSlider('atk_sub', 'atkSub', 0, 200),
      makeSlider('def_sub', 'defSub', 0, 200),
      makeSlider('atk_luck', 'atkLuck', 30, 180),
      makeSlider('def_luck', 'defLuck', 30, 180),
      makeSlider('base_offset', 'base', -30, 30),
      makeSlider('mod', 'mod', -60, 60),
      makeSlider('prior_uses', 'priorUses', 0, 4),
      makeSlider('scale', 'scale', 1, 4, 0.5),
      el('div', { class: 'ctrl' }, el('div', { class: 'ctrl-row' }, el('span', {}, t('reboot_lab.seed'))), refs.seedInput),
    ),
    refs.formulaEl,
    el('div', { class: 'presets' },
      el('button', { class: 'btn primary', onclick: () => { computeMonteCarlo(); updateRulesetReadouts(); } }, t('reboot_lab.btn_run_mc')),
    ),
    refs.mcWrap,
  );

  refs.qualSelect = el('select', {
    onchange: (e) => { state.qual = e.target.value; updateRulesetReadouts(); },
  }, ...Object.entries(QUAL_CAPS).map(([q, cap]) => el('option', { value: q, selected: state.qual === q }, `${q} (${cap})`)));
  refs.capFormulaEl = el('div', { class: 'formula' });
  refs.barBase = el('div', { class: 'bar-base' });
  refs.barStd = el('div', { class: 'bar-std' });
  refs.barArt = el('div', { class: 'bar-art' });
  refs.barCapLine = el('div', { class: 'bar-cap-line' });
  refs.bar150Line = el('div', { class: 'bar-150-line' });

  const cardCap = el('section', { class: 'lab-card' },
    el('h2', {}, t('reboot_lab.card_cap_title')),
    el('div', { class: 'grid2' },
      el('div', { class: 'ctrl' }, el('div', { class: 'ctrl-row' }, el('span', {}, t('reboot_lab.stat_qual'))), refs.qualSelect),
      makeSlider('stat_base_in', 'rawBase', 0, 160, 1, false),
      makeSlider('stat_std', 'stdBonus', 0, 10, 1, false),
      makeSlider('stat_artifact', 'artifactBonus', 0, 40, 1, false),
    ),
    refs.capFormulaEl,
    el('div', { class: 'bar-wrap' }, refs.barBase, refs.barStd, refs.barArt, refs.barCapLine, refs.bar150Line),
  );

  refs.saveLogEl = el('div', { class: 'save-log' });
  const cardSave = el('section', { class: 'lab-card' },
    el('h2', {}, t('reboot_lab.card_save_title')),
    el('p', { style: { margin: '0 0 10px', fontSize: '13px', color: '#9aa7bd' } }, t('reboot_lab.save_hint')),
    el('div', { class: 'presets' },
      el('button', { class: 'btn', onclick: () => runSaveTest('classic_in_reboot') }, t('reboot_lab.btn_classic_in_reboot')),
      el('button', { class: 'btn', onclick: () => runSaveTest('reboot_in_classic') }, t('reboot_lab.btn_reboot_in_classic')),
      el('button', { class: 'btn', onclick: () => runSaveTest('future_schema') }, t('reboot_lab.btn_future_schema')),
      el('button', { class: 'btn', onclick: () => runSaveTest('corrupt_fallback') }, t('reboot_lab.btn_corrupt_fallback')),
    ),
    refs.saveLogEl,
  );
  return [cardCheck, cardCap, cardSave];
}

function buildContentCard() {
  if (state.contentErr) {
    return [el('section', { class: 'lab-card' }, el('p', {}, t('reboot_lab.data_load_err', { msg: state.contentErr })))];
  }
  if (!state.content) {
    ensureContentLoaded();
    return [el('section', { class: 'lab-card' }, el('p', {}, t('reboot_lab.data_loading')))];
  }
  const d = state.content;
  const passes = d.cities.filter((c) => c.isPass).length;
  const stdCount = d.items.filter((i) => i.system === 'standard').length;
  const artCount = d.items.length - stdCount;
  const subtabs = [
    ['officers', 'data_officers'], ['cities', 'data_cities'],
    ['items', 'data_items'], ['relations', 'data_relations'], ['factions', 'data_factions'],
  ];

  const searchInput = el('input', {
    type: 'search', value: state.query, placeholder: t('reboot_lab.data_search_ph'),
    oninput: (e) => { state.query = e.target.value; renderContentTable(); },
  });
  const factionSelect = (state.contentSub === 'officers' || state.contentSub === 'cities')
    ? el('select', { onchange: (e) => { state.filterFaction = e.target.value; renderContentTable(); } },
        el('option', { value: 'all', selected: state.filterFaction === 'all' }, `${t('reboot_lab.data_col_faction')}: ${t('reboot_lab.data_all')}`),
        el('option', { value: '-1', selected: state.filterFaction === '-1' }, t('reboot_lab.data_unowned')),
        ...d.factions.map((f) => el('option', { value: String(f.id), selected: state.filterFaction === String(f.id) }, t(`reboot_factions.${f.key}`))),
      )
    : null;
  const slotSelect = state.contentSub === 'items'
    ? el('select', { onchange: (e) => { state.filterSlot = e.target.value; renderContentTable(); } },
        el('option', { value: 'all', selected: state.filterSlot === 'all' }, `${t('reboot_lab.data_col_slot')}: ${t('reboot_lab.data_all')}`),
        ...['weapon', 'armor', 'mount', 'book', 'relic'].map((s) => el('option', { value: s, selected: state.filterSlot === s }, t(`reboot_lab.enum_slot_${s}`))),
      )
    : null;
  const passToggle = state.contentSub === 'cities'
    ? el('button', {
        class: `btn ${state.passOnly ? 'primary' : ''}`,
        onclick: () => { state.passOnly = !state.passOnly; mount(); },
      }, t('reboot_lab.data_pass_only'))
    : null;

  refs.contentCountEl = el('span', { class: 'filter-count' });
  refs.contentTableWrap = el('div', { class: 'table-scroll' });

  const card = el('section', { class: 'lab-card' },
    el('div', { class: 'formula', style: { marginTop: '0' } }, t('reboot_lab.data_summary', {
      cities: d.cities.length, passes, provinces: d.provinces.length,
      factions: d.factions.length, officers: d.officers.length,
      items: d.items.length, std: stdCount, art: artCount, rels: d.relations.length,
    })),
    el('div', { class: 'subtabs' },
      ...subtabs.map(([id, key]) => el('button', {
        class: `btn ${state.contentSub === id ? 'primary' : ''}`,
        onclick: () => { state.contentSub = id; mount(); },
      }, t(`reboot_lab.${key}`))),
    ),
    el('div', { class: 'filter-bar' }, searchInput, factionSelect, slotSelect, passToggle, refs.contentCountEl),
    refs.contentTableWrap,
  );
  return [card];
}

function initOfficerSim() {
  const d = state.content;
  if (!d) return null;
  const tpl = d.officers.find((o) => o.key === state.officerKey) ?? d.officers[0];
  const sim = createOfficerState(tpl, { loyalty: 78 });
  for (const it of d.items) {
    if (it.ownerType === 'officer' && it.ownerTarget === tpl.id && it.system === 'artifact') {
      sim.artifacts[it.slot] = it;
    }
  }
  state.officerSim = sim;
  state.officerMonth = 0;
  state.officerLog = '';
  return sim;
}

function buildOfficerCard() {
  if (state.contentErr) {
    return [el('section', { class: 'lab-card' }, el('p', {}, t('reboot_lab.data_load_err', { msg: state.contentErr })))];
  }
  if (!state.content) {
    ensureContentLoaded();
    return [el('section', { class: 'lab-card' }, el('p', {}, t('reboot_lab.data_loading')))];
  }
  const d = state.content;
  if (!state.officerSim || state.officerSim.key !== state.officerKey) initOfficerSim();
  const o = state.officerSim;
  const gCtx = { factions: d.factions, officers: d.officers, items: d.items, relations: d.relations };
  const capInfo = computeLoyaltyCap(gCtx, o);
  const rng = createRng(202600 + state.officerMonth);

  const pickSel = el('select', {
    onchange: (e) => { state.officerKey = e.target.value; initOfficerSim(); mount(); },
  }, ...d.officers.map((off) => el('option', { value: off.key, selected: off.key === state.officerKey }, `${t(`reboot_officers.${off.key}`)} (${off.key})`)));

  const statRows = STAT_KEYS.map((st) => {
    const baseVal = o.base[st];
    const effVal = effStat(gCtx, o, st);
    const capVal = qualCapOf(o, st);
    const bonus = effVal - baseVal;
    const grown = o.grown[st] ?? 0;
    const overStr = effVal > BASE_STAT_MAX ? ` ★+${effVal - BASE_STAT_MAX}` : '';
    return el('div', { class: 'off-stat-row' },
      el('div', { class: 'ctrl-row' },
        el('span', {}, t(`reboot_officer.stat_${st}`), ' ', el('span', { class: `qual-${o.qual[st]}` }, `[${o.qual[st]}:${capVal}]`)),
        el('span', { class: 'mono ctrl-val' }, `${baseVal}${bonus ? ` (+${bonus}) = ${effVal}` : ''}${overStr}`),
      ),
      el('div', { class: 'mono', style: { color: '#9aa7bd', marginTop: '3px' } }, `+${grown} grown · XP ${o.xp[st] ?? 0}`),
    );
  });

  const runAction = (kind) => {
    if (kind === 'dom') {
      for (let m = 0; m < 12; m++) {
        resetMonthlyCounters(o);
        awardDomesticAction(o, 'develop');
        awardDomesticAction(o, 'governor_month');
        awardDomesticAction(o, 'recruit');
        state.officerMonth++;
      }
      state.officerLog = '12m domestic -> pol/cha only (lead/war/int/luck +0)';
    } else if (kind === 'battle') {
      for (let b = 0; b < 6; b++) {
        resetBattleCounters(o);
        awardBattleAction(o, 'campaign');
        awardBattleAction(o, 'skirmish_win');
        awardBattleAction(o, 'duel');
        awardBattleAction(o, 'strategy_cast');
        state.officerMonth += 2;
      }
      state.officerLog = '6 battles -> lead/war/int/cha (pol/luck +0)';
    } else if (kind === 'reward') {
      const r = rewardOfficer(gCtx, o, 10);
      state.officerLog = `reward: +${r.applied} (mult=${r.multiplier}, loy=${r.loyalty}/${r.cap})`;
    } else if (kind === 'wound') {
      const r = applyBattleWound(o, 20, { duelHeavyHit: true, rng });
      state.officerLog = `wound: hp=${r.hp}, state=${r.health}`;
    } else if (kind === 'clinic') {
      const r = treatAtClinic(o, 500);
      state.officerLog = `clinic: treated=${r.treated} (${r.prevHealth}->${r.health}, hp ${r.prevHp}->${r.hp}, cost ${r.goldSpent}G)`;
    } else if (kind === 'tick') {
      resetMonthlyCounters(o);
      const r = tickMonthlyHealth(o, { month: state.officerMonth % 12, foughtThisMonth: false, rng });
      state.officerMonth++;
      state.officerLog = `tick month ${state.officerMonth}: ${r.prevHealth}->${r.health}, hp ${r.prevHp}->${r.hp} (${r.event})`;
    } else if (kind === 'reset') {
      initOfficerSim();
    }
    mount();
  };

  return [el('section', { class: 'lab-card' },
    el('h2', {}, t('reboot_lab.off_card_title')),
    el('div', { class: 'filter-bar' }, el('span', {}, t('reboot_lab.off_pick')), pickSel),
    el('div', { class: 'formula' }, t('reboot_lab.off_status', {
      lv: o.level,
      hp: o.hp,
      health: t(`reboot_officer.health_${o.health}`),
      deploy: canDeploy(o) ? 'YES' : 'NO',
      loy: o.loyalty,
      cap: capInfo.cap,
      rew: o.rewardsThisMonth,
    })),
    el('div', { class: 'presets' },
      el('button', { class: 'btn primary', onclick: () => runAction('dom') }, t('reboot_lab.off_btn_dom')),
      el('button', { class: 'btn primary', onclick: () => runAction('battle') }, t('reboot_lab.off_btn_battle')),
      el('button', { class: 'btn', onclick: () => runAction('reward') }, t('reboot_lab.off_btn_reward')),
      el('button', { class: 'btn', onclick: () => runAction('wound') }, t('reboot_lab.off_btn_wound')),
      el('button', { class: 'btn', onclick: () => runAction('clinic') }, t('reboot_lab.off_btn_clinic')),
      el('button', { class: 'btn', onclick: () => runAction('tick') }, t('reboot_lab.off_btn_tick')),
      el('button', { class: 'btn', onclick: () => runAction('reset') }, t('reboot_lab.off_btn_reset')),
    ),
    el('div', { class: 'off-bars' }, ...statRows),
    state.officerLog ? el('div', { class: 'save-log mono' }, state.officerLog) : null,
  )];
}

function drawGridToCanvas(canvas, grid, { cell, palette, markers = [] }) {
  const h = grid.length, w = grid[0].length;
  canvas.width = w * cell;
  canvas.height = h * cell;
  const ctx = canvas.getContext('2d');
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      ctx.fillStyle = palette[grid[y][x]] ?? '#444';
      ctx.fillRect(x * cell, y * cell, cell, cell);
      ctx.strokeStyle = 'rgba(0,0,0,0.18)';
      ctx.strokeRect(x * cell, y * cell, cell, cell);
    }
  }
  for (const m of markers) {
    ctx.fillStyle = m.color;
    ctx.beginPath();
    ctx.arc(m.x * cell + cell / 2, m.y * cell + cell / 2, cell * 0.34, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1.2;
    ctx.stroke();
  }
}

function buildMapgenCard() {
  if (state.contentErr) {
    return [el('section', { class: 'lab-card' }, el('p', {}, t('reboot_lab.data_load_err', { msg: state.contentErr })))];
  }
  if (!state.content) {
    ensureContentLoaded();
    return [el('section', { class: 'lab-card' }, el('p', {}, t('reboot_lab.data_loading')))];
  }
  const d = state.content;
  const city = d.cities[state.mapCityId] ?? d.cities[0];
  const fmap = generateFieldMap(city, { approachDir: state.mapApproach });
  const conn = verifyFieldConnectivity(fmap);
  const tmap = generateTacticalMap(city.terrain, { isCastle: !city.isPass, isPass: city.isPass, seed: fmap.seed });

  const citySel = el('select', {
    onchange: (e) => { state.mapCityId = Number(e.target.value); mount(); },
  }, ...d.cities.map((c) => el('option', { value: c.id, selected: c.id === city.id }, `${c.isPass ? '[PASS] ' : ''}${t(`reboot_cities.${c.key}`)} (${c.terrain})`)));

  const dirSel = el('select', {
    onchange: (e) => { state.mapApproach = e.target.value; mount(); },
  }, ...APPROACH_DIRS.map((dir) => el('option', { value: dir, selected: dir === state.mapApproach }, dir)));

  const fieldCanvas = el('canvas');
  const tacticalCanvas = el('canvas');
  const FIELD_PAL = { 0: '#2e6134', 1: '#c6a664', 2: '#6b9445', 3: '#2e6f95', 4: '#6e6a63', 5: '#e0a938' };
  const TACTICAL_PAL = { 0: '#6b9445', 1: '#3b3e47', 2: '#6e6a63', 3: '#4a8cb5', 4: '#1d4d70', 5: '#c78c2e' };

  drawGridToCanvas(fieldCanvas, fmap.grid, {
    cell: 18,
    palette: FIELD_PAL,
    markers: [
      ...fmap.deploy.attacker.map(([x, y]) => ({ x, y, color: '#3b82f6' })),
      ...fmap.deploy.defender.map(([x, y]) => ({ x, y, color: '#ef4444' })),
      ...fmap.villages.map((v) => ({ x: v.x, y: v.y, color: '#a855f7' })),
    ],
  });
  drawGridToCanvas(tacticalCanvas, tmap.grid, {
    cell: 20,
    palette: TACTICAL_PAL,
    markers: [
      ...tmap.attackerSpawn.slice(0, 10).map(([x, y]) => ({ x, y, color: '#3b82f6' })),
      ...tmap.defenderSpawn.slice(0, 10).map(([x, y]) => ({ x, y, color: '#ef4444' })),
    ],
  });

  const infoText = fmap.isPass
    ? t('reboot_lab.map_choke_yes', { w: fmap.chokepoint.corridorWidth, pct: Math.round(fmap.chokepoint.barrierRatio * 100) })
    : t('reboot_lab.map_choke_no', { v: fmap.villages.length });

  return [el('section', { class: 'lab-card' },
    el('div', { class: 'filter-bar' },
      el('span', {}, t('reboot_lab.map_city')), citySel,
      el('span', {}, t('reboot_lab.map_approach')), dirSel,
    ),
    el('div', { class: 'formula' },
      `${infoText} · ${t('reboot_lab.map_connect_ok', { atk: conn.reachableAttackers, def: conn.reachableDefenders })} [${FIELD_W}x${FIELD_H} / ${TACTICAL_W}x${TACTICAL_H}]`,
    ),
    el('p', { style: { margin: '0 0 8px', fontSize: '12px', color: '#9aa7bd' } }, t('reboot_lab.map_legend')),
    el('div', { class: 'map-canvases' },
      el('div', { class: 'map-box' }, el('h3', {}, t('reboot_lab.map_field_title')), fieldCanvas),
      el('div', { class: 'map-box' }, el('h3', {}, t('reboot_lab.map_tactical_title', { terrain: city.isPass ? 'pass' : city.terrain })), tacticalCanvas),
    ),
  )];
}

function initItemsSandbox() {
  const d = state.content;
  if (!d) return null;
  const g = {
    inBattle: false,
    activeBattle: null,
    cities: d.cities.map((c) => ({ ...c, faction: c.init.faction, gold: c.init.gold, rice: c.init.rice, facilities: { ...c.facilities } })),
    factions: d.factions.map((f) => ({ ...f })),
    officers: d.officers.map((tpl) => {
      const o = createOfficerState(tpl, { loyalty: 80 });
      o.faction = tpl.initFaction;
      o.city = tpl.initCity;
      return o;
    }),
  };
  initArtifactState(g, d.items);
  state.itemsGame = g;
  state.itemsLog = '';
  return g;
}

function buildItemsCard() {
  if (state.contentErr) {
    return [el('section', { class: 'lab-card' }, el('p', {}, t('reboot_lab.data_load_err', { msg: state.contentErr })))];
  }
  if (!state.content) {
    ensureContentLoaded();
    return [el('section', { class: 'lab-card' }, el('p', {}, t('reboot_lab.data_loading')))];
  }
  if (!state.itemsGame) initItemsSandbox();
  const g = state.itemsGame;
  const startingOffs = g.officers.filter((o) => o.faction >= 0 && o.city != null && g.cities[o.city]);
  const off = startingOffs.find((o) => o.key === state.itemsOfficerKey) ?? startingOffs[0];
  state.itemsOfficerKey = off.key;
  const city = g.cities[off.city] ?? g.cities[0];
  const equipped = getOfficerEquippedItems(g, off);
  const fx = getOfficerEffects(g, off);
  const vault = getCityVault(g, city.id);
  const hidden = getHiddenCityArtifacts(g, city.id);
  const inv = validateArtifactInvariants(g);

  const pickSel = el('select', {
    onchange: (e) => { state.itemsOfficerKey = e.target.value; state.itemsLog = ''; mount(); },
  }, ...startingOffs.map((o) => el('option', { value: o.key, selected: o.key === off.key }, `${t(`reboot_officers.${o.key}`)} (${t(`reboot_cities.${g.cities[o.city].key}`)})`)));

  const battleToggle = el('button', {
    class: `btn ${g.inBattle ? 'primary' : ''}`,
    onclick: () => {
      g.inBattle = !g.inBattle;
      g.activeBattle = g.inBattle ? { cityId: city.id, participants: [off.id] } : null;
      state.itemsLog = g.inBattle ? 'inBattle=true (artifact swap locked)' : 'inBattle=false (strategy phase)';
      mount();
    },
  }, t('reboot_lab.item_battle_lock'));

  const slotCards = ITEM_SLOTS.map((slot) => {
    const it = equipped[slot];
    return el('div', { class: 'off-stat-row' },
      el('div', { class: 'ctrl-row' },
        el('span', {}, t(`reboot_lab.enum_slot_${slot}`)),
        it
          ? el('span', { class: `badge ${it.tier === 'standard' ? 'std' : it.tier}` }, t(`reboot_lab.enum_tier_${it.tier}`))
          : el('span', { style: { color: '#798399' } }, t('reboot_lab.item_slot_empty')),
      ),
      el('div', { style: { marginTop: '4px', fontWeight: 600 } }, it ? t(`reboot_items.${it.key}`) : '—'),
      it && it.system === 'artifact'
        ? el('button', {
            class: 'btn', style: { marginTop: '6px' },
            onclick: () => {
              const r = unequipArtifact(g, { officerId: off.id, slot, cityId: city.id });
              state.itemsLog = r.ok ? `unequipped ${it.key} -> ${city.key} vault` : `BLOCKED [${r.code}]`;
              mount();
            },
          }, t('reboot_lab.item_btn_unequip'))
        : null,
    );
  });

  const statSummary = STAT_KEYS.map((st) => {
    const base = off.base[st], eff = effStat(g, off, st), diff = eff - base;
    return `${t(`reboot_officer.stat_${st}_abbr`)}:${base}${diff ? `+${diff}=${eff}` : ''}${eff > BASE_STAT_MAX ? '★' : ''}`;
  }).join(' · ');

  const vaultRows = vault.map((v) => el('div', { class: 'ctrl-row', style: { padding: '4px 0', borderBottom: '1px solid #262e3d' } },
    el('span', {}, el('span', { class: `badge ${v.item.tier}` }, t(`reboot_lab.enum_tier_${v.item.tier}`)), t(`reboot_items.${v.item.key}`), ` (${t(`reboot_lab.enum_slot_${v.slot}`)})`),
    el('button', {
      class: 'btn',
      onclick: () => {
        const r = equipArtifact(g, { officerId: off.id, artifactId: v.id, cityId: city.id });
        state.itemsLog = r.ok ? `equipped ${v.key} (displaced=${r.displacedArtifactId ?? 'none'})` : `BLOCKED [${r.code}]`;
        mount();
      },
    }, t('reboot_lab.item_btn_equip')),
  ));

  return [el('section', { class: 'lab-card' },
    el('h2', {}, t('reboot_lab.item_card_title')),
    el('div', { class: 'filter-bar' }, el('span', {}, t('reboot_lab.off_pick')), pickSel, battleToggle),
    el('div', { class: 'formula' },
      `${inv.ok ? 'OK' : 'FAIL'} · ${t('reboot_lab.item_inv_ok', { gold: city.gold, vault: vault.length, hidden: hidden.length })}`,
    ),
    el('div', { class: 'formula mono', style: { marginTop: '6px' } },
      `${statSummary}${fx.effects.length ? ` | FX: ${fx.effects.map((e) => e.effect).join(', ')}` : ''}`,
    ),
    el('div', { class: 'presets' },
      el('button', {
        class: 'btn primary',
        onclick: () => {
          const r = buyStandardItem(g, { cityId: city.id, officerId: off.id, itemId: 3 });
          state.itemsLog = r.ok ? `bought std_great_sword (gold=${r.remainingGold}, unequipped=${r.unequippedArtifactId ?? 'none'})` : `BLOCKED [${r.code}]`;
          mount();
        },
      }, t('reboot_lab.item_btn_buy_std')),
      el('button', {
        class: 'btn',
        onclick: () => {
          const r = discoverHiddenArtifact(g, { cityId: city.id });
          state.itemsLog = r.ok ? `discovered ${r.key} -> ${city.key} vault` : `[${r.code}]`;
          mount();
        },
      }, t('reboot_lab.item_btn_discover')),
      el('button', { class: 'btn', onclick: () => { initItemsSandbox(); mount(); } }, t('reboot_lab.item_btn_reset')),
    ),
    el('div', { class: 'off-bars' }, ...slotCards),
    el('h3', { style: { margin: '14px 0 6px', fontSize: '13px', color: '#9aa7bd' } }, `${t('reboot_lab.item_vault_title')} (${t(`reboot_cities.${city.key}`)})`),
    vaultRows.length ? el('div', {}, ...vaultRows) : el('p', { style: { fontSize: '12px', color: '#798399' } }, '—'),
    state.itemsLog ? el('div', { class: 'save-log mono' }, state.itemsLog) : null,
  )];
}

function initOfficeSandbox() {
  const d = state.content;
  if (!d) return null;
  const g = {
    inBattle: false,
    activeBattle: null,
    officeLog: [],
    cities: d.cities.map((c) => ({ ...c, faction: c.init.faction, gold: c.init.gold, rice: c.init.rice, manpower: c.init.manpower, facilities: { ...c.facilities } })),
    factions: d.factions.map((f) => ({ ...f })),
    officers: d.officers.map((tpl) => {
      const o = createOfficerState(tpl, { loyalty: 80 });
      o.faction = tpl.initFaction;
      o.city = tpl.initCity;
      o.soldiers = tpl.initSoldiers;
      o.officeRank = tpl.initOfficeRank;
      o.officeChangedThisMonth = false;
      return o;
    }),
    relations: d.relations,
  };
  initArtifactState(g, d.items);
  bindOfficeEquipmentHook(g);
  const guanYu = g.officers.find((o) => o.key === 'guan_yu');
  if (guanYu) guanYu.soldiers = troopCap(g, guanYu);
  state.officeGame = g;
  state.officeLog = '';
  return g;
}

function buildOfficeCard() {
  if (state.contentErr) {
    return [el('section', { class: 'lab-card' }, el('p', {}, t('reboot_lab.data_load_err', { msg: state.contentErr })))];
  }
  if (!state.content) {
    ensureContentLoaded();
    return [el('section', { class: 'lab-card' }, el('p', {}, t('reboot_lab.data_loading')))];
  }
  if (!state.officeGame) initOfficeSandbox();
  const g = state.officeGame;
  const facId = state.officeFactionId;
  const fac = g.factions[facId] ?? g.factions[0];
  const formal = countFormalCities(g, fac.id);
  const passes = g.cities.filter((c) => c.faction === fac.id && c.isPass).length;
  const summary = getFactionOfficeSummary(g, fac.id);
  const pingYuan = g.cities.find((c) => c.key === 'ping_yuan') ?? g.cities[0];
  const facOffs = g.officers.filter((o) => o.faction === fac.id && o.city != null && o.hp > 0);

  const facSel = el('select', {
    onchange: (e) => { state.officeFactionId = Number(e.target.value); state.officeLog = ''; mount(); },
  }, ...g.factions.map((f) => el('option', { value: f.id, selected: f.id === fac.id }, t(`reboot_factions.${f.key}`))));

  const rankPills = summary.ranks.slice(1).map((r) => el('div', { class: 'off-stat-row' },
    el('div', { class: 'ctrl-row' },
      el('span', {}, `R${r.rank} ${t(`reboot_offices.${r.rankKey}`)}`),
      el('span', { class: `badge ${r.unlocked ? 'ok' : 'std'}` }, `${r.usedSlots}/${r.totalSlots}`),
    ),
    el('div', { class: 'mono', style: { color: '#9aa7bd', marginTop: '2px' } }, `base ${r.baseTroops} · loy+${r.loyaltyBonus} · >=${r.formalCitiesRequired}c`),
  ));

  const offRows = facOffs.map((o) => {
    const cap = troopCap(g, o);
    const rankSel = el('select', {
      onchange: (e) => {
        const res = appointOffice(g, { factionId: fac.id, officerId: o.id, rank: Number(e.target.value) });
        state.officeLog = res.ok
          ? `${o.key}: R${res.prevRank}->R${res.rank}, cap ${res.prevCap}->${res.cap}${res.overflow?.overflow ? ` (overflow -${res.overflow.excess} -> mp +${res.overflow.returnedToManpower})` : ''}`
          : `BLOCKED [${res.code}]`;
        mount();
      },
    }, ...OFFICE_RANKS.map((r) => el('option', { value: r.rank, selected: r.rank === o.officeRank }, `R${r.rank} ${t(`reboot_offices.${r.rankKey}`)}`)));
    return el('tr', {},
      el('td', {}, t(`reboot_officers.${o.key}`)),
      el('td', { class: 'mono' }, `${effStat(g, o, 'lead')}`),
      el('td', {}, rankSel),
      el('td', { class: 'mono' }, `${o.soldiers} / ${cap}`),
      el('td', { class: 'mono' }, `${computeLoyaltyCap(g, o).cap}`),
    );
  });

  return [el('section', { class: 'lab-card' },
    el('h2', {}, t('reboot_lab.office_card_title')),
    el('div', { class: 'filter-bar' }, el('span', {}, t('reboot_lab.data_col_faction')), facSel),
    el('div', { class: 'formula' }, t('reboot_lab.office_summary', {
      faction: t(`reboot_factions.${fac.key}`), formal, passes, mp: pingYuan.manpower,
    })),
    el('div', { class: 'presets' },
      el('button', {
        class: 'btn primary',
        onclick: () => {
          const cand = g.cities.find((c) => !c.isPass && c.faction !== fac.id);
          if (cand) { cand.faction = fac.id; state.officeLog = `+1 formal city (${cand.key}) -> ${countFormalCities(g, fac.id)} formal`; }
          mount();
        },
      }, t('reboot_lab.office_btn_add_city')),
      el('button', {
        class: 'btn',
        onclick: () => {
          const owned = g.cities.filter((c) => !c.isPass && c.faction === fac.id);
          if (owned.length > 1) {
            const lost = owned[owned.length - 1];
            lost.faction = -1;
            const rec = reclaimExcessOffices(g, fac.id);
            state.officeLog = `-1 formal (${lost.key}) -> reclaimed ${rec.reclaimed.length} seal(s)`;
          }
          mount();
        },
      }, t('reboot_lab.office_btn_drop_city')),
      el('button', {
        class: 'btn',
        onclick: () => { resetMonthlyOfficeChanges(g); state.officeLog = 'monthly office limit reset'; mount(); },
      }, t('reboot_lab.office_btn_next_month')),
      el('button', {
        class: 'btn',
        onclick: () => {
          const gy = g.officers.find((o) => o.key === 'guan_yu');
          if (gy) {
            gy.soldiers = troopCap(g, gy);
            const r = unequipArtifact(g, { officerId: gy.id, slot: 'weapon', cityId: pingYuan.id });
            state.officeLog = r.ok
              ? `unequipped Green Dragon -> Guan Yu soldiers=${gy.soldiers}/${troopCap(g, gy)}, Pingyuan manpower=${pingYuan.manpower}`
              : `[${r.code}]`;
          }
          mount();
        },
      }, t('reboot_lab.office_btn_unequip_gy')),
      el('button', { class: 'btn', onclick: () => { initOfficeSandbox(); mount(); } }, t('reboot_lab.office_btn_reset')),
    ),
    el('div', { class: 'off-bars' }, ...rankPills),
    el('div', { class: 'table-scroll', style: { marginTop: '12px' } },
      el('table', { class: 'lab-table' },
        el('thead', {}, el('tr', {},
          el('th', {}, t('reboot_lab.data_col_name')),
          el('th', {}, t('reboot_officer.stat_lead')),
          el('th', {}, t('reboot_lab.data_col_office')),
          el('th', {}, t('reboot_lab.data_col_soldiers')),
          el('th', {}, t('reboot_lab.data_col_loy_mod')),
        )),
        el('tbody', {}, ...offRows),
      ),
    ),
    state.officeLog ? el('div', { class: 'save-log mono' }, state.officeLog) : null,
  )];
}

function initDomesticSandbox() {
  const d = state.content;
  if (!d) return null;
  const g = createRebootCampaign(d, { playerFactionId: 2, seed: 189 });
  state.domGame = g;
  state.domCityId = 13; // yan_zhou
  state.domLog = '';
  return g;
}

function buildDomesticCard() {
  if (state.contentErr) {
    return [el('section', { class: 'lab-card' }, el('p', {}, t('reboot_lab.data_load_err', { msg: state.contentErr })))];
  }
  if (!state.content) {
    ensureContentLoaded();
    return [el('section', { class: 'lab-card' }, el('p', {}, t('reboot_lab.data_loading')))];
  }
  if (!state.domGame) initDomesticSandbox();
  const g = state.domGame;
  const ownedCities = g.cities.filter((c) => c.faction !== -1);
  const city = g.cities.find((c) => c.id === state.domCityId && c.faction !== -1) ?? ownedCities[0];
  state.domCityId = city.id;
  const fac = g.factions.find((f) => f.id === city.faction);
  const gov = getCityGovernor(g, city);
  const upk = estimateCityUpkeep(g, city);
  const mpCap = maxConscriptableManpower(city);

  const citySel = el('select', {
    onchange: (e) => { state.domCityId = Number(e.target.value); state.domLog = ''; mount(); },
  }, ...ownedCities.map((c) => el('option', { value: c.id, selected: c.id === city.id },
    `${t(`reboot_cities.${c.key}`)} (${t(`reboot_factions.${g.factions[c.faction].key}`)})`)));

  const dims = [
    ['commerce', city.commerce, 999],
    ['agriculture', city.agriculture, 999],
    ['flood', city.flood, 999],
    ['order', city.order, 999],
    ['defense', city.defense, 999],
    ['pop', city.pop, 99999],
    ['manpower', `${city.manpower}/${mpCap}`, 99999],
    ['gold', city.gold, 999999],
    ['rice', city.rice, 999999],
  ].map(([k, val, cap]) => el('div', { class: 'off-stat-row' },
    el('div', { class: 'ctrl-row' }, el('span', {}, k), el('strong', { class: 'mono' }, `${val}`)),
    el('div', { class: 'mono', style: { color: '#9aa7bd', marginTop: '2px' } }, `max ${cap}`),
  ));

  return [el('section', { class: 'lab-card' },
    el('h2', {}, t('reboot_lab.dom_card_title')),
    el('div', { class: 'filter-bar' }, el('span', {}, t('reboot_lab.data_col_city')), citySel),
    el('div', { class: 'formula' }, t('reboot_lab.dom_summary', {
      year: g.year,
      month: g.month + 1,
      books: fac.strategicBooks,
      booksMax: fac.strategicBooksMax,
      city: t(`reboot_cities.${city.key}`),
      dp: city.domesticPoints,
      dpMax: city.domesticPointsMax,
      goldCost: upk.goldCost,
      riceCost: upk.riceCost,
      soldiers: upk.activeSoldiers,
      mp: city.manpower,
    })),
    el('div', { class: 'presets' },
      el('button', {
        class: 'btn primary',
        onclick: () => {
          const r = gov ? developCity(g, { cityId: city.id, officerId: gov.id, stat: 'commerce' }) : { ok: false, code: 'no_governor' };
          state.domLog = r.ok ? `commerce +${r.delta} -> ${r.value} (DP ${r.remainingDomesticPoints})` : `BLOCKED [${r.code}]`;
          mount();
        },
      }, t('reboot_lab.dom_btn_dev_com')),
      el('button', {
        class: 'btn',
        onclick: () => {
          const r = gov ? developCity(g, { cityId: city.id, officerId: gov.id, stat: 'agriculture' }) : { ok: false, code: 'no_governor' };
          state.domLog = r.ok ? `agriculture +${r.delta} -> ${r.value} (DP ${r.remainingDomesticPoints})` : `BLOCKED [${r.code}]`;
          mount();
        },
      }, t('reboot_lab.dom_btn_dev_agri')),
      el('button', {
        class: 'btn',
        onclick: () => {
          const r = gov ? conscript(g, { cityId: city.id, officerId: gov.id, amount: 1000 }) : { ok: false, code: 'no_governor' };
          state.domLog = r.ok ? `conscripted +${r.recruited} -> mp ${r.manpower}/${r.manpowerCap}, pop ${r.pop}` : `BLOCKED [${r.code}]`;
          mount();
        },
      }, t('reboot_lab.dom_btn_conscript')),
      el('button', {
        class: 'btn',
        onclick: () => {
          const r = gov ? searchCity(g, { cityId: city.id, officerId: gov.id }) : { ok: false, code: 'no_governor' };
          state.domLog = r.ok ? `search -> ${r.found}${r.officerKey ? ` (${r.officerKey})` : r.artifactKey ? ` (${r.artifactKey})` : r.amount ? ` (+${r.amount})` : ''}` : `BLOCKED [${r.code}]`;
          mount();
        },
      }, t('reboot_lab.dom_btn_search')),
      el('button', {
        class: 'btn',
        onclick: () => {
          const r = tradeRice(g, { cityId: city.id, mode: 'buy', goldAmount: 100 });
          state.domLog = r.ok ? `buy rice: ${r.goldDelta}G / +${r.riceDelta}R (0 DP spent)` : `BLOCKED [${r.code}]`;
          mount();
        },
      }, t('reboot_lab.dom_btn_buy_rice')),
      el('button', {
        class: 'btn primary',
        onclick: () => {
          const rep = advanceMonth(g);
          state.domLog = `Y${rep.year}M${rep.month + 1}: upkeep=${rep.upkeep.length}, taxes=${rep.taxes.length}, harvest=${rep.harvest.length}, disasters=${rep.disasters.length}, health=${rep.health.length}, arrivals=${rep.arrivals.length}`;
          mount();
        },
      }, t('reboot_lab.dom_btn_advance')),
      el('button', { class: 'btn', onclick: () => { initDomesticSandbox(); mount(); } }, t('reboot_lab.dom_btn_reset')),
    ),
    el('div', { class: 'off-bars' }, ...dims),
    state.domLog ? el('div', { class: 'save-log mono' }, state.domLog) : null,
  )];
}

function initDiplomacySandbox() {
  const d = state.content;
  if (!d) return null;
  const g = createRebootCampaign(d, { playerFactionId: 4, seed: 209 });
  g.factions[4].strategicBooks = 8;
  g.factions[4].strategicBooksMax = 8;
  const lvBu = g.officers.find((o) => o.key === 'lv_bu');
  if (lvBu) lvBu.loyalty = 68;
  state.dipGame = g;
  state.dipLog = '';
  return g;
}

function buildDiplomacyCard() {
  if (state.contentErr) return [el('section', { class: 'lab-card' }, el('p', {}, t('reboot_lab.data_load_err', { msg: state.contentErr })))];
  if (!state.content) { ensureContentLoaded(); return [el('section', { class: 'lab-card' }, el('p', {}, t('reboot_lab.data_loading')))]; }
  if (!state.dipGame) initDiplomacySandbox();
  const g = state.dipGame;
  const lb = g.officers.find((o) => o.key === 'liu_bei');
  const lvBu = g.officers.find((o) => o.key === 'lv_bu');
  const fac = g.factions[4];
  const allied = areAllied(g, 4, 2);
  const lvArts = Object.values(g.artifacts).filter((r) => r.holderType === 'officer' && r.holderId === lvBu.id).map((r) => r.key).join(', ') || 'none';
  const prevAlly = previewAlly(g, { factionId: 4, targetFactionId: 2, envoyId: lb.id });
  const prevAl = previewAlienate(g, { factionId: 4, envoyId: lb.id, targetOfficerId: lvBu.id });
  const prevEn = previewEntice(g, { factionId: 4, envoyId: lb.id, targetOfficerId: lvBu.id });

  return [el('section', { class: 'lab-card' },
    el('h2', {}, t('reboot_lab.dip_card_title')),
    el('div', { class: 'formula' }, t('reboot_lab.dip_summary', {
      books: fac.strategicBooks,
      booksMax: fac.strategicBooksMax,
      breach: g.diplomacy.breachPenalty?.[4] ?? 0,
      lvLoy: lvBu.loyalty,
      lvFac: lvBu.faction >= 0 ? t(`reboot_factions.${g.factions[lvBu.faction].key}`) : '-',
      lvArts,
      ally: allied ? 'YES (12m)' : 'NO',
    })),
    el('div', { class: 'off-bars' },
      el('div', { class: 'off-stat-row' }, el('span', {}, 'Ally Preview (Cao Cao)'), el('strong', { class: 'mono' }, prevAlly.ok ? `p=${prevAlly.p}%` : prevAlly.code)),
      el('div', { class: 'off-stat-row' }, el('span', {}, 'Alienate Preview (Lu Bu)'), el('strong', { class: 'mono' }, prevAl.ok ? `p=${prevAl.p}% (prior=${prevAl.priorUses})` : prevAl.code)),
      el('div', { class: 'off-stat-row' }, el('span', {}, 'Entice Preview (Lu Bu)'), el('strong', { class: 'mono' }, prevEn.ok ? `p=${prevEn.p}%` : prevEn.code)),
    ),
    el('div', { class: 'presets', style: { marginTop: '10px' } },
      el('button', {
        class: 'btn primary',
        onclick: () => {
          const r = proposeAlliance(g, { factionId: 4, targetFactionId: 2, envoyId: lb.id, rng: () => 0.05 });
          state.dipLog = r.ok ? `ally -> ${r.accepted ? 'ACCEPTED 12m' : 'DECLINED'} (p=${r.check.p}%)` : `BLOCKED [${r.code}]`;
          mount();
        },
      }, t('reboot_lab.dip_btn_ally')),
      el('button', {
        class: 'btn',
        onclick: () => {
          const r = breakAlliance(g, { factionId: 4, targetFactionId: 2 });
          state.dipLog = r.ok ? `broken alliance -> breachPenalty=${r.breachPenalty}, affected=${r.loyaltyDrops.length}` : `BLOCKED [${r.code}]`;
          mount();
        },
      }, t('reboot_lab.dip_btn_break')),
      el('button', {
        class: 'btn',
        onclick: () => {
          const r = alienateOfficer(g, { factionId: 4, envoyId: lb.id, targetOfficerId: lvBu.id, rng: () => 0.05 });
          state.dipLog = r.ok ? `alienate -> ${r.succeeded ? `loyalty ${r.prevLoyalty}->${r.loyalty}` : 'FAILED'} (p=${r.check.p}%, prior=${r.priorUses})` : `BLOCKED [${r.code}]`;
          mount();
        },
      }, t('reboot_lab.dip_btn_alienate')),
      el('button', {
        class: 'btn primary',
        onclick: () => {
          const r = enticeOfficer(g, { factionId: 4, envoyId: lb.id, targetOfficerId: lvBu.id, rng: () => 0.05 });
          state.dipLog = r.ok ? `entice -> ${r.defected ? `DEFECTED w/ ${r.carriedArtifacts.length} artifacts, loy=${r.loyalty}` : 'FAILED'} (invariants=${validateArtifactInvariants(g).ok})` : `BLOCKED [${r.code}]`;
          mount();
        },
      }, t('reboot_lab.dip_btn_entice')),
      el('button', {
        class: 'btn',
        onclick: () => {
          const py = g.cities.find((c) => c.key === 'ping_yuan');
          setCityDelegation(g, { cityId: py.id, enabled: true, policy: 'balanced' });
          const r = runFactionDelegation(g, 4);
          state.dipLog = `delegation executed ${r.actions.length} action(s): ${r.actions.map((a) => `${a.item}(${a.ok ? 'ok' : a.code})`).join(', ') || 'none'}`;
          mount();
        },
      }, t('reboot_lab.dip_btn_deleg')),
      el('button', { class: 'btn', onclick: () => { initDiplomacySandbox(); mount(); } }, t('reboot_lab.dip_btn_reset')),
    ),
    state.dipLog ? el('div', { class: 'save-log mono' }, state.dipLog) : null,
  )];
}

function initFieldSandbox() {
  const d = state.content;
  if (!d) return null;
  const g = createRebootCampaign(d, { playerFactionId: 2, seed: 211 });
  const yz = g.cities.find((c) => c.key === 'yan_zhou');
  const hl = g.cities.find((c) => c.key === 'hu_lao_guan');
  const cc = g.officers.find((o) => o.key === 'cao_cao');
  const xhd = g.officers.find((o) => o.key === 'xiahou_dun');
  const xhy = g.officers.find((o) => o.key === 'xiahou_yuan');
  const res = launchSortie(g, {
    fromCityId: yz.id,
    toCityId: hl.id,
    officerIds: [cc.id, xhd.id, xhy.id],
    commanderId: cc.id,
    riceCarried: 2500,
    goldCarried: 800,
  });
  state.fldGame = g;
  state.fldBattle = res.field ?? null;
  if (state.fldBattle) {
    // Place Cao Cao within strategy range of Hua Xiong for immediate strategy testing
    const att0 = state.fldBattle.units.find((u) => u.side === 'att' && !u.gone);
    const def0 = state.fldBattle.units.find((u) => u.side === 'def' && !u.gone);
    if (att0 && def0) { att0.x = Math.max(1, def0.x - 2); att0.y = def0.y; }
  }
  state.fldLog = res.ok ? `launched sortie on ${hl.key}: ${res.field.units.length} units deployed` : `FAILED [${res.code}]`;
  return state.fldBattle;
}

function buildFieldCard() {
  if (state.contentErr) return [el('section', { class: 'lab-card' }, el('p', {}, t('reboot_lab.data_load_err', { msg: state.contentErr })))];
  if (!state.content) { ensureContentLoaded(); return [el('section', { class: 'lab-card' }, el('p', {}, t('reboot_lab.data_loading')))]; }
  if (!state.fldBattle) initFieldSandbox();
  const field = state.fldBattle;
  const g = state.fldGame;
  const attUnits = field.units.filter((u) => u.side === 'att' && !u.gone);
  const defUnits = field.units.filter((u) => u.side === 'def' && !u.gone);
  const attTroops = totalSideTroops(field, 'att');
  const defTroops = totalSideTroops(field, 'def');
  const caster = attUnits[0];
  const target = defUnits[0];
  const prevFire = caster && target ? previewStrategy(field, { casterId: caster.id, strategyId: 'fire_attack', targetId: target.id }) : null;
  const prevRock = caster && target ? previewStrategy(field, { casterId: caster.id, strategyId: 'rockfall', targetId: target.id }) : null;

  return [el('section', { class: 'lab-card' },
    el('h2', {}, t('reboot_lab.fld_card_title')),
    el('div', { class: 'formula' }, t('reboot_lab.fld_summary', {
      day: field.day,
      weather: field.weather,
      wind: field.windDir,
      attMob: `${field.pool.att}/${computeMobilityPool(attTroops).cap}`,
      attRice: computeDailyRice(attTroops),
      attTroops,
      defTroops,
    })),
    el('div', { class: 'off-bars' },
      el('div', { class: 'off-stat-row' }, el('span', {}, 'fire_attack preview'), el('strong', { class: 'mono' }, prevFire?.ok ? `p=${prevFire.p}% (prior=${prevFire.priorUses}, est=${prevFire.estimatedDamage?.total ?? 0})` : (prevFire?.code ?? 'n/a'))),
      el('div', { class: 'off-stat-row' }, el('span', {}, 'rockfall preview'), el('strong', { class: 'mono' }, prevRock?.ok ? `p=${prevRock.p}% (cd=${prevRock.cooldownRemaining ?? 0}, est=${prevRock.estimatedDamage?.total ?? 0})` : (prevRock?.code ?? 'n/a'))),
      el('div', { class: 'off-stat-row' }, el('span', {}, 'Battle Status'), el('strong', { class: 'mono' }, field.over ? `${field.over.winner} (${field.over.reason})` : `active (${field.turn})`)),
    ),
    el('div', { class: 'presets', style: { marginTop: '10px' } },
      el('button', {
        class: 'btn primary',
        onclick: () => {
          if (!caster || !target) return;
          const r = castStrategy(field, { casterId: caster.id, strategyId: 'fire_attack', targetId: target.id, rng: () => 0.2 });
          state.fldLog = r.ok ? `fire_attack -> ${r.hit ? `HIT dmg=${r.totalDamage}` : 'MISS backlash'} (p=${r.p}%, prior=${r.priorUses})` : `BLOCKED [${r.code}]`;
          mount();
        },
      }, t('reboot_lab.fld_btn_cast_fire')),
      el('button', {
        class: 'btn',
        onclick: () => {
          if (!caster || !target) return;
          const r = castStrategy(field, { casterId: caster.id, strategyId: 'rockfall', targetId: target.id, rng: () => 0.2 });
          state.fldLog = r.ok ? `rockfall -> ${r.hit ? `HIT dmg=${r.totalDamage}` : 'MISS backlash'} (p=${r.p}%, prior=${r.priorUses})` : `BLOCKED [${r.code}]`;
          mount();
        },
      }, t('reboot_lab.fld_btn_cast_rock')),
      el('button', {
        class: 'btn',
        onclick: () => {
          const r = endFieldTurn(field);
          state.fldLog = `endTurn -> day=${field.day}, turn=${field.turn}, weather=${field.weather}, events=${r.events.length}`;
          mount();
        },
      }, t('reboot_lab.fld_btn_end_day')),
      el('button', {
        class: 'btn',
        onclick: () => {
          const snap = JSON.parse(JSON.stringify(snapshotField(field)));
          const restored = restoreField(snap, g);
          state.fldBattle = restored;
          state.fldLog = `snapshot/restore OK: day=${restored.day}, units=${restored.units.length}, mob=${restored.pool.att}`;
          mount();
        },
      }, t('reboot_lab.fld_btn_snap')),
      el('button', { class: 'btn', onclick: () => { initFieldSandbox(); mount(); } }, t('reboot_lab.fld_btn_reset')),
    ),
    state.fldLog ? el('div', { class: 'save-log mono' }, state.fldLog) : null,
  )];
}

function mount() {
  document.documentElement.lang = locale();
  document.title = t('reboot_lab.lab_title');

  const bodyCards = state.tab === 'content' ? buildContentCard()
    : state.tab === 'officer' ? buildOfficerCard()
    : state.tab === 'items' ? buildItemsCard()
    : state.tab === 'office' ? buildOfficeCard()
    : state.tab === 'domestic' ? buildDomesticCard()
    : state.tab === 'diplomacy' ? buildDiplomacyCard()
    : state.tab === 'field' ? buildFieldCard()
    : state.tab === 'mapgen' ? buildMapgenCard()
    : buildRulesetCards();
  const wrap = el('div', { class: 'lab-wrap' },
    el('header', { class: 'lab-head' },
      el('div', {},
        el('h1', {}, t('reboot_lab.lab_title')),
        el('p', {}, t('reboot_lab.lab_subtitle')),
      ),
      el('div', { class: 'head-actions' },
        el('a', { class: 'btn primary', href: 'index.html?ruleset=reboot&mute', style: { textDecoration: 'none' } }, t('reboot_lab.btn_open_shell')),
        el('button', {
          class: 'btn',
          onclick: () => { setLocale(locale() === 'en' ? 'zh-Hans' : 'en'); mount(); },
        }, t('reboot_lab.lang_switch')),
      ),
    ),
    el('nav', { class: 'lab-tabs' },
      el('button', { class: `lab-tab ${state.tab === 'ruleset' ? 'active' : ''}`, onclick: () => { state.tab = 'ruleset'; mount(); } }, t('reboot_lab.tab_ruleset')),
      el('button', { class: `lab-tab ${state.tab === 'content' ? 'active' : ''}`, onclick: () => { state.tab = 'content'; ensureContentLoaded(); mount(); } }, t('reboot_lab.tab_content')),
      el('button', { class: `lab-tab ${state.tab === 'officer' ? 'active' : ''}`, onclick: () => { state.tab = 'officer'; ensureContentLoaded(); mount(); } }, t('reboot_lab.tab_officer')),
      el('button', { class: `lab-tab ${state.tab === 'items' ? 'active' : ''}`, onclick: () => { state.tab = 'items'; ensureContentLoaded(); mount(); } }, t('reboot_lab.tab_items')),
      el('button', { class: `lab-tab ${state.tab === 'office' ? 'active' : ''}`, onclick: () => { state.tab = 'office'; ensureContentLoaded(); mount(); } }, t('reboot_lab.tab_office')),
      el('button', { class: `lab-tab ${state.tab === 'domestic' ? 'active' : ''}`, onclick: () => { state.tab = 'domestic'; ensureContentLoaded(); mount(); } }, t('reboot_lab.tab_domestic')),
      el('button', { class: `lab-tab ${state.tab === 'diplomacy' ? 'active' : ''}`, onclick: () => { state.tab = 'diplomacy'; ensureContentLoaded(); mount(); } }, t('reboot_lab.tab_diplomacy')),
      el('button', { class: `lab-tab ${state.tab === 'field' ? 'active' : ''}`, onclick: () => { state.tab = 'field'; ensureContentLoaded(); mount(); } }, t('reboot_lab.tab_field')),
      el('button', { class: `lab-tab ${state.tab === 'mapgen' ? 'active' : ''}`, onclick: () => { state.tab = 'mapgen'; ensureContentLoaded(); mount(); } }, t('reboot_lab.tab_mapgen')),
    ),
    ...bodyCards,
  );
  document.getElementById('lab-root').replaceChildren(wrap);
  if (state.tab === 'ruleset') updateRulesetReadouts();
  else if (state.tab === 'content' && state.content) renderContentTable();
}

computeMonteCarlo();
mount();

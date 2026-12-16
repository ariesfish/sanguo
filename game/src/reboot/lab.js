// Interactive Mechanics Verification Lab driven directly by real src/core/reboot/ modules.
// Builds control DOM once per language switch and updates readouts in place so range dragging & keyboard stepping stay smooth.
import { t, locale, setLocale } from '../core/i18n.js';
import {
  RULESET_ID, SCHEMA_VERSION, QUAL_CAPS, BASE_STAT_MAX,
  createRng, clampBaseStat, effectiveStat, previewCheck, resolveCheck, rollSpread,
} from '../core/reboot/ruleset.js';
import {
  REBOOT_SAVE_PREFIX, createMemoryStorage, inspectRebootSave, inspectClassicImport,
  saveSlot, loadSlot,
} from '../core/reboot/save.js';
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

const state = {
  atkMain: 140, atkSub: 100, defMain: 80, defSub: 80,
  atkLuck: 90, defLuck: 90, base: 0, mod: 0, priorUses: 0, scale: 2, seed: 20261216,
  mc: null,
  qual: 'S', rawBase: 148, stdBonus: 6, artifactBonus: 26,
  saveResult: null,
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
  sliders: new Map(),
  seedInput: null,
  formulaEl: null,
  mcWrap: null,
  qualSelect: null,
  capFormulaEl: null,
  barBase: null,
  barStd: null,
  barArt: null,
  barCapLine: null,
  bar150Line: null,
  saveLogEl: null,
};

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

function updateReadouts() {
  const prev = previewCheck(state);
  const b = prev.breakdown;
  const fmtSigned = (n) => (n >= 0 ? `+${n}` : `${n}`);

  for (const [prop, { input, valEl }] of refs.sliders) {
    if (Number(input.value) !== state[prop]) input.value = String(state[prop]);
    valEl.textContent = String(state[prop]);
  }
  if (refs.seedInput && Number(refs.seedInput.value) !== state.seed) {
    refs.seedInput.value = String(state.seed);
  }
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
  updateReadouts();
}

function makeSlider(labelKey, prop, min, max, step = 1, clearMc = true) {
  const valEl = el('span', { class: 'ctrl-val' }, state[prop]);
  const input = el('input', {
    type: 'range', min, max, step, value: state[prop],
    oninput: (e) => {
      state[prop] = Number(e.target.value);
      if (clearMc) state.mc = null;
      updateReadouts();
    },
  });
  refs.sliders.set(prop, { input, valEl });
  return el('div', { class: 'ctrl' },
    el('div', { class: 'ctrl-row' }, el('span', {}, t(`reboot_lab.${labelKey}`)), valEl),
    input,
  );
}

function mount() {
  document.documentElement.lang = locale();
  document.title = t('reboot_lab.lab_title');
  refs.sliders.clear();

  refs.seedInput = el('input', {
    type: 'number', value: state.seed, step: 1,
    oninput: (e) => { state.seed = Number(e.target.value) || 0; state.mc = null; updateReadouts(); },
  });
  refs.formulaEl = el('div', { class: 'formula' });
  refs.mcWrap = el('div', { class: 'metrics' });

  const cardCheck = el('section', { class: 'lab-card' },
    el('h2', {}, t('reboot_lab.card_check_title')),
    el('div', { class: 'presets' },
      ...PRESETS.map((p) => el('button', {
        class: 'btn',
        onclick: () => { Object.assign(state, p.vals); computeMonteCarlo(); updateReadouts(); },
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
      el('button', { class: 'btn primary', onclick: () => { computeMonteCarlo(); updateReadouts(); } }, t('reboot_lab.btn_run_mc')),
    ),
    refs.mcWrap,
  );

  refs.qualSelect = el('select', {
    onchange: (e) => { state.qual = e.target.value; updateReadouts(); },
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

  const wrap = el('div', { class: 'lab-wrap' },
    el('header', { class: 'lab-head' },
      el('div', {},
        el('h1', {}, t('reboot_lab.lab_title')),
        el('p', {}, t('reboot_lab.lab_subtitle')),
      ),
      el('button', {
        class: 'btn',
        onclick: () => { setLocale(locale() === 'en' ? 'zh-Hans' : 'en'); mount(); },
      }, t('reboot_lab.lang_switch')),
    ),
    el('nav', { class: 'lab-tabs' },
      el('button', { class: 'lab-tab active' }, t('reboot_lab.tab_ruleset')),
    ),
    cardCheck,
    cardCap,
    cardSave,
  );
  document.getElementById('lab-root').replaceChildren(wrap);
  updateReadouts();
}

computeMonteCarlo();
mount();

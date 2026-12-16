// The help's 操作 page: what each key, mouse button and pad button does, by scene, as a picture with callouts instead of
// paragraphs. 键鼠: the painted mouse with its four uses, and the keys as caps beside a few words. 手柄: the painted pad of the
// family in hand's layout (offset sticks: Xbox, Switch Pro; side by side: PlayStation) with that family's glyphs laid on its
// buttons and a line from each callout to its button. The pictures are assets/ai/pad/{offset,sym,mouse}.webp
// (tools/gen_pad_glyphs_codex.sh, tools/slice_pad_glyphs.py --pictures), POS the buttons' places on them.
import { h } from './ui.js';
import { RECORD_ACTIONS, recordAction } from './padrecords.js';
import { cellOf } from './pad.js';
import { t, symbolOf } from './core/i18n.js';

const NS = 'http://www.w3.org/2000/svg';
const lines = () => { const s = document.createElementNS(NS, 'svg'); s.setAttribute('class', 'ctl-lines'); s.setAttribute('aria-hidden', 'true'); return s; };
// The scenes' tabs, by id (their names: controls.scene.*). The one last shown is remembered (hd2d-help-scene); a value kept
// before the ids were English is its zh-Hans name, read back through the table.
const SCENES = ['common', 'strategy', 'war', 'melee'];
// In a browser F5 refreshes the page; the desktop game has no browser toolbar to refresh.
export const quickSaveKey = location.protocol === 'app:' ? 'F5' : 'F2';

// Where each physical control is on each pad picture, as fractions of its width and height.
const POS = {
  offset: { lb: [0.25, 0.126], rb: [0.752, 0.126], lt: [0.261, 0.045], rt: [0.743, 0.045], lstick: [0.224, 0.33], l3: [0.224, 0.33], dpad: [0.328, 0.602],
    rstick: [0.663, 0.602], r3: [0.663, 0.602], north: [0.767, 0.247], west: [0.696, 0.343], east: [0.84, 0.343], south: [0.767, 0.444], view: [0.451, 0.394], start: [0.551, 0.394] },
  sym: { lb: [0.227, 0.113], rb: [0.774, 0.113], lt: [0.214, 0.037], rt: [0.787, 0.037], dpad: [0.202, 0.387], lstick: [0.353, 0.596], l3: [0.353, 0.596],
    rstick: [0.64, 0.596], r3: [0.64, 0.596], north: [0.803, 0.259], west: [0.741, 0.361], east: [0.866, 0.361], south: [0.803, 0.471], view: [0.327, 0.312], start: [0.672, 0.312] },
};

// 手柄, by scene: the logical buttons in callout order; what each does is controls.pad.<scene>.<button>. a/b follow 确定键 (cellOf).
const PAD = {
  common: ['lstick', 'dpad', 'a', 'b', 'rstick', 'lt', 'rt', 'r3', 'start'],
  strategy: ['lstick', 'a', 'lb', 'rb', 'x', 'dpad', 'view', 'l3', 'y'],
  war: ['lstick', 'a', 'b', 'dpad', 'x', 'lb', 'rb', 'rstick', 'l3', 'r3', 'view', 'y'],
  melee: ['dpad', 'a', 'x', 'start', 'y', 'lt', 'rt', 'view'],
};
// 键鼠, by scene: the mouse's uses round the picture (left, right, wheel; controls.mouse.<scene>.<part>) and [keys, what they do
// (controls.keys.<scene>.<id>)]. 'Space' is the space bar, named in the player's language (controls.key.space).
const MOUSE = { common: ['left', 'right', 'wheel'], strategy: ['left', 'right', 'wheel'], war: ['left', 'right', 'wheel'], melee: ['left'] };
const KEYS = {
  common: [[['W', 'A', 'S', 'D'], 'pan'], [['Q', 'E'], 'rotate'], [['C'], 'reset'], [['Esc'], 'cancel'], [['Enter', 'Space'], 'skip'], [['H'], 'hd2d'],
    // The desktop game's window (desktop/main.js); in a browser these are the browser's own keys.
    ...(window.desktop ? [[window.desktop.mac ? ['⌥Enter'] : ['F11', 'Alt+Enter'], 'fullscreen'], [[window.desktop.mac ? '⌘Q' : 'Alt+F4'], 'quit']] : [])],
  strategy: [[['1–5'], 'groups'], [['R'], 'roster'], [['G'], 'roads'], [['V'], 'scenic'], [[quickSaveKey], 'quick_save'], [['F8'], 'quick_load']],
  war: [[['Q', 'E'], 'turn'], [['Tab'], 'overview'], [['T'], 'terrain'], [['R'], 'threat'], [['[', ']'], 'cycle'], [['N'], 'roster'], [['M'], 'minimap'], [['Alt'], 'exact'], [['Z'], 'undo'], [['F'], 'strats'], [['X'], 'recast'], [['L'], 'look'], [['Enter'], 'end_day'], [['F8'], 'quick_load']],
  melee: [[['Enter'], 'deploy'], [['Space'], 'start'], [['1–7'], 'orders'], [['8'], 'info'], [['T'], 'auto']],
};
const cap = (k) => (k === 'Space' ? t('controls.key.space') : k);

// 触屏 (phone, 2026-11-17, Wrz0903@bilibili: the help showed the mouse to a phone): what the finger does
// (controls.touch.<scene>.<id>) and what it does (….<id>_does), by scene. No picture: the phone's own buttons are named as they
// read on screen.
const TOUCH = {
  common: ['tap', 'drag', 'pinch', 'two_finger', 'back', 'system'],
  strategy: ['city', 'panel', 'roads', 'roster', 'end_month'],
  war: ['pick', 'move', 'attack', 'cast', 'undo', 'threat', 'army', 'cycle', 'end_day'],
  melee: ['formation', 'order', 'portrait'],
};

const store = { get: (k) => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch {} } };
const glyph = (k, label) => h('kbd', { class: 'pg', 'data-glyph': k, 'data-label': label(k) ?? '' });

// input: 'touch' | 'pad' | 'keys' (the one shown first); touch: offer the 触屏 page (a phone); family, east: the pad's family and
// 确定键; label(k): a button's text label.
export function controls({ input, touch = false, family, east, label }) {
  const kept = store.get('hd2d-help-scene');
  let kind = input, scene = SCENES.includes(kept) ? kept : symbolOf('controls.scene', kept, 'zh-Hans') ?? 'common';
  const el = h('div', { class: 'ctl' });
  let ro = null;
  const draw = () => {
    const seg = (v) => h('button', { class: `btn ${kind === v ? 'on' : ''}`, 'aria-pressed': kind === v, onclick: () => { kind = v; draw(); el.querySelector('.ctl-kind .on')?.focus(); } }, t(`controls.kind.${v}`));
    const tab = (s) => h('button', { class: `btn ${scene === s ? 'on' : ''}`, 'aria-pressed': scene === s, onclick: () => { scene = s; store.set('hd2d-help-scene', s); draw(); el.querySelector('.ctl-tabs .on')?.focus(); } }, t(`controls.scene.${s}`));
    el.replaceChildren(
      h('div', { class: 'ctl-head' }, h('div', { class: 'ctl-kind' }, touch ? seg('touch') : null, seg('keys'), seg('pad')), h('div', { class: 'ctl-tabs' }, ...SCENES.map(tab))),
      kind === 'pad' ? padView(family, east, scene, label, touch) : kind === 'touch' ? touchView(scene) : keysView(scene, touch));
    requestAnimationFrame(() => leaders(el));
  };
  draw();
  if (typeof ResizeObserver === 'function') { ro = new ResizeObserver(() => leaders(el)); ro.observe(el); }
  el.addEventListener('load', () => leaders(el), true); // the picture's size is known once it loads
  return el;
}

function touchView(scene) {
  return h('div', { class: 'ctl-keys ctl-touch' },
    h('div', { class: 'ctl-keylist' }, ...TOUCH[scene].map((id) => h('div', { class: 'ctl-key' }, h('b', { class: 'gesture' }, t(`controls.touch.${scene}.${id}`)), h('span', {}, t(`controls.touch.${scene}.${id}_does`))))));
}

function padView(family, east, scene, label, phone = false) {
  const layout = family === 'ps' ? 'sym' : 'offset', pos = POS[layout];
  let entries = PAD[scene].map((k) => [k, t(`controls.pad.${scene}.${k}`)]);
  // The phone layout on a handheld's own pad (the AYN Odin 2): the city's officers are in its details, opened by a short Y.
  if (phone && scene === 'strategy') entries = entries.map(([k, text]) => (k === 'y' || k === 'dpad' ? [k, t(`controls.pad.strategy.${k}_phone`)] : [k, text]));
  if (scene === 'strategy' && recordAction('r3')) entries.push(['r3', t('controls.pad.common.r3')]);
  const rows = entries.map(([k, text]) => { const c = cellOf(east, k); return { k, t: scene === 'strategy' ? RECORD_ACTIONS[recordAction(k)] ?? text : text, c, p: pos[c] }; });
  const side = (left) => rows.filter((r) => (r.p[0] < 0.5) === left).sort((a, b) => a.p[1] - b.p[1])
    .map((r) => h('div', { class: 'ctl-call', 'data-x': r.p[0], 'data-y': r.p[1] }, glyph(r.k, label), h('span', {}, r.t)));
  // One glyph per place on the picture (a stick and its click share one): the first callout's.
  const at = new Map(); for (const r of rows) if (!at.has(String(r.p))) at.set(String(r.p), r);
  return h('div', { class: 'ctl-pad' },
    h('div', { class: 'ctl-side left' }, ...side(true)),
    h('div', { class: 'ctl-fig' }, h('img', { src: `assets/ai/pad/${layout}.webp`, alt: t('controls.kind.pad') }),
      ...[...at.values()].map((r) => h('span', { class: 'ctl-on', style: { left: `${r.p[0] * 100}%`, top: `${r.p[1] * 100}%` } }, glyph(r.k, label)))),
    h('div', { class: 'ctl-side right' }, ...side(false)),
    lines(), h('p', { class: 'ctl-foot' }, t('controls.pad_foot')));
}

// Where the mouse's parts are on its picture, as fractions.
const MPOS = { left: [0.233, 0.225], right: [0.764, 0.225], wheel: [0.503, 0.217] };
function keysView(scene, phone) {
  const parts = MOUSE[scene], call = (part) => parts.includes(part) ? h('div', { class: 'ctl-call', 'data-x': MPOS[part][0], 'data-y': MPOS[part][1] }, h('b', {}, t(`controls.mouse.${part}_button`)), h('span', {}, t(`controls.mouse.${scene}.${part}`))) : null;
  return h('div', { class: 'ctl-keys' },
    h('div', { class: 'ctl-pad mouse' },
      h('div', { class: 'ctl-side left' }, call('left')),
      h('div', { class: 'ctl-fig' }, h('img', { src: 'assets/ai/pad/mouse.webp', alt: t('controls.mouse_picture') })),
      h('div', { class: 'ctl-side right' }, call('wheel'), call('right')),
      lines()),
    h('div', { class: 'ctl-keylist' }, ...KEYS[scene].filter(([keys]) => !phone || !keys.includes('H')).map(([ks, id]) => h('div', { class: 'ctl-key' }, h('span', { class: 'caps' }, ...ks.map((k) => h('kbd', {}, cap(k)))), h('span', {}, t(`controls.keys.${scene}.${id}`))))));
}

// A line from each callout's inner edge to its control on the picture.
function leaders(el) {
  for (const pad of el.querySelectorAll('.ctl-pad')) {
    const svg = pad.querySelector('.ctl-lines'), img = pad.querySelector('.ctl-fig img');
    if (!svg || !img?.complete || !img.naturalWidth) continue;
    const o = pad.getBoundingClientRect(), f = img.getBoundingClientRect();
    svg.setAttribute('viewBox', `0 0 ${o.width} ${o.height}`); svg.setAttribute('width', o.width); svg.setAttribute('height', o.height);
    svg.replaceChildren(...[...pad.querySelectorAll('.ctl-call')].flatMap((c) => {
      const r = c.getBoundingClientRect(), left = c.closest('.left'), x0 = (left ? r.right + 4 : r.left - 4) - o.left, y0 = r.top + r.height / 2 - o.top;
      const x1 = f.left + Number(c.dataset.x) * f.width - o.left, y1 = f.top + Number(c.dataset.y) * f.height - o.top;
      const bend = left ? Math.min(x1 - 10, x0 + 18) : Math.max(x1 + 10, x0 - 18);
      // It stops at the rim of the glyph on the button (radius about half a face button), not over it.
      const dx = x1 - bend, dy = y1 - y0, d = Math.hypot(dx, dy) || 1, rim = Math.min(d - 1, f.width * 0.036);
      const x2 = x1 - dx / d * rim, y2 = y1 - dy / d * rim;
      const line = document.createElementNS(NS, 'polyline'); line.setAttribute('points', `${x0},${y0} ${bend},${y0} ${x2},${y2}`);
      const dot = document.createElementNS(NS, 'circle'); dot.setAttribute('cx', x2); dot.setAttribute('cy', y2); dot.setAttribute('r', 2);
      return [line, dot];
    }));
  }
}

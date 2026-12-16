// Player-selected shortcuts on the strategy map. Store physical button positions so changing
// the pad family or confirm side only changes the displayed glyphs.
import { h, modal, confirmBox, toast } from './ui.js';
import { t } from './core/i18n.js';

// The four actions a button can be given, by id (the stored value); each name is read when shown (controls.action.*).
export const RECORD_ACTIONS = {
  get save() { return t('controls.action.save'); },
  get load() { return t('controls.action.load'); },
  get quickSave() { return t('controls.action.quick_save'); },
  get quickLoad() { return t('controls.action.quick_load'); },
};
// The buttons that can take one, and what each does on the 战略地图 when it holds none (controls.original.*).
const ORIGINAL = ['x', 'view', 'l3', 'r3'];
const original = (k) => t(`controls.original.${k}`);
const STORAGE = 'hd2d-pad-record-keys';

function read() {
  const valid = {};
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE));
    for (const k of ORIGINAL) {
      if (Object.hasOwn(RECORD_ACTIONS, saved?.[k]) && !Object.values(valid).includes(saved[k])) valid[k] = saved[k];
    }
  } catch {}
  return valid;
}
let bindings = read();
export const recordAction = k => bindings[k];
export const recordKey = action => Object.keys(bindings).find(k => bindings[k] === action);

function write(next) {
  try { localStorage.setItem(STORAGE, JSON.stringify(next)); }
  catch { toast(t('controls.records.not_saved')); return; }
  bindings = next;
}

export async function configureRecordButton(action, label) {
  const name = RECORD_ACTIONS[action], current = recordKey(action);
  const key = await modal(t('controls.records.pick_title', { action: name }), close => [
    h('p', { class: 'hint' }, t('controls.records.pick_hint')),
    h('div', { class: 'record-keys' }, ...ORIGINAL.map((k) =>
      h('button', { class: 'btn', 'data-pad-first': k === (current ?? 'x'), onclick: () => close(k) },
        t('controls.records.button_line', { button: label(k), action: RECORD_ACTIONS[bindings[k]] ?? original(k) })))),
    h('div', { class: 'foot' },
      h('button', { class: 'btn', disabled: !current, onclick: () => close('clear') }, t('controls.records.clear')),
      h('button', { class: 'btn', onclick: () => close(null) }, t('ui.cancel'))),
  ]);
  if (!key || key === current) return;
  if (key !== 'clear' && !(await confirmBox(t('controls.records.replace_title'),
    t('controls.records.replace_text', { button: label(key), was: RECORD_ACTIONS[bindings[key]] ?? original(key), now: name })))) return;
  const next = { ...bindings };
  delete next[current];
  if (key !== 'clear') next[key] = action;
  write(next);
}

export async function resetRecordButtons() {
  if (await confirmBox(t('controls.records.reset_title'), t('controls.records.reset_text'))) write({});
}

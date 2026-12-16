// The war map's general card: portrait, name, troop and stamina bars, every particular, the gear with its
// bonus, state chips, and a hint line. One builder for both cards of the pair: ours on the left, and the foe's
// on the right (side 'right') while one of ours is selected and the pointer or a confirmation is on him.
import { h } from './ui.js';
import { maxHp as maxHpOf, armyName, equipName } from './core/game.js';
import { STRATS } from './core/field.js';
import { t, tn } from './core/i18n.js';
import { holdName } from './war/shared.js';

const TROOPS_FULL = 1000; // 分兵 caps a unit at 1000 (core/game.js), so a full bar is a full unit

// tip: the bar's title, when the label is an abbreviation (English)
const bar = (cls, label, now, max, text, tip = label) => h('div', { class: `bar ${cls}`, title: tip },
  h('span', {}, label), h('div', { class: 'track' }, h('i', { style: { width: `${Math.max(0, Math.min(100, (100 * now) / max))}%` } })), h('b', {}, text));

// u: field unit; o: its officer record; field: the war field; D: game data; village: the kind of village it
// stands in, if any; portrait: the figure element; name/expText: the app's own formatters; equipIcon(id) gives
// the gear's small picture or null (null draws nothing, so there is never a broken <img>).
// extra: lines that go with the card (the 奇门 / 受困 wording, the hint; '' keeps the hint's line empty, the card's height
// held through steps that say nothing there); flash: the gear was just changed.
export function unitCard({ u, o, field, D, mine, village, side = 'left', portrait, name, expText, equipIcon = () => null, hint = null, flash = false, acts = [] }) {
  const w = D.equipment[o.weapon], a = D.equipment[24 + o.armor], maxHp = maxHpOf(o, u.id);
  const gearIcon = (id) => { const src = id == null ? null : equipIcon(id); return src ? h('img', { class: 'eqi', src, alt: '' }) : null; };
  const trapped = u.qimen ? (field.kongmingOn() ? tn('war.card_qimen', u.qimen, { strat: STRATS[15].name }) : t('war.card_qimen_idle', { strat: STRATS[15].name })) : u.stop ? tn('war.card_hold', u.stop, { why: holdName(u) }) : null;
  const chips = [u.qimen ? t('war.qimen_days', { n: u.qimen }) : null, u.stop ? t('war.hold_days', { why: holdName(u), n: u.stop }) : null, field.ambush?.[u.side]?.u === u ? t('war.in_ambush') : null].filter(Boolean);
  // 兵 and 体 are the bars' own figures above, so the list starts at 武力: four pairs a row fit even a card squeezed beside the other.
  const dl = [['war', o.war], ['int', o.int], ['virtue', o.virtue], ['loyalty', o.loyalty], ['level', o.level], ['exp', expText(o)], ['army', armyName(o.army)], ['ground', village ? t('war.card_village') : field.ground(u.x, u.y)]]
    .map(([k, v]) => [t(`war.card_${k}`), v]);
  const gear = h('div', { class: `gear${flash ? ' flash' : ''}` },
    h('span', {}, gearIcon(w ? o.weapon : null), w ? t('war.card_weapon', { item: equipName(o.weapon), n: w.atk }) : t('war.card_weapon_none')),
    h('span', {}, gearIcon(a ? 24 + o.armor : null), a ? t('war.card_armor', { item: equipName(24 + o.armor), n: a.dfn }) : t('war.card_armor_none')));
  if (flash) setTimeout(() => gear.classList.remove('flash'), 600);
  return h('div', { class: `panel unitpanel${side === 'right' ? ' compare' : ''}`, 'data-unit': u.id },
    portrait,
    h('div', { class: 'info' },
      h('div', { class: 'head' }, h('h3', { class: mine ? 'mine' : 'foe' }, `${u.commander ? '★' : ''}${name(u.id)}`),
        h('div', { class: 'bars' }, bar('troops', t('war.card_troops'), o.soldiers, TROOPS_FULL, o.soldiers, t('war.card_troops_tip')), bar('hp', t('war.card_hp'), o.hp, maxHp, `${o.hp}/${maxHp}`, t('war.card_hp_tip')))),
      h('dl', {}, ...dl.flatMap(([k, v]) => [h('dt', {}, k), h('dd', {}, v)])),
      gear,
      chips.length || trapped ? h('div', { class: 'chips' }, ...chips.map((c) => h('i', { class: 'chip' }, c)), trapped ? h('span', { class: 'hint bad' }, trapped) : null) : null,
      hint ? h('div', { class: 'hint' }, hint) : hint === '' ? h('div', { class: 'hint keep', 'aria-hidden': 'true' }) : null),
    acts.length ? h('div', { class: 'acts' }, ...acts) : null);
}

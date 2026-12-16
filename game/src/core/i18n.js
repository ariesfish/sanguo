// Display text. Data, configuration and rules hold only symbols (an officer's or city's key, enum values such as
// army 'mountain' or village 'rice_shop', ui.* message ids); this module maps a symbol to the text shown, in the language
// chosen under 系统 → 文字 (src/lang.js, which calls setLocale before any screen is built). The tables are
// locales/<locale>/<namespace>.json, bundled by tools/i18n_build.mjs into src/core/locales/<locale>.js. 繁體 reads the zh-Hans
// text and lang.js converts it where it reaches the screen, as before.
//   t('ui.records.saved')                       → '已记录'
//   t('ui.shop.buy_confirm', { who, item, n })  → {who} {item} {n} filled in
//   nameOf('officer', 'cao_cao')                → '曹操' / 'Cao Cao'
// A key missing in the current locale falls back to zh-Hans, then English, then the key itself: nothing is ever shown blank
// (a pack that names its things in one language only shows those names in every language).
// Pure (no DOM, core/ only): the rules core and node tools import it too; the locale is zh-Hans until setLocale says otherwise.
// Look text up when it is shown, never in a module's top level: a table built at load would keep the language of the first import.
import ZH from './locales/zh-Hans.js';
import EN from './locales/en.js';
import JA from './locales/ja.js';

export const LOCALES = ['zh-Hans', 'en', 'ja'];
const BASE = { 'zh-Hans': ZH, en: EN, ja: JA };
// A data pack's own names (core/pack.js `strings`), over the base tables while it is in play.
let extra = {};
let current = 'zh-Hans';

export const locale = () => current;
// The page's language (src/lang.js, at load), or a test's or tool's.
export function setLocale(l) { if (BASE[l]) current = l; }
const look = (l, key) => extra[l]?.[key] ?? BASE[l]?.[key];
export const has = (key, l = current) => look(l, key) != null;

const fill = (s, vars) => s.replace(/\{(\w+)\}/g, (m, k) => (vars[k] != null ? String(vars[k]) : m));
export function t(key, vars) {
  const s = look(current, key) ?? look('zh-Hans', key) ?? look('en', key) ?? key;
  return vars ? fill(s, vars) : s;
}
// A count in a sentence: `${key}.one` for 1 when the locale has it (English), else `${key}`; {n} is the count.
export function tn(key, n, vars = {}) {
  const k = n === 1 && has(`${key}.one`) ? `${key}.one` : key;
  return t(k, { n, ...vars });
}
// The name of a thing the data names by symbol: nameOf('officer', o.key), nameOf('village', v.kind).
export const nameOf = (ns, key) => (key == null ? '' : t(`${ns}.${key}`));
// Every language's name for it (a search box matches any of them: 曹操, Cao Cao, 曹操 in the Japanese release).
export function namesOf(ns, key) {
  const names = LOCALES.map((l) => look(l, `${ns}.${key}`));
  // Keep pre-correction spellings searchable without ever showing them as an officer's name.
  if (ns === 'officer') for (const l of LOCALES) names.push(BASE[l][`officer_alias.${key}`]);
  return [...new Set(names.filter((s) => s != null))];
}
// The symbol whose name, in any language, is `text` (exact): for reading what a player typed, or an older pack's names.
export function symbolOf(ns, text, l = null) {
  const pre = `${ns}.`;
  for (const loc of l ? [l] : LOCALES) {
    for (const table of [extra[loc], BASE[loc]]) for (const [k, v] of Object.entries(table ?? {})) if (v === text && k.startsWith(pre)) return k.slice(pre.length);
  }
  return null;
}
// A pack's strings: { locale: { key: text } }; null clears them (back to the base game).
export function setExtra(strings) { extra = strings ? structuredClone(strings) : {}; }
// The whole base table of a locale (tools and tests).
export const table = (l = 'zh-Hans') => BASE[l];

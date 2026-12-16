// 数据包 (docs/战略地图数据包扩展设计_2026-11-17.md): a mod is a folder of JSON under mods/<id>/ that adds cities, roads,
// factions and officers to the game's data, or changes the opening state of the original ones. It is merged here into
// one object of the same shape as data/game-data.json before setData; the rules read only the merged object.
// Pure data (no DOM, no three.js), so tools/check_pack.mjs runs the very same merge and checks in node.
//
// With no pack the merge never runs: the data is game-data.json plus the hand-kept map fields of data/base-map.json,
// and every rule, draw and record stays as before (AGENTS.md rule 4).

import { t, t as tr, table } from './i18n.js'; // tr: in checkTroops, whose argument is called t

// pack.json "game": the layout of the files below. 2: symbols in the data, names in locales/<locale>.json; 1: names in 简体
// (still read, fromLegacy).
export const PACK_FORMAT = 2;
export const PACK_FILES = ['cities.json', 'roads.json', 'factions.json', 'officers.json']; // all optional; pack.json is required
export const FIRST_MOD_FACTION = 8, MAX_MOD_FACTIONS = 8; // 7 is NONE (no owner) and stays a placeholder: 8–15 fit 4 territory bits
const NONE = 7;
export const TIERS = ['capital', 'major', 'county', 'pass'];
// The building style a new city's sand-table model is drawn in (docs/城池风格模型_方案_2026-11-22.md): looks only, no rule
// reads it, so it is not in the save format. han is the default and is left out of the merged record.
export const STYLES = ['han', 'japan', 'korea'];
// The troop looks a new faction's 白兵 squads may wear in place of an original kind's (docs/扩展兵种_方案_2026-11-24.md): looks only,
// each borrows its kind's rules, frames and clips, so no rule reads it and it is not in the save format. The pictures
// (assets/ai/sprites/troops/<side>-<look>[-v2][-turn]) ship with the open-source repository, not in the release packages
// (desktop/build-app.mjs): without them a squad wears its original kind's look.
export const TROOP_LOOKS = { soldier: ['hillman', 'ashigaru'], cavalry: ['elephant', 'steppe'] };
// The women generals' battle looks a new officer may wear in place of his `like` officer's 白兵 sprite, 单挑 strips and war-map
// march strip (tools/heroine_prompts.mjs, one per weapon class): looks only, no rule reads them and they are not in the save
// format; the portrait, faces and every number still come from `like`. The pictures (assets/ai/sprites/{officers,duel,march}/
// <look>*, listed in sprites/heroines.json) ship with the open-source repository, not in the release packages
// (desktop/build-app.mjs): without them the officer fights in his `like` officer's look.
export const HEROINE_LOOKS = { 'f-spear': 'spear', 'f-blade': 'blade', 'f-sword': 'sword' };
export const weaponClassOf = (weapon) => ['sword', 'blade', 'spear'][Math.floor(weapon / 8)];
// The battle look of an officer with no strips of his own: his side's generic general (`attacker` / `defender`, the glaive) in the
// weapon class he holds at that moment — `<side>-spear` or `<side>-sword` for the other two (equipment 0–7 剑, 8–15 刀, 16–23 枪,
// the groups the 单挑 hit table reads). A weapon he buys or wins changes it from the next view built; a missing set falls back to
// the glaive in the views.
export const genericArt = (look, weapon) => { const c = weaponClassOf(weapon); return c && c !== 'blade' ? `${look}-${c}` : look; };
export const MIN_CITY_GAP = 0.9; // board units between two seats (the closest original pair, 兖州–豫州, is 1.13 apart as drawn)

// The map fields of the original 30 (data/base-map.json) go onto game-data.json's cities by id.
const MAP_FIELDS = ['lon', 'lat', 'seat', 'tier', 'bank', 'fort', 'hist'];
export function withBaseMap(d, base) {
  for (const s of base.cities) for (const k of MAP_FIELDS) if (s[k] !== undefined) d.cities[s.id][k] = s[k];
  return d;
}

// ---------- Field checks ----------
// Display names reach the page as text in some places and as markup in others (city tags, notices): no markup characters at all.
// An apostrophe is fine (Chang'an): names go into text and into double-quoted attributes only, never a single-quoted one.
const SAFE_NAME = /^[^<>&"`\\\u0000-\u001f\u007f]{1,24}$/u, SAFE_TEXT = /^[^<>&"`\\\u0000-\u001f\u007f]{0,200}$/u;
// A seat's name is longer than a city's in a spelt-out language ('Xiangping (Liaodong Commandery seat)'): up to 80.
// A seat's text: up to 200, as format 1 took it (its `seat` was optional text of 0–200), so an older pack upgrades unchanged.
const SAFE_SEAT = /^[^<>&"`\\\u0000-\u001f\u007f]{1,200}$/u;
const SLUG = /^[a-z0-9][a-z0-9-]{0,39}$/, VERSION = /^\d{1,4}\.\d{1,4}(\.\d{1,4})?$/, COLOR = /^#[0-9a-fA-F]{6}$/;
// A symbol: what the data calls a city, officer or faction (its name in each language is in the pack's locales/).
export const KEY = /^[a-z][a-z0-9_]{0,59}$/;
export const ARMIES = ['plain', 'mountain', 'water'];
// The languages a pack may name its things in (locales/<locale>.json beside its data files), and what those files may name.
export const PACK_LOCALES = ['zh-Hans', 'en', 'ja'];
const STRING_NS = ['officer', 'city', 'faction', 'seat', 'pack'];
const CITY_NUM = { gold: [0, 9999], rice: [0, 9999], pop: [0, 9999], land: [0, 999], industry: [0, 999], disaster: [0, 99], gov: [0, 100], reserve: [0, 10000], treasure: [0, 99] };
export const OFFICER_NUM = { hp: [1, 100], war: [1, 100], int: [1, 100], loyalty: [1, 100], virtue: [1, 100], exp: [0, 49999], soldiers: [0, 1000],
  weapon: [0, 23], armor: [0, 7], level: [1, 8], year: [189, 300], death: [189, 400] };
const CITY_ADD = new Set(['key', 'lon', 'lat', 'tier', 'style', 'like', 'calamity', 'faction', 'search', ...Object.keys(CITY_NUM), 'facilities', 'rice_rate', 'shop', 'field_shop', 'ai_shop', 'note']);
const CITY_EDIT = new Set(['city', 'faction', ...Object.keys(CITY_NUM), 'note']);
const OFFICER_ADD = new Set(['key', 'like', 'look', 'troops', 'city', 'appear', 'faction', 'army', ...Object.keys(OFFICER_NUM), 'note']);
const OFFICER_EDIT = new Set(['officer', 'city', 'troops', ...Object.keys(OFFICER_NUM), 'army', 'note']);
const FACTION_ADD = new Set(['key', 'ruler', 'like', 'colors', 'troops', 'succession', 'join', 'prefer', 'note']);
const META = new Set(['id', 'version', 'author', 'game', 'regions', 'note']);

// The longitude and latitude a seat may take: the original board (src/worldmap.js LON0…LAT1), or a declared region's box.
export const BASE_BOX = { lon: [97.5, 125], lat: [20, 43] };

// The boards the regions a pack names stand on, [[board, { lon, lat }]] in the order named; a board inside another's box (east
// inside japan's) is left to that one, which has the same land.
export function regionBoards(regions, index = {}) {
  const all = regions.flatMap((r) => { const e = index?.[r]; return !e ? [] : e.boards ? Object.entries(e.boards) : [[r, e]]; });
  const inside = (a, b) => a.lon[0] >= b.lon[0] && a.lon[1] <= b.lon[1] && a.lat[0] >= b.lat[0] && a.lat[1] <= b.lat[1];
  return all.filter(([n, b], i) => all.findIndex(([m]) => m === n) === i && !all.some(([m, c]) => m !== n && inside(b, c) && !(inside(c, b) && m > n)));
}

// ---------- Format 1 (names in 简体) ----------
// The first packs named their things in 简体 and pointed at the original ones by their 简体 names ("洛阳", "关羽", "曹操"),
// with a 简体 pack name and description in pack.json. They still load: each name becomes a symbol (the original's own when
// the name is one of the base game's, else `<pack>_<kind><n>`), and the 简体 names become the pack's zh-Hans strings.
const LEGACY_ARMY = { 平: 'plain', 山: 'mountain', 水: 'water' };
// The symbol of the base game's thing of kind ns ('officer', 'city', 'faction') whose 简体 name is `name`, or null: the base zh-Hans
// table alone, never the names of a pack that may still be loaded (core/i18n.js setExtra), so the pack played before cannot claim them.
const legacyIndex = new Map();
export function legacySymbol(ns, name) {
  if (!legacyIndex.has(ns)) {
    const pre = `${ns}.`, m = new Map();
    for (const [k, v] of Object.entries(table('zh-Hans'))) if (k.startsWith(pre) && !m.has(v)) m.set(v, k.slice(pre.length));
    legacyIndex.set(ns, m);
  }
  // Format 1 refers to officers by the Chinese name printed in the release the author used.
  return legacyIndex.get(ns).get(name) ?? (ns === 'officer' ? legacySymbol('officer_alias', name) : null);
}
export function fromLegacy(pack, symbolOf = legacySymbol) {
  const meta = pack.meta ?? {}, id = String(meta.id ?? 'pack').replace(/[^a-z0-9]/g, '_').replace(/^[^a-z]/, 'p$&');
  // where: each string's place in the files the author wrote, so a mistake in it is reported there (not in a locales/ file
  // a format-1 pack does not have).
  const zh = {}, where = {}, out = { meta: { ...meta, game: 2 }, legacy: true, where };
  delete out.meta.name; delete out.meta.description;
  if (meta.name != null) { zh['pack.name'] = meta.name; where['pack.name'] = 'pack.json name'; }
  if (meta.description != null) { zh['pack.description'] = meta.description; where['pack.description'] = 'pack.json description'; }
  const own = { officer: new Map(), city: new Map(), faction: new Map() };
  const isObj = (o) => o && typeof o === 'object' && !Array.isArray(o);
  const keyFor = (ns, name, i, tag, at) => {
    if (typeof name !== 'string') return name; // left as written: the merge says what is wrong with it
    // A second thing of the same name gets the first one's key, which the merge refuses as a duplicate (format 1 did too).
    if (own[ns].has(name)) return own[ns].get(name);
    const k = symbolOf(ns, name) ?? `${id}_${tag}${i}`;
    if (!own[ns].has(name)) own[ns].set(name, k);
    zh[`${ns}.${k}`] = name; where[`${ns}.${k}`] = `${at} name`;
    return k;
  };
  const ref = (ns, v) => (typeof v !== 'string' ? v : own[ns].get(v) ?? symbolOf(ns, v) ?? v);
  const list = (v) => (Array.isArray(v) ? v : v);
  // Names first (references may point at a thing added further down the same file, or in another file).
  const cities = isObj(pack.cities) ? structuredClone(pack.cities) : pack.cities, officers = isObj(pack.officers) ? structuredClone(pack.officers) : pack.officers;
  const factions = Array.isArray(pack.factions) ? structuredClone(pack.factions) : pack.factions;
  if (Array.isArray(factions)) factions.forEach((f, i) => { if (isObj(f) && 'name' in f) { f.key = keyFor('faction', f.name, i, 'f', `factions.json [${i}]`); delete f.name; } });
  if (Array.isArray(officers?.add)) officers.add.forEach((o, i) => { if (isObj(o) && 'name' in o) { o.key = keyFor('officer', o.name, i, 'o', `officers.json add[${i}]`); delete o.name; } });
  if (Array.isArray(cities?.add)) cities.add.forEach((c, i) => {
    if (!isObj(c)) return;
    if ('name' in c) { c.key = keyFor('city', c.name, i, 'c', `cities.json add[${i}]`); delete c.name; }
    // An empty seat was the same as none in format 1: the city's own name stands for it.
    if (c.seat != null) { if (typeof c.key === 'string' && c.seat !== '') { zh[`seat.${c.key}`] = c.seat; where[`seat.${c.key}`] = `cities.json add[${i}] seat`; } delete c.seat; }
  });
  // Then every reference.
  if (Array.isArray(factions)) for (const f of factions) if (isObj(f)) {
    f.ruler = ref('officer', f.ruler); f.like = ref('faction', f.like);
    for (const k of ['succession', 'join', 'prefer']) if (Array.isArray(f[k])) f[k] = f[k].map((v) => ref('officer', v));
  }
  if (isObj(officers)) {
    for (const o of list(officers.add) ?? []) if (isObj(o)) {
      o.like = ref('officer', o.like); if ('city' in o) o.city = ref('city', o.city); if ('faction' in o) o.faction = ref('faction', o.faction);
      if (LEGACY_ARMY[o.army]) o.army = LEGACY_ARMY[o.army];
    }
    for (const o of list(officers.edit) ?? []) if (isObj(o)) {
      o.officer = ref('officer', o.officer); if ('city' in o) o.city = ref('city', o.city);
      if (LEGACY_ARMY[o.army]) o.army = LEGACY_ARMY[o.army];
    }
  }
  if (isObj(cities)) {
    for (const c of list(cities.add) ?? []) if (isObj(c)) {
      c.like = ref('city', c.like); if ('faction' in c) c.faction = ref('faction', c.faction);
      if (Array.isArray(c.search)) c.search = c.search.map((v) => ref('officer', v));
    }
    for (const c of list(cities.edit) ?? []) if (isObj(c)) { c.city = ref('city', c.city); if ('faction' in c) c.faction = ref('faction', c.faction); }
  }
  const roads = Array.isArray(pack.roads) ? pack.roads.map((r) => (Array.isArray(r) ? r.map((v) => ref('city', v)) : r)) : pack.roads;
  return { ...out, cities, officers, factions, roads, locales: { 'zh-Hans': zh } };
}

// pack: { meta: pack.json, cities, roads, factions, officers, locales: { 'zh-Hans': {…}, en: {…} } } as parsed (missing files undefined).
// opts.regions: the official extension regions open to packs (assets/ai/sandtable/regions/index.json): { name: { lon: [w, e], lat: [s, n] } }
// for a region that is one board of its name, or { name: { boards: { board: { lon, lat }, … } } } for one opened as several boards
// together (japan: the north strip and the east of the table to 46°N, so the table stays one rectangle; regionBoards).
// opts.symbolOf(ns, 简体 name) → symbol: reads a format-1 pack's names (legacySymbol by default: the base zh-Hans table).
// Returns { data, errors }: data is null when anything is wrong (the game then never starts on half a pack). The merged data
// carries the pack's strings ({ locale: { key: text } }) as data.strings, for src/i18n.js.
export function mergePack(base, pack, opts = {}) {
  // Each problem as one line, '<file or thing>：<what is wrong>', in the language shown (locales pack.*).
  const errors = [], err = (where, msg) => errors.push(t('pack.at', { where, msg }));
  if (pack?.meta?.game === 1) pack = fromLegacy(pack, opts.symbolOf ?? legacySymbol);
  const d = structuredClone(base);
  const meta = pack?.meta;
  if (!meta || typeof meta !== 'object') return { data: null, errors: [t('pack.at', { where: 'pack.json', msg: t('pack.meta_missing') })] };
  for (const k of Object.keys(meta)) if (!META.has(k) && !(pack.legacy && ['name', 'description'].includes(k))) err('pack.json', t(['name', 'description'].includes(k) ? 'pack.unknown_field_meta' : 'pack.unknown_field', { k, format: PACK_FORMAT }));
  if (!SLUG.test(meta.id ?? '')) err('pack.json', t('pack.bad_id'));
  if (!VERSION.test(meta.version ?? '')) err('pack.json', t('pack.bad_version'));
  if (meta.author != null && !SAFE_TEXT.test(meta.author)) err('pack.json', t('pack.bad_author'));
  if (meta.game !== PACK_FORMAT) err('pack.json', t('pack.bad_game', { format: PACK_FORMAT }));
  const regions = meta.regions ?? [];
  if (!Array.isArray(regions) || regions.some((r) => typeof r !== 'string')) err('pack.json', t('pack.bad_regions'));
  else for (const r of regions) if (!opts.regions?.[r]) err('pack.json', t('pack.unknown_region', { r }));
  const boards = Array.isArray(regions) ? regionBoards(regions, opts.regions) : [];
  const boxes = [BASE_BOX, ...boards.map(([, b]) => b)];

  const list = (file, v, shape) => {
    if (v == null) return shape === 'object' ? {} : [];
    if (shape === 'object' ? (typeof v !== 'object' || Array.isArray(v)) : !Array.isArray(v)) { err(file, t(shape === 'object' ? 'pack.want_object' : 'pack.want_array')); return shape === 'object' ? {} : []; }
    return v;
  };
  const citiesFile = list('cities.json', pack.cities, 'object'), officersFile = list('officers.json', pack.officers, 'object');
  for (const k of Object.keys(citiesFile)) if (!['add', 'edit'].includes(k)) err('cities.json', t('pack.add_edit_only', { k }));
  for (const k of Object.keys(officersFile)) if (!['add', 'edit'].includes(k)) err('officers.json', t('pack.add_edit_only', { k }));
  const addCities = list('cities.json add', citiesFile.add), editCities = list('cities.json edit', citiesFile.edit);
  const addOfficers = list('officers.json add', officersFile.add), editOfficers = list('officers.json edit', officersFile.edit);
  const addFactions = list('factions.json', pack.factions), roads = list('roads.json', pack.roads);
  const unknown = (where, o, allowed) => { for (const k of Object.keys(o)) if (!allowed.has(k)) err(where, t(k === 'name' || k === 'seat' ? 'pack.unknown_field_name' : 'pack.unknown_field', { k, format: PACK_FORMAT })); };
  const isObj = (o) => o && typeof o === 'object' && !Array.isArray(o);
  const nums = (where, o, spec) => {
    for (const [k, [lo, hi]] of Object.entries(spec)) if (o[k] !== undefined && !(Number.isInteger(o[k]) && o[k] >= lo && o[k] <= hi)) err(where, t('pack.int_range', { k, lo, hi }));
  };

  // ---------- The pack's strings: locales/<locale>.json, { "officer.gou_jian": "勾践", "pack.name": "…" } ----------
  const strings = {};
  const locFiles = pack.locales == null ? {} : isObj(pack.locales) ? pack.locales : (err('locales', t('pack.want_object')), {});
  for (const [loc, m] of Object.entries(locFiles)) {
    if (m == null) continue;
    const file = `locales/${loc}.json`;
    if (!PACK_LOCALES.includes(loc)) { err(file, t('pack.unknown_locale', { loc, list: PACK_LOCALES.join(' / ') })); continue; }
    if (!isObj(m)) { err(file, t('pack.want_object')); continue; }
    for (const [k, v] of Object.entries(m)) {
      const ns = k.split('.')[0];
      if (!STRING_NS.includes(ns) || !(ns === 'pack' ? ['pack.name', 'pack.description'].includes(k) : KEY.test(k.slice(ns.length + 1)))) err(file, t('pack.bad_string_key', { k, list: STRING_NS.map((n) => `${n}.<key>`).join(t('rules.list_sep')) }));
      else if (typeof v !== 'string' || !(k === 'pack.description' ? SAFE_TEXT : ns === 'seat' ? SAFE_SEAT : SAFE_NAME).test(v)) err(pack.where?.[k] ?? file, t(k === 'pack.description' ? 'pack.bad_text_desc' : ns === 'seat' ? 'pack.bad_text_seat' : 'pack.bad_text_name', { k }));
      else (strings[loc] ??= {})[k] = v;
    }
  }
  if (!PACK_LOCALES.some((l) => strings[l]?.['pack.name'] != null)) err('locales', t('pack.name_required'));
  const named = (ns, key) => PACK_LOCALES.some((l) => strings[l]?.[`${ns}.${key}`] != null);
  const claimed = new Set(['pack.name', 'pack.description']); // strings that name something the pack adds (the rest are typos)

  // ---------- Symbols and references ----------
  const nOfficers = base.officers.length, nCities = base.cities.length, nFactions = base.factions.length;
  const cityByKey = new Map(base.cities.map((c) => [c.key, c.id])), officerByKey = new Map(base.officers.map((o) => [o.key, o.id]));
  const factionByKey = new Map(base.factions.map((f) => [f.key, f.id]));
  // A reference is an id (number) or a symbol (string); `orig` limits it to the original data. what: 'faction' | 'officer' | 'city'
  // (pack.what_<what> names it).
  const ref = (where, what, v, byKey, count, { orig = false, origCount = count } = {}) => {
    const id = typeof v === 'number' ? v : byKey.get(v);
    if (!Number.isInteger(id) || id < 0 || id >= (orig ? origCount : count) || (what === 'faction' && id === NONE)) { err(where, t(orig ? 'pack.ref_missing_orig' : 'pack.ref_missing', { what: t(`pack.what_${what}`), v: String(v) })); return null; }
    return id;
  };
  // A new thing's key: a symbol of its kind (ns: 'faction' | 'officer' | 'city') no other thing of the kind has, and a name in at
  // least one language.
  const newKey = (where, ns, k, byKey, id) => {
    if (typeof k !== 'string' || !KEY.test(k)) { err(where, t('pack.key_required', { ns })); return; }
    if (byKey.has(k)) { err(where, t('pack.key_dup', { what: t(`pack.what_${ns}`), k })); return; }
    byKey.set(k, id); claimed.add(`${ns}.${k}`);
    // A format-1 pack wrote its name in the data: if that name was refused above, that is the one thing to say.
    if (!named(ns, k) && !pack.where?.[`${ns}.${k}`]) err(where, t('pack.no_name', { ns, k }));
  };

  // ---------- Factions: the 7 originals, a placeholder at NONE, then the pack's from 8 ----------
  if (addFactions.length > MAX_MOD_FACTIONS) err('factions.json', t('pack.too_many_factions', { max: MAX_MOD_FACTIONS, n: addFactions.length }));
  addFactions.forEach((f, i) => {
    const where = `factions.json [${i}]${f?.key ? ` ${f.key}` : ''}`;
    if (!isObj(f)) return err(where, t('pack.want_object'));
    unknown(where, f, FACTION_ADD);
    newKey(where, 'faction', f.key, factionByKey, FIRST_MOD_FACTION + i);
    if (!isObj(f.colors) || !COLOR.test(f.colors.flag ?? '') || !COLOR.test(f.colors.land ?? '')) err(where, t('pack.bad_colors'));
    checkTroops(where, f.troops);
  });
  const factionCount = addFactions.length ? FIRST_MOD_FACTION + Math.min(addFactions.length, MAX_MOD_FACTIONS) : nFactions;
  const factionRef = (where, v) => (v == null ? NONE : ref(where, 'faction', v, factionByKey, factionCount, {}));

  // ---------- Officers: new ones after the 237 ----------
  const newOfficers = [];
  addOfficers.forEach((o, i) => {
    const id = nOfficers + i, where = `officers.json add[${i}]${o?.key ? ` ${o.key}` : ''}`;
    if (!isObj(o)) { err(where, t('pack.want_object')); newOfficers.push(null); return; }
    unknown(where, o, OFFICER_ADD);
    newKey(where, 'officer', o.key, officerByKey, id);
    newOfficers.push(o);
  });
  const officerCount = nOfficers + addOfficers.length;
  const officerRef = (where, v, orig) => ref(where, 'officer', v, officerByKey, officerCount, { orig, origCount: nOfficers });

  // ---------- Cities: new ones after the 30 ----------
  addCities.forEach((c, i) => {
    const id = nCities + i, where = `cities.json add[${i}]${c?.key ? ` ${c.key}` : ''}`;
    if (!isObj(c)) return err(where, t('pack.want_object'));
    newKey(where, 'city', c.key, cityByKey, id);
    if (typeof c.key === 'string') claimed.add(`seat.${c.key}`);
  });
  const cityCount = nCities + addCities.length;
  const cityRef = (where, v, orig) => ref(where, 'city', v, cityByKey, cityCount, { orig, origCount: nCities });

  // Factions into the data (their rulers and lists are checked once officers and cities are placed).
  if (addFactions.length) {
    d.factions.push({ id: NONE, key: null, ruler: null, placeholder: true });
    addFactions.slice(0, MAX_MOD_FACTIONS).forEach((f, i) => {
      const id = FIRST_MOD_FACTION + i, where = `factions.json [${i}] ${f?.key ?? ''}`;
      if (!isObj(f)) return;
      const like = f.like == null ? null : ref(where, 'faction', f.like, factionByKey, nFactions, { orig: true, origCount: nFactions });
      if (f.like == null) err(where, t('pack.faction_like_required'));
      d.factions.push({ id, key: f.key, ruler: null, like: like ?? 0, colors: { flag: f.colors?.flag, land: f.colors?.land }, ...(isObj(f.troops) ? { troops: { ...f.troops } } : {}) });
      const L = like ?? 0;
      for (const row of d.rules.turn_orders) row.push(id); // after the originals, by number (design §5.2)
      for (const e of base.rules.ai_dispatch) if (e.faction_id === L) d.rules.ai_dispatch.push({ ...structuredClone(e), faction_id: id });
      const th = d.rules.ai_domestic.faction_development_threshold_out_of_80; th[NONE] ??= 0; th[id] = th[L];
    });
  }

  // New officers into the data: everything not given is the `like` officer's (art included).
  newOfficers.forEach((o, i) => {
    const id = nOfficers + i, where = `officers.json add[${i}]${o?.key ? ` ${o.key}` : ''}`;
    if (!o) { d.officers.push({ ...structuredClone(base.officers[0]), id, key: `#${id}`, art: 0 }); return; }
    nums(where, o, OFFICER_NUM);
    const like = o.like == null ? (err(where, t('pack.officer_like_required')), 0) : (officerRef(where, o.like, true) ?? 0);
    const L = base.officers[like], appear = o.appear ?? 'initial';
    if (!['initial', 'search', 'join'].includes(appear)) err(where, t('pack.bad_appear'));
    if (o.army != null && !ARMIES.includes(o.army)) err(where, t('pack.bad_army', { list: ARMIES.join(' / ') }));
    if (o.look != null && !Object.hasOwn(HEROINE_LOOKS, o.look)) err(where, t('pack.bad_look', { look: String(JSON.stringify(o.look)), list: Object.keys(HEROINE_LOOKS).map((k) => `"${k}"`).join(' / ') }));
    const pick = (k) => (o[k] !== undefined ? o[k] : L[k]);
    const rec = {
      id, key: o.key, hp: pick('hp'), war: pick('war'), int: pick('int'), loyalty: pick('loyalty'), virtue: pick('virtue'), exp: pick('exp'),
      soldiers: pick('soldiers'), weapon: pick('weapon'), armor: pick('armor'), level: pick('level'), army: pick('army'),
      appear: { initial: 'initial', search: 'search_city', join: 'automatic_faction' }[appear] ?? 'initial',
      year: o.year ?? 189, city: null, faction: null, death: pick('death'), portrait: L.portrait, profile: L.profile, art: L.art ?? like, mod: true,
    };
    if (Object.hasOwn(HEROINE_LOOKS, o.look ?? '')) rec.look = o.look; // looks only: no rule reads it
    checkTroops(where, o.troops); if (isObj(o.troops)) rec.troops = { ...o.troops }; // the squads he leads, looks only too
    if (rec.death < rec.year) err(where, t('pack.death_early', { death: String(rec.death), year: String(rec.year) }));
    if (appear === 'join') { if (o.city != null) err(where, t('pack.join_no_city')); rec.faction = factionRef(where, o.faction ?? null); if (o.faction == null) err(where, t('pack.join_faction_required')); }
    else { if (o.faction != null) err(where, t('pack.faction_join_only')); rec.city = o.city == null ? (err(where, t('pack.city_required')), null) : cityRef(where, o.city); }
    if (appear === 'initial' && rec.year > 189) err(where, t('pack.initial_year'));
    d.officers.push(rec);
  });

  // New cities into the data: what a city needs to stage a war (field, deployment, villages) comes from `like`.
  addCities.forEach((c, i) => {
    const id = nCities + i, where = `cities.json add[${i}]${c?.key ? ` ${c.key}` : ''}`;
    if (!isObj(c)) { d.cities.push({ ...structuredClone(base.cities[0]), id, key: `#${id}`, faction: NONE, officers: [], roads: [] }); return; }
    unknown(where, c, CITY_ADD); nums(where, c, CITY_NUM);
    const like = c.like == null ? (err(where, t('pack.city_like_required')), 0) : (cityRef(where, c.like, true) ?? 0);
    const L = base.cities[like];
    if (!(typeof c.lon === 'number' && typeof c.lat === 'number')) err(where, t('pack.lonlat_required'));
    else if (!boxes.some((b) => c.lon >= b.lon[0] && c.lon <= b.lon[1] && c.lat >= b.lat[0] && c.lat <= b.lat[1])) err(where, t(regions.length ? 'pack.lonlat_outside_regions' : 'pack.lonlat_outside', { lon: c.lon, lat: c.lat }));
    if (!TIERS.includes(c.tier)) err(where, t('pack.bad_tier', { list: TIERS.join(' / ') }));
    if (c.style != null && !STYLES.includes(c.style)) err(where, t('pack.bad_style', { list: STYLES.join(' / ') }));
    if (c.calamity != null && !['drought', 'flood'].includes(c.calamity)) err(where, t('pack.bad_calamity'));
    // Its seat's name is the pack's seat.<key> when it wrote one; else the 说明 shows the city's own name.
    const rec = { ...structuredClone(L), id, key: c.key, faction: factionRef(where, c.faction ?? null), officers: [], roads: [],
      lon: c.lon, lat: c.lat, seat: typeof c.key === 'string' && named('seat', c.key) ? c.key : null, tier: c.tier, like, mod: true };
    delete rec.bank; delete rec.fort; delete rec.hist;
    if (c.style && c.style !== 'han') rec.style = c.style;
    for (const k of Object.keys(CITY_NUM)) if (c[k] !== undefined) rec[k] = c[k];
    for (const k of ['facilities', 'rice_rate', 'shop', 'field_shop', 'ai_shop']) if (c[k] !== undefined) rec[k] = structuredClone(c[k]);
    if (c.facilities !== undefined && (!isObj(c.facilities) || Object.keys(c.facilities).some((k) => !['weapons', 'school', 'market', 'hospital'].includes(k) || typeof c.facilities[k] !== 'boolean'))) err(where, t('pack.bad_facilities'));
    if (c.rice_rate !== undefined && !(Array.isArray(c.rice_rate) && c.rice_rate.length === 2 && c.rice_rate.every((v) => Number.isInteger(v) && v >= 0 && v <= 255))) err(where, t('pack.bad_rice_rate'));
    for (const k of ['shop', 'field_shop', 'ai_shop']) if (c[k] !== undefined && !(Array.isArray(c[k]) && c[k].every((v) => Number.isInteger(v) && v >= 0 && v < base.equipment.length))) err(where, t('pack.bad_shop', { k }));
    d.cities.push(rec);
    d.maps.push(structuredClone(base.maps[like]));
    d.deploy[String(id)] = structuredClone(base.deploy[String(like)]);
    if (base.villages[String(like)]) d.villages[String(id)] = structuredClone(base.villages[String(like)]);
    if (c.calamity === 'drought' || c.calamity === 'flood') d.rules[`${c.calamity}_cities`].push(id); // the original tables keep their cities and order
    if (c.search != null) {
      if (!Array.isArray(c.search)) err(where, t('pack.bad_search'));
      else d.search_table[String(id)] = c.search.map((v) => officerRef(`${where} search`, v)).filter((v) => v != null);
    }
  });

  // Edits of the original cities' opening state.
  editCities.forEach((c, i) => {
    const where = `cities.json edit[${i}]${c?.city != null ? ` ${c.city}` : ''}`;
    if (!isObj(c)) return err(where, t('pack.want_object'));
    if ('lon' in c || 'lat' in c) err(where, t('pack.no_move_orig_city'));
    unknown(where, c, CITY_EDIT); nums(where, c, CITY_NUM);
    const id = c.city == null ? (err(where, t('pack.city_required')), null) : cityRef(where, c.city, true);
    if (id == null) return;
    const rec = d.cities[id];
    for (const k of Object.keys(CITY_NUM)) if (c[k] !== undefined) rec[k] = c[k];
    if ('faction' in c) rec.faction = factionRef(where, c.faction);
  });

  // Roads, both ways; a pack only adds.
  roads.forEach((r, i) => {
    const where = `roads.json [${i}]`;
    if (!Array.isArray(r) || r.length !== 2) return err(where, t('pack.bad_road'));
    const [a, b] = r.map((v) => cityRef(where, v));
    if (a == null || b == null) return;
    if (a === b) return err(where, t('pack.road_loop'));
    if (d.cities[a].roads.includes(b)) return err(where, t('pack.road_dup', { a: String(d.cities[a].key), b: String(d.cities[b].key) }));
    d.cities[a].roads.push(b); d.cities[b].roads.push(a);
  });

  // Officers onto their cities: the new initial ones, then any original moved by an edit.
  // A new officer goes into an original queue (an original city's search_table, an original faction's join_table) by year, after
  // everyone who comes out the same year or earlier: a queue is taken head first and its head waits for his year (game.js
  // queueHead), so one appended behind an original of a later year would wait for that one too. A pack cannot reorder an original
  // queue (a city edit takes no search); its own city's or house's queue keeps the author's order: the search / join list it
  // writes, then the rest as written.
  const byYear = (q, id) => {
    if (q.includes(id)) return;
    const at = q.findIndex((x) => d.officers[x].year > d.officers[id].year);
    if (at < 0) q.push(id); else q.splice(at, 0, id);
  };
  newOfficers.forEach((o, i) => {
    const rec = d.officers[nOfficers + i];
    if (!o || rec.city == null) return;
    if (rec.appear === 'initial') d.cities[rec.city].officers.push(rec.id);
    else if (rec.appear === 'search_city') {
      const q = (d.search_table[String(rec.city)] ??= []);
      if (rec.city < nCities) byYear(q, rec.id); else if (!q.includes(rec.id)) q.push(rec.id);
    }
  });
  editOfficers.forEach((o, i) => {
    const where = `officers.json edit[${i}]${o?.officer != null ? ` ${o.officer}` : ''}`;
    if (!isObj(o)) return err(where, t('pack.want_object'));
    unknown(where, o, OFFICER_EDIT); nums(where, o, OFFICER_NUM);
    const id = o.officer == null ? (err(where, t('pack.officer_required')), null) : officerRef(where, o.officer, true);
    if (id == null) return;
    const rec = d.officers[id];
    if (o.army != null && !ARMIES.includes(o.army)) err(where, t('pack.bad_army', { list: ARMIES.join(' / ') }));
    for (const k of [...Object.keys(OFFICER_NUM), 'army']) if (o[k] !== undefined && k !== 'year') rec[k] = o[k];
    checkTroops(where, o.troops); if (isObj(o.troops)) rec.troops = { ...o.troops };
    if (o.year !== undefined) err(where, t('pack.no_orig_year'));
    if (o.city !== undefined) {
      if (rec.appear !== 'initial') return err(where, t('pack.move_initial_only'));
      const to = cityRef(where, o.city); if (to == null) return;
      const from = d.cities.find((c) => c.officers.includes(id));
      if (from) from.officers = from.officers.filter((x) => x !== id);
      d.cities[to].officers.push(id); rec.city = to;
    }
  });
  // ---------- Faction lists and rulers ----------
  const crowned = new Set(base.factions.map((x) => x.ruler));
  addFactions.slice(0, MAX_MOD_FACTIONS).forEach((f, i) => {
    const id = FIRST_MOD_FACTION + i, where = `factions.json [${i}]${f?.key ? ` ${f.key}` : ''}`;
    if (!isObj(f)) return;
    const ruler = f.ruler == null ? (err(where, t('pack.ruler_required')), null) : officerRef(where, f.ruler);
    if (ruler != null) {
      const o = d.officers[ruler], c = d.cities.find((x) => x.officers.includes(ruler));
      if (crowned.has(ruler)) err(where, t('pack.ruler_taken', { who: String(o.key) }));
      crowned.add(ruler);
      if (!c) err(where, t('pack.ruler_no_city', { who: String(o.key) }));
      else if (c.faction !== id) err(where, t('pack.ruler_city_not_own', { who: String(o.key), city: String(c.key) }));
      else c.officers = [ruler, ...c.officers.filter((x) => x !== ruler)]; // a ruler leads his own city (game.js crown)
      d.factions[id].ruler = ruler;
    }
    const ids = (k) => (f[k] == null ? [] : Array.isArray(f[k]) ? f[k].map((v) => officerRef(`${where} ${k}`, v)).filter((v) => v != null) : (err(where, t('pack.want_officers', { k })), []));
    d.succession[String(id)] = ids('succession');
    d.join_table[String(id)] = [...ids('join'), ...newOfficers.flatMap((o, k) => (o && d.officers[nOfficers + k].appear === 'automatic_faction' && d.officers[nOfficers + k].faction === id ? [nOfficers + k] : []))];
    const prefer = ids('prefer'); if (prefer.length) d.rules.search_preference[String(id)] = prefer;
  });
  // A join officer of an original faction goes into its queue by year, as a search officer into his city's (byYear).
  newOfficers.forEach((o, k) => {
    const rec = d.officers[nOfficers + k];
    if (o && rec.appear === 'automatic_faction' && rec.faction != null && rec.faction < nFactions) byYear(d.join_table[String(rec.faction)] ??= [], rec.id);
  });

  // ---------- Whole-map checks ----------
  const cityAt = (c) => t('pack.where_city', { key: String(c.key) });
  for (const c of d.cities) {
    if (c.officers.length > 10) err(cityAt(c), t('pack.too_many_officers', { n: c.officers.length }));
    if (c.faction !== NONE && !c.officers.length) err(cityAt(c), t('pack.owned_no_officers'));
    if (c.faction === NONE && c.officers.length) err(cityAt(c), t('pack.officers_no_owner'));
  }
  for (const f of d.factions) if (!f.placeholder && f.ruler != null && !d.cities.some((c) => c.faction === f.id)) err(t('pack.where_faction', { key: String(f.key) }), t('pack.no_city_start'));
  for (const f of base.factions) {
    const c = d.cities.find((x) => x.officers.includes(f.ruler));
    if (!c || c.faction !== f.id) err(t('pack.where_orig_faction', { key: String(f.key) }), t('pack.orig_ruler_lost'));
  }
  // Every city reachable by road from every other (an island no army can reach would never fall).
  const seen = new Set([0]), stack = [0];
  while (stack.length) for (const n of d.cities[stack.pop()].roads) if (!seen.has(n)) { seen.add(n); stack.push(n); }
  const cut = d.cities.filter((c) => !seen.has(c.id)).map((c) => c.key);
  if (cut.length) err('roads.json', t('pack.cut_off', { list: cut.join(t('rules.list_sep')) }));
  // Seats apart: a new seat at least MIN_CITY_GAP board units from every other (x is 0.9 per degree of longitude).
  for (const c of d.cities.slice(nCities)) for (const o of d.cities) {
    if (o.id >= c.id || typeof c.lon !== 'number' || typeof o.lon !== 'number') continue;
    const gap = Math.hypot((c.lon - o.lon) * 0.9, c.lat - o.lat);
    if (gap < MIN_CITY_GAP) err(cityAt(c), t('pack.too_close', { other: String(o.key), gap: gap.toFixed(2), min: MIN_CITY_GAP }));
  }
  // A string that names nothing the pack adds is a slip of the pen (a key spelt two ways).
  for (const [loc, m] of Object.entries(strings)) for (const k of Object.keys(m)) if (!claimed.has(k)) err(`locales/${loc}.json`, t('pack.unclaimed', { k }));
  if (errors.length) return { data: null, errors };
  d.strings = strings;
  d.pack = { id: meta.id, version: meta.version, author: meta.author ?? '', regions: [...regions], boards: boards.map(([n]) => n), ...(pack.legacy ? { legacy: true } : {}) };
  return { data: d, errors };

  // Troop looks ({ soldier: 'ashigaru', cavalry: 'steppe' }, TROOP_LOOKS) on a new faction or on an officer, new or original.
  function checkTroops(where, t) {
    if (t == null) return;
    const how = Object.entries(TROOP_LOOKS).map(([k, v]) => `"${k}": ${v.map((x) => `"${x}"`).join(' / ')}`).join(tr('pack.sep'));
    if (!isObj(t) || !Object.keys(t).length) err(where, tr('pack.bad_troops', { how }));
    else for (const [k, v] of Object.entries(t)) if (!TROOP_LOOKS[k]?.includes(v)) err(where, tr('pack.bad_troop_look', { k, v: String(JSON.stringify(v)), how }));
  }
}

// The 主 of a version: records of a pack load while it stays the same (design §5.3).
export const major = (v) => Number(String(v ?? '').split('.')[0]);

// Browser loading: mods/<id>/pack.json, the optional data files and locales/<locale>.json. fetchJson(url) → parsed or undefined
// when the file is missing.
export async function readPack(id, fetchJson) {
  if (!SLUG.test(id)) return { errors: [t('pack.bad_pack_id', { id: String(id) })] };
  const dir = `mods/${id}/`, files = {};
  let meta;
  try { meta = await fetchJson(`${dir}pack.json`); } catch { return { errors: [t('pack.bad_json', { file: `mods/${id}/pack.json` })] }; }
  if (meta === undefined) return { errors: [t('pack.not_found', { file: `mods/${id}/pack.json` })] };
  const errors = [];
  for (const f of PACK_FILES) {
    try { files[f.replace('.json', '')] = await fetchJson(dir + f); } catch { errors.push(t('pack.bad_json', { file: `mods/${id}/${f}` })); }
  }
  if (meta?.game !== 1) {
    files.locales = {};
    for (const l of PACK_LOCALES) {
      try { const m = await fetchJson(`${dir}locales/${l}.json`); if (m !== undefined) files.locales[l] = m; } catch { errors.push(t('pack.bad_json', { file: `mods/${id}/locales/${l}.json` })); }
    }
  }
  if (meta?.id !== id) errors.push(t('pack.id_mismatch', { id: String(meta?.id), dir: id }));
  return { pack: { meta, ...files }, errors };
}

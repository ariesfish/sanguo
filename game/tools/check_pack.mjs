// 数据包校验 (docs/战略地图数据包扩展设计_2026-11-17.md §5.6): the same merge and checks the game makes when it loads a pack
// (src/core/pack.js), plus the geography only the board can tell: every new seat on land of the original sand table or of a
// region the pack declares, its town's footprint clear of the water.
//   node game/tools/check_pack.mjs game/mods/<id>      one pack; exit 1 and every problem listed
//   node game/tools/check_pack.mjs --all [--index]         every pack under mods/; --index rewrites mods/index.json (the
//                                                               list the title screen offers, as a static server cannot list a folder)
//   --lang <locale> (zh-Hans, en, ja): the language of the report, zh-Hans when not given (core/i18n.js, locales pack.*)
// Only the pack's fixed files are read (pack.json, cities.json, roads.json, factions.json, officers.json, locales/<locale>.json):
// nothing else in or out of it.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { withBaseMap, mergePack, PACK_FILES, PACK_LOCALES, HEROINE_LOOKS, weaponClassOf } from '../src/core/pack.js';
import { setExtra, nameOf, setLocale, t, tn } from '../src/core/i18n.js';
import { regionHeights, gridHeightAt } from '../src/regionseam.js';

const MVP = fileURLToPath(new URL('..', import.meta.url)), MODS = path.join(MVP, 'mods');
const json = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));
const base = withBaseMap(json(path.join(MVP, 'data/game-data.json')), json(path.join(MVP, 'data/base-map.json')));
const REGIONS_DIR = path.join(MVP, 'assets/ai/sandtable/regions');
const regionIndex = fs.existsSync(path.join(REGIONS_DIR, 'index.json')) ? json(path.join(REGIONS_DIR, 'index.json')) : {};
// A town's half footprint by tier (tools/blender_sandtable.py SIZE): its whole model must stand on land.
const HALF = { capital: 0.58, major: 0.45, county: 0.34, pass: 0.43 };
const toX = (lon) => (lon - 111.5) * 0.9, toZ = (lat) => -(lat - 31.5); // src/worldmap.js

// A baked board's ground height (src/sandtable.js heightAt), from its board.json and height.bin.
function readBoard(dir) {
  const meta = json(path.join(dir, 'board.json')), raw = fs.readFileSync(path.join(dir, 'height.bin'));
  return { meta, height: new Uint16Array(raw.buffer, raw.byteOffset, raw.byteLength / 2) };
}
const shape = ({ meta }, heightAt) => { const [X0, X1, Z0, Z1] = meta.box; return { meta, inside: (x, z) => x >= X0 && x <= X1 && z >= Z0 && z <= Z1, heightAt, sea: meta.sea }; };
const baseBoard = (() => { const b = readBoard(path.join(MVP, 'assets/ai/sandtable/board')); return shape(b, gridHeightAt(b.meta, Float32Array.from(b.height, (v) => b.meta.h[0] + v / 65535 * (b.meta.h[1] - b.meta.h[0])))); })();
// The boards a pack stands on (its data.pack.boards) with the original, each region's heights eased into the boards it lies flush
// against as both maps stand them (src/regionseam.js): land the easing sinks under the sea there is sea to the check too.
const boardSets = new Map();
export function boardsFor(names) {
  const key = names.join(',');
  if (!boardSets.has(key)) {
    const rs = names.filter((n) => fs.existsSync(path.join(REGIONS_DIR, n, 'board.json'))).map((n) => ({ name: n, ...readBoard(path.join(REGIONS_DIR, n)) }));
    const at = regionHeights(rs, baseBoard), set = { base: baseBoard };
    rs.forEach((r, k) => { set[r.name] = shape(r, at[k]); });
    boardSets.set(key, set);
  }
  return boardSets.get(key);
}

export function checkPack(dir) {
  const id = path.basename(dir), read = (f) => {
    const p = path.join(dir, f);
    if (!fs.existsSync(p)) return undefined;
    // Never through a link: the file, nor a folder on the way (locales/), as the game itself reads packs (desktop/main.js).
    if (fs.lstatSync(p).isSymbolicLink() || (f.includes('/') && fs.lstatSync(path.join(dir, path.dirname(f))).isSymbolicLink())) throw Error(t('pack.symlink', { file: f }));
    return json(p);
  };
  const pack = {}, errors = [], warnings = [];
  const at = (where, msg) => t('pack.at', { where, msg });
  try { pack.meta = read('pack.json'); } catch (e) { return { errors: [at('pack.json', e.message)], warnings }; }
  if (pack.meta === undefined) return { errors: [t('pack.not_found', { file: 'pack.json' })], warnings };
  for (const f of PACK_FILES) { try { pack[f.replace('.json', '')] = read(f); } catch (e) { errors.push(at(f, e.message)); } }
  const LOCS = PACK_LOCALES.map((l) => `${l}.json`);
  if (pack.meta?.game !== 1) {
    pack.locales = {};
    for (const l of PACK_LOCALES) { try { const m = read(`locales/${l}.json`); if (m !== undefined) pack.locales[l] = m; } catch (e) { errors.push(at(`locales/${l}.json`, e.message)); } }
  }
  const extra = fs.readdirSync(dir).filter((f) => !['pack.json', ...PACK_FILES, 'README.md', ...(pack.meta?.game !== 1 ? ['locales'] : [])].includes(f));
  if (fs.existsSync(path.join(dir, 'locales')) && pack.meta?.game !== 1) extra.push(...fs.readdirSync(path.join(dir, 'locales')).filter((f) => !LOCS.includes(f)).map((f) => `locales/${f}`));
  if (extra.length) warnings.push(t('pack.unread_files', { list: extra.join(t('rules.list_sep')) }));
  if (pack.meta?.game === 1) warnings.push(t('pack.legacy_format'));
  if (pack.meta?.id !== id) errors.push(t('pack.id_mismatch', { id: String(pack.meta?.id), dir: id }));
  const { data, errors: bad } = mergePack(base, pack, { regions: regionIndex });
  errors.push(...bad);
  if (!data) return { errors, warnings };
  setExtra(data.strings); // the pack's names, for the messages below; cleared again before the next pack is read
  try { lookAt(data); } finally { setExtra(null); }
  return { errors, warnings, data };
  function lookAt(data) {
    const cn = (c) => nameOf('city', c.key), on = (o) => nameOf('officer', o.key);
    const cityAt = (c, msg) => at(t('pack.where_city', { key: cn(c) }), msg), officerAt = (o, msg) => at(t('pack.where_officer', { key: on(o) }), msg);
    // Geography: on land, the whole footprint, on a board the pack may use.
    const boards = boardsFor(data.pack.boards ?? []), allowed = ['base', ...(data.pack.boards ?? [])];
    for (const c of data.cities.slice(base.cities.length)) {
      const x = toX(c.lon), z = toZ(c.lat), r = HALF[c.tier];
      const on = allowed.find((k) => boards[k]?.inside(x, z)), b = boards[on];
      if (!b) { errors.push(cityAt(c, t(allowed.length > 1 ? 'pack.off_board_regions' : 'pack.off_board', { lon: c.lon, lat: c.lat }))); continue; }
      // The style is the author's choice (a Han garrison may stand in Japan): only a reminder that it exists.
      if (on === 'japan' && !c.style) warnings.push(cityAt(c, t('pack.japan_style')));
      const pts = [[0, 0], ...Array.from({ length: 12 }, (_, k) => [Math.cos(k * Math.PI / 6) * r, Math.sin(k * Math.PI / 6) * r])];
      const wet = pts.filter(([ox, oz]) => b.heightAt(x + ox, z + oz) < b.sea + 0.02).length;
      if (b.heightAt(x, z) < b.sea + 0.02) errors.push(cityAt(c, t('pack.in_water', { lon: c.lon, lat: c.lat })));
      else if (wet) errors.push(cityAt(c, t('pack.wet', { r, n: wet })));
      const rivers = (b.meta.water ?? []).filter((w) => w.kind !== 'sea');
      for (const w of rivers) for (let k = 0; k < w.v.length; k += 3) if (Math.hypot(w.v[k] - x, w.v[k + 2] - z) < r) { errors.push(cityAt(c, t(w.kind === 'lake' ? 'pack.on_lake' : 'pack.on_river'))); k = w.v.length; }
      // The sand table lifts the trees and hamlets under a new town, but its long ranges and massifs stay (src/sandtable.js STAY):
      // a town standing in one shows its walls through the mountain.
      const hills = new Set();
      for (const kind of ['range-a', 'range-b', 'massif', 'ridge']) {
        const arr = b.meta.pieces?.[kind] ?? [], reach = r + (b.meta.size?.[kind] ?? 0) * 0.4;
        for (let i = 0; i < arr.length; i += 6) if (Math.hypot(arr[i] - x, arr[i + 2] - z) < reach) hills.add(kind === 'ridge' || kind === 'massif' ? kind : 'range');
      }
      if (hills.size) warnings.push(cityAt(c, t('pack.hills', { list: [...hills].map((k) => t(`pack.hill_${k}`)).join(t('rules.list_sep')) })));
    }
    // Pictures: a borrowed officer without his own painted portrait falls back to 阿会喃's; say so.
    const portraits = new Set((fs.existsSync(path.join(MVP, 'assets/ai/portraits/index.json')) ? json(path.join(MVP, 'assets/ai/portraits/index.json')) : []).map(Number));
    for (const o of data.officers.slice(base.officers.length)) if (!portraits.has(o.art)) warnings.push(officerAt(o, t('pack.no_portrait', { who: on(base.officers[o.art]) })));
    // A woman general's look draws her 单挑 moves for one weapon class; the officer's own weapon (his rules) is not changed by it.
    for (const o of data.officers.slice(base.officers.length)) {
      const cls = o.look && HEROINE_LOOKS[o.look];
      if (cls && weaponClassOf(o.weapon) !== cls) warnings.push(officerAt(o, t('pack.look_weapon', { look: o.look, cls: t(`pack.weapon_${cls}`), weapon: nameOf('equip', base.equipment[o.weapon].key) })));
    }
  }
}

const run = (dir) => {
  const { errors, warnings, data } = checkPack(dir);
  const id = path.basename(dir);
  for (const w of warnings) console.log(t('pack.cli_warning', { id, w }));
  if (errors.length) { console.log(tn('pack.cli_failed', errors.length, { id })); for (const e of errors) console.log(`  ${e}`); return null; }
  console.log(t('pack.cli_ok', { id, cities: data.cities.length, added: data.cities.length - base.cities.length, factions: data.factions.filter((f) => !f.placeholder).length, officers: data.officers.length }));
  return { ...data.pack, names: Object.fromEntries(Object.entries(data.strings).filter(([, m]) => m['pack.name'] != null).map(([l, m]) => [l, m['pack.name']])) };
};
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  // --lang <locale> or --lang=<locale>: the report's language (zh-Hans by default).
  const li = args.findIndex((a) => a === '--lang' || a.startsWith('--lang='));
  if (li >= 0) { const [a] = args.splice(li, 1), l = a.includes('=') ? a.slice(7) : args.splice(li, 1)[0]; setLocale(l); }
  if (args.includes('--all')) {
    const ids = fs.existsSync(MODS) ? fs.readdirSync(MODS).filter((f) => fs.statSync(path.join(MODS, f)).isDirectory()).sort() : [];
    const ok = ids.map((id) => [id, run(path.join(MODS, id))]);
    if (args.includes('--index')) {
      // The title screen lists the packs before loading any: each one's name in every language it wrote one in.
      const list = ok.filter(([, p]) => p).map(([id, p]) => ({ id, name: p.names, version: p.version, author: p.author }));
      fs.writeFileSync(path.join(MODS, 'index.json'), `${JSON.stringify(list, null, 2)}\n`);
      console.log(tn('pack.cli_index', list.length));
    }
    process.exit(ok.every(([, p]) => p) ? 0 : 1);
  }
  if (!args[0]) { console.log(t('pack.cli_usage')); process.exit(2); }
  process.exit(run(path.resolve(args[0])) ? 0 : 1);
}

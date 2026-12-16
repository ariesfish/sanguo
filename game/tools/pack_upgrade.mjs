#!/usr/bin/env node
// Rewrite a format-1 data pack (names in 简体, pack.json name/description) as format 2: symbols in the data files, the names in
// locales/zh-Hans.json. The same conversion the game makes when it loads a format-1 pack (src/core/pack.js fromLegacy); a new
// thing gets the symbol `<pack>_<kind><n>` unless its name is one the base game already has a symbol for. Rename the symbols
// to something readable afterwards if you like (every file of the pack, and its locales), and add locales/en.json.
//   node game/tools/pack_upgrade.mjs game/mods/<id>
import fs from 'node:fs';
import path from 'node:path';
import { fromLegacy, legacySymbol, PACK_FILES } from '../src/core/pack.js';

const dir = process.argv[2];
if (!dir) { console.log('usage: node game/tools/pack_upgrade.mjs game/mods/<id>'); process.exit(2); }
const read = (f) => { const p = path.join(dir, f); return fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, 'utf8')) : undefined; };
const pack = { meta: read('pack.json') };
if (pack.meta?.game !== 1) { console.log(`${dir}: not a format-1 pack (game: ${pack.meta?.game})`); process.exit(1); }
for (const f of PACK_FILES) pack[f.replace('.json', '')] = read(f);
const out = fromLegacy(pack, legacySymbol);
// Written as packs are by hand: one thing per line, its key first.
const line = (v) => (Array.isArray(v) ? `[${v.map(line).join(', ')}]` : v && typeof v === 'object'
  ? `{ ${Object.entries('key' in v ? { key: v.key, ...v } : v).map(([k, x]) => `${JSON.stringify(k)}: ${line(x)}`).join(', ')} }` : JSON.stringify(v));
const block = (v) => (Array.isArray(v) ? `[\n${v.map((x) => `  ${line(x)}`).join(',\n')}\n]`
  : `{\n${Object.entries(v).map(([k, x]) => `  ${JSON.stringify(k)}: ${Array.isArray(x) ? `[\n${x.map((y) => `    ${line(y)}`).join(',\n')}\n  ]` : line(x)}`).join(',\n')}\n}`);
const write = (f, v) => { if (v !== undefined) fs.writeFileSync(path.join(dir, f), `${block(v)}\n`); };
write('pack.json', out.meta);
for (const f of PACK_FILES) write(f, out[f.replace('.json', '')]);
fs.mkdirSync(path.join(dir, 'locales'), { recursive: true });
write('locales/zh-Hans.json', out.locales['zh-Hans']);
console.log(`${dir}: format 2, ${Object.keys(out.locales['zh-Hans']).length} names in locales/zh-Hans.json`);

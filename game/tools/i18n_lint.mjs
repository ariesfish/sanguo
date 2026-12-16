#!/usr/bin/env node
// Where Chinese may still stand: the display tables (locales/) and nowhere in data, configuration or code — except in comments,
// and in the few places listed in ALLOW below, each with its reason. Run it to see what is left:
//   node game/tools/i18n_lint.mjs [--json] [files…]     one line per string literal / text that holds CJK; exit 1 if any
// Code is read with a small tokenizer (comments, '…' "…" `…${…}…` strings, regex literals) so a comment never counts and a
// string always does; HTML is read as markup (text and attribute values) plus its inline <script> and <style>; CSS by rule:
// a declaration with Chinese (content: '…') passes when the rule has its English twin (`:lang(en) <selector>`) or is itself
// the 繁體 twin (`:lang(zh-Hant) …`); Chinese in a selector never does. JSON is parsed, so \u escapes count too.
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const MVP = fileURLToPath(new URL('..', import.meta.url)), ROOT = join(MVP, '..');
export const CJK = /[\u3000-\u303f\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uff00-\uffef]/;

// path (relative to game/) → why Chinese is allowed there. A directory entry ends in /.
export const ALLOW = {
  'locales/': 'the display tables themselves',
  'src/core/locales/': 'the display tables, bundled (tools/i18n_build.mjs)',
  'src/zhtable.js': '简体 → 繁體 conversion table (generated, display)',
  'tools/zh_hant_overrides.json': 'conversion table overrides (display)',
  'tools/zh_hant_st_keys.txt': 'conversion table input (display)',
  'tools/zh_hant_table.mjs': 'builds the conversion table',
  'data/thanks.txt': 'credits: players\' own names, shown as written in every language',
  'tools/fixtures/packs/test-legacy/': 'a format-1 pack (names in 简体): the compatibility path is tested on it',
  'tools/fixtures/records/': 'records as an older release wrote them (army 平/山/水): the save migration is tested on them',
  'tests/': 'tests assert what the zh-Hans screen shows',
  'tools/fixtures/war_look_pre_split.json': 'a recorded run of tools/war_look_check.mjs (a developer tool\'s own report)',
  'assets/ai/sandtable/board/board.json': 'baked sand-table metadata: its cities[].name (简体) is read by nothing at run time; the bake tools now find cities by key, so the next bake can drop it',
};
// file → literal strings allowed in it (each with its reason in a comment where it stands).
export const ALLOW_STRINGS = {
  'src/lang.js': ['简体', '繁體'], // each language's own name for itself, in its own script
  'src/titlescreen.js': ['三国志'], // the painted logo's lettering (art; English adds a Latin line under it)
  'src/core/game.js': ['平', '山', '水'], // SAVE_VERSION 1 → 2 migration of older records
  'src/core/pack.js': ['平', '山', '水'], // format-1 packs (fromLegacy)
};
// The upstream repository also keeps its own credit handles and package metadata.
// Those labels are replaced when it is exported and are absent from the mirror.
const upstreamLabels = join(MVP, 'tools/opensource/i18n-lint-labels.json');
const upstreamStrings = existsSync(upstreamLabels) ? JSON.parse(readFileSync(upstreamLabels, 'utf8')) : {};
const SKIP_DIR = new Set(['node_modules', 'release', 'app', '.git', 'research', 'analysis']);
// A pack's own locales/ (mods/<id>/locales/, the test packs') are display tables too, and so is the pack list's names.
const allowed = (rel) => /(^|\/)locales\//.test(rel) || rel === 'mods/index.json' || Object.keys(ALLOW).some((k) => (k.endsWith('/') ? rel.startsWith(k) : rel === k));

// ---------- JS tokenizer ----------
// Returns the string-ish tokens: { text, line } for '…', "…", the literal parts of `…`, and regex bodies (never CJK in practice).
export function jsStrings(src) {
  const out = []; let i = 0, line = 1;
  const n = src.length;
  let prev = ''; // last significant token kind: 'id', 'num', 'punct', ')' or ']' — decides whether / starts a regex
  const regexOk = () => !(prev === 'id' || prev === 'num' || prev === ')' || prev === ']' || prev === 'str');
  const KW = /^(return|typeof|instanceof|in|of|new|delete|void|throw|case|do|else|yield|await)$/;
  function str(q) {
    const start = line; let s = ''; i++;
    while (i < n && src[i] !== q) { if (src[i] === '\\') { s += src[i] + src[i + 1]; i += 2; continue; } if (src[i] === '\n') line++; s += src[i++]; }
    i++; out.push({ text: s, line: start }); prev = 'str';
  }
  function tmpl() {
    let s = '', start = line; i++;
    while (i < n && src[i] !== '`') {
      if (src[i] === '\\') { s += src[i] + src[i + 1]; i += 2; continue; }
      if (src[i] === '$' && src[i + 1] === '{') {
        if (s) out.push({ text: s, line: start }); s = ''; i += 2;
        code('}'); i++; start = line; continue;
      }
      if (src[i] === '\n') line++;
      s += src[i++];
    }
    if (s) out.push({ text: s, line: start });
    i++; prev = 'str';
  }
  function code(end) {
    let depth = 0;
    while (i < n) {
      const c = src[i];
      if (end && c === end && depth === 0) return;
      if (c === '\n') { line++; i++; continue; }
      if (c === ' ' || c === '\t' || c === '\r') { i++; continue; }
      if (c === '/' && src[i + 1] === '/') { while (i < n && src[i] !== '\n') i++; continue; }
      if (c === '/' && src[i + 1] === '*') { i += 2; while (i < n && !(src[i] === '*' && src[i + 1] === '/')) { if (src[i] === '\n') line++; i++; } i += 2; continue; }
      if (c === "'" || c === '"') { str(c); continue; }
      if (c === '`') { tmpl(); continue; }
      if (c === '/' && regexOk()) {
        let s = '', cls = false; i++;
        while (i < n && (cls || src[i] !== '/')) { if (src[i] === '\\') { s += src[i] + src[i + 1]; i += 2; continue; } if (src[i] === '[') cls = true; else if (src[i] === ']') cls = false; if (src[i] === '\n') break; s += src[i++]; }
        i++; while (/[a-z]/i.test(src[i] ?? '')) i++;
        out.push({ text: s, line, regex: true }); prev = 'str'; continue;
      }
      if (/[A-Za-z_$\u0080-\uffff]/.test(c)) { let w = ''; while (i < n && /[\w$\u0080-\uffff]/.test(src[i])) w += src[i++]; prev = KW.test(w) ? 'punct' : 'id'; if (CJK.test(w)) out.push({ text: w, line, ident: true }); continue; }
      if (/[0-9]/.test(c)) { while (i < n && /[\w.]/.test(src[i])) i++; prev = 'num'; continue; }
      if (c === '{' || c === '(' || c === '[') depth++;
      if (c === '}' || c === ')' || c === ']') depth--;
      prev = c === ')' ? ')' : c === ']' ? ']' : c === '}' ? 'punct' : 'punct';
      i++;
    }
  }
  code(null);
  return out;
}

// ---------- CSS: rules outside comments ----------
const stripCssComments = (s) => s.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '));
const norm = (sel) => sel.trim().replace(/\s+/g, ' ');
function cssHits(src) {
  const s = stripCssComments(src), out = [], rules = [];
  const lineAt = (idx) => s.slice(0, idx).split('\n').length;
  for (const m of s.matchAll(/([^{}]+)\{([^{}]*)\}/g)) rules.push({ sel: m[1], body: m[2], line: lineAt(m.index + m[0].length - m[2].length - 1) });
  const selectors = new Set(rules.flatMap((r) => r.sel.split(',').map(norm)));
  for (const r of rules) {
    const parts = r.sel.split(',').map(norm);
    if (CJK.test(r.sel)) { out.push({ text: norm(r.sel), line: lineAt(s.indexOf(r.sel)) }); continue; }
    if (!CJK.test(r.body)) continue;
    if (parts.every((p) => p.startsWith(':lang(zh-Hant)'))) continue;
    const twin = parts.every((p) => selectors.has(`:lang(en) ${p}`) || selectors.has(`:root:lang(en) ${p}`));
    if (!twin) out.push({ text: `${norm(r.sel)} { ${r.body.trim().slice(0, 60)} } (no :lang(en) twin)`, line: r.line });
  }
  return out;
}
// ---------- HTML: markup text and attributes, inline scripts and styles ----------
function htmlHits(src) {
  const out = [];
  const lineAt = (idx) => src.slice(0, idx).split('\n').length;
  const blocks = [];
  src.replace(/<script\b[^>]*>([\s\S]*?)<\/script>/gi, (m, body, idx) => { blocks.push([idx, m.length]); const base = lineAt(idx) - 1; for (const t of jsStrings(body)) if (CJK.test(t.text)) out.push({ ...t, line: t.line + base }); return m; });
  src.replace(/<style\b[^>]*>([\s\S]*?)<\/style>/gi, (m, body, idx) => { blocks.push([idx, m.length]); const base = lineAt(idx) - 1; for (const t of cssHits(body)) out.push({ ...t, line: t.line + base }); return m; });
  let rest = src.split(''); for (const [a, len] of blocks) for (let k = a; k < a + len; k++) if (rest[k] !== '\n') rest[k] = ' ';
  rest = rest.join('').replace(/<!--[\s\S]*?-->/g, (m) => m.replace(/[^\n]/g, ' '));
  rest.split('\n').forEach((l, k) => { if (CJK.test(l)) out.push({ text: l.trim(), line: k + 1 }); });
  return out;
}
function jsonHits(src) {
  let data;
  try { data = JSON.parse(src); } catch { return src.split('\n').flatMap((l, k) => (CJK.test(l) ? [{ text: l.trim(), line: k + 1 }] : [])); }
  const out = [], lines = src.split('\n');
  const lineOf = (s) => { const esc = JSON.stringify(s).slice(1, -1), asc = esc.replace(/[\u0080-\uffff]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`); const k = lines.findIndex((l) => l.includes(esc) || l.includes(asc)); return k + 1; };
  const walk = (x) => {
    if (Array.isArray(x)) x.forEach(walk);
    else if (x && typeof x === 'object') for (const [k, v] of Object.entries(x)) { if (CJK.test(k)) out.push({ text: k, line: lineOf(k) }); walk(v); }
    else if (typeof x === 'string' && CJK.test(x)) out.push({ text: x, line: lineOf(x) });
  };
  walk(data);
  return out;
}

export function lintFile(file) {
  const rel = relative(MVP, file).split('\\').join('/');
  if (allowed(rel)) return [];
  const src = readFileSync(file, 'utf8');
  if (!CJK.test(src) && !(file.endsWith('.json') && /\\u[34-9][0-9a-f]{3}/i.test(src))) return [];
  let hits;
  if (/\.(m?js|cjs)$/.test(file)) hits = jsStrings(src).filter((t) => CJK.test(t.text));
  else if (file.endsWith('.css')) hits = cssHits(src);
  else if (file.endsWith('.html')) hits = htmlHits(src);
  else if (file.endsWith('.json')) hits = jsonHits(src);
  else hits = [];
  const ok = new Set([...(ALLOW_STRINGS[rel] ?? []), ...(upstreamStrings[rel] ?? [])]);
  return hits.filter((h) => !ok.has(h.text)).map((h) => ({ file: rel, ...h }));
}

// The files the game ships or reads: src/, desktop/ (its own code), data/, mods/, the pages, and the tools' JSON config.
export function files() {
  const out = [];
  const walk = (d) => { for (const e of readdirSync(d)) { if (SKIP_DIR.has(e)) continue; const p = join(d, e), st = statSync(p); if (st.isDirectory()) walk(p); else if (/\.(m?js|cjs|css|html|json)$/.test(e)) out.push(p); } };
  for (const d of ['src', 'desktop', 'data', 'mods', 'locales']) walk(join(MVP, d));
  // The art's lists (assets/**/*.json: indexes, sprite metadata) are configuration too.
  // source/ holds generator inputs that never ship (desktop/build-app.mjs SKIP); some are only on the machine that bakes (gitignored).
  const walkJson = (d) => { for (const e of readdirSync(d)) { if (e === 'source') continue; const p = join(d, e), st = statSync(p); if (st.isDirectory()) walkJson(p); else if (e.endsWith('.json')) out.push(p); } };
  try { walkJson(join(MVP, 'assets')); } catch { /* no art checked out */ }
  for (const f of readdirSync(MVP)) if (f.endsWith('.html')) out.push(join(MVP, f));
  walk(join(MVP, 'tools/fixtures')); walk(join(MVP, 'tools/regions'));
  for (const f of ['tools/zh_hant_overrides.json']) out.push(join(MVP, f));
  return out.filter((f) => !/desktop\/(package-lock|node_modules)/.test(f));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const args = process.argv.slice(2).filter((a) => !a.startsWith('--'));
  const expand = (p) => (statSync(p).isDirectory() ? readdirSync(p).flatMap((e) => (SKIP_DIR.has(e) ? [] : expand(join(p, e)))) : /\.(m?js|cjs|css|html|json)$/.test(p) ? [p] : []);
  const list = args.length ? args.flatMap((a) => expand(resolve(a))) : files();
  const hits = list.flatMap(lintFile);
  if (process.argv.includes('--json')) console.log(JSON.stringify(hits, null, 1));
  else {
    for (const h of hits) console.log(`${h.file}:${h.line}: ${h.text.slice(0, 100)}`);
    const per = {}; for (const h of hits) per[h.file] = (per[h.file] ?? 0) + 1;
    console.error(`\n${hits.length} strings with CJK in ${Object.keys(per).length} files${hits.length ? `: ${Object.entries(per).sort((a, b) => b[1] - a[1]).slice(0, 12).map(([f, c]) => `${f} ${c}`).join(', ')}` : ''}`);
  }
  process.exitCode = hits.length ? 1 : 0;
}

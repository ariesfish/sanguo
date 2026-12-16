// Nothing an Android WebView of Chromium 101 does not know (the APK's floor, apk/capacitor.config.json minWebViewVersion). The
// AOSP WebView of an Android handheld cannot be updated (Odin 2 Portal: 101, docs/移动端画质实测_2026-11-28.md):
//  - color-mix() (111): with a var() inside, the whole declaration falls to transparent instead of the rule before it. The phone's
//    command list showed the map straight through (好心的王er狗@bilibili, 2026-11-17). Write rgb(var(--x-rgb) / a), with the
//    triplet beside its colour in ui.css, or a worked-out colour (--lacquer-95, --tq-me-lt45, …).
//  - :has() (105): a rule with it is dropped whole, with every selector listed beside it; in JS, querySelector throws. Select a
//    state class from src/hasstate.js instead.
//  - @container and the cq* units (105): src/hasstate.js measures the width with a ResizeObserver.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const dir = new URL('../src/', import.meta.url);
const stripCss = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '');
const stripJs = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`\\])\/\/[^\n]*/g, '$1');
const files = (ext) => readdirSync(dir, { recursive: true }).filter((f) => f.endsWith(ext) && !f.startsWith('vendor')).map(String);
const hits = (text, re) => [...text.matchAll(re)].map((m) => `${text.slice(0, m.index).split('\n').length}: ${m[0]}`);

const CSS_RULES = [[/color-mix\(/g, 'color-mix()'], [/:has\(/g, ':has()'], [/@container\b/g, '@container'], [/[\d.]cq(?:w|h|i|b|min|max)\b/g, 'cq* unit']];
test('src/*.css and index.html use nothing Chromium 101 lacks', () => {
  const bad = [];
  const sheets = files('.css').map((f) => [f, readFileSync(new URL(f, dir), 'utf8')]);
  sheets.push(['../index.html', readFileSync(new URL('../index.html', dir), 'utf8').match(/<style[\s\S]*?<\/style>/g)?.join('\n') ?? '']);
  for (const [f, css] of sheets) for (const [re, what] of CSS_RULES) for (const h of hits(stripCss(css), re)) bad.push(`${f}:${h} (${what})`);
  assert.deepEqual(bad, []);
});
test('no :has() in a selector in src/**/*.js', () => {
  const bad = [];
  for (const f of files('.js')) for (const h of hits(stripJs(readFileSync(new URL(f, dir), 'utf8')), /:has\(/g)) bad.push(`${f}:${h}`);
  assert.deepEqual(bad, []);
});

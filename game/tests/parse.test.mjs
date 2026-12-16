// Every module the game, its pages and its tools load parses: an early error (a name declared twice at the top of a module,
// as two merged branches once did in src/app.js) stops the whole page before any browser test can say why.
//   node --test game/tests/parse.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const MVP = fileURLToPath(new URL('..', import.meta.url));
const walk = (d) => readdirSync(d).flatMap((e) => { const p = join(d, e); return statSync(p).isDirectory() ? walk(p) : [p]; });

test('every module under src/ and desktop/, and each page\'s inline module, parses', () => {
  const files = [...walk(join(MVP, 'src')), ...walk(join(MVP, 'desktop')).filter((f) => !/node_modules|[\\/](app|release)[\\/]/.test(f))]
    .filter((f) => /\.(m?js|cjs)$/.test(f));
  const bad = [];
  // src/ is ES modules in files with no "type" to say so: `node --check file.js` would read them as CommonJS, fall back to a
  // module and skip its early errors, so a module is checked from stdin as one. desktop/'s shell (main, preload, updater) is CommonJS.
  const isModule = (f) => /\.mjs$/.test(f) || (/\.js$/.test(f) && /^\s*(import|export)\b/m.test(readFileSync(f, 'utf8')));
  for (const f of files) {
    const r = isModule(f)
      ? spawnSync(process.execPath, ['--input-type=module', '--check'], { input: readFileSync(f, 'utf8'), encoding: 'utf8' })
      : spawnSync(process.execPath, ['--check', f], { encoding: 'utf8' });
    if (r.status !== 0) bad.push(`${relative(MVP, f)}: ${(r.stderr.split('\n').find((l) => /Error/.test(l)) ?? r.stderr).trim()}`);
  }
  // The pages' own <script type="module"> blocks, checked as modules (node --check reads .mjs as ESM).
  for (const page of readdirSync(MVP).filter((f) => f.endsWith('.html'))) {
    const html = readFileSync(join(MVP, page), 'utf8');
    for (const [k, m] of [...html.matchAll(/<script\b[^>]*type="module"[^>]*>([\s\S]*?)<\/script>/g)].entries()) {
      const r = spawnSync(process.execPath, ['--input-type=module', '--check'], { input: m[1], encoding: 'utf8' });
      if (r.status !== 0) bad.push(`${page} module #${k + 1}: ${(r.stderr.split('\n').find((l) => /Error/.test(l)) ?? r.stderr).trim()}`);
    }
  }
  assert.deepEqual(bad, []);
});

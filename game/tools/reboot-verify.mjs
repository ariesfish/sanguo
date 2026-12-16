#!/usr/bin/env node
// One-command human-readable verification & mechanics summary for the reboot ruleset.
// Runs engineering gates + all reboot unit tests + prints an empirical scenario table so a human
// can eyeball game balance & mechanics feel in seconds.
import { execFileSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRng, previewCheck, resolveCheck, rollSpread, effectiveStat } from '../src/core/reboot/ruleset.js';
import { inspectRebootSave, inspectClassicImport } from '../src/core/reboot/save.js';

const GAME = fileURLToPath(new URL('..', import.meta.url));
const run = (label, args) => {
  process.stdout.write(`[gate] ${label} ... `);
  execFileSync(process.execPath, args, { cwd: join(GAME, '..'), stdio: 'pipe' });
  console.log('OK');
};

run('static_check', ['game/tools/static_check.mjs']);
run('i18n_build --check', ['game/tools/i18n_build.mjs', '--check']);
run('i18n_lint', ['game/tools/i18n_lint.mjs']);
run('csscompat', ['--test', 'game/tests/csscompat.test.mjs']);
run('i18n', ['--test', 'game/tests/i18n.test.mjs']);
run('parse', ['--test', 'game/tests/parse.test.mjs']);

const rebootTests = readdirSync(join(GAME, 'tests'))
  .filter((f) => f.startsWith('reboot-') && f.endsWith('.test.mjs'))
  .sort()
  .map((f) => `game/tests/${f}`);
run(`reboot tests (${rebootTests.length} file(s))`, ['--test', ...rebootTests]);

// Human-readable empirical check table (10,000 fixed-seed rolls per scenario)
const SCENARIOS = [
  ['Equal 100 vs 100',             { atkMain: 100, atkSub: 100, defMain: 100, defSub: 100, atkLuck: 90,  defLuck: 90,  priorUses: 0 }],
  ['Equal 150 vs 150',             { atkMain: 150, atkSub: 150, defMain: 150, defSub: 150, atkLuck: 90,  defLuck: 90,  priorUses: 0 }],
  ['Lu Bu(174) vs Guan Yu(160)',   { atkMain: 174, atkSub: 110, defMain: 160, defSub: 117, atkLuck: 50,  defLuck: 74,  priorUses: 0 }],
  ['Zhuge(168) vs Sima Yi(142)',   { atkMain: 168, atkSub: 125, defMain: 142, defSub: 118, atkLuck: 84,  defLuck: 128, priorUses: 0 }],
  ['Strat diff +60 (140 vs 80)',   { atkMain: 140, atkSub: 80,  defMain: 80,  defSub: 80,  atkLuck: 90,  defLuck: 90,  priorUses: 0 }],
  ['Strat 4th repeat (-45)',       { atkMain: 140, atkSub: 80,  defMain: 80,  defSub: 80,  atkLuck: 90,  defLuck: 90,  priorUses: 3 }],
  ['Extreme 170 vs 0 (90% cap)',   { atkMain: 170, atkSub: 100, defMain: 0,   defSub: 0,   atkLuck: 90,  defLuck: 90,  priorUses: 0 }],
  ['Luck 150 vs 40 (no bias)',     { atkMain: 100, atkSub: 100, defMain: 100, defSub: 100, atkLuck: 150, defLuck: 40,  priorUses: 0 }],
];

console.log('\n=== T-001 Mechanics Verification Summary (10,000 fixed-seed rolls/row) ===');
console.log('Scenario'.padEnd(30), 'Nom p%'.padStart(7), 'Emp %'.padStart(8), 'Crit|Hit'.padStart(9), 'Decis%'.padStart(8), 'Spread'.padStart(8));
console.log('-'.repeat(76));
for (const [label, params] of SCENARIOS) {
  const prev = previewCheck(params);
  const rng = createRng(20261216);
  const N = 10000;
  let hits = 0, crits = 0, decisive = 0, spread = 0;
  for (let i = 0; i < N; i++) {
    const r = resolveCheck(params, rng);
    if (r.success) hits++;
    if (r.crit) crits++;
    if (r.success && r.decisive) decisive++;
    spread += rollSpread(rng, 10, 30, params);
  }
  const emp = ((hits / N) * 100).toFixed(2);
  const cHit = hits ? ((crits / hits) * 100).toFixed(2) : '0.00';
  const dec = ((decisive / N) * 100).toFixed(2);
  console.log(
    label.padEnd(30),
    `${prev.p}%`.padStart(7),
    `${emp}%`.padStart(8),
    `${cHit}%`.padStart(9),
    `${dec}%`.padStart(8),
    (spread / N).toFixed(2).padStart(8),
  );
}

console.log('\n=== Overflow & Save Isolation Spot Check ===');
console.log('Lu Bu (base 148 + Sky Piercer/Red Hare +26) => effWar =', effectiveStat(148, { artifactBonus: 26 }));
console.log('Std gear cap (base 148 + std +6)            => effWar =', effectiveStat(148, { stdBonus: 6 }));
console.log('Classic -> Reboot rejection:', inspectRebootSave(JSON.stringify({ version: 2, cities: [], officers: [] })).code);
console.log('Reboot  -> Classic rejection:', inspectClassicImport(JSON.stringify({ ruleset: 'reboot', schemaVersion: 1 })).code);
console.log('\nInteractive lab: python3 game/tools/serve.py 8677 -> http://localhost:8677/game/reboot-lab.html');

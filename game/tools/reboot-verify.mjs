#!/usr/bin/env node
// One-command verification harness for feature-reboot:
// Runs all fast repo gates + content data validation + reboot unit tests + empirical mechanics sanity summary.
import { spawnSync } from 'node:child_process';
import { readdirSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import {
  createRng, previewCheck, resolveCheck, rollSpread, effectiveStat,
} from '../src/core/reboot/ruleset.js';
import { inspectRebootSave, inspectClassicImport } from '../src/core/reboot/save.js';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const GAME = join(ROOT, 'game');

function runGate(label, args) {
  process.stdout.write(`[gate] ${label} ... `);
  const r = spawnSync(process.execPath, args, { cwd: ROOT, encoding: 'utf8' });
  if (r.status !== 0) {
    console.log('FAIL');
    if (r.stdout) process.stderr.write(r.stdout);
    if (r.stderr) process.stderr.write(r.stderr);
    process.exit(r.status || 1);
  }
  console.log('OK');
}

const rebootTests = readdirSync(join(GAME, 'tests'))
  .filter((f) => /^reboot-.*\.test\.mjs$/.test(f))
  .sort()
  .map((f) => `game/tests/${f}`);

runGate('static_check', ['game/tools/static_check.mjs']);
runGate('i18n_build --check', ['game/tools/i18n_build.mjs', '--check']);
runGate('i18n_lint', ['game/tools/i18n_lint.mjs']);
runGate('csscompat', ['--test', 'game/tests/csscompat.test.mjs']);
runGate('i18n', ['--test', 'game/tests/i18n.test.mjs']);
runGate('parse', ['--test', 'game/tests/parse.test.mjs']);
if (existsSync(join(GAME, 'tools/check_reboot_data.mjs'))) {
  runGate('check_reboot_data --self-test', ['game/tools/check_reboot_data.mjs', '--self-test']);
}
if (existsSync(join(GAME, 'tools/reboot-data-report.mjs'))) {
  runGate('reboot-data-report', ['game/tools/reboot-data-report.mjs']);
}
runGate(`reboot tests (${rebootTests.length} file(s))`, ['--test', ...rebootTests]);

console.log('\n=== T-001 Mechanics Verification Summary (10,000 fixed-seed rolls/row) ===');
const scenarios = [
  { name: 'Equal 100 vs 100',           params: { atkMain: 100, defMain: 100, atkLuck: 90, defLuck: 90 } },
  { name: 'Equal 150 vs 150',           params: { atkMain: 150, defMain: 150, atkLuck: 90, defLuck: 90 } },
  { name: 'Lu Bu(174) vs Guan Yu(160)', params: { atkMain: 174, atkSub: 110, defMain: 160, defSub: 117, atkLuck: 50, defLuck: 74 } },
  { name: 'Zhuge(168) vs Sima Yi(142)', params: { atkMain: 168, atkSub: 125, defMain: 142, defSub: 118, atkLuck: 84, defLuck: 128 } },
  { name: 'Strat diff +60 (140 vs 80)', params: { atkMain: 140, defMain: 80, atkLuck: 90, defLuck: 90 } },
  { name: 'Strat 4th repeat (-45)',     params: { atkMain: 140, defMain: 80, priorUses: 3, atkLuck: 90, defLuck: 90 } },
  { name: 'Extreme 170 vs 0 (90% cap)', params: { atkMain: 170, defMain: 0, atkLuck: 90, defLuck: 90 } },
  { name: 'Luck 150 vs 40 (no bias)',   params: { atkMain: 100, defMain: 100, atkLuck: 150, defLuck: 40 } },
];

const pad = (s, n) => String(s).padEnd(n);
const rpad = (s, n) => String(s).padStart(n);
console.log(`${pad('Scenario', 30)} ${rpad('Nom p%', 7)} ${rpad('Emp %', 8)} ${rpad('Crit|Hit', 9)} ${rpad('Decis%', 8)} ${rpad('Spread', 8)}`);
console.log('-'.repeat(76));
for (const sc of scenarios) {
  const prev = previewCheck(sc.params);
  const rng = createRng(20261216);
  const N = 10000;
  let hits = 0, crits = 0, decisive = 0, spreadSum = 0;
  for (let i = 0; i < N; i++) {
    const r = resolveCheck(sc.params, rng);
    if (r.success) hits++;
    if (r.crit) crits++;
    if (r.success && r.decisive) decisive++;
    spreadSum += rollSpread(rng, 10, 30, sc.params);
  }
  const emp = ((hits / N) * 100).toFixed(2) + '%';
  const condCrit = hits ? ((crits / hits) * 100).toFixed(2) + '%' : '0.00%';
  const dec = ((decisive / N) * 100).toFixed(2) + '%';
  const spr = (spreadSum / N).toFixed(2);
  console.log(`${pad(sc.name, 30)} ${rpad(prev.p + '%', 7)} ${rpad(emp, 8)} ${rpad(condCrit, 9)} ${rpad(dec, 8)} ${rpad(spr, 8)}`);
}

console.log('\n=== Overflow & Save Isolation Spot Check ===');
const luBuEff = effectiveStat(148, { artifactBonus: 26 });
const stdCapEff = effectiveStat(148, { stdBonus: 6 });
const classicCheck = inspectRebootSave(JSON.stringify({ version: 2, cities: [], officers: [] }));
const rebootCheck = inspectClassicImport(JSON.stringify({ ruleset: 'reboot', schemaVersion: 1 }));
console.log(`Lu Bu (base 148 + Sky Piercer/Red Hare +26) => effWar = ${luBuEff}`);
console.log(`Std gear cap (base 148 + std +6)            => effWar = ${stdCapEff}`);
console.log(`Classic -> Reboot rejection: ${classicCheck.code}`);
console.log(`Reboot  -> Classic rejection: ${rebootCheck.code}`);
console.log('\nInteractive lab: python3 game/tools/serve.py 8677 -> http://localhost:8677/game/reboot-lab.html');
console.log('Pure 2D shell:   python3 game/tools/serve.py 8677 -> http://localhost:8677/game/?mute');

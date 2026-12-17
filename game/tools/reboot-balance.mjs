#!/usr/bin/env node
// Headless balance & AI parity verifier for the feature-reboot ruleset.
// Currently implements --ai-parity (#13): compares 100 autoBattle runs vs 100 real
// Field+Tactical runs across representative city and pass matchups (SPEC-ai.md parity gate).
// Extended in #14 with the 6-metric combat balance harness and --soak 60 simulation.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { NONE, createRng } from '../src/core/reboot/ruleset.js';
import { createRebootCampaign } from '../src/core/reboot/campaign.js';
import { launchSortie } from '../src/core/reboot/warcore.js';
import { runFieldBattleAuto } from '../src/core/reboot/field_ai.js';
import { resolveAutoBattleField } from '../src/core/reboot/autobattle.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DATA_DIR = path.join(ROOT, 'game/data/reboot');

export const AI_PARITY_MAX_WIN_DIFF_PP = 10;
export const AI_PARITY_MAX_CASUALTY_REL_DIFF = 0.20;

export function loadRebootData() {
  const readJson = (rel) => JSON.parse(fs.readFileSync(path.join(DATA_DIR, rel), 'utf8'));
  return {
    meta: readJson('meta.json'),
    provinces: readJson('provinces.json'),
    cities: readJson('cities.json'),
    factions: readJson('factions.json'),
    officers: readJson('officers.json'),
    items: readJson('items.json'),
    relations: readJson('relations.json'),
    scenario: readJson('scenarios/189_coalition.json'),
  };
}

function buildParityCampaign(DATA, seed, spec) {
  const g = createRebootCampaign(DATA, { seed });
  const facA = g.factions.find((f) => f.alive && f.id !== NONE);
  const facD = g.factions.find((f) => f.alive && f.id !== NONE && f.id !== facA.id);
  facA.strategicBooks = 12;
  facD.strategicBooks = 12;

  const fromCity = g.cities.find((c) => c.id === spec.fromCityId);
  const toCity = g.cities.find((c) => c.id === spec.toCityId);
  fromCity.faction = facA.id;
  toCity.faction = facD.id;
  fromCity.gold = 20000;
  fromCity.rice = 80000;
  fromCity.defense = 50;
  toCity.gold = 12000;
  toCity.rice = 60000;
  toCity.defense = spec.defense;
  toCity.facilities = { clinic: true, market: true, rice_shop: true, weapon_shop: false };

  // Assign road-connected spare formal cities & >=6 formal cities per faction so office quotas (ranks 4-5)
  // and post-battle retreats stay 100% legal without triggering reclaimExcessOffices or ronin displacement.
  const isFormal = (c) => Boolean(c && !c.isPass && c.tier !== 'pass');
  const dumpCity = g.cities.find((c) => isFormal(c) && c.id !== fromCity.id && c.id !== toCity.id && c.id !== 15 && c.id !== 28);
  const formalPool = g.cities.filter((c) => isFormal(c) && c.id !== fromCity.id && c.id !== toCity.id && c.id !== dumpCity?.id);

  // Move 15 (yu_zhou, adjacent to both wan_cheng 27 and hu_lao_guan 3) first for defender retreats.
  const defSpare0 = formalPool.find((c) => c.id === 15) ?? formalPool[0];
  const restPool = formalPool.filter((c) => c.id !== defSpare0?.id);
  const attSpares = restPool.slice(0, 6);
  const defSpares = [defSpare0, ...restPool.slice(6, 12)].filter(Boolean);
  for (const c of attSpares) c.faction = facA.id;
  for (const c of defSpares) c.faction = facD.id;

  // Move unrelated officers out of battle & primary retreat cities and clear their office ranks so test quotas never collide.
  for (const o of g.officers) {
    if (o.faction === facA.id || o.faction === facD.id) {
      o.officeRank = 0;
    }
    if (o.city === fromCity.id || o.city === toCity.id || o.city === defSpare0?.id) {
      o.city = dumpCity ? dumpCity.id : NONE;
    }
  }

  // Pick healthy non-ruler officers and normalize stats cleanly within 6-city office quotas.
  const pool = g.officers.filter((o) => !o.isRuler && o.id !== facA.ruler && o.id !== facD.ruler);
  const attOfficers = pool.slice(0, spec.attConfigs.length);
  const defOfficers = pool.slice(spec.attConfigs.length, spec.attConfigs.length + spec.defConfigs.length);
  const testIds = new Set([...attOfficers, ...defOfficers].map((o) => o.id));
  g.relations = (g.relations ?? []).filter((r) => !(testIds.has(r.a) || testIds.has(r.b)));

  const legalRanks = [5, 5, 4, 4];
  const applyConfig = (off, cfg, facId, cityId, idx) => {
    off.status = 'serving';
    off.faction = facId;
    off.city = cityId;
    off.isRuler = false;
    off.hp = 100;
    off.health = 'healthy';
    off.loyalty = 88;
    off.officeRank = legalRanks[idx] ?? 4;
    off.level = cfg.level ?? 10;
    off.army = cfg.army ?? 'plain';
    off.stdWeapon = null;
    off.stdArmor = null;
    for (const s of ['weapon', 'armor', 'mount', 'book', 'relic']) {
      if (off.artifacts?.[s] != null) {
        const rec = g.artifacts[off.artifacts[s]];
        if (rec) {
          rec.holderType = 'city';
          rec.holderId = g.cities[0].id;
          rec.discovered = true;
        }
        off.artifacts[s] = null;
      }
    }
    for (const k of ['lead', 'war', 'int', 'pol', 'cha', 'luck']) {
      off.qual[k] = 'S';
      off.base[k] = cfg[k] ?? 100;
    }
    off.soldiers = cfg.soldiers;
  };

  attOfficers.forEach((o, i) => applyConfig(o, spec.attConfigs[i], facA.id, fromCity.id, i));
  defOfficers.forEach((o, i) => applyConfig(o, spec.defConfigs[i], facD.id, toCity.id, i));

  return {
    g,
    fromCityId: fromCity.id,
    toCityId: toCity.id,
    attIds: attOfficers.map((o) => o.id),
    defIds: defOfficers.map((o) => o.id),
  };
}

export const PARITY_MATCHUPS = Object.freeze([
  {
    id: 'equal_city_3v3',
    label: 'Equal 3v3 Formal City (defense=45, 5k each)',
    fromCityId: 0, // luo_yang
    toCityId: 27,  // wan_cheng
    defense: 45,
    attConfigs: [
      { lead: 100, war: 100, int: 95, pol: 80, cha: 90, luck: 90, level: 10, soldiers: 5000 },
      { lead: 95, war: 95, int: 85, pol: 80, cha: 85, luck: 90, level: 10, soldiers: 5000 },
      { lead: 95, war: 90, int: 100, pol: 80, cha: 85, luck: 90, level: 10, soldiers: 5000 },
    ],
    defConfigs: [
      { lead: 100, war: 100, int: 95, pol: 80, cha: 90, luck: 90, level: 10, soldiers: 5000 },
      { lead: 95, war: 95, int: 85, pol: 80, cha: 85, luck: 90, level: 10, soldiers: 5000 },
      { lead: 95, war: 90, int: 100, pol: 80, cha: 85, luck: 90, level: 10, soldiers: 5000 },
    ],
  },
  {
    id: 'attacker_edge_4v3',
    label: 'Advantaged 4v3 Formal City (defense=55)',
    fromCityId: 0,
    toCityId: 27,
    defense: 55,
    attConfigs: [
      { lead: 135, war: 125, int: 110, pol: 90, cha: 105, luck: 95, level: 16, soldiers: 6000 },
      { lead: 105, war: 110, int: 85, pol: 80, cha: 90, luck: 90, level: 11, soldiers: 6000 },
      { lead: 100, war: 95, int: 115, pol: 85, cha: 90, luck: 90, level: 11, soldiers: 6000 },
      { lead: 100, war: 100, int: 90, pol: 80, cha: 85, luck: 90, level: 10, soldiers: 6000 },
    ],
    defConfigs: [
      { lead: 105, war: 100, int: 100, pol: 80, cha: 90, luck: 90, level: 11, soldiers: 5000 },
      { lead: 98, war: 100, int: 88, pol: 80, cha: 85, luck: 90, level: 10, soldiers: 5000 },
      { lead: 95, war: 90, int: 105, pol: 80, cha: 85, luck: 90, level: 10, soldiers: 5000 },
    ],
  },
  {
    id: 'pass_chokepoint_3v2',
    label: 'Pass Chokepoint 3v2 (hu_lao_guan, defense=75)',
    fromCityId: 0, // luo_yang
    toCityId: 3,   // hu_lao_guan (pass)
    defense: 75,
    attConfigs: [
      { lead: 115, war: 115, int: 100, pol: 85, cha: 95, luck: 90, level: 12, soldiers: 6000 },
      { lead: 105, war: 105, int: 95, pol: 80, cha: 90, luck: 90, level: 11, soldiers: 6000 },
      { lead: 105, war: 95, int: 110, pol: 80, cha: 90, luck: 90, level: 11, soldiers: 6000 },
    ],
    defConfigs: [
      { lead: 120, war: 118, int: 105, pol: 85, cha: 95, luck: 90, level: 13, soldiers: 6000 },
      { lead: 110, war: 110, int: 100, pol: 80, cha: 90, luck: 90, level: 12, soldiers: 6000 },
    ],
  },
]);

export function runParityMatchup(DATA, spec, { samples = 100, baseSeed = 40000 } = {}) {
  const realTotals = { winsAtt: 0, casSum: 0, attCasSum: 0, defCasSum: 0 };
  const autoTotals = { winsAtt: 0, casSum: 0, attCasSum: 0, defCasSum: 0 };

  const sumTroops = (g, ids) => ids.reduce((s, id) => {
    const o = g.officers.find((x) => x.id === id);
    return s + (o ? Math.max(0, o.soldiers) : 0);
  }, 0);

  const t0 = performance.now();
  for (let i = 0; i < samples; i++) {
    const seed = baseSeed + i;
    const fxReal = buildParityCampaign(DATA, seed, spec);
    const attStartR = sumTroops(fxReal.g, fxReal.attIds);
    const defStartR = sumTroops(fxReal.g, fxReal.defIds);
    const sortieR = launchSortie(fxReal.g, {
      fromCityId: fxReal.fromCityId,
      toCityId: fxReal.toCityId,
      officerIds: fxReal.attIds,
      commanderId: fxReal.attIds[0],
      goldCarried: 1500,
      rng: createRng(seed),
    });
    if (!sortieR.ok || !sortieR.field) {
      throw new Error(`Parity real sortie failed (${spec.id} seed ${seed}): ${sortieR.code}`);
    }
    const resR = runFieldBattleAuto(fxReal.g, sortieR.field, { settle: true, rng: createRng(seed ^ 0x51a7) });
    if (resR.over?.winner === 'att') realTotals.winsAtt += 1;
    const attEndR = sumTroops(fxReal.g, fxReal.attIds);
    const defEndR = sumTroops(fxReal.g, fxReal.defIds);
    const attLossR = Math.max(0, attStartR - attEndR);
    const defLossR = Math.max(0, defStartR - defEndR);
    realTotals.casSum += (attLossR + defLossR) / Math.max(1, attStartR + defStartR);
    realTotals.attCasSum += attLossR / Math.max(1, attStartR);
    realTotals.defCasSum += defLossR / Math.max(1, defStartR);

    const fxAuto = buildParityCampaign(DATA, seed, spec);
    const attStartA = sumTroops(fxAuto.g, fxAuto.attIds);
    const defStartA = sumTroops(fxAuto.g, fxAuto.defIds);
    const sortieA = launchSortie(fxAuto.g, {
      fromCityId: fxAuto.fromCityId,
      toCityId: fxAuto.toCityId,
      officerIds: fxAuto.attIds,
      commanderId: fxAuto.attIds[0],
      goldCarried: 1500,
      rng: createRng(seed),
    });
    if (!sortieA.ok || !sortieA.field) {
      throw new Error(`Parity auto sortie failed (${spec.id} seed ${seed}): ${sortieA.code}`);
    }
    const resA = resolveAutoBattleField(fxAuto.g, sortieA.field, { settle: true, rng: createRng(seed ^ 0x51a7) });
    if (!resA.ok) {
      throw new Error(`Parity autoBattle failed (${spec.id} seed ${seed}): ${resA.code}`);
    }
    if (resA.winner === 'att') autoTotals.winsAtt += 1;
    const attEndA = sumTroops(fxAuto.g, fxAuto.attIds);
    const defEndA = sumTroops(fxAuto.g, fxAuto.defIds);
    const attLossA = Math.max(0, attStartA - attEndA);
    const defLossA = Math.max(0, defStartA - defEndA);
    autoTotals.casSum += (attLossA + defLossA) / Math.max(1, attStartA + defStartA);
    autoTotals.attCasSum += attLossA / Math.max(1, attStartA);
    autoTotals.defCasSum += defLossA / Math.max(1, defStartA);
    if (!Number.isFinite(attEndA + defEndA) || attEndA + defEndA > attStartA + defStartA) {
      throw new Error(`Invalid post-settlement troops in ${spec.id}`);
    }
  }
  const elapsedMs = Math.round(performance.now() - t0);

  const realWinPct = (realTotals.winsAtt / samples) * 100;
  const autoWinPct = (autoTotals.winsAtt / samples) * 100;
  const realCasRatio = realTotals.casSum / samples;
  const autoCasRatio = autoTotals.casSum / samples;

  const winDiffPp = Math.abs(autoWinPct - realWinPct);
  const casRelDiff = Math.abs(autoCasRatio - realCasRatio) / Math.max(0.05, realCasRatio);
  const pass = winDiffPp <= AI_PARITY_MAX_WIN_DIFF_PP && casRelDiff <= AI_PARITY_MAX_CASUALTY_REL_DIFF;

  return {
    id: spec.id,
    label: spec.label,
    samples,
    elapsedMs,
    realWinPct,
    autoWinPct,
    winDiffPp,
    realCasPct: realCasRatio * 100,
    autoCasPct: autoCasRatio * 100,
    casRelDiffPct: casRelDiff * 100,
    realAttCasPct: (realTotals.attCasSum / samples) * 100,
    autoAttCasPct: (autoTotals.attCasSum / samples) * 100,
    realDefCasPct: (realTotals.defCasSum / samples) * 100,
    autoDefCasPct: (autoTotals.defCasSum / samples) * 100,
    pass,
  };
}

export function runAiParitySuite(DATA, { samples = 100 } = {}) {
  const results = [];
  for (let i = 0; i < PARITY_MATCHUPS.length; i++) {
    results.push(runParityMatchup(DATA, PARITY_MATCHUPS[i], { samples, baseSeed: 40000 + i * 1000 }));
  }
  const allPass = results.every((r) => r.pass);
  return { allPass, results };
}

function formatParityTable(suite) {
  const lines = [
    '\n=== Reboot autoBattle vs Field+Tactical AI Parity (N=' + (suite.results[0]?.samples ?? 0) + ' per matchup) ===',
    'Matchup                   | RealWin% | AutoWin% | |dWin|pp | RealCas% | AutoCas% | RelDiff% | Status',
    '--------------------------+----------+----------+----------+----------+----------+----------+-------',
  ];
  for (const r of suite.results) {
    const pad = (s, w) => String(s).padEnd(w);
    const num = (v, w = 8) => v.toFixed(1).padStart(w);
    lines.push(
      `${pad(r.id, 25)} | ${num(r.realWinPct)}% | ${num(r.autoWinPct)}% | ${num(r.winDiffPp, 6)}pp | ${num(r.realCasPct)}% | ${num(r.autoCasPct)}% | ${num(r.casRelDiffPct)}% | ${r.pass ? 'PASS' : 'FAIL'}`,
    );
  }
  return lines.join('\n');
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const args = process.argv.slice(2);
  const samplesArg = args.find((a) => a.startsWith('--samples='));
  const samples = samplesArg ? Math.max(5, Number(samplesArg.split('=')[1]) || 100) : 100;
  const isParity = args.includes('--ai-parity') || args.length === 0;
  const DATA = loadRebootData();

  if (isParity) {
    const suite = runAiParitySuite(DATA, { samples });
    console.log(formatParityTable(suite));
    console.log(`Total elapsed: ${suite.results.reduce((s, r) => s + r.elapsedMs, 0)}ms`);
    if (!suite.allPass) {
      console.error('AI parity gate FAILED: win diff > 10pp or casualty ratio rel diff > 20%.');
      process.exit(1);
    }
  }
}

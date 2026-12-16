#!/usr/bin/env node
// Statistical and balance verification report for game/data/reboot/.
// Checks scale bounds, SPEC-officer.md 6-stat starting tolerances, deterministic 10-year
// focused-training endgame projections, named-artifact >150 breakthroughs, qualification
// tier distribution, and 12-faction initial balance/office quotas.
// Usage: node game/tools/reboot-data-report.mjs
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  awardBattleAction,
  awardDomesticAction,
  createOfficerState,
  effStat,
  resetBattleCounters,
  resetMonthlyCounters,
} from '../src/core/reboot/officer.js';
import {
  STATS,
  computeOfficeQuotas,
  loadRebootData,
} from './check_reboot_data.mjs';

export const START_TOLERANCES = {
  war: { mean: [90, 100], sd: [22, 28], maxG140Pct: 2.0 },
  lead: { mean: [73, 83], sd: [16, 22], maxG140Pct: 2.0 },
  int: { mean: [85, 95], sd: [26, 34], maxG140Pct: 2.0 },
  pol: { mean: [71, 81], sd: [16, 22], maxG140Pct: 2.0 },
  cha: { mean: [85, 95], sd: [21, 27], maxG140Pct: 2.0 },
  luck: { mean: [85, 95], sd: [15, 21], maxG140Pct: 2.0 },
};

export const ENDGAME_TOLERANCES = {
  war: { mean: [93, 102], max: [146, 150], maxG140Pct: 5.0 },
  lead: { mean: [95, 106], sd: [16, 23], max: [140, 150], maxG140Pct: 5.0, maxPilePct: 50.0 },
  int: { mean: [93, 102], max: [146, 150], maxG140Pct: 5.0 },
  pol: { mean: [95, 106], sd: [16, 23], max: [140, 150], maxG140Pct: 5.0, maxPilePct: 50.0 },
  cha: { mean: [93, 102], max: [146, 150], maxG140Pct: 5.0, maxPilePct: 50.0 },
  luck: { mean: [85, 95], sd: [15, 21], maxG140Pct: 5.0 },
};

function summarize(values) {
  const n = values.length;
  const sorted = [...values].sort((a, b) => a - b);
  const mean = values.reduce((a, b) => a + b, 0) / n;
  const median = n % 2 === 1 ? sorted[(n - 1) / 2] : (sorted[n / 2 - 1] + sorted[n / 2]) / 2;
  const sd = Math.sqrt(values.reduce((acc, v) => acc + (v - mean) ** 2, 0) / n);
  const min = sorted[0];
  const max = sorted[n - 1];
  const g120 = values.filter((v) => v >= 120).length;
  const g140 = values.filter((v) => v >= 140).length;
  return {
    n,
    mean,
    median,
    sd,
    min,
    max,
    g120,
    g120Pct: (g120 / n) * 100,
    g140,
    g140Pct: (g140 / n) * 100,
  };
}

// Deterministic 10-year (120-month) focused-training simulation driven by the live
// officer engine (createOfficerState + awardDomesticAction/awardBattleAction + counter resets).
export function projectEndgame10Year(bundle) {
  return bundle.officers.map((tpl) => {
    const state = createOfficerState(tpl);
    const b0 = tpl.base;
    const isMilitary = (b0.war + b0.lead) >= (b0.int + b0.pol);
    const isTopLead = b0.lead >= 115;
    const isTopPol = b0.pol >= 115;
    const isTopWar = b0.war >= 138;
    const isTopInt = b0.int >= 140;
    const isDiplomat = b0.cha >= 130 || tpl.qual.cha === 'S' || tpl.qual.cha === 'A';
    const battleFreq = (isTopLead || isMilitary) ? 3 : 4;

    for (let month = 0; month < 120; month++) {
      resetMonthlyCounters(state);

      if (!isMilitary) {
        if (isDiplomat && month % 3 === 0) awardDomesticAction(state, 'diplomacy');
        else if (month % 8 === 0) awardDomesticAction(state, 'recruit');
        else awardDomesticAction(state, month % 2 === 0 ? 'develop' : 'order');
        if (isTopPol) awardDomesticAction(state, 'governor_month');
      } else {
        if (isDiplomat && month % 4 === 0) awardDomesticAction(state, 'diplomacy');
        else if (month % 10 === 0) awardDomesticAction(state, 'recruit');
        else if (month % 5 !== 0) awardDomesticAction(state, 'defense');
        if (isTopPol) awardDomesticAction(state, 'governor_month');
      }

      if (month % battleFreq === 0) {
        resetBattleCounters(state);
        if (isTopLead) {
          awardBattleAction(state, 'siege_capture');
          if (isTopInt) awardBattleAction(state, 'strategy_counter');
          else if (isTopWar) awardBattleAction(state, 'duel');
          else awardBattleAction(state, 'campaign');
        } else if (isMilitary) {
          awardBattleAction(state, month % 6 === 0 ? 'skirmish_win' : 'campaign');
          if (isTopWar && month % 6 === 0) awardBattleAction(state, 'kill_general');
          else if (month % 6 === 0) awardBattleAction(state, 'duel');
          else if (month % 6 === 3) awardBattleAction(state, 'strategy_cast');
        } else {
          awardBattleAction(state, month % 8 === 0 ? 'skirmish_win' : 'campaign');
          if (isTopInt) awardBattleAction(state, 'strategy_counter');
          else if (month % 8 === 0) awardBattleAction(state, 'strategy_cast');
          if (month % 12 === 0) awardBattleAction(state, 'duel');
        }
      }
    }

    return {
      id: tpl.id,
      key: tpl.key,
      qual: state.qual,
      base: tpl.base,
      end: { ...state.base },
      grown: { ...state.grown },
      level: state.level,
      state,
    };
  });
}

export function generateReport(bundle) {
  const violations = [];
  const { meta, provinces, cities, factions, officers, items, relations } = bundle;
  const qualCaps = meta.qualCaps;

  // 1. Scale summary & bounds
  const formalCities = cities.filter((c) => !c.isPass);
  const passes = cities.filter((c) => c.isPass);
  const migratedOfficers = officers.filter((o) => o.source === 'migrated');
  const addedOfficers = officers.filter((o) => o.source === 'added');
  const stdItems = items.filter((it) => it.system === 'standard');
  const artifacts = items.filter((it) => it.system === 'artifact');
  const legacyMapped = new Set(items.flatMap((it) => it.legacyIds));

  const scale = {
    provinces: provinces.length,
    cities: cities.length,
    formalCities: formalCities.length,
    passes: passes.length,
    factions: factions.length,
    officers: officers.length,
    migratedOfficers: migratedOfficers.length,
    addedOfficers: addedOfficers.length,
    items: items.length,
    standardItems: stdItems.length,
    artifacts: artifacts.length,
    legacyEquipMapped: legacyMapped.size,
    relations: relations.length,
  };

  if (scale.cities < 45 || scale.cities > 50) violations.push(`cities ${scale.cities} outside 45..50`);
  if (scale.passes < 8 || scale.passes > 10) violations.push(`passes ${scale.passes} outside 8..10`);
  if (scale.provinces !== 13) violations.push(`provinces ${scale.provinces} != 13`);
  if (scale.factions !== 12) violations.push(`factions ${scale.factions} != 12`);
  if (scale.officers < 300) violations.push(`officers ${scale.officers} < 300`);
  if (scale.standardItems < 12 || scale.standardItems > 16) violations.push(`standardItems ${scale.standardItems} outside 12..16`);
  if (scale.artifacts < 80 || scale.artifacts > 100) violations.push(`artifacts ${scale.artifacts} outside 80..100`);
  if (scale.legacyEquipMapped !== 32) violations.push(`legacyEquipMapped ${scale.legacyEquipMapped} != 32`);

  // 2. Starting 6-stat distribution
  let capViolations = 0;
  for (const o of officers) {
    for (const st of STATS) {
      if (o.base[st] > qualCaps[o.qual[st]]) capViolations++;
    }
  }
  if (capViolations > 0) violations.push(`base stat exceeds qualCap on ${capViolations} officer-stat pair(s)`);

  const startDist = {};
  for (const st of STATS) {
    const s = summarize(officers.map((o) => o.base[st]));
    const tol = START_TOLERANCES[st];
    const okMean = s.mean >= tol.mean[0] && s.mean <= tol.mean[1];
    const okSd = s.sd >= tol.sd[0] && s.sd <= tol.sd[1];
    const okG140 = s.g140Pct <= tol.maxG140Pct;
    if (!okMean) violations.push(`start.${st}.mean=${s.mean.toFixed(2)} outside [${tol.mean[0]}, ${tol.mean[1]}]`);
    if (!okSd) violations.push(`start.${st}.sd=${s.sd.toFixed(2)} outside [${tol.sd[0]}, ${tol.sd[1]}]`);
    if (!okG140) violations.push(`start.${st}.g140Pct=${s.g140Pct.toFixed(2)}% > ${tol.maxG140Pct}%`);
    startDist[st] = { ...s, tol, ok: okMean && okSd && okG140 };
  }

  // 3. 10-year focused-training endgame projection + artifact >150 breakthrough roster
  const projected = projectEndgame10Year(bundle);
  const endgameDist = {};
  for (const st of STATS) {
    const s = summarize(projected.map((p) => p.end[st]));
    const cAll = projected.filter((p) => p.qual[st] === 'C');
    const dAll = projected.filter((p) => p.qual[st] === 'D');
    const c105Pct = cAll.length ? (cAll.filter((p) => p.end[st] === 105).length / cAll.length) * 100 : 0;
    const d90Pct = dAll.length ? (dAll.filter((p) => p.end[st] === 90).length / dAll.length) * 100 : 0;
    const tol = ENDGAME_TOLERANCES[st];
    const okMean = s.mean >= tol.mean[0] && s.mean <= tol.mean[1];
    const okSd = !tol.sd || (s.sd >= tol.sd[0] && s.sd <= tol.sd[1]);
    const okMax = !tol.max || (s.max >= tol.max[0] && s.max <= tol.max[1]);
    const okG140 = s.g140Pct <= tol.maxG140Pct;
    const okPile = !tol.maxPilePct || (c105Pct < tol.maxPilePct && d90Pct < tol.maxPilePct);
    if (!okMean) violations.push(`endgame.${st}.mean=${s.mean.toFixed(2)} outside [${tol.mean[0]}, ${tol.mean[1]}]`);
    if (!okSd) violations.push(`endgame.${st}.sd=${s.sd.toFixed(2)} outside [${tol.sd[0]}, ${tol.sd[1]}]`);
    if (!okMax) violations.push(`endgame.${st}.max=${s.max} outside [${tol.max[0]}, ${tol.max[1]}]`);
    if (!okG140) violations.push(`endgame.${st}.g140Pct=${s.g140Pct.toFixed(2)}% > ${tol.maxG140Pct}%`);
    if (!okPile) violations.push(`endgame.${st} truncation pile-up C105=${c105Pct.toFixed(1)}% D90=${d90Pct.toFixed(1)}% >= ${tol.maxPilePct}%`);
    endgameDist[st] = { ...s, c105Pct, d90Pct, tol, ok: okMean && okSd && okMax && okG140 && okPile };
  }

  // Named artifact >150 breakthroughs (pair top artifacts per stat with top endgame S-qual officers)
  const breakthroughs = {};
  for (const st of STATS) {
    const topArts = artifacts
      .filter((it) => it.stats[st] >= 10)
      .sort((a, b) => b.stats[st] - a.stats[st] || a.id - b.id);
    const topOffs = [...projected]
      .filter((p) => p.qual[st] === 'S')
      .sort((a, b) => b.end[st] - a.end[st] || b.base[st] - a.base[st] || a.id - b.id);
    const list = [];
    for (let i = 0; i < Math.min(6, topArts.length, topOffs.length); i++) {
      const candidate = {
        ...topOffs[i].state,
        artifacts: { ...topOffs[i].state.artifacts, [topArts[i].slot]: topArts[i] },
      };
      const eff = effStat(null, candidate, st);
      if (eff > meta.baseMax) {
        list.push({
          officerKey: topOffs[i].key,
          endBase: topOffs[i].end[st],
          artifactKey: topArts[i].key,
          bonus: topArts[i].stats[st],
          eff,
        });
      }
    }
    breakthroughs[st] = list;
  }

  // 4. Qualification tier distribution (A/S counts per officer)
  const asHistogram = [0, 0, 0, 0, 0, 0, 0];
  const versatileWhitelist = [];
  for (const o of officers) {
    const cnt = STATS.filter((st) => o.qual[st] === 'S' || o.qual[st] === 'A').length;
    asHistogram[cnt]++;
    if (cnt >= 3 && cnt <= 4) versatileWhitelist.push({ key: o.key, asCount: cnt });
  }
  const as56 = asHistogram[5] + asHistogram[6];
  const as34 = asHistogram[3] + asHistogram[4];
  const as34Pct = (as34 / officers.length) * 100;
  if (as56 !== 0) violations.push(`5-6 A/S officer count is ${as56} (must be 0)`);
  if (as34Pct > 8.0) violations.push(`3-4 A/S officer ratio ${as34Pct.toFixed(2)}% > 8.00%`);

  // 5. 12 Factions initial summary
  const cityById = new Map(cities.map((c) => [c.id, c]));
  const factionSummary = factions.map((f) => {
    const ownedCities = f.cities.map((cid) => cityById.get(cid));
    const formal = ownedCities.filter((c) => !c.isPass).length;
    const pass = ownedCities.filter((c) => c.isPass).length;
    const ownedCitySet = new Set(f.cities);
    const startingOffs = officers.filter((o) => o.entryMode === 'starting' && o.initFaction === f.id);
    const autoJoinOffs = officers.filter((o) => o.entryMode === 'auto_join' && o.initFaction === f.id);
    const startingIds = new Set(startingOffs.map((o) => o.id));
    const totalSoldiers = startingOffs.reduce((acc, o) => acc + o.initSoldiers, 0);
    const totalTroopCap = startingOffs.reduce((acc, o) => acc + o.initTroopCap, 0);
    const gold = ownedCities.reduce((acc, c) => acc + c.init.gold, 0);
    const rice = ownedCities.reduce((acc, c) => acc + c.init.rice, 0);
    const equippedArts = artifacts.filter((a) => a.ownerType === 'officer' && startingIds.has(a.ownerTarget)).length;
    const vaultArts = artifacts.filter((a) => a.ownerType === 'vault' && ownedCitySet.has(a.ownerTarget)).length;
    const hiddenArts = artifacts.filter((a) => a.ownerType === 'hidden_city' && ownedCitySet.has(a.ownerTarget)).length;

    const quotas = computeOfficeQuotas(meta, formal);
    const usedRanks = new Map();
    for (const o of startingOffs) {
      if (o.initSoldiers > o.initTroopCap) {
        violations.push(`faction ${f.key} officer ${o.key} soldiers ${o.initSoldiers} > troopCap ${o.initTroopCap}`);
      }
      usedRanks.set(o.initOfficeRank, (usedRanks.get(o.initOfficeRank) || 0) + 1);
    }
    for (const [rank, count] of usedRanks) {
      const limit = quotas.get(rank) ?? 0;
      if (count > limit) {
        violations.push(`faction ${f.key} rank ${rank} count ${count} > quota ${limit}`);
      }
    }
    return {
      id: f.id,
      key: f.key,
      formalCities: formal,
      passes: pass,
      startingOfficers: startingOffs.length,
      autoJoinOfficers: autoJoinOffs.length,
      totalSoldiers,
      totalTroopCap,
      gold,
      rice,
      equippedArts,
      vaultArts,
      hiddenArts,
    };
  });

  // Format human-readable report
  const lines = [];
  lines.push('=== REBOOT CONTENT DATA REPORT ===');
  lines.push('');
  lines.push('1. Scale Summary');
  lines.push(`   Cities:    ${scale.cities} (${scale.formalCities} formal + ${scale.passes} passes)`);
  lines.push(`   Provinces: ${scale.provinces}`);
  lines.push(`   Factions:  ${scale.factions} (contiguous 0..${scale.factions - 1}, unowned=-1)`);
  lines.push(`   Officers:  ${scale.officers} (${scale.migratedOfficers} migrated + ${scale.addedOfficers} added, capViolations=${capViolations})`);
  lines.push(`   Items:     ${scale.items} (${scale.standardItems} standard + ${scale.artifacts} artifacts, ${scale.legacyEquipMapped}/32 legacy mapped)`);
  lines.push(`   Relations: ${scale.relations}`);
  lines.push('');
  lines.push('2. Six-Stat Starting Distribution (SPEC-officer.md tolerances)');
  lines.push('   stat  mean    median  sd      min  max  >=120         >=140         target(mean / sd)         status');
  for (const st of STATS) {
    const d = startDist[st];
    const t = d.tol;
    lines.push(
      `   ${st.padEnd(5)} ${d.mean.toFixed(2).padStart(6)}  ${d.median.toFixed(1).padStart(6)}  ${d.sd.toFixed(2).padStart(6)}  `
      + `${String(d.min).padStart(3)}  ${String(d.max).padStart(3)}  `
      + `${`${d.g120}(${d.g120Pct.toFixed(1)}%)`.padStart(12)}  `
      + `${`${d.g140}(${d.g140Pct.toFixed(2)}%)`.padStart(12)}  `
      + `${`${t.mean[0]}-${t.mean[1]} / ${t.sd[0]}-${t.sd[1]}`.padEnd(24)}  ${d.ok ? 'PASS' : 'FAIL'}`,
    );
  }
  lines.push('');
  lines.push('3. 10-Year Focused-Training Endgame Projection (bare stats, clamped to qualCaps)');
  lines.push('   stat  mean    sd      max  >=140         C105%   D90%    status');
  for (const st of STATS) {
    const d = endgameDist[st];
    lines.push(
      `   ${st.padEnd(5)} ${d.mean.toFixed(2).padStart(6)}  ${d.sd.toFixed(2).padStart(6)}  ${String(d.max).padStart(3)}  `
      + `${`${d.g140}(${d.g140Pct.toFixed(2)}%)`.padStart(12)}  `
      + `${`${d.c105Pct.toFixed(1)}%`.padStart(6)}  ${`${d.d90Pct.toFixed(1)}%`.padStart(6)}  ${d.ok ? 'PASS' : 'FAIL'}`,
    );
  }
  lines.push('');
  lines.push('   Named-Artifact >150 Breakthrough Roster (endgame S-qual + top artifact):');
  for (const st of STATS) {
    const list = breakthroughs[st];
    const desc = list.length
      ? list.map((b) => `${b.officerKey}(${b.endBase}+${b.bonus}=${b.eff} ${b.artifactKey})`).join(', ')
      : '(none)';
    lines.push(`   ${st.padEnd(5)} [${list.length}]: ${desc}`);
  }
  lines.push('');
  lines.push('4. Qualification Tier Distribution (A/S count per officer)');
  lines.push(`   0 A/S: ${asHistogram[0]}, 1 A/S: ${asHistogram[1]}, 2 A/S: ${asHistogram[2]}, 3 A/S: ${asHistogram[3]}, 4 A/S: ${asHistogram[4]}, 5 A/S: ${asHistogram[5]}, 6 A/S: ${asHistogram[6]}`);
  lines.push(`   5-6 A/S: ${as56} (limit: 0) -> ${as56 === 0 ? 'PASS' : 'FAIL'}`);
  lines.push(`   3-4 A/S: ${as34}/${officers.length} (${as34Pct.toFixed(2)}%, limit: <=8.00%) -> ${as34Pct <= 8.0 ? 'PASS' : 'FAIL'}`);
  lines.push(`   Whitelist (${versatileWhitelist.length}): ${versatileWhitelist.map((w) => `${w.key}(${w.asCount})`).join(', ')}`);
  lines.push('');
  lines.push('5. 12 Factions Initial Summary (189_coalition)');
  lines.push('   id  faction       formal  pass  start  join  soldiers  troopCap    gold    rice  arts(eq/v/h)');
  for (const f of factionSummary) {
    lines.push(
      `   ${String(f.id).padStart(2)}  ${f.key.padEnd(12)}  ${String(f.formalCities).padStart(6)}  ${String(f.passes).padStart(4)}  `
      + `${String(f.startingOfficers).padStart(5)}  ${String(f.autoJoinOfficers).padStart(4)}  `
      + `${String(f.totalSoldiers).padStart(8)}  ${String(f.totalTroopCap).padStart(8)}  `
      + `${String(f.gold).padStart(6)}  ${String(f.rice).padStart(6)}  ${f.equippedArts}/${f.vaultArts}/${f.hiddenArts}`,
    );
  }
  lines.push('');
  lines.push(violations.length === 0
    ? 'RESULT: ALL CHECKS PASSED (0 violations)'
    : `RESULT: FAILED (${violations.length} violation(s))\n${violations.map((v) => `  - ${v}`).join('\n')}`);

  return {
    ok: violations.length === 0,
    violations,
    scale,
    capViolations,
    startDist,
    endgameDist,
    breakthroughs,
    qualTiers: { asHistogram, as56, as34, as34Pct, versatileWhitelist },
    factionSummary,
    text: lines.join('\n'),
  };
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  const bundle = loadRebootData();
  const report = generateReport(bundle);
  console.log(report.text);
  process.exit(report.ok ? 0 : 1);
}

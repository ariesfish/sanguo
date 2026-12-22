#!/usr/bin/env node
// Headless balance, AI parity, and 60-month campaign soak verifier for the feature-reboot ruleset.
// Suites:
//   --combat    : 100 Field + 200 Tactical + 200 Duel checking all 6 SPEC-military targets & finalized rounds=20
//   --ai-parity : 100 autoBattle vs 100 real Field+Tactical runs per matchup (<=10pp win, <=20% rel casualty)
//   --soak 60   : 12 factions / 50 cities / 300 officers fixed-seed 60-month full-AI soak (<200ms/month)
// Default (no flags) runs all three gates sequentially and exits 0 iff every gate passes.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  NONE,
  BASE_STAT_MAX,
  QUAL_CAPS,
  createRng,
  critChance,
  previewCheck,
  resolveCheck,
} from '../src/core/reboot/ruleset.js';
import { effStat } from '../src/core/reboot/officer.js';
import { validateArtifactInvariants } from '../src/core/reboot/items.js';
import {
  GARRISON_CAP_FORMAL,
  GARRISON_CAP_PASS,
  getFactionOfficeSummary,
  getCityGarrisonOfficers,
  troopCap,
} from '../src/core/reboot/office.js';
import {
  CITY_STAT_MAX,
  GOLD_MAX,
  RICE_MAX,
  MANPOWER_MAX,
  POP_MAX,
  UPKEEP_GOLD_PER_1K,
  UPKEEP_RICE_PER_1K,
  STRATEGIC_BOOKS_MAX,
} from '../src/core/reboot/domestic.js';
import { createRebootCampaign } from '../src/core/reboot/campaign.js';
import { launchSortie, checkEmptyPassRevert } from '../src/core/reboot/warcore.js';
import { previewStrategy } from '../src/core/reboot/field.js';
import {
  DEFAULT_TACTICAL_ROUNDS,
  TACTICAL_ROUNDS_MIN,
  TACTICAL_ROUNDS_MAX,
  createTacticalBattle,
  runTacticalAuto,
} from '../src/core/reboot/tactical.js';
import { createDuel, runDuelAuto } from '../src/core/reboot/duel.js';
import { runFieldBattleAuto } from '../src/core/reboot/field_ai.js';
import { resolveAutoBattleField } from '../src/core/reboot/autobattle.js';
import { runAllAiTurns } from '../src/core/reboot/ai.js';
import { advanceMonth } from '../src/core/reboot/campaign.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DATA_DIR = path.join(ROOT, 'game/data/reboot');

export const AI_PARITY_MAX_WIN_DIFF_PP = 10;
export const AI_PARITY_MAX_CASUALTY_REL_DIFF = 0.20;
export const SOAK_MAX_MONTH_AI_MS = 200;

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

function resetOfficerForHarness(g, o, stats = {}) {
  o.status = 'serving';
  o.hp = 100;
  o.health = 'healthy';
  o.army = stats.army ?? 'plain';
  o.stdWeapon = null;
  o.stdArmor = null;
  for (const slot of ['weapon', 'armor', 'mount', 'book', 'relic']) {
    if (o.artifacts?.[slot] != null) {
      const rec = g.artifacts[o.artifacts[slot]];
      if (rec) {
        rec.holderType = 'city';
        rec.holderId = g.cities[0].id;
        rec.discovered = true;
      }
      o.artifacts[slot] = null;
    }
  }
  for (const k of ['war', 'lead', 'int', 'pol', 'cha', 'luck']) {
    o.qual[k] = 'S';
    o.base[k] = stats[k] ?? 100;
  }
  if (stats.level != null) o.level = stats.level;
  if (stats.soldiers != null) o.soldiers = stats.soldiers;
  return o;
}

// ---------- Suite 1: 6-Metric Combat Balance (100 Field + 200 Tactical + 200 Duel) ----------

export function runCombatBalanceSuite(DATA, { baseSeed = 31000 } = {}) {
  const t0 = performance.now();
  const metrics = [];

  // 0. Lock finalized tactical round cap within [18, 24]
  const roundsOk = DEFAULT_TACTICAL_ROUNDS >= TACTICAL_ROUNDS_MIN && DEFAULT_TACTICAL_ROUNDS <= TACTICAL_ROUNDS_MAX;
  metrics.push({
    id: 'tactical_rounds_cap',
    label: 'Finalized Tactical Round Cap',
    observed: `${DEFAULT_TACTICAL_ROUNDS} rounds`,
    target: `[${TACTICAL_ROUNDS_MIN}, ${TACTICAL_ROUNDS_MAX}]`,
    pass: roundsOk,
  });

  // 1. 100 Field Battles (mixed equal / edge / pass matchups) + strategy +60 check
  const fieldSeedsOk = { completed: 0, attWins: 0, badState: 0 };
  for (let i = 0; i < 100; i++) {
    const spec = PARITY_MATCHUPS[i % PARITY_MATCHUPS.length];
    const seed = baseSeed + i;
    const fx = buildParityCampaign(DATA, seed, spec);
    const sortie = launchSortie(fx.g, {
      fromCityId: fx.fromCityId,
      toCityId: fx.toCityId,
      officerIds: fx.attIds,
      commanderId: fx.attIds[0],
      goldCarried: 1500,
      rng: createRng(seed),
    });
    if (!sortie.ok || !sortie.field) {
      fieldSeedsOk.badState += 1;
      continue;
    }
    const res = runFieldBattleAuto(fx.g, sortie.field, { settle: true, rng: createRng(seed ^ 0x51a7) });
    if (res.over) fieldSeedsOk.completed += 1;
    if (res.over?.winner === 'att') fieldSeedsOk.attWins += 1;
    for (const id of [...fx.attIds, ...fx.defIds]) {
      const o = fx.g.officers.find((x) => x.id === id);
      if (!o || !Number.isFinite(o.soldiers) || o.soldiers < 0) fieldSeedsOk.badState += 1;
    }
  }
  metrics.push({
    id: 'field_100',
    label: 'Field+Tactical 100 Battles',
    observed: `${fieldSeedsOk.completed}/100 ok (${fieldSeedsOk.attWins} att wins)`,
    target: '100/100 zero crash/NaN',
    pass: fieldSeedsOk.completed === 100 && fieldSeedsOk.badState === 0,
  });

  // Strategy +60 INT nominal 80-85% and strict 90% cap via real field.js previewStrategy + 1000 roll verify
  const gStrat = createRebootCampaign(DATA, { seed: baseSeed + 500 });
  const cOff = resetOfficerForHarness(gStrat, gStrat.officers[10], { int: 140, lead: 100, luck: 90, soldiers: 3000 });
  const tOff = resetOfficerForHarness(gStrat, gStrat.officers[11], { int: 80, lead: 100, luck: 90, soldiers: 3000 });
  const stratFromCity = gStrat.cities[0]; // luo_yang (roads include 27)
  const stratToCity = gStrat.cities[27]; // wan_cheng (adjacent to 0)
  stratFromCity.faction = 0;
  stratToCity.faction = 1;
  gStrat.factions[0].strategicBooks = 6;
  for (const o of gStrat.officers) {
    if (o.id !== cOff.id && o.id !== tOff.id && (o.city === stratFromCity.id || o.city === stratToCity.id)) {
      o.city = gStrat.cities[1].id;
    }
  }
  cOff.faction = 0;
  cOff.isRuler = false;
  cOff.city = stratFromCity.id;
  tOff.faction = 1;
  tOff.isRuler = false;
  tOff.city = stratToCity.id;

  const fStrat = launchSortie(gStrat, {
    fromCityId: stratFromCity.id,
    toCityId: stratToCity.id,
    officerIds: [cOff.id],
    commanderId: cOff.id,
    rng: createRng(baseSeed + 501),
  });
  if (!fStrat.ok || !fStrat.field) {
    throw new Error(`strategy_60_diff launchSortie failed: ${fStrat.code}`);
  }
  const stratUnitA = fStrat.field.units.find((u) => u.side === 'att');
  const stratUnitD = fStrat.field.units.find((u) => u.side === 'def');
  if (!stratUnitA || !stratUnitD) {
    throw new Error('strategy_60_diff missing field units');
  }
  fStrat.field.turn = 'att';
  fStrat.field.weather = 'clear';
  fStrat.field.pool.att = 20;
  stratUnitA.x = 4;
  stratUnitA.y = 9;
  stratUnitD.x = 6;
  stratUnitD.y = 9;
  fStrat.field.map.grid[9][6] = 2; // plain (0 terrain mod)

  const prevStrat60 = previewStrategy(fStrat.field, {
    casterId: stratUnitA.id,
    strategyId: 'fire_attack',
    targetId: stratUnitD.id,
  });
  if (!prevStrat60.ok) {
    throw new Error(`strategy_60_diff previewStrategy failed: ${prevStrat60.code}`);
  }

  // Test 170 vs 0 clamping directly through previewStrategy
  cOff.base.int = 150;
  tOff.base.int = 0;
  cOff.base.lead = 150;
  tOff.base.lead = 0;
  const xBook = Object.values(gStrat.artifacts).find((a) => a.key === 'art_sunzi_bingfa');
  if (xBook) {
    xBook.holderType = 'officer';
    xBook.holderId = cOff.id;
    xBook.discovered = true;
    cOff.artifacts.book = xBook.id;
  }
  const stratCap = previewStrategy(fStrat.field, {
    casterId: stratUnitA.id,
    strategyId: 'fire_attack',
    targetId: stratUnitD.id,
  });
  if (!stratCap.ok) {
    throw new Error(`strategy_60_diff extreme previewStrategy failed: ${stratCap.code}`);
  }

  const rngS = createRng(baseSeed + 502);
  let stratHits = 0;
  for (let i = 0; i < 1000; i++) {
    if (resolveCheck(prevStrat60.checkParams, rngS).success) stratHits += 1;
  }
  const empStrat60 = (stratHits / 1000) * 100;
  metrics.push({
    id: 'strategy_60_diff',
    label: 'Strategy +60 INT Diff & 90% Cap',
    observed: `nom=${prevStrat60.p}% emp=${empStrat60.toFixed(1)}% cap=${stratCap.p}%`,
    target: '80-85%, cap <=90%',
    pass: prevStrat60.p >= 80 && prevStrat60.p <= 85 && empStrat60 >= 77 && empStrat60 <= 88 && stratCap.p === 90,
  });

  // 2. 200 Tactical Skirmishes per tier (Equal 100v100, Top vs Mid 140v100, Top vs Scrub 140v60)
  const runTacticalBatch = (count, aCfg, dCfg, seedOffset) => {
    const g = createRebootCampaign(DATA, { seed: baseSeed + seedOffset });
    const oA = resetOfficerForHarness(g, g.officers[0], aCfg);
    const oB = resetOfficerForHarness(g, g.officers[1], dCfg);
    let aWins = 0;
    for (let i = 0; i < count; i++) {
      const trialSeed = ((baseSeed + seedOffset + Math.imul(i + 1, 2654435761)) >>> 0) || 1;
      const tac = createTacticalBattle(g, {
        attackerId: oA.id,
        defenderId: oB.id,
        maxRounds: DEFAULT_TACTICAL_ROUNDS,
        seed: trialSeed,
        formationA: 'wedge',
        formationD: 'wedge',
      });
      if (runTacticalAuto(tac).winner === 'a') aWins += 1;
    }
    return (aWins / count) * 100;
  };

  const tacEqualPct = runTacticalBatch(
    200,
    { war: 100, lead: 100, int: 90, cha: 90, luck: 90, level: 10, soldiers: 5000 },
    { war: 100, lead: 100, int: 90, cha: 90, luck: 90, level: 10, soldiers: 5000 },
    1000,
  );
  metrics.push({
    id: 'tactical_equal',
    label: 'Tactical 200 Equal (100 vs 100)',
    observed: `${tacEqualPct.toFixed(1)}%`,
    target: '50 +/- 5%',
    pass: tacEqualPct >= 45 && tacEqualPct <= 55,
  });

  const tacTopMidPct = runTacticalBatch(
    200,
    { war: 140, lead: 140, int: 110, cha: 100, luck: 90, level: 16, soldiers: 5000 },
    { war: 100, lead: 100, int: 90, cha: 90, luck: 90, level: 10, soldiers: 5000 },
    2000,
  );
  metrics.push({
    id: 'tactical_top_mid',
    label: 'Tactical 200 Top vs Mid (140 vs 100)',
    observed: `${tacTopMidPct.toFixed(1)}%`,
    target: '65-75%',
    pass: tacTopMidPct >= 65 && tacTopMidPct <= 75,
  });

  const tacTopScrubPct = runTacticalBatch(
    200,
    { war: 140, lead: 140, int: 110, cha: 100, luck: 90, level: 16, soldiers: 5000 },
    { war: 60, lead: 60, int: 60, cha: 60, luck: 90, level: 2, soldiers: 5000 },
    3000,
  );
  metrics.push({
    id: 'tactical_top_scrub',
    label: 'Tactical 200 Top vs Scrub (140 vs 60)',
    observed: `${tacTopScrubPct.toFixed(1)}%`,
    target: '>=90% and <100%',
    pass: tacTopScrubPct >= 90 && tacTopScrubPct < 100,
  });

  // 3. 200 Duels per tier (Equal 100v100 + rounds + crit, +60 War 140v80, Extreme +80 w/ Sky Piercer)
  const gDuel = createRebootCampaign(DATA, { seed: baseSeed + 4000 });
  const dA = resetOfficerForHarness(gDuel, gDuel.officers[0], { war: 100, lead: 100, int: 90, cha: 90, luck: 90 });
  const dB = resetOfficerForHarness(gDuel, gDuel.officers[1], { war: 100, lead: 100, int: 90, cha: 90, luck: 90 });

  let duelEqWins = 0;
  let duelRounds = 0;
  let normalHits = 0;
  let normalCrits = 0;
  for (let i = 0; i < 200; i++) {
    const d = createDuel(gDuel, { attackerId: dA.id, defenderId: dB.id, seed: baseSeed + 4100 + i });
    const res = runDuelAuto(d);
    if (res.over.winner === 'a') duelEqWins += 1;
    duelRounds += res.rounds;
    for (const ev of d.events) {
      if (ev.type === 'duel_action' && ev.side === 'a' && ev.hit && ['feint', 'attack', 'desperate'].includes(ev.command)) {
        normalHits += 1;
        if (ev.crit) normalCrits += 1;
      }
    }
  }
  const duelEqPct = (duelEqWins / 200) * 100;
  const duelAvgRounds = duelRounds / 200;
  metrics.push({
    id: 'duel_equal',
    label: 'Duel 200 Equal (100 vs 100)',
    observed: `${duelEqPct.toFixed(1)}% (${duelAvgRounds.toFixed(2)} avg rds)`,
    target: '50 +/- 5%, 6-10 rds',
    pass: duelEqPct >= 45 && duelEqPct <= 55 && duelAvgRounds >= 6 && duelAvgRounds <= 10,
  });

  dA.base.war = 140;
  dB.base.war = 80;
  let duel60Wins = 0;
  for (let i = 0; i < 200; i++) {
    const d = createDuel(gDuel, { attackerId: dA.id, defenderId: dB.id, seed: baseSeed + 5100 + i });
    if (runDuelAuto(d).over.winner === 'a') duel60Wins += 1;
  }
  const duel60Pct = (duel60Wins / 200) * 100;
  metrics.push({
    id: 'duel_60_war',
    label: 'Duel 200 +60 WAR (140 vs 80)',
    observed: `${duel60Pct.toFixed(1)}%`,
    target: '70-80%',
    pass: duel60Pct >= 70 && duel60Pct <= 80,
  });

  dA.base.war = 150;
  dB.base.war = 70;
  const sky = Object.values(gDuel.artifacts).find((a) => a.key === 'art_sky_piercer');
  if (sky) {
    sky.holderType = 'officer';
    sky.holderId = dA.id;
    sky.discovered = true;
    dA.artifacts.weapon = sky.id;
  }
  let duelExtWins = 0;
  for (let i = 0; i < 200; i++) {
    const d = createDuel(gDuel, { attackerId: dA.id, defenderId: dB.id, seed: baseSeed + 6100 + i });
    if (runDuelAuto(d).over.winner === 'a') duelExtWins += 1;
  }
  const duelExtPct = (duelExtWins / 200) * 100;
  metrics.push({
    id: 'duel_extreme_no_100',
    label: 'Duel 200 Extreme + Artifact (<100%)',
    observed: `${duelExtPct.toFixed(1)}% (effWar=${effStat(gDuel, dA, 'war')})`,
    target: '>=85% and <100%',
    pass: duelExtPct >= 85 && duelExtPct < 100,
  });

  // 4. Crit rate bounds: nominal 5% (luck 90) / 8% (luck 150) & 2000-check empirical sanity
  const normNomCrit = critChance(90);
  const hiNomCrit = critChance(150);
  const critRngN = createRng(baseSeed + 7000);
  const critRngH = createRng(baseSeed + 7001);
  let empNormHits = 0;
  let empNormCrits = 0;
  let empHiHits = 0;
  let empHiCrits = 0;
  for (let i = 0; i < 2000; i++) {
    const rn = resolveCheck({ atkMain: 100, defMain: 100, atkLuck: 90 }, critRngN);
    if (rn.success) { empNormHits += 1; if (rn.crit) empNormCrits += 1; }
    const rh = resolveCheck({ atkMain: 100, defMain: 100, atkLuck: 150 }, critRngH);
    if (rh.success) { empHiHits += 1; if (rh.crit) empHiCrits += 1; }
  }
  const empNormCritPct = (empNormCrits / Math.max(1, empNormHits)) * 100;
  const empHiCritPct = (empHiCrits / Math.max(1, empHiHits)) * 100;
  metrics.push({
    id: 'crit_luck_bounds',
    label: 'Crit Rate (Normal<=5%, High<=8%)',
    observed: `nom=${normNomCrit}%/${hiNomCrit}% emp=${empNormCritPct.toFixed(1)}%/${empHiCritPct.toFixed(1)}%`,
    target: 'nom <=5% / <=8%',
    pass: normNomCrit <= 5 && hiNomCrit <= 8 && empNormCritPct <= 7 && empHiCritPct <= 10,
  });

  const elapsedMs = Math.round(performance.now() - t0);
  return {
    allPass: metrics.every((m) => m.pass),
    finalizedTacticalRounds: DEFAULT_TACTICAL_ROUNDS,
    upkeepCoeffs: { goldPer1k: UPKEEP_GOLD_PER_1K, ricePer1k: UPKEEP_RICE_PER_1K },
    elapsedMs,
    metrics,
  };
}

// ---------- Suite 2: AI Parity (existing N=100 Field+Tactical vs AutoBattle) ----------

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
  toCity.facilities = { clinic: true, market: true, weaponShop: false };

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
    label: 'Equal 3v3 Formal City (wan_cheng, defense=440, 5k each)',
    fromCityId: 0, // luo_yang
    toCityId: 27,  // wan_cheng
    defense: 440,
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
    label: 'Advantaged 4v3 Formal City (defense=550)',
    fromCityId: 0,
    toCityId: 27,
    defense: 550,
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
    label: 'Pass Chokepoint 3v2 (hu_lao_guan, defense=700)',
    fromCityId: 0, // luo_yang
    toCityId: 3,   // hu_lao_guan (pass)
    defense: 700,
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

// ---------- Suite 3: 60-Month Full-AI Soak (12 Factions / 50 Cities / 300 Officers) ----------

function checkSoakInvariants(g, monthIndex, errors) {
  const artCheck = validateArtifactInvariants(g);
  if (!artCheck.ok) {
    errors.push(`Month ${monthIndex} artifact invariant failed: ${artCheck.errors[0]}`);
  }
  for (const f of g.factions) {
    if (!f.alive) continue;
    const summary = getFactionOfficeSummary(g, f.id);
    for (const r of summary.ranks) {
      if (r.excessSlots > 0) {
        errors.push(`Month ${monthIndex} faction ${f.key} rank ${r.rank} excessSlots=${r.excessSlots}`);
      }
    }
    if (!Number.isFinite(f.strategicBooks) || f.strategicBooks < 0 || f.strategicBooks > f.strategicBooksMax || f.strategicBooks > STRATEGIC_BOOKS_MAX) {
      errors.push(`Month ${monthIndex} faction ${f.key} invalid strategicBooks=${f.strategicBooks}`);
    }
  }
  for (const c of g.cities) {
    for (const stat of ['commerce', 'agriculture', 'flood', 'order', 'defense']) {
      if (!Number.isFinite(c[stat]) || c[stat] < 0 || c[stat] > CITY_STAT_MAX) {
        errors.push(`Month ${monthIndex} city ${c.key} invalid ${stat}=${c[stat]}`);
      }
    }
    if (!Number.isFinite(c.gold) || c.gold < 0 || c.gold > GOLD_MAX) {
      errors.push(`Month ${monthIndex} city ${c.key} invalid gold=${c.gold}`);
    }
    if (!Number.isFinite(c.rice) || c.rice < 0 || c.rice > RICE_MAX) {
      errors.push(`Month ${monthIndex} city ${c.key} invalid rice=${c.rice}`);
    }
    if (!Number.isFinite(c.manpower) || c.manpower < 0 || c.manpower > MANPOWER_MAX) {
      errors.push(`Month ${monthIndex} city ${c.key} invalid manpower=${c.manpower}`);
    }
    if (!Number.isFinite(c.pop) || c.pop < 0 || c.pop > POP_MAX) {
      errors.push(`Month ${monthIndex} city ${c.key} invalid pop=${c.pop}`);
    }
    if (c.faction !== NONE) {
      const cap = c.isPass ? GARRISON_CAP_PASS : GARRISON_CAP_FORMAL;
      const gar = getCityGarrisonOfficers(g, c);
      if (gar.length > cap) {
        errors.push(`Month ${monthIndex} city ${c.key} garrison ${gar.length} > ${cap}`);
      }
      if (c.isPass && gar.length === 0) {
        errors.push(`Month ${monthIndex} owned pass ${c.key} has 0 garrison`);
      }
    }
  }
  for (const o of g.officers) {
    if (!Number.isFinite(o.soldiers) || o.soldiers < 0) {
      errors.push(`Month ${monthIndex} officer ${o.key} negative/NaN soldiers=${o.soldiers}`);
    }
    if (!Number.isFinite(o.hp) || o.hp < 0 || o.hp > 100) {
      errors.push(`Month ${monthIndex} officer ${o.key} invalid hp=${o.hp}`);
    }
    for (const k of ['war', 'lead', 'int', 'pol', 'cha', 'luck']) {
      const qCap = QUAL_CAPS[o.qual?.[k]] ?? BASE_STAT_MAX;
      if (!Number.isFinite(o.base?.[k]) || o.base[k] < 0 || o.base[k] > qCap) {
        errors.push(`Month ${monthIndex} officer ${o.key} base.${k}=${o.base?.[k]} exceeds qualCap ${qCap}`);
      }
    }
    if (o.status === 'serving' && o.faction !== NONE) {
      const tCap = troopCap(g, o);
      if (o.soldiers > tCap) {
        errors.push(`Month ${monthIndex} officer ${o.key} soldiers ${o.soldiers} > troopCap ${tCap}`);
      }
    }
  }
}

function captureSnapshot(g, monthIndex, counters) {
  const ownedCities = g.cities.filter((c) => c.faction !== NONE);
  const aliveFactions = g.factions.filter((f) => f.alive);
  const serving = g.officers.filter((o) => o.status === 'serving' && o.faction !== NONE && o.hp > 0);
  const sick = serving.filter((o) => o.health !== 'healthy');
  const totalSoldiers = serving.reduce((s, o) => s + o.soldiers, 0);
  const totalManpower = ownedCities.reduce((s, c) => s + c.manpower, 0);
  const meanGold = ownedCities.length > 0 ? Math.round(ownedCities.reduce((s, c) => s + c.gold, 0) / ownedCities.length) : 0;
  const meanRice = ownedCities.length > 0 ? Math.round(ownedCities.reduce((s, c) => s + c.rice, 0) / ownedCities.length) : 0;
  const topFactions = [...aliveFactions]
    .map((f) => ({
      key: f.key,
      cities: ownedCities.filter((c) => c.faction === f.id).length,
    }))
    .filter((x) => x.cities > 0)
    .sort((a, b) => b.cities - a.cities)
    .slice(0, 5);
  const factionCities = Object.fromEntries(
    g.factions.map((f) => [f.key, ownedCities.filter((c) => c.faction === f.id).length]),
  );

  return {
    month: monthIndex,
    year: g.year,
    calMonth: g.month + 1,
    aliveFactions: aliveFactions.length,
    ownedCityCount: ownedCities.length,
    totalSoldiers,
    totalManpower,
    meanGold,
    meanRice,
    servingOfficers: serving.length,
    sickRatePct: Number(((sick.length / Math.max(1, serving.length)) * 100).toFixed(1)),
    battles: counters.battles,
    totalCaptures: counters.totalCaptures,
    contestedCaptures: counters.contestedCaptures,
    passCaptures: counters.passCaptures,
    diplomacyActions: counters.diplomacyActions,
    topFactions,
    factionCities,
  };
}

export function runCampaignSoak(DATA, { months = 60, seed = 2026189, difficulty = 2 } = {}) {
  const g = createRebootCampaign(DATA, { seed });
  const rng = createRng(seed);
  g.playerFactionId = NONE;
  g.options.difficulty = difficulty;

  const counters = {
    battles: 0,
    totalCaptures: 0,
    contestedCaptures: 0,
    passCaptures: 0,
    diplomacyActions: 0,
    rebellions: 0,
    disasters: 0,
    deaths: 0,
    battleDeaths: 0,
  };
  const errors = [];
  const snapshots = [captureSnapshot(g, 0, counters)];
  const aiTimingsMs = [];

  for (let m = 1; m <= months; m++) {
    if (g.ended?.ended) break;

    const deadBefore = g.officers.filter((o) => o.status === 'dead').length;
    const t0 = performance.now();
    const aiTurn = runAllAiTurns(g, { skipPlayer: false, difficulty, rng });
    const aiMs = performance.now() - t0;
    aiTimingsMs.push(aiMs);
    const deadAfter = g.officers.filter((o) => o.status === 'dead').length;
    counters.battleDeaths += Math.max(0, deadAfter - deadBefore);

    // Assert zero empty owned passes immediately after AI turns (AI must never silently leave a pass unguarded).
    for (const c of g.cities) {
      if (c.isPass && c.faction !== NONE && getCityGarrisonOfficers(g, c).length === 0) {
        errors.push(`Month ${m} post-AI owned pass ${c.key} has 0 garrison`);
      }
    }

    for (const fRes of aiTurn.factionResults ?? []) {
      for (const act of fRes.strategic?.actions ?? []) {
        if (act.type === 'sortie_attack') {
          counters.battles += 1;
          if (act.captured) {
            counters.totalCaptures += 1;
            counters.contestedCaptures += 1;
            if (act.isPass) counters.passCaptures += 1;
          }
        } else if (act.type === 'capture_unowned') {
          counters.totalCaptures += 1;
          if (act.isPass) counters.passCaptures += 1;
        } else if (act.type?.startsWith('diplomacy_')) {
          counters.diplomacyActions += 1;
        }
      }
    }

    const rep = advanceMonth(g, { rng });
    for (const d of rep.deaths ?? []) {
      if (d.cityId != null) checkEmptyPassRevert(g, d.cityId);
    }
    counters.rebellions += rep.rebellions?.length ?? 0;
    counters.disasters += rep.disasters?.length ?? 0;
    counters.deaths += rep.deaths?.length ?? 0;

    if (errors.length < 20) {
      checkSoakInvariants(g, m, errors);
    }

    if (m % 12 === 0 || m === months || g.ended?.ended) {
      snapshots.push(captureSnapshot(g, m, counters));
    }
  }

  const avgAiMs = aiTimingsMs.reduce((s, v) => s + v, 0) / Math.max(1, aiTimingsMs.length);
  const maxAiMs = aiTimingsMs.reduce((s, v) => Math.max(s, v), 0);
  const lastSnap = snapshots[snapshots.length - 1];

  const gates = {
    completedFullRun: aiTimingsMs.length === months || g.ended?.outcome === 'victory_unification' || g.ended?.outcome === 'defeat_rival_unified',
    zeroInvariantErrors: errors.length === 0,
    meaningfulTurnover: counters.totalCaptures >= 15 && counters.contestedCaptures >= 3 && counters.passCaptures >= 2,
    healthyEconomy: lastSnap.meanGold >= 300 && lastSnap.meanGold <= 200000 && lastSnap.meanRice >= 800 && lastSnap.meanRice <= 300000,
    nonBankruptFactions: g.factions.filter((f) => f.alive).some((f) => g.cities.some((c) => c.faction === f.id && c.gold >= 300 && c.rice >= 800)),
    runtimeBudgetOk: avgAiMs < SOAK_MAX_MONTH_AI_MS && maxAiMs < SOAK_MAX_MONTH_AI_MS,
  };

  return {
    allPass: Object.values(gates).every(Boolean),
    monthsSimulated: aiTimingsMs.length,
    seed,
    difficulty,
    outcome: g.ended ?? { ended: false, outcome: 'ongoing' },
    avgAiMs: Number(avgAiMs.toFixed(2)),
    maxAiMs: Number(maxAiMs.toFixed(2)),
    counters,
    gates,
    errors,
    snapshots,
  };
}

// ---------- Formatting Helpers ----------

function formatCombatTable(combat) {
  const lines = [
    `\n=== Reboot 6-Metric Combat Balance Summary (finalized tactical rounds = ${combat.finalizedTacticalRounds}) ===`,
    'Metric                             | Observed                            | Target                | Status',
    '-----------------------------------+-------------------------------------+-----------------------+-------',
  ];
  for (const m of combat.metrics) {
    lines.push(`${m.label.padEnd(34)} | ${m.observed.padEnd(35)} | ${m.target.padEnd(21)} | ${m.pass ? 'PASS' : 'FAIL'}`);
  }
  lines.push(`Combat elapsed: ${combat.elapsedMs}ms`);
  return lines.join('\n');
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

function formatSoakTable(soak) {
  const lines = [
    `\n=== Reboot ${soak.monthsSimulated}-Month 12-Faction/50-City/300-Officer AI Soak (seed=${soak.seed}, diff=${soak.difficulty}) ===`,
    'Mo | Alive | Owned | Soldiers | MeanGold | MeanRice | Sick% | Battles | Cap(Pass) | Top Factions',
    '---+-------+-------+----------+----------+----------+-------+---------+-----------+-----------------------------------------',
  ];
  for (const s of soak.snapshots) {
    const topStr = s.topFactions.map((f) => `${f.key}:${f.cities}`).join(', ');
    lines.push(
      `${String(s.month).padStart(2)} | ${String(s.aliveFactions).padStart(5)} | ${String(s.ownedCityCount).padStart(5)} | ${String(s.totalSoldiers).padStart(8)} | ${String(s.meanGold).padStart(8)} | ${String(s.meanRice).padStart(8)} | ${s.sickRatePct.toFixed(1).padStart(4)}% | ${String(s.battles).padStart(7)} | ${String(s.totalCaptures).padStart(4)}(${String(s.passCaptures).padStart(2)})  | ${topStr}`,
    );
  }
  lines.push(
    `AI timing: avg=${soak.avgAiMs}ms/month, max=${soak.maxAiMs}ms/month (budget < ${SOAK_MAX_MONTH_AI_MS}ms)`,
    `Counters: ${JSON.stringify(soak.counters)}`,
    `Gates: ${JSON.stringify(soak.gates)} -> ${soak.allPass ? 'PASS' : 'FAIL'}`,
  );
  if (soak.errors.length > 0) {
    lines.push(`Errors (${soak.errors.length}): ${soak.errors.slice(0, 5).join(' | ')}`);
  }
  return lines.join('\n');
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const args = process.argv.slice(2);
  const readNumArg = (prefix, fallback) => {
    const eq = args.find((a) => a.startsWith(`${prefix}=`));
    if (eq) return Number(eq.split('=')[1]) || fallback;
    const idx = args.indexOf(prefix);
    if (idx >= 0 && args[idx + 1] && !args[idx + 1].startsWith('--')) return Number(args[idx + 1]) || fallback;
    return fallback;
  };
  const hasFlag = (flag) => args.includes(flag) || args.some((a) => a.startsWith(`${flag}=`));

  const isCombatExplicit = hasFlag('--combat');
  const isParityExplicit = hasFlag('--ai-parity');
  const isSoakExplicit = hasFlag('--soak');
  const runAll = !isCombatExplicit && !isParityExplicit && !isSoakExplicit;

  const isCombat = runAll || isCombatExplicit;
  const isParity = runAll || isParityExplicit;
  const isSoak = runAll || isSoakExplicit;

  const samples = Math.max(5, readNumArg('--samples', 100));
  const soakMonths = Math.max(1, readNumArg('--soak', 60));
  const soakSeed = readNumArg('--seed', 2026189);
  const difficulty = Math.min(3, Math.max(1, readNumArg('--difficulty', 2)));

  const DATA = loadRebootData();
  let ok = true;

  if (isCombat) {
    const combat = runCombatBalanceSuite(DATA);
    console.log(formatCombatTable(combat));
    if (!combat.allPass) ok = false;
  }

  if (isParity) {
    const suite = runAiParitySuite(DATA, { samples });
    console.log(formatParityTable(suite));
    console.log(`Parity elapsed: ${suite.results.reduce((s, r) => s + r.elapsedMs, 0)}ms`);
    if (!suite.allPass) ok = false;
  }

  if (isSoak) {
    const soak = runCampaignSoak(DATA, { months: soakMonths, seed: soakSeed, difficulty });
    console.log(formatSoakTable(soak));
    if (!soak.allPass) ok = false;
  }

  if (!ok) {
    console.error('\nBalance/Parity/Soak verification FAILED.');
    process.exit(1);
  }
}

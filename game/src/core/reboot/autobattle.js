// Multi-round seeded abstract battle engine (autoBattle) for the 150-scale reboot ruleset.
// Replaces the classic hp/100 zero-casualty formula with explicit modeling of troop count,
// effective stats, artifacts, squad composition, terrain/castle/pass defense, weather,
// morale, bonds/rivals, and health penalties, aligned statistically with headless Field+Tactical.
// Pure core module: imports only from src/core/reboot/; zero DOM, zero three, zero Node APIs, zero CJK.

import {
  clamp,
  createRng,
  previewCheck,
  resolveCheck,
  rollSpread,
} from './ruleset.js';
import {
  awardBattleAction,
  computeCompositeLevel,
  effStat,
  healthCombatModifiers,
  canBeCaptured,
} from './officer.js';
import {
  getOfficerEffects,
  getCityAuraEffects,
} from './items.js';
import { isFactionRuler } from './office.js';
import {
  BOND_BONUSES,
  MAX_BATTLE_DAYS,
  MORALE_MAX,
  MORALE_MIN,
  RIVAL_CLASH,
  TERRAIN,
  WEATHER_UPDATE_INTERVAL,
  computeDailyRice,
  getAliveUnits,
  moraleModifiers,
  rollWeather,
  terrainModifiers,
  totalSideTroops,
  weatherModifiers,
} from './field.js';
import { computeSquadComposition } from './tactical.js';
import {
  launchSortie,
  retreatFromField,
  settleFieldBattle,
} from './warcore.js';

const DEFAULT_MAX_ROUNDS = 15;
const DEFAULT_DAYS_PER_ROUND = 2;

const finiteOr = (v, fallback = 0) => {
  if (v == null || v === '') return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
};

function toValues(col) {
  if (!col) return [];
  if (Array.isArray(col)) return col;
  if (col instanceof Map) return [...col.values()];
  if (typeof col === 'object') return Object.values(col);
  return [];
}

function findOfficer(g, ref) {
  if (ref == null) return null;
  if (typeof ref === 'object') return ref;
  const list = g?.officers;
  if (!list) return null;
  if (list instanceof Map) {
    if (list.has(ref)) return list.get(ref);
    for (const o of list.values()) if (o && (o.id === ref || o.key === ref)) return o;
    return null;
  }
  if (Array.isArray(list)) {
    if (typeof ref === 'number' && list[ref]?.id === ref) return list[ref];
    return list.find((o) => o && (o.id === ref || o.key === ref)) ?? null;
  }
  return list[ref] ?? toValues(list).find((o) => o && (o.id === ref || o.key === ref)) ?? null;
}

function wrapRng(rngOverride, fallbackSeed = 189) {
  if (rngOverride && typeof rngOverride.d100 === 'function') return rngOverride;
  if (rngOverride && (typeof rngOverride === 'function' || typeof rngOverride.next === 'function')) {
    const next = () => clamp(finiteOr(typeof rngOverride === 'function' ? rngOverride() : rngOverride.next(), 0.5), 0, 0.999999999);
    return {
      next,
      int: (n) => Math.floor(next() * Math.max(1, Math.floor(finiteOr(n, 1)))),
      d100: () => 1 + Math.floor(next() * 100),
      state: () => 0,
    };
  }
  return createRng((Math.floor(finiteOr(fallbackSeed, 189)) >>> 0) || 189);
}

function nextAutoRng(field, rngOverride = null) {
  if (rngOverride) return wrapRng(rngOverride, field?.rngState ?? 189);
  const seed = ((finiteOr(field?.rngState, 189) + 0x9e3779b9) >>> 0) || 189;
  if (field && typeof field === 'object') field.rngState = seed;
  return createRng(seed);
}

function findRelationBetween(relations, idA, idB) {
  if (!Array.isArray(relations)) return null;
  for (const rel of relations) {
    if (!rel) continue;
    if ((rel.a === idA && rel.b === idB) || (rel.b === idA && rel.a === idB)) {
      return rel;
    }
  }
  return null;
}

function ensureBaselines(field) {
  if (!field.aiInitSoldiers || typeof field.aiInitSoldiers !== 'object') {
    field.aiInitSoldiers = {};
  }
  for (const u of field.units ?? []) {
    const base = Math.max(1, Math.round(finiteOr(u.aiInitSoldiers ?? field.aiInitSoldiers[u.id] ?? u.soldiers, 1)));
    u.aiInitSoldiers = base;
    field.aiInitSoldiers[u.id] = base;
  }
}

function adjustUnitMorale(unit, delta) {
  const prev = Math.round(clamp(finiteOr(unit.morale, 70), MORALE_MIN, MORALE_MAX));
  const next = Math.round(clamp(prev + Math.round(finiteOr(delta, 0)), MORALE_MIN, MORALE_MAX));
  unit.morale = next;
  return next - prev;
}

function computeSideRelationContext(g, field, side) {
  const other = side === 'att' ? 'def' : 'att';
  const allies = getAliveUnits(field, side);
  const foes = getAliveUnits(field, other);
  const rels = g?.relations ?? [];

  let bondBonus = 0;
  let maxBondAssistPct = 0;
  for (let i = 0; i < allies.length; i++) {
    const aOff = findOfficer(g, allies[i].officerId);
    const assistPct = aOff ? (getOfficerEffects(g, aOff).mods.bondAssistPct ?? 0) : 0;
    if (assistPct > maxBondAssistPct) maxBondAssistPct = assistPct;
    for (let j = i + 1; j < allies.length; j++) {
      const r = findRelationBetween(rels, allies[i].officerId, allies[j].officerId);
      if (r && Object.hasOwn(BOND_BONUSES, r.type)) {
        bondBonus += BOND_BONUSES[r.type];
      }
    }
  }

  let hasRival = false;
  for (const a of allies) {
    for (const f of foes) {
      const r = findRelationBetween(rels, a.officerId, f.officerId);
      if (r && r.type === 'rival') {
        hasRival = true;
        break;
      }
    }
    if (hasRival) break;
  }

  const assistAtk = bondBonus > 0 ? maxBondAssistPct : 0;
  const assistDef = bondBonus > 0 ? Math.round(maxBondAssistPct * 0.6) : 0;
  return {
    bondAtkPct: Math.min(22, Math.round(bondBonus * 0.9) + assistAtk),
    bondDefPct: Math.min(18, Math.round(bondBonus * 0.7) + assistDef),
    hasRival,
  };
}

function totalSurvivingSideTroops(field, side) {
  let sum = 0;
  for (const u of field?.units ?? []) {
    if (!u || u.side !== side) continue;
    if (!u.gone || u.fate === 'retreat') {
      sum += Math.max(0, Math.round(finiteOr(u.soldiers, 0)));
    }
  }
  return sum;
}

function getElementItemBonusPct(elementDmgByScope, element) {
  if (!elementDmgByScope || typeof elementDmgByScope !== 'object') return 0;
  let pct = elementDmgByScope.all ?? 0;
  if (element === 'fire' || element === 'water') {
    pct += (elementDmgByScope.wind_fire_water ?? 0) + (elementDmgByScope.arcane_fire_water ?? 0) + (elementDmgByScope[element] ?? 0);
  } else if (elementDmgByScope[element]) {
    pct += elementDmgByScope[element];
  }
  return pct;
}

function computeUnitCombatProfile(g, field, unit, relCtx, roundIdx, { sideArmyAtkPct = 0, citySiegeDefPct = 0 } = {}) {
  const o = findOfficer(g, unit.officerId);
  const effLead = o ? effStat(g, o, 'lead') : 75;
  const effWar = o ? effStat(g, o, 'war') : 75;
  const effInt = o ? effStat(g, o, 'int') : 70;
  const effLuck = o ? effStat(g, o, 'luck') : 90;
  const level = o?.level ?? computeCompositeLevel(o);
  const comp = computeSquadComposition(level, effLead);
  const mods = o ? getOfficerEffects(g, o).mods : {};
  const mMod = moraleModifiers(unit.morale, { effLead, moraleSteady: mods.moraleSteady });
  const hMod = healthCombatModifiers(o);

  const atkRating = effLead * 0.50 + effWar * 0.50;
  const defRating = effLead * 0.80 + effWar * 0.20;
  const optTroops = Math.max(5000, (effLead - 45) * 150);
  const initTroops = Math.max(1, finiteOr(unit.aiInitSoldiers ?? field.aiInitSoldiers?.[unit.id], unit.soldiers));
  const overRatio = Math.max(0, (initTroops - optTroops) / optTroops);
  const spanAtkMult = 1 - Math.min(0.35, overRatio * 0.39);
  const spanDefMult = 1 + Math.min(0.40, overRatio * 0.44);
  const defDensity = clamp(Math.pow(Math.max(500, initTroops) / 5000, 0.22), 0.65, 1.28);

  const cavShare = (comp.cav ?? 2) / 10;
  const arcShare = (comp.arc ?? 3) / 10;
  const compMult = 1 + cavShare * 0.06 + (unit.side === 'def' ? arcShare * 0.08 : arcShare * 0.03);

  // Wall & city fortification strength erodes modestly over prolonged siege rounds.
  const wallWear = Math.max(0.58, 1 - (roundIdx - 1) * 0.035);
  const effCityDefense = unit.side === 'def'
    ? Math.max(0, Math.round((field.cityDefense ?? 0) * wallWear))
    : 0;
  const terrMod = terrainModifiers(TERRAIN.castle, {
    army: unit.army ?? o?.army ?? 'plain',
    isDefender: unit.side === 'def',
    cityDefense: effCityDefense,
    isPass: Boolean(field.isPass),
  });

  const baseAtkPct = Math.max(mods.armyAtkPct ?? 0, sideArmyAtkPct)
    + cavShare * (mods.cavalryDmgPct ?? 0)
    + arcShare * (mods.archerDmgPct ?? 0)
    + (mods.shockPct ?? 0) * 0.7
    + (mods.breakFormationPct ?? 0) * 0.45
    + relCtx.bondAtkPct
    + (relCtx.hasRival ? RIVAL_CLASH.atkPct : 0);

  const effTroops = unit.soldiers <= 0
    ? 0
    : unit.soldiers <= 5000
      ? 5000 * Math.pow(unit.soldiers / 5000, 0.85)
      : 5000 * Math.pow(unit.soldiers / 5000, 0.30);
  const rawPower = effTroops > 0
    ? Math.max(1, effTroops * compMult * (mMod.smoothDmgMult ?? mMod.dmgMult) * hMod.dmgMult * spanAtkMult * (1 + baseAtkPct / 100))
    : 0;
  const basePower = rawPower;
  const baseMitPct = relCtx.bondDefPct + (mods.dmgReducePct ?? 0) + (mods.physDmgReducePct ?? 0);
  const effSiegeDefPct = Math.max(mods.siegeDefPct ?? 0, citySiegeDefPct);
  const wallDefPct = unit.side === 'def'
    ? Math.round(16 + (effCityDefense / 999) * 28 + (field.isPass ? 8 : 0)) + effSiegeDefPct
    : 0;
  const wallAtkPct = unit.side === 'def'
    ? Math.round(((field.isPass ? 94 : 46) + (effCityDefense / 999) * 66) * wallWear)
    : 0;
  const ignoreArmorPct = clamp(mods.ignoreArmorPct ?? 0, 0, 80);

  return {
    unit,
    officer: o,
    effLead,
    effWar,
    effInt,
    effLuck,
    atkRating,
    defRating,
    spanDefMult,
    defDensity,
    terrMod,
    mods,
    basePower,
    baseMitPct,
    wallDefPct,
    wallAtkPct,
    ignoreArmorPct,
    mMod,
    hMod,
  };
}

function advanceDaysAndWeather(g, field, daysStep, rng) {
  const riceConsumed = { att: 0, def: 0 };
  for (let d = 0; d < daysStep && !field.over; d++) {
    field.day += 1;
    if (field.day > (field.maxDays ?? MAX_BATTLE_DAYS)) {
      field.over = { winner: 'def', loser: 'att', reason: 'day_limit_timeout' };
      return riceConsumed;
    }

    for (const side of ['att', 'def']) {
      const troops = totalSideTroops(field, side);
      const use = computeDailyRice(troops);
      const chest = field.chests?.[side];
      if (!chest || troops <= 0) continue;

      if (chest.rice >= use && chest.rice > 0) {
        chest.rice -= use;
        riceConsumed[side] += use;
        field.starveDays[side] = 0;
      } else {
        riceConsumed[side] += chest.rice;
        chest.rice = 0;
        field.starveDays[side] = (field.starveDays[side] ?? 0) + 1;
        for (const u of getAliveUnits(field, side)) {
          const loss = Math.min(u.soldiers, Math.max(100, Math.round(u.soldiers * 0.12)));
          u.soldiers = Math.max(0, u.soldiers - loss);
          adjustUnitMorale(u, -15);
          if (u.soldiers <= 0) {
            u.gone = true;
            u.fate = 'eliminated';
          }
        }
        const other = side === 'att' ? 'def' : 'att';
        if (field.starveDays[side] >= 2 || totalSideTroops(field, side) <= 0) {
          field.over = { winner: other, loser: side, reason: 'starvation' };
          return riceConsumed;
        }
      }
    }

    if (checkAutoBattleVictory(field)) return riceConsumed;

    if (field.day >= (field.weatherNextUpdateDay ?? 4)) {
      const nextW = rollWeather(g?.month ?? 0, rng);
      field.weather = nextW.weather;
      field.windDir = nextW.windDir;
      field.season = nextW.season;
      field.weatherNextUpdateDay = field.day + WEATHER_UPDATE_INTERVAL;
    }
  }
  return riceConsumed;
}

function checkAutoBattleVictory(field) {
  if (field.over) return field.over;
  // Check attacker before defender so mutual wipeout leaves the defender holding the city.
  for (const side of ['att', 'def']) {
    const alive = getAliveUnits(field, side);
    const hasCmd = alive.some((u) => u.commander);
    const other = side === 'att' ? 'def' : 'att';
    if (alive.length === 0) {
      field.over = { winner: other, loser: side, reason: 'annihilated' };
      return field.over;
    }
    if (!hasCmd) {
      field.over = { winner: other, loser: side, reason: 'commander_lost' };
      return field.over;
    }
  }
  return null;
}

function evaluateAutoRetreat(g, field, side) {
  const live = getAliveUnits(field, side);
  if (live.length === 0) return false;
  const other = side === 'att' ? 'def' : 'att';
  const myTotal = totalSideTroops(field, side);
  const foeTotal = totalSideTroops(field, other);
  const cmd = live.find((u) => u.commander) ?? live[0];
  const cmdInit = Math.max(1, finiteOr(cmd.aiInitSoldiers ?? field.aiInitSoldiers?.[cmd.id], cmd.soldiers));
  const cmdRatio = cmd.soldiers / cmdInit;
  const cmdOff = findOfficer(g, cmd.officerId);
  const cmdRuler = Boolean(cmdOff && (isFactionRuler(g, cmdOff) || cmdOff.isRuler));

  let wMorale = 0;
  for (const u of live) wMorale += finiteOr(u.morale, 50) * Math.max(1, u.soldiers);
  const avgMorale = wMorale / Math.max(1, myTotal);

  if (cmdRatio < 0.20 && cmd.hp < 40) return true;
  if (cmdRuler && cmdRatio < 0.25 && cmd.hp < 45 && foeTotal > 0 && myTotal < foeTotal * 0.65) return true;
  if (foeTotal > 0 && myTotal < foeTotal * 0.35 && avgMorale < 35) {
    if (side === 'att' || myTotal < 500 || avgMorale < 20) return true;
  }
  return false;
}

function runAbstractStrategyPhase(g, field, side, rng) {
  const other = side === 'att' ? 'def' : 'att';
  const allies = getAliveUnits(field, side);
  const foes = getAliveUnits(field, other);
  if (allies.length === 0 || foes.length === 0) return 0;

  // Pick strongest INT strategist on this side to attempt 1 representative strategy if >= 75 INT.
  let bestCaster = null;
  let bestInt = 0;
  for (const u of allies) {
    const o = findOfficer(g, u.officerId);
    const iVal = o ? effStat(g, o, 'int') : 70;
    if (iVal >= 75 && iVal > bestInt) {
      bestInt = iVal;
      bestCaster = { u, o, iVal };
    }
  }
  if (!bestCaster) return 0;

  // Pick primary target weighted toward largest non-immune enemy stack.
  const target = [...foes].sort((a, b) => b.soldiers - a.soldiers)[0];
  const tOff = findOfficer(g, target.officerId);
  const tInt = tOff ? effStat(g, tOff, 'int') : 65;
  const tLead = tOff ? effStat(g, tOff, 'lead') : 65;
  const element = field.weather === 'rain' || field.weather === 'snow' ? 'water' : 'fire';
  const wMod = weatherModifiers(field.weather, field.windDir, { element, castDx: 1, castDy: 0 });
  const casterMods = bestCaster.o ? getOfficerEffects(g, bestCaster.o).mods : {};
  const targetMods = tOff ? getOfficerEffects(g, tOff).mods : {};

  const stratKey = `auto:${side}:${element}:${target.id}`;
  const priorUses = field.repeatCounts?.[stratKey] ?? 0;
  if (priorUses >= 3) return 0;

  const qimenHitBonus = casterMods.unlocksQimen ? 5 : 0;
  const cdHitBonus = (casterMods.cooldownDelta ?? 0) < 0 ? 4 : 0;
  const chkParams = {
    atkMain: bestInt,
    atkSub: bestCaster.o ? effStat(g, bestCaster.o, 'lead') : 70,
    defMain: tInt,
    defSub: tLead,
    base: 0,
    mod: wMod.hitMod + (casterMods.stratHitBonus ?? 0) + qimenHitBonus + cdHitBonus - (targetMods.stratResist ?? 0),
    priorUses,
    atkLuck: bestCaster.o ? effStat(g, bestCaster.o, 'luck') : 90,
    defLuck: tOff ? effStat(g, tOff, 'luck') : 90,
  };
  const prev = previewCheck(chkParams);
  if (prev.p < 35) return 0;

  if (!field.repeatCounts) field.repeatCounts = {};
  field.repeatCounts[stratKey] = priorUses + 1;
  if (!field._autoStratXpCount) field._autoStratXpCount = {};

  const res = resolveCheck(chkParams, rng);
  if (!res.success) {
    adjustUnitMorale(bestCaster.u, -5);
    if (tOff && (field._autoStratXpCount[tOff.id] ?? 0) < 2) {
      awardBattleAction(tOff, 'strategy_counter');
      field._autoStratXpCount[tOff.id] = (field._autoStratXpCount[tOff.id] ?? 0) + 1;
    }
    return 0;
  }

  if (bestCaster.o && (field._autoStratXpCount[bestCaster.o.id] ?? 0) < 2) {
    awardBattleAction(bestCaster.o, 'strategy_cast');
    field._autoStratXpCount[bestCaster.o.id] = (field._autoStratXpCount[bestCaster.o.id] ?? 0) + 1;
  }

  const intDiff = bestInt - tInt;
  const intMult = clamp(1 + intDiff / 180, 0.70, 1.45);
  const elemPct = getElementItemBonusPct(casterMods.elementDmgByScope, element);
  const bookDmgMult = 1 + (casterMods.unlocksQimen ? 0.08 : 0) + ((casterMods.cooldownDelta ?? 0) < 0 ? 0.05 : 0);
  const elemMult = (1 + elemPct / 100) * bookDmgMult;
  const fireTakenMult = element === 'fire' ? (1 + (targetMods.fireDmgTakenPct ?? 0) / 100) : 1.0;
  const defReduce = clamp(1 - (targetMods.dmgReducePct ?? 0) / 100, 0.55, 1.0);
  const crowdMult = target.soldiers > 8000 ? (target.soldiers >= 12000 ? 1.15 : 1.12) : 1.0;
  const leadDiscMult = 1 - Math.min(0.12, Math.max(0, tLead - 100) * 0.002);
  const effFixed = Math.min(140, Math.max(50, Math.round(target.soldiers * 0.12)));
  const raw = Math.round((effFixed + target.soldiers * 0.085) * intMult * wMod.dmgMult * elemMult * fireTakenMult * defReduce * crowdMult * leadDiscMult * (res.crit ? 1.25 : 1.0));
  const loss = Math.min(target.soldiers, Math.max(0, raw));
  target.soldiers = Math.max(0, target.soldiers - loss);
  adjustUnitMorale(target, -8);
  if (target.soldiers <= 0) {
    target.gone = true;
    target.fate = 'eliminated';
  }
  return loss;
}

// ---------- Public AutoBattle APIs ----------

export function simulateAutoBattle(g, field, {
  rng = null,
  maxRounds = DEFAULT_MAX_ROUNDS,
  daysPerRound = DEFAULT_DAYS_PER_ROUND,
} = {}) {
  if (!field) return { ok: false, code: 'missing_field' };
  const activeRng = nextAutoRng(field, rng);
  ensureBaselines(field);

  const attStart = totalSideTroops(field, 'att');
  const defStart = totalSideTroops(field, 'def');
  const roundLog = [];
  let rounds = 0;

  // Per-battle tactical momentum reflects early map skirmish / formation upsets seen in Field+Tactical.
  const attTempo = 0.62 + activeRng.next() * 0.76;
  const defTempo = 0.62 + activeRng.next() * 0.76;

  // Before round 1 starts, check immediate collapse or pre-existing retreat conditions.
  checkAutoBattleVictory(field);
  if (!field.over) {
    for (const side of ['att', 'def']) {
      if (evaluateAutoRetreat(g, field, side)) {
        retreatFromField(field, side);
        break;
      }
    }
  }

  // Apply opening enemyMoraleDelta shock from artifacts (e.g. serpent spear).
  if (!field.over) {
    for (const [mySide, foeSide] of [['att', 'def'], ['def', 'att']]) {
      let minDelta = 0;
      for (const foe of getAliveUnits(field, foeSide)) {
        const foeOff = findOfficer(g, foe.officerId);
        const d = foeOff ? (getOfficerEffects(g, foeOff).mods.enemyMoraleDelta ?? 0) : 0;
        if (d < minDelta) minDelta = d;
      }
      if (minDelta !== 0) {
        for (const u of getAliveUnits(field, mySide)) adjustUnitMorale(u, minDelta);
      }
    }
  }

  for (let r = 1; r <= maxRounds && !field.over; r++) {
    rounds = r;
    const riceConsumed = advanceDaysAndWeather(g, field, daysPerRound, activeRng);
    if (field.over) {
      roundLog.push({ round: r, day: field.day, riceConsumed, over: field.over });
      break;
    }

    const attBefore = totalSurvivingSideTroops(field, 'att');
    const defBefore = totalSurvivingSideTroops(field, 'def');

    // 1. Strategy phase (check termination before defender fires back).
    const stratLossDef = runAbstractStrategyPhase(g, field, 'att', activeRng);
    let stratLossAtt = 0;
    if (!checkAutoBattleVictory(field)) {
      stratLossAtt = runAbstractStrategyPhase(g, field, 'def', activeRng);
      checkAutoBattleVictory(field);
    }
    if (field.over) {
      roundLog.push({ round: r, day: field.day, riceConsumed, stratLossAtt, stratLossDef, over: field.over });
      break;
    }

    // 2. Frontline-paired clash phase (outer field skirmishes + single castle-wall anchor).
    const attAlive = getAliveUnits(field, 'att');
    const defAlive = getAliveUnits(field, 'def');
    const relAtt = computeSideRelationContext(g, field, 'att');
    const relDef = computeSideRelationContext(g, field, 'def');

    const maxSideArmyAtkPct = (units) => {
      let best = 0;
      for (const u of units) {
        const o = findOfficer(g, u.officerId);
        const pct = o ? (getOfficerEffects(g, o).mods.armyAtkPct ?? 0) : 0;
        if (pct > best) best = pct;
      }
      return best;
    };
    const attSideArmyAtkPct = maxSideArmyAtkPct(attAlive);
    const defSideArmyAtkPct = maxSideArmyAtkPct(defAlive);
    const citySiegeDefPct = field.cityId != null ? (getCityAuraEffects(g, field.cityId).siegeDefPct ?? 0) : 0;

    const attProfiles = attAlive.map((u) => computeUnitCombatProfile(g, field, u, relAtt, r, {
      sideArmyAtkPct: attSideArmyAtkPct,
    }));
    const defProfiles = defAlive.map((u) => computeUnitCombatProfile(g, field, u, relDef, r, {
      sideArmyAtkPct: defSideArmyAtkPct,
      citySiegeDefPct,
    }));

    const defCmd = defAlive.find((u) => u.commander);
    const castleHolderId = defCmd
      ? defCmd.id
      : [...defProfiles].sort((a, b) => b.effLead - a.effLead)[0]?.unit.id ?? null;

    // Attacker shields commander behind vanguards; defender fights outer skirmishes before risking castle anchor.
    const attOrdered = [...attProfiles].sort((a, b) => (a.unit.commander ? 1 : 0) - (b.unit.commander ? 1 : 0) || b.unit.soldiers - a.unit.soldiers);
    const defOrdered = [...defProfiles].sort((a, b) => (a.unit.id === castleHolderId ? 1 : 0) - (b.unit.id === castleHolderId ? 1 : 0) || b.unit.soldiers - a.unit.soldiers);

    // City gates and pass chokepoints funnel assaults into at most 2 active frontline engagements per round.
    const pairCount = Math.min(attOrdered.length, defOrdered.length, 2);
    const excessAtt = Math.max(0, attOrdered.length - pairCount);
    const excessDef = Math.max(0, defOrdered.length - pairCount);
    const attFlankMult = 1 + Math.min(0.03, excessAtt * 0.01);
    const defFlankMult = 1 + Math.min(0.18, excessDef * (field.isPass ? 0.06 : 0.07));

    const pairIntensity = (r >= 2 ? 0.29 : 0.21) + (pairCount === 1 && (excessAtt > 0 || excessDef > 0) ? 0.04 : 0);
    let attElims = 0;
    let defElims = 0;

    const applyPairStrike = (targetProf, attackerProf, dmg, hasRival, shieldedWall = false) => {
      const u = targetProf.unit;
      if (u.gone || u.soldiers <= 0 || dmg <= 0) return 0;
      const dealt = Math.min(u.soldiers, Math.max(1, Math.round(dmg)));
      const pctLost = dealt / Math.max(1, u.soldiers);
      u.soldiers = Math.max(0, u.soldiers - dealt);

      const warPressure = clamp(1 + (attackerProf.effWar - targetProf.effWar) / 160, 0.7, 1.45);
      const frontlineWeight = shieldedWall ? 0.55 : (u.commander ? 0.85 : 1.12);
      const armorHpMit = clamp(1 - ((targetProf.mods.dmgReducePct ?? 0) + (targetProf.mods.physDmgReducePct ?? 0)) / 200, 0.72, 1.0);
      const baseHpLoss = Math.max(1, Math.round((2 + pctLost * 18) * warPressure * frontlineWeight * armorHpMit * (0.85 + activeRng.next() * 0.35)));
      const spike = activeRng.d100() <= (u.commander ? 2 : 4) ? (6 + activeRng.int(10)) : 0;
      u.hp = Math.max(0, u.hp - Math.min(u.hp, baseHpLoss + spike));

      adjustUnitMorale(u, -Math.round(pctLost * (hasRival ? 24 : 18)));
      if (!field._autoClashXpAwarded) field._autoClashXpAwarded = new Set();
      if (u.hp <= 0) {
        u.gone = true;
        u.fate = 'dead';
        const noDeath = Boolean(g?.options?.noBattleDeath ?? g?.options?.noWarDeath);
        if (attackerProf.officer && !noDeath) {
          awardBattleAction(attackerProf.officer, 'kill_general');
        }
        return 1;
      }
      if (u.soldiers <= 0) {
        u.gone = true;
        const off = targetProf.officer;
        if (attackerProf.officer && !field._autoClashXpAwarded.has(attackerProf.officer.id)) {
          awardBattleAction(attackerProf.officer, 'skirmish_win');
          field._autoClashXpAwarded.add(attackerProf.officer.id);
        }
        const noDeath = Boolean(g?.options?.noBattleDeath ?? g?.options?.noWarDeath);
        const capturable = off && !targetProf.mods.guaranteedRetreat && canBeCaptured(off, {
          isRuler: isFactionRuler(g, off) || Boolean(off.isRuler),
          allowRulerCapture: noDeath,
        });
        if (capturable) {
          const capChance = clamp(
            22 + (u.hp <= 50 ? 15 : 0) + (u.morale < 25 ? 12 : 0) - Math.round((targetProf.mods.retreatBonusPct ?? 0) * 0.5),
            5,
            55,
          );
          if (activeRng.d100() <= capChance) {
            u.fate = 'captured';
            u.capturedBy = attackerProf.unit.side;
            return 1;
          }
        }
        u.fate = 'eliminated';
        return 1;
      }
      return 0;
    };

    for (let i = 0; i < pairCount; i++) {
      const ap = attOrdered[i];
      const dp = defOrdered[i];
      const isWall = dp.unit.id === castleHolderId;
      const statRelA = clamp((ap.atkRating + 1600) / (dp.defRating + 1600), 0.72, 1.38);
      const statRelD = clamp((dp.atkRating + 1600) / (ap.defRating + 1600), 0.72, 1.38);

      const rivalPenalty = relAtt.hasRival ? RIVAL_CLASH.defPct : 0;
      const aRawMit = clamp(ap.baseMitPct, -15, 45);
      const aMit = aRawMit > 0 ? aRawMit * (1 - dp.ignoreArmorPct / 100) : aRawMit;
      const aDefMult = clamp((1 - (aMit + rivalPenalty) / 100) * (ap.mMod.defMult ?? 1.0) * ap.spanDefMult, 0.45, 1.65);

      const outerScale = field.isPass ? 0.78 : 0.72;
      const outerWallPct = isWall ? dp.wallDefPct : Math.round(dp.wallDefPct * outerScale);
      const dRawMit = clamp(dp.baseMitPct + outerWallPct, -15, 48);
      const dMit = dRawMit > 0 ? dRawMit * (1 - ap.ignoreArmorPct / 100) : dRawMit;
      const dDefMult = clamp((1 - (dMit + rivalPenalty) / 100) * (1 + (dp.hMod.passiveSiegePenalty ?? 0)) * (dp.mMod.defMult ?? 1.0) * dp.spanDefMult, 0.45, 1.65);

      const defWallMult = isWall ? (1 + dp.wallAtkPct / 100) : (1 + (dp.wallAtkPct / 100) * outerScale);
      const rawAttOnDef = ap.basePower * attFlankMult * statRelA * attTempo * pairIntensity * dDefMult * dp.defDensity;
      const rawDefOnAtt = dp.basePower * defFlankMult * statRelD * defTempo * defWallMult * pairIntensity * aDefMult * ap.defDensity;

      let dmgAttOnDef = 0;
      let dmgDefOnAtt = 0;
      if (rawAttOnDef > 0) {
        const spreadAttOnDef = rollSpread(
          activeRng,
          Math.max(1, Math.round(rawAttOnDef * 0.62)),
          Math.max(1, Math.round(rawAttOnDef * 1.38)),
          { atkLuck: ap.effLuck, defLuck: dp.effLuck },
        );
        dmgAttOnDef = spreadAttOnDef;
        defElims += applyPairStrike(dp, ap, spreadAttOnDef, relAtt.hasRival, isWall);
      }
      if (rawDefOnAtt > 0) {
        const spreadDefOnAtt = rollSpread(
          activeRng,
          Math.max(1, Math.round(rawDefOnAtt * 0.62)),
          Math.max(1, Math.round(rawDefOnAtt * 1.38)),
          { atkLuck: dp.effLuck, defLuck: ap.effLuck },
        );
        dmgDefOnAtt = spreadDefOnAtt;
        attElims += applyPairStrike(ap, dp, spreadDefOnAtt, relDef.hasRival, false);
      }
      if (!field._autoClashXpAwarded) field._autoClashXpAwarded = new Set();
      if (r === 1 && (dmgAttOnDef > 0 || dmgDefOnAtt > 0)) {
        const clashWinner = dmgAttOnDef >= dmgDefOnAtt ? ap.officer : dp.officer;
        if (clashWinner && !field._autoClashXpAwarded.has(clashWinner.id)) {
          awardBattleAction(clashWinner, 'skirmish_win');
          field._autoClashXpAwarded.add(clashWinner.id);
        }
      }
    }

    // Elimination & <20 wavering/morale recovery pass (including side armyMoraleRecovery aura).
    const sideAuraRec = { att: 0, def: 0 };
    for (const sKey of ['att', 'def']) {
      for (const u of getAliveUnits(field, sKey)) {
        const uOff = findOfficer(g, u.officerId);
        const rec = uOff ? (getOfficerEffects(g, uOff).mods.armyMoraleRecovery ?? 0) : 0;
        if (rec > sideAuraRec[sKey]) sideAuraRec[sKey] = rec;
      }
    }

    for (const [sideKey, oppKey, elimCount] of [['att', 'def', defElims], ['def', 'att', attElims]]) {
      const oppHasRival = sideKey === 'att' ? relAtt.hasRival : relDef.hasRival;
      if (elimCount > 0) {
        const gain = (oppHasRival ? 10 : 6) * Math.min(2, elimCount);
        for (const u of getAliveUnits(field, sideKey)) adjustUnitMorale(u, gain);
        for (const u of getAliveUnits(field, oppKey)) adjustUnitMorale(u, -gain);
      }
    }

    for (const u of getAliveUnits(field)) {
      if (u.morale < 20) {
        const o = findOfficer(g, u.officerId);
        const effLead = o ? effStat(g, o, 'lead') : 70;
        const steady = o ? Boolean(getOfficerEffects(g, o).mods.moraleSteady) : false;
        const mMod = moraleModifiers(u.morale, { effLead, moraleSteady: steady });
        if (activeRng.d100() <= mMod.routRisk) {
          const desert = Math.min(u.soldiers, Math.max(50, Math.round(u.soldiers * 0.08)));
          u.soldiers = Math.max(0, u.soldiers - desert);
          if (u.soldiers <= 0 || (!u.commander && u.morale <= 8)) {
            u.gone = true;
            u.fate = u.soldiers <= 0 ? 'eliminated' : 'retreat';
          }
        }
      } else if (u.morale < 92 && (field.starveDays?.[u.side] ?? 0) === 0) {
        const o = findOfficer(g, u.officerId);
        const effLead = o ? effStat(g, o, 'lead') : 70;
        const leadRec = effLead >= 95 ? 2 : 0;
        const auraRec = sideAuraRec[u.side] ?? 0;
        if (leadRec + auraRec > 0) adjustUnitMorale(u, leadRec + auraRec);
      }
    }

    checkAutoBattleVictory(field);

    // Proportional side retreat check (check att first on mutual collapse so def holds city).
    if (!field.over) {
      for (const side of ['att', 'def']) {
        if (evaluateAutoRetreat(g, field, side)) {
          retreatFromField(field, side);
          break;
        }
      }
    }

    // Attacker breakthrough: when defenders collapse under ~5% initial city strength in later rounds, attackers seize the castle.
    if (!field.over && r >= 6 && defStart > 0) {
      const defNow = totalSideTroops(field, 'def');
      const attNow = totalSideTroops(field, 'att');
      if (defNow < defStart * 0.05 && attNow > defNow * 3.0) {
        field.over = { winner: 'att', loser: 'def', reason: 'castle_captured' };
      }
    }

    const attAfter = totalSurvivingSideTroops(field, 'att');
    const defAfter = totalSurvivingSideTroops(field, 'def');
    roundLog.push({
      round: r,
      day: field.day,
      riceConsumed,
      attLoss: Math.max(0, attBefore - attAfter),
      defLoss: Math.max(0, defBefore - defAfter),
      attRemaining: attAfter,
      defRemaining: defAfter,
      over: field.over,
    });
  }

  if (!field.over) {
    field.over = { winner: 'def', loser: 'att', reason: 'day_limit_timeout' };
  }

  const attRem = totalSurvivingSideTroops(field, 'att');
  const defRem = totalSurvivingSideTroops(field, 'def');
  const attCas = Math.max(0, attStart - attRem);
  const defCas = Math.max(0, defStart - defRem);
  const totalStart = Math.max(1, attStart + defStart);

  return {
    ok: true,
    winner: field.over.winner,
    loser: field.over.loser,
    reason: field.over.reason,
    days: field.day,
    rounds,
    casualties: {
      attStart,
      defStart,
      attRemaining: attRem,
      defRemaining: defRem,
      att: attCas,
      def: defCas,
      attRatio: attStart > 0 ? attCas / attStart : 0,
      defRatio: defStart > 0 ? defCas / defStart : 0,
      totalRatio: (attCas + defCas) / totalStart,
    },
    roundLog,
    over: field.over,
  };
}

export function resolveAutoBattleField(g, field, {
  settle = true,
  captureDecisions = null,
  rng = null,
  maxRounds = DEFAULT_MAX_ROUNDS,
  daysPerRound = DEFAULT_DAYS_PER_ROUND,
} = {}) {
  if (!g || !field) return { ok: false, code: 'missing_args' };
  const activeRng = nextAutoRng(field, rng);
  const sim = simulateAutoBattle(g, field, { rng: activeRng, maxRounds, daysPerRound });
  if (!sim.ok) return sim;

  let settlement = null;
  if (settle) {
    settlement = settleFieldBattle(g, field, { captureDecisions, rng: activeRng });
  }

  return {
    ok: true,
    ...sim,
    captured: settlement ? settlement.captured : sim.winner === 'att',
    settlement,
    artifactInvariants: settlement?.artifactInvariants ?? null,
  };
}

export function runAutoBattle(g, {
  fromCityId,
  toCityId,
  attackerIds = [],
  commanderId = null,
  gold = null,
  rice = null,
  goldCarried = null,
  riceCarried = null,
  weatherOverride = null,
  windDirOverride = null,
  captureDecisions = null,
  rng = null,
  maxRounds = DEFAULT_MAX_ROUNDS,
  daysPerRound = DEFAULT_DAYS_PER_ROUND,
} = {}) {
  if (!g) return { ok: false, code: 'missing_game' };
  const resolvedGold = goldCarried != null ? goldCarried : (gold != null ? gold : 0);
  const resolvedRice = riceCarried != null ? riceCarried : rice;

  const sortie = launchSortie(g, {
    fromCityId,
    toCityId,
    officerIds: attackerIds,
    commanderId,
    goldCarried: resolvedGold,
    riceCarried: resolvedRice,
    weatherOverride,
    windDirOverride,
    rng,
  });

  if (!sortie.ok) return sortie;
  if (sortie.mode === 'direct_capture') return sortie;

  const resolved = resolveAutoBattleField(g, sortie.field, {
    settle: true,
    captureDecisions,
    rng,
    maxRounds,
    daysPerRound,
  });

  return {
    ok: true,
    mode: 'auto_battle',
    captured: resolved.captured,
    winner: resolved.winner,
    loser: resolved.loser,
    reason: resolved.reason,
    daysElapsed: resolved.days,
    rounds: resolved.rounds,
    casualties: resolved.casualties,
    roundLog: resolved.roundLog,
    route: sortie.route,
    remainingStrategicBooks: sortie.remainingStrategicBooks,
    settlement: resolved.settlement,
    artifactInvariants: resolved.artifactInvariants,
  };
}

// Generalized field (32x19), tactical (16x10), and 150-scale duel AI for the reboot ruleset.
// Supports arbitrary faction IDs (0..99+) and 1-10 officers with proportional 1,000-15,000
// scaling, preview-checked anti-repeat strategy selection, castle/pass awareness, and zero
// classic hardcoded assumptions.
// Pure core module: imports only from src/core/reboot/; zero DOM, zero three, zero Node APIs, zero CJK.

import {
  NONE,
  REPEAT_PENALTIES,
  clamp,
  createRng,
} from './ruleset.js';
import { effStat } from './officer.js';
import {
  getOfficerEffects,
  listStandardShopItems,
} from './items.js';
import { isFactionRuler } from './office.js';
import {
  ATTACK_MOBILITY_COST,
  FIELD_CLINIC_COST,
  MAX_BATTLE_DAYS,
  TERRAIN,
  TERRAIN_NAMES,
  castStrategy,
  computeDailyRice,
  endFieldTurn,
  findFieldUnit,
  getAliveUnits,
  getReachableCells,
  getUnitAt,
  getVillageAt,
  listAvailableStrategies,
  moveUnit,
  previewStrategy,
  totalSideTroops,
  useFieldVillage,
} from './field.js';
import {
  retreatFromField,
  settleFieldBattle,
} from './warcore.js';
import {
  FORMATIONS,
  FORMATION_SWITCH_TP_COST,
  TACTICAL_H,
  TACTICAL_W,
  computeSquadComposition,
  createTacticalBattle,
  formationMatchup,
  getFieldedSquadTroops,
  getLiveTacticalUnits,
  getTacticalGeneral,
  getTacticalSummary,
  previewTactic,
  resolveTacticalDuel,
  setInitialFormation,
  setStandingOrder,
  settleTacticalBattle,
  stepTactical,
  switchFormation,
  triggerBondSupport,
  useTactic,
} from './tactical.js';
import {
  executeDuelCommand,
  getWeaponMatchup,
  nextDuelActor,
  previewDuelCommand,
} from './duel.js';

export const FIELD_ROLES = Object.freeze(['commander', 'vanguard', 'strategist', 'garrison', 'support']);
export const MIN_STRATEGY_HIT_PCT = 35;
export const MAX_REPEAT_PRIOR_USES = REPEAT_PENALTIES.length - 1; // 3 prior uses -> max -45 repeat penalty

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

function manhattan(a, b) {
  return Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
}

function chebyshev(a, b) {
  return Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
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

function nextFieldAiRng(field, rngOverride = null) {
  if (rngOverride) return wrapRng(rngOverride, field?.rngState ?? 189);
  const seed = ((finiteOr(field?.rngState, 189) + 0x9e3779b9) >>> 0) || 189;
  if (field && typeof field === 'object') field.rngState = seed;
  return createRng(seed);
}

function ensureUnitInitSoldiers(field) {
  if (!field || !Array.isArray(field.units)) return;
  if (!field.aiInitSoldiers || typeof field.aiInitSoldiers !== 'object') {
    field.aiInitSoldiers = {};
  }
  for (const u of field.units) {
    const recorded = u.aiInitSoldiers ?? field.aiInitSoldiers[u.id];
    const base = Math.max(1, Math.round(finiteOr(recorded ?? u.soldiers, 1)));
    u.aiInitSoldiers = base;
    field.aiInitSoldiers[u.id] = base;
  }
}

function getInitSoldiers(field, unit) {
  ensureUnitInitSoldiers(field);
  return Math.max(1, finiteOr(unit?.aiInitSoldiers ?? field?.aiInitSoldiers?.[unit?.id], finiteOr(unit?.soldiers, 1)));
}

function sideFactionId(field, side) {
  if (!field) return NONE;
  return side === 'att' ? (field.attackerFaction ?? NONE) : (field.defenderFaction ?? NONE);
}

// ---------- Proportional Thresholds & Role Assignment ----------

export function evaluateSupplyNeed(field, side) {
  if (!field || (side !== 'att' && side !== 'def')) {
    return { dailyRice: 0, currentRice: 0, targetDays: 0, deficit: 0, needsRice: false };
  }
  const troops = totalSideTroops(field, side);
  const dailyRice = computeDailyRice(troops);
  const remainingDays = Math.max(1, (field.maxDays ?? MAX_BATTLE_DAYS) - finiteOr(field.day, 1) + 1);
  const targetDays = Math.min(remainingDays, 8);
  const currentRice = Math.max(0, finiteOr(field.chests?.[side]?.rice, 0));
  const targetRice = dailyRice * targetDays;
  const deficit = Math.max(0, targetRice - currentRice);
  return {
    dailyRice,
    currentRice,
    targetDays,
    targetRice,
    deficit,
    needsRice: troops > 0 && currentRice < dailyRice * Math.min(remainingDays, 5),
  };
}

export function shouldUnitWithdrawOrHeal(g, field, unit) {
  if (!field || !unit || unit.gone) {
    return { withdraw: false, needsClinic: false, reason: null, troopRatio: 0 };
  }
  const o = findOfficer(g, unit.officerId);
  const initTroops = getInitSoldiers(field, unit);
  const troopRatio = unit.soldiers / initTroops;
  const health = o?.health ?? 'healthy';
  const chestGold = Math.max(0, finiteOr(field.chests?.[unit.side]?.gold, 0));

  const severeHealth = health === 'heavy_wound' || health === 'severe_ill';
  const needsClinic = chestGold >= FIELD_CLINIC_COST
    && (unit.hp <= 62 || health !== 'healthy');

  if (unit.commander) {
    return { withdraw: false, needsClinic, reason: null, troopRatio };
  }
  if (troopRatio < 0.15) {
    return { withdraw: true, needsClinic, reason: 'low_troop_ratio', troopRatio };
  }
  if (unit.hp < 35) {
    return { withdraw: true, needsClinic, reason: 'low_hp', troopRatio };
  }
  if (severeHealth && unit.hp < 50) {
    return { withdraw: true, needsClinic, reason: 'severe_health', troopRatio };
  }
  return { withdraw: false, needsClinic, reason: null, troopRatio };
}

export function shouldSideRetreat(g, field, side) {
  if (!field || field.over || (side !== 'att' && side !== 'def')) {
    return { retreat: false, reason: null };
  }
  ensureUnitInitSoldiers(field);
  const live = getAliveUnits(field, side);
  if (live.length === 0) return { retreat: false, reason: null };

  const other = side === 'att' ? 'def' : 'att';
  const myTotal = totalSideTroops(field, side);
  const foeTotal = totalSideTroops(field, other);
  const cmd = live.find((u) => u.commander) ?? live[0];
  const cmdOff = findOfficer(g, cmd.officerId);
  const cmdInit = getInitSoldiers(field, cmd);
  const cmdRatio = cmd.soldiers / cmdInit;
  const cmdRuler = Boolean(cmdOff && (isFactionRuler(g, cmdOff) || cmdOff.isRuler));

  let weightedMorale = 0;
  for (const u of live) weightedMorale += finiteOr(u.morale, 50) * Math.max(1, u.soldiers);
  const avgMorale = weightedMorale / Math.max(1, live.reduce((s, u) => s + Math.max(1, u.soldiers), 0));

  if (cmdRatio < 0.20 && cmd.hp < 40) {
    return { retreat: true, reason: 'commander_collapse' };
  }
  if (cmdRuler && cmdRatio < 0.25 && cmd.hp < 45 && foeTotal > 0 && myTotal < foeTotal * 0.65) {
    return { retreat: true, reason: 'ruler_danger' };
  }
  if (foeTotal > 0 && myTotal < foeTotal * 0.35 && avgMorale < 35) {
    if (side === 'att' || myTotal < 500 || avgMorale < 20) {
      return { retreat: true, reason: 'outnumbered_morale_collapse' };
    }
  }
  if (side === 'att' && (field.chests?.att?.rice ?? 0) <= 0 && (field.starveDays?.att ?? 0) >= 1 && myTotal < foeTotal * 0.9) {
    return { retreat: true, reason: 'starvation_retreat' };
  }

  return { retreat: false, reason: null };
}

export function assignFieldRoles(g, field, side) {
  const factionId = sideFactionId(field, side);
  const live = getAliveUnits(field, side);
  const rolesByUnitId = {};
  const summary = { commander: [], vanguard: [], strategist: [], garrison: [], support: [] };
  if (!field || live.length === 0) {
    return { side, factionId, unitCount: 0, rolesByUnitId, summary };
  }

  const supply = evaluateSupplyNeed(field, side);
  const hasRiceShop = (field.map?.villages ?? []).some((v) => v.kind === 'rice_shop');
  const hasClinic = (field.map?.villages ?? []).some((v) => v.kind === 'clinic');
  const goldAvail = finiteOr(field.chests?.[side]?.gold, 0);

  const scored = live.map((u) => {
    const o = findOfficer(g, u.officerId);
    const effLead = o ? effStat(g, o, 'lead') : 70;
    const effWar = o ? effStat(g, o, 'war') : 70;
    const effInt = o ? effStat(g, o, 'int') : 70;
    const withdrawCheck = shouldUnitWithdrawOrHeal(g, field, u);
    const powerScore = effLead * 0.6 + effWar * 0.4 + Math.min(40, u.soldiers / 350);
    return { u, o, effLead, effWar, effInt, withdrawCheck, powerScore };
  });

  // Assign commander first.
  const remaining = [];
  for (const item of scored) {
    if (item.u.commander) {
      rolesByUnitId[item.u.id] = 'commander';
      summary.commander.push(item.u.id);
    } else {
      remaining.push(item);
    }
  }

  // Assign garrison anchor(s) on defense (holding castle / pass chokepoints).
  if (side === 'def' && remaining.length > 0) {
    const targetGarrisonCount = field.isPass && remaining.length >= 3 ? 2 : 1;
    const castle = field.map?.castle;
    remaining.sort((a, b) => {
      const aOnCastle = castle && a.u.x === castle.x && a.u.y === castle.y ? 1 : 0;
      const bOnCastle = castle && b.u.x === castle.x && b.u.y === castle.y ? 1 : 0;
      if (aOnCastle !== bOnCastle) return bOnCastle - aOnCastle;
      return (b.effLead + b.u.soldiers / 250) - (a.effLead + a.u.soldiers / 250);
    });
    for (let i = 0; i < Math.min(targetGarrisonCount, remaining.length); i++) {
      const picked = remaining.shift();
      rolesByUnitId[picked.u.id] = 'garrison';
      summary.garrison.push(picked.u.id);
    }
  }

  // Assign support units when supplies run short or wounded officers need clinic.
  for (let i = remaining.length - 1; i >= 0; i--) {
    const item = remaining[i];
    if (item.withdrawCheck.needsClinic && hasClinic && goldAvail >= FIELD_CLINIC_COST) {
      rolesByUnitId[item.u.id] = 'support';
      summary.support.push(item.u.id);
      remaining.splice(i, 1);
    }
  }
  if (supply.needsRice && hasRiceShop && goldAvail >= 80 && remaining.length > 0) {
    // Keep high-INT strategists on the front line; assign lowest non-strategist combat score to run supplies.
    remaining.sort((a, b) => {
      const aStrat = (a.effInt >= 85 && a.effInt >= a.effWar - 5) ? 1 : 0;
      const bStrat = (b.effInt >= 85 && b.effInt >= b.effWar - 5) ? 1 : 0;
      return (aStrat - bStrat) || (a.powerScore - b.powerScore);
    });
    const runner = remaining.shift();
    rolesByUnitId[runner.u.id] = 'support';
    summary.support.push(runner.u.id);
  }

  // Assign strategists vs vanguards among remaining active combat officers.
  for (const item of remaining) {
    const role = (item.effInt >= 85 && item.effInt >= item.effWar - 5) ? 'strategist' : 'vanguard';
    rolesByUnitId[item.u.id] = role;
    summary[role].push(item.u.id);
  }

  return {
    side,
    factionId,
    unitCount: live.length,
    rolesByUnitId,
    summary,
  };
}

// ---------- Field Strategy AI (with previewStrategy & Anti-Repeat Guard) ----------

export function chooseFieldStrategy(g, field, unitRef, {
  minHitPct = MIN_STRATEGY_HIT_PCT,
  maxPriorUses = MAX_REPEAT_PRIOR_USES,
} = {}) {
  if (!field || field.over) return null;
  const caster = findFieldUnit(field, unitRef);
  if (!caster || caster.gone || caster.side !== field.turn) return null;

  const avail = listAvailableStrategies(field, caster);
  if (avail.length === 0) return null;

  const enemySide = caster.side === 'att' ? 'def' : 'att';
  const enemies = getAliveUnits(field, enemySide);
  const allies = getAliveUnits(field, caster.side);
  const foeRice = finiteOr(field.chests?.[enemySide]?.rice, 0);

  let best = null;

  for (const strat of avail) {
    if ((field.pool?.[caster.side] ?? 0) < strat.cost) continue;

    let targets;
    if (strat.targetSide === 'self') {
      targets = [null];
    } else if (strat.targetSide === 'ally') {
      targets = allies;
    } else {
      targets = enemies;
    }

    for (const tgt of targets) {
      if (tgt && chebyshev(caster, tgt) > strat.range) continue;

      if (strat.id === 'rally' && tgt) {
        const tgtO = findOfficer(g, tgt.officerId);
        if (tgt.morale > 72 && tgt.hp > 75 && (tgtO?.health ?? 'healthy') === 'healthy') continue;
      }
      if (strat.id === 'ambush_ten_sides') {
        const nearFoe = enemies.some((e) => manhattan(caster, e) >= 2 && manhattan(caster, e) <= 6);
        if (!nearFoe) continue;
      }
      if (strat.id === 'supply_raid' && foeRice <= 150) continue;

      const prev = previewStrategy(field, {
        casterId: caster.id,
        strategyId: strat.id,
        targetId: tgt ? tgt.id : null,
      });
      if (!prev.ok) continue;
      if (prev.p < minHitPct) continue;
      if (strat.targetSide === 'enemy' && prev.priorUses >= maxPriorUses) continue;

      const pFactor = prev.p / 100;
      let impact = 0;

      if (prev.estimatedDamage) {
        const count = Math.max(1, prev.affectedTargetIds?.length ?? 1);
        const multiMult = strat.aoe ? (1 + (count - 1) * 0.72) : 1;
        const qimenMult = prev.estimatedDamage.perDay ? 2.4 : 1;
        const crowdBias = 1 + Math.min(0.35, (tgt?.soldiers ?? 0) / 25000);
        impact = (prev.estimatedDamage.expected / Math.max(1, tgt?.soldiers ?? 2000)) * 220 * multiMult * qimenMult * crowdBias;
        if (strat.kind === 'wound_damage') impact += 22;
      } else if (strat.kind === 'hold' || strat.kind === 'aoe_hold') {
        const count = Math.max(1, prev.affectedTargetIds?.length ?? 1);
        const crowdChain = strat.id === 'chain_link' && (tgt?.soldiers ?? 0) > 8000 ? 1.25 : 1.0;
        impact = count * 42 * (tgt?.commander ? 1.35 : 1.0) * crowdChain;
        if ((tgt?.holdDays ?? 0) > 0) impact *= 0.25;
      } else if (strat.kind === 'morale_debuff') {
        impact = tgt && tgt.morale > 30 ? 34 : 12;
      } else if (strat.kind === 'heal_rally') {
        const needMorale = Math.max(0, 82 - (tgt?.morale ?? 82));
        const needHp = Math.max(0, 90 - (tgt?.hp ?? 90));
        impact = needMorale * 1.4 + needHp * 0.9;
      } else if (strat.kind === 'persuade') {
        impact = 68;
      } else if (strat.kind === 'supply') {
        impact = foeRice < 900 ? 64 : 38;
      } else if (strat.kind === 'set_ambush') {
        impact = 55;
      }

      if (tgt?.commander && strat.targetSide === 'enemy') impact *= 1.18;
      if (prev.modifiers?.downwindAligned) impact *= 1.15;
      const riskPenalty = strat.highRisk && prev.p < 50 ? 0.72 : 1.0;
      const repeatDamping = Math.max(0.4, 1 - prev.priorUses * 0.18);

      const score = (impact * pFactor * riskPenalty * repeatDamping) / Math.max(2, strat.cost);
      if (score <= 0) continue;

      if (!best || score > best.score) {
        best = {
          strategyId: strat.id,
          targetId: tgt ? tgt.id : null,
          preview: prev,
          score,
        };
      }
    }
  }

  return best;
}

// ---------- Generalized Tactical (16x10) & Duel (150-Scale) AI ----------

export function chooseInitialFormation(g, tactical, side) {
  if (!tactical || (side !== 'a' && side !== 'd')) return 'wedge';
  if (side === 'd' && tactical.isCastle) return 'castle_defense';

  const terrain = tactical.terrain ?? 'plain';
  if (terrain === 'forest' || terrain === 'river') {
    return 'long_snake';
  }

  const other = side === 'a' ? 'd' : 'a';
  const foeForm = tactical.side?.[other]?.formation;
  if (side === 'd' && foeForm && foeForm !== 'castle_defense') {
    const counter = FORMATIONS.find((f) => !f.siegeOnly && f.counters === foeForm);
    if (counter) return counter.id;
  }

  const off = findOfficer(g, tactical.side[side].officerId);
  const comp = tactical.side[side].composition
    ?? computeSquadComposition(off?.level ?? 10, off ? effStat(g, off, 'lead') : 75);
  if ((comp.cav ?? 0) >= 3) return 'wedge';
  if ((comp.arc ?? 0) >= 4) return 'wild_geese';
  return 'fish_scale';
}

export function chooseTacticalAiDecisions(g, tactical, side, { rng = null } = {}) {
  if (!tactical || tactical.over || (side !== 'a' && side !== 'd')) return null;
  const activeRng = nextFieldAiRng(tactical, rng);
  const activeG = g ?? tactical._g ?? null;
  const S = tactical.side[side];
  const foeSide = side === 'a' ? 'd' : 'a';
  const F = tactical.side[foeSide];

  const myTroops = getFieldedSquadTroops(tactical, side);
  const foeTroops = getFieldedSquadTroops(tactical, foeSide);
  const live = getLiveTacticalUnits(tactical, side);
  const foeLive = getLiveTacticalUnits(tactical, foeSide);
  const mySquads = live.filter((u) => u.kind !== 'gen').length;
  const foeSquads = foeLive.filter((u) => u.kind !== 'gen').length;

  // Morale collapse or overwhelmed general retreat check.
  if (mySquads === 0 && foeSquads > 0 && tactical.round >= 3) {
    setStandingOrder(tactical, side, 'all', 'retreat');
    return { action: 'retreat', reason: 'no_squads' };
  }
  if (tactical.round >= 4 && ((S.morale < 22 && myTroops < foeTroops * 0.45) || (S.hp < 35 && myTroops < foeTroops * 0.6))) {
    setStandingOrder(tactical, side, 'all', 'retreat');
    return { action: 'retreat', reason: 'morale_or_hp_low' };
  }

  const off = findOfficer(activeG, S.officerId);
  const foeOff = findOfficer(activeG, F.officerId);
  const myWar = off ? effStat(activeG, off, 'war') : 75;
  const foeWar = foeOff ? effStat(activeG, foeOff, 'war') : 75;
  const foeMods = foeOff ? getOfficerEffects(activeG, foeOff).mods : {};

  // Standing orders: protect general early; castle defenders hold archers/infantry until close.
  if (side === 'd' && tactical.isCastle) {
    if (!S.brokeOff && S.orders.gen !== 'retreat') S.orders.gen = 'wait';
    S.orders.arc = 'wait';
    S.orders.inf = tactical.round >= 6 ? 'advance' : 'wait';
    S.orders.cav = tactical.round >= 5 ? 'advance' : 'wait';
  } else {
    if (!S.brokeOff && S.orders.gen !== 'retreat') {
      if (S.hp < 35) {
        S.orders.gen = 'retreat';
      } else if (tactical.round <= 4) {
        S.orders.gen = 'wait';
      } else if (mySquads <= 2 && myWar > foeWar + 20) {
        S.orders.gen = 'advance';
      } else if (mySquads <= 3) {
        S.orders.gen = activeRng.d100() <= 40 ? 'advance' : 'wait';
      } else {
        S.orders.gen = 'wait';
      }
    }
    S.orders.inf = 'advance';
    S.orders.arc = 'advance';
    S.orders.cav = 'advance';
  }

  // Trigger off-field Manhattan <= 2 bond support when engaging or under morale pressure.
  if (!S.bondSupportUsed && S.bondAllies?.length > 0 && (tactical.round >= 4 || S.morale < 65 || myTroops < foeTroops * 0.85)) {
    triggerBondSupport(tactical, side);
  }

  // Counter enemy formation once if currently countered and affordable.
  if (
    S.formationSwitchesUsed === 0
    && S.formationSwitchCooldown === 0
    && S.formation !== 'castle_defense'
    && S.tp >= FORMATION_SWITCH_TP_COST + 1
  ) {
    const fm = formationMatchup(F.formation, S.formation);
    if (fm.counters && (F.fx?.broken ?? 0) === 0) {
      const counterForm = FORMATIONS.find((f) => !f.siegeOnly && f.counters === F.formation);
      if (counterForm) {
        const sw = switchFormation(tactical, side, counterForm.id);
        if (sw.ok) return { action: 'switch_formation', formation: counterForm.id };
      }
    }
  }

  if (S.reorganizing > 0) return { action: 'reorganizing' };

  // Morale rally first if wavering.
  if (S.morale < 42) {
    const pMor = previewTactic(tactical, side, 'morale');
    if (pMor.ok) {
      useTactic(tactical, side, 'morale', { rng: activeRng });
      return { action: 'tactic', tacticId: 'morale' };
    }
  }

  // Break countering enemy formation if hit odds are good.
  if ((F.fx?.broken ?? 0) === 0 && formationMatchup(F.formation, S.formation).counters) {
    const pBreak = previewTactic(tactical, side, 'break_formation');
    if (pBreak.ok && pBreak.p >= 40) {
      useTactic(tactical, side, 'break_formation', { rng: activeRng });
      return { action: 'tactic', tacticId: 'break_formation' };
    }
  }

  // Pin dangerous advancing enemy general if bind has good hit chance.
  if (F.orders?.gen === 'advance' && (F.fx?.bind ?? 0) === 0) {
    const pBind = previewTactic(tactical, side, 'bind');
    if (pBind.ok && pBind.p >= 42) {
      useTactic(tactical, side, 'bind', { rng: activeRng });
      return { action: 'tactic', tacticId: 'bind' };
    }
  }

  // Fire-element blast when 2+ enemies sit in valid in-bounds front 3x3 zone (avoid wasting in heavy rain/snow).
  const myGen = getTacticalGeneral(tactical, side);
  if (myGen && tactical.weather !== 'rain' && tactical.weather !== 'snow') {
    const [fx, fy] = myGen.face ?? (side === 'a' ? [1, 0] : [-1, 0]);
    const cx = myGen.x + fx * 2;
    const cy = myGen.y + fy * 2;
    if (cx >= 0 && cx < TACTICAL_W && cy >= 0 && cy < TACTICAL_H) {
      const hits = foeLive.filter((e) => Math.abs(e.x - cx) <= 1 && Math.abs(e.y - cy) <= 1).length;
      if (hits >= 2 && previewTactic(tactical, side, 'blast').ok) {
        useTactic(tactical, side, 'blast', { rng: activeRng });
        return { action: 'tactic', tacticId: 'blast' };
      }
    }
  }

  const arcCount = live.filter((u) => u.kind === 'arc').length;
  const cavCount = live.filter((u) => u.kind === 'cav').length;
  const infCount = live.filter((u) => u.kind === 'inf').length;

  // Fire arrows favored on gale or against rattan armor once engaged (never waste in rain/snow or duplicate active buff).
  const fireInactive = (S.fx?.fire ?? 0) === 0;
  const preferFireArrows = tactical.weather !== 'rain' && tactical.weather !== 'snow'
    && tactical.round >= 2
    && fireInactive
    && (tactical.weather === 'gale' || (foeMods.fireDmgTakenPct ?? 0) > 0);
  if (preferFireArrows && arcCount >= 2 && previewTactic(tactical, side, 'fire').ok) {
    useTactic(tactical, side, 'fire', { rng: activeRng });
    return { action: 'tactic', tacticId: 'fire' };
  }

  if (cavCount >= 2 && tactical.round >= 3 && previewTactic(tactical, side, 'charge').ok) {
    useTactic(tactical, side, 'charge', { rng: activeRng });
    return { action: 'tactic', tacticId: 'charge' };
  }
  if (arcCount >= 2 && tactical.round >= 3 && previewTactic(tactical, side, 'volley').ok) {
    useTactic(tactical, side, 'volley', { rng: activeRng });
    return { action: 'tactic', tacticId: 'volley' };
  }
  if (arcCount >= 2 && fireInactive && tactical.round >= 2 && tactical.weather !== 'rain' && tactical.weather !== 'snow' && previewTactic(tactical, side, 'fire').ok) {
    useTactic(tactical, side, 'fire', { rng: activeRng });
    return { action: 'tactic', tacticId: 'fire' };
  }
  if (infCount >= 3 && tactical.round >= 3 && myTroops < foeTroops && previewTactic(tactical, side, 'hold_line').ok) {
    useTactic(tactical, side, 'hold_line', { rng: activeRng });
    return { action: 'tactic', tacticId: 'hold_line' };
  }
  if (arcCount >= 2 && side === 'd' && tactical.isCastle && tactical.round >= 2 && (S.fx?.xbow ?? 0) === 0 && previewTactic(tactical, side, 'xbow').ok) {
    useTactic(tactical, side, 'xbow', { rng: activeRng });
    return { action: 'tactic', tacticId: 'xbow' };
  }

  if (off && foeOff && !S.brokeOff && S.orders.gen !== 'retreat' && S.hp >= 45 && myWar >= foeWar + 22) {
    const pTaunt = previewTactic(tactical, side, 'taunt');
    if (pTaunt.ok && pTaunt.p >= 45 && activeRng.d100() <= 20) {
      useTactic(tactical, side, 'taunt', { rng: activeRng });
      return { action: 'tactic', tacticId: 'taunt' };
    }
  }

  return { action: 'orders_updated' };
}

export function chooseSmartDuelCommand(g, duel, side, { rng = null } = {}) {
  if (!duel || duel.over || (side !== 'a' && side !== 'd')) return null;
  const activeG = g ?? duel._g ?? null;
  const activeRng = nextFieldAiRng(duel, rng);
  const foeSide = side === 'a' ? 'd' : 'a';
  const me = duel.side[side];
  const foe = duel.side[foeSide];
  const meOff = findOfficer(activeG, me.officerId);
  const foeOff = findOfficer(activeG, foe.officerId);

  const meWar = meOff ? effStat(activeG, meOff, 'war') : 80;
  const foeWar = foeOff ? effStat(activeG, foeOff, 'war') : 80;
  const meMods = meOff ? getOfficerEffects(activeG, meOff).mods : {};
  const foeMods = foeOff ? getOfficerEffects(activeG, foeOff).mods : {};
  const matchup = getWeaponMatchup(me.weaponClass, foe.weaponClass);

  // Critical survival retreat (especially when mount guarantees safe escape).
  if (meMods.guaranteedRetreat && me.hp <= 42 && foe.hp >= 65) {
    const pRet = previewDuelCommand(duel, side, 'retreat');
    if (pRet.ok) return 'retreat';
  }
  if (me.hp <= 28 && me.hp + 22 < foe.hp && meWar < foeWar - 15) {
    const pRet = previewDuelCommand(duel, side, 'retreat');
    if (pRet.ok && pRet.p >= 45) return 'retreat';
  }

  // Scheme commands when uncursed and odds warrant.
  if (me.curse <= 0) {
    const pPersuade = previewDuelCommand(duel, side, 'persuade');
    if (pPersuade.ok && pPersuade.p >= 55 && finiteOr(foeOff?.loyalty, 80) < 80
      && !(foeOff && (isFactionRuler(activeG, foeOff) || foeOff.isRuler))
      && activeRng.d100() <= 25) {
      return 'persuade';
    }
    if (!me.tauntedUsed && foe.curse <= 0 && (meWar <= foeWar + 10 || (foeMods.duelBlockPct ?? 0) > 0)) {
      const pTaunt = previewDuelCommand(duel, side, 'taunt');
      if (pTaunt.ok && pTaunt.p >= 50 && activeRng.d100() <= 28) {
        return 'taunt';
      }
    }
  }

  const pFeint = previewDuelCommand(duel, side, 'feint');
  const pAtk = previewDuelCommand(duel, side, 'attack');
  const pDesp = previewDuelCommand(duel, side, 'desperate');

  // Cash in feint focus on a high-odds desperate finisher or boosted attack.
  if ((me.focus ?? 0) > 0) {
    if (pDesp.ok && pDesp.p >= 52 && (pDesp.damage.expected >= foe.hp || activeRng.d100() <= 40)) {
      return 'desperate';
    }
    return 'attack';
  }

  // Lethal finisher or desperate comeback blow.
  if (pDesp.ok && pDesp.damage.expected >= foe.hp && pDesp.p >= 55) {
    return 'desperate';
  }
  if (me.hp < 45 && me.hp + 22 < foe.hp && pDesp.ok && pDesp.p >= 42 && activeRng.d100() <= 60) {
    return 'desperate';
  }

  // Score attack vs feint using expected hit-weighted DPR, factoring weapon triangle & ignoreArmorPct.
  const atkScore = pAtk.ok ? (pAtk.p / 100) * pAtk.damage.expected : 0;
  const feintScore = pFeint.ok ? (pFeint.p / 100) * pFeint.damage.expected : 0;
  const safeFinish = pFeint.ok && pFeint.damage.expected >= foe.hp && pFeint.p >= 75;
  if (safeFinish) return 'feint';

  if (feintScore > atkScore * 1.04 || (matchup.hitMod < 0 && meWar < foeWar - 15 && me.hp > 25)) {
    return activeRng.d100() <= 68 ? 'feint' : 'attack';
  }
  return activeRng.d100() <= 78 ? 'attack' : 'feint';
}

export function runTacticalWithAi(g, tactical, { aiSides = ['a', 'd'], rng = null, maxSteps = 3000 } = {}) {
  if (!tactical) return { ok: false, code: 'missing_tactical' };
  const activeG = g ?? tactical._g ?? null;
  const activeRng = nextFieldAiRng(tactical, rng);

  // Set smart initial formations before round 1 moves start (respecting humanSide choice).
  if (tactical.round === 1 && tactical.stepCount === 0) {
    for (const s of aiSides) {
      if (tactical.humanSide === s) continue;
      if (s === 'd' && tactical.isCastle) continue;
      const picked = chooseInitialFormation(activeG, tactical, s);
      if (picked && picked !== tactical.side[s].formation) {
        setInitialFormation(tactical, s, picked);
      }
    }
  }

  const runEmbeddedDuel = (duel) => {
    let guard = 0;
    while (!duel.over && guard < 120) {
      guard += 1;
      const actor = nextDuelActor(duel, { rng: activeRng });
      if (!actor) break;
      const cmd = chooseSmartDuelCommand(activeG, duel, actor, { rng: activeRng });
      executeDuelCommand(duel, actor, cmd, { rng: activeRng });
    }
    resolveTacticalDuel(tactical, { rng: activeRng });
  };

  let lastRoundPrepared = 0;
  for (let i = 0; i < maxSteps && !tactical.over; i++) {
    if (tactical.duel) {
      runEmbeddedDuel(tactical.duel);
      continue;
    }
    if (tactical.round !== lastRoundPrepared) {
      lastRoundPrepared = tactical.round;
      for (const s of aiSides) {
        if (!tactical.over && !tactical.duel && tactical.humanSide !== s) {
          chooseTacticalAiDecisions(activeG, tactical, s, { rng: activeRng });
        }
      }
    }
    if (tactical.duel) {
      runEmbeddedDuel(tactical.duel);
      continue;
    }
    const ev = stepTactical(tactical, { rng: activeRng });
    if (!ev && !tactical.over && !tactical.duel) break;
  }

  return getTacticalSummary(tactical);
}

// ---------- Field Battle AI Turn & Auto Runner ----------

function findNearestTarget(unit, list) {
  if (!list || list.length === 0) return null;
  let best = list[0];
  let bestD = manhattan(unit, best);
  for (const item of list) {
    const d = manhattan(unit, item);
    if (d < bestD) {
      bestD = d;
      best = item;
    }
  }
  return { target: best, dist: bestD };
}

function tryUseCurrentVillage(g, field, unit, side) {
  const v = getVillageAt(field, unit.x, unit.y);
  if (!v) return null;
  const o = findOfficer(g, unit.officerId);
  const chest = field.chests?.[side] ?? { gold: 0, rice: 0 };

  if (v.kind === 'clinic' && chest.gold >= FIELD_CLINIC_COST && (unit.hp <= 65 || (o && o.health !== 'healthy'))) {
    const res = useFieldVillage(field, { unitId: unit.id, action: 'clinic' });
    if (res.ok) return { action: 'clinic', res };
  }

  if (v.kind === 'rice_shop') {
    const supply = evaluateSupplyNeed(field, side);
    if (supply.needsRice && chest.gold >= 80) {
      const rate = Math.max(100, finiteOr(field.riceRate, 180));
      const desiredGold = Math.ceil((supply.deficit * 100) / rate) + 20;
      const spend = Math.min(Math.floor(chest.gold * 0.65), Math.max(50, desiredGold));
      if (spend >= 20) {
        const res = useFieldVillage(field, { unitId: unit.id, action: 'buy_rice', goldAmount: spend });
        if (res.ok) return { action: 'buy_rice', res };
      }
    }
  }

  if (v.kind === 'weapon_shop' && o && chest.gold >= 200) {
    const items = listStandardShopItems(g);
    let bestItem = null;
    for (const it of items) {
      const price = finiteOr(it.price, 999999);
      if (price > chest.gold * 0.35) continue;
      if (o.artifacts?.[it.slot] != null) continue;
      const curStdId = it.slot === 'weapon' ? o.stdWeapon : o.stdArmor;
      if (curStdId != null) continue;
      if (!bestItem || price > finiteOr(bestItem.price, 0)) bestItem = it;
    }
    if (bestItem) {
      const res = useFieldVillage(field, { unitId: unit.id, action: 'buy_item', itemId: bestItem.id });
      if (res.ok) return { action: 'weapon_shop', res };
    }
  }

  return null;
}

function tryCaptureEmptyCastle(field, side, movedIds) {
  if (side !== 'att' || field.over || !field.map?.castle) return false;
  const { x: cx, y: cy } = field.map.castle;
  if (getUnitAt(field, cx, cy)) return false;

  for (const u of getAliveUnits(field, 'att')) {
    if (movedIds.has(u.id) || (u.holdDays ?? 0) > 0 || (u.qimenDays ?? 0) > 0) continue;
    const { dist } = getReachableCells(field, u);
    if (dist.has(`${cx},${cy}`)) {
      const mv = moveUnit(field, { unitId: u.id, toX: cx, toY: cy });
      if (mv.ok) movedIds.add(u.id);
      if (mv.ok && mv.toX === cx && mv.toY === cy && Boolean(field.over)) {
        return true;
      }
      if (field.over) return true;
    }
  }
  return false;
}

function ensureDefenderHoldsCastle(field, movedIds) {
  if (field.over || !field.map?.castle) return false;
  const { x: cx, y: cy } = field.map.castle;
  const occ = getUnitAt(field, cx, cy);
  if (occ && occ.side === 'def') return true;
  if (occ) return false;

  const defs = getAliveUnits(field, 'def')
    .filter((u) => !movedIds.has(u.id) && (u.holdDays ?? 0) === 0 && (u.qimenDays ?? 0) === 0)
    .sort((a, b) => manhattan(a, field.map.castle) - manhattan(b, field.map.castle));

  for (const u of defs) {
    const { dist } = getReachableCells(field, u);
    if (dist.has(`${cx},${cy}`)) {
      const mv = moveUnit(field, { unitId: u.id, toX: cx, toY: cy });
      if (mv.ok) {
        movedIds.add(u.id);
        return true;
      }
    }
  }
  return false;
}

function resolveAdjacentSkirmish(g, field, attackerUnit, defenderUnit, { resolveSkirmish = null, rng = null } = {}) {
  if (typeof resolveSkirmish === 'function') {
    return resolveSkirmish(g, field, attackerUnit, defenderUnit);
  }
  const targetTerrId = field.map.grid[defenderUnit.y][defenderUnit.x];
  const terrainName = TERRAIN_NAMES[targetTerrId] ?? 'plain';
  // Only a defending unit standing on a castle tile receives castle_defense walls & siege lock.
  const isCastle = defenderUnit.side === 'def' && targetTerrId === TERRAIN.castle;

  const tac = createTacticalBattle(g, {
    attackerId: attackerUnit.officerId,
    defenderId: defenderUnit.officerId,
    terrain: terrainName,
    isCastle,
    isPass: Boolean(field.isPass),
    cityDefense: field.cityDefense ?? 0,
    weather: field.weather ?? 'clear',
    windDir: field.windDir ?? 'E',
    field,
    rng,
  });
  const sum = runTacticalWithAi(g, tac, { aiSides: ['a', 'd'], rng });
  const settled = settleTacticalBattle(g, tac, { field, spendAttackMobility: true, rng });
  return { ok: settled.ok, summary: sum, settled, attackerId: attackerUnit.id, defenderId: defenderUnit.id };
}

function pickBestAdjacentEnemy(g, field, unit) {
  if ((unit.holdDays ?? 0) > 0 || (unit.qimenDays ?? 0) > 0) return null;
  const other = unit.side === 'att' ? 'def' : 'att';
  const foes = getAliveUnits(field, other).filter((e) => manhattan(unit, e) === 1);
  if (foes.length === 0) return null;

  const myOff = findOfficer(g, unit.officerId);
  const myPow = (myOff ? effStat(g, myOff, 'lead') : 70) * Math.max(200, unit.soldiers);

  foes.sort((a, b) => {
    const castle = field.map?.castle;
    const aCastle = unit.side === 'att' && castle && a.x === castle.x && a.y === castle.y ? 1 : 0;
    const bCastle = unit.side === 'att' && castle && b.x === castle.x && b.y === castle.y ? 1 : 0;
    // Engage exposed outer defenders before storming a fortified castle tile.
    if (aCastle !== bCastle) return aCastle - bCastle;
    return (a.soldiers + a.hp * 20) - (b.soldiers + b.hp * 20);
  });

  const target = foes[0];
  const onCastle = unit.side === 'def' && field.map?.castle
    && unit.x === field.map.castle.x && unit.y === field.map.castle.y;
  if (onCastle) {
    if (target.soldiers <= unit.soldiers * 0.35 && target.soldiers <= 1500) return target;
    return null;
  }
  const targetOnCastle = unit.side === 'att' && field.map?.castle
    && target.x === field.map.castle.x && target.y === field.map.castle.y;
  if (targetOnCastle && unit.soldiers < target.soldiers * 0.60 && target.soldiers > 1200 && finiteOr(field.day, 1) < 12) {
    return null;
  }
  return target;
}

function chooseBestMoveDestination(g, field, unit, role, { reserveAttackCost = true } = {}) {
  const { dist } = getReachableCells(field, unit);
  if (dist.size <= 1) return null;

  const side = unit.side;
  const other = side === 'att' ? 'def' : 'att';
  const foes = getAliveUnits(field, other);
  const castle = field.map?.castle;
  const pool = field.pool?.[side] ?? 0;

  // Never walk a defender off an occupied castle tile while attackers exist unless retreating already.
  if (side === 'def' && castle && unit.x === castle.x && unit.y === castle.y && foes.length > 0) {
    return null;
  }

  const withdrawInfo = shouldUnitWithdrawOrHeal(g, field, unit);
  const villages = field.map?.villages ?? [];

  // 1. Seek clinic if wounded/ill, or rice_shop if designated support for rice deficit.
  if (withdrawInfo.needsClinic) {
    const clinics = villages.filter((v) => v.kind === 'clinic');
    if (clinics.length > 0) {
      const curClinicDist = findNearestTarget(unit, clinics)?.dist ?? Infinity;
      let bestTile = null;
      let bestD = Infinity;
      for (const k of dist.keys()) {
        if (k === `${unit.x},${unit.y}`) continue;
        const [tx, ty] = k.split(',').map(Number);
        const near = findNearestTarget({ x: tx, y: ty }, clinics);
        if (near && near.dist < bestD) {
          bestD = near.dist;
          bestTile = { x: tx, y: ty };
        }
      }
      if (bestTile && bestD < curClinicDist) return bestTile;
    }
  }

  if (role === 'support') {
    const supply = evaluateSupplyNeed(field, side);
    if (supply.needsRice && (field.chests?.[side]?.gold ?? 0) >= 80) {
      const shops = villages.filter((v) => v.kind === 'rice_shop');
      if (shops.length > 0) {
        let bestTile = null;
        let bestD = findNearestTarget(unit, shops)?.dist ?? Infinity;
        for (const k of dist.keys()) {
          if (k === `${unit.x},${unit.y}`) continue;
          const [tx, ty] = k.split(',').map(Number);
          const near = findNearestTarget({ x: tx, y: ty }, shops);
          if (near && near.dist < bestD) {
            bestD = near.dist;
            bestTile = { x: tx, y: ty };
          }
        }
        if (bestTile) return bestTile;
      }
    }
  }

  // 2. Injured non-commander unit pulls back away from enemies.
  if (withdrawInfo.withdraw && foes.length > 0) {
    const curNear = findNearestTarget(unit, foes)?.dist ?? 0;
    let bestTile = null;
    let bestScore = -Infinity;
    for (const k of dist.keys()) {
      if (k === `${unit.x},${unit.y}`) continue;
      const [tx, ty] = k.split(',').map(Number);
      if (side === 'def' && castle && tx === castle.x && ty === castle.y) continue;
      const near = findNearestTarget({ x: tx, y: ty }, foes)?.dist ?? 0;
      const castlePull = side === 'def' && castle ? -manhattan({ x: tx, y: ty }, castle) * 0.4 : 0;
      const score = (near - curNear) * 4 + castlePull;
      if (near > curNear && score > bestScore) {
        bestScore = score;
        bestTile = { x: tx, y: ty };
      }
    }
    return bestTile;
  }

  // 3. Defender perimeter discipline: hold castle & pass chokepoints.
  if (side === 'def' && castle && role === 'garrison') {
    const dc = manhattan(unit, castle);
    if (dc <= 2) return null;
  }

  // 4. Advance toward best tactical objective or attack-ready adjacent cell.
  let bestTile = null;
  let bestScore = -Infinity;
  const minRemain = reserveAttackCost ? ATTACK_MOBILITY_COST : 0;

  for (const [k, cost] of dist.entries()) {
    if (k === `${unit.x},${unit.y}` || cost === 0) continue;
    const [tx, ty] = k.split(',').map(Number);

    // Prevent defender commander or pass defenders from abandoning the castle perimeter needlessly.
    if (side === 'def' && castle && (field.isPass || unit.commander)) {
      if (manhattan({ x: tx, y: ty }, castle) > 4 && manhattan(unit, castle) <= 4) continue;
    }

    const pos = { x: tx, y: ty };
    const nearestFoe = findNearestTarget(pos, foes);
    const foeDist = nearestFoe ? nearestFoe.dist : 99;
    const canAttackAfter = foeDist === 1 && (pool - cost) >= minRemain;

    let goalDist = foeDist;
    if (side === 'att' && castle) {
      goalDist = role === 'vanguard' ? Math.min(foeDist, manhattan(pos, castle)) : manhattan(pos, castle) * 0.65 + foeDist * 0.35;
    } else if (side === 'def' && castle) {
      goalDist = foeDist * 0.65 + manhattan(pos, castle) * 0.35;
    }

    const terr = field.map.grid[ty][tx];
    const terrBonus = (terr === TERRAIN.mountain || terr === TERRAIN.forest) ? 1.2
      : (terr === TERRAIN.river && unit.army !== 'water') ? -2.0 : 0;

    let score = -goalDist * 10 + terrBonus - cost * 0.1;
    if (canAttackAfter) score += 28;
    if (side === 'att' && castle && tx === castle.x && ty === castle.y) score += 200;

    // Must actually improve position vs standing still unless gaining adjacent strike or terrain defense.
    const curGoalDist = side === 'att' && castle
      ? (role === 'vanguard' ? Math.min(findNearestTarget(unit, foes)?.dist ?? 99, manhattan(unit, castle)) : manhattan(unit, castle) * 0.65 + (findNearestTarget(unit, foes)?.dist ?? 99) * 0.35)
      : side === 'def' && castle
        ? ((findNearestTarget(unit, foes)?.dist ?? 99) * 0.65 + manhattan(unit, castle) * 0.35)
        : (findNearestTarget(unit, foes)?.dist ?? 99);

    if (!canAttackAfter && goalDist >= curGoalDist - 0.1) continue;

    if (score > bestScore) {
      bestScore = score;
      bestTile = { x: tx, y: ty };
    }
  }

  return bestTile;
}

export function stepFieldAiTurn(g, field, {
  side = field?.turn,
  resolveSkirmish = null,
  maxActionsPerTurn = 40,
  rng = null,
} = {}) {
  if (!field) return { ok: false, code: 'missing_field' };
  if (field.over) return { ok: false, code: 'battle_over', over: field.over };
  if (side !== 'att' && side !== 'def') return { ok: false, code: 'invalid_side' };
  if (field.turn !== side) return { ok: false, code: 'wrong_turn', turn: field.turn };

  ensureUnitInitSoldiers(field);
  const activeRng = nextFieldAiRng(field, rng);
  const log = [];

  // 1. Evaluate side-level proportional retreat before expending mobility.
  const retCheck = shouldSideRetreat(g, field, side);
  if (retCheck.retreat) {
    const ret = retreatFromField(field, side);
    return {
      ok: true,
      side,
      retreated: true,
      reason: retCheck.reason,
      actions: [{ type: 'retreat', reason: retCheck.reason, ...ret }],
      over: field.over,
    };
  }

  const movedIds = new Set();
  const skirmishedIds = new Set();

  // 2. Immediate castle objective check (capture empty castle on att; occupy empty castle on def).
  if (tryCaptureEmptyCastle(field, side, movedIds) && field.over) {
    log.push({ type: 'castle_captured' });
    return { ok: true, side, retreated: false, actions: log, over: field.over };
  }
  if (side === 'def' && ensureDefenderHoldsCastle(field, movedIds)) {
    log.push({ type: 'castle_garrisoned' });
  }

  // 3. Process live units in role order.
  const roleInfo = assignFieldRoles(g, field, side);
  const roleOrder = { support: 0, strategist: 1, vanguard: 2, garrison: 3, commander: 4 };
  const units = getAliveUnits(field, side).sort((a, b) => {
    const ra = roleOrder[roleInfo.rolesByUnitId[a.id] ?? 'vanguard'] ?? 9;
    const rb = roleOrder[roleInfo.rolesByUnitId[b.id] ?? 'vanguard'] ?? 9;
    return ra - rb || a.id - b.id;
  });

  let actions = 0;
  for (const unit of units) {
    if (field.over || actions >= maxActionsPerTurn) break;
    if (unit.gone) continue;

    const role = roleInfo.rolesByUnitId[unit.id] ?? 'vanguard';
    const o = findOfficer(g, unit.officerId);
    const effInt = o ? effStat(g, o, 'int') : 70;

    // 3a. Village interaction if currently standing on one.
    const vUse = tryUseCurrentVillage(g, field, unit, side);
    if (vUse) {
      actions += 1;
      log.push({ type: 'village', unitId: unit.id, ...vUse });
    }

    // 3b. Strategists / high-INT casters cast preview-verified strategy first.
    if (!field.over && (role === 'strategist' || effInt >= 85)) {
      const stratPick = chooseFieldStrategy(g, field, unit);
      if (stratPick) {
        const res = castStrategy(field, {
          casterId: unit.id,
          strategyId: stratPick.strategyId,
          targetId: stratPick.targetId,
          rng: activeRng,
        });
        if (res.ok) {
          actions += 1;
          log.push({ type: 'strategy', casterId: unit.id, strategyId: stratPick.strategyId, targetId: stratPick.targetId, hit: res.hit });
        }
        if (tryCaptureEmptyCastle(field, side, movedIds) && field.over) {
          log.push({ type: 'castle_captured' });
          break;
        }
      }
    }

    if (field.over || unit.gone || actions >= maxActionsPerTurn) continue;

    // 3c. Adjacent skirmish if already in contact & holding mobility.
    const withdrawCheck = shouldUnitWithdrawOrHeal(g, field, unit);
    if (!withdrawCheck.withdraw && !skirmishedIds.has(unit.id) && (field.pool?.[side] ?? 0) >= ATTACK_MOBILITY_COST) {
      const foe = pickBestAdjacentEnemy(g, field, unit);
      if (foe) {
        const skRes = resolveAdjacentSkirmish(g, field, unit, foe, { resolveSkirmish, rng: activeRng });
        skirmishedIds.add(unit.id);
        actions += 1;
        log.push({ type: 'skirmish', attackerId: unit.id, defenderId: foe.id, winner: skRes.summary?.winner });
        if (tryCaptureEmptyCastle(field, side, movedIds) && field.over) {
          log.push({ type: 'castle_captured' });
          break;
        }
        if (side === 'def') ensureDefenderHoldsCastle(field, movedIds);
        continue;
      }
    }

    if (field.over || unit.gone || actions >= maxActionsPerTurn) continue;

    // 3d. Move toward objective if not held and not already moved.
    if (!movedIds.has(unit.id) && (unit.holdDays ?? 0) === 0 && (unit.qimenDays ?? 0) === 0) {
      const dest = chooseBestMoveDestination(g, field, unit, role, {
        reserveAttackCost: !withdrawCheck.withdraw,
      });
      if (dest) {
        const mv = moveUnit(field, { unitId: unit.id, toX: dest.x, toY: dest.y });
        if (mv.ok && mv.moved) {
          movedIds.add(unit.id);
          actions += 1;
          log.push({ type: 'move', unitId: unit.id, toX: mv.toX, toY: mv.toY, cost: mv.cost });
          if (field.over || unit.gone) continue;

          // Post-move village check
          const postV = tryUseCurrentVillage(g, field, unit, side);
          if (postV) {
            actions += 1;
            log.push({ type: 'village', unitId: unit.id, ...postV });
          }

          // Post-move adjacent skirmish if mobility permits
          if (!withdrawCheck.withdraw && !skirmishedIds.has(unit.id) && (field.pool?.[side] ?? 0) >= ATTACK_MOBILITY_COST) {
            const postFoe = pickBestAdjacentEnemy(g, field, unit);
            if (postFoe) {
              const skRes = resolveAdjacentSkirmish(g, field, unit, postFoe, { resolveSkirmish, rng: activeRng });
              skirmishedIds.add(unit.id);
              actions += 1;
              log.push({ type: 'skirmish', attackerId: unit.id, defenderId: postFoe.id, winner: skRes.summary?.winner });
              if (tryCaptureEmptyCastle(field, side, movedIds) && field.over) {
                log.push({ type: 'castle_captured' });
                break;
              }
              if (side === 'def') ensureDefenderHoldsCastle(field, movedIds);
              continue;
            }
          }
        }
      }
    }

    // 3e. Opportunistic strategy cast for non-strategist officers with unused mobility.
    if (!field.over && !unit.gone && role !== 'strategist' && actions < maxActionsPerTurn) {
      const stratPick = chooseFieldStrategy(g, field, unit);
      if (stratPick && stratPick.preview.p >= 45) {
        const res = castStrategy(field, {
          casterId: unit.id,
          strategyId: stratPick.strategyId,
          targetId: stratPick.targetId,
          rng: activeRng,
        });
        if (res.ok) {
          actions += 1;
          log.push({ type: 'strategy', casterId: unit.id, strategyId: stratPick.strategyId, targetId: stratPick.targetId, hit: res.hit });
        }
      }
    }
  }

  let turnEnd = null;
  if (!field.over && field.turn === side) {
    turnEnd = endFieldTurn(field, { rng: activeRng });
  }

  return {
    ok: true,
    side,
    retreated: false,
    actions: log,
    turnEnd,
    over: field.over,
  };
}

export function runFieldBattleAuto(g, field, {
  maxDays = MAX_BATTLE_DAYS + 2,
  resolveSkirmish = null,
  settle = false,
  captureDecisions = null,
  rng = null,
} = {}) {
  if (!field) return { ok: false, code: 'missing_field' };
  const activeRng = nextFieldAiRng(field, rng);
  const maxTurns = Math.max(4, Math.round(finiteOr(maxDays, MAX_BATTLE_DAYS + 2)) * 2 + 4);

  let turns = 0;
  while (!field.over && turns < maxTurns) {
    turns += 1;
    const step = stepFieldAiTurn(g, field, {
      side: field.turn,
      resolveSkirmish,
      rng: activeRng,
    });
    if (!step.ok) break;
  }

  let settlement = null;
  if (settle && field.over && !field.settled) {
    settlement = settleFieldBattle(g, field, { captureDecisions, rng: activeRng });
  }

  return {
    ok: true,
    field,
    over: field.over,
    days: field.day,
    turns,
    settlement,
  };
}

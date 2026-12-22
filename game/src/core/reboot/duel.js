// 150-scale single-combat duel engine for the reboot ruleset.
// Features 6 core commands (feint/attack/desperate/persuade/taunt/retreat + surrender),
// 3-class weapon triangle (sword > blade > spear > sword), mounts/armor/artifacts,
// 5-state health modifiers, symmetric ruleset checks, zero >=128 overflow bug,
// noWarDeath protection, and artifact looting + invariant-safe post-duel settlement.
// Pure core module: imports only from src/core/reboot/; zero DOM, zero three, zero Node APIs, zero CJK.

import {
  NONE,
  clamp,
  createRng,
  previewCheck,
  resolveCheck,
  rollSpread,
  critChance,
} from './ruleset.js';
import {
  MAX_HP,
  effStat,
  awardBattleAction,
  applyBattleWound,
  canBeCaptured,
  computeLoyaltyCap,
} from './officer.js';
import {
  getOfficerEquippedItems,
  getOfficerEffects,
  lootBattleArtifacts,
  validateArtifactInvariants,
} from './items.js';
import {
  isFactionRuler,
  releaseOffice,
} from './office.js';

export const DUEL_COMMANDS = Object.freeze([
  'feint',
  'attack',
  'desperate',
  'persuade',
  'taunt',
  'retreat',
  'surrender',
]);

export const DUEL_CORE_COMMANDS = Object.freeze([
  'feint',
  'attack',
  'desperate',
  'persuade',
  'taunt',
  'retreat',
]);

export const WEAPON_CLASSES = Object.freeze(['sword', 'blade', 'spear']);

export const MAX_DUEL_ACTIONS = 100;

export const WEAPON_MATCHUP = Object.freeze({
  sword: Object.freeze({
    sword: Object.freeze({ relation: 'neutral', hitMod: 0, dmgMult: 1.0 }),
    blade: Object.freeze({ relation: 'advantage', hitMod: 3, dmgMult: 1.05 }),
    spear: Object.freeze({ relation: 'disadvantage', hitMod: -3, dmgMult: 0.95 }),
  }),
  blade: Object.freeze({
    sword: Object.freeze({ relation: 'disadvantage', hitMod: -3, dmgMult: 0.95 }),
    blade: Object.freeze({ relation: 'neutral', hitMod: 0, dmgMult: 1.0 }),
    spear: Object.freeze({ relation: 'advantage', hitMod: 3, dmgMult: 1.05 }),
  }),
  spear: Object.freeze({
    sword: Object.freeze({ relation: 'advantage', hitMod: 3, dmgMult: 1.05 }),
    blade: Object.freeze({ relation: 'disadvantage', hitMod: -3, dmgMult: 0.95 }),
    spear: Object.freeze({ relation: 'neutral', hitMod: 0, dmgMult: 1.0 }),
  }),
});

const DUEL_HEALTH_STATUS = Object.freeze({
  healthy: Object.freeze({ hitMod: 0, dmgMult: 1.0, defScale: 1.0, initMod: 0 }),
  light_wound: Object.freeze({ hitMod: 0, dmgMult: 0.90, defScale: 1.0, initMod: -3 }),
  minor_ill: Object.freeze({ hitMod: -10, dmgMult: 0.90, defScale: 1.0, initMod: -3 }),
  heavy_wound: Object.freeze({ hitMod: -15, dmgMult: 0.70, defScale: 1.40, initMod: -6 }),
  severe_ill: Object.freeze({ hitMod: -20, dmgMult: 0.60, defScale: 1.40, initMod: -8 }),
});

const COMBAT_CMD_CONFIG = Object.freeze({
  feint: Object.freeze({ base: 30, scale: 22, dmgMult: 0.55 }),
  attack: Object.freeze({ base: 14, scale: 18, dmgMult: 1.0 }),
  desperate: Object.freeze({ base: -8, scale: 14, dmgMult: 2.1 }),
});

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

function attachGame(duel, g) {
  Object.defineProperty(duel, '_g', {
    value: g,
    writable: true,
    enumerable: false,
    configurable: true,
  });
  return duel;
}

function wrapRng(rngOverride) {
  if (!rngOverride) return null;
  if (typeof rngOverride.d100 === 'function' && typeof rngOverride.int === 'function' && typeof rngOverride.next === 'function') {
    return rngOverride;
  }
  if (typeof rngOverride === 'function' || typeof rngOverride.next === 'function') {
    const next = () => {
      const v = typeof rngOverride === 'function' ? rngOverride() : rngOverride.next();
      return clamp(finiteOr(v, 0.5), 0, 0.999999999);
    };
    return {
      next,
      int: (n) => Math.floor(next() * Math.max(1, Math.floor(finiteOr(n, 1)))),
      d100: () => 1 + Math.floor(next() * 100),
      state: () => 0,
    };
  }
  return null;
}

function withDuelRng(duel, rngOverride, fn) {
  const custom = wrapRng(rngOverride);
  if (custom) return fn(custom);
  const internal = createRng(duel.rngState >>> 0);
  const res = fn(internal);
  duel.rngState = internal.state();
  return res;
}

function pushEvent(duel, event) {
  const entry = { round: duel.round, action: duel.actionCount, ...event };
  duel.events.push(entry);
  return entry;
}

function scrubOfficerFromInspectors(g, officerId) {
  if (officerId == null || !g?.provinceInspectors || typeof g.provinceInspectors !== 'object') return;
  for (const facMap of Object.values(g.provinceInspectors)) {
    if (!facMap || typeof facMap !== 'object') continue;
    for (const [provId, inspId] of Object.entries(facMap)) {
      if (inspId === officerId) delete facMap[provId];
    }
  }
}

export function getOfficerWeaponClass(g, officerOrId) {
  const officer = findOfficer(g, officerOrId);
  if (!officer) return 'sword';
  const equipped = getOfficerEquippedItems(g, officer);
  const subcat = equipped?.weapon?.subcat;
  return WEAPON_CLASSES.includes(subcat) ? subcat : 'sword';
}

export function getWeaponMatchup(atkClass, defClass) {
  const a = WEAPON_CLASSES.includes(atkClass) ? atkClass : 'sword';
  const d = WEAPON_CLASSES.includes(defClass) ? defClass : 'sword';
  return WEAPON_MATCHUP[a][d];
}

function computeDuelInitBase(g, officer, startHp) {
  const war = effStat(g, officer, 'war');
  const lead = effStat(g, officer, 'lead');
  const mods = getOfficerEffects(g, officer).mods;
  const status = DUEL_HEALTH_STATUS[officer?.health ?? 'healthy'] ?? DUEL_HEALTH_STATUS.healthy;
  return Math.round(war * 0.45 + lead * 0.15 + startHp * 0.08 + (mods.duelInitiative ?? 0) + status.initMod);
}

function sideSnapshotForOfficer(g, officer, sideKey, hpOverride) {
  const startHp = Math.round(clamp(finiteOr(hpOverride ?? officer.hp, MAX_HP), 1, MAX_HP));
  return {
    key: sideKey,
    officerId: officer.id,
    officerKey: officer.key ?? String(officer.id),
    startHp,
    hp: startHp,
    weaponClass: getOfficerWeaponClass(g, officer),
    initBase: computeDuelInitBase(g, officer, startHp),
    curse: 0,
    focus: 0,
    tauntedUsed: false,
    priorUses: {},
    heavyHitTaken: false,
    fate: null,
  };
}

export function createDuel(g, {
  attackerId,
  defenderId,
  hpA = null,
  hpD = null,
  humanSide = null,
  field = null,
  seed = null,
  rng = null,
  noWarDeath = null,
} = {}) {
  const offA = findOfficer(g, attackerId);
  const offD = findOfficer(g, defenderId);
  if (!offA) throw new Error(`createDuel: missing attacker ${attackerId}`);
  if (!offD) throw new Error(`createDuel: missing defender ${defenderId}`);
  if (offA.id === offD.id) throw new Error('createDuel: attacker and defender must differ');

  const rawHpA = finiteOr(hpA ?? offA.hp, MAX_HP);
  const rawHpD = finiteOr(hpD ?? offD.hp, MAX_HP);
  if (rawHpA <= 0 || rawHpD <= 0) {
    throw new RangeError('createDuel: both duelists must have hp > 0');
  }

  const initSeed = seed != null
    ? (Math.floor(finiteOr(seed, 1)) >>> 0) || 1
    : (((finiteOr(g?.rngState, finiteOr(g?.seed, 189)) ^ (offA.id * 2654435761) ^ (offD.id * 2246822519)) >>> 0) || 189);
  const activeRng = wrapRng(rng) ?? createRng(initSeed);

  const duel = {
    version: 1,
    humanSide: humanSide === 'a' || humanSide === 'd' ? humanSide : null,
    noWarDeath: noWarDeath != null
      ? Boolean(noWarDeath)
      : Boolean(g?.options?.noWarDeath ?? g?.options?.noBattleDeath),
    fallbackCityId: field?.cityId ?? null,
    round: 1,
    actionCount: 0,
    order: [],
    init: { a: 0, d: 0 },
    preparedActionIndex: -1,
    lastCommand: null,
    side: {
      a: sideSnapshotForOfficer(g, offA, 'a', rawHpA),
      d: sideSnapshotForOfficer(g, offD, 'd', rawHpD),
    },
    over: null,
    settled: false,
    rngState: typeof activeRng.state === 'function' ? activeRng.state() : initSeed,
    events: [],
  };

  attachGame(duel, g);
  pushEvent(duel, {
    type: 'duel_started',
    attackerId: offA.id,
    defenderId: offD.id,
    hpA: duel.side.a.hp,
    hpD: duel.side.d.hp,
    weaponClassA: duel.side.a.weaponClass,
    weaponClassD: duel.side.d.weaponClass,
  });

  return duel;
}

export function snapshotDuel(duel) {
  if (!duel || typeof duel !== 'object') throw new TypeError('snapshotDuel requires a duel state');
  return JSON.parse(JSON.stringify({
    version: duel.version ?? 1,
    humanSide: duel.humanSide ?? null,
    noWarDeath: Boolean(duel.noWarDeath),
    fallbackCityId: duel.fallbackCityId ?? null,
    round: duel.round ?? 1,
    actionCount: duel.actionCount ?? 0,
    order: duel.order ?? [],
    init: duel.init ?? { a: 0, d: 0 },
    preparedActionIndex: duel.preparedActionIndex ?? -1,
    lastCommand: duel.lastCommand ?? null,
    side: duel.side,
    over: duel.over,
    settled: Boolean(duel.settled),
    rngState: duel.rngState >>> 0,
    events: duel.events ?? [],
  }));
}

export function restoreDuel(snap, g) {
  if (!snap || typeof snap !== 'object') throw new TypeError('restoreDuel requires a snapshot object');
  const cloned = JSON.parse(JSON.stringify(snap));
  cloned.settled = Boolean(cloned.settled);
  return attachGame(cloned, g);
}

export function canUseDuelCommand(duel, side, command) {
  if (!duel || duel.over) return { ok: false, code: 'duel_over' };
  if (side !== 'a' && side !== 'd') return { ok: false, code: 'invalid_side' };
  if (!DUEL_COMMANDS.includes(command)) return { ok: false, code: 'unknown_command' };

  const me = duel.side[side];
  const g = duel._g ?? null;
  const meOfficer = findOfficer(g, me.officerId);

  if (command === 'taunt') {
    if (me.curse > 0) return { ok: false, code: 'cursed_cannot_scheme' };
    if (me.tauntedUsed) return { ok: false, code: 'taunt_already_used' };
    return { ok: true, code: null };
  }
  if (command === 'persuade') {
    if (me.curse > 0) return { ok: false, code: 'cursed_cannot_scheme' };
    return { ok: true, code: null };
  }
  if (command === 'surrender') {
    if (!meOfficer) return { ok: false, code: 'missing_officer' };
    if (isFactionRuler(g, meOfficer) || meOfficer.isRuler) return { ok: false, code: 'ruler_cannot_surrender' };
    if (finiteOr(meOfficer.loyalty, 0) >= 100) return { ok: false, code: 'loyal_cannot_surrender' };
    return { ok: true, code: null };
  }
  return { ok: true, code: null };
}

export function previewDuelCommand(duel, side, command) {
  const allowed = canUseDuelCommand(duel, side, command);
  if (!allowed.ok) return { ok: false, code: allowed.code, side, command };

  const g = duel._g ?? null;
  const foeSide = side === 'a' ? 'd' : 'a';
  const me = duel.side[side];
  const foe = duel.side[foeSide];
  const meOff = findOfficer(g, me.officerId);
  const foeOff = findOfficer(g, foe.officerId);
  if (!meOff || !foeOff) return { ok: false, code: 'missing_officer', side, command };

  const atkWar = effStat(g, meOff, 'war');
  const atkLead = effStat(g, meOff, 'lead');
  const atkInt = effStat(g, meOff, 'int');
  const atkCha = effStat(g, meOff, 'cha');
  const atkLuck = effStat(g, meOff, 'luck');

  const defWar = effStat(g, foeOff, 'war');
  const defLead = effStat(g, foeOff, 'lead');
  const defInt = effStat(g, foeOff, 'int');
  const defCha = effStat(g, foeOff, 'cha');
  const defLuck = effStat(g, foeOff, 'luck');

  const atkMods = getOfficerEffects(g, meOff).mods;
  const defMods = getOfficerEffects(g, foeOff).mods;
  const atkStatus = DUEL_HEALTH_STATUS[meOff.health ?? 'healthy'] ?? DUEL_HEALTH_STATUS.healthy;
  const defStatus = DUEL_HEALTH_STATUS[foeOff.health ?? 'healthy'] ?? DUEL_HEALTH_STATUS.healthy;

  if (command === 'surrender') {
    return {
      ok: true,
      code: null,
      side,
      command,
      p: 100,
      guaranteed: true,
      damage: null,
      checkParams: null,
    };
  }

  if (command === 'retreat') {
    if (atkMods.guaranteedRetreat) {
      return {
        ok: true,
        code: null,
        side,
        command,
        p: 100,
        rawP: 100,
        guaranteed: true,
        chaseDamage: { min: 0, expected: 0, max: 0 },
        checkParams: null,
      };
    }
    const checkParams = {
      atkMain: atkWar,
      atkSub: atkLead,
      defMain: defWar,
      defSub: defLead,
      base: 10 + (atkMods.retreatBonusPct ?? 0),
      mod: atkStatus.initMod,
      scale: 3,
      atkLuck,
      defLuck,
    };
    const chk = previewCheck(checkParams);
    return {
      ok: true,
      code: null,
      side,
      command,
      ...chk,
      guaranteed: false,
      chaseDamage: { min: 6, expected: 11, max: 16 },
      checkParams,
    };
  }

  if (command === 'taunt') {
    const priorUses = me.priorUses?.taunt ?? 0;
    const checkParams = {
      atkMain: atkInt,
      atkSub: atkCha,
      defMain: defInt,
      defSub: defLead,
      base: -5,
      mod: atkStatus.hitMod,
      priorUses,
      scale: 2,
      atkLuck,
      defLuck,
    };
    const chk = previewCheck(checkParams);
    return {
      ok: true,
      code: null,
      side,
      command,
      priorUses,
      ...chk,
      curseRounds: 3,
      checkParams,
    };
  }

  if (command === 'persuade') {
    const priorUses = me.priorUses?.persuade ?? 0;
    const foeLoyalty = finiteOr(foeOff.loyalty, 75);
    const loyaltyMod = Math.round((65 - foeLoyalty) * 0.9);
    const hpMod = Math.round((MAX_HP - foe.hp) * 0.25);
    const checkParams = {
      atkMain: atkCha,
      atkSub: atkInt,
      defMain: defInt,
      defSub: defCha,
      base: -15,
      mod: loyaltyMod + hpMod + atkStatus.hitMod,
      priorUses,
      scale: 2,
      atkLuck,
      defLuck,
    };
    const chk = previewCheck(checkParams);
    const targetIsRuler = isFactionRuler(g, foeOff) || Boolean(foeOff.isRuler);
    return {
      ok: true,
      code: null,
      side,
      command,
      priorUses,
      ...chk,
      canDefect: !targetIsRuler && foeLoyalty < 100 && foeLoyalty <= 75,
      checkParams,
    };
  }

  // Combat commands: feint, attack, desperate
  const cfg = COMBAT_CMD_CONFIG[command];
  const matchup = getWeaponMatchup(me.weaponClass, foe.weaponClass);
  const curseHitMod = me.curse > 0 ? -15 : 0;
  const focusHitMod = (command === 'attack' || command === 'desperate') && (me.focus ?? 0) > 0 ? 10 : 0;
  const checkParams = {
    atkMain: atkWar,
    atkSub: atkLead,
    defMain: defWar,
    defSub: defLead,
    base: cfg.base + matchup.hitMod + atkStatus.hitMod + curseHitMod + focusHitMod,
    mod: 0,
    scale: cfg.scale,
    atkLuck,
    defLuck,
  };
  const chk = previewCheck(checkParams);

  const itemCritBonus = Math.min(3, Math.max(0, Math.round((atkMods.duelCritPct ?? 0) + (atkMods.critBonusPct ?? 0))));
  const effectiveCritRate = Math.min(8, chk.critRate + itemCritBonus);

  const warDiff = atkWar - defWar;
  const excessDiff = Math.sign(warDiff) * Math.min(35, Math.max(0, Math.abs(warDiff) - 60));
  const baseDmg = Math.max(5, 14.95 + atkWar * 0.015 + warDiff * 0.0095 + excessDiff * 0.018);
  const offenseMult = cfg.dmgMult
    * matchup.dmgMult
    * atkStatus.dmgMult
    * (1 + (atkMods.duelAtkPct ?? 0) / 100)
    * (me.curse > 0 ? 1.20 : 1.0);

  const rawArmorPct = Math.min(45, (defMods.dmgReducePct ?? 0) + (defMods.physDmgReducePct ?? 0));
  const armorPierce = clamp(atkMods.ignoreArmorPct ?? 0, 0, 80) / 100;
  const effArmorPct = rawArmorPct * (1 - armorPierce);
  const blockPct = Math.min(30, defMods.duelBlockPct ?? 0);
  const defenseMult = (1 - effArmorPct / 100) * (1 - blockPct / 100) * defStatus.defScale;

  const expected = Math.max(1, Math.round(baseDmg * offenseMult * defenseMult));
  const minDmg = Math.max(1, Math.round(expected * 0.72));
  const maxDmg = Math.max(minDmg, Math.round(expected * 1.28));

  return {
    ok: true,
    code: null,
    side,
    command,
    ...chk,
    critRate: effectiveCritRate,
    weaponMatchup: matchup,
    cursed: me.curse > 0,
    focused: focusHitMod > 0,
    focusBonus: focusHitMod,
    grantsFocus: command === 'feint',
    damage: {
      min: minDmg,
      expected,
      max: maxDmg,
      critMax: Math.max(maxDmg, Math.round(maxDmg * 1.35)),
    },
    recoil: command === 'desperate' ? { min: 8, max: 15 } : null,
    checkParams,
  };
}

export function nextDuelActor(duel, { rng = null } = {}) {
  if (!duel || duel.over) return null;

  if (duel.actionCount >= MAX_DUEL_ACTIONS) {
    const aHp = duel.side.a.hp;
    const dHp = duel.side.d.hp;
    const loser = aHp < dHp ? 'a' : 'd';
    const winner = loser === 'a' ? 'd' : 'a';
    duel.side[loser].fate = 'retreat';
    duel.over = {
      winner,
      loser,
      reason: 'timeout',
      retreatedId: duel.side[loser].officerId,
      rounds: duel.round,
    };
    pushEvent(duel, { type: 'duel_ended', ...duel.over });
    return null;
  }

  if (duel.preparedActionIndex === duel.actionCount && duel.order.length === 2) {
    return duel.order[duel.actionCount % 2];
  }

  if (duel.actionCount % 2 === 0) {
    duel.round = Math.floor(duel.actionCount / 2) + 1;
    withDuelRng(duel, rng, (activeRng) => {
      duel.init = {
        a: duel.side.a.initBase + ((duel.side.a.focus ?? 0) > 0 ? 6 : 0) + activeRng.int(16),
        d: duel.side.d.initBase + ((duel.side.d.focus ?? 0) > 0 ? 6 : 0) + activeRng.int(16),
      };
      duel.order = duel.init.a >= duel.init.d ? ['a', 'd'] : ['d', 'a'];
    });
  } else if (duel.order.length !== 2) {
    duel.order = ['a', 'd'];
  }

  duel.preparedActionIndex = duel.actionCount;
  return duel.order[duel.actionCount % 2];
}

export function executeDuelCommand(duel, side, command, { rng = null } = {}) {
  if (!duel) return { ok: false, code: 'missing_duel' };
  if (duel.over) return { ok: false, code: 'duel_over', over: duel.over };
  if (duel.actionCount >= MAX_DUEL_ACTIONS) {
    nextDuelActor(duel, { rng });
    return { ok: false, code: 'duel_over', over: duel.over };
  }

  if (duel.preparedActionIndex !== duel.actionCount) {
    duel.round = Math.floor(duel.actionCount / 2) + 1;
    if (duel.order.length !== 2) {
      duel.order = ['a', 'd'];
    }
  }

  const preview = previewDuelCommand(duel, side, command);
  if (!preview.ok) return { ok: false, code: preview.code, preview };

  const g = duel._g ?? null;
  const foeSide = side === 'a' ? 'd' : 'a';
  const me = duel.side[side];
  const foe = duel.side[foeSide];
  const meOff = findOfficer(g, me.officerId);
  const foeOff = findOfficer(g, foe.officerId);

  return withDuelRng(duel, rng, (activeRng) => {
    duel.actionCount += 1;
    duel.preparedActionIndex = -1;
    duel.lastCommand = command;

    let hit = false;
    let crit = false;
    let rawDmg = 0;
    let dealt = 0;
    let selfDmg = 0;
    let check = null;
    let outcome = null;

    if (command === 'surrender') {
      hit = true;
      me.fate = 'captured';
      duel.over = {
        winner: foeSide,
        loser: side,
        reason: 'surrender',
        surrenderedId: me.officerId,
        rounds: duel.round,
      };
      const ev = pushEvent(duel, {
        type: 'duel_action',
        side,
        officerId: me.officerId,
        targetId: foe.officerId,
        command,
        hit: true,
        rawDmg: 0,
        dealt: 0,
        selfDmg: 0,
        crit: false,
        hpA: duel.side.a.hp,
        hpD: duel.side.d.hp,
      });
      pushEvent(duel, { type: 'duel_ended', ...duel.over });
      return { ok: true, hit: true, command, rawDmg: 0, dealt: 0, selfDmg: 0, crit: false, event: ev, over: duel.over };
    }

    if (command === 'retreat') {
      let escaped = Boolean(preview.guaranteed);
      if (!escaped) {
        check = resolveCheck(preview.checkParams, activeRng);
        escaped = check.success;
      }
      hit = escaped;
      if (!escaped) {
        selfDmg = rollSpread(activeRng, 6, 16, {
          atkLuck: preview.checkParams?.defLuck ?? 90,
          defLuck: preview.checkParams?.atkLuck ?? 90,
        });
        me.hp = Math.max(0, me.hp - selfDmg);
      }
      if (me.hp <= 0) {
        me.fate = 'dead';
        duel.over = {
          winner: foeSide,
          loser: side,
          reason: 'retreat_slain',
          deadId: me.officerId,
          rounds: duel.round,
        };
      } else {
        me.fate = 'retreat';
        duel.over = {
          winner: foeSide,
          loser: side,
          reason: 'retreat',
          retreatedId: me.officerId,
          escaped,
          rounds: duel.round,
        };
      }
      const ev = pushEvent(duel, {
        type: 'duel_action',
        side,
        officerId: me.officerId,
        targetId: foe.officerId,
        command,
        hit: escaped,
        rawDmg: 0,
        dealt: 0,
        selfDmg,
        crit: false,
        hpA: duel.side.a.hp,
        hpD: duel.side.d.hp,
      });
      pushEvent(duel, { type: 'duel_ended', ...duel.over });
      return { ok: true, hit: escaped, command, rawDmg: 0, dealt: 0, selfDmg, crit: false, check, event: ev, over: duel.over };
    }

    if (command === 'taunt') {
      me.tauntedUsed = true;
      me.priorUses.taunt = (me.priorUses.taunt ?? 0) + 1;
      check = resolveCheck(preview.checkParams, activeRng);
      hit = check.success;
      if (hit) {
        foe.curse = 3;
        foe.tauntedUsed = false;
      }
    } else if (command === 'persuade') {
      me.priorUses.persuade = (me.priorUses.persuade ?? 0) + 1;
      check = resolveCheck(preview.checkParams, activeRng);
      hit = check.success;
      if (hit) {
        const foeLoyalty = finiteOr(foeOff?.loyalty, 75);
        const targetIsRuler = isFactionRuler(g, foeOff) || Boolean(foeOff?.isRuler);
        const canDefect = !targetIsRuler && foeLoyalty < 100
          && (foeLoyalty <= 50 || (foeLoyalty <= 75 && (check.decisive || check.crit)));
        if (canDefect) {
          outcome = 'defect';
          foe.fate = 'defected';
          duel.over = {
            winner: side,
            loser: foeSide,
            reason: 'persuade_defect',
            defectedId: foe.officerId,
            rounds: duel.round,
          };
        } else if (check.margin >= 10 || foe.hp <= 50) {
          outcome = 'withdraw';
          foe.fate = 'retreat';
          duel.over = {
            winner: side,
            loser: foeSide,
            reason: 'persuade_withdraw',
            withdrewId: foe.officerId,
            rounds: duel.round,
          };
        } else {
          outcome = 'parley';
          duel.over = {
            winner: side,
            loser: foeSide,
            reason: 'parley',
            endSkirmish: true,
            rounds: duel.round,
          };
        }
      }
    } else {
      // Combat command: feint, attack, desperate
      check = resolveCheck(preview.checkParams, activeRng);
      hit = check.success;
      const itemCritBonus = Math.max(0, (preview.critRate ?? 0) - (check.critRate ?? 0));
      crit = hit && (itemCritBonus > 0 ? activeRng.d100() <= preview.critRate : Boolean(check.crit));

      if (command === 'attack' || command === 'desperate') {
        me.focus = 0;
      } else if (command === 'feint' && hit) {
        me.focus = 1;
      }

      if (hit) {
        const rolled = rollSpread(activeRng, preview.damage.min, preview.damage.max, {
          atkLuck: preview.checkParams.atkLuck,
          defLuck: preview.checkParams.defLuck,
        });
        rawDmg = Math.max(1, Math.round(rolled * (crit ? 1.35 : 1.0)));
        // Explicitly NO 8-bit >= 128 overflow wrap/zeroing bug in reboot.
        dealt = Math.min(foe.hp, rawDmg);
        foe.hp = Math.max(0, foe.hp - dealt);
        if (command === 'desperate' || dealt >= 32 || crit) {
          foe.heavyHitTaken = true;
        }
      } else if (command === 'desperate') {
        selfDmg = rollSpread(activeRng, preview.recoil.min, preview.recoil.max, {
          atkLuck: preview.checkParams.defLuck,
          defLuck: preview.checkParams.atkLuck,
        });
        me.hp = Math.max(0, me.hp - selfDmg);
      }

      if (foe.hp <= 0) {
        foe.fate = 'dead';
        duel.over = {
          winner: side,
          loser: foeSide,
          reason: 'ko',
          deadId: foe.officerId,
          rounds: duel.round,
        };
      } else if (me.hp <= 0) {
        me.fate = 'dead';
        duel.over = {
          winner: foeSide,
          loser: side,
          reason: 'recoil_ko',
          deadId: me.officerId,
          rounds: duel.round,
        };
      }
    }

    // Decrement acting side's curse at the end of their own action so preview matches execution.
    if (me.curse > 0 && command !== 'taunt' && command !== 'persuade') {
      me.curse -= 1;
    }

    const ev = pushEvent(duel, {
      type: 'duel_action',
      side,
      officerId: me.officerId,
      targetId: foe.officerId,
      command,
      hit,
      crit,
      rawDmg,
      dealt,
      selfDmg,
      outcome,
      hpA: duel.side.a.hp,
      hpD: duel.side.d.hp,
    });

    if (duel.over) {
      pushEvent(duel, { type: 'duel_ended', ...duel.over });
    }

    return {
      ok: true,
      command,
      hit,
      crit,
      rawDmg,
      dealt,
      selfDmg,
      outcome,
      check,
      preview,
      event: ev,
      over: duel.over,
    };
  });
}

export function chooseDuelAiCommand(duel, side, { rng = null } = {}) {
  if (!duel || duel.over) return null;
  const g = duel._g ?? null;
  const foeSide = side === 'a' ? 'd' : 'a';
  const me = duel.side[side];
  const foe = duel.side[foeSide];
  const meOff = findOfficer(g, me.officerId);
  const foeOff = findOfficer(g, foe.officerId);

  return withDuelRng(duel, rng, (activeRng) => {
    // Consume feint focus aggressively with desperate finisher or boosted attack.
    if ((me.focus ?? 0) > 0) {
      const pDesp = previewDuelCommand(duel, side, 'desperate');
      if (pDesp.ok && pDesp.p >= 50 && (foe.hp <= pDesp.damage.expected * 1.15 || activeRng.d100() <= 35)) {
        return 'desperate';
      }
      return 'attack';
    }

    // Consider desperate blow when significantly behind in HP.
    if (me.hp < 45 && me.hp + 25 < foe.hp && activeRng.d100() <= 55) {
      return 'desperate';
    }

    // Consider persuade or taunt when not cursed and odds are respectable.
    if (me.curse <= 0) {
      const pPersuade = previewDuelCommand(duel, side, 'persuade');
      if (pPersuade.ok && pPersuade.p >= 55 && activeRng.d100() <= 20) {
        return 'persuade';
      }
      if (!me.tauntedUsed && foe.curse <= 0) {
        const pTaunt = previewDuelCommand(duel, side, 'taunt');
        if (pTaunt.ok && pTaunt.p >= 48 && activeRng.d100() <= 25) {
          return 'taunt';
        }
      }
    }

    const atkWar = meOff ? effStat(g, meOff, 'war') : 80;
    const defWar = foeOff ? effStat(g, foeOff, 'war') : 80;
    const pAttack = previewDuelCommand(duel, side, 'attack');
    if (pAttack.ok && pAttack.p < 42 && me.hp > 25 && atkWar < defWar - 20) {
      return activeRng.d100() <= 60 ? 'feint' : 'attack';
    }
    return activeRng.d100() <= 75 ? 'attack' : 'feint';
  });
}

export function runDuelAuto(duel, { rng = null } = {}) {
  if (!duel) return { ok: false, code: 'missing_duel' };
  let guard = 0;
  while (!duel.over && guard < MAX_DUEL_ACTIONS + 5) {
    guard += 1;
    const actor = nextDuelActor(duel, { rng });
    if (!actor) break;
    const cmd = chooseDuelAiCommand(duel, actor, { rng });
    executeDuelCommand(duel, actor, cmd, { rng });
  }
  return {
    ok: true,
    over: duel.over,
    rounds: duel.round,
    actions: duel.actionCount,
    hpA: duel.side.a.hp,
    hpD: duel.side.d.hp,
    events: duel.events,
  };
}

export function settleDuel(g, duel, {
  fallbackCityId = null,
  autoEquipEmptySlot = true,
  applyToOfficers = true,
  noWarDeath = null,
  rng = null,
} = {}) {
  if (!duel) return { ok: false, code: 'missing_duel' };
  if (!duel.over) return { ok: false, code: 'duel_not_over' };
  if (duel.settled) return { ok: false, code: 'already_settled' };

  const activeGame = g ?? duel._g ?? null;
  const effectiveNoWarDeath = Boolean(
    noWarDeath ?? duel.noWarDeath ?? activeGame?.options?.noWarDeath ?? activeGame?.options?.noBattleDeath,
  );
  duel.settled = true;

  const offA = findOfficer(activeGame, duel.side.a.officerId);
  const offD = findOfficer(activeGame, duel.side.d.officerId);
  const winSide = duel.over.winner;
  const loseSide = duel.over.loser;
  const winSnap = winSide ? duel.side[winSide] : null;
  const loseSnap = loseSide ? duel.side[loseSide] : null;
  const winOff = winSnap ? findOfficer(activeGame, winSnap.officerId) : null;
  const loseOff = loseSnap ? findOfficer(activeGame, loseSnap.officerId) : null;

  const woundedReports = [];
  const lootedArtifacts = [];
  const xpReports = [];

  if (!applyToOfficers || !activeGame) {
    return {
      ok: true,
      applied: false,
      over: duel.over,
      woundedReports,
      lootedArtifacts,
      xpReports,
      artifactInvariants: null,
    };
  }

  return withDuelRng(duel, rng, (activeRng) => {
    const resolvedCityId = fallbackCityId
      ?? (winOff && winOff.city != null && winOff.city !== NONE ? winOff.city : null)
      ?? duel.fallbackCityId
      ?? null;

    // Sync HP & apply wounds/death to losers and winners.
    for (const [sKey, snap, off] of [['a', duel.side.a, offA], ['d', duel.side.d, offD]]) {
      if (!off) continue;
      if (snap.hp <= 0 || snap.fate === 'dead') {
        const wRes = applyBattleWound(off, 0, {
          duelHeavyHit: true,
          noWarDeath: effectiveNoWarDeath,
          rng: activeRng,
        });
        if (wRes.outcome === 'dead') {
          off.status = 'dead';
          off.hp = 0;
          off.soldiers = 0;
          off.isRuler = false;
          snap.fate = 'dead';
          const loot = lootBattleArtifacts(activeGame, {
            loserId: off.id,
            winnerId: winOff && winOff.id !== off.id ? winOff.id : null,
            fallbackCityId: resolvedCityId,
            autoEquipEmptySlot,
          });
          if (loot.looted?.length) {
            lootedArtifacts.push(...loot.looted.map((l) => ({ ...l, fromOfficerId: off.id })));
          }
          releaseOffice(activeGame, off, { reason: 'death', reconcileOverflow: false });
          scrubOfficerFromInspectors(activeGame, off.id);
        } else {
          snap.hp = off.hp;
          snap.fate = 'captured';
          woundedReports.push({ officerId: off.id, side: sKey, ...wRes });
        }
      } else {
        const mods = getOfficerEffects(activeGame, off).mods;
        const prevHealth = off.health ?? 'healthy';
        let wRes = applyBattleWound(off, snap.hp, {
          duelHeavyHit: Boolean(snap.heavyHitTaken && snap.hp <= 55),
          woundResistPct: mods.woundRateReducePct ?? 0,
          noWarDeath: effectiveNoWarDeath,
          rng: activeRng,
        });
        if (mods.preventSevereWound && off.hp > 0 && wRes.health === 'heavy_wound' && prevHealth !== 'heavy_wound') {
          off.health = 'light_wound';
          wRes = { ...wRes, outcome: 'light_wound', health: 'light_wound', preventedSevere: true };
        }
        snap.hp = off.hp;
        if (wRes.outcome !== 'survived') {
          woundedReports.push({ officerId: off.id, side: sKey, ...wRes });
        }
      }
    }

    // Handle persuade defection.
    if (duel.over.reason === 'persuade_defect' && loseOff && winOff && winOff.faction != null && winOff.faction !== NONE) {
      const targetIsRuler = isFactionRuler(activeGame, loseOff) || Boolean(loseOff.isRuler);
      if (canBeCaptured(loseOff, { isRuler: targetIsRuler, allowRulerCapture: false })) {
        loseOff.faction = winOff.faction;
        loseOff.isRuler = false;
        if (winOff.city != null && winOff.city !== NONE) {
          loseOff.city = winOff.city;
        }
        releaseOffice(activeGame, loseOff, { reason: 'captured', reconcileOverflow: true });
        scrubOfficerFromInspectors(activeGame, loseOff.id);
        const capInfo = computeLoyaltyCap(activeGame, loseOff);
        loseOff.loyalty = Math.min(capInfo.cap, 65);
        loseSnap.fate = 'defected';
      }
    }

    // Award duel XP (+ kill_general XP when opponent was slain).
    if (winOff && winOff.hp > 0) {
      const xpDuel = awardBattleAction(winOff, 'duel');
      let gained = xpDuel.gainedXp ?? 0;
      if (loseSnap?.fate === 'dead') {
        const xpKill = awardBattleAction(winOff, 'kill_general');
        gained += xpKill.gainedXp ?? 0;
      }
      if (gained > 0) xpReports.push({ officerId: winOff.id, gainedXp: gained, level: winOff.level });
    }
    if (loseOff && loseOff.hp > 0) {
      const xpLose = awardBattleAction(loseOff, 'duel');
      if (xpLose.gainedXp > 0) {
        xpReports.push({ officerId: loseOff.id, gainedXp: xpLose.gainedXp, level: loseOff.level });
      }
    }

    const artifactInvariants = activeGame.artifacts ? validateArtifactInvariants(activeGame) : null;

    return {
      ok: true,
      applied: true,
      over: duel.over,
      winnerId: winSnap?.officerId ?? null,
      loserId: loseSnap?.officerId ?? null,
      winnerFate: winSnap?.fate ?? null,
      loserFate: loseSnap?.fate ?? null,
      woundedReports,
      lootedArtifacts,
      xpReports,
      artifactInvariants,
    };
  });
}

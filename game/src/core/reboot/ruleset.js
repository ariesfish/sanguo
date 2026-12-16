// Parallel reboot ruleset foundation (150-scale, symmetric probability engine, variance-only luck).
// Pure core module: no DOM, no three.js, no classic 8-bit wraparound semantics.

export const RULESET_ID = 'reboot';
export const CLASSIC_ID = 'classic';
export const SCHEMA_VERSION = 1;
export const NONE = -1;

export const BASE_STAT_MIN = 0;
export const BASE_STAT_MAX = 150;
export const EFF_STAT_MAX = 250;
export const QUAL_CAPS = Object.freeze({ S: 150, A: 135, B: 120, C: 105, D: 90 });

export const PROB_MIN = 10;
export const PROB_MAX = 90;
export const DEFAULT_SCALE = 2;
export const DEFAULT_LUCK = 90;
export const CRIT_MARGIN = 25;
export const REPEAT_PENALTIES = Object.freeze([0, -15, -30, -45]);

const finiteOr = (value, fallback) => {
  if (value == null || value === '') return fallback;
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
};

export const clamp = (value, lo, hi) => {
  if (value == null || value === '') return lo;
  const n = Number(value);
  if (Number.isNaN(n)) return lo;
  if (n === Infinity) return hi;
  if (n === -Infinity) return lo;
  return Math.max(lo, Math.min(hi, n));
};

// Deterministic mulberry32 PRNG for reproducible checks and headless simulations.
export function createRng(seed = 1) {
  let s = finiteOr(seed, 1) >>> 0;
  const next = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), s | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    int(n) {
      const bound = Math.max(1, Math.floor(finiteOr(n, 1)));
      return Math.floor(next() * bound);
    },
    d100() { return 1 + Math.floor(next() * 100); },
    state() { return s >>> 0; },
  };
}

// URL query ?ruleset=classic|reboot wins over stored preference; default is reboot.
export function resolveRuleset(search = '', stored = null) {
  const q = new URLSearchParams(search || '').get('ruleset');
  if (q === CLASSIC_ID || q === RULESET_ID) return q;
  if (stored === CLASSIC_ID || stored === RULESET_ID) return stored;
  return RULESET_ID;
}

// Two-tier stat bounds: base clamps to personal qualification cap (<= 150); standard gear caps at 150;
// named artifacts break both personal qualification cap and the 150 character ceiling.
export function clampBaseStat(value, qual = 'S') {
  const cap = QUAL_CAPS[qual] ?? BASE_STAT_MAX;
  return Math.round(clamp(value, BASE_STAT_MIN, cap));
}

export function effectiveStat(base, { stdBonus = 0, artifactBonus = 0, tempMod = 0 } = {}) {
  const b = Math.round(clamp(base, BASE_STAT_MIN, BASE_STAT_MAX));
  const std = Math.max(0, Math.round(finiteOr(stdBonus, 0)));
  const withStd = Math.min(BASE_STAT_MAX, b + std);
  const total = withStd + Math.round(finiteOr(artifactBonus, 0)) + Math.round(finiteOr(tempMod, 0));
  return Math.round(clamp(total, BASE_STAT_MIN, EFF_STAT_MAX));
}

// Escalating resistance for repeated casts of the same strategy/tactic in one battle.
export function repeatPenalty(priorUses = 0) {
  const k = Math.max(0, Math.floor(finiteOr(priorUses, 0)));
  return REPEAT_PENALTIES[Math.min(k, REPEAT_PENALTIES.length - 1)];
}

// Luck never enters nominal hit probability p; it only scales crit/fumble odds and spread rerolls.
export function critChance(atkLuck = DEFAULT_LUCK) {
  const lk = finiteOr(atkLuck, DEFAULT_LUCK);
  return Math.round(clamp(3 + Math.floor((lk - 50) / 20), 3, 8));
}

export function fumbleChance(atkLuck = DEFAULT_LUCK) {
  const lk = finiteOr(atkLuck, DEFAULT_LUCK);
  return Math.round(clamp(5 - Math.floor(Math.max(0, lk - 50) / 33), 2, 5));
}

export function varianceRerollChance(atkLuck = DEFAULT_LUCK, defLuck = DEFAULT_LUCK) {
  const a = finiteOr(atkLuck, DEFAULT_LUCK);
  const d = finiteOr(defLuck, DEFAULT_LUCK);
  return Math.round(clamp(Math.floor(Math.max(0, a - d) / 15), 0, 8));
}

// Symmetric check preview: transparent odds and breakdown shown before any action commits.
export function previewCheck({
  atkMain = 0, atkSub = 0, defMain = 0, defSub = 0,
  base = 0, mod = 0, priorUses = 0, scale = DEFAULT_SCALE,
  atkLuck = DEFAULT_LUCK, defLuck = DEFAULT_LUCK,
} = {}) {
  const rawScale = finiteOr(scale, DEFAULT_SCALE);
  const s = rawScale > 0 ? rawScale : DEFAULT_SCALE;
  const mainDiff = finiteOr(atkMain, 0) - finiteOr(defMain, 0);
  const subDiff = 0.5 * (finiteOr(atkSub, 0) - finiteOr(defSub, 0));
  const repeatMod = repeatPenalty(priorUses);
  const extraMod = finiteOr(mod, 0);
  const baseOffset = finiteOr(base, 0);
  const rawP = 50 + baseOffset + (mainDiff + subDiff + extraMod + repeatMod) / s;
  const p = Math.round(clamp(rawP, PROB_MIN, PROB_MAX));
  return {
    p,
    rawP: Math.round(rawP * 10) / 10,
    critRate: critChance(atkLuck),
    fumbleRate: fumbleChance(atkLuck),
    rerollRate: varianceRerollChance(atkLuck, defLuck),
    breakdown: { base: baseOffset, mainDiff, subDiff, mod: extraMod, repeatMod, scale: s },
  };
}

// Resolve a single d100 check. Accepts either resolveCheck({ ..., rng }) or resolveCheck(params, rng).
// Crit/fumble stay strictly inside luck's 3-8% / 2-5% budget; extreme margin (>=25) is returned as `decisive`.
export function resolveCheck(params = {}, rng = params?.rng) {
  if (!rng || typeof rng.d100 !== 'function') {
    throw new TypeError('resolveCheck requires an rng with d100()');
  }
  const preview = previewCheck(params);
  const roll = rng.d100();
  const success = roll <= preview.p;
  const margin = preview.p - roll;
  const critRoll = rng.d100();
  const crit = success && critRoll <= preview.critRate;
  const fumble = !success && critRoll <= preview.fumbleRate;
  const decisive = Math.abs(margin) >= CRIT_MARGIN;
  return {
    p: preview.p,
    roll,
    success,
    margin,
    crit,
    fumble,
    decisive,
    rerolled: false,
    critRate: preview.critRate,
    fumbleRate: preview.fumbleRate,
    rerollRate: preview.rerollRate,
    breakdown: preview.breakdown,
  };
}

// Roll an integer effect spread in [min, max]; luck advantage may reroll once for the better draw
// (never alters main hit success).
export function rollSpread(rng, min, max, { atkLuck = DEFAULT_LUCK, defLuck = DEFAULT_LUCK } = {}) {
  const a = finiteOr(min, 0);
  const b = finiteOr(max, a);
  const lo = Math.round(Math.min(a, b));
  const hi = Math.round(Math.max(a, b));
  const span = Math.max(1, hi - lo + 1);
  let val = lo + rng.int(span);
  const rerollRate = varianceRerollChance(atkLuck, defLuck);
  if (rerollRate > 0 && rng.d100() <= rerollRate) {
    val = Math.max(val, lo + rng.int(span));
  }
  return val;
}

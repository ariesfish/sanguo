#!/usr/bin/env node
// Offline validator for game/data/reboot/ and game/locales/{zh-Hans,en,ja}/reboot_*.json.
// Exports pure functions loadRebootData, loadRebootLocales, validateRebootData,
// computeOfficeQuotas, computeTroopCap, and runSelfTest for unit tests and CLI gates.
// Usage:
//   node game/tools/check_reboot_data.mjs
//   node game/tools/check_reboot_data.mjs --self-test
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CJK } from './i18n_lint.mjs';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const GAME_DIR = resolve(HERE, '..');
export const DEFAULT_DATA_DIR = join(GAME_DIR, 'data/reboot');
export const DEFAULT_LOCALES_DIR = join(GAME_DIR, 'locales');

export const KEY_RE = /^[a-z][a-z0-9_]*$/;
export const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;
export const STATS = ['war', 'lead', 'int', 'pol', 'cha', 'luck'];
export const QUAL_GRADES = new Set(['S', 'A', 'B', 'C', 'D']);
export const CITY_TIERS = new Set(['capital', 'major', 'county', 'pass']);
export const CITY_TERRAINS = new Set(['plain', 'mountain', 'river', 'forest']);
export const OFFICER_SOURCES = new Set(['migrated', 'added']);
export const OFFICER_ENTRY_MODES = new Set(['starting', 'search', 'auto_join']);
export const OFFICER_ARMIES = new Set(['plain', 'mountain', 'water']);
export const ITEM_SYSTEMS = new Set(['standard', 'artifact']);
export const ITEM_SLOTS = new Set(['weapon', 'armor', 'mount', 'book', 'relic']);
export const ITEM_TIERS = new Set(['standard', 'fine', 'rare', 'mythic']);
export const ITEM_OWNER_TYPES = new Set(['shop', 'officer', 'vault', 'hidden_city']);
export const RELATION_TYPES = new Set(['sworn', 'lord_vassal', 'mentor', 'comrade', 'rival']);
export const REBOOT_LOCALES = ['zh-Hans', 'en', 'ja'];
export const REBOOT_NAMESPACES = [
  'reboot_provinces',
  'reboot_cities',
  'reboot_factions',
  'reboot_officers',
  'reboot_items',
  'reboot_scenarios',
  'reboot_offices',
  'reboot_item_effects',
  'reboot_relations',
];

const readJson = (filePath) => JSON.parse(readFileSync(filePath, 'utf8'));

const VALID_EQUIP_ICON_IDS = new Set(
  JSON.parse(readFileSync(join(GAME_DIR, 'assets/ai/icon/equip/index.json'), 'utf8')).map((e) => e.id),
);
const EQUIP_ICON_RE = /^assets\/ai\/icon\/equip\/(\d+)\.webp$/;

export function loadRebootData(dataDir = DEFAULT_DATA_DIR) {
  return {
    meta: readJson(join(dataDir, 'meta.json')),
    provinces: readJson(join(dataDir, 'provinces.json')),
    cities: readJson(join(dataDir, 'cities.json')),
    factions: readJson(join(dataDir, 'factions.json')),
    officers: readJson(join(dataDir, 'officers.json')),
    items: readJson(join(dataDir, 'items.json')),
    relations: readJson(join(dataDir, 'relations.json')),
    scenario: readJson(join(dataDir, 'scenarios/189_coalition.json')),
    missingArt: readJson(join(dataDir, 'missing-art-manifest.json')),
  };
}

export function loadRebootLocales(localesDir = DEFAULT_LOCALES_DIR) {
  const out = {};
  for (const loc of REBOOT_LOCALES) {
    out[loc] = {};
    for (const ns of REBOOT_NAMESPACES) {
      const file = join(localesDir, loc, `${ns}.json`);
      out[loc][ns] = existsSync(file) ? readJson(file) : null;
    }
  }
  return out;
}

export function computeOfficeQuotas(meta, formalCityCount) {
  const quotas = new Map();
  for (const def of meta?.officeRanks ?? []) {
    if (def.slots === null) {
      quotas.set(def.rank, Infinity);
      continue;
    }
    let slots = formalCityCount >= def.formalCitiesRequired ? def.slots : 0;
    if (Array.isArray(def.bonusSlots)) {
      for (const b of def.bonusSlots) {
        if (formalCityCount >= b.formalCitiesRequired) slots += b.add;
      }
    }
    quotas.set(def.rank, slots);
  }
  return quotas;
}

export function computeTroopCap(meta, officeRank, effLead) {
  const rankDef = (meta?.officeRanks ?? []).find((r) => r.rank === officeRank);
  const base = rankDef ? rankDef.baseTroops : 1000;
  const scale = meta?.troopCapLeadScale ?? 30;
  const lo = meta?.troopCapMin ?? 1000;
  const hi = meta?.troopCapMax ?? 15000;
  const raw = Math.round((base + effLead * scale) / 1000) * 1000;
  return Math.max(lo, Math.min(hi, raw));
}

function scanCjk(value, pathLabel, errors) {
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) scanCjk(value[i], `${pathLabel}[${i}]`, errors);
  } else if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      if (CJK.test(k)) errors.push(`[CJK] CJK/full-width char in key ${pathLabel}.${k}`);
      scanCjk(v, `${pathLabel}.${k}`, errors);
    }
  } else if (typeof value === 'string' && CJK.test(value)) {
    errors.push(`[CJK] CJK/full-width char in value at ${pathLabel}: "${value.slice(0, 60)}"`);
  }
}

export function validateRebootData(bundle, localeTables) {
  const errors = [];
  const warnings = [];
  const err = (tag, msg) => errors.push(`[${tag}] ${msg}`);

  if (!bundle || typeof bundle !== 'object') {
    err('SCHEMA', 'bundle must be an object');
    return { ok: false, errors, warnings, stats: null };
  }

  const { meta, provinces, cities, factions, officers, items, relations, scenario, missingArt } = bundle;

  // 1. Top-level schema presence
  if (!meta || typeof meta !== 'object') err('SCHEMA', 'meta.json is missing or not an object');
  for (const [name, arr] of [
    ['provinces', provinces],
    ['cities', cities],
    ['factions', factions],
    ['officers', officers],
    ['items', items],
    ['relations', relations],
  ]) {
    if (!Array.isArray(arr)) err('SCHEMA', `${name}.json must be an array`);
  }
  if (!scenario || typeof scenario !== 'object') err('SCHEMA', 'scenarios/189_coalition.json is missing or not an object');
  if (!missingArt || typeof missingArt !== 'object') err('SCHEMA', 'missing-art-manifest.json is missing or not an object');
  if (errors.length > 0) return { ok: false, errors, warnings, stats: null };

  // 2. Zero CJK anywhere in data/reboot/**/*.json
  scanCjk(bundle, 'data/reboot', errors);

  // 3. Meta checks
  if (meta.ruleset !== 'reboot') err('SCHEMA', `meta.ruleset must be "reboot", got ${meta.ruleset}`);
  if (meta.schemaVersion !== 1) err('SCHEMA', `meta.schemaVersion must be 1, got ${meta.schemaVersion}`);
  if (meta.none !== -1) err('SCHEMA', `meta.none must be -1, got ${meta.none}`);
  if (meta.baseMax !== 150 || meta.effMax !== 250) err('SCHEMA', `meta caps must be baseMax=150, effMax=250`);
  const qualCaps = meta.qualCaps ?? {};
  for (const [g, cap] of Object.entries({ S: 150, A: 135, B: 120, C: 105, D: 90 })) {
    if (qualCaps[g] !== cap) err('SCHEMA', `meta.qualCaps.${g} expected ${cap}, got ${qualCaps[g]}`);
  }
  if (!Array.isArray(meta.officeRanks) || meta.officeRanks.length !== 10) {
    err('SCHEMA', `meta.officeRanks must have 10 entries (ranks 0..9)`);
  } else {
    const rankKeys = new Set();
    meta.officeRanks.forEach((r, idx) => {
      if (r.rank !== idx) err('SCHEMA', `meta.officeRanks[${idx}].rank expected ${idx}, got ${r.rank}`);
      if (typeof r.rankKey !== 'string' || !KEY_RE.test(r.rankKey)) err('KEY', `invalid office rankKey "${r.rankKey}"`);
      if (rankKeys.has(r.rankKey)) err('KEY', `duplicate office rankKey "${r.rankKey}"`);
      rankKeys.add(r.rankKey);
    });
  }

  // Helper to validate contiguous IDs and unique keys
  function indexTable(name, rows) {
    const byId = new Map();
    const byKey = new Map();
    rows.forEach((r, idx) => {
      if (!Number.isInteger(r.id) || r.id !== idx) {
        err('SCHEMA', `${name}[${idx}].id expected ${idx}, got ${r.id}`);
      }
      if (typeof r.key !== 'string' || !KEY_RE.test(r.key)) {
        err('KEY', `${name}[${idx}] invalid key "${r.key}"`);
      } else if (byKey.has(r.key)) {
        err('KEY', `${name} duplicate key "${r.key}" (ids ${byKey.get(r.key).id} and ${r.id})`);
      } else {
        byKey.set(r.key, r);
      }
      byId.set(r.id, r);
    });
    return { byId, byKey };
  }

  const provIdx = indexTable('provinces', provinces);
  const cityIdx = indexTable('cities', cities);
  const facIdx = indexTable('factions', factions);
  const offIdx = indexTable('officers', officers);
  const itemIdx = indexTable('items', items);

  // 4. Provinces <-> Cities bijection
  const cityInProvCount = new Map();
  for (const p of provinces) {
    if (!Array.isArray(p.cities) || p.cities.length === 0) {
      err('REF', `province ${p.key} has no cities`);
      continue;
    }
    const seen = new Set();
    for (const cid of p.cities) {
      if (seen.has(cid)) err('REF', `province ${p.key} lists duplicate city ${cid}`);
      seen.add(cid);
      const c = cityIdx.byId.get(cid);
      if (!c) err('REF', `province ${p.key} references missing city ${cid}`);
      else if (c.province !== p.id) err('REF', `province ${p.key} lists city ${c.key}, but city.province=${c.province}`);
      cityInProvCount.set(cid, (cityInProvCount.get(cid) || 0) + 1);
    }
  }
  for (const c of cities) {
    if (!provIdx.byId.has(c.province)) err('REF', `city ${c.key} references missing province ${c.province}`);
    if ((cityInProvCount.get(c.id) || 0) !== 1) {
      err('REF', `city ${c.key} appears in ${cityInProvCount.get(c.id) || 0} provinces (expected 1)`);
    }
    if (!CITY_TIERS.has(c.tier)) err('SCHEMA', `city ${c.key} invalid tier "${c.tier}"`);
    if (c.isPass !== (c.tier === 'pass')) err('SCHEMA', `city ${c.key} isPass=${c.isPass} mismatches tier=${c.tier}`);
    if (!CITY_TERRAINS.has(c.terrain)) err('SCHEMA', `city ${c.key} invalid terrain "${c.terrain}"`);
    if (!Number.isFinite(c.lon) || !Number.isFinite(c.lat)) err('SCHEMA', `city ${c.key} invalid coordinates`);
    if (c.isPass && (c.facilities?.weaponShop || c.facilities?.market || c.facilities?.clinic)) {
      err('PASS', `pass ${c.key} must not have city commercial facilities (weaponShop/market/clinic)`);
    }
    for (const field of ['commerce', 'agriculture', 'flood', 'order', 'defense', 'pop', 'manpower', 'gold', 'rice']) {
      const val = c.init?.[field];
      if (!Number.isInteger(val) || val < 0) err('SCHEMA', `city ${c.key} invalid init.${field}=${val}`);
    }
    if (c.init.faction !== meta.none && !facIdx.byId.has(c.init.faction)) {
      err('REF', `city ${c.key} references invalid init.faction ${c.init.faction}`);
    }
  }

  // 5. Road graph: valid edges, no self-loops, no dupes, symmetric, fully connected
  const adj = new Map(cities.map((c) => [c.id, new Set()]));
  for (const c of cities) {
    if (!Array.isArray(c.roads)) { err('ROAD', `city ${c.key} roads is not an array`); continue; }
    for (const nb of c.roads) {
      if (!cityIdx.byId.has(nb)) { err('ROAD', `city ${c.key} road references missing city ${nb}`); continue; }
      if (nb === c.id) { err('ROAD', `city ${c.key} has self-loop road`); continue; }
      if (adj.get(c.id).has(nb)) err('ROAD', `city ${c.key} has duplicate road to ${nb}`);
      adj.get(c.id).add(nb);
    }
  }
  for (const [u, nbs] of adj) {
    for (const v of nbs) {
      if (!adj.get(v)?.has(u)) {
        err('ROAD', `asymmetric road: ${cityIdx.byId.get(u)?.key ?? u} -> ${cityIdx.byId.get(v)?.key ?? v}`);
      }
    }
  }
  if (cities.length > 0) {
    const visited = new Set([cities[0].id]);
    const queue = [cities[0].id];
    while (queue.length > 0) {
      const u = queue.shift();
      for (const v of adj.get(u) ?? []) {
        if (!visited.has(v)) { visited.add(v); queue.push(v); }
      }
    }
    if (visited.size !== cities.length) {
      const isolated = cities.filter((c) => !visited.has(c.id)).map((c) => c.key);
      err('ROAD', `road graph disconnected: ${visited.size}/${cities.length} reachable; unreachable/isolated: ${isolated.join(', ')}`);
    }
  }

  // 6. Pass chokepoint checks
  const passes = cities.filter((c) => c.isPass);
  for (const p of passes) {
    const nbs = [...(adj.get(p.id) ?? [])];
    if (nbs.length < 2) {
      err('PASS', `pass ${p.key} has degree ${nbs.length} (< 2)`);
      continue;
    }
    for (const nbId of nbs) {
      const nb = cityIdx.byId.get(nbId);
      if (nb?.isPass) err('PASS', `pass ${p.key} connects directly to another pass ${nb.key}`);
    }
    // Verify corridor chokepoint: at least one pair of neighbors lacks a direct bypass edge
    let guardsCorridor = false;
    for (let i = 0; i < nbs.length && !guardsCorridor; i++) {
      for (let j = i + 1; j < nbs.length; j++) {
        if (!adj.get(nbs[i])?.has(nbs[j])) {
          guardsCorridor = true;
          break;
        }
      }
    }
    if (!guardsCorridor) {
      err('PASS', `pass ${p.key} is not a corridor chokepoint (all neighbors are directly connected)`);
    }
  }

  // 7. Factions checks (contiguous 0..11, distinct colors, ruler/capital/cities/successors)
  const factionColors = new Set();
  for (const f of factions) {
    if (!HEX_COLOR_RE.test(f.color ?? '')) err('SCHEMA', `faction ${f.key} invalid hex color "${f.color}"`);
    else if (factionColors.has(f.color.toLowerCase())) err('SCHEMA', `faction ${f.key} duplicate color "${f.color}"`);
    else factionColors.add(f.color.toLowerCase());

    const ruler = offIdx.byId.get(f.ruler);
    if (!ruler) err('REF', `faction ${f.key} ruler ${f.ruler} does not exist`);
    else if (ruler.initFaction !== f.id) err('REF', `faction ${f.key} ruler ${ruler.key} has initFaction=${ruler.initFaction}`);

    const cap = cityIdx.byId.get(f.capital);
    if (!cap) err('REF', `faction ${f.key} capital ${f.capital} does not exist`);
    else {
      if (cap.init.faction !== f.id) err('REF', `faction ${f.key} capital ${cap.key} owned by ${cap.init.faction}`);
      if (cap.isPass) err('REF', `faction ${f.key} capital ${cap.key} cannot be a pass`);
    }

    const expectedCities = cities.filter((c) => c.init.faction === f.id).map((c) => c.id).sort((a, b) => a - b);
    const listedCities = [...(f.cities ?? [])].sort((a, b) => a - b);
    if (JSON.stringify(expectedCities) !== JSON.stringify(listedCities)) {
      err('REF', `faction ${f.key} cities [${listedCities}] != city.init.faction cities [${expectedCities}]`);
    }

    if (!Array.isArray(f.successors) || f.successors.length === 0) {
      err('REF', `faction ${f.key} must have at least one successor`);
    } else {
      for (const sid of f.successors) {
        const so = offIdx.byId.get(sid);
        if (!so) err('REF', `faction ${f.key} successor ${sid} does not exist`);
        else if (so.id === f.ruler) err('REF', `faction ${f.key} lists ruler ${so.key} as own successor`);
        else if (so.initFaction !== f.id) err('REF', `faction ${f.key} successor ${so.key} has initFaction=${so.initFaction}`);
      }
    }
  }

  // 8. Relations checks (also collect set of officers with >= 1 relation)
  const officersWithRel = new Set();
  const relPairs = new Set();
  relations.forEach((r, idx) => {
    if (!Number.isInteger(r.id) || r.id !== idx) err('SCHEMA', `relations[${idx}].id expected ${idx}, got ${r.id}`);
    const a = offIdx.byId.get(r.a);
    const b = offIdx.byId.get(r.b);
    if (!a) err('REF', `relation ${r.id} missing officer a=${r.a}`);
    if (!b) err('REF', `relation ${r.id} missing officer b=${r.b}`);
    if (a && b) {
      if (a.id === b.id) err('RELATION', `relation ${r.id} self-relation on ${a.key}`);
      if (r.aKey !== a.key) err('REF', `relation ${r.id} aKey="${r.aKey}" != officers[${a.id}].key="${a.key}"`);
      if (r.bKey !== b.key) err('REF', `relation ${r.id} bKey="${r.bKey}" != officers[${b.id}].key="${b.key}"`);
      const pairKey = a.id < b.id ? `${a.id}:${b.id}` : `${b.id}:${a.id}`;
      if (relPairs.has(pairKey)) err('RELATION', `duplicate relation pair (${a.key}, ${b.key}) at id ${r.id}`);
      relPairs.add(pairKey);
      officersWithRel.add(a.id);
      officersWithRel.add(b.id);
    }
    if (!RELATION_TYPES.has(r.type)) err('SCHEMA', `relation ${r.id} invalid type "${r.type}"`);
    if (!Number.isInteger(r.loyaltyMod)) err('SCHEMA', `relation ${r.id} non-integer loyaltyMod`);
  });

  // 9. Officers: stats vs qualCap, A/S counts, role coverage, garrison, office quotas, troopCap
  const legacyOfficerIds = new Set();
  const garrisonCounts = new Map();
  const equippedLeadByOfficer = new Map();
  for (const it of items) {
    if (it.ownerType === 'officer' && Number.isInteger(it.ownerTarget) && Number.isFinite(it.stats?.lead)) {
      equippedLeadByOfficer.set(it.ownerTarget, (equippedLeadByOfficer.get(it.ownerTarget) || 0) + it.stats.lead);
    }
  }
  const factionRankCounts = new Map(factions.map((f) => [f.id, new Map()]));
  let countAS56 = 0;
  let countAS34 = 0;

  for (const o of officers) {
    if (!OFFICER_SOURCES.has(o.source)) err('SCHEMA', `officer ${o.key} invalid source "${o.source}"`);
    if (o.source === 'migrated') {
      if (!Number.isInteger(o.legacyId) || o.legacyId < 0 || o.legacyId > 236) {
        err('SCHEMA', `migrated officer ${o.key} invalid legacyId=${o.legacyId}`);
      } else if (legacyOfficerIds.has(o.legacyId)) {
        err('KEY', `duplicate legacyId ${o.legacyId} on officer ${o.key}`);
      } else {
        legacyOfficerIds.add(o.legacyId);
      }
    } else if (o.legacyId !== null) {
      err('SCHEMA', `added officer ${o.key} must have legacyId=null`);
    }
    if (typeof o.portraitKey !== 'string' || !KEY_RE.test(o.portraitKey)) {
      err('SCHEMA', `officer ${o.key} invalid portraitKey "${o.portraitKey}"`);
    }
    if (!OFFICER_ENTRY_MODES.has(o.entryMode)) err('SCHEMA', `officer ${o.key} invalid entryMode "${o.entryMode}"`);
    if (!OFFICER_ARMIES.has(o.army)) err('SCHEMA', `officer ${o.key} invalid army "${o.army}"`);
    if (!Number.isInteger(o.appearYear) || !Number.isInteger(o.deathYear) || o.appearYear > o.deathYear) {
      err('OFFICER', `officer ${o.key} invalid years appear=${o.appearYear}, death=${o.deathYear}`);
    }
    if (o.entryMode === 'starting' && Number.isInteger(scenario.year) && o.appearYear > scenario.year) {
      err('OFFICER', `starting officer ${o.key} has appearYear=${o.appearYear} > scenario.year=${scenario.year}`);
    }

    if (o.entryMode === 'search') {
      if (o.initFaction !== meta.none) err('REF', `search officer ${o.key} must have initFaction=${meta.none}`);
      if (!cityIdx.byId.has(o.initCity)) err('REF', `search officer ${o.key} invalid initCity=${o.initCity}`);
    } else if (o.entryMode === 'starting') {
      if (!facIdx.byId.has(o.initFaction)) err('REF', `starting officer ${o.key} invalid initFaction=${o.initFaction}`);
      const c = cityIdx.byId.get(o.initCity);
      if (!c) err('REF', `starting officer ${o.key} invalid initCity=${o.initCity}`);
      else if (c.init.faction !== o.initFaction) {
        err('REF', `starting officer ${o.key} in city ${c.key} owned by ${c.init.faction}, not ${o.initFaction}`);
      }
      garrisonCounts.set(o.initCity, (garrisonCounts.get(o.initCity) || 0) + 1);
      const rMap = factionRankCounts.get(o.initFaction);
      if (rMap) rMap.set(o.initOfficeRank, (rMap.get(o.initOfficeRank) || 0) + 1);
    } else if (o.entryMode === 'auto_join') {
      if (!facIdx.byId.has(o.initFaction)) err('REF', `auto_join officer ${o.key} invalid initFaction=${o.initFaction}`);
      if (o.initCity !== null) err('REF', `auto_join officer ${o.key} expected initCity=null, got ${o.initCity}`);
    }

    let asCount = 0;
    let abCount = 0;
    let maxBase = 0;
    for (const st of STATS) {
      const val = o.base?.[st];
      const q = o.qual?.[st];
      if (!QUAL_GRADES.has(q)) {
        err('OFFICER', `officer ${o.key} invalid qual.${st}="${q}"`);
        continue;
      }
      const cap = qualCaps[q];
      if (!Number.isInteger(val) || val < 0 || val > meta.baseMax) {
        err('OFFICER', `officer ${o.key} base.${st}=${val} out of 0..${meta.baseMax}`);
      } else if (val > cap) {
        err('OFFICER', `officer ${o.key} base.${st}=${val} exceeds qualCap ${q}(${cap})`);
      }
      if (q === 'S' || q === 'A') asCount++;
      if (q === 'S' || q === 'A' || q === 'B') abCount++;
      if (val > maxBase) maxBase = val;
    }
    if (asCount >= 5) {
      countAS56++;
      err('OFFICER', `officer ${o.key} has ${asCount} A/S qualifications (5-6 A/S strictly forbidden)`);
    }
    if (asCount >= 3 && asCount <= 4) countAS34++;

    const hasRole = abCount >= 1 || officersWithRel.has(o.id) || o.army !== 'plain' || maxBase >= 90;
    if (!hasRole) {
      err('OFFICER', `officer ${o.key} lacks A/B qual, relation, and distinct functional role`);
    }

    if (!Number.isInteger(o.initOfficeRank) || o.initOfficeRank < 0 || o.initOfficeRank > 9) {
      err('OFFICE', `officer ${o.key} invalid initOfficeRank=${o.initOfficeRank}`);
    }
    const effLead = (o.base?.lead ?? 0) + (equippedLeadByOfficer.get(o.id) || 0);
    const expectedCap = computeTroopCap(meta, o.initOfficeRank, effLead);
    if (o.initTroopCap !== expectedCap) {
      err('OFFICE', `officer ${o.key} initTroopCap=${o.initTroopCap} != effLead(${effLead}) formula ${expectedCap}`);
    }
    if (!Number.isInteger(o.initSoldiers) || o.initSoldiers < 0 || o.initSoldiers > o.initTroopCap || o.initTroopCap > (meta.troopCapMax ?? 15000)) {
      err('OFFICE', `officer ${o.key} initSoldiers=${o.initSoldiers} exceeds initTroopCap=${o.initTroopCap}`);
    }
    if (o.entryMode !== 'starting' && (o.initOfficeRank !== 0 || o.initSoldiers !== 0)) {
      err('OFFICE', `non-starting officer ${o.key} must have initOfficeRank=0 and initSoldiers=0`);
    }
  }

  const maxAS34 = Math.floor(officers.length * 0.08);
  if (countAS34 > maxAS34) {
    err('OFFICER', `3-4 A/S officer count ${countAS34}/${officers.length} (${(countAS34 / officers.length * 100).toFixed(2)}%) exceeds 8% limit (${maxAS34})`);
  }

  // Garrison caps per city
  const formalGarrisonCap = meta.garrisonCap?.formal ?? 15;
  const passGarrisonCap = meta.garrisonCap?.pass ?? 8;
  for (const [cid, count] of garrisonCounts) {
    const c = cityIdx.byId.get(cid);
    if (!c) continue;
    const cap = c.isPass ? passGarrisonCap : formalGarrisonCap;
    if (count > cap) {
      err('GARRISON', `city ${c.key} (${c.tier}) has ${count} starting officers, exceeding garrisonCap ${cap}`);
    }
  }

  // Office quotas per faction (strictly formal cities, excluding passes!)
  for (const f of factions) {
    const formalCount = cities.filter((c) => c.init.faction === f.id && !c.isPass).length;
    const quotas = computeOfficeQuotas(meta, formalCount);
    const used = factionRankCounts.get(f.id) ?? new Map();
    for (const [rank, cnt] of used) {
      const limit = quotas.get(rank) ?? 0;
      if (cnt > limit) {
        err('OFFICE', `faction ${f.key} (${formalCount} formal cities) assigns ${cnt} officers to rank ${rank}, exceeding quota ${limit}`);
      }
    }
  }

  // 10. Items: 32/32 legacy equip mapping, unique artifacts, budgets, slot collisions
  const legacyEquipSeen = new Map();
  const officerSlotOccupied = new Map();
  const budgets = meta.itemTierBudgets ?? {
    standard: { maxSingle: 6, maxTotal: 6 },
    fine: { maxSingle: 10, maxTotal: 12 },
    rare: { maxSingle: 15, maxTotal: 18 },
    mythic: { maxSingle: 20, maxTotal: 26 },
  };
  const effectKeysUsed = new Set();

  for (const it of items) {
    if (!ITEM_SYSTEMS.has(it.system)) err('ITEM', `item ${it.key} invalid system "${it.system}"`);
    if (!ITEM_SLOTS.has(it.slot)) err('ITEM', `item ${it.key} invalid slot "${it.slot}"`);
    if (!ITEM_TIERS.has(it.tier)) err('ITEM', `item ${it.key} invalid tier "${it.tier}"`);
    if (!ITEM_OWNER_TYPES.has(it.ownerType)) err('ITEM', `item ${it.key} invalid ownerType "${it.ownerType}"`);
    if (typeof it.subcat !== 'string' || !KEY_RE.test(it.subcat)) err('ITEM', `item ${it.key} invalid subcat "${it.subcat}"`);
    if (typeof it.effect !== 'string' || !KEY_RE.test(it.effect)) err('ITEM', `item ${it.key} invalid effect "${it.effect}"`);
    else {
      effectKeysUsed.add(it.effect);
      if (!it.effectParams || typeof it.effectParams !== 'object' || Array.isArray(it.effectParams)) {
        err('ITEM', `item ${it.key} missing effectParams object`);
      } else {
        const paramEntries = Object.entries(it.effectParams);
        if (it.effect === 'none' && paramEntries.length > 0) {
          err('ITEM', `item ${it.key} has effect="none" but non-empty effectParams`);
        }
        if (it.effect !== 'none' && paramEntries.length === 0) {
          err('ITEM', `item ${it.key} has effect="${it.effect}" but empty effectParams`);
        }
        for (const [pk, pv] of paramEntries) {
          const okVal = (typeof pv === 'number' && Number.isFinite(pv))
            || typeof pv === 'boolean'
            || (typeof pv === 'string' && KEY_RE.test(pv));
          if (!okVal) err('ITEM', `item ${it.key} effectParams.${pk} invalid value ${JSON.stringify(pv)}`);
        }
      }
    }

    // Stat budgets
    let statSum = 0;
    let statMax = 0;
    let nonZeroStats = 0;
    for (const st of STATS) {
      const v = it.stats?.[st];
      if (!Number.isInteger(v) || v < 0) err('ITEM', `item ${it.key} invalid stats.${st}=${v}`);
      else {
        statSum += v;
        if (v > statMax) statMax = v;
        if (v > 0) nonZeroStats++;
      }
    }
    const b = budgets[it.tier];
    if (b) {
      if (statMax > b.maxSingle) err('ITEM', `item ${it.key} (${it.tier}) max stat +${statMax} exceeds budget +${b.maxSingle}`);
      if (statSum > b.maxTotal) err('ITEM', `item ${it.key} (${it.tier}) stat total +${statSum} exceeds budget +${b.maxTotal}`);
    }

    if (it.system === 'standard') {
      if (it.tier !== 'standard') err('ITEM', `standard item ${it.key} must have tier="standard"`);
      if (it.slot !== 'weapon' && it.slot !== 'armor') err('ITEM', `standard item ${it.key} slot must be weapon|armor`);
      if (it.ownerType !== 'shop' || it.ownerTarget !== null) err('ITEM', `standard item ${it.key} must be ownerType="shop", ownerTarget=null`);
      if (!Number.isInteger(it.price) || it.price <= 0) err('ITEM', `standard item ${it.key} must have price > 0`);
      if (it.slot === 'weapon' && (nonZeroStats !== 1 || (it.stats?.war ?? 0) !== statSum)) {
        err('ITEM', `standard weapon ${it.key} must be single-stat war only`);
      }
    } else if (it.system === 'artifact') {
      if (it.tier === 'standard') err('ITEM', `artifact ${it.key} cannot have tier="standard"`);
      if (it.ownerType === 'shop') err('ITEM', `artifact ${it.key} cannot be ownerType="shop"`);
      if (it.price !== 0) err('ITEM', `artifact ${it.key} must have price=0`);
      if (it.ownerType === 'officer') {
        const off = offIdx.byId.get(it.ownerTarget);
        if (!off) err('REF', `artifact ${it.key} references missing officer ${it.ownerTarget}`);
        else {
          const slotKey = `${off.id}:${it.slot}`;
          if (officerSlotOccupied.has(slotKey)) {
            err('ITEM', `officer ${off.key} holds duplicate ${it.slot} artifacts: ${officerSlotOccupied.get(slotKey)} and ${it.key}`);
          } else {
            officerSlotOccupied.set(slotKey, it.key);
          }
        }
      } else if (it.ownerType === 'vault' || it.ownerType === 'hidden_city') {
        if (!cityIdx.byId.has(it.ownerTarget)) {
          err('REF', `artifact ${it.key} references missing city ${it.ownerTarget}`);
        }
      }
    }

    for (const lid of it.legacyIds ?? []) {
      if (!Number.isInteger(lid) || lid < 0 || lid > 31) {
        err('ITEM', `item ${it.key} invalid legacyId ${lid}`);
      } else if (legacyEquipSeen.has(lid)) {
        err('ITEM', `duplicate legacy equipment id ${lid} on ${legacyEquipSeen.get(lid)} and ${it.key}`);
      } else {
        legacyEquipSeen.set(lid, it.key);
      }
    }
  }

  for (let lid = 0; lid < 32; lid++) {
    if (!legacyEquipSeen.has(lid)) err('ITEM', `classic equipment id ${lid} is not mapped by any reboot item`);
  }

  // 11. Scenario consistency (factions, cityControl, startingOfficers, autoJoinQueue, startingItems)
  if (scenario.ruleset !== 'reboot' || scenario.schemaVersion !== 1) {
    err('SCENARIO', `scenario metadata mismatch: ruleset=${scenario.ruleset}, schemaVersion=${scenario.schemaVersion}`);
  }
  if (scenario.rules?.totalOfficers !== officers.length) {
    err('SCENARIO', `scenario.rules.totalOfficers=${scenario.rules?.totalOfficers} != ${officers.length}`);
  }
  const expectedFailLine = Math.max(meta.talentFailureFloor ?? 30, Math.floor(officers.length * (meta.talentFailureRatio ?? 0.12)));
  if (scenario.rules?.talentFailureThreshold !== expectedFailLine) {
    err('SCENARIO', `scenario.rules.talentFailureThreshold=${scenario.rules?.talentFailureThreshold} != ${expectedFailLine}`);
  }
  if (!Array.isArray(scenario.factions) || scenario.factions.length !== factions.length) {
    err('SCENARIO', `scenario.factions count ${scenario.factions?.length} != ${factions.length}`);
  } else {
    for (const sf of scenario.factions) {
      const f = facIdx.byId.get(sf.id);
      if (!f || f.key !== sf.key || f.ruler !== sf.ruler || f.capital !== sf.capital) {
        err('SCENARIO', `scenario.factions mismatch for id=${sf.id}`);
      }
    }
  }
  if (!Array.isArray(scenario.cityControl) || scenario.cityControl.length !== cities.length) {
    err('SCENARIO', `scenario.cityControl count ${scenario.cityControl?.length} != ${cities.length}`);
  } else {
    for (const sc of scenario.cityControl) {
      const c = cityIdx.byId.get(sc.cityId);
      if (!c || c.key !== sc.cityKey || c.init.faction !== sc.faction || Boolean(c.isPass) !== Boolean(sc.isPass)) {
        err('SCENARIO', `scenario.cityControl mismatch for cityId=${sc.cityId}`);
      }
    }
  }
  const expectedStarting = officers.filter((o) => o.entryMode === 'starting');
  if (!Array.isArray(scenario.startingOfficers) || scenario.startingOfficers.length !== expectedStarting.length) {
    err('SCENARIO', `scenario.startingOfficers count ${scenario.startingOfficers?.length} != ${expectedStarting.length}`);
  } else {
    for (const so of scenario.startingOfficers) {
      const o = offIdx.byId.get(so.officerId);
      if (!o || o.key !== so.key || o.initFaction !== so.faction || o.initCity !== so.city || o.initTroopCap !== so.troopCap) {
        err('SCENARIO', `scenario.startingOfficers mismatch for officerId=${so.officerId}`);
      }
    }
  }
  const expectedAutoJoin = officers.filter((o) => o.entryMode === 'auto_join');
  if (!Array.isArray(scenario.autoJoinQueue) || scenario.autoJoinQueue.length !== expectedAutoJoin.length) {
    err('SCENARIO', `scenario.autoJoinQueue count ${scenario.autoJoinQueue?.length} != ${expectedAutoJoin.length}`);
  } else {
    for (const aj of scenario.autoJoinQueue) {
      const o = offIdx.byId.get(aj.officerId);
      if (!o || o.key !== aj.key || o.initFaction !== aj.faction || o.appearYear !== aj.appearYear) {
        err('SCENARIO', `scenario.autoJoinQueue mismatch for officerId=${aj.officerId}`);
      }
    }
  }
  if (Array.isArray(scenario.startingItems)) {
    const seenArtIds = new Set();
    const expectedArtifacts = items.filter((it) => it.system === 'artifact');
    for (const si of scenario.startingItems) {
      if (seenArtIds.has(si.itemId)) {
        err('ITEM', `duplicate artifact ownership in scenario.startingItems for itemId=${si.itemId} (${si.key})`);
      }
      seenArtIds.add(si.itemId);
      const it = itemIdx.byId.get(si.itemId);
      if (!it) err('REF', `scenario.startingItems references missing item ${si.itemId}`);
      else if (it.ownerType !== si.ownerType || it.ownerTarget !== si.ownerTarget) {
        err('SCENARIO', `scenario.startingItems mismatch for ${it.key}`);
      }
    }
    if (seenArtIds.size !== expectedArtifacts.length) {
      err('ITEM', `scenario.startingItems covers ${seenArtIds.size}/${expectedArtifacts.length} artifacts`);
    }
  } else {
    err('SCENARIO', 'scenario.startingItems must be an array');
  }

  // 12. Missing art manifest checks (real numeric equip icon IDs from assets/ai/icon/equip/index.json)
  const expectedAddedCount = officers.filter((o) => o.source === 'added').length;
  const expectedMissingArts = items.filter((it) => it.system === 'artifact' && (it.legacyIds?.length ?? 0) === 0).length;
  if ((missingArt.officers?.length ?? 0) !== expectedAddedCount) {
    err('SCHEMA', `missing-art-manifest officers=${missingArt.officers?.length} != ${expectedAddedCount}`);
  }
  if ((missingArt.passes?.length ?? 0) !== passes.length) {
    err('SCHEMA', `missing-art-manifest passes=${missingArt.passes?.length} != ${passes.length}`);
  }
  if ((missingArt.artifacts?.length ?? 0) !== expectedMissingArts) {
    err('SCHEMA', `missing-art-manifest artifacts=${missingArt.artifacts?.length} != ${expectedMissingArts}`);
  }
  for (const ma of missingArt.artifacts ?? []) {
    const m = EQUIP_ICON_RE.exec(ma.fallbackIcon ?? '');
    if (!m || !VALID_EQUIP_ICON_IDS.has(Number(m[1]))) {
      err('SCHEMA', `missing-art-manifest artifact ${ma.key} fallbackIcon "${ma.fallbackIcon}" does not exist in assets/ai/icon/equip/index.json`);
    }
  }
  if (missingArt.summary) {
    if (missingArt.summary.addedOfficers !== expectedAddedCount
      || missingArt.summary.passes !== passes.length
      || missingArt.summary.artifacts !== expectedMissingArts
      || missingArt.summary.totalMissing !== expectedAddedCount + passes.length + expectedMissingArts) {
      err('SCHEMA', 'missing-art-manifest summary counts disagree with array lengths');
    }
  } else {
    err('SCHEMA', 'missing-art-manifest missing summary block');
  }

  // 13. Tri-lingual locale verification
  if (!localeTables || typeof localeTables !== 'object') {
    err('LOCALE', 'localeTables not provided');
  } else {
    for (const loc of REBOOT_LOCALES) {
      if (!localeTables[loc]) { err('LOCALE', `missing locale group "${loc}"`); continue; }
      for (const ns of REBOOT_NAMESPACES) {
        const tbl = localeTables[loc][ns];
        if (!tbl || typeof tbl !== 'object') {
          err('LOCALE', `missing locale table ${loc}/${ns}.json`);
          continue;
        }
        for (const [k, v] of Object.entries(tbl)) {
          if (!k.startsWith(`${ns}.`)) err('LOCALE', `${loc}/${ns}.json key "${k}" does not start with "${ns}."`);
          if (typeof v !== 'string' || v.trim() === '') err('LOCALE', `${loc}/${ns}.json key "${k}" has empty value`);
          if (loc === 'en' && typeof v === 'string' && CJK.test(v)) {
            err('LOCALE', `en/${ns}.json key "${k}" contains CJK/full-width char: "${v}"`);
          }
        }
      }
    }

    // Key parity across zh-Hans / en / ja
    for (const ns of REBOOT_NAMESPACES) {
      const zh = localeTables['zh-Hans']?.[ns];
      if (!zh) continue;
      for (const loc of ['en', 'ja']) {
        const tbl = localeTables[loc]?.[ns];
        if (!tbl) continue;
        for (const k of Object.keys(zh)) {
          if (!Object.hasOwn(tbl, k)) err('LOCALE', `${loc}/${ns}.json missing key "${k}"`);
        }
        for (const k of Object.keys(tbl)) {
          if (!Object.hasOwn(zh, k)) err('LOCALE', `${loc}/${ns}.json has orphan key "${k}" absent from zh-Hans`);
        }
      }
    }

    // Required symbol coverage in all 3 locales
    const requiredSymbols = [
      ['reboot_provinces', provinces.map((p) => p.key)],
      ['reboot_cities', cities.map((c) => c.key)],
      ['reboot_factions', factions.map((f) => f.key)],
      ['reboot_officers', officers.map((o) => o.key)],
      ['reboot_items', items.map((it) => it.key)],
      ['reboot_offices', (meta.officeRanks ?? []).map((r) => r.rankKey)],
      ['reboot_item_effects', [...effectKeysUsed]],
      ['reboot_relations', [...new Set(relations.map((r) => r.type))]],
      ['reboot_scenarios', [scenario.id]],
    ];
    for (const [ns, keys] of requiredSymbols) {
      for (const loc of REBOOT_LOCALES) {
        const tbl = localeTables[loc]?.[ns];
        if (!tbl) continue;
        for (const sym of keys) {
          const fullKey = `${ns}.${sym}`;
          if (!Object.hasOwn(tbl, fullKey) || !tbl[fullKey]) {
            err('LOCALE', `${loc}/${ns}.json missing required symbol "${fullKey}"`);
          }
        }
      }
    }
  }

  const stats = {
    provinces: provinces.length,
    cities: cities.length,
    formalCities: cities.filter((c) => !c.isPass).length,
    passes: passes.length,
    factions: factions.length,
    officers: officers.length,
    migratedOfficers: officers.filter((o) => o.source === 'migrated').length,
    addedOfficers: officers.filter((o) => o.source === 'added').length,
    items: items.length,
    standardItems: items.filter((it) => it.system === 'standard').length,
    artifacts: items.filter((it) => it.system === 'artifact').length,
    legacyEquipMapped: legacyEquipSeen.size,
    relations: relations.length,
    countAS56,
    countAS34,
  };

  return { ok: errors.length === 0, errors, warnings, stats };
}

// ---------- Built-in negative mutation self-test ----------
const clone = (x) => JSON.parse(JSON.stringify(x));

export function runSelfTest(bundle, localeTables) {
  const cases = [
    {
      name: 'duplicate-artifact-owner',
      expectTag: '[ITEM]',
      mutate: (b) => {
        const art = b.items.find((it) => it.system === 'artifact' && it.slot === 'weapon' && it.ownerType === 'hidden_city');
        const lubu = b.officers.find((o) => o.key === 'lv_bu');
        art.ownerType = 'officer';
        art.ownerTarget = lubu.id;
      },
    },
    {
      name: 'duplicate-scenario-artifact',
      expectTag: '[ITEM]',
      mutate: (b) => {
        b.scenario.startingItems.push({ ...b.scenario.startingItems[0] });
      },
    },
    {
      name: 'isolated-city',
      expectTag: '[ROAD]',
      mutate: (b) => {
        const target = b.cities[5]; // liao_dong
        for (const c of b.cities) c.roads = c.roads.filter((id) => id !== target.id);
        target.roads = [];
      },
    },
    {
      name: 'asymmetric-road',
      expectTag: '[ROAD]',
      mutate: (b) => {
        b.cities[0].roads = b.cities[0].roads.slice(1);
      },
    },
    {
      name: 'over-quota-office',
      expectTag: '[OFFICE]',
      mutate: (b) => {
        // Liu Bei (1 formal city) already has 2 colonels; promote Zhang Fei to colonel (3 > quota 2)
        const zf = b.officers.find((o) => o.key === 'zhang_fei');
        zf.initOfficeRank = 1;
        zf.initTroopCap = computeTroopCap(b.meta, 1, zf.base.lead);
      },
    },
    {
      name: 'missing-english-locale',
      expectTag: '[LOCALE]',
      mutate: (_b, loc) => {
        delete loc.en.reboot_officers['reboot_officers.cao_cao'];
      },
    },
    {
      name: 'base-stat-exceeds-qualcap',
      expectTag: '[OFFICER]',
      mutate: (b) => {
        b.officers[0].qual.war = 'D'; // cap 90, base war is 96
      },
    },
    {
      name: 'garrison-overflow',
      expectTag: '[GARRISON]',
      mutate: (b) => {
        const pass = b.cities.find((c) => c.isPass && c.init.faction === 0);
        // Move 9 starting officers of Dong Zhuo into one pass (> 8 pass cap)
        let moved = 0;
        for (const o of b.officers) {
          if (o.entryMode === 'starting' && o.initFaction === 0 && moved < 9) {
            o.initCity = pass.id;
            moved++;
          }
        }
      },
    },
    {
      name: 'cjk-in-data-json',
      expectTag: '[CJK]',
      mutate: (b) => {
        b.scenario.note = '\u6d4b\u8bd5';
      },
    },
    {
      name: 'item-budget-overflow',
      expectTag: '[ITEM]',
      mutate: (b) => {
        const fine = b.items.find((it) => it.tier === 'fine');
        fine.stats.war = 25;
      },
    },
  ];

  const failures = [];
  const passed = [];
  for (const tc of cases) {
    const b = clone(bundle);
    const l = clone(localeTables);
    tc.mutate(b, l);
    const res = validateRebootData(b, l);
    const hit = !res.ok && res.errors.some((e) => e.includes(tc.expectTag));
    if (hit) passed.push(tc.name);
    else failures.push(`${tc.name}: expected ${tc.expectTag} failure, got ok=${res.ok} errors=${JSON.stringify(res.errors)}`);
  }
  return { ok: failures.length === 0, passed, failures };
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  const bundle = loadRebootData();
  const localeTables = loadRebootLocales();
  const res = validateRebootData(bundle, localeTables);
  if (!res.ok) {
    console.error(`check_reboot_data FAILED (${res.errors.length} error(s)):`);
    for (const e of res.errors) console.error(`  - ${e}`);
    process.exit(1);
  }
  const s = res.stats;
  console.log(
    `check_reboot_data OK: ${s.provinces} provinces, ${s.cities} cities (${s.formalCities} formal + ${s.passes} passes), `
    + `${s.factions} factions, ${s.officers} officers (${s.migratedOfficers} migrated + ${s.addedOfficers} added, `
    + `5-6 A/S=${s.countAS56}, 3-4 A/S=${s.countAS34}), ${s.items} items (${s.standardItems} std + ${s.artifacts} artifacts, `
    + `${s.legacyEquipMapped}/32 legacy), ${s.relations} relations, tri-lingual locales OK.`,
  );

  if (process.argv.includes('--self-test')) {
    const st = runSelfTest(bundle, localeTables);
    if (!st.ok) {
      console.error(`check_reboot_data --self-test FAILED:`);
      for (const f of st.failures) console.error(`  - ${f}`);
      process.exit(1);
    }
    console.log(`check_reboot_data --self-test OK: ${st.passed.length}/${st.passed.length} negative mutations caught (${st.passed.join(', ')}).`);
  }
}

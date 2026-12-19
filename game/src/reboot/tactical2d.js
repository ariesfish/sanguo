// Pure-2D 16x10 Grid Tactical Skirmish View & Console (#17 [T-017]).
// Drives src/core/reboot/tactical.js & field_ai.js using 2D Canvas, troop/officer sprite strips,
// standing orders, formation switches, tactics with probability preview, and off-field bond aid.
// Zero three.js, zero WebGL, zero classic modules, zero CJK literals, zero innerHTML.
import { t, has } from '../core/i18n.js';
import { clamp, NONE } from '../core/reboot/ruleset.js';
import { MAX_HP, effStat } from '../core/reboot/officer.js';
import {
  TACTICAL_W,
  TACTICAL_H,
  TACTICAL_TILE,
  UNIT_KINDS,
  STANDING_ORDERS,
  FORMATIONS,
  FORMATION_BY_ID,
  FORMATION_SWITCH_TP_COST,
  FORMATION_SWITCH_COOLDOWN,
  MAX_FORMATION_SWITCHES,
  getLiveTacticalUnits,
  getSideSquadTroops,
  setInitialFormation,
  switchFormation,
  setStandingOrder,
  listAvailableTactics,
  previewTactic,
  useTactic,
  triggerBondSupport,
  stepTactical,
  resolveTacticalDuel,
  runTacticalAuto,
  getTacticalSummary,
  settleTacticalBattle,
} from '../core/reboot/tactical.js';
import { TERRAIN_NAMES } from '../core/reboot/field.js';
import {
  chooseInitialFormation,
  chooseTacticalAiDecisions,
} from '../core/reboot/field_ai.js';
import { runDuelAuto, getOfficerWeaponClass } from '../core/reboot/duel.js';
import {
  h,
  clearNode,
  ensureRebootCss,
  formatNum,
  getOfficerById,
  getFactionById,
  officerName,
  relationName,
  officerPortraitId,
  officerAvatar,
  createToastHost,
  createModalManager,
  registerOfficerPortraits,
  formatCoreError,
} from './ui/dom.js';

const TAC2D_CSS_HREF = 'src/reboot/tactical2d.css';
const WARGROUND_DIR = 'assets/ai/warground/';
const TACTICAL_DIR = 'assets/ai/tactical/';
const TROOPS_DIR = 'assets/ai/sprites/troops/';
const OFFICERS_DIR = 'assets/ai/sprites/officers/';
const DUEL_SPRITES_DIR = 'assets/ai/sprites/duel/';
const SPRITES_DIR = 'assets/ai/sprites/';
const FIG_SCALE = Object.freeze({ inf: 1.22, arc: 1.06, cav: 1.28, gen: 1.48 });
const SPEED_STEPS = Object.freeze([1, 2, 4]);
const SPEED_INTERVAL_MS = Object.freeze({ 1: 260, 2: 120, 4: 40 });
const NON_SIEGE_FORMATIONS = Object.freeze(FORMATIONS.filter((f) => !f.siegeOnly));

function ensureTacCss(doc) {
  if (!doc?.head) return;
  const existing = doc.head.querySelector?.(`link[href="${TAC2D_CSS_HREF}"]`)
    ?? (Array.isArray(doc.head.children)
      ? doc.head.children.find((n) => String(n.tagName ?? '').toLowerCase() === 'link' && n.getAttribute?.('href') === TAC2D_CSS_HREF)
      : null);
  if (existing) return;
  const link = doc.createElement('link');
  link.setAttribute('rel', 'stylesheet');
  link.setAttribute('href', TAC2D_CSS_HREF);
  doc.head.appendChild(link);
}

function loadOptionalImage(src, win) {
  if (!win || typeof win.Image !== 'function') return Promise.resolve(null);
  return new Promise((resolve) => {
    const img = new win.Image();
    img.decoding = 'async';
    img.onload = () => resolve(img.naturalWidth > 0 ? img : null);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

function loadOptionalJson(url, fetchJson, win) {
  if (typeof fetchJson === 'function') {
    return Promise.resolve().then(() => fetchJson(url)).catch(() => null);
  }
  if (typeof win?.fetch === 'function') {
    return win.fetch(url, { cache: 'force-cache' })
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null);
  }
  return Promise.resolve(null);
}

function reasonLabel(rawReason) {
  const map = {
    annihilated: 'reason_annihilated',
    capture: 'reason_capture',
    duel_kill: 'reason_duel_kill',
    defect: 'reason_defect',
    general_fell: 'reason_general_slain',
    morale_rout: 'reason_rout',
    parley: 'reason_parley',
    pursuit_kill: 'reason_pursuit_kill',
    retreat: 'reason_retreat',
    round_limit: 'reason_timeout',
  };
  const key = `reboot_tactical2d.${map[rawReason] ?? 'reason_general_slain'}`;
  return has(key) ? t(key) : String(rawReason ?? '-');
}

function formatTacError(res) {
  const code = res?.code ?? 'unknown';
  if (code === 'switch_limit_reached') return t('reboot_tactical2d.switch_used');
  return formatCoreError(res);
}

function extractSurname(off, fallbackKey) {
  const full = String(officerName(off ?? fallbackKey) ?? '').trim();
  if (!full) return '?';
  if (/^[A-Za-z]/.test(full)) return (full.split(/\s+/)[0] || full).slice(0, 3);
  return [...full][0] ?? '?';
}

const assetCache = new Map();

function loadTacticalAssets({
  win = globalThis.window,
  fetchJson = null,
  proceduralOnly = false,
  pidList = [],
  pidA = null,
  pidD = null,
  weaponA = 'sword',
  weaponD = 'sword',
} = {}) {
  const cacheKey = `${proceduralOnly ? 'p' : 'r'}|${pidList.slice().sort().join(',')}|${pidA}|${pidD}|${weaponA}|${weaponD}`;
  if (assetCache.has(cacheKey)) return assetCache.get(cacheKey);

  if (proceduralOnly || typeof win?.Image !== 'function') {
    const empty = Promise.resolve({ ready: false, tiles: {}, fx: {}, troops: {}, officers: {}, genStrips: {} });
    assetCache.set(cacheKey, empty);
    return empty;
  }

  const tileNames = ['grass', 'dirt', 'sand', 'hilltop', 'forest-floor', 'water', 'snow', 'paving'];
  const fxNames = ['wall-top', 'wall-face', 'blast-burst', 'blast-scorch'];
  const promise = Promise.all([
    loadOptionalJson(`${TROOPS_DIR}index.json`, fetchJson, win),
    loadOptionalJson(`${TROOPS_DIR}looks.json`, fetchJson, win),
    loadOptionalJson(`${OFFICERS_DIR}index.json`, fetchJson, win),
    loadOptionalJson(`${DUEL_SPRITES_DIR}index.json`, fetchJson, win),
    Promise.all(tileNames.map((n) => loadOptionalImage(`${WARGROUND_DIR}${n}.webp`, win))),
    Promise.all(fxNames.map((n) => loadOptionalImage(`${TACTICAL_DIR}${n}.webp`, win))),
    loadOptionalImage(`${SPRITES_DIR}attacker-general.png`, win),
    loadOptionalImage(`${SPRITES_DIR}defender-general.png`, win),
  ]).then(async ([troopIdx, troopLooks, offIdx, duelIdx, tileImgs, fxImgs, genAImg, genDImg]) => {
    const availTroops = new Set([...(Array.isArray(troopIdx) ? troopIdx : []), ...(Array.isArray(troopLooks) ? troopLooks : [])]);
    const availOfficers = new Set(Array.isArray(offIdx) ? offIdx.map(Number) : []);
    const availDuel = new Set(Array.isArray(duelIdx) ? duelIdx.map(String) : []);

    const wantedTroops = [
      'attacker-soldier', 'attacker-soldier-v2',
      'attacker-archer', 'attacker-archer-v2',
      'attacker-cavalry', 'attacker-cavalry-v2',
      'attacker-hillman', 'attacker-hillman-v2',
      'defender-soldier', 'defender-soldier-v2',
      'defender-archer', 'defender-archer-v2',
      'defender-cavalry', 'defender-cavalry-v2',
      'defender-hillman', 'defender-hillman-v2',
    ].filter((name) => availTroops.has(name));

    const wantedPids = [...new Set(pidList.filter((id) => availOfficers.has(Number(id))))];

    const pickDuelKey = (pid, sideKey, wpn) => {
      if (pid != null && availDuel.has(String(pid))) return String(pid);
      const prefix = sideKey === 'a' ? 'attacker' : 'defender';
      if (wpn === 'spear' && availDuel.has(`${prefix}-spear`)) return `${prefix}-spear`;
      if (wpn === 'sword' && availDuel.has(`${prefix}-sword`)) return `${prefix}-sword`;
      return availDuel.has(prefix) ? prefix : null;
    };
    const keyDuelA = pickDuelKey(pidA, 'a', weaponA);
    const keyDuelD = pickDuelKey(pidD, 'd', weaponD);

    const loadDuelStrip = async (key) => {
      if (!key) return null;
      const [img, meta] = await Promise.all([
        loadOptionalImage(`${DUEL_SPRITES_DIR}${key}.png`, win),
        loadOptionalJson(`${DUEL_SPRITES_DIR}${key}.json`, fetchJson, win),
      ]);
      return img && meta ? { img, meta } : null;
    };

    const [troopPairs, offImgs, duelStripA, duelStripD] = await Promise.all([
      Promise.all(wantedTroops.map(async (name) => {
        const [img, meta] = await Promise.all([
          loadOptionalImage(`${TROOPS_DIR}${name}.png`, win),
          loadOptionalJson(`${TROOPS_DIR}${name}.json`, fetchJson, win),
        ]);
        return [name, img && meta ? { img, meta } : null];
      })),
      Promise.all(wantedPids.map((id) => loadOptionalImage(`${OFFICERS_DIR}${id}.png`, win))),
      loadDuelStrip(keyDuelA),
      loadDuelStrip(keyDuelD),
    ]);

    const tiles = {};
    tileNames.forEach((n, i) => { if (tileImgs[i]) tiles[n] = tileImgs[i]; });
    const fx = {};
    fxNames.forEach((n, i) => { if (fxImgs[i]) fx[n] = fxImgs[i]; });
    const troops = {};
    for (const [k, val] of troopPairs) if (val) troops[k] = val;
    const officers = {
      defaultA: genAImg,
      defaultD: genDImg,
    };
    wantedPids.forEach((id, i) => { if (offImgs[i]) officers[Number(id)] = offImgs[i]; });
    const genStrips = {
      a: duelStripA,
      d: duelStripD,
    };

    return { ready: true, tiles, fx, troops, officers, genStrips };
  });

  assetCache.set(cacheKey, promise);
  return promise;
}

export function createTactical2d({
  stageEl,
  rootEl,
  campaign,
  shell = null,
  doc = globalThis.document,
  win = globalThis.window ?? globalThis,
  fetchJson = null,
  params = {},
  data = null,
} = {}) {
  const g = campaign;
  const tactical = params?.tactical;
  const field = params?.field ?? null;
  if (!tactical || !tactical.map?.grid) {
    throw new Error('createTactical2d requires params.tactical');
  }
  if (!tactical._g && g) {
    Object.defineProperty(tactical, '_g', {
      value: g,
      writable: true,
      enumerable: false,
      configurable: true,
    });
  }

  registerOfficerPortraits(data?.officers);
  ensureRebootCss(doc);
  ensureTacCss(doc);

  const rawFieldSide = params?.humanSide ?? tactical.humanSide ?? 'a';
  const mySide = rawFieldSide === 'def' || rawFieldSide === 'd' ? 'd' : 'a';
  const aiSide = mySide === 'a' ? 'd' : 'a';
  tactical.humanSide = mySide;

  let phase = tactical.over ? 'over' : (params?.resume ? 'running' : 'setup');
  let paused = false;
  let autoMode = false;
  let speedIdx = 0;
  let orderScope = 'all';
  let stepAccumMs = 0;
  let aiDecisionRound = 0;
  let timeSec = 0;
  let lastFrameTs = 0;
  let destroyed = false;
  let rafId = null;
  let bondBannerText = null;
  let bondBannerAge = 0;

  // Prepare canvas inside stageEl
  clearNode(stageEl);
  const cv = doc.createElement('canvas');
  cv.className = 'rb-tac-canvas';
  cv.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;display:block;touch-action:none;';
  cv.setAttribute('data-tactical2d-canvas', 'true');
  cv.setAttribute('aria-label', t('reboot_tactical2d.aria_board'));
  stageEl.appendChild(cv);
  const ctx = cv.getContext?.('2d') ?? null;

  const wsRoot = h(doc, 'div', {
    class: 'rb-ws rb-tac-ws',
    'data-reboot-screen': 'tactical',
    'data-tactical2d': 'true',
    'data-human-side': mySide,
  });
  clearNode(rootEl);
  rootEl.appendChild(wsRoot);

  const topbar = h(doc, 'header', { class: 'rb-surface rb-tac-topbar', 'data-tac-topbar': 'true' });
  const bondBanner = h(doc, 'div', { class: 'rb-tac-bond-banner', 'data-tac-bond-banner': 'true', hidden: true });
  const bottomBar = h(doc, 'footer', { class: 'rb-surface rb-tac-bottom', 'data-tac-bottom': 'true' });
  wsRoot.appendChild(topbar);
  wsRoot.appendChild(bondBanner);
  wsRoot.appendChild(bottomBar);

  const toast = createToastHost(doc, wsRoot);
  const modals = createModalManager(doc, wsRoot, win);

  // Visual interpolation & VFX state
  const unitVisual = new Map();
  const projectiles = [];
  const slashes = [];
  const blasts = [];
  const popups = [];

  for (const u of tactical.units) {
    unitVisual.set(u.id, { vx: u.x, vy: u.y, lungeX: 0, lungeY: 0, hurtAge: 0, strikeAge: 0 });
  }

  const offA = getOfficerById(g, tactical.side.a.officerId);
  const offD = getOfficerById(g, tactical.side.d.officerId);
  const pidA = officerPortraitId(offA);
  const pidD = officerPortraitId(offD);
  const pidList = [pidA, pidD].filter((id) => id != null);
  const weaponA = getOfficerWeaponClass(g, offA);
  const weaponD = getOfficerWeaponClass(g, offD);
  let assets = { ready: false, tiles: {}, fx: {}, troops: {}, officers: {}, genStrips: {} };
  loadTacticalAssets({
    win,
    fetchJson,
    proceduralOnly: Boolean(params?.proceduralOnly),
    pidList,
    pidA,
    pidD,
    weaponA,
    weaponD,
  }).then((loaded) => {
    if (!destroyed) assets = loaded;
  });

  function syncVisualUnits() {
    for (const u of tactical.units) {
      if (!unitVisual.has(u.id)) {
        unitVisual.set(u.id, { vx: u.x, vy: u.y, lungeX: 0, lungeY: 0, hurtAge: 0, strikeAge: 0 });
      }
    }
  }

  function pushPopup(x, y, text, color = '#ffe588') {
    popups.push({ x, y, text: String(text), color, age: 0, ttl: 0.95 });
  }

  function emitBondBanner(allyName, relType, moraleDelta, tpGain) {
    bondBannerText = t('reboot_tactical2d.bond_banner', {
      ally: allyName,
      rel: relationName(relType),
      morale: moraleDelta,
      tp: tpGain,
    });
    bondBannerAge = 0;
    renderBondBanner();
  }

  function recordStepVfx(ev) {
    if (!ev) return;
    syncVisualUnits();
    if (ev.type === 'attack') {
      const atk = tactical.units.find((u) => u.id === ev.attackerId);
      const tgt = tactical.units.find((u) => u.id === ev.targetId);
      if (atk) {
        const av = unitVisual.get(atk.id);
        if (av) {
          av.strikeAge = 0.28;
          if (tgt && !ev.ranged) {
            const dx = Math.sign(tgt.x - atk.x);
            const dy = Math.sign(tgt.y - atk.y);
            av.lungeX = dx * 0.36;
            av.lungeY = dy * 0.36;
          }
        }
      }
      if (tgt) {
        const tv = unitVisual.get(tgt.id);
        if (tv) tv.hurtAge = 0.26;
        pushPopup(tgt.x, tgt.y - 0.3, `${ev.crit ? '!' : ''}-${ev.dmg}`, ev.crit ? '#ffe168' : '#ff8a70');
      }
      if (atk && tgt) {
        if (ev.ranged) {
          projectiles.push({
            fx: atk.x,
            fy: atk.y,
            tx: tgt.x,
            ty: tgt.y,
            fire: Boolean(ev.fire),
            age: 0,
            ttl: 0.24,
          });
        } else {
          slashes.push({ x: tgt.x, y: tgt.y, color: ev.crit ? '#ffe168' : '#fff0cb', age: 0, ttl: 0.22 });
        }
      }
    } else if (ev.type === 'tactic') {
      if (ev.tacticId === 'blast' && Array.isArray(ev.center)) {
        blasts.push({ x: ev.center[0], y: ev.center[1], age: 0, ttl: 0.55 });
        for (const hInfo of ev.hits ?? []) {
          const tu = tactical.units.find((u) => u.id === hInfo.unitId);
          if (tu) pushPopup(tu.x, tu.y - 0.3, `-${hInfo.dmg}`, '#ff9456');
        }
      } else {
        const gu = tactical.units.find((u) => u.side === ev.side && u.kind === 'gen');
        if (gu) pushPopup(gu.x, gu.y - 0.4, t(`reboot_tactical2d.tactic_${ev.tacticId}`), ev.hit ? '#ffe588' : '#a8a090');
      }
    } else if (ev.type === 'bond_support') {
      const allyOff = ev.ally ? getOfficerById(g, ev.ally.officerId) : null;
      const aName = allyOff ? officerName(allyOff) : (ev.ally?.officerKey ?? '');
      emitBondBanner(aName, ev.relationType ?? ev.ally?.type ?? 'comrade', ev.moraleDelta ?? 10, ev.tpGain ?? 3);
    }
  }

  function tileImageKeyForCell(tileId, terrainName, season) {
    if (tileId === TACTICAL_TILE.mountain) return 'hilltop';
    if (tileId === TACTICAL_TILE.deep || tileId === TACTICAL_TILE.shallow) return 'water';
    if (tileId === TACTICAL_TILE.obstacle) return terrainName === 'sand' ? 'hilltop' : 'forest-floor';
    if (tileId === TACTICAL_TILE.castleWall) return 'paving';
    if (season === 'winter') return 'snow';
    if (terrainName === 'sand') return 'sand';
    if (terrainName === 'forest') return 'forest-floor';
    if (terrainName === 'mountain') return 'dirt';
    return 'grass';
  }

  let viewW = 1280;
  let viewH = 720;
  let dpr = 1;
  let box = { x: 24, y: 68, w: 1232, h: 580, cw: 77, ch: 58 };

  function updateMetrics() {
    viewW = Math.max(320, stageEl?.clientWidth || win?.innerWidth || 1280);
    viewH = Math.max(240, stageEl?.clientHeight || win?.innerHeight || 720);
    dpr = clamp(win?.devicePixelRatio ?? 1, 1, 2);
    const tw = Math.round(viewW * dpr);
    const th = Math.round(viewH * dpr);
    if (cv.width !== tw || cv.height !== th) {
      cv.width = tw;
      cv.height = th;
    }
    const isPhone = Boolean(doc?.body?.classList?.contains?.('phone')) || viewH <= 480;
    const topPad = isPhone ? 52 : 66;
    const botPad = isPhone ? 58 : 72;
    const sidePad = isPhone ? 8 : 14;
    const availW = Math.max(160, viewW - sidePad * 2);
    const availH = Math.max(120, viewH - topPad - botPad);
    const maxCw = Math.max(14, Math.floor(availW / TACTICAL_W));
    const maxCh = Math.max(14, Math.floor(availH / TACTICAL_H));
    const ch = Math.min(maxCh, maxCw);
    const cw = Math.min(maxCw, Math.round(ch * 1.32));
    const bw = cw * TACTICAL_W;
    const bh = ch * TACTICAL_H;
    box = {
      x: Math.round((viewW - bw) * 0.5),
      y: Math.round(topPad + (availH - bh) * 0.5),
      w: bw,
      h: bh,
      cw,
      ch,
    };
  }

  function pickStripForUnit(u) {
    const sidePrefix = u.side === 'a' ? 'attacker' : 'defender';
    const S = tactical.side[u.side];
    if (u.kind === 'gen') {
      const strip = assets.genStrips?.[u.side];
      if (strip?.img && strip?.meta) return strip;
      const off = u.side === 'a' ? offA : offD;
      const pid = officerPortraitId(off);
      const img = (pid != null && assets.officers[pid]) || (u.side === 'a' ? assets.officers.defaultA : assets.officers.defaultD);
      return img ? { img, single: true } : null;
    }
    let role = 'soldier';
    if (u.kind === 'arc') role = 'archer';
    else if (u.kind === 'cav') role = 'cavalry';
    else if (S?.army === 'mountain' && assets.troops[`${sidePrefix}-hillman`]) role = 'hillman';

    const v1 = assets.troops[`${sidePrefix}-${role}`] ?? assets.troops[`${sidePrefix}-soldier`] ?? null;
    const v2 = assets.troops[`${sidePrefix}-${role}-v2`] ?? null;
    return (u.idx % 2 === 1 && v2) ? v2 : v1;
  }

  function pickFrameIndex(strip, u, uv) {
    const frames = strip?.meta?.frames;
    if (!Array.isArray(frames) || frames.length === 0) return 0;
    const findIdx = (names) => {
      for (const n of names) {
        const i = frames.indexOf(n);
        if (i >= 0) return i;
      }
      return 0;
    };
    if (uv && uv.hurtAge > 0) return findIdx(['hurt', 'hit_light', 'stagger']);
    if (uv && uv.strikeAge > 0) {
      return u.kind === 'arc' ? findIdx(['loose', 'aim', 'strike']) : findIdx(['strike', 'windup', 'swing_mid']);
    }
    const moving = uv && (Math.abs(uv.vx - u.x) > 0.08 || Math.abs(uv.vy - u.y) > 0.08);
    if (moving) {
      const moveNames = ['gallop_1', 'gallop_2', 'gallop_3', 'gallop_4', 'walk_1', 'walk_2', 'walk_3', 'walk_4'].filter((n) => frames.includes(n));
      if (moveNames.length) {
        const idxName = moveNames[Math.floor(timeSec * 8) % moveNames.length];
        return frames.indexOf(idxName);
      }
    }
    const idleA = frames.indexOf('idle_a');
    const idleB = frames.indexOf('idle_b');
    if (idleA >= 0 && idleB >= 0) return Math.floor(timeSec * 1.6 + u.idx) % 2 === 0 ? idleA : idleB;
    return idleA >= 0 ? idleA : 0;
  }

  function drawFrame(dt) {
    if (!ctx) return;
    const curW = Math.max(320, stageEl?.clientWidth || win?.innerWidth || 1280);
    const curH = Math.max(240, stageEl?.clientHeight || win?.innerHeight || 720);
    if (curW !== viewW || curH !== viewH) updateMetrics();
    timeSec += dt;
    if (bondBannerText) {
      bondBannerAge += dt;
      if (bondBannerAge > 3.6 && (tactical.side[mySide].fx?.bond_support ?? 0) <= 0) {
        bondBannerText = null;
        renderBondBanner();
      }
    }

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.imageSmoothingEnabled = true;

    const { x: ox, y: oy, w: bw, h: bh, cw: c, ch } = box;
    const s = ch;
    const grid = tactical.map.grid;
    const season = field?.season ?? 'spring';

    // Seamless full-bleed base terrain bleed across entire 16:9 viewport (no black sidebars)
    const baseKey = tileImageKeyForCell(TACTICAL_TILE.passable, tactical.terrain, season);
    const baseTex = assets.tiles[baseKey];
    if (baseTex) {
      const slice = Math.min(144, baseTex.width, baseTex.height);
      const spanX = Math.max(1, baseTex.width - slice);
      const spanY = Math.max(1, baseTex.height - slice);
      const startGx = Math.floor((0 - ox) / c);
      const endGx = Math.ceil((viewW - ox) / c);
      const startGy = Math.floor((0 - oy) / ch);
      const endGy = Math.ceil((viewH - oy) / ch);
      for (let gy = startGy; gy <= endGy; gy++) {
        for (let gx = startGx; gx <= endGx; gx++) {
          const sxTex = Math.abs(gx * 53 + gy * 97) % spanX;
          const syTex = Math.abs(gx * 71 + gy * 37) % spanY;
          ctx.drawImage(baseTex, sxTex, syTex, slice, slice, ox + gx * c, oy + gy * ch, c + 0.5, ch + 0.5);
        }
      }
    } else {
      ctx.fillStyle = season === 'winter' ? '#586266' : (tactical.terrain === 'sand' ? '#6c5a3c' : '#3a4628');
      ctx.fillRect(0, 0, viewW, viewH);
    }
    ctx.fillStyle = 'rgba(12, 9, 6, 0.50)';
    ctx.fillRect(0, 0, viewW, viewH);

    // Subtle gilded frame separating the 16x10 combat grid from the dimmed surround
    ctx.strokeStyle = 'rgba(9, 6, 4, 0.85)';
    ctx.lineWidth = 4;
    ctx.strokeRect(ox - 3, oy - 3, bw + 6, bh + 6);
    ctx.strokeStyle = 'rgba(216, 180, 106, 0.72)';
    ctx.lineWidth = 1.6;
    ctx.strokeRect(ox - 1.5, oy - 1.5, bw + 3, bh + 3);

    // Terrain tiles
    for (let y = 0; y < TACTICAL_H; y++) {
      for (let x = 0; x < TACTICAL_W; x++) {
        const tileId = grid[y]?.[x] ?? TACTICAL_TILE.passable;
        const px = ox + x * c;
        const py = oy + y * ch;
        const mKey = tileImageKeyForCell(tileId, tactical.terrain, season);
        const tex = assets.tiles[mKey];

        if (tex) {
          const slice = Math.min(144, tex.width, tex.height);
          const spanX = Math.max(1, tex.width - slice);
          const spanY = Math.max(1, tex.height - slice);
          const sxTex = (x * 53 + y * 97) % spanX;
          const syTex = (x * 71 + y * 37) % spanY;
          ctx.drawImage(tex, sxTex, syTex, slice, slice, px, py, c, ch);
        } else {
          const fallbackColors = {
            [TACTICAL_TILE.passable]: '#4f5d38',
            [TACTICAL_TILE.obstacle]: '#2e3c24',
            [TACTICAL_TILE.mountain]: '#64543d',
            [TACTICAL_TILE.shallow]: '#335c6e',
            [TACTICAL_TILE.deep]: '#1f3e54',
            [TACTICAL_TILE.castleWall]: '#6a5d4e',
          };
          ctx.fillStyle = fallbackColors[tileId] ?? '#4f5d38';
          ctx.fillRect(px, py, c, ch);
        }

        if (tileId === TACTICAL_TILE.deep) {
          ctx.fillStyle = 'rgba(18, 46, 72, 0.42)';
          ctx.fillRect(px, py, c, ch);
        } else if (tileId === TACTICAL_TILE.shallow) {
          ctx.fillStyle = 'rgba(56, 108, 128, 0.22)';
          ctx.fillRect(px, py, c, ch);
        } else if (tileId === TACTICAL_TILE.obstacle) {
          ctx.fillStyle = 'rgba(16, 26, 12, 0.34)';
          ctx.fillRect(px, py, c, ch);
        } else if (tileId === TACTICAL_TILE.castleWall) {
          const wallImg = assets.fx['wall-top'] ?? assets.fx['wall-face'];
          if (wallImg) {
            ctx.drawImage(wallImg, px, py, c, ch);
          } else {
            ctx.fillStyle = 'rgba(92, 82, 70, 0.85)';
            ctx.fillRect(px + 1, py + 1, c - 2, ch - 2);
          }
        }

        ctx.strokeStyle = 'rgba(20, 14, 8, 0.16)';
        ctx.lineWidth = 1;
        ctx.strokeRect(px + 0.5, py + 0.5, c - 1, ch - 1);
      }
    }

    // Setup formation guide slots
    if (phase === 'setup') {
      const form = FORMATION_BY_ID[tactical.side[mySide].formation];
      if (form) {
        ctx.save();
        ctx.strokeStyle = 'rgba(255, 224, 126, 0.72)';
        ctx.fillStyle = 'rgba(255, 212, 106, 0.14)';
        ctx.lineWidth = 1.5;
        for (const [ax, ay] of form.coords) {
          const fx = mySide === 'a' ? ax : TACTICAL_W - 1 - ax;
          ctx.fillRect(ox + fx * c + 2, oy + ay * ch + 2, c - 4, ch - 4);
          ctx.strokeRect(ox + fx * c + 2.5, oy + ay * ch + 2.5, c - 5, ch - 5);
        }
        ctx.restore();
      }
    }

    // Animate & draw live units sorted top-to-bottom
    const ease = 1 - Math.exp(-dt * 16);
    const live = getLiveTacticalUnits(tactical).slice().sort((a, b) => a.y - b.y || a.id.localeCompare(b.id));

    for (const u of live) {
      let uv = unitVisual.get(u.id);
      if (!uv) {
        uv = { vx: u.x, vy: u.y, lungeX: 0, lungeY: 0, hurtAge: 0, strikeAge: 0 };
        unitVisual.set(u.id, uv);
      }
      uv.vx += (u.x - uv.vx) * ease;
      uv.vy += (u.y - uv.vy) * ease;
      uv.lungeX *= Math.exp(-dt * 12);
      uv.lungeY *= Math.exp(-dt * 12);
      if (uv.hurtAge > 0) uv.hurtAge = Math.max(0, uv.hurtAge - dt);
      if (uv.strikeAge > 0) uv.strikeAge = Math.max(0, uv.strikeAge - dt);

      const drawX = ox + (uv.vx + uv.lungeX + 0.5) * c;
      const footY = oy + (uv.vy + uv.lungeY + 0.74) * ch;
      const isAtt = u.side === 'a';
      const primary = isAtt ? '#2f5cc4' : '#b8322c';
      const baseFill = isAtt ? 'rgba(22, 36, 78, 0.88)' : 'rgba(74, 20, 16, 0.88)';
      const rim = isAtt ? '#5a9cff' : '#ff6a4e';
      const facing = u.face?.[0] ? Math.sign(u.face[0]) : (isAtt ? 1 : -1);
      const wide = u.kind === 'gen' || u.kind === 'cav';
      const radX = Math.min(c * 0.44, s * (wide ? 0.48 : 0.40));
      const radY = s * (wide ? 0.17 : 0.14);

      ctx.save();
      // Classic dark-lacquer contact disc with glowing side rim
      ctx.fillStyle = 'rgba(0, 0, 0, 0.38)';
      ctx.beginPath();
      ctx.ellipse(drawX + 1.5, footY + s * 0.05, radX * 1.12, radY * 1.12, 0, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = baseFill;
      ctx.beginPath();
      ctx.ellipse(drawX, footY + s * 0.03, radX, radY, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = rim;
      ctx.lineWidth = u.kind === 'gen' ? 2.4 : 1.6;
      ctx.stroke();

      // Bond aura ring on commander when bond_support active
      if (u.kind === 'gen' && (tactical.side[u.side].fx?.bond_support ?? 0) > 0) {
        ctx.strokeStyle = `rgba(255, 224, 120, ${0.55 + 0.40 * Math.sin(timeSec * 6)})`;
        ctx.lineWidth = 2.6;
        ctx.beginPath();
        ctx.ellipse(drawX, footY + s * 0.03, radX * 1.18, radY * 1.25, 0, 0, Math.PI * 2);
        ctx.stroke();
      }

      // Draw 2D troop or mounted general strip scaled by vertical cell height s so 16:9 cells never stretch units
      const strip = pickStripForUnit(u);
      const bob = Math.sin(timeSec * 4 + u.idx) * 1.0;
      const figScale = FIG_SCALE[u.kind] ?? 1.18;
      if (strip?.single && strip.img) {
        const sh = s * FIG_SCALE.gen;
        const sw = sh * (strip.img.width / strip.img.height);
        ctx.save();
        ctx.translate(drawX, footY + bob);
        ctx.scale(facing, 1);
        ctx.drawImage(strip.img, -sw * 0.5, -sh + s * 0.06, sw, sh);
        ctx.restore();
      } else if (strip?.img && strip?.meta?.cell) {
        const [cellW, cellH] = strip.meta.cell;
        const fIdx = pickFrameIndex(strip, u, uv);
        const cols = Math.max(1, Math.floor(strip.img.width / cellW));
        const sx = (fIdx % cols) * cellW;
        const sy = Math.floor(fIdx / cols) * cellH;
        const figH = strip.meta.ref ?? strip.meta.figH ?? cellH;
        const targetH = s * figScale;
        const scale = targetH / figH;
        const dw = cellW * scale;
        const dh = cellH * scale;
        const anchorX = strip.meta.anchor ?? (cellW * 0.5);
        const restY = strip.meta.rest ?? 2;
        ctx.save();
        ctx.translate(drawX, footY + bob);
        ctx.scale(facing, 1);
        ctx.drawImage(strip.img, sx, sy, cellW, cellH, -anchorX * scale, -(cellH - restY) * scale, dw, dh);
        ctx.restore();
      } else {
        const r = s * (u.kind === 'gen' ? 0.34 : 0.28);
        ctx.fillStyle = primary;
        ctx.beginPath();
        ctx.arc(drawX, footY - s * 0.38, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = rim;
        ctx.lineWidth = 1.8;
        ctx.stroke();
        const tag = u.kind === 'gen'
          ? extractSurname(u.side === 'a' ? offA : offD, tactical.side[u.side].officerKey)
          : t(`reboot_tactical2d.unit_short_${u.kind}`);
        ctx.fillStyle = '#fff5d8';
        ctx.font = `700 ${Math.max(10, Math.round(s * 0.32))}px "Noto Serif SC", serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(tag, drawX, footY - s * 0.37);
      }

      if (uv.hurtAge > 0) {
        ctx.fillStyle = `rgba(255, 86, 62, ${uv.hurtAge * 1.4})`;
        ctx.beginPath();
        ctx.arc(drawX, footY - s * 0.42, s * 0.36, 0, Math.PI * 2);
        ctx.fill();
      }

      // Strength bar anchored below disc + crisp general nameplate / soldier readout
      const ratio = u.kind === 'gen'
        ? clamp(u.hp / MAX_HP, 0, 1)
        : clamp(u.soldiers / Math.max(1, u.maxSoldiers || 1500), 0, 1);
      const barW = Math.max(24, Math.round(Math.min(c, s * 1.15) * 0.78));
      const barH = 5;
      const bx = Math.round(drawX - barW * 0.5);
      const by = Math.round(footY + s * 0.14);
      ctx.fillStyle = 'rgba(10, 7, 4, 0.90)';
      ctx.fillRect(bx - 1, by - 1, barW + 2, barH + 2);
      ctx.fillStyle = u.kind === 'gen' ? '#f5c542' : rim;
      ctx.fillRect(bx, by, Math.max(1, Math.round(barW * ratio)), barH);

      if (u.kind === 'gen') {
        const gSur = extractSurname(u.side === 'a' ? offA : offD, tactical.side[u.side].officerKey);
        const fs = clamp(Math.round(s * 0.24), 10, 13);
        ctx.font = `700 ${fs}px "Noto Serif SC", serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        ctx.fillStyle = '#090604';
        ctx.fillText(`\u2605${gSur} ${u.hp}`, drawX + 1, by + barH + 2);
        ctx.fillStyle = '#ffe588';
        ctx.fillText(`\u2605${gSur} ${u.hp}`, drawX, by + barH + 1);
      } else if (s >= 46) {
        ctx.font = '700 10px "Noto Serif SC", serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        ctx.fillStyle = 'rgba(9, 6, 4, 0.92)';
        ctx.fillText(String(u.soldiers), drawX + 1, by + barH + 1);
        ctx.fillStyle = '#f3e9d2';
        ctx.fillText(String(u.soldiers), drawX, by + barH);
      }
      ctx.restore();
    }

    // 2D VFX: Projectiles (arrows & fire arrows)
    for (let i = projectiles.length - 1; i >= 0; i--) {
      const p = projectiles[i];
      p.age += dt;
      const u = clamp(p.age / p.ttl, 0, 1);
      const px = ox + (p.fx + (p.tx - p.fx) * u + 0.5) * c;
      const py = oy + (p.fy + (p.ty - p.fy) * u + 0.42) * ch - Math.sin(u * Math.PI) * s * 0.45;
      ctx.save();
      ctx.strokeStyle = p.fire ? '#ff7c32' : '#f4ebc8';
      ctx.lineWidth = p.fire ? 2.8 : 1.8;
      const ang = Math.atan2(p.ty - p.fy, p.tx - p.fx);
      ctx.beginPath();
      ctx.moveTo(px - Math.cos(ang) * 10, py - Math.sin(ang) * 10);
      ctx.lineTo(px + Math.cos(ang) * 6, py + Math.sin(ang) * 6);
      ctx.stroke();
      if (p.fire) {
        ctx.fillStyle = '#ffe066';
        ctx.beginPath();
        ctx.arc(px + Math.cos(ang) * 6, py + Math.sin(ang) * 6, 3.2, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
      if (p.age >= p.ttl) projectiles.splice(i, 1);
    }

    // 2D VFX: Melee slashes
    for (let i = slashes.length - 1; i >= 0; i--) {
      const s = slashes[i];
      s.age += dt;
      const a = 1 - s.age / s.ttl;
      const sx = ox + (s.x + 0.5) * c;
      const sy = oy + (s.y + 0.5) * ch;
      ctx.save();
      ctx.globalAlpha = clamp(a, 0, 1);
      ctx.strokeStyle = s.color;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(sx, sy, s * 0.42, -0.7, 1.3);
      ctx.stroke();
      ctx.restore();
      if (s.age >= s.ttl) slashes.splice(i, 1);
    }

    // 2D VFX: 3x3 Explosive Blast
    for (let i = blasts.length - 1; i >= 0; i--) {
      const b = blasts[i];
      b.age += dt;
      const k = clamp(b.age / b.ttl, 0, 1);
      const bx = ox + (b.x + 0.5) * c;
      const by = oy + (b.y + 0.5) * ch;
      const rad = s * (1.2 + k * 0.9);
      ctx.save();
      ctx.globalAlpha = clamp(1 - k * 0.85, 0, 1);
      const burstImg = assets.fx['blast-burst'];
      if (burstImg) {
        ctx.drawImage(burstImg, bx - rad, by - rad, rad * 2, rad * 2);
      } else {
        ctx.fillStyle = '#ff7b28';
        ctx.beginPath();
        ctx.arc(bx, by, rad * 0.85, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
      if (b.age >= b.ttl) blasts.splice(i, 1);
    }

    // Floating damage/tactic text popups
    for (let i = popups.length - 1; i >= 0; i--) {
      const p = popups[i];
      p.age += dt;
      const k = clamp(p.age / p.ttl, 0, 1);
      const px = ox + (p.x + 0.5) * c;
      const py = oy + (p.y + 0.25) * ch - k * 24;
      ctx.save();
      ctx.globalAlpha = k < 0.7 ? 1 : clamp((1 - k) / 0.3, 0, 1);
      ctx.font = `700 ${Math.max(12, Math.round(s * 0.30))}px "Noto Serif SC", serif`;
      ctx.textAlign = 'center';
      ctx.fillStyle = '#090604';
      ctx.fillText(p.text, px + 1, py + 1);
      ctx.fillStyle = p.color;
      ctx.fillText(p.text, px, py);
      ctx.restore();
      if (p.age >= p.ttl) popups.splice(i, 1);
    }
  }

  function renderBondBanner() {
    clearNode(bondBanner);
    if (!bondBannerText) {
      bondBanner.hidden = true;
      bondBanner.setAttribute('hidden', '');
      return;
    }
    bondBanner.hidden = false;
    bondBanner.removeAttribute('hidden');
    bondBanner.appendChild(typeof doc?.createTextNode === 'function' ? doc.createTextNode(bondBannerText) : h(doc, 'span', {}, bondBannerText));
  }

  function renderTopbar() {
    clearNode(topbar);
    const buildSideBox = (sKey, isRight) => {
      const S = tactical.side[sKey];
      const off = sKey === 'a' ? offA : offD;
      const fac = off ? getFactionById(g, off.faction) : null;
      const troops = getSideSquadTroops(tactical, sKey);
      const fDef = FORMATION_BY_ID[S.formation];
      const hpPct = clamp((S.hp / MAX_HP) * 100, 0, 100);
      return h(doc, 'div', { class: `rb-tac-side-box${isRight ? ' is-right' : ''}` },
        off ? officerAvatar(doc, g, off, { variant: 'face', size: 'sm' }) : null,
        h(doc, 'div', { class: 'rb-tac-side-meta' },
          h(doc, 'div', { class: 'rb-tac-side-row' },
            h(doc, 'span', { class: 'rb-dot', style: { background: fac?.color ?? (sKey === 'a' ? '#3b7ddd' : '#cf4842') } }),
            h(doc, 'strong', { class: 'rb-tac-name' }, off ? officerName(off) : S.officerKey),
            h(doc, 'span', {
              class: 'rb-pill is-gold',
              [`data-tac-form-${sKey}`]: S.formation,
            }, fDef ? t(`reboot_tactical2d.form_${fDef.id}`) : S.formation),
            S.reorganizing > 0
              ? h(doc, 'span', { class: 'rb-pill is-warn rb-tac-desktop-only' }, t('reboot_tactical2d.reorganizing'))
              : null,
          ),
          h(doc, 'div', { class: 'rb-tac-side-row' },
            h(doc, 'span', {
              class: 'rb-pill',
              [`data-tac-hp-${sKey}`]: String(S.hp),
            }, `${t('reboot_tactical2d.duel_hp_summary', { hp: S.hp })} (${Math.round(hpPct)}%)`),
            h(doc, 'span', {
              class: 'rb-pill rb-tac-desktop-only',
              [`data-tac-troops-${sKey}`]: String(troops),
            }, t('reboot_tactical2d.troops_label', { soldiers: formatNum(troops) })),
            h(doc, 'span', {
              class: `rb-pill rb-tac-desktop-only${S.morale < 20 ? ' is-bad' : ''}`,
              [`data-tac-morale-${sKey}`]: String(S.morale),
            }, t(S.morale < 20 ? 'reboot_tactical2d.morale_wavering' : 'reboot_tactical2d.morale_label', { m: S.morale })),
          ),
        ),
      );
    };

    const myS = tactical.side[mySide];
    topbar.appendChild(buildSideBox('a', false));
    topbar.appendChild(h(doc, 'div', { class: 'rb-tac-center-meta' },
      h(doc, 'span', { class: 'rb-pill is-gold', 'data-tac-round': String(tactical.round) },
        t('reboot_tactical2d.round_counter', { round: Math.min(tactical.round, tactical.maxRounds), max: tactical.maxRounds })),
      h(doc, 'span', { class: 'rb-pill', 'data-tac-tp': String(myS.tp) },
        t('reboot_tactical2d.tp_label', { tp: myS.tp, max: myS.tpMax, regen: myS.tpRegen })),
      tactical.isRival
        ? h(doc, 'span', { class: 'rb-pill is-bad rb-tac-desktop-only', 'data-tac-rival': 'true' }, t('reboot_tactical2d.rival_badge'))
        : null,
      h(doc, 'button', {
        class: `rb-btn is-sm${paused ? ' is-active' : ''}`,
        type: 'button',
        'data-tac-cmd': 'pause',
        disabled: phase !== 'running',
        onclick: () => { paused = !paused; renderTopbar(); },
      }, t(paused ? 'reboot_tactical2d.btn_resume' : 'reboot_tactical2d.btn_pause')),
      h(doc, 'button', {
        class: 'rb-btn is-sm',
        type: 'button',
        'data-tac-cmd': 'speed',
        onclick: () => { speedIdx = (speedIdx + 1) % SPEED_STEPS.length; renderTopbar(); },
      }, t('reboot_tactical2d.btn_speed', { speed: SPEED_STEPS[speedIdx] })),
      h(doc, 'button', {
        class: `rb-btn is-sm${autoMode ? ' is-primary is-active' : ''}`,
        type: 'button',
        'data-tac-cmd': 'auto',
        onclick: () => {
          autoMode = !autoMode;
          if (autoMode && phase === 'setup') startBattle();
          else renderTopbar();
        },
      }, t(autoMode ? 'reboot_tactical2d.btn_auto_on' : 'reboot_tactical2d.btn_auto_off')),
    ));
    topbar.appendChild(buildSideBox('d', true));
  }

  function renderBottomBar() {
    clearNode(bottomBar);
    const myS = tactical.side[mySide];

    if (phase === 'setup') {
      const canPickForm = !(mySide === 'd' && tactical.isCastle);
      bottomBar.appendChild(h(doc, 'div', { class: 'rb-tac-setup-row' },
        h(doc, 'span', { class: 'rb-note' }, t('reboot_tactical2d.setup_prompt')),
        h(doc, 'div', { class: 'rb-tac-setup-cards' },
          ...(canPickForm
            ? NON_SIEGE_FORMATIONS.map((f) => h(doc, 'button', {
              class: `rb-btn is-sm rb-tac-form-btn${myS.formation === f.id ? ' is-active is-primary' : ''}`,
              type: 'button',
              'data-tac-formation': f.id,
              onclick: () => {
                const res = setInitialFormation(tactical, mySide, f.id);
                if (!res.ok) toast.show(formatTacError(res), { isError: true });
                else {
                  syncVisualUnits();
                  for (const u of tactical.units) {
                    const uv = unitVisual.get(u.id);
                    if (uv) { uv.vx = u.x; uv.vy = u.y; }
                  }
                }
                refreshAll();
              },
            },
            h(doc, 'span', {}, t(`reboot_tactical2d.form_${f.id}`)),
            h(doc, 'small', { class: 'rb-tac-desktop-only' }, t(`reboot_tactical2d.form_effect_${f.id}`))))
            : [h(doc, 'span', { class: 'rb-pill is-gold' }, t('reboot_tactical2d.form_castle_defense'))]),
        ),
        h(doc, 'button', {
          class: 'rb-btn is-primary',
          type: 'button',
          'data-tac-cmd': 'start',
          onclick: startBattle,
        }, t('reboot_tactical2d.btn_start')),
      ));
      return;
    }

    const activeOrder = orderScope === 'all' ? myS.orders.inf : myS.orders[orderScope];
    const switchDisabled = myS.formation === 'castle_defense'
      || myS.formationSwitchesUsed >= MAX_FORMATION_SWITCHES
      || myS.formationSwitchCooldown > 0
      || myS.tp < FORMATION_SWITCH_TP_COST
      || Boolean(tactical.over);

    bottomBar.appendChild(h(doc, 'div', { class: 'rb-tac-scope-group' },
      ...['all', ...UNIT_KINDS].map((sc) => h(doc, 'button', {
        class: `rb-btn is-sm${orderScope === sc ? ' is-active' : ''}`,
        type: 'button',
        'data-tac-scope': sc,
        onclick: () => { orderScope = sc; renderBottomBar(); },
      }, t(`reboot_tactical2d.scope_${sc}`))),
    ));

    bottomBar.appendChild(h(doc, 'div', { class: 'rb-tac-orders-group' },
      ...STANDING_ORDERS.map((ord) => h(doc, 'button', {
        class: `rb-btn is-sm${activeOrder === ord ? ' is-primary is-active' : ''}`,
        type: 'button',
        'data-tac-order': ord,
        disabled: Boolean(tactical.over),
        onclick: () => {
          const res = setStandingOrder(tactical, mySide, orderScope, ord);
          if (!res.ok) toast.show(formatTacError(res), { isError: true });
          renderBottomBar();
        },
      }, t(`reboot_tactical2d.order_${ord}`))),
    ));

    const hasBond = (myS.bondAllies?.length ?? 0) > 0;
    bottomBar.appendChild(h(doc, 'div', { class: 'rb-tac-special-group' },
      h(doc, 'button', {
        class: 'rb-btn is-sm',
        type: 'button',
        'data-tac-cmd': 'switch-formation',
        disabled: switchDisabled,
        onclick: openSwitchFormationModal,
      }, t('reboot_tactical2d.btn_switch_formation')),
      h(doc, 'button', {
        class: 'rb-btn is-sm is-primary',
        type: 'button',
        'data-tac-cmd': 'tactics',
        disabled: Boolean(tactical.over),
        onclick: openTacticsModal,
      }, t('reboot_tactical2d.btn_tactics')),
      hasBond
        ? h(doc, 'button', {
          class: 'rb-btn is-sm is-active',
          type: 'button',
          'data-tac-cmd': 'bond-support',
          disabled: Boolean(myS.bondSupportUsed || tactical.over),
          onclick: () => {
            const res = triggerBondSupport(tactical, mySide);
            if (!res.ok) {
              toast.show(formatTacError(res), { isError: true });
              return;
            }
            const allyOff = res.ally ? getOfficerById(g, res.ally.officerId) : null;
            emitBondBanner(
              allyOff ? officerName(allyOff) : (res.ally?.officerKey ?? ''),
              res.ally?.type ?? 'comrade',
              res.moraleDelta,
              res.tpGain,
            );
            refreshAll();
          },
        }, t('reboot_tactical2d.btn_bond_support'))
        : null,
    ));
  }

  function startBattle() {
    if (phase !== 'setup') return;
    if (!tactical.isCastle || aiSide !== 'd') {
      const aiForm = chooseInitialFormation(g, tactical, aiSide);
      if (aiForm && aiForm !== tactical.side[aiSide].formation) {
        setInitialFormation(tactical, aiSide, aiForm);
      }
    }
    syncVisualUnits();
    for (const u of tactical.units) {
      const uv = unitVisual.get(u.id);
      if (uv) { uv.vx = u.x; uv.vy = u.y; }
    }
    phase = 'running';
    stepAccumMs = 0;
    refreshAll();
  }

  function openSwitchFormationModal() {
    const myS = tactical.side[mySide];
    modals.open({
      id: 'tac-switch-formation',
      build: ({ close }) => ({
        title: t('reboot_tactical2d.switch_title'),
        body: [
          h(doc, 'div', { class: 'rb-note' }, t('reboot_tactical2d.switch_desc', {
            left: Math.max(0, MAX_FORMATION_SWITCHES - myS.formationSwitchesUsed),
            cost: FORMATION_SWITCH_TP_COST,
            cd: FORMATION_SWITCH_COOLDOWN,
          })),
          h(doc, 'div', { class: 'rb-tac-form-grid' },
            ...NON_SIEGE_FORMATIONS.filter((f) => f.id !== myS.formation).map((f) => h(doc, 'div', { class: 'rb-tac-form-card' },
              h(doc, 'strong', {}, t(`reboot_tactical2d.form_${f.id}`)),
              h(doc, 'div', { class: 'rb-note' }, t(`reboot_tactical2d.form_effect_${f.id}`)),
              h(doc, 'button', {
                class: 'rb-btn is-sm is-primary',
                type: 'button',
                'data-switch-formation': f.id,
                onclick: () => {
                  const res = switchFormation(tactical, mySide, f.id);
                  if (!res.ok) {
                    toast.show(formatTacError(res), { isError: true });
                    return;
                  }
                  close();
                  refreshAll();
                },
              }, `${t('reboot_tactical2d.btn_confirm')} (${FORMATION_SWITCH_TP_COST} TP)`),
            )),
          ),
        ],
        footer: [
          h(doc, 'button', { class: 'rb-btn', type: 'button', onclick: close }, t('reboot_tactical2d.btn_cancel')),
        ],
      }),
    });
  }

  function openTacticsModal() {
    const myS = tactical.side[mySide];
    const tacticsList = listAvailableTactics(tactical, mySide);
    modals.open({
      id: 'tac-tactics',
      build: ({ close }) => ({
        title: t('reboot_tactical2d.tactics_title', { tp: myS.tp }),
        body: [
          h(doc, 'div', { class: 'rb-tac-tactic-grid' },
            ...tacticsList.map((item) => {
              const prev = previewTactic(tactical, mySide, item.id);
              const probText = prev.ok
                ? t('reboot_tactical2d.tactic_prob', { p: prev.p ?? 100 })
                : formatTacError(prev);
              return h(doc, 'div', { class: `rb-tac-tactic-card${prev.ok ? ' is-ready' : ''}` },
                h(doc, 'div', { class: 'rb-tac-tactic-head' },
                  h(doc, 'span', {}, t(`reboot_tactical2d.tactic_${item.id}`)),
                  h(doc, 'span', { class: 'rb-pill is-gold' }, t('reboot_tactical2d.tactic_cost', { cost: item.cost })),
                ),
                h(doc, 'div', { class: 'rb-tac-side-row' },
                  h(doc, 'span', {
                    class: `rb-pill${prev.ok ? ' is-good' : ' is-warn'}`,
                    'data-tactic-prob': item.id,
                  }, probText),
                  item.cooldownLeft > 0
                    ? h(doc, 'span', { class: 'rb-pill is-warn' }, t('reboot_tactical2d.tactic_cd', { n: item.cooldownLeft }))
                    : h(doc, 'span', { class: 'rb-pill' }, t('reboot_tactical2d.tactic_ready')),
                  item.active
                    ? h(doc, 'span', { class: 'rb-pill is-gold' }, t('reboot_tactical2d.tactic_active', { n: myS.fx[item.id] }))
                    : null,
                ),
                h(doc, 'button', {
                  class: 'rb-btn is-sm is-primary',
                  type: 'button',
                  'data-cast-tactic': item.id,
                  disabled: !prev.ok,
                  onclick: () => {
                    const res = useTactic(tactical, mySide, item.id);
                    if (!res.ok) {
                      toast.show(formatTacError(res), { isError: true });
                      return;
                    }
                    recordStepVfx(res.event);
                    close();
                    if (tactical.duel) {
                      launchEmbeddedDuel();
                      return;
                    }
                    refreshAll();
                    checkOverAndOpenModal();
                  },
                }, t('reboot_tactical2d.tactic_cast')),
              );
            }),
          ),
        ],
        footer: [
          h(doc, 'button', { class: 'rb-btn', type: 'button', onclick: close }, t('reboot_tactical2d.btn_close')),
        ],
      }),
    });
  }

  function launchEmbeddedDuel() {
    if (!tactical.duel) return;
    if (autoMode || !shell?.hasView?.('duel')) {
      runDuelAuto(tactical.duel);
      resolveTacticalDuel(tactical);
      refreshAll();
      checkOverAndOpenModal();
      return;
    }
    shell.openView('duel', {
      duel: tactical.duel,
      tactical,
      field,
      humanSide: params.humanSide ?? (mySide === 'd' ? 'def' : 'att'),
      terrain: tactical.terrain,
      season: field?.season ?? 'spring',
      weather: tactical.weather ?? 'clear',
    });
  }

  function checkOverAndOpenModal() {
    if (!tactical.over) return;
    phase = 'over';
    autoMode = false;
    paused = true;
    const sum = getTacticalSummary(tactical);
    const won = tactical.over.winner === mySide;
    const nameA = offA ? officerName(offA) : tactical.side.a.officerKey;
    const nameD = offD ? officerName(offD) : tactical.side.d.officerKey;

    modals.open({
      id: 'tac-settlement',
      narrow: true,
      dismissable: false,
      build: ({ close }) => ({
        title: t(won ? 'reboot_tactical2d.settle_title_win' : 'reboot_tactical2d.settle_title_lose', {
          reason: reasonLabel(tactical.over.reason),
        }),
        body: [
          h(doc, 'div', { class: 'rb-card' },
            h(doc, 'div', { class: 'rb-note' }, t('reboot_tactical2d.settle_summary', {
              rounds: sum.rounds,
              myLoss: formatNum(sum[mySide]?.losses ?? 0),
              foeLoss: formatNum(sum[aiSide]?.losses ?? 0),
            })),
            h(doc, 'div', { class: 'rb-grid-2' },
              h(doc, 'div', { class: 'rb-kv-box' },
                h(doc, 'span', {}, t('reboot_tactical2d.side_att')),
                h(doc, 'strong', {}, t('reboot_tactical2d.settle_side_row', {
                  name: nameA,
                  loss: formatNum(sum.a.losses),
                  rem: formatNum(sum.a.soldiers),
                  hp: sum.a.hp,
                  morale: sum.a.morale,
                })),
              ),
              h(doc, 'div', { class: 'rb-kv-box' },
                h(doc, 'span', {}, t('reboot_tactical2d.side_def')),
                h(doc, 'strong', {}, t('reboot_tactical2d.settle_side_row', {
                  name: nameD,
                  loss: formatNum(sum.d.losses),
                  rem: formatNum(sum.d.soldiers),
                  hp: sum.d.hp,
                  morale: sum.d.morale,
                })),
              ),
            ),
          ),
        ],
        footer: [
          h(doc, 'button', {
            class: 'rb-btn is-primary',
            type: 'button',
            'data-action': 'tac-return-war',
            onclick: () => {
              let settleRes = null;
              if (!tactical.settled) {
                settleRes = settleTacticalBattle(g, tactical, {
                  field,
                  spendAttackMobility: Boolean(field),
                });
              }
              close();
              if (typeof params.onComplete === 'function') {
                params.onComplete(settleRes ?? sum);
                return;
              }
              if (field && shell?.hasView?.('war')) {
                shell.openView('war', { field, humanSide: params.humanSide });
              }
            },
          }, t('reboot_tactical2d.btn_return_war')),
        ],
      }),
    });
  }

  function stepSimulation(dtMs) {
    if (phase !== 'running' || paused || tactical.over || tactical.duel) return;
    if (autoMode) {
      let count = 0;
      while (!tactical.over && !tactical.duel && count < 6) {
        if (tactical.round !== aiDecisionRound) {
          aiDecisionRound = tactical.round;
          const prevFlag = tactical.humanSide;
          tactical.humanSide = null;
          chooseTacticalAiDecisions(g, tactical, 'a');
          if (!tactical.over && !tactical.duel) chooseTacticalAiDecisions(g, tactical, 'd');
          tactical.humanSide = prevFlag;
        }
        const ev = stepTactical(tactical);
        recordStepVfx(ev);
        if (!ev && !tactical.over) break;
        count++;
      }
      refreshAll();
      if (tactical.duel) {
        launchEmbeddedDuel();
      } else if (tactical.over) {
        checkOverAndOpenModal();
      }
      return;
    }

    stepAccumMs += dtMs;
    const interval = SPEED_INTERVAL_MS[SPEED_STEPS[speedIdx]] ?? 260;
    if (stepAccumMs < interval) return;
    stepAccumMs = 0;

    if (tactical.round !== aiDecisionRound) {
      aiDecisionRound = tactical.round;
      chooseTacticalAiDecisions(g, tactical, aiSide);
    }

    const ev = stepTactical(tactical);
    recordStepVfx(ev);
    refreshAll();

    if (tactical.duel) {
      launchEmbeddedDuel();
    } else if (tactical.over) {
      checkOverAndOpenModal();
    }
  }

  function refreshAll() {
    renderTopbar();
    renderBondBanner();
    renderBottomBar();
    drawFrame(0.016);
    modals.refreshAll();
  }

  function frameLoop(ts) {
    if (destroyed) return;
    const dtMs = lastFrameTs ? Math.min(80, ts - lastFrameTs) : 16;
    lastFrameTs = ts;
    stepSimulation(dtMs);
    drawFrame(dtMs / 1000);
    rafId = win.requestAnimationFrame(frameLoop);
  }

  win?.addEventListener?.('resize', updateMetrics);
  updateMetrics();
  refreshAll();
  if (tactical.over) {
    checkOverAndOpenModal();
  } else if (tactical.duel) {
    launchEmbeddedDuel();
  }
  if (typeof win?.requestAnimationFrame === 'function') {
    rafId = win.requestAnimationFrame(frameLoop);
  }

  const controller = {
    canvas: cv,
    getTactical: () => tactical,
    getField: () => field,
    getState: () => ({
      phase,
      paused,
      autoMode,
      speed: SPEED_STEPS[speedIdx],
      round: tactical.round,
      mySide,
      over: tactical.over,
      formation: tactical.side[mySide].formation,
      formationSwitchesUsed: tactical.side[mySide].formationSwitchesUsed,
      tp: tactical.side[mySide].tp,
      morale: tactical.side[mySide].morale,
      boardCellPx: Math.min(box.cw, box.ch),
    }),
    startBattle,
    openTacticsModal,
    openSwitchFormationModal,
    setPaused: (v) => { paused = Boolean(v); renderTopbar(); },
    setSpeed: (idx) => { speedIdx = clamp(Math.floor(idx), 0, SPEED_STEPS.length - 1); renderTopbar(); },
    setAuto: (on) => {
      autoMode = Boolean(on);
      if (autoMode && phase === 'setup') startBattle();
      else refreshAll();
    },
    runAutoToEnd: () => {
      const sum = runTacticalAuto(tactical);
      refreshAll();
      checkOverAndOpenModal();
      return sum;
    },
    onLocaleChange: () => {
      cv.setAttribute('aria-label', t('reboot_tactical2d.aria_board'));
      refreshAll();
    },
    destroy: () => {
      destroyed = true;
      if (rafId != null) win?.cancelAnimationFrame?.(rafId);
      win?.removeEventListener?.('resize', updateMetrics);
      modals.destroy();
      toast.destroy();
      if (cv.parentNode) cv.parentNode.removeChild(cv);
      if (wsRoot.parentNode) wsRoot.parentNode.removeChild(wsRoot);
      if (win?.__tactical2d === controller) delete win.__tactical2d;
    },
  };

  if (win) win.__tactical2d = controller;
  return controller;
}

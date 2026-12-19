// Pure-2D Side-View Single-Combat Duel Stage & HUD (#17 [T-017]).
// Drives src/core/reboot/duel.js & items.js with duelsets backdrops, gongbi standing vignettes,
// mounted rider sprite strips (assets/ai/sprites/duel/), live 6-command % probability previews,
// weapon matchup & >150 artifact overflow readout, and artifact-loot settlement.
// Zero three.js, zero WebGL, zero classic modules, zero CJK literals, zero innerHTML.
import { t, has } from '../core/i18n.js';
import { clamp, NONE } from '../core/reboot/ruleset.js';
import { MAX_HP, effStat } from '../core/reboot/officer.js';
import { itemName as localizedItemName } from './ui/dom.js';
import {
  DUEL_CORE_COMMANDS,
  getWeaponMatchup,
  previewDuelCommand,
  nextDuelActor,
  executeDuelCommand,
  runDuelAuto,
  settleDuel,
} from '../core/reboot/duel.js';
import {
  ATTACK_MOBILITY_COST,
  TERRAIN,
  getAliveUnits,
  findFieldUnit,
} from '../core/reboot/field.js';
import { resolveTacticalDuel } from '../core/reboot/tactical.js';
import { chooseSmartDuelCommand } from '../core/reboot/field_ai.js';
import {
  h,
  clearNode,
  ensureRebootCss,
  getOfficerById,
  getFactionById,
  officerName,
  officerPortraitId,
  officerPortraitUrl,
  officerAvatar,
  healthLabel,
  healthToneClass,
  createToastHost,
  createModalManager,
  registerOfficerPortraits,
  formatCoreError,
} from './ui/dom.js';

const TAC2D_CSS_HREF = 'src/reboot/tactical2d.css';
const DUELSETS_DIR = 'assets/ai/duelsets/';
const DUEL_SPRITES_DIR = 'assets/ai/sprites/duel/';

function ensureDuelCss(doc) {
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
  if (!win || typeof win.Image !== 'function' || !src) return Promise.resolve(null);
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

function backdropKeyFor(terrain, season, weather) {
  const snow = season === 'winter' || weather === 'snow';
  let base = 'plain';
  if (terrain === 'forest') base = 'forest';
  else if (terrain === 'mountain') base = 'mount';
  else if (terrain === 'river') base = 'river';
  else if (terrain === 'sand') base = 'sand';
  return `${base}${snow ? '-snow' : ''}`;
}

function fallbackDuelKey(side, weaponClass, availSet) {
  const prefix = side === 'a' ? 'attacker' : 'defender';
  if (weaponClass === 'spear' && availSet.has(`${prefix}-spear`)) return `${prefix}-spear`;
  if (weaponClass === 'sword' && availSet.has(`${prefix}-sword`)) return `${prefix}-sword`;
  return prefix;
}

function duelReasonText(reason) {
  const k = `reboot_tactical2d.duel_reason_${reason ?? 'ko'}`;
  return has(k) ? t(k) : String(reason ?? '-');
}

const duelAssetCache = new Map();

function loadDuelAssets({
  win = globalThis.window,
  fetchJson = null,
  proceduralOnly = false,
  terrain = 'plain',
  season = 'spring',
  weather = 'clear',
  duelKeyA = null,
  duelKeyD = null,
  weaponA = 'sword',
  weaponD = 'sword',
  portraitUrlA = null,
  portraitUrlD = null,
} = {}) {
  const bgKey = backdropKeyFor(terrain, season, weather);
  const cacheKey = `${proceduralOnly ? 'p' : 'r'}|${bgKey}|${duelKeyA}|${duelKeyD}|${weaponA}|${weaponD}`;
  if (duelAssetCache.has(cacheKey)) return duelAssetCache.get(cacheKey);

  if (proceduralOnly || typeof win?.Image !== 'function') {
    const empty = Promise.resolve({ ready: false, bg: null, stripA: null, stripD: null, vigA: null, vigD: null });
    duelAssetCache.set(cacheKey, empty);
    return empty;
  }

  const promise = Promise.all([
    loadOptionalJson(`${DUEL_SPRITES_DIR}index.json`, fetchJson, win),
    loadOptionalImage(`${DUELSETS_DIR}${bgKey}.webp`, win),
    loadOptionalImage(portraitUrlA, win),
    loadOptionalImage(portraitUrlD, win),
  ]).then(async ([duelIndex, bgImg, vigA, vigD]) => {
    const avail = new Set(Array.isArray(duelIndex) ? duelIndex.map(String) : []);
    const keyA = duelKeyA && avail.has(String(duelKeyA)) ? String(duelKeyA) : fallbackDuelKey('a', weaponA, avail);
    const keyD = duelKeyD && avail.has(String(duelKeyD)) ? String(duelKeyD) : fallbackDuelKey('d', weaponD, avail);

    const loadSheet = async (key) => {
      if (!avail.has(key)) return null;
      const [img, meta] = await Promise.all([
        loadOptionalImage(`${DUEL_SPRITES_DIR}${key}.png`, win),
        loadOptionalJson(`${DUEL_SPRITES_DIR}${key}.json`, fetchJson, win),
      ]);
      return img && meta ? { img, meta } : null;
    };

    const [stripA, stripD] = await Promise.all([loadSheet(keyA), loadSheet(keyD)]);
    return { ready: true, bg: bgImg, stripA, stripD, vigA, vigD };
  });

  duelAssetCache.set(cacheKey, promise);
  return promise;
}

export function createDuel2d({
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
  const duel = params?.duel;
  const tactical = params?.tactical ?? null;
  const field = params?.field ?? null;
  if (!duel || !duel.side?.a || !duel.side?.d) {
    throw new Error('createDuel2d requires params.duel');
  }
  if (!duel._g && g) {
    Object.defineProperty(duel, '_g', {
      value: g,
      writable: true,
      enumerable: false,
      configurable: true,
    });
  }

  registerOfficerPortraits(data?.officers);
  ensureRebootCss(doc);
  ensureDuelCss(doc);

  const rawHuman = params?.humanSide ?? duel.humanSide ?? 'a';
  const mySide = rawHuman === 'def' || rawHuman === 'd' ? 'd' : 'a';
  const aiSide = mySide === 'a' ? 'd' : 'a';
  duel.humanSide = mySide;

  const offA = getOfficerById(g, duel.side.a.officerId);
  const offD = getOfficerById(g, duel.side.d.officerId);
  const pidA = officerPortraitId(offA);
  const pidD = officerPortraitId(offD);

  clearNode(stageEl);
  const cv = doc.createElement('canvas');
  cv.className = 'rb-duel-canvas';
  cv.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;display:block;touch-action:none;';
  cv.setAttribute('data-duel2d-canvas', 'true');
  cv.setAttribute('aria-label', t('reboot_tactical2d.duel_aria_stage'));
  stageEl.appendChild(cv);
  const ctx = cv.getContext?.('2d') ?? null;

  const wsRoot = h(doc, 'div', {
    class: 'rb-ws rb-duel-ws',
    'data-reboot-screen': 'duel',
    'data-duel2d': 'true',
    'data-human-side': mySide,
  });
  clearNode(rootEl);
  rootEl.appendChild(wsRoot);

  const topbar = h(doc, 'header', { class: 'rb-surface rb-duel-topbar', 'data-duel-topbar': 'true' });
  const bottomBar = h(doc, 'footer', { class: 'rb-surface rb-duel-bottom', 'data-duel-bottom': 'true' });
  wsRoot.appendChild(topbar);
  wsRoot.appendChild(bottomBar);

  const toast = createToastHost(doc, wsRoot);
  const modals = createModalManager(doc, wsRoot, win);

  let assets = { ready: false, bg: null, stripA: null, stripD: null, vigA: null, vigD: null };
  let destroyed = false;
  let rafId = null;
  let timeSec = 0;
  let lastFrameTs = 0;
  let viewW = 1280;
  let viewH = 720;
  let dpr = 1;
  let autoTimer = null;
  let aiTimer = null;
  let autoRunning = false;
  let lastLogText = t('reboot_tactical2d.duel_log_empty');
  let settledRes = null;
  let settlementOpened = false;

  const anim = {
    active: false,
    age: 0,
    duration: 0.42,
    actor: null,
    cmd: null,
    hit: false,
    crit: false,
    dealt: 0,
    selfDmg: 0,
    hitTriggered: false,
  };
  let shakeMag = 0;
  const popups = [];
  const sparks = [];

  loadDuelAssets({
    win,
    fetchJson,
    proceduralOnly: Boolean(params?.proceduralOnly),
    terrain: params?.terrain ?? tactical?.terrain ?? 'plain',
    season: params?.season ?? field?.season ?? 'spring',
    weather: params?.weather ?? tactical?.weather ?? field?.weather ?? 'clear',
    duelKeyA: pidA != null ? String(pidA) : null,
    duelKeyD: pidD != null ? String(pidD) : null,
    weaponA: duel.side.a.weaponClass,
    weaponD: duel.side.d.weaponClass,
    portraitUrlA: offA ? officerPortraitUrl(offA, 'portrait') : null,
    portraitUrlD: offD ? officerPortraitUrl(offD, 'portrait') : null,
  }).then((loaded) => {
    if (!destroyed) assets = loaded;
  });

  function pushPopup(sideKey, text, color = '#ffe588') {
    popups.push({ sideKey, text: String(text), color, age: 0, ttl: 1.05 });
  }

  function pushSparks(x, y, color = '#ffe588', count = 12) {
    for (let i = 0; i < count; i++) {
      const ang = (Math.PI * 2 * i) / count + (i % 3) * 0.14;
      const spd = 80 + (i % 4) * 45;
      sparks.push({ x, y, vx: Math.cos(ang) * spd, vy: Math.sin(ang) * spd - 35, color, age: 0, ttl: 0.34 });
    }
  }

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
  }

  function pickDuelFrame(strip, sideKey) {
    const frames = strip?.meta?.frames;
    if (!Array.isArray(frames) || !frames.length) return 0;
    const findFirst = (list) => {
      for (const name of list) {
        const i = frames.indexOf(name);
        if (i >= 0) return i;
      }
      return 0;
    };
    const snap = duel.side[sideKey];
    if (snap.hp <= 0 || snap.fate === 'dead') return findFirst(['downed', 'fall']);

    if (anim.active) {
      const p = clamp(anim.age / anim.duration, 0, 1);
      if (anim.actor === sideKey) {
        if (anim.cmd === 'taunt') return findFirst(['taunt', 'idle_a']);
        if (anim.cmd === 'feint') {
          if (p < 0.25) return findFirst(['feint_ready', 'windup']);
          if (p < 0.55) return findFirst(['feint_jab', 'strike']);
          return findFirst(['feint_back', 'recover']);
        }
        if (anim.cmd === 'desperate') {
          if (p < 0.38) return findFirst(['allin_windup', 'windup']);
          if (p < 0.65) return findFirst(['allin_strike', 'strike']);
          return anim.hit ? findFirst(['follow', 'recover']) : findFirst(['off_balance', 'recover']);
        }
        if (p < 0.25) return findFirst(['gallop_2', 'walk_2']);
        if (p < 0.42) return findFirst(['windup', 'swing_mid']);
        if (p < 0.66) return findFirst(['strike', 'swing_late']);
        return findFirst(['follow', 'recover']);
      }
      if (p >= 0.36 && p < 0.85) {
        if (anim.hit && anim.dealt > 0) {
          return findFirst(anim.crit ? ['hurt', 'recoil_step'] : ['hit_light', 'hurt']);
        }
        if (anim.cmd === 'feint' || anim.cmd === 'attack' || anim.cmd === 'desperate') {
          return findFirst(['dodge', 'recoil_step']);
        }
      }
    }

    const ia = frames.indexOf('idle_a');
    const ib = frames.indexOf('idle_b');
    if (ia >= 0 && ib >= 0) return Math.floor(timeSec * 1.5 + (sideKey === 'a' ? 0 : 1)) % 2 === 0 ? ia : ib;
    return ia >= 0 ? ia : 0;
  }

  function drawFrame(dt) {
    if (!ctx) return;
    const curW = Math.max(320, stageEl?.clientWidth || win?.innerWidth || 1280);
    const curH = Math.max(240, stageEl?.clientHeight || win?.innerHeight || 720);
    if (curW !== viewW || curH !== viewH) updateMetrics();
    timeSec += dt;

    if (anim.active) {
      anim.age += dt;
      if (!anim.hitTriggered && anim.age >= anim.duration * 0.45) {
        anim.hitTriggered = true;
        const foeKey = anim.actor === 'a' ? 'd' : 'a';
        const clashX = viewW * 0.5 + (anim.actor === 'a' ? 24 : -24);
        const groundY = viewH * 0.67;
        if (anim.dealt > 0) {
          pushSparks(clashX, groundY - 58, anim.crit ? '#ffe168' : '#ffd8a0', anim.crit ? 16 : 10);
          pushPopup(foeKey, t(anim.crit ? 'reboot_tactical2d.duel_crit_fx' : 'reboot_tactical2d.duel_hit_fx', { dmg: anim.dealt }), anim.crit ? '#ffe168' : '#ff8a70');
          shakeMag = anim.crit ? 9 : 4.5;
        } else if (['feint', 'attack', 'desperate'].includes(anim.cmd) && !anim.hit) {
          pushPopup(foeKey, t('reboot_tactical2d.duel_miss_fx'), '#b9aa8c');
        }
        if (anim.selfDmg > 0) {
          pushPopup(anim.actor, t('reboot_tactical2d.duel_recoil_fx', { dmg: anim.selfDmg }), '#ff8a70');
          shakeMag = Math.max(shakeMag, 5);
        }
      }
      if (anim.age >= anim.duration) {
        anim.active = false;
        if (!destroyed && !duel.over && !autoRunning) {
          renderTopbar();
          renderBottomBar();
        }
      }
    }

    if (shakeMag > 0.1) shakeMag *= Math.exp(-dt * 14);
    else shakeMag = 0;

    const sxOff = shakeMag > 0 ? Math.sin(timeSec * 65) * shakeMag : 0;
    const syOff = shakeMag > 0 ? Math.cos(timeSec * 52) * shakeMag * 0.6 : 0;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.imageSmoothingEnabled = true;
    ctx.translate(sxOff, syOff);

    // Stage background
    ctx.fillStyle = '#120d09';
    ctx.fillRect(-12, -12, viewW + 24, viewH + 24);

    if (assets.bg) {
      const iw = assets.bg.naturalWidth || assets.bg.width;
      const ih = assets.bg.naturalHeight || assets.bg.height;
      const scale = Math.max(viewW / iw, viewH / ih);
      const dw = iw * scale;
      const dh = ih * scale;
      ctx.drawImage(assets.bg, (viewW - dw) * 0.5, (viewH - dh) * 0.45, dw, dh);
      ctx.fillStyle = 'rgba(14, 9, 5, 0.24)';
      ctx.fillRect(0, 0, viewW, viewH);
    } else if (typeof ctx.createLinearGradient === 'function') {
      const sky = ctx.createLinearGradient(0, 0, 0, viewH);
      sky.addColorStop(0, '#2c2218');
      sky.addColorStop(0.58, '#4a3824');
      sky.addColorStop(0.60, '#2e2418');
      sky.addColorStop(1, '#15100b');
      ctx.fillStyle = sky;
      ctx.fillRect(0, 0, viewW, viewH);
    }

    // Flanking subtle gongbi portraits behind duel arena
    const isPhone = Boolean(doc?.body?.classList?.contains?.('phone')) || viewH <= 460;
    const groundY = Math.round(viewH * (isPhone ? 0.72 : 0.68));
    const vigH = Math.min(viewH * 0.62, isPhone ? 210 : 380);
    for (const [img, sKey, leftSide] of [[assets.vigA, 'a', true], [assets.vigD, 'd', false]]) {
      if (!img) continue;
      const vw = vigH * (img.naturalWidth / img.naturalHeight);
      const actingBoost = anim.active && anim.actor === sKey ? 0.42 : 0.22;
      ctx.save();
      ctx.globalAlpha = actingBoost;
      if (!leftSide) {
        ctx.translate(viewW - 12, viewH - 54);
        ctx.scale(-1, 1);
        ctx.drawImage(img, 0, -vigH, vw, vigH);
      } else {
        ctx.drawImage(img, 12, viewH - 54 - vigH, vw, vigH);
      }
      ctx.restore();
    }

    // Arena ground dust strip
    ctx.fillStyle = 'rgba(18, 12, 7, 0.42)';
    ctx.fillRect(0, groundY, viewW, viewH - groundY);
    ctx.strokeStyle = 'rgba(216, 180, 106, 0.45)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(viewW * 0.14, groundY);
    ctx.lineTo(viewW * 0.86, groundY);
    ctx.stroke();

    // Mounted riders left ('a') & right ('d')
    const markSpan = Math.min(viewW * 0.20, 210);
    const markAX = viewW * 0.5 - markSpan;
    const markDX = viewW * 0.5 + markSpan;
    const fighterH = clamp(Math.round(viewH * (isPhone ? 0.34 : 0.28)), 96, 196);

    const lungeOffset = (sKey) => {
      if (!anim.active || anim.actor !== sKey) return 0;
      if (!['attack', 'feint', 'desperate'].includes(anim.cmd)) return 0;
      const p = clamp(anim.age / anim.duration, 0, 1);
      const envelope = p < 0.45 ? (p / 0.45) : Math.max(0, 1 - (p - 0.45) / 0.55);
      const reach = markSpan * 1.15;
      return (sKey === 'a' ? 1 : -1) * reach * envelope;
    };

    for (const [sKey, markX, strip, faceDir, off] of [
      ['a', markAX, assets.stripA, 1, offA],
      ['d', markDX, assets.stripD, -1, offD],
    ]) {
      const fx = markX + lungeOffset(sKey);
      const fy = groundY;
      ctx.save();
      ctx.fillStyle = 'rgba(0, 0, 0, 0.48)';
      ctx.beginPath();
      ctx.ellipse(fx, fy + 4, fighterH * 0.42, fighterH * 0.10, 0, 0, Math.PI * 2);
      ctx.fill();

      if (strip?.img && strip?.meta?.cell) {
        const [cw, ch] = strip.meta.cell;
        const fIdx = pickDuelFrame(strip, sKey);
        const cols = Math.max(1, Math.floor(strip.img.width / cw));
        const sx = (fIdx % cols) * cw;
        const sy = Math.floor(fIdx / cols) * ch;
        const scale = fighterH / ch;
        const dw = cw * scale;
        const dh = ch * scale;
        const anchorRatio = (strip.meta.anchor ?? (cw * 0.5)) / cw;
        const drawAnchorX = (0.5 - anchorRatio) * dw;
        ctx.translate(fx, fy);
        ctx.scale(faceDir, 1);
        ctx.drawImage(strip.img, sx, sy, cw, ch, -dw * 0.5 + drawAnchorX, -dh + ch * scale * 0.12, dw, dh);
      } else {
        const col = sKey === 'a' ? '#3b7ddd' : '#cf4842';
        ctx.fillStyle = col;
        ctx.beginPath();
        ctx.arc(fx, fy - fighterH * 0.42, fighterH * 0.24, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#ffe588';
        ctx.lineWidth = 2.4;
        ctx.stroke();
        const nm = officerName(off ?? duel.side[sKey].officerKey);
        ctx.fillStyle = '#fff5d8';
        ctx.font = `700 ${Math.round(fighterH * 0.22)}px "Noto Serif SC", serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText([...nm.trim()][0] ?? '?', fx, fy - fighterH * 0.42);
      }
      ctx.restore();
    }

    // Impact sparks
    for (let i = sparks.length - 1; i >= 0; i--) {
      const sp = sparks[i];
      sp.age += dt;
      sp.x += sp.vx * dt;
      sp.y += sp.vy * dt;
      sp.vy += 260 * dt;
      ctx.save();
      ctx.globalAlpha = clamp(1 - sp.age / sp.ttl, 0, 1);
      ctx.fillStyle = sp.color;
      ctx.beginPath();
      ctx.arc(sp.x, sp.y, 2.8, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      if (sp.age >= sp.ttl) sparks.splice(i, 1);
    }

    // Floating damage/crit popups
    for (let i = popups.length - 1; i >= 0; i--) {
      const p = popups[i];
      p.age += dt;
      const k = clamp(p.age / p.ttl, 0, 1);
      const px = p.sideKey === 'a' ? markAX : markDX;
      const py = groundY - fighterH * 0.85 - k * 34;
      ctx.save();
      ctx.globalAlpha = k < 0.7 ? 1 : clamp((1 - k) / 0.3, 0, 1);
      ctx.font = '700 22px "Noto Serif SC", serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = '#090604';
      ctx.fillText(p.text, px + 1.5, py + 1.5);
      ctx.fillStyle = p.color;
      ctx.fillText(p.text, px, py);
      ctx.restore();
      if (p.age >= p.ttl) popups.splice(i, 1);
    }
  }

  function renderTopbar() {
    clearNode(topbar);
    const curActor = duel.over ? null : nextDuelActor(duel);
    const mA = getWeaponMatchup(duel.side.a.weaponClass, duel.side.d.weaponClass);
    const mD = getWeaponMatchup(duel.side.d.weaponClass, duel.side.a.weaponClass);

    const buildFighterBox = (sKey, isRight, matchup) => {
      const snap = duel.side[sKey];
      const off = sKey === 'a' ? offA : offD;
      const fac = off ? getFactionById(g, off.faction) : null;
      const effWar = off ? effStat(g, off, 'war') : 75;
      const baseWar = off ? (Number(off.base?.war ?? off.war ?? effWar) + Number(off.grown?.war ?? 0)) : effWar;
      const bonusWar = Math.max(0, effWar - baseWar);
      const isOver150 = effWar > 150;
      const hpPct = clamp((snap.hp / MAX_HP) * 100, 0, 100);
      const hl = off?.health ?? 'healthy';

      return h(doc, 'div', { class: `rb-duel-side-box${isRight ? ' is-right' : ''}` },
        off ? officerAvatar(doc, g, off, { variant: 'face', size: 'sm' }) : null,
        h(doc, 'div', { class: 'rb-duel-side-meta' },
          h(doc, 'div', { class: 'rb-duel-side-row' },
            h(doc, 'span', { class: 'rb-dot', style: { background: fac?.color ?? (sKey === 'a' ? '#3b7ddd' : '#cf4842') } }),
            h(doc, 'strong', { class: 'rb-duel-name' }, off ? officerName(off) : snap.officerKey),
            h(doc, 'span', { class: 'rb-pill is-gold', [`data-duel-war-${sKey}`]: String(effWar) },
              t('reboot_tactical2d.duel_war', { war: effWar })),
            (isOver150 || bonusWar > 0)
              ? h(doc, 'span', {
                class: 'rb-pill rb-tac-overflow-pill',
                'data-duel-overflow': sKey,
                'data-duel-over150': String(isOver150),
              }, t('reboot_tactical2d.duel_overflow', { bonus: bonusWar }))
              : null,
            h(doc, 'span', {
              class: `rb-pill rb-duel-desktop-only${matchup.relation === 'advantage' ? ' is-good' : matchup.relation === 'disadvantage' ? ' is-bad' : ''}`,
            }, `${t(`reboot_tactical2d.weapon_${snap.weaponClass}`)} · ${t(`reboot_tactical2d.matchup_${matchup.relation}`)}`),
            off
              ? h(doc, 'span', { class: `rb-pill rb-duel-desktop-only ${healthToneClass(hl)}` }, healthLabel(hl))
              : null,
            snap.curse > 0
              ? h(doc, 'span', { class: 'rb-pill is-warn' }, t('reboot_tactical2d.duel_cursed'))
              : null,
          ),
          h(doc, 'div', { class: 'rb-duel-side-row' },
            h(doc, 'span', { class: 'rb-pill', [`data-duel-hp-${sKey}`]: String(snap.hp) },
              t('reboot_tactical2d.duel_hp', { hp: snap.hp, max: MAX_HP })),
            h(doc, 'div', { class: 'rb-bar-meter', style: { flex: '1 1 80px', maxWidth: '160px' } },
              h(doc, 'div', { class: `rb-bar-fill${snap.hp <= 35 ? ' is-bad' : ''}`, style: { width: `${hpPct}%` } }),
            ),
          ),
        ),
      );
    };

    topbar.appendChild(buildFighterBox('a', false, mA));
    topbar.appendChild(h(doc, 'div', { class: 'rb-duel-center-meta' },
      h(doc, 'span', { class: 'rb-pill is-gold', 'data-duel-round': String(duel.round || 1) },
        t('reboot_tactical2d.duel_round', { round: duel.round || 1 })),
      h(doc, 'span', { class: `rb-pill${curActor === mySide ? ' is-good' : ' is-warn'}` },
        t(curActor === mySide ? 'reboot_tactical2d.duel_turn_you' : 'reboot_tactical2d.duel_turn_foe')),
      h(doc, 'button', {
        class: 'rb-btn is-sm is-primary',
        type: 'button',
        'data-duel-cmd': 'auto',
        disabled: Boolean(duel.over || autoRunning),
        onclick: startAutoDuel,
      }, t('reboot_tactical2d.duel_btn_auto')),
    ));
    topbar.appendChild(buildFighterBox('d', true, mD));
  }

  function renderBottomBar() {
    clearNode(bottomBar);
    const curActor = duel.over ? null : nextDuelActor(duel);
    const isMyTurn = !duel.over && !anim.active && !autoRunning && curActor === mySide;

    const cmdButtons = DUEL_CORE_COMMANDS.map((cmd) => {
      const prev = duel.over ? { ok: false, code: 'duel_over' } : previewDuelCommand(duel, mySide, cmd);
      const probTxt = prev.ok ? t('reboot_tactical2d.duel_prob', { p: prev.p }) : formatCoreError(prev);
      let detailTxt = probTxt;
      if (prev.ok && prev.damage) {
        detailTxt = `${probTxt} · ${t('reboot_tactical2d.duel_dmg_est', { min: prev.damage.min, max: prev.damage.max })}`;
      } else if (prev.ok && prev.recoil) {
        detailTxt = `${probTxt} · ${t('reboot_tactical2d.duel_recoil', { min: prev.recoil.min, max: prev.recoil.max })}`;
      }
      return h(doc, 'button', {
        class: `rb-btn rb-duel-cmd-btn${cmd === 'desperate' ? ' is-crimson' : (cmd === 'attack' ? ' is-primary' : '')}`,
        type: 'button',
        'data-duel-action': cmd,
        'data-duel-cmd-p': prev.ok ? String(prev.p) : '',
        disabled: !isMyTurn || !prev.ok,
        onclick: () => triggerDuelCommand(mySide, cmd),
      },
      h(doc, 'span', { class: 'rb-duel-cmd-title' }, t(`reboot_tactical2d.duel_cmd_${cmd}`)),
      h(doc, 'span', { class: 'rb-duel-cmd-sub' }, detailTxt));
    });

    bottomBar.appendChild(h(doc, 'div', { class: 'rb-duel-cmd-grid', 'data-duel-commands': 'true' }, ...cmdButtons));
    bottomBar.appendChild(h(doc, 'div', { class: 'rb-duel-log-pill rb-duel-desktop-only', 'data-duel-log': 'true' }, lastLogText));
  }

  function triggerDuelCommand(sideKey, cmd) {
    if (duel.over) return null;
    const res = executeDuelCommand(duel, sideKey, cmd);
    if (!res.ok) {
      toast.show(formatCoreError(res), { isError: true });
      return res;
    }

    const actorOff = sideKey === 'a' ? offA : offD;
    const actorName = actorOff ? officerName(actorOff) : duel.side[sideKey].officerKey;
    const cmdLabel = t(`reboot_tactical2d.duel_cmd_${cmd}`);
    const outcomeText = res.dealt > 0
      ? t(res.crit ? 'reboot_tactical2d.duel_crit_fx' : 'reboot_tactical2d.duel_hit_fx', { dmg: res.dealt })
      : (res.selfDmg > 0 ? t('reboot_tactical2d.duel_recoil_fx', { dmg: res.selfDmg }) : t('reboot_tactical2d.duel_miss_fx'));
    lastLogText = t('reboot_tactical2d.duel_log_action', { name: actorName, cmd: cmdLabel, res: outcomeText });

    anim.active = typeof win?.requestAnimationFrame === 'function';
    anim.age = 0;
    anim.duration = 0.36;
    anim.actor = sideKey;
    anim.cmd = cmd;
    anim.hit = res.hit;
    anim.crit = res.crit;
    anim.dealt = res.dealt;
    anim.selfDmg = res.selfDmg;
    anim.hitTriggered = false;

    refreshAll();
    if (duel.over) {
      finishDuelAndOpenSettlement();
      return res;
    }
    scheduleNextTurnIfAi();
    return res;
  }

  function scheduleNextTurnIfAi() {
    if (destroyed || duel.over || autoRunning) return;
    const nextSide = nextDuelActor(duel);
    if (!nextSide || nextSide === mySide) {
      refreshAll();
      return;
    }
    if (aiTimer) clearTimeout(aiTimer);
    aiTimer = setTimeout(() => {
      aiTimer = null;
      if (destroyed || duel.over) return;
      const aiCmd = chooseSmartDuelCommand(g, duel, aiSide) ?? 'attack';
      triggerDuelCommand(aiSide, aiCmd);
    }, 280);
  }

  function startAutoDuel() {
    if (duel.over || autoRunning) return;
    autoRunning = true;
    if (aiTimer) { clearTimeout(aiTimer); aiTimer = null; }
    runDuelAuto(duel);
    refreshAll();
    finishDuelAndOpenSettlement();
  }

  function syncFieldAfterStandaloneDuel(res) {
    if (!field || !res) return;
    const attUnit = params?.attUnitId != null ? findFieldUnit(field, params.attUnitId) : findFieldUnit(field, duel.side.a.officerId);
    const defUnit = params?.defUnitId != null ? findFieldUnit(field, params.defUnitId) : findFieldUnit(field, duel.side.d.officerId);
    if (field.pool) {
      const fSide = params?.humanSide === 'def' ? 'def' : 'att';
      field.pool[fSide] = Math.max(0, (field.pool[fSide] ?? 0) - ATTACK_MOBILITY_COST);
    }

    for (const u of [attUnit, defUnit]) {
      if (!u) continue;
      const o = getOfficerById(g, u.officerId);
      if (!o) continue;
      u.hp = o.hp;
      u.soldiers = o.soldiers;
      const otherUnitSide = u.side === 'att' ? 'def' : 'att';
      const uOffFaction = u.side === 'att' ? field.attackerFaction : field.defenderFaction;
      if (o.status === 'dead' || o.hp <= 0) {
        u.gone = true;
        u.fate = 'dead';
      } else if (res.loserId === u.officerId && res.loserFate === 'captured') {
        u.gone = true;
        u.fate = 'captured';
        u.capturedBy = otherUnitSide;
      } else if (o.faction !== uOffFaction && o.faction !== NONE) {
        u.side = otherUnitSide;
        u.commander = false;
        u.defected = true;
      }
    }

    field.events?.push({
      day: field.day,
      turn: field.turn,
      type: 'duel_resolved',
      winnerId: res.winnerId,
      loserId: res.loserId,
      reason: res.over?.reason ?? 'duel',
    });

    if (!field.over) {
      for (const side of ['att', 'def']) {
        const alive = getAliveUnits(field, side);
        if (alive.length === 0 || !alive.some((u) => u.commander)) {
          field.over = {
            winner: side === 'att' ? 'def' : 'att',
            loser: side,
            reason: alive.length === 0 ? 'annihilated' : 'commander_lost',
          };
          field.events?.push({ day: field.day, turn: field.turn, type: 'battle_ended', ...field.over });
          break;
        }
      }
    }
  }

  function finishDuelAndOpenSettlement() {
    if (!duel.over || settlementOpened) return;
    settlementOpened = true;
    autoRunning = false;

    if (tactical) {
      // Embedded tactical duel: settle through tactical engine (avoid double settleDuel call).
      resolveTacticalDuel(tactical);
      settledRes = {
        over: duel.over,
        winnerId: duel.over.winner ? duel.side[duel.over.winner].officerId : null,
        loserId: duel.over.loser ? duel.side[duel.over.loser].officerId : null,
        lootedArtifacts: [],
        woundedReports: [],
      };
    } else if (!duel.settled) {
      settledRes = settleDuel(g, duel, { fallbackCityId: field?.cityId });
    }

    const won = duel.over.winner === mySide;
    const winOff = duel.over.winner ? (duel.over.winner === 'a' ? offA : offD) : null;
    const loseOff = duel.over.loser ? (duel.over.loser === 'a' ? offA : offD) : null;
    const lootList = settledRes?.lootedArtifacts ?? [];

    modals.open({
      id: 'duel-settlement',
      narrow: true,
      dismissable: false,
      build: ({ close }) => ({
        title: t(won ? 'reboot_tactical2d.duel_settle_win' : 'reboot_tactical2d.duel_settle_lose', {
          name: winOff ? officerName(winOff) : '-',
        }),
        body: [
          h(doc, 'div', { class: 'rb-card' },
            h(doc, 'div', { class: 'rb-note' }, duelReasonText(duel.over.reason)),
            h(doc, 'div', { class: 'rb-grid-2' },
              h(doc, 'div', { class: 'rb-kv-box' },
                h(doc, 'span', {}, offA ? officerName(offA) : duel.side.a.officerKey),
                h(doc, 'strong', {}, t('reboot_tactical2d.duel_hp_summary', { hp: duel.side.a.hp })),
              ),
              h(doc, 'div', { class: 'rb-kv-box' },
                h(doc, 'span', {}, offD ? officerName(offD) : duel.side.d.officerKey),
                h(doc, 'strong', {}, t('reboot_tactical2d.duel_hp_summary', { hp: duel.side.d.hp })),
              ),
            ),
            h(doc, 'div', {
              class: 'rb-card',
              style: { marginTop: '8px' },
              'data-duel-loot-count': String(lootList.length),
            },
            h(doc, 'strong', {}, t('reboot_tactical2d.duel_loot_title', { n: lootList.length })),
            ...(lootList.length
              ? lootList.map((lt) => {
                const it = g?.artifacts?.[lt.id] ?? lt;
                const label = (lt.key ?? it?.key) ? localizedItemName(it?.key ? it : { key: lt.key }) : String(lt.id ?? '');
                return h(doc, 'div', { class: 'rb-pill is-gold', 'data-duel-loot-item': lt.key ?? '' },
                  `${loseOff ? officerName(loseOff) : ''} → ${label}`);
              })
              : [h(doc, 'div', { class: 'rb-note' }, t('reboot_tactical2d.duel_loot_none'))])),
          ),
        ],
        footer: [
          h(doc, 'button', {
            class: 'rb-btn is-primary',
            type: 'button',
            'data-action': 'duel-return',
            onclick: () => {
              if (!tactical && field) {
                syncFieldAfterStandaloneDuel(settledRes);
              }
              close();
              if (typeof params.onComplete === 'function') {
                params.onComplete(settledRes);
                return;
              }
              if (tactical && shell?.hasView?.('tactical')) {
                shell.openView('tactical', { tactical, field, humanSide: params.humanSide, resume: true });
                return;
              }
              if (field && shell?.hasView?.('war')) {
                shell.openView('war', { field, humanSide: params.humanSide });
              }
            },
          }, t('reboot_tactical2d.duel_btn_return')),
        ],
      }),
    });
  }

  function refreshAll() {
    renderTopbar();
    renderBottomBar();
    drawFrame(0.016);
    modals.refreshAll();
  }

  function frameLoop(ts) {
    if (destroyed) return;
    const dtMs = lastFrameTs ? Math.min(80, ts - lastFrameTs) : 16;
    lastFrameTs = ts;
    drawFrame(dtMs / 1000);
    rafId = win.requestAnimationFrame(frameLoop);
  }

  win?.addEventListener?.('resize', updateMetrics);
  updateMetrics();
  if (!duel.over) nextDuelActor(duel);
  refreshAll();
  if (duel.over) finishDuelAndOpenSettlement();
  else scheduleNextTurnIfAi();

  if (typeof win?.requestAnimationFrame === 'function') {
    rafId = win.requestAnimationFrame(frameLoop);
  }

  const controller = {
    canvas: cv,
    getDuel: () => duel,
    getState: () => ({
      round: duel.round,
      mySide,
      actor: duel.over ? null : nextDuelActor(duel),
      over: duel.over,
      hpA: duel.side.a.hp,
      hpD: duel.side.d.hp,
      lootedArtifacts: settledRes?.lootedArtifacts ?? [],
    }),
    triggerCommand: (cmd) => triggerDuelCommand(mySide, cmd),
    startAutoDuel,
    onLocaleChange: () => {
      cv.setAttribute('aria-label', t('reboot_tactical2d.duel_aria_stage'));
      refreshAll();
    },
    destroy: () => {
      destroyed = true;
      if (aiTimer) clearTimeout(aiTimer);
      if (autoTimer) clearTimeout(autoTimer);
      if (rafId != null) win?.cancelAnimationFrame?.(rafId);
      win?.removeEventListener?.('resize', updateMetrics);
      modals.destroy();
      toast.destroy();
      if (cv.parentNode) cv.parentNode.removeChild(cv);
      if (wsRoot.parentNode) wsRoot.parentNode.removeChild(wsRoot);
      if (win?.__duel2d === controller) delete win.__duel2d;
    },
  };

  if (win) win.__duel2d = controller;
  return controller;
}

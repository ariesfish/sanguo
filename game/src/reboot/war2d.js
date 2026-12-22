// Pure-2D 32x19 Battlefield View & In-Battle HUD Controller (#16 [T-016]).
// Drives src/core/reboot/field.js, field_ai.js, tactical.js, duel.js, warcore.js, and save.js directly.
// Zero three.js, zero WebGL, zero classic modules, zero CJK literals, zero innerHTML.
import { t, has } from '../core/i18n.js';
import { clamp, NONE, RULESET_ID, SCHEMA_VERSION } from '../core/reboot/ruleset.js';
import {
  MAX_HP,
  effStat,
  healthCombatModifiers,
} from '../core/reboot/officer.js';
import {
  getOfficerEquippedItems,
  listStandardShopItems,
} from '../core/reboot/items.js';
import {
  troopCap,
} from '../core/reboot/office.js';
import { evaluateCampaignOutcome } from '../core/reboot/campaign.js';
import {
  FIELD_STRATEGIES,
  FIELD_STRATEGY_BY_ID,
  FIELD_CLINIC_COST,
  ATTACK_MOBILITY_COST,
  HEAVY_TROOP_THRESHOLD,
  TERRAIN,
  TERRAIN_NAMES,
  MAX_BATTLE_DAYS,
  computeDailyRice,
  computeMobilityPool,
  computeTileMoveCost,
  terrainModifiers,
  getAliveUnits,
  getUnitAt,
  getVillageAt,
  getReachableCells,
  getFieldBondSynergy,
  listAvailableStrategies,
  previewStrategy,
  castStrategy,
  castStrategyRun,
  moveUnit,
  endFieldTurn,
  useFieldVillage,
  snapshotField,
  totalSideTroops,
  findFieldUnit,
} from '../core/reboot/field.js';
import {
  stepFieldAiTurn,
  runTacticalWithAi,
} from '../core/reboot/field_ai.js';
import {
  createTacticalBattle,
  settleTacticalBattle,
} from '../core/reboot/tactical.js';
import {
  createDuel,
  runDuelAuto,
  settleDuel,
} from '../core/reboot/duel.js';
import {
  retreatFromField,
  settleFieldBattle,
} from '../core/reboot/warcore.js';
import {
  saveSuspend,
  dropSuspend,
} from '../core/reboot/save.js';
import {
  h,
  clearNode,
  ensureRebootCss,
  formatNum,
  formatSigned,
  playerFactionIdOf,
  getCityById,
  getFactionById,
  getOfficerById,
  cityName,
  factionName,
  officerName,
  itemName,
  officeName,
  relationName,
  healthLabel,
  healthToneClass,
  statAbbr,
  officerAvatar,
  createToastHost,
  createModalManager,
  registerOfficerPortraits,
  formatCoreError,
} from './ui/dom.js';
import { renderPreviewCheckCard } from './ui/preview_card.js';
import { openOfficerDetailModal } from './ui/officer_modal.js';
import { createWar2dBoard } from './war2d_map.js';

const WAR2D_CSS_HREF = 'src/reboot/war2d.css';
const MAX_LOG_ENTRIES = 40;

function ensureWar2dCss(doc) {
  if (!doc?.head) return;
  const existing = doc.head.querySelector?.(`link[href="${WAR2D_CSS_HREF}"]`)
    ?? (Array.isArray(doc.head.children)
      ? doc.head.children.find((n) => String(n.tagName ?? '').toLowerCase() === 'link' && n.getAttribute?.('href') === WAR2D_CSS_HREF)
      : null);
  if (existing) return;
  const link = doc.createElement('link');
  link.setAttribute('rel', 'stylesheet');
  link.setAttribute('href', WAR2D_CSS_HREF);
  doc.head.appendChild(link);
}

function manhattanDist(a, b) {
  return Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
}

function formatWarError(res) {
  const code = res?.code ?? res?.reason ?? 'unknown';
  const k = `reboot_war2d.err_${code}`;
  if (has(k)) {
    return t(k, {
      req: res?.required ?? 0,
      avail: res?.available ?? res?.current ?? res?.cooldownLeft ?? res?.lockoutLeft ?? 0,
      code,
    });
  }
  return formatCoreError(res);
}

function computeDaysLeft(field, side) {
  const troops = totalSideTroops(field, side);
  if (troops <= 0) return 0;
  const daily = computeDailyRice(troops);
  const rice = Math.max(0, Math.round(Number(field.chests?.[side]?.rice ?? 0)));
  return daily > 0 ? Math.floor(rice / daily) : 99;
}

export function createWar2d({
  stageEl,
  rootEl,
  campaign,
  shell = null,
  doc = globalThis.document,
  win = globalThis.window ?? globalThis,
  storage = null,
  fetchJson = null,
  params = {},
  data = null,
} = {}) {
  let g = campaign;
  const field = params?.field;
  if (!field || !field.map?.grid) {
    throw new Error('createWar2d requires params.field');
  }
  if (!field._g) {
    Object.defineProperty(field, '_g', {
      value: g,
      writable: true,
      enumerable: false,
      configurable: true,
    });
  }

  registerOfficerPortraits(data?.officers);
  ensureRebootCss(doc);
  ensureWar2dCss(doc);

  const playerFacId = playerFactionIdOf(g);
  const humanSide = params?.humanSide
    ?? (field.defenderFaction === playerFacId && field.attackerFaction !== playerFacId ? 'def' : 'att');
  const enemySide = humanSide === 'att' ? 'def' : 'att';

  const wsRoot = h(doc, 'div', {
    class: 'rb-ws rb-war-ws',
    'data-reboot-screen': 'war',
    'data-war2d': 'true',
    'data-war-is-pass': String(Boolean(field.isPass)),
    'data-human-side': humanSide,
  });
  clearNode(rootEl);
  rootEl.appendChild(wsRoot);

  const topbar = h(doc, 'header', { class: 'rb-surface rb-war-topbar', 'data-war-topbar': 'true' });
  const rosterDrawer = h(doc, 'aside', { class: 'rb-surface rb-war-roster', 'data-war-roster': 'true' });
  const bottomBar = h(doc, 'footer', { class: 'rb-surface rb-war-bottom', 'data-war-bottom': 'true' });
  const logBox = h(doc, 'aside', { class: 'rb-surface rb-war-log', 'data-war-log': 'true' });
  wsRoot.appendChild(topbar);
  wsRoot.appendChild(rosterDrawer);
  wsRoot.appendChild(bottomBar);
  wsRoot.appendChild(logBox);

  const toast = createToastHost(doc, wsRoot);
  const modals = createModalManager(doc, wsRoot, win);

  const pickDefaultUnit = () => {
    const mine = getAliveUnits(field, humanSide);
    return mine.find((u) => u.commander) ?? mine[0] ?? getAliveUnits(field)[0] ?? null;
  };

  let selectedUnitId = pickDefaultUnit()?.id ?? null;
  let mode = 'move';
  let unitStyle = 'token'; // 'token' | 'sprite'
  let hoveredCell = null;
  let terrainPeek = false;
  const initIsPhone = Boolean(doc?.body?.classList?.contains?.('phone'));
  let logOpen = !initIsPhone;
  let rosterOpen = !initIsPhone;
  let rosterTab = humanSide;
  let settlementReport = null;
  const battleLog = [];

  function pushLog(msg) {
    battleLog.unshift({ day: field.day, text: msg });
    if (battleLog.length > MAX_LOG_ENTRIES) battleLog.length = MAX_LOG_ENTRIES;
  }

  // Seed initial battle start log line
  const battleCity = getCityById(g, field.cityId);
  pushLog(`${t('reboot_war2d.battle_title', { city: cityName(battleCity ?? field.cityKey) })} · ${t(`reboot_war2d.weather_${field.weather}`)} · ${t(`reboot_war2d.wind_${field.windDir}`)}`);

  function getSelectedUnit() {
    const live = getAliveUnits(field);
    let u = live.find((x) => x.id === selectedUnitId) ?? null;
    if (!u) {
      u = pickDefaultUnit();
      selectedUnitId = u?.id ?? null;
    }
    return u;
  }

  function computeSynergyLinks(unit) {
    if (!unit || unit.gone) return { links: [], summary: null };
    const hoveredUnit = hoveredCell ? getUnitAt(field, hoveredCell.x, hoveredCell.y) : null;
    const hoveredFoe = hoveredUnit && hoveredUnit.side !== unit.side ? hoveredUnit : null;
    const syn = getFieldBondSynergy(field, unit, hoveredFoe);
    const links = [];

    for (const a of syn.allies ?? []) {
      const ally = findFieldUnit(field, a.unitId);
      if (!ally || ally.gone) continue;
      links.push({
        kind: 'bond',
        fromUnitId: unit.id,
        toUnitId: ally.id,
        fromX: unit.x,
        fromY: unit.y,
        toX: ally.x,
        toY: ally.y,
        type: a.type,
        bonus: a.bonus,
        distance: a.distance,
      });
    }

    // Highlight any rival enemy within 5 Manhattan tiles (or hovered)
    for (const foe of getAliveUnits(field, unit.side === 'att' ? 'def' : 'att')) {
      if (manhattanDist(unit, foe) > 5 && hoveredFoe?.id !== foe.id) continue;
      const rSyn = getFieldBondSynergy(field, unit, foe);
      if (rSyn.isRival) {
        links.push({
          kind: 'rival',
          fromUnitId: unit.id,
          toUnitId: foe.id,
          fromX: unit.x,
          fromY: unit.y,
          toX: foe.x,
          toY: foe.y,
          type: 'rival',
          bonus: 15,
          distance: manhattanDist(unit, foe),
        });
      }
    }

    return { links, summary: syn };
  }

  function getAdjacentEnemies(unit) {
    if (!unit || unit.gone) return [];
    const opp = unit.side === 'att' ? 'def' : 'att';
    return getAliveUnits(field, opp).filter((e) => manhattanDist(unit, e) === 1);
  }

  function syncBoardState() {
    const sel = getSelectedUnit();
    const canAct = !field.over && field.turn === humanSide && sel && sel.side === humanSide;
    const reachable = (canAct && mode === 'move') ? getReachableCells(field, sel) : null;
    const attackTargets = (canAct && mode === 'attack') ? getAdjacentEnemies(sel) : [];
    const { links } = computeSynergyLinks(sel);
    board.syncState({
      selectedUnitId: sel?.id ?? null,
      mode,
      unitStyle,
      reachable,
      attackTargets,
      stratTargets: [],
      stratSplash: [],
      synergyLinks: links,
      terrainPeek,
    });
  }

  function syncInsets() {
    const isPhone = Boolean(doc?.body?.classList?.contains?.('phone'));
    const left = isPhone ? 6 : (rosterOpen ? 236 : 62);
    board.setInsets(isPhone
      ? { top: 50, bottom: 82, left, right: 6 }
      : { top: 60, bottom: 114, left, right: 10 });
  }

  function checkAndTriggerVictoryUi() {
    if (field.over && !field.settled) {
      openSettlementModal();
    }
  }

  function renderTopbar() {
    clearNode(topbar);
    const attTroops = totalSideTroops(field, 'att');
    const defTroops = totalSideTroops(field, 'def');
    const poolInfo = computeMobilityPool(totalSideTroops(field, humanSide));
    const curMp = Math.round(field.pool?.[humanSide] ?? 0);
    const attDays = computeDaysLeft(field, 'att');
    const defDays = computeDaysLeft(field, 'def');
    const attGold = Math.round(field.chests?.[humanSide]?.gold ?? 0);
    const isPlayerTurn = field.turn === humanSide && !field.over;

    topbar.appendChild(h(doc, 'div', { class: 'rb-war-top-left' },
      h(doc, 'h1', { class: 'rb-war-title' }, t('reboot_war2d.battle_title', { city: cityName(battleCity ?? field.cityKey) })),
      field.isPass ? h(doc, 'span', { class: 'rb-pill is-warn', 'data-war-pass-badge': 'true' }, t('reboot_war2d.pass_badge')) : null,
      h(doc, 'span', { class: 'rb-pill is-gold', 'data-war-day': String(field.day) }, t('reboot_war2d.day_counter', {
        day: field.day,
        max: field.maxDays ?? MAX_BATTLE_DAYS,
      })),
      h(doc, 'span', { class: 'rb-pill', 'data-war-weather': field.weather, 'data-war-wind': field.windDir },
        `${t(`reboot_war2d.weather_${field.weather}`)} · ${t(`reboot_war2d.wind_${field.windDir}`)}`),
      h(doc, 'span', { class: `rb-pill${isPlayerTurn ? ' is-good' : ' is-warn'}`, 'data-war-turn': field.turn },
        t(`reboot_war2d.turn_${field.turn}`)),
    ));

    topbar.appendChild(h(doc, 'div', { class: 'rb-war-top-mid' },
      h(doc, 'span', {
        class: 'rb-war-mp-pill',
        'data-war-mp': `${curMp}/${poolInfo.cap}`,
      }, t('reboot_war2d.mp_label', { cur: curMp, cap: poolInfo.cap, rec: poolInfo.recover })),
      h(doc, 'span', {
        class: `rb-pill${attDays <= 2 && attTroops > 0 ? ' is-bad' : ''}`,
        'data-war-supply-att': String(field.chests?.att?.rice ?? 0),
        'data-war-days-att': String(attDays),
      }, attDays === 0 && attTroops > 0
        ? t('reboot_war2d.supply_starve', { side: t('reboot_war2d.side_att') })
        : t('reboot_war2d.supply_side', {
          side: t('reboot_war2d.side_att'),
          rice: formatNum(field.chests?.att?.rice ?? 0),
          days: attDays,
        })),
      h(doc, 'span', {
        class: `rb-pill rb-war-desktop-only${defDays <= 2 && defTroops > 0 ? ' is-bad' : ''}`,
        'data-war-supply-def': String(field.chests?.def?.rice ?? 0),
        'data-war-days-def': String(defDays),
      }, defDays === 0 && defTroops > 0
        ? t('reboot_war2d.supply_starve', { side: t('reboot_war2d.side_def') })
        : t('reboot_war2d.supply_side', {
          side: t('reboot_war2d.side_def'),
          rice: formatNum(field.chests?.def?.rice ?? 0),
          days: defDays,
        })),
      h(doc, 'span', { class: 'rb-pill is-gold rb-war-desktop-only', 'data-war-gold': String(attGold) },
        t('reboot_war2d.gold_label', { gold: formatNum(attGold) })),
    ));

    topbar.appendChild(h(doc, 'div', { class: 'rb-war-top-right' },
      h(doc, 'button', {
        class: `rb-btn is-sm${rosterOpen ? ' is-active' : ''}`,
        type: 'button',
        'data-action': 'war-toggle-roster',
        onclick: () => { rosterOpen = !rosterOpen; refreshAll(); },
      }, t('reboot_war2d.btn_roster')),
      h(doc, 'button', {
        class: `rb-btn is-sm${unitStyle === 'token' ? ' is-active' : ''}`,
        type: 'button',
        'data-action': 'war-unit-style',
        onclick: () => {
          unitStyle = unitStyle === 'token' ? 'sprite' : 'token';
          refreshAll();
        },
      }, t(unitStyle === 'token' ? 'reboot_war2d.btn_style_token' : 'reboot_war2d.btn_style_sprite')),
      h(doc, 'button', {
        class: `rb-btn is-sm${terrainPeek ? ' is-active' : ''} rb-war-desktop-only`,
        type: 'button',
        'data-action': 'war-terrain-peek',
        onclick: () => { terrainPeek = !terrainPeek; syncBoardState(); renderTopbar(); },
      }, t('reboot_war2d.btn_terrain_peek')),
      h(doc, 'button', {
        class: `rb-btn is-sm${logOpen ? ' is-active' : ''}`,
        type: 'button',
        'data-action': 'war-toggle-log',
        onclick: () => { logOpen = !logOpen; renderLog(); renderTopbar(); },
      }, t('reboot_war2d.btn_log')),
      h(doc, 'button', {
        class: 'rb-btn is-sm',
        type: 'button',
        'data-action': 'war-suspend',
        disabled: Boolean(field.over),
        onclick: suspendBattle,
      }, t('reboot_war2d.btn_suspend')),
      h(doc, 'button', {
        class: 'rb-btn is-sm is-crimson',
        type: 'button',
        'data-action': 'war-retreat',
        disabled: Boolean(field.over),
        onclick: openRetreatModal,
      }, t('reboot_war2d.btn_retreat')),
      h(doc, 'button', {
        class: 'rb-btn is-sm is-primary',
        type: 'button',
        'data-action': 'war-end-turn',
        disabled: !isPlayerTurn,
        onclick: runEndTurn,
      }, t('reboot_war2d.btn_end_turn')),
    ));
  }

  function renderRosterDrawer() {
    clearNode(rosterDrawer);
    const isPhone = Boolean(doc?.body?.classList?.contains?.('phone'));
    rosterDrawer.className = `rb-surface rb-war-roster${rosterOpen ? '' : ' is-collapsed'}`;
    if (!rosterOpen && isPhone) {
      rosterDrawer.hidden = true;
      rosterDrawer.setAttribute('hidden', '');
      return;
    }
    rosterDrawer.hidden = false;
    rosterDrawer.removeAttribute('hidden');

    rosterDrawer.appendChild(h(doc, 'div', { class: 'rb-war-roster-head' },
      h(doc, 'span', { class: 'rb-war-roster-title' }, t('reboot_war2d.roster_title')),
      h(doc, 'button', {
        class: 'rb-btn is-sm',
        type: 'button',
        'data-action': 'war-roster-collapse',
        style: isPhone ? undefined : { minHeight: '26px', padding: '1px 7px', fontSize: '12px' },
        onclick: () => { rosterOpen = !rosterOpen; refreshAll(); },
      }, rosterOpen ? '\u2039' : '\u203A'),
    ));
    if (!rosterOpen) return;

    const allies = getAliveUnits(field, humanSide);
    const enemies = getAliveUnits(field, enemySide);

    rosterDrawer.appendChild(h(doc, 'div', { class: 'rb-war-roster-tabs' },
      h(doc, 'button', {
        class: `rb-btn is-sm rb-war-roster-tab${rosterTab === humanSide ? ' is-active' : ''}`,
        type: 'button',
        'data-roster-tab': humanSide,
        onclick: () => { rosterTab = humanSide; renderRosterDrawer(); },
      }, t('reboot_war2d.roster_tab_ally', { n: allies.length })),
      h(doc, 'button', {
        class: `rb-btn is-sm rb-war-roster-tab${rosterTab === enemySide ? ' is-active' : ''}`,
        type: 'button',
        'data-roster-tab': enemySide,
        onclick: () => { rosterTab = enemySide; renderRosterDrawer(); },
      }, t('reboot_war2d.roster_tab_enemy', { n: enemies.length })),
    ));

    const list = (rosterTab === humanSide ? allies : enemies)
      .slice()
      .sort((a, b) => (b.commander ? 1 : 0) - (a.commander ? 1 : 0) || b.soldiers - a.soldiers || a.id - b.id);
    const sel = getSelectedUnit();
    const adjSet = new Set(sel && sel.side === humanSide ? getAdjacentEnemies(sel).map((e) => e.id) : []);

    const rows = list.map((u) => {
      const off = getOfficerById(g, u.officerId);
      const cap = off ? Math.max(1000, troopCap(g, off)) : 5000;
      const pct = clamp(Math.round((u.soldiers / cap) * 100), 0, 100);
      const onVil = Boolean(getVillageAt(field, u.x, u.y));
      const isSel = sel?.id === u.id;
      const isAdj = adjSet.has(u.id);
      const tags = [];
      if (u.commander) tags.push('\u2605');
      if (onVil) tags.push(t('reboot_war2d.roster_village_tag'));
      if (isAdj) tags.push(t('reboot_war2d.roster_adj_tag'));

      return h(doc, 'button', {
        class: `rb-war-roster-row${isSel ? ' is-selected' : ''}${u.acted ? ' is-acted' : ''}`,
        type: 'button',
        'data-war-roster-unit': String(u.id),
        'data-side': u.side,
        onclick: () => {
          if (u.side !== humanSide && sel && adjSet.has(u.id) && field.turn === humanSide && !field.over) {
            board.centerOnCell(u.x, u.y);
            openEngageModal(sel, u);
            return;
          }
          selectUnit(u.id, true);
          if (isPhone) {
            rosterOpen = false;
            refreshAll();
          }
        },
      },
      off ? officerAvatar(doc, g, off, { variant: 'face', size: 'sm' }) : null,
      h(doc, 'div', { class: 'rb-war-roster-meta' },
        h(doc, 'div', { class: 'rb-war-roster-name' },
          h(doc, 'span', {}, officerName(off ?? u.officerKey)),
          tags.length ? h(doc, 'span', { class: 'rb-war-roster-tag' }, tags.join(' ')) : null,
        ),
        h(doc, 'div', { class: 'rb-war-roster-sub' },
          h(doc, 'span', {}, `${formatNum(u.soldiers)} · HP ${u.hp}`),
          h(doc, 'span', {}, `(${u.x},${u.y})`),
        ),
        h(doc, 'div', { class: 'rb-war-roster-bar' },
          h(doc, 'div', { class: 'rb-war-roster-bar-fill', style: { width: `${pct}%` } }),
        ),
      ));
    });

    rosterDrawer.appendChild(h(doc, 'div', { class: 'rb-war-roster-list' }, ...rows));
  }

  function renderLog() {
    clearNode(logBox);
    if (!logOpen) {
      logBox.hidden = true;
      logBox.setAttribute('hidden', '');
      return;
    }
    logBox.hidden = false;
    logBox.removeAttribute('hidden');
    logBox.appendChild(h(doc, 'div', { class: 'rb-war-log-head' },
      h(doc, 'span', {}, t('reboot_war2d.log_title')),
      h(doc, 'button', {
        class: 'rb-btn is-sm',
        type: 'button',
        style: { minHeight: '22px', padding: '1px 6px', fontSize: '10px' },
        onclick: () => { logOpen = false; renderLog(); renderTopbar(); },
      }, 'x'),
    ));
    logBox.appendChild(h(doc, 'div', { class: 'rb-war-log-list' },
      ...(battleLog.length
        ? battleLog.slice(0, 14).map((item) => h(doc, 'div', { class: 'rb-war-log-entry' },
          h(doc, 'strong', { style: { color: 'var(--gold)' } }, `D${item.day} `),
          h(doc, 'span', {}, item.text)))
        : [h(doc, 'div', { class: 'rb-note' }, t('reboot_war2d.log_empty'))]),
    ));
  }

  function renderBottomHud() {
    clearNode(bottomBar);
    const sel = getSelectedUnit();
    const off = sel ? getOfficerById(g, sel.officerId) : null;
    const isPlayerUnit = sel && sel.side === humanSide && !sel.gone;
    const isPlayerTurn = !field.over && field.turn === humanSide;
    const canCommand = Boolean(isPlayerUnit && isPlayerTurn);
    const curMp = Math.round(field.pool?.[humanSide] ?? 0);

    let unitCard;
    if (!sel) {
      unitCard = h(doc, 'div', { class: 'rb-war-unit-card' }, h(doc, 'span', { class: 'rb-note' }, t('reboot_war2d.unit_none')));
    } else {
      const cap = off ? Math.max(1000, troopCap(g, off)) : 5000;
      const troopPct = clamp((sel.soldiers / cap) * 100, 0, 100);
      const hpPct = clamp((sel.hp / MAX_HP) * 100, 0, 100);
      const moralePct = clamp(sel.morale ?? 70, 0, 100);
      const isHeavy = sel.soldiers > HEAVY_TROOP_THRESHOLD;
      const hl = off?.health ?? 'healthy';
      const fac = getFactionById(g, sel.side === 'att' ? field.attackerFaction : field.defenderFaction);
      const terrId = field.map.grid[sel.y]?.[sel.x] ?? TERRAIN.plain;
      const terrMod = terrainModifiers(terrId, {
        army: sel.army,
        isDefender: sel.side === 'def',
        cityDefense: field.cityDefense,
        isPass: field.isPass,
      });
      const { links, summary } = computeSynergyLinks(sel);
      const bondLinks = links.filter((l) => l.kind === 'bond');
      const rivalLinks = links.filter((l) => l.kind === 'rival');

      unitCard = h(doc, 'div', {
        class: 'rb-war-unit-card',
        'data-war-selected-unit': String(sel.id),
        'data-war-selected-key': sel.officerKey ?? '',
      },
      off ? officerAvatar(doc, g, off, { variant: 'face', size: 'md' }) : null,
      h(doc, 'div', { class: 'rb-war-unit-meta' },
        h(doc, 'div', { class: 'rb-war-unit-row' },
          h(doc, 'span', { class: 'rb-dot', style: { background: fac?.color ?? '#d8b46a' } }),
          h(doc, 'strong', { class: 'rb-war-unit-name' }, `${sel.commander ? '\u2605' : ''}${off ? officerName(off) : sel.officerKey}`),
          off ? h(doc, 'span', { class: 'rb-pill' }, officeName(off.officeRank ?? 0)) : null,
          h(doc, 'span', { class: `rb-pill ${healthToneClass(hl)}` }, healthLabel(hl)),
          h(doc, 'span', { class: 'rb-pill rb-war-desktop-only' }, t(isHeavy ? 'reboot_war2d.unit_weight_heavy' : 'reboot_war2d.unit_weight_light')),
          h(doc, 'span', { class: 'rb-pill rb-war-desktop-only' }, t('reboot_war2d.unit_terrain_def', {
            terrain: t(`reboot_war2d.terrain_${TERRAIN_NAMES[terrId] ?? 'plain'}`),
            def: terrMod.defPct,
          })),
          (sel.holdDays ?? 0) > 0 ? h(doc, 'span', { class: 'rb-pill is-warn' }, t('reboot_war2d.status_hold', { n: sel.holdDays })) : null,
          (sel.qimenDays ?? 0) > 0 ? h(doc, 'span', { class: 'rb-pill is-bad' }, t('reboot_war2d.status_qimen', { n: sel.qimenDays })) : null,
          (sel.tauntedDays ?? 0) > 0 ? h(doc, 'span', { class: 'rb-pill is-warn' }, t('reboot_war2d.status_taunt', { n: sel.tauntedDays })) : null,
        ),
        h(doc, 'div', { class: 'rb-war-bars' },
          h(doc, 'div', { class: 'rb-war-bar-item' },
            h(doc, 'strong', { 'data-unit-troops': String(sel.soldiers) }, t('reboot_war2d.unit_troops', {
              soldiers: formatNum(sel.soldiers),
              cap: formatNum(cap),
            })),
            h(doc, 'div', { class: 'rb-bar-meter' }, h(doc, 'div', { class: 'rb-bar-fill', style: { width: `${troopPct}%` } })),
          ),
          h(doc, 'div', { class: 'rb-war-bar-item' },
            h(doc, 'strong', { 'data-unit-morale': String(sel.morale) }, t(sel.morale < 20 ? 'reboot_war2d.unit_morale_wavering' : 'reboot_war2d.unit_morale', {
              m: sel.morale,
            })),
            h(doc, 'div', { class: 'rb-bar-meter' }, h(doc, 'div', { class: `rb-bar-fill${sel.morale < 20 ? ' is-bad' : ' is-gold'}`, style: { width: `${moralePct}%` } })),
          ),
          h(doc, 'div', { class: 'rb-war-bar-item' },
            h(doc, 'strong', { 'data-unit-hp': String(sel.hp) }, t('reboot_war2d.unit_hp', { hp: sel.hp, max: MAX_HP })),
            h(doc, 'div', { class: 'rb-bar-meter' }, h(doc, 'div', { class: `rb-bar-fill${sel.hp <= 35 ? ' is-bad' : ''}`, style: { width: `${hpPct}%` } })),
          ),
        ),
        h(doc, 'div', { class: 'rb-war-unit-row', 'data-war-synergy': 'true', 'data-synergy-count': String(bondLinks.length) },
          ...(bondLinks.length
            ? [
              h(doc, 'span', { class: 'rb-pill is-good' }, t('reboot_war2d.synergy_header', { pct: summary?.dmgBonusPct ?? 0 })),
              ...bondLinks.map((lnk) => {
                const allyU = findFieldUnit(field, lnk.toUnitId);
                const allyOff = allyU ? getOfficerById(g, allyU.officerId) : null;
                return h(doc, 'span', {
                  class: 'rb-pill is-gold',
                  'data-synergy-ally-id': String(lnk.toUnitId),
                }, `${allyOff ? officerName(allyOff) : ''} ${t('reboot_war2d.synergy_tag', { rel: relationName(lnk.type), pct: lnk.bonus })}`);
              }),
            ]
            : [h(doc, 'span', { class: 'rb-dim-label', 'data-synergy-empty': 'true' }, t('reboot_war2d.synergy_none'))]),
          rivalLinks.length ? h(doc, 'span', { class: 'rb-pill is-bad', 'data-synergy-rival': 'true' }, t('reboot_war2d.synergy_rival')) : null,
        ),
      ));
    }

    // Hover tile inspection readout
    const hoverBox = h(doc, 'div', { class: 'rb-war-hover-panel', 'data-war-hover-info': 'true' });
    if (hoveredCell) {
      const hTerr = field.map.grid[hoveredCell.y]?.[hoveredCell.x] ?? TERRAIN.plain;
      const hTerrMod = terrainModifiers(hTerr, { army: sel?.army ?? 'plain', isDefender: hoveredCell.x === field.map.castle.x && hoveredCell.y === field.map.castle.y, cityDefense: field.cityDefense, isPass: field.isPass });
      const reach = (sel && sel.side === humanSide) ? getReachableCells(field, sel) : null;
      const costToHere = reach?.dist?.get(`${hoveredCell.x},${hoveredCell.y}`);
      const occ = getUnitAt(field, hoveredCell.x, hoveredCell.y);
      const occOff = occ ? getOfficerById(g, occ.officerId) : null;
      const tileLine = t('reboot_war2d.hover_cell', {
        x: hoveredCell.x,
        y: hoveredCell.y,
        terrain: t(`reboot_war2d.terrain_${TERRAIN_NAMES[hTerr] ?? 'plain'}`),
        def: hTerrMod.defPct,
      }) + (costToHere > 0 ? t('reboot_war2d.hover_move_cost', { cost: costToHere }) : '')
        + (occ && occ.side !== humanSide ? t('reboot_war2d.hover_enemy', { name: occOff ? officerName(occOff) : occ.officerKey, troops: occ.soldiers }) : '');
      hoverBox.appendChild(h(doc, 'div', {}, tileLine));
      const hv = getVillageAt(field, hoveredCell.x, hoveredCell.y);
      if (hv) {
        hoverBox.appendChild(h(doc, 'span', { class: 'rb-pill is-gold' }, t(`reboot_war2d.village_sign_${hv.kind}`)));
      }
    } else {
      hoverBox.appendChild(h(doc, 'div', { class: 'rb-note' }, t(isPlayerTurn ? 'reboot_war2d.log_empty' : 'reboot_war2d.hint_wait_turn')));
    }

    const onVillage = sel ? getVillageAt(field, sel.x, sel.y) : null;
    const adjCount = sel ? getAdjacentEnemies(sel).length : 0;
    const isHeld = Boolean(sel && ((sel.holdDays ?? 0) > 0 || (sel.qimenDays ?? 0) > 0));
    const isQimen = Boolean(sel && (sel.qimenDays ?? 0) > 0);

    const actionBar = h(doc, 'div', { class: 'rb-war-actions', 'data-war-actions': 'true' },
      h(doc, 'button', {
        class: `rb-btn is-sm${mode === 'move' ? ' is-active' : ''}`,
        type: 'button',
        'data-war-cmd': 'move',
        disabled: !canCommand || isHeld,
        onclick: () => { mode = 'move'; refreshAll(); },
      }, t('reboot_war2d.cmd_move')),
      h(doc, 'button', {
        class: `rb-btn is-sm is-crimson${mode === 'attack' ? ' is-active' : ''}`,
        type: 'button',
        'data-war-cmd': 'attack',
        disabled: !canCommand || isHeld || adjCount === 0 || curMp < ATTACK_MOBILITY_COST,
        onclick: () => {
          const adjs = getAdjacentEnemies(sel);
          if (adjs.length === 1) {
            openEngageModal(sel, adjs[0]);
          } else {
            mode = 'attack';
            refreshAll();
          }
        },
      }, t('reboot_war2d.cmd_attack')),
      h(doc, 'button', {
        class: 'rb-btn is-sm is-primary',
        type: 'button',
        'data-war-cmd': 'stratagem',
        disabled: !canCommand || isQimen,
        onclick: () => openStratagemModal(sel, null),
      }, t('reboot_war2d.cmd_stratagem')),
      h(doc, 'button', {
        class: 'rb-btn is-sm',
        type: 'button',
        'data-war-cmd': 'village',
        'data-village-kind': onVillage?.kind ?? '',
        disabled: !canCommand || !onVillage,
        onclick: () => openVillageModal(sel),
      }, onVillage ? `${t('reboot_war2d.cmd_village')}·${t(`reboot_war2d.village_sign_${onVillage.kind}`)}` : t('reboot_war2d.cmd_village')),
      h(doc, 'button', {
        class: 'rb-btn is-sm',
        type: 'button',
        'data-war-cmd': 'info',
        disabled: !sel,
        onclick: () => {
          if (!sel) return;
          openOfficerDetailModal({
            doc,
            g,
            gRef: () => g,
            officerId: sel.officerId,
            initialTab: 'stats',
            modals,
            toast,
            onMutate: refreshAll,
          });
        },
      }, t('reboot_war2d.cmd_info')),
      h(doc, 'button', {
        class: 'rb-btn is-sm',
        type: 'button',
        'data-war-cmd': 'next',
        onclick: selectNextUnit,
      }, t('reboot_war2d.cmd_next_unit')),
      h(doc, 'button', {
        class: 'rb-btn is-sm rb-war-desktop-only',
        type: 'button',
        'data-war-cmd': 'zoom-out',
        onclick: () => board.setZoom(board.getCamera().zoom / 1.25),
      }, '-'),
      h(doc, 'button', {
        class: 'rb-btn is-sm rb-war-desktop-only',
        type: 'button',
        'data-war-cmd': 'zoom-in',
        onclick: () => board.setZoom(board.getCamera().zoom * 1.25),
      }, '+'),
      h(doc, 'button', {
        class: 'rb-btn is-sm',
        type: 'button',
        'data-war-cmd': 'focus',
        onclick: () => {
          const s = getSelectedUnit();
          board.focusTacticalView(s ? { x: s.x, y: s.y } : null);
        },
      }, t('reboot_war2d.btn_zoom_focus')),
      h(doc, 'button', {
        class: 'rb-btn is-sm',
        type: 'button',
        'data-war-cmd': 'fit',
        onclick: () => board.fitBoard(),
      }, t('reboot_war2d.btn_zoom_overview')),
    );

    bottomBar.appendChild(unitCard);
    bottomBar.appendChild(hoverBox);
    bottomBar.appendChild(actionBar);
  }

  function refreshAll() {
    syncInsets();
    syncBoardState();
    renderTopbar();
    renderRosterDrawer();
    renderBottomHud();
    renderLog();
    board.renderNow();
    modals.refreshAll();
  }

  function selectUnit(unitId, center = false) {
    const u = findFieldUnit(field, unitId);
    if (!u || u.gone) return false;
    selectedUnitId = u.id;
    mode = 'move';
    if (center) board.centerOnCell(u.x, u.y);
    refreshAll();
    return true;
  }

  function selectNextUnit() {
    const mine = getAliveUnits(field, humanSide);
    if (!mine.length) return;
    const idx = mine.findIndex((u) => u.id === selectedUnitId);
    const next = mine[(idx + 1) % mine.length];
    selectUnit(next.id, board.getCamera().zoom > 1.15);
  }

  function openEngageModal(attUnit, defUnit) {
    const attOff = getOfficerById(g, attUnit.officerId);
    const defOff = getOfficerById(g, defUnit.officerId);

    modals.open({
      id: 'war-engage',
      narrow: true,
      build: ({ close }) => ({
        title: t('reboot_war2d.engage_title', {
          attacker: officerName(attOff ?? attUnit.officerKey),
          defender: officerName(defOff ?? defUnit.officerKey),
        }),
        body: [
          h(doc, 'div', { class: 'rb-card' },
            h(doc, 'div', { class: 'rb-note' }, t('reboot_war2d.engage_prompt', {
              target: officerName(defOff ?? defUnit.officerKey),
              cost: ATTACK_MOBILITY_COST,
            })),
            h(doc, 'div', { class: 'rb-grid-2' },
              h(doc, 'div', { class: 'rb-kv-box' },
                h(doc, 'span', {}, officerName(attOff ?? attUnit.officerKey)),
                h(doc, 'strong', {}, `${formatNum(attUnit.soldiers)} · HP ${attUnit.hp}`),
              ),
              h(doc, 'div', { class: 'rb-kv-box' },
                h(doc, 'span', {}, officerName(defOff ?? defUnit.officerKey)),
                h(doc, 'strong', {}, `${formatNum(defUnit.soldiers)} · HP ${defUnit.hp}`),
              ),
            ),
          ),
        ],
        footer: [
          h(doc, 'button', { class: 'rb-btn', type: 'button', onclick: close }, t('reboot_war2d.cmd_cancel')),
          h(doc, 'button', {
            class: 'rb-btn is-primary',
            type: 'button',
            'data-action': 'war-engage-skirmish',
            disabled: (field.pool?.[humanSide] ?? 0) < ATTACK_MOBILITY_COST,
            onclick: () => {
              const targetTerrId = field.map.grid[defUnit.y][defUnit.x];
              const isCastle = defUnit.side === 'def' && targetTerrId === TERRAIN.castle;
              const tac = createTacticalBattle(g, {
                attackerId: attUnit.officerId,
                defenderId: defUnit.officerId,
                terrain: TERRAIN_NAMES[targetTerrId] ?? 'plain',
                isCastle,
                isPass: Boolean(field.isPass),
                cityDefense: field.cityDefense ?? 0,
                weather: field.weather ?? 'clear',
                windDir: field.windDir ?? 'E',
                humanSide: humanSide === 'def' ? 'd' : 'a',
                field,
              });
              if (shell?.hasView?.('tactical')) {
                close();
                shell.openView('tactical', { tactical: tac, field, humanSide });
                return;
              }
              const sum = runTacticalWithAi(g, tac, { aiSides: ['a', 'd'] });
              settleTacticalBattle(g, tac, { field, spendAttackMobility: true });
              const msg = t('reboot_war2d.engage_skirmish_summary', {
                myLoss: formatNum(sum.a?.losses ?? 0),
                foeLoss: formatNum(sum.d?.losses ?? 0),
              });
              pushLog(msg);
              toast.show(msg);
              board.triggerFx({ x: defUnit.x, y: defUnit.y, text: `-${sum.d?.losses ?? 0}`, color: '#ff8a70' });
              close();
              mode = 'move';
              refreshAll();
              checkAndTriggerVictoryUi();
            },
          }, t('reboot_war2d.engage_skirmish_btn')),
          h(doc, 'button', {
            class: 'rb-btn is-crimson',
            type: 'button',
            'data-action': 'war-challenge-duel',
            disabled: (field.pool?.[humanSide] ?? 0) < ATTACK_MOBILITY_COST || attUnit.hp <= 0 || defUnit.hp <= 0,
            onclick: () => {
              const targetTerrId = field.map.grid[defUnit.y][defUnit.x];
              const duel = createDuel(g, {
                attackerId: attUnit.officerId,
                defenderId: defUnit.officerId,
                humanSide: humanSide === 'def' ? 'd' : 'a',
                field,
              });
              if (shell?.hasView?.('duel')) {
                close();
                shell.openView('duel', {
                  duel,
                  field,
                  attUnitId: attUnit.id,
                  defUnitId: defUnit.id,
                  humanSide,
                  terrain: TERRAIN_NAMES[targetTerrId] ?? 'plain',
                  season: field.season ?? 'spring',
                  weather: field.weather ?? 'clear',
                });
                return;
              }
              runDuelAuto(duel);
              const res = settleDuel(g, duel, { fallbackCityId: field.cityId });
              field.pool[humanSide] = Math.max(0, (field.pool[humanSide] ?? 0) - ATTACK_MOBILITY_COST);

              for (const u of [attUnit, defUnit]) {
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
              field.events.push({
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
                    field.events.push({ day: field.day, turn: field.turn, type: 'battle_ended', ...field.over });
                    break;
                  }
                }
              }
              const winO = res.winnerId != null ? getOfficerById(g, res.winnerId) : null;
              const loseO = res.loserId != null ? getOfficerById(g, res.loserId) : null;
              const msg = t('reboot_war2d.engage_duel_summary', {
                winner: winO ? officerName(winO) : '-',
                loser: loseO ? officerName(loseO) : '-',
                reason: res.over?.reason ?? 'duel',
              });
              pushLog(msg);
              toast.show(msg);
              close();
              mode = 'move';
              refreshAll();
              checkAndTriggerVictoryUi();
            },
          }, t('reboot_war2d.engage_duel_btn')),
        ],
      }),
    });
  }

  function openStratagemModal(casterUnit, presetTargetId = null) {
    if (!casterUnit || casterUnit.gone || casterUnit.side !== humanSide) return;
    const availList = listAvailableStrategies(field, casterUnit);
    const availIds = new Set(availList.map((s) => s.id));
    let selectedStratId = availList[0]?.id ?? FIELD_STRATEGIES[0].id;
    let batchCount = 3;
    const castHistory = [];

    const validTargetsFor = (strat) => {
      if (!strat) return [];
      if (strat.targetSide === 'self') return [casterUnit];
      const sidePool = getAliveUnits(field, strat.targetSide === 'ally' ? casterUnit.side : (casterUnit.side === 'att' ? 'def' : 'att'));
      return sidePool.filter((u) => {
        const cheb = Math.max(Math.abs(casterUnit.x - u.x), Math.abs(casterUnit.y - u.y));
        if (cheb > strat.range) return false;
        const tTerr = field.map.grid[u.y]?.[u.x];
        if (strat.forbidTargetTerrains?.includes(tTerr)) return false;
        return true;
      });
    };

    let selectedTargetId = presetTargetId;

    modals.open({
      id: 'war-stratagem',
      build: ({ close, rerender }) => {
        const strat = FIELD_STRATEGY_BY_ID[selectedStratId] ?? FIELD_STRATEGIES[0];
        const targets = validTargetsFor(strat);
        if (!targets.some((u) => u.id === selectedTargetId)) {
          selectedTargetId = targets[0]?.id ?? null;
        }
        const prev = previewStrategy(field, {
          casterId: casterUnit.id,
          strategyId: strat.id,
          targetId: strat.targetSide === 'self' ? null : selectedTargetId,
        });

        const stratCards = FIELD_STRATEGIES.map((s) => {
          const unlocked = availIds.has(s.id);
          const cd = casterUnit.cooldowns?.[s.id] ?? 0;
          const locked = casterUnit.lockouts?.[s.id] ?? 0;
          const used = casterUnit.uses?.[s.id] ?? 0;
          const isSelected = s.id === strat.id;
          return h(doc, 'button', {
            class: `rb-strat-btn${isSelected ? ' is-active' : ''}${!unlocked || cd > 0 || locked > 0 ? ' is-locked' : ''}`,
            type: 'button',
            'data-strat-id': s.id,
            'aria-pressed': String(isSelected),
            onclick: () => {
              selectedStratId = s.id;
              selectedTargetId = null;
              rerender();
            },
          },
          h(doc, 'div', { class: 'rb-strat-btn-top' },
            h(doc, 'span', {}, t(s.labelKey)),
            h(doc, 'span', { class: 'rb-pill is-gold' }, t('reboot_war2d.strat_cost_mp', { cost: s.cost })),
          ),
          h(doc, 'div', { class: 'rb-strat-btn-sub' },
            h(doc, 'span', {}, t('reboot_war2d.strat_range', { r: s.range })),
            s.aoe ? h(doc, 'span', {}, t('reboot_war2d.strat_aoe_tag')) : null,
            s.highRisk ? h(doc, 'span', { style: { color: 'var(--warn)' } }, t('reboot_war2d.strat_high_risk_tag')) : null,
            !unlocked ? h(doc, 'span', { style: { color: 'var(--bad)' } }, s.requiresQimenUnlock ? t('reboot_war2d.strat_locked_qimen') : t('reboot_war2d.strat_locked_int', { n: s.minInt })) : null,
            cd > 0 ? h(doc, 'span', { style: { color: 'var(--bad)' } }, t('reboot_war2d.strat_cd_active', { n: cd })) : null,
            s.maxUses != null ? h(doc, 'span', {}, t('reboot_war2d.strat_uses_left', { left: Math.max(0, s.maxUses - used), max: s.maxUses })) : null,
          ));
        });

        const casterOff = getOfficerById(g, casterUnit.officerId);
        const modStrip = [];
        if (prev.ok) {
          if (prev.estimatedDamage) {
            modStrip.push(h(doc, 'span', { class: 'rb-pill is-gold', 'data-strat-est': 'true' }, prev.estimatedDamage.perDay
              ? t('reboot_war2d.strat_est_qimen', { dmg: prev.estimatedDamage.expected, days: prev.estimatedDamage.durationDays })
              : t('reboot_war2d.strat_est_dmg', { min: prev.estimatedDamage.min, max: prev.estimatedDamage.max })));
          }
          if (prev.affectedTargetIds?.length > 1) {
            modStrip.push(h(doc, 'span', { class: 'rb-pill' }, t('reboot_war2d.strat_affected_n', { n: prev.affectedTargetIds.length })));
          }
          if (prev.modifiers?.weatherHitMod) {
            modStrip.push(h(doc, 'span', { class: 'rb-pill' }, t('reboot_war2d.strat_mod_weather', { mod: formatSigned(prev.modifiers.weatherHitMod) })));
          }
          if (prev.modifiers?.downwindAligned) {
            modStrip.push(h(doc, 'span', { class: 'rb-pill is-good' }, t('reboot_war2d.strat_mod_downwind')));
          }
          if (prev.modifiers?.terrainHitMod) {
            modStrip.push(h(doc, 'span', { class: 'rb-pill' }, t('reboot_war2d.strat_mod_terrain', { mod: formatSigned(prev.modifiers.terrainHitMod) })));
          }
          if (prev.modifiers?.bondHitBonus > 0) {
            modStrip.push(h(doc, 'span', { class: 'rb-pill is-good' }, t('reboot_war2d.strat_mod_bond', { pct: prev.modifiers.bondHitBonus })));
          }
          if (prev.modifiers?.isRival) {
            modStrip.push(h(doc, 'span', { class: 'rb-pill is-bad' }, t('reboot_war2d.strat_mod_rival')));
          }
        }

        const castOnce = () => {
          const res = castStrategy(field, {
            casterId: casterUnit.id,
            strategyId: strat.id,
            targetId: strat.targetSide === 'self' ? null : selectedTargetId,
          });
          if (!res.ok) {
            toast.show(formatWarError(res), { isError: true });
            return;
          }
          const stratLabel = t(strat.labelKey);
          let line;
          if (res.hit) {
            line = t(res.check?.crit ? 'reboot_war2d.strat_res_crit' : 'reboot_war2d.strat_res_hit', {
              strat: stratLabel,
              roll: res.roll,
              p: res.p,
              dmg: formatNum(res.totalDamage ?? 0),
            });
          } else {
            line = t('reboot_war2d.strat_res_miss', { strat: stratLabel, roll: res.roll, p: res.p });
          }
          castHistory.unshift({ hit: res.hit, line, backlash: res.backlash, bondAssist: res.bondAssist });
          pushLog(line);
          const tgtU = selectedTargetId != null ? findFieldUnit(field, selectedTargetId) : casterUnit;
          if (tgtU) {
            board.triggerFx({
              x: tgtU.x,
              y: tgtU.y,
              text: res.hit ? (res.totalDamage > 0 ? `-${res.totalDamage}` : stratLabel) : `${res.roll}>${res.p}%`,
              color: res.hit ? '#ffd870' : '#ff8a70',
            });
          }
          refreshAll();
          if (field.over) {
            close();
            openSettlementModal();
            return;
          }
          rerender();
        };

        const castBatch = () => {
          const res = castStrategyRun(field, {
            casterId: casterUnit.id,
            strategyId: strat.id,
            targetId: strat.targetSide === 'self' ? null : selectedTargetId,
            maxCasts: batchCount,
          });
          if (!res.ok) {
            toast.show(formatWarError(res), { isError: true });
            return;
          }
          const reasonKey = `reboot_war2d.batch_stop_${res.stopReason}`;
          const stopTxt = has(reasonKey) ? t(reasonKey) : String(res.stopReason ?? 'done');
          const summaryLine = t('reboot_war2d.strat_batch_summary', {
            count: res.count,
            hits: res.hits,
            misses: res.misses,
            dmg: formatNum(res.totalDamage ?? 0),
            reason: stopTxt,
          });
          castHistory.unshift({ hit: res.hits > 0, line: summaryLine, casts: res.casts });
          pushLog(summaryLine);
          const tgtU = selectedTargetId != null ? findFieldUnit(field, selectedTargetId) : casterUnit;
          if (tgtU) {
            board.triggerFx({
              x: tgtU.x,
              y: tgtU.y,
              text: res.totalDamage > 0 ? `-${res.totalDamage}` : `${res.hits}/${res.count}`,
              color: res.hits > 0 ? '#ffd870' : '#ff8a70',
            });
          }
          refreshAll();
          if (field.over) {
            close();
            openSettlementModal();
            return;
          }
          rerender();
        };

        return {
          title: t('reboot_war2d.strat_title', { caster: officerName(casterOff ?? casterUnit.officerKey) }),
          subtitle: [
            h(doc, 'span', { class: 'rb-pill is-gold' }, t('reboot_war2d.mp_label', {
              cur: Math.round(field.pool?.[humanSide] ?? 0),
              cap: computeMobilityPool(totalSideTroops(field, humanSide)).cap,
              rec: computeMobilityPool(totalSideTroops(field, humanSide)).recover,
            })),
          ],
          body: [
            h(doc, 'div', { class: 'rb-strat-split' },
              h(doc, 'div', { class: 'rb-strat-col' },
                h(doc, 'div', { class: 'rb-sec-label' }, t('reboot_war2d.strat_pick_list')),
                h(doc, 'div', { class: 'rb-strat-grid', 'data-strat-grid': 'true' }, ...stratCards),
              ),
              h(doc, 'div', { class: 'rb-strat-col' },
                h(doc, 'div', { class: 'rb-card' },
                  h(doc, 'div', { class: 'rb-card-head' },
                    h(doc, 'span', {}, t(strat.labelKey)),
                    h(doc, 'div', { class: 'rb-row-wrap' },
                      strat.cooldown > 0 ? h(doc, 'span', { class: 'rb-pill' }, t('reboot_war2d.strat_cd_turns', { n: strat.cooldown })) : null,
                      strat.maxUses != null ? h(doc, 'span', { class: 'rb-pill' }, t('reboot_war2d.strat_uses_left', {
                        left: Math.max(0, strat.maxUses - (casterUnit.uses?.[strat.id] ?? 0)),
                        max: strat.maxUses,
                      })) : null,
                    ),
                  ),
                  h(doc, 'div', { class: 'rb-note' }, t(`reboot_field.desc_${strat.id}`)),
                  strat.highRisk ? h(doc, 'div', { class: 'rb-pill is-warn' }, t('reboot_war2d.strat_backlash_warn')) : null,
                  strat.targetSide === 'self'
                    ? h(doc, 'div', { class: 'rb-note' }, t('reboot_war2d.strat_self_target'))
                    : h(doc, 'div', { class: 'rb-form-row' },
                      h(doc, 'span', { class: 'rb-sec-label' }, t('reboot_war2d.strat_target_label')),
                      targets.length
                        ? h(doc, 'select', {
                          class: 'rb-select',
                          'data-strat-target': 'true',
                          style: { maxWidth: '240px' },
                          onchange: (ev) => { selectedTargetId = Number(ev.target.value); rerender(); },
                        }, ...targets.map((tu) => {
                          const tOff = getOfficerById(g, tu.officerId);
                          return h(doc, 'option', {
                            value: String(tu.id),
                            selected: tu.id === selectedTargetId,
                          }, `${officerName(tOff ?? tu.officerKey)} (${formatNum(tu.soldiers)} · HP ${tu.hp})`);
                        }))
                        : h(doc, 'span', { class: 'rb-pill is-bad' }, t('reboot_war2d.strat_no_target')),
                    ),
                  modStrip.length ? h(doc, 'div', { class: 'rb-row-wrap' }, ...modStrip) : null,
                ),
                renderPreviewCheckCard(doc, {
                  preview: prev.ok ? prev : null,
                  errorText: prev.ok ? null : formatWarError(prev),
                  title: t(strat.labelKey),
                  atkMain: prev.ok ? prev.checkParams?.atkMain : null,
                  atkSub: prev.ok ? prev.checkParams?.atkSub : null,
                  defMain: prev.ok ? prev.checkParams?.defMain : null,
                  defSub: prev.ok ? prev.checkParams?.defSub : null,
                  priorUses: prev.ok ? prev.priorUses : null,
                  costLabel: t('reboot_war2d.strat_cost_mp', { cost: strat.cost }),
                }),
                prev.ok ? h(doc, 'div', { class: 'rb-form-row' },
                  h(doc, 'div', { class: 'rb-row-wrap' },
                    h(doc, 'span', { class: 'rb-dim-label' }, t('reboot_war2d.strat_batch_count')),
                    h(doc, 'select', {
                      class: 'rb-select',
                      'data-strat-batch-count': 'true',
                      style: { width: 'auto' },
                      onchange: (ev) => { batchCount = Number(ev.target.value) || 3; },
                    }, ...[2, 3, 5].map((n) => h(doc, 'option', { value: String(n), selected: n === batchCount }, `${n}x`))),
                    h(doc, 'button', {
                      class: 'rb-btn is-sm',
                      type: 'button',
                      'data-action': 'strat-cast-batch',
                      onclick: castBatch,
                    }, t('reboot_war2d.strat_btn_cast_batch')),
                  ),
                  h(doc, 'button', {
                    class: 'rb-btn is-primary',
                    type: 'button',
                    'data-action': 'strat-cast-once',
                    onclick: castOnce,
                  }, t('reboot_war2d.strat_btn_cast_once')),
                ) : null,
                ...castHistory.slice(0, 3).map((entry) => h(doc, 'div', {
                  class: `rb-strat-result${entry.hit ? '' : ' is-miss'}`,
                  'data-strat-result': entry.hit ? 'hit' : 'miss',
                },
                h(doc, 'strong', {}, entry.line),
                entry.backlash ? h(doc, 'div', { style: { color: 'var(--bad)' } }, t('reboot_war2d.strat_res_backlash', {
                  loss: entry.backlash.selfTroopLoss ?? 0,
                  morale: entry.backlash.moraleDelta ?? -8,
                })) : null,
                entry.bondAssist ? h(doc, 'div', { style: { color: 'var(--good)' } }, t('reboot_war2d.strat_res_bond_assist', {
                  name: officerName(getOfficerById(g, entry.bondAssist.helperId)),
                  chip: entry.bondAssist.chipDamage ?? 0,
                })) : null)),
              ),
            ),
          ],
          footer: [
            h(doc, 'button', { class: 'rb-btn', type: 'button', onclick: close }, t('reboot_ui.action_close')),
          ],
        };
      },
    });
  }

  function openVillageModal(unit) {
    if (!unit || unit.gone) return;
    const village = getVillageAt(field, unit.x, unit.y);
    if (!village) {
      toast.show(t('reboot_war2d.err_not_on_village'), { isError: true });
      return;
    }

    const off = getOfficerById(g, unit.officerId);
    let riceMode = 'buy';
    let riceTradeAmount = 200;

    modals.open({
      id: 'war-village',
      narrow: true,
      build: ({ close, rerender }) => {
        const chest = field.chests[unit.side] ?? { gold: 0, rice: 0 };
        if (village.kind === 'clinic') {
          const isHealthy = (off?.health ?? 'healthy') === 'healthy' && unit.hp >= MAX_HP;
          return {
            title: t('reboot_war2d.village_clinic_title', { name: officerName(off ?? unit.officerKey) }),
            body: [
              h(doc, 'div', { class: 'rb-card', 'data-village-clinic': 'true' },
                h(doc, 'div', { class: 'rb-row-wrap' },
                  h(doc, 'span', { class: `rb-pill ${healthToneClass(off?.health ?? 'healthy')}` }, healthLabel(off?.health ?? 'healthy')),
                  h(doc, 'span', { class: 'rb-pill is-gold' }, t('reboot_war2d.gold_label', { gold: formatNum(chest.gold) })),
                ),
                h(doc, 'div', { class: 'rb-note' }, t('reboot_war2d.village_clinic_desc', {
                  health: healthLabel(off?.health ?? 'healthy'),
                  hp: unit.hp,
                  cost: FIELD_CLINIC_COST,
                })),
              ),
            ],
            footer: [
              h(doc, 'button', { class: 'rb-btn', type: 'button', onclick: close }, t('reboot_ui.action_close')),
              h(doc, 'button', {
                class: 'rb-btn is-primary',
                type: 'button',
                'data-action': 'village-clinic-heal',
                disabled: isHealthy || chest.gold < FIELD_CLINIC_COST,
                onclick: () => {
                  const res = useFieldVillage(field, { unitId: unit.id, action: 'clinic' });
                  if (!res.ok) {
                    toast.show(formatWarError(res), { isError: true });
                    return;
                  }
                  const msg = t('reboot_war2d.village_clinic_ok', {
                    name: officerName(off ?? unit.officerKey),
                    hp: res.hp,
                  });
                  pushLog(msg);
                  toast.show(msg);
                  refreshAll();
                  rerender();
                },
              }, t('reboot_war2d.village_clinic_btn', { cost: FIELD_CLINIC_COST })),
            ],
          };
        }

        if (village.kind === 'rice_shop') {
          const daily = computeDailyRice(totalSideTroops(field, unit.side));
          return {
            title: t('reboot_war2d.village_rice_title'),
            body: [
              h(doc, 'div', { class: 'rb-card', 'data-village-rice': 'true' },
                h(doc, 'div', { class: 'rb-pill is-gold' }, t('reboot_war2d.village_rice_rate', {
                  rate: field.riceRate ?? 180,
                  rice: formatNum(chest.rice),
                  daily: formatNum(daily),
                })),
                h(doc, 'div', { class: 'rb-row-wrap' },
                  h(doc, 'button', {
                    class: `rb-btn is-sm${riceMode === 'buy' ? ' is-active' : ''}`,
                    type: 'button',
                    'data-village-rice-mode': 'buy',
                    onclick: () => { riceMode = 'buy'; riceTradeAmount = Math.min(200, Math.max(50, chest.gold)); rerender(); },
                  }, t('reboot_war2d.village_rice_buy')),
                  h(doc, 'button', {
                    class: `rb-btn is-sm${riceMode === 'sell' ? ' is-active' : ''}`,
                    type: 'button',
                    'data-village-rice-mode': 'sell',
                    onclick: () => { riceMode = 'sell'; riceTradeAmount = Math.min(300, Math.max(100, chest.rice)); rerender(); },
                  }, t('reboot_war2d.village_rice_sell')),
                ),
                h(doc, 'div', { class: 'rb-form-row' },
                  h(doc, 'span', {}, t('reboot_war2d.village_rice_amount')),
                  h(doc, 'input', {
                    class: 'rb-input',
                    type: 'number',
                    min: '50',
                    step: '50',
                    'data-village-rice-amount': 'true',
                    value: String(riceTradeAmount),
                    onchange: (ev) => { riceTradeAmount = Math.max(0, Number(ev.target.value) || 0); },
                  }),
                ),
              ),
            ],
            footer: [
              h(doc, 'button', { class: 'rb-btn', type: 'button', onclick: close }, t('reboot_ui.action_close')),
              h(doc, 'button', {
                class: 'rb-btn is-primary',
                type: 'button',
                'data-action': 'village-rice-trade',
                onclick: () => {
                  const res = useFieldVillage(field, riceMode === 'buy'
                    ? { unitId: unit.id, action: 'buy_rice', goldAmount: riceTradeAmount }
                    : { unitId: unit.id, action: 'sell_rice', riceAmount: riceTradeAmount });
                  if (!res.ok) {
                    toast.show(formatWarError(res), { isError: true });
                    return;
                  }
                  const msg = t('reboot_war2d.village_rice_ok', {
                    goldDelta: formatSigned(res.goldDelta),
                    riceDelta: formatSigned(res.riceDelta),
                  });
                  pushLog(msg);
                  toast.show(msg);
                  refreshAll();
                  rerender();
                },
              }, t('reboot_war2d.village_rice_submit')),
            ],
          };
        }

        // Standard-only weapon shop (forbids selling/swapping unique artifacts!)
        const stdItems = listStandardShopItems(g);
        const equipped = off ? getOfficerEquippedItems(g, off) : {};

        return {
          title: t('reboot_war2d.village_weapon_title', { name: officerName(off ?? unit.officerKey) }),
          body: [
            h(doc, 'div', { class: 'rb-village-lock-banner', 'data-war-artifact-lock': 'true' },
              t('reboot_war2d.village_artifact_lock_banner')),
            h(doc, 'div', { class: 'rb-row-wrap' },
              h(doc, 'span', { class: 'rb-pill is-gold' }, t('reboot_war2d.gold_label', { gold: formatNum(chest.gold) })),
            ),
            h(doc, 'div', { class: 'rb-shop-list', 'data-village-shop-list': 'true' },
              ...stdItems.map((it) => {
                const holder = equipped[it.slot];
                const artLocked = holder?.system === 'artifact';
                const alreadyEquipped = (it.slot === 'weapon' && off?.stdWeapon === it.id)
                  || (it.slot === 'armor' && off?.stdArmor === it.id);
                const statsSummary = Object.entries(it.stats ?? {})
                  .filter(([, v]) => Number(v) > 0)
                  .map(([k, v]) => `${statAbbr(k)} +${v}`)
                  .join(' · ');
                return h(doc, 'div', {
                  class: `rb-shop-row${artLocked ? ' is-locked' : ''}`,
                  'data-shop-item-id': String(it.id),
                  'data-shop-item-system': it.system,
                  'data-slot-locked': String(artLocked),
                },
                h(doc, 'div', {},
                  h(doc, 'strong', {}, itemName(it)),
                  ' ',
                  statsSummary ? h(doc, 'span', { class: 'rb-pill' }, statsSummary) : null,
                  artLocked ? h(doc, 'div', { class: 'rb-dim-label', style: { color: 'var(--bad)' } },
                    `${t('reboot_war2d.village_slot_locked_art')} (${itemName(holder)})`) : null,
                ),
                h(doc, 'button', {
                  class: `rb-btn is-sm${alreadyEquipped ? ' is-active' : ' is-primary'}`,
                  type: 'button',
                  'data-action': 'village-buy-item',
                  'data-item-id': String(it.id),
                  disabled: artLocked || alreadyEquipped || chest.gold < it.price,
                  onclick: () => {
                    const res = useFieldVillage(field, { unitId: unit.id, action: 'buy_item', itemId: it.id });
                    if (!res.ok) {
                      toast.show(formatWarError(res), { isError: true });
                      return;
                    }
                    const msg = t('reboot_war2d.village_weapon_ok', {
                      name: officerName(off ?? unit.officerKey),
                      item: itemName(it),
                      soldiers: formatNum(res.soldiers),
                    });
                    pushLog(msg);
                    toast.show(msg);
                    refreshAll();
                    rerender();
                  },
                }, alreadyEquipped ? t('reboot_war2d.village_already_equipped') : t('reboot_war2d.village_btn_buy_std', { price: it.price })));
              }),
            ),
          ],
          footer: [
            h(doc, 'button', { class: 'rb-btn', type: 'button', onclick: close }, t('reboot_ui.action_close')),
          ],
        };
      },
    });
  }

  function suspendBattle() {
    if (field.over) return false;
    g.ruleset = RULESET_ID;
    g.schemaVersion = g.schemaVersion ?? SCHEMA_VERSION;
    g.player = playerFacId;
    const saved = saveSuspend({
      game: g,
      battle: {
        version: 1,
        humanSide,
        field: snapshotField(field),
      },
    }, storage);
    if (!saved) {
      toast.show(t('reboot_ui.err_default', { code: 'suspend_failed' }), { isError: true });
      return false;
    }
    toast.show(t('reboot_war2d.suspend_saved_toast'));
    shell?.openTitle?.();
    return true;
  }

  function openRetreatModal() {
    if (field.over) return;
    modals.open({
      id: 'war-retreat',
      narrow: true,
      build: ({ close }) => ({
        title: t('reboot_war2d.retreat_title'),
        body: [
          h(doc, 'div', { class: 'rb-note' }, t('reboot_war2d.retreat_desc')),
        ],
        footer: [
          h(doc, 'button', { class: 'rb-btn', type: 'button', onclick: close }, t('reboot_war2d.cmd_cancel')),
          h(doc, 'button', {
            class: 'rb-btn is-crimson',
            type: 'button',
            'data-action': 'confirm-war-retreat',
            onclick: () => {
              const ret = retreatFromField(field, humanSide);
              if (!ret.ok) {
                toast.show(formatWarError(ret), { isError: true });
                return;
              }
              dropSuspend(storage);
              close();
              openSettlementModal();
            },
          }, t('reboot_war2d.retreat_confirm')),
        ],
      }),
    });
  }

  function openSettlementModal() {
    if (!field.over) return;
    const won = field.over.winner === humanSide;
    const captured = field.units.filter((u) => u.fate === 'captured' && u.side !== humanSide);
    const captureDecisions = Object.fromEntries(captured.map((u) => [u.officerId, 'recruit']));

    if (!field.settled) {
      settlementReport = settleFieldBattle(g, field, { captureDecisions });
      dropSuspend(storage);
      const outcome = evaluateCampaignOutcome(g);
      if (outcome?.ended) g.ended = outcome;
      shell?.setCampaign?.(g);
    }

    modals.open({
      id: 'war-settlement',
      narrow: true,
      build: ({ close }) => {
        const rep = settlementReport;
        const dev = rep?.devastation;
        const reasonKey = `reboot_war2d.settle_reason_${field.over.reason}`;
        const reasonText = has(reasonKey) ? t(reasonKey) : String(field.over.reason);

        return {
          title: t(won ? 'reboot_war2d.settle_title_win' : 'reboot_war2d.settle_title_lose', {
            city: cityName(battleCity ?? field.cityKey),
          }),
          body: [
            h(doc, 'div', { class: 'rb-card' },
              h(doc, 'div', { class: 'rb-row-wrap' },
                h(doc, 'span', { class: `rb-pill ${won ? 'is-good' : 'is-bad'}` }, reasonText),
                h(doc, 'span', { class: 'rb-pill' }, t('reboot_war2d.settle_summary_stats', {
                  days: rep?.daysElapsed ?? field.day,
                  wounds: rep?.woundedReports?.length ?? 0,
                  dead: rep?.deadIds?.length ?? 0,
                  loot: rep?.lootedArtifacts?.length ?? 0,
                })),
              ),
              dev ? h(doc, 'div', { class: 'rb-note' }, dev.isPass
                ? t('reboot_war2d.settle_pass_exempt', { def: dev.defenseLoss ?? 0 })
                : t('reboot_war2d.settle_devastation', {
                  pop: formatNum(dev.popLoss ?? 0),
                  comm: dev.commerceLoss ?? 0,
                  ord: dev.orderLoss ?? 0,
                  def: dev.defenseLoss ?? 0,
                  months: dev.warTornMonths ?? 0,
                })) : null,
            ),
            captured.length ? h(doc, 'div', { class: 'rb-card' },
              h(doc, 'div', { class: 'rb-card-head' }, t('reboot_war2d.settle_prisoners_title', { n: captured.length })),
              ...captured.map((cu) => {
                const cOff = getOfficerById(g, cu.officerId);
                return h(doc, 'div', { class: 'rb-row-wrap' },
                  h(doc, 'span', {}, officerName(cOff ?? cu.officerKey)),
                  h(doc, 'span', { class: 'rb-pill is-good' }, t('reboot_war2d.settle_recruit')),
                );
              }),
            ) : null,
          ],
          footer: [
            h(doc, 'button', {
              class: 'rb-btn is-primary',
              type: 'button',
              'data-action': 'war-return-strategy',
              onclick: () => {
                close();
                shell?.openView?.('strategy', { focusCityId: field.cityId });
              },
            }, t('reboot_war2d.settle_btn_confirm')),
          ],
        };
      },
    });
  }

  function runEndTurn() {
    if (field.over || field.turn !== humanSide) return;
    mode = 'move';
    const turnRes = endFieldTurn(field);
    if (turnRes.dayAdvanced) {
      pushLog(t('reboot_war2d.log_day_advance', {
        day: turnRes.day,
        attRice: turnRes.riceConsumed?.att ?? 0,
        defRice: turnRes.riceConsumed?.def ?? 0,
      }));
      if (turnRes.weatherChanged) {
        pushLog(t('reboot_war2d.log_weather', {
          weather: t(`reboot_war2d.weather_${turnRes.weather}`),
          wind: t(`reboot_war2d.wind_${turnRes.windDir}`),
        }));
      }
    }

    let guard = 0;
    while (!field.over && field.turn !== humanSide && guard < 4) {
      guard += 1;
      const aiSide = field.turn;
      const aiRes = stepFieldAiTurn(g, field, { side: aiSide });
      if (!aiRes.ok) break;
      for (const act of aiRes.actions ?? []) {
        if (act.type === 'move') {
          const u = findFieldUnit(field, act.unitId);
          const off = u ? getOfficerById(g, u.officerId) : null;
          pushLog(t('reboot_war2d.log_move', {
            name: off ? officerName(off) : (u?.officerKey ?? ''),
            x: act.toX,
            y: act.toY,
            cost: act.cost ?? 0,
          }));
        } else if (act.type === 'strategy') {
          const stratDef = FIELD_STRATEGY_BY_ID[act.strategyId];
          pushLog(`${t(stratDef?.labelKey ?? act.strategyId)}${act.hit ? '!' : ' x'}`);
        } else if (act.type === 'skirmish') {
          pushLog(t('reboot_war2d.engage_skirmish_summary', { myLoss: '-', foeLoss: '-' }));
        }
      }
      if (aiRes.turnEnd?.dayAdvanced) {
        pushLog(t('reboot_war2d.log_day_advance', {
          day: aiRes.turnEnd.day,
          attRice: aiRes.turnEnd.riceConsumed?.att ?? 0,
          defRice: aiRes.turnEnd.riceConsumed?.def ?? 0,
        }));
        if (aiRes.turnEnd.weatherChanged) {
          pushLog(t('reboot_war2d.log_weather', {
            weather: t(`reboot_war2d.weather_${aiRes.turnEnd.weather}`),
            wind: t(`reboot_war2d.wind_${aiRes.turnEnd.windDir}`),
          }));
        }
      } else {
        pushLog(t('reboot_war2d.log_ai_turn', { side: t(`reboot_war2d.side_${aiSide}`) }));
      }
    }

    refreshAll();
    checkAndTriggerVictoryUi();
  }

  function handleBoardClick(cell) {
    if (field.over) {
      openSettlementModal();
      return;
    }
    const clickedUnit = (cell.hitUnitId != null ? findFieldUnit(field, cell.hitUnitId) : null)
      ?? getUnitAt(field, cell.x, cell.y);
    const sel = getSelectedUnit();

    if (clickedUnit && clickedUnit.side === humanSide) {
      selectUnit(clickedUnit.id, false);
      return;
    }

    if (field.turn !== humanSide || !sel || sel.side !== humanSide) return;

    if (mode === 'attack' || (clickedUnit && clickedUnit.side !== humanSide && manhattanDist(sel, clickedUnit) === 1)) {
      if (clickedUnit && clickedUnit.side !== humanSide && manhattanDist(sel, clickedUnit) === 1) {
        if ((sel.holdDays ?? 0) > 0 || (sel.qimenDays ?? 0) > 0) {
          toast.show(formatWarError({ code: (sel.qimenDays ?? 0) > 0 ? 'unit_trapped_qimen' : 'unit_held' }), { isError: true });
          return;
        }
        openEngageModal(sel, clickedUnit);
        return;
      }
      mode = 'move';
      refreshAll();
      return;
    }

    const reach = getReachableCells(field, sel);
    const key = `${cell.x},${cell.y}`;
    if (!clickedUnit && reach.dist.has(key) && (cell.x !== sel.x || cell.y !== sel.y)) {
      const mv = moveUnit(field, { unitId: sel.id, toX: cell.x, toY: cell.y });
      if (!mv.ok) {
        toast.show(formatWarError(mv), { isError: true });
        return;
      }
      const selOff = getOfficerById(g, sel.officerId);
      pushLog(t('reboot_war2d.log_move', {
        name: selOff ? officerName(selOff) : sel.officerKey,
        x: mv.toX,
        y: mv.toY,
        cost: mv.cost,
      }));
      if (mv.ambush) {
        const msg = t('reboot_war2d.log_ambush', {
          target: selOff ? officerName(selOff) : sel.officerKey,
          dmg: mv.ambush.damage ?? 0,
        });
        pushLog(msg);
        toast.show(msg, { isError: true });
        board.triggerFx({ x: mv.toX, y: mv.toY, text: `-${mv.ambush.damage ?? 0}`, color: '#ff7058' });
      }
      refreshAll();
      checkAndTriggerVictoryUi();
    }
  }

  const board = createWar2dBoard({
    stageEl,
    doc,
    win,
    fetchJson,
    field,
    g: () => g,
    humanSide,
    proceduralOnly: Boolean(params?.proceduralOnly),
    callbacks: {
      onHoverCell: (cell) => {
        hoveredCell = cell;
        renderBottomHud();
        syncBoardState();
      },
      onClickCell: handleBoardClick,
    },
  });

  const onKeyDown = (ev) => {
    if (['INPUT', 'TEXTAREA', 'SELECT'].includes(ev.target?.tagName)) return;
    if (ev.key === 't' || ev.key === 'T') {
      if (!terrainPeek) {
        terrainPeek = true;
        syncBoardState();
        renderTopbar();
      }
      return;
    }
    if (ev.key === 'r' || ev.key === 'R') {
      const s = getSelectedUnit();
      board.focusTacticalView(s ? { x: s.x, y: s.y } : null);
      return;
    }
    const panStep = 64;
    if (ev.key === 'ArrowLeft' || ev.key === 'a' || ev.key === 'A') { board.panBy(panStep, 0); return; }
    if (ev.key === 'ArrowRight' || ev.key === 'd' || ev.key === 'D') { board.panBy(-panStep, 0); return; }
    if (ev.key === 'ArrowUp' || ev.key === 'w' || ev.key === 'W') { board.panBy(0, panStep); return; }
    if (ev.key === 'ArrowDown' || ev.key === 's' || ev.key === 'S') { board.panBy(0, -panStep); }
  };
  const onKeyUp = (ev) => {
    if (ev.key === 't' || ev.key === 'T') {
      if (terrainPeek) {
        terrainPeek = false;
        syncBoardState();
        renderTopbar();
      }
    }
  };
  let wasPhone = Boolean(doc?.body?.classList?.contains?.('phone'));
  const onResize = () => {
    const isNowPhone = Boolean(doc?.body?.classList?.contains?.('phone'));
    if (isNowPhone !== wasPhone) {
      logOpen = !isNowPhone;
      rosterOpen = !isNowPhone;
      wasPhone = isNowPhone;
      syncInsets();
      board.focusTacticalView();
    }
    refreshAll();
  };

  win?.addEventListener?.('keydown', onKeyDown);
  win?.addEventListener?.('keyup', onKeyUp);
  win?.addEventListener?.('resize', onResize);

  syncInsets();
  board.focusTacticalView();
  refreshAll();
  checkAndTriggerVictoryUi();

  const controller = {
    board,
    getField: () => field,
    getCampaign: () => g,
    getHumanSide: () => humanSide,
    getState: () => ({
      day: field.day,
      turn: field.turn,
      weather: field.weather,
      windDir: field.windDir,
      isPass: field.isPass,
      selectedUnitId,
      mode,
      unitStyle,
      rosterOpen,
      over: field.over,
    }),
    setUnitStyle: (next) => {
      unitStyle = next === 'token' ? 'token' : 'sprite';
      refreshAll();
    },
    setRosterOpen: (open) => {
      rosterOpen = Boolean(open);
      refreshAll();
    },
    getSynergyLinks: () => computeSynergyLinks(getSelectedUnit()).links,
    selectUnit,
    openStratagemModal: (tgtId = null) => openStratagemModal(getSelectedUnit(), tgtId),
    openVillageModal: () => openVillageModal(getSelectedUnit()),
    openEngageModal: (enemyId) => {
      const sel = getSelectedUnit();
      const foe = findFieldUnit(field, enemyId);
      if (sel && foe) openEngageModal(sel, foe);
    },
    suspendBattle,
    runEndTurn,
    refreshAll,
    onLocaleChange: () => {
      board.refreshLocale();
      refreshAll();
    },
    destroy: () => {
      win?.removeEventListener?.('keydown', onKeyDown);
      win?.removeEventListener?.('keyup', onKeyUp);
      win?.removeEventListener?.('resize', onResize);
      modals.destroy();
      toast.destroy();
      board.destroy();
      if (wsRoot.parentNode) wsRoot.parentNode.removeChild(wsRoot);
      if (win?.__war2d === controller) delete win.__war2d;
    },
  };

  if (win) win.__war2d = controller;
  return controller;
}

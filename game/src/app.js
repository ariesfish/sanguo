// Game shell: renderer and screens (title → setup → strategy ⇄ war ⇄ cut-in), the HUD, and the
// io bridge the rules core (core/game.js run loop) calls for events, AI turns, wars and the player turn.
// lang.js first: in 繁體 it patches the page's text sinks before any module below writes to them.
import { toHans, lang, savedLang, setLang, LANGS, rawText } from './lang.js';
import { t, tn } from './core/i18n.js';
import { resolveRuleset } from './core/reboot/ruleset.js';

const ACTIVE_RULESET = resolveRuleset(location.search, (() => { try { return localStorage.getItem('haou-ruleset'); } catch { return null; } })());
document.body.dataset.ruleset = ACTIVE_RULESET;

function switchRuleset(target) {
  const next = target === 'classic' ? 'classic' : 'reboot';
  try { localStorage.setItem('haou-ruleset', next); } catch {}
  const url = new URL(location.href);
  url.searchParams.set('ruleset', next);
  location.assign(url.toString());
}

if (ACTIVE_RULESET === 'reboot') {
  const { bootReboot } = await import('./reboot/shell.js');
  await bootReboot({ switchRuleset });
} else {
  await bootClassic();
}

async function bootClassic() {
const [
  { actName },
  { viewport },
  { syncHas },
  THREE,
  { CSS2DRenderer },
  { terrainTextures },
  { createPost },
  { createQuality, savedQuality, warView },
  { frameCap, pacer },
  { loadManifest, loadPixelTexture, equipIcon },
  { Audio },
  { playVignette, sceneFor, cueFor, sceneFrame, vignettesOn, setVignettes, recordText, warWindow },
  { playUnification, playFall },
  { createStrategy, colorOf },
  { createStrategyFlat },
  { createStrategyShell },
  { loadSandtable },
  { createTitle },
  { bootSplash },
  { createTacticalView },
  { createDuelView },
  { runTactical, resetFormations },
  { createWarView },
  { createWarNav },
  { createWarRoster },
  { loadWarGround },
  { FLAT_INSET },
  { PHONE, phoneTouch, cityFold, hint },
  { unitCard },
  G,
  { genericArt },
  B,
  { aiTurn, aiDomestic },
  { suspend, peekSuspend, takeSuspend, dropSuspend, withSuspendLock },
  { warFate },
  { setupWar, occupyEmpty, resolveWar, loserQueue, winnerQueue, retreatOptions },
  { Field, STRAT_INFO },
  { $, $$, keyName, h, pressable, clear, root, layer, modal, message, toast, banner, officerRow, officerTable, pickOfficers, sliders, confirmBox, face, avatar, figure, blocking },
  { loadArt, classicPack, artSet, setArtSet, importArt, removeArt, artLost, ART_SETS, CLASSIC_ONLINE, onlineArt, nativeApp, downloadArt, cancelDownload, artUnchosen, artSample },
  { MONTH_NAMES, SEASON_OF, WEATHER_OF },
  { ORIGINAL, PACES, paceSpeed, paceLabel, setPace, paced, hold },
  { shakeLevel, setShakeLevel, onShake },
  { labelSizeText, cycleLabelSize },
  { uiSizeOn, uiSizeLabel, uiSizeNote, onUiZoom, cycleUiSize },
  { RECORD_ACTIONS, recordAction, recordKey, configureRecordButton, resetRecordButtons },
  { controls, quickSaveKey },
  { createPad, sendKey, walk, focusFirst, firstIn, focusables, isControl, shown, glyphOf },
  { fresh: freshInput, padPressed, GUARD },
  { PREF, readFlag, writeFlag, readPref, writePref },
] = await Promise.all([
  import('./acts.js'),
  import('./viewport.js'),
  import('./hasstate.js'), // the state classes phone.css and ui.css select in place of :has() (old Android WebViews)
  import('three'),
  import('three/addons/renderers/CSS2DRenderer.js'),
  import('./pixel.js'),
  import('./post.js'),
  import('./quality.js'),
  import('./framecap.js'),
  import('./assets.js'),
  import('./audio.js'),
  import('./vignette.js'),
  import('./ending.js'),
  import('./strategy.js'),
  import('./strategyflat.js'),
  import('./strategyshell.js'),
  import('./sandtable.js'),
  import('./titlescreen.js'),
  import('./bootsplash.js'),
  import('./tacticalview.js'),
  import('./duelview.js'),
  import('./tacticalhud.js'),
  import('./warview.js'),
  import('./warnav.js'),
  import('./warroster.js'),
  import('./warplate.js'),
  import('./warmap2d.js'),
  import('./phone.js'),
  import('./warcard.js'),
  import('./core/game.js'),
  import('./core/pack.js'),
  import('./core/batch.js'),
  import('./core/ai.js'),
  import('./core/suspend.js'),
  import('./warreport.js'),
  import('./core/warcore.js'),
  import('./core/field.js'),
  import('./ui.js'),
  import('./artset.js'),
  import('./seasons.js'),
  import('./pace.js'),
  import('./fx.js'),
  import('./labelsize.js'),
  import('./uiscale.js'),
  import('./padrecords.js'),
  import('./controls.js'),
  import('./pad.js'),
  import('./commitguard.js'),
  import('./prefs.js'),
]);

const { name, cityName, NONE } = G;
const factionName = (f) => G.factionName(g, f);
// Everything the title waits for is asked for at once; each optional list fails on its own (an empty list), as when they were
// fetched one after another, and is applied in the same order (the portrait list over the manifest's).
const json = (url) => fetch(url, { cache: 'no-store' }).then((r) => r.json());
const optional = (p) => p.catch(() => null);
// Text from outside the game (an error's message) going into markup (a toast): shown as its own characters, never as tags.
const escHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
// The data pack in play (core/pack.js, ?pack= or the title screen's choice): { pack, errors }, errors when it would not load.
let packLoad = null;
// Officers' pictures (src/artset.js): the shipped set, or the player's 旧版立绘包 in the desktop window when chosen.
const [D, files, , titleArt, officerList, duelList, marchList, troopList] = await Promise.all([
  G.loadWithPack().then((r) => { packLoad = r; return G.data(); }), loadManifest(), loadArt({ desk: !!window.desktop || nativeApp() }),
  fetch('assets/ai/title.webp', { method: 'HEAD' }).then((r) => r.ok, () => false),
  optional(json('assets/ai/sprites/officers/index.json')), optional(json('assets/ai/sprites/duel/index.json')),
  optional(json('assets/ai/sprites/march/index.json')), optional(json('assets/ai/sprites/troops/index.json')),
]);
if (titleArt) files.titleArt = 'assets/ai/title.webp';
const T = terrainTextures();
const audio = new Audio(files.audio, files.music);
// ?mute: silent page for development and automated tests (AGENTS.md).
if (new URLSearchParams(location.search).has('mute')) audio.setMuted(true, { keep: false });
const sprites = {};
// Star officers' own battle sprites (tools/gen_sprites_codex.sh); loaded when they take the field.
const officerSprites = Array.isArray(officerList) ? officerList : [];
// 单挑 action strips (tools/slice_duel_frames.py): star officers' own, plus the two generic generals'.
const duelStrips = Array.isArray(duelList) ? duelList : [];
async function loadDuelStrip(key) {
  if (!duelStrips.includes(String(key)) || sprites[`duel-${key}`]) return;
  const strip = async (k) => ({ meta: await (await fetch(`assets/ai/sprites/duel/${k}.json`)).json(), tex: await loadPixelTexture(`assets/ai/sprites/duel/${k}.png`) });
  // The 白兵 board also turns him to face along a column with his front / back strip (<key>-turn); in a 单挑 his
  // horse wheels round through that strip and the three-quarter views between it and his side (<key>-wheel).
  // The third sheet (<key>-c: 舍身 run, crushing hit, defeat and triumph; tools/slice_duel_extra.py) only for the riders
  // listed in extra.json, so the others ask for no file they do not have.
  extraStrips ||= json('assets/ai/sprites/duel/extra.json').catch(() => []);
  spinStrips ||= json('assets/ai/sprites/duel/spin.json').catch(() => []);
  leapStrips ||= json('assets/ai/sprites/duel/leap.json').catch(() => []);
  const extra = (await extraStrips).includes(String(key)) ? await strip(`${key}-c`).catch(() => null) : null;
  const spin = (await spinStrips).includes(String(key)) ? await strip(`${key}-spin`).catch(() => null) : null;
  const leap = (await leapStrips).includes(String(key)) ? await strip(`${key}-leap`).catch(() => null) : null;
  try { sprites[`duel-${key}`] = { ...(await strip(key)), turn: await strip(`${key}-turn`).catch(() => null), wheel: await strip(`${key}-wheel`).catch(() => null), extra, spin, leap }; } catch {}
}
let extraStrips = null, spinStrips = null, leapStrips = null;
// War-map march strips: each side's general from the side, three-quarter front and three-quarter back,
// standing and walking (tools/slice_march_frames.py); star officers ride in their own, built from their
// 单挑 strips (tools/build_officer_march.py) and loaded when they take the field.
const loadMarch = async (key) => {
  try { sprites[`march-${key}`] = { meta: await (await fetch(`assets/ai/sprites/march/${key}.json`, { cache: 'no-store' })).json(), tex: await loadPixelTexture(`assets/ai/sprites/march/${key}.png`) }; } catch {}
};
const marchStrips = Array.isArray(marchList) ? marchList : [];
// A pack's officer rides in the strips of the officer he borrows his pictures from (core/pack.js `like`): loaded under that one's
// key, then known by his own as well, so every lookup by id finds them.
// The generic generals' spear and sword sets (core/pack.js genericArt) come along for every war, all four: a general who buys a
// weapon of another class at the field's 武器店 changes his look on the spot (war/interact.js shop).
const GENERIC_ARMED = ['attacker', 'defender'].flatMap((s) => [0, 16].map((w) => genericArt(s, w))); // 0 a sword, 16 a spear
const loadOfficerMarch = async (ids) => Promise.all([...(await Promise.all(ids.map(async (id) => [id, await battleArt(id)]))).filter(([, a]) => marchStrips.includes(String(a)))
  .map(async ([id, a]) => { if (!sprites[`march-${a}`]) await loadMarch(a); if (id !== a && sprites[`march-${a}`]) sprites[`march-${id}`] = sprites[`march-${a}`]; }),
  ...GENERIC_ARMED.filter((k) => marchStrips.includes(k) && !sprites[`march-${k}`]).map(loadMarch)]);
// 白兵 troop action strips (tools/slice_troop_frames.py): <side>-<soldier|archer|cavalry>[-v2], each with its -turn strip.
const loadTroops = async () => {
  try {
    const strip = async (k) => ({ meta: await (await fetch(`assets/ai/sprites/troops/${k}.json`)).json(), tex: await loadPixelTexture(`assets/ai/sprites/troops/${k}.png`) });
    // Each look's front / back strip (<key>-turn) rides along with its side strip when it exists.
    await Promise.all(troopList.map(async (k) => { try { sprites[`troop-${k}`] = { ...(await strip(k)), turn: await strip(`${k}-turn`).catch(() => null) }; } catch {} }));
  } catch {}
};
// A pack faction's troop looks (core/pack.js TROOP_LOOKS: 战象, 蛮兵, 足轻, 铁骑), loaded for the 白兵 that needs them: the strips of
// each side's colours under troop-<attacker|defender>-<look>, as the original kinds'. Their list (troops/looks.json) and strips are
// not in the release packages (desktop/build-app.mjs); there, or when one will not load, the squads wear the original kinds.
let troopLookList;
async function loadTroopLooks(looks, wear) {
  const want = ['a', 'd'].flatMap((s) => Object.values(wear[s] ?? {}).map((l) => `${looks[s]}-${l}`)).filter((k) => !sprites[`troop-${k}`]);
  if (!want.length) return;
  troopLookList ??= await optional(json('assets/ai/sprites/troops/looks.json')) ?? [];
  const strip = async (k) => ({ meta: await (await fetch(`assets/ai/sprites/troops/${k}.json`)).json(), tex: await loadPixelTexture(`assets/ai/sprites/troops/${k}.png`) });
  await Promise.all([...new Set(want)].flatMap((k) => [k, `${k}-v2`]).filter((k) => troopLookList.includes(k)).map(async (k) => {
    try { sprites[`troop-${k}`] = { ...(await strip(k)), turn: await strip(`${k}-turn`).catch(() => null) }; } catch (e) { console.warn('troop look', k, e); }
  }));
}
// The generic generals and troops, the two sides' march strips and the 白兵 strips, all at once; a generic sprite that will not load
// still stops the boot, as before.
await Promise.all([
  ...['attacker', 'defender'].flatMap((side) => [[side, `${side}-general`], ...['soldier', 'archer', 'cavalry'].map((k) => [`${side}-${k}`, `${side}-${k}`])])
    .filter(([, f]) => files.sprites[f]).map(async ([key, f]) => { sprites[key] = await loadPixelTexture(files.sprites[f]); }),
  ...['attacker', 'defender'].map(loadMarch), loadTroops(),
]);
// A pack officer's woman-general look (core/pack.js HEROINE_LOOKS) rides in its own sprite, 单挑 and march strips, listed in
// sprites/heroines.json rather than the index lists and left out of the release packages (desktop/build-app.mjs): the look's key
// joins the three lists once the list says it is there, and an officer whose look is missing fights as his `like` officer.
let heroineList = null;
async function battleArt(id) {
  const look = G.lookOf(id);
  if (!look) return G.artOf(id);
  heroineList ??= optional(json('assets/ai/sprites/heroines.json')).then((l) => {
    const have = Array.isArray(l) ? l : [];
    for (const k of have) for (const list of [officerSprites, duelStrips, marchStrips]) if (!list.includes(k)) list.push(k);
    return have;
  });
  return (await heroineList).includes(look) ? look : G.artOf(id);
}
async function loadOfficerSprites(ids) {
  const arts = await Promise.all(ids.map(battleArt));
  for (const [i, id] of ids.entries()) {
    const a = arts[i];
    if (officerSprites.includes(a) && !sprites[`officer-${a}`]) sprites[`officer-${a}`] = await loadPixelTexture(`assets/ai/sprites/officers/${a}.png`);
    if (a !== id && sprites[`officer-${a}`]) sprites[`officer-${id}`] = sprites[`officer-${a}`];
  }
  // One without strips of his own rides as the generic general in the weapon class he holds (core/pack.js genericArt): that class's
  // set for both sides, the side being the view's to say.
  const plain = ids.filter((id, i) => !duelStrips.includes(String(arts[i])) && !officerSprites.includes(arts[i]));
  const armed = plain.flatMap((id) => ['attacker', 'defender'].map((s) => genericArt(s, g?.officers[id]?.weapon)));
  await Promise.all([...new Set([...arts, 'attacker', 'defender', ...armed])].map(loadDuelStrip));
  for (const [i, id] of ids.entries()) { const a = arts[i]; if (a !== id && sprites[`duel-${a}`]) sprites[`duel-${id}`] = sprites[`duel-${a}`]; }
}

// ---------- Renderer ----------
let renderer;
try {
  renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance' });
} catch (error) {
  document.body.dataset.screen = 'startup-error';
  modal(t('shell.webgl_fail_title'), () => [
    // Not the B站 Toy build (that one says to try an outside browser): here the desktop game, the web page and the APK.
    h('p', {}, t('shell.webgl_fail_body')),
    h('p', { class: 'hint' }, t('shell.error_detail', { msg: error?.message || error })), // the desktop player has no console to read it from
    h('div', { class: 'foot' }, h('button', { class: 'btn primary', onclick: () => location.reload() }, t('shell.reload'))),
  ], { forced: true });
  throw error; // Preserve the original startup error in browser and desktop logs.
}
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.15; // 1.05 in 0.1.0 read as too dark
// Ground seen at a grazing angle stays sharp instead of smearing or sparkling.
for (const t of Object.values(T)) t.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
$('#stage').appendChild(renderer.domElement);
// A GPU process that crashes takes the WebGL context with it (a Windows player's AMD driver, 2026-11-08: the war map went
// white for good after the second crash). three asks for it back and rebuilds its programs and targets itself; the desktop
// build stops Chromium from refusing a page that crashed the GPU (desktop/main.js). Meanwhile the player is told, and if
// the picture does not come back he may reload (the records are kept; only what came after the last one is lost).
// The two console.warn lines land in the desktop's startup.log.
{
  let lostAt = 0, wait = 0, closeStuck = null;
  renderer.domElement.addEventListener('webglcontextlost', () => {
    lostAt = performance.now(); console.warn('webgl: context lost');
    toast(t('shell.gpu_reset'), 6000);
    clearTimeout(wait);
    wait = setTimeout(() => {
      if (!lostAt || closeStuck) return;
      modal(t('shell.gpu_stuck_title'), (close) => {
        closeStuck = close;
        return [h('p', {}, t('shell.gpu_stuck_body')),
          h('div', { class: 'foot' }, h('button', { class: 'btn', onclick: () => close(false) }, t('shell.keep_waiting')), h('button', { class: 'btn primary', onclick: () => close(true) }, t('shell.reload')))];
      }, { forced: true }).then((reload) => { closeStuck = null; if (reload) location.reload(); });
    }, 8000);
  });
  renderer.domElement.addEventListener('webglcontextrestored', () => {
    console.warn(`webgl: context restored after ${Math.round(performance.now() - lostAt)} ms`);
    lostAt = 0; clearTimeout(wait); closeStuck?.(false);
    toast(t('shell.gpu_restored'), 2000);
  });
}
const labels = new CSS2DRenderer(); labels.domElement.className = 'labels'; $('#stage').appendChild(labels.domElement);
const post = createPost(renderer, new THREE.Scene(), new THREE.PerspectiveCamera(), { direct: PHONE });
// HD-2D 开/关 as left last time (src/prefs.js). Kept while the flat 战略地图 shows the row as 不可用: the 白兵 and 单挑 still use it.
if (!PHONE) post.setEnabled(readFlag(PREF.hd2d, true));
const toggleHd2d = () => { post.setEnabled(!post.enabled); writeFlag(PREF.hd2d, post.enabled); syncHd2dRow(); };
// mode starts undefined, not null: until the first setMode() (the boot splash, the title loading) it must not equal war, which is
// null outside a war, or every `mode === war` check would pass and reach into a missing war map (思念漂泊凛冬@bilibili, D86: a
// mouse leaving the canvas during the boot threw from war.hoverCell).
let mode, g = null, sel = null, war = null;
let warNav = null; // the 3D war map's minimap, edge markers and edge scrolling (src/warnav.js); none on the flat map
let warRoster = null; // the war map's friendly general roster on the left (src/warroster.js), both 3D and flat
// The 战略地图's UI colours turn with the map's month (ui.css body[data-season]): a new season eases in with it, unless the
// map jumps to it. Other screens keep their own colours, whatever is set here.
let seasonTurn = 0;
function seasonUi(month, instant) {
  const s = `s${Math.floor(month / 3)}`, b = document.body;
  if (b.dataset.season === s) return;
  clearTimeout(seasonTurn); b.classList.toggle('season-turning', !instant && !!b.dataset.season);
  seasonTurn = setTimeout(() => b.classList.remove('season-turning'), 2600);
  b.dataset.season = s;
}
// ?flat pins both flat maps, whatever the 画质 (the tests and tools open them so).
const PIN_FLAT = new URLSearchParams(location.search).has('flat');
const strategy = await createStrategyShell({
  // A city picked on the map with the mouse (its model or its tag) comes out from under the HUD (D53).
  ctx: { data: D, renderer, hudTop: strategyHudTop, onCity: (cid) => { onCity(cid); if (cid != null && sel === cid) keepClear(cid); }, onSeason: seasonUi },
  start: PIN_FLAT || savedQuality() === 'low' ? 'flat' : '3d', fallback3d: !PIN_FLAT,
  flat: createStrategyFlat,
  // At boot, no sand table means the procedural board as ever; a map already up stays rather than give way to that.
  // Mid-game the download may come in at any time, but the build is one long task: it waits for a map with nothing running on it, or it would freeze a war or a 白兵.
  load3d: async (c) => {
    const sand = await loadSandtable(D.pack?.boards ?? [], D.cities.filter((c) => c.mod)); // the boards of a pack's extension regions (design §5.5, core/pack.js regionBoards); none without a pack
    if (c.month != null) {
      if (!sand) throw new Error('no sand table');
      while (!mapCalm()) await sleep(120);
    }
    return createStrategy({ ...c, T, sand });
  },
  stage: stageMap,
  home: () => (g ? sel ?? g.factions[g.player]?.city ?? null : null),
  onFail: (kind) => toast(kind === 'flat' ? t(PIN_FLAT ? 'shell.flat_map_fail' : 'shell.flat_map_fail_use_3d') : t('shell.map3d_fail'), 4000),
});
let tview = null;
let dview = null;
const getTview = () => {
  if (!tview) {
    tview = createTacticalView(T, sprites);
    const { width: w, height: hh } = viewport;
    if (w && hh && tview.camera) { tview.camera.aspect = w / hh; tview.camera.updateProjectionMatrix(); }
  }
  return tview;
};
const getDview = () => {
  if (!dview) {
    dview = createDuelView(T, sprites, audio);
    const { width: w, height: hh } = viewport;
    if (w && hh && dview.camera) { dview.camera.aspect = w / hh; dview.camera.updateProjectionMatrix(); }
  }
  return dview;
};

// The flat war map's layer and HUD (body.flat2d) show only while it is the mode on screen, not under a 白兵 cut-in; the same for the flat 战略地图's layer (body.flatmap), which keeps the map's usual HUD.
function setMode(m) {
  // The map coming back (under the fade that brought it) takes up the 画质 chosen while it was away; a 退却 pick is still the war.
  if (m === strategy && document.body.dataset.screen !== 'war') strategy.use(mapKind(), { cut: true });
  mode = m; document.body.classList.toggle('flat2d', !!m.flatHud); document.body.classList.toggle('flatmap', !!m.flat && !m.flatHud); $('#tip').hidden = true; post.setView(m.scene, m.camera); setProfile(); labels.domElement.replaceChildren(); resize(); syncHd2dRow();
}
// Post profile per scene (post.js PROFILES); the title shares the strategy scene, so the screen decides.
let profileKey = '';
function setProfile() {
  const k = (dview && mode === dview) ? 'duel' : (tview && mode === tview) ? 'skirmish' : mode === strategy ? (document.body.dataset.screen === 'title' ? 'title' : 'strategy') : 'war';
  if (k !== profileKey) { profileKey = k; post.setProfile?.(k); }
}
let fitPixels = () => {}; // quality.fit, once the presets are up: the 3D canvas's pixel ratio for this window size
function resize() {
  const { width: w, height: hh } = viewport;
  fitPixels();
  renderer.setSize(w, hh); labels.setSize(w, hh); post.setSize?.(w * renderer.getPixelRatio(), hh * renderer.getPixelRatio());
  for (const m of [strategy, tview, dview, war]) if (m) { m.camera.aspect = w / hh; m.camera.updateProjectionMatrix(); }
}
addEventListener('resize', resize);
const quality = createQuality({ renderer, post, resize, onChange: settleMap });
fitPixels = quality.fit;
const fade = (on) => new Promise((r) => { $('#fade').classList.toggle('on', on); setTimeout(r, 450); });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- Which 战略地图 ----------
const mapKind = () => (PIN_FLAT || quality.level === 'low' ? 'flat' : '3d');
function settleMap() { strategy.retry(); if (mode === strategy && document.body.dataset.screen !== 'war') strategy.use(mapKind()); }
// A switch waits for the map to be on screen with nothing running on it: no command, dialog or map pick is broken off, an AI turn's war
// plays out on the map it began on, and the start of the player's turn (its month's events, on <body> and not blocking(), then the banner)
// and 欣赏模式 are left alone. Then a fade over it, the player's input held; on the title its art covers the map, so no fade.
const mapCalm = () => mode === strategy && !commandOpen() && !$('#fade.on') && (document.body.dataset.screen === 'title' || (document.body.dataset.screen === 'strategy' && !!g && g.current === g.player && !!endPlayer && !scenic && !$('.banner')));
async function stageMap(swap, still) {
  while (still() && !mapCalm()) await sleep(120);
  if (!still()) return;
  if (document.body.dataset.screen === 'title') { swap(); setMode(strategy); return; }
  busy = true;
  try { await fade(true); swap(); setMode(strategy); } finally { await fade(false); busy = false; }
}

// ---------- Input ----------
const ndc = (e) => new THREE.Vector2((e.clientX / innerWidth) * 2 - 1, -(e.clientY / innerHeight) * 2 + 1);
let drag = null;
const canvas = renderer.domElement;
// Any click starts the sound, including on the title screen's overlay above the canvas.
addEventListener('pointerdown', () => audio.unlock(), { capture: true });
// A touch only counts as the gesture that may start sound when the finger lifts (pointerup, touchend, click), so those unlock it too.
for (const t of ['pointerup', 'touchend', 'click']) addEventListener(t, () => audio.unlock(), { capture: true });
// A phone's browser keeps a hidden page's sound playing (another app in front, the screen locked): the sound stops with the page and comes back with it.
// Phone: how far down the 战略地图's top bar reaches, for strategy.js to centre its view below it (2026-11-17); 0 elsewhere and
// while it is hidden (欣赏模式). Read at most twice a second: the bar is redrawn often, its height seldom changes.
// A map pick (pickOnMap) on any screen: down to the picker's foot, which stands under the top bar and absorbs clicks with it, so a
// candidate is framed below both (杀猪的猪@devblog #902, D203: at 1024×576 西安阳 sat under the picker and its tag under the bar).
// Capped at half the window, so a phone's tall list of names cannot squeeze the map out (667×360, 出阵 from 长安: two rows of names
// reach 174 px, past the 40% first tried, and 西安阳's tag sat half under them).
let barReadAt = -Infinity, barBottom = 0;
function strategyHudTop() {
  if (document.body.dataset.screen !== 'strategy') return 0;
  const pickFoot = mapPick?.panel.isConnected ? Math.min(innerHeight * 0.5, Math.max(0, mapPick.panel.getBoundingClientRect().bottom)) : 0;
  if (!PHONE) return pickFoot;
  const t = performance.now();
  if (t - barReadAt > 500) { barReadAt = t; const b = document.querySelector('.topbar'); barBottom = b && b.offsetParent ? Math.max(0, b.getBoundingClientRect().bottom) : 0; }
  return Math.max(barBottom, pickFoot);
}
if (PHONE) document.addEventListener('visibilitychange', () => { const c = audio.ctx; if (!c) return; if (document.hidden) c.suspend?.().catch(() => {}); else audio.wake(); });
// 自动续玩 (phone): a phone's browser may throw a hidden page away (another app in front for a while) and the campaign with it.
// As the page goes out of sight the game is put down where 中断战斗 or a record would put it: the war in progress as a suspended
// battle, the 战略地图 on the player's turn as the auto record (src/core/game.js). Both are dropped when the page comes back,
// so they are there only for a page that never did; nothing is spent and nothing can be loaded twice.
let autoHeld = false;
function autoPut() {
  try {
    if (!g) return;
    if (inWar()) { if (!suspendBlocked() && !peekSuspend() && suspend(g, warCtx.w, warCtx.field, { ...warCtx, yaw: war.yaw })) autoHeld = true; return; }
    if (document.body.dataset.screen === 'strategy' && g.current === g.player && !busy && !blocking()) G.saveAuto(g);
  } catch { /* storage full or closed: the page may still come back */ }
}
function autoTake() { G.dropAuto(); if (autoHeld) { autoHeld = false; dropSuspend(); } }
if (PHONE) { document.addEventListener('visibilitychange', () => (document.hidden ? autoPut() : autoTake())); addEventListener('pagehide', autoPut); addEventListener('pageshow', (e) => { if (e.persisted) autoTake(); }); }
canvas.addEventListener('contextmenu', (e) => e.preventDefault());
// A drag lives from pointerdown to its own pointerup. The canvas captures the pointer so a release outside
// the window or over a dialog still ends it, and a cancel, a lost capture, a blur or a move that no longer
// holds the drag's button drops it, so the camera never keeps turning with a released mouse.
const DRAG_BIT = { 0: 1, 1: 4, 2: 2 };
// How far a press may wander and still be a click: a mouse 6 px of path; a finger, which rolls as it lands and lifts, 10 px
// from where it came down (its path alone would turn most taps into drags).
const SLOP = (d) => (d.touch ? 10 : 6);
const endDrag = () => { if (drag && canvas.hasPointerCapture?.(drag.id)) canvas.releasePointerCapture(drag.id); if (drag) mode?.turnEnd?.(); drag = null; };
// tag: the 战略地图 city tag the press began on (D52): a drag from it moves the map as from the ground beside it, and a press
// that stays put is a click on the tag, given on release; the browser's own click that follows is swallowed, wherever it lands.
let swallowClick = false;
function startDrag(e, tag = null) {
  audio.unlock(); $('#tip').hidden = true; hoverAt = null; swallowClick = false;
  if (drag) endDrag(); // a second button mid-drag starts over with the new one
  drag = { id: e.pointerId, x: e.clientX, y: e.clientY, b: e.button, moved: 0, tag, x0: e.clientX, y0: e.clientY, touch: e.pointerType === 'touch' };
  try { canvas.setPointerCapture(e.pointerId); } catch { /* pointer already gone */ }
}
// Touch (a phone or a tablet): two fingers on the map zoom it about the point between them. The drag under way ends with no click, and the
// finger left on the glass afterwards neither drags nor clicks.
const fingers = new Map(); let pinch = null;
const onBoard = (e) => e.target === canvas || !!e.target.closest?.('.ctag');
const span = () => { const [a, b] = [...fingers.values()]; return { d: Math.hypot(b.x - a.x, b.y - a.y) || 1, x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }; };
addEventListener('pointerdown', (e) => {
  if (e.pointerType !== 'touch' || !onBoard(e)) return;
  fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (fingers.size === 2) { endDrag(); pinch = span(); $('#tip').hidden = true; }
}, { capture: true });
addEventListener('pointermove', (e) => {
  if (!fingers.has(e.pointerId)) return;
  fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (!pinch || fingers.size !== 2 || dialogOpen()) return;
  const n = span();
  if (n.d !== pinch.d) mode?.zoom?.(-Math.log(n.d / pinch.d) * 1000, new THREE.Vector2((n.x / innerWidth) * 2 - 1, -(n.y / innerHeight) * 2 + 1), { pinch: true });
  if (mode?.slide) mode.slide(n.x - pinch.x, n.y - pinch.y); // the pair moving together carries the map along
  pinch = n;
}, { capture: true });
for (const t of ['pointerup', 'pointercancel']) addEventListener(t, (e) => { if (fingers.delete(e.pointerId) && fingers.size < 2 && pinch) { pinch = null; if (drag) endDrag(); } }, { capture: true });
addEventListener('blur', () => { fingers.clear(); pinch = null; });
canvas.addEventListener('pointerdown', (e) => { if (!pinch) startDrag(e); });
document.addEventListener('pointerdown', (e) => {
  const tag = mode === strategy && (e.button === 0 || e.button === 2) && e.target.closest?.('.ctag');
  if (tag && !pinch) startDrag(e, tag);
});
document.addEventListener('contextmenu', (e) => { if (e.target.closest?.('.ctag')) e.preventDefault(); });
addEventListener('click', (e) => { if (swallowClick && e.isTrusted) { swallowClick = false; e.preventDefault(); e.stopPropagation(); } }, { capture: true });
canvas.addEventListener('pointercancel', endDrag);
canvas.addEventListener('lostpointercapture', (e) => { if (drag?.id === e.pointerId) { mode?.turnEnd?.(); drag = null; } });
addEventListener('blur', endDrag);
canvas.addEventListener('pointermove', (e) => {
  if (drag && (e.pointerId !== drag.id || !(e.buttons & (DRAG_BIT[drag.b] ?? 1)))) endDrag();
  if (drag) {
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y; drag.moved = drag.touch ? Math.max(drag.moved, Math.hypot(e.clientX - drag.x0, e.clientY - drag.y0)) : drag.moved + Math.abs(dx) + Math.abs(dy); drag.x = e.clientX; drag.y = e.clientY;
    // The left button slides the map (the war map's orbit is its slide), the right one turns it: the 3D war map about its
    // quarter turns, the 3D 战略地图 round and up and down (D52); a flat picture never turns. Elsewhere either drag orbits.
    // The first 6 px of a left press only tell a drag from a click.
    if (drag.b === 2) { if (mode?.turn) mode.turn(dx); else if (!mode?.flat) mode?.orbit?.(dx, dy); }
    else if (drag.b === 0 && drag.moved > SLOP(drag)) { if (mode?.slide) mode.slide(dx, dy); else mode?.orbit?.(dx, dy); }
  } else {
    if (!hoverAt) requestAnimationFrame(hoverNow);
    hoverAt = e;
  }
});
// The pointer leaving the map (onto the HUD or out of the window) takes the war map's hovered cell with it, so
// a general thinned out over that cell (src/warview.js, src/warmap2d.js, F04) comes back and no route preview is left behind.
canvas.addEventListener('pointerleave', (e) => { if (mode === war && !drag && e.pointerType !== 'touch') { hoverAt = null; war.hoverCell(null); $('#tip').hidden = true; } });
// Hover picks once a frame with the latest position: a mouse reports moves faster than the display refreshes,
// and each pick casts a ray and may rebuild a route preview. A press in between drops the pending hover.
let hoverAt = null;
// A dialog over the map (人物志, a city's officers, a confirm…). A map pick's own panel sits on the dialog layer
// too, but it asks the player to point at cities, so it alone does not count.
const dialogOpen = () => layer().childElementCount > (mapPick ? 1 : 0);
// A dialog that opens takes the hover tip with it, however it was opened (key, button, a city's talent note):
// the tip sits above the dialog layer and would cover the dialog.
new MutationObserver(() => { if (dialogOpen()) { $('#tip').hidden = true; hoverAt = null; setScenic(false); } }).observe(layer(), { childList: true });
function hoverNow() {
  const e = hoverAt; hoverAt = null;
  if (!e || drag || scenic) return;
  showTip(mode?.hover?.(ndc(e)), e);
}
// The hover tip for what the pointer, or the gamepad's cursor (at: its spot on screen), is on.
function showTip(hit, e) {
  const tip = $('#tip');
  if (mode === strategy && g && hit && document.body.dataset.screen === 'strategy' && !dialogOpen()) {
    const c = g.cities[hit.id];
    tip.hidden = false;
    // a rival's numbers as his city panel gives them: once scouted (cityKnown), not before (阿拉神丁@qq, 2026-11-19)
    tip.innerHTML = `<b>${cityName(c.id)}</b> <span style="color:${colorOf(c.faction)}">${factionName(c.faction)}</span><br>${cityKnown(c.id) ? tn('shell.tip_city_force', c.officers.length, { troops: G.troopsOf(g, c) }) : t('shell.unscouted')}${c.faction === g.player ? `<br>${t('shell.tip_city_store', { gold: c.gold, rice: c.rice })}` : ''}`;
    placeTip(tip, e);
  } else if (mode === war && hit?.tip && !blocking()) {
    tip.hidden = false; tip.innerHTML = hit.tip; placeTip(tip, e);
  } else tip.hidden = true;
}
// Below right of the pointer, else the first other corner that stays on screen and clear of the unit's action
// menu and the unit cards (near the right edge the tip used to squeeze into a column over the 计略 buttons).
function placeTip(tip, e) {
  const w = tip.offsetWidth, ht = tip.offsetHeight, vw = viewport.width, vh = viewport.height;
  const keep = [...document.querySelectorAll('.unitacts, .unitpanel')].map((el) => el.getBoundingClientRect());
  const spots = [[e.clientX + 16, e.clientY + 12], [e.clientX - 16 - w, e.clientY + 12], [e.clientX + 16, e.clientY - 12 - ht], [e.clientX - 16 - w, e.clientY - 12 - ht]];
  const fits = ([x, y]) => x >= 4 && y >= 4 && x + w <= vw - 4 && y + ht <= vh - 4;
  const clear = ([x, y]) => keep.every((r) => x + w <= r.left || x >= r.right || y + ht <= r.top || y >= r.bottom);
  const [x, y] = spots.find((p) => fits(p) && clear(p)) ?? spots.find(fits) ?? spots[0];
  tip.style.left = `${Math.max(4, Math.min(x, vw - w - 4))}px`; tip.style.top = `${Math.max(4, Math.min(y, vh - ht - 4))}px`;
}
canvas.addEventListener('pointerup', (e) => {
  if (!drag || e.pointerId !== drag.id) return;
  if (drag.tag) { swallowClick = true; if (drag.b === 0 && drag.moved <= SLOP(drag) && drag.tag.isConnected) drag.tag.click(); endDrag(); return; }
  // A release over a dialog that opened mid-press is not a click on the field beneath it.
  if (drag.b === 0 && drag.moved <= SLOP(drag) && !dialogOpen() && document.elementFromPoint(e.clientX, e.clientY) === canvas) mode?.click?.(ndc(e), e);
  // A right click on the war map backs out (the 攻击 prompt, a 计略 target choice), as Esc does.
  if (drag.b === 2 && drag.moved <= SLOP(drag) && mode === war && !dialogOpen()) war.cancel?.();
  endDrag();
});
// A double click on a general's card brings him to the middle of the picture, at the step it has (第 2 期): the camera only. Not a
// double click on the map: the board sliding under the pointer would put a third click on another cell (S10).
document.addEventListener('dblclick', (e) => {
  if (mode !== war || war.flat || e.target.closest?.('button, .acts')) return;
  const card = e.target.closest?.('.unitpanel'); if (!card) return;
  const u = card.classList.contains('compare') ? war.st.peek : war.st.sel;
  if (u && !u.gone) war.centreOn?.(u.x, u.y);
});
canvas.addEventListener('wheel', (e) => { e.preventDefault(); mode?.zoom?.(e.deltaY, ndc(e)); }, { passive: false });
// WASD pans while held, scaled by frame time in the loop (key repeat stepped the view in jerks).
const held = new Set();
addEventListener('keyup', (e) => held.delete(keyName(e)));
addEventListener('blur', () => { held.clear(); document.body.classList.remove('alt-held'); });
// Holding Alt shows the exact numbers on every unit tag (war map and 白兵; N09).
for (const t of ['keydown', 'keyup']) addEventListener(t, (e) => { if (e.key === 'Alt') { e.preventDefault(); document.body.classList.toggle('alt-held', t === 'keydown'); } });
// Holding T, or the 地形 button on the war dock (pinned until pressed again), shows the ground under the generals
// on the war map, flat or 3D (playtest of 2026-10-31, F04): they fade to ghosts and the cells they cover name their terrain.
// (The flat map reads the body class; the 3D view is told, war.setTerrainView.) Not under the straight-down overview, which has roundels.
let terrainHeld = false, terrainPinned = false;
const terrainView = () => { const on = terrainHeld || terrainPinned; document.body.classList.toggle('terrain-view', on); $('.wardock .terrainbtn')?.setAttribute('aria-pressed', String(terrainPinned)); war?.setTerrainView?.(on); };
addEventListener('keydown', (e) => { if (keyName(e) === 't' && !e.repeat && mode === war && war && !war.viewState?.()?.tactical && !e.target.closest?.('input, .shade')) { terrainHeld = true; terrainView(); } });
addEventListener('keyup', (e) => { if (keyName(e) === 't' && terrainHeld) { terrainHeld = false; terrainView(); } });
addEventListener('blur', () => { terrainHeld = false; terrainView(); });
// The enemy's threat range (第 3 期): R held, or the 威胁 button pinned, shows the cells any one enemy general could strike when his
// side next acts (core/field.js threat); with the pointer on an enemy, his alone. A view only: nothing is rolled or changed.
let threatHeld = false, threatPinned = readFlag(PREF.threat); // the pin is remembered (src/prefs.js); R held is not
const pinThreat = (on) => { threatPinned = on; writeFlag(PREF.threat, on); threatView(); };
const threatView = () => { const on = threatHeld || threatPinned; document.body.classList.toggle('threat-view', on); $('.wardock .threatbtn')?.setAttribute('aria-pressed', String(threatPinned)); war?.setThreatView?.(on); };
addEventListener('keydown', (e) => { if (keyName(e) === 'r' && !e.repeat && !e.ctrlKey && !e.metaKey && !e.altKey && mode === war && war && !e.target.closest?.('input, .shade')) { threatHeld = true; threatView(); } });
addEventListener('keyup', (e) => { if (keyName(e) === 'r' && threatHeld) { threatHeld = false; threatView(); } });
addEventListener('blur', () => { threatHeld = false; threatView(); });
// [ and ]: the previous and the next of our generals, as LB / RB on a pad (padCycle), on the commands step only: while a target is
// being chosen or an attack or 计略 is asked about, the keys do nothing (D32 §5).
function keyCycle(d) {
  if (mode !== war || blocking()) return;
  const f = war.field, st = war.st, mine = f.alive.filter((u) => u.side === f.human); if (!mine.length || st.busy) return;
  if (st.cast != null || st.confirm || st.strike || st.atkList || st.menu) return;
  if (!(f.turn === f.human || st.deploying)) return;
  const i = mine.indexOf(st.sel), u = mine[(i + d + mine.length) % mine.length];
  if (st.sel && st.sel !== u && !st.deploying) war.cancel?.();
  Promise.resolve(war.clickCell(u.x, u.y)).finally(() => war.keepInView?.(u));
}
// Intercept before the ordinary input handler and before a modal can consume the key. In the desktop game
// F5 must not refresh even when saving is blocked; modified browser shortcuts keep their own meaning.
addEventListener('keydown', (e) => {
  if (e.code !== quickSaveKey && e.code !== 'F8') return;
  if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
  e.preventDefault();
  if (e.repeat || e.isComposing || e.target.closest?.('input, textarea, select, [contenteditable="true"]') || blocking()) return;
  if (e.code === quickSaveKey) quickRecord(); else quickLoad();
}, true);
addEventListener('keydown', (e) => {
  audio.unlock();
  if (e.target.tagName === 'INPUT' || $('.shade')) return;
  const k = keyName(e);
  // 欣赏模式: V or Esc leaves it; only the view's own keys (pan, turn, reset, HD-2D, roads) work while the HUD is away.
  if (scenic) { if (k === 'v' || k === 'escape') { e.preventDefault(); setScenic(false); return; } if (!/^[wasdqehgc]$/.test(k)) return; }
  else if (k === 'v' && !e.repeat) setScenic(true);
  if (k === 'q') mode?.rotate?.(-1); if (k === 'e') mode?.rotate?.(1);
  if (k === 'c' && !e.repeat) resetCamera();
  // Tab: the war map's straight-down overview (the 3D map only); with a dialog or the 计略 menu up it keeps its focus job.
  // (the 系统 menu keeps Tab for its buttons)
  if (e.key === 'Tab' && mode === war && war.tactical && !dialogOpen() && !e.target.closest?.('.actpanel') && !$('.sysmenu-list:not([hidden])') && !e.target.closest?.('.sysmenu-list, .sysmenu-btn')) { e.preventDefault(); if (!e.repeat) war.tactical(); }
  if (/^[wasd]$/.test(k)) held.add(k);
  if (k === 'h' && !PHONE && !hd2dMoot()) toggleHd2d();
  if (k === 'r' && g && document.body.dataset.screen === 'strategy' && !blocking()) roster();
  if (k === 'g' && mode === strategy && document.body.dataset.screen === 'strategy') toggleRoads();
  if (mode === war && k === 'z') war.undo();
  if (mode === war && (e.key === '[' || e.key === ']') && !e.repeat && !e.ctrlKey && !e.metaKey && !e.altKey) keyCycle(e.key === ']' ? 1 : -1);
  if (mode === war && k === 'n' && !e.repeat && !e.ctrlKey && !e.metaKey && !e.altKey && !blocking()) warRoster?.toggle();
  if (mode === war && k === 'm' && !e.repeat && !blocking()) warNav?.toggleMini();
  // F: the selected general's 计略 list; X: 再施, the 计略 he cast last; L: 定位目标 while a 计略's target is chosen. They press the
  // buttons, so they do what the buttons do, when they do.
  if (mode === war && (k === 'f' || k === 'x' || k === 'l') && !e.repeat && !e.ctrlKey && !e.metaKey && !e.altKey && !blocking()) $(`:is(.unitpanel .acts, .actpanel) [data-key="${k}"]:not(:disabled)`)?.click();
  // With a 攻击 or a 计略 asked about, Enter answers it (its button shows ⏎) and Esc steps back; otherwise Enter ends the day.
  // A focused button of the panel keeps its own Enter, so 返回 never strikes.
  // (The gamepad's A is not an Enter here: it acts on the cell under its cursor, src/pad.js.)
  if (mode === war && k === 'enter' && !e.fromPad) {
    // The count buttons keep focus after a redraw. Enter confirms that count; Space still presses the button (#527).
    if (e.target.closest?.('.actpanel.confirm [data-run]')) { e.preventDefault(); war.commitCast(e); }
    // A button of the panel or of his card keeps its own Enter (a 计略 row, a target, 施展, 返回).
    else if (e.target.closest?.('.actpanel, .unitpanel .acts')) { /* the button's own */ }
    // The cast waits for its confirmation: Enter gives it, if it is a new press (src/commitguard.js), never a held one.
    else if (war.st?.confirm) { e.preventDefault(); war.commitCast(e); }
    // The same for the 攻击 asked about: Enter enters the 白兵, a new press only.
    else if (war.st?.strike) { e.preventDefault(); war.commitAttack(e); }
    else if (war.st?.cast != null || war.st?.menu || war.st?.atkList) { /* a 计略, its target or the one to strike is being chosen: Enter belongs to the panel's rows, never to the day */ }
    // Enter ends the day on a new press only: not one held through the 白兵's report or the enemy's turn (D32 §9.3, S09).
    else if (freshInput(e)) war.endTurn();
  }
  if (mode === war && k === 'escape') { if (PHONE && warRoster?.close?.()) return; war.cancel?.(); }
  // ← →: the count of a 计略 cast several times in a row, while its confirmation is up (the panel's rows walk with ↑ ↓).
  if (mode === war && (k === 'arrowleft' || k === 'arrowright') && war.st?.confirm && !blocking() && war.runCount?.(k === 'arrowright' ? 1 : -1)) e.preventDefault();
  // 1–5: a group of the city's commands. Not while a command is being carried out (its map pick and windows have no
  // shade), under any window or the 系统 menu, nor again and again from a held key.
  if (mode === strategy && document.body.dataset.screen === 'strategy' && /^[1-5]$/.test(k) && $('.dock') && !e.repeat && !busy && !layer().lastElementChild && !$('.sysmenu-list:not([hidden])')) commandDock.toggle?.(Object.keys(TABS)[Number(k) - 1], { focus: true });
  // Esc puts the command list away, the keys back on its group: not a dialog's Esc (a command's own, or any other on top).
  if (mode === strategy && k === 'escape' && tabOpen && !busy && !layer().lastElementChild && $('.dock')) commandDock.close?.({ focus: true });
});

// ---------- Gamepad (src/pad.js; docs/手柄操作可行性方案_2026-11-08.md) ----------
// What each button does where. The input goes to one of three places (padZone):
//   'map'  — the cursor on the 战略地图 (it snaps from city to city) or on the war map (cell by cell, "up" always up the screen
//            whichever way the board is turned); A acts on what it is on, as a click there would.
//   a menu — a dialog, the 系统 menu, the 计略 list, the 白兵 console, the title, or the map's HUD once the focus is in it:
//            the directions walk the focus, A presses, B backs out.
//   'keys' — a presentation that answers keys only (an ending, a 命令演出): A is Enter, B is Esc.
// Controls name their button with data-pad (data-pad="x": X presses it; "y-hold": a long Y, its glyph filling up meanwhile),
// so the bindings sit beside the buttons they press and the glyphs follow them (ui.css body[data-input=pad]).
const cur = { cid: null, cell: null, hit: null }; // the map cursor: a city, or a war-map cell and what its tip says
let padZoneWas = null, padZoneAt = 0, padFocus = null, lookLatch = 0, padAlt = false, padTerrain = false;
const padRing = h('div', { class: 'padcursor', 'aria-hidden': 'true' }); document.body.append(padRing);
const onMap = () => !scenic && ((mode === strategy && document.body.dataset.screen === 'strategy' && !!g) || (!!war && mode === war && document.body.dataset.screen === 'war'));
const inBattle = () => (!!tview && mode === tview) || (!!dview && mode === dview);
function padZone() {
  if ($('.ending') || $('.vig.floating')) return 'keys';
  const top = layer().lastElementChild;
  // 侦察: the city panel's officers, reached from the picker (看武将), are walked as their own zone; B goes back (padCancel).
  if (top && top === mapPick?.panel && mapPick.keep && $(mapPick.keep)?.contains(document.activeElement)) return $(mapPick.keep);
  if (top) return top;
  const sys = $('.sysmenu-list:not([hidden])'); if (sys) return sys;
  if (inBattle()) return $('.tq-result') ?? $('.tq') ?? document.body;
  if (scenic) return 'scenic';
  if (onMap()) { const a = document.activeElement; return isControl(a) && root().contains(a) ? root() : 'map'; }
  return document.body;
}
// The control bound to button k in this zone (the HUD's for the map), if one is showing and enabled.
function padBound(zone, k) {
  const scope = zone instanceof Element ? zone : zone === 'map' ? root() : zone === 'scenic' ? document.body : null;
  return scope && [...scope.querySelectorAll(`[data-pad~="${k}"]`)].find((el) => !el.disabled && shown(el)) || null;
}
const confirmText = () => t(pad.confirm === 'east' ? 'shell.pad_confirm_east' : 'shell.pad_confirm_south', { key: padKey('a') });
// 面键 (an Android pad without the standard mapping, src/pad.js: the AYN Odin 2's own): where the A printed on it is. It shares
// 确定键's row, as the 系统 menu's left column has no room for one more (tests/desktopwindow.test.mjs; only a phone has such a pad).
const faceText = () => t(pad.face === 'east' ? 'shell.pad_face_east' : 'shell.pad_face_south');
// A button's label on the pad in hand (Xbox A, PlayStation ✕, Nintendo B…), for text that names it.
const padKey = (k) => glyphOf(pad.family, pad.confirm === 'east', k);
// Text naming buttons, as nodes: each button a <kbd data-glyph> showing its painted glyph (its label until they load).
const padText = (f) => f((k) => `\u0000${k}\u0000`).split('\u0000').map((t, i) => (i % 2 ? h('kbd', { class: 'pg', 'data-glyph': t, 'data-label': padKey(t) ?? '' }) : t));
const padKbd = (k) => `<kbd class="pg" data-glyph="${k}" data-label="${padKey(k) ?? ''}"></kbd>`; // the same, as HTML (a toast)
const padPress = (b) => { b.click(); b.classList.add('padhit'); setTimeout(() => b.classList.remove('padhit'), 160); };
const pad = createPad({
  onActivate() {
    // Picked up after the mouse: a button the mouse left focused on the HUD would take the directions from the map.
    const a = document.activeElement;
    if (onMap() && isControl(a) && root().contains(a)) a.blur();
    syncPadHints();
    const menu = $('.sysmenu-list:not([hidden])');
    if (menu && !menu.cyclePage) menu.refreshPages();
    $('#tip').hidden = true; hoverAt = null;
    cursorShow();
  },
  onMouse(event) {
    const menu = $('.sysmenu-list.pad-pages:not([hidden])');
    if (!menu) return;
    const refresh = () => { if (menu.isConnected && !menu.hidden && !pad.active && menu.cyclePage) menu.refreshPages(); };
    if (event?.type === 'pointerdown' && menu.contains(event.target)) {
      // Keep the clicked control alive until its native click (or a cancelled drag) has finished.
      const controller = new AbortController();
      const finish = () => { controller.abort(); requestAnimationFrame(refresh); };
      for (const type of ['pointerup', 'pointercancel']) {
        window.addEventListener(type, finish, { capture: true, signal: controller.signal });
      }
      window.addEventListener('blur', finish, { signal: controller.signal });
    } else refresh();
  },
  // Unplugged or out of battery while in use: a 白兵 under way stops for it, as it would on a console.
  onLost() {
    toast(t('shell.pad_lost'), 3000);
    const b = !!tview && mode === tview && !$('.tq-start') && $('.tq [data-pad~="start"]:not(.on)');
    if (b && shown(b) && !b.disabled) b.click();
  },
  onButton(k, phase) {
    audio.unlock();
    const zone = padZone();
    if (phase === 'hold') {
      const b = padBound(zone, `${k}-hold`); if (b) return padPress(b);
      if (k === 'view' && ((mode === war && zone === 'map') || inBattle())) { padAlt = true; document.body.classList.add('alt-held'); } // the exact numbers, as Alt held
      return;
    }
    if (phase === 'release') {
      if (k === 'view' && padAlt) { padAlt = false; document.body.classList.remove('alt-held'); }
      if (k === 'l3' && padTerrain) { padTerrain = false; terrainHeld = false; terrainView(); }
      return;
    }
    if (phase === 'tap') {
      if (k === 'view' && mode === war && zone === 'map' && war.tactical && !padBound(zone, 'view')) war.tactical();
      // A short Y on the war map: the enemy's threat range, pinned and unpinned (the 威 button, R held on the keys). The long Y ends the day.
      if (k === 'y' && mode === war && zone === 'map' && !blocking() && !war.st.deploying) pinThreat(!threatPinned); // (not while deploying: Y there is 布阵完成 alone)
      // A short Y on the phone's 战略地图: the city panel's details (the long one ends the month; RT held zooms, so not RT).
      if (k === 'y' && PHONE && mode === strategy && g && !mapPick && (zone === 'map' || zone === root()) && $('.citypanel')) phoneCityFold();
      return;
    }
    // A press.
    padPressed(); // src/commitguard.js: this press began now, after whatever step is on screen
    // 「按任意键」(the opening held for a first input) takes any button; Start skips a presentation as A does.
    if ($('.boot-press.on, .tt-press.on') || (k === 'start' && (zone === 'keys' || $('.boot')))) { sendKey('Enter'); return; }
    if (k === 'a') return padConfirm(zone);
    if (k === 'b') return padCancel(zone);
    const action = recordAction(k);
    if (action && mode === strategy && g && (zone === 'map' || zone === root() ||
      zone.matches?.('.mappick') || zone.querySelector?.('.otree'))) {
      // A command under way (a city pick, the 外交 roster) is already the player's turn: only the command stands in the way.
      if (!mapCalm()) return toast(commandOpen() ? t('shell.finish_command_first') : t('shell.records_key_wait_turn'), 3000);
      return useRecordAction(action);
    }
    const b = padBound(zone, k);
    if (b) {
      padPress(b);
      // On the war map the cursor follows: 撤销 takes the general back, and the cell's preview is the new day's.
      if (zone === 'map' && mode === war) requestAnimationFrame(() => { const s = war?.st.sel; if (k === 'x' && s && !s.gone) setCell(s); else if (cur.cell && padZone() === 'map') setCell(cur.cell); });
      return;
    }
    if (k === 'start') { if (zone instanceof Element && zone.matches('.sysmenu-list')) return padCancel(zone); const s = !blocking() && $('.sysmenu-btn'); if (s && shown(s)) { s.click(); requestAnimationFrame(() => focusFirst($('.sysmenu-list'))); } return; }
    if (k === 'r3' && (zone === 'map' || zone === 'scenic')) return resetCamera();
    if (k === 'l3') {
      if (zone === 'scenic') return setScenic(false);
      if (zone === 'map' && mode === strategy && !mapPick) return setScenic(true);
      if (zone === 'map' && mode === war && !war.viewState?.()?.tactical) { padTerrain = true; terrainHeld = true; terrainView(); }
      return;
    }
    if ((k === 'lb' || k === 'rb') && zone instanceof Element && zone.cyclePage) {
      zone.cyclePage(k === 'rb' ? 1 : -1);
      return;
    }
    if ((k === 'lb' || k === 'rb') && zone instanceof Element && zone.querySelector('.ctl-tabs')) { // the help's 操作 page: the scene tabs
      const t = [...zone.querySelectorAll('.ctl-tabs .btn')], i = t.findIndex((b) => b.classList.contains('on')), n = t[(i + (k === 'rb' ? 1 : t.length - 1)) % t.length];
      if (n) padPress(n);
      return;
    }
    if ((k === 'lb' || k === 'rb') && (zone === 'map' || zone === root())) return padCycle(k === 'rb' ? 1 : -1);
    if ((k === 'lt' || k === 'rt') && inBattle() && zone instanceof Element) { // the 白兵 speed, a step slower or faster
      const sp = $$('.tq-speed .tq-btn', zone), i = sp.findIndex((x) => x.classList.contains('on')), n = sp[i + (k === 'rt' ? 1 : -1)];
      if (n) padPress(n);
      return;
    }
    if ((k === 'lt' || k === 'rt') && zone === 'map' && mode === war) return war.zoom?.(k === 'lt' ? 100 : -100);
  },
  onDir(dx, dy) {
    const zone = padZone();
    if (zone === 'keys') return;
    if (zone === 'map') return cursorStep(dx, dy);
    if (zone === 'scenic') return;
    const el = document.activeElement;
    if (el.closest('.otree') && zone.contains(el)) {
      const tree = el.closest('.otree'), branch = el.closest('details'), header = el.matches('summary');
      if (dy) {
        const rows = [...tree.querySelectorAll('summary, tr[tabindex]')].filter(row =>
          !(row.matches('summary') ? row.parentElement.parentElement : row.parentElement).closest('details:not([open])'));
        const next = rows[rows.indexOf(el) + dy];
        (next ?? (dy > 0 ? zone.querySelector('.foot button') : el))?.focus();
      } else if (dx > 0 && header) {
        if (!branch.open) branch.open = true;
        else branch.querySelector(':scope > details > summary, :scope > table tr[tabindex]')?.focus();
      } else if (dx < 0) {
        if (header && branch.open) branch.open = false;
        else (header ? branch.parentElement.closest('details') : branch)?.querySelector('summary')?.focus();
      }
      return;
    }
    // Left and right set the count of a 计略 cast several times in a row while its confirmation is up (羽之@devblog, 2026-11-18).
    if (zone === root() && mode === war && dx && !dy && el?.matches?.('.actpanel.confirm :is([data-target], [data-run])') && $('.actpanel .ap-run') && war.runCount?.(dx)) return; // (on the buttons below they walk)
    // Right out of the action panel's list of targets: to the map, its cursor on the one the list was on, to pick there instead.
    if (zone === root() && mode === war && dx > 0 && !dy && el?.matches?.('.actpanel [data-target]')) {
      const u = war.field.alive.find((x) => x.id === Number(el.dataset.target));
      el.blur(); if (u) setCell(u); else cursorShow();
      return;
    }
    // Up and down in the city's command list go round its ends, as the keys do (the dock's own handler): from the first command ↑ is the
    // last (记录, feedback D61), not the roster that happens to lie above it.
    if (zone.contains(el) && dy && !dx && el?.matches?.('.dock .acts .cmd') && sendKey(dy > 0 ? 'ArrowDown' : 'ArrowUp')) return;
    // A list in a row of filters (the 人物志's 势力 and 城市, feedback D210) steps through its options up and down: left and right
    // walk on along the row, else the first list would stand in the way of the next.
    const stepList = (d) => { const i = Math.max(0, Math.min(el.options.length - 1, el.selectedIndex + d)); if (i !== el.selectedIndex) { el.selectedIndex = i; el.dispatchEvent(new Event('change', { bubbles: true })); } };
    if (zone.contains(el) && dy && !dx && el.matches('select[data-pad-updown]')) return stepList(dy);
    if (zone.contains(el) && dx && !dy) {
      // Across a range or an amount, left and right set the value (as the arrow keys do); a list steps through its options.
      if (el.matches('input[type=range]')) { if (!sendKey(dx > 0 ? 'ArrowRight' : 'ArrowLeft')) { dx > 0 ? el.stepUp() : el.stepDown(); el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); } return; }
      if (el.matches('input.amount')) { sendKey(dx > 0 ? 'ArrowUp' : 'ArrowDown'); return; }
      if (el.matches('select:not([data-pad-updown])')) return stepList(dx);
    }
    walk(zone, dx, dy);
  },
  onLook(rx, ry, dt) {
    const zone = padZone();
    if (zone instanceof Element && zone !== root()) { // a long dialog scrolls under the right stick
      if (!ry) return;
      const box = [zone, ...zone.querySelectorAll('*')].find((el) => el.scrollHeight > el.clientHeight + 4 && /(auto|scroll)/.test(getComputedStyle(el).overflowY));
      box?.scrollBy(0, ry * dt * 900);
      return;
    }
    if (zone !== 'map' && zone !== 'scenic' && zone !== root()) return;
    if (mode === war) {
      // A flick turns the board a quarter (as Q / E); up and down step the zoom.
      if (!war.rotate) return;
      if (lookLatch && Math.hypot(rx, ry) < 0.3) lookLatch = 0;
      if (!lookLatch && Math.abs(rx) > 0.75) { lookLatch = 1; war.rotate(rx > 0 ? 1 : -1); }
      else if (!lookLatch && Math.abs(ry) > 0.75) { lookLatch = 1; war.zoom?.(ry > 0 ? 100 : -100); }
      return;
    }
    if (mode !== strategy || (!rx && !ry)) return;
    if (strategy.flat) mode.slide?.(-rx * dt * 700, -ry * dt * 700); else mode.orbit?.(rx * dt * 380, ry * dt * 260);
  },
  onFrame(t, dt, holding, move) {
    const zone = padZone();
    if (zone !== padZoneWas) { padZoneWas = zone; padZoneAt = performance.now(); padFocus = null; cursorShow(); }
    if (!pad.active) { padTip.hidden = true; return; }
    // A menu always has the focus on one of its controls while the pad is in use: one that comes up (or fills in after it came,
    // as the 白兵's 阵形 cards) takes it to its default answer, and one drawn again (the 白兵 console, a city's page) to the same
    // button in the new one, else the nearest. A dialog holds the focus on itself, not its 确定, against an Enter held from the
    // message before; a pad press is one edge, and A is not taken for 160 ms after the focus lands.
    const a = document.activeElement;
    if (zone instanceof Element && zone !== root()) {
      if (isControl(a) && zone.contains(a)) padFocus = { el: a, key: `${a.className}|${a.textContent.trim().slice(0, 24)}`, r: a.getBoundingClientRect() };
      else {
        const all = focusables(zone);
        if (all.length) {
          const same = padFocus && all.find((el) => `${el.className}|${el.textContent.trim().slice(0, 24)}` === padFocus.key);
          const near = same ?? (padFocus ? all.sort((p, q) => dist(p, padFocus.r) - dist(q, padFocus.r))[0] : firstIn(zone));
          if (!same && !padFocus) padZoneAt = performance.now();
          near?.focus();
        }
      }
    }
    // The long press, filling up on its glyph.
    for (const el of $$('[data-pad~="y-hold"]')) el.style.setProperty('--hold', holding('y').toFixed(3));
    // The 战略地图 zooms while a trigger is held (the war map steps on each press).
    if ((zone === 'map' || zone === 'scenic') && mode === strategy) { const z = (pad.isDown('lt') ? 1 : 0) - (pad.isDown('rt') ? 1 : 0); if (z) mode.zoom?.(z * dt * 900); }
    // 欣赏模式 has no cursor to follow: the left stick slides the view itself, as W A S D do.
    if (zone === 'scenic' && mode === strategy && (move.x || move.y)) mode.pan?.(move.x * dt * 14, move.y * dt * 14);
    cursorFrame(dt, zone); padTipFrame(zone);
  },
});
onShake((k) => pad.rumble(k));
// What a control's title says (the 系统 rows, the 战术, a 单挑 command…), the pointer's tooltip, shown under the pad's focus
// instead. The city menu and the 计略 list tell theirs in their own foot.
const padTip = h('div', { class: 'padtip', role: 'status', hidden: true }); document.body.append(padTip);
function padTipFrame(zone) {
  const a = document.activeElement;
  const text = zone instanceof Element && isControl(a) && !a.closest('.dock .acts, .actpanel .strats') ? (a.getAttribute('title') ?? '').trim() : '';
  if (!text) { padTip.hidden = true; return; }
  if (padTip.dataset.text !== text) { padTip.dataset.text = text; padTip.textContent = text; }
  padTip.hidden = false;
  // Beside the menu it is in (left, else right) so it never covers the row the focus goes to next; else under or over the control.
  const r = a.getBoundingClientRect(), m = (a.closest('.sysmenu-list, .panel, .tq-console, .tq-duel-acts') ?? a).getBoundingClientRect(), w = padTip.offsetWidth, ht = padTip.offsetHeight;
  const midY = Math.max(6, Math.min(viewport.height - ht - 6, r.top + r.height / 2 - ht / 2));
  let x, y;
  if (m.left - 10 - w >= 6) { x = m.left - 10 - w; y = midY; } else if (m.right + 10 + w <= viewport.width - 6) { x = m.right + 10; y = midY; }
  else if (PHONE) [x, y] = phoneTipAt(zone, a, r, w, ht, midY);
  else { x = Math.max(6, Math.min(viewport.width - w - 6, r.left + r.width / 2 - w / 2)); y = r.bottom + 8 + ht <= viewport.height - 6 ? r.bottom + 8 : Math.max(6, r.top - 8 - ht); }
  padTip.style.left = `${x}px`; padTip.style.top = `${y}px`;
}
// The phone layout (a handheld's own pad, the AYN Odin 2): its menus and the 白兵 console span the screen, so there is no side of
// the menu to stand by, and under or over the control lay on the next row (the 白兵's 将令 column, 全军撤退). The first place that
// covers no other control of the zone: right of the control, left, under, over; else under or over as on a desktop. Looked for
// again only when the focus moves or its control does (it is asked every frame).
let tipFor = null, tipAt = null;
function phoneTipAt(zone, a, r, w, ht, midY) {
  const key = `${Math.round(r.left)},${Math.round(r.top)},${w},${ht},${viewport.width},${viewport.height}`;
  if (tipFor === a && tipAt?.key === key) return tipAt.at;
  const cx = Math.max(6, Math.min(viewport.width - w - 6, r.left + r.width / 2 - w / 2));
  const below = r.bottom + 8, above = r.top - 8 - ht;
  const fits = ([x, y]) => x >= 6 && y >= 6 && x + w <= viewport.width - 6 && y + ht <= viewport.height - 6;
  const others = focusables(zone).filter((el) => el !== a).map((el) => el.getBoundingClientRect());
  const clear = ([x, y]) => others.every((o) => o.right <= x || o.left >= x + w || o.bottom <= y || o.top >= y + ht);
  const ways = [[r.right + 10, midY], [r.left - 10 - w, midY], [cx, below], [cx, above]];
  const at = ways.find((p) => fits(p) && clear(p)) ?? [cx, below + ht <= viewport.height - 6 ? below : Math.max(6, above)];
  tipFor = a; tipAt = { key, at };
  return at;
}
const dist = (el, r) => { const b = el.getBoundingClientRect(); return Math.hypot(b.left + b.width / 2 - r.left - r.width / 2, b.top + b.height / 2 - r.top - r.height / 2); };

function padConfirm(zone) {
  if (performance.now() - padZoneAt < 160) return; // a menu that came up under the thumb is not answered by the same press
  if (sendKey('Enter')) return; // taken: a message, a presentation beat, the title's opening, an amount box
  if (zone === 'keys' || zone === 'scenic') return;
  if (zone === 'map') return mapConfirm();
  const el = document.activeElement;
  if (isControl(el) && zone.contains(el)) { if (!el.matches('input, select, textarea')) padPress(el); return; }
  focusFirst(zone);
}
// The phone's city panel on the pad (a handheld's own, the AYN Odin 2): a finger opens its details by tapping the header, the pad
// by a short Y on the 战略地图 (its glyph beside 详情; the long Y ends the month). Opened, the focus goes to its officers (A shows one's card, as a tap does); folded
// again, or B, and the focus goes back to the map.
function phoneCityFold() {
  const now = cityFold();
  const a = document.activeElement;
  if (now === 'open') { const r = $('.citypanel .roster [tabindex="0"]'); if (r) { r.focus(); cursorShow(); } }
  else if (a?.closest?.('.citypanel')) { a.blur(); cursorShow(); }
}
function padCancel(zone) {
  // In the action panel B is its 返回 (which shows it): one step back each press, as Esc (D32 §5), wherever the focus is.
  if (zone === root() && mode === war && document.activeElement?.closest?.('.actpanel')) { war.cancel?.(); return; }
  // The strategy command list closes first, the focus back on its group; the next B leaves the HUD.
  if (zone === root() && mode === strategy && tabOpen && $('.dock')?.contains(document.activeElement)) { commandDock.close?.({ focus: true }); return; }
  if (zone === root() && PHONE && document.activeElement?.closest?.('.citypanel')) cityFold('close'); // the phone's city details put away with it
  if (zone === root()) { cmdFocus = null; document.activeElement?.blur?.(); cursorShow(); return; } // out of the HUD, back to the map
  if (zone instanceof Element && zone.matches('.sysmenu-list')) { $('.sysmenu-btn')?.click(); $('.sysmenu-btn')?.blur(); return; }
  if (zone instanceof Element && mapPick?.keep && zone.matches(mapPick.keep)) { focusFirst(mapPick.panel); return; } // 侦察: back to the picker
  if (zone === 'map' && mode === strategy && sel != null && !mapPick) { onCity(null); return; } // the city put away
  sendKey('Escape');
}

// The cursor on the map. A city of the 战略地图 is lit as the pointer lights it; a war-map cell gets its route preview and
// the foe's card as a hovered cell does, and the 3D map's cursor box. The tip stands beside it, and the view follows it.
const cityOnScreen = (id) => strategy.screenOfCity?.(id) ?? null;
function cursorShow() {
  const on = pad.active && padZone() === 'map';
  padRing.hidden = !(on && mode === strategy && cur.cid != null);
  if (!on) { if (mode === war && cur.cell && war) war.hoverCell(null); if (mode === strategy && pad.active) strategy.hoverId?.(null); if (pad.active) $('#tip').hidden = true; cur.hit = null; return; }
  if (mode === strategy) { if (cur.cid == null || !g?.cities[cur.cid]) cur.cid = sel ?? g?.factions[g.player]?.city ?? null; if (cur.cid != null) setCity(cur.cid); }
  else if (mode === war) { const f = war.field, s = war.st.sel; if (!cur.cell || !f.inside(cur.cell.x, cur.cell.y)) { const u = s && !s.gone ? s : f.alive.find((x) => x.side === f.human) ?? f.alive[0]; cur.cell = u ? { x: u.x, y: u.y } : { x: 0, y: 0 }; } setCell(cur.cell); }
}
function setCity(cid) {
  cur.cid = cid; strategy.hoverId?.(cid);
  const p = cityOnScreen(cid); if (p) showTip({ id: cid }, { clientX: p.x, clientY: p.y + 14 });
  padRing.hidden = false;
}
function setCell(c) {
  cur.cell = { x: c.x, y: c.y }; cur.hit = war.hoverCell(cur.cell, true);
  const p = war.screenOf(c.x, c.y);
  if (cur.hit?.tip && !blocking()) showTip(cur.hit, { clientX: p.x + p.cw / 4, clientY: p.y + 10 }); else $('#tip').hidden = true;
}
function cursorStep(dx, dy) {
  if (mode === strategy) {
    const from = cur.cid; if (from == null) return cursorShow();
    const a = cityOnScreen(from); if (!a) return;
    // The nearest city that way (within 60° of it), a straighter one preferred over a nearer one off to the side.
    let best = null, bs = Infinity;
    for (const c of D.cities) {
      if (c.id === from) continue;
      const b = cityOnScreen(c.id); if (!b || b.off) continue;
      const vx = b.x - a.x, vy = b.y - a.y, d = Math.hypot(vx, vy), cos = (vx * dx + vy * dy) / (d * Math.hypot(dx, dy));
      if (cos < 0.5) continue;
      const score = d * (1 + 2.2 * (1 - cos));
      if (score < bs) { bs = score; best = c.id; }
    }
    if (best != null) { setCity(best); audio.sfx?.('sfx-cursor'); }
    return;
  }
  if (mode !== war) return;
  const f = war.field; if (!cur.cell) return cursorShow();
  // Of the eight cells round it, the one whose place on screen lies most nearly that way: on a board turned to a corner, up the
  // screen is a diagonal of the grid.
  // (By the board's plane at its height, not the neighbours' tops: across a cliff two of them would look the same way.)
  const { x, y } = cur.cell, ax = war.screenAxes(x, y), L = Math.hypot(dx, dy);
  let best = null, bc = 0.4;
  for (let ox = -1; ox <= 1; ox++) for (let oy = -1; oy <= 1; oy++) {
    if ((!ox && !oy) || !f.inside(x + ox, y + oy)) continue;
    const vx = ox * ax.x[0] + oy * ax.y[0], vy = ox * ax.x[1] + oy * ax.y[1], cos = (vx * dx + vy * dy) / (Math.hypot(vx, vy) * L);
    if (cos > bc) { bc = cos; best = { x: x + ox, y: y + oy }; }
  }
  if (best) setCell(best);
}
// Each frame: the ring and the tip stay on the cursor as the view moves, and the view slides to keep the cursor clear of the edges and the HUD.
function cursorFrame(dt, zone) {
  if (zone !== 'map') { if (!padRing.hidden) padRing.hidden = true; return; }
  const p = mode === strategy ? (cur.cid != null ? cityOnScreen(cur.cid) : null) : mode === war && cur.cell ? war.screenOf(cur.cell.x, cur.cell.y) : null;
  if (!p) return;
  if (mode === strategy) { padRing.hidden = false; padRing.style.transform = `translate(${p.x}px, ${p.y}px)`; }
  const tip = $('#tip'); if (!tip.hidden) placeTip(tip, { clientX: p.x + (p.cw ?? 0) / 4, clientY: p.y + 14 });
  const top = mode === war ? ($('.warbar')?.getBoundingClientRect().bottom ?? 0) + 40 : viewport.height * 0.14;
  const low = mode === war ? Math.min(viewport.height, ...$$('.unitpanel:not(.compare), .wardock').filter((e) => e.offsetParent).map((e) => e.getBoundingClientRect().top)) - 40 : viewport.height * 0.72;
  // Faster the further out it is, so a city across the map comes in at once and one at the edge creeps in.
  const L = viewport.width * 0.14, R = viewport.width * 0.86, out = (v, a, b) => (v < a ? (v - a) : v > b ? (v - b) : 0) / 120;
  const sx = out(p.off ? viewport.width / 2 : p.x, L, R), sy = out(p.y, top, low);
  if ((sx || sy) && !drag) { const k = (v) => Math.sign(v) * Math.min(6, 1 + Math.abs(v)); mode.pan?.(sx && k(sx) * dt * 14, sy && k(sy) * dt * 14); }
}
function mapConfirm() {
  if (mode === strategy) {
    const cid = cur.cid; if (cid == null) return cursorShow();
    // A second press on the city in hand goes into its menu (a city of another faction: its officers).
    if (cid === sel && !mapPick && $('.citypanel')) { const list = tabOpen && $('.dock .acts'), b = (list && firstIn(list)) || firstIn($('.dock .tabs') ?? $('.citypanel')); /* no dock in another's turn, though the list was open */ if (b) { $('#tip').hidden = true; b.focus(); } return; }
    onCity(cid); return;
  }
  const c = cur.cell; if (!c || !war) return cursorShow();
  const st = war.st, s = st.sel;
  // A second press on the general in hand goes into his commands (计略, 退却, the village's shop or clinic).
  if (s && !s.gone && s.x === c.x && s.y === c.y && s.side === war.field.human && st.cast == null && !st.deploying) {
    // In his card (D32: the same place whoever he is).
    const b = [$('.unitpanel:not(.compare) .acts'), $('.actpanel .ap-body')].map((el) => el && firstIn(el)).find(Boolean);
    if (b) { $('#tip').hidden = true; b.focus(); return; }
  }
  Promise.resolve(war.clickCell(c.x, c.y)).finally(() => { if (padZone() === 'map' && cur.cell) setCell(cur.cell); });
  setCell(c);
}
// LB / RB: the city menu's page; with no menu, the next of the player's cities; on the war map, the next of his generals.
function padCycle(d) {
  if (mode === strategy) {
    const tabs = $$('.dock .tabs .btn');
    if (tabs.length) { commandDock.cycle?.(d); return; }
    const mine = G.citiesOf(g, g.player).map((c) => c.id).sort((p, q) => p - q); if (!mine.length) return;
    const i = mine.indexOf(cur.cid), next = mine[(i + d + mine.length) % mine.length];
    setCity(next); onCity(next);
    return;
  }
  if (mode !== war) return;
  // Not while a 计略, its target or an attack is being chosen or asked about, as the keys' [ and ] (keyCycle, D32 §5): the step
  // on screen is his, and a click on another of ours there would be taken as a target or drop the step.
  const f = war.field, st = war.st, mine = f.alive.filter((u) => u.side === f.human); if (!mine.length || blocking()) return;
  if (st.cast != null || st.confirm || st.strike || st.atkList || st.menu) return;
  const i = mine.indexOf(st.sel), u = mine[(i + d + mine.length) % mine.length];
  setCell(u); // the cursor goes to him even while the enemy acts or a move plays out: only the selecting waits
  if (!st.busy && (f.turn === f.human || st.deploying)) Promise.resolve(war.clickCell(u.x, u.y)).finally(() => padZone() === 'map' && setCell(u));
}

// The war camera frames units between the top bar and the bottom panels, measured as they change.
let insetTick = 0;
// The foe's compare card is a transient strip floating over the bottom band (pointer-events: none): counting it would slide the board each time the pointer crosses an enemy.
function frameWar() {
  const bar = $('.warbar'), lows = $$('.unitpanel:not(.compare), .wardock').filter((e) => e.offsetParent);
  const top = bar?.offsetParent ? bar.getBoundingClientRect().bottom : 0;
  // His commands in the card come and go with the step (the 计略 steps put them away): the board is fitted as if they were not there.
  const topOf = (e) => { const d = e.querySelector(':scope > .acts'); return e.getBoundingClientRect().top + (d?.childElementCount ? d.offsetHeight + 10 : 0); };
  const bottom = lows.length ? innerHeight - Math.min(...lows.map(topOf)) : 0;
  // The action panel's column (D32) is always kept out of the 3D frame on the war map, panel up or not, so the camera never
  // shifts as it comes and goes; in a cut-in the HUD is away and the frame is the whole screen.
  const left = war.flat || document.body.classList.contains('cine') ? 0 : panelWidth() + 20;
  war.setInsets(top, bottom, left);
}

// 待机·结束本日 by touch (phone): one tap under the thumb that has just been moving generals would hand the day to the enemy with no
// way back, so it asks first, with what would be left unused. (A pad holds the button; a mouse and the keys act at once.)
async function endDay() {
  if (!war) return;
  if (PHONE) {
    const f = war.field, pool = f.pool[f.human];
    if (!(await confirmBox(t('shell.end_day'), t('shell.end_day_confirm', { pool })))) return;
  }
  war?.endTurn();
}

// 战报 (phone): the log box is put away there and its lines pass as toasts; this is the whole of it, newest first.
function logBook() {
  const lines = [...($('.logbox')?.children ?? [])].slice(0, 60).map((p) => h('p', { html: p.innerHTML }));
  return modal(t('shell.war_log'), (close) => [h('div', { class: 'logbook' }, ...(lines.length ? lines : [h('p', { class: 'hint' }, t('shell.war_log_empty'))])), h('div', { class: 'foot' }, h('button', { class: 'btn primary', onclick: () => close() }, t('shell.close')))]);
}

// ---------- Frame loop ----------
// Drawn at the cap chosen in 系统 → 帧率 (src/framecap.js). The desktop shell keeps timers running
// behind other windows (backgroundThrottling off), so a hidden window still moves the game on, 30 times a second, but draws nothing.
// The title screen (.tt) is opaque over the whole window: the map under it goes on turning but is drawn only once for each scene,
// window size and 画质, so its shaders, render targets and shadow maps are ready the moment the title goes (as strategyflat.js, which
// paints nothing under it).
// A new 3D scene (a war, a 白兵 field, a 单挑) compiles its shaders before its first frame, in parallel where the browser can, while
// the fade or the cut-in still covers the screen; the frame loop draws nothing meanwhile, so no frame stops to compile them
// (PERF-05: 26–27 programs, a 115–175 ms frame, at each war and 白兵). Capped: a slow compile never holds the game.
let warming = 0;
async function prewarm(m) {
  if (!m?.scene || m.flat) return;
  warming++;
  try { await Promise.race([post.compile(m.scene, m.camera), sleep(2000)]); } catch (e) { console.warn('prewarm', e); } finally { warming--; }
}
const clock = new THREE.Clock(), focusV = new THREE.Vector3(), due = pacer();
let warmedUnder = '';
const coveredFrameDue = () => {
  const key = `${mode.scene.uuid} ${innerWidth}x${innerHeight}@${renderer.getPixelRatio()} ${quality.level}`;
  if (key === warmedUnder) return false;
  warmedUnder = key; return true;
};
renderer.setAnimationLoop((t) => {
  if (!mode || !due(t, document.hidden ? 30 : undefined)) return;
  const dt = Math.min(0.05, clock.getDelta());
  if (held.size) { const v = dt * 14, k = (c) => (held.has(c) ? 1 : 0); mode.pan?.((k('d') - k('a')) * v, (k('s') - k('w')) * v); }
  mode.update(dt); setProfile();
  if (mode === war) { warNav?.update(dt, { blocked: blocking() || dialogOpen() }); warRoster?.update(); }
  if (mode === war && ++insetTick % 15 === 0) frameWar();
  if (mode === war && !war.flat) for (const el of $$('.unitacts')) el.place?.(false); // the 3D camera moves: the commands follow their general
  if (mode === strategy && document.body.dataset.screen === 'title') strategy.orbit(-dt * 18, 0);
  if (scenic && !scenicStillFits()) setScenic(false);
  if (mode.flat || document.hidden) return; // the flat war map draws itself on its own canvas (src/warmap2d.js): no 3D frame at all
  if (warming) return; // a scene's shaders compiling (prewarm): a frame now would wait for them on the main thread
  if (!document.querySelector('.tt')) warmedUnder = '';
  else if (!coveredFrameDue()) return;
  if (!PHONE) {
    const dof = mode.dof?.(); if (dof) post.setDof(dof);
    mode.camera.updateMatrixWorld();
    post.setFocus(-focusV.copy(mode.focusPoint()).applyMatrix4(mode.camera.matrixWorldInverse).z);
  }
  post.render(); labels.render(mode.scene, mode.camera);
});

// 版本号 for the 说明 (天使之翼723@devblog). A package carries build.json (desktop/build-app.mjs: version and commit);
// the dev server has none, so the version comes from desktop/package.json and is marked 开发版.
let versionText;
function gameVersion() {
  return (versionText ??= json('build.json').then((b) => t('shell.version', { v: b.version ?? '?', commit: b.commit }))
    .catch(() => json('desktop/package.json').then((p) => t('shell.version_dev', { v: p.version })))
    .catch(() => ''));
}

function help() {
  // 关闭 stays at the foot (sticky on a phone): the help fills a phone's screen, with no backdrop left to tap and no Esc (Wrz0903@bilibili).
  const version = h('span', { class: 'help-version' }); // at the title's right, where it shows without scrolling the help
  gameVersion().then((v) => { version.textContent = v; });
  return modal(t('shell.help'), (close) => [version, h('div', { class: 'help' },
    h('h4', {}, t('shell.help_h_controls')), controls({ input: pad.active ? 'pad' : PHONE ? 'touch' : 'keys', touch: PHONE, family: pad.family, east: pad.confirm === 'east', label: padKey }),
    h('h4', {}, t('shell.help_h_strategy')), h('p', {}, t('shell.help_strategy', { prevent: actName('prevent') })),
    // 不战死 takes rulers too (since 2026-11-26; tests/capturedruler.test.mjs): the help once said they still fell (helpversion.test.mjs).
    h('p', {}, t('shell.help_options', { search: actName('search'), study: actName('school'), save: actName('save'), saveRow: RECORD_ACTIONS.save, loadRow: RECORD_ACTIONS.load, suspend: t('title.suspend_war') })),
    h('p', {}, t('shell.help_quick', { key: quickSaveKey })),
    h('p', {}, t('shell.help_recovery', { hospital: actName('hospital'), reward: actName('reward'), draft: actName('conscript'), split: actName('troops') })),
    h('h4', {}, t('shell.help_h_placenames')), h('p', { class: 'placenames-help' }, placeNamesHelp()),
    h('h4', {}, t('shell.help_h_war')), h('p', {}, t('shell.help_war', { march: actName('march') })),
    h('p', {}, t('shell.help_strats', { zhuge: t('officer.zhuge_liang') })),
    h('h4', {}, t('shell.help_h_melee')), h('p', {}, t('shell.help_melee')),
    // Rules players asked about (feedback F13, F22a, F23, 2026-11-02).
    h('p', {}, t('shell.help_tactics')),
    h('p', {}, t('shell.help_duel', { blade: t('equip.dragon_fang_glaive'), cao: t('officer.cao_cao'), dong: t('officer.dong_zhuo'), ma: t('officer.ma_teng'), liu: t('officer.liu_bei') })),
    h('p', {}, t('shell.help_flat', { flat: t('shell.flat_rule'), war: t('shell.war_rule') })),
    // What the help used to leave out (feedback R11, 2026-11-02) is in the 操作 page's 键鼠 tabs (src/controls.js).
    h('p', {}, t('shell.help_pace'))),
  h('div', { class: 'foot' }, h('button', { class: 'btn primary', onclick: () => close(null) }, t('shell.close')))], { wide: true });
}

// 地名 原版／考据 (core/game.js setPlaceNames): what the row, its tooltip and the 说明 say follows the switch, and the pairs are read
// from the data, so a name changed there is changed in every sentence here.
const placeModeText = () => t(G.placeNames() ? 'shell.placenames_historical' : 'shell.placenames_original');
const placeNamesText = () => t('shell.placenames_row', { mode: placeModeText() });
const placePairsText = () => G.placeNamePairs().map(([a, b]) => `${a}→${b}`).join(t('shell.list_sep'));
const placeNamesTitle = () => t('shell.placenames_title', { n: G.placeNamePairs().length, pairs: placePairsText(), note: PLACE_NOTE(), mode: placeModeText() });
// Not every name is where its city stands, and the text says so (the three are data/base-map.json's, checked in tests/placenames.test.mjs).
const PLACE_NOTE = () => t('shell.place_note', { a: t('city.bei_ping'), b: t('city.chen_liu'), c: t('city.xu_chang') });
const placeNamesHelp = () => (G.placeNames()
  ? t('shell.placenames_help_historical', { n: G.placeNamePairs().length, pairs: placePairsText(), note: PLACE_NOTE(), panel: PHONE ? '' : t('shell.placenames_panel_note') })
  : t('shell.placenames_help_original', { n: G.placeNamePairs().length, pairs: placePairsText(), note: PLACE_NOTE() }));

// ---------- Title ----------
// The flat 战略地图 is a picture with no post effects to switch; the 白兵 and 单挑 scenes still have them, so the setting itself stays as it is.
// The row follows the map on screen, in a menu left open through a switch too (setMode).
// shell.flat_rule and shell.war_rule (locales/<locale>/shell.json) say so in the help, the 3D row's tooltip and the 画质 row's.
const hd2dMoot = () => mode === strategy && !!strategy.flat;
const hd2dText = () => (hd2dMoot() ? t('title.hd2d_moot') : t(post.enabled ? 'title.hd2d_on' : 'title.hd2d_off'));
function syncHd2dRow(rows = $$('.hd2d-row')) {
  for (const b of rows) {
    b.disabled = hd2dMoot(); b.textContent = hd2dText();
    if (b.disabled) b.title = t('shell.flat_rule'); else b.removeAttribute('title');
  }
}
const hd2dRow = (b) => { b.classList.add('hd2d-row'); syncHd2dRow([b]); return b; };
// 立绘 (the desktop window's 系统 menu): which set the officers wear, the shipped 铁线工笔 one or the 旧版立绘包 the player has
// imported here (src/artset.js); every picture on screen changes with it (ui.js restyleArt).
const artText = () => t('title.art_row', { set: ART_SETS[artSet()] });
const syncArtRows = () => { for (const r of $$('.art-row')) r.textContent = artText(); };
// The row: in the desktop window; in the Android package where its shell can download the pack (0.4.6 on) or a pack is in.
const artRowOn = () => !!window.desktop || (nativeApp() && (!!onlineArt() || !!classicPack()));
function artDialog() {
  const now = h('p', { class: 'update-now' }), pick = h('div', { class: 'art-pick' }), body = h('div', { class: 'update-body art-body' }), foot = h('div', { class: 'foot' });
  const zip = h('input', { type: 'file', accept: '.zip,application/zip', hidden: true, 'data-art-input': 'zip' });
  const dir = h('input', { type: 'file', webkitdirectory: true, hidden: true, 'data-art-input': 'folder' });
  let busy = false, note = null, close = null;
  const btn = (text, onclick, cls = '') => h('button', { class: `btn ${cls}`, onclick }, text);
  // 在线下载 where the shell can fetch the pack (artset.js onlineArt: the 0.4.6 desktop package or APK on); by hand (a zip, an
  // unzipped folder) in the desktop window, which an older package updated online is left with. The Android package has no
  // picker for either. An APK that carries the 旧版 itself (classicPack().bundled) has neither: only the choice.
  const own = !!classicPack()?.bundled, via = own ? null : onlineArt(), byHand = !!desk && !own;
  const bar = ([phase, n, total]) => {
    const k = total ? n / total : 0;
    return [h('p', { class: 'update-kicker' }, phase === 'download' ? t('title.art_downloading') : t('title.art_importing')),
      h('div', { class: 'update-bar', role: 'progressbar', 'aria-valuenow': Math.round(k * 100), 'aria-valuemin': 0, 'aria-valuemax': 100 }, h('i', { style: { width: `${(k * 100).toFixed(1)}%` } })),
      h('p', { class: 'update-size' }, phase === 'download' ? t('title.art_progress_bytes', { done: mb(n), total: mb(total) }) : total ? t('title.art_progress_files', { n, total }) : t('title.art_reading'))];
  };
  const render = (progress = null) => {
    const p = classicPack(), set = artSet();
    now.textContent = t('title.art_using', { set: set === 'classic' ? t('title.art_classic_pack', { name: p.name, version: p.version ? ` ${p.version}` : '' }) : t('title.art_ink') });
    pick.replaceChildren(...Object.entries(ART_SETS).map(([k, label]) => {
      const b = btn(label, async () => { await setArtSet(k); note = null; render(); syncArtRows(); }, k === set ? 'primary' : '');
      b.disabled = busy || (k === 'classic' && !p); b.setAttribute('aria-pressed', String(k === set)); b.dataset.set = k;
      if (k === 'classic' && !p) b.title = t('title.art_import_first');
      return b;
    }));
    body.replaceChildren(...[
      ...(progress ? bar(progress) : []),
      !progress && p && own ? h('p', {}, t('title.art_bundled', { n: p.officers })) : null,
      !progress && p && !own ? h('p', {}, t('title.art_imported', { name: p.name, version: p.version ? ` ${p.version}` : '', n: p.officers, size: mb(p.bytes) })) : null,
      !progress && !p ? h('p', {}, (via ? t('title.art_about_online', { size: mb(CLASSIC_ONLINE.size) }) : t('title.art_about'))
        + (byHand ? t('title.art_by_hand') : '')) : null,
      note,
      h('p', { class: 'hint' }, t(desk ? 'title.art_local_pc' : 'title.art_local_device')),
    ].filter(Boolean));
    foot.replaceChildren(...[
      p && !own ? btn(t('title.art_remove'), async () => {
        if (!(await confirmBox(t('title.art_remove'), t('title.art_remove_confirm', { name: p.name, size: mb(p.bytes) })))) return;
        await removeArt().catch(() => {}); note = null; render(); syncArtRows();
      }, 'art-remove') : null,
      via && !p && !progress ? btn(t('title.art_download'), fetchOnline, 'primary') : null,
      progress?.[0] === 'download' ? btn(t('title.art_cancel_download'), () => cancelDownload(), 'art-cancel') : null,
      byHand ? btn(t('title.art_import_zip'), () => zip.click()) : null, byHand ? btn(t('title.art_import_folder'), () => dir.click()) : null, btn(t('shell.close'), () => close(null), 'art-close'),
    ].filter(Boolean));
    // 关闭 and 取消下载 stay usable while a pack comes in (told by their class: their text is in the player's language).
    for (const b of foot.querySelectorAll('button')) if (!b.matches('.art-close, .art-cancel')) b.disabled = busy;
  };
  // A pack by hand (take) or online (fetchOnline): the same import, the same 导入完成, the 旧版 put on.
  const run = async (work) => {
    busy = true; note = null; render(['import', 0, 0]);
    try {
      const { officers } = await work((phase, n, total) => { if (body.isConnected) render([phase, n, total]); });
      await setArtSet('classic');
      note = h('p', { class: 'update-kicker' }, tn('title.art_import_done', officers));
      if (!body.isConnected) toast(tn('title.art_import_done_toast', officers), 4000);
    } catch (err) {
      const stopped = err?.code === 'cancelled';
      note = h('p', { class: stopped ? 'hint' : 'update-warn' }, stopped ? t('title.art_download_cancelled') : t('title.art_import_failed', { msg: err?.message || err }));
      if (!body.isConnected && !stopped) toast(t('title.art_import_failed_toast', { msg: escHtml(err?.message || err) }), 5000); // a toast is markup
    }
    busy = false; render(); syncArtRows();
  };
  const take = (input) => {
    const files = [...input.files]; input.value = '';
    if (files.length && !busy) run((progress) => importArt(files, (n, total) => progress('import', n, total)));
  };
  // A phone may be on mobile data: the size is said and asked first there.
  async function fetchOnline() {
    if (busy) return;
    if (!desk && !(await confirmBox(t('title.art_download_title'), t('title.art_download_confirm', { size: mb(CLASSIC_ONLINE.size) })))) return;
    run((progress) => downloadArt(progress));
  }
  zip.onchange = () => take(zip); dir.onchange = () => take(dir);
  modal(t('title.art'), (c) => { close = c; return [now, pick, body, foot, zip, dir]; }, { label: t('title.art'), id: 'art' });
  render();
}
// The APK carries both sets (artset.js artUnchosen): its first start asks which, once, with the same officer in each; the answer
// is kept as the 立绘 dialog keeps it and changes there later. No way past without a choice: neither is put on for the player.
const ART_SAMPLE = 131; // 曹操
async function chooseArtFirst() {
  const s = artSample(ART_SAMPLE);
  await modal(t('title.art'), (close) => [h('div', { class: 'art-first' }, ...Object.entries(ART_SETS).map(([k, label]) =>
    h('button', { class: 'btn art-choice', 'data-set': k, onclick: async () => { await setArtSet(k); close(k); } },
      s[k] ? h('img', { src: s[k], alt: '' }) : null, h('b', {}, label))))], { forced: true, label: t('title.art_choose') });
  syncArtRows();
}
if (artLost()) setTimeout(() => toast(t('title.art_lost'), 6000), 2500);
const SHAKES = [[1, 'title.shake_standard'], [0.4, 'title.shake_weak'], [0, 'title.shake_off']], shakeText = () => t((SHAKES.find(([v]) => v === shakeLevel()) ?? SHAKES[0])[1]);
// 镜头复位 (系统 menu, or C): on the strategy map the city in play (the map's own selection is cleared while an AI war plays), else the ruler's.
const resetCamera = () => mode?.resetView?.(mode === strategy ? sel ?? g?.factions[g.player]?.city : undefined);
// Low-frequency switches live behind one 系统 button so they never sit over the field or a unit label.
let sysTab = null; // the phone's 系统 menu: the tab last looked at
// The desktop window (desktop/preload.js); a browser, a phone and the Android package have none, and show neither row.
// 全屏 is the same switch as F11 / Alt+Enter: fullscreen has no title bar and the game no menu bar, so players who found
// their way in could not find the way out, nor a way to leave the game at all (2026-11-17).
const desk = window.desktop ?? null;
// 退出游戏 where a shell can close the game: the desktop window, or the Android package (window.NativeShell,
// apk/.../MainActivity.java; kofwinner@devblog #641). Read when drawn, not at load: the shell adds it as the page loads.
const shellQuit = () => desk ? () => desk.quit() : window.NativeShell?.quit ? () => window.NativeShell.quit() : null;
// ---------- 更新 (online updates: desktop/updater.js; docs/在线增量更新方案与开发交接_2026-11-23.md) ----------
// The shell's updater, where there is one: the desktop release build (desktop/preload.js). Android (Phase 2) will give the same
// calls under window.BawangUpdater. Nothing here goes online by itself: the shell checks only when asked here, or after the
// title when the player turned 启动时自动检查更新 on, and tells every step (onEvent).
const updater = (() => { const u = desk?.updater ?? window.BawangUpdater ?? null; return u?.enabled ? u : null; })();
let updState = { phase: 'idle' };
const updListeners = new Set();
updater?.onEvent((st) => { updState = st; for (const f of updListeners) f(st); });
const mb = (n) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
// Switching the version reloads the page: only on the title with no game on (the shell checks this again).
const canSwitch = () => !g && document.body.dataset.screen === 'title';
// The title's 发现新版本: shown once a check found something, and never in the way (a corner button, no dialog of its own).
function updateBadge() {
  const b = h('button', { class: 'btn tt-update', hidden: true, onclick: () => updateDialog() });
  const show = (st) => {
    if (!b.isConnected && b.dataset.on) return updListeners.delete(show);
    const text = st.phase === 'update' ? t('update.badge_found', { v: st.version }) : st.phase === 'downloading' ? t('update.badge_downloading', { v: st.version, pct: Math.floor((st.done / st.bytes) * 100) })
      : st.phase === 'ready' ? t('update.badge_ready', { v: st.version }) : st.phase === 'shell-required' ? t('update.badge_shell', { v: st.version }) : '';
    b.hidden = !text; b.textContent = text; b.dataset.on = '1';
  };
  if (updater) { updListeners.add(show); show(updState); }
  return b;
}
function updateDialog({ check = false } = {}) {
  if (!updater) return;
  const body = h('div', { class: 'update-body' }), foot = h('div', { class: 'foot' });
  const now = h('p', { class: 'update-now' }), auto = h('input', { type: 'checkbox' });
  const revertRow = h('div', { class: 'update-revert' });
  let info = null, close = null;
  const versionLine = () => { now.textContent = info ? t(info.active ? 'update.current_patched' : 'update.current', { v: info.active ?? info.base, base: info.base }) : ''; };
  const btn = (text, onclick, primary = false) => h('button', { class: `btn${primary ? ' primary' : ''}`, onclick }, text);
  const notes = (st) => (st.notes?.length ? h('ul', { class: 'update-notes' }, st.notes.map((n) => h('li', {}, n))) : null);
  const head = (st, tail = '') => h('p', { class: 'update-head' }, `${st.releasedAt ? t('update.version_dated', { v: st.version, date: st.releasedAt.slice(0, 10) }) : st.version}${tail}`);
  const shut = btn(t('shell.close'), () => close(null));
  const render = (st) => {
    body.replaceChildren(); foot.replaceChildren();
    revertRow.hidden = st.phase === 'downloading' || st.phase === 'checking';
    const put = (...xs) => body.append(...xs.filter(Boolean));
    if (st.phase === 'checking') { put(h('p', {}, t('update.checking'))); foot.append(shut); }
    else if (st.phase === 'latest' || st.phase === 'idle') { put(h('p', {}, st.phase === 'latest' ? t('update.latest') : t('update.not_checked'))); foot.append(btn(t('update.check'), () => updater.check()), shut); }
    else if (st.phase === 'skip') { put(h('p', {}, t('update.skipped', { v: st.version }))); foot.append(btn(t('update.view_anyway'), () => updater.check()), shut); }
    else if (st.phase === 'update') {
      put(h('p', { class: 'update-kicker' }, st.cancelled ? t('update.download_cancelled') : t('update.found')), head(st), notes(st),
        st.bad ? h('p', { class: 'hint update-warn' }, t('update.bad')) : null,
        h('p', { class: 'update-size' }, t('update.size', { size: mb(st.bytes) })));
      foot.append(btn(t('update.later'), () => close(null)), btn(t('update.download'), () => updater.download(), true));
    } else if (st.phase === 'downloading') {
      const k = st.bytes ? st.done / st.bytes : 0;
      put(h('p', { class: 'update-kicker' }, t('update.downloading', { v: st.version })), h('div', { class: 'update-bar', role: 'progressbar', 'aria-valuenow': Math.round(k * 100), 'aria-valuemin': 0, 'aria-valuemax': 100 }, h('i', { style: { width: `${(k * 100).toFixed(1)}%` } })),
        h('p', { class: 'update-size' }, t('update.progress', { done: mb(st.done), total: mb(st.bytes) })), h('p', { class: 'hint' }, t('update.close_keeps_downloading')));
      foot.append(btn(t('update.cancel_download'), () => updater.cancel()), shut);
    } else if (st.phase === 'ready') {
      put(h('p', { class: 'update-kicker' }, t('update.ready')), head(st), notes(st),
        h('p', { class: 'hint' }, canSwitch() ? t('update.ready_later') : t('update.ready_in_game')));
      foot.append(btn(t('update.later'), () => close(null)));
      if (canSwitch()) foot.append(btn(t('update.reload_now'), async (e) => { e.currentTarget.disabled = true; if (!(await updater.apply())) { toast(t('update.reload_title_only'), 3000); render(updState); } }, true));
    } else if (st.phase === 'shell-required') {
      put(h('p', { class: 'update-kicker' }, t('update.shell_required')), head(st), notes(st),
        h('p', { class: 'hint' }, t('update.shell_required_body', { base: info?.base ?? '' })));
      foot.append(shut, btn(t('update.open_download_page'), () => updater.openDownloadPage(), true));
    } else if (st.phase === 'error') {
      put(h('p', {}, t('update.error', { error: st.error })), h('p', { class: 'hint' }, st.retry === 'download' ? t('update.error_download') : t('update.error_check')),
        st.detail ? h('p', { class: 'update-detail' }, st.detail) : null);
      foot.append(shut, btn(t('update.retry'), () => (st.retry === 'download' ? updater.check().then((x) => x?.phase === 'update' && updater.download()) : updater.check()), true));
    }
  };
  const revert = () => {
    revertRow.replaceChildren();
    if (!info?.canRevert) return;
    revertRow.append(h('button', { class: 'btn update-revert-btn', disabled: !canSwitch(), title: canSwitch() ? '' : t('update.title_only'), onclick: async () => {
      if (!(await confirmBox(t('update.revert_title'), t('update.revert_confirm', { active: info.active, base: info.base })))) return;
      if (!(await updater.revert())) toast(t('update.revert_title_only'), 3000);
    } }, t('update.revert_to', { base: info.base })));
  };
  const listen = (st) => { if (!body.isConnected) return updListeners.delete(listen); render(st); };
  updListeners.add(listen);
  auto.onchange = () => updater.setAutoCheck(auto.checked);
  const opts = h('div', { class: 'update-opts' }, h('label', { class: 'update-auto', title: t('update.auto_title') }, auto, t('update.auto')), revertRow);
  modal(t('update.title'), (c) => { close = c; return [now, body, opts, foot]; }, { label: t('update.title'), id: 'update' }).then(() => updListeners.delete(listen));
  render(updState);
  updater.getState().then((s) => {
    if (!s) return;
    info = s.info; auto.checked = !!info.autoCheck; versionLine(); revert();
    updState = s.status ?? updState;
    if (check && !['downloading', 'checking', 'ready'].includes(updState.phase)) updater.check(); else render(updState);
  });
}

const quitKeys = () => desk ? (desk.mac ? '⌘Q' : 'Alt+F4') : t('title.back_key');
let fullscreen = false;
const fullscreenText = () => t(fullscreen ? 'title.fullscreen_on' : 'title.fullscreen_off');
const fullscreenKeys = () => (desk?.mac ? '⌥Enter' : t('title.fullscreen_keys'));
if (desk) {
  const set = (on, tell) => {
    const was = fullscreen; fullscreen = !!on;
    for (const b of $$('.fullscreen-row')) b.textContent = fullscreenText();
    if (tell && fullscreen && !was) toast(t('title.fullscreen_toast', { keys: fullscreenKeys() }), 4500);
  };
  Promise.resolve(desk.isFullscreen()).then((on) => set(on, false), () => {});
  desk.onFullscreen((on) => set(on, true));
  // 界面大小's row names the zoom in use, which the window changes too (maximize, full screen, another screen).
  onUiZoom(() => { for (const b of $$('.uisize-row')) b.textContent = uiSizeLabel(); });
}
function syncPadHints() {
  document.body.dataset.padRecordKeys = ['x', 'view'].filter(recordAction).join(' ');
  const hints = $('.topbar .record-hints');
  if (hints) hints.replaceChildren(...Object.entries(RECORD_ACTIONS).flatMap(([action, label]) => {
    const key = recordKey(action);
    return key ? [h('span', {}, h('kbd', { 'data-glyph': key, 'aria-label': padKey(key) }), label)] : [];
  }));
}
syncPadHints();
function useRecordAction(action, close) {
  if (action === 'save') {
    const why = saveBlocked();
    if (why) return toast(`<em>${why}</em>`, 3500);
  }
  close?.();
  switch (action) {
    case 'save': return runCommand(saveCity(), 'save');
    case 'load': return loadRecord();
    case 'quickSave': return quickRecord();
    case 'quickLoad': return quickLoad();
  }
}
function recordLabel(action, inGame) {
  const key = recordKey(action);
  return key && inGame ? t('title.record_key_label', { action: RECORD_ACTIONS[action], key: padKey(key) }) : RECORD_ACTIONS[action];
}
// The 系统 menu's groups, by id (data-tab, data-pad-page: tests and ui.css select by it): display 画面, sound 声音, show 演出,
// rules 规则, records 记录, other 其他, and the pad's pages common 常用, gamepad 手柄 and battle 战斗. The player reads title.tab_<id>.
const sysTabName = (tab) => t(`title.tab_${tab}`);
// A rule's row in 规则: its name and the setting in play, the rule's own or 原版.
const ruleText = (row, on, onKey) => t(row, { mode: t(on ? onKey : 'title.rule_original') });
function sysButtons() {
  const list = h('div', { class: 'sysmenu-list', role: 'menu', hidden: true });
  const item = (label, f, title, padPage) => h('button', { class: 'btn', role: 'menuitem', title, 'data-pad-page': padPage, onclick: (e) => { e.stopPropagation(); f(e.currentTarget); } }, label());
  function confirmRow() {
    const conf = item(confirmText, (b) => { pad.setConfirm(pad.confirm === 'east' ? 'south' : 'east'); b.textContent = confirmText(); },
      t('title.pad_confirm_title'), 'gamepad');
    if (!pad.face) return conf;
    const face = item(faceText, (b) => {
      pad.setFace(pad.face === 'east' ? 'south' : 'east'); b.textContent = faceText();
      requestAnimationFrame(() => requestAnimationFrame(() => { conf.textContent = confirmText(); })); // the pad's family follows on its next read
    }, t('title.pad_face_title'), 'gamepad');
    return h('div', { class: 'sysmenu-pair' }, conf, face);
  }
  const recordItem = (action, title) => {
    const label = () => pad.active ? recordLabel(action, !!g && !inWar()) : RECORD_ACTIONS[action] +
      ({ quickSave: ' ' + quickSaveKey, quickLoad: ' F8' }[action] ?? '');
    const row = item(label, () => useRecordAction(action, close), title);
    row.dataset.record = action;
    return row;
  };
  const close = () => { list.hidden = true; removeEventListener('pointerdown', outside, true); };
  const outside = (e) => { if (!wrap.contains(e.target)) close(); };
  // A rule between groups; rows the current screen does not offer leave no empty group behind.
  // Each group has a name: on a phone the menu shows one group at a time under a row of tabs (src/phone.css), the tab last
  // looked at first. Every row is built either way and stays in the list, so what looks a row up by its text still finds it.
  const group = (tab, ...rows) => { rows = rows.filter(Boolean); return rows.length ? h('div', { class: 'sysmenu-group', role: 'group', 'data-tab': tab, 'aria-label': sysTabName(tab) }, ...rows) : ''; };
  const showTab = (tab) => { sysTab = tab; for (const el of list.querySelectorAll('[data-tab]')) el.classList.toggle('on', el.dataset.tab === tab); for (const b of list.querySelectorAll('.sysmenu-tabs .btn')) b.setAttribute('aria-selected', String(b.dataset.tab === tab)); };
  const tabs = () => {
    delete list.cyclePage;
    list.classList.toggle('pad-pages', pad.active);
    if (pad.active) {
      const pages = new Map();
      const add = (name, row) => {
        if (!pages.has(name)) pages.set(name, group(name, row));
        else pages.get(name).append(row);
      };
      for (const row of list.querySelectorAll('[role=menuitem], .sysrange')) {
        const section = row.closest('.sysmenu-group').dataset.tab;
        const name = row.dataset.padPage ?? (section === 'records' ? 'common' : section);
        add(name, row);
      }
      const common = pages.get('common') ?? h('div', { class: 'sysmenu-group', 'data-tab': 'common', role: 'group', 'aria-label': sysTabName('common') });
      if (!g) common.prepend(...common.querySelectorAll('[data-pad-page="common"]'));
      if (!g) common.prepend(item(() => RECORD_ACTIONS.load, () => { close(); loadRecord(); }));
      if (pages.has('battle')) {
        common.querySelector('[data-record=save]')?.remove();
        common.querySelector('[data-record=quickSave]')?.remove();
        common.prepend(...pages.get('battle').children);
      }
      const hand = pages.get('gamepad');
      const labels = new Map();
      const refresh = () => {
        for (const [action, btn] of labels) {
          const k = recordKey(action);
          btn.textContent = t('title.record_key_label', { action: RECORD_ACTIONS[action], key: k ? padKey(k) : t('title.unbound') });
        }
        for (const row of common.querySelectorAll('[data-record]')) row.textContent = recordLabel(row.dataset.record, mode === strategy && !!g && !inWar());
        syncPadHints();
      };
      for (const action of Object.keys(RECORD_ACTIONS)) {
        const btn = item(() => '', async () => { await configureRecordButton(action, padKey); refresh(); });
        labels.set(action, btn);
        hand.append(btn);
      }
      hand.append(item(() => t('title.reset_record_keys'), async () => { await resetRecordButtons(); refresh(); }));
      refresh();
      const order = [common, ...['display', 'sound', 'show', 'rules', 'gamepad', 'other'].map(name => pages.get(name)).filter(Boolean)];
      const nav = h('div', { class: 'pad-page-tabs', role: 'tablist', 'aria-label': t('title.sys_sections') });
      let current = 0;
      const show = i => {
        current = i;
        order.forEach((section, j) => {
          section.hidden = i !== j;
          section.classList.toggle('on', i === j);
          nav.children[j].setAttribute('aria-selected', String(i === j));
        });
        const first = order[i].querySelector('button, input');
        list.querySelector('[data-pad-first]')?.removeAttribute('data-pad-first');
        first?.setAttribute('data-pad-first', '');
        if (!list.hidden) first?.focus();
      };
      order.forEach((section, i) => nav.append(h('button', { class: 'btn', role: 'tab', onclick: () => show(i) }, sysTabName(section.dataset.tab))));
      list.replaceChildren(nav, ...order, h('small', { class: 'hint' }, ...padText(k => t('title.pad_switch_section', { lb: k('lb'), rb: k('rb') }))));
      list.cyclePage = d => show((current + d + order.length) % order.length);
      show(0);
      return;
    }
    if (!PHONE) return;
    const names = [...list.querySelectorAll('.sysmenu-group')].map((el) => el.dataset.tab);
    list.prepend(h('div', { class: 'sysmenu-tabs', role: 'tablist' }, ...names.map((tab) => h('button', { class: 'btn', role: 'tab', 'data-tab': tab, onclick: (e) => { e.stopPropagation(); showTab(tab); } }, sysTabName(tab)))));
    showTab(names.includes(sysTab) ? sysTab : names[0]);
  };
  // A volume: on a phone − and ＋ stand beside the slider (a thumb drags a short slider badly); each is one of its steps.
  const nudge = (d) => (PHONE ? h('button', { class: `btn mini nudge ${d < 0 ? 'less' : 'more'}`, 'aria-label': d < 0 ? t('title.decrease') : t('title.increase'), onclick: (e) => { e.preventDefault(); e.stopPropagation(); const i = e.currentTarget.parentNode.querySelector('input'); d < 0 ? i.stepDown() : i.stepUp(); i.dispatchEvent(new Event('input', { bubbles: true })); i.dispatchEvent(new Event('change', { bubbles: true })); } }, d < 0 ? '−' : t('ui.plus_sign')) : null); // − and the table's plus sign (＋, or + in English): signs, the same in every language
  const column = (...groups) => h('div', { class: 'sysmenu-col' }, ...groups);
  // A row that is rewritten while the menu is open is found by its data-row (syncQualityRows), not by its words.
  const rowOf = (row, b) => { b.dataset.row = row; return b; };
  const artRow = () => {
    const b = item(artText, () => { close(); artDialog(); }, t('title.art_title'));
    b.classList.add('art-row'); return b;
  };
  const displayEffectsRow = () => {
    if (PHONE) return artRowOn() ? artRow() : null;
    const effects = hd2dRow(item(hd2dText, toggleHd2d));
    return artRowOn() ? h('div', { class: 'sysmenu-pair' }, effects, artRow()) : effects;
  };
  const soundRow = () => item(() => t(audio.muted ? 'title.sound_off' : 'title.sound_on'), (b) => { audio.unlock(); audio.setMuted(!audio.muted); b.textContent = t(audio.muted ? 'title.sound_off' : 'title.sound_on'); });
  const trackRow = () => item(() => t('title.track_row', { name: audio.sets.find((s) => s.id === audio.set).label }), (b) => {
    const i = audio.sets.findIndex((s) => s.id === audio.set), next = audio.sets[(i + 1) % audio.sets.length];
    audio.unlock(); audio.setMusicSet(next.id); b.textContent = t('title.track_row', { name: next.label });
  }, t('title.track_title', { list: audio.sets.map((s) => s.label).join(t('title.or_sep')) }));
  // Two columns: the window's settings on the left, this game's rules and records on the right. One column of 21 rows
  // ran off the bottom of a 1280x800 window (and more of it in a war, where the menu starts lower).
  const fill = () => (list.replaceChildren(column(
    group('display',
    mode?.resetView ? item(() => t('title.reset_camera'), () => { resetCamera(); close(); }, t('title.reset_camera_title')) : '',
    // The 3D war map's minimap, put away or brought back (M; its own button is the mouse's). A pad has no button left on the war map
    // for it, so the row is here, and only once a pad has been used: the list is at its height at 1024x600 without it.
    warNav && pad.seen && mode === war ? item(() => t(warNav.open ? 'title.minimap_on' : 'title.minimap_off'), (b) => { warNav.toggleMini(); b.textContent = t(warNav.open ? 'title.minimap_on' : 'title.minimap_off'); }, t('title.minimap_title')) : '',
    // 立绘 (the desktop window's) shares HD-2D's row: the left column is at its height in a 1024x600 window (tests/desktopwindow.test.mjs).
    displayEffectsRow(),
    rowOf('quality', item(qualityText, (b) => {
      const was = [mapLabel(), nextWarLabel()]; quality.cycle(); syncQualityRows();
      const mapTo = mapLabel() !== was[0] ? mapLabel() : null, warTo = nextWarLabel() !== was[1] ? nextWarLabel() : null;
      if (!mapTo && !warTo) return;
      if (inWar()) toast([mapTo ? t('title.quality_map_after_war', { to: mapTo }) : '', warTo ? t('title.war_view_next', { now: warViewLabel(), to: warTo }) : ''].filter(Boolean).join(t('title.clause_sep')), 4500);
      // A map still to be built, or a screen it must wait for, does not change as he clicks: the toast must be true of what he sees.
      else if (!mapTo) toast(t('title.quality_war_from_next', { to: warTo }), 3500);
      else {
        const now = strategy.built(mapKind()) && mapCalm(), held = t('title.quality_war_held', { now: nextWarLabel(), setting: warView.label });
        toast(now ? (warTo ? t('title.quality_both_to', { to: mapTo }) : t('title.quality_map_to', { to: mapTo, held }))
          : t('title.quality_preparing', { to: mapTo, then: warTo ? t('title.quality_war_next_effect') : held }), 3500);
      }
    }, t('title.quality_title', { levels: t(PHONE ? 'title.quality_levels_phone' : 'title.quality_levels'), flat: t('shell.flat_rule') }))),
    rowOf('war-view', item(warViewText, () => {
      warView.cycle(); syncQualityRows();
      if (inWar() && nextWarLabel() !== warViewLabel()) toast(t('title.war_view_next', { now: warViewLabel(), to: nextWarLabel() }), 4500);
    }, t('title.war_view_title'))),
    // 界面大小 shares 全屏's row: both are the desktop window's, and a row of its own would run the column past a 1024x600 window.
    desk ? h('div', { class: 'sysmenu-pair' },
      (() => { const b = item(fullscreenText, () => desk.toggleFullscreen(), t('title.fullscreen_title', { keys: fullscreenKeys() })); b.classList.add('fullscreen-row'); return b; })(),
      uiSizeOn() ? (() => {
        const b = item(uiSizeLabel, () => { cycleUiSize().then((z) => { if (z) toast(uiSizeNote(), 3500); }); b.textContent = uiSizeLabel(); },
          t('title.ui_size_title'));
        b.classList.add('uisize-row'); return b;
      })() : '') : '',
    // 地图标签 shares 帧率's row: a row of its own ran the column 9px past a 1024x600 window in a war (tests/desktopwindow.test.mjs).
    h('div', { class: 'sysmenu-pair' },
      item(() => t('title.label_size_row', { size: labelSizeText() }), (b) => { cycleLabelSize(); b.textContent = t('title.label_size_row', { size: labelSizeText() }); },
        t('title.label_size_title')),
      PHONE ? null : item(() => t('title.frame_cap_row', { cap: frameCap.label }), (b) => { frameCap.toggle(); b.textContent = t('title.frame_cap_row', { cap: frameCap.label }); },
        t('title.frame_cap_title'))),
    // Shown once a pad has been used here: which face button confirms (the other cancels).
    pad.seen ? confirmRow() : '',
    ), group('sound',
    // 曲目 shares 声音's row when both music sets are here (the shipped build): with a pad used in a war (小地图 and 确定键 on
    // the left) the column ran 9px past a 1024x600 window (tests/desktopwindow.test.mjs).
    audio.sets.length > 1 ? h('div', { class: 'sysmenu-pair' }, soundRow(), trackRow()) : soundRow(),
    h('label', { class: 'btn sysrange', title: t('title.music_volume_title') }, h('span', {}, t('title.music')),
      h('input', { type: 'range', min: 0, max: 100, step: 5, value: Math.round(audio.volume * 100), 'aria-label': t('title.music_volume'), oninput: (e) => { audio.unlock(); audio.setVolume(e.target.value / 100); e.target.nextSibling.textContent = `${e.target.value}%`; } }),
      h('small', {}, `${Math.round(audio.volume * 100)}%`), nudge(-1), nudge(1)),
    h('label', { class: 'btn sysrange', title: t('title.sfx_volume_title') }, h('span', {}, t('title.sfx')),
      h('input', { type: 'range', min: 0, max: 100, step: 5, value: Math.round(audio.sfxVolume * 100), 'aria-label': t('title.sfx_volume'), oninput: (e) => { audio.unlock(); audio.setSfxVolume(e.target.value / 100); e.target.nextSibling.textContent = `${e.target.value}%`; }, onchange: () => audio.sfx('sfx-clash') }),
      h('small', {}, `${Math.round(audio.sfxVolume * 100)}%`), nudge(-1), nudge(1)),
    ), group('show',
    item(() => t('title.pace_row', { pace: paceLabel() }), (b) => { const i = PACES.findIndex(([v]) => v === paceSpeed()); setPace(PACES[(i + 1) % PACES.length][0]); b.textContent = t('title.pace_row', { pace: paceLabel() }); },
      t('title.pace_title')),
    item(() => t(vignettesOn() ? 'title.vignettes_on' : 'title.vignettes_off'), (b) => { setVignettes(!vignettesOn()); b.textContent = t(vignettesOn() ? 'title.vignettes_on' : 'title.vignettes_off'); }, t('title.vignettes_title')),
    item(() => t('title.shake_row', { level: shakeText() }), (b) => { const i = SHAKES.findIndex(([v]) => v === shakeLevel()); setShakeLevel(SHAKES[(i + 1) % SHAKES.length][0]); b.textContent = t('title.shake_row', { level: shakeText() }); },
      t('title.shake_title')),
    )), column(
    group('rules',
    canSwitch() ? item(() => t('reboot_shell.switch_to_reboot'), () => { close(); switchRuleset('reboot'); }, t('reboot_shell.switch_to_reboot_tip')) : '',
    g ? item(() => t('title.talent_row', { mode: TALENT_MODES[talentMode] }), (b) => { const ks = Object.keys(TALENT_MODES); setTalentMode(ks[(ks.indexOf(talentMode) + 1) % ks.length]); b.textContent = t('title.talent_row', { mode: TALENT_MODES[talentMode] }); },
      t('title.talent_title')) : '',
    g ? item(() => ruleText('title.ageless_row', g.ageless, 'title.ageless_on'), (b) => { g.ageless = !g.ageless; b.textContent = ruleText('title.ageless_row', g.ageless, 'title.ageless_on'); },
      t('title.ageless_title')) : '',
    g ? item(() => ruleText('title.war_death_row', g.noWarDeath, 'title.war_death_on'), (b) => { g.noWarDeath = !g.noWarDeath; b.textContent = ruleText('title.war_death_row', g.noWarDeath, 'title.war_death_on'); refreshTalentNote(); }, // 心向 labels go by it (preferOf)
      t('title.war_death_title')) : '',
    g ? item(() => ruleText('title.sangu_row', g.sangu, 'title.sangu_on'), (b) => { g.sangu = !g.sangu; b.textContent = ruleText('title.sangu_row', g.sangu, 'title.sangu_on'); refreshTalentNote(); },
      t('title.sangu_title', { search: actName('search') })) : '',
    g ? item(() => ruleText('title.warlike_row', g.warlike, 'title.warlike_on'), (b) => { g.warlike = !g.warlike; if (!g.warlike) delete g.warlikeFought; b.textContent = ruleText('title.warlike_row', g.warlike, 'title.warlike_on'); },
      t('title.warlike_title')) : '',
    g ? item(() => ruleText('title.no_study_row', g.noStudy, 'title.no_study_on'), (b) => { g.noStudy = !g.noStudy; b.textContent = ruleText('title.no_study_row', g.noStudy, 'title.no_study_on'); markNoStudy(); },
      t('title.no_study_title', { study: actName('school') })) : '',
    g ? item(() => ruleText('title.free_save_row', g.freeSave, 'title.free_save_on'), (b) => { g.freeSave = !g.freeSave; b.textContent = ruleText('title.free_save_row', g.freeSave, 'title.free_save_on'); markFreeSave(); },
      t('title.free_save_title')) : '',
    ), group('records',
    g ? recordItem('save',
      t('title.save_title', { save: actName('save') })) : '',
    g && inWar() ? item(() => t('title.suspend_war'), () => { close(); suspendWar(); },
      t('title.suspend_war_title'), 'battle') : '',
    g ? recordItem('load', t('title.load_title')) : '',
    (g || G.hasQuick()) ? h('div', { class: 'sysmenu-quick' },
      g ? recordItem('quickSave',
        t('title.quick_save_title', { key: quickSaveKey })) : '',
      recordItem('quickLoad', t('title.quick_load_title'))) : '',
    // 退出游戏 shares 回到标题's row in a game, 检查更新's on the title (an update is applied there only, so that is where it is
    // looked for): the right column is at its height in a 1024x600 window (tests/sysmenu.test.mjs).
    g || shellQuit() ? h('div', { class: 'sysmenu-pair' },
      g ? item(() => t('title.back_to_title'), () => { close(); backToTitle(); }, t('title.back_to_title_title'), 'other') : '',
      !g && updater ? item(() => t('update.check'), () => { close(); updateDialog({ check: true }); }, t('update.check_title'), 'other') : '',
      shellQuit() ? item(() => t('title.quit'), () => { close(); quitGame(); }, t(g ? 'title.quit_title_game' : 'title.quit_title', { keys: quitKeys() }), 'other') : '') : '',
    ), group('other',
    // 地名 shares a row (with 欣赏模式 in a game, 记录编辑 on the title): the right column is at its height in a war in a 1024x600
    // window (tests/sysmenu.test.mjs).
    h('div', { class: 'sysmenu-pair' },
      item(placeNamesText, () => {
        // The menu closes on this one: every name on the map and in the panels behind it has just changed, and that is the answer.
        G.setPlaceNames(!G.placeNames()); writeFlag(G.PLACE_NAMES, G.placeNames()); close();
        // Names on screen are redrawn where they stand: the map and panels in a game, the title's map and its 继续战斗 card. A war's
        // own texts (banner, result, 中断) are written as they come up, so there the next one is already right.
        if (g && document.body.dataset.screen === 'strategy') { strategy.refresh(g); hud(); }
        else if (!g && document.body.dataset.screen === 'title') title();
        const [a0, b0] = G.placeNamePairs()[0];
        toast(G.placeNames() ? t('title.placenames_now_historical', { from: a0, to: b0, n: G.placeNamePairs().length }) : t('title.placenames_now_original', { from: b0, to: a0 }), 4000);
      }, placeNamesTitle()),
      g ? item(() => t('title.scenic'), () => { close(); if (!canScenic()) return toast(t('title.scenic_unavailable'), 2500); setScenic(true); }, t(strategy.flat ? 'title.scenic_title_flat' : 'title.scenic_title')) : '',
      // The save editor (save-editor.html, same origin, so the same record slots) is opened from the title only, where no
      // unsaved game is lost; the title's opening is skipped on the way back.
      !g ? item(() => t('title.save_editor'), () => { close(); try { sessionStorage.setItem('hd2d-title-seen', '1'); } catch {} location.replace(`save-editor.html${location.search}`); },
      t('title.save_editor_title', { ahuinan: t('officer.ahuinan'), load: RECORD_ACTIONS.load }), 'common') : ''),
    PHONE && g ? item(() => t('shell.war_log'), () => { close(); logBook(); }, t('title.war_log_title')) : '',
    // 文字 shares 说明's row: the right column is at its height in a 1024x600 window (tests/sysmenu.test.mjs).
    h('div', { class: 'sysmenu-pair' }, item(langText, (b) => switchLang(b), langTitle()), item(() => t('shell.help'), () => { close(); help(); }))))), tabs());
  list.refreshPages = fill;
  const wrap = h('div', { class: 'sysbtns' },
    h('button', { class: 'btn sysmenu-btn', 'aria-haspopup': 'menu', title: t('title.system'), onclick: () => { if (list.hidden) { fill(); list.hidden = false; addEventListener('pointerdown', outside, true); } else close(); } }, t('title.system_button'), h('kbd', { class: 'pad-only', 'data-glyph': 'start' })),
    list);
  return wrap;
}
// ---------- Records (save slots) ----------
// 系统 → 记录进度 runs the city menu's 记录 (one 命令书, as the original) from wherever the player is on the 战略地图, and says
// why not elsewhere (feedback F03, 2026-11-02: players found only 读取 in 系统 and lost their progress closing the window).
const inWar = () => !!g && document.body.dataset.screen === 'war';
const saveCity = () => (sel != null && mineCity(sel) ? sel : g.factions[g.player].city);
function saveBlocked() {
  if (inWar()) return t('records.blocked_war');
  if (g.over || document.body.dataset.screen !== 'strategy') return t('records.blocked_now');
  if (g.current !== g.player || !endPlayer) return t('records.blocked_ai');
  if (busy || mapPick || blocking()) return t('records.blocked_busy');
  if (g.books <= 0) return t('records.blocked_books');
  return null;
}
// A record holds the game with this command's 命令书 already spent, as the original; 免费记录 (g.freeSave, an option off
// by default and absent from older records) spends none.
const writeRecord = (n) => { if (g.freeSave) return G.save(g, n); g.books--; const ok = G.save(g, n); g.books++; return ok; };
// A slot's numeral, looked up when shown (记录三, Record 3).
const slotNo = (n) => t(`records.slot_no_${n}`);
const stamp = (at) => { if (!at) return t('records.old_record'); const d = new Date(at), p = (n) => String(n).padStart(2, '0'); return t('records.stamp', { mo: d.getMonth() + 1, d: d.getDate(), hh: p(d.getHours()), mm: p(d.getMinutes()) }); };
const recordLine = (s) => tn('records.line', G.citiesOf(s, s.player).length, { y: s.year, m: s.month + 1, ruler: name(s.factions[s.player].ruler) });
const recordName = (n) => n === 'quick' || n == null ? t('records.quick_save') : t('records.slot', { no: slotNo(n) });
// A record's rule switches, then when it was written: 武将不老 · 免费记录 · 11月2日 20:15.
const RECORD_FLAGS = [['ageless', 'records.flag_ageless'], ['noWarDeath', 'records.flag_no_war_death'], ['sangu', 'records.flag_sangu'], ['warlike', 'records.flag_warlike'], ['noStudy', 'records.flag_no_study'], ['freeSave', 'records.flag_free_save']];
const recordFlags = (s) => [...RECORD_FLAGS.filter(([k]) => s[k]).map(([, key]) => t(key)), stamp(s.savedAt)].join(' · ');
const recordAt = (n) => n === 'quick' ? G.loadQuick() : G.load(n);
// 'load' picks a filled slot to resume; 'save' picks any slot to write, and asks before overwriting another record.
function pickSlot(mode, list, current = null) {
  const rows = list.map((s, i) => ({ s, n: i + 1 }));
  if (mode === 'load') rows.unshift({ s: G.loadQuick(), n: 'quick' });
  // A slot with a record this game cannot read (another pack's, a major version apart) says why rather than looking empty.
  const why = (n) => (typeof n === 'number' ? G.unreadable(n) : null);
  return modal(mode === 'save' ? t('records.save_title') : t('records.load_title'), (close) => [
    mode === 'save' ? h('p', {}, g.freeSave ? t('records.pick_free') : t('records.pick_cost')) : null,
    h('div', { class: 'slots' }, rows.map(({ s, n }) => h('button', { class: `btn slot ${s ? '' : 'empty'} ${n === current ? 'on' : ''}`, disabled: mode === 'load' && !s,
      onclick: async () => {
        if (mode === 'save' && s && n !== current && !(await confirmBox(t('records.overwrite_title'), t('records.overwrite_confirm', { slot: recordName(n), line: recordLine(s) })))) return;
        if (mode === 'save' && !s && why(n) && !(await confirmBox(t('records.overwrite_title'), t('records.overwrite_unreadable', { slot: recordName(n), why: why(n) })))) return;
        close(mode === 'load' ? { n, record: s } : n);
      } },
      h('b', {}, recordName(n)), s ? [h('span', {}, recordLine(s)), h('small', {}, recordFlags(s))] : why(n) ? h('span', { class: 'unreadable' }, t('records.unreadable', { why: why(n) })) : h('span', {}, n === 'quick' && G.hasQuick() ? t('records.cannot_read') : t('records.empty'))))),
    h('div', { class: 'foot' }, h('button', { class: 'btn', onclick: () => close(null) }, t('records.cancel')))]);
}

// Loading during a campaign starts the page over and opens the record on boot: the running month (AI turns,
// a war, its 白兵 and their timers) ends with the page, so nothing from the old game can write into the new one.
const LOAD_KEY = 'haou-hd2d-load';
let quickLoading = false, quickCostExplained = false;
async function restartWithRecord(n, rec, { alwaysConfirm = false } = {}) {
  const held = peekSuspend();
  const loss = g ? (inWar() ? t('records.loss_war') : t('records.loss')) : '';
  const warLoss = held ? t('records.loss_suspended', { city: cityName(held.war.city), day: held.field.day }) : '';
  if ((g || held || alwaysConfirm) && !(await confirmBox(t('records.load_title'), t('records.load_confirm', { slot: recordName(n), line: recordLine(rec), stamp: stamp(rec.savedAt), loss, suspended: warLoss })))) return;
  // Another tab may have replaced the record while the confirmation was open. Never discard the game to
  // load a different record from the one the player just saw and approved.
  const current = recordAt(n);
  if (!current || JSON.stringify(current) !== JSON.stringify(rec)) return toast(`<em>${t('records.changed')}</em>`, 3500);
  if (JSON.stringify(peekSuspend()) !== JSON.stringify(held)) return toast(`<em>${t('records.suspend_changed')}</em>`, 3500);
  // Carry the exact record through the fade/reload; the shared slot can change after confirmation.
  // The suspended battle is not removed until that snapshot has been read and validated at the new boot.
  const pending = { kind: n, record: rec, backup: G.restored(rec), held: JSON.stringify(held) };
  try { sessionStorage.setItem(LOAD_KEY, JSON.stringify(pending)); } catch { return toast(`<em>${t('records.load_failed')}</em>`); }
  await fade(true); location.reload();
}
async function loadRecord() {
  const list = G.saves();
  if (!list.some(Boolean) && !G.loadQuick()) return toast(`<em>${t('records.none_yet')}</em>`);
  const pick = await pickSlot('load', list, g?.slot);
  if (!pick) return;
  await restartWithRecord(pick.n, pick.record);
}
async function quickRecord() {
  if (!g) return toast(`<em>${t('records.quick_need_game')}</em>`);
  const why = saveBlocked(); if (why) return toast(`<em>${why}</em>`, 3500);
  if (!mapCalm()) return toast(`<em>${t('records.finish_action')}</em>`, 3000);
  await runCommand(saveCity(), 'quick_save');
}
async function quickLoad() {
  if (quickLoading) return;
  const screen = document.body.dataset.screen;
  if (blocking() || $('#fade.on') || $('.banner')) return toast(`<em>${t('records.finish_action')}</em>`, 3000);
  if (screen === 'title') { if (!$('.tt.done, .tt.instant, .tt.menu-on')) return; }
  else if (screen === 'strategy') { if (!g || !mapCalm()) return toast(`<em>${t('records.quick_load_strategy')}</em>`, 3000); }
  else if (screen === 'war') { if (suspendBlocked()) return toast(`<em>${t('records.quick_load_war')}</em>`, 3000); }
  else return toast(`<em>${t('records.quick_load_now')}</em>`, 3000);
  const rec = G.loadQuick();
  if (!rec) return toast(`<em>${t(G.hasQuick() ? 'records.quick_damaged' : 'records.quick_none')}</em>`, 3500);
  quickLoading = true;
  try { await restartWithRecord('quick', rec, { alwaysConfirm: true }); } finally { quickLoading = false; }
}
// Leaving also starts the page over, for the same reason, with the title's opening skipped as on the way back from
// 记录编辑. Nothing is left until the player says so: 取消, Esc, a failed record and backing out of the slots all stay.
// leaveGame asks; true once the player has said to go (and the record, if he chose one first, is written).
async function leaveGame(heading, question, go) {
  const why = saveBlocked();
  const act = await modal(heading, (close) => [
    h('p', {}, question),
    why ? h('p', { class: 'hint' }, t('records.leave_blocked', { why })) : null,
    h('div', { class: 'foot' }, h('button', { class: 'btn', onclick: () => close(null) }, t('records.cancel')),
      h('button', { class: 'btn', onclick: () => close('leave') }, go),
      why ? null : h('button', { class: 'btn primary', onclick: () => close('save') }, t('records.save_first')))]);
  if (!act) return false;
  if (act === 'save') {
    const n = await pickSlot('save', G.saves(), g.slot); if (!n) return false;
    if (!writeRecord(n)) { toast(`<em>${t('records.save_failed')}</em>`, 3500); return false; }
  }
  return true;
}
// 系统 → 文字: 简体 → 繁體（台湾标准）→ English → 简体 (src/lang.js). The page is converted as it loads, so the choice applies by reloading: at
// once on the title, where nothing is lost; in a game it is kept and applies at 回到标题 (which reloads), so a switch never
// throws away a game the player has not recorded. Each language goes by its own name (LANGS), in every language.
const LANG_CYCLE = ['hans', 'hant', 'en'];
const langText = () => t('system.lang_row', { lang: LANGS[savedLang()], later: savedLang() !== lang ? t('system.lang_row_later') : '' });
const langTitle = () => t('system.lang_tip');
function switchLang(b) {
  setLang(LANG_CYCLE[(LANG_CYCLE.indexOf(savedLang()) + 1) % LANG_CYCLE.length]);
  // ?lang= (tests, shots) would hold the old choice over the reload: it goes.
  if (!g) { try { sessionStorage.setItem('hd2d-title-seen', '1'); } catch {} const u = new URL(location.href); u.searchParams.delete('lang'); location.replace(u.href); return; }
  b.textContent = langText();
  toast(savedLang() === lang ? t('system.lang_same', { lang: LANGS[lang] }) : t('system.lang_later', { lang: LANGS[savedLang()] }), 3000);
}
async function backToTitle() {
  if (!(await leaveGame(t('records.to_title'), t('records.to_title_ask'), t('records.to_title_go')))) return;
  try { sessionStorage.setItem('hd2d-title-seen', '1'); } catch {}
  await fade(true); location.reload();
}
// 退出游戏 (the desktop game, the Android package): with a game on it asks as 回到标题 does; from the title there is
// nothing to lose. The window's own ✕ asks too, in the shell (desktop/main.js), where it also works over a page that is busy.
// asked: from the Android back key, which may be pressed by accident, so the title asks as well.
async function quitGame({ asked = false } = {}) {
  const quit = shellQuit(); if (!quit) return;
  if (g) { if (!(await leaveGame(t('records.quit'), t('records.quit_ask'), t('records.quit_go')))) return; }
  else if (asked && (await modal(t('records.quit'), (close) => [h('p', {}, t('records.quit_ask_plain')),
    h('div', { class: 'foot' }, h('button', { class: 'btn', onclick: () => close(null) }, t('records.cancel')), h('button', { class: 'btn primary', onclick: () => close('quit') }, t('records.quit')))])) !== 'quit') return;
  quit();
}
// The Android back key (BACK_JS in apk/.../MainActivity.java, after the ☰ menu and the phone's open card): Esc, one step back
// as before, and where there is nothing left to step back from, 退出游戏？ (kofwinner@devblog #641: back did nothing, and the
// only way out was the home key). Nothing left: no window, picture or command under way, and the title's menu up; on the
// strategy map the player's turn with no command list open (a picked city is put away first, as the pad's B does, except on a phone, where one is always chosen); on the war map the player's day, idle, with
// nothing for 返回 to put away. A second back press closes the question (its Esc), never quits.
window.__nativeBack = () => {
  const esc = () => (document.activeElement || document.body).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true }));
  const screen = document.body.dataset.screen;
  if (blocking() || $('.shade, .vig, .panel.msg, .aiturn') || scenic || busy || mapPick || !shellQuit()) return esc();
  if (screen === 'title' && $('.tt.menu-on')) return quitGame({ asked: true });
  if (screen === 'setup') return $('.setup-foot .btn[data-role=back]')?.click(); // 返回 to the title, where Esc had no answer
  if (screen === 'strategy' && mode === strategy && g && g.current === g.player && !tabOpen) {
    if (sel != null && !PHONE) { onCity(null); return; } // the city put away, as the pad's B (padCancel); a phone always has one chosen (onCity)
    return quitGame({ asked: true });
  }
  if (screen === 'war' && mode === war && war) {
    if (PHONE && warRoster?.close?.()) return;
    if (war.cancel?.()) return; // what Esc does here: one step back
    if (war.myTurn && !war.st?.busy && !war.st?.deploying) return quitGame({ asked: true });
  }
  esc();
};
async function pendingLoad() {
  let raw = null;
  try { raw = sessionStorage.getItem(LOAD_KEY); } catch { return null; }
  if (!raw) return null;
  const discardPending = () => { try { if (sessionStorage.getItem(LOAD_KEY) === raw) sessionStorage.removeItem(LOAD_KEY); } catch {} };
  // A pending slot number from an older version still opens normally after upgrading the game.
  if (raw === 'quick' || /^[1-8]$/.test(raw)) {
    discardPending();
    const state = raw === 'quick' ? G.loadQuick() : G.load(Number(raw));
    return state ? { state, keepSuspend: false } : null;
  }
  let pending; try { pending = JSON.parse(raw); } catch { discardPending(); return null; }
  if (!(pending?.kind === 'quick' || (Number.isInteger(pending?.kind) && pending.kind >= 1 && pending.kind <= G.SLOTS)) || typeof pending.held !== 'string') { discardPending(); return null; }
  const state = G.loadSnapshot(pending.record, { quick: pending.kind === 'quick', backup: !!pending.backup });
  if (!state) { discardPending(); return null; }
  // Another page may replace a numbered slot at any point after confirmation. The confirmed snapshot
  // remains playable, but its next write to any occupied slot must be explicitly approved again.
  if (pending.kind !== 'quick') state.slot = null;
  return { state, keepSuspend: true, pendingRaw: raw, expectedHeld: pending.held, source: pending.kind };
}

// 数据包 (docs/战略地图数据包扩展设计_2026-11-17.md): the title's choice, from the packs mods/index.json lists (tools/check_pack.mjs
// --index); it holds for this browser until changed and takes a fresh page, as the boards and rules are built from it at boot.
// ?pack=<id> on the address wins over it, so the choice drops that parameter.
const packMenu = () => !!G.data().pack || new URLSearchParams(location.search).has('packs');
async function pickPack() {
  let list = [];
  try { const r = await fetch('mods/index.json', { cache: 'no-store' }); if (r.ok) list = await r.json(); } catch {}
  const now = G.data().pack?.id ?? null;
  const choice = await modal(t('system.packs'), (close) => [
    h('p', { class: 'hint' }, t('system.pack_apart')),
    // The desktop build also reads the player's own packs (desktop/main.js USER_MODS).
    location.protocol === 'app:' ? h('p', { class: 'hint' }, t('system.pack_own')) : null,
    h('div', { class: 'slots packs' }, [{ id: null, name: t('system.pack_base'), author: '', version: '' }, ...(Array.isArray(list) ? list : [])].map((p) =>
      h('button', { class: `btn slot ${(p.id ?? null) === now ? 'on' : ''}`, onclick: () => close(p.id ?? 'none') },
        h('b', {}, String(p.id ? G.listedPackName(p) : p.name)), h('span', {}, p.id ? `${p.version ?? ''}${p.author ? ` · ${p.author}` : ''}${p.local ? ` · ${t('system.pack_local')}` : ''}` : t('system.pack_none'))))),
    h('div', { class: 'foot' }, h('button', { class: 'btn', onclick: () => close(null) }, t('system.cancel')))]);
  if (choice == null || choice === (now ?? 'none')) return;
  try { localStorage.setItem(G.PACK_CHOICE, choice); } catch { return toast(`<em>${t('system.pack_save_failed')}</em>`); }
  const u = new URL(location.href); u.searchParams.delete('pack');
  await fade(true); location.replace(u);
}
// A pack that would not load: the page plays the base game, and says why once on the title.
let packNoticed = false;
// It waits for the title's menu: a key or click that skips the opening would otherwise close it unread.
function packNotice(wrap) {
  if (packNoticed || !packLoad?.errors?.length) return;
  if (!wrap.isConnected) return;
  if (!wrap.matches('.menu-on, .done, .instant')) return requestAnimationFrame(() => packNotice(wrap));
  packNoticed = true;
  modal(t('system.pack_failed_title'), (close) => [
    h('p', {}, tn('system.pack_failed', packLoad.errors.length, { pack: packLoad.pack })),
    h('ul', { class: 'pack-errors' }, packLoad.errors.slice(0, 12).map((e) => h('li', {}, e))),
    packLoad.errors.length > 12 ? h('p', { class: 'hint' }, t('system.pack_failed_more', { n: packLoad.errors.length - 12 })) : null, // the full list: check_pack.mjs (mods/README.md)
    h('div', { class: 'foot' }, h('button', { class: 'btn', onclick: () => { try { localStorage.setItem(G.PACK_CHOICE, 'none'); } catch {} close(); } }, t('system.pack_never')),
      h('button', { class: 'btn primary', onclick: () => close() }, t('system.pack_ok')))]);
}

let titleSeen = (() => { try { const v = sessionStorage.getItem('hd2d-title-seen') === '1'; sessionStorage.removeItem('hd2d-title-seen'); return v; } catch { return false; } })(); // back from 记录编辑
async function title() {
  document.body.dataset.screen = 'title'; g = null; sel = null; desk?.setUnsaved(false);
  const demo = G.newGame(4, 1, 7); strategy.refresh(demo); strategy.select(null);
  setMode(strategy); audio.playBgm('bgm-title');
  clear();
  const list = G.saves(), quick = G.loadQuick(), auto = PHONE ? G.loadAuto() : null; // auto: what a page the phone threw away left behind (自动续玩 below)
  const records = [...list, quick, auto].filter(Boolean), saved = G.latest(records), count = records.filter((r) => r !== auto).length, held = peekSuspend();
  // The opening (arrow, flash, band) plays once per visit; coming back from 选择君主 shows the finished title.
  const screen = createTitle({ audio, intro: !titleSeen, sys: sysButtons(),
    menu: [held ? h('button', { class: 'btn', onclick: async (e) => {
        if (e.currentTarget.disabled) return;
        e.currentTarget.disabled = true; audio.unlock();
        const result = await withSuspendLock(() => JSON.stringify(peekSuspend()) === JSON.stringify(held) ? { record: takeSuspend() } : { changed: true }, { legacyFallback: true });
        if (result?.record) begin(result.record.g, true, result.record);
        else { toast(`<em>${t(result?.changed ? 'setup.suspend_changed' : 'setup.suspend_lost')}</em>`, 3000); title(); }
      } }, t('setup.resume_battle'),
        h('small', {}, t('setup.resume_battle_line', { city: cityName(held.war.city), day: held.field.day, y: held.g.year, m: held.g.month + 1, ruler: name(held.g.factions[held.g.player].ruler) }))) : null,
      saved ? h('button', { class: 'btn', onclick: () => { audio.unlock(); begin(saved, true); } }, saved.auto ? t('setup.continue_last') : t('setup.continue'), h('small', {}, t('setup.continue_line', { what: saved.auto ? t('setup.left_off') : recordName(saved.slot), y: saved.year, m: saved.month + 1, ruler: name(saved.factions[saved.player].ruler) }))) : null,
      count > 1 ? h('button', { class: 'btn', onclick: async () => {
        audio.unlock(); const pick = await pickSlot('load', list, saved.slot); if (!pick) return;
        const current = recordAt(pick.n);
        if (!current || JSON.stringify(current) !== JSON.stringify(pick.record)) return toast(`<em>${t('records.changed')}</em>`, 3500);
        begin(pick.record, true);
      } }, t('setup.load')) : null,
      h('button', { class: 'btn', onclick: () => { audio.unlock(); setup(); } }, t('setup.new_game')),
      // 数据包 is still exploration (not in 0.3.7's notes): the button shows only with ?packs, or while a pack is on so it can be turned off.
      packMenu() ? h('button', { class: 'btn', onclick: () => { audio.unlock(); pickPack(); } }, t('system.packs'), h('small', {}, G.data().pack ? `${G.packName()} · ${G.data().pack.version}` : t('system.pack_base'))) : null,
      shellQuit() ? h('button', { class: 'btn', onclick: () => quitGame() }, t('records.quit')) : null],
    // The notice is in three pieces, each kept whole on a line (ui.css .tt-foot .free span).
    footnote: [h('p', { class: 'free' }, ['setup.free_1', 'setup.free_2', 'setup.free_3'].map((k) => h('span', {}, t(k)))),
      h('p', { class: 'maker' }, t('setup.maker'), rawText('tianlin'), ' ', h('small', {}, '@GitHub')),
      h('p', {}, t('setup.credits', { music: audio.sets.map((s) => s.label).join(t('setup.music_sep')) || t('setup.music_synth') }))] });
  titleSeen = true;
  if (updater) screen.el.append(updateBadge());
  root().append(screen.el);
  packNotice(screen.el);
}

async function setup() {
  clear(); document.body.dataset.screen = 'setup'; audio.playBgm('bgm-select');
  // The rule switches start as the player left them last time (src/prefs.js), each shown pressed or not; the 难度 and the 秘技 do not.
  const opts = (() => { try { const o = JSON.parse(readPref(PREF.setup)); return o && typeof o === 'object' ? o : {}; } catch { return {}; } })();
  let level = 1, ruler = null, cheat = false;
  let { ageless = false, noWarDeath = false, sangu = false, freeSave = false, warlike = false, noStudy = false } = Object.fromEntries(Object.entries(opts).map(([k, v]) => [k, v === true]));
  const keepOpts = () => writePref(PREF.setup, JSON.stringify({ ageless, noWarDeath, sangu, freeSave, warlike, noStudy }));
  const pressed = (b, on) => { b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); keepOpts(); };
  const levels = h('div', { class: 'levels' });
  const keep = (box, draw) => { const i = [...box.children].indexOf(document.activeElement); draw(); if (i >= 0) box.children[i]?.focus(); };
  // LEVEL 1 also offers the original's 秘技 (G.maxRulerCity); it only applies while LEVEL 1 is chosen.
  // The original rings 98×3 the frame the 秘技 goes in (bank9 $DB30; original-audio-trace/cheat.json), not a victory phrase.
  // 群雄 is the standard game, so its card has no line under the name; 初阵 and 霸王 say how they differ from it.
  const setCheat = (on) => { cheat = on; if (on) { level = 0; audio.sfx('sfx-chime'); } keep(levels, drawLevels); };
  const drawLevels = () => levels.replaceChildren(...['LEVEL 1', 'LEVEL 2', 'LEVEL 3'].map((lv, i) => h('div', { class: `panel level ${level === i ? 'on' : ''}`, 'aria-pressed': level === i ? 'true' : 'false', ...pressable(() => { level = i; keep(levels, drawLevels); }) },
    h('b', {}, lv), h('span', { class: 'lv-name' }, t(`setup.level_${i + 1}`)), i === 1 ? null : h('small', {}, t(i ? 'setup.level_3_note' : 'setup.level_1_note')),
    i === 0 ? h('button', { class: `cheat ${cheat && level === 0 ? 'on' : ''}`, 'aria-pressed': cheat && level === 0 ? 'true' : 'false', title: t('setup.cheat_tip'),
      onclick: (e) => { e.stopPropagation(); setCheat(!(cheat && level === 0)); }, onkeydown: (e) => e.stopPropagation() },
      h('i', {}), t('setup.cheat')) : null)));
  drawLevels();
  const agelessBtn = h('button', { class: 'cheat opt', 'aria-pressed': 'false',
    title: t('setup.ageless_tip'),
    onclick: () => { ageless = !ageless; pressed(agelessBtn, ageless); } },
    h('i', {}), t('setup.ageless'));
  const noDeathBtn = h('button', { class: 'cheat opt', 'aria-pressed': 'false',
    title: t('setup.no_war_death_tip'),
    onclick: () => { noWarDeath = !noWarDeath; pressed(noDeathBtn, noWarDeath); } },
    h('i', {}), t('setup.no_war_death'));
  const sanguBtn = h('button', { class: 'cheat opt', 'aria-pressed': 'false',
    title: t('setup.sangu_tip'),
    onclick: () => { sangu = !sangu; pressed(sanguBtn, sangu); } },
    h('i', {}), t('setup.sangu'));
  const warlikeBtn = h('button', { class: 'cheat opt', 'aria-pressed': 'false',
    title: t('setup.warlike_tip'),
    onclick: () => { warlike = !warlike; pressed(warlikeBtn, warlike); } },
    h('i', {}), t('setup.warlike'));
  const noStudyBtn = h('button', { class: 'cheat opt', 'aria-pressed': 'false',
    title: t('setup.no_study_tip'),
    onclick: () => { noStudy = !noStudy; pressed(noStudyBtn, noStudy); } },
    h('i', {}), t('setup.no_study'));
  const freeSaveBtn = h('button', { class: 'cheat opt', 'aria-pressed': 'false',
    title: t('setup.free_save_tip'),
    onclick: () => { freeSave = !freeSave; pressed(freeSaveBtn, freeSave); } },
    h('i', {}), t('setup.free_save'));
  for (const [b, on] of [[agelessBtn, ageless], [noDeathBtn, noWarDeath], [sanguBtn, sangu], [warlikeBtn, warlike], [noStudyBtn, noStudy], [freeSaveBtn, freeSave]]) { b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); }
  // Phone: a switch's full explanation is its tooltip on a desktop; here a tap on it shows the same text for a while.
  // It drops down from under the row of switches (over the heading and the top of the rulers), so the switches stay in sight.
  const optNote = PHONE ? h('div', { class: 'setup-note', 'aria-live': 'polite' }) : null;
  let optNoteT = 0;
  if (PHONE) for (const b of [agelessBtn, noDeathBtn, sanguBtn, warlikeBtn, noStudyBtn, freeSaveBtn]) b.addEventListener('click', () => {
    optNote.replaceChildren(h('p', { onclick: () => optNote.replaceChildren() }, h('b', {}, t(b.classList.contains('on') ? 'setup.opt_on' : 'setup.opt_off')), b.title));
    clearTimeout(optNoteT); optNoteT = setTimeout(() => optNote.replaceChildren(), 6000);
  });
  // The original input as a hidden shortcut: ↑↓←→ three times on this screen turns the 秘技 on.
  const code = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'], typed = [];
  const onCode = (e) => {
    if (!levels.isConnected) return removeEventListener('keydown', onCode);
    typed.push(e.key); if (typed.length > 12) typed.shift();
    if (typed.length === 12 && typed.every((k, i) => k === code[i % 4])) { typed.length = 0; if (!(cheat && level === 0)) { setCheat(true); toast(`<strong>${t('setup.cheat_done')}</strong>`); } }
  };
  addEventListener('keydown', onCode);
  const rulers = h('div', { class: 'rulers' });
  const start = h('button', { class: 'btn primary setup-start', disabled: true, style: { fontSize: '20px', padding: '10px 40px' }, onclick: () => { if (start.disabled) return; start.disabled = true; const ng = G.newGame(ruler, level); if (cheat && level === 0) G.maxRulerCity(ng); if (ageless) ng.ageless = true; if (noWarDeath) ng.noWarDeath = true; if (sangu) ng.sangu = true; if (freeSave) ng.freeSave = true; if (warlike) ng.warlike = true; if (noStudy) ng.noStudy = true; begin(ng, false); } }, t('setup.start'));
  // The original's order, then a pack's houses (7, the unowned, is never one).
  const houses = [4, 2, 3, 1, 6, 5, 0, ...D.factions.slice(8).map((f) => f.id)];
  if (houses.length > 7) rulers.style.setProperty('--n', houses.length <= 10 ? houses.length : Math.ceil(houses.length / 2));
  if (houses.length > 10) rulers.style.setProperty('--rows', 2); // ui.css: the rulers' height in the setup's column
  const drawRulers = () => rulers.replaceChildren(...houses.map((f) => {
    const fac = D.factions[f], cs = D.cities.filter((c) => c.faction === f), offs = cs.reduce((a, c) => a + c.officers.length, 0);
    const o = D.officers[fac.ruler];
    return h('div', { class: `panel ruler ${ruler === f ? 'on' : ''}`, style: { '--c': colorOf(f) }, 'aria-pressed': ruler === f ? 'true' : 'false', title: ruler === f ? t('setup.ruler_again') : t('setup.ruler_pick', { ruler: name(fac.ruler) }),
      ...pressable(() => { if (ruler === f) return start.click(); ruler = f; start.disabled = false; start.textContent = t('setup.ruler_go', { ruler: name(fac.ruler) }); keep(rulers, drawRulers); }) },
      figure(fac.ruler), h('i', { class: 'chip' }),
      h('div', { class: 'meta' }, h('b', {}, name(fac.ruler)),
        h('div', { class: 'rstat' }, h('span', {}, t('game.abbr_war'), h('em', {}, o.war)), h('span', {}, t('game.abbr_int'), h('em', {}, o.int)), h('span', {}, t('game.abbr_virtue'), h('em', {}, o.virtue))),
        h('small', {}, `${tn('setup.n_cities', cs.length)} · ${tn('setup.n_officers', offs)}`), h('small', { class: 'towns' }, cs.map((c) => cityName(c.id)).join(' · '))));
  }));
  drawRulers();
  root().append(sysButtons(), files.titleArt ? h('div', { class: 'title-art', style: { backgroundImage: `url(${files.titleArt})`, position: 'fixed', filter: 'blur(3px) brightness(.55)' } }) : null, h('div', { class: 'setup' }, h('h2', {}, t('setup.pick_level')), levels, h('div', { class: 'setup-opts' }, agelessBtn, noDeathBtn, sanguBtn, warlikeBtn, noStudyBtn, freeSaveBtn), optNote, h('h2', {}, t('setup.pick_ruler')), rulers,
    h('div', { class: 'setup-foot' }, h('button', { class: 'btn', 'data-role': 'back', onclick: title }, t('setup.back')), start)));
}

// ---------- Game ----------
// resume: a suspended war (src/core/suspend.js) to take up first; its game keeps its seed, as it never stopped.
async function begin(state, loaded, resume = null, { keepSuspend = false, notice = null, pendingRaw = null, expectedHeld = null, source = state.slot } = {}) {
  if (!resume && !keepSuspend && !(await leaveSuspend())) return title();
  G.dropAuto(); delete state.auto; // 自动续玩 is taken by whatever starts: it never becomes a second record
  quickCostExplained = false;
  try {
    g = loaded && !resume && !new URLSearchParams(location.search).has('fixedseed') ? G.reseed(state) : state;  // ?fixedseed: replay a record exactly
    desk?.setUnsaved(true); // closing the window now asks first
    await fade(true);
    document.body.dataset.screen = 'strategy';
    setMode(strategy); strategy.refresh(g); sel = null; playerPose = null;
    // 道路总览 and 势力范围 as left last time (src/prefs.js), from the campaign's first screen: the title's map shows neither.
    if (strategy.roadsOn !== readFlag(PREF.roads)) strategy.roads(readFlag(PREF.roads));
    strategy.territoryOf?.(null);
    if (strategy.territoryOn !== readFlag(PREF.territory)) strategy.territory(readFlag(PREF.territory));
    hud.log = [];  // the log belongs to this game: not to one finished or left before it (title → 继续记录 after an ending)
    resetFormations(); // the formations deployed last belong to this game too (src/tacticalhud.js)
    strategy.resetView(); strategy.focusCity(g.factions[g.player].city);
    hud(); audio.playBgm('bgm-strategy');
  } catch (error) {
    if (!pendingRaw) throw error;
    // An unexpected initialization failure must not strand the player in a reload loop or discard a battle.
    try { if (sessionStorage.getItem(LOAD_KEY) === pendingRaw) sessionStorage.removeItem(LOAD_KEY); } catch {}
    console.error('record failed to initialize', error);
    await title(); await fade(false);
    toast(`<em>${t(expectedHeld !== 'null' ? 'game.load_failed_kept' : 'game.load_failed')}</em>`, 6000);
    return;
  }
  // A confirmed load remains recoverable until its snapshot has initialized. Only then can the exact
  // suspended battle that was approved for removal be discarded, under the same lock as other tabs.
  if (pendingRaw) {
    const result = expectedHeld === 'null' ? (peekSuspend() ? 'changed' : 'none') : await withSuspendLock(() => {
      if (JSON.stringify(peekSuspend()) !== expectedHeld) return 'changed';
      dropSuspend(); return peekSuspend() ? 'failed' : 'dropped';
    });
    if (result === 'changed') notice = t('game.suspend_changed_kept');
    else if (result === 'failed') notice = t('game.suspend_drop_failed');
    try { if (sessionStorage.getItem(LOAD_KEY) === pendingRaw) sessionStorage.removeItem(LOAD_KEY); } catch {}
  }
  if (!resume) {
    const notices = [];
    if (loaded && G.restored(state)) notices.push(t('game.restored', { slot: recordName(source) }));
    if (notice) notices.push(notice);
    if (notices.length) toast(`<em>${notices.join(t('game.notice_sep'))}</em>`, 6000);
    await fade(false); // a resumed war fades in on its own field (fieldWar)
  }
  if (!loaded) await message(t('game.intro_title'), t('game.intro', { y: g.year, ruler: name(g.factions[g.player].ruler), city: cityName(g.factions[g.player].city), cost: t(g.freeSave ? 'game.intro_free' : 'game.intro_cost') }), g.factions[g.player].ruler);
  if (loaded) g.endTurn = false;
  try { if (resume) await resumeWar(resume); await G.run(g, io); } catch (e) { console.error(e); await message(t('game.error'), String(e.stack || e)); }
  await ending();
}

// Phone: the log box is put away (src/phone.css); each line shows as a toast instead, and the whole log is under ☰ 系统.
const log = (html) => { const box = $('.logbox'); if (box) box.prepend(h('p', { html })); if (PHONE && !/^<small|^\s*$/.test(html)) toast(html, 2400); };
const bookPips = () => h('span', { class: 'books' }, Array.from({ length: G.books(g, g.player) }, (_, i) => h('i', { class: i < G.books(g, g.player) - g.books ? 'used' : '' })));

function hud() {
  if (!g || document.body.dataset.screen !== 'strategy') return;
  // Once the player's faction has fallen (its ruler cleared) there is no realm to show; ending() takes over.
  if (g.factions[g.player].ruler == null) { clear(); root().append(sysButtons()); return; }
  const pf = g.player, mine = G.citiesOf(g, pf);
  const sum = (k) => mine.reduce((a, c) => a + c[k], 0);
  const troops = mine.reduce((a, c) => a + G.troopsOf(g, c), 0);
  const turnF = g.current;
  clear();
  root().append(
    sysButtons(),
    h('div', { class: 'panel topbar' },
      h('span', { class: 'date' }, t('game.date_bar', { y: g.year, m: g.month + 1 }), h('span', { class: `season s${Math.floor(g.month / 3)}`, title: t('game.season_tip', { month: MONTH_NAMES[g.month], weather: WEATHER_OF(g.month) }) }, SEASON_OF(g.month), h('small', {}, WEATHER_OF(g.month)))),
      // the words sit in their own spans: a phone puts them away (src/phone.css), which it cannot do to bare text (D88)
      h('span', { class: 'who turn' }, h('i', { class: 'dot', style: { background: colorOf(turnF ?? pf) } }), h('span', {}, turnF === pf ? t('game.turn_mine', { ruler: name(g.factions[pf].ruler) }) : turnF == null ? t('game.turn_wait') : t('game.turn_other', { house: factionName(turnF) }))),
      turnF === pf ? h('span', { class: 'who' }, h('span', {}, t('game.orders')), bookPips(), h('b', {}, g.books)) : null,
      // two groups, one line on a wide screen (.resg is display: contents); a narrow phone puts 金 米 under 城 将 兵 (D88)
      // data-k: which number it is (showDeltas badges it), not text
      h('span', { class: 'res' }, h('span', { class: 'resg' }, h('span', {}, `${t('game.res_cities')} `, h('b', {}, mine.length)), h('span', {}, `${t('game.res_officers')} `, h('b', {}, mine.reduce((a, c) => a + c.officers.length, 0))),
        h('span', { 'data-k': 'troops' }, `${t('game.res_troops')} `, h('b', {}, troops))), h('span', { class: 'resg' }, h('span', { 'data-k': 'gold' }, `${t('game.res_gold')} `, h('b', {}, sum('gold'))), h('span', { 'data-k': 'rice' }, `${t('game.res_rice')} `, h('b', {}, sum('rice'))))),
      h('span', { class: 'tbtns' }, h('button', { class: `btn roadsbtn ${strategy.roadsOn ? 'on' : ''}`, 'aria-pressed': String(strategy.roadsOn), title: t('game.roads_tip'), 'data-pad': 'view', onclick: toggleRoads }, t('game.roads'), h('kbd', { class: 'pad-only' })),
      h('button', { class: `btn terrbtn ${strategy.territoryOn && strategy.territoryOnly == null ? 'on' : ''}`, 'aria-pressed': String(strategy.territoryOn && strategy.territoryOnly == null), title: t('game.territory_tip'), onclick: toggleTerritory }, t('game.territory')),
      h('button', { class: 'btn wikibtn', title: t('game.roster_tip'), 'data-pad': 'x', onclick: () => roster() }, t('game.roster'), h('kbd', { class: 'pad-only' }))),
      turnF === pf ? h('span', { class: 'record-hints', 'aria-label': t('game.pad_record_hints') }) : null),
    // The faction standings over the log (阿拉神丁@qq, 2026-11-19): they stay put however long the log grows. A ruler there is a
    // button: his 势力范围 alone on the map (territoryOf); the log folds to its newest line, as last left (PREF.logFold).
    h('div', { class: 'rightcol' },
      h('div', { class: 'panel legend' }, ...g.factions.filter((f) => f.ruler != null).sort((a, b) => G.citiesOf(g, b.id).length - G.citiesOf(g, a.id).length).map((f) =>
        h('button', { type: 'button', 'data-f': f.id, class: `lg ${f.id === g.player ? 'me' : ''} ${f.id === g.current ? 'now' : ''} ${strategy.territoryOnly === f.id ? 'only' : ''}`, 'aria-pressed': String(strategy.territoryOnly === f.id),
          title: tn('game.legend_tip', G.citiesOf(g, f.id).length, { house: factionName(f.id), moving: f.id === g.current ? t('game.legend_moving') : '' }), onclick: () => territoryOf(f.id) }, avatar(f.ruler), h('i', { style: { background: colorOf(f.id) } }),
          h('span', {}, factionName(f.id)), h('b', {}, G.citiesOf(g, f.id).length), g.factions[g.player].alliance[f.id] ? h('em', {}, t('game.ally')) : null))),
      h('div', { class: `logwrap ${logFolded ? 'folded' : ''}` },
        h('button', { type: 'button', class: 'logfold', 'aria-expanded': String(!logFolded), title: t(logFolded ? 'game.log_unfold_tip' : 'game.log_fold_tip'), onclick: toggleLogFold }, t(logFolded ? 'game.log_unfold' : 'game.log_fold')),
        h('div', { class: 'panel logbox' }, ...(hud.log || []).slice(-40).reverse().map((x) => h('p', { html: x }))))),
  );
  syncPadHints();
  if (sel != null) cityPanel(sel);
  if (turnF === pf && !g.over) root().append(h('div', { class: 'endturn' }, h('button', { class: 'btn', 'data-pad': 'y-hold', onclick: endTurn }, t('game.end_month'), h('kbd', { class: 'pad-only' }))));
  placeStrategyHud();
}
// The strategy HUD's panels make way for each other at any window size (feedback D47, 2026-11-12: at the 1024×600 the
// desktop window allows, the dock covered the end of the city panel's officer rows). The city panel and the columns on
// the right start under the top bar however many rows it wraps to; the dock stays centred where it can, else slides
// right into the room between the city panel and 结束本月行动; only when even that is too narrow does the city panel
// stop short of the dock, its roster scrolling. Widths are measured, as the dock's changes with the page and the pad.
const visibleRect = (el) => (el && el.getClientRects().length ? el.getBoundingClientRect() : null);
const hudWatch = typeof ResizeObserver === 'function' ? new ResizeObserver(() => placeStrategyHud()) : null;
let hudWatched = [];
function placeStrategyHud() {
  if (document.body.dataset.screen !== 'strategy') return;
  const GAP = 10, EDGE = 12, W = innerWidth;
  const bar = $('.topbar'), panel = $('.citypanel'), dock = $('.dock'), end = $('.endturn');
  // The list is out of flow: a font load can change its width without resizing the dock.
  const els = [bar, panel, dock, end, !PHONE && dock?.querySelector('.acts')].filter(Boolean);
  if (hudWatch && (els.length !== hudWatched.length || els.some((e, i) => e !== hudWatched[i]))) { hudWatch.disconnect(); for (const e of els) hudWatch.observe(e); hudWatched = els; }
  if (bar && !PHONE) fitTopbar(bar, GAP, EDGE);
  const top = visibleRect(bar);
  if (top) document.body.style.setProperty('--hud-top', `${Math.round(top.bottom + 12)}px`); else document.body.style.removeProperty('--hud-top');
  if (panel) panel.style.maxHeight = '';
  if (PHONE) { if (dock) dock.style.left = ''; return; } // src/phone.css places the dock and its list
  const d = visibleRect(dock);
  if (!d) return;
  const p0 = visibleRect(panel), p = p0 && p0.bottom > d.top - GAP ? p0 : null, e = visibleRect(end), half = d.width / 2;
  const lo = (p ? p.right + GAP : EDGE) + half, hi = (e && e.bottom > d.top ? e.left - GAP : W - EDGE) - half;
  const fits = lo <= hi, x = fits ? Math.min(Math.max(W / 2, lo), hi) : Math.min(Math.max(W / 2, EDGE + half), Math.max(EDGE + half, hi));
  dock.style.left = `${Math.round(x)}px`;
  if (!fits && p) panel.style.maxHeight = `${Math.max(160, Math.floor(d.top - GAP - p.top))}px`;
  placeFly();
}
// The open command list (commandDock) stands over its group's button where it can: within the screen, right of the city
// panel and left of the log and the standings where they reach down to it (rather over those two than over the officers'
// numbers, where both cannot be kept clear). Its notch stays on the button. The still of a command goes on the side with
// room for it, the left first, and is left out where neither has.
function placeFly() {
  const dock = $('.dock'), fly = dock && $('.acts', dock), on = dock && $('.tabs .btn.on', dock);
  if (PHONE || !fly || fly.hidden || !on || !dock.getClientRects().length) return;
  const GAP = 10, EDGE = 12, STILL = 346, d = dock.getBoundingClientRect(), o = on.getBoundingClientRect(), w = fly.offsetWidth;
  const cx = o.left + o.width / 2, y1 = d.top - 12, y0 = y1 - fly.offsetHeight, reaches = (r) => r && r.bottom > y0 && r.top < y1;
  let lo = EDGE, hi = innerWidth - EDGE;
  const p = visibleRect($('.citypanel')); if (reaches(p)) lo = Math.max(lo, p.right + GAP);
  for (const el of $$('.rightcol > *')) { const r = visibleRect(el); if (reaches(r)) hi = Math.min(hi, r.left - GAP); }
  const left = Math.round(hi - lo < w ? lo : Math.min(Math.max(cx - w / 2, lo), hi - w));
  fly.style.setProperty('--fly-x', `${left - Math.round(d.left) - dock.clientLeft}px`);
  fly.style.setProperty('--fly-caret', `${Math.round(Math.min(Math.max(cx - left, 16), w - 16))}px`);
  const pv = $('.cmd-preview', fly), onLeft = left - lo >= STILL, onRight = hi - (left + w) >= STILL;
  pv?.classList.toggle('flip', !onLeft && onRight); pv?.classList.toggle('none', !onLeft && !onRight);
}
addEventListener('resize', () => placeStrategyHud());
// The top bar stays one line in the middle unless that would run under the 系统 button or off the left edge: the bar is as wide
// as its text, and English is much wider than Chinese (at 1280 its line ran under ☰ System and covered Roster). It then starts at
// the left and keeps short of the button, wrapping when it must (ui.css .topbar.wrap); the panels under it follow (--hud-top).
// Measured each time on its one-line layout, so it goes back to the middle as soon as there is room. The bound is the ☰ 系统
// button itself, not its .sysbtns wrapper: the open menu sits in that wrapper and widens it leftward and down, and a placement while
// it is open (a resize, the bar's own text changing) would have fitted the bar to the menu and left it so once the menu closed.
function fitTopbar(bar, GAP, EDGE) {
  bar.classList.remove('wrap');
  const sys = visibleRect($('.sysmenu-btn')), r = visibleRect(bar);
  if (!sys || !r || (r.left >= EDGE && (r.right <= sys.left - GAP || r.top >= sys.bottom))) return;
  bar.style.setProperty('--bar-room', `${Math.max(0, Math.floor(sys.left - GAP - EDGE))}px`);
  bar.classList.add('wrap');
}
hud.log = [];
function addLog(x) { hud.log.push(x); if (hud.log.length > 80) hud.log.shift(); log(x); }

// 欣赏模式 (feedback F07, 2026-11-02: to listen to the music over the map): the HUD, the city tags and the hover tip go,
// the map still turns, zooms and pans. Only on the player's own turn on the 战略地图 with nothing open, where nothing
// moves on by itself; it gives way at once if a dialog, another screen or someone else's turn comes up all the same, so
// the 命令书 and the date are never out of sight while anything can happen. Clicks on the map pick nothing meanwhile.
let scenic = null;
const canScenic = () => !!g && mode === strategy && document.body.dataset.screen === 'strategy' && g.current === g.player && !!endPlayer && !commandOpen();
function setScenic(on) {
  if (on === !!scenic || (on && !canScenic())) return;
  document.body.classList.toggle('scenic', on);
  strategy.scenic?.(on);
  if (on) {
    $('#tip').hidden = true; strategy.highlight(null); strategy.select(null);
    scenic = h('button', { class: 'btn scenic-exit', title: t('game.scenic_exit_tip'), onclick: () => setScenic(false) }, t('game.scenic_exit'), h('kbd', { 'data-glyph': 'l3' }, 'V'));
    document.body.append(scenic); setTimeout(() => scenic?.classList.add('dim'), 3000);
  } else {
    scenic.remove(); scenic = null;
    if (sel != null) strategy.select(sel);
  }
}
const scenicStillFits = () => document.body.dataset.screen === 'strategy' && mode === strategy && g?.current === g?.player && !blocking();

// 道路 overview (T15): every road lit and every city tag solid, until turned off again.
function toggleRoads() {
  strategy.roads(!strategy.roadsOn); writeFlag(PREF.roads, strategy.roadsOn);
  const b = $('.roadsbtn'); b?.classList.toggle('on', strategy.roadsOn); b?.setAttribute('aria-pressed', String(strategy.roadsOn));
}
// 势力 shows every house's land, or none; while one ruler's alone is up (territoryOf), it brings back all of them first.
function toggleTerritory() {
  if (strategy.territoryOnly != null) { strategy.territoryOf(null); strategy.territory(true); }
  else strategy.territory(!strategy.territoryOn);
  writeFlag(PREF.territory, strategy.territoryOn); markTerritory();
}
function markTerritory() {
  const on = strategy.territoryOn && strategy.territoryOnly == null, b = $('.terrbtn');
  b?.classList.toggle('on', on); b?.setAttribute('aria-pressed', String(on));
  for (const el of $$('.legend .lg')) { const only = Number(el.dataset.f) === strategy.territoryOnly; el.classList.toggle('only', only); el.setAttribute('aria-pressed', String(only)); }
}
// One ruler's 势力范围 alone (阿拉神丁@qq, 2026-11-19), the 势力 button's view in part: his name in the standings again, or
// 势力, puts it away. It is a look, not a switch to remember: the 势力 setting (PREF.territory) is left as it was.
function territoryOf(f) {
  if (strategy.territoryOnly === f) { strategy.territoryOf(null); strategy.territory(readFlag(PREF.territory)); }
  else { strategy.territoryOf(f); strategy.territory(true); strategy.frame(G.citiesOf(g, f).map((c) => c.id)); } // his land, framed
  markTerritory();
}
// The log folded to its newest line, or whole (阿拉神丁@qq, 2026-11-19: through a run of commands it filled the screen).
let logFolded = readFlag(PREF.logFold);
function toggleLogFold() {
  logFolded = !logFolded; writeFlag(PREF.logFold, logFolded);
  const w = $('.logwrap'), b = w && $('.logfold', w); if (!w) return;
  w.classList.toggle('folded', logFolded);
  b.textContent = t(logFolded ? 'game.log_unfold' : 'game.log_fold'); b.setAttribute('aria-expanded', String(!logFolded)); b.title = t(logFolded ? 'game.log_unfold_tip' : 'game.log_fold_tip');
}

// D53 (猫污染@devblog): a city the mouse picks is kept where it can be seen: if it or its tag would sit under the HUD (its own panel
// included, measured once it is up) or near the window's edge, the map slides the least that brings it clear, at the turn, tilt and
// distance the player left it at; one already clear stays put, so picking cities side by side never sets the map swimming.
// A single change of where the view is going: a drag meanwhile simply carries on from it, nothing holds the city or springs back.
function keepClear(cid) {
  requestAnimationFrame(() => {
    if (mode !== strategy || sel !== cid || drag || mapPick || !strategy.screenAtRest) return;
    const p = strategy.screenAtRest(cid); if (p.off) return;
    const now = strategy.screenOfCity(cid), t = strategy.tagOf?.(cid)?.getBoundingClientRect();
    const box = { x0: p.x - 60, x1: p.x + 60, y0: p.y - 25, y1: p.y + 40 }; // its ring and model round the spot
    if (t?.width && !now.off) { const ox = p.x - now.x, oy = p.y - now.y; box.x0 = Math.min(box.x0, t.left + ox); box.x1 = Math.max(box.x1, t.right + ox); box.y0 = Math.min(box.y0, t.top + oy); box.y1 = Math.max(box.y1, t.bottom + oy); }
    const shift = clearShift(box, $$('#ui .panel, #ui .endturn, .sysmenu-btn').map((el) => el.getBoundingClientRect()).filter((r) => r.width && r.height), innerWidth, innerHeight);
    if (shift && (shift[0] || shift[1])) strategy.nudge(cid, ...shift);
  });
}
// The least shift [sx, sy] that takes box clear of every rect and inside the window (a margin round each), or null if none does:
// out past one side of what it overlaps, then, from there, past whatever that put it over.
function clearShift(box, rects, w, h, pad = 12, edge = 32) {
  const hits = (s) => rects.filter((r) => box.x1 + s[0] > r.left - pad && box.x0 + s[0] < r.right + pad && box.y1 + s[1] > r.top - pad && box.y0 + s[1] < r.bottom + pad);
  const inside = (s) => [Math.max(0, edge - box.x0 - s[0]) || Math.min(0, w - edge - box.x1 - s[0]), Math.max(0, edge - box.y0 - s[1]) || Math.min(0, h - edge - box.y1 - s[1])];
  const fits = (s) => box.x0 + s[0] >= edge - 0.5 && box.x1 + s[0] <= w - edge + 0.5 && box.y0 + s[1] >= edge - 0.5 && box.y1 + s[1] <= h - edge + 0.5;
  const all = [];
  let front = [[0, 0]];
  for (let round = 0; round < 3; round++) {
    const next = [];
    for (const s of front) {
      const e = inside(s); next.push([s[0] + e[0], s[1] + e[1]]);
      for (const r of hits(s)) next.push([r.left - pad - box.x1, s[1]], [r.right + pad - box.x0, s[1]], [s[0], r.top - pad - box.y1], [s[0], r.bottom + pad - box.y0]);
    }
    all.push(...front); front = next;
  }
  all.push(...front);
  return all.filter((s) => fits(s) && !hits(s).length).sort((a, b) => Math.hypot(...a) - Math.hypot(...b))[0] ?? null;
}

function onCity(cid) {
  if (scenic) return;
  if (mapPick) { if (cid != null && mapPick.cids.has(cid)) mapPick.done(cid); return; }
  if (!g || document.body.dataset.screen !== 'strategy' || blocking() || busy) return;
  // Phone: every slide of the map starts as a possible tap, and a tap on open country put the city, its panel and its commands away.
  // There it only closes the open command list; another city is still chosen by tapping it.
  if (PHONE && cid == null && sel != null) { commandDock.close?.(); return; }
  sel = cid; strategy.select(cid); hud();
}

// 搜索 never reveals who is left to find; the city remembers only what the player's own searches turned up,
// so an empty city is not searched again by mistake and a fruitful one is not forgotten. g.searched[cid] = { at, what }, kept in
// the record: what is what was found as data (core/batch.js searchNoteText), told in the page's language when shown.
function noteSearch(cid, what) { (g.searched ||= {})[cid] = { at: g.year * 12 + g.month, what }; }
function searchNote(cid) {
  const s = g.searched?.[cid]; if (!s) return null;
  return h('p', { class: 'hint searchnote' }, t('game.search_note', { y: Math.floor(s.at / 12), m: (s.at % 12) + 1, what: B.searchNoteText(s.what) }));
}

// 登场情报 (N22): how much the 人物志 and the city panel tell about where officers come from. 'seen' (default)
// covers officers already in play; 'all' opens every 搜索 queue and arrival; 'off' keeps the original's silence.
// Each mode's name is looked up when shown (the 系统 menu reads TALENT_MODES[mode]).
const TALENT_MODES = { get off() { return t('game.talent_off'); }, get seen() { return t('game.talent_seen'); }, get all() { return t('game.talent_all'); } };
let talentMode = (() => { try { return localStorage.getItem('hd2d-talent'); } catch { return null; } })();
if (!Object.hasOwn(TALENT_MODES, talentMode)) talentMode = 'seen';
function setTalentMode(m) {
  talentMode = m; try { localStorage.setItem('hd2d-talent', m); } catch {}
  refreshTalentNote();
}
function refreshTalentNote() {
  const panel = $('.citypanel'); // refresh in place, so the open 系统 menu stays open
  if (!panel || sel == null || !$('.stats', panel)) return;
  $('.talentnote', panel)?.remove();
  const note = talentNote(sel);
  if (note) ($('.searchnote', panel) || $('.facs', panel)).after(note);
}
const debutShown = (id) => talentMode === 'all' || (talentMode === 'seen' && g.officers[id].status !== G.UNAPPEARED);

// Where an officer came from, and (still to come) what he is waiting for.
function debutText(id) {
  const d = G.debutInfo(id);
  if (d.kind === 'initial') return t('game.debut_start', { city: cityName(d.city) });
  if (d.kind === 'phantom') return t('game.debut_phantom');
  if (d.kind === 'search') return talentMode === 'all' ? t('game.debut_search_nth', { city: cityName(d.city), n: d.order }) : t('game.debut_search', { city: cityName(d.city) });
  return t('game.debut_auto', { house: factionName(d.faction) });
}
function waitText(id) {
  const d = G.debutInfo(id);
  if (d.kind === 'auto' && g.factions[d.faction].ruler == null) return [t('game.wait_fallen'), 'bad'];
  const list = d.kind === 'search' ? G.searchQueue(d.city) : G.joinQueue(d.faction), head = G.queueHead(g, list);
  if (head?.id !== id) return [t('game.wait_ahead', { n: list.slice(0, d.order - 1).filter((i) => g.officers[i].status === G.UNAPPEARED).length }), ''];
  if (!head.ready) return [t('game.wait_from', { y: d.year }), ''];
  if (d.kind === 'search') return g.cities[d.city].officers.length >= 10 ? [t('game.wait_city_full'), 'bad'] : [t('game.wait_findable'), 'go'];
  const c = g.cities[g.factions[d.faction].city];
  return c.faction === d.faction && c.officers.length < 10 ? [t('game.wait_soon'), 'go'] : [t('game.wait_capital_full'), 'bad'];
}

// 武将不战死: the line telling that a house's 心向 has lapsed (its ruler taken, or the house fallen; G.preferLost), naming
// those it still concerned (not yet found, or 在野). Empty when nothing changed for anyone.
function preferLapse(f) {
  if (!G.preferLost(g, f)) return '';
  const ids = (D.rules.search_preference[String(f)] || []).filter((id) => [G.UNAPPEARED, G.RONIN].includes(g.officers[id].status));
  if (!ids.length) return '';
  return t('game.prefer_lapse', { house: factionName(f), names: ids.slice(0, 3).map(name).join(t('game.list_sep')), more: ids.length > 3 ? t('game.prefer_lapse_more', { n: ids.length }) : '' });
}
// One line under the city's numbers: what 搜索 can still turn up here (opens the 人物志 on this city).
function talentNote(cid) {
  if (talentMode === 'off') return null;
  const tal = G.cityTalent(g, cid), c = g.cities[cid], parts = [];
  if (talentMode === 'all') {
    if (tal.head) {
      const pf = G.preferOf(g, tal.head.id), lean = pf != null && pf !== c.faction ? t('game.talent_lean', { house: factionName(pf) }) : '';
      parts.push(tal.head.ready ? t('game.talent_ready', { name: name(tal.head.id), lean }) : t('game.talent_later', { name: name(tal.head.id), y: D.officers[tal.head.id].year, lean }));
      if (tal.left > 1) parts.push(t('game.talent_left', { n: tal.left - 1 }));
    } else parts.push(t('game.talent_none'));
  } else parts.push(!tal.head ? t('game.talent_none') : tal.head.ready ? t('game.talent_hint') : t('game.talent_not_now'));
  if (tal.head?.ready && tal.full) parts.push(`<span class="bad">${t('game.talent_full')}</span>`);
  else if (tal.head?.ready && g.sangu) parts.push(t('game.talent_visits', { n: g.visits?.[tal.head.id] || 0, max: G.SANGU_VISITS }));
  if (tal.ronin.length) parts.push(t('game.talent_ronin', { names: tal.ronin.slice(0, 3).map(name).join(t('game.list_sep')), more: tal.ronin.length > 3 ? t('game.talent_ronin_more', { n: tal.ronin.length }) : '' }));
  return h('p', { class: 'hint talentnote', title: t('game.talent_tip'), ...pressable(() => roster({ city: cid })) },
    h('span', { class: 'k' }, t('game.talent_label')), h('span', { class: 'parts' }, ...parts.map((x) => h('span', { html: x }))), h('span', { class: 'go' }, t('game.talent_go')));
}

// 人物志: every officer in one table — search by name, filter by state, faction and city, sort by column.
// opts.city: start filtered to one city (its officers now, and in 'seen'/'all' those who came or will come from it).
// STATES: each filter's state and the key of its name.
const STATES = [['all', 'game.state_all'], [G.SERVING, 'game.state_serving'], [G.RONIN, 'game.state_ronin'], [G.UNAPPEARED, 'game.state_unseen'], [G.DEAD, 'game.state_dead']];
async function roster({ city = null } = {}) {
  const f = { q: '', st: 'all', fac: 'all', city: city ?? 'all' };
  let sortBy = null;
  const statusOf = (id) => g.officers[id].status;
  const placeOf = (id) => { const o = g.officers[id]; return o.status === G.SERVING ? G.officerCity(g, id)?.id ?? null : o.status === G.RONIN ? o.loc : null; };
  const debutCity = (id) => G.debutInfo(id).city ?? null;
  const rank = (id) => { const st = statusOf(id), fc = G.factionOf(g, id); return st === G.SERVING ? (fc === g.player ? 0 : 1 + fc) - (G.isRuler(g, id) ? 0.5 : 0) : st === G.RONIN ? 10 : st === G.UNAPPEARED ? 20 : 30; };
  const COLS = [
    [t('game.abbr_war'), (id) => g.officers[id].war], [t('game.abbr_int'), (id) => g.officers[id].int], [t('game.abbr_virtue'), (id) => g.officers[id].virtue],
    // 体 is the 体力上限, not this month's 体力 (真真@devblog, 2026-11-25): the list compares officers, the card shows the rest.
    [t('game.abbr_hp'), (id) => G.maxHp(g.officers[id], id)],
    [t('game.col_debut'), (id) => -D.officers[id].year, (id) => (debutShown(id) ? t('game.year', { y: D.officers[id].year }) : '—'), () => talentMode !== 'off'],
  ];
  const visible = (id) => statusOf(id) !== G.UNAPPEARED || talentMode === 'all';
  const all = g.officers.map((o) => o.id).filter(visible); // the record's cast, 阿会喃 copies included
  const counts = Object.fromEntries(STATES.map(([k]) => [k, k === 'all' ? all.length : all.filter((id) => statusOf(id) === k).length]));
  const hidden = g.officers.length - all.length;
  const table = h('table', { class: 'otable wikitable' }), total = h('span', { class: 'hint count' });
  const chips = h('div', { class: 'tabs wikistates' }), fsel = h('select', { 'aria-label': t('game.filter_house'), 'data-pad-updown': '', onchange: (e) => { f.fac = e.target.value; draw(); } },
    h('option', { value: 'all' }, t('game.all_houses')), ...g.factions.map((x) => h('option', { value: x.id }, x.ruler == null ? t('game.house_fallen', { house: factionName(x.id) }) : factionName(x.id))));
  const csel = h('select', { 'aria-label': t('game.filter_city'), 'data-pad-updown': '', onchange: (e) => { f.city = e.target.value === 'all' ? 'all' : Number(e.target.value); draw(); } },
    h('option', { value: 'all' }, t('game.all_cities')), ...D.cities.map((c) => h('option', { value: c.id, selected: c.id === city ? true : null }, cityName(c.id))));
  const q = h('input', { type: 'search', placeholder: t('game.find_placeholder'), 'aria-label': t('game.find_label'), oninput: (e) => { f.typed = e.target.value.trim(); f.q = toHans(f.typed); draw(); } });
  const draw = () => {
    chips.replaceChildren(...STATES.filter(([k]) => counts[k] || k === f.st).map(([k, key]) => h('button', { class: `btn ${f.st === k ? 'on' : ''}`, onclick: () => { f.st = k; draw(); } }, t(key), h('small', {}, counts[k]))));
    let ids = all.filter((id) => (f.st === 'all' || statusOf(id) === f.st)
      && (f.fac === 'all' || (statusOf(id) === G.SERVING && G.factionOf(g, id) === Number(f.fac)) || (statusOf(id) === G.UNAPPEARED && G.debutInfo(id).faction === Number(f.fac)))
      && (f.city === 'all' || placeOf(id) === f.city || (debutShown(id) && debutCity(id) === f.city))
      && (!f.q || G.nameMatches(id, f.q) || G.nameMatches(id, f.typed)));
    ids = sortBy == null ? ids.sort((a, b) => rank(a) - rank(b) || D.officers[a].year - D.officers[b].year || a - b)
      : ids.sort((a, b) => COLS[sortBy][1](b) - COLS[sortBy][1](a) || a - b);
    const cols = COLS.filter((c) => !c[3] || c[3]());
    table.replaceChildren(
      h('thead', {}, h('tr', {}, h('th', { class: 'nm' }, t('game.col_officer')), ...cols.map((c) => { const i = COLS.indexOf(c); return h('th', { class: sortBy === i ? 'on' : '', title: t('game.sort_by', { col: c[0] }), ...pressable(() => { sortBy = sortBy === i ? null : i; draw(); }) }, c[0]); }),
        h('th', { class: 'tx' }, t('game.col_house')), h('th', { class: 'tx' }, t('game.col_place')), talentMode !== 'off' ? h('th', { class: 'tx' }, t('game.col_origin')) : null)),
      h('tbody', {}, ...ids.map((id) => {
        const st = statusOf(id), fc = G.factionOf(g, id), at = placeOf(id), d = G.debutInfo(id);
        const wait = st === G.UNAPPEARED ? waitText(id) : null;
        return h('tr', { class: st === G.DEAD ? 'dead' : st === G.UNAPPEARED ? 'yet' : '', 'data-id': id, ...pressable(() => officerCard(id)) },
          h('td', { class: 'nm' }, avatar(id), name(id), G.isRuler(g, id) ? h('em', {}, t('game.ruler')) : null),
          ...cols.map((c) => h('td', {}, c[2] ? c[2](id) : c[1](id))),
          h('td', { class: 'tx' }, st === G.SERVING ? h('span', { class: 'fac' }, h('i', { class: 'dot', style: { background: colorOf(fc) } }), factionName(fc))
            : h('span', { class: 'dim' }, { [G.RONIN]: t('game.state_ronin'), [G.UNAPPEARED]: t('game.state_unseen'), [G.DEAD]: t('game.state_dead') }[st])),
          h('td', { class: 'tx' }, at != null ? cityName(at) : '—'),
          talentMode !== 'off' ? h('td', { class: 'tx src' }, debutShown(id) ? debutText(id) : '—',
            wait ? h('em', { class: wait[1] }, wait[0]) : null,
            debutShown(id) && G.preferOf(g, id) != null ? h('small', {}, t('game.favors', { house: factionName(G.preferOf(g, id)) })) : null) : null);
      })));
    if (!ids.length) table.append(h('tbody', {}, h('tr', { class: 'none' }, h('td', { colspan: 9 }, t('game.roster_none')))));
    total.innerHTML = tn('game.roster_total', ids.length) + (hidden ? t('game.roster_hidden', { n: hidden }) + (talentMode === 'all' ? '' : t('game.roster_hidden_how', { all: TALENT_MODES.all })) : '');
  };
  draw();
  await modal(t('game.roster'), (close) => h('div', { class: 'wiki' },
    h('div', { class: 'wikibar' }, chips, h('span', { style: { flex: 1 } }), q, fsel, csel),
    h('div', { class: 'otable-wrap' }, table),
    h('div', { class: 'foot' }, total, h('span', { style: { flex: 1 } }), h('button', { class: 'btn', onclick: () => close() }, t('game.close')))), { wide: true });
}

// 武将 and 正规军 (the soldiers his officers lead, 预备兵 apart) close the list (阿拉神丁@qq, 2026-11-19): a city's strength at a
// glance, one's own and a scouted rival's alike (off the phone the panel is 侦察's report; the phone's 侦察 window shows the same list).
function cityStats(c) {
  // data-k: which number it is (showDeltas counts it up), not text; the label is game.stat_<k>, in the page's language.
  return h('div', { class: 'stats' },
    ...[['gold', c.gold], ['rice', c.rice], ['treasure', c.treasure], ['pop', c.pop * 100], ['land', c.land], ['industry', c.industry], ['gov', c.gov], ['disaster', c.disaster], ['reserve', c.reserve],
      ['officers', c.officers.length], ['troops', G.troopsOf(g, c)]]
      .map(([k, v]) => h('div', { 'data-k': k }, h('span', {}, t(`game.stat_${k}`)), h('b', {}, v))));
}

// What the player knows of a city: all of his own and of an empty one; of a rival's, what 侦察 found this month or the three before.
const cityKnown = (cid) => { const c = g.cities[cid]; return c.faction === g.player || c.faction === NONE || (g.scouted?.[cid] ?? -1) >= g.year * 12 + g.month - 3; };
function cityPanel(cid) {
  if (cid !== tabCity) { tab = 'city'; tabOpen = false; cmdFocus = null; tabCity = cid; } // the command menu's group, and its list closed (below)
  const c = g.cities[cid], dc = D.cities[cid], own = c.faction === g.player, f = D.cities[cid].facilities;
  const showDetail = cityKnown(cid);
  const ruler = c.faction !== NONE ? g.factions[c.faction].ruler : null;
  const details = [
    // A rival's numbers wait for 侦察, on the phone too: the map no longer gives his officer count (citytags.js tagHtml).
    showDetail ? cityStats(c) : h('p', { class: 'hint', style: { padding: '8px 14px' } }, t('game.need_scout')),
    // 市集 is the original's 商店 (rice and treasure are traded there); its prices are in the 买米 / 卖米 window, and on the tag's
    // tooltip for comparing towns without opening it (阿拉神丁@qq, 2026-11-19: the panel's own 米价 line said it twice).
    h('div', { class: 'facs' }, ...['weapons', 'school', 'market', 'hospital'].filter((k) => f[k]).map((k) =>
      h('i', k === 'market' && (dc.rice_rate[0] || dc.rice_rate[1]) ? { title: t('game.rice_price', { buy: dc.rice_rate[1], sell: dc.rice_rate[0] }) } : {}, t(`game.fac_${k}`)))),
    own ? searchNote(cid) : null,
    showDetail ? talentNote(cid) : null,
  ];
  const panel = h('div', { class: 'panel citypanel' },
    h('header', {}, h('h2', {}, cityName(cid)), G.cityOrigName(cid) ? h('span', { class: 'hint origname', title: t('game.orig_name_tip') }, t('game.orig_name', { name: G.cityOrigName(cid) })) : null, h('span', { class: 'owner', style: { background: colorOf(c.faction) } }, factionName(c.faction)),
      ruler != null && c.officers.includes(ruler) ? h('span', { class: 'hint' }, t('game.ruler_here')) : null,
      document.body.classList.contains('scouting') ? h('span', { class: 'tagc scouting-tag' }, t('game.scouting')) : null,
      // On the phone ◂ tucks the panel away to a tab on the left edge (src/phone.js, bili_20035525053@bilibili 2026-11-28).
      PHONE ? h('kbd', { class: 'pad-only city-fold', 'data-glyph': 'y' }) : null, // a short Y folds it open and shut (phoneCityFold)
      PHONE ? h('button', { class: 'citymin', type: 'button', tabindex: '-1', title: t('game.city_fold_tip'), 'aria-label': t('game.city_fold_label') }, '◂') : null),
    PHONE ? h('div', { class: 'city-details' }, details) : details,
    // With the pad, the way from the menu to these rows is not to be guessed (feedback D62, 2026-11-14): told above them.
    own && !PHONE && c.officers.length ? h('p', { class: 'roster-tip hint' }, ...padText((k) => t('game.roster_pad_tip', { a: k('a') }))) : null,
    h('div', { class: 'roster' }, ...(showDetail ? c.officers : []).map((id, i) => officerRow(g, id, { extra: id === ruler ? t('game.ruler') : i === 0 ? t('game.governor') : null, onclick: () => officerCard(id) }))),
  );
  root().append(panel);
  if (own && g.current === g.player && !g.over) root().append(commandDock(cid));
}

// Officer sheet: portrait, attribute meters (0–100), troops, gear.
// Experience as the original shows it (raw / 50, research/experience-evidence.md) with the next level's mark,
// so a player can see who is close to a level; 等级 8 is the last.
const expText = (o) => o.level >= 8 ? t('game.exp_max', { exp: Math.floor(o.exp / 50) }) : t('game.exp_next', { exp: Math.floor(o.exp / 50), next: D.rules.level_exp[o.level - 1] / 50 });
// One officer's particulars: the 人物志 card, and the 白兵 / 单挑 资料, where `live` carries the battle's own 体力 and
// soldiers (written back to the record only when the battle ends) and `foot` is left out.
function officerSheet(id, { live = null, foot = null } = {}) {
  const o = g.officers[id], d = D.officers[id], eq = D.equipment, f = live?.faction ?? G.factionOf(g, id), w = eq[o.weapon], a = eq[24 + o.armor];
  const hp = live?.hp ?? o.hp, soldiers = live?.soldiers ?? o.soldiers;
  const meter = (k, v, max = 100, cls = '') => h('div', { class: `meter ${cls}` }, h('span', {}, k), h('div', { class: 'track' }, h('i', { style: { width: `${Math.max(0, Math.min(100, (100 * v) / max))}%` } })), h('b', {}, max === 100 ? v : `${v}/${max}`));
  return h('div', { class: 'ocard' },
    face(id),
    h('div', { class: 'ocard-info' },
      live ? h('h4', { class: 'ocard-name' }, name(id)) : null,
      h('div', { class: 'ocard-tags' },
        live?.side ? h('span', { class: `tagc ocard-side ${live.mine ? 'me' : 'foe'}` }, t(`game.side_${live.mine ? 'ours' : 'theirs'}_${live.side === 'a' ? 'attack' : 'defend'}`)) : null,
        o.status === G.SERVING ? h('span', { class: 'owner', style: { background: colorOf(f) } }, factionName(f)) : h('span', { class: 'owner' }, { [G.RONIN]: t('game.state_ronin'), [G.UNAPPEARED]: t('game.state_unseen'), [G.DEAD]: t('game.state_dead') }[o.status]),
        G.isRuler(g, id) ? h('span', { class: 'tagc' }, t('game.ruler')) : null, h('span', { class: 'tagc' }, t('game.army_tag', { army: G.armyName(o.army) })), h('span', { class: 'tagc' }, t('game.level_tag', { n: o.level }))),
      meter(t('game.hp'), hp, G.maxHp(o, id), hp < G.maxHp(o, id) / 2 ? 'low' : ''), meter(t('game.war'), o.war, 100, 'war'), meter(t('game.int'), o.int, 100, 'int'), meter(t('game.virtue'), o.virtue, 100, 'vir'), meter(t('game.loyalty'), o.loyalty, 100, o.loyalty < 60 ? 'low' : 'loy'),
      h('div', { class: 'stats ocard-gear' },
        h('div', {}, h('span', {}, t('game.troops')), h('b', {}, soldiers)), h('div', {}, h('span', {}, t('game.exp')), h('b', {}, expText(o))),
        h('div', {}, h('span', {}, t('game.weapon')), h('b', {}, w ? h('img', { class: 'eqi', src: equipIcon(o.weapon), alt: '' }) : null, `${w ? G.equipName(o.weapon) : '—'}`, w ? h('small', {}, t('game.atk', { n: w.atk })) : null)),
        h('div', {}, h('span', {}, t('game.armor')), h('b', {}, a ? h('img', { class: 'eqi', src: equipIcon(24 + o.armor), alt: '' }) : null, `${a ? G.equipName(24 + o.armor) : '—'}`, a ? h('small', {}, t('game.dfn', { n: a.dfn })) : null))),
      live ? null : h('p', { class: 'hint' }, t('game.debut_year', { y: d.year }), debutShown(id) ? `${t('game.dot_sep')}${debutText(id)}` : '', o.status === G.UNAPPEARED && talentMode === 'all' ? `${t('game.dot_sep')}${waitText(id)[0]}` : ''),
      foot));
}
async function officerCard(id) {
  await modal(name(id), (close) => officerSheet(id, { foot: h('div', { class: 'foot' }, h('button', { class: 'btn', onclick: () => close() }, t('game.close'))) }), { wide: true });
}
// The 白兵 / 单挑 资料 (feedback R09, 2026-11-02; the original's 单挑 menu has it): both generals side by side in the order given
// (tacticalhud.js: the attacker left, the defender right, as they stand on the screen), each marked 我军 / 敌军 and 攻 / 守.
// `factions` maps each general to the house he fights for: a marching army has left its city, so the record alone
// would call him 无主 (feedback 2026-11-07).
function battleProfiles(list, factions = {}) {
  return modal(t('game.profiles'), (close) => [h('div', { class: 'ocard-pair' }, ...list.map(({ id, hp, soldiers, side, mine }) => officerSheet(id, { live: { hp, soldiers, faction: factions[id], side, mine } }))),
    h('div', { class: 'foot' }, h('button', { class: 'btn primary', onclick: () => close() }, t('game.back'), h('kbd', { 'data-glyph': 'b' }, 'Esc')))], { wide: true });
}

// ---------- Commands (命令书) ----------
// The groups are one character, the commands two (阿拉神丁@qq, 2026-11-18): 城 for the city's own affairs and 记录, as in
// 原版's 城; 军 for the troops, 调遣 among them; 谋 is 原版's own 外交 group, its three commands straight in the list
// (2026-11-20: as a row of 城 they took a picker more, and a 录 group held 记录 alone). Elsewhere 原版 groups them otherwise and names the town's shops 学问所 / 武器屋 / 病院 and the commands 移動 / 施し (README, 规则实现对照).
// The names are read as a ruler's orders (2026-11-20): 施舍 sounded condescending, so 赈济; 移动 made officers into things to
// be carried, so 调遣 (not 指派, which wants an errand and sits too near 任命); 病院 was the ROM's Japanese, so 医馆, like 书馆.
// In code a group is its English id (data-tab: city 城, army 军, supply 仓, town 町, plot 谋) and a command its key (data-act,
// runCommand: src/acts.js); what the player reads is looked up where it is shown.
const TABS = { city: ['develop', 'prevent', 'search', 'save'], army: ['march', 'move', 'conscript', 'troops', 'scout', 'appoint'], supply: ['transport', 'reward', 'alms'], town: ['buy_rice', 'sell_rice', 'sell_treasure', 'hospital', 'school', 'smithy'], plot: ['alliance', 'lure', 'sow'] };
// The groups' names and each command's description and note are message ids (locales/*/cmdmenu.json, cmd.json), looked up
// where they are shown; the commands' own names come from actName (acts.js).
const GROUP_NAME = { city: 'cmdmenu.tab_city', army: 'cmdmenu.tab_army', supply: 'cmdmenu.tab_store', town: 'cmdmenu.tab_town', plot: 'cmdmenu.tab_plot' };
const groupName = (tb) => t(GROUP_NAME[tb]);
const DESC = {
  develop: 'cmdmenu.desc_develop', prevent: 'cmdmenu.desc_prevent', move: 'cmdmenu.desc_dispatch', search: 'cmdmenu.desc_search', save: 'cmdmenu.desc_record',
  march: 'cmdmenu.desc_march', conscript: 'cmdmenu.desc_conscript', troops: 'cmdmenu.desc_assign', scout: 'cmdmenu.desc_scout', appoint: 'cmdmenu.desc_appoint',
  transport: 'cmdmenu.desc_transport', reward: 'cmdmenu.desc_reward', alms: 'cmdmenu.desc_relief',
  buy_rice: 'cmdmenu.desc_buy_rice', sell_rice: 'cmdmenu.desc_sell_rice', sell_treasure: 'cmdmenu.desc_sell_treasure', hospital: 'cmdmenu.desc_clinic', school: 'cmdmenu.desc_school', smithy: 'cmdmenu.desc_smithy',
  alliance: 'cmdmenu.desc_alliance', lure: 'cmdmenu.desc_lure', sow: 'cmdmenu.desc_discord',
};
const descOf = (a) => (DESC[a] ? t(DESC[a]) : '');
// A row's tooltip: the description, and why it cannot be done when it cannot.
const rowTitle = (a, why) => (why ? t('cmdmenu.title_blocked', { desc: descOf(a), why }) : descOf(a));
// The field's village kinds are the ROM's (data/war-maps, field.js); a player reads the 病院 as 医馆, as in the city's menu.
const VILLAGE_NAME = { get hospital() { return t('cmd.village_hospital'); } };
// What a command's row says under its name when it can be done (方案: docs/界面说明文字整改清单_2026-11-30.md, 命令栏逐项验收):
// only what the player needs before choosing it, a price, a threshold, which cities it reaches. The rest show the name alone,
// and DESC stays the row's tooltip. A reason it cannot be done (blocked) always takes the note's place.
// 出阵 and 调遣 both reach an empty city next door, so each says which cities it is for; 同盟 says the pact can be undone
// there, for a player about to march on an ally.
const NOTE = { march: 'cmdmenu.note_march', move: 'cmdmenu.note_dispatch', conscript: 'cmdmenu.note_conscript', scout: 'cmdmenu.note_scout',
  transport: 'cmdmenu.note_transport', reward: 'cmdmenu.note_reward', sell_treasure: 'cmdmenu.note_sell_treasure', hospital: 'cmdmenu.note_clinic', school: 'cmdmenu.note_school', alliance: 'cmdmenu.note_alliance' };
const noteOf = (a) => (NOTE[a] ? t(NOTE[a]) : '');
const FREE = new Set(['troops', 'appoint']);
const freeAct = (a) => FREE.has(a) || (a === 'save' && g.freeSave);
// A command that spends no 命令书: 免令 on the row, read out in full.
const freeMark = () => h('em', { class: 'free', role: 'img', 'aria-label': t('cmdmenu.free_aria') }, t('cmdmenu.free'));
// Centre only a whole list of bare names. A live settings change can add a note or a free mark without redrawing the dock.
function fitCommandList(acts) {
  acts.classList.toggle('names-only', !$('.cmd small:not(:empty), .cmd .free', acts));
  placeFly();
}
// The switch sits in 系统, which stays open over the dock: only the 记录 row's 免令 changes (when the 城 list is open).
function markFreeSave() {
  const b = $$('.dock .acts .cmd').find((x) => x.dataset.act === 'save'); if (!b) return;
  const em = b.querySelector('em.free');
  if (freeAct('save') && !em) b.append(freeMark());
  else if (!freeAct('save') && em) em.remove();
  fitCommandList(b.parentElement);
}
// 武将不能读书 is switched the same way, in 系统 over the dock: the 书馆 row (when its list is open) and the 町
// group's dimming follow at once, without drawing the dock again.
function markNoStudy() {
  const cid = tabCity, b = $$('.dock .acts .cmd').find((x) => x.dataset.act === 'school');
  if (cid == null || !g.cities[cid]) return;
  const why = blocked(cid, 'school');
  if (b) {
    b.disabled = !!why; b.title = rowTitle('school', why); b.querySelector('small').textContent = why ?? noteOf('school');
    fitCommandList(b.parentElement);
  }
  $('.dock .tabs .btn[data-tab="town"]')?.classList.toggle('dim', TABS.town.every((x) => blocked(cid, x)));
}
// Why a command cannot run here right now (null when it can), so the dock can grey it out up front.
function blocked(cid, act) {
  const c = g.cities[cid], f = D.cities[cid].facilities, [sell, buy] = D.cities[cid].rice_rate;
  const near = (pred) => G.roads(cid).some((n) => pred(g.cities[n]));
  if (!FREE.has(act) && g.books <= 0) return t('cmdmenu.no_books');
  switch (act) {
    case 'move': return near((n) => (n.faction === g.player || n.faction === NONE) && n.officers.length < 10) ? null : t('cmdmenu.no_dispatch_city');
    case 'march': return near((n) => n.faction !== g.player) ? null : t('cmdmenu.no_march_city');
    case 'conscript': return G.conscriptMax(c) ? null : t('cmdmenu.no_conscript');
    case 'transport': return near((n) => n.faction === g.player) ? null : t('cmdmenu.no_own_city');
    case 'buy_rice': return f.market && buy ? null : t('cmdmenu.no_market');
    case 'sell_rice': return f.market && sell ? (c.rice ? null : t('cmdmenu.no_rice')) : t('cmdmenu.no_market');
    case 'sell_treasure': return c.treasure ? null : t('cmdmenu.no_treasure');
    case 'hospital': return !f.hospital ? t('cmdmenu.no_clinic') : c.officers.some((id) => g.officers[id].hp < G.maxHp(g.officers[id])) ? null : t('cmdmenu.no_wounded');
    case 'school': return g.noStudy ? t('rules.no_study') : !f.school ? t('cmdmenu.no_school') : c.officers.some((id) => g.officers[id].int < 80) ? null : t('cmdmenu.no_student');
    case 'smithy': return f.weapons ? null : t('cmdmenu.no_smithy');
  }
  return null;
}
// The menu page stays put while the same city's HUD is drawn again (after a command, a month), and goes back to 城 for
// another city, however it was chosen: a click, the map, 侦察, a war (feedback R06, 2026-11-02).
// The dock is one row of groups; a group opens its commands in a list above it (方案 2026-11-14). tabOpen: whether that
// list is up. It opens only when asked: closed for a newly chosen city and at the start of a month, and kept through the
// same city's redraws, so a run of commands does not open it again each time.
let tab = 'city', tabCity = null, tabOpen = false, cmdFocus = null; // cmdFocus: where the keys were in the menu (commandDock)
// The field last picked for 开发: the picker and the 武将 / 确认 dialogs after it hand the focus back to the 开发
// row, whose still must then be that field's, not always 土地 (feedback 2026-11-07).
let devField = null;
function commandDock(cid) {
  const acts = h('div', { class: 'panel acts', role: 'menu', hidden: true }), tabs = h('div', { class: 'tabs' });
  // Pointing at a command shows a still of its 命令演出 above the dock; the animated scene still plays only
  // when the command is carried out. Hidden with the 演出 switch off and for commands without a scene.
  const frame = h('div', { class: 'vig-frame' }), preview = h('div', { class: 'cmd-preview', 'aria-hidden': 'true' }, frame);
  let want = null;
  const show = async (a) => {
    want = a;
    const scene = vignettesOn() && sceneFor(a, a === 'develop' ? devField : undefined), cv = h('canvas');
    if (!scene) return preview.classList.remove('on');
    const text = a === 'save' ? recordText(g.year, g.month, name(g.factions[g.player].ruler)) : undefined;
    if ((await sceneFrame(scene, text ? 2.95 : 1.2, cv, text)) && want === a) { frame.replaceChildren(cv); preview.classList.add('on'); }
  };
  const hide = () => { want = null; preview.classList.remove('on'); };
  // A press anywhere else closes the list: not while a command is being carried out (its dialogs are not "elsewhere",
  // and the focus comes back to its row), nor under a dialog of another kind.
  const outside = (e) => {
    if (!dock.isConnected) return unwatch();
    if (!busy && !layer().lastElementChild && !dock.contains(e.target)) { cmdFocus = null; commandDock.close(); }
  };
  const unwatch = () => removeEventListener('pointerdown', outside, true);
  const names = Object.keys(TABS), tabBtn = (tb) => tabs.children[names.indexOf(tb)], rows = () => $$('.cmd:not(:disabled)', acts);
  // The groups' buttons are made once, so the one that holds the focus keeps it while its list opens and closes. A press
  // by the keys or the pad (a click without a pointer: detail 0) goes on into the list; the mouse's does not, as the first
  // row's still would come up unasked.
  tabs.append(...names.map((tb, i) => h('button', { class: 'btn', 'data-tab': tb, title: t('cmdmenu.tab_title', { tab: groupName(tb), n: i + 1 }),
    'aria-haspopup': 'menu', onclick: (e) => commandDock.toggle(tb, { focus: e.detail === 0 }) }, groupName(tb))));
  const draw = () => {
    for (const tb of names) {
      const b = tabBtn(tb), on = tabOpen && tab === tb, dim = TABS[tb].every((a) => blocked(cid, a));
      b.classList.toggle('on', on); b.classList.toggle('dim', dim); b.setAttribute('aria-expanded', String(on));
    }
    // Each row: the command, its note or (greyed) why it cannot be done here, and 免令 where it spends no 命令书. The
    // <small> stays when empty: markNoStudy writes into it, and it holds the grid's middle column for 免令.
    acts.replaceChildren(...(tabOpen ? TABS[tab] : []).map((a) => {
      const why = blocked(cid, a);
      return h('button', { class: 'cmd', role: 'menuitem', 'data-act': a, disabled: !!why, title: rowTitle(a, why), onclick: () => runCommand(cid, a),
        onmouseenter: () => show(a), onmouseleave: hide, onfocus: () => show(a), onblur: hide },
        h('b', {}, actName(a)), h('small', {}, why ?? noteOf(a)), freeAct(a) ? freeMark() : null);
    }), preview);
    acts.hidden = !tabOpen; acts.dataset.group = tab; acts.setAttribute('aria-label', groupName(tab));
    hide(); unwatch(); if (tabOpen) addEventListener('pointerdown', outside, true);
    if (tabOpen) fitCommandList(acts);
    more();
  };
  // Whether rows are left below the list's edge (a short phone screen): its foot fades then (phone.css).
  const more = () => acts.classList.toggle('more', !acts.hidden && acts.scrollTop + acts.clientHeight < acts.scrollHeight - 2);
  acts.addEventListener('scroll', more, { passive: true });
  // focus: the keys go into the list (its first command that can be done; the group's button when none can).
  commandDock.open = (tb, { focus = false } = {}) => {
    if (!TABS[tb]) return;
    tab = tb; tabOpen = true; draw(); if (focus) (rows()[0] ?? tabBtn(tb)).focus({ preventScroll: true });
  };
  // focus: the keys go back to the group's button.
  commandDock.close = ({ focus = false } = {}) => { if (!tabOpen) return; tabOpen = false; draw(); if (focus) tabBtn(tab).focus({ preventScroll: true }); };
  commandDock.toggle = (tb, opts) => (tabOpen && tab === tb ? commandDock.close(opts) : commandDock.open(tb, opts));
  // LB / RB: the group before or after, open, the focus in its list.
  commandDock.cycle = (d) => commandDock.open(names[(names.indexOf(tab) + d + names.length) % names.length], { focus: true });
  // The show plays the same picture large in the middle: the still goes until the player points at a command again
  // (the focus the confirm hands back must not bring it back under or after the show).
  commandDock.hide = hide;
  const dock = h('div', { class: 'panel dock' }, tabs, acts);
  // ↑ ↓ walk the commands that can be done, round the ends; from the group's button (a list the mouse opened) they go
  // into it, ↑ to the row nearest the button.
  dock.addEventListener('keydown', (e) => {
    if ((e.key !== 'ArrowDown' && e.key !== 'ArrowUp') || !tabOpen) return;
    const r = rows(), i = r.indexOf(document.activeElement), d = e.key === 'ArrowDown' ? 1 : -1; if (!r.length) return;
    e.preventDefault(); e.stopPropagation();
    r[i < 0 ? (d > 0 ? 0 : r.length - 1) : (i + d + r.length) % r.length].focus({ preventScroll: true });
  });
  // Where the keys are in the menu ('tab:city', or a command's key), for the next drawing of this city's HUD: a command's
  // result draws it all again, and the focus its dialog hands back would be on a button that is gone.
  dock.addEventListener('focusin', (e) => { const b = e.target.closest?.('.cmd, .tabs .btn'); if (b) cmdFocus = b.matches('.cmd') ? b.dataset.act : `tab:${b.dataset.tab}`; });
  commandDock.unwatch?.(); commandDock.unwatch = unwatch; // the dock before this one may have left its listener (no press came to clear it)
  draw();
  // Never under a window: a result told in one (搜索, 同盟, 诱纳…) is up as the HUD is drawn, so the focus waits for it to go.
  const refocus = () => {
    if (!cmdFocus || !dock.isConnected) return;
    if (layer().lastElementChild) { const mo = new MutationObserver(() => { if (!dock.isConnected) mo.disconnect(); else if (!layer().lastElementChild) { mo.disconnect(); queueMicrotask(refocus); } }); mo.observe(layer(), { childList: true }); return; }
    if (document.activeElement && document.activeElement !== document.body) return;
    const b = cmdFocus.startsWith('tab:') ? tabBtn(cmdFocus.slice(4)) : $$('.cmd', acts).find((x) => x.dataset.act === cmdFocus);
    (b && !b.disabled ? b : tabOpen ? tabBtn(tab) : null)?.focus({ preventScroll: true });
  };
  if (cmdFocus) queueMicrotask(refocus);
  return dock;
}

let endPlayer = null, playerPose = null; // playerPose: the strategy view the player last left (strategy.pose()), restored on their next turn
// The command being run (set by runCommand) picks the 命令演出 scene; 开发 passes its field as `sub`.
let curAct = null;
// Book-spending commands play the 命令演出 in the middle of the screen before the HUD shows the new
// numbers; onBook ticks the counter at the halfway beat, as the original does.
// books: how many the command spends (a run of several 开发 or 防灾 spends one each, and shows one picture).
// result: what the command did, told once the picture has played; the caption meanwhile names only the command
// (大佬会不会看到@devblog #593: told from the first frame, the outcome left the picture nothing to show).
const DOING = { land: 'cmd.doing_land', industry: 'cmd.doing_industry', pop: 'cmd.doing_pop' };
const doing = (act, sub) => t('cmd.doing', { what: act === 'develop' && DOING[sub] ? t(DOING[sub]) : actName(act) });
function cmdVignette(result, cid, sub, onShow, part, books = 1) {
  const text = curAct === 'save' ? recordText(g.year, g.month, name(g.factions[g.player].ruler)) : null;
  return playVignette({ scene: sceneFor(curAct, sub), caption: doing(curAct, sub), result, audio, text, onShow, part, books, onBook: () => {
    for (const pip of [...$$('.topbar .books i:not(.used)')].slice(-books)) pip.classList.add('used', 'burn');
    const n = $('.topbar .books + b'); if (n) n.textContent = Math.max(0, g.books - books);
  } });
}
// voice { title, text = res.msg, who, mood }: the original tells this result in a window, with the speaker's
// face set by the outcome ($00A4, research/assets-music.md). It stands in for the toast, once the picture is done.
// A picture's caption: what a run of several officers did is one line each (src/core/batch.js joins them with 　), and a line
// breaks only between them, never inside a name or a count (word joiners and no-break spaces hold each one together).
// More than three would not fit the picture on a phone: the first two, and how many more, whom the toast after it names in full.
const glue = (x) => [...x.replace(/ /g, '\u00a0')].join('\u2060');
const LINE_SEP = '\u3000'; // what src/core/batch.js puts between the officers' lines (a full-width space)
const caption = (res) => {
  const n = res.lines?.length ?? 0;
  if (n < 2) return res.msg;
  const parts = res.msg.split(LINE_SEP);
  return n > 3 ? [...parts.slice(0, 2), t('cmd.caption_more', { n: n - 2, books: res.books })].map(glue).join(LINE_SEP) : parts.map(glue).join(LINE_SEP);
};
async function spend(res, cid, sub, voice) {
  if (!res) return;
  const book = res.ok && !res.noBook;
  // Its phrase, then the theme from the top (T13), from the picture's first frame; with no picture, at once.
  const k = book ? cueFor(curAct, sub) : null, cue = () => { if (k) audio.cue(k); };
  // res.plain: no picture, as the original's 废除同盟.
  // res.part: how far the picture goes when the mission has not (yet) succeeded (src/vignette.js story).
  // res.quiet: the next control appears immediately in the toast's place (侦察's city picker).
  if (book && !res.plain) commandDock.hide?.();
  if (!(book && !res.plain && (await cmdVignette(caption(res), cid, sub, cue, res.part ?? (res.failed ? 'attempt' : undefined), res.books ?? 1)))) { cue(); if (!voice && !res.quiet) toast(res.ok ? `<strong>${res.msg}</strong>` : `<em>${res.msg}</em>`); }
  else if (res.lines?.length > 3 && !voice) toast(`<strong>${res.msg}</strong>`, 6000); // the picture named only two of them
  addLog(t('cmd.log', { city: cityName(cid), msg: res.msg }));
  if (book) g.books -= res.books ?? 1;
  strategy.refresh(g); hud();
  if (voice) await message(voice.title, voice.text ?? res.msg, voice.who, voice.mood);
}
// Cities are chosen on the map itself, as in the original: the candidates glow, the rest dim, the view
// frames them; a small panel names them too (hover points the city out) and Esc or 取消 backs out.
let mapPick = null;
// required: the pick cannot be put off (a forced retreat), so there is no 取消 and Esc does nothing.
// list: false keeps the names out of a mouse player's way (阿拉神丁@qq, 2026-11-19: 侦察, 出阵, 运输 said each glowing city
// twice); they are still the way in for the keys, the pad and a phone's finger (ui.css .mappick.nolist), so they stay in the panel.
// session: the picker stays up and each pick goes to session.pick(cid, setNote) (侦察, 霸王之王@devblog 2026-11-25: the city panel
// on the left is the report, so no window repeats it over the map); session.end names the button that closes it, session.esc
// asks before Esc does, and session.keep is the HUD that stays live (the city panel's officers open their cards).
function pickOnMap(title, cids, describe = () => '', { from = null, note = t('cmdmenu.pick_note'), required = false, list = true, session = null } = {}) {
  return new Promise((resolve) => {
    const ui = root(), before = document.activeElement, blockedEvents = ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'click', 'dblclick', 'contextmenu'];
    // The HUD remains visible over the map, so it must absorb a click rather than passing it through to a city.
    const blockHud = (e) => { if (session?.keep && e.target.closest?.(session.keep)) return; e.preventDefault(); e.stopPropagation(); };
    const pick = (v) => { if (v != null && session) { session.pick(v, (t) => { noteEl.textContent = t; }); strategy.pickMode(cids, from); dockBy(); return; } done(v); };
    const done = (v) => {
      mapPick = null; clearInterval(reachT); document.body.classList.remove('picking', 'scouting'); removeEventListener('resize', dockBy); strategy.pickMode(null); strategy.highlight(null); panel.remove();
      removeEventListener('keydown', keys, true); for (const type of blockedEvents) ui.removeEventListener(type, blockHud, true);
      if (before?.isConnected && !before.disabled) before.focus?.({ preventScroll: true }); resolve(v);
    };
    const keys = (e) => {
      if (panel !== layer().lastElementChild) return; // a dialog above the picker gets its own Esc and Tab
      if (e.key === 'Escape') {
        e.preventDefault(); e.stopPropagation();
        if (!required) session?.esc ? session.esc().then((yes) => { if (yes && mapPick?.done === pick) done(null); }) : done(null);
        return;
      }
      const kept = session?.keep ? $(session.keep) : null;
      if (e.key === 'Tab') {
        const buttons = [...$$('button:not(:disabled)', panel), ...(kept ? $$('[role="button"]', kept) : [])].filter((b) => b.offsetParent), i = buttons.indexOf(document.activeElement);
        e.preventDefault(); e.stopPropagation();
        if (buttons.length) buttons[e.shiftKey ? (i <= 0 ? buttons.length - 1 : i - 1) : (i + 1) % buttons.length].focus();
        else panel.focus({ preventScroll: true });
      } else if (ui.contains(e.target) && !kept?.contains(e.target)) { e.preventDefault(); e.stopPropagation(); panel.focus({ preventScroll: true }); }
    };
    const point = (c) => ({ onmouseenter: () => strategy.highlight(c), onmouseleave: () => strategy.highlight(null), onfocus: () => strategy.highlight(c), onblur: () => strategy.highlight(null) });
    const noteEl = h('span', { class: 'hint' }, note);
    const panel = h('div', { class: `panel mappick ${list ? '' : 'nolist'}`, role: 'dialog', tabindex: '-1', 'aria-label': title },
      h('div', { class: 'mp-head' }, h('h4', {}, title), noteEl),
      h('div', { class: 'chips' }, ...cids.map((c) => h('button', { class: 'btn', 'data-cid': c, onclick: () => pick(c), ...point(c) }, cityName(c), describe(c) ? h('small', {}, describe(c)) : null)),
        // The keys and the pad reach the kept panel's officers from here (the mouse clicks them; hidden for it with the names, ui.css).
        session?.keep ? h('button', { class: 'btn keep-in', 'data-pad': 'y', onclick: () => ($(`${session.keep} .roster [role="button"]`) ?? $(`${session.keep} [role="button"]`))?.focus() }, t('cmdmenu.view_officers'), h('kbd', { 'data-glyph': 'y' })) : null,
        required ? null : h('button', { class: `btn ghost ${session?.end ? 'end' : ''}`, onclick: () => done(null) }, session?.end ?? t('cmdmenu.cancel'), h('kbd', { 'data-glyph': 'b' }, 'Esc'))));
    mapPick = { cids: new Set(cids), done: pick, keep: session?.keep ?? null, panel }; document.body.classList.add('picking');
    // Beside the report rather than centred over its edge (a short window put the picker over the panel's numbers).
    const dockBy = () => { const r = session?.keep && $(session.keep)?.getBoundingClientRect(); if (r?.width) panel.style.setProperty('--kept-right', `${Math.round(r.right)}px`); };
    if (session) { document.body.classList.add('scouting'); requestAnimationFrame(dockBy); addEventListener('resize', dockBy); }
    for (const type of blockedEvents) ui.addEventListener(type, blockHud, true);
    layer().append(panel); addEventListener('keydown', keys, true); panel.focus({ preventScroll: true });
    // Framed once the picker is up: the view keeps the candidates below its foot (strategyHudTop).
    strategy.pickMode(cids, from); strategy.frame(from != null ? [...cids, from] : cids);
    // A list: false picker hides the names from the mouse, the glowing cities being the list; but a candidate the view cannot
    // bring clear (a short window, a wide pick, under the city panel or the dock) would then have no way in at all (杀猪的猪@devblog
    // #902, D203). Once the view has settled, any candidate whose tag and city a click would not reach gets its name back in the
    // list (.reach, ui.css), and keeps it for this pick, so the list never flickers.
    const settled = new Map();
    const reachT = list ? null : setInterval(() => {
      if (panel !== layer().lastElementChild || !strategy.screenAtRest || !strategy.tagOf) return;
      const still = cids.every((c) => { const a = strategy.screenOfCity(c), b = strategy.screenAtRest(c); return Math.hypot(a.x - b.x, a.y - b.y) < 1.5; });
      const tags = cids.flatMap((c) => { const r = strategy.tagOf(c)?.getBoundingClientRect(); return r ? [r.left, r.top] : [0, 0]; }), was = settled.get('tags');
      settled.set('tags', tags);
      if (!still || !was || tags.some((v, i) => Math.abs(v - was[i]) > 1)) return; // the tags stepping out of one another's way too (a pixel of jitter allowed)
      const hit = (c, x, y) => { if (!(x >= 0 && y >= 0 && x < innerWidth && y < innerHeight)) return false; const e = document.elementFromPoint(x, y); return !!e && (strategy.tagOf(c).contains(e) || (e.tagName === 'CANVAS' && !ui.contains(e))); };
      for (const c of cids) {
        const chip = $(`.chips .btn[data-cid="${c}"]`, panel); if (!chip || chip.classList.contains('reach')) continue;
        const r = strategy.tagOf(c).getBoundingClientRect(), p = strategy.screenOfCity(c);
        if (!(r.width && hit(c, (r.left + r.right) / 2, (r.top + r.bottom) / 2)) && !(!p.off && hit(c, p.x, p.y))) chip.classList.add('reach');
      }
    }, 250);
  });
}
const pickCityMap = (title, cids, describe, opts) => pickOnMap(title, cids, describe, { from: sel, ...opts });
// The phone's 侦察 window (elsewhere the city panel is the report, see the 侦察 command): the session remains open while the player
// reads a city and its officers. Esc/backdrop returns to the city picker; only an explicit 结束侦察 ends the session (and, on the last book, the turn).
async function scoutCity(cid) {
  const c = g.cities[cid], ruler = c.faction !== NONE ? g.factions[c.faction].ruler : null;
  const next = await modal(t('cmd.scout_title', { city: cityName(cid) }), (close) => [
    h('p', { class: 'hint' }, tn('cmd.scout_hint', c.officers.length, { house: factionName(c.faction) })),
    cityStats(c),
    c.officers.length ? h('div', { class: 'otable-wrap scout-roster' }, officerTable(g, c.officers, {
      onPick: (id) => officerCard(id), extra: (id) => (id === ruler ? t('cmd.tag_ruler') : id === c.officers[0] ? t('cmd.tag_governor') : null),
    })) : h('p', { class: 'hint' }, t('cmd.scout_no_officers')),
    h('div', { class: 'foot' }, h('button', { class: 'btn', onclick: () => close(false) }, t('cmd.scout_end')),
      h('button', { class: 'btn primary', onclick: () => close(true) }, t('cmd.scout_next'))),
  ], { wide: true, light: true });
  return next !== false;
}
// 诱纳 / 离间: every enemy officer in one tree — faction, then city, then the officers with their numbers —
// instead of a city list followed by a second list; hovering a city points it out on the map.
// Cities start folded, one line each, and only one is open at a time, so a city far down is a short scroll; the
// last target (shared by both commands, as a 离间 is often followed by a 诱纳 of the same man) reopens with his
// city open and his row in view (试着提交留言@devblog #591). Before, the cities next to ours and every city of a
// faction with one or two cities opened with their tables, and one far down meant scrolling past them each time.
let lastMark = null; // { city, id }
function pickEnemyOfficer(act, from) {
  const near = (cid) => (G.roads(from).includes(cid) ? 0 : 1);
  const back = lastMark && g.cities[lastMark.city].faction !== g.player && g.cities[lastMark.city].faction !== NONE && g.cities[lastMark.city].officers.length ? lastMark : null;
  return modal(t('cmd.enemy_title', { act: actName(act) }), (close) => {
    const tree = h('div', { class: 'otree', onfocusin: e => { const city = e.target.closest('.tc'); strategy.highlight(city ? Number(city.dataset.city) : null); } });
    const fold = (e) => { if (e.target.open) for (const o of tree.querySelectorAll('.tc[open]')) if (o !== e.target) o.open = false; };
    const pick = (cid) => (id) => { lastMark = { city: cid, id }; close(id); };
    for (const f of g.factions.filter((x) => x.ruler != null && x.id !== g.player)) {
      const cities = G.citiesOf(g, f.id).filter((c) => c.officers.length).sort((a, b) => near(a.id) - near(b.id));
      if (!cities.length) continue;
      const grp = h('details', { class: 'tf', open: true }, h('summary', { tabindex: 0 }, h('i', { class: 'dot', style: { background: colorOf(f.id) } }), factionName(f.id), h('small', {}, t('cmd.enemy_house_count', { cities: tn('cmd.n_cities', cities.length), officers: tn('cmd.n_officers', cities.reduce((a, c) => a + c.officers.length, 0)) }))));
      for (const c of cities) grp.append(h('details', { class: 'tc', 'data-city': c.id, open: back?.city === c.id, ontoggle: fold, onmouseenter: () => strategy.highlight(c.id), onmouseleave: () => strategy.highlight(null) },
        h('summary', { tabindex: 0 }, cityName(c.id), near(c.id) === 0 ? h('em', {}, t('cmd.tag_adjacent')) : null, h('small', {}, tn('cmd.n_officers', c.officers.length))),
        officerTable(g, c.officers, { onPick: pick(c.id), extra: (id) => [c.officers[0] === id ? t('cmd.tag_governor') : null, back?.id === id ? t('cmd.tag_last') : null].filter(Boolean).join(' ') || null, disabled: (id) => (G.isRuler(g, id) ? t('cmd.tag_ruler') : null) })));
      tree.append(grp);
    }
    const first = tree.querySelector('.tc[open] > summary') ?? [...tree.querySelectorAll('.tc')].find((t) => t.querySelector(':scope > summary em'))?.querySelector(':scope > summary') ?? tree.querySelector('.tc > summary');
    first?.setAttribute('data-pad-first', '');
    return [h('p', { class: 'hint' }, t(act === 'lure' ? 'cmd.lure_hint' : 'cmd.discord_hint')), tree,
      h('div', { class: 'foot' },
        h('span', { class: 'hint tree-pad-hint' }, ...padText(k => t('cmd.tree_pad_hint', { a: k('a'), b: k('b') }))),
        h('button', { class: 'btn', onclick: () => close(null) }, t('cmdmenu.cancel')))];
  }, { wide: true, light: true, focus: (box) => {
    // The last target's row (else his city, else the first city next to ours), scrolled to the middle of the list.
    const el = (back && box.querySelector(`.tc[open] tr[tabindex][data-id="${back.id}"]`)) ?? box.querySelector('.otree [data-pad-first]');
    requestAnimationFrame(() => el?.scrollIntoView({ block: 'center' }));
    return el;
  } }).finally(() => strategy.highlight(null));
}
// The shared 是/否 before a command spends its book (`$D5BD`): 取消 costs nothing. act, here and in the confirmations below: the
// command's key (the dialog's title is its name), or a title already in words (废除同盟).
const sure = (act, text) => confirmBox(actName(act), t('cmd.sure', { text }));
// Who carried each command out last in each city (`${cid}:${act}` → officer id): the list opens on him, marked 上次, so the same
// errand again is one more press (devblog #70 希洛-唯). 任命 names a new 太守 each time and keeps no such memory.
const lastWho = new Map();
async function executor(c, title, ids = c.officers) {
  const k = `${c.id}:${curAct}`, got = await pickOfficers(g, title, ids, { last: curAct === 'appoint' ? null : lastWho.get(k) });
  if (got?.[0] != null) lastWho.set(k, got[0]);
  return got?.[0];
}
// The 是/否 before 开发 and 防灾, with how many times in a row to carry it out: each is a command of its own (its own cost and gain
// rolled when its turn comes, its own 命令书), told in one picture. cost: this first one's, already rolled; [lo, hi]: what a later one
// can cost. The most offered is what the books and the gold surely cover. Resolves the count, or null.
function confirmRun(act, what, cost, [lo, hi], gold) {
  const max = Math.max(1, Math.min(g.books, 1 + Math.floor((gold - cost) / hi)));
  return confirmCount(act, max, (n) => (n === 1 ? t('cmd.run_one', { what, cost }) : t('cmd.run_many', { what, n, cost, lo, hi })));
}
// The 是/否 of a command that can be given 1 to max times in a row (开发, 防灾, 赈济, 离间, 诱纳, 搜索; 宙斯之刃@bilibili): ←／→ or
// − ＋ set the count, 最多 jumps to the end, the last book is named. text(n) says what will be done. Resolves the count, or null.
function confirmCount(act, max, text) {
  max = Math.max(1, Math.min(g.books, max));
  let n = 1;
  const step = (e) => { const d = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1 }[e.key]; if (d && max > 1) { e.preventDefault(); set(n + d); } };
  const say = h('p', {}), num = h('b', {}, '1');
  const less = h('button', { class: 'btn', 'aria-label': t('cmd.count_less'), onclick: () => set(n - 1) }, '−'), more = h('button', { class: 'btn', 'aria-label': t('cmd.count_more'), onclick: () => set(n + 1) }, t('cmd.plus'));
  const set = (v) => {
    const was = document.activeElement;
    n = Math.max(1, Math.min(max, v)); num.textContent = n; less.disabled = n <= 1; more.disabled = n >= max;
    // ＋ pressed up to the most (− down to 1) goes out under the focus: it moves to the other one. Lost, the pad's next A would put it
    // on 确定 (focusFirst) and the one after would spend the books (D210).
    if (was === more && more.disabled) less.focus(); else if (was === less && less.disabled) more.focus();
    say.replaceChildren(text(n), ...(n >= g.books ? [h('em', { class: 'runout' }, t('cmd.runout'))] : []));
  };
  set(1);
  return modal(actName(act), (close) => [say,
    max > 1 ? h('div', { class: 'runtimes', role: 'group', 'aria-label': t('cmd.count_aria'), onkeydown: step },
      h('span', {}, t('cmd.count_label')), less, num, more, h('span', {}, t('cmd.count_max', { max })), h('button', { class: 'btn ghost', onclick: () => set(n === max ? 1 : max) }, t('cmd.count_most'))) : null,
    h('div', { class: 'foot', onkeydown: step },
      h('button', { class: 'btn', onclick: () => close(null) }, t('cmdmenu.cancel')), h('button', { class: 'btn primary runok', onclick: () => close(n) }, t('cmdmenu.ok')))],
  { focus: (box) => box.querySelector('.runok') });
}
// The 是/否 of 医馆, 书馆 and 赏赐, which can take others along with the one picked (宙斯之刃@bilibili): the others who could go
// stand as buttons to press in ("一并"), numbered in the order they will go, and the command can be given each once or until he is
// full. Each time is still a command of its own (src/core/batch.js). Every time it opens on the one picked, once: what to add is
// chosen afresh, so a press or two of Enter never spends a month's books.
// pool: who else could go; tag(id): what to show by his name (体力 30/80); until: the label of 'until full', or null when there is
// no such thing; plan(ids, until) → { books, gold, treasure }, the most it could take, the dice falling low; what(ids, until): the
// sentence. Resolves { ids, until } or null.
function confirmBatch(act, first, { pool, tag, until: untilLabel, plan, what }) {
  let ids = [first], until = false;
  const say = h('p', {}), note = h('p', { class: 'hint batchnote' });
  const fold = h('div', { class: 'batchwho', role: 'group', 'aria-label': t('cmd.batch_aria') });
  const tog = untilLabel ? h('button', { class: 'btn untilfull', onclick: () => { until = !until; draw(); } }, untilLabel) : null;
  const draw = () => {
    const most = plan(ids, until), books = Math.min(most.books, g.books), cost = [most.gold ? t('cmd.cost_gold', { n: most.gold }) : null, most.treasure ? tn('cmd.cost_treasure', most.treasure) : null].filter(Boolean).join(t('cmd.list_sep'));
    // Once each, the books are known; until full, only the most it could take.
    say.replaceChildren(what(ids, until), ids.length === 1 && !until ? t('cmd.uses_one_book') : '',
      ...(books >= g.books ? [h('em', { class: 'runout' }, until && most.books >= g.books ? t('cmd.runout_maybe') : t('cmd.runout'))] : []));
    note.textContent = ids.length === 1 && !until ? '' : tn('cmd.batch_note', books, { cost: cost ? t('cmd.batch_note_cost', { cost }) : '', short: most.books > g.books ? t('cmd.batch_note_short') : '' });
    if (tog) { tog.setAttribute('aria-pressed', String(until)); tog.classList.toggle('on', until); }
    const focused = fold.contains(document.activeElement) ? document.activeElement.dataset.id : null;
    fold.replaceChildren(h('span', {}, t('cmd.batch_with')), h('span', { class: 'chip first' }, `1. ${name(first)}`, tag ? h('small', {}, tag(first)) : null), ...pool.map((id) => {
      const on = ids.includes(id);
      return h('button', { class: `btn chip ${on ? 'on' : ''}`, 'data-id': id, 'aria-pressed': String(on), onclick: () => { ids = on ? ids.filter((x) => x !== id) : [...ids, id]; draw(); } },
        on ? `${ids.indexOf(id) + 1}. ` : t('cmd.batch_add_mark'), name(id), tag ? h('small', {}, tag(id)) : null);
    }));
    if (focused != null) fold.querySelector(`[data-id="${focused}"]`)?.focus();
  };
  draw();
  return modal(actName(act), (close) => [say,
    g.books > 1 && pool.length ? fold : null,
    tog && g.books > 1 ? h('div', { class: 'runtimes' }, tog) : null,
    note,
    h('div', { class: 'foot' },
      h('button', { class: 'btn', onclick: () => close(null) }, t('cmdmenu.cancel')),
      h('button', { class: 'btn primary runok', onclick: () => close({ ids, until }) }, t('cmdmenu.ok')))],
  { focus: (box) => box.querySelector('.runok') });
}
// Carries a command out n times in a row: run(cost) is one go ({ ok, gain, msg }), the first at the cost already shown, each later one at
// a cost rolled then (roll()). It stops at the first that cannot be done (金不足, 已经达到上限). One go is told as it always was; several
// as their sum, with how many were done and why it stopped short if it did.
function runTimes(n, cost, roll, run, sum) {
  let done = 0, gain = 0, stop = null;
  for (let i = 0; i < n; i++) { const r = run(i ? roll() : cost); if (n === 1) return r; if (!r.ok) { stop = r; break; } done++; gain += r.gain; }
  if (!done) return stop;
  return { ok: true, books: done, gain, msg: tn('cmd.times_sum', done, { sum: sum(gain), stop: stop ? t('cmd.times_stop', { why: stop.msg }) : '' }) };
}

// A command (and any dialog it chains, e.g. 征兵 → 分兵) runs to completion before the last book
// hands the turn over, so no dialog stays open while the AI moves.
let busy = false;
// What a command changed, so the HUD can show it: city stats, the realm's totals (keyed as their data-k, cityStats and hud), each officer.
function snapshot(cid) {
  const c = g.cities[cid], mine = G.citiesOf(g, g.player);
  return {
    city: { gold: c.gold, rice: c.rice, treasure: c.treasure, pop: c.pop * 100, land: c.land, industry: c.industry, gov: c.gov, disaster: c.disaster, reserve: c.reserve },
    realm: { gold: mine.reduce((a, x) => a + x.gold, 0), rice: mine.reduce((a, x) => a + x.rice, 0), troops: mine.reduce((a, x) => a + G.troopsOf(g, x), 0) },
    offs: Object.fromEntries(c.officers.map((id) => { const o = g.officers[id]; return [id, { troops: o.soldiers, hp: o.hp, loyalty: o.loyalty, int: o.int }]; })),
    books: g.books,
  };
}
// An officer's changed numbers, as his roster row names them (snapshot().offs).
const OFF_STAT = { troops: 'cmd.stat_troops', hp: 'cmd.stat_hp', loyalty: 'cmd.stat_loyalty', int: 'cmd.stat_int' };
const badge = (el, d) => { if (!el || !d) return; el.classList.remove('flash'); void el.offsetWidth; el.classList.add('flash', d > 0 ? 'up' : 'down');
  (el.querySelector('b') || el).append(h('i', { class: `delta ${d > 0 ? 'up' : 'down'}` }, `${d > 0 ? '+' : ''}${d}`)); };
// City stats roll from the old value to the new one while flashing green or red.
function countTo(el, from, to) {
  const b = el?.querySelector('b'); if (!b) return;
  el.classList.remove('flash', 'up', 'down'); void el.offsetWidth; el.classList.add('flash', to > from ? 'up' : 'down');
  const t0 = performance.now(), step = (t) => { const k = Math.min(1, (t - t0) / 650); b.textContent = Math.round(from + (to - from) * (1 - (1 - k) ** 3)); if (k < 1 && b.isConnected) requestAnimationFrame(step); };
  requestAnimationFrame(step);
}
function showDeltas(cid, before) {
  const after = snapshot(cid);
  let changed = false;
  for (const [k, v] of Object.entries(after.city)) { const d = v - before.city[k]; if (d && cid === sel) countTo($(`.citypanel .stats [data-k="${k}"]`), before.city[k], v); changed ||= !!d; }
  for (const [k, v] of Object.entries(after.realm)) badge($(`.topbar [data-k="${k}"]`), v - before.realm[k]);
  for (const [id, o] of Object.entries(after.offs)) {
    const b = before.offs[id], row = $(`.citypanel .roster [data-id="${id}"]`);
    if (!b) { row?.classList.add('flash', 'up'); changed = true; continue; }
    const parts = Object.entries(o).map(([k, v]) => [k, v - b[k]]).filter(([, d]) => d);
    if (parts.length && row) { row.classList.add('flash', parts[0][1] > 0 ? 'up' : 'down'); row.querySelector('.nm')?.append(...parts.map(([k, d]) => h('i', { class: `delta ${d > 0 ? 'up' : 'down'}` }, t('cmd.delta', { stat: t(OFF_STAT[k]), d: `${d > 0 ? '+' : ''}${d}` })))); changed = true; }
  }
  if (after.books < before.books && !vignettesOn()) $$('.topbar .books i.used').slice(-(before.books - after.books)).forEach((p) => p.classList.add('burn'));
  if (changed) strategy.pulse?.(cid, colorOf(g.player));
}
// Only inside the player's open turn. The lock holds through the hand-off (the 命令书用尽 banner), so no
// command (分兵 is free) can open while the turn is being passed to the AI. A command that ends the game
// (the last city lost in our own war, or the thirtieth taken) releases the turn whatever books are left, so
// run() reaches ending().
async function runCommand(cid, act) {
  if (busy || !endPlayer || g.over || g.current !== g.player) return;
  busy = true;
  try {
    const before = snapshot(cid);
    curAct = act;
    try { await command(cid, act); } finally { curAct = null; }
    if (g.over || G.citiesOf(g, g.player).length === 30) { const f = endPlayer; endPlayer = null; f?.(); return; }
    if (g.cities[cid]) showDeltas(cid, before);
    if (g.books <= 0 && endPlayer) {
      const f = endPlayer; endPlayer = null;
      document.body.classList.add('handoff'); // the dock and 结束本月行动 show they are closed
      await sleep(900); await banner(t('act.books_out'), colorOf(g.player)); f();
    }
  } finally { busy = false; document.body.classList.remove('handoff'); }
}
async function command(cid, act) {
  const c = g.cities[cid], f = D.cities[cid].facilities;
  const near = (pred) => G.roads(cid).filter((n) => pred(g.cities[n]));
  // act: the command's key (acts.js), as the dock and the 系统 menu's 记录进度 give it.
  switch (act) {
    case 'develop': {
      const was = devField, FIELD = { land: t('act.field_land'), industry: t('act.field_industry'), pop: t('act.field_pop') };
      // The keys start on the field developed last (marked 上次), so the same again is one press.
      const field = await modal(actName(act), (close) => [h('div', { class: 'cities' }, ...Object.entries(FIELD).map(([k, label]) => h('button', { class: 'btn', 'data-k': k, onclick: () => { devField = k; close(k); } }, t('act.develop_field', { field: label, n: k === 'pop' ? c.pop * 100 : c[k] }), k === was ? h('i', { class: 'lasttag' }) : null))),
        PHONE ? h('div', { class: 'foot' }, h('button', { class: 'btn', onclick: () => close(null) }, t('act.cancel'))) : null], // no Esc on a phone
        { focus: (box) => (was ? box.querySelector(`[data-k="${was}"]`) : null) });
      if (!field) return;
      const id = await executor(c, t('act.develop_who')); if (id == null) return;
      const cost = G.devCost(g, id);
      const n = await confirmRun(act, t('act.develop_what', { who: name(id), field: FIELD[field] }), cost, G.devCostRange(g, id), c.gold); if (!n) return;
      return spend(runTimes(n, cost, () => G.devCost(g, id), (k) => G.develop(g, cid, id, field, k), (a) => `${FIELD[field]} +${field === 'pop' ? a * 100 : a}`), cid, field);
    }
    case 'prevent': {
      const id = await executor(c, t('act.pick_officer')); if (id == null) return;
      const cost = G.disasterCost(g, id);
      const n = await confirmRun(act, t('act.prevent_what', { who: name(id) }), cost, G.disasterCostRange(g, id), c.gold); if (!n) return;
      return spend(runTimes(n, cost, () => G.disasterCost(g, id), (k) => G.prevent(g, cid, id, k), (a) => t('act.prevent_gain', { n: a })), cid);
    }
    case 'move': {
      // A city already at 10 does not glow (it took no one); the room left is in the officer picker's title, now that a mouse
      // player no longer sees the n/10 list (the keys, the pad and a phone still do; see pickOnMap).
      const dests = near((n) => (n.faction === g.player || n.faction === NONE) && n.officers.length < 10);
      if (!dests.length) return toast(t('act.move_none'));
      const to = await pickCityMap(t('act.move_where'), dests, (n) => `${g.cities[n].officers.length}/10`, { list: false }); if (to == null) return;
      const room = 10 - g.cities[to].officers.length;
      const ids = await pickOfficers(g, t('act.move_who', { city: cityName(to), n: room }), c.officers, { max: Math.min(room, c.officers.length) }); if (!ids?.length) return;
      if (!(await sure(act, t(ids.length === c.officers.length ? 'act.move_confirm_empty' : 'act.move_confirm', { who: ids.map(name).join(t('act.sep')), city: cityName(to), from: cityName(cid) })))) return;
      const res = G.moveOfficers(g, cid, to, ids); await spend(res, cid); if (res.ok && !g.cities[cid].officers.length) { sel = to; hud(); }
      return;
    }
    case 'search': {
      const id = await executor(c, t('act.search_who')); if (id == null) return;
      const n = await confirmCount(act, g.books, (k) => (k === 1 ? t('act.search_once', { who: name(id), city: cityName(cid) })
        : t('act.search_many', { who: name(id), city: cityName(cid), n: k }))); if (!n) return;
      // Several times (宙斯之刃@bilibili): the coin, rice and 宝物 of the times before are added up and told first; the last time
      // is told as a single 搜索 is, so one who names a price is still the player's to pay or not.
      const run = B.searchRun(g, cid, id, n), res = run.last, many = run.books > 1;
      const met = res.joined != null || res.offer != null || res.refused != null, got = B.foundText(run.found);
      const before = !many ? '' : met ? tn(got ? 'act.search_before_found' : 'act.search_before_none', run.books - 1, { got, k: run.books }) : '';
      if (res.offer != null) {
        // The original plays 搜索's phrase before the picture whatever it finds ($A8BB–$A8C5 sets $04D6=$32), so one who names
        // a price has it too: from the picture's first frame, or at once with pictures off. Paying or not spends no book (noBook
        // below) and plays nothing more (82游戏电影圈的TONY老师@devblog #959, D208).
        const cue = () => audio.cue(cueFor(act));
        if (!(await cmdVignette(t('act.search_visitor', { before, who: name(res.offer) }), cid, undefined, cue, 7, run.books))) cue(); // up to the talk: whether he joins is still to be asked
        g.books -= run.books; strategy.refresh(g); hud();
        if (before) addLog(t('act.search_visitor_log', { city: cityName(cid), before, who: name(res.offer) }));
        await message(actName(act), t('act.search_offer', { before, who: name(res.offer) }), id, 'joy');
        const ok = await confirmBox(t('act.offer_title'), t('act.offer_confirm', { who: name(res.offer), price: res.price }));
        const r2 = ok ? G.hire(g, cid, res.offer, res.price) : null;
        noteSearch(cid, { kind: r2?.ok ? 'joined' : 'left', who: res.offer });
        if (ok) { await spend({ ...r2, noBook: true }, cid); if (r2.ok) await message(t('act.joined_title'), t('act.joined_text', { who: name(res.offer) }), res.offer, 'joy'); }
        else await spend({ ok: true, msg: t('act.offer_left', { who: name(res.offer) }), noBook: true }, cid);
        return;
      }
      if (many && !met) {
        // Nothing but coin, rice and 宝物 (or nothing at all), however many times.
        noteSearch(cid, got ? { kind: 'found', gold: run.found.gold, rice: run.found.rice, treasure: run.found.treasure } : { kind: 'nothing' });
        const msg = t(got ? 'act.search_many_found' : 'act.search_many_none', { n: run.books, got });
        await spend({ ok: true, books: run.books, msg, part: 'attempt' }, cid, undefined, got
          ? { title: actName(act), text: t('act.search_many_found_voice', { n: run.books, got }), who: id, mood: 'joy' }
          : { title: actName(act), text: t('act.search_many_none_voice', { n: run.books }), who: id, mood: 'grief' });
        return;
      }
      noteSearch(cid, B.searchNoteOf(res));
      // Whoever went out reports back: found something, 喜; nothing, 忧 (bank 27 $A906 / $A931). One who says no speaks for himself.
      // Only one who joins has the picture's whole story; one who says no opens his door, and coin or nothing is the road.
      await spend({ ...res, books: run.books, msg: `${before}${res.msg}`, part: res.joined != null ? undefined : res.refused != null ? 5 : 'attempt' }, cid, undefined, res.joined != null ? null
        : res.refused != null ? { title: actName(act), text: t('act.search_refused_voice'), who: res.refused, mood: 'calm' }
        : res.nothing ? { title: actName(act), text: t('act.search_none_voice'), who: id, mood: 'grief' }
        : { title: actName(act), text: t('act.search_found_voice', { msg: res.msg }), who: id, mood: 'joy' });
      if (res.joined != null) await message(t('act.joined_title'), `${before}${res.msg}`, res.joined, 'joy');
      return;
    }
    case 'save': {
      const n = await pickSlot('save', G.saves(), g.slot); if (!n) return;
      const ok = writeRecord(n);
      return spend({ ok, noBook: !!g.freeSave, msg: ok ? t('act.saved', { slot: recordName(n) }) : t('act.save_failed') }, cid);
    }
    case 'quick_save': {
      const token = G.quickToken();
      if (token === undefined) return toast(t('act.save_unavailable'), 3500);
      const previous = G.loadQuick();
      const other = !!token && (!previous?.quickId || G.restored(previous) || !g.quickId || previous.quickId !== g.quickId);
      const free = !!g.freeSave, lastBook = !free && g.books === 1;
      const explainCost = !free && !quickCostExplained;
      if (other || lastBook || explainCost) {
        const old = previous && !G.restored(previous) ? t('act.quick_other', { line: recordLine(previous), when: stamp(previous.savedAt) }) : t('act.quick_broken');
        const cost = free ? t('act.quick_free') : t(lastBook ? 'act.quick_cost_last' : 'act.quick_cost');
        if (!(await confirmBox(t('act.quick_title'), t('act.quick_confirm', { old: other ? old : '', cost })))) return;
      }
      const snapshot = { ...g, freeSave: free, books: g.books - (free ? 0 : 1) };
      const result = await G.saveQuickChecked(snapshot, token);
      if (result === 'changed') return toast(t('act.quick_changed'), 3500);
      if (result === 'busy') return toast(t('act.quick_busy'), 3500);
      if (result === 'unavailable') return toast(t('act.quick_unavailable'), 3500);
      const ok = result === 'saved';
      if (ok) { g.quickId = snapshot.quickId; quickCostExplained = true; }
      return spend({ ok, noBook: free, plain: true, msg: ok ? t(free ? 'act.quick_saved_free' : 'act.quick_saved') : t('act.save_failed') }, cid);
    }
    case 'march': return expedition(cid);
    case 'conscript': {
      const max = G.conscriptMax(c); if (!max) return toast(t('act.conscript_cannot'));
      // The shortfall stands above the slider, which starts on it (rounded up to a hundred) when there is one.
      const { cap, have, need } = G.conscriptNeed(g, c), want = Math.ceil(need / 100);
      const limit = want > max ? t('act.conscript_limit', { n: max * 100, why: t(max * 100 + c.reserve >= 10000 ? 'act.conscript_limit_reserve' : 'act.conscript_limit_gold') }) : '';
      const short = tn(need ? 'act.conscript_need' : 'act.conscript_enough', c.officers.length, { cap, have, reserve: c.reserve, need, limit });
      // The price and where the men go stand by the amount; 每将1000 is told in 分兵, where it applies.
      const v = await sliders(actName(act), [{ key: 'n', label: t('act.conscript_label'), min: 1, max, value: need ? Math.min(max, want) : Math.min(max, 5), unit: t('act.conscript_unit') }], { note: short }); if (!v) return;
      await spend(G.conscript(g, cid, v.n), cid); return troopsDialog(cid);
    }
    case 'troops': return troopsDialog(cid);
    case 'scout': {
      if (!(await sure(act, t('act.scout_confirm')))) return;
      await spend({ ok: true, msg: t('act.scout_start'), quiet: true }, cid);
      const look = (target) => {
        if (g.cities[target].faction !== g.player && g.cities[target].faction !== NONE) { g.scouted ||= {}; g.scouted[target] = g.year * 12 + g.month; }
        sel = target; strategy.select(target); hud();
      };
      const askEnd = () => confirmBox(t('act.scout_end'), t('act.scout_end_confirm'));
      // Off the phone the city panel on the left is the report: one pick shows a city there, the picker stays up for the next
      // (霸王之王@devblog, 2026-11-25: a window repeating the panel's numbers and officers covered the map). The phone keeps its
      // window, its city panel being folded away while a city is picked (phone.css).
      if (!PHONE) {
        await pickCityMap(t('act.scouting'), g.cities.map((x) => x.id), undefined, { list: false, note: t('act.scout_note'),
          session: { end: t('act.scout_end'), esc: askEnd, keep: '.citypanel', pick: (x, note) => { look(x); note(t('act.scout_city_note', { city: cityName(x) })); } } });
        hud(); return; // the panel without its 侦察中
      }
      while (true) {
        const target = await pickCityMap(t('act.scout_where'), g.cities.map((x) => x.id), undefined, { list: false });
        if (target == null) {
          if (await askEnd()) return;
          continue;
        }
        look(target);
        if (!(await scoutCity(target))) return;
      }
    }
    case 'appoint': {
      const id = await executor(c, t('act.appoint_who')); if (id == null) return;
      return spend(G.appoint(g, cid, id), cid);
    }
    case 'transport': {
      const dests = near((n) => n.faction === g.player); if (!dests.length) return toast(t('act.transport_none'));
      const to = await pickCityMap(t('act.transport_where'), dests, undefined, { list: false }); if (to == null) return;
      const b = g.cities[to];
      const v = await sliders(actName(act), [{ key: 'gold', label: t('act.gold'), min: 0, max: Math.min(c.gold, 9999 - b.gold), step: 10 }, { key: 'rice', label: t('act.rice'), min: 0, max: Math.min(c.rice, 9999 - b.rice), step: 10 }, { key: 't', label: t('act.treasure'), min: 0, max: Math.min(c.treasure, 99 - b.treasure) }], { validate: (x) => x.gold + x.rice + x.t > 0 }); if (!v) return;
      return spend(G.transport(g, cid, to, v.gold, v.rice, v.t), cid);
    }
    case 'reward': {
      // Only those below 90 are listed: no one higher can be rewarded (poacherg@bilibili).
      const low = c.officers.filter((x) => g.officers[x].loyalty < 90); if (!low.length) return toast(t('act.reward_needless'));
      const id = await executor(c, t('act.reward_who'), low); if (id == null) return;
      const kind = await modal(actName(act), (close) => [h('div', { class: 'cities' }, h('button', { class: 'btn', disabled: c.gold < 10, onclick: () => close('gold') }, t('act.reward_gold')), h('button', { class: 'btn', disabled: c.treasure < 1, onclick: () => close('t') }, t('act.reward_treasure')))]); if (!kind) return;
      const treasure = kind === 't';
      const v = treasure ? { gold: 0 } : await sliders(t('act.reward_gold'), [{ key: 'gold', label: t('act.gold'), min: 10, max: Math.min(100, Math.floor(c.gold / 10) * 10), step: 10, value: 50 }], c.gold < 20 ? { note: t('act.reward_gold_note') } : {}); if (!v) return;
      const gift = treasure ? t('act.gift_treasure') : t('act.gold_n', { n: v.gold });
      // Who else is below 90 (a ruler is never rewarded): the same gift to each, once or until 90.
      const pool = c.officers.filter((x) => x !== id && !G.isRuler(g, x) && g.officers[x].loyalty < 90);
      const run = await confirmBatch(t(treasure ? 'act.reward_treasure' : 'act.reward_gold'), id, { pool, tag: (x) => t('act.tag_loyalty', { n: g.officers[x].loyalty }), until: t('act.reward_until'),
        plan: (ids, until) => { const n = ids.reduce((a, x) => a + Math.min(g.books, B.rewardNeed(g, cid, x, { gold: v.gold, treasure, until })), 0); return treasure ? { books: n, treasure: n } : { books: n, gold: n * v.gold }; },
        what: (ids, until) => (ids.length === 1 && !until ? t('act.reward_what', { gift, who: name(id) }) : t(until ? 'act.reward_what_until' : 'act.reward_what_each', { who: ids.map(name).join(t('act.sep')), gift })) });
      if (!run) return;
      const res = B.rewardRun(g, cid, run.ids, { gold: v.gold, treasure, until: run.until });
      return spend(res, cid, undefined, { title: actName(act), who: res?.lines?.[0]?.id ?? id, mood: 'joy' }); // the one rewarded, 喜 (bank 27 $BD4C)
    }
    case 'alms': {
      const v = await sliders(actName(act), [{ key: 'gold', label: t('act.gold'), min: 0, max: Math.min(100, Math.floor(c.gold / 10) * 10), step: 10 }, { key: 'rice', label: t('act.rice'), min: 0, max: Math.min(100, Math.floor(c.rice / 10) * 10), step: 10 }], { note: t('act.alms_note'), validate: (x) => x.gold + x.rice > 0 }); if (!v) return;
      const each = [v.gold && t('act.gold_n', { n: v.gold }), v.rice && t('act.rice_n', { n: v.rice })].filter(Boolean).join(t('act.sep'));
      const max = Math.min(v.gold ? Math.floor(c.gold / v.gold) : Infinity, v.rice ? Math.floor(c.rice / v.rice) : Infinity);
      const n = await confirmCount(act, max, (k) => (k === 1 ? t('act.alms_once', { each }) : t('act.alms_many', { n: k, each }))); if (!n) return;
      return spend(B.charityRun(g, cid, v.gold, v.rice, n), cid);
    }
    case 'buy_rice': case 'sell_rice': {
      const [sell, buy] = D.cities[cid].rice_rate, buying = act === 'buy_rice';
      if (!f.market || !(buying ? buy : sell)) return toast(t('act.no_market'));
      const max = buying ? Math.min(Math.ceil((c.gold * buy) / 100), 9999 - c.rice) : c.rice;
      const v = await sliders(actName(act), [{ key: 'q', label: t('act.rice'), min: 1, max, step: 1, value: Math.min(max, 100) }], { note: buying ? t('act.buy_rice_rate', { n: buy }) : t('act.sell_rice_rate', { n: sell }) }); if (!v) return;
      return spend(buying ? G.buyRice(g, cid, v.q) : G.sellRice(g, cid, v.q), cid);
    }
    case 'sell_treasure': {
      if (!c.treasure) return toast(t('act.no_treasure'));
      const v = await sliders(actName(act), [{ key: 'n', label: t('act.pieces'), min: 1, max: c.treasure }], { note: t('act.sell_treasure_rate') }); if (!v) return;
      return spend(G.sellTreasure(g, cid, v.n), cid);
    }
    case 'hospital': {
      if (!f.hospital) return toast(t('act.no_hospital'));
      const hurt = c.officers.filter((id) => g.officers[id].hp < G.maxHp(g.officers[id])); if (!hurt.length) return toast(t('act.no_wounded'));
      const who = await executor(c, t('act.hospital_who'), hurt); if (who == null) return;
      const hp = (id) => t('act.tag_hp', { hp: g.officers[id].hp, max: G.maxHp(g.officers[id]) });
      const run = await confirmBatch(act, who, { pool: hurt.filter((id) => id !== who), tag: hp, until: t('act.hospital_until'),
        plan: (ids, until) => { const n = ids.reduce((a, id) => a + B.healNeed(g, id, until), 0); return { books: n, gold: 50 * n }; },
        what: (ids, until) => (ids.length === 1 && !until ? t('act.hospital_what', { who: name(who) }) : t(until ? 'act.hospital_what_until' : 'act.hospital_what_each', { who: ids.map(name).join(t('act.sep')) })) });
      if (!run) return;
      return spend(B.healRun(g, cid, run.ids, { until: run.until }), cid);
    }
    case 'school': {
      if (g.noStudy) return toast(`<em>${t('rules.no_study')}</em>`);
      if (!f.school) return toast(t('act.no_school'));
      const ok = c.officers.filter((id) => g.officers[id].int < 80); if (!ok.length) return toast(t('act.no_student'));
      const who = await executor(c, t('act.school_who'), ok); if (who == null) return;
      const run = await confirmBatch(act, who, { pool: ok.filter((id) => id !== who), tag: (id) => t('act.tag_int', { n: g.officers[id].int }), until: t('act.school_until'),
        plan: (ids, until) => ids.map((id) => B.studyNeed(g, id, until)).reduce((a, x) => ({ books: a.books + x.n, gold: a.gold + x.gold }), { books: 0, gold: 0 }),
        what: (ids, until) => (ids.length === 1 && !until ? t('act.school_what', { who: name(who), fee: G.studyFee(g.officers[who].int)[0] })
          : t(until ? 'act.school_what_until' : 'act.school_what_each', { who: ids.map(name).join(t('act.sep')) })) });
      if (!run) return;
      return spend(B.studyRun(g, cid, run.ids, { until: run.until }), cid);
    }
    case 'alliance': {
      const facs = g.factions.filter((x) => x.ruler != null && x.id !== g.player).map((x) => x.id);
      const ally = (x) => g.factions[g.player].alliance[x];
      const target = await modal(t('diplomacy.pick_house'), (close) => [h('div', { class: 'cities' }, ...facs.map((x) => h('button', { class: 'btn', onclick: () => close(x) }, h('i', { class: 'dot', style: { background: colorOf(x), display: 'inline-block', width: '8px', height: '8px', borderRadius: '50%', marginRight: '6px' } }), tn(ally(x) ? 'diplomacy.house_allied' : 'diplomacy.house_free', G.citiesOf(g, x).length, { house: factionName(x), months: ally(x) }))))]);
      if (target == null) return;
      // An ally: the original goes straight to the book's 是/否 (bank 28 $CD0A), no envoy.
      if (ally(target)) {
        if (!(await sure(t('diplomacy.break_title'), tn('diplomacy.break_confirm', ally(target), { house: factionName(target) })))) return;
        return spend(G.breakAlliance(g, g.player, target), cid);
      }
      const id = await executor(c, t('diplomacy.envoy_who')); if (id == null) return;
      if (!(await sure(act, t('diplomacy.envoy_confirm', { who: name(id), house: factionName(target) })))) return;
      const res = G.allianceOffer(g, cid, id, target);
      // The envoy reports a refusal with 忧 (bank 28 $CE35).
      // The picture stops at the letter: terms come next, and the treaty is sealed only when they are paid.
      await spend({ ...res, part: 'attempt' }, cid, undefined, res.quote != null ? null : { title: actName(act), text: t('diplomacy.refused', { house: factionName(target) }), who: id, mood: 'grief' });
      if (res.quote != null) {
        const pay = await confirmBox(actName(act), t(res.kind === 'gold' ? 'diplomacy.terms_gold' : 'diplomacy.terms_rice', { house: factionName(target), n: res.quote, have: res.kind === 'gold' ? c.gold : c.rice }));
        if (pay) { const done = G.payAlliance(g, cid, target, res.kind, res.quote); if (done.ok) await playVignette({ scene: 'ally', caption: t('diplomacy.sealing', { house: factionName(target) }), audio, part: 'after' }); await spend(done, cid, undefined, done.ok ? { title: actName(act), text: t('diplomacy.sealed', { house: factionName(target) }), who: id, mood: 'joy' } : null); } // the picture only names the pact; the window after it tells that it stands (#593)
      }
      return;
    }
    case 'lure': case 'sow': {
      const lure = act === 'lure';
      const tid = await pickEnemyOfficer(act, cid); if (tid == null) return;
      const id = await executor(c, t('diplomacy.agent_who')); if (id == null) return;
      const deed = t(lure ? 'diplomacy.lure_deed' : 'diplomacy.sow_deed', { who: name(id), target: name(tid) });
      const n = await confirmCount(act, g.books, (k) => (k === 1 ? t('diplomacy.deed_once', { deed })
        : t(lure ? 'diplomacy.lure_many' : 'diplomacy.sow_many', { deed, n: k }))); if (!n) return;
      const res = lure ? B.lureRun(g, cid, id, tid, n) : B.sowRun(g, id, tid, n);
      // The one sent reports: failed, 忧; 离间 took, 喜 (bank 28 $D0C5 / $D0BD).
      await spend(res, cid, undefined, !res.ok || res.joined != null ? null
        : res.failed ? { title: actName(act), text: n > 1 ? t('diplomacy.failed_many', { msg: res.msg }) : t('diplomacy.failed'), who: id, mood: 'grief' }
        : { title: actName(act), text: t('diplomacy.sow_took', { target: name(tid), msg: res.msg }), who: id, mood: 'joy' });
      if (res.joined != null) await message(t('diplomacy.lure_success'), res.msg, res.joined, 'joy');
      return;
    }
    case 'smithy': {
      if (!f.weapons) return toast(t('act.no_smithy'));
      // Each one's weapon and armour stand in the list, so the buyer sees who needs what (feedback R08, 2026-11-02).
      const gear = (eq, k, stat) => h('span', { class: 'gearcell' }, eq ? [equipIcon(eq.id) ? h('img', { class: 'eqi', src: equipIcon(eq.id), alt: '' }) : null, `${G.equipName(eq.id)} ${stat}+${eq[k]}`] : '—');
      const cols = [[t('act.col_weapon'), (o) => D.equipment[o.weapon]?.atk ?? 0, (o) => gear(D.equipment[o.weapon], 'atk', t('act.stat_atk'))],
        [t('act.col_armor'), (o) => D.equipment[24 + o.armor]?.dfn ?? 0, (o) => gear(D.equipment[24 + o.armor], 'dfn', t('act.stat_def'))]];
      const ids = await pickOfficers(g, t('act.smithy_who'), c.officers, { cols }); if (!ids?.length) return;
      const id = ids[0], item = await equipShop(id, D.cities[cid].shop, { gold: c.gold, purse: t('act.city_gold'), block: (e) => G.equipBlock(g, id, e) });
      if (item == null) return;
      if (!(await sure(act, t('act.smithy_confirm', { who: name(id), item: G.equipName(item), price: D.equipment[item].price })))) return;
      return spend(G.buyEquip(g, cid, id, item), cid);
    }
  }
}

function troopsDialog(cid) {
  const c = g.cities[cid];
  return modal(actName('troops'), (close) => {
    const list = h('div', {}), top = h('p', { class: 'hint' });
    const draw = () => {
      top.innerHTML = t('act.troops_head', { n: c.reserve });
      list.replaceChildren(...c.officers.map((id) => h('div', { class: 'row' },
        h('span', { style: { minWidth: '80px', fontWeight: 600 } }, name(id)),
        h('button', { class: 'btn', onclick: () => { G.assignTroops(g, cid, id, -1); draw(); } }, '−100'),
        h('span', { class: 'val' }, g.officers[id].soldiers),
        h('button', { class: 'btn', onclick: () => { G.assignTroops(g, cid, id, 1); draw(); } }, '+100'),
        h('button', { class: 'btn', onclick: () => { for (let k = 0; k < 10; k++) G.assignTroops(g, cid, id, 1); draw(); } }, t('act.troops_fill')),
        // 清空 (82游戏电影圈的TONY老师@devblog #816): 补满's mirror, the same −100 steps until none is left; the 10000
        // reserve cap can stop it short, as it stops −100.
        h('button', { class: 'btn', title: t('act.troops_clear_tip'), onclick: () => { for (let k = 0; k < 11; k++) G.assignTroops(g, cid, id, -1); draw(); } }, t('act.troops_clear')),
        h('small', { class: 'hint' }, t('act.troops_row', { army: G.armyName(g.officers[id].army), war: g.officers[id].war })))));
    };
    draw();
    return [top, list, h('div', { class: 'foot' }, h('button', { class: 'btn primary', onclick: () => { close(true); strategy.refresh(g); hud(); } }, t('act.done')))];
  });
}

async function expedition(cid) {
  const c = g.cities[cid];
  const targets = G.roads(cid).filter((n) => g.cities[n].faction !== g.player);
  if (!targets.length) return toast(t('sortie.no_target'));
  // the owner alone: a rival's officer count is for 侦察 to find out (citytags.js tagHtml)
  const to = await pickCityMap(t('sortie.where'), targets, (n) => (g.cities[n].faction === NONE ? t('sortie.empty_city') : factionName(g.cities[n].faction)), { list: false });
  if (to == null) return;
  const dest = g.cities[to];
  if (dest.faction !== NONE && g.factions[g.player].alliance[dest.faction] > 0) return toast(t('sortie.allied'), 4000);
  const ids = await pickOfficers(g, t('sortie.who', { city: cityName(to) }), c.officers, { max: Math.min(10, c.officers.length),
    summary: (sel) => { const troops = (ids) => ids.reduce((a, id) => a + g.officers[id].soldiers, 0), stay = c.officers.filter((id) => !sel.includes(id));
      return t('sortie.summary', { troops: troops(sel), stay: stay.length ? tn('sortie.stay', stay.length, { troops: troops(stay) }) : t('sortie.stay_none') }); } });
  if (!ids?.length) return;
  // The original skips this choice when one officer goes, or when the first chosen in roster order is the
  // ruler (`bank27:$B1E3`): a ruler who takes the field commands it himself.
  const lead = c.officers.find((id) => ids.includes(id)), byRuler = ids.length > 1 && G.isRuler(g, lead);
  const cmd = ids.length === 1 || byRuler ? lead : (await pickOfficers(g, t('sortie.commander'), ids))?.[0];
  if (cmd == null) return;
  const v = await sliders(t('sortie.supplies'), [{ key: 'gold', label: t('act.gold'), min: 0, max: c.gold, step: 10, value: Math.min(c.gold, 100) }, { key: 'rice', label: t('act.rice'), min: 0, max: c.rice, step: 10, value: Math.min(c.rice, ids.length * 150) }],
    { note: t('sortie.supplies_note'), ok: actName('march'),
      live: (x) => { const per = Math.floor((ids.reduce((a, id) => a + g.officers[id].soldiers, 0) * 4) / 1000), days = per ? Math.floor(x.rice / per) : Infinity;
        const span = `<b class="${days < 10 ? 'bad' : days < 30 ? 'warn' : 'good'}">${days >= 30 ? t('sortie.days_30') : tn('sortie.days', days)}</b>`;
        return t('sortie.upkeep', { per, days: span, gold: c.gold - x.gold, rice: c.rice - x.rice }); } });
  if (!v) return;
  // Its 命令演出 (82游戏电影圈的TONY老师@devblog #818): the army marches out of the gate, with 出阵's phrase from the
  // picture's first frame. The original plays that phrase at the commit (`$B263`), before it tells an empty city from a
  // war, so both get the picture; it shows only the march, never how the war goes. With pictures off the phrase plays at once.
  // No result is typed after it: the commander's window (or 占领's banner) tells where the army goes.
  const cue = () => audio.cue('cue-sortie');
  commandDock.hide?.();
  if (!(await cmdVignette(null, cid, undefined, cue))) cue();
  g.books--; hud();
  addLog(tn(byRuler ? 'sortie.log_ruler' : 'sortie.log', ids.length, { who: name(cmd), city: cityName(to) }));
  if (dest.faction === NONE && !dest.officers.length) {
    occupyEmpty(g, { from: cid, to, ids, gold: v.gold, rice: v.rice });
    strategy.refresh(g); sel = to; strategy.select(to);
    await banner(t('sortie.taken', { city: cityName(to) }), colorOf(g.player));
    addLog(t('sortie.taken_log', { city: cityName(to) }));
    hud();
    return;
  }
  // The original shows the commander's angry face as the army marches (expression selector 2).
  await message(actName('march'), tn('sortie.advance', ids.length, { who: name(cmd), city: cityName(to) }), cmd, 'angry');
  const w = setupWar(g, { from: cid, to, ids, commander: cmd, gold: v.gold, rice: v.rice });
  await fieldWar(w, 'att');
}

// ---------- Field war ----------
// Which war map this battle is on: the 低 preset (or ?flat) opens it on the flat painted map, chosen once as it opens, so a
// change of 画质 mid-battle only decides the next war. The war bar and 系统 menu say so (feedback F02, 2026-11-02:
// players upgraded, kept 低 from before, and took the flat map for the new version missing its 3D board).
// Since 2026-11-13 the 系统 menu's 战场 row (quality.js warView) can hold the war map flat or 3D whatever the 画质 (晚风和远方丶@bilibili).
let warFlat = false, flatToldThisRun = false;
const warViewLabel = () => (warFlat ? t('warui.flat') : '3D');
const mapLabel = () => (mapKind() === 'flat' ? t('warui.flat') : '3D');
// Each row is its label, a space and its value; syncQualityRows finds the row by its data-row (sysButtons).
const qualityText = () => `${t('warui.quality_row')} ${quality.label}`;
const warViewText = () => `${t('warui.view_row')} ${warView.label}${warView.value === 'auto' ? t('warui.view_row_auto', { v: nextWarLabel() }) : ''}${inWar() ? t('warui.view_row_now', { v: warViewLabel() }) : ''}`;
const nextWarFlat = () => PIN_FLAT || warView.flat(quality.level);
const nextWarLabel = () => (nextWarFlat() ? t('warui.flat') : '3D');
// The 画质 row changes what 随画质 means, and the war bar's notice changes the 战场 row: an open menu follows both.
function syncQualityRows() {
  for (const b of $$('.sysmenu-list [data-row=quality]')) b.textContent = qualityText();
  for (const b of $$('.sysmenu-list [data-row=war-view]')) b.textContent = warViewText();
}
function flatInfo() {
  const pinned = warView.value === 'flat', next3d = !nextWarFlat();
  return modal(t('warui.flat_title'), (close) => [
    h('p', {}, pinned ? t('warui.flat_info_pinned') : t('warui.flat_info_auto')),
    h('p', { html: next3d ? t('warui.flat_info_next3d') : t('warui.flat_info_how3d') }),
    h('div', { class: 'foot' },
      h('button', { class: 'btn', onclick: () => close() }, t('warui.close')),
      next3d || PIN_FLAT ? null : h('button', { class: 'btn primary', onclick: () => { warView.set('3d'); syncQualityRows(); toast(t('warui.flat_set3d_toast'), 3000); close(); } }, t('warui.flat_set3d')))]);
}
// ---------- 战场中断 (src/core/suspend.js) ----------
// The war being fought, as 中断 needs it: its war, the player's side, the ledger's opening soldiers, what follows it and its field.
let warCtx = null;
function suspendBlocked() {
  if (!warCtx || !war || !inWar()) return t('warui.suspend_no');
  if (war.st.deploying) return t('warui.suspend_deploying');
  if (mode !== war) return t('warui.suspend_melee');
  if (!war.myTurn) return t('warui.suspend_enemy_turn');
  if (war.st.busy || mapPick || blocking()) return t('warui.suspend_busy');
  return null;
}
async function suspendWar() {
  const why = suspendBlocked(); if (why) return toast(`<em>${why}</em>`, 3000);
  const { w, field } = warCtx, held = peekSuspend();
  const ok = await modal(t('warui.suspend_title'), (close) => [
    h('p', {}, t('warui.suspend_save', { city: cityName(w.city), day: field.day })),
    h('p', { class: 'hint' }, t('warui.suspend_hint')),
    held ? h('p', { class: 'hint' }, t('warui.suspend_replace', { city: cityName(held.war.city), day: held.field.day })) : null,
    h('div', { class: 'foot' }, h('button', { class: 'btn', onclick: () => close(false) }, t('warui.cancel')), h('button', { class: 'btn primary', onclick: () => close(true) }, t('warui.suspend_go')))]);
  if (!ok) return;
  const still = suspendBlocked(); if (still) return toast(`<em>${still}</em>`, 3000);
  const result = await withSuspendLock(() => {
    if (warCtx?.w !== w || warCtx?.field !== field || suspendBlocked()) return 'busy';
    if (JSON.stringify(peekSuspend()) !== JSON.stringify(held)) return 'changed';
    return suspend(g, warCtx.w, warCtx.field, { ...warCtx, yaw: war.yaw }) ? 'saved' : 'failed';
  }, { legacyFallback: true });
  if (result === 'busy') return toast(t('warui.suspend_state_changed'), 3500);
  if (result === 'changed') return toast(t('warui.suspend_changed'), 3500);
  if (result !== 'saved') return toast(t('warui.suspend_failed'), 3500);
  try { sessionStorage.setItem('hd2d-title-seen', '1'); } catch {}
  await fade(true); location.reload();
}
// The suspended war taken up from the title (begin): the war, then what came after it in the unbroken game. An attack of the
// player's returns to the player's turn (G.run), as runCommand would; an AI attack finishes that AI's turn (ai.js aiDomestic)
// and the month goes on from the next faction.
async function resumeWar(rec) {
  await fieldWar(rec.war, rec.side, { field: rec.field, start: rec.start, after: rec.after, yaw: rec.yaw });
  if (g.over || G.citiesOf(g, g.player).length === 30) return;
  if (rec.after.kind === 'def') { aiDomestic(g, rec.after.faction, rec.after.pts); g.books = 0; strategy.refresh(g); hud(); }
  else if (g.books <= 0) await banner(t('warui.books_out'), colorOf(g.player));
}
// Before a new game or a record replaces it: a suspended war is given up only when the player says so.
async function leaveSuspend() {
  const s = peekSuspend(); if (!s) return true;
  const yes = await confirmBox(t('warui.drop_suspend_title'), t('warui.drop_suspend_text', { city: cityName(s.war.city), day: s.field.day }));
  if (!yes) return false;
  const result = await withSuspendLock(() => {
    if (JSON.stringify(peekSuspend()) !== JSON.stringify(s)) return 'changed';
    dropSuspend(); return peekSuspend() ? 'failed' : 'dropped';
  }, { legacyFallback: true });
  if (result === 'changed') toast(t('warui.drop_suspend_changed'), 3500);
  else if (result !== 'dropped') toast(t('warui.drop_suspend_failed'), 3500);
  return result === 'dropped';
}
// opts.after: what follows once the war is settled, kept for 中断 (suspendWar). opts.field / opts.start: a suspended war
// taken up again (resumeWar), its field and the soldiers each general opened it with (the result's ledger).
async function fieldWar(w, humanSide, { after = { kind: humanSide === 'att' ? 'att' : 'def', faction: w.attacker, pts: 0 }, field: snap = null, start: start0 = null, yaw = null } = {}) {
  await fade(true);
  document.body.dataset.screen = 'war'; clear();
  const start = start0 ?? Object.fromEntries([...w.att.ids, ...w.def.ids].map((id) => [id, g.officers[id].soldiers]));
  const field = snap ? Field.restore(g, w, snap) : new Field(g, w, humanSide);
  warCtx = { w, side: humanSide, start, after, field };
  strategy.setSeason(g.month, true); // the shared season uniforms on this month before the battle scenes read them
  const ui = warUi(field);
  await loadOfficerMarch(field.units.map((u) => u.id));
  await loadWarGround(g.month, w.city).catch((e) => console.warn('war ground', e)); // painted materials (src/warplate.js)
  warFlat = nextWarFlat();
  war = createWarView({ T, audio, ui, sprites, flat: warFlat, yaw, onSkirmish: (a, d, res, terrain) => cutIn(field, a, d, res, terrain) }, field);
  warNav?.dispose(); warNav = war.flat ? null : createWarNav(war, document.body); // on <body>: a HUD redraw clears #ui
  warRoster?.dispose(); warRoster = createWarRoster(war, document.body, { blocking: () => blocking() || dialogOpen() });
  await prewarm(war); // under the fade
  terrainPinned = false; terrainView(); // each battle opens with its generals shown
  // The 威胁 pin as the player left it (src/prefs.js), on the 3D map, where its button is: the flat map has only R held (and a
  // pad's Y), so a pin brought over from 3D would stay up there with no button to put it away.
  threatPinned = !war.flat && readFlag(PREF.threat); threatHeld = false; threatView();
  setMode(war); audio.playBgm('bgm-battle');
  await fade(false);
  await banner(snap ? t('warui.battle_day', { city: cityName(w.city), day: field.day }) : t('warui.battle', { city: cityName(w.city) }), colorOf(w.attacker));
  // The first war of this browser says where the controls are told (feedback R11, 2026-11-02).
  // The first flat war of a run says why it is flat, after the controls notice if both are due (one toast shows at a time).
  let helpFirst = false;
  try { if (!localStorage.getItem('hd2d-war-help')) { localStorage.setItem('hd2d-war-help', '1'); helpFirst = true; toast(pad.active ? t('warui.help_pad', { l3: padKbd('l3'), view: padKbd('view'), b: padKbd('b') }) : PHONE ? t('warui.help_phone') : t('warui.help_desktop'), 6000); } } catch {}
  if (warFlat && !flatToldThisRun && !PIN_FLAT && !PHONE && warView.value === 'auto') { flatToldThisRun = true; setTimeout(() => document.body.dataset.screen === 'war' && toast(t('warui.flat_why'), 7000), helpFirst ? 6000 : 0); }
  const over = await war.finished;
  warCtx = null; // settled from here on: nothing left to break off
  const res = field.result();
  const before = { att: [...w.att.ids], def: [...w.def.ids] };
  res.placement = await settleMenu(w, res, humanSide); res.placementSide = humanSide;
  const out = resolveWar(g, w, res);
  const win = (over.loser === 'att' ? 'def' : 'att') === humanSide;
  if (win) audio.sfx('sfx-victory');
  audio.playBgm('bgm-result');
  const ledger = (side) => h('div', { class: `ledger ${side === humanSide ? 'me' : 'foe'}` },
    h('h4', {}, h('i', { class: 'dot', style: { background: colorOf(side === 'att' ? w.attacker : w.defender) } }), t('warui.army_of', { house: factionName(side === 'att' ? w.attacker : w.defender) }), h('small', {}, side === humanSide ? t('warui.our_side') : t('warui.foe_side'))),
    // The fallen keep the plain face on either side, not the army's joy or grief (D212).
    ...before[side].map((id) => { const [fate, cls, dead] = warFate(g, w, res, id), now = dead ? 0 : g.officers[id].soldiers, lost = start[id] - now;
      return h('div', { class: 'lrow' }, avatar(id, dead ? 'calm' : side === over.loser ? 'grief' : 'joy'), h('span', { class: 'nm' }, `${id === before[side][0] ? '★' : ''}${name(id)}`),
        h('span', { class: 'tr' }, `${start[id]} → ${now}`, lost > 0 ? h('em', {}, ` −${lost}`) : null), h('span', { class: `fate ${cls}` }, fate)); }));
  await modal('', (close) => [
    h('div', { class: `result ${win ? 'win' : 'lose'}` }, h('h2', {}, win ? t('warui.result_win') : t('warui.result_lose')), h('p', {}, t('warui.result_line', { city: cityName(w.city), day: field.day, why: t(`warui.why_${over.why}`) })),
      h('p', { class: 'result-owner' }, t('warui.result_owner', { city: cityName(w.city), house: factionName(g.cities[w.city].faction) }))),
    h('div', { class: 'ledgers' }, ledger(humanSide), ledger(humanSide === 'att' ? 'def' : 'att')),
    h('div', { class: 'foot' }, h('button', { class: 'btn primary', onclick: () => close(true) }, t('warui.back_to_map')))], { wide: true, label: win ? t('warui.win') : t('warui.lose') });
  await fade(true);
  warNav?.dispose(); warNav = null; warRoster?.dispose(); warRoster = null; war?.dispose?.(); war = null; document.body.dataset.screen = 'strategy'; setMode(strategy);
  strategy.refresh(g); sel = w.city; strategy.select(w.city); strategy.focusCity(w.city); audio.playBgm('bgm-strategy'); hud();
  // No save until the faction check: res.adrift lives only here, and a record taken in between (the phone's autosave
  // on hide, during this fade) would come back with the 下野 ruler still heading his house, for a later check to kill.
  const held = busy; busy = true;
  try { await fade(false); await G.checkFactions(g, io, res.adrift); } finally { busy = held; }
  strategy.refresh(g); hud();
  addLog(t(win ? 'warui.log_win' : 'warui.log_lose', { city: cityName(w.city) }));
  void out;
}

// Post-war settlement (`$CE9E`). A human loser sends each surviving officer (and our prisoners) to one of the
// neighbouring own / ownerless cities or 下野 (never the ruler). A human winner gets the same menu only when
// survivors and prisoners outnumber the battle city's 10 places (`$D2E1`: up to 10 go in directly), with
// the battle city first. With nowhere to go there is no menu: the ruler is lost and the rest scatter (`$CDB8`).
async function settleMenu(w, res, side) {
  const lost = res.loser === side, f = side === 'att' ? w.attacker : w.defender, queue = lost ? loserQueue(res) : winnerQueue(res);
  const opts = lost ? retreatOptions(g, w, f) : [w.city, ...retreatOptions(g, w, f)];
  if (!queue.length || !opts.length || (!lost && queue.length <= 10)) return null;
  const base = Object.fromEntries(opts.map((n) => [n, (n === w.city ? 0 : g.cities[n].officers.length) + res.retreated.filter((x) => x.city === n).length]));
  if (!opts.some((n) => base[n] < 10)) return null; // every road leads to a full city: the no-retreat rule applies
  const pick = {}, used = { ...base };
  const order = [...opts].sort((a, b) => (b === w.city) - (a === w.city) || (b === w.from) - (a === w.from) || (g.cities[b].faction === f) - (g.cities[a].faction === f) || base[a] - base[b]);
  for (const id of queue) { const n = order.find((c) => used[c] < 10); pick[id] = n ?? (G.isRuler(g, id) ? order[0] : 'ronin'); if (n != null) used[n]++; }
  const cmd = lost && res.retreated.find((x) => x.id === w[res.loser].ids[0]);
  const verb = (c) => (c === w.city ? t('warui.settle_enter', { city: cityName(c) }) : t(lost ? 'warui.settle_retreat_to' : 'warui.settle_go_to', { city: cityName(c) }));
  return modal(t('warui.settle_title'), (close) => {
    const sum = h('div', { class: 'settle-sum' }), warn = h('p', { class: 'settle-warn' }), ok = h('button', { class: 'btn primary', onclick: () => close(pick) }, t('warui.ok'));
    const count = () => { const n = { ...base }; for (const v of Object.values(pick)) if (v !== 'ronin') n[v]++; return n; };
    const draw = () => {
      const n = count();
      // A won city needs at least one officer to hold it.
      const bare = !lost && n[w.city] === 0;
      sum.replaceChildren(...opts.map((c) => h('span', { class: n[c] > 10 || (c === w.city && bare) ? 'over' : '' }, `${cityName(c)} ${n[c]}/10`)));
      warn.textContent = bare ? t('warui.settle_need_one', { city: cityName(w.city) }) : opts.some((c) => n[c] > 10) ? t('warui.settle_over') : '';
      ok.disabled = bare || opts.some((c) => n[c] > 10);
    };
    const rows = queue.map((id) => h('div', { class: 'lrow settle' }, avatar(id, lost ? 'grief' : 'joy'),
      h('span', { class: 'nm' }, name(id), G.isRuler(g, id) ? h('em', {}, t('warui.ruler')) : null), h('span', { class: 'tr' }, t('warui.troops_n', { n: g.officers[id].soldiers })),
      h('select', { 'aria-label': t('warui.settle_where', { who: name(id) }), onchange: (e) => { pick[id] = e.target.value === 'ronin' ? 'ronin' : Number(e.target.value); draw(); } },
        ...opts.map((c) => h('option', { value: c, selected: pick[id] === c }, `${verb(c)}${g.cities[c].faction === NONE && c !== w.city ? t('warui.settle_empty_tag') : ''}`)),
        G.isRuler(g, id) ? null : h('option', { value: 'ronin', selected: pick[id] === 'ronin' }, t('warui.ronin')))));
    draw();
    // The 10-a-city cap reads off each city's N/10 below.
    const hint = lost ? `${cmd ? t('warui.settle_cmd_gone', { city: cityName(cmd.city) }) : ''}${t('warui.settle_hint_lost')}` : t('warui.settle_hint_won');
    return [h('p', { class: 'hint' }, hint), h('div', { class: 'ledger me' }, ...rows), sum, h('div', { class: 'foot' }, warn, ok)];
  }, { label: t('warui.settle_title'), forced: true }); // like the original's menu (B does not leave it), only 确定 ends it
}

// 铁铺 / 战场武器店: weapons and armour in their own tables, each with its stat set against what he
// carries now. Resolves to the chosen equipment id, or null.
function equipShop(id, stock, { gold, purse, block, title = t('warui.smithy') }) {
  const eq = stock.map((e) => D.equipment[e]), o = g.officers[id];
  const now = { weapon: D.equipment[o.weapon], armor: D.equipment[24 + o.armor] };
  return modal(title, (close) => [h('p', { class: 'hint' }, t('warui.shop_now', { who: name(id), weapon: now.weapon ? G.equipName(now.weapon.id) : '—', atk: now.weapon?.atk ?? 0, armor: now.armor ? G.equipName(now.armor.id) : '—', dfn: now.armor?.dfn ?? 0, purse, gold })),
    ...[['weapon', t('warui.shop_weapons'), 'atk', t('warui.shop_atk')], ['armor', t('warui.shop_armor'), 'dfn', t('warui.shop_dfn')]].map(([kind, title, k, label]) => {
      const list = eq.filter((e) => e.kind === kind).sort((a, b) => a[k] - b[k]);
      if (!list.length) return null;
      return h('div', { class: 'shop' }, h('h4', {}, title),
        h('div', { class: 'shop-row head' }, h('span', {}, t('warui.shop_col_name')), h('span', {}, label), h('span', {}, t('warui.shop_col_cmp')), h('span', {}, t('warui.shop_col_weight')), h('span', {}, t('warui.shop_col_price')), h('span', {})),
        ...list.map((e) => { const why = block(e.id), dv = e[k] - (now[kind]?.[k] ?? 0);
          return h('button', { class: 'shop-row', disabled: gold < e.price || !!why, title: why || null, onclick: () => close(e.id) },
            h('span', { class: 'nm' }, h('img', { class: 'eqi', src: equipIcon(e.id), alt: '' }), G.equipName(e.id)), h('span', {}, e[k]), h('span', { class: dv > 0 ? 'up' : dv < 0 ? 'down' : '' }, dv > 0 ? `+${dv}` : dv || '—'), h('span', {}, e.weight), h('span', {}, t('warui.gold_n', { n: e.price })), h('small', {}, why || (gold < e.price ? t('warui.shop_no_gold') : ''))); }));
    }),
    h('div', { class: 'foot' }, h('button', { class: 'btn', onclick: () => close(null) }, t('warui.cancel')))], { wide: true });
}

// A three-quarter arc with its arrowhead, turning left (-1) or right (1): the font's ⟲ ⟳ fall back to a glyph too small to read.
const TURN_ICON = (dir) => `<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" style="display:block${dir > 0 ? ';transform:scaleX(-1)' : ''}"><path d="M5.5 9.5A7.5 7.5 0 1 1 6 16.8" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/><path d="M3 4.5 5.5 10l5.6-1.9" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
function warUi(field) {
  const human = field.human;
  return {
    log: (x) => { const box = $('.logbox'); if (box) box.prepend(h('p', { html: x })); if (PHONE) toast(x, 2400); },
    warHud(s) {
      $('.warbar')?.remove();
      root().prepend(h('div', { class: 'panel warbar' },
        h('span', { class: 'day' }, t('warui.bar_day', { city: s.city, day: s.day, max: s.max })),
        h('span', { class: `turn ${s.deploying ? 'deploy' : s.myTurn ? 'mine' : 'theirs'}` }, s.deploying ? t('warui.turn_deploy') : s.myTurn ? t('warui.turn_mine') : t('warui.turn_theirs')),
        h('span', { class: 'side me' }, t('warui.side_me', { name: s.me.name, role: s.me.role }), h('b', {}, s.me.pool), t('warui.bar_stock', { troops: s.me.troops, rice: s.me.rice, gold: s.me.gold })),
        h('span', { class: 'side foe' }, t('warui.side_foe', { name: s.foe.name }), h('b', {}, s.foe.pool), t('warui.bar_stock_foe', { troops: s.foe.troops, rice: s.foe.rice })),
        warFlat ? h('button', { class: 'btn viewmode', title: t('warui.flat_btn_tip'), onclick: flatInfo }, t('warui.flat_title')) : null));
      if (!$('.logbox')) root().append(h('div', { class: 'panel logbox' }), sysButtons());
      $('.wardock')?.remove();
      const act = s.myTurn && !s.deploying;
      root().append(h('div', { class: 'panel wardock' },
        h('button', { class: 'btn', disabled: !act || !s.canUndo, title: t('warui.undo_tip'), 'data-pad': 'x', onclick: () => war?.undo() }, t('warui.undo'), h('kbd', {}, 'Z')),
        // Turning the 3D board (Q / E, or a right drag): a pair riding over the dock's right end, so the dock keeps its width beside the foe's card.
        h('div', { class: 'panel turnpair' },
          // 威胁: with the turn pair, so the dock keeps its width beside the foe's card. The flat map has no pair: there it is R alone.
          h('button', { class: 'btn icon threatbtn', 'aria-pressed': String(threatPinned), title: t('warui.threat_tip'), 'aria-label': t('warui.threat_label'), onclick: () => pinThreat(!threatPinned) }, t('warui.threat_btn'), h('kbd', { class: 'pad-only', 'data-glyph': 'y' })),
          h('button', { class: 'btn icon turnbtn', title: t('warui.turn_left_tip'), 'aria-label': t('warui.turn_left'), html: TURN_ICON(-1), onclick: () => war?.rotate?.(-1) }),
          h('button', { class: 'btn icon turnbtn', title: t('warui.turn_right_tip'), 'aria-label': t('warui.turn_right'), html: TURN_ICON(1), onclick: () => war?.rotate?.(1) })),
        h('button', { class: 'btn terrainbtn', 'aria-pressed': String(terrainPinned), title: t('warui.terrain_tip'), onclick: () => { terrainPinned = !terrainPinned; terrainView(); } }, t('warui.terrain'), h('kbd', { 'data-glyph': 'l3' }, 'T')),
        PHONE ? h('button', { class: 'btn icon cyclebtn', disabled: !act, 'aria-label': t('warui.prev_officer'), onclick: () => keyCycle(-1) }, '‹') : null,
        PHONE ? h('button', { class: 'btn icon cyclebtn', disabled: !act, 'aria-label': t('warui.next_officer'), onclick: () => keyCycle(1) }, '›') : null,
        h('button', { class: 'btn primary', disabled: !act, title: t('warui.end_day_tip'), 'data-pad': 'y-hold', onclick: () => endDay() }, t('warui.end_day'), h('kbd', {}, '⏎'))));
    },
    // two of these make a 计略 when the picture is off: each takes half the original's 3.48 s less the wrap-up
    stratBanner: (n) => banner(n, '#c070ff', paced(ORIGINAL.strategyCast)),
    // the original's 95-frame window after a 计略: what it did, closing by itself (Enter / a click sooner)
    // who / mood: the face the original's window wears (war-view playStrategy); also the 十面埋伏 report.
    // extra: ms at 1× added for a run of several casts told in one window, a line each (src/war/play.js playRun)
    stratResult: (n, text, who = null, mood = 'calm', { extra = 0 } = {}) => message(n, text, who, mood, { auto: paced(ORIGINAL.strategyResult + extra) }),
    // 升级 and the 计略 it opens (messages 4A/4D and 4B, bank13 $C74F): windows the player closes, as the original's wait for a button.
    levelUp: ({ id, to, warFrom, war }) => message(t('warui.levelup_title'), `${t('warui.levelup', { who: name(id), lv: to })}${war > warFrom ? t('warui.levelup_war', { up: war - warFrom, from: warFrom, to: war }) : ''}`, id, 'joy'),
    learnStrategies: ({ id, names }) => message(t('warui.learn_title'), t('warui.learn', { who: name(id), list: names.join(t('warui.list_sep')) }), id, 'joy'),
    deploy(on) {
      $('.deploybtn')?.remove();
      if (on) root().append(h('div', { class: 'panel deploybtn' },
        h('div', {}, h('b', {}, t('warui.deploy')), h('p', { class: 'hint' }, pad.active ? padText((k) => t('warui.deploy_pad', { a: k('a') })) : t('warui.deploy_click'), h('br'), t('warui.deploy_note'))),
        h('button', { class: 'btn primary', 'data-pad': 'y-hold', onclick: () => war?.finishDeploy() }, t('warui.deploy_done'), h('kbd', { class: 'pad-only' }))));
    },
    warUnit(info) {
      const was = document.activeElement?.closest?.('.actpanel') ? document.activeElement.dataset : null; // the row the keys were on
      $('.unitpanel:not(.compare)')?.remove(); $('.unitacts')?.remove();
      if (!info) { panelKey = null; $('.actpanel')?.remove(); return cardBoxTidy(); }
      const { u, o, mine, village, canRetreat, canUndoHim, strategies, recast, deploying, busy, flash, asking, targets, stage, confirm, canAttack } = info;
      const ours = mine && field.turn === human && !deploying;
      // His commands stand in his card, the same place whoever he is and wherever he stands, flat or 3D (D32: they used to stand
      // beside him and dock into the card when no spot was clear). While the field plays a move, attack or 计略 out they stay in
      // place but greyed, so the card does not reflow on every action and a list cannot open on a pool that is about to change.
      // Phone: a move waits for its second tap (src/war/interact.js): his card offers the same answer as buttons.
      const ask = PHONE && stage === 'cmds' && ours && !asking && !busy ? war.st.moveAsk : null;
      let acts = ask ? [
        h('button', { class: 'btn primary movego', onclick: () => { moveTapped = true; war.clickCell(ask.x, ask.y); } }, t('warui.move_ok'), h('small', {}, t('warui.move_cost', { n: ask.spent }))),
        h('button', { class: 'btn', onclick: () => war.cancel() }, t('warui.cancel')),
      ] : stage === 'cmds' && ours && !asking ? [
        // 攻击: the enemies beside him in the panel (one alone is asked about at once); a click on a red cell asks the same.
        canAttack ? h('button', { class: 'btn', 'data-act': 'attack', disabled: !!busy, title: t('warui.attack_tip'), onclick: () => war.openAttacks() }, t('warui.attack')) : null,
        strategies.length ? h('button', { class: 'btn', 'data-act': 'strats', disabled: !!busy, 'aria-haspopup': 'menu', 'data-key': 'f', title: t('warui.strats_tip'), onclick: () => war.openStrategies() }, t('warui.strats'), h('kbd', { class: 'keycap', 'data-label': 'F' })) : null,
        // 再施: the 计略 he cast last, straight to its targets (the one he cast it on first); greyed, with the reason, when it cannot be cast now.
        recast ? h('button', { class: 'btn recast', 'data-act': 'recast', disabled: !!busy || !recast.usable, 'data-key': 'x', title: recast.usable ? t('warui.recast_tip', { s: recast.name, cost: recast.cost }) : t('warui.recast_no', { s: recast.name, why: recast.why || t('warui.cannot_cast') }),
          onclick: () => war.recast() }, t('warui.recast'), h('small', {}, recast.name), h('kbd', { class: 'keycap', 'data-label': 'X' })) : null,
        canUndoHim ? h('button', { class: 'btn', 'data-act': 'undo', disabled: !!busy, title: t('warui.undo_him_tip'), onclick: () => war.undo() }, t('warui.undo_move')) : null,
        canRetreat ? h('button', { class: 'btn', disabled: !!busy, onclick: () => retreatDialog(field, u) }, t('warui.retreat')) : null,
        village === 'hospital' ? (o.hp >= G.maxHp(o, u.id)
          ? h('button', { class: 'btn', disabled: true, title: t('warui.hp_full_tip') }, t('warui.hp_full'))
          : h('button', { class: 'btn', disabled: !!busy, title: t('warui.heal_tip', { hp: o.hp, max: G.maxHp(o, u.id) }), onclick: () => war.service('hospital') }, t('warui.heal'))) : null,
        village === 'weapon_shop' ? h('button', { class: 'btn', disabled: !!busy, onclick: () => warShop(field, u) }, t('warui.weapon_shop')) : null,
        // 米店 buys and sells, as the original's field shop does (bank9 $C0BB states 1 and 2; D30, 2026-11-10). Each asks for the
        // amount with the city's rate and what the side holds; a trade that cannot be made is greyed with the reason.
        ...(village === 'rice_shop' ? (() => {
          const ch = field.chest(human), [sell, buy] = D.cities[field.war.city].rice_rate;
          const canBuy = Math.min(Math.floor((ch.gold * buy) / 100), 9999 - ch.rice), noSell = !ch.rice ? t('warui.rice_out') : ch.gold >= 9999 ? t('warui.chest_full') : '';
          return [
            h('button', { class: 'btn', disabled: !!busy || canBuy < 1, title: canBuy < 1 ? (ch.rice >= 9999 ? t('warui.rice_full') : t('warui.chest_low')) : t('warui.buy_rate', { n: buy }), onclick: async () => {
              const v = await sliders(t('warui.buy_rice'), [{ key: 'q', label: t('warui.rice'), min: 1, max: canBuy, step: 1, value: Math.min(canBuy, 100) }], { note: t('warui.buy_note', { n: buy, gold: ch.gold, rice: ch.rice }) });
              if (v) war.service('rice', v.q);
            } }, t('warui.buy_rice')),
            h('button', { class: 'btn', disabled: !!busy || !!noSell, title: noSell || t('warui.sell_rate', { n: sell }), onclick: async () => {
              const v = await sliders(t('warui.sell_rice'), [{ key: 'q', label: t('warui.rice'), min: 1, max: ch.rice, step: 1, value: Math.min(ch.rice, 100) }], { note: t('warui.sell_note', { n: sell, gold: ch.gold, rice: ch.rice }) });
              if (v) war.service('sell', v.q);
            } }, t('warui.sell_rice')),
          ];
        })() : []),
      ].filter(Boolean) : [];
      // Phone: 攻击, 计略, 再施 and 撤销移动 each keep a slot of their own at the foot of the stack whether or not they can be used now
      // (greyed, with the reason), so the thumb finds each in the same place for every general. What a place offers (退却, 治疗, the
      // shops) and the answer to a move stand in the row above them, which comes and goes without moving the four.
      if (PHONE && stage === 'cmds' && ours && !asking) {
        // Each of the four is found by its data-act (attack / strats / recast / undo, set where it is made above), never by its words.
        const take = (act) => { const i = acts.findIndex((b) => b.dataset?.act === act); return i < 0 ? null : acts.splice(i, 1)[0]; };
        const off = (act, label, why) => h('button', { class: 'btn slot', 'data-act': act, disabled: true, title: why }, label, ask ? null : h('small', {}, why));
        const extra = ask ? [acts[1], acts[0]] : null; // 取消 on the left, 确认移动 under the right thumb
        if (ask) acts = [];
        const slot = (act, label, why) => take(act) ?? off(act, label, why);
        const four = [slot('attack', t('warui.attack'), t('warui.no_foe_near')), slot('strats', t('warui.strats'), strategies.length ? '' : t('warui.no_strats')), slot('recast', t('warui.recast'), t('warui.not_cast_yet')), slot('undo', t('warui.undo_move'), t('warui.not_moved'))];
        for (const b of four) b.classList.add('slot');
        const above = extra ?? acts; // what is left: the place's own commands
        // 确认移动 stood where 退却 (or 治疗 50金) stands once he has moved: a thumb's quick run of taps on it must not run on into
        // that. The place's commands wake a moment after the move has played out.
        if (!ask && !busy && moveTapped) { moveTapped = false; actsHold = performance.now() + 700; }
        // Asleep, a button lets the tap through to the stack under it (src/phone.css), where it does nothing; every such tap keeps
        // the row asleep a little longer (the listener below), so the row wakes only once the thumb has stopped.
        const wake = (b) => { const left = actsHold - performance.now(); if (left > 0) setTimeout(() => wake(b), left); else b.classList.remove('asleep'); };
        if (!ask && (moveTapped || actsHold > performance.now())) for (const b of above) { b.classList.add('asleep'); if (!moveTapped) wake(b); }
        acts = [...(above.length % 2 ? [h('span', { class: 'gap' })] : []), ...above, ...four];
      }
      const picking = stage === 'targets' || stage === 'confirm';
      cardBox().prepend(unitCard({ u, o, field, D, mine, village: village, side: 'left', portrait: figure(u.id), name, expText, equipIcon, flash: !!flash, acts,
        hint: deploying ? (pad.active ? padText((k) => t('warui.place_pad', { a: k('a') })) : t('warui.place_click'))
          // 攻击 and 计略 are chosen and confirmed in the panel at the left, which says the step and holds the buttons, so the card does not
          // repeat it. From the 计略 list through its confirmation the card keeps its hint line, empty but for the step that picks the
          // target (ui.css .hint.keep holds its height): the 3D panel is sized from the card's top, and 施展 must not move between the steps.
          : stage === 'targets' && targets ? t('warui.cast_hint', { s: targets.name }) : picking || stage === 'strats' ? '' : stage === 'attacks' || stage === 'strike' ? null
          : village ? t('warui.at_village', { place: VILLAGE_NAME[village] ?? G.villageName(village) }) : mine && field.turn === human ? (pad.active ? padText((k) => t('warui.cmd_hint_pad', { a: k('a') })) : PHONE ? (ask ? t('warui.cmd_hint_phone_ask') : t('warui.cmd_hint_phone')) : t('warui.cmd_hint')) : mine ? t('warui.enemy_moving') : t('warui.foe_officer') }));
      // On a short window the 计略 steps fold his card to name, bars and gear, so the panel above it has room for its list.
      if (['strats', 'targets', 'confirm', 'attacks', 'strike'].includes(stage) && innerHeight <= 760) $('.unitpanel:not(.compare)')?.classList.add('brief');
      actPanel(info, was);
    },
    // The target the pointer or the pad's cursor is on, lit in the panel's list and scrolled into it (null: none).
    warHot(id) {
      for (const b of $$('.actpanel [data-target].hot')) if (Number(b.dataset.target) !== id) b.classList.remove('hot');
      const b = id == null ? null : $(`.actpanel [data-target="${id}"]`);
      if (b && !b.classList.contains('hot')) { b.classList.add('hot'); b.scrollIntoView({ block: 'nearest' }); }
    },
    // The foe's card beside ours: while one of ours is selected and the pointer is on an enemy, or a 攻击 / 计略
    // is being asked about him. `null` puts it away.
    warCompare(info) {
      $('.unitpanel.compare')?.remove();
      if (!info) return cardBoxTidy();
      const { u, o, village } = info;
      cardBox().append(unitCard({ u, o, field, D, mine: false, village, side: 'right', portrait: figure(u.id), name, expText, equipIcon }));
    },
  };
}

// ---------- The action panel (D32, docs/战场操作与白兵入口优化方案_2026-11-10_D32.md) ----------
// A 计略 is chosen, its target picked and the cast confirmed in one panel at the left edge, the same place whoever casts and
// wherever he stands (feedback D32, kevin@devblog, 仔仔周@devblog: the commands and the target list moved about between his side,
// his card and the top left). On the 3D map it is a column under 系统 that the camera always keeps out of the frame (frameWar's
// left inset); the flat board does not move or shrink for it, so there the panel rises from the strip of cards at the bottom
// (a target it covers can still be taken by name from the list). Head: who, the army's 机动力 (it is the army's, not his own)
// and the step; body: the 计略 or the targets; foot: what will happen and the buttons, which never move with the list's length.
if (PHONE) addEventListener('pointerdown', (e) => { if (performance.now() < actsHold && e.target.closest?.('.unitpanel .acts')) actsHold = performance.now() + 500; }, true);
let moveTapped = false, actsHold = 0; // phone: 确认移动 was tapped; until when the commands in its row stay asleep after the move
let stratArmed = null; // phone: the 计略 whose row was tapped once (its description is up); a second tap picks it
let runClickAt = 0; // when a button of the confirmation's count was last taken (actPanel)
let panelKey = null; // the step on screen: `caster:stage:计略`, to tell a step that has just come up from one redrawn
const panelWidth = () => (innerWidth <= 1200 ? 252 : 288);
function actPanel(info, was) {
  const { u, stage, strategies, targets, confirm, busy, attacks, strike } = info;
  if (!['strats', 'targets', 'confirm', 'attacks', 'strike'].includes(stage) || !war) { $('.actpanel')?.remove(); panelKey = null; return; }
  const f = war.field, pool = f.pool[f.human], S = confirm ?? targets, fighting = stage === 'attacks' || stage === 'strike';
  const key = `${u.id}:${stage}:${S?.id ?? ''}:${(confirm?.t ?? strike?.t)?.id ?? ''}`, fresh = key !== panelKey; panelKey = key;
  // ↑ ↓ walk the rows (Tab still works); a held arrow keeps walking, but never picks.
  const walk = (e) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const l = [...e.currentTarget.closest('.ap-body').querySelectorAll('button:not([disabled])')]; if (l.length < 2) return;
    e.preventDefault(); l[(l.indexOf(e.currentTarget) + (e.key === 'ArrowDown' ? 1 : -1) + l.length) % l.length].focus();
  };
  const back = h('button', { class: 'btn ap-back', disabled: !!busy, onclick: () => war.cancel() }, t('actpanel.back'), h('kbd', { 'data-glyph': 'b' }, 'Esc'));
  // A line of the panel with its figure in bold: the message's <b>…</b> as an element, the rest as text (no markup parsed).
  const rich = (s) => s.split(/<b>(.*?)<\/b>/).map((x, i) => (i % 2 ? h('b', {}, x) : x)).filter((x) => x !== '');
  let body, foot;
  if (stage === 'strats') {
    // Each 计略 with its cost; one he cannot cast now says why in the row itself (not only in a tooltip). The foot tells what the
    // one pointed at or walked to does and where it can be cast.
    const idle0 = t('actpanel.idle'), info2 = h('p', { class: 'hint ap-info' });
    // Phone: there is no pointer to hover with, so the first tap on a 计略 tells what it does (and marks the row) and the second picks
    // it; one that cannot be cast is told the same way, with the reason. stratArmed outlives the panel's redraws.
    if (fresh) stratArmed = null;
    const idle = phoneTouch() ? t('actpanel.idle_phone') : idle0;
    const cannot = (x) => t('actpanel.cannot_now', { why: x.why || t('actpanel.cannot_cast') });
    const tell = (x) => { if (!x) { info2.textContent = idle; return; } const i = STRAT_INFO[x.id]; info2.replaceChildren(h('b', {}, x.name), t('actpanel.does_where', { does: i.does, where: i.where }), x.usable ? (phoneTouch() ? h('i', { class: 'again' }, t('actpanel.tap_again')) : '') : h('em', {}, cannot(x))); };
    // (the second tap of a quick pair is the pick: it does not pass fresh2, which refuses the second click of a double click)
    const arm = (x, e) => {
      stratArmed = x.id;
      for (const b of e.currentTarget.parentNode.children) b.classList.toggle('on', b === e.currentTarget);
      tell(x);
      info2.scrollTop = 0;
    };
    // The row says it short (the foot has the whole reason): no mobility, no target in reach, or his own place. The kind of
    // reason is the field's (whyNotInfo's code); a field without it still tells the mobility from the pool.
    const short = (x) => {
      const code = f.whyNotInfo ? f.whyNotInfo(u, x.id)?.code : pool < x.cost ? 'mobility' : null;
      return code === 'mobility' ? t('actpanel.short_mobility') : code === 'no_target' ? t('actpanel.short_no_target') : x.why || t('actpanel.cannot_cast');
    };
    body = h('div', { class: 'ap-body strats', role: 'menu', 'aria-label': t('actpanel.strats'), onpointerleave: PHONE ? null : () => tell(null) },
      ...strategies.map((x) => h('button', { class: `btn${PHONE && stratArmed === x.id ? ' on' : ''}${PHONE && !x.usable ? ' off' : ''}`, role: 'menuitem', disabled: !!busy || (!PHONE && !x.usable), 'aria-disabled': PHONE && !x.usable ? 'true' : null, 'data-sid': x.id, title: `${STRAT_INFO[x.id].does}\n${t('actpanel.cond', { where: STRAT_INFO[x.id].where })}${x.usable ? '' : `\n${cannot(x)}`}`,
        // (a phone's pad picks at once, as a desktop's: phoneTouch; a 计略 it cannot cast only tells why, its row not being greyed there)
        onclick: (e) => { const taps = phoneTouch(); if ((taps && stratArmed !== x.id) || !x.usable) return arm(x, e); if (taps || fresh2(e)) war.chooseStrategy(x.id); }, onfocus: () => { if (!phoneTouch()) tell(x); }, onkeydown: walk },
      h('span', {}, x.name, x.last ? h('i', { class: 'lasttag' }) : null), h('small', {}, t('actpanel.cost', { n: x.cost })), x.usable ? null : h('em', {}, short(x)))));
    // A greyed button takes no pointer events of its own in every browser, so the list watches the pointer for it.
    tell(PHONE ? strategies.find((x) => x.id === stratArmed) : null);
    if (!PHONE) body.addEventListener('pointermove', (e) => { const b = document.elementFromPoint(e.clientX, e.clientY)?.closest?.('.ap-body.strats .btn'); tell(b ? strategies.find((x) => String(x.id) === b.dataset.sid) : null); });
    foot = h('div', { class: 'ap-foot' }, info2, h('div', { class: 'ap-btns' }, back));
  } else if (fighting) {
    // 攻击 (D32 §6): the enemies beside him, then what the cards do not say and bears on whether to strike: the 白兵's ground (his
    // cell), a castle he holds (he stands in its formation; ours is chosen as ever), whether he is their 总大将, and what is left.
    const tgt = strike?.t ?? null, on = (r) => tgt && r.u === tgt, entering = !!strike?.entering;
    const point = (r) => war?.hoverCell?.({ x: r.u.x, y: r.u.y }, true);
    const reach = (r) => { point(r); if (document.body.dataset.input !== 'mouse') war.keepInView?.(r.u); };
    body = h('div', { class: 'ap-body targets attacks', role: 'group', 'aria-label': t('actpanel.attack_targets') },
      ...(attacks ?? []).map((r) => h('button', { class: `btn${on(r) ? ' on' : ''}`, disabled: !!busy, 'data-target': r.u.id, 'aria-pressed': on(r) ? 'true' : 'false',
        title: on(r) ? t('actpanel.attack_again', { who: name(r.u.id) }) : t('actpanel.attack_tip', { who: name(r.u.id), n: r.o.soldiers, ground: r.ground }),
        onclick: (e) => war.clickCell(r.u.x, r.u.y, e), onpointerenter: () => point(r), onfocus: () => reach(r), onkeydown: walk },
      h('span', {}, `${r.commander ? '★' : ''}${name(r.u.id)}`), h('small', {}, t('actpanel.troops', { n: r.o.soldiers })), h('em', {}, r.ground))));
    // Who strikes whom is the panel's head and step line (张飞 · 命令 › 攻击 › 文丑); on a phone the two figure lines name them again.
    const sum = strike ? [
      // Phone: the foe's card shows his name and bars only (its figures are a hover's on a desktop), so the two are set side by side here.
      ...(PHONE ? [[u, info.o, 'mine'], [tgt, attacks?.find((r) => r.u === tgt)?.o, 'foe']].filter(([, o]) => o).map(([x, o, c]) => h('p', { class: `ap-vs ${c}` }, h('b', {}, name(x.id)), t('actpanel.vs', { war: o.war, int: o.int, lv: o.level, n: o.soldiers, hp: o.hp }))) : []),
      // Every line stays at every size: these are what the cards do not say. (What to press is the button's, ⏎ or the pad's A on it.)
      h('p', {}, t('actpanel.ground'), h('b', {}, strike.ground), strike.castle ? t('actpanel.ground_castle', { who: name(tgt.id) }) : ''),
      strike.commander ? h('p', { class: 'ap-key' }, t('actpanel.foe_commander')) : null,
      h('p', {}, ...rich(tn('actpanel.cost_left', strike.attacks, { cost: strike.cost, left: strike.left }))),
      h('p', { class: 'ap-warn' }, t('actpanel.no_undo')),
    ] : [h('p', {}, ...rich(tn('actpanel.cost_left', Math.max(0, Math.floor((pool - 2) / 2)), { cost: 2, left: pool - 2 }))),
      h('p', { class: 'hint' }, pad.active ? padText((k) => t('actpanel.pick_foe_pad', { a: k('a') })) : t('actpanel.pick_foe'))];
    const idle = PHONE && !strike && !busy && !!attacks?.length;
    const go = h('button', { class: `btn primary ap-go${strike && fresh ? ' arming' : ''}${idle ? ' idle' : ''}`, disabled: !!busy || (!strike && !idle) || entering, 'aria-disabled': idle ? 'true' : null, title: strike ? t('actpanel.go_melee_tip', { who: name(tgt.id) }) : t('actpanel.pick_foe_first'),
      onclick: (e) => (idle ? nudgeTargets(e.currentTarget) : war.commitAttack(e)) }, entering ? t('actpanel.entering') : idle ? t('actpanel.tap_foe_first') : t('actpanel.go_melee'), entering || idle ? null : h('kbd', { 'data-glyph': 'a' }, '⏎'));
    if (strike && fresh) setTimeout(() => go.classList.remove('arming'), GUARD);
    const aim = h('button', { class: 'btn ap-aim', disabled: !!busy, 'data-key': 'l', 'data-pad': 'r3', title: t('actpanel.aim_tip'),
      onclick: () => { const id = Number(document.activeElement?.dataset?.target ?? NaN), r = attacks?.find((x) => x.u.id === id); war.locate(tgt ?? r?.u ?? attacks?.[0]?.u); } }, t('actpanel.aim'), h('kbd', { 'data-label': 'L' }, 'L'));
    foot = h('div', { class: 'ap-foot' }, h('div', { class: 'ap-sum' }, ...sum.filter(Boolean)), h('div', { class: 'ap-btns' }, back, war.flat ? null : aim, go));
  } else {
    const tgt = confirm?.t ?? null, on = (r) => tgt && r.u === tgt;
    const point = (r) => war?.hoverCell?.({ x: r.u.x, y: r.u.y }, true);
    // A row walked to with the keys or the pad brings its general into the clear if he is not (a pointer sweeping the list does not).
    const reach = (r) => { point(r); if (document.body.dataset.input !== 'mouse') war.keepInView?.(r.u); };
    const odds = (r) => `${targets.id === 8 ? t('actpanel.loyalty_n', { n: r.o.loyalty }) : ''}${t('actpanel.chance', { n: r.chance })}`;
    body = targets ? h('div', { class: 'ap-body targets', role: 'group', 'aria-label': t('actpanel.targets_of', { s: targets.name }) },
      ...targets.rows.map((r) => h('button', { class: `btn${on(r) ? ' on' : ''}`, disabled: !!busy, 'data-target': r.u.id, 'data-last': r.last ? '' : null, 'aria-pressed': on(r) ? 'true' : 'false',
        title: on(r) ? t('actpanel.cast_again', { who: name(r.u.id), odds: odds(r) }) : t('actpanel.cast_on', { who: name(r.u.id), s: targets.name, odds: odds(r) }),
        onclick: (e) => war.clickCell(r.u.x, r.u.y, e), onpointerenter: () => point(r), onfocus: () => reach(r), onkeydown: walk },
      h('span', {}, `${r.commander ? '★' : ''}${name(r.u.id)}`, r.last ? h('i', { class: 'lasttag' }) : null), h('small', {}, t('actpanel.troops', { n: r.o.soldiers })), h('em', {}, t('actpanel.hit', { n: r.chance })))))
      : h('div', { class: 'ap-body none' }, h('p', { class: 'hint' }, t('actpanel.ambush_info', { who: name(u.id) })));
    const sum = confirm ? [
      h('p', { class: 'ap-who' }, name(u.id), h('i', {}, '→'), confirm.name, ...(tgt ? [h('i', {}, '→'), name(tgt.id)] : [])),
      tgt ? h('p', {}, ...rich(t('actpanel.confirm_chance', { loyalty: confirm.loyalty != null ? t('actpanel.loyalty_of', { who: name(tgt.id), n: confirm.loyalty }) : '', first: confirm.n > 1 ? t('actpanel.first_time') : '', chance: confirm.chance, note: confirm.n > 1 ? t('actpanel.level_note') : '' }))) : null,
      confirm.max > 1 ? null : h('p', {}, ...rich(tn('actpanel.cost_left', confirm.attacks, { cost: confirm.cost, left: confirm.left }))), // with a count, said under it
      confirm.n > 1 && !confirm.until ? h('p', { class: 'ap-runnote' }, t('actpanel.run_note')) : null,
      h('p', { class: 'ap-does' }, STRAT_INFO[confirm.id].does),
    ] : [h('p', {}, ...rich(tn('actpanel.cost_left', Math.max(0, Math.floor((pool - targets.cost) / 2)), { cost: targets.cost, left: pool - targets.cost }))),
      h('p', { class: 'hint' }, pad.active ? padText((k) => t('actpanel.pick_target_pad', { a: k('a') })) : t('actpanel.pick_target'))];
    // 施展 stands in its place from the start, greyed until a target is picked, so the buttons never move between the steps.
    // Picked, it is held off for a moment (src/commitguard.js): the click or the key that picked the target does not cast.
    // Phone (2026-11-17): the hint above is the line a short screen drops first, and a lone target's row, focused as the list
    // comes up, looks picked already; so before a pick the greyed button says what it waits for and, tapped, lights the list.
    const idle = PHONE && !confirm && !busy && !!targets?.rows.length;
    const go = h('button', { class: `btn primary ap-go${confirm && fresh ? ' arming' : ''}${idle ? ' idle' : ''}`, disabled: !!busy || (!confirm && !idle), 'aria-disabled': idle ? 'true' : null, title: confirm ? t('actpanel.cast_tip', { s: confirm.name }) : t('actpanel.pick_target_first'),
      onclick: (e) => (idle ? nudgeTargets(e.currentTarget) : war.commitCast(e)) }, confirm ? t('actpanel.cast_s', { s: confirm.name }) : idle ? t('actpanel.tap_target_first') : t('actpanel.cast'), idle ? null : h('kbd', { 'data-glyph': 'a' }, '⏎'));
    if (confirm && fresh) setTimeout(() => go.classList.remove('arming'), GUARD);
    // 连续 N 次 (羽之@devblog, 2026-11-18): 1 to the pool ÷ the cost, from 1 every time the question comes up; ← → (the pad's left and
    // right) or − ＋ set it, 最多 jumps to the end. Not for 十面埋伏, nor when the pool holds one cast. Outside the summary, which
    // scrolls on a phone, so the row is always in sight beside the buttons.
    // What the count costs stands under it (at 1, the line the summary has always had), so on a phone, whose summary scrolls, it is in sight.
    const runSum = confirm && confirm.max > 1 ? (confirm.n === 1 ? h('p', { class: 'ap-runsum' }, ...rich(tn('actpanel.cost_left', confirm.attacks, { cost: confirm.cost, left: confirm.left })))
      : confirm.until ? h('p', { class: 'ap-runsum' }, ...rich(t('actpanel.run_until', { max: confirm.cost * confirm.n, left: confirm.left })))
      : h('p', { class: 'ap-runsum' }, ...rich(tn('actpanel.run_total', confirm.attacks, { total: confirm.cost * confirm.n, left: confirm.left })))) : null;
    // The panel grows by this row as the question comes up, so on the flat board (where it rises over the cells) a button of it can
    // come up under the pointer that picked the target: the second click of that double click, or a press from before, must not
    // add a time (src/commitguard.js). A quick run of clicks on the buttons themselves still counts each.
    if (fresh) runClickAt = 0;
    const runClick = (e, f) => { const at = performance.now(), ok = fresh2(e) || (e.detail >= 2 && at - runClickAt < 700); if (!ok) return; runClickAt = at; f(); };
    const run = confirm && confirm.max > 1 ? h('div', { class: 'ap-run', role: 'group', 'aria-label': t('actpanel.run_label') },
      h('span', { class: 'ap-runlabel' }, confirm.until ? t('actpanel.run_max') : t('actpanel.run_repeat')),
      h('button', { class: 'btn', 'data-run': 'less', 'aria-label': t('actpanel.run_less'), disabled: !!busy || confirm.n <= 1, onclick: (e) => runClick(e, () => war.runCount(-1)) }, '−'),
      h('b', { class: 'ap-runn' }, confirm.n),
      h('button', { class: 'btn', 'data-run': 'more', 'aria-label': t('actpanel.run_more'), disabled: !!busy || confirm.n >= confirm.max, onclick: (e) => runClick(e, () => war.runCount(1)) }, t('ui.plus_sign')), // ＋, or + in English
      h('button', { class: 'btn ghost', 'data-run': 'max', disabled: !!busy, title: t('actpanel.run_max_tip', { n: confirm.max }), onclick: (e) => runClick(e, () => war.runCount(0, confirm.n === confirm.max ? 1 : confirm.max)) }, t('actpanel.run_max'))) : null;
    const aim = targets || tgt ? h('button', { class: 'btn ap-aim', disabled: !!busy, 'data-key': 'l', 'data-pad': 'r3', title: war.flat ? t('actpanel.aim_flat') : t('actpanel.aim_tip'),
      onclick: () => { const id = Number(document.activeElement?.dataset?.target ?? NaN), r = targets?.rows.find((x) => x.u.id === id); war.locate(tgt ?? r?.u ?? targets?.rows[0]?.u); } }, t('actpanel.aim'), h('kbd', { 'data-label': 'L' }, 'L')) : null;
    foot = h('div', { class: 'ap-foot' }, h('div', { class: 'ap-sum' }, ...sum.filter(Boolean)), run, runSum, h('div', { class: 'ap-btns' }, back, war.flat ? null : aim, go));
  }
  const step = fighting ? [t('actpanel.step_cmds'), t('actpanel.step_attack'), ...(strike ? [name(strike.t.id)] : [])] : [t('actpanel.step_cmds'), t('actpanel.step_strats'), ...(stage !== 'strats' && S ? [S.name] : [])];
  const el = h('div', { class: `panel actpanel ${stage}${war.flat ? ' flat' : ''}`, role: 'group', 'aria-label': t(fighting ? 'actpanel.label_attack' : 'actpanel.label_strats', { who: name(u.id) }) },
    h('div', { class: 'ap-head' }, h('b', {}, name(u.id)), h('span', { class: 'ap-pool' }, ...rich(t('actpanel.pool', { n: pool }))),
      h('div', { class: 'ap-step' }, ...step.flatMap((x, i) => (i ? [h('i', {}, '›'), h('span', {}, x)] : [h('span', {}, x)])))),
    body, foot);
  const old = $('.actpanel'), scroll = old?.querySelector('.ap-body')?.scrollTop ?? 0;
  if (old) old.replaceWith(el); else root().append(el);
  placePanel(el);
  if (!fresh) el.querySelector('.ap-body').scrollTop = scroll;
  // The keys go to the list as it comes up, never to 施展 (D32 §9.2): the 计略 he cast last, the target he was on (or cast on
  // last), the picked target in the confirmation; a redraw keeps the row that had the focus, and a focus the player took back
  // to the map (the pad's right out of the list, a click there) stays where he put it.
  if (busy || (!fresh && !was)) return;
  const pickRow = stage === 'strats'
    ? (was?.sid != null && el.querySelector(`[data-sid="${was.sid}"]:not(:disabled)`)) || (info.chosen != null && el.querySelector(`[data-sid="${info.chosen}"]:not(:disabled)`)) || el.querySelector('.strats [data-sid] .lasttag')?.closest('button:not(:disabled)') || el.querySelector('.strats button:not(:disabled)')
    : (was?.run != null && el.querySelector(`[data-run="${was.run}"]:not(:disabled)`)) || (was?.run != null && el.querySelector('[data-run="max"]')) || ((confirm?.t ?? strike?.t) && el.querySelector(`[data-target="${(confirm?.t ?? strike?.t).id}"]`)) || (was?.target != null && el.querySelector(`[data-target="${was.target}"]`)) || el.querySelector('[data-target][data-last]') || el.querySelector('[data-target]') || (stage === 'confirm' || stage === 'strike' ? back : null);
  pickRow?.focus({ preventScroll: true }); pickRow?.scrollIntoView?.({ block: 'nearest' });
}
// A row picks on a new input only: not the second click of a double click, not a key held from the step before.
const fresh2 = (e) => freshInput(e, { pick: true });
// 3D: a column from under 系统 down to the cards; flat: rising from the strip of cards at the bottom, over the board's edge.
// Phone: the greyed 施展 / 进入白兵战 tapped before a target is picked lights the target rows once, so the eye goes where the tap belongs.
function nudgeTargets(btn) {
  for (const b of btn.closest('.actpanel')?.querySelectorAll('.ap-body.targets [data-target]') ?? []) { b.classList.remove('nudge'); void b.offsetWidth; b.classList.add('nudge'); }
}
function placePanel(el = $('.actpanel')) {
  if (!el || !war) return;
  syncHas(); // the cards' state classes (h-acts, h-actpanel) in place before they are measured, in the same task as the change
  if (PHONE) { for (const k of ['width', 'top', 'height', 'bottom', 'maxHeight']) el.style[k] = ''; return; } // src/phone.css places it
  el.style.width = `${panelWidth()}px`;
  if (war.flat) { el.style.top = ''; el.style.height = ''; el.style.bottom = `${FLAT_INSET.bottom + 4}px`; el.style.maxHeight = `${innerHeight - FLAT_INSET.top - FLAT_INSET.bottom - 12}px`; return; }
  const top = ($('.sysbtns')?.getBoundingClientRect().bottom ?? 96) + 10, card = $('.unitpanel:not(.compare)')?.getBoundingClientRect();
  // Under 1200 px the foe's card stacks as a strip over ours (ui.css): its room is kept whether it is up or not, so the column does not jump.
  const bottom = Math.max(top + 200, (card?.top ?? innerHeight - 220) - 10 - (innerWidth <= 1200 ? 76 : 0));
  el.style.bottom = ''; el.style.maxHeight = ''; el.style.top = `${top}px`; el.style.height = `${bottom - top}px`;
}
addEventListener('resize', () => placePanel());
// The two general cards share one row above the dock (ours first, the foe's after), so they never overlap
// whatever the width; the row stacks them when the window is narrow (ui.css .warcards).
const cardBox = () => $('.warcards') ?? root().appendChild(h('div', { class: 'warcards' }));
const cardBoxTidy = () => { const b = $('.warcards'); if (b && !b.children.length) b.remove(); };

// The selected general's commands stand beside him on the war map, flat or 3D, so 计略 and its targets are a short reach
// apart wherever he is (playtest of 2026-10-30, T10); the panel at the bottom keeps his particulars. Right of
// him unless that runs off the screen, kept inside the band between the HUD strips (flat) or clear of the HUD panels (3D).
// On the 3D map the camera moves. While it only slides (WASD, a drag) the bar rides along with him as it stands, and once the
// camera has come to rest it looks for its spot again; a turn or a zoom changes the cells round him, so it is placed again every
// frame of those (feedback R05, 2026-11-02: it jumped about under WASD). Where every spot would cover another general, a cell he
// can walk to, strike or cast on, or a panel, and while he is off the screen, `dock` takes the buttons into his card instead; they
// come back beside him once a spot is clear (feedback G01, 2026-11-04: 计略 and 退却 stood on the cell the player wanted). The attack
// prompt has no card: over a general or a target it is hidden, over plain move cells it stays, since those are not its question.
function besideUnit(u, acts, label = t('actpanel.cmds_of', { who: name(u.id) }), dock = null) {
  const live = acts.filter(Boolean);
  if (!live.length || !war?.screenOf) return null;
  const el = h('div', { class: 'panel unitacts', role: 'toolbar', 'aria-label': label }, ...live);
  // Move / attack / 计略 cells and other generals stay clickable while the bar is up, so of the spots round him
  // (right, left, then a step further out, then above and below) it takes the first that covers none of them;
  // and one that keeps off the cards, the dock and the other panels.
  let last = null, lens = '', side = null, off = null, still = 0, moved = false, docked = false, away = false;
  const toCard = (on) => {
    if (on === docked) return;
    const box = on ? dock?.() : el;
    if (on && !box) { el.style.visibility = 'hidden'; docked = true; el.dataset.docked = ''; return; } // nowhere to go: out of the way
    const held = document.activeElement; box.append(...live); docked = on;
    el.style.visibility = on ? 'hidden' : ''; on ? (el.dataset.docked = '') : delete el.dataset.docked;
    if (live.includes(held)) held.focus({ preventScroll: true }); // a move takes the focus off a button (the 计略 target list is walked with the keys)
  };
  // The camera's turn, tilt and distance: unchanged between two frames, it only slid.
  const lensOf = () => { const v = war.viewState?.() ?? {}; return `${v.yaw?.toFixed(4)},${v.pitch?.toFixed(4)},${v.dist?.toFixed(3)},${innerWidth},${innerHeight}`; };
  el.place = (force = true) => {
    // A camera easing to rest creeps by fractions of a pixel for seconds; under half a pixel a frame counts as still.
    const three = !war.flat, c = war.screenOf(u.x, u.y), key = { x: c.x, y: c.y, cw: c.cw, w: innerWidth, h: innerHeight };
    if (!force && last && Math.abs(c.x - last.x) < 0.5 && Math.abs(c.y - last.y) < 0.5 && Math.abs(c.cw - last.cw) < 0.1 && last.w === innerWidth && last.h === innerHeight) {
      if (moved && ++still === 12) { moved = false; pick(c, three, true); } // the camera has come to rest
      return;
    }
    const slid = !force && three && off && lensOf() === lens;
    last = key; still = 0; moved = !force;
    const top = three ? ($('.warbar')?.getBoundingClientRect().bottom ?? 0) + 6 : FLAT_INSET.top + 6, bottom = three ? innerHeight - 8 : innerHeight - FLAT_INSET.bottom - 6;
    if (c.x < 0 || c.x > innerWidth || c.y < top || c.y > bottom) { away = true; return toCard(true); } // he is off the screen
    if (away) { away = false; return pick(c, three, true); } // back on it: beside him at once
    if (slid && !docked) { // the camera only slid: ride along as it stands
      const r = { width: el.offsetWidth, height: el.offsetHeight };
      el.style.left = `${Math.max(12, Math.min(innerWidth - 12 - r.width, c.x + off.x))}px`; el.style.top = `${Math.max(top, Math.min(bottom - r.height, c.y + off.y))}px`;
      return;
    }
    pick(c, three, force);
  };
  // Looks for the bar's spot; `settle` (a fresh bar, or the camera at rest) may also take it into the card or bring it back.
  function pick(c, three, settle) {
    lens = lensOf();
    if (away || (docked && !settle)) return; // off the screen he keeps his commands in the card
    const wasDocked = docked; if (docked) toCard(false); // measured where it would stand
    const r = { width: el.offsetWidth, height: el.offsetHeight }, fs = war.flatState?.(); // layout size, not the scaled-in box
    // What stands over a cell: on the flat map the cell and the two above it (his figure and his plaque), on the 3D map a box
    // from his feet to the tag over his head. Other generals' and his own; the marks are the cells that take a click.
    const stand = (p) => three ? [{ x0: p.x - Math.max(p.cw * 0.4, 46), x1: p.x + Math.max(p.cw * 0.4, 46), y0: p.y - p.rise * 1.5 - 56, y1: p.y + p.ch * 0.3 }]
      : [0, 1, 2].map((k) => ({ x0: p.x - p.cw / 2, x1: p.x + p.cw / 2, y0: p.y - p.ch / 2 - k * p.ch, y1: p.y + p.ch / 2 - k * p.ch }));
    const tile = (p, k = 1) => (p.diamond ? { x: p.x, y: p.y, hw: p.cw / 2 * k, hh: p.ch / 2 * k } : { x0: p.x - p.cw / 2 * k, x1: p.x + p.cw / 2 * k, y0: p.y - p.ch / 2 * k, y1: p.y + p.ch / 2 * k });
    // A move cell counts by its middle (a clipped corner still takes the click). It weighs what a general or a target does; for a
    // bar with no card to go to, next to nothing: however many it covers, that never outweighs a target or takes it off the screen.
    const plain = dock ? 1 : 0.005;
    const busy = [...(fs?.marks ?? []).map((m) => (m.kind === 'move' || m.kind === 'path' ? { ...tile(war.screenOf(m.x, m.y), 0.7), w: plain } : { ...tile(war.screenOf(m.x, m.y)), w: 1 })),
      ...(fs?.units ?? []).filter((x) => x.visible && x.u !== u).flatMap((x) => stand(war.screenOf(Math.round(x.x), Math.round(x.y))).map((b) => ({ ...b, w: 1 })))];
    const mine = stand(c);
    syncHas(); // h-acts, h-deploy and the like change the HUD's boxes: in place before they are read (src/hasstate.js)
    const hud = $$('.warbar, .unitpanel, .wardock, .turnpair, .logbox, .sysbtns, .deploybtn, .unitacts, .warroster').filter((e) => e !== el && e.getClientRects().length).map((e) => { const b = e.getBoundingClientRect(); return { x0: b.left, x1: b.right, y0: b.top, y1: b.bottom }; });
    const top = three ? ($('.warbar')?.getBoundingClientRect().bottom ?? 0) + 6 : FLAT_INSET.top + 6, bottom = three ? innerHeight - 8 : innerHeight - FLAT_INSET.bottom - 6;
    const at = (sd, k) => {
      const x = sd === 'r' ? c.x + c.cw * k : sd === 'l' ? c.x - c.cw * k - r.width : c.x - r.width / 2;
      const y = sd === 'u' ? c.y - c.ch * k - r.height : sd === 'd' ? c.y + c.ch * k : c.y - r.height / 2;
      return { sd, k, x: Math.max(12, Math.min(innerWidth - 12 - r.width, x)), y: Math.max(top, Math.min(bottom - r.height, y)) };
    };
    const hits = (p, b) => {
      if (b.hw == null) return p.x < b.x1 && p.x + r.width > b.x0 && p.y < b.y1 && p.y + r.height > b.y0;
      const qx = Math.max(p.x, Math.min(b.x, p.x + r.width)), qy = Math.max(p.y, Math.min(b.y, p.y + r.height)); // the diamond's nearest point in the bar
      return Math.abs(qx - b.x) / b.hw + Math.abs(qy - b.y) / b.hh < 1;
    };
    // The cost of a spot: what it covers, and his own place or a panel is out of the question. A step further out costs less than
    // covering anything, so the nearest clear spot wins however far out it is.
    const cover = (p) => busy.reduce((n, b) => n + (hits(p, b) ? b.w : 0), 0) + (mine.some((b) => hits(p, b)) ? 99 : 0) + hud.filter((b) => hits(p, b)).length * 99;
    const costOf = (p, ring) => cover(p) + ring * 0.0001;
    let best = null;
    search: for (const [ring, k] of [0.62, 1.6, 2.6].entries()) for (const sd of ['r', 'l', 'u', 'd']) {
      const p = at(sd, sd === 'u' || sd === 'd' ? k - 0.1 : k), n = costOf(p, ring);
      if (!best || n < best.n) best = { ...p, n, ring };
      if (n < 0.001) break search; // clear of everything
    }
    // Keep the side the bar was on while it is as good as the best (the camera easing must not flip it from side to side).
    if (side && side.k <= best.k) { const p = at(side.sd, side.k), n = costOf(p, side.ring); if (n <= best.n) best = { ...p, n, ring: side.ring }; }
    side = { sd: best.sd, k: best.k, ring: best.ring };
    el.dataset.side = best.sd === 'l' ? 'l' : 'r';
    el.style.left = `${best.x}px`; el.style.top = `${best.y}px`;
    off = { x: best.x - c.x, y: best.y - c.y };
    // Covering anything that counts in full: into the card, if this is the moment to decide; else as it was.
    const blocks = busy.some((b) => b.w >= 1 && hits(best, b)) || best.n >= 99;
    toCard(settle ? blocks : wasDocked);
  }
  return el;
}
addEventListener('resize', () => { for (const el of $$('.unitacts')) el.place?.(); });

// 战场武器店: the battle city's field stock, paid from this side's 军资金. The field is held while the
// shop and its confirmation are open, and the purchase goes to the unit it was opened for.
async function warShop(field, u) {
  if (!war || war.st.busy) return;
  const view = war; view.hold(true);
  try {
    const ch = field.chest(u.side);
    const item = await equipShop(u.id, field.shopStock().map((e) => e.id), { title: t('warui.weapon_shop'), gold: ch.gold, purse: t('warui.war_chest'), block: (e) => G.equipBlock(g, u.id, e, { field: true }) });
    if (item == null || !(await confirmBox(t('warui.weapon_shop'), t('warui.shop_confirm', { who: name(u.id), item: G.equipName(item), price: D.equipment[item].price })))) return;
    view.shop(u, item, { held: true });
  } finally { view.hold(false); }
}

// 退却, from the click to the answer: the field is held (no selecting, moving, undo or ending the day
// through the fades and the map), a second click is ignored, and the retreat goes to the unit the dialog
// was opened for.
let retreating = false;
async function retreatDialog(field, u) {
  if (retreating || !war || war.st.busy) return;
  retreating = true; war.hold(true);
  const view = war;
  try {
    const cands = field.retreatTargets(u);
    const city = cands.length === 1 ? cands[0] : await retreatOnMap(field, u, cands);
    if (city != null && (await confirmBox(t('warui.retreat'), u.commander ? t('warui.retreat_cmd_confirm', { who: name(u.id), city: cityName(city) }) : `${t('warui.retreat_confirm', { who: name(u.id), city: cityName(city) })}${g.cities[city].faction === NONE ? t('warui.retreat_empty_note') : ''}`)))
      view.retreat(city, u, { held: true });
  } finally { view.hold(false); retreating = false; }
}
// 退却 picks its city on the 战略地图, as the original does: the war fades out to the map around the
// battlefield, its roads light up, and the own or empty cities on them glow.
async function retreatOnMap(field, u, cids) {
  const ui = root(), back = mode;
  await fade(true);
  ui.style.visibility = 'hidden'; setMode(strategy); strategy.refresh(g, (c) => field.headcount(c.id)); strategy.select(field.war.city);
  await fade(false);
  const city = await pickOnMap(t('warui.retreat_where', { who: name(u.id) }), cids, (n) => (g.cities[n].faction === NONE ? t('warui.empty_city') : t('warui.headcount', { n: field.headcount(n) })),
    { from: field.war.city, note: t('warui.retreat_note', { city: cityName(field.war.city) }) });
  await fade(true);
  strategy.select(null); ui.style.visibility = ''; setMode(back);
  await fade(false);
  return city;
}

// ---------- 白兵 (tactical battle) ----------
async function cutIn(field, a, d, res, terrain) {
  const human = field.human, battle = res.pending;
  if (!battle) return;
  const look = (u) => (u.side === human || (!human && u.side === 'att') ? 'attacker' : 'defender');
  const looks = { a: look(a), d: look(d) }, hs = battle.human;
  const troopLooks = { a: G.officerTroops(a.id, field.faction(a.side)), d: G.officerTroops(d.id, field.faction(d.side)) }; // a pack's 战象, 足轻 …
  const cine = $('#cine');
  cine.innerHTML = `<div class="bar top"></div><div class="bar bot"></div><div class="vsmark">${t('warui.vs_melee')}</div><div class="speed"></div><div class="flash"></div>`;
  cine.className = ''; cine.hidden = false; document.body.classList.add('cine');
  const restoreView = await war.focusPair(a, d);
  let restored = false, music = false; const restore = () => { if (!restored) { restored = true; restoreView(); } };
  try { // a throw in the cut must not leave the close-up on: it locks Q / E / Tab for the rest of the battle
    // No phrase of its own: the original stops the war theme and starts the 白兵 one (13×5) six frames later, as the cut
    // begins. The war-start phrase sfx-horn played here had been the 升级 one (123×4, NSF slot 21) under the original
    // sounds (D199, TONY老师@devblog #865).
    cine.classList.add('enter'); cineFlash(); audio.playBgm('bgm-skirmish'); music = true;
    await sleep(600);
    await Promise.all([loadOfficerSprites([battle.side.a.id, battle.side.d.id]), loadTroopLooks(looks, troopLooks)]);
    const tv = getTview(), dv = getDview();
    const where = { month: g.month, city: field.war.city }; tv.setPlace(where); // same season and place as the war map
    await tv.ready(); // its painted ground (src/tacticalground.js)
    // Under the walls when either general is within two cells of the castle: the 单挑 is fought before the gate.
    const [cx, cy] = field.castle(), near = (u) => Math.max(Math.abs(u.x - cx), Math.abs(u.y - cy)) <= 2;
    dv.setPlace({ ...where, siege: near(a) || near(d) ? { color: G.factionColor(field.faction('def')) ?? '#5a5a66', look: look({ side: 'def' }) } : null });
    const back = mode; setMode(tv);
    // The cut-in's bars stay up while the field just laid compiles its shaders (prewarm).
    const shown = async () => { await prewarm(tv); cine.hidden = true; };
    await runTactical({ battle, hs, looks, troopLooks, view: tv, duel: duelStage(), audio, face, name, D, banner, message, profiles: (list) => battleProfiles(list, { [a.id]: field.faction(a.side), [d.id]: field.faction(d.side) }), warm: shown });
    res.settle();
    cine.hidden = false; cine.className = 'enter'; cineFlash();
    restore(); setMode(back); await sleep(300); cine.hidden = true; document.body.classList.remove('cine'); audio.playBgm('bgm-battle'); music = false;
  } finally { restore(); if (music) audio.playBgm('bgm-battle'); } // a throw goes back to the war's theme as well
}
// 单挑 cut: letterbox, white flash and the 单挑 mark, then the duel scene; the reverse on exit.
function duelStage() {
  const cine = $('#cine');
  return {
    get view() { return getDview(); },
    async enter(battle, looks) {
      const dv = getDview();
      cine.innerHTML = `<div class="bar top"></div><div class="bar bot"></div><div class="vsmark">${t('warui.vs_duel')}</div><div class="speed"></div><div class="flash"></div>`;
      cine.className = ''; cine.hidden = false; void cine.offsetWidth;
      cine.classList.add('enter'); cineFlash(); // the original only changes to the duel theme (bank31 $E35C), no clash
      await sleep(220); setMode(dv);
      await dv.enter(battle, looks, () => prewarm(dv));
    },
    async exit() {
      cineFlash(); await sleep(220); dview?.abort(); setMode(getTview());
      cine.classList.remove('enter'); await sleep(350); cine.hidden = true;
    },
  };
}
function cineFlash() { const f = $('#cine .flash'); if (!f) return; f.classList.remove('go'); void f.offsetWidth; f.classList.add('go'); }

// What the player sees of each rules event. AI events are timed to the original's windows (src/pace.js).
let aiShown = 0; // ms the current AI turn spent showing its events (io.aiTurn holds only the rest)
async function showEvent(e) {
  const P = g.player;
  switch (e.type) {
    case 'income': {
      const mine = e.list.filter(([cid]) => mineCity(cid)), total = mine.reduce((a, [, v]) => a + v, 0);
      addLog(t(e.kind === 'gold' ? 'io.tax_log' : 'io.harvest_log', { n: total }));
      // The month's event stops the music for its own cue and card, as the original's 税金/收米 events do.
      if (!mine.length) break;
      const kind = e.kind === 'gold' ? 'tax' : 'harvest';
      const cue = () => { if (!audio.cue('cue-income')) audio.sfx('sfx-income'); };
      if (!(await playVignette({ scene: e.kind === 'gold' ? 'tax' : 'harvest', caption: t(`io.${kind}_caption`), audio, onShow: cue }))) cue();
      await message(t(`io.${kind}_title`),
        `${mine.map(([cid, v]) => t(`io.${kind}_city`, { city: cityName(cid), n: v })).join(t('io.income_sep'))}<br>${t(`io.${kind}_total`, { n: total })}`);
      break;
    }
    case 'riot': for (const [cid] of e.list) addLog(t(mineCity(cid) ? 'io.riot_log_mine' : 'io.riot_log', { city: cityName(cid) })); if (e.list.some(([cid]) => mineCity(cid))) { audio.cue('cue-disaster'); const hit = e.list.filter(([cid]) => mineCity(cid)); await message(t('io.riot_title'), t('io.riot', { cities: hit.map(([cid]) => cityName(cid)).join(t('io.list_sep')) }), g.cities[hit[0][0]].officers[0] ?? null, 'grief'); } break; // the governor, 忧 (bank 25 $AC77)
    case 'disaster': {
      const kind = e.kind === 'drought' ? 'drought' : 'flood', mine = e.list.filter(([cid]) => mineCity(cid)), what = t(`io.${kind}`);
      addLog(t('io.disaster_log', { what, cities: e.list.map(([cid]) => cityName(cid)).join(t('io.list_sep')) || t('io.none') }));
      if (!e.list.length) break;
      // The struck cities are framed on the map and flash under 旱灾 / 洪水 while the land itself is shown (its
      // picture, src/vignette.js), then the window tells who was hit (playtest of 2026-10-31, F09). Presentation
      // only: the rules core decided all of it. The original shows every 旱灾 / 洪水 for 286 frames, whoever it
      // strikes: someone else's closes by itself within them, the player's own waits for a key.
      const cids = e.list.map(([cid]) => cid), shot = mine.length ? mine.map(([cid]) => cid) : cids;
      if (shot.length > 1) strategy.frame(shot); else strategy.focusCity(shot[0]);
      const tint = e.kind === 'drought' ? '#ffb040' : '#5aa8ff', pic = paced(ORIGINAL.disaster * (mine.length ? 0.6 : 1));
      for (const cid of cids) strategy.announce(cid, what, tint, pic + (mine.length ? paced(ORIGINAL.disaster) : 400)); // and on under the player's own window
      const names = (list) => list.map(([cid]) => cityName(cid)).join(t('io.list_sep'));
      const shown = await playVignette({ scene: e.kind, caption: t(`io.${kind}_caption`, { cities: names(mine.length ? mine : e.list) }), audio, duration: pic, onShow: () => audio.cue('cue-disaster') });
      if (!shown) audio.cue('cue-disaster');
      // The struck city's governor tells it: 忧 for the damage, 喜 for 「不过请放心」 where 防灾 held (bank 25 $A850 / $A88D).
      const gov = (list) => g.cities[list[0][0]].officers[0] ?? null;
      const hurt = mine.filter(([, k]) => k !== 10), safe = mine.filter(([, k]) => k === 10);
      if (hurt.length) await message(what, t(`io.${kind}_hurt`, { cities: names(hurt) }), gov(hurt), 'grief');
      if (safe.length) await message(what, t(`io.${kind}_safe`, { cities: names(safe) }), gov(safe), 'joy');
      if (!mine.length && !shown) await message(what, t(`io.${kind}_other`, { cities: e.list.map(([cid]) => `<span style="color:${colorOf(g.cities[cid].faction)}">${cityName(cid)}</span>`).join(t('io.list_sep')) }), null, 'calm', { auto: pic });
      break;
    }
    case 'join': addLog(t('io.join_log', { who: name(e.id), house: factionName(e.faction) })); if (e.faction === P) await message(t('io.join_title'), e.lord != null ? t('io.join_lord', { who: name(e.id), lord: name(e.lord) }) : t('io.join', { who: name(e.id) }), e.id, 'joy'); break;
    case 'death': for (const id of e.list) { addLog(t('io.death_log', { who: name(id) })); if (e.faction === P) await message(t('io.death_title'), t('io.death', { who: name(id) }), id, 'grief'); } break;
    // Another faction's succession and fall close by themselves after the original's 240 frames.
    case 'heir': { const lapse = e.captured ? preferLapse(e.faction) : ''; addLog(t(e.captured ? 'io.heir_log_captured' : 'io.heir_log', { old: name(e.old), heir: name(e.heir) })); if (lapse) addLog(lapse); await message(t('io.heir_title'), `${t(e.captured ? 'io.heir_captured' : 'io.heir', { old: name(e.old), heir: name(e.heir) })}${e.quit.length ? t('io.heir_quit', { who: e.quit.map(name).join(t('io.list_sep')) }) : ''}${lapse ? `<br>${lapse}` : ''}`, e.heir, 'calm', { auto: e.faction === P ? 0 : paced(ORIGINAL.notice) }); break; }
    case 'fall': { const lapse = preferLapse(e.faction); addLog(t('io.fall_log', { house: factionName(e.faction) })); if (lapse) addLog(lapse); if (e.faction !== P) await message(t('io.fall_title'), `${t('io.fall', { house: `<span style="color:${colorOf(e.faction)}">${factionName(e.faction)}</span>` })}${lapse ? `<br>${lapse}` : ''}`, null, 'calm', { auto: paced(ORIGINAL.notice) }); break; }
    case 'autobattle': {
      const { war: w, res } = e, winner = res.attWins ? w.attacker : w.defender;
      addLog(t(res.attWins ? 'io.aiwar_log_won' : 'io.aiwar_log_lost', { att: factionName(w.attacker), city: cityName(w.city), def: factionName(w.defender) }));
      // The original plays every war between two AI factions in three beats of 142 frames under its phrase 162
      // (7.09 s in all): a small framed window at one side of the map plays a picture for each
      // (left in one replayed war, right in the other; here the side clear of both cities),
      // 「××軍 出陣」 (riders setting out), 「××軍 戦闘中」 (two riders crossing weapons) and the winner's 「××軍 勝利」
      // (a soldier raising a banner), the same three in every war (research/strategic-ai-evidence.md). Here the
      // window plays the painted sortie / aiwar-clash / aiwar-victory storyboards (vignette.js warWindow) with the
      // two cities framed beside it, and the city flashes under 攻陷 / 守住 (F11). Nothing marches on the board.
      // Without the art the captions go in the AI-turn plaque at the foot of the screen.
      const show = strategy.aiWar({ from: w.from, to: w.city, att: w.attacker, def: w.defender, attName: factionName(w.attacker), defName: factionName(w.defender) }), beat = ORIGINAL.aiWar / 3;
      // The march frames the two cities (strategy.js frame), so the side is read once it has begun, where the camera is going.
      show.march(paced(beat));
      // Where its window covers neither city as the camera comes to rest (vignette.js warWindow).
      const rest = (c) => (c == null ? null : strategy.screenAtRest?.(c) ?? cityOnScreen(c));
      const win = await warWindow({ avoid: [rest(w.city), rest(w.from)] });
      const cap = win ? null : h('div', { class: 'panel aiturn aiwar', title: t('io.skip_tip') }), el = win?.el ?? cap;
      const words = (f, word) => [h('i', { style: { background: colorOf(f) } }), ...(win ? [] : [avatar(g.factions[f].ruler)]), h('span', {}, t('io.army_of', { house: factionName(f) })), h('b', {}, word)];
      const say = (i, f, word) => (win ? win.beat(i, paced(beat), ...words(f, word)) : cap.replaceChildren(...words(f, word)));
      if (cap) { document.body.append(cap); requestAnimationFrame(() => cap.classList.add('in')); }
      audio.cue('cue-aiwar');
      // From the first beat the two cities say which marches and which is struck (D200, TONY老师@devblog #867, 黑色风车@devblog #869):
      // the original's two city marks change together as its 出陣 begins. They stay through 战斗中; the outcome takes the struck city's.
      const sortie = w.from != null && w.from !== w.city ? w.from : null;
      if (sortie != null) strategy.announce(sortie, t('io.aiwar_marches', { house: factionName(w.attacker) }), colorOf(w.attacker), paced(beat) * 3); // taken down below, not on a timer
      strategy.announce(w.city, t('io.aiwar_holds', { house: factionName(w.defender) }), colorOf(w.defender), paced(beat) * 3);
      let told = false; // the outcome had its beat: a skip takes the 守城 badge down with the window
      try {
        say(0, w.attacker, t('io.aiwar_sortie'));
        if (!(await hold(beat, { el }))) break;
        say(1, w.attacker, t('io.aiwar_fighting')); show.clash(paced(beat));
        if (!(await hold(beat, { el }))) break;
        say(2, winner, t('io.aiwar_victory')); show.end(res.attWins, paced(beat));
        if (sortie != null) strategy.unannounce(sortie);
        strategy.refresh(g);
        strategy.announce(w.city, res.attWins ? t('io.aiwar_took', { house: factionName(w.attacker) }) : t('io.aiwar_held', { house: factionName(w.defender) }), colorOf(winner), paced(beat));
        await hold(beat, { el }); told = true;
      } finally { show.dispose(); win?.close(); cap?.remove(); if (sortie != null) strategy.unannounce(sortie); if (!told) strategy.unannounce(w.city); strategy.refresh(g); }
      break;
    }
    case 'phantom': {
      // 阿会喃 bug (原版漏洞 mode, core/ahuinan.js): the march on 王莆 resolves off the map. The original shows the AI
      // turn's own window and nothing else; the log says what happened, and the player hears of it when 王莆 was
      // theirs or copies came to their side of the board.
      const where = (p) => (p.city == null ? t('io.in_the_wild') : cityName(p.city)), ahn = name(0); // the copies are all officer 0's
      const out = e.placed.length ? t('io.phantom_out', { n: e.placed.length, ahn, places: [...new Set(e.placed.map(where))].join(t('io.list_sep')) }) : '';
      addLog(t(e.attWins ? 'io.phantom_log_won' : 'io.phantom_log_lost', { att: factionName(e.attacker), def: factionName(e.defender), ahn, a: e.att, d: e.def, out }));
      const mine = e.placed.filter((p) => p.city != null && g.cities[p.city].faction === P);
      if (e.defender === P || mine.length) {
        strategy.refresh(g);
        await message(t('io.phantom_title'), `${t('io.phantom', { house: factionName(e.attacker), ahn })}${e.defender === P ? (e.attWins ? t('io.phantom_lost') : t('io.phantom_held')) : ''}${mine.length ? t('io.phantom_join', { n: mine.length, ahn, places: [...new Set(mine.map(where))].join(t('io.list_sep')) }) : ''}`, 0, 'calm');
      }
      break;
    }
    case 'aiIncite': addLog(t('io.incite_log', { house: factionName(e.faction), who: name(e.id) })); await message(actName('sow'), t('io.incite', { house: factionName(e.faction), actor: name(e.actor), who: name(e.id), n: e.loss }), e.reporter, 'grief'); break;
    case 'aiLure': addLog(t('io.lure_log', { who: name(e.id), house: factionName(e.faction) })); if (e.from === P) await message(actName('lure'), t('io.lure', { who: name(e.id), house: factionName(e.faction), city: cityName(e.city) }), e.reporter, 'grief'); break;
    case 'aiAlliance': addLog(t('io.ally_log', { a: factionName(e.faction), b: factionName(e.target) })); break;
    case 'talent': case 'gameover': case 'unify': break;
  }
}


// ---------- io bridge for the rules core ----------
const mineCity = (cid) => g.cities[cid]?.faction === g.player;
const io = {
  async event(e) {
    // the 战略中 plaque steps aside while an event has the screen (it sits where the message box opens)
    const t0 = performance.now(), plaque = $('.aiturn'); plaque?.classList.add('aside');
    try { await showEvent(e); } finally { aiShown += performance.now() - t0; plaque?.classList.remove('aside'); }
    if (document.body.dataset.screen === 'strategy') { strategy.refresh(g); hud(); }
  },
  async aiTurn(f) {
    // The original shows the whole map and 「××军　战略中」 for 90 frames; the faction's own domestic orders
    // and moves are not shown. Its events (an AI war, a disaster) play in their own frames on top of those
    // 90, so the plaque holds 1.5 s of its own: the time spent showing events does not count against it.
    hud();
    const plaque = h('div', { class: 'panel aiturn', title: t('io.skip_tip') }, h('i', { style: { background: colorOf(f) } }), avatar(g.factions[f].ruler), h('span', {}, t('io.army_of', { house: factionName(f) })), h('b', {}, t('io.ai_planning')));
    document.body.append(plaque); requestAnimationFrame(() => plaque.classList.add('in'));
    const t0 = performance.now(); aiShown = 0;
    await aiTurn(g, f, io);
    strategy.refresh(g); hud();
    const left = aiShown === Infinity ? 0 : ORIGINAL.aiTurn - (performance.now() - t0 - aiShown) * paceSpeed();
    if (left > 0 && !g.over) await hold(left, { el: plaque });
    plaque.classList.remove('in'); setTimeout(() => plaque.remove(), 200);
  },
  async war(w, budget) {
    // the war screen takes over; no 战略中 hold after it. Every plaque goes: the last faction's may still be fading out.
    $$('.aiturn').forEach((p) => p.remove()); aiShown = Infinity;
    strategy.refresh(g); strategy.select(w.city); strategy.focusCity(w.city);
    audio.cue('cue-sortie'); // the original plays 出阵's phrase for an AI attack on the player too
    // The struck city's governor brings the news, as the 旱灾 / 洪水 and 暴乱 windows have it (已试玩中@devblog #592:
    // the attacker's commander used to speak, though the player is the one attacked). He holds the city (w.def.ids[0]) and looks angry, about to meet them.
    const gov = w.def.ids[0] ?? null, troops = w.att.ids.reduce((a, id) => a + (g.officers[id].soldiers || 0), 0);
    await message(t('io.invaded_title'), `${tn('io.invaded', w.att.ids.length, { house: factionName(w.attacker), lead: name(w.att.ids[0]), troops, from: cityName(w.from), city: cityName(w.city) })}${gov != null ? t('io.invaded_gov', { who: name(gov) }) : ''}`, gov, 'angry');
    await fieldWar(w, 'def', { after: { kind: 'def', faction: budget?.faction ?? w.attacker, pts: budget?.pts ?? 0 } });
  },
  async allianceOffer(f, kind, amount) {
    const yes = await confirmBox(t('io.ally_envoy_title'), t(kind === 'gold' ? 'io.ally_offer_gold' : 'io.ally_offer_rice', { house: factionName(f), n: amount }));
    if (yes) await message(actName('alliance'), t('io.ally_done', { house: factionName(f) }), g.factions[g.player].ruler, 'joy'); // 喜 (bank 28 $D2BA)
    return yes;
  },
  async afterWar() { await G.checkFactions(g, io); strategy.refresh(g); },
  async chooseHeir(f, cands, why) {
    if (why === 'captured') await message(t('io.ruler_captured_title'), t('io.ruler_captured'));
    else await message(t('io.ruler_died_title'), t('io.ruler_died'));
    let id = null;
    while (id == null) id = (await pickOfficers(g, t('io.pick_heir'), cands, { forced: true }))?.[0];
    return id;
  },
  playerTurn() {
    return new Promise(async (res) => {
      // The view as the player left it goes with the turn: the AI turns' events take it to their cities and zoom out.
      endPlayer = () => { playerPose = strategy.pose(); res(); };
      tabOpen = false; cmdFocus = null; // a new month starts with the command list closed
      // Back over the city the player was working in (else the ruler's) at their own zoom and turn of the map, under the
      // turn banner: the AI turn had left the view on its last event (晚风和远方丶@bilibili, 2026-11-08). C still resets it all.
      sel = sel != null && mineCity(sel) ? sel : g.factions[g.player].city; strategy.select(sel); strategy.returnTo(sel, playerPose);
      document.body.dataset.screen = 'strategy'; hud();
      // No sound of its own: the original changes months with no sound call (D43; the war-start phrase used to play here).
      await banner(t('io.turn_banner', { y: g.year, m: g.month + 1, month: MONTH_NAMES[g.month], ruler: name(g.factions[g.player].ruler) }), colorOf(g.player));
    });
  },
};
// Not while a command is still running (a city being picked on the map, its dialogs): the AI turn would
// start under it and the command would then finish in someone else's turn.
const commandOpen = () => busy || !!mapPick || blocking();
// A slow 战略地图 or war map offers a lighter picture preset once (src/quality.js), only while nothing is open on it
// (on the war map: the player's own turn, no dialog, nothing animating).
// The war branch must not read `busy`: runCommand holds it through a war the player starts (attack), and only the war's own busy flag says it is animating.
const qualityIdle = () => !!g && ((mode === strategy && document.body.dataset.screen === 'strategy' && !commandOpen()) || (!!war && mode === war && !!war.myTurn && !war.st.busy && !mapPick && !blocking()));
quality.watch(qualityIdle);
async function endTurn() {
  if (commandOpen() || g.current !== g.player) return;
  if (!(await confirmBox(t('io.end_month_title'), tn('io.end_month', g.books)))) return;
  if (busy || mapPick || g.current !== g.player) return;
  g.endTurn = true; const f = endPlayer; endPlayer = null; f?.();
}

async function ending() {
  const o = g?.over;
  if (!o) return title();
  const P = g.player;
  let stage;
  if (o.type === 'unify') {
    const ruler = g.factions[P].ruler;
    audio.playBgm('bgm-ending');
    // The realm whole on the map, in the player's colour, before the 军师 speaks (喜, bank 26 $85D4).
    // The HUD goes and any banner still up with it: the map alone, all one colour.
    strategy.refresh(g); strategy.resetView(); strategy.select?.(null); clear(); document.querySelectorAll('body > .banner').forEach((b) => b.remove());
    await banner(t('io.unified'), colorOf(P), 1600);
    await message(t('io.unified'), t('io.unified_msg', { who: name(ruler) }), G.evaluator(g), 'joy');
    await fade(true);
    const officers = [...new Set(g.cities.flatMap((c) => c.officers))].filter((id) => id !== ruler);
    const list = await fetch('data/thanks.txt', { cache: 'no-store' }).then((r) => (r.ok ? r.text() : '')).catch(() => '');
    stage = await playUnification({ g, D, ruler, score: o.score, parts: G.unificationParts(g), officers, list: list.split('\n').map((l) => l.trim()).filter(Boolean), onReady: () => fade(false) });
  } else if (o.type === 'gameover') {
    audio.playBgm('bgm-gameover'); await fade(true);
    stage = await playFall([t('io.fall_date', { y: g.year, m: g.month + 1 }), t('io.fall_line', { house: factionName(P) })], t('io.fall_end'), () => fade(false));
  } else if (o.type === 'talent') {
    audio.playBgm('bgm-gameover'); await fade(true);
    stage = await playFall([t('io.talent_line')], t('io.talent_end'), () => fade(false));
  }
  if (stage) { await fade(true); stage.close(); title(); await fade(false); } else title();
}

// Debug: open a 白兵 directly (no war map) — window.__game.debug.quickTactical(38, 51, 2)
// month / city: the season and place to stage it in (default: the current month at 洛阳); siege: the castle
// holder's { color, look } to fight the 单挑 before the city gate (default: on 城 terrain); human: the side the
// player commands ('d' to defend; the player's side wears the blue 'attacker' look, as from the war map); troopLooks: each side's
// pack troop looks ({ a: { soldier: 'ashigaru' }, d: … }; default: the general's own over those of the faction holding his city).
async function quickTactical(aId = 38, dId = 51, terrain = 2, { month = g?.month ?? 2, city = 12, siege = terrain === 5 ? { color: '#5a5a66', look: 'defender' } : null, human = 'a', troopLooks = null } = {}) {
  const { Tactical } = await import('./core/tactical.js');
  g ||= G.newGame(4, 1, 3);
  const battle = new Tactical(g, aId, dId, terrain, G.rng(g), { human });
  await loadOfficerSprites([aId, dId]);
  const tv = getTview(), dv = getDview();
  strategy.setSeason(month, true); tv.setPlace({ month, city }); dv.setPlace({ month, city, siege });
  await tv.ready();
  // a 白兵 is fought from the war screen; on the title screen the unit labels would stay hidden
  document.body.dataset.screen = 'war';
  setMode(tv); document.body.classList.add('cine'); clear(); audio.playBgm('bgm-skirmish');
  const looks = human === 'a' ? { a: 'attacker', d: 'defender' } : { a: 'defender', d: 'attacker' };
  const held = (id) => G.officerTroops(id, g.cities.find((c) => c.officers.includes(id))?.faction);
  troopLooks ??= { a: held(aId), d: held(dId) };
  await loadTroopLooks(looks, troopLooks);
  const res = await runTactical({ battle, hs: human, looks, troopLooks, view: tv, duel: duelStage(), audio, face, name, D, banner, message, profiles: battleProfiles, warm: () => prewarm(tv) });
  document.body.classList.remove('cine'); return res;
}
window.__game = { ruleset: ACTIVE_RULESET, qualityIdle, get g() { return g; }, get mode() { return document.body.dataset.screen; }, io, G, audio, strategy, get tview() { return getTview(); }, get war() { return war; }, get warNav() { return warNav; }, get warRoster() { return warRoster; }, pad: { get state() { return { zone: (z => z instanceof Element ? z.className || z.tagName : z)(padZone()), cur: { ...cur, hit: undefined }, input: document.body.dataset.input, family: pad.family, confirm: pad.confirm }; } }, debug: { renderer, quality, hud: () => hud(), addLog: (x) => addLog(x), cycleDock: (d) => commandDock.cycle?.(d), holdCommand: (on) => { busy = !!on; }, setupWar, fieldWar, cutIn, quickTactical, settleMenu, get duelView() { return getDview(); }, post, show: (k) => setMode(k === 'strategy' ? strategy : k === 'tview' ? getTview() : k === 'dview' ? getDview() : undefined) } };
// A fresh start shows the boot splash first (not a record loading, nor back from 记录编辑); the title, and its music, start
// when it is over. Pages driven by Playwright (navigator.webdriver: the tests and capture tools, which go straight to their
// scene through the debug hooks) start at the title unless they ask for the splash with window.__splash = true.
{
  const pending = await pendingLoad();
  if (pending) begin(pending.state, true, null, pending);
  else {
    if (!titleSeen && (window.__splash ?? !navigator.webdriver)) { document.body.dataset.screen = 'boot'; await bootSplash({ audio }).done; }
    if (artUnchosen()) await chooseArtFirst();
    title();
  }
}
}

// 白兵 command console and battle loop. The player commands one side of a core/tactical.js battle:
// formation, standing orders per troop type (前进/后退/待机/包围), six tactics, pause / speed / auto,
// full withdrawal, 挑发 answers and the 单挑 menu (played in its own scene, src/duelview.js). The other side follows the original AI schedule.
import { PHONE, phoneTouch } from './phone.js';
import { h, avatar, figure, keyName } from './ui.js';
import { COMMANDS, TACTICS, FORMATIONS, KINDS } from './core/tactical.js';
import { ORIGINAL, paceSpeed } from './pace.js';
import { realChance } from './core/origrng.js';
import { stage as markStage, fresh, GUARD } from './commitguard.js'; // `stage` is runTactical's 单挑 stage below
import { maxHp, armyName, equipName } from './core/game.js';
import { zh } from './lang.js'; // 繁體: text shown through CSS attr() is not reached by lang.js's patches
import { t, tn } from './core/i18n.js';

// The formation each of the player's generals deployed last, and the army's last (D32 §7): the picker starts on it, so a player
// who keeps to one formation deploys with one press, as before. For this game only (app.js begin clears it).
const lastForm = new Map();
let armyForm = null;

// FC bank24 $C22D plays 113 when a general falls to 0 HP, including a capture with 武将不战死.
// 说得 keeps the duel theme through the exit; 主动降参 has already played its capture phrase.
export function duelEndSound(r) {
  return r.dead != null || r.captured != null ? 'sfx-victory' : null;
}
// Encirclement (bank15 $D275) and voluntary duel surrender (bank23 $BD33) both stop the theme and play 108×5 once.
export function captureSound(audio) {
  if (audio.cue('cue-capture', { resume: false })) return;
  audio.stopBgm(); audio.sfx('sfx-victory');
}
export function resetFormations() { lastForm.clear(); armyForm = null; }

// A troop type's one-character name (tactical.kind_*). Text is looked up where it is shown, never here at load.
const kindName = (k) => t(`tactical.kind_${k}`);
const CMD_ICON = { advance: '▶', retreat: '◀', wait: '■', surround: '◎' };
// One-character order names for the compact console (the full name is in each button's tooltip): tactical.cmd_short_*.
const cmdShort = (c) => t(`tactical.cmd_short_${c}`);
// What each tactic does (tactical.tip_*).
const tacticTip = (id) => t(`tactical.tip_${id}`);
// The battle's ground by core/tactical.js terrain index, for its label under the round (tactical.field_*).
const FIELD = ['forest', 'sand', 'plain', 'river', 'mountain', 'castle'];
// Each formation's line on its card (tactical.form_note_*), by index of core/tactical.js FORMATIONS.
const FORM_NOTE = ['snake', 'geese', 'wedge', 'scales'];
// The tactic badges (暴力倾向@devblog, 2026-11-13): the character each running effect wears on the field's tags (tacticalview.js
// FX_CHAR), on the cards and on the tactic buttons, and what it does to the side it works on: tactical.fx_<id>_char / _name / _does.
// One troop type's mark, the same in a formation's picture and in the picker's legend: 步 a disc, 弓 a triangle, 骑 a diamond.
const kindMark = (k, cx, cy, r) => k === 'arc' ? `<path class="k-arc" d="M${cx} ${cy - r * 1.2}L${cx + r * 1.15} ${cy + r * 0.85}L${cx - r * 1.15} ${cy + r * 0.85}Z"/>`
  : k === 'cav' ? `<path class="k-cav" d="M${cx} ${cy - r * 1.3}L${cx + r * 1.3} ${cy}L${cx} ${cy + r * 1.3}L${cx - r * 1.3} ${cy}Z"/>` : `<circle class="k-${k}" cx="${cx}" cy="${cy}" r="${r}"/>`;
// A formation's picture from the original coordinate tables, as this general would stand in it (暴力倾向@devblog, 2026-11-13): each squad
// he really has in its troop type's mark (kinds[idx], from the deployed battle), a place he has no squad for as a faint ring, and the
// defender's on his own side of the field (the table's third column), facing left.
function formationSvg(f, kinds, side) {
  const pts = f.map(([ax, y, dx], i) => { const cx = 8 + (side === 'a' ? ax : dx - 9) * 16, cy = 8 + y * 9;
    return i === 0 ? `<circle class="gn" cx="${cx}" cy="${cy}" r="5.6"/>` : kinds[i] ? kindMark(kinds[i], cx, cy, 3.8) : `<circle class="none" cx="${cx}" cy="${cy}" r="3"/>`; }).join('');
  return `<svg viewBox="0 0 112 96" aria-hidden="true">${pts}</svg>`;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// warm: run once the field is first laid, before anything shows on it (app.js: its shaders compile while the cut-in covers it).
export async function runTactical({ battle, hs, looks, troopLooks = {}, view, duel: stage, audio, face, name, D, banner, message, profiles = null, warm = null }) {
  const S = battle.side[hs], E = S.foe, es = hs === 'a' ? 'd' : 'a';
  const root = h('div', { class: 'tq', 'data-side': looks[hs] });
  document.body.append(root);
  // The battle opens paused: orders and tactics (定身 first, say) can be set before anything moves, and
  // nothing advances until the player starts it (开始交战, ▶ 继续 or Space).
  let paused = true, auto = false, speed = paceSpeed(), wake = null, queued = null, casting = false; // queued: tactic the loop plays next; casting: ours is playing
  // The 白兵 plays at half the rate its button reads: the player found the old 0.5× right for 1× and the old 1×
  // for 2× (playtest, 2026-10-29), so 1× is twice the 480-frame round measured in the original.
  const rate = () => speed / 2;
  view.setSpeed(rate()); // starts at the 游戏速度 (src/pace.js); the 0.5×–4× buttons change it for this battle
  const resume = () => { const w = wake; wake = null; w?.(); };
  let opening = null; // the 开始交战 prompt while the opening pause holds
  let pauseClock = () => {}; // the round pace's stopwatch (set by the loop)
  // The one way into the fight from the opening pause (开始交战, ▶ 继续, Space, the pad's Start): a new input, after the prompt came up.
  // Until then (the 白兵战 开始 banner included, before the prompt is up) ▶ 继续 and the pad's Start do nothing.
  let begun = false;
  const begin = (e) => { if (!opening || !fresh(e)) return; begun = true; setPaused(false); };
  // A blow is settled by the rules when it is chosen and shown when it lands (D204): a pause asked for while one is in flight
  // (acting) is remembered (holding) and taken by the loop once it has landed and the field stands still; the button shows the
  // press at once, as a killing blow ends the fight before any pause. A second press while it waits takes it back.
  // Each request supersedes the last (ask): a wait for the field to stand still finishes only the request that began it.
  let acting = false, holding = false, ask = 0;
  const setPaused = (on) => {
    const n = ++ask;
    if (acting) { holding = on; drawConsole(); return; }
    if (on !== paused) pauseClock(on); paused = on;
    if (!on) { holding = false; opening?.remove(); opening = null; resume(); }
    else if (begun && view.busy?.()) {
      // between actions, a squad still falling back from its blow: nothing more is done, and the pause shows once the field stands
      holding = true; drawConsole();
      view.settle().then(() => { if (holding && ask === n) { holding = false; detail(); drawConsole(); } });
      return;
    }
    detail(); drawConsole(); };
  // Each squad's exact strength shows on its bar while the battle is paused (and while Alt is held, app.js); the field holds still.
  const detail = () => { document.body.classList.toggle('tq-detail', paused); view.hold?.(paused); };

  // 资料 (feedback R09, 2026-11-02): both generals' particulars with this battle's 体力 and soldiers. The attacker's sheet is on
  // the left and the defender's on the right, as their cards, troops and 单挑 riders stand on the screen (ours first put a
  // defending player's own sheet under the foe's plate: 暴力倾向@devblog, 2026-11-13); each sheet says whose it is. The battle
  // holds while it is open and goes on as it was (paused or not) once it is closed; nothing is spent.
  let looking = false;
  const showProfiles = async (hp = (s) => battle.side[s].hp) => {
    if (!profiles || looking) return;
    looking = true; const was = paused || holding; setPaused(true);
    // A blow in flight lands first (D204), so the sheet shows the 体力 the cards show. The sheet holds the battle on its own
    // (looking, below in the loop): ▶ 继续 pressed while it waits does not let the fight go on behind it.
    while (acting) await sleep(20);
    if (battle.over) { looking = false; return; }
    try { await profiles(['a', 'd'].map((s) => ({ id: battle.side[s].id, hp: hp(s), soldiers: battle.troops(s), side: s, mine: s === hs }))); } finally { looking = false; setPaused(was); }
  };

  let log0 = null; // a line for the log once it is up (the castle's formation, which is not chosen)
  // ---------- Formation ----------
  // The field is deployed first so the picker sits over the live diorama; redeployed after the choice.
  // ownOnly: while the formation is being chosen only our men stand on the field, as the original shows none of
  // the enemy's until both are chosen (analysis/runtime/skirmish-natural/skirmish-entry.png); pointing at a
  // formation lines ours up in it. The field stays laid, so only the men are made again (tacticalview sameField).
  const redeploy = (ownOnly = false) => {
    battle.units = []; battle.deploy();
    if (ownOnly) battle.units = battle.units.filter((u) => u.side === hs);
    view.build(battle, looks, troopLooks);
  };
  const choosing = !(hs === 'd' && battle.castleDef);
  // Picked, pointed at and deployed are three things (D32 §7): pointing at a card (the pointer, the keys' or the pad's focus) lines
  // ours up in it to look at; a click or the confirm key picks it; only 部署 deploys, and it deploys the picked one, never one only
  // pointed at. The picker opens on the formation he (else the army) deployed last, 长蛇 the first time.
  let selected = choosing ? lastForm.get(S.id) ?? armyForm ?? 0 : 0;
  S.formation = selected;
  redeploy(choosing);
  await warm?.();
  if (choosing) {
    // The squads this general fields and each one's troop type (the split is the same in every formation: core/tactical.js deploy()).
    const kinds = []; for (const u of battle.units) if (u.side === hs && u.kind !== 'gen') kinds[u.idx] = u.kind;
    const count = (k) => kinds.filter((x) => x === k).length;
    let framePick = () => {}; // fits the field between the picker's two bands
    let shown = selected, note = () => {}; // note: what is picked and what is only looked at, set once the picker is made
    const look = (i) => { if (i === shown) return; shown = i; S.formation = i; redeploy(true); note(); };
    S.formation = await new Promise((resolve) => {
      const duelist = (X, cls) => h('div', { class: `tq-vs-side ${cls}` }, figure(X.id), h('b', {}, name(X.id)), h('span', {}, t('tactical.vs_stats', { troops: X.o.soldiers, war: X.o.war, int: X.o.int })));
      const cards = FORMATIONS.map((n, i) => h('button', { class: 'tq-form', 'aria-pressed': 'false', onmouseenter: () => look(i), onfocus: () => look(i),
        onclick: (e) => { if (fresh(e, { pick: true })) choose(i); },
        // From the keys: Enter on another card picks it (the click above); a new Enter on the picked one deploys it (held: refused).
        onkeydown: (e) => { if (e.key === 'Enter' && !e.fromPad && i === selected) { e.preventDefault(); go(e); } } }, // the pad's A comes as an Enter too: it only picks, X deploys
        h('i', { class: 'tq-picked' }, t('tactical.form_picked')),
        h('div', { class: 'tq-form-svg', html: formationSvg(D.formations[i], kinds, hs) }), h('b', {}, n),
        // (the picture shows how each stands; the line says what it is for)
        h('small', {}, t(`tactical.form_note_${FORM_NOTE[i]}`))));
      const peek = h('p', { class: 'tq-peeknote' });
      const go = (e) => {
        if (!fresh(e) || pick.classList.contains('out')) return;
        lastForm.set(S.id, selected); armyForm = selected;
        removeEventListener('resize', framePick);
        pick.classList.add('out'); setTimeout(() => { pick.remove(); resolve(selected); }, 260);
      };
      const deploy = h('button', { class: 'tq-btn primary tq-deploy arming', 'data-pad': 'x', onclick: go });
      note = () => {
        cards.forEach((c, i) => { c.classList.toggle('on', i === selected); c.classList.toggle('peek', i === shown && i !== selected); c.setAttribute('aria-pressed', String(i === selected)); });
        const keys = document.body.dataset.input !== 'pad'; // the pad's 部署 shows its button
        peek.textContent = shown !== selected ? t('tactical.form_preview', { form: FORMATIONS[shown] }) : t(keys ? 'tactical.form_selected_keys' : 'tactical.form_selected', { form: FORMATIONS[selected] });
        deploy.replaceChildren(t('tactical.deploy_form', { form: FORMATIONS[selected] }), h('kbd', { class: 'pad-only' }));
      };
      const choose = (i) => { selected = i; look(i); note(); };
      // The pointer leaving the cards shows the picked one again.
      const forms = h('div', { class: 'tq-forms', onmouseleave: () => look(selected) }, ...cards);
      // The field is the picture to choose by (暴力倾向@devblog, 2026-11-13): the title keeps to a band at the top and the cards to one at
      // the bottom, nothing darkens or blurs the ground between, and the camera fits the board into that gap (framePick), so every
      // squad and its troop chip shows as the pointed-at formation lines them up. The legend names the marks the cards draw.
      const legend = h('div', { class: 'tq-kinds', 'aria-label': t('tactical.our_forces') }, h('span', { class: 'gn' }, h('i', { html: '<svg viewBox="0 0 12 12"><circle class="gn" cx="6" cy="6" r="4.6"/></svg>' }), t('tactical.legend_gen')),
        ...[['inf', t('tactical.legend_inf')], ['arc', t('tactical.legend_arc')], ['cav', t('tactical.legend_cav')]].filter(([k]) => count(k)).map(([k, n]) => h('span', {}, h('i', { html: `<svg viewBox="0 0 12 12">${kindMark(k, 6, 6, 3.8)}</svg>` }), `${n} ×${count(k)}`)));
      const head = h('div', { class: 'tq-form-head' }, h('h2', {}, t('tactical.choose_formation')),
        h('p', { class: 'tq-sub' }, t('tactical.form_sub', { who: name(S.id), troops: S.o.soldiers, foe: name(E.id), foe_troops: E.o.soldiers })));
      const foot = h('div', { class: 'tq-form-foot' }, legend, forms, h('div', { class: 'tq-deploybar' }, peek, deploy));
      const pick = h('div', { class: 'tq-formation' },
        duelist(S, `me ${hs === 'a' ? 'l' : 'r'} ${looks[hs]}`), duelist(E, `foe ${es === 'a' ? 'l' : 'r'} ${looks[es]}`), head, foot);
      framePick = () => { if (pick.isConnected) view.setInsets?.(head.getBoundingClientRect().bottom + 6, Math.max(0, innerHeight - foot.getBoundingClientRect().top + 6)); };
      note();
      root.append(pick);
      framePick(); setTimeout(framePick, 600); addEventListener('resize', framePick); // again once the bands have risen in
      markStage(); // a click, key or press that brought the picker up does not pick or deploy here
      setTimeout(() => deploy.classList.remove('arming'), GUARD);
      cards[selected].focus({ preventScroll: true });
    });
  } else {
    S.formation = 0;
    log0 = t('tactical.log_castle', { who: name(S.id) });
  }
  redeploy();
  battle.aiCommands(es); battle.aiTactic(es);

  // ---------- Console ----------
  const top = h('div', { class: 'tq-top' }), con = h('div', { class: 'tq-console' }), feed = h('div', { class: 'tq-feed' });
  root.append(top, con, feed);
  // 体力 with the capture gate marked on it (playtest of 2026-10-31): under the line, from round 4, two squads
  // alongside may take the general, so the player knows when to switch to 围 instead of striking him dead.
  const hpBar = (s, X, mine) => {
    // once his fate is settled (slain, taken, or gone over his edge) the card says so instead of the capture hint
    const gu = battle.gen(s), fate = X.fate === 'dead' ? t('tactical.fate_dead') : X.fate === 'captured' ? t('tactical.fate_captured') : X.fate === 'defected' ? t('tactical.fate_defected') : gu?.out ? t('tactical.fate_out') : null;
    const gate = battle.captureGate(s), low = !fate && gate != null && X.hp < gate;
    // before round 4 no one is taken yet: the tag says from when, where a pad or a touch has no title to read
    const soon = battle.round < 4 ? t('tactical.from_round4') : '';
    return h('div', { class: `tq-bar hp ${low ? 'low' : ''}`, style: gate != null ? `--gate:${gate}%` : null,
      title: gate == null ? t(battle.isHuman(s) ? 'tactical.hp_tip_mine' : 'tactical.hp_tip_never') : t('tactical.hp_tip_gate', { gate }) },
    h('i', { style: { width: `${Math.max(0, X.hp)}%` } }), gate != null ? h('b', { class: 'gate' }) : null,
    h('span', {}, t('tactical.hp_short', { hp: X.hp }), fate ? h('em', {}, t('tactical.hp_fate', { fate })) : low ? h('em', {}, t(mine ? 'tactical.hp_low_mine' : 'tactical.hp_low_foe', { soon })) : gate == null && !mine ? h('em', {}, t('tactical.hp_never')) : null));
  };
  let toldCapture = false, fxHold = null; // fxHold: the effects as they stood before our cast, shown until its performance has told the outcome
  const card = (s) => {
    const X = battle.side[s], troops = battle.troops(s), mine = s === hs;
    return h('div', { class: `tq-card ${mine ? 'me' : 'foe'} ${s === 'a' ? 'l' : 'r'} ${looks[s]}` },
      profiles ? h('button', { class: 'tq-face', title: t('tactical.profile_tip'), 'aria-label': t('tactical.profile_of', { who: name(X.id) }), onclick: () => showProfiles() }, avatar(X.id)) : h('div', { class: 'tq-face' }, avatar(X.id)),
      h('div', { class: 'tq-info' },
        h('div', { class: 'tq-name' }, name(X.id), h('small', {}, t('tactical.card_army', { army: armyName(X.o.army), lv: X.o.level }))),
        hpBar(s, X, mine),
        h('div', { class: 'tq-bar tr', title: t('tactical.troops_tip') }, h('i', { style: { width: `${Math.min(100, troops / 10)}%` } }), h('span', {}, t('tactical.troops_short', { n: troops }))),
        h('div', { class: 'tq-tp', title: t('tactical.tp_tip') }, ...Array.from({ length: Math.max(X.tp, 0) }, () => h('i')), h('em', {}, t('tactical.tp_short', { n: Math.max(0, X.tp) }))),
        // what works on this general's side (core/tactical.js effects()): a foe's 咒缚 shows on the bound one's card, not the caster's
        h('div', { class: 'tq-fx' }, ...(fxHold?.[s] ?? battle.effects(s)).map((e) => h('span', { class: `fx-${e.id} ${e.bad ? 'bad' : ''}`, title: tn('tactical.fx_tip', e.n, { does: t(`tactical.fx_${e.id}_does`) }) }, h('b', {}, t(`tactical.fx_${e.id}_char`)), tn('tactical.fx_rounds', e.n, { name: t(`tactical.fx_${e.id}_name`) }))))));
  };
  // The cards stand over their own troops, as in the original: the attacker's on the left, the defender's on the right.
  const drawTop = () => top.replaceChildren(card('a'),
    h('div', { class: 'tq-round' }, h('small', {}, t('tactical.round')), h('b', {}, battle.round), h('em', {}, t(`tactical.field_${FIELD[battle.terrain]}`))),
    card('d'));
  let armed = null, armT = 0, aiming = false;
  // Phone: the orders and the tactics stand folded in two narrow strips by the screen's edges (o0無名0o@bilibili: the open
  // panels hid our own lines). A troop type shows only its standing order; a tap on it unfolds its four orders beside it,
  // and a choice folds it again. 全军 and 战术 unfold the same way. One is open at a time; it folds by itself after a while.
  let open = null, openT = 0;
  const unfold = (id) => { open = id; clearTimeout(openT); if (id) openT = setTimeout(() => { if (open === id) { open = null; if (con.isConnected) drawConsole(); } }, 6000); drawConsole(); };
  const arm = (id) => { armed = id; clearTimeout(armT); armT = setTimeout(() => { if (armed === id) { armed = null; if (con.isConnected) drawConsole(); } }, 4500); drawConsole(); };
  // Phone, on the pad (a handheld's own): an order given folds its row away, and the focus goes back to that row's folded button
  // (else the redraw's restore takes the nearest control, 全军撤退 under 全军).
  const padBack = (sel) => { if (document.body.dataset.input === 'pad') con.querySelector(sel)?.focus(); };
  const drawConsole = () => {
    const counts = Object.fromEntries(KINDS.map((k) => [k, battle.live.filter((u) => u.side === hs && u.kind === k).length]));
    // 围 never strikes; whether it can take him is the 体力 bar's gate (core/tactical.js captureGate, endRound).
    const gateE = battle.captureGate(es), ring = gateE == null ? t('tactical.ring_never', { who: name(E.id) }) : t('tactical.ring_gate', { gate: gateE });
    const rows = KINDS.slice().reverse().map((k) => h('div', { class: `tq-row ${counts[k] ? '' : 'none'}${PHONE && open === k ? ' open' : ''}`, 'data-kind': k },
      // (phone, unfolded: the name keeps the folded cell's place and width, so a quick second tap there folds it again and never
      // lands on an order)
      h('span', { class: 'tq-kind', onclick: PHONE ? () => unfold(null) : null }, kindName(k), h('small', {}, k === 'gen' ? '' : `×${counts[k]}`)),
      // (phone, folded: the computer's own order, 'rnd' (core/tactical.js aiCommands, each step a coin for 进 or 待), has no button
      // of the four to show, and the row stood empty after 自动 was turned off (D205, Kim-JUBA@devblog #932): this cell unfolds it)
      PHONE && !(S.cmd[k] in COMMANDS) ? h('button', { class: 'tq-cmd tq-aifold', 'aria-expanded': 'false', 'aria-label': t('tactical.ai_order', { kind: kindName(k) }),
        title: t('tactical.ai_order', { kind: kindName(k) }), disabled: !counts[k] || auto, onclick: () => unfold(k) }, kindName(k)) : null,
      h('div', { class: 'tq-seg', role: 'radiogroup', 'aria-label': t('tactical.orders_of_kind', { kind: kindName(k) }) }, ...Object.entries(COMMANDS).map(([c, label]) => h('button', {
        class: `tq-cmd ${S.cmd[k] === c ? 'on' : ''}`, role: 'radio', 'aria-checked': S.cmd[k] === c, 'aria-label': label, 'data-k': zh(kindName(k)), disabled: !counts[k] || auto,
        title: t('tactical.cmd_tip', { label, tip: t(`tactical.cmd_tip_${c}`, { ring }) }),
        onclick: () => { if (PHONE && open !== k) return void unfold(k); S.cmd[k] = c; if (PHONE) { unfold(null); padBack(`.tq-row[data-kind="${k}"] .tq-cmd.on`); } else drawConsole(); },
      }, h('i', {}, CMD_ICON[c]), cmdShort(c))))));
    // 全军待机 / 全军包围: one press gives every troop type the order (the four segments light up to match).
    const ALL = { wait: [t('tactical.all_wait'), t('tactical.all_wait_tip')], surround: [t('tactical.all_surround'), t('tactical.all_surround_tip', { ring })] };
    const all = h('div', { class: `tq-row tq-all${PHONE && open === 'all' ? ' open' : ''}` }, h('span', { class: 'tq-kind' }, t('tactical.all')),
      PHONE ? h('button', { class: 'tq-cmd tq-fold', 'aria-expanded': String(open === 'all'), disabled: auto || battle.over, onclick: () => unfold(open === 'all' ? null : 'all') }, t('tactical.all')) : null,
      h('div', { class: 'tq-seg', role: 'group', 'aria-label': t('tactical.all_orders') }, ...Object.entries(ALL).map(([c, [label, tip]]) => h('button', {
        class: `tq-cmd tq-allcmd ${KINDS.every((k) => S.cmd[k] === c) ? 'on' : ''}`, 'data-all': c, 'aria-label': label, 'aria-pressed': String(KINDS.every((k) => S.cmd[k] === c)), disabled: auto || battle.over,
        title: t('tactical.cmd_tip', { label, tip }) + (auto ? `\n${t('tactical.auto_note')}` : ''),
        onclick: () => { battle.commandAll(hs, c); log(t('tactical.log_order', { label })); if (PHONE) { unfold(null); padBack('.tq-all .tq-fold'); } else drawConsole(); },
      }, h('i', {}, CMD_ICON[c]), cmdShort(c)))));
    // Phone: a tactic's first tap only says what it does and costs (a mouse reads that off the button's tooltip) and the
    // second casts it; 全军撤退 asks the same way. Either lapses after a few seconds or when another is tapped.
    const told = PHONE && armed ? (armed === 'withdraw' ? t('tactical.told_withdraw') : t('tactical.told_tactic', { name: TACTICS.find((x) => x.id === armed)?.name ?? '', tip: tacticTip(armed) })) : null;
    // 爆炎 flies the way the general faces (D87): its 3×3 is shown on the ground while the button is pointed at, or armed on a
    // phone; facing the board's edge it has nowhere to land and would waste its points, so it waits, saying why.
    const landing = battle.blastAt?.(hs) ?? null; let blastOk = false;
    let running = null; // (phone) the tactic of ours in force, worn by the folded strip
    const tacs = TACTICS.map((tac) => {
      const edge = tac.id === 'blast' && !landing && !!battle.blastAt;
      const ok = S.tp >= tac.cost && battle.canTactic(hs, tac.id) && !edge && !auto && !battle.over && !queued && !casting && !battle.duel;
      if (tac.id === 'blast') blastOk = ok;
      const aimAt = (on) => { if (tac.id !== 'blast') return; aiming = on && ok; view.aim?.(aiming ? landing : null); };
      const live = battle.untold(hs, tac.id) ? 0 : Math.max(0, (fxHold?.fx ?? S.fx)[tac.id] || 0); // ours running: the button wears the rounds left on its corner (not before a cast under 自动 is told)
      if (live && !running) running = [tac, live];
      return h('button', { class: `tq-tac ${live ? `live fx-${tac.id}` : ''}${PHONE && armed === tac.id ? ' armed' : ''}`, disabled: !ok, title: [tacticTip(tac.id), S.tp < tac.cost ? t('tactical.tac_cost_short', { cost: tac.cost, tp: S.tp }) : t('tactical.tac_cost', { cost: tac.cost }), live ? tn('tactical.tac_live', live) : !battle.canTactic(hs, tac.id) ? t('tactical.tac_busy') : edge ? t('tactical.tac_edge') : null].filter((x) => x != null).join('\n'),
        onmouseenter: () => aimAt(true), onfocus: () => aimAt(true), onmouseleave: () => aimAt(false), onblur: () => aimAt(false), onclick: () => { if (queued || casting || battle.duel) return; if (phoneTouch() && armed !== tac.id) { arm(tac.id); unfold('tac'); return; } armed = null; queued = tac.id; if (PHONE) open = null; drawConsole(); resume(); } },
        h('b', {}, tac.name), h('span', {}, tac.cost), live ? h('u', { class: 'tq-tac-live', 'aria-label': tn('tactical.tac_live', live) }, tn('tactical.rounds_short', live)) : null);
    });
    const fold = PHONE ? h('button', { class: `tq-tac tq-tacfold${running ? ` live fx-${running[0].id}` : ''}`, 'aria-expanded': String(open === 'tac'), title: t('tactical.tactics'),
      onclick: () => { if (open === 'tac') armed = null; unfold(open === 'tac' ? null : 'tac'); } },
      h('b', {}, t('tactical.tactics')), h('span', { 'aria-label': t('tactical.tp_tip') }, S.tp), running ? h('u', { class: 'tq-tac-live', 'aria-label': tn('tactical.fold_live', running[1], { name: running[0].name }) }, `${running[0].name}${running[1]}`) : null) : null;
    const tactics = h('div', { class: `tq-tactics${PHONE && open === 'tac' ? ' open' : ''}` }, ...tacs, fold);
    // Two low rows (orders; tactics and controls), so the field keeps most of the screen's height.
    con.replaceChildren(
      h('div', { class: 'tq-orders' }, h('div', { class: 'tq-label' }, t('tactical.orders')), ...rows, all),
      h('div', { class: 'tq-side' }, h('div', { class: 'tq-label' }, t('tactical.tactics')), tactics,
        h('div', { class: 'tq-ctrl' },
          h('button', { class: `tq-btn ${paused || holding ? 'on' : ''}${holding ? ' pending' : ''}`, title: t('tactical.pause_tip'), 'data-pad': 'start', onclick: (e) => (begun ? setPaused(!(paused || holding)) : begin(e)) }, paused || holding ? t('tactical.resume') : t('tactical.pause'), h('kbd', { class: 'pad-only' })),
          h('div', { class: 'tq-speed' }, h('kbd', { class: 'pad-only', 'data-glyph': 'lt' }), ...[0.5, 1, 2, 4].map((v) => h('button', { class: `tq-btn ${speed === v ? 'on' : ''}`, title: v < 1 ? t('tactical.slow_tip') : null, onclick: () => { speed = v; view.setSpeed(rate()); drawConsole(); } }, `${v}×`)), h('kbd', { class: 'pad-only', 'data-glyph': 'rt' })),
          h('button', { class: `tq-btn ${auto ? 'on' : ''}`, title: t('tactical.auto_tip'), 'data-pad': 'y', onclick: () => { auto = !auto; if (auto) { battle.aiCommands(hs); } drawConsole(); } }, t('tactical.auto'), h('kbd', { class: 'pad-only' })),
          h('button', { class: `tq-btn warn${PHONE && armed === 'withdraw' ? ' armed' : ''}`, onclick: () => { if (PHONE && armed !== 'withdraw') { arm('withdraw'); return; } armed = null; battle.withdrawAll(hs); log(t('tactical.log_withdraw_all')); drawConsole(); } }, PHONE && armed === 'withdraw' ? t('tactical.confirm_withdraw') : t('tactical.withdraw_all')))),
      ...(told ? [h('div', { class: 'tq-told' }, told, h('b', {}, t(armed === 'withdraw' ? 'tactical.told_again_withdraw' : 'tactical.told_again')))] : []));
    // the console is drawn anew after each event: the landing follows the general, and goes once 爆炎 cannot be thrown
    view.aim?.((aiming || (PHONE && armed === 'blast')) && blastOk ? landing : null); if (!blastOk) aiming = false;
  };
  // Tell the view how much of the screen the cards and console cover so it frames the field between them.
  const frame = () => { if (root.classList.contains('dueling') || !con.isConnected) return view.setInsets?.(0, 0);
    // Phone: the orders and the tactics stand folded in narrow strips by the left and right edges: the field is framed between
    // them (the folded widths: an unfolded row or grid is a passing thing and does not move the camera), below the top 30 px
    // (the two cards stand in the top corners, clear of the lines in the middle) and above the line of controls.
    if (PHONE) {
      const low = con.querySelector('.tq-ctrl') ?? con;
      const left = Math.max(0, ...[...con.querySelectorAll('.tq-orders .tq-row:not(.open):not(.none)')].map((e) => e.getBoundingClientRect().right));
      const fold = con.querySelector('.tq-tacfold')?.getBoundingClientRect();
      return view.setInsets?.(30, Math.max(0, innerHeight - low.getBoundingClientRect().top + 2), left && left + 4, fold?.width ? innerWidth - fold.left + 4 : 0);
    }
    view.setInsets?.(top.getBoundingClientRect().bottom + 8, Math.max(0, innerHeight - con.getBoundingClientRect().top + 8)); };
  const log = (x) => { feed.prepend(h('p', { html: x })); while (feed.children.length > 7) feed.lastChild.remove(); };
  const update = () => {
    drawTop();
    const F = battle.side[es], gate = battle.captureGate(es);
    if (!toldCapture && gate != null && F.hp > 0 && F.hp < gate) {
      toldCapture = true;
      log(t('tactical.log_capture_hint', { who: name(F.id), hp: F.hp, gate }));
    }
  };
  // The console stays shut until the performance ends: the rules settle at once, and 爆炎, which leaves no running effect
  // to bar a second one, could otherwise be thrown again before the first had landed (devblog #131).
  async function useTactic(id) {
    casting = true; fxHold = { a: battle.effects('a'), d: battle.effects('d'), fx: { ...S.fx } };
    try {
      const ev = battle.tactic(hs, id);
      drawConsole(); drawTop();
      await announce(ev);
    } finally { casting = false; fxHold = null; drawTop(); drawConsole(); }
  }
  async function announce(ev) {
    // Cast → effect → outcome, so the result is not given away before the performance. No sound of its own from the cast to the
    // outcome, as on the original (all six traced, 咒缚 and 挑发 failing too: under the 白兵 theme alone, devblog #786 #787 黑色风车):
    // the remake's war-start phrase here was the original's 升级 phrase (123×4), and a failure added 取消, 爆炎's burst 爆音.
    const mine = ev.side === hs;
    await banner(ev.name, mine ? '#6ab8ff' : '#ff8a70');
    await view.play({ ...ev, type: 'tactic' }, hooks);
    log(t(mine ? 'tactical.log_tactic_ours' : 'tactical.log_tactic_foe', { name: ev.name, result: t(!ev.ok ? 'tactical.tac_failed' : ev.id === 'blast' && !ev.center ? 'tactical.tac_blast_off' : 'tactical.tac_ok') }));
    if (!ev.ok) await banner(t('tactical.banner_failed', { name: ev.name }), '#777');
  }
  const hooks = {
    sfx: (k) => audio.sfx(k),
    update,
    // 追击 at the edge (core/tactical.js pursue()), worded as the original's 18:7E / 18:FA. Silent, hit or not, as on the original
    // (traced 2026-11-26: docs/review-assets/2026-11-26/pursuit-audio); the remake had played the 升级 phrase (123×4) on a hit.
    pursuit: async (ev) => {
      const p = ev.pursuit, nm = name(battle.side[ev.u.side].id), mine = ev.u.side === hs;
      if (p.hit) { await banner(t('tactical.pursued_banner', { who: nm, dmg: p.dmg }), mine ? '#ff8a70' : '#6ab8ff', 1300); }
      else await banner(t('tactical.retreated_banner', { who: nm }), '#a0a0a0', 900);
    },
    round: (ev) => { if (ev.withdraw && ev.withdraw !== hs) log(t('tactical.log_withdraw', { who: name(battle.side[ev.withdraw].id) })); if (auto) { battle.aiCommands(hs); battle.aiTactic(hs); } drawTop(); drawConsole(); },
  };

  // ---------- Duel ----------
  async function runDuel() {
    const duel = battle.duel;
    await view.settle?.();
    view.flush?.(); // the field's last blow, its damage number above all, is played out here, not kept for the return (D204, Codex R5)
    audio.playBgm('bgm-duel');
    // Cut to the 单挑 scene: the field HUD steps aside and both generals ride in before the face-off panel appears.
    // The console goes inert under it, not only see-through: the pad's focus left on an order would otherwise walk its hidden
    // buttons (src/pad.js shown() reads an element's own opacity) and their notes stand over the duel.
    root.classList.add('dueling'); con.inert = true; view.setInsets?.(0, 0);
    await stage.enter(battle, looks);
    // Face-off: a name plate with a live HP bar in each top corner keeps the diorama clear; the order console steps aside.
    // The bar is out of the officer's own 体力 cap (as the 人物志 and war-map bars are), not the 体力 he rode in with,
    // so a general already hurt in the 白兵 enters on a short bar (feedback: 书悦学英语@小红书).
    const full = Object.fromEntries([hs, es].map((s) => { const X = duel.side[s]; return [s, Math.max(maxHp(X.o, X.id), X.hp, 1)]; }));
    const card = (s) => {
      const X = duel.side[s], bar = h('i'), chip = h('u'), hp = h('em'), dface = h('div', { class: 'tq-dface' }, face(X.id, '', 'calm')), dfx = h('span', { class: 'tq-dfx' });
      const el = h('div', { class: `tq-dcard ${s === hs ? 'me' : 'foe'} ${s === 'a' ? 'l' : 'r'} ${looks[s]}` },
        dface,
        h('div', { class: 'tq-dinfo' }, h('b', {}, name(X.id)), h('small', {}, t('duel.stats', { war: X.o.war, int: X.o.int })), h('div', { class: 'tq-dbar' }, chip, bar), h('div', { class: 'tq-dfoot' }, hp, dfx)));
      // 骂倒 on this general: the badge with the actions it still lasts (core/skirmish.js curse), beside his 体力.
      el.fx = () => { const n = duel.curse?.[s] || 0; dfx.replaceChildren(...(n > 0 ? [h('b', {}, t('duel.taunted_char')), tn('duel.taunted_n', n)] : [])); dfx.title = n > 0 ? tn('duel.taunted_tip', n) : ''; };
      // The card shows the HP the audience has seen so far: the rules settle first, the bar moves on the
      // blow's contact event. The bright bar drops at once; the pale chip follows a beat later.
      let chipT = 0;
      el.show = (v) => { const w = `${Math.max(0, (100 * v) / full[s])}%`; bar.style.width = w; clearTimeout(chipT); chipT = setTimeout(() => (chip.style.width = w), 380); hp.textContent = t('duel.hp', { hp: Math.max(0, v) }); };
      el.sync = () => el.show(X.hp);
      el.mood = (m) => { if (dface.firstChild?.dataset.mood !== m) dface.replaceChildren(face(X.id, '', m)); };
      el.hit = () => { el.classList.remove('hit'); void el.offsetWidth; el.classList.add('hit'); };
      return el;
    };
    const cards = { [hs]: card(hs), [es]: card(es) }, acts = h('div', { class: 'tq-duel-mid' }), dlog = h('div', { class: 'tq-dlog', 'aria-live': 'polite' });
    const panel = h('div', { class: 'tq-duel' }, cards.a, h('div', { class: 'tq-duel-vs' }, t('duel.vs')), cards.d, acts); // each plate on its rider's side
    root.append(panel);
    const say = (a) => {
      const me = name(a.by), foe = name(a.by === duel.side[hs].id ? duel.side[es].id : duel.side[hs].id), mine = a.by === duel.side[hs].id;
      const verb = t(`duel.cmd_${a.cmd}`);
      const what = a.cmd === 'surrender' ? t('duel.log_surrender', { foe }) : a.cmd === 'taunt' ? (a.hit ? t('duel.log_taunt_hit', { foe }) : t('duel.log_taunt_fail'))
        : a.cmd === 'persuade' ? t(['', '', 'duel.log_persuade_quit', 'duel.log_persuade_both', 'duel.log_persuade_yield'][a.out] || 'duel.log_persuade_unmoved', { foe })
        : a.cmd === 'retreat' ? (a.hit ? t('duel.log_retreat_hit', { dmg: a.dmg }) : t('duel.log_retreat_ok'))
        : a.dmg > 0 ? t(a.self ? 'duel.log_hit_self' : 'duel.log_hit', { foe, dmg: a.dmg, self: a.self }) : a.self ? t('duel.log_miss_self', { self: a.self }) : t('duel.log_miss');
      dlog.prepend(h('p', { class: mine ? 'me' : 'foe', html: t('duel.log_line', { me, verb, what }) }));
      while (dlog.children.length > 3) dlog.lastChild.remove();
    };
    // The three blows show the chance they really have (`Duel.odds`: the original's table roll, and the 20 our own
    // 骂倒 adds to it), and the 3/10 more that 骂倒 makes each of them do (D29, 2026-11-09; 舍身 and 牵制 2026-11-14).
    const pct = (s, c) => Math.round(duel.odds(s, c)), rage = (s) => (duel.cursed(s) ? h('em', { class: 'up' }, t('duel.dmg_up')) : null);
    const hitSub = (s, c, calm, tail) => { const txt = tail ? `${pct(s, c)}%${tail}` : t('duel.hit_pct', { n: pct(s, c) }); return [duel.cursed(s) ? h('em', { class: 'down' }, txt) : calm ?? txt, rage(s)]; };
    const calmPct = (s, c) => Math.round(realChance(c === 'feint' ? 100 : c === 'desperate' ? 30 : duel.hitChance(s)));
    const atkTip = (s, c) => (duel.cursed(s) ? tn('duel.cursed_tip', duel.curse[s], { from: calmPct(s, c), to: pct(s, c) }) : '');
    const CMDS = [['attack', t('duel.cmd_attack'), (s) => hitSub(s, 'attack')], ['feint', t('duel.cmd_feint'), (s) => hitSub(s, 'feint', t('duel.sub_feint'), t('duel.sub_feint_tail'))], ['desperate', t('duel.cmd_desperate'), (s) => hitSub(s, 'desperate', null, t('duel.sub_desperate_tail'))],
      ['persuade', t('duel.cmd_persuade'), () => t('duel.sub_persuade')], ['taunt', t('duel.cmd_taunt'), () => t('duel.sub_taunt')], ['retreat', t('duel.cmd_retreat'), () => t('duel.sub_retreat')], ['surrender', t('duel.cmd_surrender'), () => t('duel.sub_surrender')]];
    const TIP = Object.fromEntries(CMDS.map(([c]) => [c, t(`duel.tip_${c}`)]));
    // Why a command is unavailable this action (the original greys out the 计略 submenu while a 骂倒 counter runs).
    const blocked = (c) => (c === 'persuade' || c === 'taunt') && !duel.canScheme(hs) ? t('duel.blocked_taunted') : c === 'taunt' && !duel.canTaunt(hs) ? t('duel.blocked_used') : c === 'surrender' && !duel.canSurrender(hs) ? t('duel.blocked_ruler') : null;
    // 降参 cannot be taken back, so it asks first; 取消 returns to the same action's menu.
    const confirmSurrender = () => new Promise((resolve) => {
      const box = h('div', { class: 'tq-ask' }, h('p', {}, t('duel.confirm_surrender', { who: name(duel.side[hs].id), foe: name(duel.side[es].id) }), h('br'), h('small', {}, t('duel.confirm_surrender_note'))),
        h('div', {}, h('button', { class: 'tq-btn warn', onclick: () => { box.remove(); resolve(true); } }, t('duel.surrender')), h('button', { class: 'tq-btn primary', onclick: () => { box.remove(); resolve(false); } }, t('duel.cancel'))));
      root.append(box);
    });
    // The 单挑 starts in the field's mode (自动 or not) and can be taken over or handed back at any time: the
    // switch only changes who picks our general's next command (playtest of 2026-10-30, T09).
    let dAuto = auto, shown = null;
    const toggle = () => h('button', { class: `tq-btn tq-dauto ${dAuto ? 'on' : ''}`, title: dAuto ? t('duel.auto_off_tip') : t('duel.auto_on_tip'),
      'data-pad': 'y', onclick: () => setDAuto(!dAuto) }, t(PHONE ? (dAuto ? 'duel.auto_on_phone' : 'duel.auto_off_phone') : dAuto ? 'duel.auto_on' : 'duel.auto_off'), h('kbd', {}, 'T'));
    const drawDuel = (turn) => {
      shown = turn;
      for (const s of [hs, es]) { cards[s].classList.toggle('turn', s === turn); cards[s].fx(); } // 骂倒's counter drops as the cursed side's action starts (core/skirmish.js next())
      acts.replaceChildren(dlog, turn === hs && !dAuto ? h('div', { class: 'tq-duel-acts' },
        ...CMDS.map(([c, l, sub], i) => h('button', { class: `tq-btn dcmd ${c === 'attack' ? 'primary' : ''}`, disabled: !!blocked(c), title: t('duel.menu_title', { pre: c === 'attack' || c === 'feint' || c === 'desperate' ? atkTip(hs, c) : '', tip: TIP[c], key: i + 1 }), onclick: () => pickCmd?.(c) },
          h('span', {}, l, h('kbd', {}, i + 1)), h('small', {}, ...[blocked(c) || sub(hs)].flat()))),
        // 资料 looks and comes back to this same menu, as in the original: no action and no draw of the dice.
        profiles ? h('button', { class: 'tq-btn dcmd', title: t('duel.profile_tip'), 'data-pad': 'x', onclick: () => showProfiles((s) => duel.side[s].hp) }, h('span', {}, t('duel.profile'), h('kbd', {}, 8))) : null)
        : h('div', { class: 'tq-hint' }, turn == null ? '' : turn === hs ? t('duel.auto_fighting') : t('duel.foe_acting', { who: name(duel.side[es].id) })), toggle());
      // The pad's focus on 攻击 (or the first it can do) as the menu comes up: it was drawn anew, and the focus went with the old one.
      if (document.body.dataset.input === 'pad' && turn === hs && !dAuto && !acts.contains(document.activeElement)) acts.querySelector('.dcmd.primary:not(:disabled), .dcmd:not(:disabled)')?.focus();
    };
    let pickCmd = null;
    // Handing over while our menu is up answers it with the AI's pick; taking over shows the menu at our next action.
    const setDAuto = (on) => { dAuto = on; if (on && pickCmd) pickCmd(duel.aiCommand(hs)); else drawDuel(shown); };
    const keys = (e) => {
      if (looking) return; // the 资料 is open: its own keys only
      const k = keyName(e);
      if (k === 't') { e.preventDefault(); return setDAuto(!dAuto); } // not A: WASD pans
      if (k === '8' && pickCmd && profiles) { e.preventDefault(); return showProfiles((s) => duel.side[s].hp); }
      const i = Number(k) - 1; if (pickCmd && CMDS[i] && !blocked(CMDS[i][0])) { e.preventDefault(); pickCmd(CMDS[i][0]); }
    };
    addEventListener('keydown', keys);
    cards[hs].sync(); cards[es].sync();
    const sideOf = (id) => (duel.side[hs].id === id ? hs : es);
    for (let t; (t = duel.next()); ) {
      drawDuel(t);
      let cmd;
      if (t === hs && dAuto) await sleep(300); // taken over during this beat: the player still gets this action
      if (t === hs && !dAuto) {
        for (;;) {
          cmd = await new Promise((r) => (pickCmd = r));
          if (cmd !== 'surrender' || dAuto) break; // handed to the AI mid-menu: its pick stands
          pickCmd = null; drawDuel(null);
          if (await confirmSurrender()) break;
          if (dAuto) { cmd = duel.aiCommand(t); break; }
          drawDuel(t);
        }
      } else { if (t !== hs) await sleep(300); cmd = duel.aiCommand(t); }
      pickCmd = null; drawDuel(null); // no input until this action and its answer have played out
      // Settle once, then let the performance reveal old → new: each card moves on its contact event.
      const before = { [hs]: duel.side[hs].hp, [es]: duel.side[es].hp };
      const act = duel.act(t, cmd);
      const after = { [hs]: duel.side[hs].hp, [es]: duel.side[es].hp };
      const shown = { ...before };
      const reveal = (id, dmg) => { const s = sideOf(id); shown[s] = Math.max(after[s], shown[s] - dmg); cards[s].show(shown[s]); if (dmg > 0) cards[s].hit(); };
      if (act.cmd === 'surrender') captureSound(audio); // FC $BD33–$BD38, as the general yields
      await stage.view.act(act, { hp: { [duel.side[hs].id]: after[hs], [duel.side[es].id]: after[es] }, onHit: reveal, onSelf: reveal });
      cards[hs].show(after[hs]); cards[es].show(after[es]);
      say(act);
      for (const s of [hs, es]) { cards[s].mood(duel.curse?.[s] > 0 ? 'angry' : 'calm'); cards[s].fx(); } // 原版：被骂倒计数未消时怒容
      drawTop();
    }
    removeEventListener('keydown', keys);
    drawDuel(null); await sleep(400);
    const end = battle.resolveDuel();
    const r = end.res;
    await stage.view.finish(r); // the fall (武将不战死 turns it into r.captured: core/tactical.js), the loser leaving, the winner's salute
    const won = r.winner === S.id;
    if (r.winner != null) cards[sideOf(r.winner) === hs ? es : hs].mood('grief'); // 原版败方「不甘心」用忧容
    // 原版：一方退却时，对手怒容喝止（bank 23 $BAF7，18:2A）
    if (r.retreated != null && r.winner != null) {
      cards[sideOf(r.winner)].mood('angry');
      dlog.prepend(h('p', { class: sideOf(r.winner) === hs ? 'me' : 'foe', html: t('duel.halt_coward', { who: name(r.winner) }) }));
      await sleep(900);
    }
    const outcome = r.dead != null ? t('duel.out_slay', { who: name(r.winner), foe: name(r.dead) }) : r.captured != null ? t('duel.out_capture', { who: name(r.winner), foe: name(r.captured) }) : r.surrendered != null ? t('duel.out_surrender', { who: name(r.surrendered) }) : r.retreated != null ? t('duel.out_routed', { who: name(r.retreated) }) : r.endSkirmish ? t('duel.out_both') : t('duel.out_end');
    const endSound = duelEndSound(r); if (endSound) audio.sfx(endSound);
    await banner(outcome, won ? (looks[hs] === 'attacker' ? '#6ab8ff' : '#ff8a70') : '#a0a0a0');
    // 原版：斩杀特定武将或君主后，胜者得到宝物，留在单挑画面上以讯息窗告知（core/tactical.js duelLoot）；
    // the duel's last line and buttons go first, so the window is the only thing on the bottom of the frame.
    if (r.loot) {
      acts.remove();
      const e = D.equipment[r.loot.eq];
      if (sideOf(r.loot.id) === hs) audio.sfx('sfx-income');
      await message(t('duel.loot_title'), t(e.kind === 'weapon' ? 'duel.loot_weapon' : 'duel.loot_armor', { who: name(r.loot.id), item: equipName(e.id), n: e.kind === 'weapon' ? e.atk : e.dfn }), r.loot.id, sideOf(r.loot.id) === hs ? 'joy' : 'calm');
    }
    panel.remove(); root.classList.remove('dueling'); con.inert = false; setTimeout(frame, 350);
    await stage.view.pullBack();
    if (r.ended || r.defected != null) audio.stopBgm(); // 说得 results 2–4 stop the duel theme at the scene change ($E57F).
    await stage.exit();
    await view.play(end, hooks);
    if (r.dead != null) log(t('duel.log_slain', { who: name(r.dead) }));
    if (r.loot) log(t('duel.log_loot', { who: name(r.loot.id), item: equipName(r.loot.eq) }));
    else if (r.captured != null) log(t('duel.log_captured', { who: name(r.captured) }));
    else if (r.surrendered != null) log(t('duel.log_surrendered', { who: name(r.surrendered) }));
    else if (r.retreated != null) log(t('duel.log_left', { who: name(r.retreated) }));
    if (r.surrendered == null && !r.endSkirmish) audio.playBgm('bgm-skirmish');
    drawTop(); drawConsole();
  }
  async function answerTaunt(ev) {
    // Asked even under 自动: whether our general rides out is the player's call, never taken for them (T09).
    const yes = await new Promise((resolve) => {
      const box = h('div', { class: 'tq-ask' }, h('p', {}, t('duel.challenge', { who: name(battle.side[ev.side].id), foe: name(S.id) })),
        h('div', {}, h('button', { class: 'tq-btn primary', onclick: () => { box.remove(); resolve(true); } }, t('duel.accept')), h('button', { class: 'tq-btn', onclick: () => { box.remove(); resolve(false); } }, t('duel.refuse'))));
      root.append(box);
    });
    const r = battle.answerTaunt(yes);
    if (!r) return;
    if (r.type === 'duel') await runDuel(); else log(t('duel.log_refused'));
  }

  // ---------- Loop ----------
  window.__tq = battle;
  drawTop(); drawConsole();
  // The console rises in with an animation; measure once it settles, and again on every resize.
  setTimeout(frame, 700); addEventListener('resize', frame);
  log(log0 ?? t('tactical.log_formation', { who: name(S.id), form: FORMATIONS[S.formation] }));
  await banner(t('tactical.banner_start'), looks[hs] === 'attacker' ? '#6ab8ff' : '#ff8a70');
  if (paused) {
    opening = h('div', { class: 'tq-ask tq-start' },
      // Phone: a short line, so the prompt keeps clear of the orders beside it (devblog #786 黑色风车; src/phone.css .tq-start)
      PHONE ? h('p', {}, t('tactical.ready'), choosing ? null : h('small', {}, t('tactical.ready_castle_phone', { who: name(S.id) })), h('br'), h('small', {}, t('tactical.ready_hint_phone')))
        : h('p', {}, t('tactical.ready'), choosing ? null : h('small', {}, t('tactical.ready_castle', { who: name(S.id) })), h('br'), h('small', {}, t('tactical.ready_hint')), h('br'), h('small', {}, t('tactical.ready_alt'))),
      h('div', {}, h('button', { class: 'tq-btn primary arming', 'data-pad': 'start', onclick: (e) => begin(e) }, t('tactical.begin'), h('kbd', {}, t('tactical.key_space')))));
    root.append(opening);
    markStage(); // the press that deployed, held or repeated, does not start the fight (D32 §7, §9.1)
    setTimeout(() => opening?.querySelector('.arming')?.classList.remove('arming'), GUARD);
  }
  // Space pauses / resumes outside the 单挑 (where the number keys pick commands) and any dialog.
  const spaceKey = (e) => {
    if (e.code !== 'Space' || looking || (battle.over && !acting) || battle.duel || root.querySelector('.tq-ask:not(.tq-start)') || e.target.closest?.('input, textarea')) return;
    e.preventDefault(); document.activeElement?.blur?.(); // a focused button would also take the Space as a click
    if (!begun) return begin(e); // before the fight: only a new press starts it
    if (!e.repeat) setPaused(!(paused || holding));
  };
  addEventListener('keydown', spaceKey);
  // Phone: held upright the game is covered by 请把手机横过来 (src/phone.css), so a fight under way stops there; the player resumes it.
  const upright = PHONE ? matchMedia('(orientation: portrait)') : null;
  const turned = () => { if (upright.matches && begun && !paused && !holding && (!battle.over || acting) && !battle.duel) setPaused(true); };
  upright?.addEventListener('change', turned);
  detail();
  // The loop is the only driver of animations, tactics and duels, so a click can never start a
  // second duel or animation alongside the one already playing.
  // Round pace: the original spends 480 frames (8 s) on a round, one unit acting after another. Each round
  // gets that budget (at the current speed), shared out over the slots still queued, so a move waits its beat
  // before the next unit goes and a long clash is made up by quicker beats after it. A slot that only stands
  // (待机, 咒缚, blocked) takes no beat, so the share is spread over the part of the slots that acted in the
  // last round (no prediction of the rules, no extra dice), but no act waits longer than one act of the
  // original's round (ORIGINAL.skirmishAct): with most of the field standing, a lone mover walked a step every
  // 5.2 s at 2× (playtest of 2026-10-31, F03). A round that ends early rests one act more at most.
  // The stopwatch stops while paused, in a 单挑 or on a tactic; a beat being waited out ends at once when
  // the player pauses or queues a tactic, so no decision window is cut short.
  // The stopwatch is stopped while anything holds it (the pause, a tactic, a 单挑); overlapping holds — a
  // tactic used while paused — are taken off once.
  let roundAt = performance.now(), slots = Math.max(1, battle.queue.length), acted = 0, share = 1, holds = 0, heldAt = 0, pauseHeld = false;
  const stop = () => { if (holds++ === 0) heldAt = performance.now(); };
  const go = () => { if (--holds === 0) roundAt += performance.now() - heldAt; };
  const heldFor = () => (holds ? performance.now() - heldAt : 0);
  pauseClock = (on) => { if (on === pauseHeld) return; pauseHeld = on; on ? stop() : go(); };
  if (paused) pauseClock(true);
  const off = async (p) => { stop(); try { await p; } finally { go(); } };
  const beatWait = async (ms) => { const end = performance.now() + ms; while (!paused && !queued && !battle.over && performance.now() < end) await sleep(Math.min(30, end - performance.now())); };
  while (!battle.over) {
    // a tactic cast while paused, or a 单挑, plays out in full; the field holds again after it if the battle is still paused
    if (battle.duel) { view.hold?.(false); await off(runDuel()); detail(); continue; }
    if (queued) { const id = queued; queued = null; view.hold?.(false); await off(useTactic(id)); detail(); continue; }
    if (paused) { await new Promise((r) => (wake = r)); continue; }
    const ev = battle.step();
    if (ev?.type === 'tactic') { await off((async () => { await announce(ev); if (ev.ask) await answerTaunt(ev); })()); drawTop(); drawConsole(); continue; }
    if (battle.duel) { if (ev) await view.play(ev, hooks); await off(runDuel()); continue; }
    if (!ev) { if (battle.awaitTaunt) await off(answerTaunt({ side: battle.awaitTaunt })); continue; }
    const t0 = performance.now(), budget = ORIGINAL.skirmishRound / rate(), left = battle.queue.length + 1;
    if (ev.type === 'capture') captureSound(audio);
    acting = true;
    try { await view.play(ev, hooks); if (holding || looking) await view.settle?.(); } finally { acting = false; }
    if (holding || looking) { holding = false; if (battle.over) drawConsole(); else setPaused(true); }
    if (ev.type === 'round') {
      const rest = Math.min(ORIGINAL.skirmishAct / rate(), budget - (performance.now() - roundAt - heldFor()));
      if (rest > 0) await beatWait(rest);
      share = Math.max(0.2, acted / slots); acted = 0;
      roundAt = performance.now(); if (holds) heldAt = roundAt;
      slots = Math.max(1, battle.queue.length);
    } else if (ev.type !== 'idle') {
      acted++;
      const used = t0 - roundAt;
      const beat = Math.min(ORIGINAL.skirmishAct / rate(), Math.max(0, (budget - used) / Math.max(1, left * share)));
      const wait = t0 + beat - performance.now();
      if (wait > 0) await beatWait(wait);
    }
    if (ev.type === 'attack' && ev.kill && ev.t.kind === 'gen') log(t('tactical.log_killed', { who: name(battle.side[ev.t.side].id) }));
    if (ev.type === 'attack' && ev.spared) log(t('tactical.log_captured', { who: name(battle.side[ev.t.side].id) }));
    if (ev.type === 'exit' && ev.pursuit) {
      const p = ev.pursuit, nm = name(battle.side[ev.u.side].id);
      log(p.hit ? t('tactical.log_pursued', { who: nm, dmg: p.dmg, from: p.from, to: p.from - p.dmg }) : t('tactical.log_escaped', { who: nm }));
      if (p.fell) log(t(p.fell === 'dead' ? 'tactical.log_killed' : 'tactical.log_captured', { who: nm }));
    }
  }
  removeEventListener('keydown', spaceKey); opening?.remove(); upright?.removeEventListener('change', turned); view.hold?.(false);
  document.body.classList.remove('tq-detail');
  await view.settle?.();
  const res = battle.result();
  // ---------- Result ----------
  const why = t(['dead', 'capture', 'defect', 'retreat', 'time', 'parley'].includes(battle.over.why) ? `tactical.why_${battle.over.why}` : 'tactical.why_end');
  const sum = h('div', { class: 'tq-result' }, h('div', { class: 'tq-kicker' }, t('tactical.result_kicker')), h('h2', {}, why),
    h('div', { class: 'tq-res-row' }, ...['a', 'd'].map((s) => h('div', { class: `tq-res ${looks[s]}` }, h('b', {}, name(battle.side[s].id)),
      h('span', {}, t('tactical.res_lost', { n: s === 'a' ? res.lossA : res.lossD })), h('span', {}, t('tactical.res_left', { troops: res[s].soldiers, hp: res[s].hp })),
      battle.side[s].pursuit ? h('span', { class: 'tq-res-note' }, battle.side[s].pursuit.hit ? t('tactical.res_pursued', { dmg: battle.side[s].pursuit.dmg }) : t('tactical.res_escaped')) : null,
      res[s].fate ? h('em', {}, t(`tactical.fate_${res[s].fate}`)) : null))),
    h('button', { class: 'tq-btn primary', onclick: () => done?.() }, t('tactical.back_to_war')));
  con.inert = true; // The orders fade out under the result and must leave keyboard and pad navigation.
  root.append(sum);
  let done; await new Promise((r) => { done = r; setTimeout(r, auto ? 2500 : 60000); });
  root.remove(); removeEventListener('resize', frame); view.setInsets?.(0, 0);
  return res;
}

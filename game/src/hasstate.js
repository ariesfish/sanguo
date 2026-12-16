// State classes in place of CSS :has() and container queries, which an Android WebView older than Chromium 105 does not know: a
// rule with :has() is dropped whole there (with every selector listed beside it), and the AOSP WebView of an Android handheld
// (Odin 2 Portal: 101, 2026-11-28) cannot be updated. Each class below stands for one condition the stylesheets used to ask of
// the DOM; ui.css and phone.css select the class instead (tests/csscompat.test.mjs keeps :has() and @container out of them).
//
// One MutationObserver on <body> re-runs the checks after every change to the tree, a class, `hidden` or `open`. Its callback is
// a microtask, so the classes are in place before the frame is drawn, as :has() was; a class changed here wakes it once more and
// that run finds nothing to change. Code that measures the layout in the same task as the change that flips a class can call
// syncHas() first.
// Widths (@container, cqw) come from a ResizeObserver, which reports after layout and before paint.

// Classes on <body>: set while an element matching the selector is in the page.
const BODY = [
  ['h-vigdim', '.vig-dim'], // ui.css: a show is up, the command preview hides
  ['h-tq', '.tq'], // ui.css: a 白兵 or 单挑 HUD is up
  ['h-dialog', '#ui-top .shade, [role=dialog]'], // ui.css: a window has the screen (the AI-win vignette hides)
  ['h-deploy', '.deploybtn'], // ui.css: deploying on the flat war map (the box takes the log's place)
  ['h-roster', '.warroster:not([hidden])'], // phone.css: the war roster is open (toasts move over)
  ['h-actpanel', '.actpanel'], // phone.css: a unit's action panel is open
  ['h-compare', '.unitpanel.compare'], // phone.css: the foe's card beside ours
  ['h-acts-open', '.dock .acts:not([hidden])'], // phone.css: a command list is open (on a narrow phone the city panel hides)
];
// Classes on each element matching the first selector, while the test holds for it.
const kid = (sel) => (el) => !!el.querySelector(`:scope > ${sel}`);
const has = (sel) => (el) => !!el.querySelector(sel);
const ON = [
  ['.tt-menu', 'h-n3', (el) => el.children.length >= 3], // the title menu with 继续 (three or more items)
  ['.tt-menu', 'h-n4', (el) => el.children.length >= 4],
  ['.rulers', 'h-picked', has('.ruler.on')],
  ['.modal', 'h-wiki', kid('.wiki')],
  ['.modal', 'h-slots', kid('.slots')], // the record slots: the list scrolls between a fixed title and foot
  ['.modal', 'h-otree', kid('.otree')],
  ['.logwrap', 'h-logempty', kid('.logbox:empty')],
  ['#ui-top', 'h-shade', kid('.shade')],
  ['.tq-btn.dcmd small', 'h-em', has('em')],
  ['.tq-duel-mid', 'h-quiet', (el) => !!el.querySelector('.tq-hint:empty') && !!el.querySelector('.tq-dlog:empty')],
  ['.tq', 'h-result', has('.tq-result')], // the 白兵 result: the speed bar and the feed fade and take no clicks
  ['.tq', 'h-orders', has('.tq-row.open, .tq-tactics.open')],
  ['.tq-orders', 'h-row', has('.tq-row.open')],
  ['.unitpanel', 'h-acts', kid('.acts:not(:empty)')],
  ['.actpanel', 'h-run', has('.ap-run')],
  ['.ap-btns', 'h-aim', has('.ap-aim')],
  ['.topbar', 'h-hints', has('.record-hints:not(:empty)')],
  ['.citypanel', 'h-noroster', kid('.roster:empty')],
  ['.modal .row', 'h-nudge', has('.nudge')],
];
// Classes put on the parent of each element matching the selector (cells that never lose what is in them).
const PARENT = [['.otable td > .gearcell', 'h-gear']];

// Widths: `.unitpanel .info` narrower than 268 px gets h-narrow (was @container (max-width: 268px)); `.ctl-fig` gets --fig-w, its
// width, for the labels sized by it (was 5.2cqw).
const sized = new WeakSet();
const ro = typeof ResizeObserver === 'function' ? new ResizeObserver((entries) => {
  for (const { target: el, contentRect: r } of entries) {
    if (el.classList.contains('ctl-fig')) el.style.setProperty('--fig-w', `${r.width}px`);
    else el.classList.toggle('h-narrow', r.width > 0 && r.width <= 268);
  }
}) : null;

const set = (el, cls, on) => { if (el.classList.contains(cls) !== on) el.classList.toggle(cls, on); };
export function syncHas() {
  const body = document.body; if (!body) return;
  for (const [cls, sel] of BODY) set(body, cls, !!document.querySelector(sel));
  for (const [sel, cls, test] of ON) for (const el of document.querySelectorAll(sel)) set(el, cls, test(el));
  for (const [sel, cls] of PARENT) for (const el of document.querySelectorAll(sel)) set(el.parentElement, cls, true);
  if (ro) for (const el of document.querySelectorAll('.unitpanel .info, .ctl-fig')) if (!sized.has(el)) { sized.add(el); ro.observe(el); }
}

if (globalThis.document?.body && typeof MutationObserver === 'function') {
  new MutationObserver(syncHas).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['class', 'hidden', 'open', 'role'] });
  syncHas();
}

// The strategy top bar against the ☰ 系统 (System) button in each language (简体, 繁體, ?lang=en), at the desktop window's sizes
// and the common laptop and monitor widths: the bar never runs under the button or off the screen, every button on it can be
// clicked (道路, 势力, 人物志), and the city panel and the right column start under it however many rows it takes. The bar is as
// wide as its text and English is the widest: at 1280×800 its one line ran under ☰ System and covered Roster (app.js
// fitTopbar, ui.css .topbar.wrap). Where the line fits it stays one line in the middle, as before.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startGame, skipIntro, closeMessages } from './game.mjs';

const SIZES = [[1024, 600], [1100, 650], [1101, 650], [1200, 700], [1280, 800], [1366, 768], [1440, 900], [1600, 900], [1920, 1080]];
// The title's first button and the ruler's name, as each language shows them.
const LANGS = { hans: ['新的征程', '刘备'], hant: ['新的征程', '劉備'], en: ['New campaign', 'Liu Bei'] };
let game;
before(async () => { game = await startGame({ width: 1280, height: 800 }); });
after(() => game?.close());

async function campaign(lang) {
  const [start, ruler] = LANGS[lang], page = await game.open(`&lang=${lang}`);
  await skipIntro(page);
  await page.getByText(start).click();
  await page.locator('.level', { hasText: 'LEVEL 1' }).click();
  await page.locator('.ruler', { hasText: ruler }).click(); await page.locator('.ruler', { hasText: ruler }).click();
  await page.waitForFunction(() => document.body.dataset.screen === 'strategy');
  const stop = closeMessages(page, { aiTurns: true });
  try { await page.waitForFunction(() => { const g = window.__game.g; return g.current === g.player && !document.querySelector('.aiturn, .panel.msg'); }, null, { timeout: 90000 }); } finally { stop(); }
  // Wide numbers in the bar, as tests/hudlayout.test.mjs has them: a rich home city, chosen so its panel shows.
  await page.evaluate(() => {
    const { g, strategy } = window.__game, c = g.cities[g.factions[g.player].city];
    c.gold = 12094; c.rice = 20644; strategy.refresh(g); window.__game.debug.hud();
  });
  return page;
}

const look = (page) => page.evaluate(() => {
  const R = (s) => { const e = document.querySelector(s); return e && e.getClientRects().length ? e.getBoundingClientRect() : null; };
  const bar = R('.topbar'), sys = R('.sysmenu-btn'), city = R('.citypanel'), right = R('.rightcol');
  const ov = (a, b) => Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) * Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
  const covered = [...document.querySelectorAll('.topbar button')].filter((b) => {
    const r = b.getBoundingClientRect(), hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return !hit || !b.contains(hit);
  }).map((b) => b.textContent.trim());
  return {
    overSys: Math.round(ov(bar, sys)), inside: bar.left >= 0 && bar.right <= innerWidth, covered,
    under: [city && city.top < bar.bottom ? 'city panel' : null, right && right.top < bar.bottom ? 'right column' : null].filter(Boolean),
    centred: Math.abs((bar.left + bar.right) / 2 - innerWidth / 2) <= 1, oneLine: bar.height < 50,
  };
});

for (const lang of Object.keys(LANGS)) {
  test(`${lang}: the top bar keeps clear of ☰ 系统 and stays on screen at every size, every button on it clickable`, async () => {
    const page = await campaign(lang);
    try {
      for (const [width, height] of SIZES) {
        await page.setViewportSize({ width, height }); await page.waitForTimeout(150); // the resize event places the HUD
        const r = await look(page), at = `${lang} ${width}×${height}`;
        assert.deepEqual({ overSys: r.overSys, inside: r.inside, covered: r.covered, under: r.under }, { overSys: 0, inside: true, covered: [], under: [] }, at);
        // Where the line fits, as before: one line in the middle (Chinese from 1101 wide; English on a wide monitor).
        if (width >= 1600 || (lang !== 'en' && width > 1100)) assert.ok(r.centred && r.oneLine, `${at}: ${JSON.stringify(r)}`);
      }
      assert.deepEqual(page.errors, []);
    } finally { await page.context().close(); }
  });
}

// The open menu sits in the System button's wrapper (.sysbtns) and widens it leftward. A placement while it is open (here the window
// resized) must still fit the bar to the button: once the menu closes, nothing places the HUD again, so a bar fitted to the open menu
// stayed wrapped at the left on a 1920-wide screen where its line fits in the middle (review of PR #9).
test('en: a placement while the System menu is open leaves the bar as it is with the menu closed', async () => {
  const page = await campaign('en');
  try {
    await page.setViewportSize({ width: 1920, height: 1080 }); await page.waitForTimeout(150);
    assert.ok((await look(page)).centred, 'one line in the middle before the menu opens');
    await page.locator('.sysmenu-btn').click();
    await page.waitForFunction(() => !document.querySelector('.sysmenu-list').hidden);
    await page.setViewportSize({ width: 1920, height: 1079 }); await page.waitForTimeout(150); // the resize event places the HUD
    await page.locator('.sysmenu-btn').click();
    await page.waitForFunction(() => document.querySelector('.sysmenu-list').hidden);
    await page.waitForTimeout(150);
    const r = await look(page), wrapped = await page.evaluate(() => document.querySelector('.topbar').classList.contains('wrap'));
    assert.ok(r.centred && r.oneLine && !wrapped, JSON.stringify({ ...r, wrapped }));
    assert.deepEqual(page.errors, []);
  } finally { await page.context().close(); }
});

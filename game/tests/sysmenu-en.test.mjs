// The ☰ System menu and the Guide in English (?lang=en). English labels run longer than the 2–4 Chinese characters the
// menu was laid out for, so every row must still sit inside the window and show its whole text at the desktop window's
// sizes, as tests/sysmenu.test.mjs checks the Chinese menu (here on the title, where no campaign is needed).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startGame, skipIntro } from './game.mjs';

const SIZES = [[1600, 900], [1280, 800], [1024, 600]];
const ROWS = '.sysmenu-list button, .sysmenu-list label';
let game, page;

before(async () => {
  game = await startGame({ width: 1600, height: 900 });
  page = await game.open('&lang=en');
});
after(() => game?.close());

const lostRows = () => page.evaluate((sel) => {
  const lost = [], list = document.querySelector('.sysmenu-list');
  for (const el of list.querySelectorAll(sel)) {
    const r = el.getBoundingClientRect(), name = el.textContent.trim();
    const inside = r.top >= 0 && r.left >= 0 && r.bottom <= innerHeight && r.right <= innerWidth;
    if (!inside) lost.push(`${name} outside`);
    else if (el.scrollWidth > el.clientWidth + 1) lost.push(`${name} clipped`);
  }
  if (list.scrollHeight > list.clientHeight + 1 || list.scrollWidth > list.clientWidth + 1) lost.push('the menu needs scrolling');
  return lost;
}, ROWS);

test('English: the title\'s ☰ System menu fits every desktop window size and its rows read in English', async () => {
  await skipIntro(page);
  assert.equal(await page.evaluate(() => document.documentElement.lang), 'en');
  assert.equal((await page.locator('.sysmenu-btn').textContent()).trim(), '☰ System');
  await page.click('.sysmenu-btn');
  for (const label of ['Guide', 'Save editor', /^Sound O(n|ff)$/]) assert.ok(await page.locator('.sysmenu-list button', { hasText: label }).count(), String(label));
  for (const [width, height] of SIZES) {
    await page.setViewportSize({ width, height }); await page.waitForTimeout(150);
    assert.deepEqual(await lostRows(), [], `${width}x${height}`);
  }
  await page.setViewportSize({ width: 1600, height: 900 });
});

test('English: the Guide opens with its English headings', async () => {
  if (await page.locator('.sysmenu-list').isHidden()) await page.click('.sysmenu-btn');
  await page.locator('.sysmenu-list button', { hasText: 'Guide' }).click();
  await page.waitForSelector('.help');
  const heads = await page.locator('.help h4').allTextContents();
  for (const h of ['Controls', 'Strategy', 'Place names', 'War', 'Melee and duels']) assert.ok(heads.includes(h), `${h} in ${heads.join(', ')}`);
  assert.match(await page.locator('.placenames-help').textContent(), /^Showing (the )?(Original|Historical) place names/);
  await page.locator('.modal .foot .btn', { hasText: 'Close' }).click();
  assert.deepEqual(page.errors, []);
});

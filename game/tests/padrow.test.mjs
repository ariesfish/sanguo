// Left and right on the pad stay in the row they are pressed in (feedback D210, 路边@devblog): a control just below that lies a
// little that way must not win over the next one along the row (pad.js walk). The 人物志's filters and the 连续执行 count of a
// 搜索 were out of reach of the pad before.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startGame, newCampaign, cmd } from './game.mjs';
import { XBOX, padTap } from './pad.mjs';

let game;
before(async () => { game = await startGame({ width: 1280, height: 800 }); });
after(() => game?.close());

const at = (page) => page.evaluate(() => { const a = document.activeElement; return a && a !== document.body ? (a.getAttribute('aria-label') || a.textContent.trim()) : null; });

test('left and right keep to their row: the 人物志 filters and the 搜索 count', async () => {
  const page = await game.open('', { setup: XBOX });
  page.setDefaultTimeout(8000);
  await page.evaluate(async () => { (await import('./src/vignette.js')).setVignettes(false); });
  await newCampaign(page);
  await page.waitForFunction(() => !document.querySelector('.banner, .shade'));
  await page.evaluate(() => { window.__game.g.books = 12; });

  // 搜索 with several books: the confirmation opens on 确定. Up is 最多 above it; left from 最多 is ＋ beside it (not 取消 below).
  await cmd(page, '城', '搜索');
  await page.locator('.modal tr[data-id]').first().click();
  await page.locator('.modal .runok').waitFor();
  await padTap(page, 'up', { wait: 200 });
  assert.equal(await at(page), '最多');
  await padTap(page, 'left', { wait: 200 });
  assert.equal(await at(page), '多一次', '← from 最多 stays in the count row');
  await padTap(page, 'a', { wait: 200 });
  assert.equal(await page.locator('.modal .runtimes b').textContent(), '2', 'A on ＋ adds a time');
  await padTap(page, 'left', { wait: 200 });
  assert.equal(await at(page), '少一次');
  await padTap(page, 'right', { wait: 200 }); await padTap(page, 'right', { wait: 200 });
  assert.equal(await at(page), '最多', '→ back along the row');
  // ＋ pressed up to the most goes out under the focus: it passes to −, and the next A takes one off (not 确定, which would spend the books).
  await padTap(page, 'left', { wait: 200 });
  assert.equal(await at(page), '多一次');
  const count = () => page.locator('.modal .runtimes b').textContent();
  for (let i = 0; i < 20 && (await count()) !== '12'; i++) await padTap(page, 'a', { wait: 150 });
  assert.equal(await count(), '12');
  assert.equal(await at(page), '少一次', 'at the most the focus went to −');
  await padTap(page, 'a', { wait: 200 });
  assert.equal(await count(), '11', 'the next A takes one off');
  assert.ok(await page.locator('.modal .runok').count(), 'still asking');
  // From 确定, left is 取消 in the same row.
  await page.locator('.modal .runok').focus();
  await padTap(page, 'left', { wait: 200 });
  assert.equal(await at(page), '取消');
  await padTap(page, 'b', { wait: 300 });
  await page.waitForFunction(() => !document.querySelector('.modal .runok'));
  for (let i = 0; i < 4 && (await page.evaluate(() => !!document.querySelector('.shade'))); i++) await padTap(page, 'b', { wait: 300 });
  for (let i = 0; i < 3 && (await page.evaluate(() => !!document.querySelector('.citypanel'))); i++) await padTap(page, 'b', { wait: 300 });

  // 人物志 (X): right along the 身份 chips goes on to the name box and the 势力 filter, not down into the table's 武 / 智 headers.
  await padTap(page, 'x', { wait: 400 });
  await page.locator('.wikitable').waitFor();
  await page.locator('.wikistates .btn').first().focus();
  const chips = await page.locator('.wikistates .btn').count();
  const seen = [];
  for (let i = 0; i < chips + 2; i++) {
    await padTap(page, 'right', { wait: 120 });
    seen.push(await page.evaluate(() => { const a = document.activeElement; return a.closest('.wikibar') ? (a.getAttribute('aria-label') || a.textContent.trim()) : `out:${a.textContent.trim()}`; }));
    if (seen.at(-1) === '势力') break;
  }
  assert.equal(seen.at(-1), '势力', `→ stays in the bar until the filters: ${seen.join(' → ')}`);
  assert.ok(!seen.some((s) => s.startsWith('out:')), seen.join(' → '));
  // ← walks back the same way into the chips.
  await page.locator('.wikibar input[type=search]').focus();
  await padTap(page, 'left', { wait: 150 });
  assert.ok(await page.evaluate(() => !!document.activeElement.closest('.wikistates')), 'left from the name box is the last chip');
  // The bar's two filters: ←/→ walk on along the bar (to 城市 too), ↑/↓ step through the options, each step filtering the list.
  const sel = (label) => page.evaluate((l) => { const s = document.querySelector(`.wikibar select[aria-label="${l}"]`); return { i: s.selectedIndex, n: s.options.length, on: document.activeElement === s }; }, label);
  const total = () => page.locator('.wiki .foot .count').textContent();
  await page.locator('.wikibar select[aria-label="势力"]').focus();
  const fac0 = await sel('势力'), list0 = await total();
  await padTap(page, 'right', { wait: 150 });
  const city0 = await sel('城市');
  assert.ok(city0.on, '→ from 势力 is 城市');
  assert.equal((await sel('势力')).i, fac0.i, '→ leaves 势力 as it was');
  await padTap(page, 'down', { wait: 150 });
  assert.equal((await sel('城市')).i, city0.i + 1, '↓ is the next city');
  await padTap(page, 'up', { wait: 150 });
  assert.equal((await sel('城市')).i, city0.i, '↑ the one before');
  await padTap(page, 'left', { wait: 150 });
  assert.ok((await sel('势力')).on, '← from 城市 is 势力');
  await padTap(page, 'down', { wait: 150 });
  assert.equal((await sel('势力')).i, fac0.i + 1, '↓ is the next house');
  assert.notEqual(await total(), list0, 'and the list is filtered by it');
  await padTap(page, 'up', { wait: 150 });
  assert.equal((await sel('势力')).i, fac0.i);
  await padTap(page, 'left', { wait: 150 });
  assert.equal(await at(page), '查找武将', '← from 势力 is the name box');
  assert.deepEqual(page.errors, []);
});

// The 白兵 and its 单挑 in English (?lang=en): the formation picker, the console and cards, and the duel panel show no Chinese
// and no untranslated message id, text or tooltip. Strings from core/tactical.js's own tables (formation, order and tactic
// names) are left out of the check: that module's text is core's to translate.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startGame } from './game.mjs';

let game;
before(async () => { game = await startGame(); });
after(() => game?.close());

// Every text node and every title / aria-label / placeholder under the selector, with core/tactical.js's names cut out.
const shown = (page, sel) => page.evaluate(async (sel) => {
  const T = await import('./src/core/tactical.js');
  const core = [...Object.values(T.COMMANDS), ...T.TACTICS.map((x) => x.name), ...T.FORMATIONS].filter(Boolean).sort((a, b) => b.length - a.length);
  const out = [];
  for (const root of document.querySelectorAll(sel)) {
    const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let n; (n = walk.nextNode());) if (n.textContent.trim()) out.push(n.textContent);
    for (const el of [root, ...root.querySelectorAll('*')]) for (const a of ['title', 'aria-label', 'placeholder', 'data-n', 'data-k']) if (el.getAttribute(a)) out.push(el.getAttribute(a));
  }
  return out.map((s) => core.reduce((x, c) => x.split(c).join(''), s));
}, sel);
const bad = (texts) => texts.filter((s) => /[\u3400-\u9fff\u3000-\u303f\uff00-\uffef]|\b(tactical|duel)\.[a-z_]+/.test(s));

test('English: the 白兵 and the 单挑 show English only', async () => {
  const page = await game.open('&lang=en');
  assert.equal(await page.evaluate(() => document.documentElement.lang), 'en');
  await page.evaluate(() => { window.__game.debug.quickTactical(153, 191, 2, { human: 'a' }); });
  await page.waitForSelector('.tq-form', { timeout: 60000 });
  const picker = await shown(page, '.tq');
  assert.ok(picker.some((s) => s.includes('Choose Formation')), picker.join(' | '));
  assert.deepEqual(bad(picker), [], 'the formation picker');
  await page.locator('.tq-form').first().click(); await page.locator('.tq-deploy:not(.arming)').click();
  await page.waitForSelector('.tq-start button', { timeout: 30000 });
  const field = await shown(page, '.tq');
  assert.ok(field.some((s) => s.includes('Engage')), field.join(' | '));
  assert.deepEqual(bad(field), [], 'the console, the cards and the opening prompt');
  await page.locator('.tq-start button:not(.arming)').click();
  await page.evaluate(() => window.__tq.startDuel('a'));
  await page.waitForSelector('.tq-dcard.foe', { timeout: 30000 });
  await page.waitForSelector('.tq-duel-acts button, .tq-hint:not(:empty)', { timeout: 30000 });
  const duel = await shown(page, '.tq-duel');
  assert.ok(duel.some((s) => s.includes('Duel')), duel.join(' | '));
  assert.deepEqual(bad(duel), [], 'the duel panel');
  assert.deepEqual(page.errors, []);
  await page.context().close();
});

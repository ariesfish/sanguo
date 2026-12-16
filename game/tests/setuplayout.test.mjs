// The opening screen (选择难度 / 选择君主): at common desktop sizes the sticky 返回/开始 bar must not cover the ruler cards' last
// line (their 州名). At 1280×720 it covered it by 72 px, and by 18 px on 袁绍's card at 1366×768, which sits right under 开始
// (界面说明文字整改清单_2026-11-30). ui.css closes up the spacing under 880 px high and lets the cards shrink to 232 px (156 px at 640 high and under: 1024×600).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startGame, skipIntro } from './game.mjs';

let game;
before(async () => { game = await startGame({ width: 1280, height: 800 }); });
after(() => game?.close());

test('返回/开始 leaves every ruler card and its 州名 in sight at common desktop sizes', async () => {
  const page = await game.open();
  try {
    await skipIntro(page);
    await page.getByText('新的征程').click();
    await page.waitForSelector('.setup .ruler small.towns');
    const issues = [];
    for (const [width, height] of [[1280, 800], [1280, 720], [1366, 768], [1366, 657], [1024, 768], [1440, 900], [1920, 1080], [1024, 600]]) {
      await page.setViewportSize({ width, height });
      await page.mouse.move(2, 2); await page.waitForTimeout(400); // no card raised by the pointer, its transition over
      const m = await page.evaluate(() => {
        const setup = document.querySelector('.setup'), foot = document.querySelector('.setup-foot'), top = foot.getBoundingClientRect().top;
        const cards = [...document.querySelectorAll('.ruler')].map((c) => ({ name: c.querySelector('b').textContent, bottom: c.getBoundingClientRect().bottom,
          towns: c.querySelector('small.towns').getBoundingClientRect().bottom, height: c.getBoundingClientRect().height }));
        const hits = [...foot.querySelectorAll('.btn')].map((x) => { const b = x.getBoundingClientRect(), e = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2); return x === e || x.contains(e); });
        return { scroll: setup.scrollHeight - setup.clientHeight, top, cards, hits, heads: [...setup.querySelectorAll('h2')].map((h) => h.textContent) };
      });
      const at = `${width}×${height}`;
      if (m.scroll > 0) issues.push(`${at}: the screen scrolls ${m.scroll} px`);
      for (const c of m.cards) {
        if (c.towns > m.top) issues.push(`${at}: ${c.name}'s 州名 is ${Math.round(c.towns - m.top)} px under the bar`);
        if (c.bottom > m.top + 1) issues.push(`${at}: ${c.name}'s card is ${Math.round(c.bottom - m.top)} px under the bar`);
        if (c.height < (height <= 640 ? 155 : 231)) issues.push(`${at}: ${c.name}'s card is only ${c.height} px high`);
      }
      if (!m.hits.every(Boolean)) issues.push(`${at}: 返回/开始 cannot be clicked`);
      assert.deepEqual(m.heads, ['选择难度', '选择君主']);
    }
    assert.deepEqual(issues, []);
    assert.deepEqual(page.errors, []);
  } finally { await page.context().close(); }
});

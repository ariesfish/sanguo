import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startGame, newCampaign } from './game.mjs';

test('the folded phone city panel shows the full officer and troop counts', async () => {
  const game = await startGame({ width: 667, height: 360 });
  try {
    const page = await game.open('&phone');
    await newCampaign(page);
    const panel = page.locator('.citypanel');
    const counts = panel.locator('[data-k="officers"], [data-k="troops"]');
    const clipped = () => counts.evaluateAll((nodes) => nodes.filter((node) => {
      const row = node.getBoundingClientRect(), panel = node.closest('.citypanel').getBoundingClientRect();
      return row.height === 0 || row.top < panel.top - 1 || row.bottom > panel.bottom + 1;
    }).map((node) => node.dataset.k));

    assert.equal(await counts.count(), 2);
    assert.equal(await page.locator('body.city-open').count(), 0);
    assert.deepEqual(await clipped(), []);
    await panel.locator('header').click();
    assert.equal(await page.locator('body.city-open').count(), 1);
    assert.ok(await panel.locator('.roster .off').first().isVisible());
    assert.deepEqual(await clipped(), []);
    await panel.locator('header').click();
    assert.equal(await page.locator('body.city-open').count(), 0);
    assert.deepEqual(await clipped(), []);
    assert.deepEqual(page.errors, []);
  } finally {
    await game.close();
  }
});

// The panel tucks away to a tab on the left edge (bili_20035525053@bilibili, 2026-11-28): ◂ in its header folds it to the tab, a tap
// on the tab brings the numbers back, a tap on the header then opens the details. The choice is kept over a change of city and a reload.
test('the phone city panel tucks away to a tab and comes back in two taps', async () => {
  const game = await startGame({ width: 800, height: 360 });
  try {
    const page = await game.open('&phone');
    await newCampaign(page);
    const panel = page.locator('.citypanel'), stats = panel.locator('.stats');
    const box = () => panel.evaluate((p) => { const r = p.getBoundingClientRect(); return { left: r.left, width: r.width, height: r.height, header: p.querySelector('header').getBoundingClientRect().height }; });
    const folded = await box();
    assert.ok(folded.header < 40, `the header stays one line with its ◂: ${JSON.stringify(folded)}`);

    await panel.locator('.citymin').click();
    assert.equal(await page.locator('body.city-mini').count(), 1);
    assert.equal(await stats.isVisible(), false, 'the numbers are put away');
    assert.equal(await panel.locator('.citymin').isVisible(), false);
    const tab = await box();
    assert.ok(tab.width < 110 && tab.height < 44 && Math.abs(tab.left - folded.left) < 1, `a small tab where the panel stood: ${JSON.stringify(tab)}`);
    assert.match(await panel.locator('header h2').textContent(), /\S/);

    // Another city: still a tab, with that city's name.
    const other = await page.evaluate(() => {
      const { g, G } = window.__game, home = g.factions[g.player].city, c = G.roads(home)[0];
      window.__game.strategy.onPick?.(c); [...document.querySelectorAll('.ctag')].find((e) => e.textContent.includes(G.cityName(c)))?.click();
      return G.cityName(c);
    });
    await page.waitForFunction((n) => document.querySelector('.citypanel h2')?.textContent === n, other);
    assert.equal(await page.locator('body.city-mini').count(), 1);
    assert.equal(await panel.locator(":scope > :not(header)").first().isVisible(), false);

    await panel.locator('header').click();
    assert.equal(await page.locator('body.city-mini, body.city-open').count(), 0, 'a tap on the tab brings back the numbers, not the details');
    assert.ok(await panel.locator('header').isVisible());
    await panel.locator('header').click();
    assert.equal(await page.locator('body.city-open').count(), 1, 'a second tap opens the details');
    await panel.locator('.citymin').click();
    assert.equal(await page.locator('body.city-open').count(), 0);
    assert.equal(await page.locator('body.city-mini').count(), 1, '◂ in the open panel tucks it away too');

    await page.reload(); await page.waitForFunction(() => document.body.classList.contains('phone'));
    assert.equal(await page.evaluate(() => document.body.classList.contains('city-mini')), true, 'kept over a reload');
    assert.deepEqual(page.errors, []);
  } finally {
    await game.close();
  }
});

// The details put the officers in a column of their own, right of the city's numbers, scrolled by itself (bili_20035525053@bilibili,
// 2026-11-28: the list below the numbers scrolled them away, and showed two or three officers at a time). The narrowest
// screen keeps the two columns (one column left no room for an officer under the numbers at 568×320). A left inset (the B站 App's,
// or a notch: ?safe=) narrows the officers' column as a narrower window does: at 667×360 with 44 px their figures were cut off at
// its edge until the two-to-a-line layout followed the margins (body.city-narrow, src/phone.js; 2026-11-29).
for (const [w, h, two, safe] of [[800, 360, true], [667, 360, true], [667, 360, true, '44,0,0,12'], [568, 320, true]]) test(`the open phone city panel scrolls only its officers (${w}×${h}${safe ? `, inset ${safe}` : ''})`, async () => {
  const game = await startGame({ width: w, height: h });
  try {
    const page = await game.open(`&phone${safe ? `&safe=${safe}` : ''}`);
    await newCampaign(page);
    await page.evaluate(() => {
      const { g, G } = window.__game, home = g.factions[g.player].city, c = g.cities[home];
      c.officers = [...new Set([...c.officers, ...g.cities.flatMap((x) => x.officers)])].slice(0, 10);
      [...document.querySelectorAll('.ctag')].find((e) => e.textContent.includes(G.cityName(home))).click();
    });
    const panel = page.locator('.citypanel');
    await panel.locator('header').click();
    assert.equal(await page.locator('body.city-open').count(), 1);
    const read = () => page.evaluate(() => {
      const r = (e) => { const b = e.getBoundingClientRect(); return { left: b.left, right: b.right, top: b.top, bottom: b.bottom }; };
      const p = document.querySelector('.citypanel'), roster = p.querySelector('.roster'), rows = [...roster.querySelectorAll('.off')];
      const rr = r(roster), seen = rows.filter((o) => { const b = o.getBoundingClientRect(); return b.top >= rr.top - 1 && b.bottom <= rr.bottom + 1; }).length;
      const dock = document.querySelector('.dock .tabs'), end = [...document.querySelectorAll('.endturn')].find((e) => e.getClientRects().length);
      const cut = rows.filter((o) => [...o.querySelectorAll('.sub, .tr')].some((e) => e.getBoundingClientRect().right > rr.right + 1)).length;
      return { end: end && r(end), cut, panel: r(p), stats: r(p.querySelector('.stats')), roster: rr, rows: rows.length, seen, dock: dock && r(dock), vh: innerHeight, panelScrolls: p.scrollHeight > p.clientHeight + 1 };
    });
    const before = await read();
    assert.equal(before.rows, 10);
    assert.ok(before.panel.bottom <= before.vh + 1 && (!before.dock || before.panel.right <= before.dock.left), `in the screen, clear of the dock: ${JSON.stringify(before)}`);
    assert.ok(!before.end || before.panel.right <= before.end.left || before.panel.bottom <= before.end.top, `结束本月行动 stays clear: ${JSON.stringify(before)}`);
    assert.equal(before.cut, 0, 'no officer row is cut off at the column\'s edge');
    assert.ok(!before.panelScrolls && before.roster.bottom <= before.panel.bottom + 1, `only the list scrolls, inside the panel: ${JSON.stringify(before)}`);
    if (two) {
      assert.ok(before.roster.left >= before.stats.right - 1, `the officers stand right of the numbers: ${JSON.stringify(before)}`);
      assert.ok(before.seen >= (w >= 654 && !safe ? 4 : 2), `more officers at a time: ${JSON.stringify(before)}`);
    } else assert.ok(before.roster.top >= before.stats.bottom - 1, `one column on a narrow phone: ${JSON.stringify(before)}`);
    await panel.locator('.roster').evaluate((e) => { e.scrollTop = e.scrollHeight; });
    await page.waitForTimeout(100);
    const after = await read();
    assert.ok(Math.abs(after.stats.top - before.stats.top) < 1, `the numbers stand still: ${before.stats.top} → ${after.stats.top}`);
    assert.ok(await panel.locator('.roster').evaluate((e) => e.scrollTop > 0), 'the list scrolls');
    if (w < 750) { // 结束本月行动 was put away with the details, and comes back with the numbers
      assert.equal(before.end, undefined);
      await panel.locator('header').click();
      assert.ok(await page.locator('.endturn').first().isVisible());
    }
    assert.deepEqual(page.errors, []);
  } finally {
    await game.close();
  }
});

// A city's news badge (an AI war's 出兵 / 守城 and its outcome, a disaster) shows its words over the tag on a phone too: the finger's wider
// box is the same ::before, and had blanked the badge's text there (D200, 2026-11-29).
test('a city\'s news badge reads over its tag on a phone', async () => {
  const game = await startGame({ width: 844, height: 390 });
  try {
    const page = await game.open('&phone');
    await newCampaign(page);
    const r = await page.evaluate(() => {
      const { strategy, g } = window.__game, cid = g.factions[g.player].city;
      strategy.announce(cid, '袁绍军出兵', '#d03030', 5000);
      const el = document.querySelector('.ctag.news'), s = getComputedStyle(el, '::before'), tag = el.getBoundingClientRect();
      return { content: s.content, bottom: s.bottom, left: s.left, width: parseFloat(s.width), tagTop: tag.top };
    });
    assert.equal(r.content, '"袁绍军出兵"');
    assert.ok(r.width > 40, `the badge has its width: ${r.width}`);
    assert.notEqual(r.bottom, 'auto', 'it sits over the tag'); assert.notEqual(r.left, 'auto');
    assert.deepEqual(page.errors, []);
  } finally { await game.close(); }
});

test('large text on a phone leaves the sixth officer and the city talent note reachable', async () => {
  const game = await startGame({ width: 800, height: 360 });
  try {
    const page = await game.open('&phone');
    await newCampaign(page);
    const lastName = await page.evaluate(() => {
      const { g, G, debug } = window.__game, city = g.cities[g.factions[g.player].city];
      city.officers = [...new Set([...city.officers, ...g.cities.flatMap((c) => c.officers)])].slice(0, 6);
      (g.searched ||= {})[city.id] = { at: 191 * 12, what: '郝昭出仕' };
      debug.hud();
      return G.name(city.officers[5]);
    });
    const panel = page.locator('.citypanel');
    await panel.locator('header').click();
    // Make text wrap as on Android with larger system fonts, while keeping the viewport and columns fixed.
    await page.addStyleTag({ content: '.citypanel .stats, .citypanel .searchnote, .citypanel .talentnote { font-size: 19px !important; }' });
    await page.evaluate(() => document.fonts.ready);
    const last = panel.locator('.roster .off').last(), talent = panel.locator('.talentnote');
    assert.equal(await panel.locator('.roster .off').count(), 6);
    // Scroll via the column under the pointer. Locator.click() alone would auto-scroll even a clipped ancestor.
    async function scrollColumn(x) {
      const box = await panel.boundingBox();
      await page.mouse.move(box.x + x, box.y + box.height / 2);
      await page.mouse.wheel(0, 1000);
    }
    async function clickVisibleRow(row) {
      const point = await row.evaluate((el) => {
        const r = el.getBoundingClientRect(), p = el.closest('.citypanel').getBoundingClientRect();
        const x = r.left + r.width / 2, y = r.top + r.height / 2;
        return r.top >= p.top && r.bottom <= p.bottom && el.contains(document.elementFromPoint(x, y)) ? { x, y } : null;
      });
      assert.ok(point, 'the entire row must be inside the panel and its center must accept input');
      await page.mouse.click(point.x, point.y);
    }
    await scrollColumn(330);
    await page.waitForFunction(() => { const r = document.querySelector('.citypanel .roster'); return r.scrollTop >= r.scrollHeight - r.clientHeight - 1; });
    await clickVisibleRow(last);
    await page.getByRole('heading', { name: lastName, exact: true }).waitFor();
    await page.getByRole('button', { name: '关闭', exact: true }).click();
    await scrollColumn(80);
    await page.waitForFunction(() => {
      const note = document.querySelector('.talentnote'), p = note.closest('.citypanel');
      return note.getBoundingClientRect().bottom <= p.getBoundingClientRect().bottom;
    }, null, { timeout: 3000 });
    await clickVisibleRow(talent);
    await page.locator('.wiki .wikitable').waitFor();
  } finally { await game.close(); }
});

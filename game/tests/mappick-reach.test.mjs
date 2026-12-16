// D203 (杀猪的猪@devblog #902): at 1024×576 the 调遣 / 出阵 picker stood over 西安阳 and the top bar over its tag, and with the
// mouse the names are hidden (list: false), so a legal city had no way in. The view now frames the candidates below the
// picker's foot (app.js strategyHudTop, strategy.js / strategyflat.js frame), and a candidate it still cannot bring clear of
// the HUD gets its name back in the list (.reach, app.js pickOnMap). Both maps: the flat one is the low quality's.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { startGame, newCampaign, cmd } from './game.mjs';

const games = [];
after(() => Promise.all(games.map((g) => g.close())));

async function open(quality) {
  const game = await startGame({ width: 1024, height: 576 }); games.push(game);
  const page = await game.open('', { setup: (c) => c.addInitScript((q) => { localStorage.setItem('hd2d-quality', q); localStorage.setItem('hd2d-quality-asked', '1'); }, quality) });
  await page.evaluate(async () => { (await import('./src/pace.js')).setPace(4); (await import('./src/vignette.js')).setVignettes(false); });
  await newCampaign(page, '董卓');
  return page;
}
// source held by the player with the capital's officers; every other city not an AI capital goes to the player (调遣) or to no one (出阵).
async function pick(page, source, command) {
  await page.evaluate(({ source, command }) => {
    const { g, G, strategy, debug } = window.__game;
    window.__snap ??= g.cities.map((c) => ({ faction: c.faction, officers: [...c.officers] }));
    g.cities.forEach((c, i) => Object.assign(c, { faction: window.__snap[i].faction, officers: [...window.__snap[i].officers] }));
    const home = g.factions[g.player].city, offs = [...g.cities[home].officers];
    const capitals = new Set(g.factions.map((f, i) => (i !== g.player && f?.city != null ? f.city : -1)));
    for (const c of g.cities) if (c.id !== source && !capitals.has(c.id)) Object.assign(c, { faction: command === '调遣' ? g.player : G.NONE, officers: [] });
    Object.assign(g.cities[source], { faction: g.player, officers: offs });
    if (source !== home) g.cities[home].officers = offs.slice(0, 1);
    strategy.refresh(g); debug.hud();
    [...document.querySelectorAll('.ctag')].find((t) => t.firstChild?.textContent === G.cityName(source)).click();
  }, { source, command });
  await page.mouse.move(700, 300);
  await cmd(page, '军', command);
  await page.locator('.mappick').waitFor();
  // settled: the tags and the list hold still for a second (the view eases, the tags step out of one another's way, a name may come back)
  await page.waitForFunction(() => {
    // a pixel of jitter allowed: a busy machine's frames land the easing a fraction short or past
    const now = [...document.querySelectorAll('.ctag.cand, .mappick .chips .btn')].flatMap((t) => { const r = t.getBoundingClientRect(); return [r.left, r.top, t.offsetParent ? 0 : 1e4]; });
    const w = (window.__settle ??= { now: [], at: 0 });
    if (w.now.length !== now.length || now.some((v, i) => Math.abs(v - w.now[i]) > 1)) Object.assign(w, { now, at: performance.now() });
    return performance.now() - w.at > 1000;
  }, null, { timeout: 15000, polling: 100 });
  await page.evaluate(() => { delete window.__settle; });
}
// Each candidate: its tag or its city takes a click, or its name is in the list.
const reach = (page) => page.evaluate(() => {
  const { strategy } = window.__game, ui = document.querySelector('#ui');
  const hit = (t, x, y) => { if (!(x >= 0 && y >= 0 && x < innerWidth && y < innerHeight)) return false; const e = document.elementFromPoint(x, y); return !!e && (t.contains(e) || (e.tagName === 'CANVAS' && !ui.contains(e))); };
  return [...document.querySelectorAll('.mappick .chips .btn[data-cid]')].map((chip) => {
    const c = +chip.dataset.cid, t = strategy.tagOf(c), r = t.getBoundingClientRect(), p = strategy.screenOfCity(c);
    const tag = !!r.width && hit(t, (r.left + r.right) / 2, (r.top + r.bottom) / 2), city = !p.off && hit(t, p.x, p.y);
    return { name: chip.firstChild.textContent, tag, city, listed: !!chip.offsetParent };
  });
});

for (const quality of ['low', 'high']) {
  test(`${quality}: at 1024×576 a click on 西安阳 takes the 调遣 and 出阵 pick from 长安`, { timeout: 240000 }, async () => {
    const page = await open(quality);
    for (const command of ['调遣', '出阵']) {
      await pick(page, 8, command);
      const at = await page.evaluate(() => { const r = window.__game.strategy.tagOf(5).getBoundingClientRect(); return { x: (r.left + r.right) / 2, y: (r.top + r.bottom) / 2 }; });
      await page.mouse.click(at.x, at.y);
      const title = await page.locator('.modal h3, .modal h4').first().textContent({ timeout: 5000 });
      assert.match(title, /西安阳/, `${command}: ${title}`);
      assert.equal(await page.locator('.mappick').count(), 0, command);
      await page.keyboard.press('Escape'); await page.locator('.modal').first().waitFor({ state: 'hidden' });
    }
    // and each candidate of these picks, on the west where the city panel stands, has a way in for the mouse
    for (const [source, command] of [[7, '调遣'], [7, '出阵'], [26, '出阵'], [19, '出阵'], [27, '出阵']]) {
      await pick(page, source, command);
      const out = (await reach(page)).filter((c) => !c.tag && !c.city && !c.listed);
      assert.deepEqual(out, [], `${source} ${command}`);
      // a name comes back only for a city the map could not bring clear
      const needless = (await reach(page)).filter((c) => c.listed && c.tag);
      assert.deepEqual(needless, [], `${source} ${command}`);
      await page.keyboard.press('Escape'); await page.waitForFunction(() => !document.querySelector('.mappick'));
    }
    assert.deepEqual(page.errors, []);
  });
}

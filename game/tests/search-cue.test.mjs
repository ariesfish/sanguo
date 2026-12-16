// 搜索 plays its phrase (cue-move) once whatever it finds, as the original sets it before the picture ($A8BB–$A8C5, $04D6=$32).
// One who names a price had played none (82游戏电影圈的TONY老师@devblog #959, D208, docs/review-assets/2026-12-03/devblog959-961):
// that branch gave the picture no phrase, and paying or not spends no book. Played from the real 城 → 搜索 in 凉州 (马腾), the
// outcome table fixed so the same executor meets a ronin who asks for gold (6) or joins outright (5).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startGame, newCampaign, cmd, trackAudio } from './game.mjs';

let game, s;
before(async () => { game = await startGame(); s = await setup(); });
after(() => game?.close());

// A ronin in the city, not yet met, for the next search to find.
const ronin = () => s.page.evaluate(() => {
  const { g, G } = window.__game, home = g.factions[g.player].city, taken = new Set(Object.values(G.data().rules.search_preference).flat());
  const o = g.officers.find((o) => o.status === 1 && !taken.has(o.id)); o.status = 0; o.loc = home;
});

async function setup() {
  const page = await game.open();
  await page.evaluate(async () => { (await import('./src/pace.js')).setPace(4); });
  await newCampaign(page, '马腾');
  await page.waitForFunction(() => !document.querySelector('.banner'));
  const fixture = await page.evaluate(() => {
    const { g, G } = window.__game, home = g.factions[g.player].city;
    g.sangu = false; g.books = 99; g.cities[home].gold = 9999;
    return { city: G.cityName(home), executor: g.cities[home].officers[0] };
  });
  assert.equal(fixture.city, '凉州');
  const sounds = await trackAudio(page);
  const outcome = (k) => page.evaluate((k) => { const rows = window.__game.G.data().search_outcomes; for (const key of Object.keys(rows)) rows[key] = Array(8).fill(k); }, k);
  const search = async () => {
    await page.evaluate(() => { window.__audioCalls = []; window.__game.g.books = 99; });
    await cmd(page, '城', '搜索');
    await page.locator(`.modal tr[data-id="${fixture.executor}"]`).click();
    await page.locator('.modal .runok').click();
  };
  const message = (text) => page.waitForFunction((t) => document.querySelector('.panel.msg')?.textContent.includes(t), text, { timeout: 24000 });
  const closeMessages = async () => { while (await page.locator('.panel.msg').count()) { await page.locator('.panel.msg').click(); await page.waitForTimeout(110); } };
  const idle = () => page.waitForFunction(() => !document.querySelector('.shade, .vig, .banner, .panel.msg'), null, { timeout: 24000 });
  const moves = async () => (await sounds()).filter((k) => k === 'cue-move').length;
  return { page, outcome, search, message, closeMessages, idle, moves };
}

for (const pictures of [true, false]) {
  test(`one who names a price plays 搜索's phrase once, paid or sent away (pictures ${pictures ? 'on' : 'off'})`, async () => {
    await s.page.evaluate(async (on) => { (await import('./src/vignette.js')).setVignettes(on); }, pictures);
    await s.outcome(6);
    for (const answer of ['取消', '确定']) {
      await ronin();
      await s.search();
      await s.message('颇有可取之处');
      assert.equal(await s.moves(), 1, 'the phrase by the time he is met');
      await s.closeMessages();
      await s.page.locator('.modal').getByRole('button', { name: answer, exact: true }).click({ timeout: 10000 });
      if (answer === '确定') { await s.message('加入了我军'); await s.closeMessages(); }
      await s.idle();
      assert.equal(await s.moves(), 1, `not again after ${answer}`);
    }
  });
}

test('one who joins outright still plays it once', async () => {
  await s.page.evaluate(async () => { (await import('./src/vignette.js')).setVignettes(true); });
  await s.outcome(5);
  await ronin();
  await s.search();
  await s.message('愿意出仕');
  await s.closeMessages();
  await s.idle();
  assert.equal(await s.moves(), 1);
});

test('no page errors', () => assert.deepEqual(s.page.errors, []));

// The 旧版立绘包 (src/artset.js): in the desktop window 系统 → 立绘 imports it from its zip or its unzipped folder into the page's
// own store, so any desktop package takes it, a 0.4.4 or 0.4.5 one updated online too (the shell is not involved). Once in, the
// pack's portraits, moods and waist-up figures show at once (those on screen too), stay over a reload, and an officer the pack has
// no whole set for stays in the shipped one; a pick that is not a pack is refused and said why; the pack can be deleted; one the
// browser's storage lost goes back to the shipped set and says so. A browser (no window.desktop) has no row and no store.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startGame, skipIntro, classicPackFiles, zipOf, CLASSIC_LEFT_OUT } from './game.mjs';
import { setOf, mergeSets, CLASSIC_ONLINE } from '../src/artset.js';
import { zipEntries } from '../src/unzip.js';

const LEFT_OUT = CLASSIC_LEFT_OUT;
const shell = (ctx) => ctx.addInitScript(() => {
  window.desktop = { mac: false, toggleFullscreen() {}, isFullscreen: async () => false, onFullscreen() {}, setUnsaved() {}, quit() {}, setLang() {},
    setUiSize: async () => ({ zoom: 1, screen: 1 }), onUiZoom() {}, updater: { enabled: false } };
});

test('sets: the pack only for officers it has whole', () => {
  const at = (dir) => (rel) => `${dir}/${rel}`;
  const base = setOf(at('assets/ai'), { portraits: [1, 2], faces: ['1-calm', '1-angry', '1-joy', '1-grief', '2-calm', '2-angry', '2-joy', '2-grief'] });
  const pack = setOf(at('blob'), { portraits: ['1', '2', '../x', 'a'], faces: ['1-calm', '1-angry', '1-joy', '1-grief', '2-calm', '2-x'], halfbody: ['1', '2'] });
  assert.deepEqual(Object.keys(pack.portraits), ['1', '2'], 'nothing but ids from a list');
  const s = mergeSets(base, pack);
  assert.equal(s.portraits[1], 'blob/portraits/1.webp'); assert.equal(s.faces[1].joy, 'blob/faces/1-joy.webp'); assert.equal(s.halfbody[1], 'blob/halfbody/1.webp');
  assert.equal(s.portraits[2], 'assets/ai/portraits/2.webp', 'one mood short: the shipped set, all of it');
  assert.equal(s.faces[2].calm, 'assets/ai/faces/2-calm.webp'); assert.equal(s.halfbody[2], undefined);
});

test('unzip: reads what it was given, entry by entry', async () => {
  const files = { 'classic-art/pack.json': Buffer.from('{"name":"旧版立绘"}'), 'classic-art/portraits/1.webp': Buffer.from('RIFF0000WEBPxyz'), 'classic-art/': Buffer.alloc(0) };
  delete files['classic-art/'];
  const entries = await zipEntries(new Blob([zipOf(files)]));
  assert.deepEqual(entries.map((e) => e.name), Object.keys(files));
  for (const e of entries) assert.deepEqual(Buffer.from(await (await e.blob()).arrayBuffer()), files[e.name]);
  await assert.rejects(zipEntries(new Blob([Buffer.from('not a zip at all')])), /不是 zip/);
});

let game, tmp;
before(async () => { game = await startGame({ width: 1280, height: 800 }); tmp = mkdtempSync(path.join(os.tmpdir(), 'classic-art-test-')); });
after(async () => { await game?.close(); rmSync(tmp, { recursive: true, force: true }); });

const desk = () => game.open('', { setup: shell });
const srcs = (page, sel) => page.$$eval(sel, (els) => els.map((e) => e.getAttribute('src')));
const rulers = async (page) => {
  await page.getByText('新的征程').click();
  await page.locator('.level', { hasText: 'LEVEL 1' }).click();
  await page.locator('.ruler img').first().waitFor();
  await page.waitForFunction(() => [...document.querySelectorAll('.ruler img')].every((i) => i.complete && i.naturalWidth > 0)); // the pictures come
  return srcs(page, '.ruler img');
};
const dialog = async (page) => { await page.click('.sysmenu-btn'); await page.locator('.sysmenu-list .art-row').click(); return page.locator('.modal[aria-label="立绘"]'); };
const importZip = async (page, buffer, name = 'classic-art-0.4.4.zip') => {
  const box = page.locator('.modal[aria-label="立绘"]');
  await box.locator('input[data-art-input="zip"]').setInputFiles({ name, mimeType: 'application/zip', buffer });
  await box.locator('.update-kicker, .update-warn').filter({ hasText: /导入完成|没有导入/ }).waitFor({ timeout: 60000 });
  return (await box.locator('.update-kicker, .update-warn').last().textContent()).trim();
};
const closeDialog = (page) => page.locator('.modal[aria-label="立绘"] .foot button', { hasText: '关闭' }).click();
const officers = (n) => `导入完成，${n} 位武将已换成旧版立绘。`;
const ALL = classicPackFiles();
const WHOLE = Object.keys(ALL).filter((k) => /portraits\/\d+\.webp$/.test(k)).length;

test('a browser has no 立绘 row and keeps no store', async () => {
  const page = await game.open();
  await skipIntro(page); await page.click('.sysmenu-btn');
  assert.equal(await page.locator('.sysmenu-list .art-row').count(), 0);
  assert.equal((await page.evaluate(() => indexedDB.databases())).some((d) => d.name === 'hd2d-classic-art'), false);
  await page.context().close();
});

test('the desktop window: import the zip, every picture changes at once, kept over a reload, then deleted', async () => {
  const page = await desk();
  await skipIntro(page);
  await page.click('.sysmenu-btn');
  assert.equal(await page.locator('.sysmenu-list .art-row').textContent(), '立绘 工笔', 'the shipped set until the player says otherwise');
  await page.click('.sysmenu-btn');
  let box = await dialog(page);
  assert.equal(await box.locator('.art-pick button[data-set="classic"]').isDisabled(), true, '旧版 waits for a pack');
  assert.equal(await importZip(page, zipOf(ALL)), officers(WHOLE));
  assert.match(await box.locator('.update-now').textContent(), /正在使用：旧版（旧版立绘 0\.4\.4）/);
  assert.match(await box.locator('.update-body').textContent(), new RegExp(`已导入「旧版立绘」 0\\.4\\.4：${WHOLE} 位武将`));
  await closeDialog(page);
  await page.click('.sysmenu-btn');
  assert.equal(await page.locator('.sysmenu-list .art-row').textContent(), '立绘 旧版');
  await page.click('.sysmenu-btn');
  const shown = await rulers(page);
  assert.ok(shown.length > 3 && shown.every((s) => s.startsWith('blob:')), `the ruler picker shows the pack's waist-up figures: ${shown}`);
  const made = await page.evaluate(async (n) => {
    const ui = await import('./src/ui.js'), kind = (el) => (el.getAttribute('src').startsWith('blob:') ? 'pack' : el.getAttribute('src'));
    return { joy: kind(ui.avatar(1, 'joy')), card: kind(ui.face(1)), end: kind(ui.frame(1)), endIsFigure: ui.frame(1).classList.contains('figure'),
      lackFigure: kind(ui.figure(n)), lackEnd: kind(ui.frame(n)), lackJoy: kind(ui.avatar(n, 'joy')) };
  }, LEFT_OUT);
  assert.deepEqual(made, { joy: 'pack', card: 'pack', end: 'pack', endIsFigure: true,
    lackFigure: `assets/ai/faces/${LEFT_OUT}-calm.webp`, lackEnd: `assets/ai/portraits/${LEFT_OUT}.webp`, lackJoy: `assets/ai/faces/${LEFT_OUT}-joy.webp` });
  // 工笔 from the dialog with the picker open: the pictures already there change too.
  box = await dialog(page);
  await box.locator('.art-pick button[data-set="v2"]').click();
  assert.ok((await srcs(page, '.ruler img')).every((s) => /^assets\/ai\/faces\/\d+-calm\.webp$/.test(s)), 'repainted where they stand');
  await box.locator('.art-pick button[data-set="classic"]').click();
  await closeDialog(page);
  await page.reload(); await page.waitForFunction(() => window.__game?.debug, null, { timeout: 60000 });
  await skipIntro(page);
  assert.ok((await rulers(page)).every((s) => s.startsWith('blob:')), 'kept over a reload');
  // Delete: asked first, then the shipped set again, and nothing left to choose.
  await page.reload(); await page.waitForFunction(() => window.__game?.debug, null, { timeout: 60000 }); await skipIntro(page);
  box = await dialog(page);
  await box.locator('.foot button', { hasText: '删除旧版立绘' }).click();
  await page.locator('.modal').last().locator('button', { hasText: '确定' }).click();
  await box.locator('.foot button', { hasText: '删除旧版立绘' }).waitFor({ state: 'detached' });
  assert.equal(await box.locator('.art-pick button[data-set="classic"]').isDisabled(), true);
  assert.match(await box.locator('.update-now').textContent(), /铁线工笔/);
  await closeDialog(page);
  assert.ok((await rulers(page)).every((s) => s.startsWith('assets/ai/faces/')));
  assert.deepEqual(page.errors, []);
  await page.context().close();
});

test('the unzipped folder, a pack unzipped in part, and picks that are not a pack', async () => {
  const page = await desk();
  await skipIntro(page);
  const box = await dialog(page);
  // Not a zip; a zip without pack.json; a "picture" that is not one: refused, and nothing kept.
  assert.match(await importZip(page, Buffer.from('this is not a zip'), 'x.zip'), /没有导入：不是 zip 压缩包/);
  assert.match(await importZip(page, zipOf({ 'readme.txt': Buffer.from('hi') })), /没有导入：没有找到 pack\.json/);
  assert.match(await importZip(page, zipOf({ ...ALL, 'classic-art/portraits/1.webp': Buffer.from('<html>not a picture</html>') })), /没有导入：portraits\/1\.webp 不是 WebP 图片/);
  assert.equal(await box.locator('.art-pick button[data-set="classic"]').isDisabled(), true, 'nothing kept');
  // The unzipped folder (one level above classic-art, as a player may pick, and macOS's own leftovers beside it): officer 3 lost a
  // mood on the way and stays in the shipped set; the rest come in.
  const dir = path.join(tmp, 'classic-art-0.4.4');
  const files = classicPackFiles({ drop: ['faces/3-joy.webp'], put: { '__MACOSX/classic-art/pack.json': 'junk', '.DS_Store': 'junk' } });
  for (const [rel, data] of Object.entries(files)) { mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); writeFileSync(path.join(dir, rel), data); }
  await box.locator('input[data-art-input="folder"]').setInputFiles(dir);
  await box.locator('.update-kicker, .update-warn').filter({ hasText: /导入完成|没有导入/ }).waitFor({ timeout: 60000 });
  assert.equal((await box.locator('.update-kicker').last().textContent()).trim(), officers(WHOLE - 1));
  const three = await page.evaluate(async () => { const ui = await import('./src/ui.js'); return [ui.avatar(3, 'joy').getAttribute('src'), ui.face(3).getAttribute('src')]; });
  assert.deepEqual(three, ['assets/ai/faces/3-joy.webp', 'assets/ai/portraits/3.webp'], 'one mood short: all of him in the shipped set');
  await closeDialog(page);
  // The browser's storage cleared under the game: the shipped set again, and the player told.
  await page.evaluate(() => new Promise((ok) => { const r = indexedDB.deleteDatabase('hd2d-classic-art'); r.onsuccess = r.onerror = r.onblocked = () => ok(); }));
  await page.reload(); await page.waitForFunction(() => window.__game?.debug, null, { timeout: 60000 });
  await page.locator('.toast', { hasText: '旧版立绘已不在这台电脑上' }).waitFor({ timeout: 10000 });
  await skipIntro(page);
  assert.ok((await rulers(page)).every((s) => s.startsWith('assets/ai/faces/')));
  assert.deepEqual(page.errors, []);
  await page.context().close();
});

// 在线下载 (artset.js downloadArt): the shell fetches the pack (CNB refuses a fetch from the page), the page imports it as a zip
// picked by hand. The shells here are stand-ins that hand over this test's zip; the real ones are checked in
// tools/desktop_window_check.cjs (the desktop window) and on the Android package itself.
const deskOnline = (ctx, zip, { error = null, slow = false } = {}) => ctx.addInitScript(([bytes, error, slow]) => {
  let stop = null;
  window.desktop = { mac: false, toggleFullscreen() {}, isFullscreen: async () => false, onFullscreen() {}, setUnsaved() {}, quit() {}, setLang() {},
    setUiSize: async () => ({ zoom: 1, screen: 1 }), onUiZoom() {}, updater: { enabled: false },
    download: async (spec, onProgress) => {
      window.__asked = spec;
      for (let i = 1; i <= 4; i++) {
        if (stop) { stop = null; return { error: 'cancelled' }; }
        onProgress(Math.round((spec.size * i) / 4), spec.size); await new Promise((r) => setTimeout(r, slow ? 400 : 20));
      }
      return error ? { error } : { data: new Uint8Array(bytes) };
    },
    cancelDownload: () => { stop = true; } };
}, [[...zip], error, slow]);
const apk = (ctx, { download = true } = {}) => ctx.addInitScript((download) => {
  window.Capacitor = { isNativePlatform: () => true, getPlatform: () => 'android', convertFileSrc: (p) => `/__cache${p}` };
  window.NativeShell = { quit() {}, ...(download ? {
    download: (url, size, sha256) => {
      window.__asked = { url, size, sha256 };
      setTimeout(() => window.__artDownload({ done: size / 2, total: size }), 10);
      setTimeout(() => window.__artDownload({ ok: true, path: '/data/cache/classic-art.zip' }), 40);
    },
    cancelDownload() {}, discardDownload: () => { window.__discarded = true; } } : {}) };
}, download);

// The open-source mirror ships no download address (tools/opensource/public.json): no 在线下载 there, nothing to check.
const NO_ONLINE = !CLASSIC_ONLINE.url && 'no download address (the open-source mirror)';
test('在线下载 in the desktop window: the shell fetches what artset.js names, the pack goes in; a failed one says why', { skip: NO_ONLINE }, async () => {
  const zip = zipOf(ALL);
  let page = await game.open('', { setup: (ctx) => deskOnline(ctx, zip) });
  await skipIntro(page);
  let box = await dialog(page);
  assert.equal(await box.locator('.foot button', { hasText: '导入压缩包' }).count(), 1, 'by hand still there, for a package updated online');
  await box.locator('.foot button', { hasText: '在线下载' }).click();
  await box.locator('.update-kicker').filter({ hasText: /导入完成/ }).waitFor({ timeout: 60000 });
  assert.equal((await box.locator('.update-kicker').last().textContent()).trim(), officers(WHOLE));
  const asked = await page.evaluate(() => window.__asked);
  assert.deepEqual(asked, { url: CLASSIC_ONLINE.url, size: CLASSIC_ONLINE.size, sha256: CLASSIC_ONLINE.sha256 });
  assert.match(CLASSIC_ONLINE.url, /^https:\/\//, 'a file the shells let through');
  assert.equal(await box.locator('.foot button', { hasText: '在线下载' }).count(), 0, 'nothing to download once it is in');
  await closeDialog(page);
  assert.ok((await rulers(page)).every((s) => s.startsWith('blob:')));
  assert.deepEqual(page.errors, []);
  await page.context().close();
  // The shell's answer when the file is wrong: nothing kept, and the player told.
  page = await game.open('', { setup: (ctx) => deskOnline(ctx, zip, { error: 'hash' }) });
  await skipIntro(page);
  box = await dialog(page);
  await box.locator('.foot button', { hasText: '在线下载' }).click();
  await box.locator('.update-warn').waitFor({ timeout: 30000 });
  assert.equal((await box.locator('.update-warn').textContent()).trim(), '没有导入：下载的文件校验不对，请重试');
  assert.equal(await box.locator('.art-pick button[data-set="classic"]').isDisabled(), true);
  await page.context().close();
  // 取消下载 on the way.
  page = await game.open('', { setup: (ctx) => deskOnline(ctx, zip, { slow: true }) });
  await skipIntro(page);
  box = await dialog(page);
  await box.locator('.foot button', { hasText: '在线下载' }).click();
  await box.locator('.update-size').filter({ hasText: /MB／/ }).waitFor();
  await box.locator('.foot button', { hasText: '取消下载' }).click();
  await box.locator('.hint', { hasText: '已取消下载' }).waitFor({ timeout: 10000 });
  assert.equal(await box.locator('.foot button', { hasText: '在线下载' }).isEnabled(), true, 'and it can be asked again');
  await page.context().close();
});

test('在线下载 in the Android package: the row, asked first, the cache copy read and let go, kept over a reload; an older APK has no row', { skip: NO_ONLINE }, async () => {
  let page = await game.open('', { setup: (ctx) => apk(ctx) });
  await page.route('**/__cache/**', (r) => r.fulfill({ status: 200, contentType: 'application/zip', body: zipOf(ALL) }));
  await skipIntro(page);
  await page.click('.sysmenu-btn');
  assert.equal(await page.locator('.sysmenu-list .art-row').textContent(), '立绘 工笔');
  await page.click('.sysmenu-btn');
  const box = await dialog(page);
  assert.equal(await box.locator('.foot button', { hasText: /导入/ }).count(), 0, 'no picker in the Android package');
  assert.match(await box.locator('.update-body').textContent(), /在线下载 124\.1 MB。只存在这台设备上/);
  await box.locator('.foot button', { hasText: '在线下载' }).click();
  const ask = page.locator('.modal').last();
  assert.match(await ask.textContent(), /要下载 124\.1 MB，建议连上 Wi-Fi/);
  await ask.locator('button', { hasText: '确定' }).click();
  await box.locator('.update-kicker').filter({ hasText: /导入完成/ }).waitFor({ timeout: 60000 });
  assert.equal(await page.evaluate(() => window.__discarded), true, 'the cache copy let go');
  await closeDialog(page);
  await page.reload(); await page.waitForFunction(() => window.__game?.debug, null, { timeout: 60000 }); await skipIntro(page);
  assert.ok((await rulers(page)).every((s) => s.startsWith('blob:')), 'kept over a reload in the Android package');
  assert.deepEqual(page.errors, []);
  await page.context().close();
  page = await game.open('', { setup: (ctx) => apk(ctx, { download: false }) });
  await skipIntro(page); await page.click('.sysmenu-btn');
  assert.equal(await page.locator('.sysmenu-list .art-row').count(), 0, 'a 0.4.5 APK: nothing to get the pack with');
  await page.context().close();
});

// 立绘画风 (系统 → 画面 → 立绘): the 铁线工笔 set the game ships (assets/ai/portraits, faces; 0.4.5 on), or the 旧版立绘包 (the
// set up to 0.4.4, with its waist-up figures; made by tools/build_classic_art_pack.mjs) that a desktop player imports in that
// dialog from its zip or its unzipped folder. The pictures are kept in this page's IndexedDB, not read from a folder by the
// shell: an online update brings new pages but never a new shell, and this way a 0.4.4 or 0.4.5 package takes the pack too.
// An officer the pack has no picture for (one added after it was made) keeps the shipped set's, all of his together: one
// officer never shows two styles between his portrait and his moods. The choice and the pack are this machine's, not a game's.
// The APK carries the 旧版 itself (assets/ai/classic/, desktop/build-app.mjs --mobile): it is read in place, and the first start
// asks which set to wear (artUnchosen; src/app.js chooseArtFirst).
import { setPortraits, setFaces, setHalfbody, setShipped, restyleArt } from './ui.js';
import { zipEntries } from './unzip.js';
import { t } from './core/i18n.js';

export const ART_CHOICE = 'hd2d-art-set';
// The two sets by id; each name is read when shown (art.set.*).
export const ART_SETS = { get v2() { return t('art.set.v2'); }, get classic() { return t('art.set.classic'); } };
const MOODS = ['calm', 'angry', 'joy', 'grief'];
const ID = /^\d{1,4}$/, FACE = /^(\d{1,4})-(calm|angry|joy|grief)$/;
// A file of the pack, by its path inside classic-art/: the lists, and pictures named as the game names its own.
export const PACK_PATH = /^(pack\.json|(portraits|faces|halfbody)\/index\.json|(portraits|halfbody)\/\d{1,4}\.webp|faces\/\d{1,4}-(calm|angry|joy|grief)\.webp)$/;
const LIMIT = { files: 3000, file: 4 << 20, total: 400 << 20 }; // the real pack: 1426 files, 130 MB, none over 200 KB

// The pictures of one set from its three lists (portraits/index.json: ids; faces/index.json: "<id>-<mood>"; halfbody/index.json:
// ids), each at url(path). Anything else in a list is left out: a pack's lists are the player's files.
export function setOf(url, { portraits = [], faces = [], halfbody = [] } = {}) {
  const list = (l) => (Array.isArray(l) ? l.map(String) : []);
  const p = {}, f = {}, hb = {};
  for (const id of list(portraits)) if (ID.test(id)) p[id] = url(`portraits/${id}.webp`);
  for (const k of list(faces)) { const m = FACE.exec(k); if (m) (f[m[1]] ||= {})[m[2]] = url(`faces/${k}.webp`); }
  for (const id of list(halfbody)) if (ID.test(id)) hb[id] = url(`halfbody/${id}.webp`);
  return { portraits: p, faces: f, halfbody: hb };
}
const shippedSet = (lists) => setOf((rel) => `assets/ai/${rel}`, lists);
const CLASSIC = 'assets/ai/classic/'; // the 旧版 the APK ships (desktop/build-app.mjs --mobile)

// What the page shows with the pack chosen: the pack's pictures for every officer it has a portrait and all four moods of,
// the shipped ones for the rest.
export function mergeSets(base, classic) {
  const out = { portraits: { ...base.portraits }, faces: { ...base.faces }, halfbody: {} };
  for (const [id, src] of Object.entries(classic.portraits)) {
    const moods = classic.faces[id];
    if (!src || !moods || !MOODS.every((m) => moods[m])) continue;
    out.portraits[id] = src; out.faces[id] = moods;
    if (classic.halfbody[id]) out.halfbody[id] = classic.halfbody[id];
  }
  return out;
}
const wholeOfficers = (set) => Object.keys(mergeSets({ portraits: {}, faces: {} }, set).portraits).length;

// ---- the store: one database, the pack's pictures by path and its lists under 'pack' ----
const DB = 'hd2d-classic-art';
const db = () => new Promise((ok, no) => {
  if (!globalThis.indexedDB) return no(new Error(t('art.err.no_store')));
  const r = indexedDB.open(DB, 1);
  r.onupgradeneeded = () => { r.result.createObjectStore('files'); r.result.createObjectStore('meta'); };
  r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error);
});
const done = (tx) => new Promise((ok, no) => { tx.oncomplete = () => ok(); tx.onerror = tx.onabort = () => no(tx.error ?? new Error(t('art.err.save_failed'))); });
const req = (r) => new Promise((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
async function readMeta() { const d = await db(); try { return await req(d.transaction('meta').objectStore('meta').get('pack')); } finally { d.close(); } }
async function readFiles() {
  const d = await db();
  try { const s = d.transaction('files').objectStore('files'); const [keys, blobs] = await Promise.all([req(s.getAllKeys()), req(s.getAll())]); return new Map(keys.map((k, i) => [k, blobs[i]])); }
  finally { d.close(); }
}

let base = shippedSet(), classic = null, pack = null, urls = [], lost = false, bundled = false;
const stored = () => { try { return globalThis.window ? localStorage.getItem(ART_CHOICE) : null; } catch { return null; } };
let choice = stored() === 'classic' ? 'classic' : 'v2';
const remember = () => { try { localStorage.setItem(ART_CHOICE, choice); } catch {} };
const forget = () => { for (const u of urls) URL.revokeObjectURL(u); urls = []; if (!bundled) classic = null; };
// The pack's pictures as blob: addresses, made once a run when the pack is first shown.
async function openPack() {
  if (classic || !pack) return;
  const files = await readFiles();
  const url = (rel) => { const b = files.get(rel); if (!b) return null; const u = URL.createObjectURL(b); urls.push(u); return u; };
  classic = setOf(url, pack.lists);
}
const show = () => {
  const s = choice === 'classic' && classic ? mergeSets(base, classic) : { ...base, halfbody: {} };
  setPortraits(s.portraits); setFaces(s.faces); setHalfbody(s.halfbody);
};

// The shipped lists; with desk (the desktop window or the Android package), the imported pack's too, opened when it is the one chosen. A pack chosen
// that is no longer there (the browser's storage cleared) leaves the shipped set and says so once (artLost).
export async function loadArt({ desk = false } = {}) {
  const json = (u) => fetch(u, { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  const [portraits, faces] = await Promise.all(['portraits', 'faces'].map((k) => json(`assets/ai/${k}/index.json`)));
  base = shippedSet({ portraits: portraits ?? [], faces: faces ?? [] });
  setShipped(base);
  // The APK carries the 旧版 itself (desktop/build-app.mjs --mobile, assets/ai/classic/): read in place, nothing to import. A pack
  // imported or downloaded into this device's store before (the 0.4.6–0.4.8 APK) is the same pictures: its room is given back.
  const own = await json(`${CLASSIC}pack.json`);
  if (own) {
    const lists = Object.fromEntries(await Promise.all(['portraits', 'faces', 'halfbody'].map(async (k) => [k, (await json(`${CLASSIC}${k}/index.json`)) ?? []])));
    const set = setOf((rel) => `${CLASSIC}${rel}`, lists), officers = wholeOfficers(set);
    if (officers) {
      bundled = true; classic = set;
      pack = { name: String(own.name ?? t('art.classic_pack')), version: String(own.version ?? ''), lists, officers, bytes: 0, bundled: true };
      if (globalThis.indexedDB) db().then((d) => removeStored(d).finally(() => d.close())).catch(() => {});
      show();
      return;
    }
  }
  if (desk) {
    pack = await readMeta().catch(() => null) ?? null;
    if (choice === 'classic') {
      await openPack().catch(() => { pack = null; });
      if (!pack || !classic || !wholeOfficers(classic)) { lost = true; choice = 'v2'; remember(); forget(); }
    }
  }
  show();
}
export const artLost = () => { const l = lost; lost = false; return l; };
// name: the pack's own (its pack.json), else the classic pack's name in the player's language.
export const classicPack = () => (pack ? { name: pack.name ?? t('art.classic_pack'), version: pack.version, officers: pack.officers, bytes: pack.bytes, bundled: !!pack.bundled } : null);
// The 旧版 came with the game (the APK) and this device has not chosen between the two yet: the first start asks (src/app.js).
export const artUnchosen = () => bundled && stored() == null;
// The same officer in each set, for that question: { v2, classic } picture addresses.
export const artSample = (id) => ({ v2: base.portraits[id] ?? null, classic: bundled ? classic.portraits[id] ?? null : null });
export const artSet = () => (choice === 'classic' && classic ? 'classic' : 'v2');
export async function setArtSet(c) {
  choice = c === 'classic' && pack ? 'classic' : 'v2';
  if (choice === 'classic') await openPack();
  remember(); show();
  if (typeof document !== 'undefined') restyleArt(document);
}

// The pack's files among what the player picked: [{ rel, size, blob(type) }] by their path inside classic-art/, from the folder
// that holds pack.json (the classic-art folder itself, or one around it, or the zip).
async function packFiles(picked) {
  let all;
  if (picked.length === 1 && /\.zip$/i.test(picked[0].name)) all = await zipEntries(picked[0]);
  else all = [...picked].map((f) => ({ name: f.webkitRelativePath || f.name, size: f.size, blob: async (type) => new Blob([f], { type }) }));
  const packs = all.filter((e) => /(^|\/)pack\.json$/.test(e.name) && !/(^|\/)__MACOSX\//.test(e.name));
  if (!packs.length) throw new Error(t('art.err.no_pack'));
  const top = packs.sort((a, b) => a.name.length - b.name.length)[0].name.slice(0, -'pack.json'.length);
  return all.filter((e) => e.name.startsWith(top)).map((e) => ({ ...e, rel: e.name.slice(top.length) })).filter((e) => PACK_PATH.test(e.rel));
}
const isWebp = async (b) => { const v = new Uint8Array(await b.slice(0, 12).arrayBuffer()); return String.fromCharCode(...v.slice(0, 4)) === 'RIFF' && String.fromCharCode(...v.slice(8, 12)) === 'WEBP'; };

// Imports the 旧版立绘包 from the files the player picked (a zip, or a folder's files), replacing any imported before.
// progress(done, total) as the pictures are written. Resolves { officers } (officers it has whole); throws an Error whose message
// is for the player (art.err.*) when the pick is not a pack, a picture is not one, or the store will not take it. The set in use is not changed.
export async function importArt(picked, progress = () => {}) {
  const files = await packFiles(picked);
  const by = new Map(files.map((f) => [f.rel, f]));
  if (files.length > LIMIT.files || files.some((f) => f.size > LIMIT.file) || files.reduce((s, f) => s + f.size, 0) > LIMIT.total) throw new Error(t('art.err.too_big'));
  const text = async (rel) => { try { return JSON.parse(await (await by.get(rel).blob('application/json')).text()); } catch { return null; } };
  const meta = await text('pack.json');
  if (!meta || typeof meta !== 'object') throw new Error(t('art.err.bad_pack_json'));
  const lists = {};
  for (const k of ['portraits', 'faces', 'halfbody']) lists[k] = by.has(`${k}/index.json`) ? await text(`${k}/index.json`) : [];
  // Only what the lists name and the pick has, so a pack unzipped in part loses its broken officers, not its pictures' places.
  const wanted = Object.values(setOf((rel) => rel, lists)).flatMap((m) => Object.values(m).flatMap((v) => (typeof v === 'string' ? [v] : Object.values(v)))).filter((rel) => by.has(rel));
  const have = new Set(wanted);
  const set = setOf((rel) => (have.has(rel) ? rel : null), lists);
  const officers = wholeOfficers(set);
  if (!officers) throw new Error(t('art.err.no_officer'));
  const d = await db();
  try {
    let tx = d.transaction(['files', 'meta'], 'readwrite');
    tx.objectStore('files').clear(); tx.objectStore('meta').delete('pack'); await done(tx);
    let n = 0, bytes = 0;
    for (let i = 0; i < wanted.length; i += 40) {
      const batch = [];
      for (const rel of wanted.slice(i, i + 40)) {
        const b = await by.get(rel).blob('image/webp');
        if (!(await isWebp(b))) throw new Error(t('art.err.not_webp', { file: rel }));
        batch.push([rel, b]); bytes += b.size;
      }
      tx = d.transaction('files', 'readwrite');
      for (const [rel, b] of batch) tx.objectStore('files').put(b, rel);
      await done(tx);
      progress(n += batch.length, wanted.length);
    }
    // A pack.json without a name keeps none (classicPack names it in the player's language when shown).
    const kept = { name: meta.name != null ? String(meta.name).slice(0, 24) : null, version: String(meta.version ?? '').slice(0, 16), lists, officers, bytes, at: Date.now() };
    tx = d.transaction('meta', 'readwrite'); tx.objectStore('meta').put(kept, 'pack'); await done(tx);
    pack = kept;
  } catch (err) {
    await removeStored(d).catch(() => {}); pack = null;
    throw /quota/i.test(err?.name ?? '') ? new Error(t('art.err.quota')) : err;
  } finally { d.close(); }
  forget(); // a pack imported before: its addresses are gone
  await navigator.storage?.persist?.().catch(() => false);
  if (choice === 'classic') await setArtSet('classic');
  return { officers };
}
async function removeStored(d) { const tx = d.transaction(['files', 'meta'], 'readwrite'); tx.objectStore('files').clear(); tx.objectStore('meta').delete('pack'); await done(tx); }
// Deletes the imported pack (the shipped set is shown again).
export async function removeArt() {
  if (bundled) return; // the game's own copy: nothing to delete
  const d = await db(); try { await removeStored(d); } finally { d.close(); }
  pack = null; choice = 'v2'; remember(); forget(); show();
  if (typeof document !== 'undefined') restyleArt(document);
}

// 在线下载: the pack from the updates repository's Releases on CNB, where a player in China reaches it. CNB refuses any request
// that carries an Origin, which every fetch from a page does, so the shell fetches it: the desktop window (desktop/main.js
// 'desktop:download', from the 0.4.6 package on; an older one updated online has no such call and imports by hand), or the
// Android package (apk/.../MainActivity.java Shell.download, from the 0.4.6 APK on). Both check the size and SHA-256 below
// before the page gets a byte; the page then imports it as it would the zip picked by hand.
export const CLASSIC_ONLINE = {
  url: '',
  name: 'classic-art-0.4.4.zip', size: 130110981, sha256: '73253e9f0b1b4516f64b129b93d4362c52ae6bccc6cee8bf9d3b3f6e5a571427',
};
// Which shell can fetch it here: 'desktop', 'android' or null. Read when asked: the Android shell adds its calls as the page loads.
export function onlineArt() {
  if (typeof window === 'undefined' || !CLASSIC_ONLINE.url) return null; // no url: the open-source build, which has no channel
  if (typeof window.desktop?.download === 'function') return 'desktop';
  if (typeof window.NativeShell?.download === 'function' && typeof window.Capacitor?.convertFileSrc === 'function') return 'android';
  return null;
}
// The Android package, whether or not its shell can download: the pack's store is kept there as in the desktop window.
export const nativeApp = () => typeof window !== 'undefined' && !!window.Capacitor?.isNativePlatform?.();
// Why a download stopped, for the player (art.download.*), by the shell's error code.
const WHY = new Set(['denied', 'busy', 'network', 'size', 'hash', 'space', 'cancelled']);
const why = (e) => (WHY.has(e) ? t(`art.download.${e}`) : /^http-\d+$/.test(e) ? t('art.download.http', { status: e.slice(5) }) : t('art.download.failed', { code: e }));
class DownloadError extends Error { constructor(code) { super(why(code)); this.code = code; } }
let cancelAndroid = null;
async function fetchAndroid(spec, progress) {
  const shell = window.NativeShell;
  const path = await new Promise((ok, fail) => {
    cancelAndroid = () => shell.cancelDownload();
    window.__artDownload = (m) => {
      if (m?.ok) ok(m.path); else if (m?.error) fail(new DownloadError(m.error)); else progress(m?.done ?? 0, m?.total ?? spec.size);
    };
    shell.download(spec.url, spec.size, spec.sha256);
  }).finally(() => { window.__artDownload = null; cancelAndroid = null; });
  const res = await fetch(window.Capacitor.convertFileSrc(path)); // the copy in the cache, same origin as the game
  if (!res.ok) throw new DownloadError('network');
  return res.blob();
}
// Downloads the pack and imports it (importArt): progress('download', bytes, total), then progress('import', pictures, total).
// Resolves { officers }; throws an Error whose message is for the player (err.code 'cancelled' when the player stopped it).
export async function downloadArt(progress = () => {}, spec = CLASSIC_ONLINE) {
  const via = onlineArt();
  if (!via) throw new DownloadError('denied');
  let blob;
  if (via === 'desktop') {
    const r = await window.desktop.download({ url: spec.url, size: spec.size, sha256: spec.sha256 }, (n, t) => progress('download', n, t));
    if (!r?.data) throw new DownloadError(r?.error ?? 'network');
    blob = new Blob([r.data], { type: 'application/zip' });
  } else blob = await fetchAndroid(spec, (n, t) => progress('download', n, t));
  progress('download', spec.size, spec.size);
  try { return await importArt([new File([blob], spec.name, { type: 'application/zip' })], (n, t) => progress('import', n, t)); }
  finally { if (via === 'android') { try { window.NativeShell.discardDownload(); } catch {} } } // the store has it now (or not at all)
}
export function cancelDownload() {
  if (onlineArt() === 'desktop') window.desktop.cancelDownload?.(); else cancelAndroid?.();
}

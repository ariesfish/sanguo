// Reads a .zip the player picked (the 旧版立绘包, src/artset.js) without loading it whole: the central directory from its end,
// then each wanted entry sliced out of the file and inflated by the browser's own DecompressionStream. Stored (0) and deflated
// (8) entries, as Windows, macOS, Info-ZIP and tools/build_classic_art_pack.mjs write them; no Zip64, no encryption.
import { t } from './core/i18n.js';

const u16 = (v, o) => v.getUint16(o, true), u32 = (v, o) => v.getUint32(o, true);

// [{ name, size, blob(type) }] for every file in the archive (folders left out). Throws on a file that is not a zip (the
// errors' messages are for the player: art.zip.*).
export async function zipEntries(file) {
  const tailLen = Math.min(file.size, 65557), tail = new DataView(await file.slice(file.size - tailLen).arrayBuffer());
  let end = -1;
  for (let i = tailLen - 22; i >= 0; i--) if (u32(tail, i) === 0x06054b50) { end = i; break; }
  if (end < 0) throw new Error(t('art.zip.not_zip'));
  const count = u16(tail, end + 10), dirSize = u32(tail, end + 12), dirAt = u32(tail, end + 16);
  if (dirAt === 0xffffffff || count === 0xffff) throw new Error(t('art.zip.zip64'));
  const dir = new DataView(await file.slice(dirAt, dirAt + dirSize).arrayBuffer()), dec = new TextDecoder();
  const out = [];
  for (let p = 0, n = 0; n < count; n++) {
    if (u32(dir, p) !== 0x02014b50) throw new Error(t('art.zip.bad_dir'));
    const flags = u16(dir, p + 8), method = u16(dir, p + 10), csize = u32(dir, p + 20), size = u32(dir, p + 24);
    const nameLen = u16(dir, p + 28), extraLen = u16(dir, p + 30), commentLen = u16(dir, p + 32), local = u32(dir, p + 42);
    const name = dec.decode(new Uint8Array(dir.buffer, dir.byteOffset + p + 46, nameLen));
    p += 46 + nameLen + extraLen + commentLen;
    if (name.endsWith('/')) continue;
    out.push({ name, size, blob: async (type = '') => {
      if (flags & 1) throw new Error(t('art.zip.encrypted', { file: name }));
      const head = new DataView(await file.slice(local, local + 30).arrayBuffer());
      if (u32(head, 0) !== 0x04034b50) throw new Error(t('art.zip.damaged', { file: name }));
      const at = local + 30 + u16(head, 26) + u16(head, 28), raw = file.slice(at, at + csize);
      if (method === 0) return new Blob([raw], { type });
      if (method !== 8) throw new Error(t('art.zip.method', { file: name }));
      return new Response(raw.stream().pipeThrough(new DecompressionStream('deflate-raw')), { headers: { 'content-type': type } }).blob();
    } });
  }
  return out;
}

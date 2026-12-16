// Isolated save/load storage for the reboot ruleset.
// Uses dedicated haou-reboot-* localStorage keys and strictly refuses classic records (and vice versa).
import { t } from '../i18n.js';
import { RULESET_ID, CLASSIC_ID, SCHEMA_VERSION } from './ruleset.js';

export const REBOOT_SAVE_PREFIX = 'haou-reboot-save';
export const SLOTS = 8;
export const QUICK_KEY = `${REBOOT_SAVE_PREFIX}:quick`;
export const QUICK_BAK_KEY = `${QUICK_KEY}:bak`;
export const AUTO_KEY = 'haou-reboot-auto';
export const SUSPEND_KEY = 'haou-reboot-suspend';
export const SUSPEND_VERSION = 1;

const slotKey = (slot) => `${REBOOT_SAVE_PREFIX}:${slot}`;
const slotBakKey = (slot) => `${REBOOT_SAVE_PREFIX}:${slot}:bak`;
const defaultStorage = () => globalThis.localStorage;
const isPlainObject = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const NON_FALLBACK_CODES = new Set(['newer_schema', 'wrong_ruleset_classic', 'wrong_ruleset_other']);

export function createMemoryStorage() {
  const m = new Map();
  return {
    getItem(k) { return m.has(k) ? m.get(k) : null; },
    setItem(k, v) { m.set(k, String(v)); },
    removeItem(k) { m.delete(k); },
    clear() { m.clear(); },
    keys() { return [...m.keys()]; },
  };
}

const parseJson = (raw) => {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  try { return JSON.parse(raw); } catch { return null; }
};

export function isClassicRecordShape(obj) {
  if (!isPlainObject(obj)) return false;
  if (obj.ruleset === CLASSIC_ID) return true;
  if (obj.ruleset != null) return false;
  const hasArrays = Array.isArray(obj.cities) && Array.isArray(obj.officers);
  const hasClassicMeta = Number.isInteger(obj.version) || (Number.isInteger(obj.year) && Number.isInteger(obj.month) && Number.isInteger(obj.player));
  return hasArrays && hasClassicMeta;
}

export function validateRebootRecord(obj) {
  if (!isPlainObject(obj)) {
    return { ok: false, code: 'damaged', message: t('reboot_rules.save_damaged') };
  }
  if (isClassicRecordShape(obj)) {
    return { ok: false, code: 'wrong_ruleset_classic', message: t('reboot_rules.err_classic_in_reboot') };
  }
  if (obj.ruleset == null) {
    return { ok: false, code: 'damaged', message: t('reboot_rules.save_damaged') };
  }
  if (obj.ruleset !== RULESET_ID) {
    return { ok: false, code: 'wrong_ruleset_other', message: t('reboot_rules.err_unknown_ruleset') };
  }
  if (!Number.isInteger(obj.schemaVersion) || obj.schemaVersion < 1) {
    return { ok: false, code: 'damaged', message: t('reboot_rules.save_damaged') };
  }
  if (obj.schemaVersion > SCHEMA_VERSION) {
    return { ok: false, code: 'newer_schema', message: t('reboot_rules.save_newer') };
  }
  const hasCore = Number.isInteger(obj.year) && Number.isInteger(obj.month) && Number.isInteger(obj.player)
    && Array.isArray(obj.cities) && Array.isArray(obj.factions) && Array.isArray(obj.officers);
  if (!hasCore) {
    return { ok: false, code: 'damaged', message: t('reboot_rules.save_damaged') };
  }
  return { ok: true, record: obj };
}

export function inspectRebootSave(raw) {
  const parsed = typeof raw === 'string' ? parseJson(raw) : raw;
  return validateRebootRecord(parsed);
}

export function inspectClassicImport(raw) {
  const parsed = typeof raw === 'string' ? parseJson(raw) : raw;
  if (!isPlainObject(parsed)) {
    return { ok: false, code: 'damaged', message: t('rules.save_damaged') };
  }
  if (parsed.ruleset === RULESET_ID) {
    return { ok: false, code: 'wrong_ruleset_reboot', message: t('reboot_rules.err_reboot_in_classic') };
  }
  if (parsed.ruleset != null && parsed.ruleset !== CLASSIC_ID) {
    return { ok: false, code: 'wrong_ruleset_other', message: t('reboot_rules.err_unknown_ruleset') };
  }
  return { ok: true, record: parsed };
}

// Validate caller record BEFORE stamping so classic/foreign/newer saves can never be laundered into reboot saves.
function prepareWritePayload(record, extra = {}) {
  if (!isPlainObject(record)) return null;
  if (isClassicRecordShape(record)) return null;
  if (record.ruleset != null && record.ruleset !== RULESET_ID) return null;
  if (record.schemaVersion != null && (!Number.isInteger(record.schemaVersion) || record.schemaVersion < 1 || record.schemaVersion > SCHEMA_VERSION)) return null;
  const payload = {
    ...record,
    ruleset: RULESET_ID,
    schemaVersion: record.schemaVersion ?? SCHEMA_VERSION,
    savedAt: Date.now(),
    ...extra,
  };
  return validateRebootRecord(payload).ok ? payload : null;
}

export function saveSlot(record, slot = 1, storage = defaultStorage()) {
  if (!Number.isInteger(slot) || slot < 1 || slot > SLOTS) return false;
  const payload = prepareWritePayload(record, { slot });
  if (!payload) return false;
  try {
    const prev = storage.getItem(slotKey(slot));
    if (prev && inspectRebootSave(prev).ok) storage.setItem(slotBakKey(slot), prev);
    storage.setItem(slotKey(slot), JSON.stringify(payload));
    return true;
  } catch {
    return false;
  }
}

export function loadSlot(slot, storage = defaultStorage()) {
  if (!Number.isInteger(slot) || slot < 1 || slot > SLOTS) return null;
  let raw = null;
  try { raw = storage.getItem(slotKey(slot)); } catch { return null; }
  if (!raw) return null;
  const main = inspectRebootSave(raw);
  if (main.ok) return { ...main.record, slot };
  if (NON_FALLBACK_CODES.has(main.code)) return null;
  let bakRaw = null;
  try { bakRaw = storage.getItem(slotBakKey(slot)); } catch { return null; }
  const bak = inspectRebootSave(bakRaw);
  if (!bak.ok) return null;
  return { ...bak.record, slot, _restoredFromBackup: true };
}

export function unreadableSlot(slot, storage = defaultStorage()) {
  if (!Number.isInteger(slot) || slot < 1 || slot > SLOTS) return null;
  let raw = null;
  try { raw = storage.getItem(slotKey(slot)); } catch { return null; }
  if (!raw) return null;
  if (loadSlot(slot, storage)) return null;
  const check = inspectRebootSave(raw);
  return check.ok ? null : { code: check.code, message: check.message };
}

export function saveQuick(record, storage = defaultStorage()) {
  const payload = prepareWritePayload(record);
  if (!payload) return false;
  try {
    const prev = storage.getItem(QUICK_KEY);
    if (prev && inspectRebootSave(prev).ok) storage.setItem(QUICK_BAK_KEY, prev);
    storage.setItem(QUICK_KEY, JSON.stringify(payload));
    return true;
  } catch {
    return false;
  }
}

export function loadQuick(storage = defaultStorage()) {
  let raw = null;
  try { raw = storage.getItem(QUICK_KEY); } catch { return null; }
  if (!raw) return null;
  const main = inspectRebootSave(raw);
  if (main.ok) return { ...main.record, slot: null };
  if (NON_FALLBACK_CODES.has(main.code)) return null;
  let bakRaw = null;
  try { bakRaw = storage.getItem(QUICK_BAK_KEY); } catch { return null; }
  const bak = inspectRebootSave(bakRaw);
  return bak.ok ? { ...bak.record, slot: null, _restoredFromBackup: true } : null;
}

export function saveAuto(record, storage = defaultStorage()) {
  const payload = prepareWritePayload(record);
  if (!payload) return false;
  try { storage.setItem(AUTO_KEY, JSON.stringify(payload)); return true; } catch { return false; }
}

export function loadAuto(storage = defaultStorage()) {
  let raw = null;
  try { raw = storage.getItem(AUTO_KEY); } catch { return null; }
  const check = inspectRebootSave(raw);
  return check.ok ? { ...check.record, auto: true } : null;
}

export function dropAuto(storage = defaultStorage()) {
  try { storage.removeItem(AUTO_KEY); } catch {}
}

export function saveSuspend(snapshot, storage = defaultStorage()) {
  if (!isPlainObject(snapshot) || !snapshot.battle) return false;
  const gamePayload = prepareWritePayload(snapshot.game);
  if (!gamePayload) return false;
  const payload = {
    ruleset: RULESET_ID,
    suspendVersion: SUSPEND_VERSION,
    savedAt: Date.now(),
    game: gamePayload,
    battle: snapshot.battle,
  };
  try { storage.setItem(SUSPEND_KEY, JSON.stringify(payload)); return true; } catch { return false; }
}

export function loadSuspend(storage = defaultStorage()) {
  let raw = null;
  try { raw = storage.getItem(SUSPEND_KEY); } catch { return null; }
  const parsed = parseJson(raw);
  if (!isPlainObject(parsed) || parsed.ruleset !== RULESET_ID || parsed.suspendVersion !== SUSPEND_VERSION || !parsed.battle) return null;
  if (!validateRebootRecord(parsed.game).ok) return null;
  return parsed;
}

export function dropSuspend(storage = defaultStorage()) {
  try { storage.removeItem(SUSPEND_KEY); } catch {}
}

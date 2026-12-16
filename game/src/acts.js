// The 命令书's commands (app.js TABS, the dock's data-act, runCommand, vignette.js SCENE_OF / CUE_OF): the code knows each by
// its key, its English name. What the player reads is act.<key> in locales/<locale>/act.json. No command is stored anywhere
// (records, settings and the pad's record buttons hold none), so there is no older id to read.
import { t } from './core/i18n.js';

export const ACTS = ['develop', 'prevent', 'search', 'save', 'quick_save', 'march', 'move', 'conscript', 'troops', 'scout', 'appoint',
  'transport', 'reward', 'alms', 'buy_rice', 'sell_rice', 'sell_treasure', 'hospital', 'school', 'smithy', 'alliance', 'lure', 'sow'];
const KEYS = new Set(ACTS);
// A command's name in the page's language ('develop' → 开发 / Develop). Anything else (a title already in words, 废除同盟 or
// End Alliance) comes back as it is, so a dialog that names its command can be given either.
export const actName = (key) => (KEYS.has(key) ? t(`act.${key}`) : key);

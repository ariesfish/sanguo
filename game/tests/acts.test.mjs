// The 命令书's commands by name (src/acts.js): the code knows each by its key ('develop'), which names the command in the
// page's language; the zh-Hans screen shows the very names it always showed, and anything else passes through untouched,
// so a dialog given a title already in words (废除同盟, End Alliance) keeps it. Rules only, in Node.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ACTS, actName } from '../src/acts.js';
import { setLocale, has } from '../src/core/i18n.js';

const inLocale = (l, f) => { setLocale(l); try { f(); } finally { setLocale('zh-Hans'); } };
// What the dock and the 系统 menu always called each command (the ids the code passed about before the keys).
const ZH = { develop: '开发', prevent: '防灾', search: '搜索', save: '记录', quick_save: '快捷记录', march: '出阵', move: '调遣', conscript: '征兵',
  troops: '分兵', scout: '侦察', appoint: '任命', transport: '运输', reward: '赏赐', alms: '赈济', buy_rice: '买米', sell_rice: '卖米',
  sell_treasure: '卖宝', hospital: '医馆', school: '书馆', smithy: '铁铺', alliance: '同盟', lure: '诱纳', sow: '离间' };

test('every command in the dock is a key, named as it always was in zh-Hans and in English', () => {
  const src = readFileSync(new URL('../src/app.js', import.meta.url), 'utf8');
  const tabs = src.match(/^const TABS = (\{.*\});$/m)?.[1];
  assert.ok(tabs, 'app.js TABS');
  const keys = [...new Set([...tabs.matchAll(/'([^']+)'/g)].map((m) => m[1])), 'quick_save'];
  assert.deepEqual([...keys].sort(), [...ACTS].sort(), 'the dock offers every command but 快捷记录 (the 系统 menu\'s)');
  for (const key of ACTS) {
    inLocale('zh-Hans', () => assert.equal(actName(key), ZH[key], key));
    assert.ok(has(`act.${key}`, 'en'), `act.${key} in English`);
  }
});

test('English names', () => {
  inLocale('en', () => {
    assert.equal(actName('develop'), 'Develop');
    assert.equal(actName('search'), 'Search');
    assert.equal(actName('quick_save'), 'Quick Save');
  });
});

test('what is not a command passes through, whatever the language', () => {
  for (const l of ['zh-Hans', 'en']) {
    inLocale(l, () => {
      assert.equal(actName('废除同盟'), '废除同盟');
      assert.equal(actName('End Alliance'), 'End Alliance');
      assert.equal(actName('Develop'), 'Develop'); // a name already looked up is not looked up again
      assert.equal(actName('开发'), '开发'); // nor a zh-Hans one: the Chinese names are no longer ids
      assert.equal(actName('books_out'), 'books_out'); // a message of the act table is not a command
      assert.equal(actName(null), null);
    });
  }
});

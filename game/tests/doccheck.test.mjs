// tools/doc_check.mjs: the thanks list and the agent docs' file names (both run inside tools/static_check.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkDocRefs, checkThanks, credits, hardRuleRefs, ruleCount, thanksFormat, thanksMissing, unresolvedRefs } from '../tools/doc_check.mjs';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));

test('the current tree passes both checks', () => {
  assert.deepEqual(checkThanks(ROOT), []);
  assert.deepEqual(checkDocRefs(ROOT), []);
});

test('a credit at the end of a subject is read, one or several, and nothing else is', () => {
  assert.deepEqual(credits('白兵撤退追击……（德华小酸奶@小红书）'), ['德华小酸奶@小红书']);
  assert.deepEqual(credits('修好了（甲@devblog、乙@bilibili）'), ['甲@devblog', '乙@bilibili']);
  assert.deepEqual(credits('Desktop 0.4.7'), []);
  assert.deepEqual(credits('（甲@devblog）之后又改了别的'), []);
});

test('thanks.txt: blank line, comment, unknown platform, spaces and duplicates are each caught', () => {
  assert.deepEqual(thanksFormat('甲@devblog\n乙@bilibili\n'), []);
  const errs = thanksFormat('甲@devblog\n\n# 注释@devblog\n丙@微博\n 丁@bilibili\n甲@devblog\n');
  for (const re of [/blank line/, /"# 注释@devblog" is not/, /"丙@微博" is not/, /leading or trailing space/, /duplicate line "甲@devblog"/]) assert.ok(errs.some((e) => re.test(e)), `${re} in ${errs}`);
  assert.deepEqual(thanksFormat('Owen@devblog\nowen@devblog\n'), [], 'case differs: two people');
});

test('a credited commit that changed the game needs its line; a docs-only check does not; an unused allow entry is reported', () => {
  const commits = [
    { hash: 'aaaaaaaa1', subject: '修好了（甲@devblog）', files: ['game/src/core/game.js'] },
    { hash: 'bbbbbbbb2', subject: '核实了（乙@devblog）', files: ['game/docs/x.md'] },
    { hash: 'cccccccc3', subject: '修好了（丙@bilibili）', files: ['game/src/app.js'] },
  ];
  const { errors, used } = thanksMissing(commits, new Set(['丙@bilibili']), new Map());
  assert.deepEqual(errors, ['commit aaaaaaaa 甲@devblog: credited in the subject but not a line of game/data/thanks.txt']);
  assert.equal(used.size, 0);
  assert.deepEqual(thanksMissing(commits, new Set(), new Map([['aaaaaaaa 甲@devblog', 'test'], ['cccccccc 丙@bilibili', 'test']])).errors, []);
});

test('a backticked file name in a doc must be tracked; paths, bare names and placeholders are told apart', () => {
  const tracked = ['game/src/core/game.js', 'game/tests/search.test.mjs'];
  const doc = '`core/game.js` `game.js` `tests/search.test.mjs:12` `tests/gone.test.mjs` `vanished.js` `release/X.Y.Z.json` `<名字>.json`';
  assert.deepEqual(unresolvedRefs(doc, tracked), ['tests/gone.test.mjs', 'vanished.js']);
});

test('an allow entry that no longer matches fails, so the list only shrinks', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'doc-check-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'docs/dev'), { recursive: true });
  writeFileSync(join(root, 'AGENTS.md'), '# Test\n\n`nowhere.json`\n');
  execFileSync('git', ['init', '-q'], { cwd: root });
  execFileSync('git', ['add', '-f', '--', 'AGENTS.md'], { cwd: root });
  const allow = new Map([['AGENTS.md: nowhere.json', 'still used'], ['AGENTS.md: obsolete.json', 'stale']]);
  assert.deepEqual(checkDocRefs(root, allow), ['stale ALLOW_DOC_REFS entry (delete it): AGENTS.md: obsolete.json']);
});

test('a 硬规则 N cited by a doc must exist in AGENTS.md', () => {
  assert.equal(ruleCount('# A\n\n## 硬规则\n\n1. **甲**\n2. **乙**\n\n## 协作约定\n\n1. 不算\n'), 2);
  assert.deepEqual(hardRuleRefs('见 AGENTS.md 硬规则 3，以及硬规则 10'), [3, 10]);
});

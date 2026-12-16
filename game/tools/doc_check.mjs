// Checks that used to be prose in AGENTS.md and docs/dev/: run as part of tools/static_check.mjs, tested by tests/doccheck.test.mjs.
//   checkThanks: data/thanks.txt is one `ID@平台` per line (no blank line, no comment, no exact duplicate), and every commit
//     whose subject ends in a credit `（ID@平台、…）` and that changes something outside game/docs/ has each credited ID
//     as a whole line of thanks.txt (docs/dev/feedback.md §4). History part skipped outside the private repository (mirror, unpacked build) or in a shallow clone.
//   checkDocRefs: every `path.ext` written in backticks in AGENTS.md and docs/dev/**.md names a tracked file (a bare file
//     name must exist somewhere in the tree). Files that are generated or kept local are in ALLOW_DOC_REFS with a reason.
//     A doc that cites `AGENTS.md 硬规则 N` must name a rule that exists, so renumbering the rules cannot leave it dangling.
// Like static_check, an allow entry that no longer matches anything fails, so the lists only shrink.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { basename, join, sep } from 'node:path';

export const PLATFORMS = ['bilibili', '小红书', 'devblog', 'GitHub', 'qq'];
// Credited commits that rightly have no line: the credit is for a check, not a change that landed (feedback.md §4).
export const ALLOW_UNTHANKED = new Map([
  ['bdf87f7c shangni2007@devblog', 'verification only (review-assets), no change landed'],
]);
// Backticked names in the docs that are not tracked files on main, by `doc: name`, the doc as AGENTS.md or relative to docs/dev
// (no literal docs/dev path here: the open-source export's scan stops at one, and this file goes to the mirror with static_check).
export const ALLOW_DOC_REFS = new Map([
  ['art.md: models/range-build.json', 'sand-table bake input, kept outside git'],
  ['art.md: keep-base.json', 'sand-table bake input, kept outside git'],
  ['pitfalls/strategy.md: place.json', 'sand-table bake input, kept outside git'],
  ['pitfalls/strategy.md: ranges.json', 'sand-table bake input, kept outside git'],
  ['pitfalls/strategy.md: keep-base.json', 'sand-table bake input, kept outside git'],
  ['pitfalls/strategy.md: source/board/board.json', 'sand-table bake input, kept outside git'],
  ['pitfalls/render-art.md: build.json', 'written by desktop/build-app.mjs'],
  ['release.md: build.json', 'written by desktop/build-app.mjs'],
  ['release.md: app/build.json', 'written by desktop/build-app.mjs'],
  ['release.md: result.json', 'written by tools/run_all_tests.mjs'],
  ['pitfalls/ui-input.md: window-state.json', "written by the desktop shell in the player's profile"],
  ['pitfalls/rules.md: toy/build-toy.mjs', 'on the toy-slim branch only'],
  ['pitfalls/render-art.md: tests/crash.test.mjs', 'on the toy-slim branch only'],
  ['pitfalls/tactical-duel.md: game/docs/review-assets/2026-11-29/devblog-861-869/fc-replay.json', 'review asset kept local'],
  ['pitfalls/ui-input.md: game/docs/review-assets/2026-11-28/toy-pick-0.4.5/check-dist.mjs', 'review asset kept local'],
  ['promo.md: render.py', 'promo/ is local only'],
  ['promo.md: overlays.mjs', 'promo/ is local only'],
  ['promo.md: cover.mjs', 'promo/ is local only'],
  ['promo.md: fc_record.py', 'promo/ is local only'],
]);

const git = (root, ...a) => execFileSync('git', a, { cwd: root, encoding: 'utf8', maxBuffer: 1 << 28 });
// The mirror and an unpacked build have no history: these checks need it, and skip only then (never on a git error).
const hasGit = (root) => existsSync(join(root, '.git'));

// The credited IDs at the end of a commit subject: 「…（甲@devblog、乙@bilibili）」 → ['甲@devblog', '乙@bilibili'].
export function credits(subject) {
  const m = subject.match(/[（(]([^（）()]*@[^（）()]*)[）)]\s*$/);
  if (!m) return [];
  return m[1].split(/[、，,]\s*|\s+和\s+/).map((s) => s.trim()).filter((s) => /^[^\s@][^@]*@\S+$/.test(s));
}

export function thanksFormat(text) {
  const errors = [], seen = new Set();
  const lines = text.endsWith('\n') ? text.slice(0, -1).split('\n') : text.split('\n');
  lines.forEach((l, i) => {
    const at = `thanks.txt:${i + 1}`;
    if (!l.trim()) errors.push(`${at}: blank line`);
    else if (l !== l.trim()) errors.push(`${at}: leading or trailing space in "${l}"`);
    else if (!new RegExp(`^[^\\s@#][^@]*@(${PLATFORMS.join('|')})$`).test(l)) errors.push(`${at}: "${l}" is not ID@平台 (平台: ${PLATFORMS.join(', ')})`);
    else if (seen.has(l)) errors.push(`${at}: duplicate line "${l}"`);
    seen.add(l);
  });
  return errors;
}

// commits: [{ hash, subject, files: [path] }]
export function thanksMissing(commits, thanked, allow = ALLOW_UNTHANKED) {
  const errors = [], used = new Set();
  for (const c of commits) {
    if (!c.files.some((f) => !f.startsWith('game/docs/'))) continue;
    for (const id of credits(c.subject)) {
      if (thanked.has(id)) continue;
      const key = `${c.hash.slice(0, 8)} ${id}`;
      if (allow.has(key)) used.add(key); else errors.push(`commit ${key}: credited in the subject but not a line of game/data/thanks.txt`);
    }
  }
  return { errors, used };
}

export function checkThanks(root) {
  const file = join(root, 'game/data/thanks.txt');
  if (!existsSync(file)) return [];
  const text = readFileSync(file, 'utf8'), errors = thanksFormat(text);
  // The public mirror has its own history (and no docs/dev/): the credits are checked here, in the private repository.
  if (!hasGit(root) || !existsSync(join(root, 'docs/dev'))) return errors;
  const first = git(root, 'log', '--format=%H', '--diff-filter=A', '--', 'game/data/thanks.txt').trim().split('\n').pop();
  if (!first) return errors; // shallow clone without the commit that added thanks.txt
  const log = git(root, 'log', '--format=%x00%H%x09%s', '--name-only', `${first}..HEAD`);
  const commits = log.split('\0').filter(Boolean).map((block) => {
    const [head, ...files] = block.split('\n');
    const [hash, subject] = head.split('\t');
    return { hash, subject, files: files.filter(Boolean) };
  });
  const { errors: missing, used } = thanksMissing(commits, new Set(text.split('\n').filter(Boolean)));
  errors.push(...missing);
  for (const key of ALLOW_UNTHANKED.keys()) if (!used.has(key)) errors.push(`stale ALLOW_UNTHANKED entry (delete it): ${key}`);
  return errors;
}

// Backticked file names in a doc that name no tracked file. tracked: list of repo-relative paths.
export function unresolvedRefs(text, tracked) {
  const names = new Set(tracked.map((f) => basename(f))), out = [];
  for (const m of text.matchAll(/`([^`\s]+\.(?:mjs|js|cjs|json|py|css|html|txt))(?::\d+)?`/g)) {
    const p = m[1].replace(/^(\.\.\/)+/, '');
    if (/[<>*{}$]|^[a-z]+:|^~|^\/|X\.Y\.Z/.test(p)) continue;
    const ok = p.includes('/') ? tracked.some((f) => f === p || f.endsWith(`/${p}`)) : names.has(p);
    if (!ok && !out.includes(p)) out.push(p);
  }
  return out;
}

export function checkDocRefs(root, allow = ALLOW_DOC_REFS) {
  const DEV = 'docs/dev', dev = join(root, DEV);
  if (!existsSync(dev) || !hasGit(root)) return [];
  const tracked = git(root, 'ls-files').split('\n').filter(Boolean);
  const docs = ['AGENTS.md', ...readdirSync(dev, { recursive: true }).filter((f) => f.endsWith('.md')).map((f) => `${DEV}/${f.split(sep).join('/')}`)];
  const errors = [], used = new Set();
  for (const d of docs.filter((d) => existsSync(join(root, d))).sort()) {
    for (const p of unresolvedRefs(readFileSync(join(root, d), 'utf8'), tracked)) {
      const key = `${d.startsWith(`${DEV}/`) ? d.slice(DEV.length + 1) : d}: ${p}`;
      if (allow.has(key)) used.add(key); else errors.push(`${key} names no tracked file (fix the doc, or add it to ALLOW_DOC_REFS in tools/doc_check.mjs with the reason)`);
    }
  }
  for (const key of allow.keys()) if (!used.has(key)) errors.push(`stale ALLOW_DOC_REFS entry (delete it): ${key}`);
  const rules = ruleCount(readFileSync(join(root, 'AGENTS.md'), 'utf8'));
  for (const d of docs.filter((d) => d !== 'AGENTS.md' && existsSync(join(root, d)))) {
    for (const n of hardRuleRefs(readFileSync(join(root, d), 'utf8'))) if (n < 1 || n > rules) errors.push(`${d}: AGENTS.md 硬规则 ${n} does not exist (AGENTS.md has ${rules}); renumbered?`);
  }
  return errors;
}

// The numbered items under "## 硬规则" in AGENTS.md, and the 硬规则 N a doc cites.
export const ruleCount = (agents) => (agents.split(/^## 硬规则\s*$/m)[1]?.split(/^## /m)[0].match(/^\d+\. /gm) ?? []).length;
export const hardRuleRefs = (text) => [...text.matchAll(/硬规则\s*(\d+)/g)].map((m) => Number(m[1]));

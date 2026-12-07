import { test } from 'node:test';
import assert from 'node:assert/strict';
import { matchGlob, matchCommandPattern } from '../src/glob.mjs';
import { parseShell, allCommands } from '../src/shell.mjs';

test('glob: dir/** matches the dir and everything under it', () => {
  assert.ok(matchGlob('.husky', '.husky/**'));
  assert.ok(matchGlob('.husky/pre-commit', '.husky/**'));
  assert.ok(matchGlob('scripts/guardrails/a/b.mjs', 'scripts/guardrails/**'));
  assert.ok(!matchGlob('.huskyx/a', '.husky/**'));
});

test('glob: no slash matches only at the root, **/ matches any depth', () => {
  assert.ok(matchGlob('guardrails.json', 'guardrails.json'));
  assert.ok(!matchGlob('a/guardrails.json', 'guardrails.json'));
  assert.ok(matchGlob('guardrails.json', '**/guardrails.json'));
  assert.ok(matchGlob('a/b/guardrails.json', '**/guardrails.json'));
  assert.ok(!matchGlob('src/deep/tests', 'tests'));
});

test('glob: ?, ranges and braces', () => {
  assert.ok(matchGlob('a1.ts', 'a?.ts'));
  assert.ok(matchGlob('b.ts', '[a-c].ts'));
  assert.ok(!matchGlob('d.ts', '[a-c].ts'));
  assert.ok(matchGlob('x.js', 'x.{js,ts}'));
  assert.ok(matchGlob('x.ts', 'x.{js,ts}'));
  assert.ok(matchGlob('.hidden/a', '**/a'));
  assert.ok(matchGlob('src/a/interface', 'src/*/interface'));
  assert.ok(!matchGlob('src/a/b/interface', 'src/*/interface'));
});

test('command patterns: * matches anything including spaces', () => {
  assert.ok(matchCommandPattern('git -C x push', 'git * push*'));
  assert.ok(matchCommandPattern('git clean -fd', 'git * -f*'));
  assert.ok(matchCommandPattern('node scripts/build.mjs pr', 'node *build.mjs*'));
  assert.ok(!matchCommandPattern('git status', 'git push*'));
});

test('shell: separators, quotes and redirects', () => {
  const p = parseShell('git log; npm publish --no-verify && echo "a > b" 2> out.txt');
  assert.ok(p.ok);
  assert.equal(p.commands.length, 3);
  assert.deepEqual(p.commands[1].words, ['npm', 'publish', '--no-verify']);
  assert.deepEqual(p.commands[2].words, ['echo', 'a > b']);
  assert.deepEqual(p.commands[2].redirects, [{ op: '>', target: 'out.txt' }]);
});

test('shell: leading assignments and wrappers', () => {
  const p = allCommands('HUSKY=0 git commit -m x');
  assert.deepEqual(p.commands[0].assigns, [{ name: 'HUSKY', value: '0' }]);
  const e = allCommands('env HUSKY=0 git push');
  assert.ok(e.commands.some((c) => c.words[0] === 'git'));
  assert.ok(e.commands.some((c) => c.assigns.some((a) => a.name === 'HUSKY')));
  const b = allCommands('bash -c "git commit --no-verify"');
  assert.ok(b.commands.some((c) => c.words[0] === 'git' && c.words.includes('--no-verify')));
});

test('shell: command substitution and heredocs', () => {
  const p = allCommands('echo $(git push -f) `rm x`');
  assert.ok(p.commands.some((c) => c.words[0] === 'git'));
  assert.ok(p.commands.some((c) => c.words[0] === 'rm'));
  const h = parseShell('cat <<EOF\nrm -rf /\nEOF\necho done');
  assert.equal(h.commands.length, 2);
});

test('shell: unterminated quote is not ok', () => {
  assert.equal(parseShell('echo "abc').ok, false);
  assert.equal(parseShell("echo 'abc").ok, false);
});

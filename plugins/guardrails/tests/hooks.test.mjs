import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { makeRepo, baseConfig, cli, writeFiles } from './helpers.mjs';

const node = (code, extra = []) => [['node', '-e', code, ...extra]];

function postEdit(dir, tool, input) {
  const r = cli(['hook', 'post-edit'], { input: JSON.stringify({ tool_name: tool, tool_input: input, cwd: dir }), env: { CLAUDE_PROJECT_DIR: dir } });
  assert.equal(r.status, 0);
  assert.equal(r.stderr, '');
  return r.stdout.trim() ? JSON.parse(r.stdout).hookSpecificOutput.additionalContext : '';
}

test('no guardrails.json: the post-edit hook prints nothing', () => {
  const dir = makeRepo({ 'src/a.ts': '// @ts-ignore\n' });
  assert.equal(postEdit(dir, 'Edit', { file_path: 'src/a.ts' }), '');
});

test('a passing quick tier is silent, a failing one is sent as context', () => {
  const dir = makeRepo({ 'guardrails.json': baseConfig(), 'src/a.ts': 'ok\n', 'src/b.ts': 'a\n// @ts-ignore\n' });
  assert.equal(postEdit(dir, 'Edit', { file_path: 'src/a.ts' }), '');
  const ctx = postEdit(dir, 'Write', { file_path: join(dir, 'src/b.ts') });
  assert.match(ctx, /check no-suppressions failed:/);
  assert.match(ctx, /src\/b\.ts:2 @ts-ignore found/);
});

test('only the edited files are checked; MultiEdit and NotebookEdit paths count', () => {
  const dir = makeRepo({ 'guardrails.json': baseConfig(), 'src/a.ts': 'ok\n', 'src/b.ts': '// @ts-ignore\n', 'n.ipynb': '{}' });
  assert.equal(postEdit(dir, 'Edit', { file_path: 'src/a.ts' }), '');
  assert.match(postEdit(dir, 'MultiEdit', { file_path: 'src/a.ts', edits: [{ file_path: 'src/b.ts' }] }), /src\/b\.ts/);
  assert.match(postEdit(dir, 'NotebookEdit', { notebook_path: 'src/b.ts' }), /src\/b\.ts/);
});

test('which edits trigger a run', () => {
  const marker = { id: 'mark', tier: 'quick', scope: 'files', run: node("require('fs').writeFileSync('ran','1')", ['{files}']) };
  const files = { 'guardrails.json': baseConfig({ checks: [marker], protected: ['extra.cfg'] }), 'README.md': 'x', 'src/A.TS': 'x', 'src/a.vue': 'x', 'package.json': '{}', 'extra.cfg': 'x', 'node_modules/x/index.js': 'x' };
  for (const [file, runs] of [['src/A.TS', true], ['src/a.vue', true], ['extra.cfg', true], ['guardrails.json', true], ['README.md', false], ['node_modules/x/index.js', false]]) {
    const dir = makeRepo(files);
    postEdit(dir, 'Edit', { file_path: file });
    assert.equal(existsSync(join(dir, 'ran')), runs, file);
  }
});

test('GUARDRAILS NOT WORKING: invalid config, missing tool, timeout, non-JSON', () => {
  const dir = makeRepo({ 'guardrails.json': { version: 2, checks: 'x' }, 'src/a.ts': 'x' });
  assert.match(postEdit(dir, 'Edit', { file_path: 'src/a.ts' }), /^GUARDRAILS NOT WORKING: guardrails\.json fails the schema/);
  const missing = makeRepo({ 'guardrails.json': baseConfig({ checks: [{ id: 'format-lint', tier: 'quick', scope: 'files', run: [['no-such-tool-xyz', '{files}']] }] }), 'src/a.ts': 'x' });
  assert.match(postEdit(missing, 'Edit', { file_path: 'src/a.ts' }), /^GUARDRAILS NOT WORKING: the tool for check "format-lint" is not installed/);
  const slow = makeRepo({ 'guardrails.json': baseConfig({ checks: [{ id: 'slow', tier: 'quick', scope: 'files', timeoutSec: 1, run: node('setTimeout(()=>{},20000)', ['{files}']) }] }), 'src/a.ts': 'x' });
  assert.match(postEdit(slow, 'Edit', { file_path: 'src/a.ts' }), /^GUARDRAILS NOT WORKING: check "slow" timed out/);
  const r = cli(['hook', 'post-edit'], { input: 'nope' });
  assert.equal(r.status, 0);
  assert.match(r.stdout, /GUARDRAILS NOT WORKING/);
});

test('a missing tool does not hide a failure: the failure comes first', () => {
  const checks = [
    { id: 'missing', tier: 'quick', scope: 'files', run: [['no-such-tool-xyz', '{files}']] },
    { id: 'no-suppressions', tier: 'quick', scope: 'files', builtin: 'no-suppressions' },
  ];
  const dir = makeRepo({ 'guardrails.json': baseConfig({ checks }), 'src/a.ts': '// @ts-ignore\n' });
  const ctx = postEdit(dir, 'Edit', { file_path: 'src/a.ts' });
  assert.ok(ctx.indexOf('check no-suppressions failed') >= 0);
  assert.ok(ctx.indexOf('check no-suppressions failed') < ctx.indexOf('GUARDRAILS NOT WORKING'));
});

test('long output is cut to 2000 characters with a count', () => {
  const lines = Array.from({ length: 300 }, (_, i) => `// @ts-ignore ${i}`).join('\n');
  const dir = makeRepo({ 'guardrails.json': baseConfig({ suppressions: { markers: ['@ts-ignore'] } }), 'src/a.ts': lines + '\n' });
  const ctx = postEdit(dir, 'Edit', { file_path: 'src/a.ts' });
  assert.ok(ctx.length <= 2100);
  assert.match(ctx, /\(\d+ more findings\)$/);
});

test('session-context: not installed line, then the ladder and the never-loosen rule', () => {
  const none = makeRepo({});
  const a = cli(['hook', 'session-context'], { input: '{}', env: { CLAUDE_PROJECT_DIR: none } });
  assert.equal(a.status, 0);
  assert.match(JSON.parse(a.stdout).hookSpecificOutput.additionalContext, /guardrails is not installed here\. Run \/guardrails:install\./);
  const dir = makeRepo({ 'guardrails.json': baseConfig({ standards: [{ id: 's', text: 'No default exports.', enforcedBy: 'advice' }] }) });
  const b = cli(['hook', 'session-context'], { input: '{}', env: { CLAUDE_PROJECT_DIR: dir } });
  const out = JSON.parse(b.stdout).hookSpecificOutput;
  assert.equal(out.hookEventName, 'SessionStart');
  assert.match(out.additionalContext, /Minimalism ladder/);
  assert.match(out.additionalContext, /No default exports\./);
  assert.match(out.additionalContext, /Never loosen a guardrail/);
  assert.equal(existsSync(join(dir, 'CLAUDE.md')), false);
});

test('doctor flags a stale vendored runner and a missing hook block', () => {
  const dir = makeRepo({ 'guardrails.json': baseConfig() });
  const r = cli(['doctor', '--json'], { cwd: dir });
  assert.equal(r.status, 1);
  const names = JSON.parse(r.stdout).checks.filter((c) => c.status === 'fail').map((c) => c.name);
  assert.ok(names.includes('the vendored runner exists'));
  assert.ok(names.includes('the git hook files contain the guardrails block'));
  writeFiles(dir, { 'guardrails.json': '{bad' });
  assert.equal(cli(['doctor'], { cwd: dir }).status, 2);
});

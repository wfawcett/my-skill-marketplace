import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync, appendFileSync } from 'node:fs';
import { join } from 'node:path';
import { makeRepo, baseConfig, cli, commitAll, sh, writeFiles } from './helpers.mjs';

const node = (code, extra = []) => [['node', '-e', code, ...extra]];
const chk = (id, tier, code, more = {}) => ({ id, tier, scope: 'project', run: node(code), ...more });
const gate = (dir, args) => cli(['gate', ...args], { cwd: dir });
const json = (dir, args) => {
  const r = gate(dir, [...args, '--json']);
  return { status: r.status, out: JSON.parse(r.stdout) };
};

test('no guardrails.json: exit 3 and no check runs', () => {
  const dir = makeRepo({});
  const r = gate(dir, ['full']);
  assert.equal(r.status, 3);
  assert.match(r.stdout, /guardrails is not installed: run \/guardrails:install/);
});

test('usage errors exit 2: bad tier, unknown option, missing value, unknown --only', () => {
  const dir = makeRepo({ 'guardrails.json': baseConfig({ checks: [chk('m', 'medium', '0')] }) });
  assert.equal(gate(dir, ['weekly']).status, 2);
  assert.equal(gate(dir, ['quick', '--bogus']).status, 2);
  assert.equal(gate(dir, ['quick', '--cwd']).status, 2);
  const unknown = json(dir, ['quick', '--only', 'zzz']);
  assert.equal(unknown.status, 2);
  assert.equal(unknown.out.error, 'unknown check id: zzz');
  const wrongTier = json(dir, ['quick', '--only', 'm']);
  assert.equal(wrongTier.out.error, 'check m is in tier medium, not quick');
});

test('bad config exits 2 and a corrupt baseline exits 2', () => {
  const dir = makeRepo({ 'guardrails.json': { version: 2, checks: 'x' } });
  assert.equal(gate(dir, ['quick']).status, 2);
  writeFiles(dir, { 'guardrails.json': baseConfig(), '.guardrails/baseline.json': 'junk' });
  const r = json(dir, ['quick']);
  assert.equal(r.status, 2);
  assert.equal(r.out.error, 'baseline is corrupt');
});

test('tiers are cumulative and run in tier order', () => {
  const log = (id) => `require('fs').appendFileSync('order.log','${id}\\n')`;
  const dir = makeRepo({
    'guardrails.json': baseConfig({
      checks: [chk('f', 'full', log('f')), chk('m', 'medium', log('m')), { id: 'q', tier: 'quick', scope: 'files', run: node(log('q'), ['{files}']) }],
    }),
    'a.txt': 'x',
  });
  for (const [tier, expected, count] of [['quick', 'q', 1], ['medium', 'q\nm', 2], ['full', 'q\nm\nf', 3], ['all', 'q\nm\nf', 3]]) {
    const logPath = join(dir, 'order.log');
    writeFileSync(logPath, '');
    const r = json(dir, [tier]);
    assert.equal(r.status, 0, tier);
    assert.equal(readFileSync(logPath, 'utf8').trim(), expected);
    assert.equal(r.out.checks.length, count);
  }
});

test('exit codes: 1 fail, 3 not-ready, 4 timeout; priority 1, 3, 4; advisory never changes the code', () => {
  const failC = chk('fail', 'quick', 'process.exit(1)', { scope: 'files', run: node('process.exit(1)', ['{files}']) });
  const missing = { id: 'missing', tier: 'medium', scope: 'project', run: [['no-such-tool-xyz']] };
  const slow = chk('slow', 'medium', 'setTimeout(()=>{},20000)', { timeoutSec: 1 });
  const dir = makeRepo({ 'guardrails.json': baseConfig({ checks: [failC, missing, slow] }), 'a.txt': 'x' });
  const all = json(dir, ['medium']);
  assert.equal(all.status, 1);
  assert.deepEqual(all.out.checks.map((c) => c.status), ['fail', 'not-ready', 'timeout']);
  const noFail = makeRepo({ 'guardrails.json': baseConfig({ checks: [missing, slow] }) });
  assert.equal(json(noFail, ['medium']).status, 3);
  const onlySlow = makeRepo({ 'guardrails.json': baseConfig({ checks: [slow] }) });
  const t = json(onlySlow, ['medium']);
  assert.equal(t.status, 4);
  assert.equal(t.out.checks[0].status, 'timeout');
  const advisory = makeRepo({ 'guardrails.json': baseConfig({ checks: [{ ...missing, advisory: true }, { ...slow, advisory: true }, chk('ok', 'medium', '0')] }) });
  const a = json(advisory, ['medium']);
  assert.equal(a.status, 0);
  assert.equal(a.out.checks.filter((c) => c.advisory).length, 2);
});

test('there is no retry and no flaky status', () => {
  const dir = makeRepo({ 'guardrails.json': baseConfig({ checks: [chk('f', 'quick', "require('fs').appendFileSync('runs.log','x');process.exit(1)", { scope: 'project', tier: 'medium' })] }) });
  const r = json(dir, ['medium']);
  assert.equal(r.status, 1);
  assert.equal(readFileSync(join(dir, 'runs.log'), 'utf8'), 'x');
  assert.equal(r.out.checks[0].status, 'fail');
  assert.ok(!('attempts' in r.out.checks[0]));
});

test('the files placeholder expands to separate arguments, with no quoting', () => {
  const code = "require('fs').writeFileSync('args.json', JSON.stringify(process.argv.slice(1)))";
  const dir = makeRepo({ 'guardrails.json': baseConfig({ checks: [{ id: 'f', tier: 'quick', scope: 'files', run: node(code, ['{files}']) }] }), "src/a b.ts": 'x', "it's.ts": 'y' });
  const r = json(dir, ['quick']);
  assert.equal(r.status, 0);
  const args = JSON.parse(readFileSync(join(dir, 'args.json'), 'utf8')).sort();
  assert.ok(args.includes('src/a b.ts'));
  assert.ok(args.includes("it's.ts"));
});

test('--files takes repeated flags; commas stay in names; project scope ignores --files', () => {
  const code = "require('fs').writeFileSync('args.json', JSON.stringify(process.argv.slice(1)))";
  const dir = makeRepo({
    'guardrails.json': baseConfig({ checks: [{ id: 'f', tier: 'quick', scope: 'files', run: node(code, ['{files}']) }] }),
    'a,b.ts': 'x', 'c.ts': 'y',
  });
  gate(dir, ['quick', '--files', 'a,b.ts', '--files=c.ts']);
  assert.deepEqual(JSON.parse(readFileSync(join(dir, 'args.json'), 'utf8')), ['a,b.ts', 'c.ts']);
  const r = cli(['gate', 'quick', '--files-from', '-', '-z'], { cwd: dir, input: 'c.ts\0' });
  assert.equal(r.status, 0);
  assert.deepEqual(JSON.parse(readFileSync(join(dir, 'args.json'), 'utf8')), ['c.ts']);
});

test('a files-scope check with no files is skipped; extensions filter files', () => {
  const code = "require('fs').writeFileSync('args.json', JSON.stringify(process.argv.slice(1)))";
  const dir = makeRepo({ 'guardrails.json': baseConfig({ checks: [{ id: 'f', tier: 'quick', scope: 'files', extensions: ['ts'], run: node(code, ['{files}']) }] }), 'a.md': 'x' });
  const r = json(dir, ['quick']);
  assert.equal(r.out.checks[0].status, 'skipped');
  assert.equal(existsSync(join(dir, 'args.json')), false);
});

test('several argv run in order and stop at the first failure', () => {
  const dir = makeRepo({
    'guardrails.json': baseConfig({ checks: [{ id: 's', tier: 'medium', scope: 'project', run: [['node', '-e', 'process.exit(3)'], ['node', '-e', "require('fs').writeFileSync('second','x')"]] }] }),
  });
  const r = json(dir, ['medium']);
  assert.equal(r.out.checks[0].exitCode, 3);
  assert.equal(existsSync(join(dir, 'second')), false);
});

test('outputTail holds the last 40 lines', () => {
  const dir = makeRepo({ 'guardrails.json': baseConfig({ checks: [chk('noisy', 'medium', "for(let i=1;i<=60;i++)console.log('line'+i);process.exit(1)")] }) });
  const tail = json(dir, ['medium']).out.checks[0].outputTail.split('\n');
  assert.equal(tail.length, 40);
  assert.equal(tail[0], 'line21');
  assert.equal(tail[39], 'line60');
});

test('binaries resolve from node_modules/.bin', () => {
  const dir = makeRepo({ 'guardrails.json': baseConfig({ checks: [{ id: 'b', tier: 'medium', scope: 'project', run: [['mytool']] }] }) });
  assert.equal(json(dir, ['medium']).status, 3);
  writeFiles(dir, { 'node_modules/.bin/mytool': '#!/bin/sh\nexit 0\n' });
  sh(dir, 'chmod', ['+x', 'node_modules/.bin/mytool']);
  assert.equal(json(dir, ['medium']).status, 0);
});

test('gate-test runs gate.test', () => {
  const dir = makeRepo({ 'guardrails.json': baseConfig({ checks: [{ id: 'tests', tier: 'medium', scope: 'project', builtin: 'gate-test' }], gate: { test: node("require('fs').writeFileSync('ran','1')") } }) });
  assert.equal(json(dir, ['medium']).status, 0);
  assert.equal(readFileSync(join(dir, 'ran'), 'utf8'), '1');
});

test('JSON result schema, head_sha, dirty tree, summary lines and --out', () => {
  const dir = makeRepo({ 'guardrails.json': baseConfig({ checks: [baseConfig().checks[0], chk('ok', 'medium', '0')] }), 'a.ts': 'x' });
  const r = json(dir, ['full']);
  const o = r.out;
  assert.equal(o.schema, 'guardrails-result/1');
  assert.equal(o.tier, 'full');
  assert.equal(o.ok, true);
  assert.equal(o.exitCode, 0);
  assert.equal(o.repoRoot, dir);
  assert.match(o.head_sha, /^[0-9a-f]{40}$/);
  assert.equal(o.configHash.length, 64);
  assert.ok(o.toolVersions.node && o.toolVersions.guardrails);
  assert.equal(typeof o.durationMs, 'number');
  assert.deepEqual(Object.keys(o.checks[0]).sort(), ['advisory', 'durationMs', 'exitCode', 'findings', 'id', 'outputTail', 'status']);
  assert.ok(Array.isArray(o.warnings) && Array.isArray(o.humanAttention));
  writeFileSync(join(dir, 'new.txt'), 'dirty');
  assert.equal(json(dir, ['full']).out.head_sha, 'dirty');
  const text = gate(dir, ['full']);
  assert.equal(text.stdout.trim().split('\n').pop(), 'guardrails: full pass (2 checks)');
  const outFile = join(dir, '.tmp', 'run', 'guardrails-result.json');
  const w = gate(dir, ['full', '--json', '--out', outFile]);
  assert.deepEqual(JSON.parse(readFileSync(outFile, 'utf8')), JSON.parse(w.stdout));
  const failing = makeRepo({ 'guardrails.json': baseConfig({ checks: [chk('x', 'medium', 'process.exit(1)'), chk('y', 'medium', 'process.exit(1)', { advisory: true })] }) });
  assert.equal(gate(failing, ['full']).stdout.trim().split('\n').pop(), 'guardrails: full fail (1 blocking, 1 advisory)');
});

test('no-suppressions through the gate: finding, exit 1, baseline ratchet', () => {
  const dir = makeRepo({ 'guardrails.json': baseConfig(), 'src/a.ts': 'const a = 1;\n// @ts-ignore\n', 'src/b.ts': 'ok\n' });
  const r = json(dir, ['quick']);
  assert.equal(r.status, 1);
  assert.deepEqual(r.out.checks[0].findings, [{ path: 'src/a.ts', line: 2, rule: 'no-suppressions', message: '@ts-ignore found' }]);
  assert.match(r.out.checks[0].outputTail, /src\/a\.ts:2 no-suppressions @ts-ignore found/);
  const refused = cli(['baseline'], { cwd: dir });
  assert.equal(refused.status, 1);
  assert.equal(cli(['baseline', '--allow-increase'], { cwd: dir }).status, 0);
  assert.equal(json(dir, ['quick']).status, 0);
  writeFileSync(join(dir, 'src/a.ts'), 'const a = 1;\n// @ts-ignore\n// @ts-ignore\n');
  assert.equal(json(dir, ['quick']).out.checks[0].findings.length, 1);
  writeFileSync(join(dir, 'src/a.ts'), 'const a = 1;\n');
  assert.equal(cli(['baseline'], { cwd: dir }).status, 0);
  assert.equal(JSON.parse(readFileSync(join(dir, '.guardrails/baseline.json'), 'utf8'))['no-suppressions']['src/a.ts|@ts-ignore'], undefined);
});

test('the baseline survives a rename when the gate has a base ref', () => {
  const dir = makeRepo({ 'guardrails.json': baseConfig(), '.guardrails/baseline.json': { version: 1, 'no-suppressions': { 'src/old.ts|@ts-ignore': 1 } }, 'src/old.ts': '// @ts-ignore\nconst a = 1;\nconst b = 2;\nconst c = 3;\n' });
  sh(dir, 'git', ['checkout', '-q', '-b', 'topic']);
  sh(dir, 'git', ['mv', 'src/old.ts', 'src/new.ts']);
  commitAll(dir, 'rename');
  assert.equal(json(dir, ['quick']).status, 1);
  assert.equal(json(dir, ['quick', '--base', 'main']).status, 0);
});

test('structure check through the gate, with the baseline by path', () => {
  const structureCheck = { id: 'structure', tier: 'quick', scope: 'files', builtin: 'structure' };
  const dir = makeRepo({ 'guardrails.json': baseConfig({ checks: [structureCheck], structure: { allowedTopLevel: ['src', '.guardrails'] } }), 'src/a.ts': 'x', 'extra/z.ts': 'y' });
  const r = json(dir, ['quick']);
  assert.equal(r.status, 1);
  assert.equal(r.out.checks[0].findings[0].rule, 'top-level-folder');
  assert.equal(cli(['baseline', '--allow-increase'], { cwd: dir }).status, 0);
  assert.equal(json(dir, ['quick']).status, 0);
});

test('humanAttention with --base: protected files and baseline growth; unresolved base exits 4', () => {
  const dir = makeRepo({ 'guardrails.json': baseConfig({ protected: ['tsconfig.json', { file: 'package.json', keys: ['scripts.test'] }] }), 'tsconfig.json': '{}', 'package.json': { scripts: { test: 'a' } }, 'src/a.ts': 'x' });
  sh(dir, 'git', ['checkout', '-q', '-b', 'topic']);
  writeFileSync(join(dir, 'tsconfig.json'), '{"a":1}');
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ scripts: { test: 'b' } }));
  writeFiles(dir, { '.guardrails/baseline.json': { version: 1, 'no-suppressions': { 'src/a.ts|@ts-ignore': 1 } } });
  commitAll(dir, 'change');
  const r = json(dir, ['quick', '--base', 'main']);
  const kinds = r.out.humanAttention.map((h) => `${h.kind}:${h.path ?? ''}:${h.key ?? ''}`);
  assert.ok(kinds.includes('protected-file-changed:tsconfig.json:'));
  assert.ok(kinds.includes('protected-file-changed:package.json:scripts.test'));
  assert.ok(kinds.includes('protected-file-changed:.guardrails/baseline.json:'));
  assert.ok(kinds.includes('baseline-grew::'));
  assert.equal(r.status, 0);
  assert.equal(json(dir, ['quick']).out.humanAttention.length, 0);
  const bad = json(dir, ['quick', '--base', 'origin/nope']);
  assert.equal(bad.status, 4);
});

test('baseline --check-ratchet: growth fails without --approved, passes with it, exit 4 without a base', () => {
  const dir = makeRepo({ 'guardrails.json': baseConfig(), 'src/a.ts': 'x' });
  sh(dir, 'git', ['checkout', '-q', '-b', 'topic']);
  writeFiles(dir, { '.guardrails/baseline.json': { version: 1, 'no-suppressions': { 'src/a.ts|@ts-ignore': 2, 'src/b.ts|eslint-disable': 1 } } });
  commitAll(dir, 'grow');
  const grew = cli(['baseline', '--check-ratchet', 'main'], { cwd: dir });
  assert.equal(grew.status, 1);
  assert.equal(grew.stderr.trim(), 'baseline grew (2 new or larger allowances) and the PR has no baseline-approved label. Remove the new allowances, or ask a person to add the label.');
  const ok = cli(['baseline', '--check-ratchet', 'main', '--approved'], { cwd: dir });
  assert.equal(ok.status, 0);
  assert.equal(ok.stdout.trim(), 'baseline grew (2 new or larger allowances); baseline-approved label present');
  assert.equal(cli(['baseline', '--check-ratchet', 'topic'], { cwd: dir }).status, 0);
  const none = cli(['baseline', '--check-ratchet', 'origin/main'], { cwd: dir });
  assert.equal(none.status, 4);
  assert.match(none.stderr, /cannot read the base branch baseline/);
});

test('warnings: engineering-build plugin enabled', () => {
  const dir = makeRepo({ 'guardrails.json': baseConfig(), '.claude/settings.json': { enabledPlugins: { 'engineering-build@chg-engineering': true } } });
  const r = json(dir, ['quick']);
  assert.equal(r.status, 0);
  assert.ok(r.out.warnings.some((w) => w.includes('engineering-build hooks are also installed')));
});

test('the gate is repeatable', () => {
  const dir = makeRepo({ 'guardrails.json': baseConfig(), 'src/a.ts': '// @ts-ignore\n' });
  const a = json(dir, ['quick']).out;
  const b = json(dir, ['quick']).out;
  const strip = (o) => o.checks.map((c) => [c.id, c.status, c.findings]);
  assert.deepEqual(strip(a), strip(b));
  assert.deepEqual(a.toolVersions, b.toolVersions);
  appendFileSync(join(dir, 'src/a.ts'), '');
});

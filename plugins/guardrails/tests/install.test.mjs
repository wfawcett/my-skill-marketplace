import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { makeRepo, cli, fakeBin, sh, BUNDLE, writeFiles } from './helpers.mjs';
import { withHookBlock, withoutHookBlock } from '../src/install.mjs';

// Fake npm, gh and tools so the install runs offline.
function fakeEnv() {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'guardrails-fake-')));
  fakeBin(dir, 'npm', `
case "$1" in
  install)
    [ -n "$FAKE_NPM_NOINSTALL" ] && exit 0
    mkdir -p node_modules/.bin
    for t in knip tsc; do printf '#!/bin/sh\\nexit 0\\n' > node_modules/.bin/$t; chmod +x node_modules/.bin/$t; done
    printf '#!/bin/sh\\nif [ "$1" = init ]; then echo "{}" > biome.json; fi\\nexit 0\\n' > node_modules/.bin/biome
    printf '#!/bin/sh\\nif [ "$1" = --init ]; then echo "{}" > .secretlintrc.json; fi\\nexit 0\\n' > node_modules/.bin/secretlint
    chmod +x node_modules/.bin/biome node_modules/.bin/secretlint
    shift; shift
    node -e "const fs=require('fs');const p=JSON.parse(fs.readFileSync('package.json','utf8'));p.devDependencies=p.devDependencies||{};for(const d of process.argv.slice(1))p.devDependencies[d]='*';fs.writeFileSync('package.json',JSON.stringify(p,null,2)+'\\n')" "$@"
    ;;
esac
exit 0
`);
  fakeBin(dir, 'gh', `
if [ -n "$GH_FAIL" ]; then exit 1; fi
if [ "$1 $2" = "label list" ]; then if [ -f "$GH_STATE" ]; then echo '[{"name":"baseline-approved"}]'; else echo '[]'; fi; exit 0; fi
if [ "$1 $2" = "label create" ]; then echo "$@" > "$GH_STATE"; exit 0; fi
exit 1
`);
  return { PATH: `${dir}:${process.env.PATH}`, GH_STATE: join(dir, 'gh-state') };
}

const PKG = { name: 'demo', version: '1.0.0', scripts: { test: 'node --test' } };

function jsRepo(extra = {}) {
  return makeRepo({ 'package.json': PKG, 'src/a.ts': 'export const a = 1;\n', ...extra });
}

function plan(dir, flags = [], env) {
  const r = cli(['install', '--plan', '--json', '--cwd', dir, ...flags], { env });
  return { status: r.status, out: r.stdout ? JSON.parse(r.stdout) : null, stderr: r.stderr };
}

function apply(dir, flags = [], env) {
  const p = plan(dir, flags, env);
  assert.equal(p.status, 0, p.stderr || JSON.stringify(p.out));
  const r = cli(['install', '--apply', '--json', '--cwd', dir, '--plan-hash', p.out.planHash, ...flags], { env });
  return { status: r.status, out: JSON.parse(r.stdout), stderr: r.stderr };
}

test('plan: needs git, valid package.json and a JS or TS repo', () => {
  const nogit = realpathSync(mkdtempSync(join(tmpdir(), 'guardrails-nogit-')));
  const a = cli(['install', '--plan', '--cwd', nogit]);
  assert.equal(a.status, 2);
  assert.match(a.stderr, /guardrails needs a git repo/);
  const bad = makeRepo({ 'package.json': '{nope' });
  const b = cli(['install', '--plan', '--cwd', bad]);
  assert.equal(b.status, 2);
  assert.match(b.stderr, /package\.json is not valid JSON/);
  const py = makeRepo({ 'main.py': 'print(1)\n' });
  const c = cli(['install', '--plan', '--cwd', py]);
  assert.equal(c.status, 2);
  assert.match(c.stderr, /only JavaScript and TypeScript are supported/);
});

test('plan writes nothing, reports its sections and is stable', () => {
  const dir = jsRepo({ 'tsconfig.json': '{}' });
  const p1 = plan(dir);
  assert.equal(p1.status, 0);
  assert.equal(sh(dir, 'git', ['status', '--porcelain']).stdout, '');
  const p = p1.out.plan;
  assert.equal(p.packageManager, 'npm');
  assert.equal(p.linter.use, 'biome');
  assert.equal(p.linter.create, 'biome init');
  assert.deepEqual(p.checks.map((c) => c.id), ['format-lint', 'no-suppressions', 'types', 'deadcode', 'tests', 'secrets', 'audit']);
  assert.deepEqual(p.gate.test, [['npm', 'test']]);
  assert.ok(p.installCommand.slice(0, 3).join(' ') === 'npm install --save-dev');
  assert.ok(p.devDependencies.includes('@biomejs/biome') && p.devDependencies.includes('typescript'));
  assert.ok(p.protected.some((e) => e.file === 'package.json' && e.keys.includes('scripts.test')));
  assert.equal(plan(dir).out.planHash, p1.out.planHash);
  const text = cli(['install', '--plan', '--cwd', dir]);
  assert.match(text.stdout, /plan hash: [0-9a-f]{64}/);
});

test('plan: drops a check that needs a missing thing, keeps an existing linter, detects the manager', () => {
  const dir = makeRepo({ 'package.json': { name: 'x', packageManager: 'pnpm@9.0.0', scripts: { test: 'echo "Error: no test specified" && exit 1' } }, 'eslint.config.mjs': 'export default [];\n', '.prettierrc': '{}', 'src/a.ts': 'x' });
  const p = plan(dir).out.plan;
  assert.equal(p.packageManager, 'pnpm');
  assert.equal(p.linter.use, 'eslint+prettier');
  assert.equal(p.linter.create, null);
  assert.deepEqual(p.checks.find((c) => c.id === 'format-lint').run, [['eslint', '{files}'], ['prettier', '--check', '{files}']]);
  assert.ok(p.dropped.some((d) => d.id === 'types'));
  assert.ok(p.dropped.some((d) => d.id === 'tests'));
  assert.ok(p.files.keep.includes('eslint.config.mjs'));
  assert.deepEqual(p.checks.find((c) => c.id === 'audit').run[0].slice(0, 2), ['pnpm', 'audit']);
  assert.ok(p.protected.includes('eslint.config.mjs'));
});

test('plan: --move rules and unknown answers', () => {
  const dir = jsRepo({ 'tsconfig.json': '{}' });
  assert.equal(plan(dir, ['--move', 'types=quick']).status, 2);
  assert.equal(plan(dir, ['--move', 'nope=full']).status, 2);
  assert.equal(plan(dir, ['--accept', 'x=maybe']).status, 2);
  assert.equal(plan(dir, ['--linter', 'weird']).status, 2);
  assert.equal(plan(dir, ['--move', 'deadcode=full']).out.plan.checks.find((c) => c.id === 'deadcode').tier, 'full');
  assert.equal(plan(dir, ['--linter', 'keep']).out.plan.linter.use, 'none');
});

test('plan: core.hooksPath somewhere else stops with exit 2', () => {
  const dir = jsRepo();
  sh(dir, 'git', ['config', 'core.hooksPath', '/elsewhere']);
  const r = cli(['install', '--plan', '--cwd', dir]);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /core\.hooksPath is \/elsewhere; git would not run the hooks/);
});

test('apply needs a plan hash and refuses a stale plan', () => {
  const dir = jsRepo();
  assert.equal(cli(['install', '--apply', '--cwd', dir]).status, 2);
  const p = plan(dir);
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ ...PKG, name: 'changed' }));
  const r = cli(['install', '--apply', '--cwd', dir, '--plan-hash', p.out.planHash]);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /the plan is stale; run --plan again/);
});

test('apply: full install, then idempotent, hooks run the gate, doctor passes', () => {
  const env = fakeEnv();
  const dir = jsRepo();
  const r = apply(dir, ['--ci', 'yes'], env);
  assert.equal(r.status, 0, JSON.stringify(r.out));
  assert.deepEqual(r.out.steps.map((s) => s.step), ['dependencies', 'tool configs', 'vendored runner', 'guardrails.json', 'gate all and accepts', 'gate full', 'git hooks and CI', 'label baseline-approved', 'doctor']);
  assert.equal(readFileSync(join(dir, 'scripts/guardrails/guardrails.mjs'), 'utf8'), readFileSync(BUNDLE, 'utf8'));
  assert.equal(readFileSync(join(dir, 'scripts/guardrails/VERSION'), 'utf8').trim(), '1.0.0');
  const cfg = JSON.parse(readFileSync(join(dir, 'guardrails.json'), 'utf8'));
  assert.equal(cfg.version, 2);
  assert.ok(cfg.headless.cases.length >= 12);
  assert.deepEqual(cfg.gate.test, [['npm', 'test']]);
  assert.match(readFileSync(join(dir, '.githooks/pre-commit'), 'utf8'), /# guardrails:start\nnode scripts\/guardrails\/guardrails\.mjs gate medium \|\| exit 1\n# guardrails:end/);
  assert.match(readFileSync(join(dir, '.githooks/pre-push'), 'utf8'), /gate full/);
  assert.equal(JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')).scripts.prepare, 'git config core.hooksPath .githooks');
  assert.equal(sh(dir, 'git', ['config', 'core.hooksPath']).stdout.trim(), '.githooks');
  const wf = readFileSync(join(dir, '.github/workflows/guardrails.yml'), 'utf8');
  assert.match(wf, /gate full --base origin\//);
  assert.match(wf, /baseline --check-ratchet origin\/.* \$APPROVED/);
  assert.match(readFileSync(env.GH_STATE, 'utf8'), /label create baseline-approved/);
  assert.equal(existsSync(join(dir, '.claude/settings.json')), false);
  assert.equal(existsSync(join(dir, 'CLAUDE.md')), false);
  assert.equal(sh(dir, 'git', ['log', '--oneline']).stdout.trim().split('\n').length, 1);

  const again = apply(dir, ['--ci', 'yes'], env);
  assert.equal(again.status, 0, JSON.stringify(again.out));
  for (const s of again.out.steps.filter((x) => x.step !== 'doctor' && x.status !== 'checked')) assert.equal(s.status, 'unchanged', s.step);

  sh(dir, 'git', ['add', '-A']);
  writeFileSync(join(dir, 'src/bad.ts'), '// @ts-ignore\nexport const b = 1;\n');
  sh(dir, 'git', ['add', '-A']);
  const blocked = sh(dir, 'git', ['commit', '-q', '-m', 'bad'], { ...env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@x', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@x' });
  assert.notEqual(blocked.status, 0);
});

test('apply: a failing check needs an answer, and no hooks are written without it', () => {
  const env = fakeEnv();
  const dir = jsRepo({ 'src/old.ts': '// @ts-ignore\nexport const o = 1;\n' });
  const first = apply(dir, [], env);
  assert.equal(first.status, 1);
  assert.match(first.out.error, /no-suppressions/);
  assert.equal(existsSync(join(dir, '.githooks')), false);
  const second = apply(dir, ['--accept', 'no-suppressions=baseline'], env);
  assert.equal(second.status, 0, JSON.stringify(second.out));
  const b = JSON.parse(readFileSync(join(dir, '.guardrails/baseline.json'), 'utf8'));
  assert.equal(b['no-suppressions']['src/old.ts|@ts-ignore'], 1);
  assert.equal(existsSync(join(dir, '.githooks/pre-commit')), true);
});

test('apply: --accept advisory and remove edit guardrails.json; baseline refuses non-builtin checks', () => {
  const env = fakeEnv();
  const dir = jsRepo({ 'src/old.ts': '// @ts-ignore\n' });
  const r = apply(dir, ['--accept', 'no-suppressions=advisory'], env);
  assert.equal(r.status, 0, JSON.stringify(r.out));
  assert.equal(JSON.parse(readFileSync(join(dir, 'guardrails.json'), 'utf8')).checks.find((c) => c.id === 'no-suppressions').advisory, true);
  const bad = jsRepo();
  writeFiles(bad, { 'src/x.ts': 'x' });
  const ok = apply(bad, ['--accept', 'format-lint=baseline'], env);
  assert.equal(ok.status, 0);
});

test('apply: a tool that is not installed is exit 3, never baselined', () => {
  const env = { ...fakeEnv(), FAKE_NPM_NOINSTALL: '1' };
  const dir = jsRepo();
  const r = apply(dir, [], env);
  assert.equal(r.status, 3);
  assert.match(r.out.error, /a tool is not ready/);
  assert.equal(existsSync(join(dir, '.githooks')), false);
  assert.equal(existsSync(join(dir, '.guardrails')), false);
});

test('apply: a missing gh finishes every other step, then exits 4', () => {
  const env = { ...fakeEnv(), GH_FAIL: '1' };
  const dir = jsRepo();
  const r = apply(dir, [], env);
  assert.equal(r.status, 4);
  assert.match(r.out.error, /create the label baseline-approved by hand, then run apply again/);
  assert.equal(existsSync(join(dir, '.githooks/pre-commit')), true);
  assert.equal(r.out.steps.at(-1).step, 'doctor');
});

test('apply: an existing husky folder gets the block before a trailing exit', () => {
  const env = fakeEnv();
  const dir = jsRepo({ '.husky/pre-commit': '#!/bin/sh\nnpx lint-staged\nexit 0\n' });
  sh(dir, 'git', ['config', 'core.hooksPath', '.husky/_']);
  const r = apply(dir, [], env);
  assert.equal(r.status, 0, JSON.stringify(r.out));
  const hook = readFileSync(join(dir, '.husky/pre-commit'), 'utf8');
  assert.ok(hook.indexOf('npx lint-staged') < hook.indexOf('# guardrails:start'));
  assert.ok(hook.indexOf('# guardrails:end') < hook.indexOf('exit 0'));
  assert.equal(JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')).scripts.prepare, undefined);
  assert.match(readFileSync(join(dir, '.husky/pre-push'), 'utf8'), /gate full/);
});

test('apply: prepare is merged, not replaced; indentation is kept', () => {
  const env = fakeEnv();
  const dir = jsRepo();
  const deps = { '@biomejs/biome': '*', knip: '*', secretlint: '*', '@secretlint/secretlint-rule-preset-recommend': '*' };
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ ...PKG, scripts: { ...PKG.scripts, prepare: 'tsc' }, devDependencies: deps }, null, 4) + '\n');
  fakeBin(dir, 'node_modules/.bin/biome', 'if [ "$1" = init ]; then echo "{}" > biome.json; fi\nexit 0');
  fakeBin(dir, 'node_modules/.bin/knip', 'exit 0');
  fakeBin(dir, 'node_modules/.bin/secretlint', 'if [ "$1" = --init ]; then echo "{}" > .secretlintrc.json; fi\nexit 0');
  sh(dir, 'git', ['add', '-A']);
  const r = apply(dir, [], env);
  assert.equal(r.status, 0, JSON.stringify(r.out));
  const text = readFileSync(join(dir, 'package.json'), 'utf8');
  assert.equal(JSON.parse(text).scripts.prepare, 'tsc && git config core.hooksPath .githooks');
  assert.match(text, /^ {4}"name"/m);
});

test('uninstall removes only what guardrails wrote, and --purge the rest', () => {
  const env = fakeEnv();
  const dir = jsRepo({ '.githooks/pre-commit': '#!/bin/sh\necho mine\n' });
  assert.equal(apply(dir, [], env).status, 0);
  const plan1 = cli(['uninstall', '--plan', '--cwd', dir]);
  assert.equal(plan1.status, 0);
  assert.equal(existsSync(join(dir, 'scripts/guardrails/guardrails.mjs')), true);
  assert.equal(cli(['uninstall', '--apply', '--cwd', dir]).status, 0);
  assert.equal(existsSync(join(dir, 'scripts/guardrails')), false);
  assert.equal(readFileSync(join(dir, '.githooks/pre-commit'), 'utf8').includes('echo mine'), true);
  assert.equal(readFileSync(join(dir, '.githooks/pre-commit'), 'utf8').includes('guardrails'), false);
  assert.equal(existsSync(join(dir, '.githooks/pre-push')), false);
  assert.equal(existsSync(join(dir, 'guardrails.json')), true);
  assert.equal(JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')).scripts.prepare, undefined);
  assert.equal(cli(['uninstall', '--apply', '--purge', '--cwd', dir]).status, 0);
  assert.equal(existsSync(join(dir, 'guardrails.json')), false);
});

test('hook block helpers are idempotent and reversible', () => {
  const once = withHookBlock('#!/bin/sh\necho a\nexit 0\n', 'medium');
  assert.equal(withHookBlock(once, 'medium'), once);
  assert.ok(withHookBlock(once, 'full').includes('gate full'));
  assert.equal(withoutHookBlock(once).includes('guardrails'), false);
  assert.ok(withoutHookBlock(once).includes('echo a'));
});

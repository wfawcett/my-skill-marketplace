import { test } from 'node:test';
import assert from 'node:assert/strict';
import { guardHook } from '../src/hooks.mjs';
import { DEFAULT_HEADLESS } from '../src/config.mjs';
import { makeRepo, baseConfig, writeFiles, cli } from './helpers.mjs';

const CONFIG = baseConfig({
  protected: ['tsconfig*.json', 'tsconfig.json', { file: 'package.json', keys: ['scripts.test', 'eslintConfig'] }],
  headless: DEFAULT_HEADLESS,
});

function setup(config = CONFIG, extra = {}) {
  return makeRepo({ 'guardrails.json': config, 'package.json': { name: 'x', scripts: { test: 'jest' }, dependencies: {} }, 'src/a.ts': 'x', ...extra });
}

function decide(dir, tool, input, env = {}) {
  const out = guardHook(JSON.stringify({ tool_name: tool, tool_input: input, cwd: dir }), { CLAUDE_PROJECT_DIR: dir, ...env });
  if (!out) return null;
  const h = JSON.parse(out).hookSpecificOutput;
  return { decision: h.permissionDecision, reason: h.permissionDecisionReason };
}
const bash = (dir, command, env) => decide(dir, 'Bash', { command }, env);

test('edit tools on protected paths ask', () => {
  const dir = setup();
  for (const [tool, path] of [['Edit', 'tsconfig.json'], ['Write', '.husky/pre-commit'], ['Edit', 'scripts/guardrails/guardrails.mjs'], ['Edit', '.claude/settings.json'], ['Edit', '.claude/settings.local.json'], ['NotebookEdit', '.guardrails/baseline.json'], ['Edit', 'guardrails.json']]) {
    const key = tool === 'NotebookEdit' ? { notebook_path: path } : { file_path: path };
    const d = decide(dir, tool, key);
    assert.equal(d.decision, 'ask', path);
    assert.equal(d.reason, `${path} is a guardrail file. Ask the person before changing it.`);
  }
});

test('absolute paths, symlinks and MultiEdit are judged', () => {
  const dir = setup();
  assert.equal(decide(dir, 'Edit', { file_path: `${dir}/tsconfig.json` }).decision, 'ask');
  assert.equal(decide(dir, 'MultiEdit', { file_path: 'src/a.ts', edits: [{ file_path: 'guardrails.json' }] }).decision, 'ask');
});

test('unprotected and outside paths are silent', () => {
  const dir = setup();
  assert.equal(decide(dir, 'Edit', { file_path: 'src/a.ts' }), null);
  assert.equal(decide(dir, 'Edit', { file_path: '/tmp/elsewhere.json' }), null);
  assert.equal(decide(dir, 'Edit', { file_path: '../sibling/guardrails.json' }), null);
  assert.equal(guardHook(JSON.stringify({ tool_name: 'Read', tool_input: { file_path: 'guardrails.json' } }), { CLAUDE_PROJECT_DIR: dir }), '');
});

test('package.json: a guarded key asks, another key is silent', () => {
  const dir = setup();
  const pkg = JSON.stringify({ name: 'x', scripts: { test: 'jest' }, dependencies: {} }, null, 2) + '\n';
  const guarded = decide(dir, 'Edit', { file_path: 'package.json', old_string: '"test": "jest"', new_string: '"test": "true"' });
  assert.equal(guarded.decision, 'ask');
  assert.match(guarded.reason, /scripts\.test/);
  assert.equal(decide(dir, 'Edit', { file_path: 'package.json', old_string: '"name": "x"', new_string: '"name": "y"' }), null);
  assert.equal(decide(dir, 'Write', { file_path: 'package.json', content: pkg.replace('"dependencies": {}', '"dependencies": {"a":"1"}') }), null);
  assert.equal(decide(dir, 'Write', { file_path: 'package.json', content: pkg.replace('jest', 'x') }).decision, 'ask');
  assert.equal(decide(dir, 'Write', { file_path: 'package.json', content: '{broken' }).decision, 'ask');
});

test('hook bypass attempts are denied', () => {
  const dir = setup();
  const denied = [
    'git commit -m x --no-verify', 'git commit -nm x', 'git commit -n -m x', 'git push --no-verify',
    'git -c core.hooksPath=/dev/null commit -m x', 'git config core.hooksPath /dev/null', 'git config --unset core.hooksPath',
    'HUSKY=0 git commit -m x', 'export HUSKY=0', 'env HUSKY=0 git push', 'GIT_CONFIG_COUNT=1 git commit -m x',
    'git commit --no-gpg-sign --no-verify -m x', 'bash -c "git commit --no-verify -m x"', 'git merge --no-verify x',
  ];
  for (const c of denied) {
    const d = bash(dir, c);
    assert.equal(d?.decision, 'deny', c);
    assert.equal(d.reason, 'Do not bypass the guardrail hooks. Fix the failing check, or ask the person.');
  }
});

test('-n is per subcommand, and words that only mention a bypass are not denied', () => {
  const dir = setup();
  assert.equal(bash(dir, 'git push -n'), null);
  assert.equal(bash(dir, 'git commit -m "n"'), null);
  assert.equal(bash(dir, 'git log; npm publish --no-verify'), null);
  assert.equal(bash(dir, 'echo "use git commit --no-verify"'), null);
  assert.equal(bash(dir, 'grep -r HUSKY=0 docs'), null);
  assert.equal(bash(dir, 'git config core.hooksPath'), null);
});

test('guardrails commands that change the definition ask; gate, show, doctor do not', () => {
  const dir = setup();
  assert.equal(bash(dir, 'node scripts/guardrails/guardrails.mjs baseline').decision, 'ask');
  assert.equal(bash(dir, 'node scripts/guardrails/guardrails.mjs install --apply --plan-hash x').decision, 'ask');
  assert.equal(bash(dir, 'node scripts/guardrails/guardrails.mjs uninstall --apply').decision, 'ask');
  for (const c of ['gate full', 'show --json', 'doctor', 'baseline --check-ratchet origin/main', 'install --plan']) {
    assert.equal(bash(dir, `node scripts/guardrails/guardrails.mjs ${c}`), null, c);
  }
});

test('bash writes to protected paths ask', () => {
  const dir = setup();
  const cases = [
    ['sed -i s/a/b/ tsconfig.json', 'tsconfig.json'], ['sed -E -i s/a/b/ tsconfig.json', 'tsconfig.json'],
    ['echo x > .husky/pre-commit', '.husky/pre-commit'], ['echo x 2> tsconfig.json', 'tsconfig.json'],
    ['rm -rf scripts/guardrails', 'scripts/guardrails'], ['cp x guardrails.json', 'guardrails.json'],
    ['git checkout -- tsconfig.json', 'tsconfig.json'], ['git restore tsconfig.json', 'tsconfig.json'],
    ['truncate -s 0 guardrails.json', 'guardrails.json'], ['tee .claude/settings.local.json', '.claude/settings.local.json'],
    ['echo hi | tee guardrails.json', 'guardrails.json'], ['rm -rf scripts', 'scripts'],
  ];
  for (const [c, hit] of cases) {
    const d = bash(dir, c);
    assert.equal(d?.decision, 'ask', c);
    assert.equal(d.reason, `${hit} is a guardrail file. Ask the person before changing it.`, c);
  }
});

test('writes are judged from the parsed command', () => {
  const dir = setup();
  assert.equal(bash(dir, 'echo "x=>y" tsconfig.json'), null);
  assert.equal(bash(dir, 'ls --rm tsconfig.json'), null);
  assert.equal(bash(dir, 'cat tsconfig.json'), null);
  assert.equal(bash(dir, 'cat tsconfig.json > /tmp/out'), null);
  assert.equal(bash(dir, 'ls src'), null);
});

test('interpreters ask only when they name a protected path', () => {
  const dir = setup();
  assert.equal(bash(dir, `node -e "fs.writeFileSync('guardrails.json','{}')"`).decision, 'ask');
  assert.equal(bash(dir, `python -c "open('tsconfig.json','w').write('')"`).decision, 'ask');
  assert.equal(bash(dir, `node -e "console.log(1)"`), null);
});

test('deny wins over ask; an unparsable command asks', () => {
  const dir = setup();
  assert.equal(bash(dir, 'git commit --no-verify -m x && echo x > guardrails.json').decision, 'deny');
  assert.equal(bash(dir, 'echo "unterminated').decision, 'ask');
});

test('fails closed: no config, bad JSON, schema error still apply built-ins with a notice', () => {
  const missing = makeRepo({});
  let d = bash(missing, 'git commit --no-verify');
  assert.equal(d.decision, 'deny');
  assert.match(d.reason, /guardrails\.json is missing/);
  d = decide(missing, 'Edit', { file_path: 'guardrails.json' });
  assert.equal(d.decision, 'ask');
  assert.equal(decide(missing, 'Edit', { file_path: 'src/a.ts' }), null);
  writeFiles(missing, { 'guardrails.json': '{nope' });
  assert.match(bash(missing, 'git push --no-verify').reason, /not valid JSON/);
  writeFiles(missing, { 'guardrails.json': { version: 2, checks: 'x' } });
  assert.match(bash(missing, 'git push --no-verify').reason, /fails the schema/);
});

test('an internal error asks and the hook exits 0', () => {
  const out = JSON.parse(guardHook('not json', {}));
  assert.equal(out.hookSpecificOutput.permissionDecision, 'ask');
  assert.match(out.hookSpecificOutput.permissionDecisionReason, /^guardrails guard failed:/);
  const r = cli(['hook', 'guard'], { input: 'not json' });
  assert.equal(r.status, 0);
});

test('headless profile applies only with GUARDRAILS_PROFILE=headless', () => {
  const dir = setup();
  assert.equal(bash(dir, 'git push origin main'), null);
  const env = { GUARDRAILS_PROFILE: 'headless' };
  assert.equal(bash(dir, 'git push origin main', env).decision, 'deny');
  assert.equal(bash(dir, 'git status', { GUARDRAILS_PROFILE: 'other' }), null);
});

test('every default headless case yields its result in headless mode', () => {
  const dir = setup();
  const env = { GUARDRAILS_PROFILE: 'headless' };
  for (const row of DEFAULT_HEADLESS.cases) {
    const d = bash(dir, row.command, env);
    assert.equal(d ? d.decision : 'allow', row.expect, row.command);
  }
  assert.equal(bash(dir, 'curl http://x', env).decision, 'deny');
  assert.equal(bash(dir, 'git add a && git push', env).decision, 'deny');
});

test('a bad headless section fails closed in headless mode', () => {
  const env = { GUARDRAILS_PROFILE: 'headless' };
  const noHeadless = setup(baseConfig());
  assert.match(bash(noHeadless, 'git status', env).reason, /^guardrails headless profile is missing/);
  const invalid = setup(baseConfig({ headless: { allow: 'x', deny: [], cases: [] } }));
  assert.match(bash(invalid, 'git status', env).reason, /^guardrails headless profile is invalid/);
  const badJson = setup('{nope');
  assert.match(bash(badJson, 'git status', env).reason, /not valid JSON/);
  assert.equal(bash(badJson, 'git commit --no-verify', env).decision, 'deny');
});

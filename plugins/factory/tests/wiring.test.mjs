import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), 'utf8');
const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) => (d.isDirectory() ? (d.name === 'node_modules' ? [] : walk(path.join(dir, d.name))) : [path.join(dir, d.name)]));
const frontmatter = (text) => Object.fromEntries(/^---\n([\s\S]*?)\n---/.exec(text)[1].split('\n').map((l) => { const i = l.indexOf(':'); return [l.slice(0, i), l.slice(i + 1).trim().replace(/^"(.*)"$/, '$1')]; }));

const SKILLS = ['import', 'refine', 'approve', 'implement', 'review', 'merge', 'validate', 'audit', 'install'];
const plugin = JSON.parse(read('.claude-plugin/plugin.json'));
const sourceFiles = () => walk(ROOT).filter((f) => !f.includes(`${path.sep}tests${path.sep}`) && !f.endsWith('README.md') && !f.includes('plugin.json'));

test('plugin.json: version 1.0.0, author, four dependencies', () => {
  assert.equal(plugin.name, 'factory');
  assert.equal(plugin.version, '1.0.0');
  assert.equal(plugin.author.name, 'William Fawcett');
  assert.deepEqual([...plugin.dependencies].sort(), ['atlassian-worker', 'engineering-build', 'engineering-design', 'guardrails']);
});

test('one skill per command, nine in all', () => {
  assert.deepEqual(fs.readdirSync(path.join(ROOT, 'skills')).sort(), [...SKILLS].sort());
});

test('frontmatter: model invocation, argument hint, tool fence', () => {
  for (const s of SKILLS) {
    const fm = frontmatter(read('skills', s, 'SKILL.md'));
    assert.equal(fm.name, s);
    assert.equal(fm['disable-model-invocation'], s === 'audit' ? 'false' : 'true', s);
    assert.ok(fm['argument-hint'], s);
    const expectedHint = { import: '<jira-key>', install: '[owner/repo]' }[s];
    if (expectedHint) assert.equal(fm['argument-hint'], expectedHint);
    assert.ok(!/gh project|gh issue edit/.test(fm['allowed-tools']));
    if (['approve', 'refine', 'implement', 'merge', 'validate'].includes(s)) assert.equal(fm['allowed-tools'], 'Bash(node *factory.mjs*)', s);
  }
  assert.match(frontmatter(read('skills/import/SKILL.md'))['allowed-tools'], /Agent\(atlassian-worker:jira-reader\)/);
});

test('skills reach the script through CLAUDE_PLUGIN_ROOT', () => {
  for (const s of SKILLS) {
    const calls = read('skills', s, 'SKILL.md').match(/node "[^"]*factory\.mjs"/g) || [];
    assert.ok(calls.length >= 1, s);
    for (const c of calls) assert.equal(c, 'node "${CLAUDE_PLUGIN_ROOT}/scripts/factory.mjs"');
  }
});

test('headless prompts name the full skills and end by writing run-result.json last', () => {
  const refine = read('prompts/refine.md');
  for (const n of ['engineering-design:retrofit-spec', 'engineering-design:draft-clarification-questions', 'engineering-design:verify-spec-against-code']) assert.ok(refine.includes(n), n);
  assert.match(read('prompts/implement.md'), /engineering-build:build with the --headless flag/);
  for (const c of ['refine', 'implement', 'validate']) {
    const t = read('prompts', `${c}.md`);
    assert.match(t, /Ask no question/);
    assert.match(t, /Write run-result\.json last/);
    assert.match(t.trim().split('\n').pop(), /run-result\.json last/);
    assert.ok(!/git push|gh pr merge|gh pr create/.test(t), `${c} names no push or merge command`);
  }
  assert.match(read('prompts/refine.md'), /minimal default/);
  assert.match(read('prompts/refine.md'), /inferred-from-code/);
  assert.match(read('prompts/refine.md'), /needs-input/);
});

test('every plugin name a file uses is declared and every declared plugin is used', () => {
  const text = sourceFiles().map((f) => fs.readFileSync(f, 'utf8')).join('\n');
  for (const dep of plugin.dependencies) assert.ok(text.includes(dep), `${dep} is declared but no file uses it`);
  const named = new Set([...text.matchAll(/\b(engineering-design|engineering-build|guardrails|atlassian-worker)\b/g)].map((m) => m[1]));
  for (const n of named) assert.ok(plugin.dependencies.includes(n), `${n} is used but not declared`);
});

test('only the import skill and script name atlassian-worker; the library has no Jira client', () => {
  for (const f of sourceFiles()) {
    const rel = path.relative(ROOT, f);
    if (/atlassian-worker/.test(fs.readFileSync(f, 'utf8'))) assert.ok(rel === path.join('skills', 'import', 'SKILL.md') || rel === path.join('scripts', 'commands', 'import.mjs'), `${rel} names atlassian-worker`);
  }
  const lib = walk(path.join(ROOT, 'scripts', 'lib')).map((f) => fs.readFileSync(f, 'utf8')).join('\n');
  assert.ok(!/atlassian\.net|JIRA_|Authorization/i.test(lib), 'no Jira client or credential in the library');
});

test('no hooks, no allow or deny list, no direct edit of settings', () => {
  assert.ok(!fs.existsSync(path.join(ROOT, 'hooks')));
  for (const f of sourceFiles()) {
    const t = fs.readFileSync(f, 'utf8');
    assert.ok(!/--allowedTools|--disallowedTools|--allowed-tools|\bhooks\.json\b/.test(t), `${path.relative(ROOT, f)} keeps an allow or deny list or a hook`);
  }
  const install = read('scripts/commands/install.mjs');
  assert.ok(!/writeFileSync\([^)]*settings\.json/.test(install));
});

test('no factory/<n> branch name and no old labels or stages anywhere', () => {
  for (const f of sourceFiles()) {
    const t = fs.readFileSync(f, 'utf8');
    assert.ok(!/(?<!\.tmp\/)factory\/<n>/.test(t), f);
    if (f.includes(path.join('skills', 'install'))) continue; // the --map example names the old seven stages on purpose
    assert.ok(!/BLOCKED|PLEASE REVIEW|In progress|In review|Specify/.test(t), `${path.relative(ROOT, f)} uses an old label or stage`);
  }
});

test('scripts use zero dependencies: only node: and relative imports', () => {
  for (const f of walk(path.join(ROOT, 'scripts')).filter((x) => x.endsWith('.mjs'))) {
    for (const m of fs.readFileSync(f, 'utf8').matchAll(/from '([^']+)'|import\('([^']+)'\)/g)) {
      const spec = m[1] || m[2];
      assert.ok(spec.startsWith('node:') || spec.startsWith('.') || spec.startsWith('`'), `${path.relative(ROOT, f)} imports ${spec}`);
    }
  }
  assert.ok(!fs.existsSync(path.join(ROOT, 'package.json')) || !JSON.parse(read('package.json')).dependencies);
});

test('gh and git run without a shell', () => {
  const gh = read('scripts/lib/gh.mjs');
  assert.match(gh, /execFileSync\(cmd, args/);
  assert.ok(!/\bexecSync\(|shell: true/.test(gh));
});

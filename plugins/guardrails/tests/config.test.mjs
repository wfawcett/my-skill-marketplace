import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateConfig, applyDefaults, DEFAULT_HEADLESS, formatErrors } from '../src/config.mjs';
import { evalHeadlessCase } from '../src/guardcore.mjs';
import { loadConfig, loadBaseline, baselineGrowth } from '../src/load.mjs';
import { makeRepo, baseConfig, writeFiles, cli } from './helpers.mjs';

const check = (c = {}) => ({ id: 'a', tier: 'quick', scope: 'files', run: [['x', '{files}']], ...c });
const msgs = (raw) => validateConfig(raw, { evalCase: evalHeadlessCase }).errors.map((e) => e.message);

test('a minimal config is valid and gets defaults', () => {
  const raw = baseConfig();
  assert.deepEqual(validateConfig(raw).errors, []);
  const c = applyDefaults(raw);
  assert.equal(c.ladder.length, 6);
  assert.equal(c.gate.beforeDraftPr, 'full');
  assert.equal(c.gate.afterEdit, 'quick');
  assert.equal(c.checks[0].timeoutSec, 120);
  assert.ok(c.suppressions.markers.includes('v8 ignore'));
  assert.ok(c.protected.globs.includes('.claude/settings.local.json'));
});

test('unknown top-level key, wrong version, missing checks', () => {
  assert.ok(msgs({ version: 2, checks: [], nope: 1 }).some((m) => m.includes('unknown top-level key: nope')));
  assert.ok(msgs({ version: 1, checks: [] }).some((m) => m.includes('version must be 2')));
  assert.ok(msgs({ version: 2 }).some((m) => m.includes('checks must be an array')));
});

test('check rules: shell strings, {files}, quick scope, builtin, network', () => {
  assert.ok(msgs({ version: 2, checks: [check({ run: ['npx biome check {files}'] })] }).includes('run must be an array of argv arrays'));
  assert.ok(msgs({ version: 2, checks: [check({ run: [['biome', 'check']] })] }).includes('check a: scope files needs {files}'));
  assert.ok(msgs({ version: 2, checks: [check({ scope: 'project', run: [['tsc']] })] }).includes('check a: quick tier needs scope files'));
  assert.ok(msgs({ version: 2, checks: [{ id: 'z', tier: 'quick', scope: 'files', builtin: 'nope' }] }).includes('unknown builtin: nope'));
  assert.ok(msgs({ version: 2, checks: [check({ network: true })] }).some((m) => m.includes('network is only allowed on tier full')));
  assert.ok(msgs({ version: 2, checks: [check(), check()] }).some((m) => m.includes('duplicate check id')));
  assert.ok(msgs({ version: 2, checks: [check({ id: 'Bad_Id' })] }).some((m) => m.includes('lower-case')));
});

test('gate-test needs gate.test, structure builtin needs a structure key', () => {
  const t = { id: 'tests', tier: 'medium', scope: 'project', builtin: 'gate-test' };
  assert.ok(msgs({ version: 2, checks: [t] }).includes('gate.test is missing'));
  assert.deepEqual(msgs({ version: 2, checks: [t], gate: { test: [['npm', 'test']] } }), []);
  const s = { id: 'structure', tier: 'quick', scope: 'files', builtin: 'structure' };
  assert.ok(msgs({ version: 2, checks: [s] }).includes('check structure needs a structure key'));
  assert.ok(msgs({ version: 2, checks: [s, { ...s, id: 'structure2' }], structure: { allowedTopLevel: ['src'] } }).some((m) => m.includes('one check per builtin')));
  const w = validateConfig({ version: 2, checks: [], structure: { allowedTopLevel: ['src'] } });
  assert.deepEqual(w.errors, []);
  assert.ok(w.warnings[0].includes('structure rules are not enforced'));
});

test('standards must name a real check or advice', () => {
  const ok = { version: 2, checks: [check()], standards: [{ id: 's', text: 't', enforcedBy: 'a' }, { id: 'u', text: 't', enforcedBy: 'advice' }] };
  assert.deepEqual(msgs(ok), []);
  assert.ok(msgs({ ...ok, standards: [{ id: 's', text: 't', enforcedBy: 'zzz' }] })[0].includes('names no check'));
});

test('protected entries: globs and keyed files', () => {
  const raw = baseConfig({ protected: ['tsconfig.json', { file: 'package.json', keys: ['scripts.test'] }] });
  assert.deepEqual(msgs(raw), []);
  const c = applyDefaults(raw);
  assert.ok(c.protected.globs.includes('tsconfig.json'));
  assert.deepEqual(c.protected.keyed, [{ file: 'package.json', keys: ['scripts.test'] }]);
  assert.ok(msgs(baseConfig({ protected: [{ file: 'package.json' }] })).length > 0);
});

test('gate keys', () => {
  assert.ok(msgs(baseConfig({ gate: { afterEdit: 'full' } })).some((m) => m.includes('afterEdit')));
  assert.ok(msgs(baseConfig({ gate: { testTier: 'quick' } })).some((m) => m.includes('testTier')));
  assert.ok(msgs(baseConfig({ gate: { beforeDraftPr: 'weekly' } })).some((m) => m.includes('beforeDraftPr')));
});

test('the default headless section is valid and every case matches', () => {
  assert.deepEqual(msgs(baseConfig({ headless: DEFAULT_HEADLESS })), []);
  assert.ok(DEFAULT_HEADLESS.cases.length >= 12);
});

test('invalid headless sections', () => {
  const h = (x) => msgs(baseConfig({ headless: { ...DEFAULT_HEADLESS, ...x } }));
  assert.ok(h({ extra: 1 }).some((m) => m.includes('unknown key in headless')));
  assert.ok(h({ allow: 'git status' }).some((m) => m.includes('headless.allow')));
  assert.ok(h({ cases: [{ command: 'git status', expect: 'maybe' }] }).length > 0);
  assert.ok(h({ cases: [{ command: 'git push', expect: 'allow' }] }).some((m) => m.includes('expects allow')));
});

test('loader: missing, invalid JSON, schema error, ok', () => {
  const dir = makeRepo({});
  assert.equal(loadConfig(dir).status, 'missing');
  writeFiles(dir, { 'guardrails.json': '{nope' });
  assert.equal(loadConfig(dir).problem, 'is not valid JSON');
  writeFiles(dir, { 'guardrails.json': { version: 2, checks: 'x' } });
  assert.equal(loadConfig(dir).problem, 'fails the schema');
  writeFiles(dir, { 'guardrails.json': baseConfig() });
  const ok = loadConfig(dir);
  assert.equal(ok.status, 'ok');
  assert.equal(ok.hash.length, 64);
  assert.ok(formatErrors([{ path: '/a', message: 'm' }])[0].includes('/a'));
});

test('baseline is read strictly', () => {
  const dir = makeRepo({});
  assert.deepEqual(loadBaseline(dir).baseline, { version: 1 });
  writeFiles(dir, { '.guardrails/baseline.json': 'not json' });
  assert.equal(loadBaseline(dir).error, 'baseline is corrupt');
  writeFiles(dir, { '.guardrails/baseline.json': { version: 9 } });
  assert.equal(loadBaseline(dir).error, 'baseline is corrupt');
  writeFiles(dir, { '.guardrails/baseline.json': { version: 1, 'no-suppressions': { 'a.ts|@ts-ignore': 1 } } });
  assert.equal(loadBaseline(dir).baseline['no-suppressions']['a.ts|@ts-ignore'], 1);
});

test('baselineGrowth counts new or larger allowances', () => {
  const a = { version: 1, 'no-suppressions': { 'a|x': 1 }, structure: ['p'] };
  assert.equal(baselineGrowth(a, a), 0);
  assert.equal(baselineGrowth(a, { ...a, 'no-suppressions': { 'a|x': 2, 'b|x': 1 } }), 2);
  assert.equal(baselineGrowth(a, { version: 1, structure: ['p', 'q'] }), 1);
  assert.equal(baselineGrowth(a, { version: 1 }), 0);
});

test('show: exit 3 without config, exit 2 for an invalid file, JSON with defaults otherwise', () => {
  const dir = makeRepo({});
  const missing = cli(['show', '--json'], { cwd: dir });
  assert.equal(missing.status, 3);
  assert.match(missing.stdout, /run \/guardrails:install/);
  writeFiles(dir, { 'guardrails.json': baseConfig({ gate: { test: [['npm', 'test']] }, headless: DEFAULT_HEADLESS }) });
  const ok = cli(['show', '--json'], { cwd: dir });
  assert.equal(ok.status, 0);
  const j = JSON.parse(ok.stdout);
  assert.equal(j.ladder.length, 6);
  assert.deepEqual(j.gate.test, [['npm', 'test']]);
  assert.ok(j.headless.allow.length > 0);
  assert.ok(j.protectedPaths.includes('guardrails.json'));
  writeFiles(dir, { 'guardrails.json': '{bad' });
  assert.equal(cli(['show'], { cwd: dir }).status, 2);
});

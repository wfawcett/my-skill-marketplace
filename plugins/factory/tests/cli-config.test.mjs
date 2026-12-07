import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { main } from '../scripts/factory.mjs';
import { parseArgs, parseCardArg, COMMANDS } from '../scripts/lib/args.mjs';
import { loadConfig, validateConfig, resolveConfigPath, STAGES } from '../scripts/lib/config.mjs';
import { formatComment, splitComments, parseComment, joinParts, oneLine } from '../scripts/lib/comments.mjs';
import { exitCodeOf, FactoryError, EXIT } from '../scripts/lib/errors.mjs';
import { World, rawConfig, tmpRepo, NOW } from './helpers.mjs';

const run = async (argv, deps = {}) => {
  const err = [];
  const out = [];
  const w = new World();
  w.repoRoot = tmpRepo();
  const code = await main(argv, { exec: w.exec, stderr: (s) => err.push(s), stdout: (s) => out.push(s), env: {}, ...deps });
  return { code, err: err.join('\n'), out: out.join('\n'), w };
};

test('card argument: number, Jira key and bad forms', () => {
  assert.deepEqual(parseCardArg('12'), { number: 12 });
  assert.deepEqual(parseCardArg('AIP-68'), { key: 'AIP-68' });
  for (const bad of ['012', 'abc', 'aip-68', '0']) assert.throws(() => parseCardArg(bad), /must be a number or a Jira key/);
});

test('argument errors exit 2 with "factory: <message>"', async () => {
  const cases = [
    [['approve', '12', 'extra'], 'unknown argument extra'],
    [['approve', '12', '--bogus', '1'], 'unknown argument --bogus'],
    [['approve', '12', '--reason=x'], 'unknown argument --reason=x'],
    [['approve', '12', '--config'], '--config needs a value'],
    [['approve'], 'missing <key|n>'],
  ];
  for (const [argv, msg] of cases) {
    const r = await run(argv);
    assert.equal(r.code, 2, argv.join(' '));
    assert.equal(r.err, `factory: ${msg}`);
    assert.equal(r.w.calls.length, 0, 'gh is not called');
  }
});

test('an unknown command lists the commands', async () => {
  const r = await run(['frobnicate', '12']);
  assert.equal(r.code, 2);
  assert.equal(r.err, 'factory: unknown command frobnicate (import, refine, approve, implement, review, merge, validate, audit, install)');
  assert.deepEqual(COMMANDS.length, 9);
});

test('card key lookup: not found and two matches exit 2', async () => {
  const dir = tmpRepo();
  const cfgFile = path.join(dir, 'factory.json');
  fs.writeFileSync(cfgFile, JSON.stringify(rawConfig()));
  const w = new World();
  w.addIssue({ number: 12, body: 'Jira: AIP-68\n\nx' });
  w.addIssue({ number: 40, body: 'Jira: AIP-68\n\ny' });
  w.repoRoot = dir;
  const err = [];
  const code = await main(['approve', 'AIP-68'], { exec: w.exec, stderr: (s) => err.push(s), env: { FACTORY_CONFIG: cfgFile } });
  assert.equal(code, 2);
  assert.equal(err[0], 'factory: AIP-68 matches issues 12, 40');
  const err2 = [];
  const code2 = await main(['approve', 'AIP-99'], { exec: w.exec, stderr: (s) => err2.push(s), env: { FACTORY_CONFIG: cfgFile } });
  assert.equal(code2, 2);
  assert.equal(err2[0], 'factory: no issue is linked to AIP-99');
});

test('error mapping to exit codes', () => {
  assert.equal(exitCodeOf(new FactoryError('x', 3)), 3);
  assert.equal(exitCodeOf(new Error('boom')), 1);
  assert.equal(exitCodeOf(Object.assign(new Error('x'), { code: 'ENOENT' })), 4);
  assert.deepEqual(EXIT, { OK: 0, FAILED: 1, USAGE: 2, PERSON: 3, ENV: 4 });
});

test('parseArgs: value flags and positionals first', () => {
  const r = parseArgs(['12', '--rebuild'], { positional: ['key|n'], flags: { rebuild: 'bool' } });
  assert.deepEqual(r, { positional: ['12'], flags: { rebuild: true } });
  assert.throws(() => parseArgs(['--rebuild', '12'], { positional: ['key|n'], flags: { rebuild: 'bool' } }), /unknown argument 12/);
});

// ---- config ----

test('config path: flag beats env beats repo root, and is absolute', () => {
  assert.equal(resolveConfigPath({ flag: '/a/f.json', env: { FACTORY_CONFIG: '/b/f.json' }, repoRoot: '/r' }), '/a/f.json');
  assert.equal(resolveConfigPath({ env: { FACTORY_CONFIG: '/b/f.json' }, repoRoot: '/r' }), '/b/f.json');
  assert.equal(resolveConfigPath({ env: {}, repoRoot: '/r' }), '/r/factory.json');
  assert.ok(path.isAbsolute(resolveConfigPath({ flag: 'rel/f.json', env: {}, repoRoot: '/r' })));
});

test('config: missing file and bad JSON exit 2 with the message', () => {
  const dir = tmpRepo();
  assert.throws(() => loadConfig({ repoRoot: dir, env: {} }), (e) => e.code === 2 && /no factory\.json at .* \(set FACTORY_CONFIG or run factory:install\)/.test(e.message));
  fs.writeFileSync(path.join(dir, 'factory.json'), '{oops');
  assert.throws(() => loadConfig({ repoRoot: dir, env: {} }), (e) => e.code === 2 && /^factory\.json is not valid JSON: /.test(e.message));
});

test('config: all errors reported together', () => {
  const raw = rawConfig();
  raw.board.repo = 'OWNER/REPO';
  raw.board.project_id = 'PROJECT_ID';
  const { errors } = validateConfig(raw);
  assert.equal(errors.length, 2);
});

test('config: placeholder option ids fail, stages are fixed', () => {
  const raw = rawConfig();
  raw.board.options.Review = 'OPTION_ID';
  assert.deepEqual(validateConfig(raw).errors, ['board.options.Review is not set']);
  const raw2 = rawConfig();
  raw2.stages = ['A'];
  assert.deepEqual(validateConfig(raw2).errors, ['unknown key stages']);
  assert.deepEqual([...STAGES], ['Backlog', 'Ready', 'Implement', 'Review', 'Validate', 'Done']);
});

test('config: defaults and checked optional keys', () => {
  const { config } = validateConfig(rawConfig());
  assert.deepEqual(config.headless, {
    model: 'sonnet', implement_timeout_minutes: 150, refine_timeout_minutes: 60, validate_timeout_minutes: 60,
    refine_max_turns: 60, implement_max_turns: 150, validate_max_turns: 60,
  });
  assert.deepEqual(config.audit, { rate_limit_percent: 10, needs_days: 3, implement_idle_hours: 2, validate_days: 3, backlog_days: 7, ready_days: 7 });
  for (const [k, section] of [['implement_timeout_minutes', 'headless'], ['validate_timeout_minutes', 'headless'], ['needs_days', 'audit']]) {
    const raw = rawConfig();
    raw[section] = { [k]: 0 };
    assert.deepEqual(validateConfig(raw).errors, [`${section}.${k} must be a positive whole number`]);
  }
  const raw = rawConfig();
  raw.headless = { timeout_minutes: 60 };
  assert.deepEqual(validateConfig(raw).errors, ['unknown key headless.timeout_minutes']);
  for (const k of ['labels', 'merge', 'poll_seconds']) {
    const r = rawConfig();
    r[k] = {};
    assert.deepEqual(validateConfig(r).errors, [`unknown key ${k}`]);
  }
});

test('config: jira.base_url must be https', () => {
  const raw = rawConfig();
  raw.jira.base_url = 'http://x';
  assert.deepEqual(validateConfig(raw).errors, ['jira.base_url must be an https URL']);
});

// ---- comments ----

test('comment: first line marker, key lines, time always present', () => {
  const c = formatComment('moved', { from: 'Implement', to: 'Review', reason: 'ok' }, null, { now: NOW });
  assert.equal(c, 'factory: moved\nfrom: Implement\nto: Review\nreason: ok\ntime: 2026-12-06T10:00:00.000Z');
  assert.throws(() => formatComment('nope', {}));
});

test('comment: key lines collapse whitespace and cut at 500 characters', () => {
  assert.equal(oneLine('a\n  b\t c'), 'a b c');
  assert.equal(oneLine('x'.repeat(900)).length, 500);
  const c = formatComment('needs-input', { reason: 'line1\nline2' }, 'long\nblock', { now: NOW });
  assert.match(c, /^reason: line1 line2$/m);
  assert.match(c, /\n\nlong\nblock$/);
});

test('comment: split at 60,000 characters and rejoin byte for byte', () => {
  for (const [size, parts] of [[59000, 1], [61000, 2], [130000, 3]]) {
    const text = Array.from({ length: size }, (_, i) => String.fromCharCode(97 + (i % 26))).join('') + '\n tail  ';
    const cs = splitComments('engineering-design', text, {}, { now: NOW });
    assert.equal(cs.length, parts, `size ${size}`);
    for (const [i, c] of cs.entries()) {
      assert.ok(c.length <= 60000);
      assert.match(c, new RegExp(`^factory: engineering-design\\npart: ${i + 1}/${parts}\\n`));
    }
    const comments = cs.map((body) => ({ body }));
    assert.equal(joinParts(comments, 'engineering-design'), text);
  }
});

test('comment: newest complete set wins and a missing part is reported', () => {
  const old = splitComments('decision-log', 'old', {}, { now: NOW }).map((body) => ({ body }));
  const fresh = splitComments('decision-log', 'x'.repeat(130000), {}, { now: NOW }).map((body) => ({ body }));
  assert.equal(joinParts([...old, ...fresh], 'decision-log').length, 130000);
  assert.throws(() => joinParts([...old, fresh[0], fresh[2]], 'decision-log'), /decision-log part 2\/3 is missing/);
  assert.equal(joinParts([], 'decision-log'), null);
});

test('comment: parse reads fields, part and block', () => {
  const p = parseComment('factory: branch\nbranch: feature/AIP-68-x\ntime: t');
  assert.equal(p.event, 'branch');
  assert.equal(p.fields.branch, 'feature/AIP-68-x');
  assert.equal(parseComment('hello'), null);
});

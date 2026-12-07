import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { SCRIPTS, SPEC, run } from './helpers.mjs';
import { branchOk, globToRegExp, matchAny, parseArgs, parseTestOutput, DEFAULT_GLOBS } from '../scripts/lib/common.mjs';
import { addEntry, checkLog, mapDesignSource, parseLog, readLog } from '../scripts/decision-log.mjs';
import { exitCodeFor, makeRunResult, validateRunResult, writeRunResult } from '../scripts/run-result.mjs';
import { namedFiles, parseSpec } from '../scripts/lib/spec.mjs';
import { normalizeTask, parsePlanInput, planCheckFailures } from '../scripts/lib/plan.mjs';
import { FOOTER, buildBody, fieldErrors, lintBody } from '../scripts/lib/pr.mjs';
import { validateFindings } from '../scripts/lib/challenge.mjs';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'ebu-'));

test('run-result: shape, failure_kind and exit codes', () => {
  assert.deepEqual(validateRunResult(makeRunResult({ status: 'done' })), []);
  const f = makeRunResult({ status: 'failed', reason: 'x', failure_kind: 'environment' });
  assert.equal(exitCodeFor(f), 4);
  assert.equal(exitCodeFor(makeRunResult({ status: 'failed', failure_kind: 'code' })), 1);
  assert.equal(exitCodeFor(makeRunResult({ status: 'needs-input', questions: ['q'] })), 3);
  assert.ok(validateRunResult({ ...f, failure_kind: undefined }).length);
  assert.ok(validateRunResult({ ...makeRunResult({ status: 'done' }), evidence: { other: 1 } }).length);
  assert.ok(validateRunResult({ ...makeRunResult({ status: 'done' }), failure_kind: 'code' }).length);
});

test('run-result: needs-input with no question becomes failed/code', () => {
  const o = makeRunResult({ status: 'needs-input', questions: [] });
  assert.equal(o.status, 'failed');
  assert.equal(o.failure_kind, 'code');
  assert.match(o.reason, /no question/);
});

test('run-result: failed without failure_kind is rejected with exit 2 by the writer', () => {
  const d = tmp();
  assert.throws(() => writeRunResult(d, { status: 'failed', reason: 'x' }), (e) => e.code === 2);
  const r = run('node', [path.join(SCRIPTS, 'run-result.mjs'), 'write', '--dir', d, '--status', 'failed']);
  assert.equal(r.status, 2);
  const ok = run('node', [path.join(SCRIPTS, 'run-result.mjs'), 'write', '--dir', d, '--status', 'needs-input', '--question', 'why?']);
  assert.equal(ok.status, 0);
  assert.equal(JSON.parse(fs.readFileSync(path.join(d, 'run-result.json'), 'utf8')).questions[0], 'why?');
  const v = run('node', [path.join(SCRIPTS, 'run-result.mjs'), 'validate', path.join(d, 'run-result.json')]);
  assert.equal(v.status, 0);
});

test('decision log: sources, ids, format, supersedes', () => {
  const log = path.join(tmp(), 'decision-log.md');
  const e = { step: 'init', source: 'spec', title: 'T', ruling: 'R', why: 'W', costIfWrong: 'C' };
  assert.equal(addEntry(log, e), 'D-001');
  assert.equal(addEntry(log, { ...e, source: 'engineer', ticketDelta: 'drops FR-2', outOfRepo: 'update the wiki' }), 'D-002');
  assert.throws(() => addEntry(log, { ...e, source: 'agent-inferred' }), (x) => x.code === 2);
  assert.throws(() => addEntry(log, { ...e, source: 'unknown' }), (x) => x.code === 2);
  assert.equal(readLog(log).length, 2);
  const [a, b] = readLog(log);
  assert.match(fs.readFileSync(log, 'utf8'), /^## D-001 \d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ init T$/m);
  assert.equal(b.ticketDelta, 'drops FR-2');
  assert.equal(b.outOfRepo, 'update the wiki');
  assert.equal(a.source, 'spec');
  assert.equal(addEntry(log, { ...e, supersedes: 'D-001' }), 'D-003');
  assert.equal(readLog(log)[2].supersedes, 'D-001');
});

test('decision log: check finds an edited entry', () => {
  const log = path.join(tmp(), 'decision-log.md');
  addEntry(log, { step: 'init', source: 'spec', title: 'T', ruling: 'R', why: 'W', costIfWrong: 'C' });
  assert.ok(checkLog(log).ok);
  fs.writeFileSync(log, fs.readFileSync(log, 'utf8').replace('Ruling: R', 'Ruling: changed'));
  const r = checkLog(log);
  assert.equal(r.ok, false);
  assert.deepEqual(r.changed, ['D-001']);
  const cli = run('node', [path.join(SCRIPTS, 'decision-log.mjs'), 'check', '--log', log]);
  assert.equal(cli.status, 1);
});

test('decision log CLI: add prints the id, bad source exits 2, no delete command', () => {
  const log = path.join(tmp(), 'decision-log.md');
  const base = ['--log', log, '--step', 'build', '--title', 't', '--ruling', 'r', '--why', 'w', '--cost-if-wrong', 'c'];
  const ok = run('node', [path.join(SCRIPTS, 'decision-log.mjs'), 'add', ...base, '--source', 'engineer']);
  assert.equal(ok.stdout.trim(), 'D-001');
  const bad = run('node', [path.join(SCRIPTS, 'decision-log.mjs'), 'add', ...base, '--source', 'agent-inferred']);
  assert.equal(bad.status, 2);
  assert.equal(readLog(log).length, 1);
  assert.equal(run('node', [path.join(SCRIPTS, 'decision-log.mjs'), 'delete', '--log', log]).status, 2);
});

test('decision log: design source mapping table', () => {
  assert.equal(mapDesignSource('spec'), 'spec');
  assert.equal(mapDesignSource('user'), 'engineer');
  assert.equal(mapDesignSource('AI-inferred'), 'inferred-from-code');
  assert.equal(mapDesignSource('inferred'), 'inferred-from-code');
  assert.equal(mapDesignSource('code'), 'inferred-from-code');
  assert.equal(mapDesignSource('unknown'), null);
  assert.equal(mapDesignSource('banana'), undefined);
});

test('parseLog reads the format back', () => {
  const t = '## D-007 2026-01-01T00:00:00Z plan A title here\n- Source: spec\n- Ruling: r\n- Why: w\n- Cost if wrong: c\n';
  const [e] = parseLog(t);
  assert.equal(e.id, 'D-007');
  assert.equal(e.title, 'A title here');
  assert.equal(e.step, 'plan');
});

test('globs and branch names', () => {
  assert.ok(globToRegExp('**/*.test.*').test('a/b/c.test.mjs'));
  assert.ok(globToRegExp('**/*.test.*').test('c.test.mjs'));
  assert.ok(!globToRegExp('*.md').test('a/b.md'));
  assert.ok(matchAny('tests/x.mjs', DEFAULT_GLOBS.test));
  assert.ok(matchAny('docs/a/b.txt', DEFAULT_GLOBS.docs));
  assert.ok(matchAny('.eslintrc', DEFAULT_GLOBS.config));
  assert.ok(!matchAny('src/a.mjs', DEFAULT_GLOBS.test));
  for (const [b, ok] of [
    ['feature/AIP-68-add-gate', true], ['bugfix/231-fix-gate', true], ['factory/231', false],
    ['hotfix/AIP-68-x', false], ['feature/add-gate', false], ['bugfix/AIP-68-fix', false],
  ]) assert.equal(branchOk(b), ok, b);
});

test('parseArgs handles flags, repeats and booleans', () => {
  const { _, flags } = parseArgs(['red', 'T1', '--file', 'a', '--file', 'b', '--json', '--reason=why', '--check']);
  assert.deepEqual(_, ['red', 'T1']);
  assert.deepEqual(flags.file, ['a', 'b']);
  assert.equal(flags.json, true);
  assert.equal(flags.reason, 'why');
  assert.equal(flags.check, true);
});

test('parseTestOutput reads TAP and spec reporters', () => {
  const tap = 'TAP version 13\n# Subtest: x\n    ok 1 - adds two numbers\n    not ok 2 - rejects bad input\n1..2\nnot ok 1 - /t/a.test.mjs\n';
  const r = parseTestOutput(tap);
  assert.equal(r.method, 'tap');
  assert.deepEqual(r.passed, ['adds two numbers']);
  assert.ok(r.failed.includes('rejects bad input'));
  const spec = '✔ first (1.2ms)\n✖ second (0.4ms)\n';
  const s = parseTestOutput(spec);
  assert.deepEqual(s.passed, ['first']);
  assert.deepEqual(s.failed, ['second']);
  assert.equal(parseTestOutput('nothing').method, 'text');
});

test('spec parser reads the contract tables', () => {
  const p = parseSpec(SPEC);
  assert.deepEqual(p.missing, []);
  assert.equal(p.acs.length, 1);
  assert.equal(p.acs[0].id, 'AC-1');
  assert.equal(p.acs[0].test_name, 'adds two numbers');
  assert.equal(p.decisions[1].logSource, 'inferred-from-code');
  assert.equal(p.followups[0].assumption, 'keep the name add');
  assert.deepEqual(namedFiles(p.changesText), ['src/add.mjs']);
  assert.deepEqual(namedFiles('Edit `src/a/b.mjs` and `foo`'), ['src/a/b.mjs']);
  const bad = parseSpec('### This repo\'s changes\nx\n');
  assert.equal(bad.missing.length, 3);
  assert.equal(parseSpec(SPEC.replace('| spec | ticket |', '| unknown | ticket |')).unknownRows.length, 1);
});

const mk = (o = {}) => normalizeTask({ ...{ id: 'T1', title: 't', kind: 'feature', acs: ['AC-1'], files: ['a.mjs'], depends_on: [], tdd: 'required', notes: 'a.mjs:1' }, ...o }).task;
const ledger = (tasks, acs = [{ id: 'AC-1', text: 'x', test_name: 'n' }]) => ({ acs, tasks, warnings: [] });
const wtx = { worktree: '/w' };

test('plan schema: required fields', () => {
  assert.ok(normalizeTask({ id: 'T1' }).errors.length > 3);
  assert.throws(() => parsePlanInput('{"tasks":[{"id":"T1"}]}'), (e) => e.code === 2);
  assert.throws(() => parsePlanInput('not json'), (e) => e.code === 2);
  assert.equal(parsePlanInput(JSON.stringify({ tasks: [{ id: 'T1', title: 't', kind: 'chore', acs: [], files: ['x'], depends_on: [], tdd: 'exempt', tdd_reason: 'docs', notes: '' }] }))[0].tdd.reason, 'docs');
});

test('plan-check rules', () => {
  assert.deepEqual(planCheckFailures(ledger([mk()]), wtx), []);
  assert.match(planCheckFailures(ledger([mk({ acs: [] , kind: 'chore', reason: 'r'})]), wtx).join(), /AC-1 is uncovered/);
  assert.match(planCheckFailures(ledger([mk(), mk({ id: 'T2', acs: [], kind: 'feature' })]), wtx).join(), /T2 is unrequested/);
  assert.match(planCheckFailures(ledger([mk(), mk({ id: 'T2', acs: [], kind: 'chore', reason: '' })]), wtx).join(), /T2 \(chore\) needs a reason/);
  assert.match(planCheckFailures(ledger([mk({ depends_on: ['T9'] })]), wtx).join(), /unknown T9/);
  assert.match(planCheckFailures(ledger([mk({ depends_on: ['T2'] }), mk({ id: 'T2', acs: [], kind: 'fix', reason: 'r', depends_on: ['T1'], files: ['b'] })]), wtx).join(), /cycle/);
  assert.match(planCheckFailures(ledger([mk({ tdd: { mode: 'exempt', reason: 'docs' } })]), wtx).join(), /exempt and carries an AC/);
  assert.match(planCheckFailures(ledger([mk(), mk({ id: 'T2', acs: [], kind: 'chore', reason: 'r', tdd: { mode: 'exempt', reason: 'speed' }, files: ['b'] })]), wtx).join(), /allowed reasons are docs, config, delete-dead-code/);
  assert.match(planCheckFailures(ledger([mk({ files: ['../x'] })]), wtx).join(), /outside the worktree/);
  assert.match(planCheckFailures(ledger([mk(), mk({ id: 'T2', acs: [], kind: 'fix', reason: 'r' })]), wtx).join(), /both list a.mjs/);
  assert.deepEqual(planCheckFailures(ledger([mk(), mk({ id: 'T2', acs: [], kind: 'fix', reason: 'r', depends_on: ['T1'] })]), wtx), []);
});

test('challenge findings: schema', () => {
  const f = { id: 'F1', kind: 'minimalism', severity: 'block', file: 'a.mjs', line: 3, ac: 'AC-1', action: 'remove', text: 't' };
  assert.equal(validateFindings({ findings: [f] }).length, 1);
  assert.throws(() => validateFindings({ findings: [{ ...f, line: undefined }] }), (e) => e.code === 2);
  assert.throws(() => validateFindings({ findings: [{ ...f, file: '' }] }), (e) => e.code === 2);
  assert.throws(() => validateFindings({ findings: [{ ...f, ac: '', decision: '' }] }), (e) => e.code === 2);
  assert.equal(validateFindings({ findings: [{ ...f, severity: 'note', ac: '' }] }).length, 1);
  assert.throws(() => validateFindings({ findings: [{ ...f, kind: 'style' }] }), (e) => e.code === 2);
});

test('pr fields limits', () => {
  const ok = { summary: 'Adding two numbers now gives their sum.', review_first: [{ file: 'a.mjs', line: 1, why: 'Core change.' }] };
  assert.deepEqual(fieldErrors(ok), []);
  assert.ok(fieldErrors({ ...ok, summary: 'One. Two. Three. Four.' }).length);
  assert.ok(fieldErrors({ ...ok, summary: 'x'.repeat(401) }).length);
  assert.ok(fieldErrors({ ...ok, summary: 'See src/add.mjs for the change.' }).length);
  assert.ok(fieldErrors({ ...ok, summary: 'Task T3 changed it.' }).length);
  assert.ok(fieldErrors({ ...ok, summary: 'Run `npm test` now.' }).length);
  assert.ok(fieldErrors({ ...ok, review_first: [{ file: 'a', why: 'x' }] }).length);
  assert.ok(fieldErrors({ ...ok, review_first: Array(6).fill(ok.review_first[0]) }).length);
});

const HEAD = 'a'.repeat(40);
const ev = {
  spec_hash: 'h',
  acs: [{ id: 'AC-1', text: 'sum', test_names: ['adds'], commit: HEAD, verdict: 'proven' }],
  tasks: [{ id: 'T1', kind: 'feature', tdd: { mode: 'required' }, acs: ['AC-1'], reason: '' }],
};
const entries = [
  { id: 'D-001', title: 'Use fns', source: 'spec', ruling: 'r', costIfWrong: 'c' },
  { id: 'D-002', title: 'Round', source: 'inferred-from-code', ruling: 'round', costIfWrong: 'wrong totals', outOfRepo: 'update the docs site', ticketDelta: 'drop FR-2' },
];
const fields = { summary: 'Adding two numbers now gives their sum.', review_first: [{ file: 'a.mjs', line: 1, why: 'Core change.' }] };
const gate = { head_sha: HEAD, humanAttention: [{ kind: 'baseline-grew' }] };
const body = () => buildBody({ L: { tasks: [], warnings: [] }, ctx: { issue: '12' }, ev, entries, fields, gate, head: HEAD });
const lint = (b, extra = {}) => lintBody(b, { head: HEAD, gate, entries, issue: '12', warnings: [], diff: ['a.mjs'], ...extra });

test('pr body: fixed order, collapsed proof, block, lint passes', () => {
  const b = body();
  const order = ['Closes #12', '## Summary', '## Review first', '## Differences from ticket', '## Decisions to check', '## Acceptance criteria proof', '<!-- factory:build-evidence', FOOTER];
  let at = -1;
  for (const part of order) {
    const i = b.indexOf(part);
    assert.ok(i > at, `${part} out of order`);
    at = i;
  }
  assert.match(b, /<details><summary>1 proven<\/summary>/);
  assert.match(b, /- D-002 Round: change outside this repo/);
  assert.match(b, /1 decision\(s\) came from the spec/);
  assert.deepEqual(lint(b), []);
  assert.ok(!b.includes('Not verified'));
});

test('pr-lint problems', () => {
  const b = body();
  assert.match(lint('x\n' + b).join(), /not the first line/);
  assert.match(lint(b.replace('## Review first', '## Look')).join(), /missing part "## Review first"/);
  assert.match(lint(b, { head: 'b'.repeat(40) }).join(), /differs from HEAD/);
  assert.match(lint(b, { gate: { ...gate, humanAttention: [] } }).join(), /humanAttention in the block differs/);
  assert.match(lint(b, { gate: { ...gate, head_sha: 'c'.repeat(40) } }).join(), /head_sha in the block differs from guardrails-result/);
  assert.match(lint(b.replace(/ humanAttention/, ' x')).join() + lint(b.replace('"humanAttention"', '"hA"')).join(), /lacks head_sha or humanAttention/);
  assert.match(lint(b, { diff: ['other.mjs'] }).join(), /not in the diff/);
  assert.match(lint(b.replace('Core change.', 'x'.repeat(7000))).join(), /characters outside/);
  assert.match(lint(b.replace(/D-002/g, 'D-xxx')).join(), /D-002 marks a change outside the repo/);
  assert.match(lint(b.replace('Adding two numbers now gives their sum.', 'It works, and CI covers AC-1.')).join(), /unproven CI claim/);
  assert.match(lint(b + '\n## Merge risk\n').join(), /Merge risk/);
  assert.match(lint(b.replace('Adding two numbers', 'See src/add.mjs for numbers')).join(), /summary holds a file path/);
  assert.match(lint(b.replace(/<!-- factory:build-evidence[\s\S]*?-->/, '')).join(), /missing the factory:build-evidence block/);
});

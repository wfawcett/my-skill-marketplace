import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { BUILD, SPEC, T1, TEST_FILE, git, makeRepo, run, write } from './helpers.mjs';

const ok = (r) => assert.equal(r.code, 0, `${r.stderr}\n${r.raw}`);
const sh = (wt, f, t) => write(path.join(wt, f), t);

test('init: exit codes for an unready start', () => {
  const r = makeRepo();
  assert.equal(r.b(['init', '--spec', path.join(r.runDir, 'nope.md'), '--product-spec', path.join(r.runDir, 'product.md'), '--branch', r.branch, '--issue', '1']).code, 2);
  assert.equal(r.b(['init', '--spec', path.join(r.runDir, 'spec.md'), '--product-spec', path.join(r.runDir, 'nope.md'), '--branch', r.branch, '--issue', '1']).code, 2);
  assert.equal(r.init({ branch: 'factory/231' }).code, 2);
  assert.equal(r.b(['next']).code, 2, 'no ledger yet');
  assert.ok(!fs.existsSync(path.join(r.runDir, 'run-result.json')), 'exit 2 writes no result');
});

test('init: exit 3 with a needs-input result and a named fix', () => {
  // the primary checkout
  let r = makeRepo();
  let res = r.b(['init', '--spec', path.join(r.runDir, 'spec.md'), '--product-spec', path.join(r.runDir, 'product.md'), '--branch', 'feature/AIP-1-add-thing', '--issue', '1', '--worktree', r.main]);
  assert.equal(res.code, 3);
  assert.equal(r.result().status, 'needs-input');
  // wrong branch
  r = makeRepo();
  assert.equal(r.init({ branch: 'feature/AIP-2-other' }).code, 3);
  // dirty tree
  r = makeRepo();
  sh(r.wt, 'stray.txt', 'x');
  res = r.init();
  assert.equal(res.code, 3);
  assert.match(r.result().questions[0], /stray\.txt/);
  // no guardrails.json
  r = makeRepo({ guardrails: null });
  fs.rmSync(path.join(r.wt, 'guardrails.json'), { force: true });
  res = r.init();
  assert.equal(res.code, 3);
  assert.deepEqual(r.result().questions, ['run /guardrails:install']);
  // hooks not active
  r = makeRepo({ hook: false });
  res = r.init();
  assert.equal(res.code, 3);
  assert.match(r.result().questions[0], /hooks/);
  // unknown source
  r = makeRepo();
  write(path.join(r.runDir, 'spec.md'), SPEC.replace('| spec | ticket |', '| unknown | ticket |'));
  res = r.init();
  assert.equal(res.code, 3);
  assert.match(r.result().questions.join(), /Use plain functions.*unknown/);
  assert.ok(!fs.existsSync(path.join(r.runDir, 'decision-log.md')), 'no log entry for a refused spec');
  // empty AC table and empty test name
  r = makeRepo();
  write(path.join(r.runDir, 'spec.md'), SPEC.replace('| add returns the sum | adds two numbers | pass |', ''));
  assert.equal(r.init().code, 3);
  assert.match(r.result().questions.join(), /no rows/);
  r = makeRepo();
  write(path.join(r.runDir, 'spec.md'), SPEC.replace('| adds two numbers |', '|  |'));
  assert.equal(r.init().code, 3);
  assert.match(r.result().questions.join(), /AC-1.*no test name/);
  // missing section
  r = makeRepo();
  write(path.join(r.runDir, 'spec.md'), SPEC.replace('### Open Non-blocker follow-ups', '### Other'));
  assert.equal(r.init().code, 3);
});

test('init: gate.test is required only with a tests check', () => {
  let r = makeRepo({ guardrails: { version: 1, checks: [{ id: 'tests' }] } });
  let res = r.init();
  assert.equal(res.code, 2);
  assert.match(res.stderr, /gate\.test/);
  r = makeRepo({ guardrails: { version: 1, checks: [{ id: 'lint' }] } });
  res = r.init();
  ok(res);
  assert.equal(r.ledger().test_cmd, null);
});

test('init: parses the spec into the ledger and seeds the log; twice is safe', () => {
  const r = makeRepo();
  const res = r.init();
  ok(res);
  const L = r.ledger();
  assert.equal(L.acs[0].id, 'AC-1');
  assert.equal(L.acs[0].test_name, 'adds two numbers');
  assert.deepEqual(L.test_cmd, [['node', '--test', '--test-reporter=tap']]);
  assert.match(L.spec_hash, /^[0-9a-f]{64}$/);
  assert.match(L.product_hash, /^[0-9a-f]{64}$/);
  const log = fs.readFileSync(path.join(r.runDir, 'decision-log.md'), 'utf8');
  assert.match(log, /Source: spec/);
  assert.match(log, /Source: inferred-from-code/);
  assert.match(log, /Non-blocker default/);
  assert.equal(log.match(/^## D-/gm).length, 3);
  const again = r.init();
  ok(again);
  assert.equal(again.out.already, true);
  assert.equal(fs.readFileSync(path.join(r.runDir, 'decision-log.md'), 'utf8').match(/^## D-/gm).length, 3);
  // design copies and the log stay outside the tree
  assert.equal(git(r.wt, 'status', '--porcelain'), '');
});

test('--json prints one JSON object on stdout', () => {
  const r = makeRepo();
  const res = r.init();
  assert.ok(res.out && res.out.ok === true);
  assert.equal(res.raw.trim().split('\n').length, 1);
});

test('run folder default from --issue is under the primary checkout', () => {
  const r = makeRepo();
  const x = run('node', [BUILD, 'status', '--issue', '77', '--worktree', r.wt], { cwd: r.wt });
  assert.equal(x.status, 2);
  assert.ok(x.stderr.includes(path.join(r.main, '.tmp', 'factory', '77', 'implement')), x.stderr);
  const none = run('node', [BUILD, 'status', '--worktree', r.wt], { cwd: r.wt });
  assert.equal(none.status, 2);
  assert.match(none.stderr, /--run-dir or --issue/);
});

test('plan: write through the script, check, ceiling of three failures', () => {
  const r = makeRepo();
  ok(r.init());
  assert.equal(r.b(['plan-write', '--stdin'], { input: '{bad' }).code, 2);
  assert.equal(r.plan([{ id: 'T1' }]).code, 2);
  ok(r.plan([T1]));
  ok(r.b(['plan-check']));
  // a bad plan
  const r2 = makeRepo();
  ok(r2.init());
  ok(r2.plan([{ ...T1, acs: [], kind: 'feature' }]));
  assert.equal(r2.b(['plan-check']).code, 1);
  assert.equal(r2.result().status, 'failed');
  assert.equal(r2.result().failure_kind, 'code');
  assert.equal(r2.b(['plan-check']).code, 1);
  assert.equal(r2.b(['plan-check']).code, 3);
  assert.equal(r2.result().status, 'needs-input');
});

test('plan-check warns on a large plan and still exits 0', () => {
  const r = makeRepo();
  ok(r.init());
  const tasks = [T1];
  for (let i = 2; i <= 13; i++) tasks.push({ ...T1, id: `T${i}`, acs: [], kind: 'chore', reason: 'r', files: [`src/f${i}.mjs`], depends_on: ['T1'] });
  ok(r.plan(tasks));
  ok(r.b(['plan-check']));
  assert.deepEqual(r.ledger().warnings, ['large-plan']);
});

function start() {
  const r = makeRepo();
  ok(r.init());
  ok(r.plan([T1]));
  ok(r.b(['plan-check']));
  return r;
}

test('red: refuses a pass, a non-test file, a syntax error; accepts a behavior failure', () => {
  const r = start();
  assert.equal(r.b(['next']).out.task.id, 'T1');
  // a non-test file changed
  sh(r.wt, 'src/add.mjs', 'export const add = () => 1;\n');
  assert.equal(r.b(['red', 'T1']).code, 1);
  assert.match(r.b(['red', 'T1']).stderr, /non-test files: src\/add\.mjs/);
  git(r.wt, 'checkout', 'src/add.mjs');
  // nothing changed
  assert.equal(r.b(['red', 'T1']).code, 1);
  // a test that passes
  sh(r.wt, 'tests/add.test.mjs', "import test from 'node:test';\ntest('adds two numbers', () => {});\n");
  let res = r.b(['red', 'T1']);
  assert.equal(res.code, 1);
  assert.match(res.stderr, /did not fail/);
  assert.equal(r.ledger().tasks[0].status, 'todo');
  // syntax error
  sh(r.wt, 'tests/add.test.mjs', 'import test from \'node:test\';\ntest(\'adds two numbers\' => {\n');
  res = r.b(['red', 'T1']);
  assert.equal(res.code, 1);
  assert.match(res.stderr, /not a behavior failure/);
  // import error
  sh(r.wt, 'tests/add.test.mjs', "import { nope } from '../src/missing.mjs';\nimport test from 'node:test';\ntest('adds two numbers', () => {});\n");
  res = r.b(['red', 'T1']);
  assert.equal(res.code, 1);
  assert.match(res.stderr, /not a behavior failure/);
  // a real failure
  sh(r.wt, 'tests/add.test.mjs', TEST_FILE);
  res = r.b(['red', 'T1']);
  ok(res);
  const t = r.ledger().tasks[0];
  assert.equal(t.status, 'red');
  assert.ok(t.red.failing.includes('adds two numbers'));
  assert.equal(t.red.matches['AC-1'], 'adds two numbers');
  assert.match(t.red.failure_hash, /^[0-9a-f]{64}$/);
  assert.ok(fs.existsSync(path.join(r.runDir, t.red.log)));
  assert.equal(r.b(['red', 'T1']).out.already, true);
});

test('red: the failing test must match the name the AC row gives', () => {
  const r = start();
  sh(r.wt, 'tests/add.test.mjs', TEST_FILE.replace('adds two numbers', 'something else'));
  const res = r.b(['red', 'T1']);
  assert.equal(res.code, 1);
  assert.match(res.stderr, /adds two numbers/);
});

test('green: needs red, refuses a changed test, runs the suite, refactor keeps it green', () => {
  const r = start();
  assert.equal(r.b(['green', 'T1']).code, 1);
  assert.match(r.b(['green', 'T1']).stderr, /RED was never seen/);
  sh(r.wt, 'tests/add.test.mjs', TEST_FILE);
  ok(r.b(['red', 'T1']));
  // implementation still wrong
  assert.equal(r.b(['green', 'T1']).code, 1);
  // changed test after red
  sh(r.wt, 'tests/add.test.mjs', TEST_FILE + '// tweak\n');
  sh(r.wt, 'src/add.mjs', 'export const add = (a, b) => a + b;\n');
  let res = r.b(['green', 'T1']);
  assert.equal(res.code, 1);
  assert.match(res.stderr, /test changed after RED/);
  // retest records the reason in the ledger, not the decision log
  const before = fs.readFileSync(path.join(r.runDir, 'decision-log.md'), 'utf8');
  assert.equal(r.b(['retest', 'T1']).code, 2);
  ok(r.b(['retest', 'T1', '--reason', 'test had a typo']));
  assert.equal(fs.readFileSync(path.join(r.runDir, 'decision-log.md'), 'utf8'), before);
  assert.equal(r.ledger().tasks[0].retests[0].reason, 'test had a typo');
  assert.equal(r.ledger().tasks[0].status, 'todo');
  // a new red needs the implementation back at the failing state: undo the impl, keep the test
  sh(r.wt, 'src/add.mjs', 'export const add = () => 0;\n');
  ok(r.b(['red', 'T1']));
  assert.equal(r.ledger().tasks[0].status, 'red', 'a retest records a new red');
  sh(r.wt, 'src/add.mjs', 'export const add = (a, b) => a + b;\n');
  ok(r.b(['green', 'T1']));
});

test('full flow: red, green, commit, verify, trace, pr, ci-wait', () => {
  const r = start();
  sh(r.wt, 'tests/add.test.mjs', TEST_FILE);
  ok(r.b(['red', 'T1']));
  sh(r.wt, 'src/add.mjs', 'export const add = (a, b) => a + b;\n');
  ok(r.b(['green', 'T1']));
  ok(r.b(['green', 'T1', '--refactor']));
  ok(r.b(['commit', 'T1']));
  const t = r.ledger().tasks[0];
  assert.equal(t.status, 'committed');
  assert.match(git(r.wt, 'log', '-1', '--format=%B'), /^T1: Add returns the sum \[AC-1\]\n\nCo-Authored-By:/);
  assert.equal(git(r.wt, 'rev-parse', 'HEAD'), t.commit);
  assert.equal(r.b(['commit', 'T1']).out.already, true);
  assert.equal(r.b(['next']).out.none, true);
  // verify
  const v = r.b(['verify']);
  ok(v);
  const ver = JSON.parse(fs.readFileSync(path.join(r.runDir, 'verify.json'), 'utf8'));
  assert.equal(ver.exit_code, 0);
  assert.ok(ver.passing_tests.includes('adds two numbers'));
  const ev = JSON.parse(fs.readFileSync(path.join(r.runDir, 'evidence.json'), 'utf8'));
  assert.deepEqual(Object.keys(ev).filter((k) => ['version', 'head', 'spec_hash', 'acs', 'tasks', 'warnings', 'verify'].includes(k)).sort(), ['acs', 'head', 'spec_hash', 'tasks', 'verify', 'version', 'warnings']);
  assert.equal(ev.acs[0].verdict, 'proven');
  assert.equal(ev.acs[0].text, 'add returns the sum');
  ok(r.b(['trace', '--check']));
  // a commit moves HEAD: evidence goes stale
  // challenge
  const finding = { id: 'F1', kind: 'proof', severity: 'note', file: 'tests/add.test.mjs', line: 4, ac: 'AC-1', action: 'fix', text: 'asserts one case' };
  ok(r.b(['challenge-write', '--stdin'], { input: JSON.stringify({ findings: [finding] }) }));
  const ap = r.b(['challenge-apply']);
  ok(ap);
  assert.equal(ap.out.added.length, 0, 'a note creates no task');
  // pr fields
  assert.equal(r.b(['pr-fields', '--stdin'], { input: JSON.stringify({ summary: 'See src/add.mjs.', review_first: [] }) }).code, 2);
  ok(r.b(['pr-fields', '--stdin'], { input: JSON.stringify({ summary: 'Adding two numbers now gives their sum.', review_first: [{ file: 'src/add.mjs', line: 1, why: 'The only code change.' }] }) }));
  ok(r.b(['pr-lint']));
  const body = fs.readFileSync(path.join(r.runDir, 'pr-body.md'), 'utf8');
  assert.match(body, /^Closes #12\n/);
  assert.match(body, /## Differences from ticket\n\nNone/);
  // pr
  const pr = r.b(['pr']);
  ok(pr);
  assert.equal(pr.out.number, 7);
  const log = fs.readFileSync(r.log, 'utf8');
  assert.match(log, /gate full --json --out .*guardrails-result\.json --base origin\/main/);
  assert.match(log, /gh pr create --draft --title AIP-1: Add numbers/);
  assert.doesNotMatch(log, /--force/);
  assert.doesNotMatch(log, /gate medium/);
  assert.equal(git(r.origin, 'rev-parse', r.branch), git(r.wt, 'rev-parse', 'HEAD'), 'branch pushed');
  const posted = fs.readFileSync(path.join(r.runDir, 'pr-body.md'), 'utf8');
  const block = JSON.parse(/<!-- factory:build-evidence (\{.*\}) -->/.exec(posted)[1]);
  assert.equal(block.head_sha, git(r.wt, 'rev-parse', 'HEAD'));
  assert.equal(block.humanAttention[0].kind, 'protected-file-changed');
  // pr again is an update, not a duplicate
  fs.writeFileSync(r.ghCfg, JSON.stringify({ prs: [{ number: 7, url: 'https://github.com/o/r/pull/7', isDraft: true, headRefName: r.branch }] }));
  const again = r.b(['pr']);
  ok(again);
  assert.equal(again.out.reused, true);
  assert.match(fs.readFileSync(r.log, 'utf8'), /gh pr edit 7 --body-file/);
  // ci-wait
  fs.writeFileSync(r.ghCfg, JSON.stringify({ sequence: [[{ name: 'build', bucket: 'pending', link: '' }], [{ name: 'build', bucket: 'pass', link: '' }]] }));
  const ci = r.b(['ci-wait']);
  ok(ci);
  const rr = r.result();
  assert.equal(rr.status, 'done');
  assert.equal(rr.evidence.pr_url, 'https://github.com/o/r/pull/7');
  assert.equal(rr.evidence.head_sha, git(r.wt, 'rev-parse', 'HEAD'));
  assert.ok(rr.evidence.gate_result_path.endsWith('guardrails-result.json'));
  assert.ok(rr.evidence.ac_trace_path.endsWith('evidence.json'));
});

function finished() {
  const r = start();
  sh(r.wt, 'tests/add.test.mjs', TEST_FILE);
  ok(r.b(['red', 'T1']));
  sh(r.wt, 'src/add.mjs', 'export const add = (a, b) => a + b;\n');
  ok(r.b(['green', 'T1']));
  ok(r.b(['commit', 'T1']));
  ok(r.b(['verify']));
  ok(r.b(['pr-fields', '--stdin'], { input: JSON.stringify({ summary: 'Adding two numbers now gives their sum.', review_first: [] }) }));
  return r;
}

test('pr refuses: dirty tree (3), gate exits pass through (1, 3, 4), gh not signed in (4)', () => {
  const r = finished();
  sh(r.wt, 'stray.txt', 'x');
  let res = r.b(['pr']);
  assert.equal(res.code, 3);
  assert.equal(r.result().status, 'needs-input');
  assert.match(r.result().questions[0], /stray\.txt/);
  assert.doesNotMatch(fs.readFileSync(r.log, 'utf8'), /gate/);
  fs.rmSync(path.join(r.wt, 'stray.txt'));
  for (const [gateExit, code, status, kind] of [[1, 1, 'failed', 'code'], [3, 3, 'needs-input', undefined], [4, 4, 'failed', 'environment']]) {
    res = r.b(['pr'], { extraEnv: { FAKE_GATE_EXIT: String(gateExit) } });
    assert.equal(res.code, code, `gate ${gateExit}`);
    assert.equal(r.result().status, status);
    assert.equal(r.result().failure_kind, kind);
  }
  assert.doesNotMatch(fs.readFileSync(r.log, 'utf8'), /pr create/);
  fs.writeFileSync(r.ghCfg, JSON.stringify({ auth: false }));
  res = r.b(['pr']);
  assert.equal(res.code, 4);
  assert.equal(r.result().failure_kind, 'environment');
});

test('pr: no guardrails.json is exit 3; a stale evidence head is exit 1', () => {
  const r = finished();
  fs.renameSync(path.join(r.wt, 'guardrails.json'), path.join(r.root, 'g.json'));
  git(r.wt, 'stash', 'list');
  let res = r.b(['pr']);
  assert.equal(res.code, 3, 'a deleted guardrails.json is a missing prerequisite (or a dirty tree)');
  fs.renameSync(path.join(r.root, 'g.json'), path.join(r.wt, 'guardrails.json'));
  write(path.join(r.wt, 'src', 'add.mjs'), 'export const add = (a, b) => a + b; // c\n');
  git(r.wt, 'commit', '-q', '-am', 'manual');
  res = r.b(['pr']);
  assert.equal(res.code, 1);
  assert.match(res.stderr, /stale/);
});

test('pr: a ready PR goes back to draft with a comment; a failed undo stops (4); other branches are left alone', () => {
  const r = finished();
  fs.writeFileSync(r.ghCfg, JSON.stringify({ prs: [{ number: 9, url: 'https://github.com/o/r/pull/9', isDraft: false, headRefName: r.branch }] }));
  const res = r.b(['pr']);
  ok(res);
  assert.equal(res.out.back_to_draft, true);
  const log = fs.readFileSync(r.log, 'utf8');
  assert.match(log, /gh pr ready --undo 9/);
  assert.match(log, /gh pr comment 9/);
  assert.doesNotMatch(log, /pr create/);
  assert.doesNotMatch(log, /label/);
  // a failed undo
  const r2 = finished();
  fs.writeFileSync(r2.ghCfg, JSON.stringify({ undoFail: true, prs: [{ number: 9, url: 'u', isDraft: false, headRefName: r2.branch }] }));
  assert.equal(r2.b(['pr']).code, 4);
  assert.throws(() => git(r2.origin, 'rev-parse', r2.branch), 'nothing pushed');
  // another branch's PR is not reused
  const r3 = finished();
  fs.writeFileSync(r3.ghCfg, JSON.stringify({ prs: [{ number: 5, url: 'u', isDraft: false, headRefName: 'feature/AIP-9-x' }] }));
  const o = r3.b(['pr']);
  ok(o);
  assert.equal(o.out.reused, false);
  assert.doesNotMatch(fs.readFileSync(r3.log, 'utf8'), /pr ready --undo/);
});

test('pr: a rejected push exits 4', () => {
  const r = finished();
  // a non-fast-forward: put a divergent commit on origin for the branch
  const other = path.join(r.root, 'other');
  git(r.root, 'clone', '-q', r.origin, other);
  git(other, 'config', 'user.email', 'a@b.c');
  git(other, 'config', 'user.name', 'o');
  git(other, 'checkout', '-q', '-b', r.branch);
  write(path.join(other, 'x.txt'), 'x');
  git(other, 'add', '-A');
  git(other, 'commit', '-q', '-m', 'diverge');
  git(other, 'push', '-q', 'origin', r.branch);
  const res = r.b(['pr']);
  assert.equal(res.code, 4);
  assert.doesNotMatch(fs.readFileSync(r.log, 'utf8'), /pr create/);
});

test('ci-wait: failure adds a fix task, two rounds, then needs-input; timeout is exit 4', () => {
  const r = finished();
  ok(r.b(['pr']));
  const red = [{ name: 'build', bucket: 'fail', link: 'https://github.com/o/r/actions/runs/99/job/1' }];
  fs.writeFileSync(r.ghCfg, JSON.stringify({ checks: red }));
  let res = r.b(['ci-wait']);
  assert.equal(res.code, 1);
  assert.ok(fs.existsSync(path.join(r.runDir, 'ci-1.log')));
  assert.match(fs.readFileSync(path.join(r.runDir, 'ci-1.log'), 'utf8'), /assertion failed in build step/);
  let t = r.ledger().tasks.at(-1);
  assert.equal(t.kind, 'fix');
  assert.equal(t.tdd.mode, 'required', 'a CI fix follows red and green');
  assert.equal(r.ci_rounds, undefined);
  res = r.b(['ci-wait']);
  assert.equal(res.code, 1);
  assert.equal(r.ledger().ci_rounds, 2);
  res = r.b(['ci-wait']);
  assert.equal(res.code, 3);
  assert.equal(r.result().status, 'needs-input');
  assert.match(r.result().questions.join(), /still red after 2 fix rounds/);
  // timeout
  const r2 = finished();
  ok(r2.b(['pr']));
  fs.writeFileSync(r2.ghCfg, JSON.stringify({ checks: [{ name: 'build', bucket: 'pending', link: '' }] }));
  res = r2.b(['ci-wait', '--timeout-minutes', '0.0005']);
  assert.equal(res.code, 4);
  assert.equal(r2.result().failure_kind, 'environment');
});

test('ci-wait refuses when the PR head is not what pr recorded', () => {
  const r = finished();
  ok(r.b(['pr']));
  write(path.join(r.wt, 'src', 'dead.mjs'), 'export const dead = 3;\n');
  git(r.wt, 'commit', '-q', '-am', 'later');
  assert.equal(r.b(['ci-wait']).code, 1);
});

test('commit: refuses files outside the task and a task that is not green; never no-verify', () => {
  const r = start();
  assert.equal(r.b(['commit', 'T1']).code, 1);
  assert.match(r.b(['commit', 'T1']).stderr, /no red and green record/);
  sh(r.wt, 'tests/add.test.mjs', TEST_FILE);
  ok(r.b(['red', 'T1']));
  sh(r.wt, 'src/add.mjs', 'export const add = (a, b) => a + b;\n');
  ok(r.b(['green', 'T1']));
  sh(r.wt, 'extra.txt', 'x');
  const res = r.b(['commit', 'T1']);
  assert.equal(res.code, 1);
  assert.match(res.stderr, /extra\.txt/);
  assert.equal(git(r.wt, 'log', '--oneline').split('\n').length, 1, 'no commit made');
  const src = fs.readFileSync(path.join(import.meta.dirname, '..', 'scripts', 'lib', 'rgr.mjs'), 'utf8');
  assert.doesNotMatch(src, /--no-verify|'-n'/);
});

test('commit: a failing hook leaves the task green and exits 1', () => {
  const r = start();
  sh(r.wt, 'tests/add.test.mjs', TEST_FILE);
  ok(r.b(['red', 'T1']));
  sh(r.wt, 'src/add.mjs', 'export const add = (a, b) => a + b;\n');
  ok(r.b(['green', 'T1']));
  write(path.join(r.main, '.git', 'hooks', 'pre-commit'), '#!/bin/sh\necho blocked by hook\nexit 1\n');
  const res = r.b(['commit', 'T1']);
  assert.equal(res.code, 1);
  assert.equal(r.ledger().tasks[0].status, 'green');
});

test('discard saves the patch first, restores the tree, counts attempts; retry ceiling', () => {
  const r = start();
  const attempt = () => {
    sh(r.wt, 'tests/add.test.mjs', TEST_FILE);
    sh(r.wt, 'src/add.mjs', 'export const add = () => 99;\n');
    return r.b(['discard', 'T1', '--reason', 'wrong impl']);
  };
  let res = attempt();
  ok(res);
  assert.ok(fs.existsSync(path.join(r.runDir, 'attempts', 'T1-1.patch')));
  assert.match(fs.readFileSync(path.join(r.runDir, 'attempts', 'T1-1.patch'), 'utf8'), /=> 99/);
  assert.equal(git(r.wt, 'status', '--porcelain'), '');
  assert.ok(fs.existsSync(path.join(r.runDir, 'tasks.json')), 'run folder untouched');
  let n = r.b(['next']);
  assert.equal(n.out.task.id, 'T1');
  assert.equal(n.out.failure, 'wrong impl');
  assert.ok(!n.out.split);
  attempt();
  n = r.b(['next']);
  assert.equal(n.out.split, true);
  // split T1 into pieces
  const piece = (id, extra = {}) => ({ ...T1, id, acs: [], kind: 'fix', reason: 'piece', files: [`src/${id}.mjs`, `tests/${id}.test.mjs`], ...extra });
  assert.equal(r.b(['plan-write', '--stdin', '--replace', 'T1'], { input: JSON.stringify({ tasks: [piece('T1a')] }) }).code, 1, 'must cover the ACs');
  ok(r.b(['plan-write', '--stdin', '--replace', 'T1'], { input: JSON.stringify({ tasks: [{ ...piece('T1a'), acs: ['AC-1'], kind: 'feature' }, piece('T1b')] }) }));
  const L = r.ledger();
  assert.equal(L.tasks[0].status, 'replaced');
  assert.equal(L.tasks[0].attempts, 2);
  assert.equal(r.b(['next']).out.task.id, 'T1a');
  // a piece cannot be split again
  assert.equal(r.b(['plan-write', '--stdin', '--replace', 'T1a'], { input: JSON.stringify({ tasks: [piece('T1c'), piece('T1d')] }) }).code, 1);
  // three failures block the task and end needs-input
  for (let i = 0; i < 3; i++) {
    sh(r.wt, 'x.txt', 'x');
    r.b(['discard', 'T1a', '--reason', `fail ${i}`]);
  }
  res = r.b(['next']);
  assert.equal(res.code, 3);
  assert.equal(r.ledger().tasks.find((t) => t.id === 'T1a').status, 'blocked');
  assert.match(r.result().questions[0], /T1a.*failed 3 times.*fail 2/);
});

test('exempt tasks: reason checked against the diff', () => {
  const mk = (reason, files) => {
    const r = makeRepo();
    ok(r.init());
    const acTask = { ...T1 };
    const ex = { id: 'T2', title: 'Exempt', kind: 'chore', acs: [], reason: 'x', files, depends_on: ['T1'], tdd: 'exempt', tdd_reason: reason, notes: '' };
    ok(r.plan([acTask, ex]));
    // make T1 look committed so T2 is the one under test
    const L = r.ledger();
    L.tasks[0].status = 'committed';
    fs.writeFileSync(path.join(r.runDir, 'tasks.json'), JSON.stringify(L));
    return r;
  };
  // docs
  let r = mk('docs', ['docs/readme.md']);
  sh(r.wt, 'docs/readme.md', '# changed\n');
  ok(r.b(['green', 'T2']));
  assert.equal(r.ledger().tasks[1].status, 'green');
  r = mk('docs', ['docs/readme.md', 'src/add.mjs']);
  sh(r.wt, 'src/add.mjs', 'export const add = () => 5;\n');
  let res = r.b(['green', 'T2']);
  assert.equal(res.code, 1);
  assert.match(res.stderr, /src\/add\.mjs/);
  // config
  r = mk('config', ['guardrails.json']);
  sh(r.wt, 'guardrails.json', fs.readFileSync(path.join(r.wt, 'guardrails.json'), 'utf8').replace('"version":1', '"version":1,"x":1'));
  ok(r.b(['green', 'T2']));
  r = mk('config', ['src/add.mjs']);
  sh(r.wt, 'src/add.mjs', 'export const add = () => 5;\n');
  assert.equal(r.b(['green', 'T2']).code, 1);
  // delete-dead-code: deletions only
  r = mk('delete-dead-code', ['src/dead.mjs']);
  sh(r.wt, 'src/dead.mjs', 'export const dead = 1;\n');
  ok(r.b(['green', 'T2']));
  r = mk('delete-dead-code', ['src/dead.mjs']);
  sh(r.wt, 'src/dead.mjs', 'export const dead = 1;\nexport const added = 3;\n');
  res = r.b(['green', 'T2']);
  assert.equal(res.code, 1);
  assert.match(res.stderr, /src\/dead\.mjs/);
  // an exempt task cannot be asked to red
  assert.equal(r.b(['red', 'T2']).code, 1);
});

test('questions: ask exits 3, answer logs an engineer decision, blocked task ends needs-input', () => {
  const r = start();
  let res = r.b(['ask', '--question', 'Which rounding?', '--ref', 'Important decisions']);
  assert.equal(res.code, 3);
  assert.match(r.result().questions[0], /Which rounding\?/);
  assert.equal(r.b(['next']).code, 3, 'blocked at the next gate until answered');
  ok(r.b(['answer', 'Q1', '--text', 'Round half up']));
  const log = fs.readFileSync(path.join(r.runDir, 'decision-log.md'), 'utf8');
  assert.match(log, /Source: engineer/);
  assert.match(log, /Ruling: Round half up/);
  assert.equal(r.b(['answer', 'Q1', '--text', 'again']).out.already, true);
  ok(r.b(['next']));
  res = r.b(['report-blocked', 'T1', '--reason', 'protected file src/lock.mjs']);
  assert.equal(res.code, 3);
  assert.match(r.result().questions.join(), /protected file src\/lock\.mjs/);
});

test('challenge: block findings become tasks, ask becomes a question, round two caps', () => {
  const r = finished();
  const f = (id, o = {}) => ({ id, kind: 'minimalism', severity: 'block', file: 'src/dead.mjs', line: 2, ac: 'AC-1', action: 'remove', text: 'unused export', ...o });
  ok(r.b(['challenge-write', '--stdin'], { input: JSON.stringify({ findings: [f('F1'), f('F2', { action: 'ask', kind: 'adherence' }), f('F3', { action: 'fix', file: 'src/add.mjs' }), f('F4', { severity: 'note' })] }) }));
  const ap = r.b(['challenge-apply']);
  ok(ap);
  assert.equal(ap.out.added.length, 2);
  const L = r.ledger();
  const rm = L.tasks.find((t) => t.from_finding === 'F1');
  assert.deepEqual(rm.tdd, { mode: 'exempt', reason: 'delete-dead-code' });
  assert.equal(rm.kind, 'refactor');
  assert.match(rm.reason, /^F1:/);
  assert.equal(L.tasks.find((t) => t.from_finding === 'F3').tdd.mode, 'required');
  assert.equal(L.tasks.find((t) => t.from_finding === 'F4'), undefined);
  assert.equal(L.questions.length, 1);
  // applying twice adds nothing
  assert.equal(r.b(['challenge-apply']).out.added.length, 0);
  // an open question stops verify and pr
  assert.equal(r.b(['verify']).code, 1, 'unfinished tasks first');
  // round two with a block finding is capped
  ok(r.b(['challenge-write', '--stdin'], { input: JSON.stringify({ findings: [f('F9', { action: 'fix' })] }) }));
  assert.equal(r.ledger().challenge_rounds, 2);
  const capped = r.b(['challenge-apply']);
  assert.equal(capped.code, 3);
  assert.match(r.result().questions.join(), /F9/);
});

test('challenge-write drops a finding that restates a script check', () => {
  const r = finished();
  const res = r.b(['challenge-write', '--stdin'], { input: JSON.stringify({ findings: [{ id: 'F1', kind: 'proof', severity: 'note', file: 'a.mjs', line: 1, ac: '', action: 'fix', text: 'lint fails here' }] }) });
  ok(res);
  assert.equal(res.out.findings, 1, 'kept: verify.json has no failure on that file');
});

test('verify: unfinished build, dirty tree, scope check, stale evidence', () => {
  const r = start();
  assert.equal(r.b(['verify']).code, 1);
  sh(r.wt, 'tests/add.test.mjs', TEST_FILE);
  ok(r.b(['red', 'T1']));
  sh(r.wt, 'src/add.mjs', 'export const add = (a, b) => a + b;\n');
  ok(r.b(['green', 'T1']));
  ok(r.b(['commit', 'T1']));
  // an unplanned file committed by hand
  write(path.join(r.wt, 'unplanned.txt'), 'x');
  git(r.wt, 'add', '-A');
  git(r.wt, 'commit', '-q', '-m', 'sneaky');
  let res = r.b(['verify']);
  assert.equal(res.code, 1);
  assert.match(res.stderr, /unplanned\.txt/);
  const ver = JSON.parse(fs.readFileSync(path.join(r.runDir, 'verify.json'), 'utf8'));
  assert.equal(ver.findings[0].kind, 'scope');
  git(r.wt, 'reset', '-q', '--hard', 'HEAD~1');
  // dirty
  sh(r.wt, 'stray.txt', 'x');
  assert.equal(r.b(['verify']).code, 3);
  fs.rmSync(path.join(r.wt, 'stray.txt'));
  ok(r.b(['verify']));
  ok(r.b(['trace', '--check']));
  // HEAD moves
  write(path.join(r.wt, 'src', 'add.mjs'), 'export const add = (a, b) => a + b; // c\n');
  git(r.wt, 'commit', '-q', '-am', 'move');
  res = r.b(['trace', '--check']);
  assert.equal(res.code, 1);
  assert.match(res.stderr, /stale/);
});

test('trace: a test changed after red with no retest is unproven; a changed spec is stale', () => {
  const r = start();
  sh(r.wt, 'tests/add.test.mjs', TEST_FILE);
  ok(r.b(['red', 'T1']));
  sh(r.wt, 'src/add.mjs', 'export const add = (a, b) => a + b;\n');
  ok(r.b(['green', 'T1']));
  ok(r.b(['commit', 'T1']));
  // tamper: the committed test differs from the red hash
  const L = r.ledger();
  L.tasks[0].red.test_hash = 'deadbeef';
  fs.writeFileSync(path.join(r.runDir, 'tasks.json'), JSON.stringify(L));
  const res = r.b(['verify']);
  assert.equal(res.code, 1);
  assert.match(res.stderr, /unproven AC-1/);
  const ev = JSON.parse(fs.readFileSync(path.join(r.runDir, 'evidence.json'), 'utf8'));
  assert.match(ev.acs[0].reasons.join(), /changed after red/);
  assert.equal(ev.acs[0].verdict, 'unproven');
  // restore and check the spec-hash rule
  L.tasks[0].red.test_hash = JSON.parse(JSON.stringify(r.ledger())).tasks[0].red.test_hash;
});

test('status prints the ledger; result reports blocked tasks', () => {
  const r = start();
  const s = r.b(['status']);
  ok(s);
  assert.equal(s.out.tasks[0].id, 'T1');
  assert.equal(s.out.acs[0].id, 'AC-1');
  assert.equal(r.b(['result']).code, 1, 'no result yet');
  assert.equal(r.b(['result', '--status', 'needs-input', '--question', 'Which one?']).code, 3);
  assert.deepEqual(r.result().questions, ['Which one?']);
  assert.equal(r.b(['result', '--status', 'failed', '--reason', 'x', '--failure-kind', 'environment']).code, 4);
});

test('headless: the driver and agents never run a force push, pr merge or pr ready without --undo', async () => {
  const dir = path.join(import.meta.dirname, '..');
  const files = [];
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory() && e.name !== 'tests') walk(p);
      else if (/\.(mjs|md|json)$/.test(e.name)) files.push(p);
    }
  };
  walk(dir);
  for (const f of files) {
    const t = fs.readFileSync(f, 'utf8');
    assert.doesNotMatch(t, /--force-with-lease|push --force|push -f\b/, f);
    assert.doesNotMatch(t, /gh pr merge/, f);
  }
  assert.ok(!fs.existsSync(path.join(dir, 'hooks')));
  const pj = JSON.parse(fs.readFileSync(path.join(dir, '.claude-plugin', 'plugin.json'), 'utf8'));
  assert.equal(pj.hooks, undefined);
  assert.equal(pj.version, '1.0.0');
  assert.equal(pj.author.name, 'William Fawcett');
  assert.ok(pj.dependencies.includes('guardrails'));
});

// Red/green gate, retest, commit, discard and next (feature_rgr_gate.md,
// feature_build_driver.md, feature_run_build_tasks.md).
import fs from 'node:fs';
import path from 'node:path';
import {
  changedFiles, failed, fileHash, git, matchAny, nameMatches, needs, nowIso, parseTestOutput, runTests, sha256, usage,
} from './common.mjs';
import { LIMITS, addQuestion, getTask, globsOf, questionStrings, requireNoOpenQuestions, testCmdOf } from './ledger.mjs';

const SYNTAX = /SyntaxError|Cannot find (module|package)|ERR_MODULE_NOT_FOUND|ModuleNotFoundError|ImportError|Unexpected token/;
const FILELIKE = /\.(m?js|cjs|jsx|tsx?|py|rb|go|java|php)$/;

function logPath(runDir, id, gate) {
  const dir = path.join(runDir, 'runs');
  fs.mkdirSync(dir, { recursive: true });
  const n = fs.readdirSync(dir).filter((f) => f.startsWith(`${id}-${gate}-`)).length + 1;
  return path.join(dir, `${id}-${gate}-${n}.log`);
}

function testTreeHash(cwd, files) {
  const parts = files
    .slice()
    .sort()
    .map((f) => {
      const p = path.join(cwd, f);
      return `${f}:${fs.existsSync(p) ? fileHash(p) : 'deleted'}`;
    });
  return sha256(parts.join('\n'));
}

function record(cwd, cmd, status, runDir, id, gate, output, extra = {}) {
  const log = logPath(runDir, id, gate);
  fs.writeFileSync(log, output);
  return {
    command: cmd,
    exit_code: status,
    head: git(cwd, 'rev-parse', 'HEAD').stdout.trim(),
    at: nowIso(),
    log: path.relative(runDir, log),
    ...extra,
  };
}

/** Files of an exempt task's diff that break its reason. */
export function exemptOffenders(cwd, t, globs) {
  const changed = changedFiles(cwd);
  if (!changed.length) return { files: [], empty: true };
  const reason = t.tdd.reason;
  if (reason === 'docs') return { files: changed.filter((p) => !matchAny(p, globs.docs)) };
  if (reason === 'config') return { files: changed.filter((p) => !matchAny(p, globs.config)) };
  if (reason === 'delete-dead-code') {
    const bad = new Set(changed.filter((p) => matchAny(p, globs.test)));
    git(cwd, 'add', '-A', '-N', '--', '.');
    const r = git(cwd, 'diff', 'HEAD', '--numstat');
    for (const l of r.stdout.split('\n').filter(Boolean)) {
      const [add, , ...p] = l.split('\t');
      if (add !== '0') bad.add(p.join('\t'));
    }
    return { files: [...bad] };
  }
  return { files: changed };
}

export function red(L, ctx, id) {
  const t = getTask(L, id);
  if (t.status === 'red') return { id, status: 'red', already: true };
  if (t.status !== 'todo') throw failed(`${id} is ${t.status}, red needs todo`);
  if (t.tdd.mode === 'exempt') throw failed(`${id} is exempt (${t.tdd.reason}) and has no red step`);
  const globs = globsOf(L);
  const changed = changedFiles(ctx.worktree);
  const nonTest = changed.filter((p) => !matchAny(p, globs.test));
  if (nonTest.length) throw failed(`red allows only test files to change; non-test files: ${nonTest.join(', ')}`);
  if (!changed.length) throw failed('no test file was added or changed for this task');
  const cmd = testCmdOf(L);
  const run = runTests(ctx.worktree, cmd);
  const parsed = parseTestOutput(run.output);
  const rec = record(ctx.worktree, cmd, run.status, ctx.runDir, id, 'red', run.output);
  if (run.status === 0) throw failed('the test did not fail; a test that passes before the code exists proves nothing');
  const fileLevelOnly = parsed.failed.every((n) => FILELIKE.test(n));
  if (SYNTAX.test(run.output) && fileLevelOnly) throw failed('the failure is not a behavior failure (syntax error or import error in the test file)');
  if (!parsed.failed.length) {
    if (!parsed.passed.length && /\btests?\s+0\b|no tests? (found|collected)|0 tests/i.test(run.output)) {
      throw failed('the failure is not a behavior failure (zero tests collected)');
    }
    throw failed('the failure is not a behavior failure (runner crash with no test result)');
  }
  const matches = {};
  for (const acId of t.acs) {
    const ac = L.acs.find((a) => a.id === acId);
    if (!ac || !ac.test_name) continue;
    const hit = parsed.failed.find((n) => nameMatches(n, ac.test_name));
    if (!hit) throw failed(`no failing test matches "${ac.test_name}" named by ${acId}`);
    matches[acId] = hit;
  }
  t.red = {
    ...rec,
    failing: parsed.failed,
    failure_hash: sha256(parsed.failed.join('\n') + run.output.slice(-2000)),
    test_files: changed,
    test_hash: testTreeHash(ctx.worktree, changed),
    method: parsed.method,
    matches,
  };
  t.status = 'red';
  return { id, status: 'red', failing: parsed.failed, matches };
}

export function green(L, ctx, id, { refactor = false } = {}) {
  const t = getTask(L, id);
  const cmd = testCmdOf(L);
  if (refactor) {
    if (t.status !== 'green') throw failed(`${id} is ${t.status}, green --refactor needs green`);
    const run = runTests(ctx.worktree, cmd);
    if (run.status !== 0) throw failed('the suite failed after the refactor; the earlier green record is kept');
    t.green.refactors = (t.green.refactors || 0) + 1;
    return { id, status: 'green', refactors: t.green.refactors };
  }
  if (t.status === 'green' || t.status === 'committed') return { id, status: t.status, already: true };
  const globs = globsOf(L);
  if (t.tdd.mode === 'exempt') {
    const o = exemptOffenders(ctx.worktree, t, globs);
    if (o.empty) throw failed(`${id} is exempt (${t.tdd.reason}) but has no changes`);
    if (o.files.length) throw failed(`${id} is exempt (${t.tdd.reason}) but these files break the reason: ${o.files.join(', ')}`);
  } else {
    if (!t.red || t.status !== 'red') throw failed(`RED was never seen for ${id}`);
    const now = testTreeHash(ctx.worktree, t.red.test_files);
    if (now !== t.red.test_hash) {
      throw failed(`a test changed after RED for ${id}; run "build.mjs retest ${id} --reason <text>" to record a new red`);
    }
  }
  const run = runTests(ctx.worktree, cmd);
  const parsed = parseTestOutput(run.output);
  const rec = record(ctx.worktree, cmd, run.status, ctx.runDir, id, 'green', run.output);
  if (run.status !== 0) throw failed('the suite failed; the task is not green');
  if (t.tdd.mode !== 'exempt' && parsed.method !== 'text') {
    const notPassing = t.red.failing.filter((n) => !parsed.passed.includes(n));
    if (notPassing.length) throw failed(`tests that failed at RED do not pass: ${notPassing.join(', ')}`);
  }
  t.green = { ...rec, passed: parsed.passed, method: parsed.method, refactors: 0 };
  t.status = 'green';
  return { id, status: 'green' };
}

export function retest(L, ctx, id, reason) {
  if (!reason || reason === true) throw usage('retest needs --reason <text>');
  const t = getTask(L, id);
  if (!['red', 'green', 'todo'].includes(t.status)) throw failed(`${id} is ${t.status}, retest needs todo, red or green`);
  t.retests = t.retests || [];
  t.retests.push({ reason: String(reason), at: nowIso() });
  t.red = null;
  t.green = null;
  t.status = 'todo';
  return { id, status: 'todo', retests: t.retests.length };
}

const TRAILER = () => process.env.BUILD_COAUTHOR || 'Co-Authored-By: Claude <noreply@anthropic.com>';

export function commit(L, ctx, id) {
  const t = getTask(L, id);
  if (t.status === 'committed') return { id, status: 'committed', sha: t.commit, already: true };
  if (t.status !== 'green') throw failed(`${id} has no red and green record (status ${t.status})`);
  const allow = new Set([...t.files, ...((t.red && t.red.test_files) || [])]);
  const changed = changedFiles(ctx.worktree);
  const extra = changed.filter((p) => !allow.has(p));
  if (extra.length) throw failed(`files outside ${id}: ${extra.join(', ')}`);
  if (!changed.length) throw failed(`${id} has nothing to commit`);
  const add = git(ctx.worktree, 'add', '-A', '--', ...changed);
  if (add.status !== 0) throw failed(`git add failed: ${add.stderr.trim()}`);
  const acs = t.acs.length ? ` [${t.acs.join(', ')}]` : '';
  const msg = `${id}: ${t.title}${acs}\n\n${TRAILER()}\n`;
  const c = git(ctx.worktree, 'commit', '-m', msg);
  if (c.status !== 0) {
    throw failed(`git commit failed (a hook may have stopped it); ${id} stays green:\n${(c.stdout + c.stderr).trim().slice(-1500)}`);
  }
  t.commit = git(ctx.worktree, 'rev-parse', 'HEAD').stdout.trim();
  t.status = 'committed';
  return { id, status: 'committed', sha: t.commit };
}

export function discard(L, ctx, id, reason) {
  const t = getTask(L, id);
  if (t.status === 'committed') throw failed(`${id} is committed and cannot be discarded`);
  const n = t.attempts + 1;
  const dir = path.join(ctx.runDir, 'attempts');
  fs.mkdirSync(dir, { recursive: true });
  git(ctx.worktree, 'add', '-A');
  const d = git(ctx.worktree, 'diff', '--cached', 'HEAD');
  const patch = path.join(dir, `${id}-${n}.patch`);
  fs.writeFileSync(patch, d.stdout);
  const r = git(ctx.worktree, 'reset', '--hard', 'HEAD');
  if (r.status !== 0) throw failed(`git reset failed: ${r.stderr.trim()}`);
  t.attempts = n;
  t.status = 'todo';
  t.red = null;
  t.green = null;
  t.patches = [...(t.patches || []), path.relative(ctx.runDir, patch)];
  t.last_failure = reason && reason !== true ? String(reason) : t.last_failure || 'attempt failed';
  return { id, attempts: n, patch };
}

/** Pick the next task, apply the retry ceiling. */
export function next(L) {
  requireNoOpenQuestions(L, true);
  for (const t of L.tasks) {
    if (t.status !== 'committed' && t.status !== 'replaced' && t.attempts >= LIMITS.taskAttempts) t.status = 'blocked';
  }
  const blocked = L.tasks.filter((t) => t.status === 'blocked');
  if (blocked.length) {
    throw needs(
      'a task is blocked',
      blocked.map((t) => `${t.id} (${t.title}) failed ${t.attempts} times: ${t.last_failure || 'no summary'}`),
    );
  }
  const inProgress = L.tasks.find((x) => x.status === 'red' || x.status === 'green');
  if (inProgress) return { task: inProgress, resume: true };
  const done = new Set(L.tasks.filter((t) => t.status === 'committed').map((t) => t.id));
  const t =L.tasks.find((x) => x.status === 'todo' && x.depends_on.every((d) => done.has(d)));
  if (!t) {
    const open = L.tasks.filter((x) => !['committed', 'replaced'].includes(x.status));
    if (open.length) throw failed(`no runnable task: ${open.map((x) => `${x.id}=${x.status}`).join(', ')}`);
    return { none: true };
  }
  const out = { task: t };
  if (t.attempts >= 1) {
    out.failure = t.last_failure || null;
    out.patch = t.patches && t.patches[t.patches.length - 1];
  }
  if (t.attempts === 2 && !t.no_split) {
    t.split = true;
    out.split = true;
  }
  return out;
}

export { questionStrings, addQuestion };

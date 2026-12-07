// verify, trace and trace --check (feature_validate_and_review_build.md,
// feature_ac_traceability.md).
import fs from 'node:fs';
import path from 'node:path';
import {
  changedFiles, envFail, failed, fileHash, git, needs, nameMatches, nowIso, parseTestOutput, runTests, sha256, usage, writeJson,
} from './common.mjs';
import { requireGuardrails, requireNoOpenQuestions, testCmdOf } from './ledger.mjs';
import { namedFiles, sectionText, SECTIONS } from './spec.mjs';

export const headOf = (cwd) => {
  const r = git(cwd, 'rev-parse', 'HEAD');
  if (r.status !== 0) throw envFail(`git rev-parse HEAD failed: ${r.stderr.trim()}`);
  return r.stdout.trim();
};

/** Merge base of HEAD and origin/<base> (or <base>). Exit 4 when neither resolves. */
export function mergeBase(cwd, base) {
  for (const ref of [`origin/${base}`, base]) {
    if (git(cwd, 'rev-parse', '--verify', '--quiet', ref).status === 0) {
      const r = git(cwd, 'merge-base', 'HEAD', ref);
      if (r.status === 0) return r.stdout.trim();
    }
  }
  throw envFail(`cannot resolve the base branch "${base}" or "origin/${base}"`);
}

export function diffFiles(cwd, base) {
  const mb = mergeBase(cwd, base);
  const r = git(cwd, 'diff', '--name-only', mb, 'HEAD');
  if (r.status !== 0) throw envFail(`git diff failed: ${r.stderr.trim()}`);
  return { mb, files: r.stdout.split('\n').filter(Boolean) };
}

const countTree = (cwd, ref) => git(cwd, 'ls-tree', '-r', '--name-only', ref).stdout.split('\n').filter(Boolean).length;

export function verify(L, ctx) {
  const open = L.tasks.filter((t) => !['committed', 'replaced'].includes(t.status));
  if (open.length) throw failed(`unfinished tasks: ${open.map((t) => `${t.id}=${t.status}`).join(', ')}`);
  requireGuardrails(ctx.worktree);
  requireNoOpenQuestions(L, false);
  const dirty = changedFiles(ctx.worktree);
  if (dirty.length) throw needs('the working tree is dirty', [`Commit or remove these files before verify: ${dirty.join(', ')}`]);
  const head = headOf(ctx.worktree);
  const cmd = testCmdOf(L);
  const run = runTests(ctx.worktree, cmd);
  const parsed = parseTestOutput(run.output);
  fs.mkdirSync(path.join(ctx.runDir, 'runs'), { recursive: true });
  const log = path.join(ctx.runDir, 'runs', 'verify-1.log');
  fs.writeFileSync(log, run.output);

  const { mb, files } = diffFiles(ctx.worktree, ctx.base);
  const allowed = new Set(L.tasks.flatMap((t) => [...t.files, ...((t.red && t.red.test_files) || [])]));
  const scope = files.filter((f) => !allowed.has(f)).map((f) => ({ kind: 'scope', file: f }));
  let missing = [];
  if (fs.existsSync(ctx.spec || '')) {
    const text = sectionText(fs.readFileSync(ctx.spec, 'utf8'), SECTIONS.changes) || '';
    missing = namedFiles(text).filter((f) => !files.includes(f)).map((f) => ({ kind: 'missing', file: f }));
  }
  const v = {
    version: 1,
    at: nowIso(),
    command: cmd,
    exit_code: run.status,
    head,
    base: mb,
    passing_tests: parsed.passed,
    failing_tests: parsed.failed,
    method: parsed.method,
    log: path.relative(ctx.runDir, log),
    findings: [...scope, ...missing],
    counts: { files_at_base: countTree(ctx.worktree, mb), files_at_head: countTree(ctx.worktree, 'HEAD'), changed: files.length, spec_list: null },
  };
  writeJson(path.join(ctx.runDir, 'verify.json'), v);
  if (run.status !== 0) throw failed(`the suite fails at ${head.slice(0, 7)} (see ${v.log})`);
  if (scope.length) throw failed(`files changed that no task lists: ${scope.map((f) => f.file).join(', ')}`);
  L.warnings = L.warnings || [];
  for (const m of missing) {
    const w = `missing:${m.file}`;
    if (!L.warnings.includes(w)) L.warnings.push(w);
  }
  const ev = trace(L, ctx);
  const bad = ev.acs.filter((a) => a.verdict !== 'proven').map((a) => a.id);
  if (bad.length) throw failed(`trace --check failed: unproven ${bad.join(', ')}`);
  return { head, tests: parsed.passed.length, scope_findings: 0, missing: missing.length, unproven: 0 };
}

function testHashAt(cwd, commit, files) {
  const parts = files
    .slice()
    .sort()
    .map((f) => {
      const r = git(cwd, 'show', `${commit}:${f}`);
      return `${f}:${r.status === 0 ? sha256(r.stdout) : 'deleted'}`;
    });
  return sha256(parts.join('\n'));
}

function proveAc(L, ctx, ac, ver) {
  const cands = L.tasks.filter((t) => t.acs.includes(ac.id) && t.status !== 'replaced');
  let best = { reasons: ['no task proves this AC'], task: null };
  for (const t of cands) {
    const reasons = [];
    if (t.tdd.mode === 'exempt') reasons.push('exempt task carries no AC');
    if (!t.red) reasons.push('no red record');
    if (!t.green) reasons.push('no green record');
    if (t.status !== 'committed' || !t.commit) reasons.push('not committed');
    else if (git(ctx.worktree, 'merge-base', '--is-ancestor', t.commit, 'HEAD').status !== 0) reasons.push('commit is not in the history of HEAD');
    else if (t.red && testHashAt(ctx.worktree, t.commit, t.red.test_files) !== t.red.test_hash) reasons.push('a test changed after red with no logged retest');
    let found = [];
    let method = ver.method;
    if (ver.method !== 'text') found = ver.passing_tests.filter((n) => nameMatches(n, ac.test_name));
    else {
      method = 'text-match';
      const logText = fs.existsSync(path.join(ctx.runDir, ver.log)) ? fs.readFileSync(path.join(ctx.runDir, ver.log), 'utf8') : '';
      let inFiles = false;
      for (const f of (t.red && t.red.test_files) || []) {
        const r = git(ctx.worktree, 'show', `HEAD:${f}`);
        if (r.status === 0 && r.stdout.includes(ac.test_name)) inFiles = true;
      }
      if (logText.includes(ac.test_name) && inFiles) found = [ac.test_name];
    }
    if (!found.length) reasons.push('the named test is absent from the final suite run');
    const row = { reasons, task: t, found, method };
    if (!reasons.length) return row;
    if (best.task === null || reasons.length < best.reasons.length) best = row;
  }
  return best;
}

/** Build evidence.json from the ledger and verify.json. */
export function trace(L, ctx) {
  const vp = path.join(ctx.runDir, 'verify.json');
  if (!fs.existsSync(vp)) throw failed('no verify.json: run "build.mjs verify" first');
  const ver = JSON.parse(fs.readFileSync(vp, 'utf8'));
  const head = headOf(ctx.worktree);
  if (ver.head !== head) throw failed('verify.json is stale: HEAD moved since verify');
  if (ver.exit_code !== 0) throw failed('verify.json records a failing suite');
  const acs = L.acs.map((ac) => {
    const p = proveAc(L, ctx, ac, ver);
    return {
      id: ac.id,
      text: ac.text,
      test_names: p.found || [],
      red: p.task && p.task.red ? p.task.red.log : null,
      green: p.task && p.task.green ? p.task.green.log : null,
      commit: p.task ? p.task.commit : null,
      task: p.task ? p.task.id : null,
      method: p.method || ver.method,
      verdict: p.reasons.length ? 'unproven' : 'proven',
      reasons: p.reasons,
    };
  });
  const ev = {
    version: 1,
    head,
    spec_hash: L.spec_hash,
    product_hash: L.product_hash,
    acs,
    tasks: L.tasks
      .filter((t) => t.status !== 'replaced')
      .map((t) => ({
        id: t.id,
        title: t.title,
        kind: t.kind,
        tdd: t.tdd,
        commit: t.commit,
        retests: (t.retests || []).length,
        reason: t.reason || '',
        acs: t.acs,
      })),
    warnings: L.warnings || [],
    verify: { command: ver.command, exit_code: ver.exit_code, head: ver.head, method: ver.method, log: ver.log, findings: ver.findings, counts: ver.counts },
  };
  writeJson(path.join(ctx.runDir, 'evidence.json'), ev);
  return ev;
}

export function traceCheck(L, ctx) {
  const p = path.join(ctx.runDir, 'evidence.json');
  if (!fs.existsSync(p)) throw failed('no evidence.json: run "build.mjs verify" and "build.mjs trace"');
  const ev = JSON.parse(fs.readFileSync(p, 'utf8'));
  if (ev.head !== headOf(ctx.worktree)) throw failed('the evidence is stale: HEAD moved since it was written');
  if (!ctx.spec || !fs.existsSync(ctx.spec)) throw usage('the spec file is missing');
  if (fileHash(ctx.spec) !== ev.spec_hash) throw failed('the evidence is stale: the spec file hash changed');
  const bad = ev.acs.filter((a) => a.verdict !== 'proven').map((a) => a.id);
  if (bad.length) throw failed(`unproven: ${bad.join(', ')}`);
  return { ok: true, acs: ev.acs.length };
}

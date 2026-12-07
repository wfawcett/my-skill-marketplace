// ci-wait: the driver polls CI, never the AI (feature_draft_pr.md, CI section).
import fs from 'node:fs';
import path from 'node:path';
import { envFail, failed, gh, needs, usage } from './common.mjs';
import { LIMITS, addQuestion, questionStrings } from './ledger.mjs';
import { writeRunResult } from '../run-result.mjs';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function checks(ctx, n) {
  const run = (extra) => gh(ctx.worktree, ['pr', 'checks', String(n), '--json', 'name,bucket,link', ...extra]);
  let r = run(['--required']);
  if (/no required checks/i.test(r.stderr + r.stdout)) r = run([]);
  const text = r.stdout.trim();
  if (text.startsWith('[')) {
    try {
      return JSON.parse(text);
    } catch {
      /* fall through */
    }
  }
  const msg = (r.stderr + r.stdout).trim();
  if (r.missing) throw envFail('gh is not installed');
  if (/rate limit/i.test(msg)) throw envFail(`GitHub rate limit: ${msg.slice(0, 200)}`);
  if (/no checks reported/i.test(msg)) return [];
  throw envFail(`gh pr checks failed: ${msg.slice(0, 300)}`);
}

function excerpt(ctx, failedChecks) {
  const parts = [];
  for (const c of failedChecks) {
    const id = /\/runs\/(\d+)/.exec(c.link || '');
    let text = '(no log available)';
    if (id) {
      const r = gh(ctx.worktree, ['run', 'view', id[1], '--log-failed']);
      if (r.status === 0 && r.stdout.trim()) text = r.stdout.trim().split('\n').slice(-150).join('\n');
    }
    parts.push(`### ${c.name}\n${text}`);
  }
  return parts.join('\n\n');
}

export async function ciWait(L, ctx, { intervalMs, timeoutMs }) {
  if (!L.pr) throw failed('no PR recorded: run "build.mjs pr" first');
  const n = L.pr.number;
  const head = gh(ctx.worktree, ['pr', 'view', String(n), '--json', 'headRefOid']);
  if (head.status !== 0) throw envFail(`gh pr view failed: ${head.stderr.trim()}`);
  const remoteHead = JSON.parse(head.stdout).headRefOid;
  if (remoteHead !== L.pr.head_sha) throw failed('the PR head is not the head the PR step recorded; run "build.mjs pr" again');
  const start = Date.now();
  for (;;) {
    const list = checks(ctx, n);
    const pending = list.filter((c) => c.bucket === 'pending' || !c.bucket);
    const bad = list.filter((c) => c.bucket === 'fail' || c.bucket === 'cancel');
    if (list.length && !pending.length && !bad.length) {
      const evidence = {
        pr_url: L.pr.url,
        head_sha: L.pr.head_sha,
        gate_result_path: L.pr.gate_result_path,
        ac_trace_path: path.join(ctx.runDir, 'evidence.json'),
      };
      writeRunResult(ctx.runDir, { status: 'done', evidence });
      return { result: 'green', checks: list.length };
    }
    if (bad.length && !pending.length) {
      const round = (L.ci_rounds || 0) + 1;
      const log = path.join(ctx.runDir, `ci-${round}.log`);
      const text = excerpt(ctx, bad);
      fs.writeFileSync(log, text + '\n');
      if ((L.ci_rounds || 0) >= LIMITS.ciRounds) {
        addQuestion(L, { text: `CI is still red after ${LIMITS.ciRounds} fix rounds: ${bad.map((c) => c.name).join(', ')} (log ${log})`, origin: 'ci' });
        throw needs('CI is still red after two fix rounds', questionStrings(L));
      }
      L.ci_rounds = round;
      const num = L.tasks.reduce((m, t) => Math.max(m, parseInt(String(t.id).replace(/\D/g, '') || '0', 10)), 0) + 1;
      L.tasks.push({
        id: `T${num}`,
        title: `Fix CI: ${bad.map((c) => c.name).join(', ')}`.slice(0, 100),
        kind: 'fix',
        acs: [],
        files: [],
        depends_on: [],
        tdd: { mode: 'required' },
        notes: path.relative(ctx.runDir, log),
        reason: `CI failed: ${text.split('\n').slice(0, 5).join(' ').slice(0, 300)}`,
        status: 'todo',
        attempts: 0,
        red: null,
        green: null,
        commit: null,
        retests: [],
        patches: [],
        ci_round: round,
        needs_files: true,
      });
      throw failed(`CI failed (round ${round} of ${LIMITS.ciRounds}); fix task T${num} added, set its files with "build.mjs task-files T${num} --file <path>" (log ${log})`);
    }
    if (Date.now() - start >= timeoutMs) throw envFail(`CI did not finish in ${Math.round(timeoutMs / 60000)} minutes`);
    await sleep(intervalMs);
  }
}

export function ciOptions(flags) {
  const intervalMs = process.env.BUILD_CI_INTERVAL_MS
    ? Number(process.env.BUILD_CI_INTERVAL_MS)
    : flags['interval-seconds'] ? Number(flags['interval-seconds']) * 1000 : 30000;
  const minutes = flags['timeout-minutes'] ? Number(flags['timeout-minutes']) : LIMITS.ciWaitMinutes;
  if (!(intervalMs >= 0) || !(minutes > 0)) throw usage('bad --interval-seconds or --timeout-minutes');
  return { intervalMs, timeoutMs: minutes * 60000 };
}

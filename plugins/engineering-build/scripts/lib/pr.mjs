// PR fields, body, lint and creation (feature_draft_pr.md).
import fs from 'node:fs';
import path from 'node:path';
import {
  branchOk, changedFiles, envFail, failed, gh, git, needs, sh, usage, writeJson,
} from './common.mjs';
import { readLog } from '../decision-log.mjs';
import { requireGuardrails, requireNoOpenQuestions } from './ledger.mjs';
import { diffFiles, headOf, traceCheck } from './trace.mjs';

export const CI_PHRASES = ['CI covers', 'CI will cover', 'CI checks this', 'covered by CI', 'CI verifies', 'CI tests this'];
export const FOOTER = '🤖 Generated with [Claude Code](https://claude.com/claude-code)';
const MARK = '<!-- factory:build-evidence';
const LIMITS = { summaryChars: 400, summarySentences: 3, reviewItems: 5, bodyChars: 6000, blockBytes: 8192 };

const sentences = (s) => s.split(/(?<=[.!?])\s+/).map((x) => x.trim()).filter(Boolean);
const PATHLIKE = /(?:[\w.-]+\/)+[\w.-]+\.\w+|\b[\w-]+\.(?:mjs|cjs|js|ts|tsx|jsx|json|md|py|yml|yaml)\b/;

/** Errors for the two AI fields. */
export function fieldErrors(f) {
  const errs = [];
  if (!f || typeof f !== 'object') return ['fields must be an object'];
  const s = f.summary;
  if (typeof s !== 'string' || !s.trim()) errs.push('summary is required');
  else {
    if (sentences(s).length > LIMITS.summarySentences) errs.push(`summary has more than ${LIMITS.summarySentences} sentences`);
    if (s.length > LIMITS.summaryChars) errs.push(`summary is over ${LIMITS.summaryChars} characters`);
    if (PATHLIKE.test(s)) errs.push('summary holds a file path');
    if (/\bT\d+\b/.test(s)) errs.push('summary holds a task id');
    if (s.includes('`')) errs.push('summary holds a backtick command');
  }
  const r = f.review_first;
  if (!Array.isArray(r)) errs.push('review_first must be an array');
  else {
    if (r.length > LIMITS.reviewItems) errs.push(`review_first has more than ${LIMITS.reviewItems} items`);
    r.forEach((it, i) => {
      if (!it || typeof it.file !== 'string' || !it.file || !Number.isInteger(it.line) || it.line < 1) errs.push(`review_first item ${i + 1} needs a file and a line`);
      if (!it || typeof it.why !== 'string' || !it.why.trim() || sentences(it.why).length > 1) errs.push(`review_first item ${i + 1} needs one sentence on why`);
    });
  }
  return errs;
}

export function writeFields(runDir, f) {
  const errs = fieldErrors(f);
  if (errs.length) throw usage(`pr-fields invalid:\n${errs.join('\n')}`);
  writeJson(path.join(runDir, 'pr-fields.json'), { summary: f.summary.trim(), review_first: f.review_first });
  return { ok: true };
}

const esc = (s) => String(s).replace(/\|/g, '\\|').replace(/\n/g, ' ');

function proofTable(rows) {
  if (!rows.length) return '';
  return ['| AC | Criterion | Test | Commit |', '|---|---|---|---|', ...rows].join('\n');
}

export function buildBody({ L, ctx, ev, entries, fields, gate, head }) {
  const lines = [];
  lines.push(`Closes #${ctx.issue}`, '', '## Summary', '', fields.summary, '', '## Review first', '');
  lines.push(...(fields.review_first.length ? fields.review_first.map((i) => `- ${i.file}:${i.line} - ${i.why.trim()}`) : ['None']));
  lines.push('', '## Differences from ticket', '');
  const diffs = [];
  for (const e of entries) {
    if (e.ticketDelta) diffs.push(`- ${e.id} ${e.title}: ${e.ticketDelta}`);
    if (e.outOfRepo) diffs.push(`- ${e.id} ${e.title}: change outside this repo: ${e.outOfRepo}`);
  }
  lines.push(...(diffs.length ? diffs : ['None']));
  lines.push('', '## Decisions to check', '');
  const check = entries.filter((e) => e.source === 'inferred-from-code' || e.source === 'engineer');
  const fromSpec = entries.filter((e) => e.source === 'spec').length;
  for (const e of check) lines.push(`- ${e.id} ${e.title}: ${e.ruling} (source ${e.source}). Cost if wrong: ${e.costIfWrong}`);
  if (!check.length) lines.push('None');
  lines.push('', `${fromSpec} decision(s) came from the spec and are not listed.`);
  const warn = L.warnings || [];
  if (warn.length) lines.push('', '## Warnings', '', ...warn.map((w) => `- ${w}`));
  lines.push('', '## Acceptance criteria proof', '');
  const row = (a) => `| ${a.id} | ${esc(a.text)} | ${esc(a.test_names[0] || '')} | ${a.commit ? a.commit.slice(0, 7) : ''} |`;
  const unproven = ev.acs.filter((a) => a.verdict !== 'proven');
  const proven = ev.acs.filter((a) => a.verdict === 'proven');
  const exempt = ev.tasks.filter((t) => t.tdd.mode === 'exempt');
  if (unproven.length) lines.push('Unproven:', '', proofTable(unproven.map(row)), '');
  if (exempt.length) lines.push('Exempt from red/green:', '', ...exempt.map((t) => `- ${t.id} exempt: ${t.tdd.reason}`), '');
  const noAc = ev.tasks.filter((t) => !t.acs.length);
  if (noAc.length) lines.push('Work without an AC:', '', ...noAc.map((t) => `- ${t.id} (${t.kind}): ${t.reason}`), '');
  const rt = L.tasks.filter((t) => (t.retests || []).length);
  if (rt.length) lines.push('Retests:', '', ...rt.map((t) => `- ${t.id} x${t.retests.length}: ${t.retests.map((r) => r.reason).join('; ')}`), '');
  lines.push(`<details><summary>${proven.length} proven</summary>`, '', proofTable(proven.map(row)), '', '</details>', '');
  const block = {
    head_sha: gate ? gate.head_sha : head,
    spec_hash: ev.spec_hash,
    acs: ev.acs.map((a) => ({ id: a.id, verdict: a.verdict })),
    exempt: exempt.map((t) => ({ task: t.id, reason: t.tdd.reason })),
    retests: Object.fromEntries(rt.map((t) => [t.id, t.retests.length])),
    warnings: warn,
    humanAttention: gate ? gate.humanAttention || [] : [],
  };
  lines.push(`${MARK} ${JSON.stringify(block).replace(/>/g, '\\u003e')} -->`, '', FOOTER, '');
  return lines.join('\n');
}

const section = (body, heading) => {
  const m = new RegExp(`^## ${heading}\\n([\\s\\S]*?)(?=^## |^<!-- factory|^<details|$(?![\\s\\S]))`, 'm').exec(body);
  return m ? m[1] : null;
};

/** Lint a body. Returns a list of problems. */
export function lintBody(body, env) {
  const p = [];
  const first = body.split('\n')[0];
  if (!/^Closes #\d+$/.test(first)) p.push('"Closes #<n>" is not the first line');
  else if (env.issue && first !== `Closes #${env.issue}`) p.push(`first line should be "Closes #${env.issue}"`);
  const required = ['Summary', 'Review first', 'Differences from ticket', 'Decisions to check', 'Acceptance criteria proof'];
  if ((env.warnings || []).length) required.splice(4, 0, 'Warnings');
  for (const h of required) if (!new RegExp(`^## ${h}$`, 'm').test(body)) p.push(`missing part "## ${h}"`);
  if (!body.includes(FOOTER)) p.push('missing the Generated with Claude Code footer');
  const bm = /<!-- factory:build-evidence (\{[\s\S]*?\}) -->/.exec(body);
  let block = null;
  if (!bm) p.push('missing the factory:build-evidence block');
  else {
    if (Buffer.byteLength(bm[0]) > LIMITS.blockBytes) p.push('the evidence block is over 8 kilobytes');
    try {
      block = JSON.parse(bm[1]);
    } catch {
      p.push('the evidence block is not valid JSON');
    }
  }
  if (block) {
    if (!('head_sha' in block) || !('humanAttention' in block)) p.push('the evidence block lacks head_sha or humanAttention');
    if (block.head_sha !== env.head) p.push(`the block head_sha ${String(block.head_sha).slice(0, 7)} differs from HEAD ${env.head.slice(0, 7)}`);
    if (env.gate) {
      if (block.head_sha !== env.gate.head_sha) p.push('head_sha in the block differs from guardrails-result.json');
      if (JSON.stringify(block.humanAttention) !== JSON.stringify(env.gate.humanAttention || [])) p.push('humanAttention in the block differs from guardrails-result.json');
    }
  }
  let outside = body.replace(/<!-- factory:build-evidence[\s\S]*?-->/, '');
  const proof = /^## Acceptance criteria proof\n[\s\S]*$/m.exec(outside);
  if (proof) outside = outside.replace(proof[0], '');
  if (outside.length > LIMITS.bodyChars) p.push(`the body is ${outside.length} characters outside the proof table and block; the limit is ${LIMITS.bodyChars}`);
  const summary = (section(body, 'Summary') || '').trim();
  const sErrs = fieldErrors({ summary, review_first: [] });
  p.push(...sErrs.filter((e) => e.startsWith('summary')));
  const items = (section(body, 'Review first') || '').split('\n').filter((l) => l.startsWith('- '));
  if (items.length > LIMITS.reviewItems) p.push(`Review first has ${items.length} items; the limit is ${LIMITS.reviewItems}`);
  for (const it of items) {
    const m = /^- (\S+):(\d+) - (.+)$/.exec(it);
    if (!m) p.push(`Review first item has no file and line: ${it}`);
    else if (env.diff && !env.diff.includes(m[1])) p.push(`Review first item cites ${m[1]}, which is not in the diff`);
  }
  const diffsDecisions = (section(body, 'Differences from ticket') || '') + (section(body, 'Decisions to check') || '');
  for (const e of env.entries || []) {
    if (e.outOfRepo && !diffsDecisions.includes(e.id)) p.push(`${e.id} marks a change outside the repo and the body does not mention it`);
  }
  for (const s of sentences(outside.replace(/\n/g, ' '))) {
    if (CI_PHRASES.some((ph) => s.toLowerCase().includes(ph.toLowerCase())) && /AC-\d+/.test(s)) p.push(`unproven CI claim: ${s.slice(0, 80)}`);
  }
  for (const h of ['Not verified', 'Merge risk']) if (new RegExp(`^## ${h}`, 'mi').test(body)) p.push(`the body holds a "${h}" section`);
  if (/\b(sonnet|opus|haiku)\b/i.test(outside)) p.push('the body names a model');
  return p;
}

export function readGate(runDir) {
  const gp = path.join(runDir, 'guardrails-result.json');
  return fs.existsSync(gp) ? JSON.parse(fs.readFileSync(gp, 'utf8')) : null;
}

function inputs(L, ctx) {
  const fp = path.join(ctx.runDir, 'pr-fields.json');
  if (!fs.existsSync(fp)) throw failed('no pr-fields.json: run "build.mjs pr-fields" first');
  const ep = path.join(ctx.runDir, 'evidence.json');
  if (!fs.existsSync(ep)) throw failed('no evidence.json: run "build.mjs verify" first');
  return {
    fields: JSON.parse(fs.readFileSync(fp, 'utf8')),
    ev: JSON.parse(fs.readFileSync(ep, 'utf8')),
    entries: readLog(path.join(ctx.runDir, 'decision-log.md')),
  };
}

/** pr-lint: build a body (or take --body) and lint it. */
export function prLint(L, ctx, bodyFile) {
  const head = headOf(ctx.worktree);
  const { fields, ev, entries } = inputs(L, ctx);
  const gate = readGate(ctx.runDir);
  let body;
  if (bodyFile) body = fs.readFileSync(bodyFile, 'utf8');
  else {
    body = buildBody({ L, ctx, ev, entries, fields, gate, head });
    fs.writeFileSync(path.join(ctx.runDir, 'pr-body.md'), body);
  }
  let diff = null;
  try {
    diff = diffFiles(ctx.worktree, ctx.base).files;
  } catch {
    diff = null;
  }
  const problems = lintBody(body, { head, gate, entries, issue: ctx.issue, warnings: L.warnings, diff });
  if (problems.length) throw failed(`pr-lint found ${problems.length} problem(s):\n${problems.join('\n')}`);
  return { ok: true, body: path.join(ctx.runDir, 'pr-body.md') };
}

function runGate(L, ctx, cfg) {
  const tier = (cfg.gate && cfg.gate.beforeDraftPr) || 'full';
  const runner = path.join(ctx.worktree, 'scripts', 'guardrails', 'guardrails.mjs');
  if (!fs.existsSync(runner)) throw needs('the guardrails runner is missing', ['run /guardrails:install']);
  const out = path.join(ctx.runDir, 'guardrails-result.json');
  fs.rmSync(out, { force: true });
  const r = sh('node', [runner, 'gate', tier, '--json', '--out', out, '--base', `origin/${ctx.base}`], { cwd: ctx.worktree });
  const tail = (r.stderr || r.stdout).trim().slice(-800);
  if (r.status === 1) throw failed(`guardrails gate ${tier} failed`);
  if (r.status === 3) throw needs(`guardrails gate ${tier} needs a person`, [`The guardrails gate needs you: ${tail || 'run /guardrails:install'}`]);
  if (r.status === 2) throw usage(`guardrails gate ${tier} config error: ${tail}`);
  if (r.status !== 0) throw envFail(`guardrails gate ${tier} exited ${r.status}: ${tail}`);
  const g = readGate(ctx.runDir);
  if (!g) throw envFail('the gate wrote no result file');
  if (g.head_sha !== headOf(ctx.worktree)) throw failed(`the gate result head_sha ${g.head_sha} is not HEAD`);
  return g;
}

export function prCreate(L, ctx) {
  if (!branchOk(ctx.branch || '')) throw usage(`branch "${ctx.branch}" is neither feature/<KEY>-<slug> nor bugfix/<n>-<slug>`);
  const cur = git(ctx.worktree, 'rev-parse', '--abbrev-ref', 'HEAD').stdout.trim();
  if (cur === 'main' || cur === 'master') throw needs('the worktree is on the main branch', [`Switch the worktree to ${ctx.branch}`]);
  if (cur !== ctx.branch) throw needs(`the worktree is on ${cur}, not ${ctx.branch}`, [`Switch the worktree to ${ctx.branch}`]);
  const cfg = requireGuardrails(ctx.worktree);
  const dirty = changedFiles(ctx.worktree);
  if (dirty.length) throw needs('the working tree is dirty', [`Commit or remove these files, then re-run: ${dirty.join(', ')}`]);
  requireNoOpenQuestions(L, false);
  traceCheck(L, ctx);
  const cp = path.join(ctx.runDir, 'challenge.json');
  if (fs.existsSync(cp)) {
    const c = JSON.parse(fs.readFileSync(cp, 'utf8'));
    const open = c.findings.filter((f) => f.severity === 'block' && !c.applied.includes(f.id));
    if (open.length) throw failed(`unapplied block findings: ${open.map((f) => f.id).join(', ')}`);
  }
  if (!ctx.issue) throw usage('--issue is required for "Closes #<n>"');
  inputs(L, ctx);
  const auth = gh(ctx.worktree, ['auth', 'status']);
  if (auth.missing) throw envFail('gh is not installed');
  if (auth.status !== 0) throw envFail('gh is not signed in');

  const gate = runGate(L, ctx, cfg);
  const lint = prLint(L, ctx);
  const head = headOf(ctx.worktree);

  const list = gh(ctx.worktree, ['pr', 'list', '--head', ctx.branch, '--state', 'open', '--json', 'number,url,isDraft,headRefName']);
  if (list.status !== 0) throw envFail(`gh pr list failed: ${list.stderr.trim()}`);
  let existing = null;
  try {
    existing = JSON.parse(list.stdout || '[]').find((x) => x.headRefName === ctx.branch) || null;
  } catch {
    throw envFail('gh pr list returned invalid JSON');
  }
  let backToDraft = false;
  if (existing && !existing.isDraft) {
    const u = gh(ctx.worktree, ['pr', 'ready', '--undo', String(existing.number)]);
    if (u.status !== 0) throw envFail(`gh pr ready --undo failed: ${u.stderr.trim()}`);
    backToDraft = true;
  }
  const push = git(ctx.worktree, 'push', '-u', 'origin', ctx.branch);
  if (push.status !== 0) throw envFail(`git push was rejected or failed: ${(push.stderr || push.stdout).trim()}`);
  let number;
  let url;
  if (existing) {
    const e = gh(ctx.worktree, ['pr', 'edit', String(existing.number), '--body-file', lint.body]);
    if (e.status !== 0) throw envFail(`gh pr edit failed: ${e.stderr.trim()}`);
    if (backToDraft) {
      gh(ctx.worktree, ['pr', 'comment', String(existing.number), '--body', 'This PR went back to draft for a new build.']);
    }
    number = existing.number;
    url = existing.url;
  } else {
    const title = `${ctx.key || ctx.branch}: ${ctx.title || ctx.key || 'build'}`;
    const c = gh(ctx.worktree, ['pr', 'create', '--draft', '--title', title, '--body-file', lint.body, '--base', ctx.base, '--head', ctx.branch]);
    if (c.status !== 0) throw envFail(`gh pr create failed: ${c.stderr.trim()}`);
    url = (c.stdout.match(/https?:\/\/\S+/) || [''])[0];
    number = Number((/\/pull\/(\d+)/.exec(url) || [])[1]);
    if (!url || !number) throw envFail(`gh pr create printed no PR URL: ${c.stdout.trim()}`);
  }
  L.pr = { number, url, head_sha: head, gate_result_path: path.join(ctx.runDir, 'guardrails-result.json'), reused: !!existing, back_to_draft: backToDraft };
  return { number, url, head_sha: head, reused: !!existing, back_to_draft: backToDraft, gate: gate.exitCode };
}

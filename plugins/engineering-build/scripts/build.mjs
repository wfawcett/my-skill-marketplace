#!/usr/bin/env node
// build.mjs: the build driver. One subcommand at a time. It owns every gate,
// every file path and every state change. Exit codes follow behavior/TARGET.md:
//   0 ok, 1 failed, 2 bad arguments or invalid file, 3 a person must act,
//   4 environment or external failure.
// A result file (run-result/1) is written for exit 1, 3 and 4.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { addEntry, checkLog, mapDesignSource } from './decision-log.mjs';
import { challengeApply, challengeWrite } from './lib/challenge.mjs';
import { ciOptions, ciWait } from './lib/ciwait.mjs';
import {
  EXIT, Fail, asList, branchOk, changedFiles, failed, fileHash, git, gitOk, isPrimaryCheckout, needs, nowIso, parseArgs, readStdin, say, usage,
} from './lib/common.mjs';
import {
  getTask, loadLedger, ctxOf, normTestCmd, requireGuardrails, requireNoOpenQuestions, resolveRunDir, saveLedger, questionStrings,
} from './lib/ledger.mjs';
import { answer, ask, parsePlanInput, planCheck, planWrite, reportBlocked } from './lib/plan.mjs';
import { prCreate, prLint, writeFields } from './lib/pr.mjs';
import { commit, discard, green, next, red, retest } from './lib/rgr.mjs';
import { parseSpec } from './lib/spec.mjs';
import { trace, traceCheck, verify } from './lib/trace.mjs';
import { exitCodeFor, validateRunResult, writeRunResult } from './run-result.mjs';

const HELP = `build.mjs <command> [--run-dir <dir> | --issue <n>] [--worktree <path>] [--json]
init plan-write plan-check next red green retest commit discard status
ask answer report-blocked task-files verify trace challenge-write challenge-apply
pr-fields pr-lint pr ci-wait result`;

function hasTestsCheck(cfg) {
  const c = cfg.checks;
  if (Array.isArray(c)) return c.some((x) => x === 'tests' || (x && (x.id === 'tests' || x.name === 'tests')));
  return !!(c && typeof c === 'object' && 'tests' in c);
}

function hooksActive(wt) {
  const r = git(wt, 'config', '--get', 'core.hooksPath');
  const dir = r.status === 0 && r.stdout.trim()
    ? path.resolve(wt, r.stdout.trim())
    : path.join(gitOk(wt, 'rev-parse', '--path-format=absolute', '--git-common-dir'), 'hooks');
  return fs.existsSync(path.join(dir, 'pre-commit'));
}

function init(flags, runDir) {
  const wt = path.resolve(String(flags.worktree || process.cwd()));
  for (const k of ['spec', 'product-spec', 'branch']) if (!flags[k] || flags[k] === true) throw usage(`--${k} is required`);
  const spec = path.resolve(String(flags.spec));
  const product = path.resolve(String(flags['product-spec']));
  if (!fs.existsSync(spec)) throw usage(`the spec file does not exist: ${spec}`);
  if (!fs.existsSync(product)) throw usage(`the product spec file does not exist: ${product}`);
  const branch = String(flags.branch);
  if (!branchOk(branch)) throw usage(`branch "${branch}" is neither feature/<KEY>-<slug> nor bugfix/<n>-<slug>`);
  fs.mkdirSync(runDir, { recursive: true });

  const lp = path.join(runDir, 'tasks.json');
  const specHash = fileHash(spec);
  if (fs.existsSync(lp)) {
    const old = JSON.parse(fs.readFileSync(lp, 'utf8'));
    if (old.spec_hash === specHash) return { data: { already: true }, text: 'init: already done' };
    throw needs('the spec changed since init', ['The spec file changed after init. Start a fresh run folder or restore the spec.']);
  }

  const cur = gitOk(wt, 'rev-parse', '--abbrev-ref', 'HEAD');
  if (cur === 'main' || cur === 'master' || cur.startsWith('design/')) throw needs(`the worktree is on ${cur}`, [`Switch the worktree to ${branch}. Build never runs on ${cur}.`]);
  if (isPrimaryCheckout(wt)) throw needs('the worktree is the primary checkout', [`Make a git worktree for ${branch} and run build there.`]);
  if (cur !== branch) throw needs(`the worktree is on ${cur}, not ${branch}`, [`Switch the worktree to ${branch}.`]);
  const dirty = changedFiles(wt);
  if (dirty.length) throw needs('the worktree has uncommitted changes', [`Commit or remove these files, then re-run: ${dirty.join(', ')}`]);

  const cfg = requireGuardrails(wt);
  if (hasTestsCheck(cfg) && !(cfg.gate && cfg.gate.test)) throw usage('guardrails.json defines a tests check but gate.test is missing');
  if (!hooksActive(wt)) {
    throw needs('the husky pre-commit hook is not active in this worktree', [
      'The git hooks are not installed in this worktree. Run /guardrails:install, then run "npm install" (husky prepare) in the worktree so core.hooksPath points at the hooks.',
    ]);
  }
  const testCmd = normTestCmd(cfg);

  const parsed = parseSpec(fs.readFileSync(spec, 'utf8'));
  const qs = [];
  for (const h of parsed.missing) qs.push(`The spec lacks the section "${h}" that the design contract requires.`);
  for (const d of parsed.unknownRows) qs.push(`Design decision "${d.decision}" has source "unknown" (section Important decisions). Give a ruling.`);
  for (const d of parsed.badSourceRows) qs.push(`Design decision "${d.decision}" has source "${d.designSource}", which is not a known source value.`);
  if (!parsed.missing.includes('### Acceptance criteria this repo must satisfy') && !parsed.acs.length) qs.push('The acceptance criteria table has no rows.');
  for (const a of parsed.emptyTestNames) qs.push(`${a.id} "${a.text}" has no test name. Ask design for a test name for that row.`);
  for (const f of parsed.followups) if (!f.assumption) qs.push(`Non-blocker follow-up has no default assumption: ${f.text}`);
  if (qs.length) throw needs('the spec fails the design contract check', qs);

  const log = path.join(runDir, 'decision-log.md');
  const have = new Set();
  for (const e of (fs.existsSync(log) ? fs.readFileSync(log, 'utf8') : '').matchAll(/^## D-\d+ \S+ init (.*)$/gm)) have.add(e[1]);
  let seeded = 0;
  const seed = (title, source, ruling, why) => {
    if (have.has(title)) return;
    addEntry(log, { step: 'init', source, title, ruling, why, costIfWrong: 'not stated in the spec' });
    seeded++;
  };
  for (const d of parsed.decisions) {
    seed(d.decision.slice(0, 80), mapDesignSource(d.designSource), d.decision, d.evidence || 'see the spec');
  }
  for (const f of parsed.followups) {
    seed(`Non-blocker default: ${f.text.slice(0, 60)}`, 'spec', f.assumption, 'The spec lists this open Non-blocker with a default assumption.');
  }

  const L = {
    version: 1,
    created: nowIso(),
    ctx: {
      worktree: wt,
      branch,
      base: String(flags.base || 'main'),
      issue: flags.issue ? String(flags.issue) : undefined,
      key: flags.key ? String(flags.key) : undefined,
      title: flags.title ? String(flags.title) : undefined,
      spec,
      productSpec: product,
    },
    spec_hash: specHash,
    product_hash: fileHash(product),
    test_cmd: testCmd,
    globs: {
      ...(cfg.gate && cfg.gate.testGlobs ? { test: cfg.gate.testGlobs } : {}),
      ...(cfg.gate && cfg.gate.docGlobs ? { docs: cfg.gate.docGlobs } : {}),
      ...(cfg.gate && cfg.gate.configGlobs ? { config: cfg.gate.configGlobs } : {}),
    },
    acs: parsed.acs,
    tasks: [],
    questions: [],
    warnings: [],
    plan_failures: 0,
    challenge_rounds: 0,
    ci_rounds: 0,
  };
  saveLedger(runDir, L);
  return { data: { acs: parsed.acs.length, seeded, test_cmd: testCmd }, text: `init: ${parsed.acs.length} ACs, ${seeded} decision log entries seeded` };
}

function statusOf(L, ctx) {
  const ep = path.join(ctx.runDir, 'evidence.json');
  const ev = fs.existsSync(ep) ? JSON.parse(fs.readFileSync(ep, 'utf8')) : null;
  const acs = L.acs.map((a) => ({ id: a.id, text: a.text, proof: ev ? (ev.acs.find((x) => x.id === a.id) || {}).verdict || 'unknown' : 'not traced' }));
  return {
    tasks: L.tasks.map((t) => ({ id: t.id, title: t.title, status: t.status, attempts: t.attempts })),
    acs,
    questions: questionStrings(L),
    warnings: L.warnings || [],
    pr: L.pr || null,
  };
}

async function dispatch(cmd, _, flags, runDir) {
  if (cmd === 'init') return init(flags, runDir);
  const L = loadLedger(runDir);
  const ctx = ctxOf(flags, L, runDir);
  const save = () => saveLedger(runDir, L);
  const logFile = path.join(runDir, 'decision-log.md');
  try {
    switch (cmd) {
      case 'status': {
        const s = statusOf(L, ctx);
        const text = [
          ...s.tasks.map((t) => `${t.id} ${t.status} attempts=${t.attempts} ${t.title}`),
          ...s.acs.map((a) => `${a.id} ${a.proof} ${a.text}`),
          ...s.questions.map((q) => `question: ${q}`),
          ...s.warnings.map((w) => `warning: ${w}`),
        ].join('\n');
        return { data: s, text };
      }
      case 'plan-write': {
        let text;
        if (flags.stdin) text = readStdin();
        else if (typeof flags.file === 'string') text = fs.readFileSync(flags.file, 'utf8');
        else throw usage('plan-write needs --stdin or --file');
        const r = planWrite(L, parsePlanInput(text), { replace: typeof flags.replace === 'string' ? flags.replace : undefined });
        return { data: r, text: `plan-write: ${JSON.stringify(r)}` };
      }
      case 'plan-check': {
        const r = planCheck(L, ctx);
        return { data: r, text: `plan-check: ok, ${r.tasks} tasks${r.warnings.length ? ', warnings: ' + r.warnings.join(', ') : ''}` };
      }
      case 'next': {
        const r = next(L);
        if (r.none) return { data: r, text: 'none left' };
        return { data: r, text: `${r.task.id}: ${r.task.title}${r.split ? ' (split)' : ''}${r.failure ? '\nlast failure: ' + r.failure : ''}` };
      }
      case 'red': {
        const r = red(L, ctx, _[1]);
        return { data: r, text: `${_[1]} red${r.already ? ' (already done)' : ''}` };
      }
      case 'green': {
        const r = green(L, ctx, _[1], { refactor: !!flags.refactor });
        return { data: r, text: `${_[1]} green${r.already ? ' (already done)' : ''}` };
      }
      case 'retest': {
        const r = retest(L, ctx, _[1], flags.reason);
        return { data: r, text: `${_[1]} back to todo for a new red` };
      }
      case 'commit': {
        const r = commit(L, ctx, _[1]);
        return { data: r, text: `${_[1]} committed ${String(r.sha).slice(0, 7)}${r.already ? ' (already done)' : ''}` };
      }
      case 'discard': {
        const r = discard(L, ctx, _[1], flags.reason);
        return { data: r, text: `${_[1]} discarded, patch saved to ${r.patch}` };
      }
      case 'ask':
        return ask(L, flags.question, flags.ref);
      case 'answer': {
        const r = answer(L, _[1], flags.text, logFile);
        return { data: r, text: r.already ? `${_[1]} already answered` : `${_[1]} answered, logged as ${r.decision}` };
      }
      case 'report-blocked':
        return reportBlocked(L, _[1], flags.reason);
      case 'task-files': {
        const t = getTask(L, _[1]);
        if (t.status !== 'todo') throw failed(`${t.id} is ${t.status}; files can only change on a todo task`);
        const files = asList(flags.file).filter((f) => typeof f === 'string');
        if (!files.length) throw usage('task-files needs --file <path>');
        t.files = files.map((f) => f.replace(/^\.\//, ''));
        delete t.needs_files;
        return { data: { id: t.id, files: t.files }, text: `${t.id} files set` };
      }
      case 'verify': {
        const r = verify(L, ctx);
        return { data: r, text: `verify: ok at ${r.head.slice(0, 7)}, ${r.tests} tests, all ACs proven` };
      }
      case 'trace': {
        if (flags.check) {
          const r = traceCheck(L, ctx);
          return { data: r, text: `trace --check: ${r.acs} ACs proven` };
        }
        const ev = trace(L, ctx);
        return { data: { acs: ev.acs.map((a) => ({ id: a.id, verdict: a.verdict })) }, text: ev.acs.map((a) => `${a.id} ${a.verdict}`).join('\n') };
      }
      case 'challenge-write': {
        const r = challengeWrite(L, ctx, JSON.parse(flags.stdin ? readStdin() || 'null' : fs.readFileSync(String(flags.file), 'utf8')));
        return { data: r, text: `challenge round ${r.round}: ${r.findings} findings` };
      }
      case 'challenge-apply': {
        const r = challengeApply(L, ctx);
        return { data: r, text: `challenge-apply: ${r.added.length} tasks added, ${r.questions} questions` };
      }
      case 'pr-fields': {
        let text;
        if (flags.stdin) text = readStdin();
        else if (typeof flags.file === 'string') text = fs.readFileSync(flags.file, 'utf8');
        else throw usage('pr-fields needs --stdin or --file');
        let j;
        try {
          j = JSON.parse(text);
        } catch (e) {
          throw usage(`pr fields JSON is invalid: ${e.message}`);
        }
        const r = writeFields(runDir, j);
        return { data: r, text: 'pr-fields: ok' };
      }
      case 'pr-lint': {
        const r = prLint(L, ctx, typeof flags.body === 'string' ? flags.body : null);
        return { data: r, text: 'pr-lint: ok' };
      }
      case 'pr': {
        const r = prCreate(L, ctx);
        return { data: r, text: `PR #${r.number} ${r.url}${r.back_to_draft ? ' (back to draft)' : ''}` };
      }
      case 'ci-wait': {
        const r = await ciWait(L, ctx, ciOptions(flags));
        return { data: r, text: `ci-wait: ${r.result}` };
      }
      case 'result': {
        if (typeof flags.status === 'string') {
          const o = writeRunResult(runDir, {
            status: flags.status,
            questions: asList(flags.question).filter((q) => typeof q === 'string'),
            reason: typeof flags.reason === 'string' ? flags.reason : null,
            failure_kind: flags['failure-kind'],
          });
          const code = exitCodeFor(o);
          if (code) throw new FinalResult(code, o);
          return { data: o, text: 'result written' };
        }
        const blocked = L.tasks.filter((t) => t.status === 'blocked');
        if (blocked.length || (L.questions || []).length) {
          throw needs('the run needs a person', [...blocked.map((t) => `${t.id} (${t.title}) is blocked: ${t.last_failure || ''}`), ...questionStrings(L)]);
        }
        const rp = path.join(runDir, 'run-result.json');
        if (!fs.existsSync(rp)) throw failed('no run-result.json: the run has not finished');
        const o = JSON.parse(fs.readFileSync(rp, 'utf8'));
        const errs = validateRunResult(o);
        if (errs.length) throw usage(errs.join('; '));
        return { data: o, text: `run-result: ${o.status}` };
      }
      default:
        throw usage(`unknown command "${cmd}"\n${HELP}`);
    }
  } finally {
    save();
  }
}

class FinalResult extends Error {
  constructor(code, obj) {
    super('result');
    this.code = code;
    this.obj = obj;
  }
}

export async function main(argv) {
  const { _, flags } = parseArgs(argv);
  const cmd = _[0];
  const json = !!flags.json;
  const out = (data, text) => {
    if (json) process.stdout.write(JSON.stringify({ ok: true, ...data }) + '\n');
    else if (text) process.stdout.write(text + '\n');
  };
  if (!cmd || cmd === 'help' || flags.help) {
    process.stdout.write(HELP + '\n');
    return cmd ? 0 : 2;
  }
  let runDir = null;
  try {
    runDir = resolveRunDir(flags);
    const r = await dispatch(cmd, _, flags, runDir);
    if (json && r.text) say(r.text);
    out(r.data || {}, r.text);
    return 0;
  } catch (e) {
    let code;
    let message;
    let questions;
    if (e instanceof FinalResult) {
      code = e.code;
      message = e.obj.reason || e.obj.status;
      questions = e.obj.questions;
      if (json) process.stdout.write(JSON.stringify({ ok: false, exit: code, ...e.obj }) + '\n');
      return code;
    }
    if (e instanceof Fail) {
      code = e.code;
      message = e.message;
      questions = e.questions;
    } else {
      code = EXIT.FAILED;
      message = `the driver crashed: ${e && e.stack ? e.stack : e}`;
    }
    say(message);
    if (runDir && cmd !== 'status' && code !== EXIT.USAGE) {
      try {
        if (code === EXIT.NEEDS) writeRunResult(runDir, { status: 'needs-input', questions: questions || [message], reason: message });
        else writeRunResult(runDir, { status: 'failed', reason: message, failure_kind: code === EXIT.ENV ? 'environment' : 'code' });
      } catch (w) {
        say(`could not write run-result.json: ${w.message}`);
      }
    }
    if (json) process.stdout.write(JSON.stringify({ ok: false, exit: code, message, questions: questions || [] }) + '\n');
    return code;
  }
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then((c) => process.exit(c));
}

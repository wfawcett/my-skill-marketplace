// tasks.json: the one task ledger. Only build.mjs writes it.
import fs from 'node:fs';
import path from 'node:path';
import { DEFAULT_GLOBS, failed, needs, primaryCheckout, readJson, usage, writeJson } from './common.mjs';

export const STATUSES = ['todo', 'red', 'green', 'committed', 'blocked', 'replaced'];
export const LIMITS = { taskAttempts: 3, challengeRounds: 2, ciRounds: 2, ciWaitMinutes: 30, largePlan: 12, bodyChars: 6000 };

export function resolveRunDir(flags, cwd = process.cwd()) {
  if (flags['run-dir']) return path.resolve(String(flags['run-dir']));
  if (flags.issue) {
    const wt = path.resolve(String(flags.worktree || cwd));
    return path.join(primaryCheckout(wt), '.tmp', 'factory', String(flags.issue), 'implement');
  }
  throw usage('one of --run-dir or --issue is required');
}

export const ledgerPath = (runDir) => path.join(runDir, 'tasks.json');

export function loadLedger(runDir) {
  const p = ledgerPath(runDir);
  if (!fs.existsSync(p)) throw usage(`no tasks.json in ${runDir}: run "build.mjs init" first`);
  return readJson(p);
}
export const saveLedger = (runDir, L) => writeJson(ledgerPath(runDir), L);

/** Context: ledger values with flag overrides. */
export function ctxOf(flags, L, runDir) {
  const c = { ...(L ? L.ctx : {}) };
  for (const [f, k] of [
    ['worktree', 'worktree'],
    ['branch', 'branch'],
    ['base', 'base'],
    ['issue', 'issue'],
    ['key', 'key'],
    ['spec', 'spec'],
    ['product-spec', 'productSpec'],
    ['title', 'title'],
  ]) {
    if (flags[f] !== undefined && flags[f] !== true) c[k] = String(flags[f]);
  }
  c.runDir = runDir;
  c.worktree = path.resolve(c.worktree || process.cwd());
  c.base = c.base || 'main';
  return c;
}

export function globsOf(L) {
  return { ...DEFAULT_GLOBS, ...(L.globs || {}) };
}

export function getTask(L, id) {
  const t = L.tasks.find((x) => x.id === id);
  if (!t) throw usage(`no task ${id} in tasks.json`);
  return t;
}

export function addQuestion(L, { text, ref = '', blocking = true, origin = 'build' }) {
  L.questions = L.questions || [];
  L.qseq = (L.qseq || 0) + 1;
  const q = { id: `Q${L.qseq}`, text, ref, blocking, origin };
  L.questions.push(q);
  return q;
}

export const questionStrings = (L) => (L.questions || []).map((q) => (q.ref ? `${q.text} (${q.ref})` : q.text));

/** Exit 3 while a question is open. blockingOnly is true for "next". */
export function requireNoOpenQuestions(L, blockingOnly = false) {
  const open = (L.questions || []).filter((q) => (blockingOnly ? q.blocking : true));
  if (open.length) throw needs(`${open.length} open question(s)`, open.map((q) => (q.ref ? `${q.text} (${q.ref})` : q.text)));
}

export function requireGuardrails(worktree) {
  const p = path.join(worktree, 'guardrails.json');
  if (!fs.existsSync(p)) throw needs('guardrails.json is missing', ['run /guardrails:install']);
  return readJson(p);
}

export function normTestCmd(g) {
  const t = g && g.gate && g.gate.test;
  if (!t) return null;
  if (typeof t === 'string') return [t.trim().split(/\s+/)];
  if (Array.isArray(t) && t.every((x) => typeof x === 'string')) return [t];
  if (Array.isArray(t) && t.every((x) => Array.isArray(x))) return t;
  throw usage('gate.test must be an array of argv arrays');
}

export function testCmdOf(L) {
  if (!L.test_cmd) throw failed('no test command recorded: guardrails.json has no gate.test');
  return L.test_cmd;
}

export function taskStatusLine(t) {
  return `${t.id} ${t.status} attempts=${t.attempts} ${t.title}`;
}

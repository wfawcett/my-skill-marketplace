// Plan step: plan-write, plan-check, ask, answer, report-blocked
// (feature_technical_task_list.md, feature_run_build_tasks.md).
import path from 'node:path';
import { addEntry } from '../decision-log.mjs';
import { failed, needs, usage } from './common.mjs';
import { LIMITS, addQuestion, getTask, questionStrings } from './ledger.mjs';

export const KINDS = ['feature', 'chore', 'fix', 'refactor'];
export const EXEMPT_REASONS = ['docs', 'config', 'delete-dead-code'];

/** Validate and normalize one planner task. Returns { task, errors }. */
export function normalizeTask(raw, i = 0) {
  const errors = [];
  const at = `task ${raw && raw.id ? raw.id : '#' + (i + 1)}`;
  const o = raw && typeof raw === 'object' ? raw : {};
  if (typeof o.id !== 'string' || !/^[A-Za-z0-9_-]+$/.test(o.id)) errors.push(`${at}: id must be a string like "T1"`);
  if (typeof o.title !== 'string' || !o.title.trim() || /\n/.test(o.title)) errors.push(`${at}: title must be one line`);
  if (!KINDS.includes(o.kind)) errors.push(`${at}: kind must be one of ${KINDS.join(', ')}`);
  for (const k of ['acs', 'files', 'depends_on']) {
    if (!Array.isArray(o[k]) || o[k].some((x) => typeof x !== 'string')) errors.push(`${at}: ${k} must be an array of strings`);
  }
  if (Array.isArray(o.files) && !o.files.length) errors.push(`${at}: files must name at least one path`);
  let tdd = null;
  if (o.tdd === 'required') tdd = { mode: 'required' };
  else if (o.tdd === 'exempt') tdd = { mode: 'exempt', reason: o.tdd_reason || o.reason_exempt };
  else if (o.tdd && typeof o.tdd === 'object' && ['required', 'exempt'].includes(o.tdd.mode)) tdd = { mode: o.tdd.mode, reason: o.tdd.reason };
  if (!tdd) errors.push(`${at}: tdd must be "required" or "exempt" with a reason`);
  if (typeof o.notes !== 'string') errors.push(`${at}: notes must be a string of path:line pointers`);
  if (errors.length) return { errors };
  return {
    errors,
    task: {
      id: o.id,
      title: o.title.trim(),
      kind: o.kind,
      acs: o.acs,
      files: o.files.map((f) => f.replace(/^\.\//, '')),
      depends_on: o.depends_on,
      tdd,
      notes: o.notes,
      reason: typeof o.reason === 'string' ? o.reason : '',
      status: 'todo',
      attempts: 0,
      red: null,
      green: null,
      commit: null,
      retests: [],
      patches: [],
    },
  };
}

export function parsePlanInput(text) {
  let j;
  try {
    j = JSON.parse(text);
  } catch (e) {
    throw usage(`plan JSON is invalid: ${e.message}`);
  }
  const arr = Array.isArray(j) ? j : j && j.tasks;
  if (!Array.isArray(arr) || !arr.length) throw usage('plan JSON needs a non-empty "tasks" array');
  const tasks = [];
  const errs = [];
  arr.forEach((r, i) => {
    const n = normalizeTask(r, i);
    if (n.errors.length) errs.push(...n.errors);
    else tasks.push(n.task);
  });
  if (errs.length) throw usage(`plan schema errors:\n${errs.join('\n')}`);
  const ids = new Set();
  for (const t of tasks) {
    if (ids.has(t.id)) throw usage(`duplicate task id ${t.id}`);
    ids.add(t.id);
  }
  return tasks;
}

export function planWrite(L, tasks, { replace } = {}) {
  if (replace) {
    const old = getTask(L, replace);
    if (old.no_split) throw failed(`${replace} is a piece of an earlier split and cannot be split again`);
    if (old.status === 'committed' || old.status === 'replaced') throw failed(`${replace} is ${old.status}`);
    if (!old.split && old.attempts < 2) throw failed(`${replace} has not been marked "split" by "next"`);
    const clash = tasks.filter((t) => L.tasks.some((x) => x.id === t.id));
    if (clash.length) throw failed(`piece ids already exist: ${clash.map((t) => t.id).join(', ')}`);
    const covered = new Set(tasks.flatMap((t) => t.acs));
    const lost = old.acs.filter((a) => !covered.has(a));
    if (lost.length) throw failed(`the pieces do not cover ${lost.join(', ')} of ${replace}`);
    const pieceIds = tasks.map((t) => t.id);
    for (const t of tasks) {
      t.no_split = true;
      t.split_of = replace;
      if (!t.depends_on.length) t.depends_on = [...old.depends_on];
    }
    old.status = 'replaced';
    old.replaced_by = pieceIds;
    for (const x of L.tasks) {
      if (x.depends_on.includes(replace)) x.depends_on = x.depends_on.flatMap((d) => (d === replace ? pieceIds : [d]));
    }
    L.tasks.push(...tasks);
    return { replaced: replace, added: pieceIds };
  }
  if (L.tasks.some((t) => t.status !== 'todo' || t.attempts > 0)) throw failed('work has started; use --replace <task> to split one task');
  L.tasks = tasks;
  return { written: tasks.map((t) => t.id) };
}

export function planCheckFailures(L, ctx) {
  const fails = [];
  const active = L.tasks.filter((t) => t.status !== 'replaced');
  if (!active.length) fails.push('the plan has no tasks');
  const ids = new Set(L.tasks.map((t) => t.id));
  const covered = new Set(active.flatMap((t) => t.acs));
  for (const ac of L.acs) if (!covered.has(ac.id)) fails.push(`${ac.id} is uncovered: no task lists it`);
  for (const t of active) {
    for (const a of t.acs) if (!L.acs.some((x) => x.id === a)) fails.push(`${t.id} names unknown ${a}`);
    if (!t.acs.length && t.kind === 'feature') fails.push(`${t.id} is unrequested: no AC and kind "feature"`);
    if (!t.acs.length && t.kind !== 'feature' && !String(t.reason || '').trim()) fails.push(`${t.id} (${t.kind}) needs a reason`);
    for (const d of t.depends_on) if (!ids.has(d)) fails.push(`${t.id} depends on unknown ${d}`);
    if (t.tdd.mode === 'exempt') {
      if (t.acs.length) fails.push(`${t.id} is exempt and carries an AC (${t.acs.join(', ')})`);
      if (!EXEMPT_REASONS.includes(t.tdd.reason)) {
        fails.push(`${t.id} has exempt reason "${t.tdd.reason}"; the only allowed reasons are ${EXEMPT_REASONS.join(', ')}`);
      }
    }
    for (const f of t.files) {
      const abs = path.resolve(ctx.worktree, f);
      if (path.isAbsolute(f) || !abs.startsWith(ctx.worktree + path.sep)) fails.push(`${t.id} file ${f} is outside the worktree`);
    }
  }
  // cycles
  const byId = new Map(L.tasks.map((t) => [t.id, t]));
  const state = new Map();
  const visit = (id, stack) => {
    if (state.get(id) === 2) return;
    if (state.get(id) === 1) {
      fails.push(`depends_on has a cycle: ${[...stack, id].join(' -> ')}`);
      return;
    }
    state.set(id, 1);
    for (const d of (byId.get(id) || { depends_on: [] }).depends_on) if (byId.has(d)) visit(d, [...stack, id]);
    state.set(id, 2);
  };
  for (const t of active) visit(t.id, []);
  // same file in two tasks needs a dependency path
  const reach = (from, to, seen = new Set()) => {
    if (seen.has(from)) return false;
    seen.add(from);
    const t = byId.get(from);
    if (!t) return false;
    return t.depends_on.some((d) => d === to || reach(d, to, seen));
  };
  for (let i = 0; i < active.length; i++) {
    for (let j = i + 1; j < active.length; j++) {
      const a = active[i];
      const b = active[j];
      if (a.status === 'committed' || b.status === 'committed') continue;
      const shared = a.files.filter((f) => b.files.includes(f));
      if (shared.length && !reach(a.id, b.id) && !reach(b.id, a.id)) fails.push(`${a.id} and ${b.id} both list ${shared.join(', ')} with no dependency between them`);
    }
  }
  return fails;
}

/** Throws exit 1 (twice) then exit 3 on the third failed check. */
export function planCheck(L, ctx) {
  const fails = planCheckFailures(L, ctx);
  if (fails.length) {
    L.plan_failures = (L.plan_failures || 0) + 1;
    if (L.plan_failures >= 3) throw needs('plan-check failed three times', fails.map((f) => `Plan check: ${f}`));
    throw failed(`plan-check failed (${L.plan_failures} of 3):\n${fails.join('\n')}`);
  }
  const active = L.tasks.filter((t) => t.status !== 'replaced');
  L.warnings = L.warnings || [];
  if (active.length > LIMITS.largePlan && !L.warnings.includes('large-plan')) L.warnings.push('large-plan');
  return { ok: true, tasks: active.length, warnings: L.warnings };
}

export function ask(L, text, ref, origin = 'planner') {
  if (!text || text === true) throw usage('ask needs --question <text>');
  const q = addQuestion(L, { text: String(text), ref: ref && ref !== true ? String(ref) : '', blocking: true, origin });
  throw needs(`question ${q.id} recorded`, questionStrings(L));
}

export function answer(L, qid, text, logFile) {
  if (!text || text === true) throw usage('answer needs --text <answer>');
  const i = (L.questions || []).findIndex((q) => q.id === qid);
  if (i < 0) {
    if ((L.answered || []).includes(qid)) return { id: qid, already: true };
    throw usage(`no open question ${qid}`);
  }
  const q = L.questions[i];
  const id = addEntry(logFile, {
    step: 'build',
    source: 'engineer',
    title: q.text.slice(0, 80),
    ruling: String(text),
    why: `A person answered the question: ${q.text}`,
    costIfWrong: 'not stated by the engineer',
  });
  L.questions.splice(i, 1);
  L.answered = [...(L.answered || []), qid];
  return { id: qid, decision: id };
}

export function reportBlocked(L, id, reason) {
  const t = getTask(L, id);
  if (!reason || reason === true) throw usage('report-blocked needs --reason <text>');
  t.status = 'blocked';
  t.last_failure = String(reason);
  throw needs(`${id} is blocked`, [`${id} (${t.title}) is blocked: ${reason}`]);
}

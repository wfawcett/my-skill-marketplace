// challenge-write and challenge-apply (feature_validate_and_review_build.md).
import fs from 'node:fs';
import path from 'node:path';
import { failed, needs, usage, writeJson } from './common.mjs';
import { LIMITS, addQuestion, questionStrings } from './ledger.mjs';
import { headOf } from './trace.mjs';

const KINDS = ['minimalism', 'adherence', 'proof'];
const SEVERITIES = ['block', 'note'];
const ACTIONS = ['remove', 'fix', 'ask'];
// A finding that only restates something the scripts already check is dropped.
const RESTATES_SCRIPT = /\b(lint|trace|scope check|unplanned file|suite fails|tests? fail(?:s|ing)?)\b/i;

export function validateFindings(input) {
  const arr = Array.isArray(input) ? input : input && input.findings;
  if (!Array.isArray(arr)) throw usage('challenge JSON needs a "findings" array');
  const errs = [];
  const out = [];
  arr.forEach((f, i) => {
    const at = `finding ${f && f.id ? f.id : '#' + (i + 1)}`;
    if (!f || typeof f !== 'object') return errs.push(`${at}: not an object`);
    if (typeof f.id !== 'string' || !f.id) errs.push(`${at}: id is required`);
    if (!KINDS.includes(f.kind)) errs.push(`${at}: kind must be ${KINDS.join(', ')}`);
    if (!SEVERITIES.includes(f.severity)) errs.push(`${at}: severity must be block or note`);
    if (!ACTIONS.includes(f.action)) errs.push(`${at}: action must be ${ACTIONS.join(', ')}`);
    if (typeof f.file !== 'string' || !f.file) errs.push(`${at}: file is required`);
    if (!Number.isInteger(f.line) || f.line < 1) errs.push(`${at}: line must be a positive integer`);
    if (f.severity === 'block' && !String(f.ac || '').trim() && !String(f.decision || '').trim()) {
      errs.push(`${at}: a block finding must cite an AC or a decision`);
    }
    out.push({ ...f, ac: f.ac || '', decision: f.decision || '', text: String(f.text || '') });
  });
  if (errs.length) throw usage(`challenge schema errors:\n${errs.join('\n')}`);
  return out;
}

export function challengeWrite(L, ctx, input) {
  const findings = validateFindings(input);
  const vp = path.join(ctx.runDir, 'verify.json');
  const ver = fs.existsSync(vp) ? JSON.parse(fs.readFileSync(vp, 'utf8')) : { findings: [] };
  const scopeFiles = new Set((ver.findings || []).map((f) => f.file));
  const kept = [];
  const dropped = [];
  for (const f of findings) {
    if (RESTATES_SCRIPT.test(f.text) && (scopeFiles.has(f.file) || ver.exit_code)) dropped.push(f.id);
    else kept.push(f);
  }
  L.challenge_rounds = (L.challenge_rounds || 0) + 1;
  const doc = { version: 1, round: L.challenge_rounds, head: headOf(ctx.worktree), findings: kept, dropped, applied: [] };
  writeJson(path.join(ctx.runDir, 'challenge.json'), doc);
  return { round: doc.round, findings: kept.length, dropped };
}

export function challengeApply(L, ctx) {
  const p = path.join(ctx.runDir, 'challenge.json');
  if (!fs.existsSync(p)) throw failed('no challenge.json: run the challenger first');
  const doc = JSON.parse(fs.readFileSync(p, 'utf8'));
  const added = [];
  const questions = [];
  const capped = doc.round >= LIMITS.challengeRounds;
  for (const f of doc.findings) {
    if (doc.applied.includes(f.id)) continue;
    doc.applied.push(f.id);
    if (f.severity === 'note') continue;
    if (f.action === 'ask' || capped) {
      const text = `${f.kind} finding ${f.id} at ${f.file}:${f.line}: ${f.text}`.trim();
      addQuestion(L, { text, ref: f.ac || f.decision, blocking: capped && f.action !== 'ask' ? true : false, origin: 'challenger' });
      questions.push(text);
      continue;
    }
    const n = L.tasks.reduce((m, t) => Math.max(m, parseInt(String(t.id).replace(/\D/g, '') || '0', 10)), 0) + 1;
    const remove = f.action === 'remove';
    const task = {
      id: `T${n}`,
      title: `${remove ? 'Remove' : 'Fix'}: ${f.text || f.id}`.split('\n')[0].slice(0, 100),
      kind: remove ? 'refactor' : 'fix',
      acs: [],
      files: [f.file],
      depends_on: [],
      tdd: remove ? { mode: 'exempt', reason: 'delete-dead-code' } : { mode: 'required' },
      notes: `${f.file}:${f.line}`,
      reason: `${f.id}: ${f.text}`,
      status: 'todo',
      attempts: 0,
      red: null,
      green: null,
      commit: null,
      retests: [],
      patches: [],
      from_finding: f.id,
    };
    L.tasks.push(task);
    added.push(task.id);
  }
  writeJson(p, doc);
  if (capped && questions.length) throw needs('challenge rounds are capped', questionStrings(L));
  return { added, questions: questions.length };
}

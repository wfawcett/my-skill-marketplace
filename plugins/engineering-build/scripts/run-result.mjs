#!/usr/bin/env node
// run-result/1 writer and validator (behavior/TARGET.md contract 2).
// Usage:
//   run-result.mjs write --dir <run-dir> --status done|failed|needs-input
//        [--question <t>]... [--reason <t>] [--failure-kind code|environment]
//        [--evidence '<json>']
//   run-result.mjs validate <file>
// Exit: 0 ok, 2 invalid, 1/3/4 never (the file carries the build outcome, the
// writer itself only exits 0 or 2).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { EXIT, asList, parseArgs, readJson, usage, Fail, writeJson } from './lib/common.mjs';

export const SCHEMA = 'run-result/1';
const EVIDENCE_KEYS = ['pr_url', 'head_sha', 'gate_result_path', 'ac_trace_path'];

export function validateRunResult(o) {
  const errs = [];
  if (!o || typeof o !== 'object') return ['not an object'];
  if (o.schema !== SCHEMA) errs.push(`schema must be "${SCHEMA}"`);
  if (!['done', 'failed', 'needs-input'].includes(o.status)) errs.push('status must be done, failed or needs-input');
  if (!Array.isArray(o.questions) || o.questions.some((q) => typeof q !== 'string')) errs.push('questions must be an array of strings');
  else {
    if (o.status !== 'needs-input' && o.questions.length) errs.push('questions must be empty unless status is needs-input');
    if (o.status === 'needs-input' && !o.questions.length) errs.push('needs-input needs at least one question');
  }
  if (!(o.reason === null || typeof o.reason === 'string')) errs.push('reason must be a string or null');
  if (o.status === 'failed') {
    if (!['code', 'environment'].includes(o.failure_kind)) errs.push('failure_kind (code or environment) is required when status is failed');
  } else if ('failure_kind' in o) errs.push('failure_kind must be absent unless status is failed');
  if ('evidence' in o) {
    if (!o.evidence || typeof o.evidence !== 'object' || Array.isArray(o.evidence)) errs.push('evidence must be an object');
    else for (const k of Object.keys(o.evidence)) if (!EVIDENCE_KEYS.includes(k)) errs.push(`evidence key "${k}" is not allowed`);
  }
  return errs;
}

/** Exit code factory derives from a result. */
export function exitCodeFor(o) {
  if (o.status === 'done') return EXIT.OK;
  if (o.status === 'needs-input') return EXIT.NEEDS;
  return o.failure_kind === 'environment' ? EXIT.ENV : EXIT.FAILED;
}

/** Build a result object. A needs-input with no question becomes failed/code. */
export function makeRunResult({ status, questions = [], reason = null, failure_kind, evidence }) {
  let st = status;
  let fk = failure_kind;
  let why = reason;
  let qs = questions.filter((q) => typeof q === 'string' && q.trim());
  if (st === 'needs-input' && !qs.length) {
    st = 'failed';
    fk = 'code';
    why = 'build wanted needs-input but gave no question' + (reason ? `: ${reason}` : '');
  }
  if (st !== 'needs-input') qs = [];
  const out = { schema: SCHEMA, status: st, questions: qs, reason: why ?? null };
  if (st === 'failed') out.failure_kind = fk;
  if (evidence && Object.keys(evidence).length) out.evidence = evidence;
  return out;
}

/** Validate then write <dir>/run-result.json. Throws Fail(2) when invalid. */
export function writeRunResult(dir, spec) {
  const obj = makeRunResult(spec);
  const errs = validateRunResult(obj);
  if (errs.length) throw usage(`run-result invalid: ${errs.join('; ')}`);
  writeJson(path.join(dir, 'run-result.json'), obj);
  return obj;
}

function main(argv) {
  const { _, flags } = parseArgs(argv);
  const cmd = _[0];
  if (cmd === 'validate') {
    const errs = validateRunResult(readJson(_[1] || ''));
    if (errs.length) throw usage(errs.join('; '));
    process.stdout.write(JSON.stringify({ valid: true }) + '\n');
    return;
  }
  if (cmd === 'write') {
    if (!flags.dir || !flags.status) throw usage('write needs --dir and --status');
    let evidence;
    if (flags.evidence) {
      try {
        evidence = JSON.parse(flags.evidence);
      } catch {
        throw usage('--evidence must be JSON');
      }
    }
    const o = writeRunResult(flags.dir, {
      status: flags.status,
      questions: asList(flags.question),
      reason: typeof flags.reason === 'string' ? flags.reason : null,
      failure_kind: flags['failure-kind'],
      evidence,
    });
    process.stdout.write(JSON.stringify(o) + '\n');
    return;
  }
  throw usage('usage: run-result.mjs write|validate');
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main(process.argv.slice(2));
  } catch (e) {
    process.stderr.write(`${e.message}\n`);
    process.exit(e instanceof Fail ? e.code : EXIT.USAGE);
  }
}

// The one loader. Every script reads guardrails.json and the baseline through here.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { validateConfig, applyDefaults, formatErrors } from './config.mjs';
import { evalHeadlessCase } from './guardcore.mjs';
import { sha256 } from './util.mjs';

export const CONFIG_FILE = 'guardrails.json';
export const BASELINE_FILE = '.guardrails/baseline.json';

// { status: 'missing' } | { status: 'invalid', problem, errors } | { status: 'ok', config, raw, hash, warnings }
export function loadConfig(root) {
  let text;
  try {
    text = readFileSync(resolve(root, CONFIG_FILE), 'utf8');
  } catch (e) {
    if (e.code === 'ENOENT') return { status: 'missing' };
    return { status: 'invalid', problem: 'is not readable', errors: [e.message] };
  }
  let raw;
  try {
    raw = JSON.parse(text);
  } catch (e) {
    return { status: 'invalid', problem: 'is not valid JSON', errors: [e.message] };
  }
  const { errors, warnings } = validateConfig(raw, { evalCase: evalHeadlessCase });
  if (errors.length) return { status: 'invalid', problem: 'fails the schema', errors: formatErrors(errors), raw };
  return { status: 'ok', config: applyDefaults(raw), raw, hash: sha256(text), warnings };
}

// Strict: a missing file is an empty baseline, a bad file is an error.
export function parseBaseline(text) {
  let b;
  try {
    b = JSON.parse(text);
  } catch {
    return { error: 'baseline is corrupt' };
  }
  if (!b || typeof b !== 'object' || Array.isArray(b) || b.version !== 1) return { error: 'baseline is corrupt' };
  const out = { version: 1 };
  for (const k of Object.keys(b)) if (k !== 'version') out[k] = b[k];
  return { baseline: out };
}

export function loadBaseline(root) {
  let text;
  try {
    text = readFileSync(resolve(root, BASELINE_FILE), 'utf8');
  } catch (e) {
    if (e.code === 'ENOENT') return { baseline: { version: 1 } };
    return { error: 'baseline is corrupt' };
  }
  return parseBaseline(text);
}

// Count new or larger allowances in `now` compared with `before`.
export function baselineGrowth(before, now) {
  let n = 0;
  const b = before ?? {};
  const a = now ?? {};
  const sup = a['no-suppressions'] ?? {};
  const supB = b['no-suppressions'] ?? {};
  for (const [k, v] of Object.entries(sup)) if (v > (supB[k] ?? 0)) n++;
  const st = new Set(a.structure ?? []);
  const stB = new Set(b.structure ?? []);
  for (const p of st) if (!stB.has(p)) n++;
  return n;
}

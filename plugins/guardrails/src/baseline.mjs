// "baseline" subcommand: write the snapshot (shrink only) or compare it with a base ref (CI ratchet).
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { loadConfig, loadBaseline, parseBaseline, baselineGrowth, BASELINE_FILE } from './load.mjs';
import { collectBaselineSnapshot } from './runner.mjs';
import { git } from './util.mjs';

function sortedBaseline(b) {
  const out = { version: 1 };
  if (b['no-suppressions']) out['no-suppressions'] = Object.fromEntries(Object.entries(b['no-suppressions']).sort(([a], [c]) => (a < c ? -1 : 1)));
  if (b.structure) out.structure = [...b.structure].sort();
  return out;
}

export function writeBaselineFile(root, snapshot) {
  const path = resolve(root, BASELINE_FILE);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(sortedBaseline({ version: 1, ...snapshot }), null, 2) + '\n');
}

export function checkRatchet(root, ref, approved) {
  const cur = loadBaseline(root);
  if (cur.error) return { exitCode: 2, message: cur.error };
  const v = git(root, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]);
  if (!v.ok) return { exitCode: 4, message: 'cannot read the base branch baseline' };
  const old = git(root, ['show', `${ref}:${BASELINE_FILE}`]);
  let before = { version: 1 };
  if (old.ok) {
    const p = parseBaseline(old.stdout);
    if (p.error) return { exitCode: 2, message: `base ${p.error}` };
    before = p.baseline;
  }
  const n = baselineGrowth(before, cur.baseline);
  if (n === 0) return { exitCode: 0, message: 'baseline did not grow' };
  if (approved) return { exitCode: 0, message: `baseline grew (${n} new or larger allowances); baseline-approved label present` };
  return {
    exitCode: 1,
    message: `baseline grew (${n} new or larger allowances) and the PR has no baseline-approved label. Remove the new allowances, or ask a person to add the label.`,
  };
}

export function writeBaseline(root, allowIncrease) {
  const loaded = loadConfig(root);
  if (loaded.status === 'missing') return { exitCode: 3, message: 'guardrails is not installed: run /guardrails:install' };
  if (loaded.status === 'invalid') return { exitCode: 2, message: `guardrails.json ${loaded.problem}: ${loaded.errors.join('; ')}` };
  const cur = loadBaseline(root);
  if (cur.error) return { exitCode: 2, message: cur.error };
  const snap = collectBaselineSnapshot(root, loaded.config);
  if (snap.error) return { exitCode: 4, message: snap.error };
  const n = baselineGrowth(cur.baseline, snap.snapshot);
  if (n > 0 && !allowIncrease) {
    return { exitCode: 1, message: `the baseline would grow by ${n} allowances. Fix the code, or run baseline --allow-increase and ask a person.` };
  }
  writeBaselineFile(root, snap.snapshot);
  return { exitCode: 0, message: `baseline written to ${BASELINE_FILE}` };
}

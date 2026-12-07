import { collect, evaluate, formatAge } from '../lib/audit.mjs';
import { EXIT } from '../lib/errors.mjs';

export const spec = { positional: [], flags: { json: 'bool' } };

export async function run(ctx, { flags }) {
  const snapshot = collect(ctx);
  const findings = evaluate(snapshot, ctx.cfg, ctx.now());
  const code = findings.some((f) => f.kind === 'audit-error') ? EXIT.ENV : findings.length ? EXIT.FAILED : EXIT.OK;
  if (flags.json) return { code, out: JSON.stringify(findings, null, 2) };
  if (!findings.length) return { code, out: 'board is healthy' };
  const lines = findings.map((f, i) => `${i + 1}. ${f.kind} ${f.card ? `#${f.card}` : '-'} ${f.stage || '-'} ${formatAge(f.age_minutes)} ${f.detail}`);
  return { code, out: lines.join('\n') };
}

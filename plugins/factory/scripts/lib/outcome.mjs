import { setNeeds } from './board.mjs';

const stripUsage = (u) => String(u || 'usage: unknown').replace(/^usage:\s*/, '');

// A failed or stopped run leaves needs-input with the reason and the log path.
// The exit code comes from the caller (1, 3 or 4). Failed-run label rule: feature_script_cli_conventions.md.
export function needsInputOutcome(ctx, card, { reason, code, usage, logPath, questions }) {
  const block = questions ? questions.map((q, i) => `${i + 1}. ${q}`).join('\n') : reason;
  setNeeds(ctx, card, 'needs-input', { event: 'needs-input', fields: { reason: questions ? `${questions.length} open questions` : reason, log: logPath, usage: stripUsage(usage) }, block });
  return { code, err: reason };
}

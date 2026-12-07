import { getCard, expectStage, moveCard, clearNeeds, postComment, marker, retryOnce } from '../lib/board.mjs';
import { login } from '../lib/gh.mjs';
import { person } from '../lib/errors.mjs';

export const spec = { positional: ['key|n'], flags: {} };

export async function run(ctx, { positional: [arg] }) {
  const card = getCard(ctx, arg);
  expectStage(card, 'Backlog');
  const n = card.number;
  if (card.needs.includes('needs-input')) throw person(`#${n} has needs-input. Answer the questions and run refine.`);
  if (!card.needs.length) throw person(`#${n} has no needs-approval. Run refine first.`);
  if (!card.needs.includes('needs-approval')) throw person(`#${n} has ${card.needs[0]}, not needs-approval`);
  const who = login(ctx);
  moveCard(ctx, card, 'Ready', `approved by ${who}`);
  retryOnce(() => clearNeeds(ctx, card),`#${n} is in Ready but still has needs-approval`);
  postComment(ctx, n, marker(ctx, 'approved', { by: who }));
  return { code: 0, out: `#${n}: approved, now in Ready` };
}

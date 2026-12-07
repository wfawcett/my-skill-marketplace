import { getCard, moveCard, clearNeeds, postComment, marker, storedBranch, findPr, readPr, readChecks, readComments } from '../lib/board.mjs';
import { gh, login } from '../lib/gh.mjs';
import { person, env } from '../lib/errors.mjs';

export const spec = { positional: ['key|n'], flags: {} };

export function refusals(n, card, pr, checks) {
  const p = pr.number;
  if (card.needs.length) return `#${n} has ${card.needs[0]}`;
  if (pr.isDraft) return `PR #${p} is a draft`;
  if (pr.reviewDecision === 'CHANGES_REQUESTED') return `PR #${p} has requested changes`;
  if (pr.reviewDecision !== 'APPROVED') return `PR #${p} has no approving review`;
  if (!checks.length) return `PR #${p} has no checks`;
  const bad = checks.find((c) => !['pass', 'skipping', 'pending'].includes(c.bucket));
  if (bad) return `PR #${p} check ${bad.name} failed`;
  const pend = checks.find((c) => c.bucket === 'pending');
  if (pend) return `PR #${p} check ${pend.name} is pending`;
  if (pr.mergeable === 'CONFLICTING') return `PR #${p} conflicts with the base branch`;
  if (pr.mergeStateStatus === 'BEHIND') return `PR #${p} is behind main. Run: gh pr update-branch ${p}`;
  return null;
}

export async function run(ctx, { positional: [arg] }) {
  const card = getCard(ctx, arg, { skipNeedsCheck: true });
  const n = card.number;
  const branch = storedBranch(readComments(ctx, n));
  const prNumber = branch ? findPr(ctx, branch) : null;
  let pr = prNumber ? readPr(ctx, prNumber) : null;

  if (card.stage === 'Implement' && pr && pr.state === 'MERGED') throw person(`#${n} is in Implement, not Review. PR #${pr.number} is already merged. Nothing changed.`);
  if (card.stage !== 'Review') throw person(`#${n} is in ${card.stage}, not Review`);
  if (!pr) throw person(`no PR for branch ${branch || '(none stored)'}`);

  const who = login(ctx);
  if (pr.state === 'MERGED') {
    clearNeeds(ctx, card);
    const by = pr.mergedBy?.login || 'unknown';
    moveCard(ctx, card, 'Validate', `PR #${pr.number} was already merged by ${by}`);
    postComment(ctx, n, marker(ctx, 'merged', { pr: pr.number, sha: pr.mergeCommit?.oid || 'unknown', by, method: 'by hand' }));
    return { code: 0, out: `#${n}: PR #${pr.number} was already merged by ${by}, now in Validate` };
  }

  if (pr.state === 'CLOSED') throw person(`PR #${pr.number} is closed without a merge`);
  const reason = refusals(n, card, pr, readChecks(ctx, pr.number));
  if (reason) throw person(reason);

  gh(ctx, ['pr', 'merge', String(pr.number), '--repo', ctx.cfg.board.repo, '--squash', '--delete-branch=false']);
  pr = readPr(ctx, pr.number);
  if (pr.state !== 'MERGED') throw env(`PR #${pr.number} merge was not confirmed (state ${pr.state})`);
  try {
    moveCard(ctx, card, 'Validate', `PR #${pr.number} merged`);
  } catch (e) {
    throw env(`PR #${pr.number} merged but #${n} is still in Review`);
  }
  postComment(ctx, n, marker(ctx, 'merged', { pr: pr.number, sha: pr.mergeCommit?.oid || 'unknown', by: who }));
  return { code: 0, out: `#${n}: PR #${pr.number} merged, now in Validate` };
}

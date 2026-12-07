import fs from 'node:fs';
import path from 'node:path';
import { getCard, expectStage, clearNeeds, setNeeds, postComment, marker, branchFor, storedBranch, readComments } from '../lib/board.mjs';
import { splitComments } from '../lib/comments.mjs';
import { runHeadless, checkPluginsEnabled } from '../lib/headless.mjs';
import { runFolderOf, freshDetachedWorktree, removeWorktree, answersAfterQuestions, checkDecisionLog, readIfExists } from '../lib/work.mjs';
import { needsInputOutcome } from '../lib/outcome.mjs';
import { person } from '../lib/errors.mjs';

export const spec = { positional: ['key|n'], flags: {} };

function postFile(ctx, n, event, text) {
  for (const body of splitComments(event, text, {}, { now: ctx.now() })) postComment(ctx, n, body);
}

export async function run(ctx, { positional: [arg] }) {
  const card = getCard(ctx, arg);
  const n = card.number;
  expectStage(card, 'Backlog');
  const bad = card.needs.find((l) => l !== 'needs-input' && l !== 'needs-approval');
  if (bad) throw person(`#${n} has ${bad}`);

  const comments = readComments(ctx, n);
  let branch = storedBranch(comments);
  if (!branch) {
    branch = branchFor(card);
    postComment(ctx, n, marker(ctx, 'branch', { branch }));
  }

  const folder = runFolderOf(ctx, n, 'refine');
  fs.mkdirSync(folder, { recursive: true });
  const wt = freshDetachedWorktree(ctx, n);
  try {
    checkPluginsEnabled(wt, ['engineering-design']);
    fs.writeFileSync(path.join(folder, 'spec.md'), card.body);
    fs.writeFileSync(path.join(folder, 'answers.md'), answersAfterQuestions(comments));
    clearNeeds(ctx, card);

    const r = await runHeadless(ctx, {
      command: 'refine',
      vars: { issue: n, jira_key: card.jiraKey || '', branch },
      cwd: wt,
      runFolder: folder,
    });
    const v = r.verdict;
    if (v.status === 'failed') return needsInputOutcome(ctx, card, { reason: v.reason, code: r.exit, usage: r.usage, logPath: r.logPath });
    if (v.status === 'needs-input') {
      needsInputOutcome(ctx, card, { questions: v.questions, code: 3, usage: r.usage, logPath: r.logPath });
      return { code: 3, out: `#${n}: ${v.questions.length} open questions, needs-input` };
    }

    const design = readIfExists(path.join(folder, 'engineering-design.md'));
    const log = readIfExists(path.join(folder, 'decision-log.md'));
    if (design === null || log === null) {
      return needsInputOutcome(ctx, card, { reason: `${design === null ? 'engineering-design.md' : 'decision-log.md'} missing from the run folder`, code: 1, usage: r.usage, logPath: r.logPath });
    }
    const chk = checkDecisionLog(log);
    if (chk.failed) return needsInputOutcome(ctx, card, { reason: chk.failed, code: 1, usage: r.usage, logPath: r.logPath });
    if (chk.questions.length) {
      needsInputOutcome(ctx, card, { questions: chk.questions, code: 3, usage: r.usage, logPath: r.logPath });
      return { code: 3, out: `#${n}: ${chk.questions.length} open questions, needs-input` };
    }

    postFile(ctx, n, 'engineering-design', design);
    postFile(ctx, n, 'decision-log', log);
    setNeeds(ctx, card, 'needs-approval', { event: 'needs-approval', fields: { usage: r.usage.replace(/^usage:\s*/, '') }, block: 'Refine finished clean. Read engineering-design.md on this issue, then run factory:approve.' });
    return { code: 0, out: `#${n}: refined, needs-approval` };
  } finally {
    removeWorktree(ctx, wt);
  }
}

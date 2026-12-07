import fs from 'node:fs';
import path from 'node:path';
import { getCard, moveCard, clearNeeds, setNeeds, postComment, marker, storedBranch, readComments, readChecks } from '../lib/board.mjs';
import { gh, ghJson, login } from '../lib/gh.mjs';
import { splitComments, joinParts } from '../lib/comments.mjs';
import { runHeadless, checkPluginsEnabled } from '../lib/headless.mjs';
import { runFolderOf, branchWorktree, answersAfterQuestions, readIfExists } from '../lib/work.mjs';
import { needsInputOutcome } from '../lib/outcome.mjs';
import { parseEvidence } from '../lib/evidence.mjs';
import { FactoryError, usage, person, EXIT } from '../lib/errors.mjs';

export const spec = { positional: ['key|n'], flags: { rebuild: 'bool' } };

function joined(n, comments, event) {
  try {
    return joinParts(comments, event);
  } catch (e) {
    throw person(e.message);
  }
}

// One cheap check. Returns { fail: {reason, code} } or { pr, number }.
export function cheapCheck(ctx, v, runFolder) {
  const url = v.evidence?.pr_url;
  if (!url) return { fail: { reason: 'no PR for the run', code: EXIT.PERSON } };
  let pr;
  try {
    pr = ghJson(ctx, ['pr', 'view', url, '--json', 'number,isDraft,headRefOid,state,body']);
  } catch (e) {
    if (/could not resolve|not found|no pull requests/i.test(e.stderr || e.message)) return { fail: { reason: 'no PR for the run', code: EXIT.PERSON } };
    throw e;
  }
  if (pr.state !== 'OPEN') return { fail: { reason: `PR #${pr.number} is ${String(pr.state).toLowerCase()}`, code: EXIT.PERSON } };
  if (!pr.isDraft) return { fail: { reason: `PR #${pr.number} is not a draft`, code: EXIT.PERSON } };
  const checks = readChecks(ctx, pr.number);
  if (!checks.length) return { fail: { reason: `PR #${pr.number} has no CI checks`, code: EXIT.PERSON } };
  const failedCheck = checks.find((c) => !['pass', 'skipping', 'pending'].includes(c.bucket));
  if (failedCheck) {
    let excerpt = '';
    const id = /\/runs\/(\d+)/.exec(failedCheck.link || '')?.[1];
    if (id) {
      try {
        excerpt = gh(ctx, ['run', 'view', id, '--repo', ctx.cfg.board.repo, '--log-failed']).split('\n').slice(-40).join('\n');
      } catch { /* the log is a nicety */ }
    }
    return { fail: { reason: `CI check ${failedCheck.name} failed, last 40 lines of its failed log${excerpt ? `\n${excerpt}` : ''}`, code: EXIT.PERSON } };
  }
  if (checks.some((c) => c.bucket === 'pending')) return { fail: { reason: 'CI is still pending. Build should have waited.', code: EXIT.PERSON } };
  const ev = parseEvidence(pr.body);
  if (!ev.found) return { fail: { reason: `PR #${pr.number} has no factory:build-evidence block. Build did not record the gate.`, code: EXIT.PERSON } };
  if (!ev.valid || ev.data.head_sha !== pr.headRefOid) {
    return { fail: { reason: ev.valid ? `build evidence is for ${ev.data.head_sha}, PR head is ${pr.headRefOid}` : 'build evidence is not valid', code: EXIT.PERSON } };
  }
  const gr = readIfExists(path.join(runFolder, 'guardrails-result.json'));
  if (gr) {
    try {
      const g = JSON.parse(gr);
      if (g.head_sha && g.head_sha !== pr.headRefOid) return { fail: { reason: `guardrails result is for ${g.head_sha}, PR head is ${pr.headRefOid}`, code: EXIT.PERSON } };
    } catch { /* optional file */ }
  }
  return { pr };
}

function uploadLogIfChanged(ctx, n, runFolder) {
  const text = readIfExists(path.join(runFolder, 'decision-log.md'));
  if (text === null) return;
  let newest = null;
  try {
    newest = joinParts(readComments(ctx, n), 'decision-log');
  } catch { /* an incomplete old set: post a fresh one */ }
  if (newest === text) return;
  for (const body of splitComments('decision-log', text, {}, { now: ctx.now() })) postComment(ctx, n, body);
}

export async function run(ctx, { positional: [arg], flags }) {
  const card = getCard(ctx, arg);
  const n = card.number;
  const other = (ok) => card.needs.find((l) => !ok.includes(l));

  if (flags.rebuild) {
    if (card.stage !== 'Review') throw usage('--rebuild applies only to a card in Review');
  } else if (card.stage === 'Review') {
    throw person(`#${n} is in Review, not Ready. Run factory:implement ${n} --rebuild.`);
  } else if (card.stage === 'Ready') {
    if (card.needs.length) throw person(`#${n} is in Ready with ${card.needs[0]}`);
  } else if (card.stage === 'Implement') {
    const o = other(['needs-input']);
    if (o) throw person(`#${n} has ${o}`);
  } else throw person(`#${n} is in ${card.stage}, not Ready`);

  const folder = runFolderOf(ctx, n, 'implement');

  if (!fs.existsSync(path.join(ctx.repoRoot, 'guardrails.json'))) {
    const reason = 'run /guardrails:install';
    if (card.needs.length && card.needs[0] !== 'needs-input') throw person(`#${n} has no guardrails.json. ${reason}`);
    return needsInputOutcome(ctx, card, { reason, code: EXIT.PERSON });
  }

  const comments = readComments(ctx, n);
  const branch = storedBranch(comments);
  if (!branch) throw person(`#${n} has no branch. Run factory:refine.`);
  const design = joined(n, comments, 'engineering-design');
  if (design === null) throw person(`#${n} has no engineering design. Run factory:refine.`);
  const log = joined(n, comments, 'decision-log');
  if (log === null) throw person(`#${n} has no decision log. Run factory:refine.`);

  const who = login(ctx);
  if (flags.rebuild) {
    moveCard(ctx, card, 'Implement', `rebuild requested by ${who}`);
    clearNeeds(ctx, card);
  } else {
    if (card.needs.length) clearNeeds(ctx, card);
    if (card.stage === 'Ready') moveCard(ctx, card, 'Implement', `implement started by ${who}`);
  }

  fs.mkdirSync(folder, { recursive: true });
  let wt;
  try {
    wt = branchWorktree(ctx, n, branch);
    checkPluginsEnabled(wt, ['engineering-build', 'guardrails']);
  } catch (e) {
    if (e instanceof FactoryError && e.code === EXIT.PERSON) return needsInputOutcome(ctx, card, { reason: e.message, code: EXIT.PERSON });
    throw e;
  }
  fs.writeFileSync(path.join(folder, 'engineering-design.md'), design);
  fs.writeFileSync(path.join(folder, 'decision-log.md'), log);
  fs.writeFileSync(path.join(folder, 'product-spec.md'), card.body);
  fs.writeFileSync(path.join(folder, 'answers.md'), answersAfterQuestions(comments));

  const r = await runHeadless(ctx, { command: 'implement', vars: { issue: n, jira_key: card.jiraKey || '', branch }, cwd: wt, runFolder: folder });
  const v = r.verdict;
  uploadLogIfChanged(ctx, n, folder);

  const fail = (reason, code) => needsInputOutcome(ctx, card, { reason, code, usage: r.usage, logPath: r.logPath });
  if (v.status === 'failed') return fail(v.reason, r.exit);
  if (v.status === 'needs-input') {
    needsInputOutcome(ctx, card, { questions: v.questions, code: EXIT.PERSON, usage: r.usage, logPath: r.logPath });
    return { code: EXIT.PERSON, out: `#${n}: ${v.questions.length} open questions, needs-input` };
  }

  let c;
  try {
    c = cheapCheck(ctx, v, folder);
  } catch (e) {
    if (e instanceof FactoryError && e.code === EXIT.ENV) return fail(`gh failed: ${(e.stderr || e.message).trim()}`, EXIT.ENV);
    throw e;
  }
  if (c.fail) return fail(c.fail.reason, c.fail.code);

  moveCard(ctx, card, 'Review', `PR #${c.pr.number} ready, ${r.usage}`);
  setNeeds(ctx, card, 'needs-driver-review', { event: 'driver-review', fields: { pr: v.evidence.pr_url, usage: r.usage.replace(/^usage:\s*/, '') } });
  return { code: EXIT.OK, out: `#${n}: PR #${c.pr.number} ready for the driver` };
}

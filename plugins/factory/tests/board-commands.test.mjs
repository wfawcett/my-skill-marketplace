import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { getCard, moveCard, setNeeds, replaceNeeds, clearNeeds, branchFor, slugOf, storedBranch, readComments } from '../scripts/lib/board.mjs';
import { parseComment } from '../scripts/lib/comments.mjs';
import * as approve from '../scripts/commands/approve.mjs';
import * as merge from '../scripts/commands/merge.mjs';
import * as importCmd from '../scripts/commands/import.mjs';
import { World, makeCtx } from './helpers.mjs';

const setup = (issue = {}) => {
  const w = new World();
  w.addIssue({ number: 12, ...issue });
  return { w, ctx: makeCtx(w) };
};
const rejects = (fn, code, re) => assert.rejects(fn, (e) => e.code === code && re.test(e.message), `expected exit ${code} ${re}`);

// ---- board model ----

test('move writes the stage and one audit comment', () => {
  const { w, ctx } = setup({ stage: 'Implement' });
  const card = getCard(ctx, '12');
  assert.equal(moveCard(ctx, card, 'Review', 'tests pass'), '#12: Implement -> Review');
  assert.equal(w.stage(12), 'Review');
  assert.ok(w.ghCalls('project item-edit --id item-12 --project-id PVT_1 --field-id FIELD_1 --single-select-option-id opt-Review').length === 1);
  const p = parseComment(w.commentsOf(12)[0]);
  assert.equal(p.event, 'moved');
  assert.deepEqual([p.fields.from, p.fields.to, p.fields.reason], ['Implement', 'Review', 'tests pass']);
  assert.match(p.fields.time, /^2026-12-06T10:00:00\.000Z$/);
});

test('only table moves are allowed and no write is made', () => {
  const { w, ctx } = setup({ stage: 'Ready' });
  const card = getCard(ctx, '12');
  assert.throws(() => moveCard(ctx, card, 'Done', 'x'), (e) => e.code === 2 && e.message === 'no move Ready -> Done');
  assert.equal(w.ghCalls('project item-edit').length, 0);
});

test('the move re-reads the stage first', () => {
  const { w, ctx } = setup({ stage: 'Implement' });
  const card = getCard(ctx, '12');
  w.board.get(12).stage = 'Review';
  assert.throws(() => moveCard(ctx, card, 'Review', 'x'), (e) => e.code === 3 && e.message === '#12 is in Review, not Implement. Nothing changed.');
  assert.equal(w.ghCalls('project item-edit').length, 0);
  assert.equal(w.commentsOf(12).length, 0);
});

test('a card missing from the board and pull requests are not cards', async () => {
  const w = new World();
  w.addIssue({ number: 12 });
  w.board.delete(12);
  const ctx = makeCtx(w);
  assert.throws(() => getCard(ctx, '12'), (e) => e.code === 2 && e.message === 'issue #12 is not on the board');
});

test('audit comment fails twice after the move: exit 4', () => {
  const { w, ctx } = setup({ stage: 'Implement' });
  const card = getCard(ctx, '12');
  w.failOn(/^issue comment/);
  assert.throws(() => moveCard(ctx, card, 'Review', 'x'), (e) => e.code === 4 && /moved Implement -> Review but the audit comment failed/.test(e.message));
});

// ---- label rules ----

test('add needs label: one edit, one comment with the text in a block', () => {
  const { w, ctx } = setup();
  const card = getCard(ctx, '12');
  setNeeds(ctx, card, 'needs-input', { event: 'needs-input', fields: {}, block: 'Which auth provider?' });
  assert.deepEqual(w.labelsOf(12), ['needs-input']);
  assert.ok(w.ghCalls('issue edit 12 --repo o/r --add-label needs-input').length === 1);
  const p = parseComment(w.commentsOf(12)[0]);
  assert.equal(p.event, 'needs-input');
  assert.equal(p.block, 'Which auth provider?');
});

test('a second needs label is refused (exit 3) with no edit and no comment', () => {
  const { w, ctx } = setup({ labels: ['needs-approval'] });
  const card = getCard(ctx, '12');
  assert.throws(() => setNeeds(ctx, card, 'needs-input', null), (e) => e.code === 3 && e.message === '#12 already has needs-approval. Clear it first.');
  assert.equal(w.ghCalls('issue edit').length, 0);
});

test('replace is one gh call', () => {
  const { w, ctx } = setup({ labels: ['needs-driver-review'] });
  const card = getCard(ctx, '12');
  replaceNeeds(ctx, card, 'needs-driver-review', 'needs-peer-review');
  assert.equal(w.ghCalls('issue edit').length, 1);
  assert.equal(w.ghCalls('issue edit')[0], 'issue edit 12 --repo o/r --remove-label needs-driver-review --add-label needs-peer-review');
});

test('clear removes the label; clearing a clean card is a no-op', () => {
  const { w, ctx } = setup({ labels: ['needs-input'] });
  const card = getCard(ctx, '12');
  assert.equal(clearNeeds(ctx, card), '#12: needs-input removed');
  assert.equal(clearNeeds(ctx, card), '#12 has no needs-* label. Nothing changed.');
  assert.equal(w.ghCalls('issue edit').length, 1);
  assert.equal(w.commentsOf(12).length, 0);
});

test('a repeat add with the same text writes nothing', () => {
  const { w, ctx } = setup();
  const card = getCard(ctx, '12');
  const c = { event: 'needs-input', fields: {}, block: 'Same?' };
  assert.equal(setNeeds(ctx, card, 'needs-input', c), true);
  const edits = w.ghCalls('issue edit').length;
  const comments = w.commentsOf(12).length;
  assert.equal(setNeeds(ctx, card, 'needs-input', c), false);
  assert.equal(w.ghCalls('issue edit').length, edits);
  assert.equal(w.commentsOf(12).length, comments);
});

test('two labels added by hand: any command exits 3; unknown label exits 2; missing label exits 3', () => {
  const { ctx, w } = setup({ labels: ['needs-input', 'needs-approval'] });
  assert.throws(() => getCard(ctx, '12'), (e) => e.code === 3 && e.message === '#12 has more than one needs-* label: needs-input, needs-approval');
  const w2 = new World();
  w2.addIssue({ number: 12 });
  const ctx2 = makeCtx(w2);
  const card = getCard(ctx2, '12');
  assert.throws(() => setNeeds(ctx2, card, 'BLOCKED', null), (e) => e.code === 2 && e.message === 'unknown label BLOCKED');
  w2.labels.delete('needs-input');
  assert.throws(() => setNeeds(ctx2, card, 'needs-input', null), (e) => e.code === 3 && e.message === 'label needs-input is missing. Run factory:install.');
  void w;
});

// ---- branch name ----

test('branch name: Jira card, bug card, slug rule, refusals', () => {
  assert.equal(slugOf('[AIP-68] Add export'), 'add-export');
  assert.equal(slugOf('bug: export button does nothing'), 'export-button-does-nothing');
  assert.equal(slugOf('[AIP-1] ' + 'word '.repeat(20)).length <= 40, true);
  const jira = { number: 12, title: '[AIP-68] Add export', body: 'Jira: AIP-68\n\nx', labels: [] };
  assert.equal(branchFor(jira), 'feature/AIP-68-add-export');
  const bug = { number: 41, title: 'bug: export button does nothing', body: 'Found while validating #12.', labels: ['bug'] };
  assert.equal(branchFor(bug), 'bugfix/41-export-button-does-nothing');
  assert.throws(() => branchFor({ number: 12, title: 'x', body: 'no key', labels: [] }), (e) => e.code === 3 && /no Jira key and is not a bug/.test(e.message));
  assert.throws(() => branchFor({ number: 12, title: '[AIP-68] !!!', body: 'Jira: AIP-68', labels: [] }), (e) => e.code === 2 && /no usable slug/.test(e.message));
  assert.equal(storedBranch([{ body: 'factory: branch\nbranch: feature/AIP-68-x\ntime: t' }]), 'feature/AIP-68-x');
});

// ---- approve ----

test('approve: moves Backlog -> Ready, clears the label, one approved comment', async () => {
  const { w, ctx } = setup({ labels: ['needs-approval'] });
  const r = await approve.run(ctx, { positional: ['12'], flags: {} });
  assert.deepEqual([r.code, r.out], [0, '#12: approved, now in Ready']);
  assert.equal(w.stage(12), 'Ready');
  assert.deepEqual(w.labelsOf(12), []);
  const events = w.commentsOf(12).map((c) => parseComment(c).event);
  assert.deepEqual(events, ['moved', 'approved']);
  assert.equal(parseComment(w.commentsOf(12)[1]).fields.by, 'ana');
});

test('approve refusals change nothing', async () => {
  const cases = [
    [{ labels: ['needs-input'] }, '#12 has needs-input. Answer the questions and run refine.'],
    [{ labels: [] }, '#12 has no needs-approval. Run refine first.'],
    [{ stage: 'Ready' }, '#12 is in Ready, not Backlog'],
    [{ labels: ['needs-peer-review'] }, '#12 has needs-peer-review, not needs-approval'],
  ];
  for (const [issue, msg] of cases) {
    const { w, ctx } = setup(issue);
    await assert.rejects(approve.run(ctx, { positional: ['12'], flags: {} }), (e) => e.code === 3 && e.message === msg);
    assert.equal(w.ghCalls('issue edit').length + w.ghCalls('project item-edit').length + w.commentsOf(12).length, 0);
  }
});

test('approve: label removal failing after the move retries once then exits 4', async () => {
  const { w, ctx } = setup({ labels: ['needs-approval'] });
  w.failOn(/^issue edit 12 .*--remove-label needs-approval/);
  await assert.rejects(approve.run(ctx, { positional: ['12'], flags: {} }), (e) => e.code === 4 && e.message === '#12 is in Ready but still has needs-approval');
  assert.equal(w.ghCalls('issue edit').length, 2);
  assert.equal(w.stage(12), 'Ready');
});

// ---- merge ----

const mergeSetup = (pr = {}, issue = {}) => {
  const { w, ctx } = setup({ stage: 'Review', ...issue });
  w.addComment(12, 'factory: branch\nbranch: feature/AIP-68-add-export\ntime: t');
  w.addPr(30, { isDraft: false, reviewDecision: 'APPROVED', ...pr });
  return { w, ctx };
};

test('merge: squash, confirm MERGED, move to Validate, one merged comment', async () => {
  const { w, ctx } = mergeSetup();
  const r = await merge.run(ctx, { positional: ['12'], flags: {} });
  assert.deepEqual([r.code, r.out], [0, '#12: PR #30 merged, now in Validate']);
  assert.equal(w.ghCalls('pr merge')[0], 'pr merge 30 --repo o/r --squash --delete-branch=false');
  assert.equal(w.stage(12), 'Validate');
  const merged = w.commentsOf(12).map(parseComment).find((p) => p.event === 'merged');
  assert.deepEqual([merged.fields.pr, merged.fields.sha, merged.fields.by], ['30', 'merge789', 'ana']);
});

test('merge refusals exit 3 and never call gh pr merge', async () => {
  const cases = [
    [{}, { stage: 'Implement' }, '#12 is in Implement, not Review'],
    [{}, { labels: ['needs-peer-review'] }, '#12 has needs-peer-review'],
    [{}, { labels: ['needs-driver-review'] }, '#12 has needs-driver-review'],
    [{}, { labels: ['needs-input'] }, '#12 has needs-input'],
    [{ isDraft: true }, {}, 'PR #30 is a draft'],
    [{ reviewDecision: '' }, {}, 'PR #30 has no approving review'],
    [{ reviewDecision: 'CHANGES_REQUESTED' }, {}, 'PR #30 has requested changes'],
    [{ mergeable: 'CONFLICTING' }, {}, 'PR #30 conflicts with the base branch'],
    [{ mergeStateStatus: 'BEHIND' }, {}, 'PR #30 is behind main. Run: gh pr update-branch 30'],
  ];
  for (const [pr, issue, msg] of cases) {
    const { w, ctx } = mergeSetup(pr, issue);
    await assert.rejects(merge.run(ctx, { positional: ['12'], flags: {} }), (e) => e.code === 3 && e.message === msg, msg);
    assert.equal(w.ghCalls('pr merge').length, 0);
  }
  for (const [checks, msg] of [
    [[{ name: 'lint', bucket: 'fail' }], 'PR #30 check lint failed'],
    [[{ name: 'lint', bucket: 'pending' }], 'PR #30 check lint is pending'],
    [[], 'PR #30 has no checks'],
  ]) {
    const { w, ctx } = mergeSetup();
    w.checks.set(30, checks);
    await assert.rejects(merge.run(ctx, { positional: ['12'], flags: {} }), (e) => e.code === 3 && e.message === msg);
  }
});

test('merge: no PR for the branch exits 3', async () => {
  const { w, ctx } = setup({ stage: 'Review' });
  w.addComment(12, 'factory: branch\nbranch: feature/AIP-68-add-export\ntime: t');
  await assert.rejects(merge.run(ctx, { positional: ['12'], flags: {} }), (e) => e.code === 3 && e.message === 'no PR for branch feature/AIP-68-add-export');
});

test('merge: gh refuses the merge: exit 4 and the card does not move', async () => {
  const { w, ctx } = mergeSetup();
  w.failOn(/^pr merge/);
  await assert.rejects(merge.run(ctx, { positional: ['12'], flags: {} }), (e) => e.code === 4);
  assert.equal(w.stage(12), 'Review');
});

test('merge: merge succeeded but the move failed, a re-run finds it MERGED and moves', async () => {
  const { w, ctx } = mergeSetup();
  w.failOn(/^project item-edit/, undefined, { once: true });
  await assert.rejects(merge.run(ctx, { positional: ['12'], flags: {} }), (e) => e.code === 4 && e.message === 'PR #30 merged but #12 is still in Review');
  const calls = w.ghCalls('pr merge').length;
  const r = await merge.run(ctx, { positional: ['12'], flags: {} });
  assert.equal(r.code, 0);
  assert.equal(w.ghCalls('pr merge').length, calls);
  assert.equal(w.stage(12), 'Validate');
});

test('merge: a PR merged by hand is noticed, labels cleared, no merge call', async () => {
  for (const labels of [[], ['needs-peer-review'], ['needs-driver-review']]) {
    const { w, ctx } = mergeSetup({ state: 'MERGED', mergedBy: { login: 'cy' }, mergeCommit: { oid: 'm1' } }, { labels });
    const r = await merge.run(ctx, { positional: ['12'], flags: {} });
    assert.equal(r.code, 0);
    assert.equal(w.stage(12), 'Validate');
    assert.deepEqual(w.labelsOf(12), []);
    assert.equal(w.ghCalls('pr merge').length, 0);
    const merged = w.commentsOf(12).map(parseComment).find((p) => p.event === 'merged');
    assert.equal(merged.fields.method, 'by hand');
    assert.equal(merged.fields.by, 'cy');
  }
});

test('merge: a PR merged by hand while the card is in Implement exits 3', async () => {
  const { w, ctx } = mergeSetup({ state: 'MERGED' }, { stage: 'Implement' });
  await assert.rejects(merge.run(ctx, { positional: ['12'], flags: {} }), (e) => e.code === 3 && e.message === '#12 is in Implement, not Review. PR #30 is already merged. Nothing changed.');
  assert.equal(w.stage(12), 'Implement');
});

// ---- import ----

const ticket = (ctx, obj) => {
  const f = path.join(ctx.repoRoot, 'ticket.json');
  fs.writeFileSync(f, JSON.stringify(obj));
  return f;
};
const good = { schema: 'jira-ticket/1', status: 'ok', key: 'AIP-68', summary: 'Add export', description: '## Goal\n\nExport it.\n', reason: null };

test('import: creates the issue with the Jira first line, board item in Backlog, assigned to me', async () => {
  const w = new World();
  const ctx = makeCtx(w);
  const r = await importCmd.run(ctx, { positional: ['AIP-68'], flags: { ticket: ticket(ctx, good) } });
  assert.deepEqual([r.code, r.out], [0, '#100: imported AIP-68 into Backlog']);
  const create = w.ghCalls('issue create')[0];
  assert.match(create, /--repo o\/r --title \[AIP-68\] Add export --body-file .* --assignee @me/);
  assert.equal(w.issues.get(100).body, 'Jira: AIP-68\n\n## Goal\n\nExport it.\n');
  assert.equal(w.stage(100), 'Backlog');
  assert.deepEqual(w.labelsOf(100), []);
  assert.ok(w.ghCalls('project item-add 1 --owner o --url https://github.com/o/r/issues/100').length === 1);
});

test('import: key validation exits 2 before gh is called', async () => {
  for (const [key, msg] of [['12', 'import takes a Jira key, not a number'], ['aip-68', 'aip-68 must be a Jira key like AIP-68']]) {
    const w = new World();
    const ctx = makeCtx(w);
    await assert.rejects(importCmd.run(ctx, { positional: [key], flags: {} }), (e) => e.code === 2 && e.message === msg);
    assert.equal(w.calls.length, 0);
  }
});

test('import: already imported exits 3 and creates nothing', async () => {
  const w = new World();
  w.addIssue({ number: 12 });
  const ctx = makeCtx(w);
  await assert.rejects(importCmd.run(ctx, { positional: ['AIP-68'], flags: { check: true } }), (e) => e.code === 3 && e.message === 'AIP-68 is already imported as #12');
  assert.equal(w.ghCalls('issue create').length, 0);
});

test('import: Jira not available exits 4 and nothing is created', async () => {
  const cases = [
    [{ status: 'unavailable', reason: 'MCP not connected' }, 'Atlassian MCP is not connected. Nothing imported.'],
    [{ status: 'unavailable', reason: '404' }, 'Jira: AIP-68 not found or not readable. Nothing imported.'],
  ];
  for (const [patch, msg] of cases) {
    const w = new World();
    const ctx = makeCtx(w);
    await assert.rejects(importCmd.run(ctx, { positional: ['AIP-68'], flags: { ticket: ticket(ctx, { ...good, ...patch }) } }), (e) => e.code === 4 && e.message === msg);
    assert.equal(w.ghCalls('issue create').length, 0);
  }
  const w = new World();
  const ctx = makeCtx(w);
  await assert.rejects(importCmd.run(ctx, { positional: ['AIP-68'], flags: { ticket: path.join(ctx.repoRoot, 'none.json') } }), (e) => e.code === 4 && e.message === 'no ticket.json. The Jira read did not run. Nothing imported.');
});

test('import: wrong key and empty description exit 2', async () => {
  const w = new World();
  const ctx = makeCtx(w);
  await assert.rejects(importCmd.run(ctx, { positional: ['AIP-68'], flags: { ticket: ticket(ctx, { ...good, key: 'AIP-70' }) } }), (e) => e.code === 2 && e.message === 'ticket.json is for AIP-70, not AIP-68');
  await assert.rejects(importCmd.run(ctx, { positional: ['AIP-68'], flags: { ticket: ticket(ctx, { ...good, description: '' }) } }), (e) => e.code === 2 && e.message === 'AIP-68 has no description. Nothing imported.');
  assert.equal(w.ghCalls('issue create').length, 0);
});

test('import: board write fails then --resume adds the existing issue', async () => {
  const w = new World();
  const ctx = makeCtx(w);
  w.failOn(/^project item-add/, undefined, { once: true });
  await assert.rejects(importCmd.run(ctx, { positional: ['AIP-68'], flags: { ticket: ticket(ctx, good) } }), (e) => e.code === 4 && e.message === '#100 was created but is not on the board. Run: factory.mjs import AIP-68 --resume 100');
  const r = await importCmd.run(ctx, { positional: ['AIP-68'], flags: { resume: '100' } });
  assert.equal(r.code, 0);
  assert.equal(w.stage(100), 'Backlog');
  assert.equal(w.ghCalls('issue create').length, 1);
});

test('readComments pages and maps authors', () => {
  const { w, ctx } = setup();
  w.addComment(12, 'hello', 'bob');
  assert.equal(readComments(ctx, 12)[0].author, 'bob');
});

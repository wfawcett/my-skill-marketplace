import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import * as review from '../scripts/commands/review.mjs';
import * as validate from '../scripts/commands/validate.mjs';
import * as install from '../scripts/commands/install.mjs';
import { rankFiles, generatedMatchers } from '../scripts/commands/review.mjs';
import { evaluate, formatAge } from '../scripts/lib/audit.mjs';
import { run as auditRun } from '../scripts/commands/audit.mjs';
import { parseComment } from '../scripts/lib/comments.mjs';
import { validateConfig } from '../scripts/lib/config.mjs';
import { World, makeCtx, writeResult, NOW, rawConfig } from './helpers.mjs';

const BRANCH = 'factory: branch\nbranch: feature/AIP-68-add-export\ntime: t';
const evidence = (o) => `x\n<!-- factory:build-evidence ${JSON.stringify(o)} -->`;

// ---- review ----

const reviewSetup = ({ labels = ['needs-driver-review'], pr = {}, login = 'ana', assignees = ['ana'] } = {}) => {
  const w = new World();
  w.login = login;
  w.addIssue({ number: 12, stage: 'Review', labels, assignees });
  w.addComment(12, BRANCH);
  w.addPr(30, {
    body: evidence({ head_sha: 'abc123', humanAttention: ['src/a.js: new abstraction'] }),
    files: [{ path: 'src/small.js', additions: 2, deletions: 0 }, { path: 'src/big.js', additions: 50, deletions: 10 }, { path: 'package-lock.json', additions: 900, deletions: 0 }, { path: 'gen/x.js', additions: 500, deletions: 0 }],
    ...pr,
  });
  const ctx = makeCtx(w);
  fs.writeFileSync(path.join(ctx.repoRoot, '.gitattributes'), 'gen/* linguist-generated\n');
  return { w, ctx };
};
const rv = (ctx, flags) => review.run(ctx, { positional: ['12'], flags });

test('review prepare: mode from labels, JSON fields, ranked files exclude lock and generated files', async () => {
  for (const [labels, mode, assignees, login] of [[['needs-driver-review'], 'driver', ['ana'], 'ana'], [['needs-peer-review'], 'peer', ['ana'], 'cy']]) {
    const { ctx } = reviewSetup({ labels, assignees, login });
    const r = await rv(ctx, { prepare: true });
    const j = JSON.parse(r.out);
    assert.equal(r.code, 0);
    assert.equal(j.mode, mode);
    assert.deepEqual(Object.keys(j).filter((k) => ['mode', 'issue', 'pr', 'spec_path', 'build_evidence', 'human_attention', 'peer_changes', 'diff_stat', 'ranked_files'].includes(k)).length, 9);
    assert.deepEqual(j.human_attention, ['src/a.js: new abstraction']);
    assert.deepEqual(j.ranked_files.map((f) => f.path), ['src/big.js', 'src/small.js']);
    assert.equal(j.peer_changes, null);
  }
});

test('review: mode refusals', async () => {
  const cases = [
    [{ labels: [] }, '#12 has no review label'],
    [{ labels: ['needs-input'] }, '#12 has needs-input'],
    [{ labels: ['needs-driver-review', 'needs-peer-review'] }, '#12 has more than one needs-* label: needs-driver-review, needs-peer-review'],
    [{ labels: ['needs-driver-review'], login: 'ben' }, '#12 is driven by ana, not ben'],
    [{ labels: ['needs-peer-review'], login: 'ana' }, '#12 is driven by ana. A peer must be someone else.'],
  ];
  for (const [opts, msg] of cases) {
    const { ctx } = reviewSetup(opts);
    await assert.rejects(rv(ctx, { prepare: true }), (e) => e.code === 3 && e.message === msg);
  }
  const { w, ctx } = reviewSetup();
  w.board.get(12).stage = 'Implement';
  await assert.rejects(rv(ctx, { prepare: true }), (e) => e.code === 3 && e.message === '#12 is in Implement, not Review');
});

test('review: --as-driver overrides and records it', async () => {
  const { w, ctx } = reviewSetup({ login: 'ben' });
  await rv(ctx, { approve: true, 'as-driver': true });
  const c = w.commentsOf(12).map(parseComment).find((p) => p?.event === 'driver-review');
  assert.equal(c.fields.by, 'ben (override)');
});

test('review: untrusted evidence gives null human_attention with a warning, exit 0', async () => {
  const cases = [
    [evidence({ head_sha: 'abc123' }), 'build evidence has no humanAttention. Human attention unknown.'],
    [evidence({ head_sha: 'old', humanAttention: [] }), 'build evidence is stale. Human attention unknown.'],
    ['<!-- factory:build-evidence {oops -->', 'build evidence is not valid. Human attention unknown.'],
  ];
  for (const [body, warning] of cases) {
    const { ctx } = reviewSetup({ pr: { body } });
    const r = await rv(ctx, { prepare: true });
    const j = JSON.parse(r.out);
    assert.equal(r.code, 0);
    assert.equal(j.human_attention, null);
    assert.equal(j.warning, warning);
  }
  const { ctx } = reviewSetup({ pr: { body: 'no block' } });
  await assert.rejects(rv(ctx, { prepare: true }), (e) => e.code === 3 && e.message === 'PR #30 has no factory:build-evidence block. Run factory:implement 12 --rebuild.');
});

test('review: peer changes shown to the driver until the driver answers', async () => {
  const { w, ctx } = reviewSetup();
  w.addComment(12, 'factory: peer-review\nresult: changes\nby: cy\ntime: t\n\nRename the column.');
  let j = JSON.parse((await rv(ctx, { prepare: true })).out);
  assert.deepEqual(j.peer_changes, { by: 'cy', text: 'Rename the column.' });
  w.comments.get(12).push({ body: 'factory: driver-review\nresult: approved\ntime: t', created_at: '2099-01-01T00:00:00Z', user: { login: 'ana' } });
  j = JSON.parse((await rv(ctx, { prepare: true })).out);
  assert.equal(j.peer_changes, null);
});

test('review driver approve: PR ready, label replaced in one call, card stays in Review', async () => {
  const { w, ctx } = reviewSetup();
  const r = await rv(ctx, { approve: true });
  assert.deepEqual([r.code, r.out], [0, '#12: PR #30 ready, needs-peer-review']);
  assert.equal(w.prs.get(30).isDraft, false);
  assert.deepEqual(w.labelsOf(12), ['needs-peer-review']);
  assert.equal(w.ghCalls('issue edit').length, 1);
  assert.equal(w.stage(12), 'Review');
  const c = w.commentsOf(12).map(parseComment).find((p) => p?.event === 'driver-review');
  assert.deepEqual([c.fields.result, c.fields.by], ['approved', 'ana']);
});

test('review driver approve: an already ready PR skips gh pr ready and a rejected peer change is recorded', async () => {
  const { w, ctx } = reviewSetup({ pr: { isDraft: false } });
  w.addComment(12, 'factory: peer-review\nresult: changes\nby: cy\ntime: t\n\nfix');
  await rv(ctx, { approve: true });
  assert.equal(w.ghCalls('pr ready').length, 0);
  const c = w.commentsOf(12).map(parseComment).filter((p) => p?.event === 'driver-review')[0];
  assert.equal(c.fields.peer_changes, 'rejected');
});

test('review driver approve: label replace fails twice gives exit 4', async () => {
  const { w, ctx } = reviewSetup();
  w.failOn(/^issue edit 12 .*--add-label needs-peer-review/);
  await assert.rejects(rv(ctx, { approve: true }), (e) => e.code === 4 && e.message === 'PR #30 is ready but #12 still has needs-driver-review');
});

test('review driver changes: spec updated, label cleared, card to Backlog', async () => {
  const { w, ctx } = reviewSetup();
  const f = path.join(ctx.repoRoot, 'changes.md');
  fs.writeFileSync(f, 'Also export CSV.');
  const r = await rv(ctx, { changes: f });
  assert.equal(r.code, 0);
  assert.match(w.issues.get(12).body, /spec text\n\n## Changes requested 2026-12-06\n\nAlso export CSV\.\n$/);
  assert.equal(w.stage(12), 'Backlog');
  assert.deepEqual(w.labelsOf(12), []);
  const c = w.commentsOf(12).map(parseComment).find((p) => p?.event === 'driver-review');
  assert.equal(c.fields.result, 'changes');
});

test('review: an empty changes file exits 2 and changes nothing', async () => {
  const { w, ctx } = reviewSetup();
  const f = path.join(ctx.repoRoot, 'changes.md');
  fs.writeFileSync(f, '  \n');
  await assert.rejects(rv(ctx, { changes: f }), (e) => e.code === 2 && e.message === 'changes file is empty');
  assert.equal(w.stage(12), 'Review');
});

test('review peer approve: gh approval, label cleared, peer-review comment', async () => {
  const { w, ctx } = reviewSetup({ labels: ['needs-peer-review'], login: 'cy', pr: { isDraft: false } });
  const r = await rv(ctx, { approve: true });
  assert.deepEqual([r.code, r.out], [0, '#12: approved by cy. Run factory:merge 12']);
  assert.equal(w.prs.get(30).reviewDecision, 'APPROVED');
  assert.deepEqual(w.labelsOf(12), []);
  const c = w.commentsOf(12).map(parseComment).find((p) => p?.event === 'peer-review');
  assert.deepEqual([c.fields.result, c.fields.by], ['approved', 'cy']);
});

test('review peer approve on a draft PR exits 3', async () => {
  const { ctx } = reviewSetup({ labels: ['needs-peer-review'], login: 'cy' });
  await assert.rejects(rv(ctx, { approve: true }), (e) => e.code === 3 && e.message === 'PR #30 is a draft. The driver has not approved.');
});

test('review peer changes: request-changes review, needs-driver-review, comments posted', async () => {
  const { w, ctx } = reviewSetup({ labels: ['needs-peer-review'], login: 'cy', pr: { isDraft: false } });
  const f = path.join(ctx.repoRoot, 'changes.md');
  fs.writeFileSync(f, 'Rename the column.');
  await rv(ctx, { changes: f });
  assert.equal(w.prs.get(30).reviewDecision, 'CHANGES_REQUESTED');
  assert.deepEqual(w.labelsOf(12), ['needs-driver-review']);
  const c = w.commentsOf(12).map(parseComment).find((p) => p?.event === 'peer-review');
  assert.deepEqual([c.fields.result, c.block], ['changes', 'Rename the column.']);
  assert.equal(w.stage(12), 'Review');
});

test('rankFiles: sorted by lines, lock and generated excluded', () => {
  const files = [{ path: 'a.js', additions: 1, deletions: 1 }, { path: 'yarn.lock', additions: 99, deletions: 0 }, { path: 'dist/x.js', additions: 70, deletions: 0 }, { path: 'b.js', additions: 5, deletions: 5 }];
  assert.deepEqual(rankFiles(files, generatedMatchers('dist/** linguist-generated=true')).map((f) => f.path), ['b.js', 'a.js']);
});

// ---- validate ----

const validateSetup = (section) => {
  const w = new World();
  w.addIssue({ number: 12, stage: 'Validate', body: `Jira: AIP-68\n\nspec\n${section === null ? '' : `\n## Validation\n${section}\n`}` });
  return { w, ctx: makeCtx(w) };
};
const vd = (ctx, flags = {}) => validate.run(ctx, { positional: ['12'], flags });

test('validate: section parsing', () => {
  assert.deepEqual(validate.parseValidation('x\n## Validation\nmode: agentic\n1. a\n2. b\n## Other\nz'), { empty: false, mode: 'agentic', steps: ['1. a', '2. b'] });
  assert.equal(validate.parseValidation('## Validation\n1. a').mode, 'manual');
  assert.equal(validate.parseValidation('no section').empty, true);
  assert.equal(validate.parseValidation('## Validation\n\n## Next').empty, true);
  assert.throws(() => validate.parseValidation('## Validation\nmode: robot\n1. x'), (e) => e.code === 2 && e.message === 'unknown mode robot');
});

test('validate manual: prints numbered steps and the two commands, exit 3, changes nothing', async () => {
  const { w, ctx } = validateSetup('mode: manual\nopen /export');
  const r = await vd(ctx);
  assert.equal(r.code, 3);
  assert.equal(r.err, 'waiting for a result');
  assert.match(r.out, /1\. open \/export/);
  assert.match(r.out, /validate 12 --pass/);
  assert.equal(w.stage(12), 'Validate');
  assert.equal(ctx.spawns.length, 0);
});

test('validate: an empty section moves to Done with "no validation steps"', async () => {
  const { w, ctx } = validateSetup(null);
  const r = await vd(ctx);
  assert.equal(r.code, 0);
  assert.equal(w.stage(12), 'Done');
  assert.equal(w.commentsOf(12).map(parseComment).find((p) => p?.event === 'validated').fields.result, 'no validation steps');
});

test('validate: wrong stage refuses, including --pass in Done', async () => {
  const { w, ctx } = validateSetup('1. x');
  w.board.get(12).stage = 'Done';
  await assert.rejects(vd(ctx, { pass: true }), (e) => e.code === 3 && e.message === '#12 is in Done, not Validate');
});

test('validate --pass: validated comment, Done, issue closed', async () => {
  const { w, ctx } = validateSetup('1. x');
  const r = await vd(ctx, { pass: true });
  assert.equal(r.code, 0);
  assert.equal(w.stage(12), 'Done');
  assert.equal(w.issues.get(12).state, 'CLOSED');
  const c = w.commentsOf(12).map(parseComment).find((p) => p?.event === 'validated');
  assert.deepEqual([c.fields.result, c.fields.by], ['pass', 'ana']);
});

test('validate --fail: bug issue with link, bug label, Backlog, original to Done', async () => {
  const { w, ctx } = validateSetup('1. open /export');
  const f = path.join(ctx.repoRoot, 'evidence.md');
  fs.writeFileSync(f, 'Open /export and click Run\n\nSaw a 500 error.');
  const r = await vd(ctx, { fail: f });
  assert.deepEqual([r.code, r.out], [0, '#12: Done. Bug #100 in Backlog']);
  const bug = w.issues.get(100);
  assert.equal(bug.title, 'bug: Open /export and click Run');
  assert.match(bug.body, /^Found while validating #12 \(Jira: AIP-68\)\.\n\n## Failed step\nOpen \/export and click Run\n\n## Evidence\nOpen \/export and click Run\n\nSaw a 500 error\.\n$/);
  assert.deepEqual(w.labelsOf(100), ['bug']);
  assert.equal(w.stage(100), 'Backlog');
  assert.equal(w.stage(12), 'Done');
  assert.ok(!/^Jira:/.test(bug.body));
  assert.equal(w.commentsOf(12).map(parseComment).find((p) => p?.event === 'bug-filed').fields.bug, '#100');
});

test('validate --fail: board write fails then a re-run reuses the same bug', async () => {
  const { w, ctx } = validateSetup('1. x');
  const f = path.join(ctx.repoRoot, 'evidence.md');
  fs.writeFileSync(f, 'step one\nseen');
  w.failOn(/^project item-add/, undefined, { once: true });
  await assert.rejects(vd(ctx, { fail: f }), (e) => e.code === 4 && e.message === 'bug #100 created but not on the board; #12 is still in Validate');
  assert.equal(w.stage(12), 'Validate');
  await vd(ctx, { fail: f });
  assert.equal(w.ghCalls('issue create').length, 1);
  assert.equal(w.stage(100), 'Backlog');
  assert.equal(w.stage(12), 'Done');
});

const agentic = (result, extra) => {
  const { w, ctx } = validateSetup('mode: agentic\n1. open /export\n2. click Run');
  ctx.spawnClaude = async (spec) => { ctx.spawns.push(spec); const f = writeResult(spec, result); if (extra) extra(f); return { code: 0, signal: null, timedOut: false }; };
  return { w, ctx };
};
const rr = { schema: 'run-result/1', questions: [], reason: null };

test('validate agentic: dispatches headless with the profile, done passes', async () => {
  const { w, ctx } = agentic({ ...rr, status: 'done' });
  const r = await vd(ctx);
  assert.equal(r.code, 0);
  assert.equal(ctx.spawns[0].env.GUARDRAILS_PROFILE, 'headless');
  assert.equal(ctx.spawns[0].timeoutMs, 60 * 60000);
  assert.equal(fs.readFileSync(path.join(ctx.repoRoot, '.tmp/factory/12/validate/steps.md'), 'utf8'), '1. open /export\n2. click Run\n');
  assert.equal(w.stage(12), 'Done');
});

test('validate agentic: a failed step files a bug; an environment failure falls back to manual exit 3', async () => {
  const a = agentic({ ...rr, status: 'failed', failure_kind: 'code', reason: 'click Run did nothing' });
  const r = await vd(a.ctx);
  assert.equal(r.code, 0);
  assert.equal(a.w.issues.get(100).title, 'bug: click Run did nothing');
  const b = agentic({ ...rr, status: 'failed', failure_kind: 'environment', reason: 'no browser tool' });
  const r2 = await vd(b.ctx);
  assert.deepEqual([r2.code, r2.err], [3, 'agent could not run. Validate by hand']);
  assert.match(r2.out, /1\. open \/export/);
  assert.equal(b.w.stage(12), 'Validate');
  const c = validateSetup('mode: agentic\n1. a');
  c.ctx.spawnClaude = async () => ({ code: null, signal: 'SIGTERM', timedOut: true });
  assert.equal((await vd(c.ctx)).code, 3);
});

// ---- audit ----

const cfg = validateConfig(rawConfig()).config;
const ago = (minutes) => new Date(NOW.getTime() - minutes * 60000).toISOString();
const card = (o) => ({ number: 7, stage: 'Backlog', state: 'open', labels: [], createdAt: ago(60), lastMovedAt: null, hasMovedComment: true, activityAt: null, needsSince: {}, pr: null, ...o });
const ev = (cards, extra = {}) => evaluate({ rate: null, rateError: null, cards, ...extra }, cfg, NOW);
const H = 60;
const D = 1440;

test('audit: waiting by design is never flagged', () => {
  const quiet = [
    card({ stage: 'Backlog', createdAt: ago(2 * D), hasMovedComment: false }),
    card({ stage: 'Backlog', labels: ['needs-input'], needsSince: { 'needs-input': ago(D) }, hasMovedComment: false }),
    card({ stage: 'Ready', lastMovedAt: ago(3 * D), createdAt: ago(5 * D) }),
    card({ stage: 'Implement', lastMovedAt: ago(5 * H), activityAt: ago(30) }),
    card({ stage: 'Review', labels: ['needs-peer-review'], needsSince: { 'needs-peer-review': ago(2 * D) }, lastMovedAt: ago(2 * D) }),
    card({ stage: 'Review', pr: { number: 3, state: 'OPEN', isDraft: false, approved: true, checks: [] }, lastMovedAt: ago(D) }),
    card({ stage: 'Validate', activityAt: ago(D), lastMovedAt: ago(D) }),
    card({ stage: 'Done' }),
    card({ stage: 'Backlog', labels: ['bug'], createdAt: ago(D), hasMovedComment: false }),
  ];
  for (const c of quiet) assert.deepEqual(ev([c]), [], `${c.stage} ${c.labels}`);
});

test('audit: each flag with its detail', () => {
  const one = (c, extra) => ev([c], extra)[0];
  assert.deepEqual([one(card({ stage: 'Done' }), { rate: { limit: 5000, remaining: 120, reset: 'R' } }).kind, one(card({ stage: 'Done' }), { rate: { limit: 5000, remaining: 120, reset: 'R' } }).detail], ['rate-limit', '120 left (2%), resets at R']);
  const pr = { number: 30, state: 'OPEN', isDraft: true, approved: false, checks: [{ name: 'lint', bucket: 'fail' }] };
  let f = one(card({ number: 12, stage: 'Implement', pr, activityAt: ago(10), lastMovedAt: ago(20) }));
  assert.deepEqual([f.kind, f.detail], ['ci-failed', 'check lint failed']);
  f = one(card({ number: 12, stage: 'Review', pr: { number: 30, state: 'MERGED', isDraft: false, approved: true, checks: [] }, lastMovedAt: ago(D) }));
  assert.deepEqual([f.kind, f.detail], ['merged-by-hand', 'PR #30 merged, card still in Review']);
  f = one(card({ stage: 'Backlog', labels: ['needs-input'], needsSince: { 'needs-input': ago(4 * D) }, hasMovedComment: false }));
  assert.deepEqual([f.kind, f.detail], ['needs-old', 'needs-input for 96 hours']);
  f = one(card({ number: 6, stage: 'Review', labels: ['needs-peer-review'], needsSince: { 'needs-peer-review': ago(5 * D) }, lastMovedAt: ago(5 * D) }));
  assert.equal(f.detail, 'needs-peer-review for 120 hours');
  f = one(card({ number: 12, stage: 'Implement', activityAt: ago(180), lastMovedAt: ago(200) }));
  assert.deepEqual([f.kind, f.detail], ['stalled-build', 'no activity for 180 minutes']);
  f = one(card({ number: 5, stage: 'Validate', activityAt: ago(4 * D), lastMovedAt: ago(5 * D) }));
  assert.deepEqual([f.kind, f.detail], ['validate-idle', 'no activity for 96 hours']);
  f = one(card({ stage: 'Backlog', createdAt: ago(9 * D), hasMovedComment: false }));
  assert.deepEqual([f.kind, f.detail], ['stuck', 'no label for 216 hours']);
  f = one(card({ number: 9, stage: 'Ready', lastMovedAt: ago(8 * D), createdAt: ago(9 * D) }));
  assert.deepEqual([f.kind, f.detail], ['stuck', 'no label for 192 hours']);
  f = one(card({ number: 6, stage: 'Review', lastMovedAt: ago(D) }));
  assert.deepEqual([f.kind, f.detail], ['stuck', 'Review with no label and no approval']);
  f = one(card({ number: 8, stage: 'Implement', state: 'closed' }));
  assert.deepEqual([f.kind, f.detail], ['inconsistent', 'closed card outside Done']);
  f = one(card({ number: 3, labels: ['needs-input', 'needs-approval'], hasMovedComment: false }));
  assert.deepEqual([f.kind, f.detail], ['inconsistent', 'more than one needs-* label']);
  f = one(card({ number: 12, stage: 'Review', labels: ['needs-driver-review'], needsSince: { 'needs-driver-review': ago(60) }, hasMovedComment: false }));
  assert.deepEqual([f.kind, f.detail], ['inconsistent', 'move without comment']);
});

test('audit: ranked, with suggested commands, and thresholds are config values', () => {
  const found = ev([card({ number: 7, createdAt: ago(9 * D), hasMovedComment: false }), card({ number: 12, stage: 'Implement', pr: { number: 30, state: 'OPEN', isDraft: true, checks: [{ name: 'lint', bucket: 'fail' }] }, activityAt: ago(5), lastMovedAt: ago(10) })], { rate: { limit: 100, remaining: 1, reset: 'R' } });
  assert.deepEqual(found.map((f) => f.kind), ['rate-limit', 'ci-failed', 'stuck']);
  assert.equal(found[1].suggested_command, 'factory.mjs implement 12');
  assert.equal(found[2].suggested_command, 'factory.mjs refine 7');
  const old = card({ labels: ['needs-input'], needsSince: { 'needs-input': ago(5 * D) }, hasMovedComment: false });
  assert.equal(ev([old]).length, 1);
  const loose = validateConfig({ ...rawConfig(), audit: { needs_days: 10 } }).config;
  assert.deepEqual(evaluate({ rate: null, cards: [old] }, loose, NOW), []);
  assert.equal(formatAge(30), '30m');
  assert.equal(formatAge(600), '10h');
  assert.equal(formatAge(3 * D), '3d');
});

test('audit command: clean board, findings exit 1, JSON, reads only, gh failure exit 4', async () => {
  const w = new World();
  w.addIssue({ number: 7, stage: 'Backlog', createdAt: ago(60) });
  const ctx = makeCtx(w);
  let r = await auditRun(ctx, { flags: {} });
  assert.deepEqual([r.code, r.out], [0, 'board is healthy']);
  w.issues.get(7).createdAt = ago(9 * D);
  r = await auditRun(ctx, { flags: {} });
  assert.equal(r.code, 1);
  assert.match(r.out, /^1\. stuck #7 Backlog 9d no label for 216 hours$/);
  r = await auditRun(ctx, { flags: { json: true } });
  assert.equal(JSON.parse(r.out)[0].suggested_command, 'factory.mjs refine 7');
  assert.equal(w.ghCalls('issue edit').length + w.ghCalls('issue comment').length + w.ghCalls('project item-edit').length, 0);
  w.failOn(/^api rate_limit/);
  r = await auditRun(ctx, { flags: {} });
  assert.equal(r.code, 4);
  assert.match(r.out, /audit-error/);
});

// ---- install ----

test('gitignore handling', () => {
  assert.deepEqual(install.gitignoreUpdate(null), { text: '.tmp/*\n', changed: true });
  assert.equal(install.gitignoreUpdate('node_modules').text, 'node_modules\n.tmp/*\n');
  assert.equal(install.gitignoreUpdate('node_modules\n').text, 'node_modules\n.tmp/*\n');
  for (const t of ['.tmp/*\n', '.tmp/*\r\nx\r\n', '.tmp/\n']) assert.equal(install.gitignoreUpdate(t).changed, false);
});

test('install selftest: label rules and every move, ends in Done and closed', async () => {
  const w = new World();
  const ctx = makeCtx(w);
  const r = await install.run(ctx, { positional: [], flags: { selftest: true } });
  assert.deepEqual([r.code, r.out], [0, 'ok']);
  assert.equal(w.stage(100), 'Done');
  assert.equal(w.issues.get(100).state, 'CLOSED');
  assert.deepEqual(w.labelsOf(100), []);
});

test('install selftest: a failing step exits 1 naming the step', async () => {
  const w = new World();
  const ctx = makeCtx(w);
  w.failOn(/--add-label needs-peer-review/);
  const r = await install.run(ctx, { positional: [], flags: { selftest: true } });
  assert.equal(r.code, 1);
  assert.match(r.out, /selftest failed at: label needs-peer-review/);
});

test('install: needs exactly one mode; needsConfig only for selftest', async () => {
  const w = new World();
  const ctx = makeCtx(w);
  await assert.rejects(install.run(ctx, { positional: [], flags: {} }), (e) => e.code === 2);
  assert.equal(install.needsConfig({ plan: true }), false);
  assert.equal(install.needsConfig({ selftest: true }), true);
});

test('install --plan: marks create or exists and includes the guardrails plan and hash', async () => {
  const w = new World();
  w.labels.delete('bug');
  w.gh = ((orig) => function patched(args, opts) {
    if (args[0] === 'project' && args[1] === 'list') return JSON.stringify({ projects: [] });
    return orig.call(this, args, opts);
  })(w.gh);
  w.node = () => JSON.stringify({ plan_hash: 'h1', items: [{ name: 'guardrails.json', status: 'create' }] });
  const ctx = makeCtx(w);
  const runner = path.join(ctx.repoRoot, 'g.mjs');
  fs.writeFileSync(runner, '');
  const r = await install.run(ctx, { positional: [], flags: { plan: true, repo: 'o/r', 'guardrails-runner': runner } });
  const j = JSON.parse(r.out);
  assert.equal(r.code, 0);
  assert.equal(j.plan_hash, 'h1');
  assert.equal(j.factory.items.find((i) => i.name === 'label bug').status, 'create');
  assert.equal(j.factory.items.find((i) => i.name === 'label needs-input').status, 'exists');
  assert.equal(j.factory.items.find((i) => i.name === 'project Factory').status, 'create');
  assert.ok(!j.factory.items.some((i) => /baseline-approved/.test(i.name)));
  assert.equal(w.ghCalls('issue create').length + w.ghCalls('label create').length, 0);
});

test('install --plan: missing runner and bad repo', async () => {
  const w = new World();
  const ctx = makeCtx(w);
  await assert.rejects(install.run(ctx, { positional: [], flags: { plan: true, repo: 'o/r' } }), (e) => e.code === 3 && /guardrails runner not found/.test(e.message));
  await assert.rejects(install.run(ctx, { positional: [], flags: { plan: true, repo: 'nonsense' } }), (e) => e.code === 2);
});

test('install --apply: factory first, then guardrails; a guardrails failure stops with its code', async () => {
  const w = new World();
  w.labels.delete('needs-input');
  w.labels.delete('baseline-approved');
  const origGh = w.gh.bind(w);
  w.gh = (args, opts) => {
    const key = args.join(' ');
    if (/^(project (create|field-list|link)|label create)/.test(key)) w.calls.push(key);
    if (key.startsWith('project create')) return JSON.stringify({ number: 5, id: 'PVT_5' });
    if (key.startsWith('project field-list')) return JSON.stringify({ fields: [{ id: 'F5', name: 'Status', options: ['Backlog', 'Ready', 'Implement', 'Review', 'Validate', 'Done'].map((n) => ({ id: `opt-${n}`, name: n })) }] });
    if (key.startsWith('label create')) { w.labels.add(args[2]); return ''; }
    if (key.startsWith('project link')) return '';
    return origGh(args, opts);
  };
  const nodeCalls = [];
  w.node = (a) => { nodeCalls.push(a.join(' ')); w.labels.add('baseline-approved'); return 'guardrails applied'; };
  const ctx = makeCtx(w);
  const runner = path.join(ctx.repoRoot, 'g.mjs');
  fs.writeFileSync(runner, '');
  const flags = { apply: true, repo: 'o/r', project: 'new', field: 'Status', 'jira-url': 'https://x.atlassian.net', 'guardrails-plan-hash': 'h1', 'guardrails-runner': runner, linter: 'eslint', ci: 'yes' };
  const r = await install.run(ctx, { positional: [], flags });
  assert.equal(r.code, 0);
  assert.match(r.out, /label needs-input: created/);
  assert.match(r.out, /label baseline-approved: exists/);
  assert.match(r.out, /factory\.json: written/);
  const cfg = JSON.parse(fs.readFileSync(path.join(ctx.repoRoot, 'factory.json'), 'utf8'));
  assert.equal(cfg.board.project_number, 5);
  assert.equal(cfg.board.options.Review, 'opt-Review');
  assert.equal(fs.readFileSync(path.join(ctx.repoRoot, '.gitignore'), 'utf8'), '.tmp/*\n');
  assert.match(nodeCalls[0], /install --apply --plan-hash h1 --cwd .* --linter eslint --ci yes$/);
  assert.equal(w.ghCalls('label create').length, 1, 'baseline-approved is never created by factory');
  // second apply: nothing overwritten
  const r2 = await install.run(ctx, { positional: [], flags });
  assert.match(r2.out, /factory\.json: exists, left unchanged/);
  // guardrails failure
  w.node = () => { const e = new Error('x'); e.status = 3; e.stderr = 'hooks not installed'; throw e; };
  await assert.rejects(install.run(ctx, { positional: [], flags }), (e) => e.code === 3 && /guardrails install --apply failed: hooks not installed/.test(e.message));
});

test('install --apply: needs --jira-url when factory.json is absent and a plan hash always', async () => {
  const w = new World();
  const ctx = makeCtx(w);
  await assert.rejects(install.run(ctx, { positional: [], flags: { apply: true, repo: 'o/r' } }), (e) => e.code === 2 && /guardrails-plan-hash/.test(e.message));
  const runner = path.join(ctx.repoRoot, 'g.mjs');
  fs.writeFileSync(runner, '');
  await assert.rejects(install.run(ctx, { positional: [], flags: { apply: true, repo: 'o/r', 'guardrails-plan-hash': 'h', 'guardrails-runner': runner } }), (e) => e.code === 2 && /--jira-url/.test(e.message));
});

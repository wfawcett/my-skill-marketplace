import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { classify, fillPrompt, exitForVerdict, usageLine, runHeadless, checkPluginsEnabled, stamp, PROMPTS_DIR } from '../scripts/lib/headless.mjs';
import { checkDecisionLog } from '../scripts/lib/work.mjs';
import { splitComments, joinParts, parseComment } from '../scripts/lib/comments.mjs';
import * as refine from '../scripts/commands/refine.mjs';
import * as implement from '../scripts/commands/implement.mjs';
import { World, makeCtx, writeResult, tmpRepo, NOW } from './helpers.mjs';

const okOutcome = { code: 0, signal: null, timedOut: false };
const folderWith = (obj) => {
  const f = tmpRepo();
  if (obj !== undefined) fs.writeFileSync(path.join(f, 'run-result.json'), typeof obj === 'string' ? obj : JSON.stringify(obj));
  return f;
};
const base = { schema: 'run-result/1', questions: [], reason: null };

test('verdict table', () => {
  const v = (outcome, obj, minutes = 60) => classify({ runFolder: folderWith(obj), outcome, minutes });
  assert.deepEqual([v({ error: 'ENOENT' }).status, v({ error: 'ENOENT' }).failure_kind, v({ error: 'ENOENT' }).reason], ['failed', 'environment', 'claude could not start: ENOENT']);
  assert.equal(v({ code: 2 }).reason, 'claude exited 2');
  assert.equal(v({ code: null, signal: 'SIGKILL' }).reason, 'claude exited SIGKILL');
  assert.equal(v({ timedOut: true }, undefined, 150).reason, 'timed out after 150 minutes');
  assert.equal(v({ timedOut: true }).failure_kind, 'environment');
  assert.deepEqual([v(okOutcome).failure_kind, v(okOutcome).reason], ['code', 'run-result.json missing']);
  assert.equal(v(okOutcome, 'not json').reason, 'run-result.json is not valid');
  assert.equal(v(okOutcome, '[1]').reason, 'run-result.json is not valid');
  assert.equal(v(okOutcome, { ...base, schema: 'x/2', status: 'done' }).reason, 'unknown schema x/2');
  assert.equal(v(okOutcome, { ...base, status: 'weird' }).reason, 'unknown status weird');
  assert.equal(v(okOutcome, { ...base, status: 'needs-input' }).reason, 'needs-input with no questions');
  assert.equal(v(okOutcome, { ...base, status: 'done', questions: ['q'] }).reason, 'done with open questions');
  assert.deepEqual(v(okOutcome, { ...base, status: 'needs-input', questions: ['q'] }).questions, ['q']);
  assert.equal(v(okOutcome, { ...base, status: 'done' }).status, 'done');
  assert.deepEqual([v(okOutcome, { ...base, status: 'failed', failure_kind: 'code', reason: 'r' }).reason, v(okOutcome, { ...base, status: 'failed', failure_kind: 'code' }).reason], ['r', 'worker reported failed']);
  assert.equal(v(okOutcome, { ...base, status: 'failed', failure_kind: 'environment', reason: 'r' }).failure_kind, 'environment');
  for (const fk of [undefined, 'weird']) {
    const r = v(okOutcome, { ...base, status: 'failed', failure_kind: fk, reason: 'r' });
    assert.deepEqual([r.failure_kind, r.reason], ['code', 'missing failure_kind']);
  }
});

test('exit code per verdict', () => {
  assert.equal(exitForVerdict({ status: 'done' }), 0);
  assert.equal(exitForVerdict({ status: 'needs-input' }), 3);
  assert.equal(exitForVerdict({ status: 'failed', failure_kind: 'code' }), 1);
  assert.equal(exitForVerdict({ status: 'failed', failure_kind: 'environment' }), 4);
});

test('prompt placeholders: unfilled stops with exit 2', () => {
  assert.equal(fillPrompt('a {{x}} b', { x: 1 }), 'a 1 b');
  assert.throws(() => fillPrompt('a {{x}} {{y}}', { x: 1 }), (e) => e.code === 2 && /\{\{y\}\}/.test(e.message));
});

test('usage line and unknown usage', () => {
  const f = tmpRepo();
  assert.equal(usageLine(f), 'usage: unknown');
  fs.writeFileSync(path.join(f, 'claude-result.json'), JSON.stringify({ num_turns: 12, total_cost_usd: 0.456, duration_ms: 61500 }));
  assert.equal(usageLine(f), 'usage: 12 turns, $0.46, 62s');
  assert.equal(stamp(NOW), '20261206T100000Z');
});

test('launch: arguments, headless profile env, no allow list, no agent, old result deleted, one log per attempt', async () => {
  for (const [command, minutes, turns] of [['refine', 60, 60], ['implement', 150, 150], ['validate', 60, 60]]) {
    const w = new World();
    const ctx = makeCtx(w);
    const folder = path.join(ctx.repoRoot, '.tmp/factory/12', command);
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(path.join(folder, 'run-result.json'), 'old');
    let seenOld = true;
    ctx.spawnClaude = async (spec) => {
      seenOld = fs.existsSync(path.join(folder, 'run-result.json'));
      ctx.last = spec;
      writeResult(spec, { ...base, status: 'done' });
      return okOutcome;
    };
    const r = await runHeadless(ctx, { command, vars: { issue: 12, jira_key: 'AIP-68', branch: 'feature/AIP-68-x' }, cwd: '/w', runFolder: folder });
    const s = ctx.last;
    assert.equal(seenOld, false);
    assert.equal(s.cwd, '/w');
    assert.equal(s.env.GUARDRAILS_PROFILE, 'headless');
    assert.equal(s.timeoutMs, minutes * 60000);
    assert.deepEqual(s.args.filter((a, i) => i !== 1), ['-p', '--output-format', 'json', '--model', 'sonnet', '--max-turns', String(turns), '--permission-mode', 'acceptEdits']);
    for (const bad of ['--agent', '--allowedTools', '--allowed-tools', '--disallowedTools']) assert.ok(!s.args.includes(bad));
    assert.equal(path.basename(s.logPath), 'claude-20261206T100000Z.log');
    assert.equal(path.basename(s.stdoutPath), 'claude-result.json');
    assert.equal(r.verdict.status, 'done');
  }
});

test('plugins enabled check', () => {
  const wt = tmpRepo();
  assert.throws(() => checkPluginsEnabled(wt, ['engineering-design']), (e) => e.code === 3 && e.message === 'engineering-design is not enabled in .claude/settings.json');
  fs.mkdirSync(path.join(wt, '.claude'));
  fs.writeFileSync(path.join(wt, '.claude/settings.json'), JSON.stringify({ enabledPlugins: { 'engineering-design@chg-engineering': true, guardrails: false } }));
  checkPluginsEnabled(wt, ['engineering-design']);
  assert.throws(() => checkPluginsEnabled(wt, ['guardrails']), /guardrails is not enabled/);
});

test('decision log source check', () => {
  const entry = (id, src) => `## ${id} 2026-12-06T10:00:00Z step title\n- Source: ${src}\n- Ruling: x\n`;
  assert.deepEqual(checkDecisionLog(entry('D-001', 'spec') + entry('D-002', 'AI-inferred') + entry('D-003', 'user')), { failed: null, questions: [] });
  assert.equal(checkDecisionLog(entry('D-001', 'unknown')).questions.length, 1);
  assert.equal(checkDecisionLog('## D-001 t step x\n- Ruling: y\n').failed, 'decision log entry without source');
  assert.match(checkDecisionLog(entry('D-001', 'guess')).failed, /unknown source guess/);
});

// ---- refine ----

const refineSetup = (issue = {}) => {
  const w = new World();
  w.addIssue({ number: 12, title: '[AIP-68] Add export', ...issue });
  return w;
};
const goodLog = '## D-001 2026-12-06T10:00:00Z design pick\n- Source: spec\n';

const design = (folder, { log = goodLog, text = '# design' } = {}) => {
  fs.writeFileSync(path.join(folder, 'engineering-design.md'), text);
  fs.writeFileSync(path.join(folder, 'decision-log.md'), log);
};

test('refine: clean run posts branch, design, log, needs-approval; card stays in Backlog; no commit or push', async () => {
  const w = refineSetup();
  const ctx = makeCtx(w, { claude: (spec) => { const f = writeResult(spec, { ...base, status: 'done' }); design(f); return okOutcome; } });
  const r = await refine.run(ctx, { positional: ['12'], flags: {} });
  assert.deepEqual([r.code, r.out], [0, '#12: refined, needs-approval']);
  assert.equal(w.stage(12), 'Backlog');
  assert.deepEqual(w.labelsOf(12), ['needs-approval']);
  const events = w.commentsOf(12).map((c) => parseComment(c).event);
  assert.deepEqual(events, ['branch', 'engineering-design', 'decision-log', 'needs-approval']);
  assert.equal(parseComment(w.commentsOf(12)[0]).fields.branch, 'feature/AIP-68-add-export');
  assert.equal(joinParts(w.comments.get(12), 'engineering-design'), '# design');
  assert.ok(w.gitCalls.includes('fetch origin'));
  assert.ok(w.gitCalls.some((c) => c.startsWith('worktree add --detach')));
  assert.ok(w.gitCalls.some((c) => c.startsWith('worktree remove --force')));
  assert.equal(w.gitCalls.filter((c) => /^(commit|push|branch)\b/.test(c)).length, 0);
  const folder = path.join(ctx.repoRoot, '.tmp/factory/12/refine');
  assert.ok(fs.existsSync(path.join(folder, 'run-result.json')), 'run folder stays after the worktree goes');
  assert.equal(fs.readFileSync(path.join(folder, 'spec.md'), 'utf8'), w.issues.get(12).body);
  assert.equal(ctx.spawns[0].env.GUARDRAILS_PROFILE, 'headless');
});

test('refine: open questions give needs-input, one numbered comment, exit 3, no design comments', async () => {
  const w = refineSetup();
  const ctx = makeCtx(w, { claude: (spec) => { writeResult(spec, { ...base, status: 'needs-input', questions: ['Which auth provider?', 'Keep v1 route?'] }); return okOutcome; } });
  const r = await refine.run(ctx, { positional: ['12'], flags: {} });
  assert.deepEqual([r.code, r.out], [3, '#12: 2 open questions, needs-input']);
  assert.deepEqual(w.labelsOf(12), ['needs-input']);
  const q = w.commentsOf(12).map(parseComment).find((p) => p.event === 'needs-input');
  assert.equal(q.block, '1. Which auth provider?\n2. Keep v1 route?');
  assert.equal(w.commentsOf(12).map(parseComment).filter((p) => p.event === 'engineering-design').length, 0);
  assert.equal(w.stage(12), 'Backlog');
});

test('refine: re-run clears needs-input first and passes replies as answers.md', async () => {
  const w = refineSetup({ labels: ['needs-input'] });
  w.addComment(12, 'factory: needs-input\nreason: 1 open questions\ntime: t\n\n1. Which auth?');
  w.addComment(12, 'Use Okta.', 'ana');
  const ctx = makeCtx(w, { claude: (spec) => { const f = writeResult(spec, { ...base, status: 'done' }); design(f); return okOutcome; } });
  await refine.run(ctx, { positional: ['12'], flags: {} });
  const answers = fs.readFileSync(path.join(ctx.repoRoot, '.tmp/factory/12/refine/answers.md'), 'utf8');
  assert.match(answers, /Use Okta\./);
  assert.deepEqual(w.labelsOf(12), ['needs-approval']);
});

test('refine: preconditions', async () => {
  const cases = [
    [{ labels: ['needs-peer-review'] }, 3, '#12 has needs-peer-review'],
    [{ stage: 'Ready' }, 3, '#12 is in Ready, not Backlog'],
    [{ labels: ['needs-input', 'needs-approval'] }, 3, '#12 has more than one needs-* label: needs-input, needs-approval'],
    [{ body: 'no jira line', title: 'plain' }, 3, '#12 has no Jira key and is not a bug. Cannot name the branch.'],
  ];
  for (const [issue, code, msg] of cases) {
    const w = refineSetup(issue);
    const ctx = makeCtx(w);
    await assert.rejects(refine.run(ctx, { positional: ['12'], flags: {} }), (e) => e.code === code && e.message === msg);
    assert.equal(ctx.spawns.length, 0);
  }
});

test('refine: a stored branch comment is reused, never recomputed', async () => {
  const w = refineSetup();
  w.addComment(12, 'factory: branch\nbranch: feature/AIP-68-old-name\ntime: t');
  const ctx = makeCtx(w, { claude: (spec) => { const f = writeResult(spec, { ...base, status: 'done' }); design(f); return okOutcome; } });
  await refine.run(ctx, { positional: ['12'], flags: {} });
  assert.equal(w.commentsOf(12).map(parseComment).filter((p) => p.event === 'branch').length, 1);
  assert.match(ctx.spawns[0].args[1], /feature\/AIP-68-old-name/);
});

test('refine: failure (timeout) gives needs-input with reason and log path, exit 4', async () => {
  const w = refineSetup();
  const ctx = makeCtx(w, { claude: () => ({ code: null, signal: 'SIGTERM', timedOut: true }) });
  const r = await refine.run(ctx, { positional: ['12'], flags: {} });
  assert.deepEqual([r.code, r.err], [4, 'timed out after 60 minutes']);
  assert.deepEqual(w.labelsOf(12), ['needs-input']);
  const p = w.commentsOf(12).map(parseComment).find((x) => x.event === 'needs-input');
  assert.match(p.fields.log, /claude-20261206T100000Z\.log$/);
  assert.equal(p.fields.reason, 'timed out after 60 minutes');
  assert.ok(w.gitCalls.some((c) => c.startsWith('worktree remove --force')), 'worktree removed on any verdict');
});

test('refine: engineering-design not enabled exits 3 before claude starts', async () => {
  const w = refineSetup();
  w.worktreeSettings = { enabledPlugins: {} };
  const ctx = makeCtx(w);
  await assert.rejects(refine.run(ctx, { positional: ['12'], flags: {} }), (e) => e.code === 3 && e.message === 'engineering-design is not enabled in .claude/settings.json');
  assert.equal(ctx.spawns.length, 0);
});

test('refine: decision log with source unknown ends needs-input; entry without source fails', async () => {
  const w = refineSetup();
  const ctx = makeCtx(w, { claude: (spec) => { const f = writeResult(spec, { ...base, status: 'done' }); design(f, { log: '## D-001 t s x\n- Source: unknown\n' }); return okOutcome; } });
  const r = await refine.run(ctx, { positional: ['12'], flags: {} });
  assert.equal(r.code, 3);
  assert.deepEqual(w.labelsOf(12), ['needs-input']);
  const w2 = refineSetup();
  const ctx2 = makeCtx(w2, { claude: (spec) => { const f = writeResult(spec, { ...base, status: 'done' }); design(f, { log: '## D-001 t s x\n- Ruling: r\n' }); return okOutcome; } });
  const r2 = await refine.run(ctx2, { positional: ['12'], flags: {} });
  assert.deepEqual([r2.code, r2.err], [1, 'decision log entry without source']);
});

// ---- implement ----

const implSetup = ({ stage = 'Ready', labels = [], pr = {}, evidence, checks, guardrails = true } = {}) => {
  const w = new World();
  w.addIssue({ number: 12, stage, labels });
  w.addComment(12, 'factory: branch\nbranch: feature/AIP-68-add-export\ntime: t');
  for (const body of splitComments('engineering-design', '# design', {}, { now: NOW })) w.addComment(12, body);
  for (const body of splitComments('decision-log', goodLog, {}, { now: NOW })) w.addComment(12, body);
  const ev = evidence === undefined ? `<!-- factory:build-evidence ${JSON.stringify({ head_sha: 'abc123', humanAttention: ['x'] })} -->` : evidence;
  w.addPr(30, { body: `body\n${ev}`, ...pr });
  if (checks) w.checks.set(30, checks);
  const ctx = makeCtx(w, {
    claude: (spec) => {
      const f = writeResult(spec, { ...base, status: 'done', evidence: { pr_url: 'https://github.com/o/r/pull/30', head_sha: 'abc123' } });
      void f;
      return okOutcome;
    },
  });
  if (guardrails) fs.writeFileSync(path.join(ctx.repoRoot, 'guardrails.json'), '{}');
  return { w, ctx };
};
const impl = (ctx, flags = {}) => implement.run(ctx, { positional: ['12'], flags });

test('implement: all checks hold moves to Review with needs-driver-review', async () => {
  const { w, ctx } = implSetup();
  const r = await impl(ctx);
  assert.deepEqual([r.code, r.out], [0, '#12: PR #30 ready for the driver']);
  assert.equal(w.stage(12), 'Review');
  assert.deepEqual(w.labelsOf(12), ['needs-driver-review']);
  const events = w.commentsOf(12).map((c) => parseComment(c)).filter(Boolean).map((p) => p.event);
  assert.ok(events.includes('driver-review'));
  const moves = w.commentsOf(12).map(parseComment).filter((p) => p?.event === 'moved');
  assert.equal(moves[0].fields.reason, 'implement started by ana');
  assert.match(moves[1].fields.reason, /^PR #30 ready, usage: unknown$/);
  const folder = path.join(ctx.repoRoot, '.tmp/factory/12/implement');
  for (const f of ['engineering-design.md', 'decision-log.md', 'product-spec.md', 'answers.md']) assert.ok(fs.existsSync(path.join(folder, f)), f);
  assert.equal(ctx.spawns[0].env.GUARDRAILS_PROFILE, 'headless');
  assert.ok(w.gitCalls.some((c) => c.startsWith('worktree add -b feature/AIP-68-add-export')));
  assert.equal(w.gitCalls.filter((c) => /^push\b/.test(c)).length, 0);
  assert.equal(w.ghCalls('pr merge').length + w.ghCalls('pr ready').length, 0);
});

test('implement: preconditions', async () => {
  const cases = [
    [{ stage: 'Backlog' }, {}, 3, '#12 is in Backlog, not Ready'],
    [{ stage: 'Review', labels: ['needs-peer-review'] }, {}, 3, '#12 is in Review, not Ready. Run factory:implement 12 --rebuild.'],
    [{ stage: 'Ready', labels: ['needs-input'] }, {}, 3, '#12 is in Ready with needs-input'],
    [{ stage: 'Ready' }, { rebuild: true }, 2, '--rebuild applies only to a card in Review'],
  ];
  for (const [issue, flags, code, msg] of cases) {
    const { ctx } = implSetup(issue);
    await assert.rejects(impl(ctx, flags), (e) => e.code === code && e.message === msg);
    assert.equal(ctx.spawns.length, 0);
  }
});

test('implement: Implement + needs-input re-runs and clears the label first', async () => {
  const { w, ctx } = implSetup({ stage: 'Implement', labels: ['needs-input'] });
  const r = await impl(ctx);
  assert.equal(r.code, 0);
  assert.equal(w.stage(12), 'Review');
});

test('implement --rebuild: Review -> Implement, clears every needs-* including peer', async () => {
  const { w, ctx } = implSetup({ stage: 'Review', labels: ['needs-peer-review'], pr: { isDraft: true } });
  const r = await impl(ctx, { rebuild: true });
  assert.equal(r.code, 0);
  const moves = w.commentsOf(12).map(parseComment).filter((p) => p?.event === 'moved');
  assert.equal(moves[0].fields.reason, 'rebuild requested by ana');
  assert.equal(w.stage(12), 'Review');
  assert.deepEqual(w.labelsOf(12), ['needs-driver-review']);
});

test('implement: no guardrails.json is a hard stop with needs-input, exit 3, no move, no claude', async () => {
  const { w, ctx } = implSetup({ guardrails: false });
  const r = await impl(ctx);
  assert.equal(r.code, 3);
  assert.equal(r.err, 'run /guardrails:install');
  assert.deepEqual(w.labelsOf(12), ['needs-input']);
  assert.equal(w.stage(12), 'Ready');
  assert.equal(ctx.spawns.length, 0);
});

test('implement: missing branch or design comments exit 3 and nothing changes', async () => {
  const w = new World();
  w.addIssue({ number: 12, stage: 'Ready' });
  const ctx = makeCtx(w);
  fs.writeFileSync(path.join(ctx.repoRoot, 'guardrails.json'), '{}');
  await assert.rejects(impl(ctx), (e) => e.code === 3 && e.message === '#12 has no branch. Run factory:refine.');
  w.addComment(12, 'factory: branch\nbranch: feature/AIP-68-add-export\ntime: t');
  await assert.rejects(impl(ctx), (e) => e.code === 3 && e.message === '#12 has no engineering design. Run factory:refine.');
  const parts = splitComments('engineering-design', 'x'.repeat(130000), {}, { now: NOW });
  w.addComment(12, parts[0]);
  w.addComment(12, parts[2]);
  await assert.rejects(impl(ctx), (e) => e.code === 3 && e.message === 'engineering-design part 2/3 is missing');
  assert.equal(w.stage(12), 'Ready');
});

test('implement: one check fails gives needs-input with the reason, card stays in Implement', async () => {
  const cases = [
    [{ pr: { isDraft: false } }, 3, 'PR #30 is not a draft'],
    [{ checks: [{ name: 'lint', bucket: 'fail', link: 'https://github.com/o/r/actions/runs/77' }] }, 3, /^CI check lint failed, last 40 lines of its failed log\n/],
    [{ checks: [{ name: 'lint', bucket: 'pending' }] }, 3, 'CI is still pending. Build should have waited.'],
    [{ checks: [] }, 3, 'PR #30 has no CI checks'],
    [{ evidence: '' }, 3, 'PR #30 has no factory:build-evidence block. Build did not record the gate.'],
    [{ evidence: `<!-- factory:build-evidence ${JSON.stringify({ head_sha: 'abc' })} -->`, pr: { headRefOid: 'def' } }, 3, 'build evidence is for abc, PR head is def'],
  ];
  for (const [setup, code, msg] of cases) {
    const { w, ctx } = implSetup(setup);
    const r = await impl(ctx);
    assert.equal(r.code, code);
    if (msg instanceof RegExp) assert.match(r.err, msg);
    else assert.equal(r.err, msg);
    assert.equal(w.stage(12), 'Implement');
    assert.deepEqual(w.labelsOf(12), ['needs-input']);
  }
});

test('implement: guardrails-result.json with a stale head_sha fails the check', async () => {
  const { w, ctx } = implSetup();
  const folder = path.join(ctx.repoRoot, '.tmp/factory/12/implement');
  const spawn = ctx.spawnClaude;
  ctx.spawnClaude = async (spec) => { const o = await spawn(spec); fs.writeFileSync(path.join(folder, 'guardrails-result.json'), JSON.stringify({ head_sha: 'zzz' })); return o; };
  const r = await impl(ctx);
  assert.deepEqual([r.code, r.err], [3, 'guardrails result is for zzz, PR head is abc123']);
  assert.equal(w.stage(12), 'Implement');
});

test('implement: no pr_url means no PR for the run', async () => {
  const { w, ctx } = implSetup();
  ctx.spawnClaude = async (spec) => { writeResult(spec, { ...base, status: 'done' }); return okOutcome; };
  const r = await impl(ctx);
  assert.deepEqual([r.code, r.err], [3, 'no PR for the run']);
  assert.equal(w.stage(12), 'Implement');
});

test('implement: headless verdicts map to exit 1, 3 and 4 with needs-input', async () => {
  const runs = [
    [{ ...base, status: 'failed', failure_kind: 'code', reason: 'tests red' }, 1, 'tests red'],
    [{ ...base, status: 'failed', failure_kind: 'environment', reason: 'gh down' }, 4, 'gh down'],
    [{ ...base, status: 'failed', reason: 'r' }, 1, 'missing failure_kind'],
    [{ ...base, status: 'needs-input', questions: ['Which db?'] }, 3, null],
    [{ ...base, status: 'needs-input' }, 1, 'needs-input with no questions'],
  ];
  for (const [result, code, err] of runs) {
    const { w, ctx } = implSetup();
    ctx.spawnClaude = async (spec) => { writeResult(spec, result); return okOutcome; };
    const r = await impl(ctx);
    assert.equal(r.code, code);
    if (err) assert.equal(r.err, err);
    assert.deepEqual(w.labelsOf(12), ['needs-input']);
    assert.equal(w.stage(12), 'Implement');
  }
});

test('implement: timeout is exit 4 with the minutes in the reason', async () => {
  const { ctx } = implSetup();
  ctx.spawnClaude = async () => ({ code: null, signal: 'SIGKILL', timedOut: true });
  const r = await impl(ctx);
  assert.deepEqual([r.code, r.err], [4, 'timed out after 150 minutes']);
});

test('implement: a changed decision log goes back to the issue, an unchanged one does not', async () => {
  const { w, ctx } = implSetup();
  const spawn = ctx.spawnClaude;
  ctx.spawnClaude = async (spec) => {
    const o = await spawn(spec);
    fs.appendFileSync(path.join(ctx.repoRoot, '.tmp/factory/12/implement/decision-log.md'), '## D-002 t build x\n- Source: engineer\n');
    return o;
  };
  await impl(ctx);
  assert.match(joinParts(w.comments.get(12), 'decision-log'), /D-002/);
  const { w: w2, ctx: ctx2 } = implSetup();
  await impl(ctx2);
  assert.equal(w2.commentsOf(12).map(parseComment).filter((p) => p?.event === 'decision-log').length, 1);
});

test('implement: a dirty reused worktree stops with needs-input and exit 3', async () => {
  const { w, ctx } = implSetup();
  const wt = path.join(ctx.repoRoot, '.tmp/factory-worktrees/12');
  fs.mkdirSync(wt, { recursive: true });
  w.worktreeBranch = 'feature/AIP-68-add-export';
  w.dirty = true;
  const r = await impl(ctx);
  assert.equal(r.code, 3);
  assert.match(r.err, /uncommitted changes/);
  assert.equal(ctx.spawns.length, 0);
});

test('prompt files fill with no placeholder left', () => {
  for (const c of ['refine', 'implement', 'validate']) {
    const t = fs.readFileSync(path.join(PROMPTS_DIR, `${c}.md`), 'utf8');
    fillPrompt(t, { issue: 1, jira_key: 'A-1', branch: 'b', run_folder: '/f', result_file: '/f/run-result.json' });
  }
});

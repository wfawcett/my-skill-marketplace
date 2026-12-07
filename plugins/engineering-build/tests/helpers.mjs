// Test fixtures: a temp git repo with a worktree, a local bare origin, a fake
// guardrails runner and a fake gh.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const HERE = path.dirname(fileURLToPath(import.meta.url));
export const SCRIPTS = path.join(HERE, '..', 'scripts');
export const BUILD = path.join(SCRIPTS, 'build.mjs');

export const run = (cmd, args, opts = {}) => {
  const env = { ...process.env, ...(opts.env || {}) };
  delete env.NODE_TEST_CONTEXT;
  return spawnSync(cmd, args, { encoding: 'utf8', ...opts, env });
};
export const git = (cwd, ...args) => {
  const r = run('git', args, { cwd });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
};
export const write = (p, text) => {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, text);
};

export const SPEC = `# Design

### This repo's changes
Adds the sum in \`src/add.mjs\`.

### Important decisions relevant to this repo
| Decision | Source | Evidence |
|---|---|---|
| Use plain functions | spec | ticket |
| Return the number | AI-inferred | src/add.mjs |

### Acceptance criteria this repo must satisfy
| Criteria | Test name | Test outcome (expected) |
|---|---|---|
| add returns the sum | adds two numbers | pass |

### Open Non-blocker follow-ups
- Non-blocker: naming. Default assumption: keep the name add
`;

const FAKE_GATE = `import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
const a = process.argv.slice(2);
const out = a[a.indexOf('--out') + 1];
const head = spawnSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).stdout.trim();
fs.appendFileSync(process.env.FAKE_LOG || '/dev/null', 'gate ' + a.join(' ') + '\\n');
const res = { schema: 'guardrails-result/1', tier: a[1], ok: true, exitCode: 0, head_sha: head, humanAttention: [{ kind: 'protected-file-changed', path: 'x' }] };
if (out) fs.writeFileSync(out, JSON.stringify(res));
process.exit(Number(process.env.FAKE_GATE_EXIT || 0));
`;

const FAKE_GH = `#!/usr/bin/env node
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
const a = process.argv.slice(2);
const cfg = JSON.parse(fs.readFileSync(process.env.FAKE_GH_CFG, 'utf8'));
fs.appendFileSync(process.env.FAKE_LOG, 'gh ' + a.join(' ') + '\\n');
const j = a.join(' ');
if (j.startsWith('auth status')) process.exit(cfg.auth === false ? 1 : 0);
if (j.startsWith('pr list')) { console.log(JSON.stringify(cfg.prs || [])); process.exit(0); }
if (j.startsWith('pr create')) { console.log(cfg.createUrl || 'https://github.com/o/r/pull/7'); process.exit(0); }
if (j.startsWith('pr ready --undo')) process.exit(cfg.undoFail ? 1 : 0);
if (j.startsWith('pr edit') || j.startsWith('pr comment')) process.exit(0);
if (j.startsWith('pr view')) {
  const head = spawnSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).stdout.trim();
  console.log(JSON.stringify({ headRefOid: head })); process.exit(0);
}
if (j.startsWith('pr checks')) {
  const seq = cfg.sequence || [cfg.checks || []];
  const cur = seq.length > 1 ? seq.shift() : seq[0];
  fs.writeFileSync(process.env.FAKE_GH_CFG, JSON.stringify(cfg));
  console.log(JSON.stringify(cur)); process.exit(0);
}
if (j.startsWith('run view')) { console.log('Error: assertion failed in build step'); process.exit(0); }
process.exit(0);
`;

/** Make a repo, a bare origin and a worktree on a feature branch. */
export function makeRepo({ guardrails, hook = true } = {}) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'eb-')));
  const main = path.join(root, 'main');
  const origin = path.join(root, 'origin.git');
  fs.mkdirSync(main);
  git(main, 'init', '-q', '-b', 'main');
  git(main, 'config', 'user.email', 't@example.com');
  git(main, 'config', 'user.name', 'T');
  git(main, 'config', 'commit.gpgsign', 'false');
  const cfg = guardrails === undefined ? { version: 1, gate: { test: [['node', '--test', '--test-reporter=tap']], beforeDraftPr: 'full' } } : guardrails;
  if (cfg) write(path.join(main, 'guardrails.json'), JSON.stringify(cfg));
  write(path.join(main, 'scripts', 'guardrails', 'guardrails.mjs'), FAKE_GATE);
  write(path.join(main, 'src', 'add.mjs'), 'export const add = () => 0;\n');
  write(path.join(main, 'docs', 'readme.md'), '# docs\n');
  write(path.join(main, 'src', 'dead.mjs'), 'export const dead = 1;\nexport const dead2 = 2;\n');
  git(main, 'add', '-A');
  git(main, 'commit', '-q', '-m', 'base');
  run('git', ['init', '-q', '--bare', origin]);
  git(main, 'remote', 'add', 'origin', origin);
  git(main, 'push', '-q', '-u', 'origin', 'main');
  if (hook) {
    const h = path.join(main, '.git', 'hooks', 'pre-commit');
    write(h, '#!/bin/sh\nexit 0\n');
    fs.chmodSync(h, 0o755);
  }
  const wt = path.join(root, 'wt');
  const branch = 'feature/AIP-1-add-thing';
  git(main, 'worktree', 'add', '-q', wt, '-b', branch);
  const runDir = path.join(root, 'run');
  fs.mkdirSync(runDir);
  write(path.join(runDir, 'spec.md'), SPEC);
  write(path.join(runDir, 'product.md'), 'Product spec: add two numbers.\n');
  const ghPath = path.join(root, 'fake-gh.mjs');
  write(ghPath, FAKE_GH);
  fs.chmodSync(ghPath, 0o755);
  const ghCfg = path.join(root, 'gh-cfg.json');
  write(ghCfg, JSON.stringify({}));
  const log = path.join(root, 'fake.log');
  write(log, '');
  const env = { BUILD_GH: ghPath, FAKE_GH_CFG: ghCfg, FAKE_LOG: log, BUILD_CI_INTERVAL_MS: '10', GIT_AUTHOR_NAME: 'T', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 'T', GIT_COMMITTER_EMAIL: 't@example.com' };
  const ctx = { root, main, wt, branch, runDir, ghCfg, log, env, origin };
  /** Run a build.mjs subcommand. Returns { code, out (parsed JSON), stderr, raw }. */
  ctx.b = (args, { input, extraEnv } = {}) => {
    const common = ['--run-dir', runDir, ...(args.includes('--worktree') ? [] : ['--worktree', wt]), '--json'];
    const r = run('node', [BUILD, ...args, ...common], { input, env: { ...env, ...(extraEnv || {}) }, cwd: wt });
    let out = null;
    try {
      out = JSON.parse(r.stdout);
    } catch {
      out = null;
    }
    return { code: r.status, out, stderr: r.stderr, raw: r.stdout };
  };
  ctx.init = (over = {}) => {
    const f = { spec: path.join(runDir, 'spec.md'), 'product-spec': path.join(runDir, 'product.md'), branch, base: 'main', issue: '12', key: 'AIP-1', title: 'Add numbers', ...over };
    return ctx.b(['init', ...Object.entries(f).flatMap(([k, v]) => [`--${k}`, v])]);
  };
  ctx.result = () => JSON.parse(fs.readFileSync(path.join(runDir, 'run-result.json'), 'utf8'));
  ctx.ledger = () => JSON.parse(fs.readFileSync(path.join(runDir, 'tasks.json'), 'utf8'));
  ctx.plan = (tasks) => ctx.b(['plan-write', '--stdin'], { input: JSON.stringify({ tasks }) });
  return ctx;
}

export const T1 = {
  id: 'T1',
  title: 'Add returns the sum',
  kind: 'feature',
  acs: ['AC-1'],
  files: ['src/add.mjs', 'tests/add.test.mjs'],
  depends_on: [],
  tdd: 'required',
  notes: 'src/add.mjs:1',
};

export const TEST_FILE = `import test from 'node:test';
import assert from 'node:assert/strict';
import { add } from '../src/add.mjs';
test('adds two numbers', () => { assert.equal(add(1, 2), 3); });
`;

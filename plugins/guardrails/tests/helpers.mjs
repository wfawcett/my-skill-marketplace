import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, writeFileSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
export const PLUGIN = resolve(here, '..');
export const BUNDLE = join(PLUGIN, 'scripts', 'guardrails.mjs');

export function sh(cwd, cmd, args, env) {
  return spawnSync(cmd, args, { cwd, encoding: 'utf8', env: { ...process.env, ...env } });
}

export function writeFiles(dir, files) {
  for (const [rel, content] of Object.entries(files)) {
    const abs = join(dir, rel);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, typeof content === 'string' ? content : JSON.stringify(content, null, 2) + '\n');
  }
}

// A temp git repo with the given files, committed.
export function makeRepo(files = {}, { commit = true } = {}) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'guardrails-test-')));
  sh(dir, 'git', ['init', '-q', '-b', 'main']);
  sh(dir, 'git', ['config', 'user.email', 't@example.com']);
  sh(dir, 'git', ['config', 'user.name', 'T']);
  sh(dir, 'git', ['config', 'commit.gpgsign', 'false']);
  writeFiles(dir, { '.gitignore': 'node_modules\n.tmp\n', ...files });
  if (commit) {
    sh(dir, 'git', ['add', '-A']);
    sh(dir, 'git', ['commit', '-q', '-m', 'init']);
  }
  return dir;
}

export function commitAll(dir, msg = 'c') {
  sh(dir, 'git', ['add', '-A']);
  return sh(dir, 'git', ['commit', '-q', '-m', msg]);
}

export function cli(args, { cwd, input, env } = {}) {
  const r = spawnSync(process.execPath, [BUNDLE, ...args], { cwd, input, encoding: 'utf8', env: { ...process.env, ...env } });
  return { status: r.status, stdout: r.stdout, stderr: r.stderr };
}

export function fakeBin(dir, name, script) {
  const p = join(dir, name);
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, `#!/bin/sh\n${script}\n`);
  chmodSync(p, 0o755);
  return p;
}

export const baseConfig = (extra = {}) => ({
  version: 2,
  checks: [{ id: 'no-suppressions', tier: 'quick', scope: 'files', builtin: 'no-suppressions' }],
  ...extra,
});

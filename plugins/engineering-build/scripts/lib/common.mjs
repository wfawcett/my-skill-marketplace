// Shared helpers for the engineering-build scripts. Zero dependencies.
// Exit codes are the table in behavior/TARGET.md.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const EXIT = { OK: 0, FAILED: 1, USAGE: 2, NEEDS: 3, ENV: 4 };

/** A failure that maps to an exit code. */
export class Fail extends Error {
  constructor(code, message, opts = {}) {
    super(message);
    this.code = code;
    this.questions = opts.questions || null;
    this.reason = opts.reason || message;
    this.extra = opts.extra || null;
  }
}
export const usage = (m) => new Fail(EXIT.USAGE, m);
export const failed = (m, o) => new Fail(EXIT.FAILED, m, o);
export const needs = (m, questions) => new Fail(EXIT.NEEDS, m, { questions: questions || [m] });
export const envFail = (m) => new Fail(EXIT.ENV, m);

const BOOLEAN_FLAGS = new Set(['json', 'stdin', 'check', 'refactor', 'headless', 'help', 'record']);

/** Parse argv into positionals and flags. Repeated flags become arrays. */
export function parseArgs(argv) {
  const _ = [];
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      let key = a.slice(2);
      let val;
      const eq = key.indexOf('=');
      if (eq >= 0) {
        val = key.slice(eq + 1);
        key = key.slice(0, eq);
      } else if (BOOLEAN_FLAGS.has(key)) {
        val = true;
      } else if (i + 1 < argv.length && !argv[i + 1].startsWith('--')) {
        val = argv[++i];
      } else {
        val = true;
      }
      if (key in flags) flags[key] = [].concat(flags[key], val);
      else flags[key] = val;
    } else _.push(a);
  }
  return { _, flags };
}

export const asList = (v) => (v === undefined ? [] : [].concat(v));

export function sh(cmd, args, opts = {}) {
  // A nested "node --test" must not think it runs inside another test runner.
  const env = { ...process.env, ...(opts.env || {}) };
  delete env.NODE_TEST_CONTEXT;
  const r = spawnSync(cmd, args, {
    cwd: opts.cwd,
    input: opts.input,
    env,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    timeout: opts.timeout,
  });
  return {
    status: r.error ? (r.error.code === 'ETIMEDOUT' ? 124 : 127) : r.status === null ? 124 : r.status,
    stdout: r.stdout || '',
    stderr: r.stderr || (r.error ? String(r.error.message) : ''),
    missing: !!(r.error && r.error.code === 'ENOENT'),
    timedOut: !!(r.error && r.error.code === 'ETIMEDOUT'),
  };
}

export function git(cwd, ...args) {
  return sh('git', args, { cwd });
}

/** git that must succeed, otherwise exit 4 (environment). */
export function gitOk(cwd, ...args) {
  const r = git(cwd, ...args);
  if (r.missing) throw envFail('git is not installed');
  if (r.status !== 0) throw envFail(`git ${args.join(' ')} failed: ${(r.stderr || r.stdout).trim()}`);
  return r.stdout.trim();
}

export const GH = () => process.env.BUILD_GH || 'gh';
export const gh = (cwd, args, opts = {}) => sh(GH(), args, { cwd, ...opts });

export const sha256 = (s) => createHash('sha256').update(s).digest('hex');
export const fileHash = (p) => sha256(fs.readFileSync(p));
export const nowIso = () => new Date().toISOString().replace(/\.\d+Z$/, 'Z');

export function readJson(p) {
  try {
    return JSON.parse(fs.readFileSync(p, 'utf8'));
  } catch (e) {
    throw usage(`cannot read JSON file ${p}: ${e.message}`);
  }
}

export function writeJson(p, obj) {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  const tmp = `${p}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2) + '\n');
  fs.renameSync(tmp, p);
}

export function readStdin() {
  try {
    return fs.readFileSync(0, 'utf8');
  } catch {
    return '';
  }
}

/** Glob to RegExp: ** crosses folders, * and ? do not. */
export function globToRegExp(glob) {
  let re = '';
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i];
    if (c === '*') {
      if (glob[i + 1] === '*') {
        i++;
        if (glob[i + 1] === '/') {
          i++;
          re += '(?:.*/)?';
        } else re += '.*';
      } else re += '[^/]*';
    } else if (c === '?') re += '[^/]';
    else re += c.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`^${re}$`);
}
export const matchAny = (p, globs) => globs.some((g) => globToRegExp(g).test(p));

export const DEFAULT_GLOBS = {
  test: ['**/*.test.*', '**/*.spec.*', '**/__tests__/**', '**/test/**', '**/tests/**'],
  docs: ['**/*.md', '**/*.mdx', 'docs/**'],
  config: ['**/*.json', '**/*.yml', '**/*.yaml', '**/*.toml', '**/.*rc'],
};

export const BRANCH_FEATURE = /^feature\/[A-Z][A-Z0-9]*-\d+-[a-z0-9][a-z0-9._-]*$/;
export const BRANCH_BUGFIX = /^bugfix\/\d+-[a-z0-9][a-z0-9._-]*$/;
export const branchOk = (b) => BRANCH_FEATURE.test(b) || BRANCH_BUGFIX.test(b);

/** Changed paths in the worktree against HEAD, tracked and untracked. */
export function changedFiles(cwd) {
  const r = git(cwd, 'status', '--porcelain', '-uall');
  if (r.status !== 0) throw envFail(`git status failed: ${r.stderr.trim()}`);
  return r.stdout
    .split('\n')
    .filter(Boolean)
    .map((l) => {
      let p = l.slice(3);
      if (p.includes(' -> ')) p = p.split(' -> ')[1];
      if (p.startsWith('"') && p.endsWith('"')) p = p.slice(1, -1);
      return p;
    });
}

/** Run the repo test command (array of argv arrays) and return combined output. */
export function runTests(cwd, testCmd) {
  let out = '';
  let status = 0;
  for (const argv of testCmd) {
    const r = sh(argv[0], argv.slice(1), { cwd });
    out += r.stdout + (r.stderr ? '\n' + r.stderr : '');
    if (r.status !== 0 && status === 0) status = r.status;
  }
  return { status, output: out };
}

/** Read test names from runner output. TAP and spec-style reporters. */
export function parseTestOutput(text) {
  const passed = new Set();
  const failedSet = new Set();
  let method = 'text';
  const clean = (n) => n.replace(/\s+\(\d+(\.\d+)?m?s\)\s*$/, '').replace(/\s+# .*$/, '').trim();
  for (const raw of text.split('\n')) {
    const line = raw.replace(/\x1b\[[0-9;]*m/g, '');
    let m = /^\s*(not ok|ok)\s+\d+\s*-?\s*(.*)$/.exec(line);
    if (m) {
      method = 'tap';
      const name = clean(m[2]);
      if (name && !/# (SKIP|TODO)/i.test(m[2])) (m[1] === 'ok' ? passed : failedSet).add(name);
      continue;
    }
    m = /^\s*([✔✓✖✕])\s+(.*)$/u.exec(line);
    if (m) {
      if (method === 'text') method = 'spec';
      const name = clean(m[2]);
      if (!name) continue;
      (m[1] === '✔' || m[1] === '✓' ? passed : failedSet).add(name);
    }
  }
  for (const f of failedSet) passed.delete(f);
  return { passed: [...passed], failed: [...failedSet], method };
}

const norm = (s) => s.toLowerCase().replace(/\s+/g, ' ').trim();
export const nameMatches = (testName, want) => {
  const a = norm(testName);
  const b = norm(want);
  return a.includes(b) || b.includes(a);
};

export function primaryCheckout(worktree) {
  const common = gitOk(worktree, 'rev-parse', '--path-format=absolute', '--git-common-dir');
  return path.dirname(common);
}

export function isPrimaryCheckout(worktree) {
  const gd = gitOk(worktree, 'rev-parse', '--path-format=absolute', '--git-dir');
  const cd = gitOk(worktree, 'rev-parse', '--path-format=absolute', '--git-common-dir');
  return gd === cd;
}

export function say(...a) {
  process.stderr.write(a.join(' ') + '\n');
}

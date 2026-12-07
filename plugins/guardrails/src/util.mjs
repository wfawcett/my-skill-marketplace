import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, existsSync, statSync, lstatSync } from 'node:fs';
import { resolve, relative, isAbsolute, sep, delimiter, dirname } from 'node:path';

export function sha256(text) {
  return createHash('sha256').update(text).digest('hex');
}

export function toPosix(p) {
  return String(p).split(sep).join('/').replace(/\\/g, '/');
}

// Repo-relative "/" path, or null when the path is outside the root.
export function relToRoot(root, p) {
  const abs = isAbsolute(p) ? p : resolve(root, p);
  const rel = toPosix(relative(root, abs));
  if (rel === '..' || rel.startsWith('../') || isAbsolute(rel)) return null;
  return rel === '' ? '.' : rel;
}

export function normalizeRel(p) {
  let s = toPosix(p).replace(/^\.\//, '');
  const parts = [];
  for (const seg of s.split('/')) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..') parts.push('..');
    else parts.push(seg);
  }
  return parts.join('/');
}

export function git(root, args, opts = {}) {
  const r = spawnSync('git', args, {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
    timeout: opts.timeout ?? 60000,
    input: opts.input,
  });
  return {
    ok: !r.error && r.status === 0,
    status: r.status,
    stdout: r.stdout ?? '',
    stderr: r.stderr ?? '',
    missing: r.error?.code === 'ENOENT',
    error: r.error,
  };
}

// { top } or { error: 'no-git' | 'not-git', message }
export function repoTop(cwd) {
  const r = git(cwd, ['rev-parse', '--show-toplevel']);
  if (r.missing) return { error: 'no-git', message: 'git is not installed or not on PATH' };
  if (!r.ok) return { error: 'not-git', message: 'guardrails needs a git repo' };
  return { top: resolve(r.stdout.trim()) };
}

// Files git lists: tracked plus untracked, not ignored. Gone files and folders (submodules) are dropped.
export function listFiles(root) {
  const r = git(root, ['ls-files', '-z', '--cached', '--others', '--exclude-standard']);
  if (r.missing) return { error: 'no-git', message: 'git is not installed or not on PATH' };
  if (!r.ok) return { error: 'not-git', message: 'guardrails needs a git repo' };
  const seen = new Set();
  const files = [];
  for (const f of r.stdout.split('\0')) {
    if (!f || seen.has(f)) continue;
    seen.add(f);
    try {
      const st = lstatSync(resolve(root, f));
      if (st.isDirectory()) continue;
    } catch {
      continue;
    }
    files.push(f);
  }
  return { files: files.sort() };
}

export function readJsonFile(path) {
  try {
    return { value: JSON.parse(readFileSync(path, 'utf8')) };
  } catch (e) {
    return { error: e.code === 'ENOENT' ? 'missing' : e.message };
  }
}

export function fileExists(path) {
  return existsSync(path);
}

export function isFile(path) {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

// PATH with every node_modules/.bin from the root up to the filesystem root, like "npm run".
export function toolPath(root, basePath = process.env.PATH ?? '') {
  const dirs = [];
  let dir = resolve(root);
  for (;;) {
    dirs.push(resolve(dir, 'node_modules', '.bin'));
    const up = dirname(dir);
    if (up === dir) break;
    dir = up;
  }
  return [...dirs, basePath].join(delimiter);
}

export function lastLines(text, n = 40) {
  const lines = String(text).replace(/\r\n/g, '\n').split('\n');
  if (lines.length && lines[lines.length - 1] === '') lines.pop();
  return lines.slice(-n).join('\n');
}

export function ext(path) {
  const base = path.split('/').pop();
  const i = base.lastIndexOf('.');
  return i <= 0 ? '' : base.slice(i + 1).toLowerCase();
}

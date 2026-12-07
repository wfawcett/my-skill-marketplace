import fs from 'node:fs';
import path from 'node:path';
import { git } from './gh.mjs';
import { parseComment } from './comments.mjs';
import { person } from './errors.mjs';

export const runFolderOf = (ctx, key, command) => path.join(ctx.repoRoot, '.tmp', 'factory', String(key), command);
export const worktreeRoot = (ctx) => path.join(ctx.repoRoot, '.tmp', 'factory-worktrees');

export function defaultBranch(ctx) {
  try {
    return git(ctx, ['symbolic-ref', '--short', 'refs/remotes/origin/HEAD'], { cwd: ctx.repoRoot }).trim().replace(/^origin\//, '');
  } catch {
    return 'main';
  }
}

export const removeWorktree = (ctx, wt) => {
  if (fs.existsSync(wt)) git(ctx, ['worktree', 'remove', '--force', wt], { cwd: ctx.repoRoot });
};

// Refine: fresh, detached at the default branch head. An old folder is removed first.
export function freshDetachedWorktree(ctx, n) {
  const wt = path.join(worktreeRoot(ctx), `${n}-refine`);
  git(ctx, ['fetch', 'origin'], { cwd: ctx.repoRoot });
  removeWorktree(ctx, wt);
  git(ctx, ['worktree', 'add', '--detach', wt, `origin/${defaultBranch(ctx)}`], { cwd: ctx.repoRoot });
  return wt;
}

// Implement: on the stored branch, reused only when branch matches and the tree is clean.
export function branchWorktree(ctx, n, branch) {
  const wt = path.join(worktreeRoot(ctx), String(n));
  git(ctx, ['fetch', 'origin'], { cwd: ctx.repoRoot });
  git(ctx, ['worktree', 'prune'], { cwd: ctx.repoRoot });
  if (fs.existsSync(wt)) {
    const cur = git(ctx, ['-C', wt, 'rev-parse', '--abbrev-ref', 'HEAD']).trim();
    if (cur !== branch) throw person(`worktree ${wt} is on ${cur}, not ${branch}. Remove it and run again.`);
    if (git(ctx, ['-C', wt, 'status', '--porcelain']).trim()) throw person(`worktree ${wt} has uncommitted changes. Commit or remove them and run again.`);
    return wt;
  }
  let remote = true;
  try {
    git(ctx, ['rev-parse', '--verify', '--quiet', `origin/${branch}`], { cwd: ctx.repoRoot });
  } catch {
    remote = false;
  }
  if (remote) git(ctx, ['worktree', 'add', '-B', branch, wt, `origin/${branch}`], { cwd: ctx.repoRoot });
  else git(ctx, ['worktree', 'add', '-b', branch, wt, `origin/${defaultBranch(ctx)}`], { cwd: ctx.repoRoot });
  return wt;
}

// Replies after the newest "factory: needs-input" comment, markers excluded.
export function answersAfterQuestions(comments) {
  let idx = -1;
  comments.forEach((c, i) => { const p = parseComment(c.body); if (p && p.event === 'needs-input') idx = i; });
  return comments.slice(idx + 1).filter((c) => !parseComment(c.body)).map((c) => `### ${c.author || 'unknown'} ${c.createdAt || ''}\n\n${c.body}`).join('\n\n');
}

const SOURCE_MAP = { spec: 'spec', engineer: 'engineer', user: 'engineer', 'inferred-from-code': 'inferred-from-code', inferred: 'inferred-from-code', 'ai-inferred': 'inferred-from-code', code: 'inferred-from-code' };

// Check every entry of a decision log has a known source (mapping table is owned by the build spec).
// Returns { failed: reason|null, questions: [] }.
export function checkDecisionLog(text) {
  const entries = String(text).split(/^(?=## D-\d+)/m).filter((e) => /^## D-\d+/.test(e));
  const questions = [];
  for (const e of entries) {
    const id = /^## (D-\d+)/.exec(e)[1];
    const m = /^\s*[-*]\s*\**Source\**\s*:?\s*\**\s*(.+?)\s*$/im.exec(e);
    if (!m) return { failed: 'decision log entry without source', questions: [] };
    const src = m[1].replace(/[*`]/g, '').trim().toLowerCase();
    if (src === 'unknown') questions.push(`${id} has source unknown. What is the ruling?`);
    else if (!(src in SOURCE_MAP)) return { failed: `decision log entry ${id} has unknown source ${src}`, questions: [] };
  }
  return { failed: null, questions };
}

export const numbered = (qs) => qs.map((q, i) => `${i + 1}. ${q}`).join('\n');

export function readIfExists(p) {
  try {
    return fs.readFileSync(p, 'utf8');
  } catch {
    return null;
  }
}

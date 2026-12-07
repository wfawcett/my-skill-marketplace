import fs from 'node:fs';
import path from 'node:path';
import { getCard, replaceNeeds, clearNeeds, moveCard, postComment, marker, retryOnce, storedBranch, findPr, readPr, readComments, readIssue } from '../lib/board.mjs';
import { gh, login } from '../lib/gh.mjs';
import { byEvent } from '../lib/comments.mjs';
import { parseEvidence } from '../lib/evidence.mjs';
import { runFolderOf, readIfExists } from '../lib/work.mjs';
import { usage, person } from '../lib/errors.mjs';

export const spec = { positional: ['key|n'], flags: { prepare: 'bool', approve: 'bool', changes: 'value', 'as-driver': 'bool' } };

const LOCK_RE = /(^|\/)(package-lock\.json|yarn\.lock|pnpm-lock\.yaml|Cargo\.lock|go\.sum|poetry\.lock|Gemfile\.lock|composer\.lock)$|\.lock$/;

function globToRegex(g) {
  const re = g.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*\*/g, '\u0000').replace(/\*/g, '[^/]*').replace(/\u0000/g, '.*').replace(/\?/g, '[^/]');
  return new RegExp(g.includes('/') ? `^${re.replace(/^\//, '')}$` : `(^|/)${re}$`);
}

export function generatedMatchers(attrText) {
  return String(attrText || '').split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#') && /(^|\s)linguist-generated(=true)?(\s|$)/.test(l)).map((l) => globToRegex(l.split(/\s+/)[0]));
}

export function rankFiles(files, matchers = []) {
  return files
    .filter((f) => !LOCK_RE.test(f.path) && !matchers.some((m) => m.test(f.path)))
    .map((f) => ({ path: f.path, additions: f.additions || 0, deletions: f.deletions || 0, lines: (f.additions || 0) + (f.deletions || 0) }))
    .sort((a, b) => b.lines - a.lines);
}

function modeOf(card) {
  const n = card.number;
  if (card.stage !== 'Review') throw person(`#${n} is in ${card.stage}, not Review`);
  if (!card.needs.length) throw person(`#${n} has no review label`);
  const l = card.needs[0];
  if (l === 'needs-driver-review') return 'driver';
  if (l === 'needs-peer-review') return 'peer';
  throw person(`#${n} has ${l}`);
}

export function peerChangesOf(comments) {
  const peer = byEvent(comments, 'peer-review').filter((c) => c.parsed.fields.result === 'changes').pop();
  if (!peer) return null;
  const newerDriver = byEvent(comments, 'driver-review').some((d) => new Date(d.createdAt) > new Date(peer.createdAt));
  return newerDriver ? null : { by: peer.parsed.fields.by || peer.author, text: peer.parsed.block };
}

export async function run(ctx, { positional: [arg], flags }) {
  const chosen = [flags.prepare, flags.approve, flags.changes].filter(Boolean).length;
  if (chosen !== 1) throw usage('review needs exactly one of --prepare, --approve or --changes <file>');
  let changesText = null;
  if (flags.changes) {
    changesText = readIfExists(flags.changes);
    if (changesText === null) throw usage(`cannot read ${flags.changes}`);
    if (!changesText.trim()) throw usage('changes file is empty');
  }

  const card = getCard(ctx, arg);
  const n = card.number;
  const mode = modeOf(card);
  const who = login(ctx);
  const driver = card.assignees[0] || null;
  let by = who;
  if (mode === 'driver' && driver && driver !== who) {
    if (!flags['as-driver']) throw person(`#${n} is driven by ${driver}, not ${who}`);
    by = `${who} (override)`;
  }
  if (mode === 'peer' && driver === who) throw person(`#${n} is driven by ${driver}. A peer must be someone else.`);

  const comments = readComments(ctx, n);
  const branch = storedBranch(comments);
  if (!branch) throw person(`#${n} has no branch. Run factory:refine.`);
  const prNumber = findPr(ctx, branch);
  if (!prNumber) throw person(`no PR for branch ${branch}`);
  const pr = readPr(ctx, prNumber);
  const ev = parseEvidence(pr.body);
  if (!ev.found) throw person(`PR #${pr.number} has no factory:build-evidence block. Run factory:implement ${n} --rebuild.`);
  const peerChanges = mode === 'driver' ? peerChangesOf(comments) : null;

  if (flags.prepare) {
    let humanAttention = null;
    let warning = null;
    if (!ev.valid) warning = 'build evidence is not valid. Human attention unknown.';
    else if (ev.data.head_sha !== pr.headRefOid) warning = 'build evidence is stale. Human attention unknown.';
    else if (!('humanAttention' in ev.data)) warning = 'build evidence has no humanAttention. Human attention unknown.';
    else humanAttention = ev.data.humanAttention;
    const folder = runFolderOf(ctx, n, 'review');
    fs.mkdirSync(folder, { recursive: true });
    const specPath = path.join(folder, 'spec.md');
    fs.writeFileSync(specPath, readIssue(ctx, n).body);
    const ranked = rankFiles(pr.files || [], generatedMatchers(readIfExists(path.join(ctx.repoRoot, '.gitattributes'))));
    const out = {
      mode, issue: n, pr: pr.number, human_attention: humanAttention, build_evidence: ev.text, spec_path: specPath, peer_changes: peerChanges,
      diff_stat: { files: (pr.files || []).length, additions: ranked.reduce((s, f) => s + f.additions, 0), deletions: ranked.reduce((s, f) => s + f.deletions, 0) },
      ranked_files: ranked,
    };
    if (warning) out.warning = warning;
    return { code: 0, out: JSON.stringify(out, null, 2) };
  }

  if (mode === 'driver') {
    if (flags.approve) {
      if (pr.isDraft) gh(ctx, ['pr', 'ready', String(pr.number), '--repo', ctx.cfg.board.repo]);
      retryOnce(() => replaceNeeds(ctx, card, 'needs-driver-review', 'needs-peer-review'), `PR #${pr.number} is ready but #${n} still has needs-driver-review`);
      postComment(ctx, n, marker(ctx, 'driver-review', { result: 'approved', by, ...(peerChanges ? { peer_changes: 'rejected' } : {}) }));
      return { code: 0, out: `#${n}: PR #${pr.number} ready, needs-peer-review` };
    }
    const body = `${card.body.replace(/\s+$/, '')}\n\n## Changes requested ${ctx.now().toISOString().slice(0, 10)}\n\n${changesText.trim()}\n`;
    gh(ctx, ['issue', 'edit', String(n), '--repo', ctx.cfg.board.repo, '--body-file', '-'], { input: body });
    moveCard(ctx, card, 'Backlog', 'driver requested changes');
    clearNeeds(ctx, card);
    postComment(ctx, n, marker(ctx, 'driver-review', { result: 'changes', by, ...(peerChanges ? { peer_changes: 'accepted' } : {}) }));
    return { code: 0, out: `#${n}: changes requested, now in Backlog` };
  }

  // peer
  if (flags.approve) {
    if (pr.isDraft) throw person(`PR #${pr.number} is a draft. The driver has not approved.`);
    gh(ctx, ['pr', 'review', String(pr.number), '--repo', ctx.cfg.board.repo, '--approve']);
    clearNeeds(ctx, card);
    postComment(ctx, n, marker(ctx, 'peer-review', { result: 'approved', by: who }));
    return { code: 0, out: `#${n}: approved by ${who}. Run factory:merge ${n}` };
  }
  gh(ctx, ['pr', 'review', String(pr.number), '--repo', ctx.cfg.board.repo, '--request-changes', '--body-file', flags.changes]);
  replaceNeeds(ctx, card, 'needs-peer-review', 'needs-driver-review', { event: 'peer-review', fields: { result: 'changes', by: who }, block: changesText.trim() });
  return { code: 0, out: `#${n}: changes requested by ${who}, needs-driver-review` };
}

import { STAGES } from './config.mjs';
import { gh, ghJson, ghPaged, ghGraphqlPages } from './gh.mjs';
import { formatComment, byEvent } from './comments.mjs';
import { parseCardArg } from './args.mjs';
import { EXIT, FactoryError, usage, person, env } from './errors.mjs';

export const NEEDS = ['needs-input', 'needs-approval', 'needs-driver-review', 'needs-peer-review'];
export const ISSUE_LABELS = [...NEEDS, 'bug'];
export const ALL_LABELS = [...ISSUE_LABELS, 'baseline-approved'];

// Legal moves. requires: 'none' | 'any' | a label that must be on the card.
export const LEGAL_MOVES = [
  { from: 'Backlog', to: 'Ready', command: 'approve', requires: 'needs-approval' },
  { from: 'Ready', to: 'Implement', command: 'implement', requires: 'none' },
  { from: 'Implement', to: 'Review', command: 'implement', requires: 'none' },
  { from: 'Review', to: 'Backlog', command: 'review', requires: 'needs-driver-review' },
  { from: 'Review', to: 'Implement', command: 'implement --rebuild', requires: 'any' },
  { from: 'Review', to: 'Validate', command: 'merge', requires: 'none' },
  { from: 'Validate', to: 'Done', command: 'validate', requires: 'none' },
];

export const DRIVER_EVENT = { 'needs-input': 'needs-input', 'needs-approval': 'needs-approval', 'needs-driver-review': 'driver-review', 'needs-peer-review': 'peer-review' };

export const postComment = (ctx, number, body) =>
  gh(ctx, ['issue', 'comment', String(number), '--repo', ctx.cfg.board.repo, '--body-file', '-'], { input: body });

export const marker = (ctx, event, fields, block) => formatComment(event, fields, block, { now: ctx.now() });

export function readBoard(ctx) {
  const { project_id, field_name } = ctx.cfg.board;
  const q = `query($id:ID!,$endCursor:String){node(id:$id){... on ProjectV2{items(first:100,after:$endCursor){nodes{id content{__typename ... on Issue{number state createdAt}} fieldValueByName(name:${JSON.stringify(field_name)}){... on ProjectV2ItemFieldSingleSelectValue{name}}} pageInfo{hasNextPage endCursor}}}}}`;
  const pages = ghGraphqlPages(ctx, q, { id: project_id });
  const nodes = pages.flatMap((p) => p?.data?.node?.items?.nodes || []);
  return nodes
    .filter((n) => n.content && n.content.__typename === 'Issue')
    .map((n) => ({ itemId: n.id, number: n.content.number, state: String(n.content.state || '').toLowerCase(), createdAt: n.content.createdAt, stage: n.fieldValueByName?.name || null }));
}

export function readIssue(ctx, number) {
  const i = ghJson(ctx, ['issue', 'view', String(number), '--repo', ctx.cfg.board.repo, '--json', 'number,title,body,labels,assignees,state,createdAt,url']);
  return { number: i.number, title: i.title, body: i.body || '', labels: (i.labels || []).map((l) => l.name), assignees: (i.assignees || []).map((a) => a.login), state: String(i.state).toLowerCase(), createdAt: i.createdAt, url: i.url };
}

export function readComments(ctx, number) {
  return ghPaged(ctx, `repos/${ctx.cfg.board.repo}/issues/${number}/comments?per_page=100`).map((c) => ({ body: c.body || '', createdAt: c.created_at, author: c.user?.login }));
}

export function listIssues(ctx) {
  return ghPaged(ctx, `repos/${ctx.cfg.board.repo}/issues?state=all&per_page=100`).filter((i) => !i.pull_request);
}

export const jiraKeyOf = (body) => {
  const m = /^Jira: ([A-Z][A-Z0-9]+-[1-9][0-9]*)\s*$/.exec(String(body).split('\n')[0] || '');
  return m ? m[1] : null;
};

export function findIssuesByKey(ctx, key) {
  return listIssues(ctx).filter((i) => jiraKeyOf(i.body) === key).map((i) => i.number);
}

export function resolveNumber(ctx, arg) {
  const a = parseCardArg(arg);
  if (a.number) return a.number;
  const found = findIssuesByKey(ctx, a.key);
  if (!found.length) throw usage(`no issue is linked to ${a.key}`);
  if (found.length > 1) throw usage(`${a.key} matches issues ${found.join(', ')}`);
  return found[0];
}

export function assertOneNeeds(number, labels) {
  const needs = labels.filter((l) => NEEDS.includes(l));
  if (needs.length > 1) throw person(`#${number} has more than one needs-* label: ${needs.join(', ')}`);
  return needs;
}

export function getCard(ctx, arg, { skipNeedsCheck = false } = {}) {
  const number = resolveNumber(ctx, arg);
  const issue = readIssue(ctx, number);
  const item = readBoard(ctx).find((x) => x.number === number);
  if (!item) throw usage(`issue #${number} is not on the board`);
  const needs = skipNeedsCheck ? issue.labels.filter((l) => NEEDS.includes(l)) : assertOneNeeds(number, issue.labels);
  return { ...issue, itemId: item.itemId, stage: item.stage, needs, jiraKey: jiraKeyOf(issue.body) };
}

export const expectStage = (card, stage) => {
  if (card.stage !== stage) throw person(`#${card.number} is in ${card.stage}, not ${stage}`);
};

export function moveCard(ctx, card, to, reason) {
  const from = card.stage;
  const legal = LEGAL_MOVES.find((m) => m.from === from && m.to === to);
  if (!legal) throw usage(`no move ${from} -> ${to}`);
  const { board } = ctx.cfg;
  // Re-read just before the first write.
  const fresh = readBoard(ctx).find((x) => x.number === card.number);
  if (!fresh) throw usage(`issue #${card.number} is not on the board`);
  if (fresh.stage !== from) throw person(`#${card.number} is in ${fresh.stage}, not ${from}. Nothing changed.`);
  const labels = readIssue(ctx, card.number).labels.filter((l) => NEEDS.includes(l));
  const bad =
    (legal.requires === 'none' && labels.length) ||
    (legal.requires.startsWith('needs-') && !labels.includes(legal.requires));
  if (bad) throw person(`#${card.number} is in ${from} with ${labels.join(', ') || 'no needs-* label'}, expected ${legal.requires === 'none' ? 'no needs-* label' : legal.requires}. Nothing changed.`);
  gh(ctx, ['project', 'item-edit', '--id', fresh.itemId, '--project-id', board.project_id, '--field-id', board.field_id, '--single-select-option-id', board.options[to]]);
  card.stage = to;
  const body = marker(ctx, 'moved', { from, to, reason });
  try {
    postComment(ctx, card.number, body);
  } catch {
    try {
      postComment(ctx, card.number, body);
    } catch {
      throw env(`#${card.number} moved ${from} -> ${to} but the audit comment failed`);
    }
  }
  return `#${card.number}: ${from} -> ${to}`;
}

function editLabels(ctx, card, { add, remove }) {
  const args = ['issue', 'edit', String(card.number), '--repo', ctx.cfg.board.repo];
  if (remove) args.push('--remove-label', remove);
  if (add) args.push('--add-label', add);
  try {
    gh(ctx, args);
  } catch (e) {
    if (add && /not found|could not add label/i.test(e.stderr || e.message)) throw person(`label ${add} is missing. Run factory:install.`);
    throw e;
  }
}

// comment: { event, fields, block } or null.
export function setNeeds(ctx, card, label, comment = null) {
  if (!NEEDS.includes(label)) throw usage(`unknown label ${label}`);
  const other = card.needs.find((l) => l !== label);
  if (other) throw person(`#${card.number} already has ${other}. Clear it first.`);
  const has = card.needs.includes(label);
  if (has && comment && comment.block) {
    const last = byEvent(readComments(ctx, card.number), comment.event).pop();
    if (last && last.parsed.block.trim() === comment.block.trim()) return false;
  }
  if (!has) editLabels(ctx, card, { add: label });
  card.needs = [label];
  if (comment) postComment(ctx, card.number, marker(ctx, comment.event, comment.fields, comment.block));
  return true;
}

export function replaceNeeds(ctx, card, from, to, comment = null) {
  if (!NEEDS.includes(to)) throw usage(`unknown label ${to}`);
  editLabels(ctx, card, { remove: from, add: to });
  card.needs = [to];
  if (comment) postComment(ctx, card.number, marker(ctx, comment.event, comment.fields, comment.block));
}

export function clearNeeds(ctx, card) {
  if (!card.needs.length) return `#${card.number} has no needs-* label. Nothing changed.`;
  const removed = card.needs.join(',');
  gh(ctx, ['issue', 'edit', String(card.number), '--repo', ctx.cfg.board.repo, '--remove-label', removed]);
  const names = card.needs.join(', ');
  card.needs = [];
  return `#${card.number}: ${names} removed`;
}

// Retry a write once, then fail with exit 4 and the given message.
export function retryOnce(fn, message) {
  try {
    return fn();
  } catch {
    try {
      return fn();
    } catch {
      throw env(message);
    }
  }
}

export function storedBranch(comments) {
  const c = byEvent(comments, 'branch').pop();
  return c && c.parsed.fields.branch ? c.parsed.fields.branch : null;
}

export const BRANCH_RE = /^(feature\/[A-Z][A-Z0-9]+-[1-9][0-9]*-[a-z0-9-]+|bugfix\/[1-9][0-9]*-[a-z0-9-]+)$/;

export function slugOf(title) {
  const t = String(title).replace(/^\s*\[[A-Z][A-Z0-9]+-\d+\]\s*/, '').replace(/^\s*bug:\s*/i, '');
  return t.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/g, '');
}

export function branchFor(card) {
  const slug = slugOf(card.title);
  const key = jiraKeyOf(card.body);
  if (!key && !card.labels.includes('bug')) throw person(`#${card.number} has no Jira key and is not a bug. Cannot name the branch.`);
  if (!slug) throw usage('issue title has no usable slug');
  const branch = key ? `feature/${key}-${slug}` : `bugfix/${card.number}-${slug}`;
  if (!BRANCH_RE.test(branch)) throw usage(`branch ${branch} does not match feature/<KEY>-<slug> or bugfix/<n>-<slug>`);
  return branch;
}

// Find the PR (any state) for the card's stored branch.
export function findPr(ctx, branch) {
  const [owner] = ctx.cfg.board.repo.split('/');
  const prs = ghPaged(ctx, `repos/${ctx.cfg.board.repo}/pulls?state=all&head=${encodeURIComponent(`${owner}:${branch}`)}&per_page=100`);
  if (!prs.length) return null;
  const open = prs.find((p) => p.state === 'open');
  return (open || prs[0]).number;
}

export const PR_FIELDS = 'number,url,state,isDraft,headRefOid,reviewDecision,mergeable,mergeStateStatus,mergeCommit,mergedBy,body,files,headRefName';
export const readPr = (ctx, n) => ghJson(ctx, ['pr', 'view', String(n), '--repo', ctx.cfg.board.repo, '--json', PR_FIELDS]);

export const readChecks = (ctx, n) => {
  const out = gh(ctx, ['pr', 'checks', String(n), '--repo', ctx.cfg.board.repo, '--json', 'name,bucket,link,state'], { okCodes: [0, 1, 8] });
  try {
    return JSON.parse(out || '[]');
  } catch {
    return [];
  }
};

export { STAGES, EXIT, FactoryError };

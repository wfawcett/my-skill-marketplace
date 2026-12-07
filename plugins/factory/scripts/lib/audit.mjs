import { NEEDS, readBoard, readIssue, readComments, storedBranch, findPr, readPr, readChecks } from './board.mjs';
import { ghJson, ghPaged } from './gh.mjs';
import { byEvent } from './comments.mjs';

const RANK = { 'rate-limit': 1, 'audit-error': 1, 'ci-failed': 2, 'merged-by-hand': 3, 'needs-old': 4, 'stalled-build': 5, 'validate-idle': 6, stuck: 7, inconsistent: 8 };
const MIN = 1;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

const minutesSince = (iso, now) => (iso ? Math.max(0, Math.floor((now - new Date(iso)) / 60000)) : null);

export function suggestedCommand(f) {
  const c = f.card;
  switch (f.kind) {
    case 'ci-failed': return f.stage === 'Review' ? `factory.mjs implement ${c} --rebuild` : `factory.mjs implement ${c}`;
    case 'merged-by-hand': return f.stage === 'Review' ? `factory.mjs merge ${c}` : null;
    case 'needs-old': {
      const l = f.labels.find((x) => NEEDS.includes(x));
      if (l === 'needs-approval') return `factory.mjs approve ${c}`;
      if (l === 'needs-driver-review' || l === 'needs-peer-review') return `factory.mjs review ${c} --prepare`;
      return f.stage === 'Backlog' ? `factory.mjs refine ${c}` : `factory.mjs implement ${c}`;
    }
    case 'stalled-build': return `factory.mjs implement ${c}`;
    case 'validate-idle': return `factory.mjs validate ${c}`;
    case 'stuck': return f.stage === 'Backlog' ? `factory.mjs refine ${c}` : f.stage === 'Ready' ? `factory.mjs implement ${c}` : null;
    default: return null;
  }
}

// Pure. snapshot: { rate, rateError, cards:[...] }. Returns ranked findings.
export function evaluate(snapshot, cfg, now = new Date()) {
  const a = cfg.audit;
  const out = [];
  const add = (kind, card, detail, ageMinutes = 0) => {
    out.push({ rank: RANK[kind], kind, card: card ? card.number : null, stage: card ? card.stage : null, labels: card ? card.labels : [], age_minutes: ageMinutes, detail });
  };
  if (snapshot.rateError) add('audit-error', null, `audit-error: ${snapshot.rateError}`);
  else if (snapshot.rate && snapshot.rate.limit > 0) {
    const pct = (snapshot.rate.remaining / snapshot.rate.limit) * 100;
    if (pct < a.rate_limit_percent) add('rate-limit', null, `${snapshot.rate.remaining} left (${Math.round(pct)}%), resets at ${snapshot.rate.reset}`);
  }
  for (const c of snapshot.cards) {
    if (c.stage === 'Done') continue;
    const needs = c.labels.filter((l) => NEEDS.includes(l));
    if (c.state === 'closed') { add('inconsistent', c, 'closed card outside Done'); continue; }
    const created = minutesSince(c.createdAt, now) ?? 0;
    const stageAge = minutesSince(c.lastMovedAt || c.createdAt, now) ?? 0;
    const activity = minutesSince(c.activityAt || c.lastMovedAt || c.createdAt, now) ?? 0;
    const pr = c.pr;

    if (pr && pr.isDraft && pr.state !== 'MERGED') {
      const bad = (pr.checks || []).find((k) => k.bucket === 'fail' || k.bucket === 'cancel');
      if (bad) add('ci-failed', c, `check ${bad.name} failed`, stageAge);
    }
    if ((c.stage === 'Review' || c.stage === 'Implement') && pr && pr.state === 'MERGED') add('merged-by-hand', c, `PR #${pr.number} merged, card still in ${c.stage}`, stageAge);
    for (const l of needs) {
      const since = minutesSince(c.needsSince?.[l], now);
      if (since !== null && since > a.needs_days * DAY) add('needs-old', c, `${l} for ${Math.floor(since / HOUR)} hours`, since);
    }
    if (c.stage === 'Implement' && !needs.length && activity > a.implement_idle_hours * HOUR) add('stalled-build', c, `no activity for ${activity} minutes`, activity);
    if (c.stage === 'Validate' && !needs.length && activity > a.validate_days * DAY) add('validate-idle', c, `no activity for ${Math.floor(activity / HOUR)} hours`, activity);
    if (!needs.length) {
      if (c.stage === 'Backlog' && created > a.backlog_days * DAY) add('stuck', c, `no label for ${Math.floor(created / HOUR)} hours`, created);
      if (c.stage === 'Ready' && stageAge > a.ready_days * DAY) add('stuck', c, `no label for ${Math.floor(stageAge / HOUR)} hours`, stageAge);
      if (c.stage === 'Review' && !(pr && pr.approved)) add('stuck', c, 'Review with no label and no approval', stageAge);
    }
    if (needs.length > 1) add('inconsistent', c, 'more than one needs-* label');
    if (c.stage !== 'Backlog' && !c.hasMovedComment) add('inconsistent', c, 'move without comment');
  }
  out.sort((x, y) => x.rank - y.rank || y.age_minutes - x.age_minutes);
  return out.map((f) => ({ ...f, suggested_command: suggestedCommand(f) }));
}

// Reads only. Every list is paged.
export function collect(ctx) {
  const snapshot = { rate: null, rateError: null, cards: [] };
  try {
    const r = ghJson(ctx, ['api', 'rate_limit']).resources.core;
    snapshot.rate = { limit: r.limit, remaining: r.remaining, reset: new Date(r.reset * 1000).toISOString() };
  } catch (e) {
    snapshot.rateError = e.message.split('\n')[0];
  }
  const repo = ctx.cfg.board.repo;
  for (const item of readBoard(ctx)) {
    if (item.stage === 'Done' || !item.stage) continue;
    const issue = readIssue(ctx, item.number);
    const comments = readComments(ctx, item.number);
    const moved = byEvent(comments, 'moved').pop();
    const needsSince = {};
    let lastLabel = null;
    for (const ev of ghPaged(ctx, `repos/${repo}/issues/${item.number}/events?per_page=100`)) {
      if (ev.event === 'labeled' && ev.label) { needsSince[ev.label.name] = ev.created_at; if (!lastLabel || ev.created_at > lastLabel) lastLabel = ev.created_at; }
    }
    const branch = storedBranch(comments);
    let commitAt = null;
    let pr = null;
    if (branch) {
      try {
        const commits = ghPaged(ctx, `repos/${repo}/commits?sha=${encodeURIComponent(branch)}&per_page=1`);
        commitAt = commits[0]?.commit?.committer?.date || null;
      } catch { /* branch not pushed yet */ }
      const num = findPr(ctx, branch);
      if (num) {
        const p = readPr(ctx, num);
        pr = { number: p.number, state: p.state, isDraft: p.isDraft, approved: p.reviewDecision === 'APPROVED', checks: p.state === 'OPEN' ? readChecks(ctx, num) : [] };
      }
    }
    const times = [commitAt, lastLabel, ...comments.map((c) => c.createdAt)].filter(Boolean).sort();
    snapshot.cards.push({
      number: item.number, stage: item.stage, state: issue.state, labels: issue.labels, createdAt: issue.createdAt,
      lastMovedAt: moved ? moved.parsed.fields.time : null, hasMovedComment: Boolean(moved), activityAt: times[times.length - 1] || null, needsSince, pr,
    });
  }
  return snapshot;
}

export function formatAge(min) {
  if (min < 120) return `${min}m`;
  if (min < 2880) return `${Math.floor(min / 60)}h`;
  return `${Math.floor(min / 1440)}d`;
}

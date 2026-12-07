import fs from 'node:fs';
import path from 'node:path';
import { getCard, moveCard, postComment, marker, listIssues, readComments } from '../lib/board.mjs';
import { gh, login } from '../lib/gh.mjs';
import { oneLine } from '../lib/comments.mjs';
import { runHeadless } from '../lib/headless.mjs';
import { runFolderOf, readIfExists } from '../lib/work.mjs';
import { usage, person, env } from '../lib/errors.mjs';

export const spec = { positional: ['key|n'], flags: { pass: 'bool', fail: 'value' } };

// Reads the "## Validation" section. First line may be "mode: agentic|manual".
export function parseValidation(body) {
  const lines = String(body || '').split('\n');
  const start = lines.findIndex((l) => /^##\s+Validation\s*$/i.test(l));
  if (start < 0) return { empty: true, mode: 'manual', steps: [] };
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i++) if (/^#{1,2}\s/.test(lines[i])) { end = i; break; }
  const content = lines.slice(start + 1, end).map((l) => l.replace(/\s+$/, '')).filter((l) => l.trim() !== '');
  if (!content.length) return { empty: true, mode: 'manual', steps: [] };
  let mode = 'manual';
  let steps = content;
  const m = /^mode:\s*(\S+)\s*$/i.exec(content[0]);
  if (m) {
    mode = m[1].toLowerCase();
    steps = content.slice(1);
    if (mode !== 'agentic' && mode !== 'manual') throw usage(`unknown mode ${m[1]}`);
  }
  return { empty: false, mode, steps };
}

const manualOutput = (n, steps) =>
  `Validate #${n} by hand:\n${steps.map((s, i) => (/^\s*\d+[.)]/.test(s) ? s : `${i + 1}. ${s}`)).join('\n')}\n\nThen record the result:\n  factory.mjs validate ${n} --pass\n  factory.mjs validate ${n} --fail <evidence-file>`;

function recordPass(ctx, card, { result, by, evidence }) {
  const n = card.number;
  postComment(ctx, n, marker(ctx, 'validated', { result, ...(evidence ? { evidence } : {}), by }));
  moveCard(ctx, card, 'Done', result === 'pass' ? 'validated' : result);
  gh(ctx, ['issue', 'close', String(n), '--repo', ctx.cfg.board.repo]);
  return { code: 0, out: `#${n}: validated, now in Done` };
}

function recordFail(ctx, card, evidenceText, by) {
  const n = card.number;
  const step = (evidenceText.split('\n').map((l) => l.replace(/^#+\s*/, '').replace(/^failed step:\s*/i, '').trim()).find(Boolean)) || 'validation failed';
  const title = `bug: ${oneLine(step).slice(0, 60)}`;
  const head = `Found while validating #${n}${card.jiraKey ? ` (Jira: ${card.jiraKey})` : ''}.`;
  const existing = listIssues(ctx).find((i) => i.state === 'open' && i.title === title && String(i.body || '').includes(`Found while validating #${n}`));
  let bug = existing?.number;
  if (!bug) {
    const folder = runFolderOf(ctx, n, 'validate');
    fs.mkdirSync(folder, { recursive: true });
    const file = path.join(folder, 'bug-body.md');
    fs.writeFileSync(file, `${head}\n\n## Failed step\n${step}\n\n## Evidence\n${evidenceText.trim()}\n`);
    const url = gh(ctx, ['issue', 'create', '--repo', ctx.cfg.board.repo, '--title', title, '--body-file', file, '--label', 'bug']).trim().split('\n').pop();
    bug = Number(/\/issues\/(\d+)$/.exec(url)?.[1]);
    if (!bug) throw env(`gh did not return an issue url: ${url}`);
  }
  const { board } = ctx.cfg;
  try {
    const item = JSON.parse(gh(ctx, ['project', 'item-add', String(board.project_number), '--owner', board.owner, '--url', `https://github.com/${board.repo}/issues/${bug}`, '--format', 'json']));
    gh(ctx, ['project', 'item-edit', '--id', item.id, '--project-id', board.project_id, '--field-id', board.field_id, '--single-select-option-id', board.options.Backlog]);
  } catch {
    throw env(`bug #${bug} created but not on the board; #${n} is still in Validate`);
  }
  postComment(ctx, n, marker(ctx, 'bug-filed', { bug: `#${bug}`, by }));
  moveCard(ctx, card, 'Done', `validation failed, bug #${bug} filed`);
  return { code: 0, out: `#${n}: Done. Bug #${bug} in Backlog` };
}

export async function run(ctx, { positional: [arg], flags }) {
  if (flags.pass && flags.fail) throw usage('use --pass or --fail <file>, not both');
  const card = getCard(ctx, arg);
  const n = card.number;
  if (card.stage !== 'Validate') throw person(`#${n} is in ${card.stage}, not Validate`);
  const who = login(ctx);

  if (flags.pass) return recordPass(ctx, card, { result: 'pass', by: who });
  if (flags.fail) {
    const text = readIfExists(flags.fail);
    if (text === null || !text.trim()) throw usage(`evidence file ${flags.fail} is missing or empty`);
    return recordFail(ctx, card, text, who);
  }

  const v = parseValidation(card.body);
  if (v.empty) return recordPass(ctx, card, { result: 'no validation steps', by: who });
  if (v.mode === 'manual') return { code: 3, out: manualOutput(n, v.steps), err: 'waiting for a result' };

  const folder = runFolderOf(ctx, n, 'validate');
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, 'steps.md'), `${v.steps.join('\n')}\n`);
  const r = await runHeadless(ctx, { command: 'validate', vars: { issue: n, jira_key: card.jiraKey || '', branch: '' }, cwd: ctx.repoRoot, runFolder: folder });
  const res = r.verdict;
  if (res.status === 'done') return recordPass(ctx, card, { result: 'pass', by: 'agent', evidence: `see ${folder}` });
  if (res.status === 'failed' && res.failure_kind === 'code') {
    const ev = readIfExists(path.join(folder, 'evidence.md'));
    return recordFail(ctx, card, `${res.reason}\n\n${ev || ''}`, 'agent');
  }
  return { code: 3, out: manualOutput(n, v.steps), err: 'agent could not run. Validate by hand' };
}

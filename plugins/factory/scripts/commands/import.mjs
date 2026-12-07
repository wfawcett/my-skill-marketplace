import fs from 'node:fs';
import path from 'node:path';
import { gh, ghJson } from '../lib/gh.mjs';
import { findIssuesByKey } from '../lib/board.mjs';
import { runFolderOf } from '../lib/work.mjs';
import { usage, person, env } from '../lib/errors.mjs';

export const spec = { positional: ['jira-key'], flags: { check: 'bool', ticket: 'value', resume: 'value' } };

const KEY_RE = /^[A-Z][A-Z0-9]+-[1-9][0-9]*$/;

export function validateKey(arg) {
  if (/^\d+$/.test(arg)) throw usage('import takes a Jira key, not a number');
  if (!KEY_RE.test(arg)) throw usage(`${arg} must be a Jira key like AIP-68`);
}

function addToBoard(ctx, number, key) {
  const { board } = ctx.cfg;
  const url = `https://github.com/${board.repo}/issues/${number}`;
  try {
    const item = ghJson(ctx, ['project', 'item-add', String(board.project_number), '--owner', board.owner, '--url', url, '--format', 'json']);
    gh(ctx, ['project', 'item-edit', '--id', item.id, '--project-id', board.project_id, '--field-id', board.field_id, '--single-select-option-id', board.options.Backlog]);
  } catch (e) {
    throw env(`#${number} was created but is not on the board. Run: factory.mjs import ${key} --resume ${number}`);
  }
}

export async function run(ctx, { positional: [key], flags }) {
  validateKey(key);
  const existing = findIssuesByKey(ctx, key);
  const folder = runFolderOf(ctx, key, 'import');

  if (flags.resume) {
    if (!/^[1-9][0-9]*$/.test(flags.resume)) throw usage('--resume needs an issue number');
    addToBoard(ctx, Number(flags.resume), key);
    return { code: 0, out: `#${flags.resume}: imported ${key} into Backlog` };
  }
  if (existing.length) throw person(`${key} is already imported as #${existing[0]}`);
  if (flags.check || !flags.ticket) return { code: 0, out: `ok ${path.join(folder, 'ticket.json')}` };

  if (!fs.existsSync(flags.ticket)) throw env('no ticket.json. The Jira read did not run. Nothing imported.');
  let t;
  try {
    t = JSON.parse(fs.readFileSync(flags.ticket, 'utf8'));
  } catch {
    throw usage('ticket.json is not valid JSON. Nothing imported.');
  }
  if (t.status === 'unavailable') {
    const r = String(t.reason || '');
    if (/mcp/i.test(r)) throw env('Atlassian MCP is not connected. Nothing imported.');
    if (/404|not found/i.test(r)) throw env(`Jira: ${key} not found or not readable. Nothing imported.`);
    throw env(`Jira read failed: ${r || 'unknown reason'}. Nothing imported.`);
  }
  if (t.key !== key) throw usage(`ticket.json is for ${t.key}, not ${key}`);
  if (!String(t.description || '').trim()) throw usage(`${key} has no description. Nothing imported.`);

  fs.mkdirSync(folder, { recursive: true });
  const bodyFile = path.join(folder, 'issue-body.md');
  fs.writeFileSync(bodyFile, `Jira: ${key}\n\n${t.description}`);
  const url = gh(ctx, ['issue', 'create', '--repo', ctx.cfg.board.repo, '--title', `[${key}] ${t.summary}`, '--body-file', bodyFile, '--assignee', '@me']).trim().split('\n').pop();
  const number = Number(/\/issues\/(\d+)$/.exec(url)?.[1]);
  if (!number) throw env(`gh did not return an issue url: ${url}`);
  addToBoard(ctx, number, key);
  return { code: 0, out: `#${number}: imported ${key} into Backlog` };
}

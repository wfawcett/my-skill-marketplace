import fs from 'node:fs';
import path from 'node:path';
import { gh, ghJson, ghPaged } from '../lib/gh.mjs';
import { STAGES, loadConfig } from '../lib/config.mjs';
import { ISSUE_LABELS, NEEDS, getCard, setNeeds, clearNeeds, moveCard, readBoard } from '../lib/board.mjs';
import { FactoryError, usage, person, env, EXIT } from '../lib/errors.mjs';

export const spec = {
  positional: [],
  flags: {
    plan: 'bool', apply: 'bool', selftest: 'bool', repo: 'value', project: 'value', field: 'value', 'jira-url': 'value',
    'guardrails-plan-hash': 'value', 'guardrails-runner': 'value', linter: 'value', move: 'value', accept: 'value', ci: 'value', map: 'value',
  },
};
export const needsConfig = (flags) => Boolean(flags.selftest);

const LABEL_META = {
  'needs-input': ['D93F0B', 'A person must answer the questions in the latest comment'],
  'needs-approval': ['FBCA04', 'Refine finished clean. A person must approve the spec'],
  'needs-driver-review': ['0E8A16', 'PR is ready for the driver'],
  'needs-peer-review': ['1D76DB', 'PR is ready for a peer'],
  bug: ['B60205', 'Bug found in validation'],
};

export function gitignoreHas(text) {
  return String(text || '').split(/\r?\n/).some((l) => ['.tmp/*', '.tmp/', '.tmp'].includes(l.trim()));
}

export function gitignoreUpdate(text) {
  if (text === null || text === undefined || text === '') return { text: '.tmp/*\n', changed: true };
  if (gitignoreHas(text)) return { text, changed: false };
  const sep = /\r?\n$/.test(text) ? '' : '\n';
  return { text: `${text}${sep}.tmp/*\n`, changed: true };
}

function runnerPath(ctx, flags) {
  const p = flags['guardrails-runner'] || path.join(ctx.repoRoot, 'scripts', 'guardrails', 'guardrails.mjs');
  if (!fs.existsSync(p)) throw person(`guardrails runner not found at ${p}. Pass --guardrails-runner <path to guardrails.mjs>.`);
  return p;
}

function repoOf(ctx, flags) {
  const repo = flags.repo || gh(ctx, ['repo', 'view', '--json', 'nameWithOwner', '--jq', '.nameWithOwner']).trim();
  if (!/^[^/\s]+\/[^/\s]+$/.test(repo)) throw usage(`${repo} is not OWNER/REPO`);
  return repo;
}

function checkAuth(ctx) {
  try {
    gh(ctx, ['auth', 'status']);
  } catch {
    throw env('gh is not signed in. Run: gh auth login');
  }
  const head = gh(ctx, ['api', 'user', '--include']);
  const m = /x-oauth-scopes:\s*(.*)/i.exec(head);
  if (m && !m[1].split(',').map((s) => s.trim()).includes('project')) throw person('run: gh auth refresh -s project');
}

const mark = (name, exists) => ({ name, status: exists ? 'exists' : 'create' });

async function plan(ctx, flags) {
  checkAuth(ctx);
  const repo = repoOf(ctx, flags);
  const [owner] = repo.split('/');
  const runner = runnerPath(ctx, flags);
  const projects = ghJson(ctx, ['project', 'list', '--owner', owner, '--format', 'json']).projects || [];
  const labels = ghPaged(ctx, `repos/${repo}/labels?per_page=100`).map((l) => l.name);
  const ignore = fs.existsSync(path.join(ctx.repoRoot, '.gitignore')) ? fs.readFileSync(path.join(ctx.repoRoot, '.gitignore'), 'utf8') : '';
  const items = [
    mark('factory.json', fs.existsSync(path.join(ctx.repoRoot, 'factory.json'))),
    mark('project Factory', projects.some((p) => p.title === 'Factory')),
    ...ISSUE_LABELS.map((l) => mark(`label ${l}`, labels.includes(l))),
    mark('.gitignore .tmp/*', gitignoreHas(ignore)),
  ];
  const g = JSON.parse(ctx.exec.node([runner, 'install', '--plan', '--json', '--cwd', ctx.repoRoot]));
  return { code: 0, out: JSON.stringify({ repo, factory: { items }, guardrails: g, plan_hash: g.plan_hash ?? null }, null, 2) };
}

const fieldOf = (ctx, number, owner, name) =>
  (ghJson(ctx, ['project', 'field-list', String(number), '--owner', owner, '--format', 'json']).fields || []).find((f) => f.name === name);

function replaceOptions(ctx, fieldId) {
  const input = JSON.stringify({
    query: 'mutation($f:ID!,$opts:[ProjectV2SingleSelectFieldOptionInput!]){updateProjectV2Field(input:{fieldId:$f,singleSelectOptions:$opts}){projectV2Field{... on ProjectV2SingleSelectField{id}}}}',
    variables: { f: fieldId, opts: STAGES.map((name) => ({ name, color: 'GRAY', description: '' })) },
  });
  gh(ctx, ['api', 'graphql', '--input', '-'], { input });
}

async function apply(ctx, flags, lines) {
  if (!flags['guardrails-plan-hash']) throw usage('--guardrails-plan-hash is required (from install --plan)');
  const repo = repoOf(ctx, flags);
  const [owner] = repo.split('/');
  const cfgPath = path.join(ctx.repoRoot, 'factory.json');
  const hasCfg = fs.existsSync(cfgPath);
  if (!hasCfg && !flags['jira-url']) throw usage('--jira-url is required to write factory.json');
  const fieldName = flags.field || 'Status';
  const runner = runnerPath(ctx, flags);

  let number;
  let projectId;
  if (!flags.project || flags.project === 'new') {
    const p = ghJson(ctx, ['project', 'create', '--owner', owner, '--title', 'Factory', '--format', 'json']);
    number = p.number;
    projectId = p.id;
    gh(ctx, ['project', 'link', String(number), '--owner', owner, '--repo', repo]);
    lines.push(`project Factory: created (#${number})`);
  } else {
    number = Number(flags.project);
    if (!Number.isInteger(number) || number < 1) throw usage('--project must be "new" or a project number');
    projectId = ghJson(ctx, ['project', 'view', String(number), '--owner', owner, '--format', 'json']).id;
    lines.push(`project #${number}: exists`);
  }

  let field = fieldOf(ctx, number, owner, fieldName);
  const names = (field?.options || []).map((o) => o.name);
  const isSix = names.length === STAGES.length && STAGES.every((s, i) => names[i] === s);
  const oldStages = new Map();
  if (field && !isSix) {
    if (names.length) lines.push(`warning: cards in ${names.filter((x) => !STAGES.includes(x)).join(', ') || 'old stages'} lose their stage`);
    if (flags.map) {
      const probe = { cfg: { board: { project_id: projectId, field_name: fieldName } }, exec: ctx.exec };
      for (const it of readBoard(probe)) oldStages.set(it.itemId, it.stage);
    }
    try {
      replaceOptions(ctx, field.id);
    } catch {
      field = null;
      lines.push(`${fieldName} options cannot be replaced, creating field Stage`);
      flags.field = 'Stage';
    }
  }
  const finalName = field ? fieldName : flags.field === 'Stage' ? 'Stage' : fieldName;
  if (!field) gh(ctx, ['project', 'field-create', String(number), '--owner', owner, '--name', finalName, '--data-type', 'SINGLE_SELECT', '--single-select-options', STAGES.join(',')]);
  field = fieldOf(ctx, number, owner, finalName);
  const options = {};
  for (const s of STAGES) {
    const o = (field?.options || []).find((x) => x.name === s);
    if (!o) throw env(`stage ${s} has no option id on field ${finalName}`);
    options[s] = o.id;
  }
  lines.push(`field ${finalName}: ${STAGES.join(', ')}`);
  if (flags.map) {
    const map = Object.fromEntries(flags.map.split(',').map((p) => p.split('=')));
    for (const [itemId, old] of oldStages) {
      const to = map[old];
      if (to && options[to]) gh(ctx, ['project', 'item-edit', '--id', itemId, '--project-id', projectId, '--field-id', field.id, '--single-select-option-id', options[to]]);
    }
  }

  const have = ghPaged(ctx, `repos/${repo}/labels?per_page=100`).map((l) => l.name);
  for (const l of ISSUE_LABELS) {
    if (have.includes(l)) lines.push(`label ${l}: exists`);
    else {
      gh(ctx, ['label', 'create', l, '--repo', repo, '--color', LABEL_META[l][0], '--description', LABEL_META[l][1]]);
      lines.push(`label ${l}: created`);
    }
  }

  const igPath = path.join(ctx.repoRoot, '.gitignore');
  const ig = gitignoreUpdate(fs.existsSync(igPath) ? fs.readFileSync(igPath, 'utf8') : null);
  if (ig.changed) { fs.writeFileSync(igPath, ig.text); lines.push('.gitignore: wrote .tmp/*'); } else lines.push('.gitignore: already ignores .tmp/*');

  if (hasCfg) lines.push('factory.json: exists, left unchanged');
  else {
    const cfg = { board: { repo, owner, project_number: number, project_id: projectId, field_id: field.id, field_name: finalName, options }, jira: { base_url: flags['jira-url'] } };
    fs.writeFileSync(cfgPath, `${JSON.stringify(cfg, null, 2)}\n`);
    lines.push('factory.json: written');
  }
  loadConfig({ flag: cfgPath, repoRoot: ctx.repoRoot });

  const gargs = [runner, 'install', '--apply', '--plan-hash', flags['guardrails-plan-hash'], '--cwd', ctx.repoRoot];
  for (const k of ['linter', 'move', 'accept', 'ci']) if (flags[k] !== undefined) gargs.push(`--${k}`, flags[k]);
  try {
    lines.push(ctx.exec.node(gargs).trim());
  } catch (e) {
    const code = Number.isInteger(e.status) && e.status >= 1 && e.status <= 4 ? e.status : EXIT.FAILED;
    throw new FactoryError(`guardrails install --apply failed${e.stderr ? `: ${e.stderr.trim()}` : ''}`, code);
  }
  const after = ghPaged(ctx, `repos/${repo}/labels?per_page=100`).map((l) => l.name);
  if (!after.includes('baseline-approved')) throw env('label baseline-approved is missing after the guardrails apply');
  lines.push('label baseline-approved: exists');
}

async function selftest(ctx) {
  const { board } = ctx.cfg;
  let step = 'create issue';
  try {
    const url = gh(ctx, ['issue', 'create', '--repo', board.repo, '--title', 'factory install test', '--body', 'Created by factory install --selftest. Ends in Done and closed.']).trim().split('\n').pop();
    const number = Number(/\/issues\/(\d+)$/.exec(url)[1]);
    step = 'add to board';
    const item = ghJson(ctx, ['project', 'item-add', String(board.project_number), '--owner', board.owner, '--url', url, '--format', 'json']);
    gh(ctx, ['project', 'item-edit', '--id', item.id, '--project-id', board.project_id, '--field-id', board.field_id, '--single-select-option-id', board.options.Backlog]);
    const card = getCard(ctx, String(number));
    for (const l of NEEDS) {
      step = `label ${l}`;
      setNeeds(ctx, card, l);
      clearNeeds(ctx, card);
    }
    step = 'second needs-* label is refused';
    setNeeds(ctx, card, 'needs-input');
    let refused = false;
    try { setNeeds(ctx, card, 'needs-approval'); } catch (e) { refused = e instanceof FactoryError && e.code === EXIT.PERSON; }
    if (!refused) throw new Error('a second needs-* label was accepted');
    clearNeeds(ctx, card);
    step = 'move Backlog -> Ready';
    setNeeds(ctx, card, 'needs-approval');
    moveCard(ctx, card, 'Ready', 'selftest');
    clearNeeds(ctx, card);
    for (const to of ['Implement', 'Review', 'Validate', 'Done']) {
      step = `move to ${to}`;
      moveCard(ctx, card, to, 'selftest');
    }
    step = 'close issue';
    gh(ctx, ['issue', 'close', String(number), '--repo', board.repo]);
    return { code: 0, out: 'ok' };
  } catch (e) {
    return { code: EXIT.FAILED, out: `selftest failed at: ${step} (${e.message.split('\n')[0]})` };
  }
}

export async function run(ctx, { flags }) {
  const modes = [flags.plan, flags.apply, flags.selftest].filter(Boolean).length;
  if (modes !== 1) throw usage('install needs exactly one of --plan, --apply or --selftest');
  if (flags.plan) return plan(ctx, flags);
  if (flags.selftest) return selftest(ctx);
  const lines = [];
  try {
    await apply(ctx, flags, lines);
  } catch (e) {
    if (e instanceof FactoryError) e.message = `${lines.join('\n')}${lines.length ? '\n' : ''}${e.message}`;
    throw e;
  }
  return { code: 0, out: lines.join('\n') };
}

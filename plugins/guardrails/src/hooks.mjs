// Claude Code hooks: guard (PreToolUse), post-edit (PostToolUse), session-context (SessionStart).
// Every hook exits 0. Decisions and failures are reported in the JSON output.
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { loadConfig } from './load.mjs';
import { makeProtector, decideEdit, analyzeBash, headlessDecision } from './guardcore.mjs';
import { matchGlob } from './glob.mjs';
import { git, relToRoot, ext, normalizeRel } from './util.mjs';

const EDIT_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);

function guardOut(decision, reason) {
  return JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: decision, permissionDecisionReason: reason } });
}

function contextOut(event, text) {
  return JSON.stringify({ hookSpecificOutput: { hookEventName: event, additionalContext: text } });
}

function projectRoot(input, env) {
  return env.CLAUDE_PROJECT_DIR || input?.cwd || process.cwd();
}

export function guardHook(stdinText, env = process.env) {
  try {
    let input;
    try {
      input = JSON.parse(stdinText);
    } catch {
      throw new Error('stdin is not JSON');
    }
    const tool = input.tool_name;
    if (!EDIT_TOOLS.has(tool) && tool !== 'Bash') return '';
    const root = projectRoot(input, env);
    const loaded = loadConfig(root);
    const config = loaded.status === 'ok' ? loaded.config : null;
    const notice = loaded.status === 'missing' ? 'guardrails.json is missing' : loaded.status === 'invalid' ? `guardrails.json ${loaded.problem}` : null;
    const protector = makeProtector(config);
    const withNotice = (reason) => (notice ? `${reason} (${notice})` : reason);
    let decision = null;
    if (tool === 'Bash') {
      const command = String(input.tool_input?.command ?? '');
      if (env.GUARDRAILS_PROFILE === 'headless') {
        if (!config) {
          const problem = loaded.status === 'missing' ? 'is missing (no guardrails.json)' : loaded.problem === 'is not valid JSON' ? 'is in a guardrails.json that is not valid JSON' : 'is invalid (fails the schema)';
          return guardOut('deny', `guardrails headless profile ${problem}`);
        }
        if (!config.headless) return guardOut('deny', 'guardrails headless profile is missing');
        const h = headlessDecision(command, config.headless, root);
        if (h.decision === 'deny') return guardOut('deny', withNotice(h.reason));
      }
      const a = analyzeBash(command, protector, root);
      if (a.deny.length) decision = { decision: 'deny', reason: a.deny[0] };
      else if (a.ask.length) decision = { decision: 'ask', reason: a.ask.join(' ') };
    } else {
      decision = decideEdit(tool, input.tool_input ?? {}, root, protector);
    }
    return decision ? guardOut(decision.decision, withNotice(decision.reason)) : '';
  } catch (e) {
    return guardOut('ask', `guardrails guard failed: ${e.message}`);
  }
}

function editPaths(input) {
  const ti = input.tool_input ?? {};
  const out = [];
  for (const k of ['file_path', 'notebook_path', 'path', 'filePath']) if (typeof ti[k] === 'string') out.push(ti[k]);
  if (Array.isArray(ti.paths)) out.push(...ti.paths.filter((p) => typeof p === 'string'));
  if (Array.isArray(ti.edits)) for (const e of ti.edits) if (typeof e?.file_path === 'string') out.push(e.file_path);
  return [...new Set(out)];
}

const NOT_WORKING = 'GUARDRAILS NOT WORKING:';

function truncate(lines, max = 2000) {
  let text = '';
  for (let i = 0; i < lines.length; i++) {
    const next = text ? `${text}\n${lines[i]}` : lines[i];
    if (next.length > max) return `${text}\n(${lines.length - i} more findings)`;
    text = next;
  }
  return text;
}

export function postEditHook(stdinText, env = process.env) {
  let input;
  try {
    input = JSON.parse(stdinText);
  } catch {
    return contextOut('PostToolUse', `${NOT_WORKING} the hook input is not JSON`);
  }
  try {
    if (!EDIT_TOOLS.has(input.tool_name)) return '';
    const root = projectRoot(input, env);
    const loaded = loadConfig(root);
    if (loaded.status === 'missing') return '';
    const editedConfig = editPaths(input).some((p) => relToRoot(root, resolve(root, p)) === 'guardrails.json');
    if (loaded.status === 'invalid') return contextOut('PostToolUse', `${NOT_WORKING} guardrails.json ${loaded.problem}: ${loaded.errors.join('; ')}`);
    const config = loaded.config;
    const exts = new Set(config.suppressions.extensions.map((e) => e.toLowerCase()));
    const paths = [];
    for (const p of editPaths(input)) {
      const rel = relToRoot(root, resolve(root, p));
      if (!rel || rel === '.') continue;
      const norm = normalizeRel(rel);
      if (norm.split('/').includes('node_modules')) continue;
      const protectedHit = config.protected.globs.some((g) => matchGlob(norm, g)) || config.protected.keyed.some((k) => normalizeRel(k.file) === norm);
      if (!exts.has(ext(norm)) && !protectedHit) continue;
      if (git(root, ['check-ignore', '-q', '--', norm]).ok) continue;
      paths.push(norm);
    }
    if (paths.length === 0 && !editedConfig) return '';
    const self = env.GUARDRAILS_SELF || process.argv[1];
    const args = [self, 'gate', 'quick', '--json', '--cwd', root, ...paths.flatMap((p) => ['--files', p])];
    const r = spawnSync(process.execPath, args, { encoding: 'utf8', timeout: 50000, killSignal: 'SIGKILL', maxBuffer: 32 * 1024 * 1024 });
    if (r.error?.code === 'ETIMEDOUT') return contextOut('PostToolUse', `${NOT_WORKING} quick tier timed out`);
    let result;
    try {
      result = JSON.parse(r.stdout);
    } catch {
      return contextOut('PostToolUse', `${NOT_WORKING} the runner crashed or printed non-JSON${r.stderr ? `: ${r.stderr.trim().split('\n').pop()}` : ''}`);
    }
    if (result.exitCode === 0) return '';
    const checks = result.checks ?? [];
    const failing = checks.filter((c) => !c.advisory && c.status === 'fail');
    const notReady = checks.filter((c) => !c.advisory && c.status === 'not-ready');
    const broken = checks.filter((c) => !c.advisory && (c.status === 'timeout' || c.status === 'error'));
    if (result.exitCode === 2) return contextOut('PostToolUse', `${NOT_WORKING} guardrails.json or the baseline is invalid: ${result.error ?? ''}`);
    const lines = [];
    for (const c of failing) {
      lines.push(`check ${c.id} failed:`);
      if (c.findings?.length) for (const f of c.findings) lines.push(`  ${f.path}${f.line ? `:${f.line}` : ''} ${f.message}`);
      else if (c.outputTail) lines.push(...c.outputTail.split('\n').slice(-10).map((l) => `  ${l}`));
    }
    const notWorking = [];
    for (const c of notReady) notWorking.push(`the tool for check "${c.id}" is not installed; run the package manager's install. ${c.outputTail ?? ''}`.trim());
    for (const c of broken) notWorking.push(`check "${c.id}" ${c.status === 'timeout' ? 'timed out after its timeoutSec' : 'crashed'} (the gate never retries)`);
    if (lines.length === 0 && notWorking.length === 0) notWorking.push(`the gate exited ${result.exitCode}`);
    const body = [...lines];
    const text = truncate(body);
    const tail = notWorking.map((m) => `${NOT_WORKING} ${m}`);
    return contextOut('PostToolUse', [text, ...tail].filter(Boolean).join('\n'));
  } catch (e) {
    return contextOut('PostToolUse', `${NOT_WORKING} the post-edit hook failed: ${e.message}`);
  }
}

export function sessionContextHook(stdinText, env = process.env) {
  let input = {};
  try {
    input = JSON.parse(stdinText || '{}');
  } catch {
    input = {};
  }
  const root = projectRoot(input, env);
  const loaded = loadConfig(root);
  if (loaded.status === 'missing') return contextOut('SessionStart', 'guardrails is not installed here. Run /guardrails:install.');
  if (loaded.status === 'invalid') return contextOut('SessionStart', `${NOT_WORKING} guardrails.json ${loaded.problem}: ${loaded.errors.join('; ')}`);
  const c = loaded.config;
  const lines = ['Guardrails: what good looks like in this repo.', '', 'Minimalism ladder (stop at the first rung that works):'];
  c.ladder.forEach((r, i) => lines.push(`${i + 1}. ${r}`));
  if (c.standards.length) {
    lines.push('', 'Team standards:');
    for (const s of c.standards) lines.push(`- ${s.text} (${s.enforcedBy === 'advice' ? 'advice' : `enforced by ${s.enforcedBy}`})`);
  }
  lines.push('', 'Never loosen a guardrail to make a check pass: no suppression comments, no weaker config, no skipped hooks. Ask the person instead.');
  return contextOut('SessionStart', lines.join('\n'));
}

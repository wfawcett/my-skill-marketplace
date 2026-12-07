import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { EXIT, usage, person } from './errors.mjs';

export const PROMPTS_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../prompts');
export const SCHEMA = 'run-result/1';

export function fillPrompt(template, vars) {
  const out = template.replace(/\{\{(\w+)\}\}/g, (m, k) => (vars[k] === undefined ? m : String(vars[k])));
  const left = out.match(/\{\{\w+\}\}/);
  if (left) throw usage(`prompt placeholder ${left[0]} was not filled`);
  return out;
}

const failed = (kind, reason) => ({ status: 'failed', questions: [], reason, failure_kind: kind, evidence: {} });

// Pure: turn the spawn outcome plus run-result.json into one verdict.
export function classify({ runFolder, outcome, minutes }) {
  if (outcome.error) return failed('environment', `claude could not start: ${outcome.error}`);
  if (outcome.timedOut) return failed('environment', `timed out after ${minutes} minutes`);
  if (outcome.code !== 0) return failed('environment', `claude exited ${outcome.code === null || outcome.code === undefined ? outcome.signal : outcome.code}`);
  const file = path.join(runFolder, 'run-result.json');
  if (!fs.existsSync(file)) return failed('code', 'run-result.json missing');
  let r;
  try {
    r = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return failed('code', 'run-result.json is not valid');
  }
  if (!r || typeof r !== 'object' || Array.isArray(r)) return failed('code', 'run-result.json is not valid');
  if (r.schema !== SCHEMA) return failed('code', `unknown schema ${r.schema}`);
  const questions = Array.isArray(r.questions) ? r.questions.map(String) : [];
  const evidence = r.evidence && typeof r.evidence === 'object' ? r.evidence : {};
  switch (r.status) {
    case 'needs-input':
      return questions.length ? { status: 'needs-input', questions, reason: r.reason ?? null, evidence } : failed('code', 'needs-input with no questions');
    case 'done':
      return questions.length ? failed('code', 'done with open questions') : { status: 'done', questions: [], reason: r.reason ?? null, evidence };
    case 'failed':
      if (r.failure_kind !== 'code' && r.failure_kind !== 'environment') return failed('code', 'missing failure_kind');
      return { ...failed(r.failure_kind, r.reason || 'worker reported failed'), evidence };
    default:
      return failed('code', `unknown status ${r.status}`);
  }
}

export function exitForVerdict(v) {
  if (v.status === 'done') return EXIT.OK;
  if (v.status === 'needs-input') return EXIT.PERSON;
  return v.failure_kind === 'environment' ? EXIT.ENV : EXIT.FAILED;
}

export function usageLine(runFolder) {
  try {
    const j = JSON.parse(fs.readFileSync(path.join(runFolder, 'claude-result.json'), 'utf8'));
    const turns = j.num_turns ?? 0;
    const cost = Number(j.total_cost_usd ?? 0).toFixed(2);
    const secs = Math.round((j.duration_ms ?? 0) / 1000);
    return `usage: ${turns} turns, $${cost}, ${secs}s`;
  } catch {
    return 'usage: unknown';
  }
}

export const stamp = (d) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');

export function realSpawnClaude({ args, cwd, env, timeoutMs, logPath, stdoutPath }) {
  return new Promise((resolve) => {
    const out = fs.openSync(stdoutPath, 'w');
    const log = fs.openSync(logPath, 'w');
    let timedOut = false;
    let child;
    try {
      child = spawn('claude', args, { cwd, env, detached: true, stdio: ['ignore', out, log] });
    } catch (e) {
      resolve({ error: e.message });
      return;
    }
    const timer = setTimeout(() => {
      timedOut = true;
      try { process.kill(-child.pid, 'SIGTERM'); } catch { /* already gone */ }
      setTimeout(() => { try { process.kill(-child.pid, 'SIGKILL'); } catch { /* already gone */ } }, 10000).unref();
    }, timeoutMs);
    child.on('error', (e) => { clearTimeout(timer); resolve({ error: e.message }); });
    child.on('close', (code, signal) => { clearTimeout(timer); resolve({ code, signal, timedOut }); });
  });
}

// command: 'refine' | 'implement' | 'validate'
export async function runHeadless(ctx, { command, vars, cwd, runFolder }) {
  const h = ctx.cfg.headless;
  const minutes = h[`${command}_timeout_minutes`];
  const maxTurns = h[`${command}_max_turns`];
  const template = fs.readFileSync(path.join(PROMPTS_DIR, `${command}.md`), 'utf8');
  fs.mkdirSync(runFolder, { recursive: true });
  const prompt = fillPrompt(template, { ...vars, run_folder: runFolder, result_file: path.join(runFolder, 'run-result.json') });
  fs.rmSync(path.join(runFolder, 'run-result.json'), { force: true });
  const logPath = path.join(runFolder, `claude-${stamp(ctx.now())}.log`);
  const args = ['-p', prompt, '--output-format', 'json', '--model', h.model, '--max-turns', String(maxTurns), '--permission-mode', 'acceptEdits'];
  const outcome = await ctx.spawnClaude({
    args, cwd, env: { ...process.env, GUARDRAILS_PROFILE: 'headless', ...(ctx.cfg.path ? { FACTORY_CONFIG: ctx.cfg.path } : {}) }, timeoutMs: minutes * 60000, logPath, stdoutPath: path.join(runFolder, 'claude-result.json'),
  });
  const verdict = classify({ runFolder, outcome, minutes });
  return { verdict, usage: usageLine(runFolder), logPath, exit: exitForVerdict(verdict) };
}

// The headless run finds its plugins through the worktree's committed settings.
export function checkPluginsEnabled(worktree, names) {
  let enabled = {};
  try {
    enabled = JSON.parse(fs.readFileSync(path.join(worktree, '.claude', 'settings.json'), 'utf8')).enabledPlugins || {};
  } catch { /* no settings file: nothing enabled */ }
  for (const n of names) {
    const on = Object.entries(enabled).some(([k, v]) => v && k.split('@')[0] === n);
    if (!on) throw person(`${n} is not enabled in .claude/settings.json`);
  }
}

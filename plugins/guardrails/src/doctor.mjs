// "doctor": installation health. Exit 2 config problems, 1 install problems, 0 ok (warnings allowed).
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { loadConfig } from './load.mjs';
import { otherPluginWarnings } from './runner.mjs';
import { git } from './util.mjs';
import { VERSION } from './version.mjs';

export const MARKER_START = '# guardrails:start';
export const MARKER_END = '# guardrails:end';
export const RUNNER_PATH = 'scripts/guardrails/guardrails.mjs';

export function hookDir(root) {
  if (existsSync(resolve(root, '.husky'))) return '.husky';
  if (existsSync(resolve(root, '.githooks'))) return '.githooks';
  return null;
}

function read(root, rel) {
  try {
    return readFileSync(resolve(root, rel), 'utf8');
  } catch {
    return null;
  }
}

export function runDoctor(root, pluginVersion = VERSION) {
  const checks = [];
  const add = (name, status, exit, message, fix) => checks.push({ name, status, exit, message, ...(fix ? { fix } : {}) });
  const loaded = loadConfig(root);
  if (loaded.status === 'missing') add('guardrails.json is valid', 'fail', 1, 'guardrails.json is missing', 'run /guardrails:install');
  else if (loaded.status === 'invalid') add('guardrails.json is valid', 'fail', 2, `guardrails.json ${loaded.problem}: ${loaded.errors.join('; ')}`, 'fix guardrails.json, then run doctor again');
  else {
    add('guardrails.json is valid', 'ok', 0, 'valid');
    if (!loaded.config.headless) add('the headless section is valid', 'warn', 0, 'no headless section; headless runs fail closed', 'run /guardrails:install to write the default section');
    else add('the headless section is valid', 'ok', 0, `valid, ${loaded.raw.headless.cases.length} cases match the patterns`);
  }
  const vendored = read(root, RUNNER_PATH);
  if (vendored === null) add('the vendored runner exists', 'fail', 1, `${RUNNER_PATH} is missing`, 'run /guardrails:install');
  else {
    const v = (read(root, 'scripts/guardrails/VERSION') ?? '').trim();
    if (v !== pluginVersion) add('the vendored runner matches the plugin version', 'fail', 1, `vendored runner is ${v || 'unversioned'}, plugin is ${pluginVersion}`, 'run /guardrails:install to update the vendored runner');
    else add('the vendored runner matches the plugin version', 'ok', 0, v);
  }
  const dir = hookDir(root);
  if (!dir) add('the git hook files contain the guardrails block', 'fail', 1, 'no .husky or .githooks folder', 'run /guardrails:install');
  else {
    const missing = ['pre-commit', 'pre-push'].filter((h) => !(read(root, `${dir}/${h}`) ?? '').includes(MARKER_START));
    if (missing.length) add('the git hook files contain the guardrails block', 'fail', 1, `${dir}/${missing.join(', ')} has no guardrails block`, 'run /guardrails:install');
    else add('the git hook files contain the guardrails block', 'ok', 0, dir);
    const hp = git(root, ['config', '--get', 'core.hooksPath']);
    const val = hp.ok ? hp.stdout.trim().replace(/\/+$/, '') : '';
    if (!val || !(val === dir || val.startsWith(`${dir}/`) || val.endsWith(`/${dir}`) || val.includes(`${dir}/`))) {
      add('core.hooksPath leads to the hooks folder', 'fail', 1, `core.hooksPath is ${val || 'not set'}, hooks are in ${dir}`, `run: git config core.hooksPath ${dir}`);
    } else add('core.hooksPath leads to the hooks folder', 'ok', 0, val);
  }
  let wfDir = [];
  try {
    wfDir = readdirSync(resolve(root, '.github/workflows')).filter((f) => /\.ya?ml$/.test(f));
  } catch {
    wfDir = [];
  }
  const withGate = wfDir.filter((f) => (read(root, `.github/workflows/${f}`) ?? '').includes('scripts/guardrails/guardrails.mjs'));
  if (existsSync(resolve(root, '.github/workflows/guardrails.yml')) && !(read(root, '.github/workflows/guardrails.yml') ?? '').includes('guardrails.mjs gate')) {
    add('the CI workflow runs the gate', 'fail', 1, '.github/workflows/guardrails.yml does not run the gate', 'run /guardrails:install');
  } else add('the CI workflow runs the gate', 'ok', 0, withGate.length ? withGate.join(', ') : 'no CI workflow installed');
  const warnings = otherPluginWarnings(root);
  for (const w of warnings) add("another plugin's hooks are enabled", 'warn', 0, w);
  const failing = checks.filter((c) => c.status === 'fail');
  const exitCode = failing.some((c) => c.exit === 2) ? 2 : failing.length ? 1 : 0;
  return { ok: exitCode === 0, exitCode, checks, warnings };
}

export function formatDoctor(r) {
  const lines = r.checks.map((c) => `${c.status.toUpperCase().padEnd(4)} ${c.name}: ${c.message}${c.fix ? ` -> ${c.fix}` : ''}`);
  lines.push(r.ok ? 'guardrails doctor: healthy' : `guardrails doctor: ${r.checks.filter((c) => c.status === 'fail').length} problem(s)`);
  return lines.join('\n');
}

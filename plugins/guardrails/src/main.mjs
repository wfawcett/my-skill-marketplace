// The command line. Exit codes: 0 ok, 1 failed, 2 usage or config, 3 a person must act, 4 environment.
import { parseArgs } from 'node:util';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { loadConfig } from './load.mjs';
import { runGate, formatText } from './runner.mjs';
import { writeBaseline, checkRatchet } from './baseline.mjs';
import { runDoctor, formatDoctor } from './doctor.mjs';
import { guardHook, postEditHook, sessionContextHook } from './hooks.mjs';
import { buildPlan, formatPlan, applyPlan, formatApply, uninstallPlan, uninstallApply, formatUninstall } from './install.mjs';
import { repoTop } from './util.mjs';
import { VERSION } from './version.mjs';

const USAGE = [
  'usage: guardrails.mjs <command> [options]',
  '  gate <quick|medium|full|all> [--json] [--out file] [--base ref] [--only id] [--files path]... [--files-from -] [-z] [--cwd dir]',
  '  show [--json] [--cwd dir]',
  '  doctor [--json] [--cwd dir]',
  '  baseline [--allow-increase] | baseline --check-ratchet <ref> [--approved]',
  '  install --plan|--apply [--plan-hash h] [--linter biome|keep] [--move id=tier]... [--accept id=choice]... [--ci yes|no] [--json] [--cwd dir]',
  '  uninstall --plan|--apply [--purge] [--cwd dir]',
  '  hook guard|post-edit|session-context',
].join('\n');

const out = (s) => process.stdout.write(s.endsWith('\n') ? s : `${s}\n`);
const err = (s) => process.stderr.write(s.endsWith('\n') ? s : `${s}\n`);

function readStdin() {
  try {
    return readFileSync(0, 'utf8');
  } catch {
    return '';
  }
}

function usageError(message, json) {
  if (json) out(JSON.stringify({ ok: false, exitCode: 2, error: message }));
  else err(`${message}\n${USAGE}`);
  return 2;
}

function rootFor(cwd, json) {
  const top = repoTop(resolve(cwd ?? process.cwd()));
  if (top.error) return { exitCode: top.error === 'no-git' ? 4 : 2, message: top.message, json };
  return { root: top.top };
}

function emitFailure(r, json) {
  if (json) out(JSON.stringify({ ok: false, exitCode: r.exitCode, error: r.message ?? r.error }));
  else err(r.message ?? r.error);
  return r.exitCode;
}

function gateCommand(argv) {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    strict: true,
    options: {
      json: { type: 'boolean' },
      out: { type: 'string' },
      base: { type: 'string' },
      cwd: { type: 'string' },
      only: { type: 'string' },
      files: { type: 'string', multiple: true },
      'files-from': { type: 'string' },
      z: { type: 'boolean', short: 'z' },
    },
  });
  const tier = positionals[0];
  if (!['quick', 'medium', 'full', 'all'].includes(tier) || positionals.length > 1) return usageError('gate needs one tier: quick, medium, full or all', values.json);
  const r = rootFor(values.cwd, values.json);
  if (r.exitCode) return emitFailure(r, values.json);
  let files = values.files;
  if (values['files-from'] !== undefined) {
    if (values['files-from'] !== '-') return usageError('--files-from only reads "-" (stdin)', values.json);
    const text = readStdin();
    files = [...(files ?? []), ...text.split(values.z ? '\0' : '\n').filter(Boolean)];
  }
  const result = runGate({ root: r.root, tier, only: values.only, files, base: values.base });
  if (values.out) {
    const p = resolve(values.out);
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, JSON.stringify(result, null, 2) + '\n');
  }
  out(values.json ? JSON.stringify(result) : formatText(result));
  return result.exitCode;
}

function showCommand(argv) {
  const { values } = parseArgs({ args: argv, strict: true, options: { json: { type: 'boolean' }, cwd: { type: 'string' } } });
  const r = rootFor(values.cwd, values.json);
  if (r.exitCode) return emitFailure(r, values.json);
  const loaded = loadConfig(r.root);
  if (loaded.status === 'missing') return emitFailure({ exitCode: 3, message: 'guardrails is not installed: run /guardrails:install' }, values.json);
  if (loaded.status === 'invalid') return emitFailure({ exitCode: 2, message: `guardrails.json ${loaded.problem}: ${loaded.errors.join('; ')}` }, values.json);
  const c = loaded.config;
  out(JSON.stringify({ ...c, protectedPaths: c.protected.globs, protectedKeys: c.protected.keyed, warnings: loaded.warnings }, null, values.json ? undefined : 2));
  return 0;
}

function doctorCommand(argv) {
  const { values } = parseArgs({ args: argv, strict: true, options: { json: { type: 'boolean' }, cwd: { type: 'string' } } });
  const r = rootFor(values.cwd, values.json);
  if (r.exitCode) return emitFailure(r, values.json);
  const res = runDoctor(r.root);
  out(values.json ? JSON.stringify(res) : formatDoctor(res));
  return res.exitCode;
}

function baselineCommand(argv) {
  const { values } = parseArgs({
    args: argv,
    strict: true,
    options: { 'check-ratchet': { type: 'string' }, approved: { type: 'boolean' }, 'allow-increase': { type: 'boolean' }, cwd: { type: 'string' } },
  });
  const r = rootFor(values.cwd, false);
  if (r.exitCode) return emitFailure(r, false);
  const res = values['check-ratchet'] ? checkRatchet(r.root, values['check-ratchet'], values.approved) : writeBaseline(r.root, values['allow-increase']);
  (res.exitCode === 0 ? out : err)(res.message);
  return res.exitCode;
}

function installCommand(argv) {
  const { values } = parseArgs({
    args: argv,
    strict: true,
    options: {
      plan: { type: 'boolean' },
      apply: { type: 'boolean' },
      cwd: { type: 'string' },
      linter: { type: 'string' },
      move: { type: 'string', multiple: true },
      accept: { type: 'string', multiple: true },
      ci: { type: 'string' },
      json: { type: 'boolean' },
      'plan-hash': { type: 'string' },
    },
  });
  if (!!values.plan === !!values.apply) return usageError('install needs exactly one of --plan or --apply', values.json);
  const opts = { cwd: resolve(values.cwd ?? process.cwd()), linter: values.linter, move: values.move, accept: values.accept, ci: values.ci, planHash: values['plan-hash'] };
  if (values.plan) {
    const built = buildPlan(opts);
    if (built.error) return emitFailure(built, values.json);
    out(values.json ? JSON.stringify({ ok: true, exitCode: 0, planHash: built.planHash, plan: built.plan }) : formatPlan(built.plan, built.planHash));
    return 0;
  }
  const res = applyPlan(opts);
  if (res.steps) out(values.json ? JSON.stringify({ ok: res.exitCode === 0, exitCode: res.exitCode, error: res.error, steps: res.steps }) : formatApply(res));
  else return emitFailure(res, values.json);
  return res.exitCode;
}

function uninstallCommand(argv) {
  const { values } = parseArgs({
    args: argv,
    strict: true,
    options: { plan: { type: 'boolean' }, apply: { type: 'boolean' }, purge: { type: 'boolean' }, cwd: { type: 'string' }, json: { type: 'boolean' } },
  });
  if (!!values.plan === !!values.apply) return usageError('uninstall needs exactly one of --plan or --apply', values.json);
  const cwd = resolve(values.cwd ?? process.cwd());
  const res = values.apply ? uninstallApply(cwd, values.purge) : uninstallPlan(cwd, values.purge);
  if (res.error) return emitFailure(res, values.json);
  out(values.json ? JSON.stringify({ ok: true, exitCode: 0, actions: res.actions.map(({ type, path }) => ({ type, path })) }) : formatUninstall(res, Boolean(values.apply)));
  return 0;
}

function hookCommand(argv) {
  const name = argv[0];
  const text = readStdin();
  let res = '';
  if (name === 'guard') res = guardHook(text);
  else if (name === 'post-edit') res = postEditHook(text);
  else if (name === 'session-context') res = sessionContextHook(text);
  if (res) out(res);
  return 0;
}

export function main(argv) {
  const [cmd, ...rest] = argv;
  try {
    if (cmd === '--version' || cmd === 'version') {
      out(VERSION);
      return 0;
    }
    if (cmd === 'hook') return hookCommand(rest);
    if (cmd === 'gate') return gateCommand(rest);
    if (cmd === 'show') return showCommand(rest);
    if (cmd === 'doctor') return doctorCommand(rest);
    if (cmd === 'baseline') return baselineCommand(rest);
    if (cmd === 'install') return installCommand(rest);
    if (cmd === 'uninstall') return uninstallCommand(rest);
    err(USAGE);
    return 2;
  } catch (e) {
    if (cmd === 'hook') return 0;
    if (e?.code?.startsWith?.('ERR_PARSE_ARGS')) return usageError(e.message, rest.includes('--json'));
    err(`guardrails failed: ${e?.message ?? e}`);
    return 4;
  }
}

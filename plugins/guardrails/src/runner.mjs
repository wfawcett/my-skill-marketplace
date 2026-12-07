// The gate engine. Exit codes follow the plugin exit-code table: 0 ok, 1 failed, 2 usage or config,
// 3 a person must act or a tool is not ready, 4 environment (timeout, crash, git down).
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { loadConfig, loadBaseline, parseBaseline, baselineGrowth, BASELINE_FILE } from './load.mjs';
import { scanSuppressions, suppressionCounts, applyRatchet, structureFindings, applyStructureBaseline } from './checks.mjs';
import { matchGlob } from './glob.mjs';
import { git, listFiles, toolPath, lastLines, toPosix, normalizeRel, relToRoot, ext } from './util.mjs';
import { VERSION, SCHEMA_RESULT } from './version.mjs';

const TIER_RANK = { quick: 0, medium: 1, full: 2 };
const MAX_FILES_PER_SPAWN = 200;

export function formatFinding(f) {
  return f.rule === 'no-suppressions' ? `${f.path}:${f.line} ${f.rule} ${f.message}` : `${f.path} ${f.rule} ${f.message}`;
}

export function resolveBase(root, base) {
  const v = git(root, ['rev-parse', '--verify', '--quiet', `${base}^{commit}`]);
  if (v.missing) return { error: 'git is not installed or not on PATH' };
  if (!v.ok) return { error: `cannot resolve base ref ${base}` };
  const mb = git(root, ['merge-base', base, 'HEAD']);
  if (!mb.ok) return { error: `cannot find a merge base with ${base}` };
  return { mergeBase: mb.stdout.trim() };
}

export function computeRenames(root, mergeBase) {
  const map = new Map();
  const r = git(root, ['diff', '--name-status', '-M', mergeBase]);
  if (!r.ok) return map;
  for (const line of r.stdout.split('\n')) {
    const parts = line.split('\t');
    if (parts[0]?.startsWith('R') && parts.length >= 3) map.set(parts[2], parts[1]);
  }
  return map;
}

export function headSha(root) {
  const st = git(root, ['status', '--porcelain']);
  if (!st.ok || st.stdout.trim() !== '') return 'dirty';
  const h = git(root, ['rev-parse', 'HEAD']);
  return h.ok ? h.stdout.trim() : 'dirty';
}

export function otherPluginWarnings(root) {
  const warnings = [];
  for (const f of ['.claude/settings.json', '.claude/settings.local.json']) {
    try {
      const s = JSON.parse(readFileSync(resolve(root, f), 'utf8'));
      for (const [name, on] of Object.entries(s.enabledPlugins ?? {})) {
        if (on && /^engineering-build@/.test(name)) {
          warnings.push('engineering-build hooks are also installed; disable them, guardrails owns edit, commit and push hooks');
        }
      }
    } catch {
      /* no settings file */
    }
  }
  return [...new Set(warnings)];
}

const versionCache = new Map();
function probeVersion(bin, env, cwd) {
  if (versionCache.has(bin)) return versionCache.get(bin);
  const r = spawnSync(bin, ['--version'], { cwd, env, encoding: 'utf8', timeout: 10000 });
  const v = !r.error && r.status === 0 ? (r.stdout || r.stderr).split('\n')[0].trim() || null : null;
  versionCache.set(bin, v);
  return v;
}

function chunks(list, size) {
  if (list.length === 0) return [[]];
  const out = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

// Spawn one argv (no shell). {files} expands to separate arguments.
function spawnArgv(argv, ctx, timeoutSec, files) {
  const idx = argv.indexOf('{files}');
  const sets = idx >= 0 ? chunks(files, MAX_FILES_PER_SPAWN) : [null];
  let output = '';
  for (const set of sets) {
    const args = idx >= 0 ? [...argv.slice(1, idx), ...set, ...argv.slice(idx + 1)] : argv.slice(1);
    const r = spawnSync(argv[0], args, {
      cwd: ctx.root,
      env: ctx.env,
      encoding: 'utf8',
      timeout: timeoutSec * 1000,
      killSignal: 'SIGKILL',
      maxBuffer: 64 * 1024 * 1024,
    });
    output += (r.stdout ?? '') + (r.stderr ?? '');
    if (r.error) {
      if (r.error.code === 'ENOENT') return { kind: 'not-ready', code: null, output: `${argv[0]} not found (${r.error.message})` };
      if (r.error.code === 'ETIMEDOUT') return { kind: 'timeout', code: null, output: `${output}\ntimed out after ${timeoutSec}s` };
      return { kind: 'fail', code: null, output: `${output}\n${r.error.message}` };
    }
    if (r.signal) return { kind: 'error', code: null, output: `${output}\nkilled by ${r.signal}` };
    if (r.status !== 0) return { kind: 'fail', code: r.status, output };
  }
  return { kind: 'ok', code: 0, output };
}

function filesForCheck(check, ctx) {
  let list = ctx.explicitFiles ?? ctx.allFiles;
  if (ctx.explicitFiles && check.builtin !== 'structure') list = list.filter((f) => existsSync(resolve(ctx.root, f)));
  if (check.extensions) {
    const e = new Set(check.extensions.map((x) => x.toLowerCase()));
    list = list.filter((f) => e.has(ext(f)));
  }
  return list;
}

function entryBase(check) {
  return { id: check.id, status: 'pass', advisory: check.advisory, exitCode: null, durationMs: 0, outputTail: '', findings: [] };
}

function runRunCheck(check, argvs, ctx, files) {
  let last = { kind: 'ok', code: 0, output: '' };
  let output = '';
  for (const argv of argvs) {
    ctx.bins.add(argv[0]);
    last = spawnArgv(argv, ctx, check.timeoutSec, files);
    output += last.output;
    if (last.kind !== 'ok') break;
  }
  return { status: last.kind === 'ok' ? 'pass' : last.kind, exitCode: last.code, outputTail: lastLines(output, 40) };
}

function runOne(check, ctx) {
  const e = entryBase(check);
  const t0 = Date.now();
  try {
    const files = check.scope === 'files' ? filesForCheck(check, ctx) : [];
    if (check.scope === 'files' && files.length === 0 && check.builtin !== 'no-suppressions') {
      e.status = 'skipped';
    } else if (check.builtin === 'gate-test') {
      Object.assign(e, runRunCheck(check, ctx.config.gate.test, ctx, []));
    } else if (check.builtin === 'no-suppressions') {
      const { findings, notReady } = scanSuppressions(ctx.root, files, ctx.config.suppressions);
      const kept = applyRatchet(findings, ctx.baseline['no-suppressions'] ?? {}, ctx.renames);
      e.findings = kept.map(({ path, line, rule, message }) => ({ path, line, rule, message }));
      if (kept.length) e.status = 'fail';
      else if (notReady.length) e.status = 'not-ready';
      e.outputTail = lastLines([...e.findings.map(formatFinding), ...notReady].join('\n'), 40);
      if (e.status === 'fail') e.exitCode = 1;
    } else if (check.builtin === 'structure') {
      const found = structureFindings(files, ctx.config.structure);
      e.findings = applyStructureBaseline(found, ctx.baseline.structure ?? [], ctx.renames);
      if (e.findings.length) {
        e.status = 'fail';
        e.exitCode = 1;
      }
      e.outputTail = lastLines(e.findings.map(formatFinding).join('\n'), 40);
    } else {
      Object.assign(e, runRunCheck(check, check.run, ctx, files));
    }
  } catch (err) {
    e.status = 'not-ready';
    e.outputTail = String(err?.message ?? err);
  }
  e.durationMs = Date.now() - t0;
  return e;
}

function guardedKeyChanges(root, mergeBase, keyed) {
  const out = [];
  for (const k of keyed) {
    const file = normalizeRel(k.file);
    const before = git(root, ['show', `${mergeBase}:${file}`]);
    let b = {};
    let a = {};
    try {
      b = before.ok ? JSON.parse(before.stdout) : {};
      a = JSON.parse(readFileSync(resolve(root, file), 'utf8'));
    } catch {
      continue;
    }
    for (const key of k.keys) {
      const get = (o) => key.split('.').reduce((c, p) => (c && typeof c === 'object' ? c[p] : undefined), o);
      if (JSON.stringify(get(a)) !== JSON.stringify(get(b))) out.push({ kind: 'protected-file-changed', path: file, key });
    }
  }
  return out;
}

function humanAttention(root, mergeBase, config) {
  const out = [];
  const diff = git(root, ['diff', '--name-only', mergeBase]);
  const changed = diff.ok ? diff.stdout.split('\n').filter(Boolean) : [];
  for (const path of changed) {
    if (config.protected.globs.some((g) => matchGlob(path, g))) out.push({ kind: 'protected-file-changed', path });
  }
  out.push(...guardedKeyChanges(root, mergeBase, config.protected.keyed));
  const old = git(root, ['show', `${mergeBase}:${BASELINE_FILE}`]);
  const before = old.ok ? parseBaseline(old.stdout).baseline ?? { version: 1 } : { version: 1 };
  const now = loadBaseline(root).baseline ?? { version: 1 };
  const n = baselineGrowth(before, now);
  if (n > 0) out.push({ kind: 'baseline-grew', count: n });
  return out;
}

export function failureResult(tier, root, exitCode, error, extra = {}) {
  return { schema: SCHEMA_RESULT, tier, ok: false, exitCode, repoRoot: root, error, checks: [], warnings: [], humanAttention: [], ...extra };
}

export function runGate(opts) {
  const t0 = Date.now();
  const { root, tier } = opts;
  const loaded = loadConfig(root);
  if (loaded.status === 'missing') return failureResult(tier, root, 3, 'guardrails is not installed: run /guardrails:install');
  if (loaded.status === 'invalid') return failureResult(tier, root, 2, `guardrails.json ${loaded.problem}: ${loaded.errors.join('; ')}`, { errors: loaded.errors });
  const { config } = loaded;
  const bl = loadBaseline(root);
  if (bl.error) return failureResult(tier, root, 2, bl.error);
  const listed = listFiles(root);
  if (listed.error) return failureResult(tier, root, listed.error === 'no-git' ? 4 : 2, listed.message);

  const level = tier === 'all' ? 2 : TIER_RANK[tier];
  const inTier = config.checks.filter((c) => TIER_RANK[c.tier] <= level);
  if (opts.only) {
    const hit = config.checks.find((c) => c.id === opts.only);
    if (!hit) return failureResult(tier, root, 2, `unknown check id: ${opts.only}`);
    if (!inTier.includes(hit)) return failureResult(tier, root, 2, `check ${hit.id} is in tier ${hit.tier}, not ${tier}`);
  }
  const selected = inTier
    .filter((c) => !opts.only || c.id === opts.only)
    .map((c, i) => ({ c, i }))
    .sort((a, b) => TIER_RANK[a.c.tier] - TIER_RANK[b.c.tier] || a.i - b.i)
    .map((x) => x.c);

  let mergeBase = null;
  let renames = new Map();
  if (opts.base) {
    const rb = resolveBase(root, opts.base);
    if (rb.error) return failureResult(tier, root, 4, rb.error);
    mergeBase = rb.mergeBase;
    renames = computeRenames(root, mergeBase);
  }

  let explicitFiles = null;
  if (opts.files) {
    explicitFiles = [];
    for (const f of opts.files) {
      const rel = relToRoot(root, f);
      if (rel && rel !== '.') explicitFiles.push(toPosix(rel));
    }
  }
  const ctx = {
    root,
    config,
    baseline: bl.baseline,
    renames,
    allFiles: listed.files,
    explicitFiles,
    env: { ...process.env, PATH: toolPath(root) },
    bins: new Set(),
  };
  const checks = selected.map((c) => runOne(c, ctx));

  const blocking = (s) => checks.filter((c) => !c.advisory && s.includes(c.status)).length;
  let exitCode = 0;
  if (blocking(['fail'])) exitCode = 1;
  else if (blocking(['not-ready'])) exitCode = 3;
  else if (blocking(['timeout', 'error'])) exitCode = 4;

  const toolVersions = { guardrails: VERSION, node: process.version };
  for (const bin of ctx.bins) {
    const v = probeVersion(bin, ctx.env, root);
    if (v) toolVersions[bin] = v;
  }
  const result = {
    schema: SCHEMA_RESULT,
    tier,
    ok: exitCode === 0,
    exitCode,
    repoRoot: root,
    head_sha: headSha(root),
    configHash: loaded.hash,
    toolVersions,
    durationMs: Date.now() - t0,
    checks,
    warnings: [...loaded.warnings, ...otherPluginWarnings(root)],
    humanAttention: mergeBase ? humanAttention(root, mergeBase, config) : [],
  };
  return result;
}

export function summaryLine(result) {
  const { tier, checks } = result;
  const advFail = checks.filter((c) => c.advisory && ['fail', 'not-ready', 'timeout', 'error'].includes(c.status)).length;
  if (result.exitCode === 0) return `guardrails: ${tier} pass (${checks.length} checks)`;
  if (result.exitCode === 1) return `guardrails: ${tier} fail (${checks.filter((c) => !c.advisory && c.status === 'fail').length} blocking, ${advFail} advisory)`;
  if (result.exitCode === 3) return `guardrails: ${tier} not-ready (${checks.filter((c) => !c.advisory && c.status === 'not-ready').length} not runnable)`;
  if (result.exitCode === 4) return `guardrails: ${tier} error (${checks.filter((c) => !c.advisory && ['timeout', 'error'].includes(c.status)).length} errored)`;
  return `guardrails: ${tier} error: ${result.error}`;
}

export function formatText(result) {
  const lines = [];
  if (result.error) lines.push(result.error);
  for (const c of result.checks) {
    lines.push(`${c.id}: ${c.status}${c.advisory ? ' (advisory)' : ''}`);
    if (c.status !== 'pass' && c.status !== 'skipped' && c.outputTail) lines.push(...c.outputTail.split('\n').map((l) => `  ${l}`));
  }
  for (const w of result.warnings ?? []) lines.push(`warning: ${w}`);
  for (const h of result.humanAttention ?? []) lines.push(`attention: ${h.kind}${h.path ? ` ${h.path}` : ''}${h.key ? ` ${h.key}` : ''}${h.count ? ` ${h.count}` : ''}`);
  lines.push(summaryLine(result));
  return lines.join('\n');
}

// Findings with no allowance applied, for the baseline command.
export function collectBaselineSnapshot(root, config) {
  const listed = listFiles(root);
  if (listed.error) return { error: listed.message };
  const out = {};
  for (const c of config.checks) {
    if (c.builtin === 'no-suppressions') {
      const { findings } = scanSuppressions(root, listed.files, config.suppressions);
      out['no-suppressions'] = suppressionCounts(findings);
    }
    if (c.builtin === 'structure') {
      out.structure = [...new Set(structureFindings(listed.files, config.structure).map((f) => f.path))].sort();
    }
  }
  return { snapshot: out };
}

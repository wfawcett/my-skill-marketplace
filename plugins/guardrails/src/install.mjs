// "install --plan / --apply" and "uninstall --plan / --apply".
// Exit codes: 0 ok, 1 failing checks, 2 config or stale plan, 3 a person must act, 4 environment.
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { DEFAULT_HEADLESS, DEFAULT_LADDER, validateConfig, formatErrors } from './config.mjs';
import { evalHeadlessCase } from './guardcore.mjs';
import { loadConfig } from './load.mjs';
import { runGate } from './runner.mjs';
import { collectBaselineSnapshot } from './runner.mjs';
import { writeBaselineFile } from './baseline.mjs';
import { runDoctor, MARKER_START, MARKER_END, RUNNER_PATH } from './doctor.mjs';
import { otherPluginWarnings } from './runner.mjs';
import { git, listFiles, repoTop, sha256, toolPath } from './util.mjs';
import { VERSION } from './version.mjs';

const LABEL = 'baseline-approved';
const JS_EXTS = ['js', 'jsx', 'mjs', 'cjs', 'ts', 'tsx', 'mts', 'cts'];
const ESLINT_FILES = ['eslint.config.js', 'eslint.config.mjs', 'eslint.config.cjs', 'eslint.config.ts', 'eslint.config.mts', 'eslint.config.cts', '.eslintrc', '.eslintrc.js', '.eslintrc.cjs', '.eslintrc.json', '.eslintrc.yml', '.eslintrc.yaml'];
const PRETTIER_FILES = ['.prettierrc', '.prettierrc.json', '.prettierrc.yml', '.prettierrc.yaml', '.prettierrc.js', '.prettierrc.cjs', '.prettierrc.mjs', '.prettierrc.toml', '.prettierrc.json5', 'prettier.config.js', 'prettier.config.cjs', 'prettier.config.mjs', 'prettier.config.ts'];
const BIOME_FILES = ['biome.json', 'biome.jsonc'];
const KNIP_FILES = ['knip.json', 'knip.jsonc', '.knip.json', '.knip.jsonc', 'knip.ts', 'knip.js'];
const SECRETLINT_FILES = ['.secretlintrc', '.secretlintrc.json', '.secretlintrc.js', '.secretlintrc.cjs', '.secretlintrc.yml', '.secretlintrc.yaml'];
const GUARDED_KEYS = ['scripts.prepare', 'scripts.test', 'eslintConfig', 'prettier', 'knip', 'husky'];

const fail = (exitCode, error) => ({ exitCode, error });

// ---------- helpers ----------

export function detectPackageManager(root, pkg) {
  const field = typeof pkg?.packageManager === 'string' ? pkg.packageManager.split('@')[0] : '';
  if (['npm', 'pnpm', 'yarn', 'bun'].includes(field)) return field;
  if (existsSync(resolve(root, 'pnpm-lock.yaml'))) return 'pnpm';
  if (existsSync(resolve(root, 'yarn.lock'))) return 'yarn';
  if (existsSync(resolve(root, 'bun.lockb')) || existsSync(resolve(root, 'bun.lock'))) return 'bun';
  return 'npm';
}

function devAddArgv(pm, deps) {
  if (pm === 'pnpm') return ['pnpm', 'add', '-D', ...deps];
  if (pm === 'yarn') return ['yarn', 'add', '-D', ...deps];
  if (pm === 'bun') return ['bun', 'add', '-d', ...deps];
  return ['npm', 'install', '--save-dev', ...deps];
}

function auditArgv(pm) {
  if (pm === 'pnpm') return ['pnpm', 'audit', '--audit-level', 'high'];
  if (pm === 'yarn') return ['yarn', 'npm', 'audit', '--severity', 'high'];
  if (pm === 'bun') return ['bun', 'audit'];
  return ['npm', 'audit', '--audit-level=high'];
}

function testArgv(pm) {
  return pm === 'bun' ? ['bun', 'run', 'test'] : [pm, 'test'];
}

function ciInstallLine(pm) {
  if (pm === 'pnpm') return 'pnpm install --frozen-lockfile';
  if (pm === 'yarn') return 'yarn install --frozen-lockfile';
  if (pm === 'bun') return 'bun install --frozen-lockfile';
  return 'npm ci';
}

function hasDep(pkg, name) {
  return Boolean(pkg?.dependencies?.[name] || pkg?.devDependencies?.[name]);
}

function stableStringify(v) {
  if (Array.isArray(v)) return `[${v.map(stableStringify).join(',')}]`;
  if (v && typeof v === 'object') return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${stableStringify(v[k])}`).join(',')}}`;
  return JSON.stringify(v);
}

function readText(root, rel) {
  try {
    return readFileSync(resolve(root, rel), 'utf8');
  } catch {
    return null;
  }
}

function writeIfChanged(root, rel, content, mode) {
  const abs = resolve(root, rel);
  if (readText(root, rel) === content) return false;
  mkdirSync(dirname(abs), { recursive: true });
  writeFileSync(abs, content);
  if (mode) chmodSync(abs, mode);
  return true;
}

function hookBlock(tier) {
  return [MARKER_START, `node scripts/guardrails/guardrails.mjs gate ${tier} || exit 1`, MARKER_END].join('\n');
}

export function withHookBlock(existing, tier) {
  const block = hookBlock(tier);
  if (existing === null) return `#!/bin/sh\n${block}\n`;
  const s = existing.indexOf(MARKER_START);
  const e = existing.indexOf(MARKER_END);
  if (s >= 0 && e > s) return existing.slice(0, s) + block + existing.slice(e + MARKER_END.length);
  const lines = existing.replace(/\n+$/, '').split('\n');
  let at = lines.length;
  while (at > 0 && lines[at - 1].trim() === '') at--;
  if (at > 0 && /^\s*exit\b/.test(lines[at - 1])) at--;
  lines.splice(at, 0, block);
  return lines.join('\n') + '\n';
}

export function withoutHookBlock(content) {
  const s = content.indexOf(MARKER_START);
  const e = content.indexOf(MARKER_END);
  if (s < 0 || e < s) return content;
  let out = content.slice(0, s) + content.slice(e + MARKER_END.length).replace(/^\n/, '');
  out = out.replace(/\n{3,}/g, '\n\n');
  return out;
}

function onlyShebang(text) {
  return text.split('\n').every((l) => l.trim() === '' || l.startsWith('#!'));
}

function jsonIndent(text) {
  const m = text.match(/^([ \t]+)"/m);
  return m ? m[1] : 2;
}

// ---------- plan ----------

function parseAnswers(a) {
  const moves = {};
  for (const m of a.move ?? []) {
    const [id, tier] = String(m).split('=');
    if (!id || !['quick', 'medium', 'full'].includes(tier)) return fail(2, `bad --move ${m}; use id=quick|medium|full`);
    moves[id] = tier;
  }
  const accepts = {};
  for (const m of a.accept ?? []) {
    const [id, choice] = String(m).split('=');
    if (!id || !['advisory', 'baseline', 'remove'].includes(choice)) return fail(2, `bad --accept ${m}; use id=advisory|baseline|remove`);
    accepts[id] = choice;
  }
  if (a.linter !== undefined && !['biome', 'keep'].includes(a.linter)) return fail(2, 'bad --linter; use biome or keep');
  if (a.ci !== undefined && !['yes', 'no'].includes(a.ci)) return fail(2, 'bad --ci; use yes or no');
  return { answers: { linter: a.linter ?? null, ci: a.ci ?? null, moves, accepts } };
}

export function buildPlan(opts) {
  const parsedAnswers = parseAnswers(opts);
  if (parsedAnswers.error) return parsedAnswers;
  const { answers } = parsedAnswers;
  const top = repoTop(opts.cwd);
  if (top.error === 'no-git') return fail(4, top.message);
  if (top.error) return fail(2, 'guardrails needs a git repo');
  const root = top.top;
  let pkg = null;
  let pkgText = readText(root, 'package.json');
  if (pkgText !== null) {
    try {
      pkg = JSON.parse(pkgText);
    } catch (e) {
      return fail(2, `package.json is not valid JSON: ${e.message}`);
    }
  }
  const listed = listFiles(root);
  if (listed.error) return fail(listed.error === 'no-git' ? 4 : 2, listed.message);
  const hasJs = listed.files.some((f) => JS_EXTS.includes(f.split('.').pop().toLowerCase()));
  if (!pkg && !hasJs) return fail(2, 'only JavaScript and TypeScript are supported');

  const pm = detectPackageManager(root, pkg);
  const present = (names) => names.filter((n) => existsSync(resolve(root, n)));
  const found = {
    biome: present(BIOME_FILES),
    eslint: present(ESLINT_FILES),
    prettier: present(PRETTIER_FILES),
  };
  if (pkg?.eslintConfig && !found.eslint.length) found.eslint.push('package.json#eslintConfig');
  if (pkg?.prettier && !found.prettier.length) found.prettier.push('package.json#prettier');
  const nested = listed.files.filter((f) => f.includes('/') && [...BIOME_FILES, ...ESLINT_FILES].includes(f.split('/').pop()));
  const anyLinter = found.biome.length || found.eslint.length || found.prettier.length;
  let use;
  if (answers.linter === 'biome') use = 'biome';
  else if (found.biome.length) use = 'biome';
  else if (found.eslint.length && found.prettier.length) use = 'eslint+prettier';
  else if (found.eslint.length) use = 'eslint';
  else if (found.prettier.length) use = 'prettier';
  else use = answers.linter === 'keep' ? 'none' : 'biome';
  const createBiome = use === 'biome' && !found.biome.length;

  const tsconfig = existsSync(resolve(root, 'tsconfig.json'));
  const realTest = typeof pkg?.scripts?.test === 'string' && !/no test specified/.test(pkg.scripts.test);
  const tools = { typescript: tsconfig || hasDep(pkg, 'typescript'), knip: hasDep(pkg, 'knip') || present(KNIP_FILES).length > 0, secretlint: hasDep(pkg, 'secretlint') || present(SECRETLINT_FILES).length > 0, husky: existsSync(resolve(root, '.husky')) || hasDep(pkg, 'husky') };

  const lintArgvs = { biome: [['biome', 'check', '{files}']], eslint: [['eslint', '{files}']], prettier: [['prettier', '--check', '{files}']], 'eslint+prettier': [['eslint', '{files}'], ['prettier', '--check', '{files}']], none: null }[use];
  const checks = [];
  const dropped = [];
  if (lintArgvs) checks.push({ id: 'format-lint', tier: 'quick', scope: 'files', run: lintArgvs, extensions: JS_EXTS });
  else dropped.push({ id: 'format-lint', reason: 'the repo has no linter and none was chosen' });
  checks.push({ id: 'no-suppressions', tier: 'quick', scope: 'files', builtin: 'no-suppressions' });
  if (tsconfig) checks.push({ id: 'types', tier: 'medium', scope: 'project', run: [['tsc', '--noEmit']] });
  else dropped.push({ id: 'types', reason: 'the repo has no tsconfig.json' });
  checks.push({ id: 'deadcode', tier: 'medium', scope: 'project', run: [['knip']] });
  let gateTest = null;
  if (realTest) {
    checks.push({ id: 'tests', tier: 'medium', scope: 'project', builtin: 'gate-test' });
    gateTest = [testArgv(pm)];
  } else dropped.push({ id: 'tests', reason: 'package.json has no real test script' });
  checks.push({ id: 'secrets', tier: 'full', scope: 'project', run: [['secretlint', '**/*']] });
  checks.push({ id: 'audit', tier: 'full', scope: 'project', run: [auditArgv(pm)], network: true });
  for (const [id, tier] of Object.entries(answers.moves)) {
    const c = checks.find((x) => x.id === id);
    if (!c) return fail(2, `--move names no planned check: ${id}`);
    if (c.scope === 'project' && tier === 'quick') return fail(2, `check ${id}: quick tier needs scope files`);
    c.tier = tier;
    if (c.network && tier !== 'full') delete c.network;
  }

  const needDeps = [];
  const want = (name) => {
    if (!hasDep(pkg, name) && !needDeps.includes(name)) needDeps.push(name);
  };
  if (use === 'biome') want('@biomejs/biome');
  if (checks.some((c) => c.id === 'deadcode')) want('knip');
  if (checks.some((c) => c.id === 'secrets')) {
    want('secretlint');
    want('@secretlint/secretlint-rule-preset-recommend');
  }
  if (tsconfig) want('typescript');

  const protectedList = [];
  const addProt = (f) => {
    if (!protectedList.includes(f)) protectedList.push(f);
  };
  for (const f of [...found.biome, ...found.eslint, ...found.prettier].filter((x) => !x.includes('#'))) addProt(f);
  if (createBiome) addProt('biome.json');
  if (tsconfig) addProt('tsconfig.json');
  protectedList.push({ file: 'package.json', keys: GUARDED_KEYS });

  const hp = git(root, ['config', '--get', 'core.hooksPath']);
  const hooksPath = hp.ok ? hp.stdout.trim() : '';
  let mechanism;
  if (hooksPath && !(hooksPath === '.githooks' || hooksPath === '.husky' || hooksPath.startsWith('.husky/'))) {
    return fail(2, `core.hooksPath is ${hooksPath}; git would not run the hooks`);
  }
  if (existsSync(resolve(root, '.husky')) || hooksPath.startsWith('.husky')) mechanism = 'husky';
  else mechanism = 'githooks';
  const hookDirName = mechanism === 'husky' ? '.husky' : '.githooks';
  const ciWrite = answers.ci === 'yes';
  const ciPath = '.github/workflows/guardrails.yml';

  const existingConfig = readText(root, 'guardrails.json');
  const files = { create: [], keep: [], change: [] };
  const mark = (rel, exists) => (exists ? files.keep : files.create).push(rel);
  mark('guardrails.json', existingConfig !== null);
  if (createBiome) files.create.push('biome.json');
  for (const f of [...found.biome, ...found.eslint, ...found.prettier, 'tsconfig.json'].filter((x) => !x.includes('#') && existsSync(resolve(root, x)))) files.keep.push(f);
  files.create.push(RUNNER_PATH, 'scripts/guardrails/VERSION');
  for (const h of ['pre-commit', 'pre-push']) (existsSync(resolve(root, hookDirName, h)) ? files.change : files.create).push(`${hookDirName}/${h}`);
  if (mechanism === 'githooks' && pkg) files.change.push('package.json');
  if (ciWrite) (existsSync(resolve(root, ciPath)) ? files.change : files.create).push(ciPath);

  const failingToday = [];
  const warnings = otherPluginWarnings(root);
  const plan = {
    schema: 'guardrails-install-plan/1',
    repoRoot: root,
    packageManager: pm,
    gitHooks: { mechanism, dir: hookDirName, coreHooksPath: hooksPath || null, tiers: { 'pre-commit': 'medium', 'pre-push': 'full' } },
    linter: { found, use, create: createBiome ? 'biome init' : null, nestedConfigs: nested },
    tools,
    checks,
    dropped,
    gate: { ...(gateTest ? { test: gateTest } : {}), testTier: 'medium', beforeCommit: 'medium', beforePush: 'full', beforeDraftPr: 'full', afterEdit: 'quick' },
    protected: protectedList,
    devDependencies: needDeps,
    installCommand: needDeps.length ? devAddArgv(pm, needDeps) : null,
    files,
    ci: { write: ciWrite, path: ciWrite ? ciPath : null },
    failingToday,
    label: LABEL,
    warnings,
    answers,
    fingerprint: {
      packageJson: pkgText === null ? null : sha256(pkgText),
      guardrailsJson: existingConfig === null ? null : sha256(existingConfig),
      hooksPath,
      configs: present([...BIOME_FILES, ...ESLINT_FILES, ...PRETTIER_FILES, ...KNIP_FILES, ...SECRETLINT_FILES, 'tsconfig.json', '.husky']),
    },
  };
  return { plan, planHash: sha256(stableStringify(plan)) };
}

export function formatPlan(plan, planHash) {
  const L = [];
  L.push(`repo root: ${plan.repoRoot}`);
  L.push(`package manager: ${plan.packageManager}; git hooks: ${plan.gitHooks.dir} (${plan.gitHooks.mechanism})`);
  L.push(`linter: ${plan.linter.use}${plan.linter.create ? ` (will run ${plan.linter.create})` : ''}`);
  for (const p of plan.linter.nestedConfigs) L.push(`  nested config: ${p}`);
  L.push(`tools present: ${Object.entries(plan.tools).map(([k, v]) => `${k}=${v ? 'yes' : 'no'}`).join(', ')}`);
  L.push('checks:');
  for (const c of plan.checks) L.push(`  ${c.id} (${c.tier}, ${c.scope})`);
  for (const d of plan.dropped) L.push(`  not planned: ${d.id}, ${d.reason}`);
  L.push(plan.installCommand ? `dev dependencies: ${plan.installCommand.join(' ')}` : 'dev dependencies: none to install');
  L.push(`create: ${plan.files.create.join(', ') || 'nothing'}`);
  L.push(`keep: ${plan.files.keep.join(', ') || 'nothing'}`);
  L.push(`change: ${plan.files.change.join(', ') || 'nothing'}`);
  L.push(`CI workflow: ${plan.ci.write ? plan.ci.path : 'no'}`);
  L.push(`PR label: ${plan.label} (created on apply when missing)`);
  for (const w of plan.warnings) L.push(`warning: ${w}`);
  L.push(`plan hash: ${planHash}`);
  return L.join('\n');
}

// ---------- apply ----------

function guardrailsJsonFrom(plan) {
  const checks = plan.checks.map((c) => ({ ...c }));
  return {
    version: 2,
    checks,
    protected: plan.protected,
    ladder: DEFAULT_LADDER,
    standards: [],
    gate: plan.gate,
    headless: DEFAULT_HEADLESS,
  };
}

function run(argv, root, timeoutMs = 600000) {
  const r = spawnSync(argv[0], argv.slice(1), { cwd: root, env: { ...process.env, PATH: toolPath(root) }, encoding: 'utf8', timeout: timeoutMs, maxBuffer: 64 * 1024 * 1024 });
  if (r.error) return { ok: false, notFound: r.error.code === 'ENOENT', message: r.error.code === 'ENOENT' ? `${argv[0]} not found` : r.error.message };
  return { ok: r.status === 0, message: `${r.stdout ?? ''}${r.stderr ?? ''}`.trim().split('\n').slice(-5).join('\n') };
}

function ciWorkflow(pm) {
  return [
    'name: guardrails',
    'on:',
    '  pull_request:',
    'jobs:',
    '  gate:',
    '    runs-on: ubuntu-latest',
    '    steps:',
    '      - uses: actions/checkout@v4',
    '        with:',
    '          fetch-depth: 0',
    '      - uses: actions/setup-node@v4',
    '        with:',
    '          node-version: 22',
    `      - run: ${ciInstallLine(pm)}`,
    '      - run: node scripts/guardrails/guardrails.mjs gate full --base origin/${{ github.base_ref }}',
    '      - name: baseline ratchet',
    '        env:',
    '          LABELS: ${{ toJson(github.event.pull_request.labels.*.name) }}',
    '        run: |',
    '          APPROVED=""',
    '          if echo "$LABELS" | grep -q \'"baseline-approved"\'; then APPROVED="--approved"; fi',
    '          node scripts/guardrails/guardrails.mjs baseline --check-ratchet origin/${{ github.base_ref }} $APPROVED',
    '',
  ].join('\n');
}

export function applyPlan(opts) {
  if (!opts.planHash) return fail(2, 'install --apply needs --plan-hash <hash> from the plan the person approved');
  const built = buildPlan(opts);
  if (built.error) return built;
  if (built.planHash !== opts.planHash) return fail(2, 'the plan is stale; run --plan again');
  const { plan } = built;
  const root = plan.repoRoot;
  const steps = [];
  const step = (name, status, note = '') => steps.push({ step: name, status, ...(note ? { note } : {}) });
  const stop = (exitCode, error) => ({ exitCode, error, steps, planHash: built.planHash });

  // 1. dependencies
  if (plan.installCommand) {
    const r = run(plan.installCommand, root);
    if (!r.ok) {
      step('dependencies', 'failed', r.message);
      return stop(4, `dependency install failed: ${r.message}`);
    }
    step('dependencies', 'done', plan.devDependencies.join(', '));
  } else step('dependencies', 'unchanged');

  // 2. tool configs
  let cfgDone = false;
  if (plan.linter.create && !BIOME_FILES.some((f) => existsSync(resolve(root, f)))) {
    const r = run(['biome', 'init'], root, 120000);
    if (!r.ok) {
      step('tool configs', 'failed', r.message);
      return stop(r.notFound ? 3 : 4, `a tool is not ready: biome init failed: ${r.message}. Install the dependency, then run apply again.`);
    }
    cfgDone = true;
  }
  if (plan.checks.some((c) => c.id === 'secrets') && !SECRETLINT_FILES.some((f) => existsSync(resolve(root, f)))) {
    const r = run(['secretlint', '--init'], root, 120000);
    if (!r.ok) {
      step('tool configs', 'failed', r.message);
      return stop(r.notFound ? 3 : 4, `a tool is not ready: secretlint --init failed: ${r.message}. Install the dependency, then run apply again.`);
    }
    cfgDone = true;
  }
  step('tool configs', cfgDone ? 'done' : 'unchanged');

  // 3. vendored runner
  let src;
  try {
    src = realpathSync(process.argv[1]);
  } catch {
    return stop(2, 'install --apply must run from the bundled runner');
  }
  const runnerText = readFileSync(src, 'utf8');
  if (!runnerText.slice(0, 400).includes('guardrails:generated')) return stop(2, 'install --apply must run from the bundled runner (scripts/guardrails.mjs)');
  let vendored = writeIfChanged(root, RUNNER_PATH, runnerText);
  vendored = writeIfChanged(root, 'scripts/guardrails/VERSION', `${VERSION}\n`) || vendored;
  try {
    for (const f of readdirSync(resolve(root, 'scripts/guardrails'))) {
      if (f !== 'guardrails.mjs' && f !== 'VERSION') {
        unlinkSync(resolve(root, 'scripts/guardrails', f));
        vendored = true;
      }
    }
  } catch {
    /* folder always exists here */
  }
  step('vendored runner', vendored ? 'done' : 'unchanged');

  // 4. guardrails.json
  const existing = loadConfig(root);
  if (existing.status === 'invalid') return stop(2, `guardrails.json ${existing.problem}: ${existing.errors.join('; ')}`);
  if (existing.status === 'missing') {
    const body = guardrailsJsonFrom(plan);
    const { errors } = validateConfig(body, { evalCase: evalHeadlessCase });
    if (errors.length) return stop(2, `generated guardrails.json is invalid: ${formatErrors(errors).join('; ')}`);
    writeFileSync(resolve(root, 'guardrails.json'), JSON.stringify(body, null, 2) + '\n');
    step('guardrails.json', 'done');
  } else step('guardrails.json', 'unchanged', 'kept the existing file');

  // 5. gate all and the --accept answers
  const accepts = plan.answers.accepts;
  const first = runGate({ root, tier: 'all' });
  if (first.exitCode === 2) return stop(2, first.error);
  const failing = first.checks.filter((c) => !c.advisory && c.status === 'fail');
  const missingAnswer = failing.filter((c) => !accepts[c.id]);
  if (missingAnswer.length) {
    step('gate all', 'failed', missingAnswer.map((c) => c.id).join(', '));
    return stop(1, `failing checks need an answer (--accept id=advisory|baseline|remove): ${missingAnswer.map((c) => c.id).join(', ')}`);
  }
  const notReady = first.checks.filter((c) => !c.advisory && c.status === 'not-ready');
  if (notReady.length) {
    step('gate all', 'failed', notReady.map((c) => c.id).join(', '));
    return stop(3, `a tool is not ready for: ${notReady.map((c) => `${c.id} (${c.outputTail || 'install its dependency'})`).join('; ')}. Install the dependency, then run apply again.`);
  }
  const raw = JSON.parse(readFileSync(resolve(root, 'guardrails.json'), 'utf8'));
  let accepted = false;
  let wroteBaseline = false;
  for (const c of failing) {
    const choice = accepts[c.id];
    const entry = raw.checks.find((x) => x.id === c.id);
    if (!entry) continue;
    if (choice === 'advisory') {
      entry.advisory = true;
      accepted = true;
    } else if (choice === 'remove') {
      raw.checks = raw.checks.filter((x) => x.id !== c.id);
      accepted = true;
    } else if (choice === 'baseline') {
      if (!entry.builtin || entry.builtin === 'gate-test') return stop(2, `--accept ${c.id}=baseline is only allowed for builtin checks`);
      wroteBaseline = true;
    }
  }
  if (accepted) writeFileSync(resolve(root, 'guardrails.json'), JSON.stringify(raw, null, 2) + '\n');
  if (wroteBaseline) {
    const loaded = loadConfig(root);
    const snap = collectBaselineSnapshot(root, loaded.config);
    const before = readText(root, '.guardrails/baseline.json');
    writeBaselineFile(root, snap.snapshot);
    if (before === readText(root, '.guardrails/baseline.json')) wroteBaseline = false;
  }
  step('gate all and accepts', accepted || wroteBaseline ? 'done' : 'unchanged');

  // 6. gate full
  const full = runGate({ root, tier: 'full' });
  if (full.exitCode !== 0) {
    step('gate full', 'failed', full.error ?? full.checks.filter((c) => c.status !== 'pass' && c.status !== 'skipped' && !c.advisory).map((c) => `${c.id}:${c.status}`).join(', '));
    return stop(full.exitCode, 'gate full is not green, so no git hooks were written');
  }
  step('gate full', 'checked');

  // 7. git hooks, prepare, CI
  let hooksChanged = false;
  const tiers = plan.gitHooks.tiers;
  const cfg = loadConfig(root).config;
  tiers['pre-commit'] = cfg.gate.beforeCommit;
  tiers['pre-push'] = cfg.gate.beforePush;
  for (const h of ['pre-commit', 'pre-push']) {
    const rel = `${plan.gitHooks.dir}/${h}`;
    const content = withHookBlock(readText(root, rel), tiers[h]);
    if (writeIfChanged(root, rel, content, 0o755)) hooksChanged = true;
    else chmodSync(resolve(root, rel), 0o755);
  }
  if (plan.gitHooks.mechanism === 'githooks') {
    const text = readText(root, 'package.json');
    if (text !== null) {
      const pkg = JSON.parse(text);
      const cmd = 'git config core.hooksPath .githooks';
      const prev = pkg.scripts?.prepare;
      if (!(typeof prev === 'string' && prev.includes(cmd))) {
        pkg.scripts = pkg.scripts ?? {};
        pkg.scripts.prepare = prev ? `${prev} && ${cmd}` : cmd;
        writeFileSync(resolve(root, 'package.json'), JSON.stringify(pkg, null, jsonIndent(text)) + (text.endsWith('\n') ? '\n' : ''));
        hooksChanged = true;
      }
    }
    const hp = git(root, ['config', '--get', 'core.hooksPath']);
    if (!hp.ok || hp.stdout.trim() !== '.githooks') {
      git(root, ['config', 'core.hooksPath', '.githooks']);
      hooksChanged = true;
    }
  }
  if (plan.ci.write && writeIfChanged(root, plan.ci.path, ciWorkflow(plan.packageManager))) hooksChanged = true;
  step('git hooks and CI', hooksChanged ? 'done' : 'unchanged');

  // 8. the PR label
  let labelError = null;
  const list = spawnSync('gh', ['label', 'list', '--json', 'name', '--limit', '200'], { cwd: root, encoding: 'utf8', timeout: 60000 });
  if (list.error || list.status !== 0) labelError = 'gh is not installed or not logged in';
  else {
    let names = [];
    try {
      names = JSON.parse(list.stdout).map((l) => l.name);
    } catch {
      names = [];
    }
    if (names.includes(LABEL)) step('label baseline-approved', 'unchanged');
    else {
      const c = spawnSync('gh', ['label', 'create', LABEL, '--description', 'A person approved a larger guardrails baseline', '--color', 'FBCA04'], { cwd: root, encoding: 'utf8', timeout: 60000 });
      if (c.error || c.status !== 0) labelError = `gh label create failed: ${(c.stderr ?? '').trim()}`;
      else step('label baseline-approved', 'done');
    }
  }
  if (labelError) step('label baseline-approved', 'failed', labelError);

  // 9. doctor
  const doc = runDoctor(root);
  step('doctor', doc.ok ? 'done' : 'failed', doc.ok ? '' : doc.checks.filter((c) => c.status === 'fail').map((c) => c.message).join('; '));
  if (!doc.ok) return stop(doc.exitCode, 'doctor found problems after apply');
  if (labelError) return stop(4, 'create the label baseline-approved by hand, then run apply again');
  return { exitCode: 0, steps, planHash: built.planHash, message: 'install finished' };
}

export function formatApply(r) {
  const lines = r.steps.map((s) => `${s.step}: ${s.status}${s.note ? ` (${s.note})` : ''}`);
  lines.push(r.error ? `guardrails install: ${r.error}` : 'guardrails install: finished; commit the new files yourself');
  return lines.join('\n');
}

// ---------- uninstall ----------

export function uninstallPlan(cwd, purge) {
  const top = repoTop(cwd);
  if (top.error) return fail(top.error === 'no-git' ? 4 : 2, top.message);
  const root = top.top;
  const actions = [];
  for (const dir of ['.husky', '.githooks']) {
    for (const h of ['pre-commit', 'pre-push']) {
      const rel = `${dir}/${h}`;
      const text = readText(root, rel);
      if (text === null || !text.includes(MARKER_START)) continue;
      const rest = withoutHookBlock(text);
      actions.push(onlyShebang(rest) ? { type: 'delete-file', path: rel } : { type: 'remove-block', path: rel, content: rest });
    }
  }
  try {
    for (const f of readdirSync(resolve(root, 'scripts/guardrails'))) actions.push({ type: 'delete-file', path: `scripts/guardrails/${f}` });
    actions.push({ type: 'delete-dir', path: 'scripts/guardrails' });
  } catch {
    /* nothing vendored */
  }
  const pkgText = readText(root, 'package.json');
  if (pkgText) {
    try {
      const pkg = JSON.parse(pkgText);
      const cmd = 'git config core.hooksPath .githooks';
      if (typeof pkg.scripts?.prepare === 'string' && pkg.scripts.prepare.endsWith(cmd)) actions.push({ type: 'edit-prepare', path: 'package.json' });
    } catch {
      /* leave an invalid package.json alone */
    }
  }
  if (purge) {
    if (existsSync(resolve(root, 'guardrails.json'))) actions.push({ type: 'delete-file', path: 'guardrails.json' });
    if (existsSync(resolve(root, '.guardrails/baseline.json'))) actions.push({ type: 'delete-file', path: '.guardrails/baseline.json' });
    if (existsSync(resolve(root, '.guardrails'))) actions.push({ type: 'delete-dir', path: '.guardrails' });
  }
  return { root, actions };
}

export function uninstallApply(cwd, purge) {
  const p = uninstallPlan(cwd, purge);
  if (p.error) return p;
  for (const a of p.actions) {
    const abs = resolve(p.root, a.path);
    if (a.type === 'remove-block') writeFileSync(abs, a.content);
    else if (a.type === 'delete-file') unlinkSync(abs);
    else if (a.type === 'delete-dir') {
      try {
        rmdirSync(abs);
      } catch {
        /* not empty: leave it */
      }
    } else if (a.type === 'edit-prepare') {
      const text = readFileSync(abs, 'utf8');
      const pkg = JSON.parse(text);
      const cmd = 'git config core.hooksPath .githooks';
      const rest = pkg.scripts.prepare === cmd ? '' : pkg.scripts.prepare.slice(0, -(cmd.length + 4));
      if (rest) pkg.scripts.prepare = rest;
      else delete pkg.scripts.prepare;
      writeFileSync(abs, JSON.stringify(pkg, null, jsonIndent(text)) + (text.endsWith('\n') ? '\n' : ''));
    }
  }
  try {
    rmdirSync(resolve(p.root, '.githooks'));
  } catch {
    /* kept when it still holds files */
  }
  return p;
}

export function formatUninstall(p, applied) {
  const lines = p.actions.map((a) => `${a.type} ${a.path}`);
  lines.push(applied ? 'guardrails uninstall: done' : 'guardrails uninstall: plan only; run uninstall --apply to write');
  return lines.join('\n');
}

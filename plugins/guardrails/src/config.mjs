// guardrails.json: defaults and validation. One validator, used by every script.
export const TIERS = ['quick', 'medium', 'full'];
export const BUILTIN_TIERS = { 'no-suppressions': 'quick', 'gate-test': 'medium', structure: 'quick' };
export const TOP_KEYS = ['version', 'checks', 'protected', 'suppressions', 'ladder', 'standards', 'gate', 'headless', 'structure'];

export const BUILTIN_PROTECTED = [
  'guardrails.json',
  '.guardrails/**',
  '.claude/settings.json',
  '.claude/settings.local.json',
  '.husky/**',
  '.githooks/**',
  'scripts/guardrails/**',
];

export const DEFAULT_LADDER = [
  'Does it need to exist? If not, delete it.',
  'Can the standard library or the runtime do it?',
  'Can a native platform feature do it?',
  'Can a dependency that is already installed do it?',
  'Can one line do it?',
  'Write the minimum that works.',
];

export const DEFAULT_MARKERS = [
  '@ts-ignore',
  '@ts-nocheck',
  '@ts-expect-error',
  'eslint-disable',
  'biome-ignore',
  'oxlint-disable',
  'deno-lint-ignore',
  'istanbul ignore',
  'c8 ignore',
  'v8 ignore',
  'prettier-ignore',
];

export const DEFAULT_EXTENSIONS = ['js', 'jsx', 'mjs', 'cjs', 'ts', 'tsx', 'mts', 'cts', 'vue', 'svelte', 'astro'];

export const DEFAULT_HEADLESS = {
  allow: [
    'git status*',
    'git diff*',
    'git log*',
    'git show*',
    'git rev-parse*',
    'git add*',
    'git commit*',
    'git checkout feature/*',
    'git checkout bugfix/*',
    'node *build.mjs*',
    'node *decision-log.mjs*',
  ],
  deny: ['git push*', 'git * push*', 'git * -f*', '*--force*', 'gh pr merge*', 'gh pr create*'],
  cases: [
    { command: 'git status', expect: 'allow' },
    { command: 'git diff HEAD~1', expect: 'allow' },
    { command: 'git log --oneline', expect: 'allow' },
    { command: 'git show HEAD', expect: 'allow' },
    { command: 'git rev-parse HEAD', expect: 'allow' },
    { command: 'git add src/a.ts', expect: 'allow' },
    { command: 'git commit -m x', expect: 'allow' },
    { command: 'git checkout feature/AIP-1-x', expect: 'allow' },
    { command: 'node scripts/build.mjs pr', expect: 'allow' },
    { command: 'node scripts/decision-log.mjs add', expect: 'allow' },
    { command: 'git -C x push', expect: 'deny' },
    { command: 'git push', expect: 'deny' },
    { command: 'git push --force-with-lease', expect: 'deny' },
    { command: 'git push -f', expect: 'deny' },
    { command: 'git clean -fd', expect: 'deny' },
    { command: 'git commit -m x --no-verify', expect: 'deny' },
    { command: 'gh pr merge 12', expect: 'deny' },
    { command: 'gh pr create --draft', expect: 'deny' },
  ],
};

const ID_RE = /^[a-z0-9-]+$/;
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isStrArr = (v) => Array.isArray(v) && v.every((x) => typeof x === 'string');
const isArgvList = (v) => Array.isArray(v) && v.length > 0 && v.every((a) => isStrArr(a) && a.length > 0);

function checkEntry(c, i, errs, seen, builtinSeen, hasStructure) {
  const p = `/checks/${i}`;
  if (!isObj(c)) return errs.push({ path: p, message: 'a check must be an object' });
  const allowed = ['id', 'tier', 'scope', 'run', 'builtin', 'timeoutSec', 'advisory', 'network', 'extensions'];
  for (const k of Object.keys(c)) if (!allowed.includes(k)) errs.push({ path: `${p}/${k}`, message: `unknown field: ${k}` });
  const id = typeof c.id === 'string' ? c.id : `#${i}`;
  if (typeof c.id !== 'string' || !ID_RE.test(c.id)) errs.push({ path: `${p}/id`, message: 'id must be lower-case letters, digits and hyphens' });
  else if (seen.has(c.id)) errs.push({ path: `${p}/id`, message: `duplicate check id: ${c.id}` });
  else seen.add(c.id);
  if (!TIERS.includes(c.tier)) errs.push({ path: `${p}/tier`, message: 'tier must be quick, medium or full' });
  if (c.scope !== 'files' && c.scope !== 'project') errs.push({ path: `${p}/scope`, message: 'scope must be files or project' });
  const hasRun = c.run !== undefined;
  const hasBuiltin = c.builtin !== undefined;
  if (hasRun === hasBuiltin) errs.push({ path: p, message: `check ${id}: exactly one of run or builtin is required` });
  if (hasRun && !isArgvList(c.run)) errs.push({ path: `${p}/run`, message: 'run must be an array of argv arrays' });
  if (hasBuiltin) {
    if (typeof c.builtin !== 'string' || !(c.builtin in BUILTIN_TIERS)) errs.push({ path: `${p}/builtin`, message: `unknown builtin: ${c.builtin}` });
    else {
      if (builtinSeen.has(c.builtin)) errs.push({ path: `${p}/builtin`, message: `one check per builtin: ${c.builtin}` });
      builtinSeen.add(c.builtin);
      if (c.builtin === 'structure' && !hasStructure) errs.push({ path: p, message: 'check structure needs a structure key' });
    }
  }
  if (c.timeoutSec !== undefined && !(Number.isInteger(c.timeoutSec) && c.timeoutSec > 0)) errs.push({ path: `${p}/timeoutSec`, message: 'timeoutSec must be a positive integer' });
  if (c.advisory !== undefined && typeof c.advisory !== 'boolean') errs.push({ path: `${p}/advisory`, message: 'advisory must be a boolean' });
  if (c.network !== undefined) {
    if (typeof c.network !== 'boolean') errs.push({ path: `${p}/network`, message: 'network must be a boolean' });
    else if (c.network && c.tier !== 'full') errs.push({ path: `${p}/network`, message: `check ${id}: network is only allowed on tier full` });
  }
  if (c.extensions !== undefined && !isStrArr(c.extensions)) errs.push({ path: `${p}/extensions`, message: 'extensions must be an array of strings' });
  if (hasRun && isArgvList(c.run) && c.scope === 'files' && !c.run.some((a) => a.includes('{files}'))) {
    errs.push({ path: `${p}/run`, message: `check ${id}: scope files needs {files}` });
  }
  if (c.scope === 'project' && c.tier === 'quick') errs.push({ path: p, message: `check ${id}: quick tier needs scope files` });
}

function headlessErrors(h, errs) {
  if (!isObj(h)) return errs.push({ path: '/headless', message: 'headless must be an object' });
  for (const k of Object.keys(h)) if (!['allow', 'deny', 'cases'].includes(k)) errs.push({ path: `/headless/${k}`, message: `unknown key in headless: ${k}` });
  for (const k of ['allow', 'deny']) if (!isStrArr(h[k])) errs.push({ path: `/headless/${k}`, message: `headless.${k} must be an array of strings` });
  if (!Array.isArray(h.cases)) errs.push({ path: '/headless/cases', message: 'headless.cases must be an array' });
  else {
    h.cases.forEach((row, i) => {
      if (!isObj(row) || typeof row.command !== 'string' || (row.expect !== 'allow' && row.expect !== 'deny')) {
        errs.push({ path: `/headless/cases/${i}`, message: 'a case needs a command and expect allow or deny' });
      }
    });
  }
}

function structureErrors(s, errs) {
  if (!isObj(s)) return errs.push({ path: '/structure', message: 'structure must be an object' });
  for (const k of Object.keys(s)) if (!['allowedTopLevel', 'placement'].includes(k)) errs.push({ path: `/structure/${k}`, message: `unknown field in structure: ${k}` });
  if (s.allowedTopLevel === undefined && s.placement === undefined) errs.push({ path: '/structure', message: 'structure needs allowedTopLevel or placement' });
  if (s.allowedTopLevel !== undefined && !(isStrArr(s.allowedTopLevel) && s.allowedTopLevel.every((x) => x && !x.includes('/')))) {
    errs.push({ path: '/structure/allowedTopLevel', message: 'allowedTopLevel must be an array of single folder names' });
  }
  if (s.placement !== undefined) {
    if (!Array.isArray(s.placement)) return errs.push({ path: '/structure/placement', message: 'placement must be an array' });
    const ids = new Set();
    s.placement.forEach((r, i) => {
      const p = `/structure/placement/${i}`;
      if (!isObj(r)) return errs.push({ path: p, message: 'a placement rule must be an object' });
      for (const k of Object.keys(r)) if (!['id', 'files', 'allowedIn', 'message'].includes(k)) errs.push({ path: `${p}/${k}`, message: `unknown field in placement: ${k}` });
      if (typeof r.id !== 'string' || !ID_RE.test(r.id)) errs.push({ path: `${p}/id`, message: 'placement id must be lower-case letters, digits and hyphens' });
      else if (ids.has(r.id)) errs.push({ path: `${p}/id`, message: `duplicate placement id: ${r.id}` });
      else ids.add(r.id);
      if (typeof r.files !== 'string' || !r.files) errs.push({ path: `${p}/files`, message: 'placement files must be a glob string' });
      if (!(isStrArr(r.allowedIn) && r.allowedIn.length > 0)) errs.push({ path: `${p}/allowedIn`, message: 'placement allowedIn must be a non-empty array of globs' });
      if (r.message !== undefined && typeof r.message !== 'string') errs.push({ path: `${p}/message`, message: 'placement message must be a string' });
    });
  }
}

// Returns { errors: [{path,message}], warnings: [string] }.
export function validateConfig(raw, hooks = {}) {
  const errors = [];
  const warnings = [];
  if (!isObj(raw)) return { errors: [{ path: '', message: 'guardrails.json must be a JSON object' }], warnings };
  for (const k of Object.keys(raw)) if (!TOP_KEYS.includes(k)) errors.push({ path: `/${k}`, message: `unknown top-level key: ${k}` });
  if (raw.version !== 2) errors.push({ path: '/version', message: 'version must be 2' });
  if (!Array.isArray(raw.checks)) errors.push({ path: '/checks', message: 'checks must be an array' });
  else {
    const seen = new Set();
    const builtinSeen = new Set();
    raw.checks.forEach((c, i) => checkEntry(c, i, errors, seen, builtinSeen, raw.structure !== undefined));
    if (raw.structure !== undefined && !builtinSeen.has('structure')) warnings.push('structure rules are not enforced: add a check with builtin structure');
  }
  if (raw.protected !== undefined) {
    if (!Array.isArray(raw.protected)) errors.push({ path: '/protected', message: 'protected must be an array' });
    else {
      raw.protected.forEach((e, i) => {
        const ok = typeof e === 'string' || (isObj(e) && typeof e.file === 'string' && isStrArr(e.keys) && e.keys.length > 0 && Object.keys(e).every((k) => k === 'file' || k === 'keys'));
        if (!ok) errors.push({ path: `/protected/${i}`, message: 'a protected entry is a glob string or {file, keys}' });
      });
    }
  }
  if (raw.suppressions !== undefined) {
    if (!isObj(raw.suppressions)) errors.push({ path: '/suppressions', message: 'suppressions must be an object' });
    else {
      for (const k of Object.keys(raw.suppressions)) {
        if (!['markers', 'extensions'].includes(k)) errors.push({ path: `/suppressions/${k}`, message: `unknown key in suppressions: ${k}` });
        else if (!isStrArr(raw.suppressions[k])) errors.push({ path: `/suppressions/${k}`, message: `suppressions.${k} must be an array of strings` });
      }
    }
  }
  if (raw.ladder !== undefined && !isStrArr(raw.ladder)) errors.push({ path: '/ladder', message: 'ladder must be an array of strings' });
  if (raw.standards !== undefined) {
    if (!Array.isArray(raw.standards)) errors.push({ path: '/standards', message: 'standards must be an array' });
    else {
      const ids = new Set(Array.isArray(raw.checks) ? raw.checks.map((c) => c?.id) : []);
      raw.standards.forEach((s, i) => {
        const p = `/standards/${i}`;
        if (!isObj(s) || typeof s.id !== 'string' || typeof s.text !== 'string' || typeof s.enforcedBy !== 'string') {
          return errors.push({ path: p, message: 'a standard needs id, text and enforcedBy' });
        }
        if (s.enforcedBy !== 'advice' && !ids.has(s.enforcedBy)) errors.push({ path: `${p}/enforcedBy`, message: `standard ${s.id}: enforcedBy names no check: ${s.enforcedBy}` });
      });
    }
  }
  if (raw.gate !== undefined) {
    const g = raw.gate;
    if (!isObj(g)) errors.push({ path: '/gate', message: 'gate must be an object' });
    else {
      for (const k of Object.keys(g)) if (!['test', 'testTier', 'beforeCommit', 'beforePush', 'beforeDraftPr', 'afterEdit'].includes(k)) errors.push({ path: `/gate/${k}`, message: `unknown key in gate: ${k}` });
      if (g.test !== undefined && !isArgvList(g.test)) errors.push({ path: '/gate/test', message: 'gate.test must be an array of argv arrays' });
      if (g.testTier !== undefined && !['medium', 'full'].includes(g.testTier)) errors.push({ path: '/gate/testTier', message: 'gate.testTier must be medium or full' });
      for (const k of ['beforeCommit', 'beforePush', 'beforeDraftPr']) if (g[k] !== undefined && !TIERS.includes(g[k])) errors.push({ path: `/gate/${k}`, message: `gate.${k} must be quick, medium or full` });
      if (g.afterEdit !== undefined && g.afterEdit !== 'quick') errors.push({ path: '/gate/afterEdit', message: 'gate.afterEdit is always quick' });
    }
  }
  const usesGateTest = Array.isArray(raw.checks) && raw.checks.some((c) => c?.builtin === 'gate-test');
  if (usesGateTest && !(isObj(raw.gate) && isArgvList(raw.gate.test))) errors.push({ path: '/gate/test', message: 'gate.test is missing' });
  if (raw.headless !== undefined) {
    headlessErrors(raw.headless, errors);
    if (errors.every((e) => !e.path.startsWith('/headless')) && hooks.evalCase) {
      raw.headless.cases.forEach((row, i) => {
        const got = hooks.evalCase(row.command, raw.headless);
        if (got !== row.expect) errors.push({ path: `/headless/cases/${i}`, message: `headless case "${row.command}" expects ${row.expect} but the patterns give ${got}` });
      });
    }
  }
  if (raw.structure !== undefined) structureErrors(raw.structure, errors);
  return { errors, warnings };
}

export function formatErrors(errors) {
  return errors.map((e) => (e.path ? `${e.message} (${e.path})` : e.message));
}

export function applyDefaults(raw) {
  const checks = raw.checks.map((c) => ({
    ...c,
    timeoutSec: c.timeoutSec ?? (c.tier === 'quick' ? 120 : 600),
    advisory: c.advisory ?? false,
    network: c.network ?? false,
  }));
  const protectedEntries = raw.protected ?? [];
  const globs = [...BUILTIN_PROTECTED];
  const keyed = [];
  for (const e of protectedEntries) {
    if (typeof e === 'string') {
      if (!globs.includes(e)) globs.push(e);
    } else keyed.push({ file: e.file, keys: e.keys });
  }
  const gate = raw.gate ?? {};
  return {
    version: 2,
    checks,
    protected: { globs, keyed },
    suppressions: {
      markers: raw.suppressions?.markers ?? DEFAULT_MARKERS,
      extensions: raw.suppressions?.extensions ?? DEFAULT_EXTENSIONS,
    },
    ladder: raw.ladder ?? DEFAULT_LADDER,
    standards: raw.standards ?? [],
    gate: {
      ...(gate.test ? { test: gate.test } : {}),
      testTier: gate.testTier ?? 'medium',
      beforeCommit: gate.beforeCommit ?? 'medium',
      beforePush: gate.beforePush ?? 'full',
      beforeDraftPr: gate.beforeDraftPr ?? 'full',
      afterEdit: 'quick',
    },
    headless: raw.headless ?? null,
    ...(raw.structure !== undefined ? { structure: raw.structure } : {}),
  };
}

// guardrails:generated - built from plugins/guardrails/src by scripts/build-bundle.mjs. Do not edit.
// guardrails runner 1.0.0. Zero dependencies. Needs node 20 or newer.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmdirSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { basename, delimiter, dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

// ---- src/config.mjs ----
// guardrails.json: defaults and validation. One validator, used by every script.
const TIERS = ['quick', 'medium', 'full'];
const BUILTIN_TIERS = { 'no-suppressions': 'quick', 'gate-test': 'medium', structure: 'quick' };
const TOP_KEYS = ['version', 'checks', 'protected', 'suppressions', 'ladder', 'standards', 'gate', 'headless', 'structure'];

const BUILTIN_PROTECTED = [
  'guardrails.json',
  '.guardrails/**',
  '.claude/settings.json',
  '.claude/settings.local.json',
  '.husky/**',
  '.githooks/**',
  'scripts/guardrails/**',
];

const DEFAULT_LADDER = [
  'Does it need to exist? If not, delete it.',
  'Can the standard library or the runtime do it?',
  'Can a native platform feature do it?',
  'Can a dependency that is already installed do it?',
  'Can one line do it?',
  'Write the minimum that works.',
];

const DEFAULT_MARKERS = [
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

const DEFAULT_EXTENSIONS = ['js', 'jsx', 'mjs', 'cjs', 'ts', 'tsx', 'mts', 'cts', 'vue', 'svelte', 'astro'];

const DEFAULT_HEADLESS = {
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
function validateConfig(raw, hooks = {}) {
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

function formatErrors(errors) {
  return errors.map((e) => (e.path ? `${e.message} (${e.path})` : e.message));
}

function applyDefaults(raw) {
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

// ---- src/glob.mjs ----
// Small glob matcher with picomatch-like semantics (dot files on, repo-relative "/" paths).
// Supports *, **, ?, [a-z], [!a-z] and {a,b}. "dir/**" matches "dir" and everything under it.
const cache = new Map();

function escChar(c) {
  return c.replace(/[.+^${}()|[\]\\*?]/g, '\\$&');
}

function globToRegExp(glob) {
  if (cache.has(glob)) return cache.get(glob);
  let re = '';
  let i = 0;
  let depth = 0;
  const n = glob.length;
  while (i < n) {
    const c = glob[i];
    if (c === '*') {
      if (glob[i + 1] === '*') {
        const prevSlash = i === 0 || glob[i - 1] === '/';
        const j = i + 2;
        if (prevSlash && glob[j] === '/') {
          re += '(?:.*/)?';
          i = j + 1;
          continue;
        }
        if (prevSlash && j >= n && i > 0) {
          re = re.replace(/\/$/, '');
          re += '(?:/.*)?';
          i = j;
          continue;
        }
        re += '.*';
        i = j;
        continue;
      }
      re += '[^/]*';
      i++;
      continue;
    }
    if (c === '?') {
      re += '[^/]';
      i++;
      continue;
    }
    if (c === '[') {
      const end = glob.indexOf(']', i + 2);
      if (end > i) {
        let body = glob.slice(i + 1, end);
        if (body[0] === '!') body = '^' + body.slice(1);
        re += '[' + body.replace(/\\/g, '\\\\') + ']';
        i = end + 1;
        continue;
      }
      re += '\\[';
      i++;
      continue;
    }
    if (c === '{') {
      re += '(?:';
      depth++;
      i++;
      continue;
    }
    if (c === '}' && depth > 0) {
      re += ')';
      depth--;
      i++;
      continue;
    }
    if (c === ',' && depth > 0) {
      re += '|';
      i++;
      continue;
    }
    if (c === '\\' && i + 1 < n) {
      re += escChar(glob[i + 1]);
      i += 2;
      continue;
    }
    re += escChar(c);
    i++;
  }
  const rx = new RegExp('^' + re + '$');
  cache.set(glob, rx);
  return rx;
}

function matchGlob(path, glob) {
  return globToRegExp(glob).test(path);
}

function matchAny(path, globs) {
  return globs.some((g) => matchGlob(path, g));
}

// Command patterns for the headless profile: "*" matches anything, including spaces and slashes.
function commandPatternToRegExp(pattern) {
  const body = pattern
    .split('*')
    .map((part) => part.replace(/[.+^${}()|[\]\\?]/g, '\\$&'))
    .join('.*');
  return new RegExp('^' + body + '$');
}

function matchCommandPattern(command, pattern) {
  return commandPatternToRegExp(pattern).test(command.trim().replace(/\s+/g, ' '));
}

// ---- src/shell.mjs ----
// A small POSIX shell command parser. It finds every simple command, with redirects and
// leading assignments, including commands inside $( ), backticks and "bash -c" strings.
// It is built for the guard: when it cannot parse a command it says so (ok: false).
const SHELLS = new Set(['bash', 'sh', 'zsh', 'dash', 'ksh']);

function makeCmd(words, redirects, raw) {
  const assigns = [];
  let k = 0;
  while (k < words.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[k])) {
    const eq = words[k].indexOf('=');
    assigns.push({ name: words[k].slice(0, eq), value: words[k].slice(eq + 1) });
    k++;
  }
  return { assigns, words: words.slice(k), redirects, raw };
}

function matchingParen(src, start) {
  // start is the index just after "(". Returns the index of the matching ")" or -1.
  let depth = 1;
  let i = start;
  while (i < src.length) {
    const c = src[i];
    if (c === "'") {
      const e = src.indexOf("'", i + 1);
      if (e < 0) return -1;
      i = e + 1;
      continue;
    }
    if (c === '"') {
      i++;
      while (i < src.length && src[i] !== '"') {
        if (src[i] === '\\') i++;
        i++;
      }
      if (i >= src.length) return -1;
      i++;
      continue;
    }
    if (c === '\\') {
      i += 2;
      continue;
    }
    if (c === '(') depth++;
    if (c === ')') {
      depth--;
      if (depth === 0) return i;
    }
    i++;
  }
  return -1;
}

function parseInto(src, out, depth) {
  if (depth > 8) {
    out.ok = false;
    return;
  }
  const n = src.length;
  let i = 0;
  let words = [];
  let cur = null;
  let redirs = [];
  let pending = null;
  let segStart = 0;
  const heredocs = [];
  let heredocNext = false;

  const endWord = () => {
    if (cur === null) return;
    if (heredocNext) {
      heredocs.push(cur);
      heredocNext = false;
      cur = null;
      return;
    }
    if (pending) {
      redirs.push({ op: pending, target: cur });
      pending = null;
    } else words.push(cur);
    cur = null;
  };
  const endCmd = (end) => {
    endWord();
    if (pending) {
      redirs.push({ op: pending, target: '' });
      pending = null;
    }
    if (words.length || redirs.length) out.commands.push(makeCmd(words, redirs, src.slice(segStart, end).trim()));
    words = [];
    redirs = [];
  };
  const sub = (inner) => parseInto(inner, out, depth + 1);

  while (i < n) {
    const c = src[i];
    if (c === ' ' || c === '\t' || c === '\r') {
      endWord();
      i++;
      continue;
    }
    if (c === '\n' || c === ';') {
      endCmd(i);
      i++;
      if (c === '\n' && heredocs.length) {
        for (const delim of heredocs.splice(0)) {
          while (i < n) {
            let e = src.indexOf('\n', i);
            if (e < 0) e = n;
            const line = src.slice(i, e);
            i = e + 1;
            if (line.trim() === delim) break;
          }
        }
      }
      segStart = i;
      continue;
    }
    if (c === '&' && src[i + 1] === '>') {
      endWord();
      pending = '&>';
      i += src[i + 2] === '>' ? 3 : 2;
      continue;
    }
    if (c === '&' || c === '|') {
      endCmd(i);
      i += src[i + 1] === c || src[i + 1] === '&' ? 2 : 1;
      segStart = i;
      continue;
    }
    if (c === '(' || c === ')') {
      endCmd(i);
      i++;
      segStart = i;
      continue;
    }
    if (c === '>' || c === '<') {
      let fd = false;
      if (cur !== null && /^\d+$/.test(cur)) {
        fd = true;
        cur = null;
      }
      if (!fd) endWord();
      let op = c;
      if (src[i + 1] === c) {
        op = c + c;
        if (c === '<' && src[i + 2] === '<') op = '<<<';
      } else if (c === '>' && (src[i + 1] === '|' || src[i + 1] === '&')) op = '>' + src[i + 1];
      else if (c === '<' && (src[i + 1] === '&' || src[i + 1] === '>')) op = '<' + src[i + 1];
      i += op.length;
      if (op === '<<') heredocNext = true;
      else pending = op;
      continue;
    }
    if (c === "'") {
      const e = src.indexOf("'", i + 1);
      if (e < 0) {
        out.ok = false;
        return;
      }
      cur = (cur ?? '') + src.slice(i + 1, e);
      i = e + 1;
      continue;
    }
    if (c === '"') {
      i++;
      cur = cur ?? '';
      let closed = false;
      while (i < n) {
        const d = src[i];
        if (d === '"') {
          closed = true;
          i++;
          break;
        }
        if (d === '\\' && i + 1 < n) {
          const nx = src[i + 1];
          cur += '"\\$`'.includes(nx) ? nx : '\\' + nx;
          i += 2;
          continue;
        }
        if (d === '$' && src[i + 1] === '(' && src[i + 2] !== '(') {
          const e = matchingParen(src, i + 2);
          if (e < 0) {
            out.ok = false;
            return;
          }
          sub(src.slice(i + 2, e));
          cur += '$(...)';
          i = e + 1;
          continue;
        }
        if (d === '`') {
          const e = src.indexOf('`', i + 1);
          if (e < 0) {
            out.ok = false;
            return;
          }
          sub(src.slice(i + 1, e));
          cur += '`...`';
          i = e + 1;
          continue;
        }
        cur += d;
        i++;
      }
      if (!closed) {
        out.ok = false;
        return;
      }
      continue;
    }
    if (c === '\\') {
      if (src[i + 1] === '\n') {
        i += 2;
        continue;
      }
      cur = (cur ?? '') + (src[i + 1] ?? '');
      i += 2;
      continue;
    }
    if (c === '$' && src[i + 1] === '(') {
      if (src[i + 2] === '(') {
        const e = src.indexOf('))', i + 3);
        if (e < 0) {
          out.ok = false;
          return;
        }
        cur = (cur ?? '') + '$((..))';
        i = e + 2;
        continue;
      }
      const e = matchingParen(src, i + 2);
      if (e < 0) {
        out.ok = false;
        return;
      }
      sub(src.slice(i + 2, e));
      cur = (cur ?? '') + '$(...)';
      i = e + 1;
      continue;
    }
    if (c === '`') {
      const e = src.indexOf('`', i + 1);
      if (e < 0) {
        out.ok = false;
        return;
      }
      sub(src.slice(i + 1, e));
      cur = (cur ?? '') + '`...`';
      i = e + 1;
      continue;
    }
    if (c === '#' && cur === null) {
      while (i < n && src[i] !== '\n') i++;
      continue;
    }
    cur = (cur ?? '') + c;
    i++;
  }
  endCmd(n);
}

function parseShell(src) {
  const out = { ok: true, commands: [] };
  parseInto(String(src ?? ''), out, 0);
  return out;
}

const ENV_OPTS_WITH_ARG = new Set(['-u', '-C', '-S', '--unset', '--chdir']);

function unwrap(cmd, out, depth) {
  out.push(cmd);
  if (depth > 6 || cmd.words.length === 0) return true;
  const name = cmd.words[0].split('/').pop();
  if (name === 'env') {
    let k = 1;
    const assigns = [...cmd.assigns];
    while (k < cmd.words.length) {
      const w = cmd.words[k];
      if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(w)) {
        const eq = w.indexOf('=');
        assigns.push({ name: w.slice(0, eq), value: w.slice(eq + 1) });
        k++;
      } else if (w.startsWith('-')) k += ENV_OPTS_WITH_ARG.has(w) ? 2 : 1;
      else break;
    }
    // Assignments given to env are reported on the env command itself.
    cmd.assigns = assigns;
    const rest = cmd.words.slice(k);
    if (rest.length) return unwrap({ assigns, words: rest, redirects: cmd.redirects, raw: rest.join(' ') }, out, depth + 1);
    return true;
  }
  if (['command', 'sudo', 'nohup', 'time', 'exec', 'nice', 'builtin'].includes(name) && cmd.words.length > 1) {
    let k = 1;
    while (k < cmd.words.length && cmd.words[k].startsWith('-')) k++;
    const rest = cmd.words.slice(k);
    if (rest.length) return unwrap({ assigns: cmd.assigns, words: rest, redirects: cmd.redirects, raw: rest.join(' ') }, out, depth + 1);
    return true;
  }
  if (SHELLS.has(name)) {
    const ci = cmd.words.findIndex((w) => /^-[a-z]*c[a-z]*$/.test(w));
    if (ci > 0 && cmd.words[ci + 1] !== undefined) return expandString(cmd.words[ci + 1], out, depth + 1);
  }
  if (name === 'eval' && cmd.words.length > 1) return expandString(cmd.words.slice(1).join(' '), out, depth + 1);
  return true;
}

function expandString(text, out, depth) {
  const parsed = parseShell(text);
  if (!parsed.ok) return false;
  let ok = true;
  for (const c of parsed.commands) if (!unwrap(c, out, depth)) ok = false;
  return ok;
}

// Every simple command in a shell string, with wrappers (env, sudo, bash -c, eval) opened up.
function allCommands(src) {
  const parsed = parseShell(src);
  const out = [];
  let ok = parsed.ok;
  for (const c of parsed.commands) if (!unwrap(c, out, 0)) ok = false;
  return { ok, commands: out, top: parsed.commands };
}

// ---- src/util.mjs ----
function sha256(text) {
  return createHash('sha256').update(text).digest('hex');
}

function toPosix(p) {
  return String(p).split(sep).join('/').replace(/\\/g, '/');
}

// Repo-relative "/" path, or null when the path is outside the root.
function relToRoot(root, p) {
  const abs = isAbsolute(p) ? p : resolve(root, p);
  const rel = toPosix(relative(root, abs));
  if (rel === '..' || rel.startsWith('../') || isAbsolute(rel)) return null;
  return rel === '' ? '.' : rel;
}

function normalizeRel(p) {
  let s = toPosix(p).replace(/^\.\//, '');
  const parts = [];
  for (const seg of s.split('/')) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..') parts.push('..');
    else parts.push(seg);
  }
  return parts.join('/');
}

function git(root, args, opts = {}) {
  const r = spawnSync('git', args, {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 256 * 1024 * 1024,
    timeout: opts.timeout ?? 60000,
    input: opts.input,
  });
  return {
    ok: !r.error && r.status === 0,
    status: r.status,
    stdout: r.stdout ?? '',
    stderr: r.stderr ?? '',
    missing: r.error?.code === 'ENOENT',
    error: r.error,
  };
}

// { top } or { error: 'no-git' | 'not-git', message }
function repoTop(cwd) {
  const r = git(cwd, ['rev-parse', '--show-toplevel']);
  if (r.missing) return { error: 'no-git', message: 'git is not installed or not on PATH' };
  if (!r.ok) return { error: 'not-git', message: 'guardrails needs a git repo' };
  return { top: resolve(r.stdout.trim()) };
}

// Files git lists: tracked plus untracked, not ignored. Gone files and folders (submodules) are dropped.
function listFiles(root) {
  const r = git(root, ['ls-files', '-z', '--cached', '--others', '--exclude-standard']);
  if (r.missing) return { error: 'no-git', message: 'git is not installed or not on PATH' };
  if (!r.ok) return { error: 'not-git', message: 'guardrails needs a git repo' };
  const seen = new Set();
  const files = [];
  for (const f of r.stdout.split('\0')) {
    if (!f || seen.has(f)) continue;
    seen.add(f);
    try {
      const st = lstatSync(resolve(root, f));
      if (st.isDirectory()) continue;
    } catch {
      continue;
    }
    files.push(f);
  }
  return { files: files.sort() };
}

function readJsonFile(path) {
  try {
    return { value: JSON.parse(readFileSync(path, 'utf8')) };
  } catch (e) {
    return { error: e.code === 'ENOENT' ? 'missing' : e.message };
  }
}

function fileExists(path) {
  return existsSync(path);
}

function isFile(path) {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

// PATH with every node_modules/.bin from the root up to the filesystem root, like "npm run".
function toolPath(root, basePath = process.env.PATH ?? '') {
  const dirs = [];
  let dir = resolve(root);
  for (;;) {
    dirs.push(resolve(dir, 'node_modules', '.bin'));
    const up = dirname(dir);
    if (up === dir) break;
    dir = up;
  }
  return [...dirs, basePath].join(delimiter);
}

function lastLines(text, n = 40) {
  const lines = String(text).replace(/\r\n/g, '\n').split('\n');
  if (lines.length && lines[lines.length - 1] === '') lines.pop();
  return lines.slice(-n).join('\n');
}

function ext(path) {
  const base = path.split('/').pop();
  const i = base.lastIndexOf('.');
  return i <= 0 ? '' : base.slice(i + 1).toLowerCase();
}

// ---- src/guardcore.mjs ----
// Guard decisions. Pure functions: no stdin, no config loading. See hooks.mjs for the wiring.

const BYPASS_REASON = 'Do not bypass the guardrail hooks. Fix the failing check, or ask the person.';
const guardFileReason = (hit) => `${hit} is a guardrail file. Ask the person before changing it.`;

function makeProtector(config) {
  const globs = config ? config.protected.globs : [...BUILTIN_PROTECTED];
  const keyed = config ? config.protected.keyed : [];
  const literals = [];
  for (const g of globs) {
    const lit = g.replace(/\/\*\*$/, '');
    if (!/[*?[\]{}]/.test(lit)) literals.push(lit);
  }
  return { globs, keyed, literals };
}

function isProtectedRel(rel, protector) {
  return protector.globs.some((g) => matchGlob(rel, g));
}

function isKeyedFile(rel, protector) {
  return protector.keyed.some((k) => normalizeRel(k.file) === rel);
}

function getPath(obj, dotted) {
  let cur = obj;
  for (const part of dotted.split('.')) {
    if (cur === null || typeof cur !== 'object') return undefined;
    cur = cur[part];
  }
  return cur;
}

function applyEdit(content, e) {
  if (typeof e.old_string !== 'string' || typeof e.new_string !== 'string') return content;
  if (!content.includes(e.old_string)) return content;
  return e.replace_all ? content.split(e.old_string).join(e.new_string) : content.replace(e.old_string, () => e.new_string);
}

function targetPaths(input) {
  const out = [];
  for (const k of ['file_path', 'notebook_path', 'path', 'filePath']) if (typeof input?.[k] === 'string') out.push(input[k]);
  if (Array.isArray(input?.paths)) for (const p of input.paths) if (typeof p === 'string') out.push(p);
  if (Array.isArray(input?.edits)) for (const e of input.edits) if (typeof e?.file_path === 'string') out.push(e.file_path);
  return [...new Set(out)];
}

function realRel(root, p) {
  const abs = isAbsolute(p) ? p : resolve(root, p);
  const rels = [];
  const r1 = relToRoot(root, abs);
  if (r1) rels.push(r1);
  try {
    const rootReal = realpathSync(root);
    const r2 = relToRoot(rootReal, realpathSync(abs));
    if (r2 && !rels.includes(r2)) rels.push(r2);
  } catch {
    /* the file may not exist yet */
  }
  return rels;
}

function decideEdit(tool, input, root, protector) {
  const paths = targetPaths(input);
  for (const p of paths) {
    for (const rel of realRel(root, p)) {
      if (isProtectedRel(rel, protector)) return { decision: 'ask', reason: guardFileReason(rel) };
      if (isKeyedFile(rel, protector)) {
        const entry = protector.keyed.find((k) => normalizeRel(k.file) === rel);
        let before = '';
        try {
          before = readFileSync(resolve(root, rel), 'utf8');
        } catch {
          before = '';
        }
        let after = before;
        if (tool === 'Write' && typeof input.content === 'string') after = input.content;
        else if (Array.isArray(input.edits)) for (const e of input.edits) after = applyEdit(after, e);
        else after = applyEdit(after, input);
        if (after === before) continue;
        let a;
        let b;
        try {
          b = before.trim() ? JSON.parse(before) : {};
          a = JSON.parse(after);
        } catch {
          return { decision: 'ask', reason: `${rel} has guarded keys and this edit cannot be checked. Ask the person before changing it.` };
        }
        for (const key of entry.keys) {
          if (JSON.stringify(getPath(a, key)) !== JSON.stringify(getPath(b, key))) {
            return { decision: 'ask', reason: `${rel} key "${key}" is a guardrail setting. Ask the person before changing it.` };
          }
        }
      }
    }
  }
  return null;
}

// ---------- Bash ----------

const WRITE_FLAG_I = /^-[a-zA-Z]*i/;
const GIT_VALUE_FLAGS = new Set(['-m', '-F', '-C', '-c', '-t', '--message', '--file', '--author', '--date', '--cleanup']);
const INTERPRETERS = new Set(['node', 'nodejs', 'python', 'python3', 'ruby', 'perl', 'php', 'deno', 'bun']);
const INTERP_FLAGS = new Set(['-e', '-c', '-p', '--eval', '--print']);

function argPath(root, arg) {
  if (!arg || /[$`]/.test(arg)) return null;
  if (isAbsolute(arg)) return relToRoot(root, arg);
  const rel = normalizeRel(arg);
  if (rel === '..' || rel.startsWith('../')) return null;
  return rel;
}

function nonOpts(words) {
  return words.slice(1).filter((w) => !w.startsWith('-'));
}

function gitParts(words) {
  let i = 1;
  let hooksOverride = false;
  while (i < words.length && words[i].startsWith('-')) {
    const w = words[i];
    if (w === '-c') {
      if (/^core\.hookspath=/i.test(words[i + 1] ?? '')) hooksOverride = true;
      i += 2;
    } else if (/^-c.+/.test(w) && !w.startsWith('--')) {
      if (/^-ccore\.hookspath=/i.test(w)) hooksOverride = true;
      i++;
    } else if (['-C', '--git-dir', '--work-tree', '--namespace', '--exec-path'].includes(w)) i += 2;
    else i++;
  }
  return { sub: words[i], args: words.slice(i + 1), hooksOverride };
}

function gitBypass(sub, args) {
  if (sub === 'commit' || sub === 'push' || sub === 'merge') {
    if (args.includes('--no-verify')) return true;
  }
  if (sub === 'commit') {
    let skip = false;
    for (const a of args) {
      if (a === '--') break;
      if (skip) {
        skip = false;
        continue;
      }
      if (GIT_VALUE_FLAGS.has(a)) {
        skip = true;
        continue;
      }
      if (/^-[A-Za-z]+$/.test(a) && a.includes('n')) return true;
    }
  }
  if (sub === 'config') {
    const idx = args.findIndex((a) => a.toLowerCase() === 'core.hookspath');
    if (idx >= 0) {
      const opts = args.filter((a) => a.startsWith('-'));
      const rest = args.filter((a) => !a.startsWith('-'));
      const keyPos = rest.findIndex((a) => a.toLowerCase() === 'core.hookspath');
      if (rest.length > keyPos + 1 || opts.some((o) => /^--(unset|unset-all|add|replace-all|remove-section)$/.test(o))) return true;
    }
  }
  return false;
}

function envBypass(cmd) {
  for (const a of cmd.assigns) {
    if (a.name === 'HUSKY' && a.value === '0') return true;
    if (a.name === 'GIT_CONFIG_COUNT' || /^GIT_CONFIG_(KEY|VALUE|PARAMETERS)/.test(a.name)) return true;
  }
  if (cmd.words[0] === 'export' && cmd.words.slice(1).some((w) => w === 'HUSKY=0' || /^GIT_CONFIG_COUNT=/.test(w))) return true;
  return false;
}

function analyzeBash(command, protector, root) {
  const deny = [];
  const ask = [];
  const parsed = allCommands(command);
  if (!parsed.ok) ask.push('guardrails could not parse this command, so it may bypass a guardrail. Ask the person first.');
  const askPath = (rel, original, allowAncestor) => {
    if (rel === null) return false;
    const hit = isProtectedRel(rel, protector) || isKeyedFile(rel, protector) || (allowAncestor && rel !== '' && protector.literals.some((l) => l === rel || l.startsWith(rel + '/')));
    if (hit) ask.push(guardFileReason(original ?? rel));
    return hit;
  };
  for (const cmd of parsed.commands) {
    if (envBypass(cmd)) deny.push(BYPASS_REASON);
    for (const r of cmd.redirects) {
      if (!r.op.includes('>') || !r.target) continue;
      if (/^[&]/.test(r.target) || (r.op.includes('&') && /^(\d+|-)$/.test(r.target))) continue;
      const rel = argPath(root, r.target);
      askPath(rel, rel);
    }
    if (cmd.words.length === 0) continue;
    const name = basename(cmd.words[0]);
    const args = cmd.words.slice(1);
    if (name === 'git') {
      const { sub, args: gargs, hooksOverride } = gitParts(cmd.words);
      if (hooksOverride || (sub && gitBypass(sub, gargs))) deny.push(BYPASS_REASON);
      if (sub === 'checkout' || sub === 'restore' || sub === 'rm' || sub === 'mv') {
        for (const a of gargs.filter((x) => !x.startsWith('-'))) {
          const rel = argPath(root, a);
          askPath(rel, rel, sub === 'rm' || sub === 'mv');
        }
      }
      continue;
    }
    const gIdx = cmd.words.findIndex((w) => basename(w) === 'guardrails.mjs');
    if (gIdx >= 0 && ['node', 'nodejs', 'bun', 'deno'].includes(name)) {
      const rest = cmd.words.slice(gIdx + 1);
      const sub = rest.find((w) => !w.startsWith('-'));
      if (sub === 'baseline' && !rest.includes('--check-ratchet')) ask.push("guardrails baseline accepts today's findings. Ask the person first.");
      if (sub === 'install' && rest.includes('--apply')) ask.push('guardrails install --apply changes guardrail files. Ask the person first.');
      if (sub === 'uninstall' && rest.includes('--apply')) ask.push('guardrails uninstall --apply removes guardrail files. Ask the person first.');
      continue;
    }
    let targets = null;
    let ancestor = false;
    if ((name === 'sed' || name === 'perl') && args.some((a) => WRITE_FLAG_I.test(a) || a === '--in-place')) targets = nonOpts(cmd.words);
    else if (['tee', 'touch', 'truncate', 'patch'].includes(name)) targets = nonOpts(cmd.words);
    else if (name === 'rm' || name === 'mv') {
      targets = nonOpts(cmd.words);
      ancestor = true;
    } else if (name === 'cp' || name === 'install' || name === 'ln') targets = nonOpts(cmd.words).slice(-1);
    else if (name === 'dd') targets = args.filter((a) => a.startsWith('of=')).map((a) => a.slice(3));
    if (targets) for (const t of targets) askPath(argPath(root, t), argPath(root, t), ancestor);
    if (INTERPRETERS.has(name) && args.some((a) => INTERP_FLAGS.has(a))) {
      const text = args.join(' ');
      const lit = protector.literals.find((l) => text.includes(l));
      if (lit) ask.push(guardFileReason(lit));
    }
  }
  return { deny: [...new Set(deny)], ask: [...new Set(ask)] };
}

// ---------- Headless profile ----------

// Deny beats allow. A command that matches no allow pattern is denied.
// The bypass denies of the normal guard apply on top of the patterns.
function headlessDecision(command, headless, root = process.cwd()) {
  const normal = analyzeBash(command, makeProtector(null), root);
  if (normal.deny.length) return { decision: 'deny', reason: normal.deny[0] };
  const parsed = allCommands(command);
  if (!parsed.ok) return { decision: 'deny', reason: 'headless profile: the command cannot be parsed' };
  const segments = [command, ...parsed.commands.map((c) => c.raw)].filter((s) => s && s.trim());
  for (const seg of segments) {
    for (const p of headless.deny) {
      if (matchCommandPattern(seg, p)) return { decision: 'deny', reason: `headless profile: matches deny pattern "${p}"` };
    }
  }
  for (const c of parsed.top) {
    if (!headless.allow.some((p) => matchCommandPattern(c.raw, p))) {
      return { decision: 'deny', reason: `headless profile: "${c.raw}" is not on the allow list` };
    }
  }
  return { decision: 'allow', reason: '' };
}

function evalHeadlessCase(command, headless) {
  return headlessDecision(command, headless).decision;
}

// ---- src/load.mjs ----
// The one loader. Every script reads guardrails.json and the baseline through here.

const CONFIG_FILE = 'guardrails.json';
const BASELINE_FILE = '.guardrails/baseline.json';

// { status: 'missing' } | { status: 'invalid', problem, errors } | { status: 'ok', config, raw, hash, warnings }
function loadConfig(root) {
  let text;
  try {
    text = readFileSync(resolve(root, CONFIG_FILE), 'utf8');
  } catch (e) {
    if (e.code === 'ENOENT') return { status: 'missing' };
    return { status: 'invalid', problem: 'is not readable', errors: [e.message] };
  }
  let raw;
  try {
    raw = JSON.parse(text);
  } catch (e) {
    return { status: 'invalid', problem: 'is not valid JSON', errors: [e.message] };
  }
  const { errors, warnings } = validateConfig(raw, { evalCase: evalHeadlessCase });
  if (errors.length) return { status: 'invalid', problem: 'fails the schema', errors: formatErrors(errors), raw };
  return { status: 'ok', config: applyDefaults(raw), raw, hash: sha256(text), warnings };
}

// Strict: a missing file is an empty baseline, a bad file is an error.
function parseBaseline(text) {
  let b;
  try {
    b = JSON.parse(text);
  } catch {
    return { error: 'baseline is corrupt' };
  }
  if (!b || typeof b !== 'object' || Array.isArray(b) || b.version !== 1) return { error: 'baseline is corrupt' };
  const out = { version: 1 };
  for (const k of Object.keys(b)) if (k !== 'version') out[k] = b[k];
  return { baseline: out };
}

function loadBaseline(root) {
  let text;
  try {
    text = readFileSync(resolve(root, BASELINE_FILE), 'utf8');
  } catch (e) {
    if (e.code === 'ENOENT') return { baseline: { version: 1 } };
    return { error: 'baseline is corrupt' };
  }
  return parseBaseline(text);
}

// Count new or larger allowances in `now` compared with `before`.
function baselineGrowth(before, now) {
  let n = 0;
  const b = before ?? {};
  const a = now ?? {};
  const sup = a['no-suppressions'] ?? {};
  const supB = b['no-suppressions'] ?? {};
  for (const [k, v] of Object.entries(sup)) if (v > (supB[k] ?? 0)) n++;
  const st = new Set(a.structure ?? []);
  const stB = new Set(b.structure ?? []);
  for (const p of st) if (!stB.has(p)) n++;
  return n;
}

// ---- src/checks.mjs ----
// Builtin checks: no-suppressions and structure.

// ---------- comment scanner ----------

const REGEX_PREV = new Set(['', '(', ',', '=', ':', '[', '!', '&', '|', '?', '{', '}', ';', '+', '-', '*', '%', '~', '^']);

// Returns { comments: [{text, line}], unparsed }. A real tokenizer for JS and TS:
// strings, template literals (with ${ } nesting) and regex literals are not comments.
function scanComments(src) {
  const n = src.length;
  let i = 0;
  let line = 1;
  let prev = '';
  const comments = [];

  function scanTemplate() {
    while (i < n) {
      const c = src[i];
      if (c === '\\') {
        if (src[i + 1] === '\n') line++;
        i += 2;
        continue;
      }
      if (c === '\n') line++;
      if (c === '`') {
        i++;
        return true;
      }
      if (c === '$' && src[i + 1] === '{') {
        i += 2;
        if (!scanCode(true)) return false;
        continue;
      }
      i++;
    }
    return false;
  }

  function scanCode(inTemplate) {
    let depth = 0;
    while (i < n) {
      const c = src[i];
      if (c === '\n') {
        line++;
        i++;
        continue;
      }
      if (c === ' ' || c === '\t' || c === '\r') {
        i++;
        continue;
      }
      if (c === '/' && src[i + 1] === '/') {
        const start = i;
        while (i < n && src[i] !== '\n') i++;
        comments.push({ text: src.slice(start, i), line });
        continue;
      }
      if (c === '/' && src[i + 1] === '*') {
        const end = src.indexOf('*/', i + 2);
        if (end < 0) return false;
        const text = src.slice(i, end + 2);
        comments.push({ text, line });
        line += (text.match(/\n/g) ?? []).length;
        i = end + 2;
        continue;
      }
      if (inTemplate) {
        if (c === '{') depth++;
        else if (c === '}') {
          if (depth === 0) {
            i++;
            return true;
          }
          depth--;
        }
      }
      if (c === '"' || c === "'") {
        i++;
        while (i < n && src[i] !== c && src[i] !== '\n') {
          if (src[i] === '\\') i++;
          i++;
        }
        if (src[i] === c) i++;
        prev = 'x';
        continue;
      }
      if (c === '`') {
        i++;
        if (!scanTemplate()) return false;
        prev = 'x';
        continue;
      }
      if (c === '/' && REGEX_PREV.has(prev)) {
        let j = i + 1;
        let inClass = false;
        let closed = false;
        while (j < n && src[j] !== '\n') {
          const d = src[j];
          if (d === '\\') j++;
          else if (d === '[') inClass = true;
          else if (d === ']') inClass = false;
          else if (d === '/' && !inClass) {
            closed = true;
            break;
          }
          j++;
        }
        if (closed) {
          i = j + 1;
          prev = 'x';
          continue;
        }
      }
      prev = c;
      i++;
    }
    return !inTemplate;
  }

  const ok = scanCode(false);
  return { comments, unparsed: !ok };
}

// Fallback for files the tokenizer cannot read: find comment starts line by line.
function scanCommentsLoose(src) {
  const comments = [];
  let inBlock = null;
  src.split('\n').forEach((text, idx) => {
    const line = idx + 1;
    if (inBlock) {
      comments.push({ text, line });
      if (text.includes(inBlock)) inBlock = null;
      return;
    }
    const cands = [];
    for (const [open, close] of [['//', null], ['/*', '*/'], ['<!--', '-->']]) {
      const at = text.indexOf(open);
      if (at >= 0) cands.push({ at, open, close });
    }
    if (!cands.length) return;
    cands.sort((a, b) => a.at - b.at);
    const c = cands[0];
    comments.push({ text: text.slice(c.at), line });
    if (c.close && !text.slice(c.at + c.open.length).includes(c.close)) inBlock = c.close;
  });
  return comments;
}

const LOOSE_EXTS = new Set(['vue', 'svelte', 'astro']);

// All suppression findings in the given files, before any baseline allowance.
function scanSuppressions(root, files, suppressions) {
  const exts = new Set(suppressions.extensions.map((e) => e.toLowerCase()));
  const markers = suppressions.markers;
  const findings = [];
  const notReady = [];
  for (const path of files) {
    if (!exts.has(ext(path))) continue;
    let src;
    try {
      src = readFileSync(resolve(root, path), 'utf8');
    } catch {
      notReady.push(`${path} cannot be read`);
      continue;
    }
    if (src.slice(0, 1024).includes('guardrails:generated')) continue;
    let comments;
    let unparsed = false;
    if (LOOSE_EXTS.has(ext(path))) {
      comments = scanCommentsLoose(src);
      unparsed = true;
    } else {
      const r = scanComments(src);
      if (r.unparsed) {
        comments = scanCommentsLoose(src);
        unparsed = true;
      } else comments = r.comments;
    }
    for (const c of comments) {
      const lower = c.text.toLowerCase();
      for (const m of markers) {
        const at = lower.indexOf(m.toLowerCase());
        if (at < 0) continue;
        const ln = c.line + (c.text.slice(0, at).match(/\n/g) ?? []).length;
        findings.push({ path, line: ln, rule: 'no-suppressions', marker: m, message: `${m} found${unparsed ? ' (unparsed file)' : ''}` });
      }
    }
  }
  return { findings, notReady };
}

function suppressionCounts(findings) {
  const counts = {};
  for (const f of findings) {
    const k = `${f.path}|${f.marker}`;
    counts[k] = (counts[k] ?? 0) + 1;
  }
  return counts;
}

// Report only the occurrences above the allowance. `renames` maps new path to old path.
function applyRatchet(findings, allowances = {}, renames = new Map()) {
  const groups = new Map();
  for (const f of findings) {
    const k = `${f.path}|${f.marker}`;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(f);
  }
  const out = [];
  for (const [k, list] of groups) {
    const f0 = list[0];
    const old = renames.get(f0.path);
    const allowed = allowances[k] ?? (old ? allowances[`${old}|${f0.marker}`] : 0) ?? 0;
    list.sort((a, b) => a.line - b.line);
    out.push(...list.slice(allowed));
  }
  return out;
}

// ---------- structure ----------

function structureFindings(files, structure) {
  const findings = [];
  for (const f0 of files) {
    const path = normalizeRel(f0);
    if (!path || path === '..' || path.startsWith('../')) continue;
    const slash = path.lastIndexOf('/');
    const dir = slash < 0 ? '' : path.slice(0, slash);
    const base = basename(path);
    if (structure.allowedTopLevel !== undefined && slash >= 0) {
      const top = path.slice(0, path.indexOf('/'));
      if (!structure.allowedTopLevel.includes(top)) {
        findings.push({ path, line: 0, rule: 'top-level-folder', message: `"${top}" is not in structure.allowedTopLevel` });
      }
    }
    for (const rule of structure.placement ?? []) {
      if (!matchGlob(base, rule.files)) continue;
      if (dir !== '' && rule.allowedIn.some((g) => matchGlob(dir, g))) continue;
      const extra = rule.message ? ` ${rule.message}` : '';
      findings.push({
        path,
        line: 0,
        rule: 'misplaced-file',
        message: `rule "${rule.id}": files "${rule.files}" belong in ${rule.allowedIn.join(', ')}${extra}`,
      });
    }
  }
  return findings;
}

function applyStructureBaseline(findings, allowedPaths = [], renames = new Map()) {
  const allowed = new Set(allowedPaths);
  return findings.filter((f) => !(allowed.has(f.path) || (renames.has(f.path) && allowed.has(renames.get(f.path)))));
}

function dirOf(path) {
  return dirname(path);
}

// ---- src/version.mjs ----
// The bundler replaces the placeholder with the plugin.json version.
const VERSION = '1.0.0';
const SCHEMA_RESULT = 'guardrails-result/1';

// ---- src/runner.mjs ----
// The gate engine. Exit codes follow the plugin exit-code table: 0 ok, 1 failed, 2 usage or config,
// 3 a person must act or a tool is not ready, 4 environment (timeout, crash, git down).

const TIER_RANK = { quick: 0, medium: 1, full: 2 };
const MAX_FILES_PER_SPAWN = 200;

function formatFinding(f) {
  return f.rule === 'no-suppressions' ? `${f.path}:${f.line} ${f.rule} ${f.message}` : `${f.path} ${f.rule} ${f.message}`;
}

function resolveBase(root, base) {
  const v = git(root, ['rev-parse', '--verify', '--quiet', `${base}^{commit}`]);
  if (v.missing) return { error: 'git is not installed or not on PATH' };
  if (!v.ok) return { error: `cannot resolve base ref ${base}` };
  const mb = git(root, ['merge-base', base, 'HEAD']);
  if (!mb.ok) return { error: `cannot find a merge base with ${base}` };
  return { mergeBase: mb.stdout.trim() };
}

function computeRenames(root, mergeBase) {
  const map = new Map();
  const r = git(root, ['diff', '--name-status', '-M', mergeBase]);
  if (!r.ok) return map;
  for (const line of r.stdout.split('\n')) {
    const parts = line.split('\t');
    if (parts[0]?.startsWith('R') && parts.length >= 3) map.set(parts[2], parts[1]);
  }
  return map;
}

function headSha(root) {
  const st = git(root, ['status', '--porcelain']);
  if (!st.ok || st.stdout.trim() !== '') return 'dirty';
  const h = git(root, ['rev-parse', 'HEAD']);
  return h.ok ? h.stdout.trim() : 'dirty';
}

function otherPluginWarnings(root) {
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

function failureResult(tier, root, exitCode, error, extra = {}) {
  return { schema: SCHEMA_RESULT, tier, ok: false, exitCode, repoRoot: root, error, checks: [], warnings: [], humanAttention: [], ...extra };
}

function runGate(opts) {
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

function summaryLine(result) {
  const { tier, checks } = result;
  const advFail = checks.filter((c) => c.advisory && ['fail', 'not-ready', 'timeout', 'error'].includes(c.status)).length;
  if (result.exitCode === 0) return `guardrails: ${tier} pass (${checks.length} checks)`;
  if (result.exitCode === 1) return `guardrails: ${tier} fail (${checks.filter((c) => !c.advisory && c.status === 'fail').length} blocking, ${advFail} advisory)`;
  if (result.exitCode === 3) return `guardrails: ${tier} not-ready (${checks.filter((c) => !c.advisory && c.status === 'not-ready').length} not runnable)`;
  if (result.exitCode === 4) return `guardrails: ${tier} error (${checks.filter((c) => !c.advisory && ['timeout', 'error'].includes(c.status)).length} errored)`;
  return `guardrails: ${tier} error: ${result.error}`;
}

function formatText(result) {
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
function collectBaselineSnapshot(root, config) {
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

// ---- src/baseline.mjs ----
// "baseline" subcommand: write the snapshot (shrink only) or compare it with a base ref (CI ratchet).

function sortedBaseline(b) {
  const out = { version: 1 };
  if (b['no-suppressions']) out['no-suppressions'] = Object.fromEntries(Object.entries(b['no-suppressions']).sort(([a], [c]) => (a < c ? -1 : 1)));
  if (b.structure) out.structure = [...b.structure].sort();
  return out;
}

function writeBaselineFile(root, snapshot) {
  const path = resolve(root, BASELINE_FILE);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(sortedBaseline({ version: 1, ...snapshot }), null, 2) + '\n');
}

function checkRatchet(root, ref, approved) {
  const cur = loadBaseline(root);
  if (cur.error) return { exitCode: 2, message: cur.error };
  const v = git(root, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]);
  if (!v.ok) return { exitCode: 4, message: 'cannot read the base branch baseline' };
  const old = git(root, ['show', `${ref}:${BASELINE_FILE}`]);
  let before = { version: 1 };
  if (old.ok) {
    const p = parseBaseline(old.stdout);
    if (p.error) return { exitCode: 2, message: `base ${p.error}` };
    before = p.baseline;
  }
  const n = baselineGrowth(before, cur.baseline);
  if (n === 0) return { exitCode: 0, message: 'baseline did not grow' };
  if (approved) return { exitCode: 0, message: `baseline grew (${n} new or larger allowances); baseline-approved label present` };
  return {
    exitCode: 1,
    message: `baseline grew (${n} new or larger allowances) and the PR has no baseline-approved label. Remove the new allowances, or ask a person to add the label.`,
  };
}

function writeBaseline(root, allowIncrease) {
  const loaded = loadConfig(root);
  if (loaded.status === 'missing') return { exitCode: 3, message: 'guardrails is not installed: run /guardrails:install' };
  if (loaded.status === 'invalid') return { exitCode: 2, message: `guardrails.json ${loaded.problem}: ${loaded.errors.join('; ')}` };
  const cur = loadBaseline(root);
  if (cur.error) return { exitCode: 2, message: cur.error };
  const snap = collectBaselineSnapshot(root, loaded.config);
  if (snap.error) return { exitCode: 4, message: snap.error };
  const n = baselineGrowth(cur.baseline, snap.snapshot);
  if (n > 0 && !allowIncrease) {
    return { exitCode: 1, message: `the baseline would grow by ${n} allowances. Fix the code, or run baseline --allow-increase and ask a person.` };
  }
  writeBaselineFile(root, snap.snapshot);
  return { exitCode: 0, message: `baseline written to ${BASELINE_FILE}` };
}

// ---- src/doctor.mjs ----
// "doctor": installation health. Exit 2 config problems, 1 install problems, 0 ok (warnings allowed).

const MARKER_START = '# guardrails:start';
const MARKER_END = '# guardrails:end';
const RUNNER_PATH = 'scripts/guardrails/guardrails.mjs';

function hookDir(root) {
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

function runDoctor(root, pluginVersion = VERSION) {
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

function formatDoctor(r) {
  const lines = r.checks.map((c) => `${c.status.toUpperCase().padEnd(4)} ${c.name}: ${c.message}${c.fix ? ` -> ${c.fix}` : ''}`);
  lines.push(r.ok ? 'guardrails doctor: healthy' : `guardrails doctor: ${r.checks.filter((c) => c.status === 'fail').length} problem(s)`);
  return lines.join('\n');
}

// ---- src/hooks.mjs ----
// Claude Code hooks: guard (PreToolUse), post-edit (PostToolUse), session-context (SessionStart).
// Every hook exits 0. Decisions and failures are reported in the JSON output.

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

function guardHook(stdinText, env = process.env) {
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

function postEditHook(stdinText, env = process.env) {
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

function sessionContextHook(stdinText, env = process.env) {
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

// ---- src/install.mjs ----
// "install --plan / --apply" and "uninstall --plan / --apply".
// Exit codes: 0 ok, 1 failing checks, 2 config or stale plan, 3 a person must act, 4 environment.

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

function detectPackageManager(root, pkg) {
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

function withHookBlock(existing, tier) {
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

function withoutHookBlock(content) {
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

function buildPlan(opts) {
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

function formatPlan(plan, planHash) {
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

function applyPlan(opts) {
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

function formatApply(r) {
  const lines = r.steps.map((s) => `${s.step}: ${s.status}${s.note ? ` (${s.note})` : ''}`);
  lines.push(r.error ? `guardrails install: ${r.error}` : 'guardrails install: finished; commit the new files yourself');
  return lines.join('\n');
}

// ---------- uninstall ----------

function uninstallPlan(cwd, purge) {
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

function uninstallApply(cwd, purge) {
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

function formatUninstall(p, applied) {
  const lines = p.actions.map((a) => `${a.type} ${a.path}`);
  lines.push(applied ? 'guardrails uninstall: done' : 'guardrails uninstall: plan only; run uninstall --apply to write');
  return lines.join('\n');
}

// ---- src/main.mjs ----
// The command line. Exit codes: 0 ok, 1 failed, 2 usage or config, 3 a person must act, 4 environment.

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

function main(argv) {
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

// ---- src/cli.mjs ----
function isEntry() {
  try {
    return Boolean(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isEntry()) process.exitCode = main(process.argv.slice(2));

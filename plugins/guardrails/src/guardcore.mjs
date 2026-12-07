// Guard decisions. Pure functions: no stdin, no config loading. See hooks.mjs for the wiring.
import { readFileSync, realpathSync } from 'node:fs';
import { resolve, isAbsolute, basename } from 'node:path';
import { matchGlob, matchCommandPattern } from './glob.mjs';
import { allCommands } from './shell.mjs';
import { relToRoot, normalizeRel } from './util.mjs';
import { BUILTIN_PROTECTED } from './config.mjs';

export const BYPASS_REASON = 'Do not bypass the guardrail hooks. Fix the failing check, or ask the person.';
const guardFileReason = (hit) => `${hit} is a guardrail file. Ask the person before changing it.`;

export function makeProtector(config) {
  const globs = config ? config.protected.globs : [...BUILTIN_PROTECTED];
  const keyed = config ? config.protected.keyed : [];
  const literals = [];
  for (const g of globs) {
    const lit = g.replace(/\/\*\*$/, '');
    if (!/[*?[\]{}]/.test(lit)) literals.push(lit);
  }
  return { globs, keyed, literals };
}

export function isProtectedRel(rel, protector) {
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

export function decideEdit(tool, input, root, protector) {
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

export function analyzeBash(command, protector, root) {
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
export function headlessDecision(command, headless, root = process.cwd()) {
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

export function evalHeadlessCase(command, headless) {
  return headlessDecision(command, headless).decision;
}

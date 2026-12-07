// Builtin checks: no-suppressions and structure.
import { readFileSync } from 'node:fs';
import { resolve, dirname, basename } from 'node:path';
import { matchGlob } from './glob.mjs';
import { ext, normalizeRel } from './util.mjs';

// ---------- comment scanner ----------

const REGEX_PREV = new Set(['', '(', ',', '=', ':', '[', '!', '&', '|', '?', '{', '}', ';', '+', '-', '*', '%', '~', '^']);

// Returns { comments: [{text, line}], unparsed }. A real tokenizer for JS and TS:
// strings, template literals (with ${ } nesting) and regex literals are not comments.
export function scanComments(src) {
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
export function scanCommentsLoose(src) {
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
export function scanSuppressions(root, files, suppressions) {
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

export function suppressionCounts(findings) {
  const counts = {};
  for (const f of findings) {
    const k = `${f.path}|${f.marker}`;
    counts[k] = (counts[k] ?? 0) + 1;
  }
  return counts;
}

// Report only the occurrences above the allowance. `renames` maps new path to old path.
export function applyRatchet(findings, allowances = {}, renames = new Map()) {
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

export function structureFindings(files, structure) {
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

export function applyStructureBaseline(findings, allowedPaths = [], renames = new Map()) {
  const allowed = new Set(allowedPaths);
  return findings.filter((f) => !(allowed.has(f.path) || (renames.has(f.path) && allowed.has(renames.get(f.path)))));
}

export function dirOf(path) {
  return dirname(path);
}

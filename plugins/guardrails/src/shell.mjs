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

export function parseShell(src) {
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
export function allCommands(src) {
  const parsed = parseShell(src);
  const out = [];
  let ok = parsed.ok;
  for (const c of parsed.commands) if (!unwrap(c, out, 0)) ok = false;
  return { ok, commands: out, top: parsed.commands };
}

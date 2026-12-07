// Small glob matcher with picomatch-like semantics (dot files on, repo-relative "/" paths).
// Supports *, **, ?, [a-z], [!a-z] and {a,b}. "dir/**" matches "dir" and everything under it.
const cache = new Map();

function escChar(c) {
  return c.replace(/[.+^${}()|[\]\\*?]/g, '\\$&');
}

export function globToRegExp(glob) {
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

export function matchGlob(path, glob) {
  return globToRegExp(glob).test(path);
}

export function matchAny(path, globs) {
  return globs.some((g) => matchGlob(path, g));
}

// Command patterns for the headless profile: "*" matches anything, including spaces and slashes.
export function commandPatternToRegExp(pattern) {
  const body = pattern
    .split('*')
    .map((part) => part.replace(/[.+^${}()|[\]\\?]/g, '\\$&'))
    .join('.*');
  return new RegExp('^' + body + '$');
}

export function matchCommandPattern(command, pattern) {
  return commandPatternToRegExp(pattern).test(command.trim().replace(/\s+/g, ' '));
}

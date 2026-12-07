import { execFileSync } from 'node:child_process';
import { env as envErr } from './errors.mjs';

// Real runners: no shell, utf8 output. Tests replace ctx.exec with a fake.
function run(cmd, args, { input, okCodes = [0], cwd } = {}) {
  try {
    return execFileSync(cmd, args, { encoding: 'utf8', input, cwd, stdio: ['pipe', 'pipe', 'pipe'], maxBuffer: 256 * 1024 * 1024 });
  } catch (e) {
    if (e.code === 'ENOENT') throw envErr(`${cmd} not found on PATH`);
    if (okCodes.includes(e.status)) return e.stdout || '';
    const err = envErr(`Command failed: ${cmd} ${args.join(' ')}${e.stderr ? `\n${String(e.stderr).trim()}` : ''}`);
    err.stderr = String(e.stderr || '');
    err.status = e.status;
    throw err;
  }
}

export const realExec = { gh: (args, o) => run('gh', args, o), git: (args, o) => run('git', args, o), node: (args, o) => run('node', args, o) };

export const gh = (ctx, args, opts) => ctx.exec.gh(args, opts);
export const git = (ctx, args, opts) => ctx.exec.git(args, opts);

export function ghJson(ctx, args, opts) {
  const out = gh(ctx, args, opts);
  try {
    return JSON.parse(out);
  } catch {
    throw envErr(`gh returned invalid JSON for: gh ${args.join(' ')}`);
  }
}

// REST list endpoint, paged until gh reports no more. Always returns one flat array.
export function ghPaged(ctx, endpoint) {
  const pages = ghJson(ctx, ['api', endpoint, '--paginate', '--slurp']);
  return Array.isArray(pages) ? pages.flat() : [pages];
}

// GraphQL query that uses $endCursor; returns the array of pages.
export function ghGraphqlPages(ctx, query, vars = {}) {
  const args = ['api', 'graphql', '--paginate', '--slurp', '-f', `query=${query}`];
  for (const [k, v] of Object.entries(vars)) args.push(typeof v === 'number' ? '-F' : '-f', `${k}=${v}`);
  const pages = ghJson(ctx, args);
  return Array.isArray(pages) ? pages : [pages];
}

export const login = (ctx) => gh(ctx, ['api', 'user', '--jq', '.login']).trim();

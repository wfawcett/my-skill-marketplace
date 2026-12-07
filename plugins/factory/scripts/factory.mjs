#!/usr/bin/env node
// factory.mjs <command> <key|n> [flags]. One entry, one library, the one exit-code table.
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { COMMANDS, parseArgs } from './lib/args.mjs';
import { loadConfig } from './lib/config.mjs';
import { realExec } from './lib/gh.mjs';
import { realSpawnClaude } from './lib/headless.mjs';
import { exitCodeOf, usage, env as envErr } from './lib/errors.mjs';

async function loadCommand(name) {
  return import(`./commands/${name}.mjs`);
}

export function makeContext({ exec = realExec, spawnClaude = realSpawnClaude, now = () => new Date(), env = process.env, cwd = process.cwd(), repoRoot } = {}) {
  const ctx = { exec, spawnClaude, now, env, cwd, cfg: null, repoRoot };
  if (!ctx.repoRoot) {
    try {
      ctx.repoRoot = exec.git(['rev-parse', '--show-toplevel'], { cwd }).trim();
    } catch {
      throw envErr('not inside a git repository');
    }
  }
  return ctx;
}

export async function main(argv, deps = {}) {
  const out = deps.stdout || ((s) => process.stdout.write(`${s}\n`));
  const err = deps.stderr || ((s) => process.stderr.write(`${s}\n`));
  try {
    const [name, ...rest] = argv;
    if (!name) throw usage(`missing command (${COMMANDS.join(', ')})`);
    if (!COMMANDS.includes(name)) throw usage(`unknown command ${name} (${COMMANDS.join(', ')})`);
    const cmd = await loadCommand(name);
    const args = parseArgs(rest, cmd.spec);
    const ctx = makeContext(deps);
    const needs = cmd.needsConfig ? cmd.needsConfig(args.flags) : true;
    if (needs) ctx.cfg = loadConfig({ flag: args.flags.config, env: ctx.env, repoRoot: ctx.repoRoot });
    const r = await cmd.run(ctx, args);
    if (r.out) out(r.out);
    if (r.err) err(`factory: ${r.err}`);
    return r.code ?? 0;
  } catch (e) {
    err(`factory: ${e.message}`);
    return exitCodeOf(e);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main(process.argv.slice(2)).then((c) => process.exit(c));
}

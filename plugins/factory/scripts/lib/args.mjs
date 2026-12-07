import { usage } from './errors.mjs';

export const COMMANDS = ['import', 'refine', 'approve', 'implement', 'review', 'merge', 'validate', 'audit', 'install'];

// spec: { positional: ['key|n'] | [], flags: { name: 'bool' | 'value' } }
// Positionals come first. Anything else is an error.
export function parseArgs(argv, spec) {
  const positional = [];
  const flags = {};
  const names = spec.positional || [];
  const defs = { config: 'value', ...(spec.flags || {}) };
  let i = 0;
  while (i < argv.length && !argv[i].startsWith('--')) {
    if (positional.length >= names.length) throw usage(`unknown argument ${argv[i]}`);
    positional.push(argv[i]);
    i++;
  }
  while (i < argv.length) {
    const a = argv[i];
    if (!a.startsWith('--') || a.includes('=') || !(a.slice(2) in defs)) throw usage(`unknown argument ${a}`);
    const name = a.slice(2);
    if (defs[name] === 'bool') {
      flags[name] = true;
      i++;
    } else {
      const v = argv[i + 1];
      if (v === undefined || v.startsWith('--')) throw usage(`${a} needs a value`);
      flags[name] = v;
      i += 2;
    }
  }
  if (positional.length < names.length) throw usage(`missing <${names[positional.length]}>`);
  return { positional, flags };
}

// A card is named by a Jira key or a GitHub issue number.
export function parseCardArg(arg) {
  if (/^[1-9][0-9]*$/.test(arg)) return { number: Number(arg) };
  if (/^[A-Z][A-Z0-9]+-[1-9][0-9]*$/.test(arg)) return { key: arg };
  throw usage('<key|n> must be a number or a Jira key');
}

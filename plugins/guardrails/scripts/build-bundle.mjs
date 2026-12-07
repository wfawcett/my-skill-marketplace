// Builds scripts/guardrails.mjs, the one bundled runner (zero dependencies), from src/*.mjs.
// Usage: node scripts/build-bundle.mjs [--check]
// Source rules: single-line imports, named imports from node: modules, "export function|const|class" only.
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const pluginRoot = resolve(here, '..');
const srcDir = resolve(pluginRoot, 'src');
const IMPORT_RE = /^import\s+\{([^}]*)\}\s+from\s+'([^']+)';\s*$/;

export function buildBundle() {
  const version = JSON.parse(readFileSync(resolve(pluginRoot, '.claude-plugin/plugin.json'), 'utf8')).version;
  const order = [];
  const seen = new Set();
  const visiting = new Set();
  const modules = new Map();

  function visit(name) {
    if (seen.has(name)) return;
    if (visiting.has(name)) throw new Error(`import cycle at ${name}`);
    visiting.add(name);
    const text = readFileSync(resolve(srcDir, name), 'utf8');
    const lines = text.split('\n');
    const body = [];
    const nodeImports = [];
    for (const line of lines) {
      if (line.startsWith('import ')) {
        const m = line.match(IMPORT_RE);
        if (!m) throw new Error(`${name}: unsupported import line: ${line}`);
        if (m[2].startsWith('./')) visit(m[2].slice(2));
        else nodeImports.push({ source: m[2], names: m[1].split(',').map((s) => s.trim()).filter(Boolean) });
        continue;
      }
      if (/^export\s*\{|^export default/.test(line)) throw new Error(`${name}: unsupported export line: ${line}`);
      body.push(line.replace(/^export (async function|function|const|let|class) /, '$1 ').replace('__GUARDRAILS_VERSION__', version));
    }
    modules.set(name, { body: body.join('\n').trim(), nodeImports });
    visiting.delete(name);
    seen.add(name);
    order.push(name);
  }
  visit('cli.mjs');

  const merged = new Map();
  const topNames = new Map();
  for (const name of order) {
    const mod = modules.get(name);
    for (const imp of mod.nodeImports) {
      if (!merged.has(imp.source)) merged.set(imp.source, new Set());
      for (const n of imp.names) merged.get(imp.source).add(n);
    }
    for (const m of mod.body.matchAll(/^(?:async )?(?:function|const|let|class) ([A-Za-z0-9_$]+)/gm)) {
      if (topNames.has(m[1])) throw new Error(`duplicate top-level name "${m[1]}" in ${name} and ${topNames.get(m[1])}`);
      topNames.set(m[1], name);
    }
  }
  const header = [
    '// guardrails:generated - built from plugins/guardrails/src by scripts/build-bundle.mjs. Do not edit.',
    `// guardrails runner ${version}. Zero dependencies. Needs node 20 or newer.`,
  ];
  const imports = [...merged.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([source, names]) => `import { ${[...names].sort().join(', ')} } from '${source}';`);
  const parts = order.map((name) => `// ---- src/${name} ----\n${modules.get(name).body}`);
  return `${header.join('\n')}\n${imports.join('\n')}\n\n${parts.join('\n\n')}\n`;
}

const isEntry = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isEntry) {
  const target = resolve(here, 'guardrails.mjs');
  const text = buildBundle();
  if (process.argv.includes('--check')) {
    let cur = '';
    try {
      cur = readFileSync(target, 'utf8');
    } catch {
      cur = '';
    }
    if (cur !== text) {
      process.stderr.write('scripts/guardrails.mjs is out of date; run: node plugins/guardrails/scripts/build-bundle.mjs\n');
      process.exitCode = 1;
    }
  } else writeFileSync(target, text);
}

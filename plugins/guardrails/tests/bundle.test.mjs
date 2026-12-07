import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { buildBundle } from '../scripts/build-bundle.mjs';
import { BUNDLE, PLUGIN, cli } from './helpers.mjs';

const read = (p) => readFileSync(join(PLUGIN, p), 'utf8');

test('the committed bundle is up to date with src/', () => {
  assert.equal(readFileSync(BUNDLE, 'utf8'), buildBundle());
});

test('the bundle has the generated header and no runtime dependency', () => {
  const text = readFileSync(BUNDLE, 'utf8');
  assert.ok(text.slice(0, 200).includes('guardrails:generated'));
  const sources = [...text.matchAll(/from '([^']+)'/g)].map((m) => m[1]);
  assert.ok(sources.length > 0);
  for (const s of sources) assert.match(s, /^node:/, s);
  assert.equal(text.includes('__GUARDRAILS_VERSION__'), false);
});

test('plugin.json: name, version 1.0.0, author', () => {
  const p = JSON.parse(read('.claude-plugin/plugin.json'));
  assert.equal(p.name, 'guardrails');
  assert.equal(p.version, '1.0.0');
  assert.equal(p.author.name, 'William Fawcett');
  assert.equal(cli(['--version']).stdout.trim(), p.version);
});

test('hooks.json registers the three hooks through the plugin root', () => {
  const h = JSON.parse(read('hooks/hooks.json')).hooks;
  assert.equal(h.PreToolUse[0].matcher, 'Edit|Write|MultiEdit|NotebookEdit|Bash');
  assert.equal(h.PostToolUse[0].matcher, 'Edit|Write|MultiEdit|NotebookEdit');
  assert.equal(h.SessionStart[0].matcher, 'startup|resume');
  const cmds = Object.values(h).flatMap((e) => e.flatMap((x) => x.hooks.map((y) => y.command)));
  assert.deepEqual(cmds.map((c) => c.split(' ').slice(-1)[0]).sort(), ['guard', 'post-edit', 'session-context']);
  for (const c of cmds) assert.match(c, /^node "\$\{CLAUDE_PLUGIN_ROOT\}\/scripts\/guardrails\.mjs" hook /);
});

test('the plugin ships one command, no skills and no agents', () => {
  assert.deepEqual(readdirSync(join(PLUGIN, 'commands')), ['install.md']);
  const fm = read('commands/install.md').split('---')[1];
  assert.match(fm, /disable-model-invocation: true/);
  assert.match(fm, /allowed-tools: Bash\(node \$\{CLAUDE_PLUGIN_ROOT\}\/scripts\/guardrails\.mjs:\*\)/);
  assert.match(fm, /argument-hint: "\[--cwd dir\]"/);
  const top = readdirSync(PLUGIN);
  assert.equal(top.includes('skills'), false);
  assert.equal(top.includes('agents'), false);
});

test('usage: no command and unknown command exit 2', () => {
  assert.equal(cli([]).status, 2);
  assert.equal(cli(['nope']).status, 2);
});

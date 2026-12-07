import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scanComments, scanSuppressions, applyRatchet, suppressionCounts, structureFindings, applyStructureBaseline } from '../src/checks.mjs';
import { DEFAULT_MARKERS, DEFAULT_EXTENSIONS } from '../src/config.mjs';
import { makeRepo } from './helpers.mjs';

const SUP = { markers: DEFAULT_MARKERS, extensions: DEFAULT_EXTENSIONS };

function scan(files) {
  const dir = makeRepo(files);
  return scanSuppressions(dir, Object.keys(files), SUP);
}

test('markers in comments are findings', () => {
  const cases = [
    ['// @ts-ignore', '@ts-ignore'],
    ['// @ts-expect-error', '@ts-expect-error'],
    ['/* eslint-disable */', 'eslint-disable'],
    ['// eslint-disable-next-line no-console', 'eslint-disable'],
    ['const a = <div>{/* biome-ignore lint: x */}</div>;', 'biome-ignore'],
    ['// oxlint-disable-next-line', 'oxlint-disable'],
    ['// ESLINT-DISABLE', 'eslint-disable'],
    ['/* v8 ignore next */', 'v8 ignore'],
  ];
  for (const [code, marker] of cases) {
    const { findings } = scan({ 'a.ts': `${code}\n` });
    assert.equal(findings.length, 1, code);
    assert.equal(findings[0].marker, marker);
    assert.equal(findings[0].line, 1);
    assert.equal(findings[0].message, `${marker} found`);
  }
});

test('text that is not a comment passes', () => {
  for (const code of ['const u = "https://x.com/eslint-disable";', 'const s = "// @ts-ignore";', 'const t = `/* biome-ignore */`;', 'const r = /\\/\\/ @ts-ignore/;', 'const t = `${a} // @ts-ignore ${b}`;']) {
    assert.equal(scan({ 'a.ts': `${code}\n` }).findings.length, 0, code);
  }
});

test('comments inside a template expression are found', () => {
  assert.equal(scan({ 'a.ts': 'const t = `x ${a /* @ts-ignore */} y`;\n' }).findings.length, 1);
});

test('a marker is counted once per comment, on its own line', () => {
  assert.equal(scan({ 'a.ts': '// @ts-ignore @ts-ignore\n' }).findings.length, 1);
  assert.equal(scan({ 'a.ts': '// @ts-ignore eslint-disable\n' }).findings.length, 2);
  const { findings } = scan({ 'a.ts': 'const a = 1;\n/*\n a\n eslint-disable\n*/\n' });
  assert.equal(findings.length, 1);
  assert.equal(findings[0].line, 4);
});

test('files scanned: extensions are case-insensitive, vue is included, others are not', () => {
  const { findings } = scan({ 'a.TS': '// @ts-ignore\n', 'b.vue': '<script>\n// @ts-ignore\n</script>\n', 'c.md': '// @ts-ignore\n' });
  assert.deepEqual(findings.map((f) => f.path).sort(), ['a.TS', 'b.vue']);
  assert.match(findings.find((f) => f.path === 'b.vue').message, /\(unparsed file\)/);
});

test('an unterminated block comment falls back to the loose scan', () => {
  const { findings } = scan({ 'a.ts': '/* eslint-disable\nfoo\n' });
  assert.equal(findings.length, 1);
  assert.match(findings[0].message, /unparsed file/);
});

test('generated header skips the file, not the path', () => {
  const { findings } = scan({ 'scripts/guardrails/guardrails.mjs': '// guardrails:generated\n// @ts-ignore\n', 'scripts/guardrails/other.ts': '// @ts-ignore\n' });
  assert.deepEqual(findings.map((f) => f.path), ['scripts/guardrails/other.ts']);
});

test('an unreadable file is not-ready', () => {
  const dir = makeRepo({});
  const r = scanSuppressions(dir, ['gone.ts'], SUP);
  assert.deepEqual(r.notReady, ['gone.ts cannot be read']);
});

test('ratchet reports only the extra occurrences and follows renames', () => {
  const mk = (path, line) => ({ path, line, rule: 'no-suppressions', marker: '@ts-ignore', message: '' });
  const allow = { 'src/a.ts|@ts-ignore': 1 };
  assert.deepEqual(applyRatchet([mk('src/a.ts', 1), mk('src/b.ts', 1)], allow).map((f) => f.path), ['src/b.ts']);
  const two = applyRatchet([mk('src/a.ts', 1), mk('src/a.ts', 5)], allow);
  assert.equal(two.length, 1);
  assert.equal(two[0].line, 5);
  assert.equal(applyRatchet([mk('new.ts', 1)], { 'old.ts|@ts-ignore': 1 }, new Map([['new.ts', 'old.ts']])).length, 0);
  assert.deepEqual(suppressionCounts([mk('a', 1), mk('a', 2)]), { 'a|@ts-ignore': 2 });
});

test('scanComments handles regex versus division', () => {
  const r = scanComments('const a = b / c; // real\nconst re = /x\\/y/g; // also real\n');
  assert.equal(r.comments.length, 2);
});

const RULES = {
  allowedTopLevel: ['src', 'tests'],
  placement: [{ id: 'controllers', files: '*.controller.ts', allowedIn: ['src/*/interface'] }, { id: 'unit-tests', files: '*.test.ts', allowedIn: ['tests/**', 'src/**/__tests__'], message: 'Move it.' }],
};

test('structure: top-level folders', () => {
  const f = structureFindings(['src/a.ts', 'extra/z.ts', 'README.md', '../x.ts'], { allowedTopLevel: ['src'] });
  assert.equal(f.length, 1);
  assert.equal(f[0].path, 'extra/z.ts');
  assert.equal(f[0].rule, 'top-level-folder');
  assert.equal(f[0].message, '"extra" is not in structure.allowedTopLevel');
  assert.equal(structureFindings(['a/x.ts'], { allowedTopLevel: [] }).length, 1);
  assert.equal(structureFindings(['a/x.ts'], { placement: [] }).length, 0);
  assert.equal(structureFindings(['extra/a.ts', 'extra/b.ts'], { allowedTopLevel: ['src'] }).length, 2);
  assert.equal(structureFindings(['src\\a.ts', 'ex\\b.ts'], { allowedTopLevel: ['src'] }).length, 1);
});

test('structure: placement is exact, by base name', () => {
  const t = (file) => structureFindings([file], RULES);
  assert.equal(t('src/a/interface/x.controller.ts').length, 0);
  assert.equal(t('src/a/domain/y.controller.ts').length, 1);
  assert.equal(t('src/a/b/interface/z.controller.ts').length, 1);
  assert.equal(t('src/a/domain/y.service.ts').length, 0);
  const root = structureFindings(['x.controller.ts'], { placement: RULES.placement });
  assert.equal(root.length, 1);
  assert.equal(root[0].message, 'rule "controllers": files "*.controller.ts" belong in src/*/interface');
  assert.equal(t('tests/deep/a.test.ts').length, 0);
  assert.match(t('src/a.test.ts')[0].message, /Move it\.$/);
});

test('structure: several rules give several findings; baseline hides by path and rename', () => {
  const rules = { placement: [{ id: 'a', files: '*.x.ts', allowedIn: ['one'] }, { id: 'b', files: 'f.*', allowedIn: ['two'] }] };
  assert.equal(structureFindings(['elsewhere/f.x.ts'], rules).length, 2);
  const found = structureFindings(['extra/z.ts', 'other/y.ts', 'extra/z2.ts'], { allowedTopLevel: ['src'] });
  assert.deepEqual(applyStructureBaseline(found, ['extra/z.ts']).map((f) => f.path), ['other/y.ts', 'extra/z2.ts']);
  assert.deepEqual(applyStructureBaseline(found, ['extra/z.ts'], new Map([['extra/z2.ts', 'extra/z.ts']])).map((f) => f.path), ['other/y.ts']);
});

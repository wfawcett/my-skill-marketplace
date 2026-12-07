#!/usr/bin/env node
// Decision log protocol (behavior/build/feature_decision_log.md).
// Append only. No edit and no delete command exists.
//   decision-log.mjs add --log <file>|--run-dir <dir> --step <s> --source <spec|engineer|inferred-from-code>
//        --title <t> --ruling <r> --why <w> --cost-if-wrong <c>
//        [--ticket-delta <t>] [--out-of-repo <t>] [--supersedes D-nnn]
//   decision-log.mjs check --log <file> [--record]
//   decision-log.mjs list --log <file> --json
// Exit: 0 ok, 1 an earlier entry changed or ids have gaps, 2 bad arguments.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { EXIT, Fail, nowIso, parseArgs, sha256, usage, writeJson } from './lib/common.mjs';

export const SOURCES = ['spec', 'engineer', 'inferred-from-code'];

/** The one mapping table from design contract source values to log values. */
export const DESIGN_SOURCE_MAP = {
  spec: 'spec',
  engineer: 'engineer',
  user: 'engineer', // unverified, confirm with design
  inferred: 'inferred-from-code',
  'ai-inferred': 'inferred-from-code',
  code: 'inferred-from-code', // unverified, confirm with design
  unknown: null, // stops "build.mjs init" with exit 3
};

/** Returns a log source, null for "unknown", or undefined for a value not in the table. */
export function mapDesignSource(v) {
  const k = String(v || '').trim().toLowerCase();
  return k in DESIGN_SOURCE_MAP ? DESIGN_SOURCE_MAP[k] : undefined;
}

const HEAD = /^## (D-\d{3,}) (\S+) (\S+) (.*)$/;

export function parseLog(text) {
  const entries = [];
  let cur = null;
  for (const line of text.split('\n')) {
    const m = HEAD.exec(line);
    if (m) {
      cur = { id: m[1], time: m[2], step: m[3], title: m[4], fields: {}, lines: [line] };
      entries.push(cur);
      continue;
    }
    if (!cur) continue;
    cur.lines.push(line);
    const b = /^- ([A-Za-z ]+): (.*)$/.exec(line);
    if (b) cur.fields[b[1].trim().toLowerCase()] = b[2];
  }
  return entries.map((e) => {
    const body = e.lines.join('\n').replace(/\n+$/, '');
    return {
      id: e.id,
      time: e.time,
      step: e.step,
      title: e.title,
      source: e.fields.source,
      ruling: e.fields.ruling,
      why: e.fields.why,
      costIfWrong: e.fields['cost if wrong'],
      ticketDelta: e.fields['ticket delta'],
      outOfRepo: e.fields['out of repo'],
      supersedes: e.fields.supersedes,
      hash: sha256(body),
    };
  });
}

const one = (s) => String(s).replace(/\s*\n\s*/g, ' ').trim();
const hashesPath = (log) => `${log}.hashes.json`;

export function readLog(log) {
  return fs.existsSync(log) ? parseLog(fs.readFileSync(log, 'utf8')) : [];
}

/** Append one entry and return its id. Throws Fail(2) for bad input. */
export function addEntry(log, e) {
  if (!SOURCES.includes(e.source)) throw usage(`source must be one of ${SOURCES.join(', ')} (got "${e.source}")`);
  for (const k of ['step', 'title', 'ruling', 'why', 'costIfWrong']) {
    if (!e[k] || !String(e[k]).trim()) throw usage(`missing ${k}`);
  }
  if (/\s/.test(e.step)) throw usage('step must be one word');
  const entries = readLog(log);
  const n = entries.reduce((m, x) => Math.max(m, parseInt(x.id.slice(2), 10)), 0) + 1;
  const id = `D-${String(n).padStart(3, '0')}`;
  const lines = [
    `## ${id} ${nowIso()} ${e.step} ${one(e.title)}`,
    `- Source: ${e.source}`,
    `- Ruling: ${one(e.ruling)}`,
    `- Why: ${one(e.why)}`,
    `- Cost if wrong: ${one(e.costIfWrong)}`,
  ];
  if (e.ticketDelta) lines.push(`- Ticket delta: ${one(e.ticketDelta)}`);
  if (e.outOfRepo) lines.push(`- Out of repo: ${one(e.outOfRepo)}`);
  if (e.supersedes) lines.push(`- Supersedes: ${one(e.supersedes)}`);
  fs.mkdirSync(path.dirname(log), { recursive: true });
  let prefix = '';
  if (fs.existsSync(log)) {
    const t = fs.readFileSync(log, 'utf8');
    prefix = t.length && !t.endsWith('\n\n') ? (t.endsWith('\n') ? '\n' : '\n\n') : '';
  } else prefix = '# Decision log\n\n';
  fs.appendFileSync(log, prefix + lines.join('\n') + '\n');
  recordHashes(log);
  return id;
}

function recordHashes(log) {
  const hp = hashesPath(log);
  const known = fs.existsSync(hp) ? JSON.parse(fs.readFileSync(hp, 'utf8')) : {};
  for (const e of readLog(log)) if (!(e.id in known)) known[e.id] = e.hash;
  writeJson(hp, known);
}

/** Exit 1 data: entries changed since recorded, and id gaps. */
export function checkLog(log, { record = true } = {}) {
  const entries = readLog(log);
  const hp = hashesPath(log);
  const known = fs.existsSync(hp) ? JSON.parse(fs.readFileSync(hp, 'utf8')) : {};
  const changed = entries.filter((e) => e.id in known && known[e.id] !== e.hash).map((e) => e.id);
  const missing = Object.keys(known).filter((id) => !entries.some((e) => e.id === id));
  const gaps = [];
  entries.forEach((e, i) => {
    if (e.id !== `D-${String(i + 1).padStart(3, '0')}`) gaps.push(e.id);
  });
  if (record && !changed.length && !missing.length) recordHashes(log);
  return { changed, missing, gaps, ok: !changed.length && !missing.length && !gaps.length };
}

function main(argv) {
  const { _, flags } = parseArgs(argv);
  const cmd = _[0];
  const log = flags.log || (flags['run-dir'] ? path.join(flags['run-dir'], 'decision-log.md') : null);
  if (!log) throw usage('--log or --run-dir is required');
  if (cmd === 'add') {
    const id = addEntry(log, {
      step: flags.step,
      source: flags.source,
      title: flags.title,
      ruling: flags.ruling,
      why: flags.why,
      costIfWrong: flags['cost-if-wrong'],
      ticketDelta: flags['ticket-delta'],
      outOfRepo: flags['out-of-repo'],
      supersedes: flags.supersedes,
    });
    process.stdout.write(id + '\n');
    return;
  }
  if (cmd === 'check') {
    const r = checkLog(log, { record: true });
    process.stdout.write(JSON.stringify(r) + '\n');
    if (!r.ok) throw new Fail(EXIT.FAILED, `decision log changed or has gaps: ${JSON.stringify(r)}`);
    return;
  }
  if (cmd === 'list') {
    process.stdout.write(JSON.stringify(readLog(log).map(({ hash, ...e }) => e)) + '\n');
    return;
  }
  throw usage('usage: decision-log.mjs add|check|list (there is no edit or delete command)');
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main(process.argv.slice(2));
  } catch (e) {
    process.stderr.write(`${e.message}\n`);
    process.exit(e instanceof Fail ? e.code : EXIT.USAGE);
  }
}

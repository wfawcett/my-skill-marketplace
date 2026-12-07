// Parser and contract check for engineering-design.md
// (behavior/build/feature_engineering_design_input_contract.md).
import { mapDesignSource } from '../decision-log.mjs';

export const SECTIONS = {
  changes: "### This repo's changes",
  decisions: '### Important decisions relevant to this repo',
  acs: '### Acceptance criteria this repo must satisfy',
  followups: '### Open Non-blocker follow-ups',
};

/** Text of a section: from its heading to the next heading of level 1 to 3. */
export function sectionText(md, heading) {
  const lines = md.split('\n');
  const i = lines.findIndex((l) => l.trim().toLowerCase().startsWith(heading.toLowerCase()));
  if (i < 0) return null;
  const out = [];
  for (let j = i + 1; j < lines.length; j++) {
    if (/^#{1,3} /.test(lines[j])) break;
    out.push(lines[j]);
  }
  return out.join('\n');
}

/** Markdown table rows as arrays of cells. Header and separator are dropped. */
export function tableRows(text) {
  const rows = text
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.startsWith('|'))
    .map((l) => l.replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim()));
  if (rows.length < 2) return { header: rows[0] || [], rows: [] };
  const [header, ...rest] = rows;
  return { header, rows: rest.filter((r) => !r.every((c) => /^:?-{2,}:?$/.test(c))) };
}

const col = (header, name, fallback) => {
  const i = header.findIndex((h) => h.toLowerCase().startsWith(name));
  return i >= 0 ? i : fallback;
};

/**
 * Parse the contract. Returns { missing, acs, decisions, followups, unknownRows, emptyTestNames }.
 * Nothing here throws: init turns the lists into exit 3 questions.
 */
export function parseSpec(md) {
  const missing = [];
  const raw = {};
  for (const [k, h] of Object.entries(SECTIONS)) {
    const t = sectionText(md, h);
    if (t === null) missing.push(h);
    raw[k] = t || '';
  }
  const d = tableRows(raw.decisions);
  const di = { d: col(d.header, 'decision', 0), s: col(d.header, 'source', 1), e: col(d.header, 'evidence', 2) };
  const decisions = d.rows.map((r) => ({
    decision: r[di.d] || '',
    designSource: r[di.s] || '',
    logSource: mapDesignSource(r[di.s]),
    evidence: r[di.e] || '',
  }));
  const a = tableRows(raw.acs);
  const ai = { c: col(a.header, 'criteria', 0), t: col(a.header, 'test name', 1), o: col(a.header, 'test outcome', 2) };
  const acs = a.rows.map((r, i) => ({
    id: `AC-${i + 1}`,
    text: r[ai.c] || '',
    test_name: (r[ai.t] || '').replace(/^`|`$/g, '').trim(),
    outcome: r[ai.o] || '',
  }));
  const followups = [];
  for (const line of raw.followups.split('\n')) {
    if (!/non-?blocker/i.test(line)) continue;
    const m = /default(?: assumption)?\s*[:=-]\s*(.+)$/i.exec(line);
    const text = line.replace(/^\s*[-*|]\s*/, '').replace(/\|\s*$/, '').trim();
    if (m) followups.push({ text, assumption: m[1].replace(/\|\s*$/, '').trim() });
    else followups.push({ text, assumption: null });
  }
  return {
    missing,
    acs,
    decisions,
    followups,
    unknownRows: decisions.filter((x) => x.logSource === null),
    badSourceRows: decisions.filter((x) => x.logSource === undefined),
    emptyTestNames: acs.filter((x) => !x.test_name),
    changesText: raw.changes,
  };
}

/** Path-like backtick tokens named in "This repo's changes". */
export function namedFiles(changesText) {
  const out = new Set();
  for (const m of changesText.matchAll(/`([^`\s]+)`/g)) {
    const t = m[1];
    if (t.includes('/') && /\.[A-Za-z0-9]+$/.test(t) && !t.startsWith('http')) out.add(t.replace(/^\.\//, ''));
  }
  return [...out];
}

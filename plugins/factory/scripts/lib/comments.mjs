// Comment markers: first line "factory: <event>", then "key: value" lines, time always present.
export const EVENTS = ['moved', 'needs-input', 'needs-approval', 'approved', 'driver-review', 'peer-review', 'merged', 'validated', 'bug-filed', 'branch', 'engineering-design', 'decision-log'];
export const MAX_COMMENT = 60000;

export const oneLine = (v) => String(v).replace(/\s+/g, ' ').trim().slice(0, 500);

export function formatComment(event, fields = {}, block = null, { now = new Date(), part = null } = {}) {
  if (!EVENTS.includes(event)) throw new Error(`unknown comment event ${event}`);
  const lines = [`factory: ${event}`];
  if (part) lines.push(`part: ${part.i}/${part.n}`);
  for (const [k, v] of Object.entries(fields)) {
    if (v === undefined || v === null || k === 'time') continue;
    lines.push(`${k}: ${oneLine(v)}`);
  }
  lines.push(`time: ${now.toISOString()}`);
  let body = lines.join('\n');
  if (block !== null && block !== undefined && block !== '') body += `\n\n${block}`;
  return body;
}

// Split a long text into numbered comments, each at most MAX_COMMENT characters.
export function splitComments(event, text, fields = {}, { now = new Date(), max = MAX_COMMENT } = {}) {
  const head = (i, n) => formatComment(event, fields, '', { now, part: { i, n } }) + '\n\n';
  const room = max - head(999, 999).length;
  const n = Math.max(1, Math.ceil(text.length / room));
  const out = [];
  for (let i = 0; i < n; i++) out.push(head(i + 1, n) + text.slice(i * room, (i + 1) * room));
  return out;
}

export function parseComment(body) {
  const lines = String(body).split('\n');
  const m = /^factory: ([a-z-]+)\s*$/.exec(lines[0] || '');
  if (!m) return null;
  const fields = {};
  let part = null;
  let idx = 1;
  for (; idx < lines.length; idx++) {
    if (lines[idx] === '') break;
    const kv = /^([a-z_]+): (.*)$/.exec(lines[idx]);
    if (!kv) break;
    if (kv[1] === 'part') {
      const p = /^(\d+)\/(\d+)$/.exec(kv[2]);
      if (p) part = { i: Number(p[1]), n: Number(p[2]) };
    } else fields[kv[1]] = kv[2];
  }
  const block = idx < lines.length ? lines.slice(idx + 1).join('\n') : '';
  return { event: m[1], part, fields, block };
}

// comments: [{body, createdAt, author}] oldest first. Returns [{...comment, parsed}] for one event.
export const byEvent = (comments, event) =>
  comments.map((c) => ({ ...c, parsed: parseComment(c.body) })).filter((c) => c.parsed && c.parsed.event === event);

// Newest complete set of numbered parts of one event, joined. Returns null when none exist.
export function joinParts(comments, event) {
  const list = byEvent(comments, event);
  if (!list.length) return null;
  let start = -1;
  for (let i = list.length - 1; i >= 0; i--) {
    if (!list[i].parsed.part || list[i].parsed.part.i === 1) { start = i; break; }
  }
  if (start < 0) throw new Error(`${event} part 1/? is missing`);
  const first = list[start].parsed.part || { i: 1, n: 1 };
  const parts = [list[start].parsed.block];
  for (let p = 2; p <= first.n; p++) {
    const c = list.slice(start + 1).find((x) => x.parsed.part && x.parsed.part.i === p && x.parsed.part.n === first.n);
    if (!c) throw new Error(`${event} part ${p}/${first.n} is missing`);
    parts.push(c.parsed.block);
  }
  return parts.join('');
}

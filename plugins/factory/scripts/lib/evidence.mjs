// The PR body carries one block: <!-- factory:build-evidence {json} -->
const RE = /<!--\s*factory:build-evidence\s*([\s\S]*?)-->/;

// Returns { found, valid, data, text }.
export function parseEvidence(body) {
  const m = RE.exec(String(body || ''));
  if (!m) return { found: false, valid: false, data: null, text: null };
  const text = m[1].trim();
  try {
    const data = JSON.parse(text);
    if (!data || typeof data !== 'object' || Array.isArray(data)) return { found: true, valid: false, data: null, text };
    return { found: true, valid: true, data, text };
  } catch {
    return { found: true, valid: false, data: null, text };
  }
}

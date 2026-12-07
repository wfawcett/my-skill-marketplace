import fs from 'node:fs';
import path from 'node:path';
import { usage } from './errors.mjs';

export const STAGES = Object.freeze(['Backlog', 'Ready', 'Implement', 'Review', 'Validate', 'Done']);

const DEFAULTS = {
  headless: {
    model: 'sonnet',
    implement_timeout_minutes: 150,
    refine_timeout_minutes: 60,
    validate_timeout_minutes: 60,
    refine_max_turns: 60,
    implement_max_turns: 150,
    validate_max_turns: 60,
  },
  audit: { rate_limit_percent: 10, needs_days: 3, implement_idle_hours: 2, validate_days: 3, backlog_days: 7, ready_days: 7 },
};

const TOP_KEYS = ['board', 'jira', 'headless', 'audit'];
const BOARD_KEYS = ['repo', 'owner', 'project_number', 'project_id', 'field_id', 'field_name', 'options'];

export function resolveConfigPath({ flag, env = process.env, repoRoot }) {
  const p = flag || env.FACTORY_CONFIG || path.join(repoRoot, 'factory.json');
  return path.resolve(p);
}

const nonEmpty = (v) => typeof v === 'string' && v.trim() !== '';
const posInt = (v) => Number.isInteger(v) && v > 0;

// Pure validation. Returns { errors, config }.
export function validateConfig(raw) {
  const errors = [];
  const cfg = { board: {}, jira: {}, headless: { ...DEFAULTS.headless }, audit: { ...DEFAULTS.audit } };
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { errors: ['factory.json must be a JSON object'], config: cfg };
  for (const k of Object.keys(raw)) if (!TOP_KEYS.includes(k)) errors.push(`unknown key ${k}`);

  const b = raw.board && typeof raw.board === 'object' ? raw.board : {};
  if (!raw.board) errors.push('board is required');
  for (const k of Object.keys(b)) if (!BOARD_KEYS.includes(k)) errors.push(`unknown key board.${k}`);
  if (!(typeof b.repo === 'string' && /^[^/\s]+\/[^/\s]+$/.test(b.repo) && b.repo !== 'OWNER/REPO')) errors.push('board.repo must be OWNER/REPO (not the placeholder)');
  if (!nonEmpty(b.owner)) errors.push('board.owner is required');
  if (!posInt(b.project_number)) errors.push('board.project_number must be a whole number greater than 0');
  if (!nonEmpty(b.project_id) || b.project_id === 'PROJECT_ID') errors.push('board.project_id is not set');
  if (!nonEmpty(b.field_id)) errors.push('board.field_id is required');
  if (!nonEmpty(b.field_name)) errors.push('board.field_name is required');
  const opts = b.options && typeof b.options === 'object' ? b.options : null;
  if (!opts) errors.push('board.options is required');
  else {
    for (const k of Object.keys(opts)) if (!STAGES.includes(k)) errors.push(`unknown key board.options.${k}`);
    for (const s of STAGES) if (!nonEmpty(opts[s]) || opts[s] === 'OPTION_ID') errors.push(`board.options.${s} is not set`);
  }
  Object.assign(cfg.board, b);

  const j = raw.jira && typeof raw.jira === 'object' ? raw.jira : {};
  for (const k of Object.keys(j)) if (k !== 'base_url') errors.push(`unknown key jira.${k}`);
  if (!(typeof j.base_url === 'string' && /^https:\/\/\S+$/.test(j.base_url))) errors.push('jira.base_url must be an https URL');
  cfg.jira = { ...j };

  for (const section of ['headless', 'audit']) {
    const given = raw[section];
    if (given === undefined) continue;
    if (!given || typeof given !== 'object' || Array.isArray(given)) { errors.push(`${section} must be an object`); continue; }
    for (const [k, v] of Object.entries(given)) {
      if (!(k in DEFAULTS[section])) { errors.push(`unknown key ${section}.${k}`); continue; }
      if (k === 'model') {
        if (!nonEmpty(v)) errors.push('headless.model must be non-empty text');
        else cfg.headless.model = v;
      } else if (!posInt(v)) errors.push(`${section}.${k} must be a positive whole number`);
      else cfg[section][k] = v;
    }
  }
  return { errors, config: cfg };
}

// Loads and validates on every command. Nothing is cached.
export function loadConfig({ flag, env = process.env, repoRoot, readFile = (p) => fs.readFileSync(p, 'utf8'), exists = fs.existsSync }) {
  const p = resolveConfigPath({ flag, env, repoRoot });
  if (!exists(p)) throw usage(`no factory.json at ${p} (set FACTORY_CONFIG or run factory:install)`);
  let raw;
  try {
    raw = JSON.parse(readFile(p));
  } catch (e) {
    throw usage(`factory.json is not valid JSON: ${e.message}`);
  }
  const { errors, config } = validateConfig(raw);
  if (errors.length) throw usage(errors.join('\n'));
  config.path = p;
  return config;
}

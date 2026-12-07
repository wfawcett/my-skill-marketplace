// Test helpers: a fake GitHub (gh), a fake git and a fake claude. No real network, no real git.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { validateConfig, STAGES } from '../scripts/lib/config.mjs';
import { FactoryError } from '../scripts/lib/errors.mjs';

export const NOW = new Date('2026-12-06T10:00:00Z');

export const rawConfig = () => ({
  board: {
    repo: 'o/r', owner: 'o', project_number: 1, project_id: 'PVT_1', field_id: 'FIELD_1', field_name: 'Status',
    options: Object.fromEntries(STAGES.map((s) => [s, `opt-${s}`])),
  },
  jira: { base_url: 'https://x.atlassian.net' },
});

export const goodConfig = () => validateConfig(rawConfig()).config;

export function tmpRepo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'factory-test-'));
  return dir;
}

const ghErr = (msg, stderr = '') => {
  const e = new FactoryError(`Command failed: ${msg}`, 4);
  e.stderr = stderr;
  return e;
};

export class World {
  constructor() {
    this.repo = 'o/r';
    this.login = 'ana';
    this.issues = new Map();
    this.comments = new Map();
    this.board = new Map();
    this.prs = new Map();
    this.checks = new Map();
    this.events = new Map();
    this.commits = new Map();
    this.labels = new Set(['needs-input', 'needs-approval', 'needs-driver-review', 'needs-peer-review', 'bug', 'baseline-approved']);
    this.rate = { limit: 5000, remaining: 4000, reset: 1796551200 };
    this.next = 100;
    this.calls = [];
    this.fail = []; // [{re, error}] one-shot or sticky failures
    this.gitCalls = [];
    this.worktreeSettings = { enabledPlugins: { 'engineering-design@m': true, 'engineering-build@m': true, 'guardrails@m': true } };
    this.t = 0;
  }

  addIssue({ number, title = 'Add export', body = 'Jira: AIP-68\n\nspec text', labels = [], assignees = ['ana'], stage = 'Backlog', state = 'OPEN', createdAt = '2026-12-05T10:00:00Z' }) {
    this.issues.set(number, { number, title, body, labels: new Set(labels), assignees, state, createdAt });
    this.comments.set(number, []);
    this.board.set(number, { itemId: `item-${number}`, stage });
    return number;
  }

  addComment(number, body, user = 'ana', createdAt) {
    this.t += 1;
    this.comments.get(number).push({ body, created_at: createdAt || new Date(NOW.getTime() - 3600000 + this.t * 1000).toISOString(), user: { login: user } });
  }

  addPr(number, pr = {}) {
    this.prs.set(number, {
      number, url: `https://github.com/o/r/pull/${number}`, state: 'OPEN', isDraft: true, headRefOid: 'abc123', reviewDecision: '', mergeable: 'MERGEABLE',
      mergeStateStatus: 'CLEAN', mergeCommit: null, mergedBy: null, body: '', files: [], headRefName: 'feature/AIP-68-add-export', ...pr,
    });
    if (!this.checks.has(number)) this.checks.set(number, [{ name: 'lint', bucket: 'pass', link: 'https://github.com/o/r/actions/runs/77', state: 'SUCCESS' }]);
  }

  stage(n) { return this.board.get(n).stage; }
  labelsOf(n) { return [...this.issues.get(n).labels].sort(); }
  commentsOf(n) { return this.comments.get(n).map((c) => c.body); }
  ghCalls(prefix) { return this.calls.filter((c) => c.startsWith(prefix)); }

  failOn(re, error, { once = false } = {}) { this.fail.push({ re, error: error || ghErr('injected'), once }); }

  // The fake gh. Returns a string, throws on failure.
  gh(args, opts = {}) {
    const key = args.join(' ');
    this.calls.push(key);
    for (let i = 0; i < this.fail.length; i++) {
      const f = this.fail[i];
      if (f.re.test(key)) {
        if (f.once) this.fail.splice(i, 1);
        throw f.error;
      }
    }
    const J = (v) => JSON.stringify(v);
    const flag = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
    let m;
    if (key === 'api user --jq .login') return `${this.login}\n`;
    if (key === 'auth status') return 'Logged in';
    if (key.startsWith('api user --include')) return 'HTTP/2 200\nX-Oauth-Scopes: repo, project\n\n{}';
    if (key.startsWith('api rate_limit')) return J({ resources: { core: this.rate } });
    if (args[0] === 'api' && args[1] === 'graphql' && args.some((a) => a.startsWith('query=query'))) {
      const nodes = [...this.board.entries()].map(([n, b]) => ({
        id: b.itemId, content: { __typename: 'Issue', number: n, state: this.issues.get(n).state, createdAt: this.issues.get(n).createdAt }, fieldValueByName: b.stage ? { name: b.stage } : null,
      }));
      nodes.push({ id: 'item-pr', content: { __typename: 'PullRequest' }, fieldValueByName: { name: 'Backlog' } });
      return J([{ data: { node: { items: { nodes, pageInfo: { hasNextPage: false } } } } }]);
    }
    if (args[0] === 'api' && args[1] === 'graphql' && opts.input) return J({ data: {} });
    if ((m = /^api repos\/o\/r\/issues\/(\d+)\/comments/.exec(key))) return J([this.comments.get(Number(m[1]))]);
    if ((m = /^api repos\/o\/r\/issues\/(\d+)\/events/.exec(key))) return J([this.events.get(Number(m[1])) || []]);
    if (/^api repos\/o\/r\/issues\?/.test(key)) return J([[...this.issues.values()].map((i) => ({ number: i.number, title: i.title, body: i.body, state: i.state.toLowerCase() }))]);
    if (/^api repos\/o\/r\/labels/.test(key)) return J([[...this.labels].map((name) => ({ name }))]);
    if ((m = /^api repos\/o\/r\/commits\?sha=([^&]+)/.exec(key))) { const c = this.commits.get(decodeURIComponent(m[1])); return J([c ? [{ commit: { committer: { date: c } } }] : []]); }
    if (/^api repos\/o\/r\/pulls\?/.test(key)) {
      const head = decodeURIComponent(/head=([^&]+)/.exec(key)[1]).split(':')[1];
      return J([[...this.prs.values()].filter((p) => p.headRefName === head).map((p) => ({ number: p.number, state: p.state === 'OPEN' ? 'open' : 'closed' }))]);
    }
    if ((m = /^issue view (\d+)/.exec(key))) {
      const i = this.issues.get(Number(m[1]));
      return J({ number: i.number, title: i.title, body: i.body, labels: [...i.labels].map((name) => ({ name })), assignees: i.assignees.map((login) => ({ login })), state: i.state, createdAt: i.createdAt, url: `https://github.com/o/r/issues/${i.number}` });
    }
    if ((m = /^issue comment (\d+) /.exec(key))) { this.addComment(Number(m[1]), opts.input, this.login); return ''; }
    if ((m = /^issue edit (\d+)/.exec(key))) {
      const i = this.issues.get(Number(m[1]));
      const add = flag('--add-label');
      if (add && !this.labels.has(add)) throw ghErr(key, `'${add}' not found`);
      if (flag('--remove-label')) flag('--remove-label').split(',').forEach((l) => i.labels.delete(l));
      if (add) i.labels.add(add);
      if (args.includes('--body-file')) i.body = opts.input;
      return '';
    }
    if ((m = /^issue close (\d+)/.exec(key))) { this.issues.get(Number(m[1])).state = 'CLOSED'; return ''; }
    if (args[0] === 'issue' && args[1] === 'create') {
      const n = this.next++;
      const body = flag('--body-file') && fs.existsSync(flag('--body-file')) ? fs.readFileSync(flag('--body-file'), 'utf8') : flag('--body') || '';
      this.addIssue({ number: n, title: flag('--title'), body, labels: flag('--label') ? [flag('--label')] : [], assignees: args.includes('--assignee') ? [this.login] : [], stage: null });
      this.board.delete(n);
      return `https://github.com/o/r/issues/${n}\n`;
    }
    if (args[0] === 'project' && args[1] === 'item-add') {
      const n = Number(/issues\/(\d+)$/.exec(flag('--url'))[1]);
      const itemId = `item-${n}`;
      if (!this.board.has(n)) this.board.set(n, { itemId, stage: null });
      return J({ id: itemId });
    }
    if (args[0] === 'project' && args[1] === 'item-edit') {
      const entry = [...this.board.entries()].find(([, b]) => b.itemId === flag('--id'));
      const stage = STAGES.find((s) => `opt-${s}` === flag('--single-select-option-id'));
      entry[1].stage = stage;
      return '';
    }
    if (args[0] === 'pr' && args[1] === 'view') {
      const ref = args[2];
      const pr = /^\d+$/.test(ref) ? this.prs.get(Number(ref)) : [...this.prs.values()].find((p) => p.url === ref);
      if (!pr) throw ghErr(key, 'Could not resolve to a PullRequest');
      return J(pr);
    }
    if ((m = /^pr checks (\d+)/.exec(key))) return J(this.checks.get(Number(m[1])) || []);
    if ((m = /^pr ready (\d+)/.exec(key))) { this.prs.get(Number(m[1])).isDraft = false; return ''; }
    if ((m = /^pr review (\d+) .*--approve/.exec(key))) { this.prs.get(Number(m[1])).reviewDecision = 'APPROVED'; return ''; }
    if ((m = /^pr review (\d+) .*--request-changes/.exec(key))) { this.prs.get(Number(m[1])).reviewDecision = 'CHANGES_REQUESTED'; return ''; }
    if ((m = /^pr merge (\d+)/.exec(key))) {
      Object.assign(this.prs.get(Number(m[1])), { state: 'MERGED', mergeCommit: { oid: 'merge789' }, mergedBy: { login: this.login } });
      return '';
    }
    if (args[0] === 'run' && args[1] === 'view') return 'line\n'.repeat(60);
    throw new Error(`fake gh: unexpected call: gh ${key}`);
  }

  git(args) {
    this.gitCalls.push(args.join(' '));
    const key = args.join(' ');
    if (args[0] === 'rev-parse' && args[1] === '--show-toplevel') return this.repoRoot;
    if (key.startsWith('symbolic-ref')) return 'origin/main\n';
    if (args[0] === 'worktree' && args[1] === 'add') {
      const wt = args.find((a, i) => i > 1 && a.startsWith('/'));
      fs.mkdirSync(path.join(wt, '.claude'), { recursive: true });
      fs.writeFileSync(path.join(wt, '.claude', 'settings.json'), JSON.stringify(this.worktreeSettings));
      return '';
    }
    if (args[0] === 'worktree' && args[1] === 'remove') {
      const wt = args[3];
      fs.rmSync(wt, { recursive: true, force: true });
      return '';
    }
    if (key.includes('rev-parse --verify')) throw ghErr('git rev-parse');
    if (key.includes('rev-parse --abbrev-ref')) return `${this.worktreeBranch || 'x'}\n`;
    if (key.includes('status --porcelain')) return this.dirty ? ' M f\n' : '';
    return '';
  }

  get exec() { return { gh: (a, o) => this.gh(a, o), git: (a) => this.git(a), node: (a) => this.node(a) }; }
  node() { return '{}'; }
}

export function makeCtx(world, { claude, cfg = goodConfig() } = {}) {
  const repoRoot = tmpRepo();
  world.repoRoot = repoRoot;
  const spawns = [];
  const ctx = {
    exec: world.exec,
    cfg: { ...cfg, path: path.join(repoRoot, 'factory.json') },
    repoRoot,
    env: {},
    now: () => NOW,
    spawns,
    spawnClaude: async (spec) => {
      spawns.push(spec);
      return claude ? claude(spec, ctx) : { code: 0, signal: null, timedOut: false };
    },
  };
  return ctx;
}

// Write run-result.json into the run folder named in the prompt args.
export const writeResult = (spec, obj) => {
  const folder = /([^\s"']*\.tmp\/factory\/[^\s"']+\/(?:refine|implement|validate))\/run-result\.json/.exec(spec.args[1])[1];
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, 'run-result.json'), JSON.stringify(obj));
  return folder;
};

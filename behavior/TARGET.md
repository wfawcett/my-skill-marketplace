# Target design (the contract every feature file follows)

This file states the design as it is now. It is the one place that says what is decided. Feature files and `CHANGES.md` files cite it. The history of how each rule changed is in the `CHANGES.md` file of each folder and in `REVIEW.md`.

Marks: **OWNER** means the owner decided it. **DEFAULT** means an agent chose it and the owner has not confirmed it. **OPEN** means undecided.

## Goal

Factory turns a product spec into a quality PR with as little human attention as possible. Human attention is the scarce resource. Spend it only where it matters most. Automate everything else.

## Components

| Component | Role | Folder |
|---|---|---|
| Guardrails | The team defines what good looks like. Hooks enforce it. | `behavior/guardrails` |
| Engineering kit | The process. Design turns a spec into a technical spec. Build turns the technical spec into a PR. | `behavior/build` (design is out of scope except its output contract) |
| Factory | Automation. The GitHub Project board holds state and gives observability. | `behavior/factory` |

- **Design** (context only): develops questions from the product spec, finds the impacted repos, answers what it can from code, asks a person only what spec and code cannot answer, then writes a technical spec.
- **Build:** red/green TDD. Challenges the build for minimalism and for adherence to the original spec, with proof that every acceptance criterion (AC) is met. Opens a draft PR with a strong signal-to-noise focus.
- **Decision log** (whole kit): one log across design and build. Every entry has a source: `spec`, `engineer` or `inferred-from-code`. Design's old values map as: `inferred` and `AI-inferred` to `inferred-from-code`; `unknown` stops the run with `needs-input`; `user` and `code` appear in the old contract and are mapped but unverified (OPEN: confirm with design). Process choices, such as a retest, are not logged. The mapping table is written once, in `behavior/build/feature_decision_log.md`.

## Design rules

1. **Deterministic first.** Every board change, label change, comment marker, branch name, file path and gate is a script with exit codes and tests. AI works only where judgment is needed: answering questions, writing code, challenging a build, walking a person through a PR, agentic validation.
2. **Remove what the AI already knows.** Do not spec what only restates general knowledge. Keep what is specific to this team or must be a hard gate.
3. **One owner per behavior.** If two plugins do the same thing, one keeps it.
4. **State lives on the board.** Stage column plus labels. Run-folder files are artifacts, not state.
5. **Every transition is a command a person can run (L1).** Higher levels only change who runs the command.

## Ownership (OWNER)

- **Hooks and allow/deny lists belong to guardrails only.** Build has no hooks, no `validate-*.sh`, no constitution copy. Build reads the ladder and standards from guardrails. Factory and build keep no copy of the headless allow or deny list; they cite the guardrails `headless` section (see Headless profile).
- **PR walkthrough belongs to factory `review`.** Build produces script-checkable evidence only. Build's `minimal-reviewer` and `pr-auditor` are gone. The reviewer rules live on as the review checklist: judge the diff before reading the author's claim, skeptic stance judged against the ladder.
- **Labels belong to factory.** Build and guardrails write no issue label. Guardrails install creates the PR label `baseline-approved` (a repo setup step, not a board write).
- **Spec contract between design and build.** Build reads `engineering-design.md`, the decision log and the original product spec text. Nothing else crosses.

## Board model (OWNER)

Stages: `Backlog`, `Ready`, `Implement`, `Review`, `Validate`, `Done`. Refine happens in `Backlog`, shown by labels.

| Label | On | Meaning | Cleared by |
|---|---|---|---|
| `needs-input` | issue | A person must answer. Questions are in one comment. | The command that re-runs after the answer. `approve` refuses a card that has it. |
| `needs-approval` | issue | Refine finished clean. A person must approve the spec. | `approve` |
| `needs-driver-review` | issue | PR is ready for the driver (the assignee). | driver `review` |
| `needs-peer-review` | issue | PR is ready for a peer. | peer `review`, or `implement --rebuild` |
| `bug` | issue | Bug found in validation. | never |
| `baseline-approved` | PR | A person approved baseline growth. CI fails a PR that grows the baseline without it. | never |

A card has at most one `needs-*` label (script-enforced). `bug` and `baseline-approved` are not `needs-*`. Factory install creates the five issue labels. Guardrails install creates `baseline-approved` on every apply (idempotent). Factory install checks it exists, only after the guardrails apply step finishes.

## L1 commands (OWNER)

Each command takes a Jira key or a GitHub issue number. A script does every board and GitHub write.

| # | Command | Script work | AI work |
|---|---|---|---|
| 1 | `import <jira-key>` | Create the issue with the spec body in `Backlog`. Link the Jira key. Exit 4 with a message if the MCP is not connected. | A short read step using `atlassian-worker:jira-reader` through the Atlassian MCP. |
| 2 | `refine <key\|n>` | Fresh worktree. Create the branch name once and store it on the issue. Post `engineering-design.md` and the decision log as marker comments. Clean run: `needs-approval`. Else: `needs-input` plus one comment of questions. | Run engineering design headless. |
| 3 | `approve <key\|n>` | Clear `needs-*`. Move to `Ready`. Refuse on `needs-input`. | None. |
| 4 | `implement <key\|n>` | Move to `Implement`. Make the worktree. Download design files and log from the issue. After build: one cheap check (PR exists, is a draft, CI green via `gh`; block `head_sha` equals PR head). Then move to `Review` with `needs-driver-review`. On failure: `needs-input` with the reason, stay in `Implement`. `--rebuild` accepts a card in Review, moves it back, clears `needs-*`. Upload the updated decision log. | Run engineering build headless. |
| 5 | `review <key\|n>` (driver) | Approve: PR ready, clear labels, add `needs-peer-review`. Changes: update the spec, card to `Backlog`, clear labels. | Walkthrough of the most important parts. Ask for changes or approval. |
| 6 | `review <key\|n>` (peer) | Approve: add PR approval. Changes: set `needs-driver-review` and post the peer's comments. | Same walkthrough. |
| 7 | `merge <key\|n>` | Check approvals and checks. Squash merge. Move to `Validate`. Detect a PR merged by hand. | None. |
| 8 | `validate <key\|n>` | Pass: `Done`. Fail: create a bug issue, link it, label `bug`, put it in `Backlog`, move the original to `Done`. | Agentic: dispatch an agent. Manual: print the steps. |

`review` picks driver or peer from the labels. The script decides. Extra tool: `audit` (a script finds board problems and ranks them; the AI offers to walk the list one item at a time).

**Audit rules.** Audit must not flag normal waiting. Waiting by design: Backlog with no label imported under 7 days ago; Backlog with `needs-*`; Ready with no label under 7 days; Review with a `needs-*` label (flag after 3 days); Review with no label and approvals present. Audit flags: any `needs-*` older than 3 days; Implement idle 2 hours; Validate idle 3 days; more than one `needs-*`; a draft PR with failed CI; GitHub rate limit under 10 percent; a PR merged by hand. Thresholds are config keys with these defaults.

## Contracts between components (OWNER)

1. **Branch name.** `feature/<KEY>-<slug>` for Jira cards, `bugfix/<n>-<slug>` for bug cards (`<n>` is the bug issue number). Factory creates it once at refine and stores it on the issue. Build accepts only these shapes. No `factory/<n>` branch exists.
2. **`run-result/1`.** Every headless run (refine, build, agentic validate) writes `<run folder>/run-result.json`: `schema`, `status` (`done` | `failed` | `needs-input`), `questions` (array, empty unless `needs-input`), `reason` (string or null), `failure_kind` (`code` | `environment`, required when `status` is `failed`, else absent), `evidence` (optional object: `pr_url`, `head_sha`, `gate_result_path`, `ac_trace_path`). `needs-input` with no questions is invalid and becomes `failed`. Factory derives the exit code: `failure_kind` `code` is 1, `environment` is 4. `needs-input` is 3.
3. **Run folder.** Always `<repo>/.tmp/factory/<n>/<command>/`, outside the worktree. The refine run folder stays there after its worktree is removed.
4. **Design files and decision log live on the issue.** Marker comments `factory: engineering-design` and `factory: decision-log`, split into numbered comments over 60,000 characters. Implement downloads them. A script uploads the updated log after build. Nothing is committed for these files.
5. **Gate.** `guardrails.json` has a `gate` key (`test`, `testTier`, `beforeCommit`, `beforePush`, `beforeDraftPr`, `afterEdit`). Build runs `gate <gate.beforeDraftPr> --json --out <run>/guardrails-result.json --base origin/<base>` once before the draft PR, on a clean committed tree. Build runs medium only through the commit hook. Gate exit codes 1, 3 and 4 pass through build and become `failed` or `needs-input`.
6. **PR evidence block.** The PR body carries one block named `factory:build-evidence` with `head_sha` and `humanAttention`. Factory implement checks `head_sha` equals the PR head. Review reads `humanAttention` from the block. `guardrails-result.json` is optional and never required.
7. **Re-implement on a ready PR.** `build.mjs pr` reuses the PR for the stored branch. If it is ready, it runs `gh pr ready --undo` and posts a comment. Build writes no label. Factory clears `needs-*` when it moves the card back (`implement --rebuild`). One PR per card.
8. **No `guardrails.json`.** Exit 3, `needs-input`, "run /guardrails:install". Guardrails is a declared dependency of factory and build.
9. **TDD exemptions.** A task may be `exempt` for exactly three reasons: `docs`, `config`, `delete-dead-code`. A script checks the diff matches. The PR shows the reason. CI-fix tasks follow normal red/green.
10. **No gate retry.** Every failing check is exit 1. A timeout or tool crash is exit 4 (status `error`, DEFAULT: confirm). Teams that want retries set them inside the check's own command. Exit priority is 1, then 3, then 4. The result records `toolVersions`.

### Exit-code table (every plugin script cites this)

| Code | Meaning |
|---|---|
| 0 | success or green |
| 1 | failed: checks, tests or findings failed; build `failure_kind` `code` |
| 2 | usage or config error: bad arguments, invalid file |
| 3 | a person must act: needs-input, refused precondition (dirty tree, wrong branch, missing prerequisite), a check that is not set up (for example guardrails or hooks not installed) |
| 4 | environment or external failure: a required tool missing or not signed in (git, gh), Jira, MCP, rate limit, timeout; build `failure_kind` `environment` |

Build always writes a result file for exit 1, 3 and 4. Exit 2 is only for bad arguments or an invalid file. The failed-run label rule is stated once in the factory CLI conventions file: exit 3 means a person must act and nothing else is wrong. Exit 1 or 4 may also set `needs-input` when the person must re-run.

### Headless profile (OWNER)

`guardrails.json` has a `headless` section: allow patterns, deny patterns and a table of commands with the expected result. Deny beats allow. The AI gets read-only git, `node *build.mjs*` and `node *decision-log.mjs*`. It gets no `git push` and no `gh pr merge`, no `gh pr create`. `build.mjs` pushes and runs `gh pr create`, `gh pr edit` and `gh run view` from inside node. The deny patterns cover `git -C x push`, a bare `git push`, `-f`, `-fd`, `--force` and `gh pr merge`. Factory starts a headless run with `GUARDRAILS_PROFILE=headless`. The guard applies this profile only then. Normal sessions keep the normal guard rules.

## Install (OWNER)

`factory:install` also runs the guardrails install (plan, one consent, apply) with `--linter`, `--move`, `--accept` and `--ci`. Guardrails keeps its own `/guardrails:install` for repos without factory. Factory config is `factory.json`. The guardrails runner is vendored into the repo. No install step edits `.claude/settings.json`. The structure check is an optional builtin check, off by default, with rules the team writes in `guardrails.json`; it never infers rules from today's folders. Headless timeouts: `headless.implement_timeout_minutes` (150, must exceed CI wait plus fix rounds), `headless.refine_timeout_minutes` (60), `headless.validate_timeout_minutes` (DEFAULT 60), `headless.validate_max_turns` (DEFAULT 60).

## Automation levels

Factory supports four levels. Only L1 is specified. L2 to L4 call the same L1 commands and change only who triggers them. **OPEN.** Old watcher behavior is listed in `behavior/factory/feature_l2_plus_candidates.md` as `candidate for L2+` or `drop`.

## Defaults and open items

- DEFAULT: build limits of 3 task attempts, 2 challenge rounds, 2 CI rounds, 30 minute CI wait, 6000 character PR body.
- OPEN: how the four plugins get enabled in a worktree's `.claude/settings.json`; how factory finds the guardrails runner before it is vendored; the `## Validation` field name and shape (the specs assume `mode: agentic|manual`); where `decision-log.mjs` and the single design contract live; generic skill directory names under the CI unique-name rule; multi-repo specs (one card per repo is assumed); challenger "ask" finding (stay in `needs-input` or back to refine).
- `CLAUDE.md` edits needed are listed in `REVIEW.md`. Do not edit `CLAUDE.md` from the behavior work.

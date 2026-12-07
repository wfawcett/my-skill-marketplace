# engineering-build

Builds a technical spec (`engineering-design.md`) with red/green TDD and ends with a draft PR and green CI. Built from `behavior/build/`. The contract with the other plugins is `behavior/TARGET.md`.

## Shape

- Skill `build` runs the loop. It is the only caller of the agents.
- Agent `implementer` writes one task through the driver's `red` and `green` gates. It sets no `model`. To choose a model for it, set it where you configure subagent models for the session.
- Agent `challenger` is read-only and judges minimalism, spec adherence, product-spec adherence and proof quality.
- `scripts/build.mjs` is the driver. All state is `tasks.json` in the run folder, written only by the driver.
- `scripts/decision-log.mjs` appends to the shared decision log (add, check, list; no edit, no delete).
- `scripts/run-result.mjs` writes and validates `run-result.json` (`run-result/1`).
- `scripts/lib/` holds the gate code: `rgr` (red, green, retest, commit, discard, next), `plan`, `trace` (verify, trace), `challenge`, `pr` (fields, body, lint, create), `ciwait`, `spec`, `ledger`, `common`.
- No hooks, no allow or deny list. Hooks and the headless profile belong to guardrails. Guardrails is a declared dependency.

Zero dependencies. Node 20 or later.

## Driver commands

`build.mjs <command> [--run-dir <dir> | --issue <n>] [--worktree <path>] [--json]`

| Command | What it does |
|---|---|
| `init` | Checks the start (branch, tree, guardrails, hooks, spec contract), writes `tasks.json`, seeds the decision log. |
| `plan-write`, `plan-check` | Validates and stores the AI plan, checks it by rule. |
| `next`, `red`, `green`, `retest`, `commit`, `discard` | The task loop gates. |
| `ask`, `answer`, `report-blocked`, `task-files` | Questions and task adjustments. |
| `verify`, `trace [--check]` | Suite at HEAD, scope check, AC proof (`evidence.json`). |
| `challenge-write`, `challenge-apply` | Findings in, tasks or questions out (2 rounds). |
| `pr-fields`, `pr-lint`, `pr` | The two AI text fields, the lint, the gate, then the draft PR. |
| `ci-wait` | Polls CI (30 minutes), adds fix tasks (2 rounds), writes `done`. |
| `status`, `result` | Print the ledger, report the run result. |

Exit codes follow `behavior/TARGET.md`: 0 ok, 1 failed, 2 bad arguments or invalid file, 3 a person must act, 4 environment. A `run-result.json` is written for exit 1, 3 and 4.

The run folder is `<repo>/.tmp/factory/<n>/implement/` (from `--issue`) or `--run-dir`.

## Tests

`node --test plugins/engineering-build/tests/*.test.mjs` (file glob, not a directory). The driver tests build a temp git repo with a worktree, a local bare origin, a fake guardrails runner and a fake `gh`.

## Defaults chosen

Where the specs were ambiguous or silent, these were picked. All are easy to change.

- Limits (TARGET.md defaults): 3 task attempts, 2 challenge rounds, 2 CI rounds, 30 minute CI wait, 12 task warning, 6000 character body, 8 KB evidence block.
- Test-file, docs and config globs: the defaults in `feature_rgr_gate.md`. Overrides are read from `gate.testGlobs`, `gate.docGlobs` and `gate.configGlobs` in `guardrails.json`. The real key names are an open question in the specs.
- `gate.test` is an array of argv arrays (guardrails spec). A plain string or one argv array is also accepted.
- Test names come from the runner's TAP or spec-style output (`ok`, `not ok`, check and cross lines). Other runners fall back to text matching, recorded as `method`.
- Hooks are "active" when `core.hooksPath` (or the git hooks folder) holds a `pre-commit` file.
- A spec follow-up is a `Non-blocker` line with `Default assumption: <text>`. A Non-blocker with no default is exit 3.
- A design source value that is not in the mapping table is exit 3 (like `unknown`).
- `next` exits 3 when any task is blocked (the "blocked task ends the run" rule wins over "none left" for a blocked task). Open questions from the planner or implementer stop `next`. Open questions from the challenger stop `verify` and `pr`, after the open tasks finish.
- `ask` and `report-blocked` exit 3 immediately and write the result file.
- Every refusal that exits 1, 3 or 4 writes `run-result.json`, also a mid-run `red` refusal. The last command of a successful run (`ci-wait`) overwrites it with `done`. Read the file only after the run ends.
- `pr` does not write `run-result.json` on success. `ci-wait` writes `done` with `pr_url`, `head_sha`, `gate_result_path` and `ac_trace_path`.
- `ci-wait` exit 1 means a required check failed and a fix task (kind `fix`, red/green) was added. Its files are set with `task-files`.
- The scope check treats a changed file that no task lists as a failure and a spec-named file that was not changed as a warning (`missing:<path>`).
- A challenge finding is dropped when its text matches lint, trace, scope or failing-test wording and it names a file already in `verify.json` findings or the suite failed.
- A challenge `remove` finding becomes an exempt `delete-dead-code` task. If its diff adds a line, `green` refuses and the task fails normally.
- `commit` message trailer: `BUILD_COAUTHOR` environment variable, else `Co-Authored-By: Claude <noreply@anthropic.com>`.
- The title of the PR is `<KEY>: <title>` from `--key` and `--title`.
- AC ids are `AC-1`, `AC-2` by row order.
- `decision-log.mjs check` records a hash for entries it has not seen, then compares on later runs (`<log>.hashes.json` beside the log).
- The decision log script lives in this plugin (`scripts/decision-log.mjs`) until the kit has a home.
- `plugin.json` lists only `guardrails` as a dependency. The kit plugin that will hold the log script does not exist yet.

## Not implemented

- The spec's keep or delete list counts in `verify.json` (`counts.spec_list` is always null).
- Factory side work: uploading the decision log to the issue, posting questions, labels.
- The guardrails gate itself, hooks and the headless profile (guardrails plugin).

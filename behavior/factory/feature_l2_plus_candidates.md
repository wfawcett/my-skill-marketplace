# Feature: Old automation behavior, kept or dropped for L2 to L4

L2, L3 and L4 are OPEN. TARGET.md gives one rule: they call the same L1 commands and change only who triggers each command. This file is a list, not a design. Each old behavior is marked `candidate for L2+` (a later automation level may need it) or `drop` (the new model removes the need, or it was a bug). Nothing here is a scenario to test. It has no gherkin on purpose.

**Target:** behavior/TARGET.md "Automation levels (OPEN)".
**Carried from:** feature_watcher_loop.md, feature_watcher_control.md, feature_run_phase.md, feature_ci_gate.md, feature_block_and_clear.md, feature_inspect_stopped_cards.md, feature_factory_worker_agent.md (all deleted).

Constraints any L2+ design must keep:

- It calls L1 commands (`factory.mjs <command>`). It adds no board or label write of its own.
- It reads state from the board, not from a hidden file.
- It does not merge. `merge` stays a person's command until the owner says otherwise (OPEN, L3 or L4).

## Old watcher (`watcher.mjs`, `feature_watcher_loop.md`)

| Old behavior | Mark | Reason |
|---|---|---|
| Poll the board on a timer | candidate for L2+ | L2 is likely "something triggers refine and implement". The trigger style (timer, board webhook, GitHub Action) is OPEN. |
| Pick the first card in board order that is eligible | candidate for L2+ | Needs an eligibility rule. New rule can use labels: Backlog with no label, Ready with no label. |
| Skip a card with BLOCKED or PLEASE REVIEW | candidate for L2+ | Becomes "skip a card that has any `needs-*` label". |
| Run one card at a time | candidate for L2+ | Concurrency limit is OPEN. |
| Move `In review` cards when the closing PR is merged | candidate for L2+ | The `merge` command now handles a PR merged by hand, and `audit` reports it. Moving the card with no person calling a command is a trigger, so L2+. |
| Merge target `Validate` or `Done` from the body `## Validation` regex | drop | Always `Validate` now. `validate` handles an empty section. |
| Run the CI gate for each finished build on every poll | candidate for L2+ | `implement` waits for CI itself. A trigger that re-runs after CI turns red is L2+. |
| Read the board three times per poll | drop | Efficiency bug. L2+ reads once per poll. |
| Make one worktree per card at `.tmp/factory-worktrees/<n>` on `factory/<n>` | drop (carried into `implement` and `refine`) | It is L1 behavior now. The branch is `feature/<KEY>-<slug>` or `bugfix/<n>-<slug>`. |
| A failed git command ends the poll and logs "poll failed" | drop | Log wording only. L2+ can choose its own failure policy. |
| `poll_seconds` unvalidated, `NaN` polls every millisecond | drop | Bug. |
| A failing card holds the queue forever | drop | Bug. A failed run now leaves `needs-input`, which the picker skips. |
| `--once` flag | candidate for L2+ | Useful for tests and cron style triggers. |
| SIGTERM stops the running phase's whole process group | candidate for L2+ | The group kill on timeout is now in `feature_headless_run.md`. Stop-on-signal for an L2+ daemon is L2+. |
| Never merge, never delete worktrees or branches | candidate for L2+ | Keep as a constraint. Worktree cleanup after merge is OPEN. |
| Closed issues and PRs treated as cards | drop | Fixed in `feature_board_model.md`. |

## Old watcher control (`watcher-ctl.mjs`, start/stop/status skills)

| Old behavior | Mark | Reason |
|---|---|---|
| Start a detached watcher and write a pid file | candidate for L2+ | Only if L2 is a daemon. OPEN. |
| Stop with SIGTERM and wait 10 seconds | candidate for L2+ | Same. |
| Status prints "running, pid n" and the log path | candidate for L2+ | Same. |
| State keyed by repo name only (`a/app` and `b/app` collide) | drop | Bug. Key by `OWNER-REPO` if kept. |
| Pid reuse counts as live, stop deletes the pid file early, start does not check the child lives | drop | Bugs. |
| Skills `factory:start`, `factory:stop`, `factory:status` | drop for L1, candidate for L2+ | L1 has no watcher. |
| Mention of an old `factory-watch.sh` that is not in the plugin | drop | Dead text. |

## Old run-phase (`run-phase.mjs`, `feature_run_phase.md`)

| Old behavior | Mark | Reason |
|---|---|---|
| Launch `claude -p` headless with a prompt, tools, model, max turns | drop (carried into `feature_headless_run.md`) | L1 needs it. |
| Classify `result.json` and treat invalid outcomes as failed | drop (carried into `feature_headless_run.md`) | Same. |
| Retry a failed phase on the next poll, cap of 2 attempts, then block | candidate for L2+ | Auto-retry is an L2+ policy. L1 stops at `needs-input`. |
| Usage summing in `usage.json` and a per-model cost table in the move comment | drop | Reduced to one `usage:` line. A cost report is OPEN, not L2. |
| Done moves the card to the next stage | drop | Each L1 command moves its own card. |
| Worker `summary` as the move reason | drop (carried into the command reasons) | Same. |
| Specify with `simple_spec` kind skips human review | candidate for L2+ | An "auto-approve small specs" level. The rule list has to be rebuilt. OPEN. |
| PLEASE REVIEW after Specify | drop | Replaced by `needs-approval`. |
| `build-done` marker file and wait for CI | drop | State on the board now. |
| `extra-context` file feeding a CI excerpt to the next run | drop | Questions and answers are issue comments. |
| Exit 3 when a person moved the card | drop (carried into the global exit 3 rule) | Same rule. |

## Old CI gate (`ci-gate.mjs`, `feature_ci_gate.md`)

| Old behavior | Mark | Reason |
|---|---|---|
| Find the PR by closing keyword and read `gh pr checks` | drop (carried into `implement`, `merge`) | L1 needs it. |
| All green moves to In review | drop (carried into `implement`) | Same. |
| First failed check restarts the build with a log excerpt | candidate for L2+ | Auto-fix on red CI. The excerpt goes in the `needs-input` comment today. |
| Second failure blocks | drop | Replaced by `needs-input` on the first failure. A retry cap belongs to the L2+ retry policy. |
| Pending past `ci_wait_minutes` blocks | drop (moved to build) | Build owns the CI wait. Factory no longer waits and the key is gone. |
| A build with no PR is reported as "pending CI checks" | drop | Bug. `implement` reports "no PR". |

## Old block and clear (`block.mjs`, `clear.mjs`, `feature_block_and_clear.md`)

| Old behavior | Mark | Reason |
|---|---|---|
| `BLOCKED` label with need and why | drop | Replaced by `needs-input` (`feature_label_rules.md`). |
| `PLEASE REVIEW` label | drop | Replaced by `needs-approval`, `needs-driver-review`, `needs-peer-review`. |
| Skip a repeat comment when state is unchanged | drop (carried into `feature_label_rules.md`) | Kept. |
| `clear` on a card never blocked writes a comment | drop | Bug. |
| A card can hold both labels | drop | Replaced by the one-`needs-*` rule. |

## Old stopped and inspect (`stopped.mjs`, `inspect` skill, `feature_inspect_stopped_cards.md`)

| Old behavior | Mark | Reason |
|---|---|---|
| List cards with a stop label, with need and why | drop | `audit` replaces it. |
| Re-run the stage command in the person's session, then clear BLOCKED | drop | The person answers `needs-input` and re-runs `refine` or `implement`. |
| Approve a review card: move to Ready and clear the label | drop | `approve` replaces it. |
| "Send back" added BLOCKED on top of PLEASE REVIEW | drop | Misnamed. `review` "changes" replaces it. |

## Old worker agent (`factory:factory-worker`, `feature_factory_worker_agent.md`)

| Old behavior | Mark | Reason |
|---|---|---|
| Agent that runs a stage command through the Skill tool | drop | A prompt file that names `plugin:skill` replaces it. |
| Take a minimal default instead of asking, and log it | drop (carried into the headless prompt) | Kept. |
| `result.json` written last on every outcome | drop (carried into `feature_headless_run.md`) | Kept, as `run-result.json` with schema `run-result/1`. |
| `phase-contract.md` not readable by an agent | drop | Contract is now the `run-result/1` schema in the script. |
| "Never touch the board" enforced by prompt only | drop | OPEN: guardrails hook as a second fence. |

## Levels (OPEN)

| Level | Status |
|---|---|
| L1 | Specified in `feature_cmd_*.md`. A person runs each command. |
| L2 | OPEN. Not designed. |
| L3 | OPEN. Not designed. |
| L4 | OPEN. Not designed. |

## Changes from current

- The three automation features (watcher, watcher control, run-phase, ci-gate) are no longer features. They are a keep/drop list.
- `candidate for L2+` means only that the owner may want it. It is not accepted into a design.

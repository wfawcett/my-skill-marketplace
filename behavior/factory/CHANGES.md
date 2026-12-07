# factory specs: what changed and what needs the owner

This file records every disposition, every place the specs interpret `behavior/TARGET.md`, the duplicates and contradictions found, the owner decisions applied, and the questions that are still open.

## 1. Old files and dispositions

| Old file | Disposition | New location | Reason |
|---|---|---|---|
| feature_script_cli_conventions.md | REWRITE | same name | One CLI, the one exit-code table, Jira key or number, paging. Drops the dead `labels` key. |
| feature_yaml_parser.md | DELETE | none | The hand-written YAML parser is replaced by `factory.json` read with `JSON.parse`. Parser bugs (no-colon line, inline comments, same-indent lists) disappear with it. |
| feature_config_loading.md | REWRITE | same name | New file name and keys. Stage commands, `stages`, `simple_spec`, `poll_seconds`, `labels`, `merge.auto`, `ci_wait_minutes` removed. All keys validated. |
| feature_move_card.md | DELETE | `feature_board_model.md` | Move, re-read guard and audit comment folded into the board model. A legal-move table replaces "any two options". |
| feature_block_and_clear.md | DELETE | `feature_label_rules.md`, `feature_l2_plus_candidates.md` | `BLOCKED` and `PLEASE REVIEW` are gone. Label write with one-`needs-*` rule replaces both scripts. |
| feature_run_phase.md | DELETE | `feature_headless_run.md`, `feature_l2_plus_candidates.md` | Launch and result check carried into the headless run. Retry cap, stage routing and marker files listed as candidate or drop. |
| feature_ci_gate.md | DELETE | `feature_cmd_implement.md`, `feature_l2_plus_candidates.md` | The CI wait moved to build. `implement` makes one cheap check. Auto restart is an L2+ candidate. |
| feature_watcher_loop.md | DELETE | `feature_l2_plus_candidates.md` | Watcher is replaced by L1 commands. Each item marked candidate or drop. |
| feature_watcher_control.md | DELETE | `feature_l2_plus_candidates.md` | No watcher at L1. Start, stop, status are L2+ candidates. |
| feature_inspect_stopped_cards.md | DELETE | `feature_audit.md`, `feature_cmd_approve.md`, `feature_cmd_review_driver.md` | `audit` lists problems. `approve` and `review` replace the approve and send-back paths. |
| feature_validate_card.md | REWRITE (renamed) | `feature_cmd_validate.md` | Now script plus an optional agent. Bug goes to Backlog with `bug`. |
| feature_setup_install.md | REWRITE | same name | Six stages, six labels, factory plan plus guardrails plan, apply and self-test as script, no stage commands. |
| feature_factory_worker_agent.md | DELETE | `feature_headless_run.md` | The agent is replaced by prompt files and a script that checks the result. |
| feature_invocation_wiring.md | REWRITE | same name | Target call graph, nine skills, real dependencies, invocation limits. |
| (none) | NEW | `feature_board_model.md`, `feature_label_rules.md`, `feature_headless_run.md`, `feature_cmd_import.md`, `feature_cmd_refine.md`, `feature_cmd_approve.md`, `feature_cmd_implement.md`, `feature_cmd_review_driver.md`, `feature_cmd_review_peer.md`, `feature_cmd_merge.md`, `feature_audit.md`, `feature_l2_plus_candidates.md` | TARGET.md commands, label rules, board model, audit, L2+ list. |

Behavior "the AI already knows" removed: none of the old factory features was pure general knowledge. The nearest case is the worker agent's rule text ("never ask the user", "take a minimal default"). It stays as sentences in the headless prompt (`feature_headless_run.md`) because it is a hard gate for a run with nobody present.

## 2. Applied owner decisions

Each owner decision from `behavior/TARGET.md` ("Owner decisions from the walkthrough") and the bulk fixes that touch factory, with the files changed.

| Decision | What changed in factory | Files |
|---|---|---|
| 1. Branch name | `feature/<KEY>-<slug>`, bug cards `bugfix/<n>-<slug>`. Refine creates the name once and stores it in a `factory: branch` comment. Implement and merge read it. Every `factory/<n>` branch and path is removed. | `feature_cmd_refine.md`, `feature_cmd_implement.md`, `feature_cmd_merge.md`, `feature_cmd_validate.md`, `feature_l2_plus_candidates.md` |
| 2. One result contract | The single `run-result/1` schema, file `run-result.json`. `result.json`, `build-result.json` and `open_questions` removed. `needs-input` with no questions becomes `failed`. Implement makes one cheap check (PR exists, is a draft, CI green) and neither re-runs tests nor waits for CI again. | `feature_headless_run.md`, `feature_cmd_implement.md`, `feature_cmd_refine.md`, `feature_cmd_validate.md`, `feature_config_loading.md` (`ci_wait_minutes` removed) |
| 3. Gate owner | Build runs the gate. Implement compares the `head_sha` in the PR evidence block to the PR head. It does not run the gate. Review reads `humanAttention` from the block (changed by decision 13). | `feature_cmd_implement.md`, `feature_cmd_review_driver.md`, `feature_invocation_wiring.md` |
| 4. Design files on the issue | Refine posts `engineering-design.md` and the decision log as marker comments, split at 60,000 characters. Implement downloads them. A script uploads the new log after build. Refine no longer commits, pushes or keeps a branch. | `feature_cmd_refine.md`, `feature_cmd_implement.md`, `feature_script_cli_conventions.md` |
| 5. No guardrails.json | Hard stop: exit 3, `needs-input`, "run /guardrails:install". Guardrails is a declared dependency. | `feature_cmd_implement.md`, `feature_invocation_wiring.md`, `README.md` |
| 6. Install shape | `factory:install` runs the guardrails plan, consent and apply. Config stays JSON. The runner is vendored by the guardrails apply. | `feature_setup_install.md`, `feature_config_loading.md`, `feature_invocation_wiring.md` |
| 7. TDD exemptions | Build only. Nothing in factory. | none |
| 8. Peer changes | A peer's "changes" sets `needs-driver-review` and posts the comments. The driver decides in `review`. The OPEN scenario and the `needs-refine` question are removed. | `feature_cmd_review_peer.md`, `feature_cmd_review_driver.md`, `feature_label_rules.md`, `feature_board_model.md` |
| 9. Baseline label | The guardrails install creates `baseline-approved`. `factory:install` creates the other five and checks it exists. It sits on PRs. | `feature_setup_install.md`, `feature_label_rules.md`, `README.md` |
| 10. Jira access | `import` is script plus a short AI read step with `atlassian-worker:jira-reader`. `atlassian-worker` is a declared dependency. MCP not connected gives exit 4 and no change. | `feature_cmd_import.md`, `feature_invocation_wiring.md`, `feature_config_loading.md`, `README.md` |
| Exit codes | The one table (0, 1, 2, 3, 4) replaces factory's own. Every scenario that cites a code was updated. | `feature_script_cli_conventions.md` and every `feature_cmd_*.md`, `feature_audit.md`, `feature_setup_install.md`, `feature_board_model.md`, `feature_label_rules.md` |
| Audit `stuck` rule | Waiting-by-design table and flag table. Thresholds are config defaults. A PR merged by hand is a finding. No `needs-refine`. | `feature_audit.md`, `feature_config_loading.md` |
| `merge` and hand merges | A PR merged by hand is noticed and the card moves to Validate, whatever its labels. | `feature_cmd_merge.md` |
| `review` checklist | The old `minimal-reviewer` rules are the AI checklist. Walkthrough scenarios are marked `AI (not testable by script)` with a checklist. Review reads the evidence block from the PR body. | `feature_cmd_review_driver.md`, `feature_cmd_review_peer.md` |
| Tool allow-list | `gh pr checks` and `node build.mjs` are allowed for implement. The AI gets no `git push` (build.mjs pushes). Deny patterns cover force push and `gh pr merge`. | `feature_headless_run.md` |
| Open results removed | Scenarios whose result was OPEN are gone. The points are in each file's "Open questions" section. | `feature_cmd_review_peer.md`, `feature_cmd_review_driver.md`, `feature_headless_run.md`, `feature_audit.md` |
| False "Carried from" labels | The `.tmp/*` CRLF handling is `fixes old bug`. The log file per attempt is `new`. | `feature_setup_install.md`, `feature_headless_run.md` |

### Round 2 decisions

Owner decisions 11 to 13 and the mechanical fixes from Review 2 that touch factory.

| Decision or fix | What changed in factory | Files |
|---|---|---|
| 11. Re-implement on a ready PR | `build.mjs pr` reuses the PR, runs `gh pr ready --undo`, removes `needs-peer-review` and posts a comment. Implement's draft check runs after that step. The open question is removed. | `feature_cmd_implement.md`, `feature_cmd_review_driver.md` |
| 12. No gate retry | No `flaky` status or retry rule existed in factory. Gate failures are exit 1, timeouts and crashes exit 4, and build passes gate codes 1, 3 and 4 through. | `feature_cmd_implement.md`, `feature_headless_run.md` |
| 13. `humanAttention` in the PR block | Build copies `humanAttention` and `head_sha` into the `factory:build-evidence` block. Review and implement read the block and check `head_sha` against the PR head. `guardrails-result.json` is optional. One name everywhere. | `feature_cmd_implement.md`, `feature_cmd_review_driver.md`, `feature_invocation_wiring.md`, `README.md` |
| Timeout keys | `headless.implement_timeout_minutes` (150) and `headless.refine_timeout_minutes` (60). `headless.validate_max_turns` (60) added. | `feature_config_loading.md`, `feature_headless_run.md`, `feature_cmd_implement.md`, `feature_cmd_refine.md` |
| Allow-lists and deny patterns | No `git push` and no `gh pr merge` for the AI. `build.mjs` pushes. `Bash(node *decision-log.mjs*)` added for refine and implement. Deny patterns for `--force`, `-f` and `gh pr merge`, with a scenario that tests what they match. Only `build.mjs` runs `gh pr edit` and `gh run view`. | `feature_headless_run.md`, `feature_invocation_wiring.md` |
| Run folder | `<repo>/.tmp/factory/<n>/<command>/`, outside the worktree. Refine's folder survives its worktree removal. | `feature_headless_run.md`, `feature_cmd_implement.md`, `feature_cmd_refine.md` |
| `implement --rebuild` | A card in Review is accepted only with `--rebuild`. It moves to Implement and clears `needs-*`. The review "no evidence block" message names it. | `feature_cmd_implement.md`, `feature_cmd_review_driver.md` |
| Failed-run label rule | Stated once: exit 3 means a person must act with nothing else wrong. Exit 1 or 4 may also set `needs-input`. One marker, `factory: needs-input`. The `run-failed` event is removed. Build's environment exit 4 has a row in the implement table. | `feature_script_cli_conventions.md`, `feature_cmd_implement.md`, `feature_cmd_refine.md` |
| Exit 2 versus 3 for refused preconditions | Exit 2 for bad input, exit 3 for a missing prerequisite or a state a person must fix. | `feature_script_cli_conventions.md` |
| Refine failure marker | `factory: needs-input`, as in implement. | `feature_cmd_refine.md` |
| Source-tag table | Refine cites the build decision log spec and no longer copies the table. | `feature_cmd_refine.md` |
| Install | No install step edits `.claude/settings.json`. The apply call passes `--linter`, `--move`, `--accept`, `--ci`. Guardrails creates `baseline-approved`. Factory creates five labels and checks the sixth. | `feature_setup_install.md`, `feature_label_rules.md`, `feature_invocation_wiring.md` |
| README counts | Deleted 9 and rewritten 5, so `validate_card` is counted once. Scenario total is 180. | `README.md` |
| Stale `flaky` and structure check text | None found in factory. | none |

### Round 3 decisions

Review 3 fixes and the rewritten TARGET.md. Scenario count is unchanged at 180.

| Change | What changed in factory | Files |
|---|---|---|
| Exit codes | Dirty tree, wrong branch and missing prerequisite are exit 3 with `needs-input` and a result file. Exit 2 is only for bad arguments or an invalid file. A row says so in the exit-code outcome table. | `feature_script_cli_conventions.md` |
| `failure_kind` | `run-result/1` has `failure_kind` (`code` or `environment`), required when status is `failed`. A failed result without it is failed with reason "missing failure_kind" and exits 1. Verdict table: code exits 1, environment exits 4, needs-input exits 3. Factory reads no build exit code. | `feature_headless_run.md`, `feature_cmd_implement.md`, `feature_cmd_validate.md`, `feature_script_cli_conventions.md` |
| Headless allow and deny | Factory keeps no list. It starts every headless run with `GUARDRAILS_PROFILE=headless` and cites the guardrails headless profile. The old allow-list and force-push scenarios are replaced by two scenarios: the variable is set for refine, implement and validate, and agentic validate gets it too. | `feature_headless_run.md`, `feature_invocation_wiring.md` |
| Labels on rebuild | Factory clears every `needs-*`, including `needs-peer-review`, at `implement --rebuild`. Build writes no label. | `feature_cmd_implement.md`, `feature_label_rules.md` |
| `baseline-approved` | Guardrails install always creates it. Factory install checks it only after the guardrails apply step finishes, and not in the plan step. "Six labels" now says six exist, factory creates five, guardrails creates one. | `feature_setup_install.md`, `feature_label_rules.md`, `README.md` |
| Validate timeout | `headless.validate_timeout_minutes` (60, DEFAULT) added to config and to the timeout scenario. | `feature_config_loading.md`, `feature_headless_run.md`, `feature_cmd_validate.md` |
| Run folder wording | Refine's run folder "stays" at its place. No copy step. | `feature_cmd_refine.md`, `feature_headless_run.md` |
| `--rebuild` message | One wording in both files: "Run factory:implement 12 --rebuild." | `feature_cmd_implement.md`, `feature_cmd_review_driver.md` |
| `head_sha` source | Implement and review compare `head_sha` from the `factory:build-evidence` block only. `guardrails-result.json` is optional. (Already so in the text; confirmed.) | `feature_cmd_implement.md`, `feature_cmd_review_driver.md` |
| AI-judged scenarios | Refine and implement headless-run scenarios are marked `Runs: AI (not testable by script)` with a review checklist. | `feature_cmd_refine.md`, `feature_cmd_implement.md` |
| README and wiring | README summary text updated. Counts checked with grep: 180. Wiring graph and scenario updated. | `README.md`, `feature_invocation_wiring.md` |

## 3. Contradictions and duplicates found

Inside factory (old):

1. **Stage commands as prose in `factory.yml`.** The config held multi-step prose for the AI. The agent said "run the stage command through the Skill tool", which takes one skill name. Resolved: prompt files in the plugin with full `plugin:skill` names.
2. **YAML parser versus a real library or JSON.** The hand parser misread many valid files with no error. Resolved: `factory.json` with `JSON.parse`.
3. **Unused `atlassian-worker` dependency, and missing real dependencies.** Resolved: engineering-design, engineering-build, guardrails and atlassian-worker are declared, and each has a user (`feature_invocation_wiring.md`).
4. **Dead config keys.** `labels` and `merge.auto` read by nothing. Removed.
5. **Hardcoded stage names while `stages` looked configurable.** Stages are now constants.
6. **Two counters for failure.** `attempts` and `ci-attempts`. Dropped. L2+ may define one retry policy.
7. **Two "person moved the card" exit codes.** Now the one table.
8. **`install` closes the dummy card but leaves it in a stage with a command.** Self-test now ends the card in Done.
9. **Two files named `decision-log.md`.** Now one shared protocol with a `source` on each entry.
10. **`PLEASE REVIEW` meant two things.** Replaced by distinct labels.
11. **Move and comment not atomic, label and comment not atomic.** Now stated with a retry and an audit finding.

Between factory and the other plugins (all closed by owner decisions):

12. **Hooks, constitution and ladder.** Guardrails owns them. Factory carries none.
13. **PR review.** Factory `review` is the only walkthrough. Build supplies the evidence block in the PR body.
14. **Install overlap.** Factory install runs the guardrails install (decision 6).
15. **Branch naming.** One shape for factory, build and CLAUDE.md (decision 1).
16. **Spec contract.** Posted on the issue, not committed (decision 4).
17. **Two result contracts.** One schema (decision 2).
18. **Gate owner and test command.** Build runs the gate, `guardrails.json` holds the test command (decision 3).
19. **Exit codes collided across plugins.** One table.

## 4. Where the specs interpret TARGET.md

Each item was decided without the owner unless it names an owner decision.

1. Config is JSON named `factory.json` (decision 6). Keys and defaults are in `feature_config_loading.md`: 60, 150 and 60 max turns (refine, implement, validate), 60 and 150 minute timeouts (refine, implement), audit thresholds from the owner list.
2. A card is named by Jira key or issue number. A Jira key resolves through the first body line `Jira: <KEY>`.
3. The driver is the issue assignee. `import` assigns the importer. Driver `review` refuses another user without `--as-driver`. Peer `review` refuses the driver.
4. `approve` requires `needs-approval`. It refuses a card with no label as well as one with `needs-input`.
5. `refine` and `implement` clear `needs-input` at their start, as the way answers come back. Answers are comments after the latest `needs-input` comment.
6. `refine` can run again on a card that has `needs-approval`.
7. A failed `refine` or failed headless run sets `needs-input` with the reason. TARGET.md says this only for `implement`.
8. `merge` refuses on a draft, a missing approval, a conflict, any non-passing check or any `needs-*` label, except when the PR is already merged. It moves the card to `Validate`. It does not update the branch.
9. `validate` is two-phase: dispatch or print, then record a result with `--pass` or `--fail`. An empty `## Validation` passes. The field is assumed to be `mode: agentic|manual` on the section's first line.
10. The bug issue has no `Jira:` first line and no `needs-*` label. It references the original issue in its first line. Its branch is `bugfix/<n>-<slug>`.
11. Skills set `disable-model-invocation` (not audit). Each `allowed-tools` is a narrow fence.
12. The headless prompt files live in the plugin (`prompts/refine.md`, `prompts/implement.md`, `prompts/validate.md`). Their text is not specified here beyond the sentences named in `feature_headless_run.md`.
13. The one `usage:` line in comments is invented here. The old per-model cost table is dropped.
14. Install keeps the old design (plan, one consent, apply) and adds a `--map` option for boards with the old seven stages. It does not delete the old labels.
15. The old behavior is listed, not designed, for L2 to L4. Level names are not interpreted.

## 5. Open questions for the owner

Answered questions were removed. These remain.

Answered by round 2 and removed: reuse the PR or open a new one (decision 11), convert a ready PR back to a draft (decision 11), how review gets the gate result on another machine (decision 13).

1. How do `engineering-design`, `engineering-build`, `guardrails` and `atlassian-worker` get enabled in `.claude/settings.json` of a factory worktree, and how does the factory skill find the guardrails runner before it is vendored? (`feature_setup_install.md`)
2. Should a guardrails hook be a second fence that denies board writes in a headless run? (`feature_headless_run.md`)
3. What is the field name and shape in `## Validation` for agentic or manual? (`feature_cmd_validate.md`)
4. Should `merge` update a behind branch itself (`gh pr update-branch`) instead of refusing?
5. Are the generic skill directory names (`import`, `merge`, `review`, `approve`, `validate`, `audit`) acceptable under the unique-name CI rule, or do they need a `factory-` prefix?
6. Should L2 be a trigger in front of `refine` and `implement` only, and is auto-merge ever in scope (L3 or L4)?
7. Should `import` copy Jira attachments, comments and linked tickets?

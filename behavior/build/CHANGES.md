# Changes from the old build specs

This file records what became of each old file in `behavior/build/`, the removal pass on each part of the plugin, the places where I interpreted or went beyond `behavior/TARGET.md`, the contradictions I found, and the questions for the owner. Everything marked DECIDED here was decided by me and needs review.

## Disposition of every old file

| Old file | Disposition | Reason |
|---|---|---|
| `README.md` | REWRITE | New pipeline, call graph and feature table. |
| `feature_build_instructions.md` | DELETE | Help text for a plugin the AI can explain from its own skill descriptions. It goes stale when steps change. |
| `feature_constitution.md` | DELETE | Guardrails owns "what good looks like" (TARGET.md). Build reads the ladder and keeps no copy. |
| `feature_decision_log.md` | REWRITE | Becomes the shared kit protocol with the three sources. |
| `feature_engineering_design_input_contract.md` | REWRITE | Contract stays, cut to what build reads, checked by script. |
| `feature_finisher_prepare_publish.md` | DELETE | Replaced by `feature_draft_pr.md`. A script pushes and creates the PR. Carried: refusals, branch rules, no squash of task commits. |
| `feature_ground_implementation_context.md` | DELETE | Readiness gate moves to `init` in `feature_build_driver.md`. Worktree creation moves to factory. `grounding.md` merges into the plan step. |
| `feature_handoff_artifacts.md` | DELETE | A table of files and writers. Each artifact schema is now in the feature that writes it, and the driver tests it. |
| `feature_install_validate_scripts.md` | DELETE | Guardrails' install command owns hook and check setup. Build has no validate scripts. |
| `feature_invocation_wiring.md` | REWRITE | New wiring (one skill, two agents, one driver). |
| `feature_minimal_pr_review.md` | DELETE | The human walkthrough lives in factory `review` only. The minimalism check is the `challenger` agent plus scope check. |
| `feature_pr_audit.md` | DELETE | Replaced by `pr-lint` (a script) and CI. The detached-worktree re-run duplicates CI. Check 3 (AC trace) became `trace --check`. Check 4 (scope drift) became the scope check. |
| `feature_refactor_implementation.md` | DELETE | Refactor is step 3 of each task (`green --refactor`). Whole-diff cleanup becomes challenger minimalism findings. |
| `feature_report_build_summary.md` | DELETE | A report nobody asked for. The detail-level formula (base 4, clamp 3 to 8, loop-back count by timestamp) was fragile and had no reader. Needed counts are in `evidence.json`. |
| `feature_run_build_tasks.md` | REWRITE | Loop, implementer agent, retry. Gates move to the driver. |
| `feature_technical_task_list.md` | REWRITE | Plan step. The five fields become a schema checked by `plan-check`. |
| `feature_validate_and_review_build.md` | REWRITE | Becomes `verify` (script) plus `challenger` (AI), with a round cap. |
| `feature_validation_hooks.md` | DELETE | Hooks belong to guardrails only (TARGET.md). |
| `feature_write_pr_summary.md` | DELETE | Merged into the `summary` field of the PR. Met / Not met / Not traceable is now computed by `trace`. |
| new `feature_build_driver.md` | NEW | The deterministic spine. |
| new `feature_rgr_gate.md` | NEW | Red seen before code. |
| new `feature_ac_traceability.md` | NEW | AC proof, `evidence.json`. |
| new `feature_draft_pr.md` | NEW | Signal-first draft PR. |
| new `feature_headless_contract.md` | NEW | Contract with factory. |

## Removal pass

| Candidate | Verdict | Detail |
|---|---|---|
| `build-instructions` help skill | DELETE | The AI explains the plugin from skill descriptions. |
| `report-build-summary` and its detail-level formula | DELETE | See table above. |
| `write-pr-summary` | MERGE into `pr-fields` `summary` | One sentence field, not a skill. |
| `install-validate-scripts` | DELETE | Guardrails install covers it. |
| `minimal-reviewer` | DELETE | Factory `review` owns the human walk. |
| handoff-artifacts doc | DELETE | Replaced by schemas that tests enforce. |
| Six skills (ground, task list, run, refactor, validate, report) | MERGE into one skill `build` plus the `build.mjs` driver | The skills passed files to each other by prose. Order, gates and files are script work. Left for AI: plan, implement, challenge, two PR text fields. |
| `ground-implementation-context` | SCRIPT (`init`) plus MERGE (plan) | Ready checks are a script. Reading the code merges into plan. |
| `create-technical-task-list` | KEEP as the AI plan step, with `plan-check` SCRIPT | Splitting ACs into tasks needs judgment. All structure rules are script. |
| `run-build-tasks` | SCRIPT (`next`, `commit`, `discard`, retry numbers) | The AI no longer orders, commits or counts retries. |
| `refactor-implementation` | MERGE into the implementer's step 3 and the challenger | |
| `validate-and-review-build` | SCRIPT (`verify`) plus KEEP the review (`challenger`) | Only the review needs AI. |
| `finisher` | SCRIPT (`pr`, `ci-wait`) | |
| `pr-auditor` | SCRIPT (`pr-lint`, `trace --check`) plus CI | |
| builder on Haiku versus the main model | MERGE into `implementer` with no model override | See question 3. |
| Hooks (3 scripts) | DELETE | Guardrails owns them. |
| Constitution protocol | DELETE | Guardrails owns it. |
| Unprefixed skill names | FIX | Prefixed `engineering-build:build`. One skill leaves nothing to mistake. |
| Bash allow-list gap for `scripts/validate-*.sh` | DELETE the cause | The repo's test command runs only inside the driver. Every grant is `node`, `git` or `gh`. |
| Observed issue: `git clean` deleting workspace files | FIX | The run folder is outside the tree. Failed diffs are saved before a restore. |
| Observed issue: no loop-back ceiling | FIX | Two challenge rounds, two CI rounds, three task attempts. |

## Applied owner decisions

These come from the "Owner decisions from the walkthrough" section of `behavior/TARGET.md`. They override the earlier choices below.

| Decision | What changed | Files |
|---|---|---|
| 1. Branch name | `init` and `pr` accept `feature/<KEY>-<slug>` and `bugfix/<n>-<slug>` only. Factory passes the name as `--branch`. Build never makes one. | `feature_build_driver.md`, `feature_draft_pr.md`, `feature_headless_contract.md` |
| 2. One result contract | `build-result.json` and `questions.md` are removed. The file is `run-result.json`, schema `run-result/1`. Build owns the CI wait. Factory makes one cheap check. Exit codes use the shared table, and the entry point and driver use the same set. | `feature_headless_contract.md`, `feature_build_driver.md`, `feature_run_build_tasks.md`, `feature_technical_task_list.md`, `feature_validate_and_review_build.md`, `feature_draft_pr.md`, `feature_engineering_design_input_contract.md`, `feature_invocation_wiring.md` |
| 3. Gate owner | `build.mjs pr` runs `guardrails gate full --json --out <run>/guardrails-result.json` before the draft PR and records `head_sha`. The test command is the `gate` key. Build never runs `gate medium`. `verify` no longer runs a guardrails tier. | `feature_draft_pr.md`, `feature_build_driver.md`, `feature_validate_and_review_build.md`, `feature_headless_contract.md` |
| 4. Design files and log | Factory downloads them from the issue into the run folder. Build reads and appends there. Nothing is committed. A script uploads the log back. The scope-drift problem is gone. | `feature_build_driver.md`, `feature_decision_log.md`, `feature_engineering_design_input_contract.md`, `feature_headless_contract.md` |
| 5. No `guardrails.json` | `init`, `verify` and `pr` exit 3 with "run /guardrails:install". Guardrails is a declared dependency. "Warn and continue" is removed. | `feature_build_driver.md`, `feature_validate_and_review_build.md`, `feature_draft_pr.md`, `feature_invocation_wiring.md` |
| 6, 8, 9, 10 | Factory and guardrails decisions. No build change. | none |
| 7. TDD exemptions | Exactly three reasons (`docs`, `config`, `delete-dead-code`) with a script check of the diff. CI-fix tasks follow red and green. | `feature_rgr_gate.md`, `feature_draft_pr.md`, `feature_technical_task_list.md`, `feature_validate_and_review_build.md` |
| Source tags | Mapping table from design values. `unknown` stops with exit 3. A retest is a ledger fact, not a log entry. | `feature_decision_log.md`, `feature_rgr_gate.md` |
| Product spec input | `--product-spec` is a second input. The challenger checks adherence to it. | `feature_headless_contract.md`, `feature_validate_and_review_build.md`, `feature_engineering_design_input_contract.md` |
| Missing pieces | `pr-lint` checks out-of-repo changes. No force push. Ledger status `replaced` is defined. Challenger judges the diff before the author's claims. | `feature_draft_pr.md`, `feature_decision_log.md`, `feature_build_driver.md`, `feature_validate_and_review_build.md` |
| Vague scenarios | CI phrases use a fixed list. The summary rule and the loose CI rule are AI-judged with checklists. The planner conflict is marked AI. Open items moved to open-questions sections. | `feature_draft_pr.md`, `feature_technical_task_list.md`, and the "Open questions" sections |
| False labels | The old worker also had a `failed` status. Corrected. | `feature_headless_contract.md` |
| Evidence block | The PR body carries the machine block. `evidence` in `run-result.json` stays minimal. | `feature_draft_pr.md`, `feature_headless_contract.md`, `feature_ac_traceability.md` |

## Round 2 decisions

These come from "Owner decisions, round 2" and its "Mechanical fixes (AUTO)" in `behavior/TARGET.md`.

| Decision or fix | What changed | Files |
|---|---|---|
| 11. Re-implement on a ready PR | `pr` reuses the PR for the stored branch. A ready PR gets `gh pr ready --undo` and a comment (label removal dropped in round 3). Factory's draft check runs after. | `feature_draft_pr.md`, `feature_headless_contract.md` |
| 12. No gate retry | No flaky status, no retry rule. Gate exits 1, 3 and 4 pass through and map to `failed` or `needs-input`. | `feature_draft_pr.md`, `feature_headless_contract.md` |
| 13. `humanAttention` in the block | Build runs the gate with `--base origin/<base>` and copies `humanAttention` and `head_sha` into the `factory:build-evidence` block. `pr-lint` checks both. One block name everywhere. | `feature_draft_pr.md`, `feature_headless_contract.md`, `feature_invocation_wiring.md`, `README.md` |
| Allow-lists | Replaced in round 3: build cites the guardrails `headless` profile and keeps no list. `build.mjs` pushes and runs `gh pr edit` and `gh run view` inside node. | `feature_invocation_wiring.md`, `feature_headless_contract.md`, `feature_build_driver.md` |
| Run folder | `<repo>/.tmp/factory/<n>/implement/`, outside the worktree, in the driver and the headless contract. Exit 2 when neither `--run-dir` nor `--issue` is given. | `feature_build_driver.md`, `feature_headless_contract.md`, `feature_invocation_wiring.md` |
| Exit 4 and the label rule | Exit 4 maps to `failed`. Factory may add `needs-input` so a person re-runs. The rule itself lives in the factory CLI conventions file. | `feature_headless_contract.md` |
| `pr` refuses a dirty tree | Added to the refusal table (exit code changed in round 3). | `feature_draft_pr.md` |
| Exit 2 versus 3 | Main branch and primary checkout in `init` are 3. Dirty tree and wrong branch moved to 3 in round 3. | `feature_build_driver.md`, `feature_draft_pr.md` |
| `gate.beforeDraftPr` | Build reads the gate name from config. | `feature_draft_pr.md`, `feature_validate_and_review_build.md`, `feature_invocation_wiring.md` |
| Stale phrase in `verify` header | "guardrails full tier" deleted. | `feature_validate_and_review_build.md` |
| Source-tag table | One copy, in the decision log spec. It keeps the `user` and `code` rows, marked unverified, confirm with design. | `feature_decision_log.md` |

## Round 3 decisions

These come from `behavior/TARGET.md` (the current-state contract) and "Review 3" in `behavior/REVIEW.md`.

| Change | What changed | Files |
|---|---|---|
| 1. Exit codes | One table. A dirty tree, wrong branch, main branch, primary checkout and missing prerequisite are exit 3 with a `needs-input` result that names the fix. Exit 2 only for bad arguments or an invalid file. Build writes `run-result.json` for exit 1, 3 and 4. | `feature_build_driver.md`, `feature_draft_pr.md`, `feature_headless_contract.md`, `feature_invocation_wiring.md`, `README.md` |
| 2. `failure_kind` | `run-result/1` gets `failure_kind` (`code` or `environment`, required when `failed`). Exit 1 is `code`. Exit 4 is `environment`. The gate pass-through tables show it. A failed result without it is invalid. | `feature_headless_contract.md`, `feature_draft_pr.md`, `feature_build_driver.md`, `README.md` |
| 3. Headless allow and deny | Build keeps no list. The allow and deny text, the pattern table and the force-push scenarios are replaced by a citation of the guardrails `headless` profile (`GUARDRAILS_PROFILE=headless`). A scenario keeps that `build.mjs` pushes and runs `gh pr create`, `gh pr edit` and `gh run view` inside node, with no `--force`. | `feature_invocation_wiring.md`, `feature_headless_contract.md`, `feature_build_driver.md`, `README.md` |
| 4. Labels | Build no longer removes `needs-peer-review` and writes no label. It keeps `gh pr ready --undo` and the comment. Factory clears labels at `implement --rebuild`. | `feature_draft_pr.md`, `feature_headless_contract.md` |
| 5a. Count fix | "Three things only" is now "four things only" (four rows). | `feature_validate_and_review_build.md` |
| 5b. AI-judged scenarios | Each carries `Runs: AI (not testable by script)` and a checklist. | `feature_validate_and_review_build.md`, `feature_run_build_tasks.md`, `feature_technical_task_list.md` |
| 5c. `gate` key | `init` requires `gate.test` only when `guardrails.json` defines a `tests` check. | `feature_build_driver.md` |
| 5d. `head_sha` source | Factory compares the `head_sha` in the evidence block, not in `run-result.json`. | `feature_headless_contract.md`, `README.md` |

Answered and removed from the open questions: where the dirty-tree exit code sits (exit 3), one shared headless list (guardrails owns it), and the exit-code field in `run-result/1` (`failure_kind`).

## Where I interpreted or went beyond TARGET.md

All DECIDED unless marked. Items 7, 11 and 16 were changed by owner decisions 7, 5 and 2 above. Item 3 now follows decision 4.

1. **One skill, two agents, one script.** TARGET.md gives the process, not the shape. I chose this shape from the "deterministic first" rule.
2. **Run folder default** is `<repo>/.tmp/factory/<n>/implement/`, outside the tree. Factory passes `--run-dir`. (Changed in round 2.)
   - A dirty worktree is exit 3 now (see Round 3 decisions).
3. **Artifacts are not committed.** The evidence rides inside the PR body as a machine block so factory review can read it with no shared disk.
4. **The implementer has no model override.** I removed Haiku-first. The old reason was cost.
5. **Planning and grounding merged.** I removed `grounding.md`. The old Haiku builder needed it because it was barred from exploring.
6. **Test file detection** uses default globs, overridable in `guardrails.json`. The key name is not in the guardrails spec yet. OPEN.
7. **TDD exempt mode.** Replaced by owner decision 7: three reasons, a script check, shown in the PR.
8. **AC ids by row order** because the contract gives none.
9. **Retry numbers** (3 task attempts, 2 challenge rounds, 2 CI rounds, 30 minute CI wait, 12 task warning, 6000 character body limit, 3 sentence summary, 5 review items) are my defaults. They are not from the brief.
10. **Blocked task ends the run.** The old skill moved on.
11. **Guardrails absent** is now exit 3 (owner decision 5). Hooks inactive also gives `needs-input`.
12. **Draft PR body shape**, the cut list, and the machine block.
13. **Source mapping** from the design contract's five values to the three log values.
14. **One run, one repo.** The old step 1 handled several repos.
15. **Process choices are not logged.** Only product and technical rulings go in the decision log.
16. **Build waits for CI.** Confirmed by owner decision 2. Factory does not wait again.
17. **Decision log spec kept in `build/`.** The kit has no folder. Location OPEN.

## Contradictions and duplicates found

Inside build (old):
- Builder said "run the full suite" in RED and GREEN while its validation was the scoped quick script.
- `validate-medium.sh` ran twice per task (skill and commit hook).
- Step 7 discarded the failed attempt before step 8 diagnosed it.
- Re-split pointed at a skill with no re-split mode.
- `ticket-update.md` and the decision log carried the same ticket delta.
- `report-build-summary` counted loop-backs by minute timestamps.
- `pr-auditor` re-ran commands in a detached worktree. `validate-and-review-build` had already run them, and CI would run them again.
- Constitution check ran at the start of six skills.

With guardrails:
- Build hooks and validate scripts duplicate guardrails' three tiers. Both hook sets would run in one repo.
- Build constitution versus guardrails ladder.
- Guardrails' guard asks a person on a protected edit. Headless builds have no person.
- Guardrails' guard denies `--no-verify`. Build never uses it.

With factory:
- Factory's example command names six build skills with no prefix and gives `pr-auditor` no inputs.
- Factory's worker wrote its own `decision-log.md`.
- Factory `ci-gate` waited for CI, finisher did not. TARGET.md puts CI green inside `implement`.
- `result.json` `blocked` versus the new label `needs-input`.
- Factory creates the worktree and so did build step 1.
- Factory `review` walkthrough versus `minimal-reviewer` and `pr-auditor`.

With design:
- Contract `Source` has `code` and `AI-inferred`, the log has `inferred-from-code`. Fixed by the mapping table.
- Contract table has no AC ids.
- The contract is copied byte for byte into two plugins.
- Design writes `followup-questions.md`. The new board model uses `needs-input`, so that file may be unneeded.

## Questions for the owner

Answered and removed: the spec file location (decision 4), TDD exempt tasks (decision 7), guardrails absent (decision 5), `needs-refine` marker (decision 8, none), reuse or new PR after a send-back (decision 11, reuse), gate result on another machine (decision 13, the evidence block).

Still open:

1. Multi-repo specs: one card per repo (my choice), or one build covering several repos?
2. Do you want Haiku back for cheap tasks? I removed it. Is cost data available?
3. Where do the decision log script and the one copy of the design contract live (a new kit plugin, or engineering design)?
4. When a challenger "ask" finding comes up, is `needs-input` right, or should it send the card back to refine?
5. Should the challenger also call the built-in `code-review` skill as a second opinion?
6. Where should full artifacts (evidence, challenge, verify) persist for review on another machine? Today only the evidence block rides in the PR body.
7. Are my numeric defaults acceptable (item 9 of the section above)? The headless implement timeout is now 150 minutes.
8. What is the `guardrails.json` key for test-file globs and exempt-file globs?
9. What are the design contract's exact old source values? TARGET.md lists five (`spec`, `engineer`, `inferred`, `AI-inferred`, `unknown`). The old contract text showed `user` and `code`. The mapping table holds all of them.

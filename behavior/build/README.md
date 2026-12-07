# engineering-build: target behavior specs

These files describe the target design of engineering build, not the behavior of `plugins/engineering-build` 3.6.2. The old plugin is vibe-coded and will be cleared out. The target comes from `behavior/TARGET.md`. What happened to each old file, and every call I made that the brief did not make, is in `CHANGES.md`.

Build takes the technical spec from engineering design and builds it with red/green TDD. It challenges the build for minimalism and spec adherence, with proof that every acceptance criterion (AC) is met. It opens a draft PR that a reviewer can read in minutes, and it waits for CI. A Node script, `build.mjs`, owns every gate. AI works only where judgment is needed: planning, writing code, and challenging the result.

What build no longer owns: hooks and validation scripts (guardrails), the constitution (guardrails), the human PR walkthrough (factory `review`), the worktree and the board (factory), and the decision log protocol (shared kit).

## Pipeline

| # | Step | Kind | Consumes | Produces |
|---|---|---|---|---|
| in | factory `refine` and `implement` | other plugin | design output on the issue | run folder with `engineering-design.md`, `decision-log.md`, the product spec text, and a branch name |
| 1 | `build.mjs init` | script | `--spec`, `--product-spec`, `--branch`, worktree, `guardrails.json` | `tasks.json` with ACs, seeded decision log. Exit 3 if no `guardrails.json` |
| 2 | plan | AI, then `plan-check` script | spec, decision log, code | `tasks.json` tasks (small, each with ACs and files) |
| 3 | per task: `implementer` agent with `red`, `green`, `commit` | AI inside script gates | one task | a failing-test record, a passing record, one commit per task. Medium tier runs only in the commit hook |
| 4 | `build.mjs verify` | script | the commits | `verify.json` (suite at HEAD, scope check), `evidence.json` |
| 5 | `challenger` agent, then `challenge-apply` | AI, then script | design spec, product spec, diff, evidence, ladder | `challenge.json`, new tasks or questions (max 2 rounds) |
| 6 | `build.mjs pr-fields`, `pr-lint`, `pr` | AI writes two fields, scripts do the rest | evidence, decision log, clean tree | the gate named by `gate.beforeDraftPr` (`full` by default, run with `--base origin/<base>`), then a draft PR (or a ready PR sent back to draft) with a signal-first body and the `factory:build-evidence` block that carries `head_sha` and `humanAttention` |
| 7 | `build.mjs ci-wait` | script | the PR | CI green, or fix tasks (max 2 rounds), or needs-input |
| out | `run-result.json` (`run-result/1`) and exit code | script | everything | `done`, `failed` or `done`, `failed` (with `failure_kind`) or `needs-input` for factory |

Steps 3 to 5 repeat as needed. Every AI step has a script check behind it. Factory uploads the changed decision log back to the issue after the run. Build commits no design file.

## Call graph

```mermaid
flowchart TD
  FI["factory:implement"] -->|worktree, branch, run folder, spec paths, --headless| SK["skill build"]
  SK --> INIT["build.mjs init"]
  SK --> PLAN["plan (AI) + plan-check"]
  SK -->|per task| IMP["agent implementer"]
  IMP -->|red / green| DRV["build.mjs gates"]
  SK -->|commit| DRV
  DRV -->|git commit| HUSKY["guardrails husky hook (medium)"]
  SK --> VER["build.mjs verify"]
  SK --> CH["agent challenger"]
  CH -->|challenge-write| DRV
  DRV -->|findings become tasks| SK
  SK --> PRS["pr-fields (AI) + pr-lint + pr"]
  PRS -->|gate beforeDraftPr --json --out --base origin/base| GRD["guardrails gate (full by default)"]
  PRS -->|git push, gh pr create or gh pr ready --undo| GH[(draft PR)]
  SK --> CI["ci-wait"]
  CI --> GH
  SK -->|run-result.json, exit code| FI
  HP["guardrails headless profile"] -.->|allow and deny for the AI| SK
  LOG["decision-log.mjs (kit)"] <--> SK
  FR["factory:review"] -.reads evidence block.-> GH
```

The full wiring, frontmatter and tool grants are in `feature_invocation_wiring.md`.

## Feature files

| File | Disposition | Scenarios | Summary |
|---|---|---:|---|
| `feature_build_driver.md` | NEW | 31 | `build.mjs`: shared exit codes (dirty tree, wrong branch and missing prerequisite are exit 3), a result file for exit 1, 3 and 4, run folder `<repo>/.tmp/factory/<n>/implement/`, branch check, init and ready gate (`gate.test` required only with a `tests` check), ledger, commit per task, no force push. |
| `feature_rgr_gate.md` | NEW | 18 | `red` and `green`: a failing test must be seen before code, a changed test needs a retest, three exempt reasons checked against the diff. |
| `feature_ac_traceability.md` | NEW | 11 | AC to test to commit proof, `evidence.json`, `trace --check`. |
| `feature_technical_task_list.md` | REWRITE | 9 | The plan step: AI writes tasks, `plan-check` checks them. Replaces grounding and the old task list. |
| `feature_run_build_tasks.md` | REWRITE | 11 | The task loop, the `implementer` agent, failure handling, retry ceiling, split. |
| `feature_validate_and_review_build.md` | REWRITE | 18 | `verify` script, scope check, the `challenger` agent (design spec and product spec), challenge rounds. |
| `feature_draft_pr.md` | NEW | 32 | PR body shape, cut list, `pr-lint`, the gate before the draft PR (gate exits pass through with `failure_kind`), reuse of a ready PR (`gh pr ready --undo` and a comment, no label), dirty-tree refusal (exit 3), `factory:build-evidence` block, CI wait. |
| `feature_headless_contract.md` | NEW | 26 | Inputs, the `run-result/1` file with `failure_kind`, exit codes, what makes `needs-input` for factory, factory's one cheap check, a citation of the guardrails headless profile. |
| `feature_decision_log.md` | REWRITE | 17 | Shared kit protocol with source `spec`, `engineer` or `inferred-from-code`, mapping table, run-folder copy. |
| `feature_engineering_design_input_contract.md` | REWRITE | 10 | The design to build contract, checked by script, plus the product spec input. |
| `feature_invocation_wiring.md` | REWRITE | 17 | One skill, two agents, one driver, no hooks, declared dependencies, a citation of the guardrails headless profile (build keeps no allow or deny list). |

Total: 11 feature files, 200 scenarios (old: 18 files, 285 scenarios). Counts are lines that contain the word Scenario. The scenarios are target requirements. None are observed behavior, so none carry `# Source:` lines. Each has a `# Target:` line. Items carried from the old files are named in each file's header. Scenarios marked `Runs: AI (not testable by script)` carry a review checklist.

## Used by factory

`factory:implement` makes the worktree and the branch, downloads the design files and decision log from the issue into the run folder, runs `engineering-build:build --headless` and reads `run-result.json` (schema `run-result/1`). Build ends `done` (tests pass, gate passed, draft PR open, CI green), `failed`, or `needs-input`. A `failed` result carries `failure_kind`: `code` (exit 1) or `environment` (exit 4). Gate exit codes 1, 3 and 4 pass through build unchanged. Build owns the CI wait. Factory then makes one cheap check with `gh` (PR exists, is a draft, CI green, the evidence block `head_sha` matches the PR head) and does not re-run tests. Factory does every board and label write, including clearing labels at `implement --rebuild`. Factory `review` reads the `factory:build-evidence` block in the PR body, which holds `head_sha` and `humanAttention`. The run folder is `<repo>/.tmp/factory/<n>/implement/`, outside the worktree. Build keeps no allow or deny list. The guardrails `headless` profile (factory sets `GUARDRAILS_PROFILE=headless`) decides what the AI may run, and only `build.mjs` pushes. See `feature_headless_contract.md`.

Exit codes follow the table in `behavior/TARGET.md` for every plugin script: 0 ok, 1 failed, 2 bad arguments or an invalid file, 3 a person must act (a dirty tree, wrong branch and missing prerequisite included), 4 environment or external failure. Build writes `run-result.json` for exit 1, 3 and 4.

## Cross-plugin overlaps found

| With | Overlap | Resolution in this spec |
|---|---|---|
| guardrails | build hooks and `validate-{quick,medium,full}.sh` duplicate guardrails' tiers | Build keeps none. Medium runs only in the commit hook. Build runs the `gate.beforeDraftPr` gate (default `full`) once before the draft PR. The test command is the `gate` key of `guardrails.json`. Guardrails is a declared dependency. |
| guardrails | build constitution and guardrails ladder | Build reads the ladder. No copy. |
| guardrails | guard asks a person before a protected edit, and a headless run has no person | The implementer asks through `needs-input`. |
| factory | worktree made by build step 1 and by `factory:implement` | Factory makes it. |
| factory | `ci-gate` waited for CI and build stopped at PR-open | Build waits. The `implement` command ends with CI green. |
| factory | worker `decision-log.md` with a different format | Removed. See `feature_decision_log.md`. |
| factory | `result.json` `blocked` versus label `needs-input` | One shared `run-result.json` (`run-result/1`) with `needs-input`. |
| factory review | `pr-auditor` and `minimal-reviewer` versus the walkthrough | Both deleted. Build supplies `evidence.json`. |
| design | contract `Source` has more values than the log | Mapping table in `feature_decision_log.md`. `unknown` stops build with exit 3. |
| factory | design files and decision log committed to a branch | They live on the issue. Factory downloads them to the run folder. Build never commits them. |
| design | contract copy in two plugins | One copy in the kit. |

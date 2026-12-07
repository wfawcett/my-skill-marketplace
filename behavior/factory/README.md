# factory: target behavior

These files describe the target `factory` plugin from `behavior/TARGET.md`, not today's code. The old plugin (0.5.1) is vibe-coded and will be cleared out. Every old file has a disposition in [CHANGES.md](CHANGES.md).

The factory turns a spec into a PR with little human attention. A GitHub Project board holds the state: six stages (`Backlog`, `Ready`, `Implement`, `Review`, `Validate`, `Done`) plus six labels (`needs-input`, `needs-approval`, `needs-driver-review`, `needs-peer-review`, `bug`, `baseline-approved`). Factory install creates the five issue labels. Guardrails install creates `baseline-approved`. A card has at most one `needs-*` label. `baseline-approved` lives on PRs. Eight level 1 (L1) commands move a card: `import`, `refine`, `approve`, `implement`, `review` (driver and peer), `merge`, `validate`. A script does every board, label, PR and file write. The AI runs only where judgment is needed: the Jira read in `import`, engineering design in `refine`, engineering build in `implement`, the PR walkthrough in `review`, agentic validation, and the walk through `audit`. Levels L2 to L4 are open. They call the same commands.

Every headless run writes one result file, `run-result.json`, with schema `run-result/1`. A failed result carries `failure_kind` (`code` exits 1, `environment` exits 4). Every script uses one exit-code table: 0 ok, 1 failed, 2 usage or config, 3 a person must act, 4 environment or external.

Each scenario has a `# Runs:` line that says `script`, `AI`, `AI (headless)` or `AI (not testable by script)`. Each scenario has a `# Target:` or `# Carried from:` line. Each feature ends with `## Changes from current`. Features with undecided points have an `## Open questions` section.

## Feature files

| File | Scenarios | Kind | Summary |
|---|---:|---|---|
| [feature_board_model.md](feature_board_model.md) | 10 | New | Six stages, legal-move table, re-read before write, audit comment on every move. |
| [feature_label_rules.md](feature_label_rules.md) | 11 | New | Six labels, one `needs-*` at a time, who sets and clears each. |
| [feature_script_cli_conventions.md](feature_script_cli_conventions.md) | 13 | Rewrite | One CLI, key or number argument, the one exit-code table, comment markers, comment split, paging. |
| [feature_config_loading.md](feature_config_loading.md) | 11 | Rewrite | `factory.json`, validation of every key, defaults including the audit thresholds. |
| [feature_headless_run.md](feature_headless_run.md) | 13 | New | The one function that starts `claude -p`, the `run-result/1` schema, `failure_kind`, the `GUARDRAILS_PROFILE=headless` launch (no factory allow or deny list), three timeouts, verdicts. |
| [feature_cmd_import.md](feature_cmd_import.md) | 9 | New | L1 1: Jira ticket to GitHub issue in Backlog. Script plus an AI read through `jira-reader`. |
| [feature_cmd_refine.md](feature_cmd_refine.md) | 16 | New | L1 2: branch name, fresh worktree, headless design, design files posted on the issue, `needs-approval` or `needs-input`. |
| [feature_cmd_approve.md](feature_cmd_approve.md) | 5 | New | L1 3: clear label, Backlog to Ready. Script only. |
| [feature_cmd_implement.md](feature_cmd_implement.md) | 15 | New | L1 4: download design files, headless build, one cheap check, build evidence matches PR head, `--rebuild` for a card in Review. |
| [feature_cmd_review_driver.md](feature_cmd_review_driver.md) | 16 | New | L1 5: mode choice by label, driver walkthrough checklist, approve or changes, peer changes. |
| [feature_cmd_review_peer.md](feature_cmd_review_peer.md) | 8 | New | L1 6: peer approves on GitHub, or sets `needs-driver-review` with comments. |
| [feature_cmd_merge.md](feature_cmd_merge.md) | 7 | New | L1 7: checks, squash merge, move to Validate, notices a merge by hand. Script only. |
| [feature_cmd_validate.md](feature_cmd_validate.md) | 10 | Rewrite | L1 8: agentic or manual, pass to Done, fail files a `bug` issue. |
| [feature_audit.md](feature_audit.md) | 9 | New | Ranked board health list with a waiting-by-design table. Script finds, AI walks. |
| [feature_setup_install.md](feature_setup_install.md) | 16 | Rewrite | `install`: factory plan plus guardrails plan, one consent, apply, self-test. |
| [feature_invocation_wiring.md](feature_invocation_wiring.md) | 11 | Rewrite | Frontmatter, call graph, dependencies. |
| [feature_l2_plus_candidates.md](feature_l2_plus_candidates.md) | 0 | List | Old watcher behavior marked `candidate for L2+` or `drop`. L2 to L4 are open. |
| **Total** | **180** | 17 files | Counts are lines that contain the word Scenario. |

Old: 14 files, 160 scenarios. Deleted: 9. Rewritten: 5 (one of them, `validate_card`, was renamed to `feature_cmd_validate.md` and is counted only here, not as deleted). New: 12 (including the candidates list). 9 + 5 = 14 old files. 5 + 12 = 17 files now. See CHANGES.md.

## Call graph (target)

```mermaid
flowchart TD
  person([Person])
  person --> import["import"] & refine["refine"] & approve["approve"] & implement["implement"] & review["review"] & merge["merge"] & validate["validate"] & audit["audit"] & install["install"]
  import & refine & approve & implement & review & merge & validate & audit & install --> cli["factory.mjs + lib"]
  cli --> cfg[("factory.json")]
  import -->|"AI read step"| jr["atlassian-worker:jira-reader"]
  jr --> jira[(Atlassian MCP)]
  cli --> gh[(gh: board, issues, PRs, labels, issue comments)]
  cli --> git[(git worktrees)]
  refine -->|"script starts headless AI"| design["engineering-design skills"]
  implement -->|"script starts headless AI"| build["engineering-build:build"]
  build -->|"runs the gate"| guard["guardrails gate"]
  guard -->|"humanAttention and head_sha in factory:build-evidence"| implement
  install -->|"plan, consent, apply"| ginst["guardrails install"]
  review -.->|"AI walkthrough between two script calls"| cli
  validate -.->|"AI agent only if agentic"| agent["validation agent"]
  design & build --> dlog[("shared decision log")]
  refine -->|"posts design and log"| gh
  implement -->|"downloads design and log, uploads the new log"| gh
```

Board flow:

```mermaid
stateDiagram-v2
  [*] --> Backlog: import
  Backlog --> Backlog: refine (needs-approval or needs-input)
  Backlog --> Ready: approve
  Ready --> Implement: implement starts
  Implement --> Review: implement done, needs-driver-review
  Implement --> Implement: implement failed, needs-input
  Review --> Review: review driver approve, needs-peer-review
  Review --> Backlog: review driver changes, spec updated
  Review --> Review: review peer approve (no label)
  Review --> Review: review peer changes, needs-driver-review
  Review --> Validate: merge (also a PR merged by hand)
  Validate --> Done: validate pass or fail
  Done --> [*]
```

Full wiring with prompts, skills and frontmatter is in [feature_invocation_wiring.md](feature_invocation_wiring.md).

## Dependencies

- **engineering-design:** `refine` runs it headless. It supplies `retrofit-spec`, `draft-clarification-questions` and `verify-spec-against-code`. Declared in `plugin.json` (before: undeclared). The contract that crosses to build is `engineering-design.md` plus the decision log, posted on the issue as marker comments. Nothing is committed to a branch.
- **engineering-build:** `implement` runs `engineering-build:build --headless`. Declared (before: undeclared). Build writes `run-result.json`, runs `gate full`, opens the draft PR, waits for CI and puts the `factory:build-evidence` block in the PR body. Build keeps no hooks and no `validate-*.sh` tiers.
- **guardrails:** a declared dependency. `implement` stops with exit 3 and `needs-input` ("run /guardrails:install") when the repo has no `guardrails.json`. Build runs the gate and copies `humanAttention` and `head_sha` into the `factory:build-evidence` block of the PR body. `implement` checks the block `head_sha` against the PR head. `review` reads `humanAttention` from the block, not from a file. `factory:install` runs the guardrails install plan, consent and apply, and only checks that `baseline-approved` exists. Hooks stay in guardrails.
- **atlassian-worker:** a declared dependency again. `import` dispatches `atlassian-worker:jira-reader` to read the ticket through the Atlassian MCP. With the MCP not connected, `import` exits 4 and changes nothing.
- **Decision log:** one shared protocol owned by the engineering kit. Every entry has a source of `spec`, `engineer` or `inferred-from-code`. Refine posts the log on the issue. Implement downloads it and uploads the new version after build.
- **Runtime tools:** `node`, `gh` (with the `project` scope), `git`, `claude` on PATH.

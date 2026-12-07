# guardrails: target behavior specs

These files describe what `guardrails` should do after the rebuild. They are not a description of plugin 0.1.0. The old behavior and its bugs are listed in [CHANGES.md](CHANGES.md), which also records every decision made without the owner. The design brief is [../TARGET.md](../TARGET.md).

**Role.** Guardrails is where the team defines what good looks like, and where hooks enforce it. It owns every edit, commit and push hook in the pipeline, and the minimalism ladder. Engineering build reads the definition and runs the gate once before the draft PR. Factory only compares the `head_sha` in the PR block `factory:build-evidence`. Neither keeps checks, hooks or a ladder of its own. Guardrails is a declared dependency of both. Exit codes follow the one table in [../TARGET.md](../TARGET.md).

**Shape.** One command (`/guardrails:install`), one bundled runner (`guardrails.mjs`) with subcommands, and a `hooks.json`. Every step that can be a script is a script with exit codes and tests. The AI explains the install plan and asks a few questions. It does nothing else in this plugin.

## Feature files

Counts are scenarios (outlines count once). The old plugin had 17 feature files and 250 scenarios. Counts are from `grep -c "^  Scenario"`.

| File | Scenarios | Status | What it covers |
|---|---:|---|---|
| [feature_definition_of_good.md](feature_definition_of_good.md) | 28 | NEW | `guardrails.json` schema: checks, builtin catalog, protected paths, suppressions, ladder, standards, `gate` (test command and tiers), `headless` (allow, deny and a `cases` table for headless AI runs), optional `structure`. The one source of truth. |
| [feature_green_gate_contract.md](feature_green_gate_contract.md) | 22 | NEW | `gate <tier>`: which tier runs when, exit codes (TARGET.md table), JSON result with `head_sha`, humanAttention (filled with `--base`), no retry and no flaky status, baseline ratchet and the `baseline-approved` CI check. The contract with build and factory. |
| [feature_hooks_ownership.md](feature_hooks_ownership.md) | 14 | NEW | Guardrails owns all hooks: plugin Claude hooks, git hooks, CI, migration with build hooks, doctor, uninstall. |
| [feature_install_script.md](feature_install_script.md) | 23 | NEW | `install --plan` / `--apply`: detection, catalog, linter, vendoring, apply order, idempotence, the `baseline-approved` label (created on every apply), the call from `factory:install`. |
| [feature_install_command.md](feature_install_command.md) | 11 | REWRITE | `/guardrails:install` as a thin prompt over the script. |
| [feature_run_checks.md](feature_run_checks.md) | 16 | REWRITE | Runner engine: arguments, tier selection, spawn, timeouts, files from git, baseline. |
| [feature_guard.md](feature_guard.md) | 24 | REWRITE | PreToolUse guard: parsed shell commands, bypass denies, protected paths, fail closed, the headless profile (only with `GUARDRAILS_PROFILE=headless`). |
| [feature_post_edit_hook.md](feature_post_edit_hook.md) | 11 | REWRITE | PostToolUse quick tier on the edited files, loud when guardrails are broken. |
| [feature_no_suppressions_check.md](feature_no_suppressions_check.md) | 11 | REWRITE | Builtin check on by default: tokenizer-based, ratchet that only shrinks. |
| [feature_structure_check.md](feature_structure_check.md) | 18 | REWRITE (restored) | Optional builtin check, off by default: team-written rules for allowed top-level folders and placement by file kind. |
| [feature_invocation_wiring.md](feature_invocation_wiring.md) | 11 | REWRITE | Pieces, subcommands, cross-plugin edges, call graph, headless profile owner. |
| **Total** | **189** | | 11 files (4 new, 7 rewritten, 10 deleted) |

Deleted files (see CHANGES.md for reasons): project_detection, profile_js, config_loading, husky_install, claude_settings, vendor_scripts, ladder, file_selection_and_globs, tool_templates, language_server. The old structure feature is rewritten, not deleted.

## End-to-end flow

1. **Install the plugin** (`claude plugin install guardrails@chg-engineering --scope project`). The plugin brings the command and `hooks.json`. The guard's built-in rules (protected paths, hook-bypass denies) work at once, even before the repo is set up. The gate does not: with no `guardrails.json` it exits 3 and says "run /guardrails:install".
2. **Run `/guardrails:install`** (or let `factory:install` call the same install script inside its own single consent). Claude runs `install --plan --json` and explains the plan. The script has already decided the repo root, the package manager, the linter, the checks and the files to write. It writes nothing in this step.
3. **Answer a few questions.** Linter (only if the repo has none), tier changes, what to do with each check that fails today, CI workflow, and a warning if other plugins' hooks exist. One "Apply this plan?" follows.
4. **Apply.** `install --apply --plan-hash <hash>` runs the steps in a fixed order: dependencies, tool config from each tool's own `init`, the vendored runner, `guardrails.json`, a run of every check, a full gate, and only then the git hooks and CI workflow. It also creates the PR label `baseline-approved` on every apply, with or without CI or a baseline (only guardrails install creates it; `factory:install` only checks it exists, after the apply step finishes). It writes the default `headless` section into `guardrails.json`. The apply writes no `.claude/settings.json`. Then `doctor`. A re-run changes nothing.
5. **Edit time.** Claude calls Edit. The guard (PreToolUse) is silent on normal files, asks on protected ones, and denies hook-bypass commands. After the edit, the quick tier runs on the edited files. A failure, a missing tool, a bad config or a timeout comes back as context. The edit is never undone.
6. **Session start.** A SessionStart hook prints the ladder, the team standards and the never-loosen rule from `guardrails.json`. Nothing is written to CLAUDE.md.
7. **Build.** Engineering build reads `guardrails show --json` for the ladder, standards and the test command (`gate.test`). Each task commit runs the git pre-commit hook, which is the medium tier. Build never calls `gate medium` per task or at all.
8. **Before the draft PR.** Build reads `gate.beforeDraftPr` (default `full`) and runs `gate <tier> --json --out <run folder>/guardrails-result.json --base origin/<base>`. It always passes `--base`, so `humanAttention` is filled. A non-zero exit stops build before it opens a PR, and exits 1, 3 and 4 pass through unchanged. Build refuses to call the gate on a dirty tree (exit 3 in build; guardrails writes `head_sha: "dirty"` for a dirty tree), copies `humanAttention` and `head_sha` into the PR block `factory:build-evidence`, and factory `implement` checks that the block `head_sha` equals the PR head sha. Factory does not run the gate. The pre-push hook and CI run the full gate. CI also fails a PR that grows the baseline unless it has the `baseline-approved` label.
8a. **Headless runs.** Factory starts a headless run with `GUARDRAILS_PROFILE=headless`. The guard then applies the `headless` section of `guardrails.json`: allow patterns, deny patterns (deny wins) and a `cases` table that `doctor` checks. Factory and build cite this section and keep no allow or deny list. Normal sessions keep the normal guard rules.
9. **Review.** The `humanAttention` list (protected files changed, baseline grew) is the first thing factory review shows the driver. Review reads it from the PR block `factory:build-evidence`, not from the file. `guardrails-result.json` is optional for review.

## Call graph

```mermaid
flowchart TD
  CMD["/guardrails:install"] -->|install --plan, --apply| RUN["guardrails.mjs (bundled runner)"]
  HJ["hooks/hooks.json"] -->|hook guard, post-edit, session-context| RUN
  RUN -.reads.-> GJ[("guardrails.json")]
  RUN -.reads.-> BL[(".guardrails/baseline.json")]
  RUN -->|writes| VR["scripts/guardrails/guardrails.mjs (vendored copy)"]
  RUN -->|writes marker blocks| GH[(".husky / .githooks")]
  RUN -->|optional| CI["CI workflow"]
  RUN -->|spawn argv| TOOLS["biome, tsc, knip, secretlint, tests, audit"]
  GIT["git commit / push"] --> GH -->|gate medium / full| VR
  CI -->|gate full --base origin/main| VR
  EB["engineering build"] -->|show --json| RUN
  EB -->|commit hook runs medium| GH
  EB -->|gate beforeDraftPr tier --json --out --base origin/base, once before draft PR| VR
  VR -->|writes, optional| RES[("guardrails-result.json")]
  EB -->|copies humanAttention and head_sha| EV[("PR block factory:build-evidence")]
  FI["factory implement"] -.reads head_sha.-> EV
  FR["factory review"] -.reads humanAttention.-> EV
  FINST["factory:install"] -->|install --plan, --apply| RUN
```

The detailed graph, subcommand table and edge table are in [feature_invocation_wiring.md](feature_invocation_wiring.md).

## The five most important observed issues, and where the target fixes them

| # | Old issue | Fixed in |
|---|---|---|
| 1 | Guard is easy to get around (`-n`, `hooksPath`, `baseline`, `sed -E -i`, `2>`, `node -e`, unprotected `settings.local.json` and `package.json`, missing config turns it all off) | [feature_guard.md](feature_guard.md), [feature_definition_of_good.md](feature_definition_of_good.md), gate backstop in [feature_green_gate_contract.md](feature_green_gate_contract.md) |
| 2 | Failures go silent (exit 3 in the post-edit hook, corrupt baseline, `--only` typo, advisory not-ready) | [feature_post_edit_hook.md](feature_post_edit_hook.md), [feature_run_checks.md](feature_run_checks.md), [feature_green_gate_contract.md](feature_green_gate_contract.md) |
| 3 | Hard-coded paths break options (`--to`, sub-folder husky, `--pm` never passed, no uninstall) | [feature_install_script.md](feature_install_script.md), [feature_hooks_ownership.md](feature_hooks_ownership.md) |
| 4 | Install is prose, not code | [feature_install_script.md](feature_install_script.md), [feature_install_command.md](feature_install_command.md) |
| 5 | Imprecise matchers (comment regex, structure inference, git-mode listing, POSIX quoting) | [feature_no_suppressions_check.md](feature_no_suppressions_check.md), [feature_guard.md](feature_guard.md), [feature_run_checks.md](feature_run_checks.md); structure inference is deleted; the structure check returns as an optional check with team-written rules in [feature_structure_check.md](feature_structure_check.md) |

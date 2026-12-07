# Feature: Green gate contract (guardrails to build and factory)

Target behavior. This is a new file. It defines the one interface that engineering build and factory use. They call `guardrails gate`. They do not run the checks themselves, and they do not keep their own validate scripts.

The gate is a command: `node scripts/guardrails/guardrails.mjs gate <tier> [--json] [--out <file>] [--base <ref>] [--cwd <dir>]`. It runs the checks of that tier and every lower tier (tiers are cumulative), then prints a result. Callers use the exit code first and the JSON second.

**Exit codes** follow the one table in [../TARGET.md](../TARGET.md): 0 ok or green, 1 failed, 2 usage or config error, 3 a person must act or a tool is not ready, 4 environment or external failure (timeout, tool crash, git or gh down). This file cites the table and only says which situation maps to which code. Every failing check is exit 1. There is no retry and no `flaky` status. A team that wants retries sets them inside the check's own command.

**Who runs what.** Before it opens the draft PR, build runs the tier named by `gate.beforeDraftPr` (default `full`). The call is `gate <tier> --json --out <run folder>/guardrails-result.json --base origin/<base>`, so `humanAttention` is filled. Build copies `humanAttention` and `head_sha` into the PR block `factory:build-evidence`. Factory `implement` checks that the block `head_sha` equals the PR head sha, and stops if it does not. Factory review reads the block, not the file. The result file is optional for review. Gate exits 1, 3 and 4 pass through build unchanged. During the build, the medium tier runs only through the git pre-commit hook. Build does not call `gate medium` itself.

```gherkin
Feature: Green gate contract

  Background:
    Given a repo with a valid guardrails.json
    And the vendored runner is at "scripts/guardrails/guardrails.mjs"

  # ---------- Who calls which tier, and when ----------

  Scenario Outline: Which tier runs at which point
    # Target: new; replaces guardrails medium/full and build validate-medium/full
    Then at "<point>" the tier "<tier>" runs, started by "<starter>", and the result <effect>

    Examples:
      | point                                   | tier   | starter                                         | effect                                            |
      | after every Edit, Write or MultiEdit    | quick  | guardrails PostToolUse hook (edited file only)  | is sent to the agent as context; never blocks     |
      | before every git commit                 | medium | git pre-commit hook                             | a non-zero exit stops the commit                  |
      | before every git push                   | full   | git pre-push hook                               | a non-zero exit stops the push                    |
      | once, before the draft PR is created    | gate.beforeDraftPr (default full) | engineering build, "gate <tier> --json --out ... --base origin/<base>" | a non-zero exit stops build before it opens a PR  |
      | in CI on the PR                         | full   | the repo's CI workflow                          | a non-zero exit fails the required check          |

  Scenario: Build runs medium only through the commit hook
    # Target: OWNER-DECIDED (TARGET.md item 3); removes "build calls gate medium after each task"
    Then engineering build never runs "gate medium" itself
    And each task commit runs the pre-commit hook, which runs the medium tier
    And a failing hook stops the commit, so the task fails

  Scenario: Build and factory do not re-implement tiers
    # Target: DECIDED in TARGET.md, "Hooks belong to guardrails only"
    Then engineering build has no validate-quick, validate-medium or validate-full script
    And factory has no lint, type or test command of its own
    And build calls the gate once, with the tier from "gate.beforeDraftPr", and passes its exit code through
    And factory never runs the gate

  Scenario: Factory implement only re-reads the evidence block
    # Target: OWNER-DECIDED (TARGET.md items 3 and 13)
    Given build opened a draft PR whose body has the block "factory:build-evidence" with "head_sha" and "humanAttention"
    When factory implement checks the card
    Then it reads "head_sha" from the block
    And it compares it with the PR head sha from gh
    And when they differ, or the block is missing, the check fails with "the gate result does not match the PR head" and the card gets needs-input
    And factory never runs "gate" itself

  Scenario: Build reads gate.beforeDraftPr and always passes --base
    # Target: OWNER-DECIDED (TARGET.md item 13 and the mechanical fixes)
    Given guardrails.json has "gate.beforeDraftPr" set to a tier
    When build is about to open the draft PR
    Then it runs "gate <that tier> --json --out <run folder>/guardrails-result.json --base origin/<base>"
    And it does not hardcode "gate full"
    And a gate exit of 1, 3 or 4 is passed through build unchanged and maps to run-result "failed" (1, 4) or "needs-input" (3)
    And it copies "humanAttention" and "head_sha" into the PR block "factory:build-evidence"

  Scenario: A repo without guardrails.json stops at the gate
    # Target: OWNER-DECIDED (TARGET.md item 5)
    Given the repo has no guardrails.json
    When any caller runs "gate <tier>"
    Then the gate exits 3 with "guardrails is not installed: run /guardrails:install"
    And it runs no check
    And the caller treats exit 3 as needs-input (a person must act)
    And guardrails is a declared dependency of factory and build, so the callers never continue without it

  Scenario: The gate settings come from guardrails.json
    # Target: OWNER-DECIDED (TARGET.md item 3)
    Given guardrails.json has a "gate" key (see feature_definition_of_good.md)
    Then the test command run by the "tests" check is "gate.test", not a guess from package.json
    And the tier used at the commit hook, the push hook, and before the draft PR is read from "gate"
    And a gate with no "gate" key and a "tests" check exits 2 with "gate.test is missing"

  # ---------- Exit codes ----------

  Scenario Outline: Exit codes are fixed
    # Target: adopts the one exit-code table in TARGET.md. Old 0 (green) and 1 (failed) are unchanged. Old 3 (usage, tool not ready, timeout) is split: usage and config are now 2, tool not ready is 3, timeout is 4.
    Given the gate finishes with "<situation>"
    Then the exit code is <code>

    Examples:
      | situation                                                                 | code |
      | every check passed, or only advisory checks failed                        | 0    |
      | at least one non-advisory check failed                                    | 1    |
      | bad config, bad baseline, bad arguments, or an unknown --only id           | 2    |
      | no guardrails.json                                                        | 3    |
      | a required tool is missing and nothing failed                             | 3    |
      | a check timed out or its tool crashed (status "error"), and nothing failed or is missing | 4    |
      | git is unavailable, or the --base ref cannot be resolved                  | 4    |

  Scenario: Failure beats not-ready, and not-ready beats environment
    # Target: fixes "one missing tool hides every real failure" from feature_post_edit_hook.md
    Given one check is not ready, one times out and another fails
    Then the exit code is 1 (priority is 1, then 3, then 4)
    And the JSON lists all three checks with their own status
    Given no check fails, one is not ready and one timed out
    Then the exit code is 3

  Scenario: Advisory checks are always visible
    # Target: fixes "an advisory check that is not ready vanishes" from feature_run_checks.md
    Given an advisory check is not ready or fails
    Then it is listed in the JSON and in the text summary
    And it does not change the exit code

  # ---------- Output ----------

  Scenario: The JSON result has a versioned schema
    # Target: new
    When I run "gate full --json"
    Then stdout is exactly one JSON object with schema "guardrails-result/1"
    And it has these keys:
      | key            | meaning                                                                   |
      | schema         | the string "guardrails-result/1"                                          |
      | tier           | the tier that was asked for                                               |
      | ok             | true only when the exit code is 0                                         |
      | exitCode       | 0, 1, 2, 3 or 4                                                           |
      | repoRoot       | absolute path                                                             |
      | head_sha       | the commit the result applies to, or "dirty" when the tree has changes (build refuses to call the gate on a dirty tree: exit 3 in build) |
      | configHash     | sha256 of guardrails.json, so a caller can tell the definition changed    |
      | toolVersions   | object, tool name to the version string each check's tool reported         |
      | durationMs     | total time                                                                |
      | checks         | one entry per check that ran or was skipped                               |
      | warnings       | strings, for example "engineering-build hooks are also installed"         |
      | humanAttention | entries that a person should look at even though the gate is green        |
    And "head_sha" uses the same name as the evidence field in run-result/1

  Scenario: A dirty tree never matches a PR head
    # Target: new; makes the factory comparison safe
    Given the working tree has uncommitted changes
    When I run "gate full --json"
    Then "head_sha" is "dirty"
    And a caller that compares it with a PR head sha gets a mismatch
    And guardrails itself still runs the gate on a dirty tree (a person may want the result)
    And build refuses to call the gate on a dirty tree: a dirty tree is a refused precondition, so build exits 3 with run-result "needs-input" (TARGET.md table), and a dirty result never reaches the PR block

  Scenario: Each check entry
    # Carried from: feature_run_checks.md (JSON output); extended
    Then each entry in "checks" has "id", "status", "advisory", "exitCode", "durationMs", "outputTail" and "findings"
    And "status" is one of pass, fail, not-ready, timeout, error, skipped
    And "timeout" and "error" (the tool crashed) count toward exit 4; a check that ran and reported a problem is "fail" and counts toward exit 1
    And "findings" is an array of {"path", "line", "rule", "message"} where the check can give them
    And "outputTail" is the last 40 lines of combined output

  Scenario: Text output ends with one summary line
    # Carried from: feature_run_checks.md
    When I run "gate full" without --json
    Then the last line is "guardrails: full pass (8 checks)" or "guardrails: full fail (1 blocking, 2 advisory)" or "guardrails: full not-ready (1 not runnable)"
    And with --json there is no summary line

  Scenario: The result can be written to a file for the run folder
    # Target: new; the file is an artifact, not state
    When I run "gate full --json --out run/guardrails-result.json"
    Then the same JSON is written to that file
    And the file is not read back by guardrails
    And the file is optional for factory review: review reads the PR block "factory:build-evidence", which build fills from this file
    And the board stays the only state

  # ---------- Proof the green is real ----------

  Scenario: The gate reports protected-file changes against the base branch
    # Target: new; the backstop for guard bypasses (issue 1)
    When I run "gate full --base origin/main"
    Then the gate compares the working tree with the merge base
    And each changed path that matches a protected glob adds a "humanAttention" entry {"kind": "protected-file-changed", "path": "<path>"}
    And a changed guarded key in package.json adds the same kind with the key name
    And the exit code is unchanged by these entries

  Scenario: Factory review reads humanAttention from the PR evidence block
    # Target: OWNER-DECIDED (TARGET.md item 13); fixes "humanAttention was always empty and read from another machine"
    Given build ran the gate with "--base origin/<base>" and copied "humanAttention" and "head_sha" into the PR block "factory:build-evidence"
    Then factory review reads that block, not guardrails-result.json
    And it checks that the block "head_sha" equals the PR head sha
    And it starts its walkthrough with the "humanAttention" entries before any other part of the PR
    And a missing block is shown as "no gate result found" and the walkthrough goes on
    And "humanAttention" is only filled when the gate runs with "--base", which build always passes

  Scenario: The baseline cannot grow without a person
    # Target: new; fixes "baseline rewrites the ratchet with no ask"
    When I run "gate full --base origin/main"
    Then the gate compares ".guardrails/baseline.json" with the base branch copy
    And any increase in a count, or any new entry, adds a "humanAttention" entry {"kind": "baseline-grew"}
    And the gate exit code is unchanged by this entry (the CI check below is what fails)

  Scenario: CI fails a PR that grows the baseline unless it carries the baseline-approved label
    # Target: OWNER-DECIDED (TARGET.md item 9); the label lives on PRs
    Given the CI workflow runs on a pull request
    When it runs "node scripts/guardrails/guardrails.mjs baseline --check-ratchet origin/main" and adds "--approved" only when the pull request event lists the label "baseline-approved"
    Then without growth the step exits 0
    And with growth and no "--approved" the step exits 1 with exactly "baseline grew (<n> new or larger allowances) and the PR has no baseline-approved label. Remove the new allowances, or ask a person to add the label."
    And with growth and "--approved" the step exits 0 and prints "baseline grew (<n> new or larger allowances); baseline-approved label present"
    And when "origin/main" cannot be resolved the step exits 4 with "cannot read the base branch baseline"
    And only "guardrails install" creates the label "baseline-approved" in the repo (see feature_install_script.md); "factory:install" only checks that it exists
    And the label is never added by guardrails, factory or build

  Scenario: The gate is repeatable
    # Target: OWNER-DECIDED (TARGET.md item 12); replaces the retry-once rule. The determinism rule is stated here.
    Given the tree, guardrails.json and every tool version are unchanged
    When the gate runs twice
    Then both results have the same "checks" statuses and "findings"
    And the gate never retries a check, in any tier
    And only "durationMs" and "outputTail" timing text may differ
    And "toolVersions" is recorded so a caller can see when tool versions changed between two results

  Scenario: A team that wants retries puts them in the check's command
    # Target: OWNER-DECIDED (TARGET.md item 12)
    Given a check whose argv wraps the tool in the team's own retry script
    Then the gate runs that argv once and uses its exit code
    And the result has no "flaky" status and no "attempts" field

  # ---------- Other commands in the contract ----------

  Scenario Outline: The commands callers may use
    # Target: new
    Then "<command>" <behavior>

    Examples:
      | command                         | behavior                                                                             |
      | gate <tier> [--only id]         | runs the tier; an unknown --only id exits 2                                          |
      | gate <tier> --files a --files b | runs files-scope checks on those paths only; paths are repo-relative                 |
      | show --json                     | prints the validated config (see feature_definition_of_good.md)                       |
      | doctor --json                   | checks installation health (see feature_hooks_ownership.md)                           |
      | baseline --check-ratchet <ref> [--approved] | exits 1 when the baseline grew compared with <ref> and --approved is absent |
```

## Open questions

1. Should the result record the CI run URL when it runs in CI?

## Changes from current

- The tiers and their callers are written down once. Today guardrails has quick, medium and full, build has `validate-quick.sh`, `validate-medium.sh` and `validate-full.sh`, and the two never meet. Build now calls the guardrails gate (the tier in `gate.beforeDraftPr`, default full, once before the draft PR, with `--base origin/<base>`) and relies on the commit hook for medium.
- Factory no longer runs the gate. It compares the `head_sha` in the PR block `factory:build-evidence` with the PR head. Review reads `humanAttention` from that block. The result file is optional.
- The exit codes follow the one table in TARGET.md. The old guardrails 0, 1, 3 map to: 0 to 0, 1 to 1, old 3 usage or config to 2, old 3 tool not ready to 3, old 3 timeout to 4.
- Failure wins over not-ready, and not-ready wins over environment failures. Today not-ready wins, so one missing tool hides real failures.
- The JSON result has a schema, a config hash, tool versions and `head_sha`. Today the shape is informal.
- No retry and no `flaky` status. Every failing check is exit 1. A timeout or tool crash is exit 4. Priority stays 1, then 3, then 4.
- `humanAttention` is new. Build runs the gate with `--base`, copies it with `head_sha` into the PR block `factory:build-evidence`, and factory review reads the block.
- The CI baseline check and the `baseline-approved` label are concrete.

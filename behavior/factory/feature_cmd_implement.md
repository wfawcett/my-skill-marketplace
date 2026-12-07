# Feature: factory:implement (L1 command 4)

`factory:implement <key|n>` builds a Ready card. A script moves the card to `Implement`, makes the worktree, downloads the design files from the issue and runs engineering build headless. Build owns the tests, the guardrails gate and the CI wait. When the run ends, the script makes one cheap check: a PR exists, it is a draft, CI is green, and the `head_sha` in the `factory:build-evidence` block of the PR body equals the PR head. If all hold, it moves the card to `Review` and adds `needs-driver-review`. Otherwise it adds `needs-input` with the reason and leaves the card in `Implement`.

Implement does not re-run the tests, does not run the gate and does not wait for CI a second time.

The run folder is `<repo>/.tmp/factory/<n>/implement/`, outside the worktree. A card that is in `Review` and needs a new build is accepted only with `--rebuild`.

**Target:** behavior/TARGET.md command 4 and "Engineering build", owner decisions 1, 2, 3, 4 and 5.
**Carried from:** feature_ci_gate.md (find the PR, read checks, log excerpt of a failed check), feature_run_phase.md "In progress done waits for CI" (now build's job).

```gherkin
Feature: factory:implement

  Scenario Outline: Preconditions
    # Target: new
    # Runs: script
    Given card 12 is in <stage> with labels <labels>
    When "factory.mjs implement 12" runs
    Then the result is <result>

    Examples:
      | stage     | labels      | result                                                                     |
      | Ready     | none        | the run starts                                                             |
      | Implement | needs-input | the run starts again and clears needs-input first (re-run after a failure) |
      | Implement | none        | the run starts again (a stalled build, found by audit)                     |
      | Backlog   | none        | exit 3, "#12 is in Backlog, not Ready"                                     |
      | Review    | any         | exit 3, "#12 is in Review, not Ready. Run factory:implement 12 --rebuild." |
      | Ready     | needs-input | exit 3, "#12 is in Ready with needs-input"                                 |

  Scenario: Rebuild a card in Review
    # Target: new (fixes a message that told the person to run a command that refused)
    # Runs: script
    Given card 12 is in Review with any labels
    When "factory.mjs implement 12 --rebuild" runs
    Then it moves the card Review -> Implement with reason "rebuild requested by <gh login>"
    And it clears every needs-* label, including needs-peer-review. Factory does this write. Build writes no label.
    And the run then starts as for a card in Implement
    And "--rebuild" on a card in any other stage exits 2 with "--rebuild applies only to a card in Review"

  Scenario: No guardrails.json is a hard stop
    # Target: new (owner decision 5)
    # Runs: script
    Given the repo has no guardrails.json
    When "factory.mjs implement 12" runs
    Then it adds "needs-input" and posts "factory: needs-input" with "run /guardrails:install"
    And the card does not move and claude is not started
    And the exit code is 3

  Scenario: The branch name comes from the issue
    # Target: new (owner decision 1)
    # Runs: script
    Given issue 12 has a comment "factory: branch" with "branch: feature/AIP-68-add-export"
    Then implement uses that name and computes no other
    And without such a comment it exits 3 with "#12 has no branch. Run factory:refine." and nothing changes

  Scenario: Move and worktree
    # Carried from: feature_watcher_loop.md "The worktree is made once per card" (the branch name is changed)
    # Runs: script
    Given card 12 is in Ready
    When the run starts
    Then it moves the card Ready -> Implement with reason "implement started by <gh login>"
    And it runs "git fetch origin" and "git worktree prune"
    And it creates "<repo>/.tmp/factory-worktrees/12" on the stored branch, from "origin/<branch>" when that exists, else from the default branch
    And a worktree folder that already exists is reused only when its branch is the stored branch and it has no uncommitted changes, else exit 3 with the reason

  Scenario: The design files are downloaded from the issue
    # Target: new (owner decision 4)
    # Runs: script
    When the run starts
    Then the script reads the newest complete set of comments whose first line is "factory: engineering-design" and joins their parts into "<run folder>/engineering-design.md"
    And it does the same for "factory: decision-log" into "<run folder>/decision-log.md"
    And it writes the issue body to "<run folder>/product-spec.md" as the original product spec for build's adherence check
    And a missing design comment exits 3 with "#12 has no engineering design. Run factory:refine."
    And an incomplete set of parts exits 3 with "engineering-design part 2/3 is missing"
    And nothing is read from a branch

  Scenario: Engineering build runs headless
    # Target: TARGET.md "Run engineering build headless"
    # Runs: AI (not testable by script) (headless, see feature_headless_run.md)
    When the script starts the headless run with prompts/implement.md
    Then the AI runs "engineering-build:build --headless" with the worktree, the engineering design, the decision log and the product spec
    And build runs red/green TDD, challenges the build, runs the gate named by gate.beforeDraftPr with "--json --out <run folder>/guardrails-result.json --base origin/<base>", opens a draft PR and waits for CI
    And when the PR already exists and is ready, "build.mjs pr" converts it back to a draft with "gh pr ready --undo" and posts a comment, before this command checks it. Build removes no label (factory cleared needs-* at "--rebuild")
    And build puts "humanAttention" and "head_sha" in the "factory:build-evidence" block of the PR body
    And build writes run-result.json with schema "run-result/1" and evidence "pr_url", "head_sha" and "gate_result_path"
    # Review checklist: prompts/implement.md names engineering-build:build, tells the AI to write run-result.json last, and names no push or merge command
    And a gate exit code of 1 or 4 becomes run-result status failed with failure_kind code (1) or environment (4). A gate exit code of 3 becomes needs-input
    And factory reads no build exit code. It reads only run-result.json

  Scenario: The cheap check after a done run
    # Target: new (owner decision 2: one cheap check, no re-run of tests, no second CI wait)
    # Runs: script
    When the run ends with the verdict done
    Then the script finds the PR from evidence.pr_url with "gh pr view <url> --json isDraft,headRefOid,state"
    And it requires the PR to exist, to be open and isDraft true
    And this check runs after "build.mjs pr" has converted a ready PR back to a draft, never before
    And it reads "gh pr checks <pr>" once and requires every bucket to be "pass" or "skipping"
    And it runs no test command and no guardrails command
    And it does not wait for pending checks

  Scenario: The gate result is for this head
    # Target: new (owner decision 3)
    # Runs: script
    When the cheap check passes
    Then the script reads the "factory:build-evidence" block in the PR body
    And it requires the block to exist and its "head_sha" to equal the PR "headRefOid"
    And "<run folder>/guardrails-result.json" is optional: when it exists and has a "head_sha", that must equal the PR head too
    And a missing file is not an error

  Scenario Outline: A stale or missing gate result fails the check
    # Target: new (owner decisions 3 and 13)
    # Runs: script
    Given <condition>
    Then the script adds "needs-input" and posts "factory: needs-input" with the reason "<reason>"
    And the card stays in Implement and the exit code is 3

    Examples:
      | condition                                              | reason                                                     |
      | the PR body has no factory:build-evidence block        | PR #30 has no factory:build-evidence block. Build did not record the gate. |
      | the block head_sha is abc and the PR head is def       | build evidence is for abc, PR head is def                  |
      | the file exists and its head_sha is abc, PR head is def| guardrails result is for abc, PR head is def               |

  Scenario: All checks hold
    # Target: TARGET.md command 4
    # Runs: script
    Then it moves the card Implement -> Review with a reason that names the PR number and the usage line
    And it adds "needs-driver-review" and posts "factory: driver-review" with the PR url
    And stdout is "#12: PR #30 ready for the driver" and the exit code is 0

  Scenario Outline: One check fails
    # Target: TARGET.md "On failure: add needs-input with the reason, stay in Implement"
    # Carried from: feature_ci_gate.md "First failed check restarts the build" (reason text only; no restart)
    # Runs: script
    Given <condition>
    Then the script adds "needs-input" and posts "factory: needs-input" with the reason "<reason>"
    And the card stays in Implement and the exit code is <code>

    Examples:
      | condition                                        | reason                                                         | code |
      | headless verdict failed, failure_kind code       | the verdict reason and the log path                            | 1    |
      | headless verdict failed, failure_kind environment| the verdict reason and the log path                            | 4    |
      | headless verdict failed, no failure_kind         | missing failure_kind, and the log path                         | 1    |
      | headless verdict failed (timeout)                | timed out after 150 minutes, and the log path                  | 4    |
      | headless verdict needs-input                     | the questions                                                  | 3    |
      | run-result.json says needs-input with no question| needs-input with no questions                                  | 1    |
      | evidence.pr_url is missing or the PR is missing  | no PR for the run                                              | 3    |
      | the PR is not a draft                            | PR #30 is not a draft                                          | 3    |
      | check "lint" fails                               | CI check lint failed, last 40 lines of its failed log          | 3    |
      | a check is pending                               | CI is still pending. Build should have waited.                 | 3    |
      | the PR has no checks                             | PR #30 has no CI checks                                        | 3    |
      | a gh call fails                                  | gh failed: <stderr>                                            | 4    |

  Scenario: The decision log goes back to the issue
    # Target: new (owner decision 4)
    # Runs: script
    Given build changed "<run folder>/decision-log.md"
    When the run ends with any verdict
    Then the script posts the new log as "factory: decision-log" comments, split at 60,000 characters
    And when the file text equals the newest posted version it posts nothing
    And nothing is committed or pushed for this file

  Scenario: Re-run after needs-input
    # Target: new
    # Runs: script
    Given card 12 is in Implement with needs-input and a person answered in a comment
    When "factory.mjs implement 12" runs
    Then the comments after the latest "factory: needs-input" are written to "<run folder>/answers.md" and passed to the AI
    And the decision log records each answer with source "engineer"

  Scenario: A person must approve nothing here
    # Target: TARGET.md goal
    # Runs: script
    Then the command never converts the draft PR, never approves and never merges
    And it never runs "git push" itself, because build pushes the branch
```

## Open questions

- The old test command lived nowhere. It now lives in the `gate` key of `guardrails.json` (owner decision 3). The exact key shape is in `behavior/guardrails`.

## Changes from current

- The old In progress stage ran a long prose command (six build skills, `finisher` prepare, `pr-auditor`, `finisher` publish). That chain is now inside engineering build. The factory calls one entry point through `prompts/implement.md`.
- Owner decision 2: factory makes one cheap check (PR exists, is a draft, CI green via `gh`). Before, the draft factory spec re-ran the repo tests, re-found the PR by closing keyword and waited for CI a second time. Build owns the CI wait.
- Owner decisions 3 and 13: build runs the gate and copies `humanAttention` and `head_sha` into the `factory:build-evidence` block of the PR body. Factory compares the block `head_sha` to the PR head. `guardrails-result.json` is optional. Factory never runs the gate.
- Owner decision 11: one PR per card. `build.mjs pr` converts a ready PR back to a draft, so the draft check runs after that step. The old open question is answered.
- A card in Review is accepted only with `--rebuild`.
- The run folder is `<repo>/.tmp/factory/<n>/implement/`, outside the worktree.
- The failed-run label rule is in `feature_script_cli_conventions.md`.
- Owner decision 4: the design files come from the issue comments, not from a branch. A script uploads the changed decision log after the run.
- Owner decision 5: a repo with no `guardrails.json` is a hard stop with exit 3.
- Owner decision 1: the branch name is `feature/<KEY>-<slug>` or `bugfix/<n>-<slug>`, read from the issue. `factory/<n>` is gone. The PR is found from build's evidence, not from a closing-keyword search.
- The restart-once-with-a-log-excerpt behavior is not kept. A CI failure ends in `needs-input` with the excerpt. The auto restart is an L2+ candidate.
- A build that never opens a PR now says so. Before it waited 30 minutes and blocked with "pending CI checks".
- Exit codes follow the one table in TARGET.md: `needs-input` exits 3. A failed run exits 1 for `failure_kind` `code` and 4 for `environment`. Factory reads `failure_kind` from `run-result.json`, never a build exit code.
- Round 3: `--rebuild` clears `needs-*` (factory does the label write, build writes none). The Review refusal message and the review "no evidence block" message use the same wording "Run factory:implement 12 --rebuild."
- `ci_wait_minutes` is no longer a factory key, because factory does not wait. Build keeps its own CI wait.

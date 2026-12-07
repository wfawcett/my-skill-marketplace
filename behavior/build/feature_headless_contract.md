# Feature: Headless contract with factory

# Target: this is new. Today the contract is a prose command in `factory.example.yml` that names six skills without prefixes and gives `pr-auditor` and `finisher` none of the inputs they expect. In the target, factory `implement` calls one entry point with fixed inputs and reads one output file and one exit code. The file uses the one shared schema `run-result/1` that every headless run uses (refine, build, agentic validate).

`factory:implement <key|n>` moves the card to `Implement`, makes the worktree and the branch, downloads the design files from the issue into the run folder, then runs engineering build headless. Build ends in one of three states. Factory reads the state and does every board and label write itself. Build never touches the board. Build owns the CI wait. Factory makes one cheap check after build and does not run tests or wait for CI again.

**Carried from:** `feature_invocation_wiring.md` (Used by factory), `plugins/factory` worker `result.json` statuses.

```gherkin
Feature: Headless contract with factory

  Scenario: One entry point
    # Target: replaces six unprefixed skill names plus agent calls
    When factory implement starts a build
    Then it runs the skill "engineering-build:build" once
    And it passes "--headless"
    And no other build skill or agent is named by factory

  Scenario Outline: Inputs
    # Target: the full list, nothing implied
    Then the build entry point receives "<input>" which is <meaning>

    Examples:
      | input          | meaning                                                                      |
      | --worktree     | the path factory made                                                        |
      | --branch       | the branch name factory created at refine, "feature/<KEY>-<slug>" or "bugfix/<n>-<slug>" |
      | --spec         | the run-folder copy of "engineering-design.md" that factory downloaded       |
      | --product-spec | the original product spec text, as a file                                    |
      | --run-dir      | the run folder "<repo>/.tmp/factory/<n>/implement/", outside the worktree, holding the downloaded "decision-log.md" |
      | --issue        | the GitHub issue number, used for "Closes #<n>"                              |
      | --key          | the Jira key or the bug issue number, used for the PR title                  |
      | --base         | the base branch name                                                         |

  Scenario: Build receives the branch name and does not make it
    # Target: owner decision 1, deterministic
    Then build never builds or changes a branch name
    And "build.mjs init" and "build.mjs pr" accept "feature/<KEY>-<slug>" and "bugfix/<n>-<slug>" only
    And any other name exits 2

  Scenario: Build reads the two design files and the product spec
    # Target: TARGET.md, nothing else crosses from design; the product spec is a second input for the adherence check
    Then build reads "--spec", "--product-spec" and the "decision-log.md" in the run folder
    And it reads no other run folder file written by engineering design

  Scenario: Build changes the decision log in the run folder only
    # Target: owner decision 4, the upload back is factory's job
    When a build step appends to the decision log
    Then it appends to the run-folder copy
    And it commits nothing and pushes nothing for that file
    And factory or a script uploads the new version to the issue after the build

  Scenario Outline: End states
    # Target: three states, one file, the shared exit codes
    When the build ends in state "<state>"
    Then "run-result.json" has "schema" "run-result/1" and "status" "<state>"
    And the entry point exits <code>

    And when the state is "failed", "failure_kind" is "code" for exit 1 and "environment" for exit 4

    Examples:
      | state                          | code |
      | done                           | 0    |
      | failed (failure_kind code)     | 1    |
      | needs-input                    | 3    |
      | failed (failure_kind environment) | 4 |

  Scenario Outline: The entry point and the driver use the same exit codes
    # Target: fixes the reviewer finding that the entry point had 3 codes and the driver 5
    When the entry point ends because of <outcome>
    Then it exits <code>

    Examples:
      | outcome                                                  | code |
      | state done                                                      | 0    |
      | state failed, tests or gate checks failed (failure_kind code)   | 1    |
      | bad arguments or an invalid input file                          | 2    |
      | state needs-input (includes a dirty tree, wrong branch, main branch, primary checkout, missing prerequisite) | 3 |
      | git or gh down, CI wait timeout, gate crash or timeout, tool not ready (failure_kind environment) | 4 |

  Scenario Outline: A gate exit passes through build unchanged
    # Target: no flaky status, no retry. Exit priority is 1, then 3, then 4
    Given "guardrails gate" exits <gate_code>
    Then the entry point exits <gate_code>
    And "run-result.json" has status "<status>"
    And when the status is "failed", "failure_kind" is "<kind>"

    Examples:
      | gate_code | status      | kind        |
      | 1         | failed      | code        |
      | 3         | needs-input | (absent)    |
      | 4         | failed      | environment |

  Scenario: Exit 4 may still ask a person to re-run
    # Target: the failed-run label rule is stated once in the factory CLI conventions file
    Given the entry point exits 4
    Then "run-result.json" has status "failed" and "failure_kind" "environment"
    And factory may add "needs-input" so a person re-runs after fixing the machine
    And build adds no label itself

  Scenario: The result file has the shared run-result/1 shape
    # Target: TARGET.md contract 2, one schema for every headless run
    Then "run-result.json" has "schema" (the string "run-result/1"), "status" ("done", "failed" or "needs-input"), "questions" (array of strings), "reason" (string or null), "failure_kind" and "evidence" (object, optional)
    And "failure_kind" is "code" or "environment", is required when the status is "failed" and is absent otherwise
    And "evidence" holds only the keys "pr_url", "head_sha", "gate_result_path" and "ac_trace_path"
    And "questions" is empty unless the status is "needs-input"
    And "build.mjs" validates the file against the schema before it exits
    And "build.mjs" writes the file for exit 1, 3 and 4

  Scenario: A failed result without failure_kind is invalid
    # Target: factory derives its exit code from failure_kind, so the field cannot be missing
    Given the build wants to write status "failed" with no "failure_kind"
    Then "build.mjs" rejects the file as invalid
    And it exits 2 with the schema error on stderr

  Scenario: needs-input with no question is not written
    # Target: owner decision 2, an empty questions array with needs-input is invalid and becomes failed
    Given the build wants to end needs-input
    And it has no question text
    Then it writes status "failed" with "failure_kind" "code" and a "reason" that says no question was given

  Scenario: done means four facts
    # Target: TARGET.md step 4 plus decision 3
    Given "run-result.json" has status "done"
    Then every test in the repo suite passed at the recorded "head_sha"
    And the "factory:build-evidence" block in the PR body shows the gate passed at that same "head_sha"
    And "guardrails-result.json" at "gate_result_path", when it exists, shows the same "head_sha"
    And a draft PR exists for the branch at "pr_url"
    And every required CI check passed at that sha

  Scenario: Build owns the CI wait
    # Target: owner decision 2, factory does not wait a second time
    When the build reaches "done"
    Then "build.mjs ci-wait" has already seen CI green
    And factory implement does not run the tests again
    And factory implement does not wait for CI again

  Scenario: Factory makes one cheap check after build
    # Target: owner decision 2, what factory does with a "done" result
    Given "run-result.json" has status "done"
    Then factory checks through "gh" that the PR exists, that it is a draft and that CI is green
    And the draft check runs after "build.mjs pr" has turned a ready PR back to draft
    And factory checks that "head_sha" in the "factory:build-evidence" block equals the PR head sha, and does not compare the "head_sha" in "run-result.json"
    And factory runs no test command and no guardrails gate

  Scenario Outline: What makes needs-input
    # Target: one list, no AI choice. The questions go in the "questions" array
    Given <cause>
    Then the build ends with status "needs-input" and exit code 3
    And each question is one string in the "questions" array and names the section it refers to

    Examples:
      | cause                                                                     |
      | the spec fails the design contract check at "init"                        |
      | the tree is dirty, the branch is wrong or is "main", or the worktree is the primary checkout (the question names the fix) |
      | a decision row has source "unknown"                                       |
      | the repo has no "guardrails.json" (the question says "run /guardrails:install") |
      | the husky hooks are not active in the worktree                            |
      | the plan fails "plan-check" three times                                   |
      | the code contradicts the spec and the planner raises a question           |
      | the implementer needs a protected file change                             |
      | a task fails three times                                                  |
      | the challenger raises an "ask" finding or a "block" finding after round 2 |
      | CI is still red after two fix rounds                                      |

  Scenario Outline: What makes failed
    # Target: no person can fix it by answering
    Given <cause>
    Then the build ends with status "failed", "failure_kind" "code" and exit code 1
    And "reason" names the cause

    Examples:
      | cause                                                              |
      | the repo tests fail                                                |
      | a gate check fails in a way that no answer can fix                 |
      | the driver crashes with an unhandled error                         |
      | needs-input was wanted with no question text                       |

  Scenario Outline: What makes an environment exit
    # Target: shared exit code 4, a person fixes the machine and re-runs
    Given <cause>
    Then the entry point exits 4
    And "run-result.json" has status "failed", "failure_kind" "environment" and "reason" names the cause

    Examples:
      | cause                                                |
      | "git" or "gh" is missing, down or not signed in      |
      | CI does not finish inside 30 minutes                 |
      | the guardrails gate times out or crashes             |
      | a push is rejected                                   |
      | the GitHub rate limit is hit                         |

  Scenario: Questions are written for a comment
    # Target: factory posts the questions as one issue comment (TARGET.md step 2 shape)
    Then each string in "questions" is plain text with no id that only the driver understands
    And factory posts the array as one comment and adds the "needs-input" label
    And build does not post the comment itself

  Scenario: Rerun after an answer resumes
    # Target: idempotent driver
    Given a person answered the questions in the issue
    When factory runs the build entry point again
    Then the skill runs "build.mjs answer" for each answer
    And the driver resumes at the first task that is not "committed"

  Scenario: Build never asks a question in the session
    # Target: carried from the factory worker's "never asks the user"
    When the run is headless
    Then build calls no question tool
    And any need for a person becomes "needs-input"

  Scenario: Build never writes the board
    # Target: one owner per behavior, TARGET.md rule 1. Decision 11 gives "pr" one narrow exception on the PR
    Then build runs no "gh project" command
    And it adds and removes no label on the issue or the PR
    And the only PR changes are the ones "build.mjs pr" makes: create as draft, replace the body, and on a ready PR run "gh pr ready --undo" and post one comment
    And factory clears the "needs-*" labels at "implement --rebuild"
    And it never runs "gh pr ready" without "--undo"

  Scenario: The headless tool fence is the guardrails headless profile
    # Target: TARGET.md, Headless profile. Build keeps no allow list and no deny list of its own
    Given factory starts the run with "GUARDRAILS_PROFILE=headless"
    Then what the AI may and may not run is set by the "headless" section of "guardrails.json"
    And in plain words that section lets the AI run read-only git, "node *build.mjs*" and "node *decision-log.mjs*", and gives it no "git push", no "gh pr create" and no "gh pr merge"
    And build neither copies nor extends that section

  Scenario: build.mjs does its pushes and PR calls from inside node
    # Target: shell patterns do not see calls made inside node
    Then "build.mjs" runs "git push -u origin <branch>", "gh pr create", "gh pr edit" and "gh run view" from inside node
    And it never passes "--force" to any of them
    And it is not subject to the shell patterns of the headless profile
    And the implement timeout is "headless.implement_timeout_minutes" (default 150), longer than the CI wait plus two fix rounds

  Scenario: A person can run the same entry point
    # Target: TARGET.md rule 5, every transition is a command a person can run
    When a person runs "engineering-build:build" without "--headless"
    Then the same gates and files apply
    And build may print questions in the session instead of ending needs-input

  Scenario: The PR body carries the build evidence block
    # Target: factory review reads the evidence by script from the PR body. One name: factory:build-evidence
    Then build puts the machine block "<!-- factory:build-evidence {...} -->" in the PR body
    And the block holds "head_sha" and "humanAttention" copied from the gate result
    And factory "review" reads that block, checks its "head_sha" equals the PR head sha, and does not read a file on a shared disk
    And a missing block gives the message "no factory:build-evidence block, run factory:implement --rebuild"
    And the "evidence" object of "run-result.json" stays minimal and only points to the PR and the gate file
```

## Changes from current

- Replaces the factory-side prose command for the In-progress stage and the old `result.json` statuses (`blocked`, `done`, and also `failed`) with `run-result.json`, schema `run-result/1`, and three states.
- The old `blocked` status becomes `needs-input`, to match the new label. The old `failed` status stays.
- `build-result.json` and `questions.md` are removed. Questions live in the array.
- Build receives the original product spec text as `--product-spec`. Before it saw only the technical spec.
- Build owns the CI wait. Factory does one cheap check and does not re-run tests.
- Exit codes follow the shared table in `behavior/TARGET.md`. The entry point and the driver use the same set. A dirty tree, wrong branch and missing prerequisite are exit 3 with `needs-input`. Exit 2 is only for bad arguments or an invalid file.
- `run-result/1` gains `failure_kind` (`code` or `environment`, required when `failed`). Exit 1 is `code`, exit 4 is `environment`. Build writes the file for exit 1, 3 and 4.
- Factory compares the `head_sha` in the evidence block, not the one in `run-result.json`.
- Run folder is `<repo>/.tmp/factory/<n>/implement/`, outside the worktree.
- Gate exit codes 1, 3 and 4 pass through. Exit 4 maps to `failed`. There is no flaky status.
- Build keeps no allow list or deny list. It cites the guardrails `headless` profile. Only `build.mjs` pushes, runs `gh pr create`, `gh pr edit` and `gh run view`, from inside node.
- Build no longer removes `needs-peer-review`. Factory clears labels at `implement --rebuild`.
- Removes the 10-minute auditor silence rule and the two-round `block` loop. There is no auditor.

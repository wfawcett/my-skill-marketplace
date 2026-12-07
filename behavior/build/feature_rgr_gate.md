# Feature: Red/green gate

# Target: this is new. Today the builder agent is told to do strict red/green/refactor, and the run skill trusts a self-report. In the target, the driver checks that a failing test was seen before the code existed. A task cannot reach `committed` without a red record and a green record.

The driver gives the implementer two commands, `red` and `green`. The implementer writes a test, runs `build.mjs red`, writes code, then runs `build.mjs green`. The driver runs the tests itself, reads the real exit code and output, and records the result. The AI never reports a test result that the driver has not recorded.

**Carried from:** `feature_run_build_tasks.md` (builder RED, GREEN and REFACTOR scenarios, builder boundaries).

```gherkin
Feature: Red/green gate

  Background:
    Given "build.mjs init" has run
    And task "T3" is "todo" with acs ["AC-2"]

  Scenario: red runs the task's tests and needs a failure
    # Target: RED must be seen, not claimed
    Given the worktree holds a new or changed test for "T3"
    When the caller runs "build.mjs red T3"
    Then the driver runs the test command itself
    And it records the exit code, the failing test names and a hash of the failure output
    And the task becomes "red" when at least one test failed

  Scenario: red refuses a pass
    # Target: a test that passes before the code exists proves nothing
    Given the new test passes
    When the caller runs "build.mjs red T3"
    Then the driver exits 1
    And it says the test did not fail
    And the task stays "todo"

  Scenario Outline: red refuses a failure for the wrong reason
    # Target: carried from the builder rule that a syntax or import failure is not a RED
    Given the test run fails with <failure>
    When the caller runs "build.mjs red T3"
    Then the driver exits 1
    And it says the failure is not a behavior failure

    Examples:
      | failure                                   |
      | a syntax error in the test file           |
      | an import or module-not-found error       |
      | a runner crash with no test result        |
      | zero tests collected                      |

  Scenario: red allows only test files to have changed
    # Target: no implementation code before the failing test
    Given the worktree diff since the last commit touches a file that is not a test file
    When the caller runs "build.mjs red T3"
    Then the driver exits 1
    And it lists the non-test files

  Scenario: Test files are found by pattern
    # Target: configurable, default patterns
    Then a path is a test file when it matches a test glob
    And the default globs are "**/*.test.*", "**/*.spec.*", "**/__tests__/**", "**/test/**" and "**/tests/**"
    And the repo may override the globs in "guardrails.json"

  Scenario: red names the AC test
    # Target: ties the failing test to the AC for the trace
    Given the AC row names the test "rejects an expired token"
    When the caller runs "build.mjs red T3"
    Then the driver checks that a failing test with that name or title exists
    And it records the match against "AC-2"
    And it exits 1 when no failing test matches a test name that the AC row gives

  Scenario: green needs a red record
    # Target: no green without a seen red
    Given task "T3" has no red record
    When the caller runs "build.mjs green T3"
    Then the driver exits 1
    And it says RED was never seen

  Scenario: green needs the red tests to pass
    # Target: the same tests that failed must now pass
    Given task "T3" has a red record with failing tests
    When the caller runs "build.mjs green T3"
    Then the driver runs the test command itself
    And every test recorded as failing at red must pass
    And the whole suite must show no new failure
    And on success the task becomes "green"

  Scenario: green refuses a changed test
    # Target: carried from "fix the implementation, not the test"
    Given a test file recorded at red has changed since the red record
    When the caller runs "build.mjs green T3"
    Then the driver exits 1
    And it says the test changed after RED
    And the caller may run "build.mjs retest T3 --reason <text>" to record a new red with the reason

  Scenario: A changed test needs a reason in the ledger
    # Target: tests edited after the fact are the main way to cheat green. A retest is a process choice, so it is not a decision log entry
    When the caller runs "build.mjs retest T3 --reason <text>"
    Then the driver records the reason and the time in the task's ledger record
    And it appends nothing to the decision log
    And the red record is cleared and the task returns to "todo"
    And the retest count and reasons show in the PR evidence table

  Scenario: Refactor needs the suite to stay green
    # Target: refactor is the third step of each task, not a separate pipeline step
    Given task "T3" is "green"
    When the implementer refactors
    Then the caller runs "build.mjs green T3 --refactor"
    And the driver re-runs the suite
    And it exits 1 and keeps the earlier green record when the suite fails

  Scenario Outline: A task may skip RED for exactly three reasons
    # Target: owner decision 7, three reasons, each checked against the diff
    Given the plan marks task "T7" with tdd "exempt" and the reason "<reason>"
    When the caller runs "build.mjs green T7"
    Then the driver does not require a red record
    And it checks that the task diff matches the reason as "<check>"
    And it runs the suite and the task becomes "green" on pass
    And the PR evidence table shows "exempt: <reason>" for that task

    Examples:
      | reason             | check                                                       |
      | docs               | only documentation files changed                            |
      | config             | only configuration files changed                            |
      | delete-dead-code   | the diff holds only deletions and no test file changed      |

  Scenario Outline: An exempt task whose diff does not match is refused
    # Target: owner decision 7, the script checks, not the AI
    Given task "T7" has tdd "exempt" with the reason "<reason>"
    And the task diff <mismatch>
    When the caller runs "build.mjs green T7"
    Then the driver exits 1
    And it names the files that break the reason
    And the task stays "red" or "todo"

    Examples:
      | reason             | mismatch                                  |
      | docs               | changes a source file                     |
      | config             | changes a source file                     |
      | delete-dead-code   | adds a line                               |

  Scenario: Any other exempt reason is refused
    # Target: owner decision 7
    Given the plan marks a task with tdd "exempt" and a reason that is not "docs", "config" or "delete-dead-code"
    When the caller runs "build.mjs plan-check"
    Then the driver exits 1
    And it names the task and the three allowed reasons

  Scenario: Documentation and configuration files are found by pattern
    # Target: the check needs fixed lists, the repo may override them
    Then the default documentation globs are "**/*.md", "**/*.mdx" and "docs/**"
    And the default configuration globs are "**/*.json", "**/*.yml", "**/*.yaml", "**/*.toml" and "**/.*rc"
    And the repo may override both lists in "guardrails.json"

  Scenario: A CI-fix task follows red and green
    # Target: owner decision 7, CI-fix tasks are never exempt for being CI fixes
    Given a task of kind "fix" was added from a failed CI check
    Then it needs a red record and a green record like any other task
    And it is exempt only when its diff matches one of the three reasons

  Scenario: An exempt task cannot carry an AC
    # Target: every AC needs a failing-then-passing test
    Given a task has tdd "exempt" and a non-empty acs list
    When the caller runs "build.mjs plan-check"
    Then the driver exits 1
    And it names the task

  Scenario: Each gate stores its evidence
    # Target: the proof is a file a script can check later
    When "red" or "green" succeeds
    Then the driver stores the command, exit code, the git HEAD sha, the tree hash of the test files and a UTC timestamp
    And it stores the raw runner output in "<run-dir>/runs/<task>-<gate>-<n>.log"
```

## Changes from current

- Replaces the builder's prose rules for RED, GREEN and REFACTOR with commands that fail.
- Replaces the "self-reported, not authoritative" label. The driver is the only reporter.
- Replaces the "proof the changed path executed (a test that fails on base)" line of `validate-and-review-build`, which had no way to run it. The red record is that proof.
- Adds `retest` and the exempt mode. Neither exists today. Exempt has exactly three reasons (`docs`, `config`, `delete-dead-code`) and a script checks the diff.
- A retest is recorded in the ledger, not in the decision log. Process choices are not logged.
- The runner command is the `gate` key of `guardrails.json`.

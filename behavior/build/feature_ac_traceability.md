# Feature: Acceptance criteria traceability

# Target: this is new. Today `validate-and-review-build` asks the AI to "record proof the changed path ran" for each AC, and `pr-auditor` re-checks it in prose. In the target, a script builds the AC-to-test-to-commit proof and a second script checks it. The artifact is `evidence.json`.

TARGET.md requires proof that every acceptance criterion is met, kept as a script-checkable artifact for factory `review`. `evidence.json` is that artifact. Factory `review` reads it and never rebuilds it.

**Carried from:** `feature_validate_and_review_build.md` (per-AC proof line of `verification-report.md`), `feature_pr_audit.md` (check 3, AC trace), `feature_engineering_design_input_contract.md` (the "Test name" column that nothing checked).

```gherkin
Feature: Acceptance criteria traceability

  Background:
    Given "tasks.json" holds the acs from the spec and the committed tasks

  Scenario: Every AC needs an implementing task
    # Target: a script check replaces the AI trace
    Given AC "AC-3" appears in no task's acs list
    When the caller runs "build.mjs plan-check"
    Then the driver exits 1
    And it names "AC-3" as uncovered

  Scenario: A task with no AC needs a kind
    # Target: blocks work that no spec line asked for
    Given a task has an empty acs list
    And its kind is not "chore", "fix" or "refactor"
    When the caller runs "build.mjs plan-check"
    Then the driver exits 1
    And it names the task as unrequested

  Scenario: A task of kind chore, fix or refactor needs a stated reason
    # Target: the minimalism check can see why it exists
    Given a task has no AC and kind "chore"
    Then its "reason" field is not empty
    And the PR evidence lists it under "Work without an AC"

  Scenario: trace builds one proof row per AC
    # Target: the artifact, written by the script from gate records
    When the caller runs "build.mjs trace"
    Then the driver writes "evidence.json"
    And each row holds the AC id, the AC text, the test names, the red record id, the green record id, the commit sha and the task id
    And it marks each row "proven" or "unproven"

  Scenario Outline: A row is proven only when every link exists
    # Target: the rule that makes the proof checkable
    Given an AC row with <state>
    When the driver marks the row
    Then the row is "<verdict>"

    Examples:
      | state                                                                 | verdict  |
      | a red record, a green record, a commit, and the named test in the final suite run | proven   |
      | no red record and tdd "exempt" (an exempt task carries no AC)         | unproven |
      | a red record but no green record                                      | unproven |
      | a green record but the named test is absent from the final suite run  | unproven |
      | a test that was changed after red with no logged retest               | unproven |
      | a commit that was later reverted or amended away                      | unproven |

  Scenario: The final suite run proves the test still passes
    # Target: proof must hold at HEAD, not only at the time of green
    When the caller runs "build.mjs verify"
    Then the driver runs the full test command once at HEAD
    And it reads the passing test names from the runner output
    And "trace" uses that run as the last link of every row

  Scenario: Test names come from the runner, not from the AI
    # Target: stops the AI inventing test names
    When the driver reads test names
    Then it reads them from the runner's JSON or TAP output when the runner supports it
    And otherwise it matches the AC's test name as text in the test files and the log
    And it records which method it used

  Scenario: trace --check is the gate
    # Target: exit codes a script can branch on
    When the caller runs "build.mjs trace --check"
    Then it exits 0 when every row is "proven"
    And it exits 1 when any row is "unproven"
    And it prints the unproven AC ids

  Scenario: Evidence is bound to a commit
    # Target: stale proof is detected
    Given "evidence.json" records the HEAD sha
    And the worktree HEAD has moved since
    When any consumer runs "build.mjs trace --check"
    Then the driver exits 1
    And it says the evidence is stale

  Scenario: Evidence has a stable schema
    # Target: factory review reads it by script
    Then "evidence.json" has the keys "version", "head", "spec_hash", "acs", "tasks", "warnings" and "verify"
    And factory "review" may rely on those keys without parsing prose

  Scenario: The AC text comes from the spec, not the plan
    # Target: AC wording cannot drift during planning
    Given "evidence.json" is written
    Then each AC text equals the text in the spec file at the recorded hash
    And "trace --check" exits 1 when the spec hash differs from the current spec file
```

## Changes from current

- New. The old process spread this over `validate-and-review-build` (prose proof), `write-pr-summary` (Met / Not met / Not traceable) and `pr-auditor` check 3. All three are removed. This file is the single owner.
- The spec's "Test name" column is now used. Today nothing reads it.
- `evidence.json` is the `ac_trace_path` in the `evidence` object of `run-result.json`. The PR body carries the compact machine block that factory `review` reads.

## Open questions

- The design contract gives AC rows no ids. The driver numbers them by row order. A reorder in the spec changes the ids. The design side should emit stable ids.

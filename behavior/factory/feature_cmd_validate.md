# Feature: factory:validate (L1 command 8)

`factory:validate <key|n>` checks a merged card against the `## Validation` section of its issue. When the section says the validation is agentic, a script dispatches an agent. When it is manual, the script prints the steps for the person. A result goes back through the script, which moves the card to `Done`. On failure it also files a bug issue.

**Target:** behavior/TARGET.md command 8.
**Carried from:** feature_validate_card.md (old): read the `## Validation` section, run non-destructive steps only, comment evidence, file a bug card on failure, move the original to Done.

The command has two phases:

1. `factory.mjs validate <n>` reads the section and either dispatches the agent or prints the steps.
2. `factory.mjs validate <n> --pass` or `factory.mjs validate <n> --fail <evidence-file>` records the result. For agentic validation the script calls this itself from the agent's `run-result.json` (see `feature_headless_run.md`).

Section field: this file assumes the first line of the section is `mode: agentic` or `mode: manual`. If the line is missing, the mode is manual. The field name is an open question (see below).

```gherkin
Feature: factory:validate

  Background:
    Given card 12 is in Validate with no needs-* label and issue 12 has a "## Validation" section

  Scenario Outline: Mode and steps are read by script
    # Target: TARGET.md "Agentic versus manual is read from a ## Validation section field"
    # Runs: script
    Given the section is <section>
    When "factory.mjs validate 12" runs
    Then the result is <result>

    Examples:
      | section                                       | result                                                       |
      | "mode: agentic\n1. open /export\n2. click Run" | the agent is dispatched with the two steps                   |
      | "mode: manual\n1. open /export"                | the script prints the steps and exits 3 with "waiting for a result" |
      | "1. open /export"                              | treated as manual                                            |
      | empty or missing                               | the card moves to Done with comment "factory: validated" "result: no validation steps" |
      | "mode: robot\n1. x"                            | exit 2, "unknown mode robot"                                 |

  Scenario: Precondition
    # Carried from: feature_validate_card.md "The card must be in Validate"
    # Runs: script
    Given card 12 is in Review
    Then "factory.mjs validate 12" exits 3 with "#12 is in Review, not Validate"

  Scenario: Agentic validation
    # Target: TARGET.md "If validation is agentic, dispatch an agent"
    # Runs: AI (not testable by script)
    Then the agent runs each step with computer use or claude-in-chrome
    And it writes evidence per step and run-result.json (schema "run-result/1") with status "done" for a pass, or "failed" with failure_kind "code" and the failed step text in "reason" for a step that does not hold. A tool that is missing is "failed" with failure_kind "environment"
    And it asks nothing and writes no gh command
    # Review checklist: non-destructive means the agent only opens pages, reads, clicks controls the step names and types into fields the step names. It submits no form that creates, edits or deletes data unless the step says so, and it never changes account, billing or permission settings. Each step has an evidence file.

  Scenario: No tool for an agentic step
    # Target: fixes feature_validate_card.md "no fallback when neither is available"
    # Runs: script
    Given run-result.json says status "failed", failure_kind "environment" and reason "no browser tool"
    Then the script prints the steps as for manual mode and exits 3 with "agent could not run. Validate by hand" (a person must act, so 3, not 4)
    And a timeout (headless.validate_timeout_minutes) is the same case, with reason "timed out after 60 minutes"

  Scenario: Manual validation
    # Target: TARGET.md "If not, print the steps for the user"
    # Runs: script
    Then the script prints each step numbered, then the two commands to record the result
    And it changes nothing on the board

  Scenario: Validation passes
    # Target: TARGET.md "Pass: move to Done"
    # Runs: script
    When "factory.mjs validate 12 --pass" runs, or the agent wrote status "done"
    Then it posts "factory: validated" with "result: pass", evidence summary, "by: <login or agent>", "time: <ISO>"
    And it moves the card Validate -> Done with reason "validated"
    And it closes issue 12 if it is open
    And the exit code is 0

  Scenario: Validation fails
    # Target: TARGET.md "Fail: create a bug issue, link it ..."
    # Carried from: feature_validate_card.md "A step fails"
    # Runs: script
    Given an evidence file with the failed step and what was seen
    When "factory.mjs validate 12 --fail evidence.md" runs, or the agent wrote status "failed" with a step in "reason"
    Then it creates an issue titled "bug: <failed step, 60 characters>" with the body
      """
      Found while validating #12 (Jira: AIP-68).

      ## Failed step
      <step text>

      ## Evidence
      <evidence file text>
      """
    And it labels the new issue "bug" and no needs-* label
    And it adds the new issue to the board in Backlog
    And it posts on issue 12 "factory: bug-filed" with "bug: #<new>"
    And it moves card 12 Validate -> Done with reason "validation failed, bug #<new> filed"
    And the exit code is 0 and stdout is "#12: Done. Bug #<new> in Backlog"

  Scenario: The bug links back to the merged issue
    # Target: TARGET.md "link it to the merged issue"
    # Runs: script
    Then the bug body names "#12" in its first line
    And the bug carries no "Jira:" first line, so a later import of AIP-68 is not blocked
    And refine names the bug's branch "bugfix/<n>-<slug>" with the bug issue number as <n>

  Scenario: Bug filed but a later write failed
    # Target: new
    # Runs: script
    Given the bug issue was created and "gh project item-add" failed
    Then the script exits 4 with "bug #<new> created but not on the board; #12 is still in Validate"
    And re-running "--fail" finds an open issue titled the same with "Found while validating #12" and reuses it

  Scenario: Result without a dispatch
    # Target: new
    # Runs: script
    Given the card is in Done
    Then "--pass" and "--fail" exit 3 with "#12 is in Done, not Validate"
```

## Open questions

- The name and shape of the field in `## Validation` that says agentic or manual. This file uses `mode: agentic|manual` on the section's first line.

## Changes from current

- The old `validate` skill was prompt-only. Now the section parse, the Done move, the bug filing and the labels are script. The AI part is limited to running the steps.
- The old failed-validation path put the bug in `Specify` with `PLEASE REVIEW`. The new bug goes to `Backlog` with the `bug` label and no `needs-*` label (TARGET.md). Refine runs on it next.
- A failed validation still moves the original card to `Done`. That was a bug-looking behavior in the old code. TARGET.md keeps it on purpose ("both go to Done for the original issue"). Kept.
- The old empty-section rule was handled in the watcher (`Done` instead of `Validate`). It is now handled here.
- The agent's result is the shared `run-result/1` file (owner decision 2), not its own `result.json`. A pass is status `done`.
- Exit codes follow the one table: waiting for a manual result exits 3, a failed `gh` call exits 4.
- Computer use fallback (old issue: none) is added.
- The old `validate` skill could be picked by Claude on its own. The new skills set `disable-model-invocation` (see `feature_invocation_wiring.md`).

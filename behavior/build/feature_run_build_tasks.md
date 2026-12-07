# Feature: Implement the tasks (loop, implementer agent, failure handling)

# Target: rewritten. Carried from `run-build-tasks` and the `builder` agent. The loop is now driven by `build.mjs next`, `red`, `green`, `commit` and `discard`. The AI part is one agent, `implementer`, that works on one task at a time.

The skill `build` runs the loop. For each task it asks the driver for the next task, gives it to the `implementer` agent, and lets the gates decide. The skill never decides that a task passed. The retry rules are numbers in the driver.

**Carried from:** `run-build-tasks` SKILL (dispatch the entry verbatim, diagnose failure, retry ceiling, blocked), `builder` agent (no commits, no scope decisions, report back).

```gherkin
Feature: Implement the tasks

  Background:
    Given "plan-check" exited 0
    And the build worktree is clean

  Scenario: The loop runs on the driver's order
    # Target: no AI choice of the next task
    When the build skill loops
    Then it calls "build.mjs next" for each task
    And it stops when "next" prints "none left"

  Scenario: The implementer gets one task
    # Target: carried from "send the task entry verbatim"
    When the skill dispatches the "engineering-build:implementer" agent
    Then the prompt is the task object from "tasks.json", the acs it proves, the decision log and the spec path
    And the prompt adds no other context
    And the agent runs on the session's default model
    And the test command it may run is the "gate" command from "guardrails.json"

  Scenario: The implementer follows the gate commands
    # Runs: AI (not testable by script). The gates themselves are tested in the driver
    # Checklist: a failing test comes before code, the code is the minimum, the refactor keeps tests green, no "git commit", no edit of "tasks.json"
    # Target: the red and green commands are the only way forward
    When the implementer works
    Then it writes a failing test and calls "build.mjs red <task>"
    And it writes the minimum code and calls "build.mjs green <task>"
    And it refactors and calls "build.mjs green <task> --refactor"
    And it never calls "git commit" and never edits "tasks.json"

  Scenario: The skill commits through the driver
    # Target: the skill never runs git by hand
    Given the implementer finished and the task is "green"
    When the skill runs "build.mjs commit <task>"
    Then the driver makes the one commit for the task

  Scenario Outline: The implementer stops and reports instead of guessing
    # Runs: AI (not testable by script)
    # Checklist: the implementer names the condition, makes no design choice, and ends with "ask" or "report-blocked"
    # Target: carried from the builder's stop rules
    Given the implementer finds <condition>
    When it stops
    Then it calls "build.mjs ask" or "build.mjs report-blocked <task> --reason <text>"
    And it makes no design choice that the spec does not make

    Examples:
      | condition                                                    |
      | the task needs a design choice the spec and log do not make  |
      | the task is larger than one red/green cycle                  |
      | a file it must change is protected by a guardrail            |
      | an AC cannot be tested at all                                |

  Scenario: A protected file edit is never silent in headless runs
    # Target: guardrails' guard asks a person on a protected edit, and nobody is present
    Given the guardrails guard would ask before a change to a protected file
    And the run is headless
    When the implementer needs that change
    Then it calls "build.mjs ask" naming the file
    And the driver exits 3 needs-input
    And the file name is in the "questions" array of "run-result.json"

  Scenario: A failed attempt is saved, then discarded
    # Target: carried, with the order fixed
    Given "green" or "commit" failed
    When the skill handles the failure
    Then it first runs "build.mjs discard <task>" which saves the diff
    And it diagnoses the failure from the saved patch and the gate log

  Scenario Outline: Retry ceiling is a driver rule
    # Target: carried from the Haiku then Sonnet ladder, now one number
    Given a task has failed <n> times
    When the skill runs "build.mjs next"
    Then the driver prints <action>

    Examples:
      | n | action                                                        |
      | 1 | the same task with the failure summary from the saved patch   |
      | 2 | the same task with "split" set                                |
      | 3 | the task marked "blocked" and the run ends needs-input        |

  Scenario: A split replaces one task with smaller ones
    # Runs: AI (not testable by script) for the planner's choice of pieces. The cover check, the status and the no-second-split rule are script checks
    # Checklist: the pieces are smaller than the task, each is one behavior, and together they carry the same acs
    # Target: fixes the old re-split edge that pointed at a skill with no such mode
    Given the driver printed "split" for task "T4"
    When the planner submits "build.mjs plan-write --replace T4" with the smaller tasks
    Then the driver checks that the pieces cover the same acs
    And it marks "T4" "replaced" (the status defined in `feature_build_driver.md`) and adds the pieces as "todo"
    And a piece cannot be split again

  Scenario: A blocked task ends the run
    # Target: changed. The old skill moved on to the next task and handed off with blocked tasks
    Given a task is "blocked"
    When the skill reads the ledger
    Then it stops the loop
    And "run-result.json" has status "needs-input"
    And its "questions" array holds a string with the task id and the last failure

  Scenario: The model is not chosen per task
    # Target: removes Haiku-first and Sonnet escalation, see CHANGES.md
    Then the "implementer" agent frontmatter sets no "model" override
    And the plugin README documents one place to set it
```

## Changes from current

- Removed: the Haiku-first, Sonnet-on-failure ladder and the `engineering-build:builder` name. One agent, `implementer`. The cost saving of Haiku is unproven, and failed Haiku attempts cost turns. OPEN for the owner.
- Removed: independent `validate-medium.sh` run by the skill (the commit hook and `green` cover it), the double validate cost, and the prose "diagnose too big vs model too weak" branch that logged a decision each time.
- Removed: "moves on after blocked". A blocked task now stops the run, because later tasks may depend on it and nobody is present to judge.
- Kept: no commits by the agent, no scope decisions, report back instead of guessing.
- Fixed: diagnosis before discard.

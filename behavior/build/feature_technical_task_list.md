# Feature: Plan the tasks (AI step 1, checked by script)

# Target: rewritten. Carried from the old `create-technical-task-list` skill and from `ground-implementation-context` step "write grounding.md". Both merge into one AI step, "plan". The AI reads the code once and writes `tasks.json`. A script then checks the plan. There is no `grounding.md` and no hand-off file between two skills.

The AI is needed here for judgment: how to split the spec's acceptance criteria into small tasks, and which files each task touches. Everything that can be checked is checked by `build.mjs plan-check`. The AI does not size tasks by a formula, because a formula it already knows (small, independent, one behavior per task) needs no spec.

**Carried from:** `feature_technical_task_list.md` (required task fields, depends-on by id), `feature_ground_implementation_context.md` (explore real code, `path:line` references).

```gherkin
Feature: Plan the tasks

  Background:
    Given "build.mjs init" exited 0
    And "tasks.json" holds the acs and no tasks

  Scenario: The planner reads the spec and the code once
    # Runs: AI (not testable by script)
    # Checklist: the plan cites real "path:line" pointers, covers every AC, and splits work into small tasks of one behavior each
    # Target: replaces grounding.md plus the task list skill
    When the plan step runs
    Then the AI reads the spec, the decision log and the code the spec points at
    And it writes the "tasks" array into "tasks.json" through "build.mjs plan-write"
    And it writes no "grounding.md"

  Scenario: The plan is written through the script, not by editing the file
    # Target: only the driver writes the ledger
    When the AI submits a plan
    Then it passes JSON to "build.mjs plan-write --stdin"
    And the driver validates the JSON schema before it writes anything

  Scenario Outline: Every task has the required fields
    # Target: carried from the five fields of tasks.md, plus fields the gates need
    Then each task in the plan has the field "<field>" holding <content>

    Examples:
      | field      | content                                                          |
      | id         | "T1", "T2" in order                                              |
      | title      | one line                                                         |
      | kind       | "feature", "chore", "fix" or "refactor"                          |
      | acs        | the AC ids the task proves, or an empty list for a chore         |
      | files      | the exact paths the task may change, test files included         |
      | depends_on | task ids or an empty list                                        |
      | tdd        | "required", or "exempt" with one reason: "docs", "config" or "delete-dead-code" |
      | notes      | where to look, as "path:line" references, written by the planner |

  Scenario: plan-check is deterministic
    # Target: all structural rules are a script
    When the caller runs "build.mjs plan-check"
    Then the driver checks that every AC is covered by at least one task
    And that no task without an AC has kind "feature"
    And that depends_on has no cycle and names only existing ids
    And that exempt tasks carry no AC
    And that every exempt reason is one of "docs", "config" and "delete-dead-code"
    And that every path in "files" is inside the worktree
    And that no two tasks list the same file unless one depends on the other
    And it exits 1 with the list of failures when any check fails

  Scenario: A plan that fails the check goes back to the planner once
    # Runs: AI (not testable by script) for the repair. The count and the exit are script checks
    # Checklist: the repaired plan fixes each listed failure and adds no new task that no AC needs
    # Target: bounded repair
    Given "plan-check" exited 1
    When the planner repairs the plan
    Then the caller may run the plan step at most 2 more times
    And a plan that still fails ends needs-input with the failures in the "questions" array of "run-result.json" and exits 3

  Scenario: The planner flags a spec and code conflict
    # Target: carried from the old Blocker on conflict, now a needs-input exit
    # Runs: AI (not testable by script)
    # Checklist: the planner cites the spec row, the code path:line and the clash in one sentence
    Given the planner judges that the code contradicts a decision row or an AC in the spec
    When the planner finds it
    Then it runs "build.mjs ask --question <text> --ref <spec section>"
    And the driver appends the question to the open questions in "tasks.json"
    And the driver exits 3 at the next gate until a person answers
    And "run-result.json" holds the open questions in its "questions" array

  Scenario: Answers come back as decision log entries
    # Target: the loop closes through the shared decision log
    Given a person answered a question in the issue comment
    When the caller runs "build.mjs answer Q1 --text <answer>"
    Then the driver appends a decision log entry with source "engineer"
    And it removes Q1 from the open questions

  Scenario: The planner does not size by file count or line count
    # Runs: AI (not testable by script) for the planner's behavior
    # Checklist: the plan holds no sizing formula and no task is split only to meet a count
    # Target: carried, and the AI already knows it
    Then the spec of this feature holds no sizing formula
    And "plan-check" holds no limit on files or lines per task

  Scenario: A task count above a ceiling is a warning
    # Target: signal for the PR, no hidden rule for the AI
    Given the plan holds more than 12 tasks
    When the caller runs "build.mjs plan-check"
    Then the driver adds the warning "large-plan" to "tasks.json"
    And it still exits 0
```

## Changes from current

- Removed: the five-field format in prose (now a schema), the "validation command lists the same files" scenario (the driver builds the test command), the parallel-safe table (tasks run in order, one at a time), the "constitution check runs first" scenario (guardrails owns it), the AI re-split path (a failed task is split by a new plan-write of the pieces, see `feature_run_build_tasks.md`).
- Removed: the whole `grounding.md` handoff. The old Haiku builder needed it because it was forbidden to explore. The implementer in the target is one Sonnet-class agent that may read code.
- Kept: depends-on by id and the explicit `path:line` pointers.

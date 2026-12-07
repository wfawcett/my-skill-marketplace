# Feature: Verify and challenge the build

# Target: rewritten. Carried from `validate-and-review-build`, `refactor-implementation` and the review half of `pr-auditor`. This is where the build is challenged for minimalism and spec adherence, with proof that every AC is met. A script does every check that can be a script. One read-only AI agent, `challenger`, does the judgment part.

Two stages. `build.mjs verify` is deterministic: full suite, scope check, trace. Then `challenger` reviews the diff against the spec and guardrails ladder and writes `challenge.json`. Findings that need code become tasks and go back through the normal red/green gate. There is a ceiling of two challenge rounds.

**Carried from:** `feature_validate_and_review_build.md` (full suite, tree check, loop-back), `feature_refactor_implementation.md` (refactor from the real diff), `feature_pr_audit.md` (check 4 scope drift).

```gherkin
Feature: Verify and challenge the build

  Background:
    Given every task in "tasks.json" is "committed" or "replaced"

  # ---------- verify (script) ----------

  Scenario: verify refuses an unfinished build
    # Target: carried
    Given a task is "todo", "red", "green" or "blocked"
    When the caller runs "build.mjs verify"
    Then the driver exits 1 and names the task

  Scenario: verify leaves the full gate to the PR step
    # Target: owner decisions 3 and 13. The gate runs once, in "build.mjs pr", before the draft PR
    When the caller runs "build.mjs verify"
    Then the driver does not run any "guardrails gate" tier
    And "build.mjs pr" runs the gate named by "gate.beforeDraftPr" with "--json --out <run>/guardrails-result.json --base origin/<base>" and records "head_sha" and "humanAttention"

  Scenario: verify stops when guardrails is not installed
    # Target: owner decision 5, no fallback to the repo's own test script
    Given the repo has no "guardrails.json"
    When the caller runs "build.mjs verify"
    Then the driver exits 3 needs-input
    And the "questions" array of "run-result.json" says "run /guardrails:install"

  Scenario: verify runs the whole suite once at HEAD
    # Target: carried, and the base of the AC proof
    When the caller runs "build.mjs verify"
    Then it runs the test command from the "gate" key of "guardrails.json" at the current HEAD
    And it requires "git status --porcelain" to be empty
    And it stores the command, exit code, HEAD sha and passing test names in "verify.json"

  Scenario: The scope check is a diff against the plan
    # Target: replaces the AI tree check and the "scope creep" prose
    When the caller runs "build.mjs verify"
    Then the driver compares the files in "git diff <base>...HEAD" with the union of all tasks' files
    And every changed file that no task lists is a finding of kind "scope"
    And every file the spec names that is not changed is a finding of kind "missing"
    And it stores the counts at base, at HEAD and in the spec's list when the spec gives a keep or delete list

  Scenario: verify checks the trace
    # Target: AC proof is part of the gate
    When the caller runs "build.mjs verify"
    Then it runs "trace --check" and the result is part of its exit code

  Scenario: verify does not run SonarCloud
    # Target: removed. CI and guardrails own static analysis
    Then the driver reads no "SONAR_TOKEN" and makes no network call except the CI wait in the PR step

  # ---------- challenge (AI) ----------

  Scenario: The challenger is a fresh read-only agent
    # Target: carried from "fresh subagent, never grades its own review", now a named agent
    When the skill dispatches "engineering-build:challenger"
    Then the agent has no Edit, Write or Bash tool except read-only git and the driver's "challenge-write" command
    And its prompt holds the technical spec path, the original product spec path, the decision log, "evidence.json", "verify.json", the diff command and the guardrails ladder path
    And it has seen none of the implementation conversation

  Scenario Outline: The challenger checks four things only
    # Runs: AI (not testable by script)
    # Target: TARGET.md, minimalism, spec adherence (design spec and product spec) and AC proof. The checklist is the four rows below
    When the challenger reviews
    Then it checks <check>

    Examples:
      | check                                                                                                    |
      | minimalism: code, files, options or abstractions that no AC and no logged decision asks for              |
      | spec adherence: behavior that differs from an AC or decision in "engineering-design.md"                  |
      | product adherence: behavior that differs from the original product spec, even when it matches the design |
      | proof quality: a test that would pass without the code, or asserts too little for its AC                 |

  Scenario: A design misreading is caught against the product spec
    # Runs: AI (not testable by script)
    # Checklist: the finding cites the product spec section, quotes the design rule, and states the clash in one sentence
    # Target: fixes the reviewer finding that a design-time misreading passed every check
    Given "engineering-design.md" states a rule that contradicts the product spec
    When the challenger reviews
    Then it writes a finding of kind "adherence" that cites the product spec section
    And its action is "ask"

  Scenario: The challenger reads the diff before the author's claims
    # Runs: AI (not testable by script)
    # Checklist: the prompt orders the diff first; no finding rests only on the author's claim; size and shape are judged against the guardrails minimalism ladder
    # Target: carried from the old minimal-reviewer, rules moved into the challenger prompt
    Then the challenger prompt tells it to judge the diff first
    And it reads the summary, the task notes and the PR text only after it formed its findings
    And it judges size and shape against the guardrails minimalism ladder

  Scenario: The challenger writes findings in one schema
    # Target: script-checkable, no prose report
    When the challenger finishes
    Then it submits JSON to "build.mjs challenge-write"
    And each finding has "id", "kind" of "minimalism", "adherence" or "proof", "severity" of "block" or "note", "file", "line", "ac" and "action"
    And "action" is "remove", "fix" or "ask"
    And the driver rejects a finding with no file and line, or with a "block" severity and no AC or decision it cites

  Scenario: The challenger does not repeat what scripts check
    # Target: one owner per behavior
    Then the challenger prompt tells it that tests, lint, scope and trace are already checked
    And a finding that restates a "verify.json" failure is dropped by the driver

  Scenario: A block finding becomes a task
    # Target: carried from loop-back, now through the same gates
    Given "challenge.json" has a finding with severity "block" and action "remove" or "fix"
    When the caller runs "build.mjs challenge-apply"
    Then the driver adds a task of kind "fix" or "refactor" for each finding with the finding id as its reason
    And a "remove" task is tdd "exempt" with reason "delete-dead-code" only when its diff holds only deletions, no test file changed and the suite stays green
    And a "fix" task follows normal red and green

  Scenario: An ask finding becomes a question
    # Target: judgment that needs a person
    Given a finding has action "ask"
    When the caller runs "build.mjs challenge-apply"
    Then the driver appends the finding text to the open questions in "tasks.json"
    And the run ends needs-input after the open tasks finish
    And "run-result.json" holds each open question as a string in its "questions" array

  Scenario: Note findings go to the PR, not to tasks
    # Target: signal versus noise, CLAUDE.md says a reviewer "low" finding stays as a PR note
    Given a finding has severity "note"
    Then it creates no task
    And the PR body lists it only when it names a file in the "Review first" list

  Scenario: Challenge rounds are capped
    # Target: fixes the old unbounded loop-back
    Given two challenge rounds have run
    And "challenge.json" still holds a "block" finding
    When the caller runs "build.mjs challenge-apply"
    Then the driver adds the finding to the open questions
    And the run ends needs-input with the finding in the "questions" array of "run-result.json"

  Scenario: Every round re-runs verify in full
    # Target: carried
    Given new tasks were committed from a round
    When the skill continues
    Then it runs "build.mjs verify" again from the start
    And it then runs the challenger again
```

## Changes from current

- Removed: SonarCloud branch, constitution check, S1 bucket check (guardrails and design own those), `refactor-implementation` as a step (refactor is the third step of each task), `verification-report.md` prose, `verify-build` dead reference, the unnamed general-purpose reviewer.
- Removed: `code-review` skill call inside the reviewer. Open question: keep as a second opinion?
- Changed: loop-back ceiling is 2. Today it is unbounded.
- Changed: findings are JSON with a required file, line and citation.
- Kept: full suite at HEAD, clean tree, fresh reviewer, scope check by path comparison.
- Changed: `verify` no longer runs a guardrails tier. The PR step runs `gate full` once. Without `guardrails.json` it exits 3 and does not fall back.
- Added: the challenger checks adherence to the original product spec as well as to `engineering-design.md`, and judges the diff before the author's claims (rules from the old `minimal-reviewer`).
- Removed: `questions.md`. Questions go in the `questions` array of `run-result.json`.

## Open questions

- Should the challenger also call the built-in `code-review` skill as a second opinion?
- The old "code contradicts the spec" check has no script test. It stays an AI finding (`adherence`, action `ask`).

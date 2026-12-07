# Feature: Technical spec input contract (design to build)

# Target: rewritten, smaller. The contract between design and build stays (TARGET.md). Build reads the technical spec `engineering-design.md` and the decision log. Nothing else crosses. A script, `build.mjs init`, checks the file against the contract. Build stops reading `followup-questions.md`, `clarification-questions.md` and the run folder `spec.md`.

**Carried from:** old `feature_engineering_design_input_contract.md` (required sections, sibling repo rows).

```gherkin
Feature: Technical spec input contract

  Scenario Outline: Required sections that build reads
    # Target: only sections that build uses are required
    Then "build.mjs init" requires the section "<section>" holding <content>

    Examples:
      | section                                            | content                                                       |
      | ### This repo's changes                            | a plain description of this repo's slice                      |
      | ### Important decisions relevant to this repo      | a table Decision / Source / Evidence                          |
      | ### Acceptance criteria this repo must satisfy     | a table Criteria / Test name / Test outcome (expected)        |
      | ### Open Non-blocker follow-ups                    | each open Non-blocker with the default assumption to use      |

  Scenario Outline: Sections that build ignores
    # Target: remove what nothing consumes today
    Then "build.mjs init" does not read "<section>"

    Examples:
      | section                                                  |
      | ### Applicable standards and ADRs for this repo          |
      | ### Constitution check                                   |
      | ### Carried-forward S1 items and accepted exceptions     |
      | ### Other related repos                                  |

  Scenario: Non-blocker defaults become decisions
    # Target: fixes the old gap where nobody carried them forward
    Given the follow-ups section holds a Non-blocker with a default assumption
    When the caller runs "build.mjs init"
    Then the driver adds a decision log entry with source "spec" for each default
    And the planner and the challenger read them from the log

  Scenario: The AC table needs a test name
    # Target: ties to the trace; today nothing reads the column
    Given an AC row has an empty "Test name"
    When the caller runs "build.mjs init"
    Then the driver exits 3 needs-input
    And the "questions" array of "run-result.json" asks design for a test name for that row

  Scenario: The spec is a run-folder path, not a branch lookup
    # Target: owner decision 4. Factory downloads the file from the issue comment marked "factory: engineering-design" into the run folder
    When build starts
    Then it reads the file at "--spec"
    And that file is in the run folder, outside the tracked tree
    And it runs no "git show design/<slug>:..." command
    And it commits the file nowhere

  Scenario: The product spec is a second input
    # Target: build checks adherence to the original spec, so it needs the original text
    When build starts
    Then it reads the file at "--product-spec"
    And "build.mjs init" exits 2 when that file is missing
    And the challenger receives its path

  Scenario: The design branch rule is gone
    # Target: the "stale ready branch" scenario depended on a file; the board label now holds blocked state
    Then build does not check whether a "design/<slug>" branch exists
    And build does not treat an old branch as proof of readiness or its absence as proof of failure

  Scenario: A section is checked by script
    # Target: replaces the check-shared-copies byte-compare of the contract between plugins
    Then "build.mjs init" parses the sections with a fixed parser
    And one copy of the contract lives in the engineering kit
    And no plugin keeps its own copy

  Scenario: AC ids come from row order
    # Target: DECIDED. Row order gives AC-1, AC-2 until design emits ids
    When the driver reads the AC table
    Then it assigns ids by row order and stores the spec hash
    And "trace --check" fails when the hash changes

  Scenario: One run covers one repo
    # Target: DECIDED. One card, one repo
    Given the spec file belongs to one repo
    Then build builds only that repo
    And it never reads the related repos table or touches a sibling worktree
```

## Changes from current

- Removed: five sections that nothing in build consumes, the design branch lookup, the stale-branch rule, the "no repo has a design file" stop, the byte-identical copy check.
- Added: Non-blocker defaults become `spec` log entries. The AC "Test name" is required.
- The design contract's source values map onto the three log values through the table in `feature_decision_log.md`. Build stops on `unknown` with exit 3.
- Design files come from the run folder. Factory downloads them from the issue.

## Open questions

- Multi-repo specs. The old step 1 grounded several repos in one run. Today one card means one repo.
- The design contract gives AC rows no ids. The driver numbers them by row order. A reorder changes the ids.

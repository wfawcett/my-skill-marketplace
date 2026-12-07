# Feature: Board model (stages, labels, allowed moves)

State lives on the GitHub Project board: one stage column plus labels. There are six stages. A table in code lists every legal move and the command that makes it. Files in the run folder are artifacts, not state.

**Target:** behavior/TARGET.md "Factory board model" and design rule 4.
**Carried from:** feature_move_card.md (re-read before move, exit 3, audit comment), feature_config_loading.md (stage names).

Legal moves (DECIDED where TARGET.md is silent, marked *):

| From | To | Command | Required labels before | Labels after |
|---|---|---|---|---|
| (none) | Backlog | import | none | none |
| Backlog | Ready | approve | `needs-approval` | none |
| Ready | Implement | implement | none | none (then see implement) |
| Implement | Review | implement | none | `needs-driver-review` |
| Review | Backlog | review (driver, changes) | `needs-driver-review` | none |
| Review | Review | review (driver, approve) | `needs-driver-review` | `needs-peer-review` |
| Review | Review | review (peer, changes) | `needs-peer-review` | `needs-driver-review` |
| Review | Validate | merge * | none (or any, when the PR was merged by hand) | none |
| Validate | Done | validate | none | none |
| (none) | Backlog | validate (bug issue) | none | `bug` |

```gherkin
Feature: Board model

  Scenario: Six stages in a fixed order
    # Target: TARGET.md "Stages (column)"
    # Runs: script
    Then the stages are Backlog, Ready, Implement, Review, Validate, Done in that order
    And there is no Specify stage and no "In progress" or "In review" stage

  Scenario: Refine has no column
    # Target: TARGET.md "refine happens in Backlog, shown by labels"
    # Runs: script
    Given card 12 is in Backlog
    Then "no needs-* label" means refine has not run or its labels were cleared
    And "needs-input" means refine is waiting for a person
    And "needs-approval" means refine finished clean

  Scenario: Only table moves are allowed
    # Target: new
    # Runs: script
    When the library is asked to move a card from Ready to Done
    Then it fails with "no move Ready -> Done" and exit 2
    And no gh write is made

  Scenario: The move re-reads the stage first
    # Carried from: feature_move_card.md "A person moved the card first"
    # Runs: script
    Given card 12 shows "Review" on the board and the command expects "Implement"
    Then the command exits 3 with "#12 is in Review, not Implement. Nothing changed."
    And no item-edit and no comment are made

  Scenario: The board read pages and filters
    # Target: fixes feature_move_card.md issues "500 limit" and "pull requests are cards"
    # Runs: script
    When the library reads the board
    Then it pages through every item
    And it keeps only items whose content type is Issue
    And a card is open or closed, and a closed card outside Done is reported by audit

  Scenario: A card missing from the board
    # Carried from: feature_move_card.md "The card must be on the board"
    # Runs: script
    When a command is given issue 12 and no board item has content number 12
    Then it fails with "issue #12 is not on the board" and exit 2

  Scenario: The move writes the stage and one audit comment
    # Carried from: feature_move_card.md "Happy path"
    # Runs: script
    Given card 12 is in Implement
    When the library moves it to Review with reason "tests pass, draft PR 30, CI green"
    Then it runs "gh project item-edit --id <item> --project-id <P> --field-id <F> --single-select-option-id <options.Review>"
    And it runs "gh issue comment 12" with the lines "factory: moved", "from: Implement", "to: Review", "reason: <text>", "time: <ISO>"
    And stdout is "#12: Implement -> Review" and the exit code is 0

  Scenario: The audit comment fails after the move
    # Carried from: feature_move_card.md "The comment fails after the move"
    # Runs: script
    Given item-edit succeeds and the comment call fails twice
    Then the command exits 4 with "#12 moved Implement -> Review but the audit comment failed"
    And audit reports the card as "move without comment"

  Scenario: Stage age comes from the last moved comment
    # Target: used by audit
    # Runs: script
    Then "time in stage" is now minus the "time:" of the latest "factory: moved" comment
    And with no such comment it is now minus the issue creation time

  Scenario: State is on the board, not in a file
    # Target: TARGET.md design rule 4
    # Runs: script
    Then no command decides what to do by reading a file in .tmp/factory
    And a person can see the same state in the GitHub Project and the issue labels
```

## Changes from current

- Seven stages become six. `Specify` is dropped. `In progress` is renamed `Implement` and `In review` becomes `Review`. Reason: TARGET.md. The renames break any old board, so install (see `feature_setup_install.md`) creates the new options.
- A legal-move table replaces `move.mjs` accepting any two option keys. Reason: rule 1. The old `move.mjs` could jump Backlog to Done.
- The old `build-done`, `attempts`, `ci-attempts`, `last-reason` and `extra-context` marker files were hidden state. All are gone. Reason: rule 4.
- The usage table in the move comment is dropped from this feature. The headless runs write one `usage:` line instead (see `feature_headless_run.md`).
- Closed and pull request items no longer count as cards.
- `merge` moving a card to `Validate` is DECIDED in TARGET.md. The table row for the bug issue enters Backlog with the `bug` label.

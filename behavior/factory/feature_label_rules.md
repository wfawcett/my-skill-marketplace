# Feature: Label rules (one needs-* label at a time)

Six labels exist (factory install creates five, guardrails install creates `baseline-approved`): `needs-input`, `needs-approval`, `needs-driver-review`, `needs-peer-review`, `bug` and `baseline-approved`. A card has at most one `needs-*` label. `bug` and `baseline-approved` are not `needs-*` labels. `baseline-approved` lives on PRs, not on issues. Only a script writes the five issue labels, and each `needs-*` change writes one comment marker. A person adds `baseline-approved` to a PR. There is no `BLOCKED` and no `PLEASE REVIEW`.

**Target:** behavior/TARGET.md label table, "Labels (replaces the table above)" and "A card has at most one needs-* label at a time (script-enforced)".
**Carried from:** feature_block_and_clear.md (skip a repeat comment, label and comment as a pair).

```gherkin
Feature: Label rules

  Scenario: The label set is closed
    # Target: TARGET.md "all other old labels removed"
    # Runs: script
    Then the labels factory knows are needs-input, needs-approval, needs-driver-review, needs-peer-review, bug, baseline-approved
    And the library writes only the first five on issues
    And "baseline-approved" is read by guardrails CI on a PR and is never written by a factory command
    And any other label name given to the library fails with "unknown label <name>" and exit 2

  Scenario: Add a needs label to a clean card
    # Carried from: feature_block_and_clear.md "Block a card that is not blocked"
    # Runs: script
    Given issue 12 has no needs-* label
    When the library adds "needs-input" with the text "Which auth provider?"
    Then it runs "gh issue edit 12 --add-label needs-input"
    And it runs "gh issue comment 12" with first line "factory: needs-input" and the text in a block
    And the exit code is 0

  Scenario: A second needs label is refused
    # Target: TARGET.md "script-enforced"
    # Runs: script
    Given issue 12 has "needs-approval"
    When the library adds "needs-input"
    Then it exits 3 with "#12 already has needs-approval. Clear it first."
    And no label edit and no comment are made

  Scenario: Replace is one gh call
    # Target: new
    # Runs: script
    Given issue 12 has "needs-driver-review"
    When the library replaces it with "needs-peer-review"
    Then it runs one "gh issue edit 12 --remove-label needs-driver-review --add-label needs-peer-review"
    And the card is never seen with two needs-* labels or none between the two edits

  Scenario: Clear removes every needs label
    # Carried from: feature_block_and_clear.md "Clear a blocked card"
    # Runs: script
    Given issue 12 has "needs-input"
    When the library clears needs labels
    Then it runs "gh issue edit 12 --remove-label needs-input"
    And stdout is "#12: needs-input removed"

  Scenario: Clearing a card with no needs label is a no-op
    # Target: fixes feature_block_and_clear.md "Clearing a card that was never blocked still comments"
    # Runs: script
    Given issue 12 has no needs-* label
    When the library clears needs labels
    Then stdout is "#12 has no needs-* label. Nothing changed." and no comment is written
    And the exit code is 0

  Scenario: A repeat add writes no second comment
    # Carried from: feature_block_and_clear.md "A repeat block writes no second comment"
    # Runs: script
    Given issue 12 has "needs-input" and its latest "factory: needs-input" comment has the same text
    When the library adds "needs-input" with that text
    Then no label edit and no comment are made

  Scenario: A person added two labels by hand
    # Target: new
    # Runs: script
    Given issue 12 has "needs-input" and "needs-approval"
    When any command runs for card 12
    Then it exits 3 with "#12 has more than one needs-* label: needs-input, needs-approval"
    And audit lists the card as "multiple needs-* labels"

  Scenario: The bug label is not a needs label
    # Target: TARGET.md label table
    # Runs: script
    Then "bug" can sit on a card with one needs-* label
    And no command removes "bug"

  Scenario Outline: Who sets and who clears each label
    # Target: TARGET.md label table
    # Runs: script
    Then <label> is set by <setter> and cleared by <clearer>

    Examples:
      | label               | setter                                              | clearer                                                |
      | needs-input         | refine (open questions or failed run), implement (failure or needs-input) | refine at its start, implement at its start |
      | needs-approval      | refine (clean run)                                  | approve                                                |
      | needs-driver-review | implement (done), review peer (changes)             | review driver                                          |
      | needs-peer-review   | review driver (approve)                             | review peer, or implement --rebuild (which clears every needs-*) |
      | bug                 | validate (failure, on the new bug issue)            | nobody                                                 |
      | baseline-approved   | a person, on a PR                                   | nobody                                                 |

  Scenario: Labels are created once by install
    # Carried from: feature_setup_install.md "setup.mjs labels"
    # Runs: script
    Then the factory install command creates the five issue labels, checks that "baseline-approved" exists (the guardrails install creates it) and the library never creates labels
    And a missing label makes "gh issue edit --add-label" fail, and the command exits 3 with "label <name> is missing. Run factory:install."
```

## Changes from current

- `BLOCKED` and `PLEASE REVIEW` are removed. `BLOCKED` becomes `needs-input`. `PLEASE REVIEW` becomes `needs-approval` (spec review) or `needs-driver-review` and `needs-peer-review` (PR review). Reason: TARGET.md.
- "At most one `needs-*` label" is enforced. The old model allowed both `BLOCKED` and `PLEASE REVIEW` on one card (the inspect "send back" path did this), and `stopped.mjs` then showed only one.
- `block.mjs` and `clear.mjs` are deleted. Their job is one library function. The old bug where `clear` on a never-blocked card wrote a "cleared" comment is fixed.
- Re-running `refine` or `implement` clears `needs-input` at its start. `approve` refuses a card that has it. This closes a wording bug in the first TARGET.md table.
- Owner decision 8: a peer's "changes" no longer sets `needs-input`. It sets `needs-driver-review`. So no Review card ever has `needs-input` from a peer, and no command is missing.
- Owner decision 9: `baseline-approved` is the sixth label. It sits on PRs. The guardrails install creates it, and `factory:install` only checks that it exists. A PR that grows the guardrails baseline fails CI unless it has the label.
- Round 3: factory clears `needs-*` (including `needs-peer-review`) when `implement --rebuild` moves a card back. Build writes no label, not even on a ready PR it converts back to a draft.
- A missing label exits 3 (tool not ready), not 1.

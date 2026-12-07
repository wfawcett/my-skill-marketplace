# Feature: factory:approve (L1 command 3)

`factory:approve <key|n>` is a person saying the refined spec is good. It clears the label and moves the card from Backlog to Ready. It is all script.

**Target:** behavior/TARGET.md command 3.
**Carried from:** feature_inspect_stopped_cards.md "The person's choice on review" (approve moved Specify to Ready, then cleared the label as two steps).

```gherkin
Feature: factory:approve

  Scenario: Approve a refined card
    # Target: TARGET.md command 3
    # Runs: script (no AI)
    Given card 12 is in Backlog with the label "needs-approval"
    When "factory.mjs approve 12" runs
    Then it removes "needs-approval"
    And it moves the card Backlog -> Ready with reason "approved by <gh login>"
    And it posts one comment "factory: approved" with "by: <gh login>" and "time: <ISO>"
    And stdout is "#12: approved, now in Ready" and the exit code is 0

  Scenario Outline: Refusals change nothing
    # Target: TARGET.md "Refuse if the card has needs-input"
    # Runs: script
    Given card 12 is in <stage> with labels <labels>
    When "factory.mjs approve 12" runs
    Then the exit code is 3 and stderr shows "<message>"
    And no label, stage or comment changed

    Examples:
      | stage   | labels              | message                                                    |
      | Backlog | needs-input         | #12 has needs-input. Answer the questions and run refine.  |
      | Backlog | none                | #12 has no needs-approval. Run refine first.               |
      | Ready   | none                | #12 is in Ready, not Backlog                               |
      | Backlog | needs-peer-review   | #12 has needs-peer-review, not needs-approval              |

  Scenario: The two writes are ordered so a failure is visible
    # Target: fixes feature_inspect_stopped_cards.md "Approve runs move then clear in two steps"
    # Runs: script
    Given the stage move succeeds and the label removal fails
    Then the script retries the label removal once
    And if it still fails it exits 4 with "#12 is in Ready but still has needs-approval"
    And audit reports the card as "Ready with a needs-* label"

  Scenario: Approve is idempotent on a repeat
    # Target: new
    # Runs: script
    Given card 12 is already in Ready with no label
    When "factory.mjs approve 12" runs
    Then it exits 3 with "#12 is in Ready, not Backlog" and writes nothing

  Scenario: Approve does not read the spec
    # Target: TARGET.md "None" for AI work
    # Runs: script
    Then the script does not open engineering-design.md and makes no judgment on its content
    And the person is responsible for having read it
```

## Changes from current

- The old approve was a prose path inside the `inspect` skill: move `Specify` to `Ready`, then clear `PLEASE REVIEW`. It is now a script with refusals.
- `approve` demands `needs-approval`. TARGET.md says only "Clear `needs-*` labels" and "Refuse if `needs-input`". Refusing a card with no label stops a person approving a spec that refine never finished. DECIDED.
- The first TARGET.md label table said `approve` clears `needs-input`, but the command row says it refuses a card that has it. This file follows the command row, and TARGET.md now says the same.
- Exit codes follow the one table: refusals exit 3, a failed `gh` call exits 4.
- The old phrase "PLEASE REVIEW" is gone.

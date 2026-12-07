# Feature: factory:review, peer mode (L1 command 6)

Peer mode runs when the card has `needs-peer-review`. The AI walkthrough is the same as driver mode. The script writes differ: approve adds a GitHub approval on the PR. Changes sets `needs-driver-review` and posts the peer's comments, so the driver decides what happens next. The mode choice and the `--prepare` output are in `feature_cmd_review_driver.md`.

**Target:** behavior/TARGET.md command 6, owner decision 8.
**Carried from:** none. The old factory had no peer review.

```gherkin
Feature: factory:review peer mode

  Background:
    Given card 12 is in Review with the label "needs-peer-review"
    And issue 12 is assigned to "ana" (the driver)

  Scenario: The peer is not the driver
    # Target: new
    # Runs: script
    Given the gh login is "ana"
    When "factory.mjs review 12 --prepare" runs
    Then it exits 3 with "#12 is driven by ana. A peer must be someone else."

  Scenario: Prepare in peer mode
    # Target: TARGET.md command 6
    # Runs: script
    Given the gh login is "cy"
    When "factory.mjs review 12 --prepare" runs
    Then the JSON has mode "peer" and the same fields as driver mode
    And the exit code is 0

  Scenario: The walkthrough is the same
    # Target: TARGET.md "Same walkthrough as step 5"
    # Runs: AI (not testable by script)
    Then the AI follows the same checklist as driver mode in "feature_cmd_review_driver.md": human_attention first, the diff judged before the author's claim, the skeptic stance against the ladder, one test per acceptance criterion
    And it asks "approve or changes?" and runs no gh write command
    # Review checklist: the same as driver mode

  Scenario: Peer approves
    # Target: TARGET.md command 6
    # Runs: script
    When "factory.mjs review 12 --approve" runs as "cy"
    Then it runs "gh pr review <pr> --approve"
    And it clears "needs-peer-review"
    And it posts "factory: peer-review" with "result: approved", "by: cy", "time: <ISO>"
    And the card stays in Review with no label, ready for merge
    And stdout is "#12: approved by cy. Run factory:merge 12" and the exit code is 0

  Scenario: Peer asks for changes
    # Target: TARGET.md command 6, owner decision 8
    # Runs: AI then script
    Given the AI wrote the requested changes into "changes.md"
    When "factory.mjs review 12 --changes changes.md" runs as "cy"
    Then it runs "gh pr review <pr> --request-changes --body-file changes.md"
    And it replaces "needs-peer-review" with "needs-driver-review" in one call
    And it posts "factory: peer-review" with "result: changes", "by: cy", "time: <ISO>" and the changes text in a block
    And the card stays in Review
    And the exit code is 0

  Scenario: The driver then decides
    # Target: new (owner decision 8)
    # Runs: script
    Given the card has "needs-driver-review" after a peer asked for changes
    When the driver runs "factory.mjs review 12 --prepare"
    Then the mode is driver and "peer_changes" holds the peer's text
    And the driver either fixes the spec ("--changes", card to Backlog, labels cleared) or rejects the change ("--approve", card to "needs-peer-review")
    And no "needs-refine" label exists and no other label is written

  Scenario: Approval is fresh
    # Target: new
    # Runs: script
    Given the PR head moved after the peer's approval
    Then merge treats the approval as stale (see feature_cmd_merge.md)

  Scenario: Peer approve on a draft PR
    # Target: new
    # Runs: script
    Given the PR is still a draft
    Then "--approve" exits 3 with "PR #30 is a draft. The driver has not approved."
```

## Changes from current

- New command. Nothing in the old factory modeled a peer.
- Owner decision 8: the gap in TARGET.md ("who clears `needs-input` after a peer asks for changes") is closed. A peer's "changes" does not set `needs-input`. It sets `needs-driver-review`. The driver runs `review` and decides. The earlier open scenario and the `needs-refine` question are removed.
- A peer's GitHub "request changes" review stays on the PR, so `merge` refuses it until a peer approves again.
- The peer cannot be the driver. GitHub already blocks self-approval, and this check gives a clear message before the walkthrough. DECIDED.

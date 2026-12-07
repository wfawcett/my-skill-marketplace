# Feature: factory:review, driver mode (L1 command 5)

`factory:review <key|n>` has one entry point and two modes. A script reads the labels and picks the mode. This file covers the mode choice and the driver mode (label `needs-driver-review`). The AI walks the driver through the most important parts of the PR and asks for approval or changes. A script then does every GitHub write.

**Target:** behavior/TARGET.md commands 5 and 6 ("review picks driver or peer mode from the labels"), "PR review has one owner: factory review", owner decision 8.
**Carried from:** feature_inspect_stopped_cards.md "Inspect a PLEASE REVIEW card" (show the reason, wait for the person's choice), the old `minimal-reviewer` agent (judge the diff before reading the author's claim, skeptic stance).

The review is a skill with two script calls around the AI walk:

1. `factory.mjs review <n> --prepare` prints JSON: mode, PR number, diff stat, ranked files, `human_attention`, the `factory:build-evidence` block, spec path, and any peer changes.
2. The AI walkthrough.
3. `factory.mjs review <n> --approve` or `factory.mjs review <n> --changes <file>`.

```gherkin
Feature: factory:review driver mode

  Scenario Outline: The script picks the mode from the labels
    # Target: TARGET.md "The script decides, not the AI"
    # Runs: script
    Given card 12 is in Review with labels <labels>
    When "factory.mjs review 12 --prepare" runs
    Then the mode is <mode> and the exit code is <code>

    Examples:
      | labels              | mode                                 | code |
      | needs-driver-review | driver                               | 0    |
      | needs-peer-review   | peer                                 | 0    |
      | none                | none, "#12 has no review label"      | 3    |
      | needs-input         | none, "#12 has needs-input"          | 3    |
      | needs-driver-review, needs-peer-review | none, "more than one needs-* label" | 3 |

  Scenario: Wrong stage
    # Target: new
    # Runs: script
    Given card 12 is in Implement with needs-driver-review
    Then "factory.mjs review 12 --prepare" exits 3 with "#12 is in Implement, not Review"

  Scenario: Only the driver runs driver mode
    # Target: new (TARGET.md: "driver (the person who owns the card)")
    # Runs: script
    Given issue 12 is assigned to "ana" and the gh login is "ben"
    When "factory.mjs review 12 --prepare" runs in driver mode
    Then it exits 3 with "#12 is driven by ana, not ben"
    And "--as-driver" overrides this and the comment records "by: ben (override)"

  Scenario: The prepare output
    # Target: new
    # Runs: script
    Then the JSON holds mode, issue, pr, spec_path, build_evidence, human_attention, peer_changes, diff_stat and ranked_files
    And ranked_files is sorted by lines changed, highest first, and excludes lock files and generated files named in .gitattributes
    And the script reads only the PR, the issue comments and files already written, and changes nothing

  Scenario: human_attention comes from the PR evidence block
    # Target: new (owner decisions 3 and 13)
    # Runs: script
    Given the PR body has a "factory:build-evidence" block with "head_sha" equal to the PR head and a "humanAttention" list
    When "factory.mjs review 12 --prepare" runs
    Then the JSON "human_attention" is that list, unchanged
    And the list is printed first, before ranked_files
    And no file in the run folder is read, so the reviewer can be on any machine

  Scenario Outline: An evidence block that cannot be trusted
    # Target: new
    # Runs: script
    Given <condition>
    When "factory.mjs review 12 --prepare" runs
    Then "human_attention" is null and the JSON has the warning "<warning>"
    And the exit code is 0

    Examples:
      | condition                                          | warning                                                |
      | the block has no humanAttention key                | build evidence has no humanAttention. Human attention unknown. |
      | the block head_sha differs from the PR head        | build evidence is stale. Human attention unknown.      |
      | the block is not valid JSON                        | build evidence is not valid. Human attention unknown.  |

  Scenario: The evidence is read from the PR body
    # Target: new (owner decision: build puts the evidence in the PR body)
    # Runs: script
    Given the PR body has the "factory:build-evidence" block that build writes
    Then "build_evidence" in the JSON is the text of that block
    And "<run folder>/guardrails-result.json" is optional and review does not need it

  Scenario: A PR with no build evidence block
    # Target: new
    # Runs: script
    Given the PR body has no "factory:build-evidence" block
    Then "factory.mjs review 12 --prepare" exits 3 with "PR #30 has no factory:build-evidence block. Run factory:implement 12 --rebuild."

  Scenario: Peer changes are shown to the driver
    # Target: new (owner decision 8)
    # Runs: script
    Given the newest "factory: peer-review" comment has "result: changes" and no "factory: driver-review" comment is newer
    When "factory.mjs review 12 --prepare" runs in driver mode
    Then "peer_changes" holds that comment text and the peer login
    And otherwise "peer_changes" is null

  Scenario: The walkthrough
    # Target: TARGET.md "Walk the user through the most important parts of the PR"
    # Runs: AI (not testable by script)
    Then the AI works through this checklist
      | step | rule                                                                                                                          |
      | 1    | Show human_attention first. If it is null, say so.                                                                            |
      | 2    | Judge the diff before reading the author's claim. Read the diff and say what it does. Only then read the PR summary and the build evidence. |
      | 3    | Take a skeptic stance against the guardrails minimalism ladder. For each new file, function, dependency or abstraction, ask whether a lower rung of the ladder would do. Name each one that fails. |
      | 4    | For each acceptance criterion in the spec, show the test that the build evidence names. Report a criterion with no test.       |
      | 5    | If peer_changes is not null, show the peer's comments and give an opinion on each.                                            |
      | 6    | End by asking "approve or changes?" and run no gh write command.                                                              |
    # Review checklist: a transcript shows the diff summary before any quote of the PR body, one verdict per new file or abstraction, one line per acceptance criterion, and a final "approve or changes?"

  Scenario: Driver approves
    # Target: TARGET.md command 5
    # Runs: script
    When "factory.mjs review 12 --approve" runs in driver mode
    Then it runs "gh pr ready <pr>" to convert the draft
    And it replaces "needs-driver-review" with "needs-peer-review" in one call
    And it posts "factory: driver-review" with "result: approved", "by: <login>", "time: <ISO>"
    And the card stays in Review
    And stdout is "#12: PR #30 ready, needs-peer-review" and the exit code is 0

  Scenario: Driver rejects a peer's change
    # Target: new (owner decision 8)
    # Runs: script
    Given peer_changes is not null and the PR is already ready
    When "factory.mjs review 12 --approve" runs in driver mode
    Then it skips "gh pr ready" because the PR is not a draft
    And it replaces "needs-driver-review" with "needs-peer-review"
    And the comment has "result: approved" and "peer_changes: rejected"
    And the exit code is 0

  Scenario: Driver accepts a peer's change
    # Target: new (owner decision 8)
    # Runs: script
    Given peer_changes is not null and the AI wrote the spec update into "<run folder>/changes.md"
    When "factory.mjs review 12 --changes changes.md" runs in driver mode
    Then the card moves as in "Driver asks for changes"
    And the comment has "peer_changes: accepted"

  Scenario: Driver asks for changes
    # Target: TARGET.md command 5
    # Runs: AI then script
    Given the AI wrote the requested changes into "<run folder>/changes.md"
    When "factory.mjs review 12 --changes changes.md" runs in driver mode
    Then the script appends the text to the issue body under the heading "## Changes requested <ISO date>"
    And it clears "needs-driver-review"
    And it moves the card Review -> Backlog with reason "driver requested changes"
    And it posts "factory: driver-review" with "result: changes"
    And the exit code is 0

  Scenario: Empty changes are refused
    # Target: new
    # Runs: script
    Given changes.md is empty
    Then "--changes" exits 2 with "changes file is empty" and nothing changes

  Scenario: Approve fails halfway
    # Target: new
    # Runs: script
    Given "gh pr ready" succeeds and the label replace fails
    Then the script retries once, then exits 4 with "PR #30 is ready but #12 still has needs-driver-review"
    And re-running "--approve" skips "gh pr ready" because the PR is already ready
```

## Open questions

None. Owner decision 11 settles the PR: one PR per card, reused, converted back to a draft by `build.mjs pr`. Owner decision 13 settles the evidence: review reads the PR block.

## Changes from current

- Old review was a prose path inside `factory:inspect` (approve or "send back"). "Send back" only added `BLOCKED` and never moved the card. The new "changes" path updates the spec and moves the card to Backlog.
- Build's `minimal-reviewer` and `pr-auditor` agents and the factory human walkthrough overlapped. TARGET.md gives the human walkthrough to this command only. The old `minimal-reviewer` rules ("judge the diff before reading the author's claim" and the skeptic stance against the ladder) are now the walkthrough checklist.
- `--prepare` reads `humanAttention` and `head_sha` from the `factory:build-evidence` block in the PR body and checks the block `head_sha` equals the PR head. It no longer reads a file from the run folder of another machine. Before, it read an "audit evidence path" that no plugin wrote.
- The "no evidence block" message names `factory:implement --rebuild`, which accepts a card in Review.
- Owner decision 8: a peer's "changes" sets `needs-driver-review` and posts the comments. The driver decides in this command. There is no `needs-refine` label.
- The skill (AI) runs between two script calls. The label and stage writes never happen inside the AI step.
- Driver identity (assignee) is DECIDED here. TARGET.md does not say how a driver is known.
- Exit codes follow the one table. A failed `gh` call exits 4.

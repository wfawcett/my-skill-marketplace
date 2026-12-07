# Feature: factory:merge (L1 command 7)

`factory:merge <key|n>` squash-merges the PR of a card in `Review` and moves the card to `Validate`. It is all script. It refuses unless the required approvals and checks are in place. A person runs it. The old watcher never merged.

**Target:** behavior/TARGET.md command 7.
**Carried from:** feature_watcher_loop.md "Merge check moves In review cards" (the old code reacted to a merge a person made), feature_ci_gate.md "Finding the PR" (now by branch name).

```gherkin
Feature: factory:merge

  Background:
    Given card 12 is in Review with no needs-* label
    And its PR is number 30, on the branch stored on the issue, and its body first line is "Closes #12"

  Scenario: Merge
    # Target: TARGET.md command 7
    # Runs: script (no AI)
    Given PR 30 is not a draft, reviewDecision is APPROVED, every check is "pass" or "skipping", and mergeable is MERGEABLE
    When "factory.mjs merge 12" runs
    Then it runs "gh pr merge 30 --squash --delete-branch=false"
    And it re-reads the PR and requires state MERGED
    And it moves the card Review -> Validate with reason "PR #30 merged"
    And it posts "factory: merged" with "pr: 30", "sha: <merge commit>", "by: <login>", "time: <ISO>"
    And stdout is "#12: PR #30 merged, now in Validate" and the exit code is 0

  Scenario Outline: Refusals change nothing
    # Target: TARGET.md "Refuse otherwise"
    # Runs: script
    Given <condition>
    When "factory.mjs merge 12" runs
    Then the exit code is 3 and stderr shows "<message>"
    And "gh pr merge" is not called and the card does not move

    Examples:
      | condition                               | message                                    |
      | the card is in Implement                | #12 is in Implement, not Review            |
      | the card has needs-peer-review          | #12 has needs-peer-review                  |
      | the card has needs-driver-review        | #12 has needs-driver-review                |
      | the card has needs-input                | #12 has needs-input                        |
      | the PR is a draft                       | PR #30 is a draft                          |
      | reviewDecision is not APPROVED          | PR #30 has no approving review             |
      | reviewDecision is CHANGES_REQUESTED     | PR #30 has requested changes               |
      | a check fails                           | PR #30 check <name> failed                 |
      | a check is pending                      | PR #30 check <name> is pending             |
      | the PR has no checks                    | PR #30 has no checks                       |
      | mergeable is CONFLICTING                | PR #30 conflicts with the base branch      |
      | the branch is behind main (strict protection) | PR #30 is behind main. Run: gh pr update-branch 30 |
      | no PR for the card's branch             | no PR for branch <branch>                  |

  Scenario: The required approvals come from GitHub
    # Target: TARGET.md "Check required approvals and checks"
    # Runs: script
    Then the script trusts "reviewDecision" from gh, which already applies the branch protection rule
    And the script adds no approval count of its own

  Scenario: The merge call is refused by GitHub
    # Target: new
    # Runs: script
    Given every check passed in the script and "gh pr merge" exits non-zero
    Then the script exits 4 with the gh stderr and the card does not move

  Scenario: Merge succeeded and the move failed
    # Target: new
    # Runs: script
    Given "gh pr merge" succeeds and the stage move fails
    Then the script exits 4 with "PR #30 merged but #12 is still in Review"
    And re-running "factory.mjs merge 12" finds the PR already MERGED, skips the merge call, and moves the card

  Scenario Outline: A PR merged by hand is noticed
    # Target: new (the old watcher moved the card on every poll; L1 had no such step, found by the reviewer)
    # Runs: script
    Given a person merged PR 30 in GitHub and card 12 is in Review with labels <labels>
    When "factory.mjs merge 12" runs
    Then the script finds PR 30 MERGED and runs none of the label, draft, approval or check refusals
    And it clears every needs-* label
    And it moves the card Review -> Validate with reason "PR #30 was already merged by <login>"
    And it posts "factory: merged" with "pr: 30", "sha: <merge commit>", "by: <login>", "time: <ISO>" and "method: by hand"
    And "gh pr merge" is not called and the exit code is 0

    Examples:
      | labels              |
      | none                |
      | needs-peer-review   |
      | needs-driver-review |

  Scenario: A PR merged by hand while the card is in Implement
    # Target: new
    # Runs: script
    Given the card is in Implement and its PR is MERGED
    When "factory.mjs merge 12" runs
    Then it exits 3 with "#12 is in Implement, not Review. PR #30 is already merged. Nothing changed."
    And audit reports "merged-by-hand" for the card (see feature_audit.md)
```

## Changes from current

- New L1 command. Before, a person merged in GitHub and the watcher (every poll) moved the `In review` card to `Validate` or `Done`.
- The old rule "target is `Validate` only when the body has a `## Validation` heading, else `Done`" is dropped. The target is always `Validate`. `validate` handles an empty section (see `feature_cmd_validate.md`). Reason: one rule, no body-regex edge cases (`### Validation`, `## Validation steps`).
- The old merge detection becomes the "A PR merged by hand is noticed" scenarios, run when a person calls the command. Audit also reports a merge by hand. Moving the card without a person calling the command is an L2+ candidate.
- The PR is found from the branch name stored on the issue (`gh pr list --head <branch>`), not from a closing keyword. The branch name comes from owner decision 1.
- Exit codes follow the one table: refusals exit 3, a failed `gh` call exits 4.
- No `--auto` merge. The old `merge.auto` config key was dead and is gone.
- Strict branch protection: CLAUDE.md says the branch must be up to date with `main`. The command refuses and prints the fix. It does not update the branch itself. Whether it should is an open question in CHANGES.md.

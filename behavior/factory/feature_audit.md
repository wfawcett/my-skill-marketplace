# Feature: factory:audit (extra tool)

`factory:audit` checks board health and prints a ranked list of problems. A script finds and ranks every problem. The AI only offers to walk the list one item at a time. Audit changes nothing on the board.

Audit must not flag normal waiting. A card that waits for a person by design is listed in the table below and is never a finding, until the age limit in the flag table passes.

**Target:** behavior/TARGET.md "Extra tool: factory:audit" and the bulk fix "Audit `stuck` rule".
**Carried from:** feature_inspect_stopped_cards.md (`stopped.mjs` listed stopped cards with stage and reason), feature_ci_gate.md (failed CI and wait time), feature_watcher_loop.md (a stuck card holds the queue).

## Waiting by design (never flagged)

| Stage | Labels | Condition |
|---|---|---|
| Backlog | none | imported less than `audit.backlog_days` (default 7) ago |
| Backlog | any `needs-*` | always, until the `needs-*` age flag below |
| Ready | none | in stage less than `audit.ready_days` (default 7) |
| Implement | none | activity within `audit.implement_idle_hours` (default 2) |
| Review | any `needs-*` | always, until the `needs-*` age flag below (3 days) |
| Review | none | at least one approving review is present |
| Validate | none | activity within `audit.validate_days` (default 3) |
| Done | any | always |

## Flags, in rank order

Thresholds are config values. The defaults are the numbers shown. Rank is DECIDED.

| Rank | Kind | Rule |
|---:|---|---|
| 1 | `rate-limit` | `gh api rate_limit` core remaining is under `audit.rate_limit_percent` (default 10) percent of the limit |
| 2 | `ci-failed` | a draft PR has a check in bucket "fail" or "cancel" |
| 3 | `merged-by-hand` | a card in Review or Implement has a PR whose state is MERGED |
| 4 | `needs-old` | any `needs-*` label older than `audit.needs_days` (default 3) |
| 5 | `stalled-build` | card in Implement with no activity for `audit.implement_idle_hours` (default 2) |
| 6 | `validate-idle` | card in Validate with no activity for `audit.validate_days` (default 3) |
| 7 | `stuck` | a card not in the waiting table and not covered above: Backlog with no label older than 7 days, Ready with no label older than 7 days, Review with no label and no approving review |
| 8 | `inconsistent` | more than one `needs-*` label, a closed card outside Done, a move without a comment |

"Activity" is the newest of: the latest commit on the card's branch, the latest issue comment, the latest label change. The age of a `needs-*` label is the time of its "labeled" event on the issue. Inside one rank, older findings come first.

```gherkin
Feature: factory:audit

  Scenario: A clean board
    # Target: TARGET.md "returns a ranked list"
    # Runs: script
    Given no rule matches
    When "factory.mjs audit" runs
    Then stdout is "board is healthy" and the exit code is 0

  Scenario: Findings are printed ranked
    # Target: TARGET.md "returns a ranked list"
    # Runs: script
    Given a rate-limit finding, one ci-failed finding on #12 and one stuck finding on #7
    When "factory.mjs audit" runs
    Then stdout has one line per finding "<n>. <kind> #<card> <stage> <age> <detail>", in rank order
    And the exit code is 1

  Scenario: JSON output
    # Target: new (L2+ will read it)
    # Runs: script
    When "factory.mjs audit --json" runs
    Then stdout is a JSON array of {rank, kind, card, stage, labels, age_minutes, detail, suggested_command}
    And "suggested_command" is the L1 command that would address it, for example "factory.mjs implement 12"

  Scenario Outline: Waiting by design is not flagged
    # Target: TARGET.md bulk fix "Audit stuck rule"
    # Runs: script
    Given <state>
    Then audit reports nothing for the card

    Examples:
      | state                                                               |
      | card 7 in Backlog, no label, imported 2 days ago                    |
      | card 7 in Backlog with needs-input for 1 day                        |
      | card 9 in Ready, no label, in stage for 3 days                      |
      | card 12 in Implement, no label, last commit 30 minutes ago          |
      | card 6 in Review with needs-peer-review for 2 days                  |
      | card 6 in Review, no label, one approving review                    |
      | card 5 in Validate, no label, last comment 1 day ago                |
      | card 4 in Done, no label                                            |
      | a bug card in Backlog, no label, filed 1 day ago                    |

  Scenario Outline: Flags
    # Target: TARGET.md bulk fix "Audit stuck rule"
    # Runs: script
    Given <state>
    Then audit reports <finding>

    Examples:
      | state                                                          | finding                                                    |
      | gh rate limit remaining is 120 of 5000                         | rate-limit, "120 left (2%), resets at <time>"              |
      | draft PR of card 12 has a failed check "lint"                  | ci-failed #12 "check lint failed"                          |
      | card 12 in Review, its PR is MERGED                            | merged-by-hand #12 "PR #30 merged, card still in Review"   |
      | card 7 in Backlog with needs-input for 4 days                  | needs-old #7 "needs-input for 96 hours"                    |
      | card 6 in Review with needs-peer-review for 5 days             | needs-old #6 "needs-peer-review for 120 hours"             |
      | card 12 in Implement, no label, last commit 3 hours ago        | stalled-build #12 "no activity for 180 minutes"            |
      | card 5 in Validate, no label, last comment 4 days ago          | validate-idle #5 "no activity for 96 hours"                |
      | card 7 in Backlog, no label, imported 9 days ago               | stuck #7 "no label for 216 hours"                          |
      | card 9 in Ready, no label, in stage for 8 days                 | stuck #9 "no label for 192 hours"                          |
      | card 6 in Review, no label, no approving review                | stuck #6 "Review with no label and no approval"            |
      | card 8 closed and in Implement                                 | inconsistent #8 "closed card outside Done"                 |
      | card 3 with needs-input and needs-approval                     | inconsistent #3 "more than one needs-* label"              |
      | card 12 moved to Review with no "factory: moved" comment       | inconsistent #12 "move without comment"                    |

  Scenario: Thresholds are config values
    # Target: TARGET.md bulk fix "Thresholds are config values with these defaults"
    # Runs: script
    Given factory.json sets "audit.needs_days" to 10
    And card 7 has needs-input for 5 days
    Then audit reports nothing for card 7
    And with the key absent the same card is a needs-old finding

  Scenario: Audit reads only
    # Target: new
    # Runs: script
    Then audit makes no gh write call and no git write call
    And it pages through the board, the PRs and the issue comments

  Scenario: The AI walks the list
    # Target: TARGET.md "The AI offers to walk the list one item at a time"
    # Runs: AI (not testable by script)
    Given the skill ran "factory.mjs audit --json" and there are findings
    Then the AI shows the top item and asks whether to act on it
    And on yes it prints the suggested L1 command and does not run any command that changes a card without the person saying so
    And it moves to the next item only when the person asks
    # Review checklist: the transcript shows one item per turn, no gh or factory.mjs write command run without a yes, and the suggested command equals the JSON suggested_command

  Scenario: gh itself fails
    # Target: new
    # Runs: script
    Given the rate limit call fails
    Then audit prints a finding "audit-error: <message>" at rank 1 and still runs the other rules where gh works
    And the exit code is 4
```

## Changes from current

- New tool that replaces `stopped.mjs` and the `inspect` skill's list mode. Reason: with `BLOCKED` gone there is no "stopped" label to list.
- The old watcher log was the only place where a stuck queue showed. Audit makes the same problem visible on demand.
- The earlier `stuck` rule flagged every new Backlog card, every Ready card and every Review card after a peer approval, so it was noise. It is replaced by the waiting-by-design table and the flag table, which follow the owner bulk fix.
- A `needs-*` label older than 3 days is now a finding (`needs-old`). The earlier spec did not flag long waits on a label. The owner list does.
- New finding `merged-by-hand`: a PR merged in GitHub while the card is still in Review or Implement. The old watcher moved such a card. L1 had no such step until now.
- The rate-limit finding is a percent of the limit (10 percent), not a fixed 500 calls.
- Thresholds are config values with these defaults. They are in `feature_config_loading.md`.
- Exit codes follow the one table: findings exit 1, a failed `gh` read exits 4.
- `suggested_command` in JSON is added so L2+ and the AI walk can use it. It is a mapping in code, not a judgment.
- Audit does not clear or fix anything. The old `inspect` fixed and cleared `BLOCKED` cards in the person's session. That path is not carried (see `feature_l2_plus_candidates.md`).

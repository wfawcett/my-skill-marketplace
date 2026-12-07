# Feature: Decision log protocol (shared by the whole engineering kit)

# Target: rewritten. Today the protocol lives in build's `_shared/decision-log-protocol.md`, step 1 copies it forward from design, and the tags are `agent-inferred` and `human-answered`. In the target, one protocol belongs to the engineering kit (design and build). Every entry has a `source` of `spec`, `engineer` or `inferred-from-code`. A script writes and checks the file. The spec is kept in build's folder only because the kit has no behavior folder yet.

**Carried from:** old `feature_decision_log.md` (append-only, entry format, ticket delta, consumers).

```gherkin
Feature: Decision log protocol

  Background:
    Given one "decision-log.md" exists per run, in the run folder
    And factory downloaded it from the issue comment marked "factory: decision-log" before the step ran

  Scenario: One file for design and build
    # Target: TARGET.md, one decision log across design and build
    When engineering design appends an entry
    And later engineering build appends an entry
    Then both entries are in the same file
    And the file is not copied or rewritten between the two

  Scenario Outline: Source has exactly three values
    # Target: TARGET.md
    When an entry is appended with source "<source>"
    Then the script accepts it

    Examples:
      | source             |
      | spec               |
      | engineer           |
      | inferred-from-code |

  Scenario Outline: What each source means
    # Target: DECIDED, definitions the brief did not give
    Then "<source>" means <meaning>

    Examples:
      | source             | meaning                                                                 |
      | spec               | the product spec or the ticket states it                                |
      | engineer           | a person answered it in a question, a comment or a direct answer         |
      | inferred-from-code | an agent read the code and ruled without asking a person                 |

  Scenario: Any other source is rejected
    # Target: no free text tags
    When a caller appends an entry with source "agent-inferred", "unknown" or any other value
    Then the script exits 2
    And it appends nothing

  Scenario: Entries are appended by a script
    # Target: replaces the prose rule "append at the moment"
    When a step rules on something
    Then it runs "decision-log.mjs add --step <name> --source <source> --title <t> --ruling <r> --why <w> --cost-if-wrong <c>"
    And the script appends the entry and prints its id

  Scenario: Entry format
    # Target: fixed, so a script can read it
    Then the heading is "## D-<nnn> <ISO-8601 UTC time to the second> <step> <title>"
    And the bullets are "Source", "Ruling", "Why", "Cost if wrong" and optionally "Ticket delta" and "Out of repo"
    And the id counts up from D-001 with no gaps

  Scenario: An out-of-repo change is marked
    # Target: carried from old pr-auditor check 4, so "pr-lint" can find it
    Given a ruling needs a change outside this repo, such as another repo, a ticket or a system
    When the entry is added with "--out-of-repo <text>"
    Then the entry has the "Out of repo" bullet
    And "pr-lint" requires the entry id to appear in the PR body

  Scenario Outline: Only product and technical rulings are logged
    # Target: removes noise. Process choices are ledger facts, not decisions
    Given a step makes the process choice "<choice>"
    Then it appends no entry
    And the ledger records the fact

    Examples:
      | choice                          |
      | split a task                    |
      | retry a task                    |
      | retest after a changed test     |
      | order of tasks                  |

  Scenario: Things that were not ambiguous are not logged
    # Target: carried
    Given a choice such as "used the variable name from the existing file"
    Then no entry is appended

  Scenario: Entries are never edited or deleted
    # Target: carried, now script-enforced
    Then "decision-log.mjs" offers no edit or delete command
    And a ruling that overturns an earlier one is a new entry with "Supersedes: D-<nnn>"
    And "decision-log.mjs check" exits 1 when an earlier entry text changed since the last recorded hash

  Scenario: The log lives outside the tracked tree
    # Target: owner decision 4. Fixes git clean and git restore removing it, and removes the scope-drift problem
    Then the run folder is outside the worktree
    And no build step can delete the log by a git command in the worktree
    And no step commits the log to a branch
    And the scope check never sees it

  Scenario: The issue is the long-term home of the log
    # Target: owner decision 4. Factory or a script moves the file, not build
    Then factory downloads the log from the issue before build starts
    And after build appends entries, a script uploads the updated log back to the issue
    And build itself does not call the upload

  Scenario: A ticket change carries a Ticket delta
    # Target: carried, with no second file
    Given a ruling changes, drops or contradicts a ticket FR, AC or named path
    When the entry is added with "--ticket-delta <text>"
    Then the entry has the "Ticket delta" bullet
    And no "ticket-update.md" is written

  Scenario Outline: Design sources map onto the three values
    # Target: owner bulk fix, the mapping table from the design contract's values. This is the only copy of the table: refine cites it and does not repeat it
    # The "user" and "code" rows are extra mapped values, unverified, confirm with design. TARGET.md lists only the other five.
    When the design contract row has the source "<design>"
    Then "decision-log.mjs" maps it to <log>

    Examples:
      | design      | log                                                       |
      | spec        | spec                                                      |
      | engineer    | engineer                                                  |
      | user        | engineer                                                  |
      # the "user" row above and the "code" row below are unverified, confirm with design
      | inferred    | inferred-from-code                                        |
      | AI-inferred | inferred-from-code                                        |
      | code        | inferred-from-code                                        |
      | unknown     | no value, and it stops "build.mjs init" with exit 3 needs-input |

  Scenario: An unknown source stops the run
    # Target: owner bulk fix
    Given a design decision row has source "unknown"
    When the caller runs "build.mjs init"
    Then it exits 3
    And "run-result.json" has status "needs-input"
    And its "questions" array names the row and asks for a ruling
    And the log gets no entry for that row

  Scenario Outline: Consumers
    # Target: the full list, each a script
    Then "<consumer>" reads the log to <purpose>

    Examples:
      | consumer                  | purpose                                                              |
      | build.mjs init            | check source values and seed entries from the spec's decision rows   |
      | challenger agent          | judge behavior against decisions that already exist                  |
      | build.mjs pr              | build "Differences from ticket" and "Decisions to check"             |
      | factory review            | decide which decisions the walkthrough shows                         |

  Scenario: Build never logs for the factory worker
    # Target: removes a same-name file with a different format
    Then factory writes no "decision-log.md" of its own
    And it uses "run-result.json" and the issue comments instead
```

## Changes from current

- Tags `agent-inferred` and `human-answered` become `inferred-from-code` and `engineer`. A third tag, `spec`, is new.
- Removed: the dead "autopilot" channel, minute-resolution timestamps, `ticket-update.md`, the Step 1 only creation point, the consumer list that omitted three readers, and consumer `report-build-summary`.
- Process choices (split, retry, retest) are not logged. They live in the ledger.
- The log is a file in the run folder. The issue holds the long-term copy as comments marked `factory: decision-log`.

## Open questions

- The kit has no behavior folder. This spec stays in `build/` until it has one.

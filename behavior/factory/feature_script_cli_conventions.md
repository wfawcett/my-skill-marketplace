# Feature: Script conventions (one CLI, one exit-code table)

Every factory command is a subcommand of one script, `scripts/factory.mjs <command> <key|n> [flags]`. The commands share one small library. The library parses arguments, resolves a Jira key or an issue number, wraps `gh` with no shell, and maps errors to exit codes. A person runs the same command a skill runs. Higher automation levels (L2 to L4, OPEN) call these same commands.

**Target:** behavior/TARGET.md, design rules 1 and 5.
**Carried from:** feature_script_cli_conventions.md (old): argument parsing, no-shell `gh`, exit codes 1 and 2, first-line comment markers.

Exit codes: the one table for every plugin script (TARGET.md, bulk fixes). Factory cites it and defines no codes of its own.

| Code | Meaning | Factory examples |
|---:|---|---|
| 0 | Success or green. | The card is where the command promised. `audit` found nothing. |
| 1 | Failed: checks or findings failed, build failed. | A headless run that reports `failed` with `failure_kind` `code`. `audit` found problems. A self-test step failed. |
| 2 | Usage or config error. Nothing changed. | Bad arguments, invalid `factory.json`, unknown key. |
| 3 | A person must act: needs-input, refused precondition, tool not ready. | The card is in the wrong stage or has the wrong label. `needs-input` was set. `guardrails.json` is missing. `gh` lacks the `project` scope. |
| 4 | Environment or external failure: `gh`, `git`, Jira, MCP, rate limit, timeout. | A `gh` call failed. The Atlassian MCP is not connected. A headless run timed out or reported `failure_kind` `environment`. |

Failed-run label rule (stated here once, every command cites it): exit 3 means a person must act and nothing else is wrong. Exit 1 or 4 may also set `needs-input` when the person must re-run the command after a failure. A command that sets `needs-input` on a failed run posts the comment `factory: needs-input` with the reason. No command uses a separate failed-run marker.

```gherkin
Feature: Script conventions

  Scenario Outline: A card is named by Jira key or issue number
    # Target: TARGET.md "Each command takes a Jira key or a GitHub issue number"
    # Runs: script
    When a command is called with "<arg>"
    Then the result is <result>

    Examples:
      | arg       | result                                                                                      |
      | 12        | issue number 12                                                                             |
      | AIP-68    | the issue whose body first line is "Jira: AIP-68", looked up with gh                        |
      | 012       | usage error "<key|n> must be a number or a Jira key", exit 2                                |
      | abc       | the same usage error, exit 2                                                                |
      | AIP-99    | when no issue has that first line: error "no issue is linked to AIP-99", exit 2             |

  Scenario: Two issues claim one Jira key
    # Target: new
    # Runs: script
    Given issues 12 and 40 both start with "Jira: AIP-68"
    When a command is called with "AIP-68"
    Then it fails with "AIP-68 matches issues 12, 40" and exit 2

  Scenario: Positional arguments come first
    # Carried from: feature_script_cli_conventions.md "Positional arguments come first"
    # Runs: script
    When "factory.mjs approve" runs with no card
    Then stderr shows "factory: missing <key|n>" and the exit code is 2

  Scenario Outline: Argument errors
    # Carried from: feature_script_cli_conventions.md "Argument errors"
    # Runs: script
    When a command is called with "<args>"
    Then stderr shows "factory: <message>" and the exit code is 2

    Examples:
      | args                     | message                   |
      | approve 12 extra         | unknown argument extra    |
      | approve 12 --bogus 1     | unknown argument --bogus  |
      | approve 12 --reason=x    | unknown argument --reason=x |
      | approve 12 --reason      | --reason needs a value    |

  Scenario: An unknown command lists the commands
    # Target: new
    # Runs: script
    When "factory.mjs frobnicate 12" runs
    Then stderr shows "factory: unknown command frobnicate (import, refine, approve, implement, review, merge, validate, audit, install)"
    And the exit code is 2

  Scenario: gh runs without a shell
    # Carried from: feature_script_cli_conventions.md "gh runs without a shell and failures throw"
    # Runs: script
    When a command calls gh
    Then it uses execFileSync("gh", args) with utf8 output
    And a non-zero gh exit stops the command with "factory: Command failed: gh ..." on stderr and exit 4

  Scenario: One error handler covers sync and async work
    # Target: fixes the old duplicated catch in watcher.mjs and watcher-ctl.mjs
    # Runs: script
    When any command throws, sync or async
    Then one wrapper prints "factory: <message>" and maps a usage or config error to 2, a refusal or a needs-input outcome to 3, an environment or external error (gh, git, Jira, MCP, rate limit, timeout) to 4, any other failure to 1

  Scenario Outline: Every command uses the one exit-code table
    # Target: new (owner bulk fix: one exit-code table for every plugin script)
    # Runs: script
    When a command ends with <outcome>
    Then the exit code is <code>

    Examples:
      | outcome                                                  | code |
      | the card is where the command promised                   | 0    |
      | audit lists one or more findings                         | 1    |
      | a headless run reports failed, failure_kind code         | 1    |
      | a headless run reports failed, failure_kind environment  | 4    |
      | a dirty worktree, the wrong branch or a missing prerequisite (a build or factory refusal) | 3, with needs-input and a result file; never 2 |
      | an unknown argument                                      | 2    |
      | an invalid factory.json                                  | 2    |
      | the card is in the wrong stage                           | 3    |
      | needs-input was set                                      | 3    |
      | a gh call fails                                          | 4    |
      | the Atlassian MCP is not connected                       | 4    |
      | a headless run fails and the person must re-run          | 1 or 4, with needs-input set |
      | a refused precondition: bad name or bad arguments        | 2    |
      | a refused precondition: missing prerequisite or a state a person must fix | 3 |

  Scenario: The comment first line is a machine marker
    # Carried from: feature_script_cli_conventions.md "A comment's kind is its first line"
    # Runs: script
    Then every comment a command writes starts with a first line "factory: <event>"
    And the events are "moved", "needs-input", "needs-approval", "approved", "driver-review", "peer-review", "merged", "validated", "bug-filed", "branch", "engineering-design", "decision-log"
    And a comment over 60,000 characters is split into numbered comments, each with the same first line and a "part: <i>/<n>" second line
    And the second line onward are "key: value" lines, with "time: <ISO 8601 UTC>" always present
    And a command reads its earlier comments by that first line only

  Scenario: Comment lines carry one line of text
    # Target: fixes the old raw-newline issue in need/why/solution
    # Runs: script
    When a value written to a "key: value" line contains a newline
    Then the script collapses whitespace to single spaces and cuts it at 500 characters
    And long text (open questions, evidence) goes in a block after a blank line, never in a key line

  Scenario: Every read of a card paginates
    # Target: fixes the old 500-item and 30-comment limits
    # Runs: script
    When a command reads the board, issue comments or open PRs
    Then it pages until gh reports no more results
    And no command depends on gh's default page size

  Scenario: Every command that changes a card re-reads it first
    # Carried from: feature_move_card.md "A person moved the card first"
    # Runs: script
    Then the stage and labels are read just before the first write
    And a mismatch with the command's precondition exits 3 with "#<n> is in <stage> with <labels>, expected <expected>. Nothing changed."

  Scenario: Times are ISO 8601 in UTC
    # Carried from: feature_script_cli_conventions.md "Times are ISO 8601 in UTC"
    # Runs: script
    Then every "time:" line uses new Date().toISOString()
```

## Changes from current

- One entry script and one library replace seven scripts that each parsed their own arguments (`move`, `block`, `clear`, `stopped`, `run-phase`, `ci-gate`, `watcher*`). Reason: rule 1 and rule 3.
- A Jira key is a valid card name. The old scripts took only an issue number. Reason: TARGET.md says so.
- The old `BLOCKED` and `PLEASE REVIEW` constants and the dead `labels` config key are gone. The label rules are in `feature_label_rules.md`.
- Exit codes follow the one table in TARGET.md for every plugin. Before, factory used 1 (any failure), 2 (usage), 3 (refused, only in `move.mjs` and `run-phase.mjs`) and a draft meaning of 4 (needs a person). Now 3 means a person must act (a refusal or `needs-input`) and 4 means an environment or external failure. A failed `gh` call moves from 1 to 4.
- Round 3: dirty tree, wrong branch and missing prerequisite are exit 3, never 2. Exit 2 is only for bad arguments or an invalid file. Factory exit 1 or 4 for a headless run comes from `failure_kind` in `run-result.json`, not from a build exit code.
- Pagination is a rule, not a per-script choice. Fixes the open issues about `--limit 500` and unpaged comments.
- Numeric check on the issue argument moves to the library. Before, only two scripts checked it.
- The `Jira: <KEY>` first line as the link between a Jira ticket and an issue is DECIDED here. TARGET.md says only "Link the Jira key".

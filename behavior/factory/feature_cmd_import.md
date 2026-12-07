# Feature: factory:import (L1 command 1)

`factory:import <jira-key>` copies a Jira ticket into a GitHub issue and puts the issue on the board in `Backlog`. It is a script plus one short AI read step. The skill dispatches the `atlassian-worker:jira-reader` agent to read the ticket through the Atlassian MCP. The agent writes the ticket to a file. The script then creates the issue and does every GitHub write.

**Target:** behavior/TARGET.md command 1, owner decision 10.
**Carried from:** none. The old factory had no import. Cards were made by hand.

Steps:

1. `factory.mjs import <key> --check` validates the key and the config and refuses a key that is already imported.
2. The skill dispatches `atlassian-worker:jira-reader`. It writes `<run folder>/ticket.json`.
3. `factory.mjs import <key> --ticket <run folder>/ticket.json` creates the issue and the board item.

`ticket.json` has the shape `{ "schema": "jira-ticket/1", "status": "ok | unavailable", "key": "AIP-68", "summary": "text", "description": "Markdown", "reason": "text or null" }`.

```gherkin
Feature: factory:import

  Background:
    Given factory.json is valid with board.repo "o/r" and jira.base_url "https://x.atlassian.net"

  Scenario: Import a ticket
    # Target: TARGET.md command 1
    # Runs: script
    Given ticket.json has status "ok", key "AIP-68", summary "Add export" and a description
    When "factory.mjs import AIP-68 --ticket ticket.json" runs
    Then it runs "gh issue create --repo o/r --title '[AIP-68] Add export' --body-file <file>"
    And the body first line is "Jira: AIP-68", then a blank line, then the description from ticket.json
    And it runs "gh project item-add <n> --owner o --url <issue url>"
    And it sets the stage to Backlog with the option id from board.options.Backlog
    And it assigns the issue to the person running the command
    And the issue has no label
    And stdout is "#<issue>: imported AIP-68 into Backlog" and the exit code is 0

  Scenario: The Jira read is an AI step
    # Target: new (owner decision 10)
    # Runs: AI (not testable by script)
    Given the skill ran "factory.mjs import AIP-68 --check" and it exited 0
    When the skill dispatches atlassian-worker:jira-reader for AIP-68
    Then the agent reads the ticket through the Atlassian MCP and writes ticket.json
    And it copies the summary and the description without summarising, reordering or dropping a section
    And it converts the description to Markdown and changes no words
    And it reads and writes nothing else in Jira
    # Review checklist: compare ticket.json "description" with the Jira description. Every heading, list item and acceptance criterion in Jira is in the file, in the same order.

  Scenario Outline: Key must look like a Jira key
    # Target: new
    # Runs: script
    When "factory.mjs import <arg>" runs
    Then stderr shows "factory: <message>" and the exit code is 2
    And Jira and gh are not called

    Examples:
      | arg     | message                               |
      | 12      | import takes a Jira key, not a number |
      | aip-68  | <key> must be a Jira key like AIP-68  |
      | (none)  | missing <jira-key>                    |

  Scenario: Importing the same key twice
    # Target: new
    # Runs: script
    Given issue 12 already starts with "Jira: AIP-68"
    When "factory.mjs import AIP-68 --check" runs
    Then it exits 3 with "AIP-68 is already imported as #12" and creates nothing
    And the skill does not dispatch the Jira read

  Scenario Outline: The Jira read is not available
    # Target: new (owner decision 10)
    # Runs: script
    Given <condition>
    When "factory.mjs import AIP-68 --ticket ticket.json" runs
    Then it exits 4 with "<message>"
    And no issue is created and no board write is made

    Examples:
      | condition                                                    | message                                                   |
      | ticket.json has status "unavailable", reason "MCP not connected" | Atlassian MCP is not connected. Nothing imported.     |
      | ticket.json is missing                                       | no ticket.json. The Jira read did not run. Nothing imported. |
      | ticket.json has status "unavailable", reason "404"           | Jira: AIP-68 not found or not readable. Nothing imported. |

  Scenario: ticket.json does not match the key
    # Target: new
    # Runs: script
    Given ticket.json has key "AIP-70" and the command key is "AIP-68"
    Then it exits 2 with "ticket.json is for AIP-70, not AIP-68" and creates nothing

  Scenario: Jira works but the board write fails
    # Target: new
    # Runs: script
    Given the issue was created and "gh project item-add" fails
    Then it exits 4 with "#<n> was created but is not on the board. Run: factory.mjs import AIP-68 --resume <n>"
    And "--resume <n>" adds the existing issue to the board in Backlog and writes nothing else

  Scenario: The spec body is not rewritten
    # Target: TARGET.md "create the GitHub issue with the spec body"
    # Runs: script
    Then the script copies the description from ticket.json byte for byte and does not summarise or reformat sections
    And attachments and comments from Jira are not copied

  Scenario: The spec has no description
    # Target: new
    # Runs: script
    Given the ticket.json description is empty
    Then it exits 2 with "AIP-68 has no description. Nothing imported."
```

## Open questions

- Copying Jira attachments, comments and linked tickets is out of scope. Whether it is needed is not decided.

## Changes from current

- New command. No old file maps to it.
- Owner decision 10: import reads Jira through the Atlassian MCP with the `atlassian-worker:jira-reader` agent. It is script plus a short AI read step, not script only. `atlassian-worker` is a declared dependency again. When the MCP is not connected, import exits 4 and changes nothing.
- The "link the Jira key" rule is the first body line `Jira: <KEY>`, so that `factory.mjs <command> AIP-68` can find the issue (see `feature_script_cli_conventions.md`).
- Assigning the issue to the importer makes that person the driver (the card's owner). TARGET.md does not say how the driver is known. DECIDED.
- Exit codes follow the one table: "already imported" is a refusal (3), a Jira or board failure is environment (4).

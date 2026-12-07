# Feature: Config loading (factory.json)

The factory reads one config file at the repo root. It holds the board ids, the Jira connection, and a few limits. It does not hold stage commands, stage lists, labels or poll settings. The file is JSON and is read with `JSON.parse`. A script validates every key and reports all errors in one run.

**Target:** behavior/TARGET.md design rules 1 and 3; board model.
**Carried from:** feature_config_loading.md (old): path resolution order, `board.*` keys.
**Format decision:** owner decision 6: the config stays JSON, file `factory.json`.

```gherkin
Feature: Config loading

  Scenario Outline: Where the config path comes from
    # Carried from: feature_config_loading.md "Where the config path comes from"
    # Runs: script
    Given --config is <flag> and FACTORY_CONFIG is <env>
    When a command loads its config
    Then it reads <path>

    Examples:
      | flag      | env       | path                           |
      | /a/f.json | /b/f.json | /a/f.json                      |
      | (absent)  | /b/f.json | /b/f.json                      |
      | (absent)  | (unset)   | factory.json in the repo root  |

  Scenario: The path is made absolute once
    # Carried from: feature_config_loading.md "The watcher and watcher-ctl resolve the path to absolute"
    # Runs: script
    Then the library resolves the path to absolute before any child process starts
    And every child process receives the absolute path

  Scenario: A missing file
    # Carried from: feature_config_loading.md "A missing file is a usage error"
    # Runs: script
    When no file exists at the path
    Then the command fails with "no factory.json at <path> (set FACTORY_CONFIG or run factory:install)" and exit 2

  Scenario: The file is not valid JSON
    # Target: replaces feature_yaml_parser.md
    # Runs: script
    Given the file holds "{oops"
    Then the command fails with "factory.json is not valid JSON: <parser message with line and column>" and exit 2

  Scenario: All errors are reported together
    # Target: new
    # Runs: script
    Given the file has two bad keys
    Then the message lists both, one per line, and the exit code is 2
    And no gh call has been made

  Scenario: Required keys
    # Target: new
    # Runs: script
    Then these keys are required
      | key                  | rule                                                         |
      | board.repo           | text matching OWNER/REPO, not the placeholder OWNER/REPO     |
      | board.owner          | non-empty text                                               |
      | board.project_number | integer greater than 0                                       |
      | board.project_id     | non-empty text, not "PROJECT_ID"                             |
      | board.field_id       | non-empty text                                               |
      | board.field_name     | non-empty text                                               |
      | board.options        | an object with exactly the six stages as keys                |
      | jira.base_url        | https URL                                                    |

  Scenario: Every stage has a real option id
    # Target: fixes the old "OPTION_ID placeholder passes every check"
    # Runs: script
    Given board.options.Review is "OPTION_ID" or empty
    Then the command fails with "board.options.Review is not set" and exit 2

  Scenario: The stages are fixed in code
    # Target: TARGET.md "Stages (column)"
    # Runs: script
    Then the stage names Backlog, Ready, Implement, Review, Validate, Done are constants
    And board.options maps each constant to an option id
    And a "stages" key in the file is an error "unknown key stages"

  Scenario Outline: Optional keys have defaults and are checked
    # Carried from: feature_config_loading.md "ci_wait_minutes is checked and defaulted"
    # Runs: script
    Given <key> is <value>
    Then <result>

    Examples:
      | key                          | value  | result                                                         |
      | headless.implement_timeout_minutes | absent | it is 150 (more than build's CI wait plus its fix rounds)  |
      | headless.refine_timeout_minutes    | absent | it is 60                                                 |
      | headless.validate_timeout_minutes  | absent | it is 60 (DEFAULT, owner has not confirmed)              |
      | headless.validate_timeout_minutes  | 0      | error "headless.validate_timeout_minutes must be a positive whole number", 2 |
      | headless.implement_timeout_minutes | 0      | error "headless.implement_timeout_minutes must be a positive whole number", 2 |
      | headless.timeout_minutes     | 60     | error "unknown key headless.timeout_minutes", 2                |
      | headless.model               | absent | it is "sonnet"                                                 |
      | headless.refine_max_turns    | absent | it is 60                                                       |
      | headless.implement_max_turns | absent | it is 150                                                      |
      | headless.validate_max_turns  | absent | it is 60                                                       |
      | audit.rate_limit_percent     | absent | it is 10                                                       |
      | audit.needs_days             | absent | it is 3                                                        |
      | audit.implement_idle_hours   | absent | it is 2                                                        |
      | audit.validate_days          | absent | it is 3                                                        |
      | audit.backlog_days           | absent | it is 7                                                        |
      | audit.ready_days             | absent | it is 7                                                        |
      | audit.needs_days             | 0      | error "audit.needs_days must be a positive whole number", 2    |

  Scenario: Unknown keys are errors
    # Target: fixes the old dead keys "labels" and "merge.auto"
    # Runs: script
    Given the file has the key "labels", "merge" or "poll_seconds"
    Then the command fails with "unknown key <name>" and exit 2

  Scenario: The file is read on every command
    # Carried from: feature_config_loading.md "The watcher reads the config once" (inverted)
    # Runs: script
    Then each command loads and validates the file at its start
    And no command keeps config in memory between runs
```

## Changes from current

- `factory.yml` becomes `factory.json`. The hand-written YAML parser is deleted (see `feature_yaml_parser.md` in CHANGES.md). Reason: the parser silently misread comments, same-indent lists and lines with no colon. A standard parser fails loudly.
- Removed keys: `stages`, `commands.<stage>.*`, `simple_spec`, `poll_seconds`, `labels`, `merge.auto`, `ci_wait_minutes` (build owns the CI wait now), per-stage `model`, `max_turns` and `allowed_tools`. Reason: stage logic now lives in plugin code and prompt files, not in prose in the config (TARGET.md rule 3, and the old "stage commands as prose in factory.yml" contradiction). Poll and attempt settings belong to L2+ and are OPEN.
- New keys: `jira.base_url`, `headless.*`, `audit.*`. Names and defaults are DECIDED here. The values 60 and 150 for max turns come from the old Ready template (60) and the old example In progress command (150). The one timeout is split into `headless.implement_timeout_minutes` (150) and `headless.refine_timeout_minutes` (60), because build's CI wait and fix rounds are longer than 60 minutes. `headless.validate_max_turns` (60) is new.
- Round 3: `headless.validate_timeout_minutes` (60, DEFAULT) is new, for agentic validate.
- Round 3: factory holds no allow list or deny list key. The guardrails `headless` section owns them.
- Placeholder ids now fail validation. Before, `OPTION_ID` and `project_number: 0` passed.
- Validation covers every key at load. Before, only `simple_spec` and `ci_wait_minutes` were checked.
- Jira credentials are not in this file. `import` reads Jira through the Atlassian MCP and the `atlassian-worker:jira-reader` agent (owner decision 10). `jira.base_url` is only used to write the ticket link.
- The audit keys are the owner's thresholds for the `stuck` rule and its flags, as config defaults. The old `audit.stall_minutes`, `audit.stuck_hours` and `audit.rate_limit_floor` are gone.

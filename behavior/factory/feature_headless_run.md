# Feature: Headless run (the one place a script starts the AI)

`refine`, `implement` and agentic `validate` each need an AI session with nobody present. A shared script function starts `claude -p` in a worktree with a fixed prompt file, a fixed tool list, a timeout and one result file. It checks the result file against the single schema `run-result/1` and returns a plain verdict to the command. It never touches the board. The command does that.

**Target:** behavior/TARGET.md commands 2 and 4, owner decision 2 (one result contract).
**Carried from:** feature_run_phase.md (launch arguments, result classification, stage folder, usage sums), feature_factory_worker_agent.md (never ask, result file written last), feature_watcher_loop.md (SIGTERM kills the process group).

## The result file

Every headless run writes `<run folder>/run-result.json`. Build, design and the validation agent all use this one shape. There is no `result.json`, no `build-result.json` and no `open_questions`.

```json
{ "schema": "run-result/1",
  "status": "done | failed | needs-input",
  "questions": ["text"],
  "reason": "text or null",
  "failure_kind": "code | environment (required when status is failed, else absent)",
  "evidence": {
    "pr_url": "https://github.com/o/r/pull/30",
    "head_sha": "abc123",
    "gate_result_path": "<run folder>/guardrails-result.json",
    "ac_trace_path": "<run folder>/ac-trace.json" } }
```

`questions` is empty unless `status` is `needs-input`. `evidence` is optional and every key inside it is optional. A `needs-input` result with an empty `questions` array is invalid and becomes `failed`. A `failed` result must carry `failure_kind`. Without it the verdict is `failed` with reason "missing failure_kind", and the command exits 1. Factory derives its exit code from the verdict and `failure_kind` only. It never reads a build exit code.

```gherkin
Feature: Headless run

  Background:
    Given the worktree is "/w" and the repo root is "/r"
    And the run folder is "/r/.tmp/factory/<n>/<command>/", outside the worktree
    And the config has headless.model "sonnet", headless.implement_timeout_minutes 150, headless.refine_timeout_minutes 60 and headless.validate_timeout_minutes 60

  Scenario: The prompt comes from a file in the plugin
    # Target: replaces stage commands as prose in factory.yml
    # Runs: script
    Then the prompt is read from "prompts/refine.md", "prompts/implement.md" or "prompts/validate.md" in the plugin
    And placeholders {{issue}}, {{jira_key}}, {{branch}}, {{run_folder}} and {{result_file}} are filled by the script
    And a placeholder left unfilled stops the run with exit 2 before claude starts

  Scenario: The launch arguments
    # Carried from: feature_run_phase.md "The worker is launched headless"
    # Runs: script
    Given an old run-result.json exists
    When the script starts a run
    Then it deletes the old run-result.json first
    And it runs claude with cwd /w and these arguments
      | -p                | <prompt>                                         |
      | --output-format   | json                                             |
      | --model           | headless.model                                   |
      | --max-turns       | headless.refine_max_turns, implement_max_turns or validate_max_turns |
      | --permission-mode | acceptEdits                                      |
    And the environment variable GUARDRAILS_PROFILE is "headless" (see the next scenario)
    And factory passes no allow list and no deny list
    And stdin is ignored and stdout is saved as claude-result.json

  Scenario: One log file per attempt
    # Target: new (the old worker wrote one claude.log and overwrote it on every attempt)
    # Runs: script
    When the script starts a run at 2026-12-06T10:00:00Z
    Then stderr is saved as "claude-20261206T100000Z.log" in the run folder
    And an earlier log is not overwritten

  Scenario: No agent file
    # Target: replaces the factory:factory-worker agent
    # Runs: script
    Then the launch has no "--agent" argument
    And the prompt file names the engineering skills directly with their full "plugin:skill" names

  Scenario: The AI is told nobody is present
    # Carried from: feature_factory_worker_agent.md "Minimal defaults instead of questions"
    # Runs: AI (not testable by script)
    Then the prompt says to ask no question and to take the minimal default when one exists
    And it says to log each default in the decision log with source "inferred-from-code" or "engineer"
    And it says a question with no default goes in "questions" with status "needs-input", and is never asked
    # Review checklist: the prompt file contains each of the three sentences above, and the file ends with the instruction to write run-result.json last

  Scenario Outline: Factory sets the headless profile and keeps no list
    # Target: TARGET.md "Headless profile" (owner: allow and deny belong to guardrails only)
    # Runs: script
    Given the command is <command>
    When the script starts the run
    Then the environment of the claude process has GUARDRAILS_PROFILE "headless"
    And the launch carries no allow list and no deny list of factory's own
    And what the AI may and may not run is decided by the guardrails headless profile (the `headless` section in behavior/guardrails/feature_definition_of_good.md, enforced by behavior/guardrails/feature_guard.md), which this file does not copy

    Examples:
      | command   |
      | refine    |
      | implement |
      | validate  |

  Scenario: Agentic validate gets the profile too
    # Target: TARGET.md "Headless profile"
    # Runs: script
    Given validate mode is agentic
    Then the launch sets GUARDRAILS_PROFILE "headless", the same as refine and implement
    And a manual validate starts no claude process and sets nothing

  Scenario: Timeout
    # Target: fixes feature_run_phase.md "No timeout on claude"
    # Runs: script
    Given the session runs longer than the command's timeout
    And that timeout is headless.refine_timeout_minutes (60) for refine, headless.implement_timeout_minutes (150) for implement, headless.validate_timeout_minutes (60) for agentic validate
    Then the script sends SIGTERM to the whole process group, then SIGKILL after 10 seconds
    And the verdict is failed with failure_kind environment and reason "timed out after 150 minutes" for implement
    And the command exits 4
    # The implement default exceeds build's CI wait plus its fix rounds (see config_loading)

  Scenario Outline: The verdict
    # Carried from: feature_run_phase.md "Invalid outcomes count as failed"
    # Runs: script
    Given <condition>
    Then the verdict is <verdict>

    Examples:
      | condition                                              | verdict                                                  |
      | claude cannot be spawned                               | failed, failure_kind environment, reason "claude could not start: <error>" |
      | claude exits non-zero                                  | failed, failure_kind environment, reason "claude exited <code or signal>" |
      | run-result.json is missing                             | failed, failure_kind code, reason "run-result.json missing" |
      | run-result.json is not JSON or not an object           | failed, failure_kind code, reason "run-result.json is not valid" |
      | schema is not "run-result/1"                           | failed, failure_kind code, reason "unknown schema <x>"   |
      | status is not done, needs-input or failed              | failed, failure_kind code, reason "unknown status <x>"   |
      | status needs-input with an empty questions array       | failed, failure_kind code, reason "needs-input with no questions" |
      | status done with a non-empty questions array           | failed, failure_kind code, reason "done with open questions" |
      | status needs-input with questions                      | needs-input, with those questions                        |
      | status done with an empty questions array              | done                                                     |
      | status failed with failure_kind code                   | failed (code), reason from the file, else "worker reported failed" |
      | status failed with failure_kind environment            | failed (environment), reason from the file, else "worker reported failed" |
      | status failed with no failure_kind, or a value other than code or environment | failed (code), reason "missing failure_kind" |

  Scenario Outline: The command exit code for each verdict
    # Target: new (uses the one exit-code table in feature_script_cli_conventions.md)
    # Runs: script
    Given the verdict is <verdict>
    Then the calling command adds needs-input where its own file says so, and exits <code>

    Examples:
      | verdict                                           | code |
      | done                                              | 0    |
      | needs-input                                       | 3    |
      | failed, failure_kind code                         | 1    |
      | failed, failure_kind environment (includes timeout, claude could not start) | 4 |

  Scenario: Cost and turns on the card
    # Carried from: feature_run_phase.md "Every launch is recorded in usage.json" (reduced)
    # Runs: script
    When the run ends
    Then the script sums turns, total cost and duration from claude-result.json
    And the calling command puts one line "usage: <turns> turns, $<cost>, <seconds>s" in its comment
    And a claude-result.json that is not JSON gives "usage: unknown"

  Scenario: The run folder holds artifacts only
    # Target: TARGET.md design rule 4
    # Runs: script
    Then the folder holds run-result.json, claude-result.json, one log per attempt, the downloaded design files and the decision log
    And no command reads the folder to decide a stage or a label, only to read the verdict of the run it just made

  Scenario: Refine's run folder stays when its worktree goes
    # Target: new
    # Runs: script
    Given the run folder is outside the worktree
    When refine removes its worktree
    Then the run folder under "<repo>/.tmp/factory/<n>/refine/" is still there, with no copy step
    And it holds the files the run produced
```

## Open questions

- Whether the guardrails headless profile also denies board writes (`gh project`, `gh issue edit`) is a guardrails decision. Factory does not decide it.

## Changes from current

- `run-phase.mjs` and the `factory-worker` agent become this one function and three prompt files. The agent's frontmatter set no tools, and its "run the stage command through the Skill tool" did not fit prose commands. A prompt file naming `plugin:skill` is testable.
- Owner decision 2: one result file, schema `run-result/1`. `result.json`, `build-result.json` and `open_questions` are removed. Build writes the file itself, so factory has nothing to map.
- The attempt cap of 2, the retry on the next poll, and the BLOCKED comment at the cap are gone. A failed run leaves the card at `needs-input` and a person re-runs the command. The auto-retry is a candidate for L2+ (see `feature_l2_plus_candidates.md`).
- A timeout is new. The old script had none, and one hung worker held the whole queue.
- `extra-context`, `attempts`, `last-reason`, `build-done` and the per-stage folder slug are gone. The questions and answers are issue comments (see `feature_cmd_refine.md`).
- `Specify` routing by `simple_spec` and the `failed_rules` result field are gone.
- Round 3: factory keeps no allow list and no deny list. It starts every headless run with `GUARDRAILS_PROFILE=headless` and the guardrails `headless` section decides. The force-push and allow-list scenarios moved to guardrails. Before, `allowed_tools` lived in `factory.yml` and then in code, and the lists differed from build's.
- Round 3: `run-result/1` has `failure_kind`. `code` exits 1, `environment` exits 4, `needs-input` exits 3. A failed result with no `failure_kind` is failed with reason "missing failure_kind" and exits 1. Factory reads no build exit code.
- The run folder is `<repo>/.tmp/factory/<n>/<command>/`, outside the worktree, so it never makes the worktree dirty.
- Three timeouts: `implement_timeout_minutes` (150), `refine_timeout_minutes` (60) and `validate_timeout_minutes` (60, default). A max-turns key for validate is added.
- `--max-turns` per command is a config default, not a fixed rule.

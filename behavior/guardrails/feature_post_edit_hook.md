# Feature: Post-edit hook (`guardrails.mjs hook post-edit`)

Target behavior. REWRITE. After an edit, the hook runs the quick tier on the edited file and gives the result to the agent. It never blocks the edit. It never goes silent when the guardrails themselves are broken.

This is the fast feedback loop of the pipeline. The agent sees the failure while it still has the file in mind. The same checks run again at commit (medium) and at push and draft PR (full), so the hook can stay light.

```gherkin
Feature: Post-edit hook

  Background:
    Given the plugin's hooks.json registers PostToolUse for "Edit|Write|MultiEdit|NotebookEdit"
    And the hook timeout is 60 seconds

  Scenario: Inputs
    # Carried from: old feature_post_edit_hook.md; fixes the MultiEdit gap
    Then the hook reads stdin JSON and takes every target path of the tool call
    And it makes each path repo-relative with "/" separators
    And paths outside the repo are dropped

  Scenario Outline: Which edits trigger a run
    # Carried from: old feature_post_edit_hook.md; the extension list is config, not code
    Given Claude edited "<file>"
    Then the quick tier runs is "<runs>"

    Examples:
      | file                      | runs | why                                                         |
      | src/a.ts                  | yes  | a scanned extension                                         |
      | src/A.TS                  | yes  | extension matching is case-insensitive                      |
      | src/a.vue                 | yes  | "vue" is in suppressions.extensions                         |
      | package.json              | yes  | a protected path; the gate checks protected-file changes    |
      | guardrails.json           | yes  | the config is validated after every edit to it              |
      | README.md                 | no   | not source and not protected                                |
      | node_modules/x/index.js   | no   | not tracked by git                                          |

  Scenario: The quick tier runs on the edited files only
    # Carried from: old feature_post_edit_hook.md; the "types in quick" case is now a config error
    Then the hook runs "gate quick --files <paths> --json" through the same runner as every other caller
    And only files-scope checks are in the quick tier, so no check scans the whole project

  Scenario: A passing quick tier is silent
    # Carried from: old feature_post_edit_hook.md
    Given the gate exits 0
    Then the hook prints nothing
    And advisory failures are not reported (the gate output keeps them)

  Scenario: A failing quick tier is sent to the agent
    # Carried from: old feature_post_edit_hook.md
    Given the gate exits 1
    Then the hook prints additionalContext with each failing check id and its findings (path, line, message)
    And the text is cut to 2000 characters, with "(N more findings)" at the end when cut
    And the hook exits 0 and never blocks the edit

  Scenario Outline: The hook reports that guardrails are broken
    # Target: fixes issue 2 (silent failures). Today exit 3 prints nothing.
    Given the gate exits "<code>" or the hook itself fails because "<reason>"
    Then the hook prints additionalContext that starts with "GUARDRAILS NOT WORKING:" and names the cause
    And the exit code of the hook is 0

    Examples:
      | code | reason                                   |
      | 2    | guardrails.json or the baseline is invalid |
      | 3    | the tool for check "format-lint" is not installed; run the package manager's install |
      | 4    | a check timed out after its timeoutSec or the tool crashed (the gate never retries) |
      | -    | the runner crashed or printed non-JSON   |

  Scenario: A missing tool does not hide a real failure
    # Target: fixes "one missing tool hides every real failure"
    Given one check is not ready and another check fails
    Then the hook reports both: the failure first, then the not-ready check

  Scenario: No config means one notice, not silence
    # Target: new
    Given the repo has no guardrails.json
    Then the hook prints nothing on edits and does not call the gate (the gate would exit 3)
    And the session-start hook already printed the "not installed" line once

  Scenario: The hook never blocks and never uses stderr
    # Carried from: old feature_post_edit_hook.md
    Then the hook never prints "decision": "block"
    And it never exits 2 and never writes stderr
    And Claude sees the result only as context after the edit

  Scenario: The hook has its own timeout
    # Target: fixes "spawns a process with no timeout; a slow tier is killed silently"
    Then the hook stops the gate after 50 seconds
    And it prints "GUARDRAILS NOT WORKING: quick tier timed out" as context
    And the quick tier is expected to finish in well under 10 seconds on one file

  Scenario: The hook is the only post-edit hook
    # Target: DECIDED in TARGET.md (see feature_hooks_ownership.md)
    Then engineering build's PostToolUse hook is removed
    And during migration, doctor warns when both are enabled
```

## Changes from current

- Fixes issue 2: exit 2 and exit 3 are reported as "GUARDRAILS NOT WORKING". A timeout is reported. A missing tool does not hide a failure.
- MultiEdit and NotebookEdit target paths are all checked. Today only the first `file_path` is read.
- No hard-coded extension list in the hook. The hook runs for any non-ignored path, and each check decides by file type.
- The quick tier cannot contain a project-wide check, so the hook cannot run a full type check on every edit.
- The hook runs the plugin's runner, not a vendored copy.

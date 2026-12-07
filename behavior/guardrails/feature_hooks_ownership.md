# Feature: Hooks ownership (guardrails owns every edit, commit and push hook)

Target behavior. This is a new file. It replaces `feature_husky_install.md` and `feature_claude_settings.md`, and it states the rule from TARGET.md: guardrails is the only plugin that writes edit, commit or push hooks.

There are three hook surfaces. Each has one writer.

| Surface | Where it lives | Written by | Runs |
|---|---|---|---|
| Claude Code hooks (PreToolUse guard, PostToolUse quick check, SessionStart context) | `hooks/hooks.json` inside the guardrails plugin | Shipped with the plugin. No script writes it into the repo. | `${CLAUDE_PLUGIN_ROOT}/scripts/guardrails.mjs hook <name>` |
| Git hooks (pre-commit, pre-push) | `.husky/` or `.githooks/` in the repo | `guardrails install --apply` | `node scripts/guardrails/guardrails.mjs gate <tier>` |
| CI | A workflow file in the repo | `guardrails install --apply` when the person says yes | `node scripts/guardrails/guardrails.mjs gate full --base origin/main` |

```gherkin
Feature: Hooks ownership

  # ---------- Claude Code hooks ship in the plugin ----------

  Scenario: The plugin declares the Claude Code hooks itself
    # Target: replaces settings.mjs writing into .claude/settings.json
    Given the guardrails plugin is enabled in a repo
    Then the plugin's hooks.json registers:
      | event        | matcher                                         | command                                  |
      | PreToolUse   | Edit\|Write\|MultiEdit\|NotebookEdit\|Bash      | guardrails.mjs hook guard                |
      | PostToolUse  | Edit\|Write\|MultiEdit\|NotebookEdit            | guardrails.mjs hook post-edit            |
      | SessionStart | startup\|resume                                 | guardrails.mjs hook session-context      |
    And no script writes hook entries into .claude/settings.json
    And disabling or uninstalling the plugin removes the Claude Code hooks with it

  Scenario: The hooks do nothing in a repo that has not installed guardrails
    # Target: new; the plugin is enabled in repos that never ran install
    Given the plugin is enabled and the repo has no guardrails.json
    Then the guard still denies hook bypasses (built-in rules, see feature_guard.md)
    And the post-edit hook prints nothing
    And the session hook prints one line pointing to /guardrails:install

  Scenario: Hook path no longer depends on a vendored folder
    # Target: fixes issue 3 (hard-coded scripts/guardrails path for Claude hooks)
    Then the Claude Code hooks run the plugin's own runner by ${CLAUDE_PLUGIN_ROOT}
    And they work with no scripts/guardrails folder in the repo
    And "doctor" reports a version mismatch when the vendored runner and the plugin runner differ

  # ---------- Git hooks ----------

  Scenario: Git hooks run the vendored runner
    # Carried from: feature_husky_install.md
    Given install has applied the git hooks
    Then ".husky/pre-commit" runs "node scripts/guardrails/guardrails.mjs gate medium"
    And ".husky/pre-push" runs "node scripts/guardrails/guardrails.mjs gate full"
    And each guardrails line sits between "# guardrails:start" and "# guardrails:end" marker lines
    And the hooks need only the vendored copy, not the plugin

  Scenario: The git hook mechanism is chosen once, by the install script
    # Target: fixes the prose husky steps; AI knows husky, a script does the work
    Given the repo already has ".husky/"
    Then the script appends the marker block to the existing hook file, before any trailing "exit"
    Given the repo has no hook manager and no core.hooksPath
    Then the script writes ".githooks/" and sets "prepare" to "git config core.hooksPath .githooks"
    Given core.hooksPath points somewhere else
    Then the plan stops with "core.hooksPath is <value>; git would not run the hooks" and exit 2

  Scenario: The prepare script is merged, never replaced
    # Carried from: feature_husky_install.md (conflict case); fixed
    Given package.json scripts.prepare already has other commands
    Then the script appends " && <hook setup>" and keeps the old command
    And package.json keeps its original indentation and key order
    And nothing is written to package.json until the whole plan has validated

  Scenario: The package manager is detected by a library
    # Target: replaces hand-written lock-file logic; fixes "install never passes --pm"
    Then the script uses the package-manager-detector library, which reads the packageManager field and lock files
    And every install command in the plan is built by that library for the detected manager

  Scenario: Git hooks can be skipped, and the gate catches it
    # Target: new; fixes "v1 has no CI check"
    Given a person or agent skips the git hooks
    Then the CI workflow and build's draft-PR gate (the tier in gate.beforeDraftPr) still run the gate
    And the PR cannot merge while that check fails

  Scenario: The sub-folder case
    # Target: fixes "sub-folder install puts .husky/ where git does not look"
    Given install runs from a sub-folder of a git repo
    Then the script resolves the git top level and says so
    And guardrails.json, hooks and the vendored runner go to the top level
    And per-package configs in a monorepo are out of scope for v1

  # ---------- The only hooks rule ----------

  Scenario: Guardrails hooks are the only edit, commit and push hooks
    # Target: DECIDED in TARGET.md
    Then engineering build ships no PostToolUse or PreToolUse hook
    And factory ships no edit, commit or push hook
    And a plugin that needs a check at edit, commit or push time adds a check to guardrails.json

  Scenario: Migration, both guardrails and engineering-build hooks are installed
    # Target: new; covers the period before build drops its hooks
    Given engineering-build 3.x (with hook-quick, hook-medium and hook-full) and guardrails are both enabled
    When "guardrails doctor" runs
    Then doctor adds the warning "engineering-build hooks are also installed; disable them, guardrails owns edit, commit and push hooks"
    And doctor exits 0 (a warning, not a failure)
    And the gate result lists the same warning in "warnings"
    And guardrails does not edit, disable or remove another plugin's hooks

  Scenario: Migration, the old build hooks and the new gate do not fight
    # Target: new
    Given build's hook-medium runs "validate-medium.sh" and guardrails' pre-commit runs "gate medium"
    Then both run on commit, and a commit passes only when both pass
    And no state is shared between them
    And the warning above is the only coordination, and it ends when build drops its hooks

  Scenario: Doctor checks installation health
    # Target: new; replaces "nothing removes the hooks" and "nothing compares versions"
    When I run "guardrails doctor --json"
    Then it checks:
      | check                                                                       | failure means    |
      | guardrails.json is valid                                                    | exit 2           |
      | the "headless" section is valid (see feature_definition_of_good.md)         | exit 2           |
      | every row in headless.cases matches the patterns: the result of the allow and deny patterns equals "expect" (deny beats allow) | exit 2 |
      | the vendored runner exists and its VERSION equals the plugin version        | exit 1           |
      | the git hook files contain the guardrails marker block                      | exit 1           |
      | core.hooksPath leads to the folder that holds the hooks                     | exit 1           |
      | the CI workflow runs the gate (when one was installed)                      | exit 1           |
      | another plugin's edit, commit or push hooks are enabled                     | warning only     |
    And each failure names the command that fixes it

  # ---------- Uninstall ----------

  Scenario: Uninstall removes only what guardrails wrote
    # Target: new; fixes "nothing removes the hooks when the plugin is uninstalled"
    When I run "guardrails uninstall --plan" then "guardrails uninstall --apply"
    Then the marker blocks are removed from the git hook files
    And a hook file that held only the block is deleted
    And the vendored runner folder is deleted
    And guardrails.json and .guardrails/ are kept unless "--purge" is given
    And hook lines that guardrails did not write are never touched
    And the plan lists every change before apply writes any
```

## Changes from current

- Claude Code hooks move from `.claude/settings.json` (written by `settings.mjs`) into the plugin's `hooks.json`. The `isOurs` substring match, the mixed-entry loss and the duplicate-entry bugs disappear. Uninstalling the plugin removes the hooks.
- The Claude hooks no longer depend on `scripts/guardrails/`, so a sub-folder or custom `--to` cannot break them.
- Git hooks use marker blocks, a package-manager library, and a merged `prepare`. Today `husky.mjs` writes hook files before it checks `prepare`, and it never receives `--pm`.
- `core.hooksPath` is checked. Today it is read and ignored.
- `doctor` and `uninstall` are new.
- The migration rule for engineering-build's hooks is stated. Today both sets run and nothing mentions it except one prose line in the install command.

# Feature: Install command (`/guardrails:install`)

Target behavior. REWRITE of the old file. The command is now a thin prompt. A script does the work (see `feature_install_script.md`). The AI does only three things that need judgment: explain the plan in plain words, ask the few questions a person must answer, and relay the result.

Old file had 36 scenarios. Most were instructions that the script now enforces, or advice the AI already knows (how to write sentences, how to run a command from the repo root). Those are removed.

```gherkin
Feature: Install command

  Background:
    Given the guardrails plugin is enabled
    And the person runs "/guardrails:install" from a repo
    And the command sets "disable-model-invocation: true"

  Scenario: The command does not start by itself
    # Target: fixes "Claude can start an install that writes many files on its own"
    Then only a person can start the command

  Scenario: The command runs the plan first
    # Carried from: old "Claude runs detection first"
    # Runs: AI (not testable by script)
    When the command starts
    Then Claude runs "install --plan --json" and shows the plan in plain words
    And Claude does not write any file before the person says yes

  Scenario: The script decides whether the repo is supported
    # Target: replaces the language table and the "package.json not at root" scenarios
    # Runs: AI (not testable by script)
    Given the plan exits 2
    Then Claude shows the script's message and stops
    And Claude does not set up a part of the repo by hand

  Scenario: Claude asks only what the plan cannot decide
    # Target: replaces 15 old question scenarios
    # Runs: AI (not testable by script)
    Then Claude asks at most these questions, one at a time, each with a recommended answer:
      | question                                                         | asked when                                      |
      | Which linter? Biome is recommended                               | the repo has no linter config                   |
      | Keep these tiers? Tell me what to move, add or remove            | always, once                                    |
      | What should happen to each check that fails today?               | the plan lists failing checks                   |
      | Add a CI workflow that runs the full gate?                       | the repo has no workflow that runs the gate     |
      | The repo has other edit, commit or push hooks. Continue?         | the plan warns about another plugin's hooks     |
    And Claude passes the answers to the script as flags
    And Claude does not ask about husky, Claude hooks or the ladder (the plugin ships the Claude hooks, the session hook prints the ladder, and the script picks the git hook mechanism)

  Scenario: Moving a project-wide check into quick is refused by the script
    # Target: replaces "Claude warns that it makes every edit slow"
    # Runs: AI (not testable by script)
    When the person asks to move a project-scope check to quick
    Then the script rejects it (see feature_definition_of_good.md)
    And Claude explains the rule in one sentence

  Scenario: One plan, one yes
    # Carried from: old "Claude shows one plan and asks once"
    # Runs: AI (not testable by script)
    Then Claude asks once "Apply this plan?"
    And anything but a clear yes changes nothing and stops
    And on yes Claude runs "install --apply" with the plan hash from the plan it showed

  Scenario: The result comes from the script
    # Target: replaces the 9-line prose summary
    # Runs: AI (not testable by script)
    When apply finishes
    Then Claude relays the script's summary: what changed, what was unchanged, checks per tier, advisory checks, and files to commit
    And Claude says the install is finished only when apply exits 0 and doctor passes
    And Claude does not commit or create a branch

  Scenario Outline: Claude reacts to apply exit codes
    # Target: new
    # Runs: AI (not testable by script)
    Given apply exits "<code>"
    Then Claude <action>

    Examples:
      | code | action                                                                               |
      | 1    | lists the failing checks and asks the per-check question again                       |
      | 2    | shows the config or stale-plan message and offers to re-run the plan                 |
      | 3    | names the dependency to install and offers to re-run apply                           |
      | 4    | shows the environment message (package manager, git or gh failed, or a timeout) and offers to re-run apply |

  Scenario: The command is used for repos that do not use factory
    # Target: OWNER-DECIDED (TARGET.md item 6)
    Then "/guardrails:install" stays as its own entry point with its own single consent
    And "factory:install" does not call this command; it calls the install script's --plan and --apply (see feature_install_script.md)

  Scenario: A denied edit to a guardrail file stops the install
    # Carried from: old "A denied or unapproved edit stops the install"
    # Runs: AI (not testable by script)
    Given the guard asks and the person says no
    Then Claude stops, names the file and the change, and says the install is not finished
    And Claude does not work around the denial

  Scenario: The command does not carry rules the AI already knows
    # Target: removes old scenarios
    Then the command text has no style rules for sentences
    And no list of commands to avoid (the script never runs them)
    And no steps for linter packages, TypeScript versions, .gitignore content or language server packages
```

## Changes from current

- The command shrinks from about 120 lines of steps to a short prompt.
- Removed (script now enforces): fixed apply order, skip steps already done, run `vendor.mjs`, write `guardrails.json` field by field, run `husky.mjs`, `settings.mjs`, `ladder.mjs`.
- Removed (AI already knows): sentence style, one command per Bash call, how to read an exit code, which linter packages to install, `.gitignore` for Ultracite, TypeScript 6.1 and typescript-eslint note, `eslint@8` advice.
- Removed (feature deleted): language server packages, structure inference, ladder file choice, husky question, Claude hooks question.
- `disable-model-invocation: true` is added.
- The per-check answers are flags, so the same run can be repeated without Claude.

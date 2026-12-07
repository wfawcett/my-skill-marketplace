# Feature: Install script (`guardrails install --plan` and `--apply`)

Target behavior. This is a new file. It replaces `feature_project_detection.md`, `feature_profile_js.md`, `feature_vendor_scripts.md` and `feature_tool_templates.md`, and it turns the prose steps of `commands/install.md` into one deterministic script with tests.

The script is `guardrails.mjs install`. It has two modes. `--plan` reads the repo, writes nothing, and prints the plan. `--apply` performs the plan. Both take the same answers as flags, so the result is repeatable. The slash command (see `feature_install_command.md`) only asks the questions that need a person and passes the answers as flags.

```gherkin
Feature: Install script

  Background:
    Given the command is "node guardrails.mjs install <--plan|--apply> [--cwd dir] [--linter biome|keep] [--move id=tier] [--accept id=advisory|baseline|remove] [--ci yes|no] [--json]"

  # ---------- Plan: read-only detection ----------

  Scenario: The plan writes nothing
    # Target: new; replaces detect.mjs
    When I run "install --plan"
    Then no file in the repo is created or changed
    And stdout is the plan, as text, or as JSON with --json
    And the exit code is 0 when a plan exists, 2 when the repo cannot be set up

  Scenario: Repo root and language
    # Carried from: feature_project_detection.md; fixes the sub-folder and invalid package.json cases
    Then the repo root is the git top level, even when --cwd is a sub-folder
    And a folder that is not in git exits 2 with "guardrails needs a git repo"
    And a package.json that is not valid JSON exits 2 with the parse error, not "nothing supported"
    And the repo is supported when it has a package.json or any ts, tsx, mts, cts, js, mjs or cjs file tracked by git
    And Python and Java repos exit 2 with "only JavaScript and TypeScript are supported"

  Scenario: Detection uses libraries and git, not hand-written scans
    # Target: removes code the AI and well-known libraries already cover
    Then the package manager comes from package-manager-detector (packageManager field, then lock files)
    And files come from "git ls-files --cached --others --exclude-standard", so node_modules is excluded by git rules only
    And a tool is "present" when it is in dependencies or devDependencies, or its config file is at the repo root or in a package folder
    And nested Biome or ESLint config files are reported by path in the plan

  Scenario Outline: What the plan reports
    # Carried from: feature_project_detection.md (JSON shape), cut to what the apply step needs
    Then the plan has the section "<section>"

    Examples:
      | section                                                                    |
      | repo root, package manager, git hooks path                                 |
      | linter and formatter found, or the linter that will be created             |
      | tools present: TypeScript, knip, secretlint, husky                         |
      | checks that will be written, each with tier, scope and the tool it needs   |
      | dev dependencies to install, with the exact command for the package manager |
      | files to create, files kept, files that would change                       |
      | git hooks to write and the CI workflow if chosen                           |
      | checks that fail today, with the choices for each                          |
      | warnings, for example other plugins' hooks                                 |

  # ---------- The catalog ----------

  Scenario: The check catalog is data read by the script
    # Carried from: feature_profile_js.md; fixes "no script reads profiles/js.json"
    Then "profiles/js.json" is validated by a JSON Schema and read by the install script
    And it lists check ids, default tiers, scopes, the argv for each tool, the tool each check needs, and the dependency names
    And it holds no version pins (the lock file pins versions)
    And it holds no config file templates

  Scenario Outline: The default checks
    # Carried from: feature_profile_js.md (catalog), changed for argv, scope and the lint command
    Then the catalog has check "<id>" in tier "<tier>" with scope "<scope>" and "<what>"

    Examples:
      | id              | tier   | scope   | what                                                         |
      | format-lint     | quick  | files   | the argv comes from the linter in use: biome check, or eslint, or prettier --check |
      | no-suppressions | quick  | files   | builtin                                                      |
      | types           | medium | project | tsc --noEmit; only when tsconfig.json exists                 |
      | deadcode        | medium | project | knip                                                         |
      | tests           | medium | project | builtin "gate-test": runs "gate.test" from guardrails.json; the plan writes gate.test from the package manager's test script, only when a real test script exists |
      | secrets         | full   | project | secretlint                                                   |
      | audit           | full   | project | the audit command for the package manager, built by the library; network true |
    And the optional "structure" check is not in the default plan; it is added only when the team writes rules (see feature_structure_check.md)

  Scenario: A check that needs a missing thing is dropped from the plan
    # Carried from: feature_install_command.md
    Given the catalog check "types" needs tsconfig.json
    And the repo has none
    Then the plan does not list "types" and says why

  Scenario: The format-lint argv for a repo that keeps its own linter
    # Target: fixes "the command never says what run gets for a kept linter"
    Given the repo has an ESLint config and a Prettier config
    Then the check runs "eslint {files}" and "prettier --check {files}"
    Given the repo has only a Prettier config
    Then the check runs "prettier --check {files}" and the plan says there is no linter
    Given the repo has an .eslintrc file and TypeScript files
    Then the script runs ESLint on one .ts file during the plan
    And when ESLint cannot lint TypeScript, the plan says so and offers to drop format-lint or choose Biome

  # ---------- Linter and tool config ----------

  Scenario: Existing config is always kept
    # Carried from: feature_install_command.md
    Given the repo has any linter or formatter config
    Then the script never overwrites or rewrites it
    And the plan marks the file "kept"

  Scenario: A repo with no linter gets Biome, created by Biome's own generator
    # Target: replaces templates/biome.jsonc, eslint.config.mjs, eslint-prettier.config.mjs
    Given the repo has no linter config
    Then the default linter is Biome
    And apply installs "@biomejs/biome" and runs "biome init"
    And the script ships no ESLint or Prettier option for new repos

  Scenario Outline: Other tools use their own init, or none
    # Target: replaces templates/knip.json and templates/secretlintrc.json
    Given the check "<id>" is chosen and the repo has no config for "<tool>"
    Then apply <action>

    Examples:
      | id       | tool       | action                                                         |
      | deadcode | knip       | writes no config; knip runs with its defaults                  |
      | secrets  | secretlint | installs secretlint and the recommended preset, then runs "secretlint --init" |

  Scenario: Tool configs do not exclude the vendored runner by path
    # Target: removes the hard-coded "scripts/guardrails" ignore lists
    Then the vendored runner is one bundled file, "scripts/guardrails/guardrails.mjs"
    And the format-lint check passes {files} from git, so the runner is linted like any file
    And the bundle carries a header that tells tools to skip it, and the plan adds one ignore line only if the tool still reports it

  # ---------- Apply ----------

  Scenario: Apply order is enforced by the script
    # Target: fixes "no code enforces the order or the consent gate"
    When I run "install --apply"
    Then the script runs these steps in order and stops at the first failure:
      | step | action                                                                  |
      | 1    | install dev dependencies with the detected package manager             |
      | 2    | create tool configs that are missing (Biome init, secretlint init)      |
      | 3    | copy the bundled runner and write scripts/guardrails/VERSION           |
      | 4    | write guardrails.json, validated against the schema                     |
      | 5    | run "gate all" and apply the --accept answers                            |
      | 6    | run "gate full"; when it is not exit 0, stop and write no git hooks      |
      | 7    | write the git hooks, the prepare merge and the CI workflow if chosen    |
      | 8    | create the PR label "baseline-approved" when it does not exist ("gh label create"); runs on every apply, with or without CI or a baseline |
      | 9    | run "doctor"                                                            |
    And a step that is already done is skipped and reported as "unchanged"
    And the exit codes follow the TARGET.md table: 1 failing checks, 2 config or stale plan, 3 a person must act or a tool is not ready, 4 package manager, git or gh failure or timeout

  Scenario: The baseline-approved label is created once
    # Target: OWNER-DECIDED (TARGET.md item 9)
    When apply reaches step 8
    Then it runs "gh label create baseline-approved --description 'A person approved a larger guardrails baseline' --color FBCA04" unless "gh label list" already shows it
    And this happens on every apply, even when the repo has no CI workflow and no baseline
    And a second apply reports "unchanged" for this step
    And when gh is not installed or not logged in, apply finishes every other step, then exits 4 with "create the label baseline-approved by hand, then run apply again"
    And this script is the only creator of the label: "factory:install" only checks that the label exists and never creates it (see the next scenario)

  Scenario: factory:install calls the script inside factory's one consent
    # Target: OWNER-DECIDED (TARGET.md item 6)
    Given "factory:install" has shown its combined plan and the person said yes once
    When factory:install runs "install --plan --json --cwd <repo>" of this plugin and then "install --apply --plan-hash <hash>"
    Then the person is not asked a second time by this plugin
    And the plan hash check still applies: a repo that changed since the plan exits 2 with "the plan is stale; run --plan again"
    And the per-check answers (--linter, --move, --accept, --ci) are always passed by factory:install as flags, taken from the questions it already asked
    And factory:install afterwards only checks that the label "baseline-approved" exists
    And a "--accept" answer is still required for each check that fails today, else apply exits 1
    And apply never asks a question itself, so the call works with no person present after the consent
    And "/guardrails:install" keeps working on its own for repos that do not use factory

  Scenario: Apply is idempotent
    # Carried from: feature_vendor_scripts.md ("overwrites every file"); fixed
    Given apply has run once
    When apply runs again with the same answers
    Then no file changes and the output says "unchanged" for every step
    And a file is rewritten only when its content differs

  Scenario: Vendoring is one file
    # Target: replaces vendor.mjs and its file list
    Then the runner is a single bundled file built from the plugin's source (for example with esbuild) with no runtime dependency
    And the plugin ships that file; apply copies it to "scripts/guardrails/guardrails.mjs" and writes "scripts/guardrails/VERSION"
    And there is no "--to" option; the path is fixed
    And a stale file from an older layout in that folder is removed

  Scenario: Failing checks need an answer per check
    # Carried from: feature_install_command.md (advisory, baseline, remove, fix first)
    Given a check fails on existing code
    Then apply exits 1 with the list of failing checks unless an "--accept id=<choice>" flag covers each one
    And "advisory" sets the check's advisory field
    And "baseline" is allowed only for builtin checks and writes the baseline
    And "remove" drops the check from guardrails.json
    And "fix first" is the absence of a flag; the person fixes the code and re-runs

  Scenario: Not-ready checks are not findings
    # Carried from: feature_install_command.md
    Given a check is not ready because its tool is missing
    Then apply exits 3 (a person must act) and says which dependency to install
    And it never baselines or removes a check for that reason

  Scenario: Apply never runs forbidden commands
    # Carried from: feature_install_command.md (forbidden list)
    Then the script never runs a global install, "rm -rf", or "ultracite init"
    And it never edits an existing config file
    And it never turns a rule off to make a check pass

  Scenario: Consent is the caller's job, and apply refuses without a plan hash
    # Target: new; replaces "no code enforces the consent gate"
    When I run "install --apply"
    Then the script requires "--plan-hash <hash>" from the plan the person approved
    And it exits 2 when the repo changed since the plan, with "the plan is stale; run --plan again"

  Scenario: Windows
    # Target: fixes issue 5 (POSIX quoting, "/" paths)
    Then the script spawns processes with argv arrays through a cross-platform spawn library
    And it never builds a shell string
    And it normalizes every path to "/" before it writes JSON or matches a glob

  Scenario: What the script never does
    # Carried from: feature_install_command.md
    Then it does not commit
    And it does not push
    And it does not write to .claude/settings.json (hooks ship in the plugin; no install step edits that file)
    And it does not write to CLAUDE.md or constitution.md
```

## Changes from current

- The install order, the consent check and the idempotency are code with tests. Today they are prose that Claude may or may not follow.
- `detect.mjs`, `vendor.mjs`, `husky.mjs`, `settings.mjs`, `ladder.mjs` and `infer-structure.mjs` become subcommands of one script. The vendored runtime is one bundled file.
- Package manager, glob and file listing come from libraries and git. Hand-written code for those is removed.
- Config templates for Biome, ESLint, Prettier, knip and secretlint are removed. The AI and the tools' own `init` commands already know them.
- Version pins are removed from the catalog. The lock file pins versions.
- `--to` is removed. A fixed path cannot go out of sync with other files.
- The `audit` command comes from the package manager library. Today `byPackageManager` is never read.
- Language server wiring is removed (see `CHANGES.md`).
- New: `factory:install` calls `--plan` and `--apply` inside its own single consent. New: apply always creates the `baseline-approved` label (idempotent, with or without CI or a baseline). New: install writes the default `headless` section. Exit codes follow the TARGET.md table.

## Open questions

1. Ultracite: keep, drop, or let teams choose. The default is plain `biome init`.
2. Other languages (Python, Java): when are they in scope. The catalog name `profiles/js.json` leaves room.

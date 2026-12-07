# Feature: Install the factory in a repo

`factory:install [owner/repo]` sets up the board and the repo guardrails in one pass. A script checks what exists and prints one plan that covers both. The AI shows the plan and asks for one consent. A script then applies the plan: Project, stage field with six options, five issue labels, `.gitignore`, `factory.json`, and the guardrails install. Six labels exist when the install ends: factory creates five, and the guardrails install creates `baseline-approved`. A script runs a self-test card through the board.

Guardrails keeps its own `/guardrails:install` for repos that do not use the factory. Factory install reuses the guardrails plan and apply steps. It does not copy them.

**Target:** behavior/TARGET.md board model (six stages, six labels: factory creates five, guardrails creates `baseline-approved`), owner decisions 6 and 9.
**Carried from:** feature_setup_install.md (old): read-only check, questions one at a time, one consent, Project and field, labels, `.gitignore`, config from a template, dummy card test.

Script steps: `factory.mjs install --plan`, `factory.mjs install --apply`, `factory.mjs install --selftest`. The plan step also runs the guardrails runner's `install --plan --json`. The apply step also runs its `install --apply --plan-hash <hash>`. AI step: show the combined plan, ask the two questions, ask for consent.

```gherkin
Feature: Install the factory in a repo

  Scenario: Check is read-only
    # Carried from: feature_setup_install.md "Check step, read-only"
    # Runs: script
    When "factory.mjs install --plan --repo o/r" runs
    Then it runs "gh auth status" and, when the project scope is missing, exits 3 with "run: gh auth refresh -s project"
    And it checks for factory.json, the owner's Projects, the five factory labels and ".tmp/*" in .gitignore
    And it does not require "baseline-approved" at this step, because the guardrails apply creates it
    And it prints the plan as JSON, every item marked "create" or "exists"
    And it changes nothing and the exit code is 0

  Scenario: The plan includes the guardrails plan
    # Target: new (owner decision 6)
    # Runs: script
    When "factory.mjs install --plan --repo o/r" runs
    Then it runs the guardrails runner with "install --plan --json" and puts its plan in the output under "guardrails"
    And the output carries the guardrails "plan_hash"
    And a repo that already has a current guardrails.json and vendored runner shows every guardrails item as "exists"
    And the guardrails plan changes nothing, as in "behavior/guardrails"

  Scenario: Repo from the argument or from gh
    # Carried from: feature_setup_install.md "Check step, read-only"
    # Runs: script
    Given no --repo flag
    Then the repo is the output of "gh repo view --json nameWithOwner"
    And a value that is not OWNER/REPO exits 2

  Scenario: Questions, one at a time
    # Carried from: feature_setup_install.md "Questions, one at a time"
    # Runs: AI (not testable by script)
    Then the AI asks whether to create a new Project (recommended, named "Factory") or reuse one
    And it asks which field holds the stages (recommended "Status", or "Stage" when Status options cannot be replaced)
    And it asks the guardrails questions from the guardrails plan (linter, tier changes, CI workflow) and nothing else
    # Review checklist: no other question appears, and each question appears once

  Scenario: One consent
    # Carried from: feature_setup_install.md "One consent"
    # Runs: AI (not testable by script)
    Then the AI lists every "create" item of the factory plan and of the guardrails plan, shows "no change" for items that exist, and asks once "Apply this plan?"
    And on anything but a clear yes it runs no apply command
    # Review checklist: one consent question covers both plans, and no apply command runs before a clear yes

  Scenario: Apply runs the factory plan, then the guardrails plan
    # Target: new (owner decision 6)
    # Runs: script
    When "factory.mjs install --apply --repo o/r --project new --field Status --jira-url https://x.atlassian.net --guardrails-plan-hash <hash>" runs
    Then it applies the Project, field, five labels, .gitignore and factory.json first
    And it then runs the guardrails runner with "install --apply --plan-hash <hash> --linter <choice> --move <tier moves> --accept <items> --ci <choice>"
    And the four flags carry the answers given to the guardrails questions
    And a guardrails apply that exits non-zero ends the command with that exit code and its stderr, the "baseline-approved" check is not run, and the factory self-test is not run
    And the factory items that were applied are not undone
    And only after the guardrails apply step finishes does factory check that "baseline-approved" exists (see "Labels")

  Scenario: Apply the Project and field
    # Target: moves the old prompt-run gh commands into the script
    # Runs: script
    When the factory apply step runs with "--project new --field Status"
    Then it creates or reuses the Project and links it to the repo
    And it sets the field options to exactly Backlog, Ready, Implement, Review, Validate, Done
    And when Status options cannot be replaced it creates a single-select field "Stage" with those six options
    And it reads the field back and requires one option id for each of the six stages
    And it exits 4 naming the missing stage when an id is missing

  Scenario: An existing board with the old seven stages
    # Target: new
    # Runs: script
    Given the field has the options Backlog, Specify, Ready, In progress, In review, Validate, Done
    When "install --apply" runs
    Then it replaces the options with the six and prints a warning "cards in Specify, In progress and In review lose their stage"
    And "--map Specify=Backlog,In progress=Implement,In review=Review" sets the stage of each existing card to the mapped value first

  Scenario: Labels
    # Carried from: feature_setup_install.md "setup.mjs labels"
    # Runs: script
    Then it lists labels with paging
    And it creates each of needs-input, needs-approval, needs-driver-review, needs-peer-review and bug when missing
    And it prints "label <name>: created" or "label <name>: exists"
    And so five labels are created by factory and the sixth, baseline-approved, is created by the guardrails install on every apply
    And after the guardrails apply step has finished, it checks that baseline-approved exists and prints "label baseline-approved: exists"
    And it never checks it before the guardrails apply, and it does not create baseline-approved itself
    And when the label is missing after the guardrails apply it exits 4 naming the label (a guardrails apply bug, not a person's fix)
    And it does not delete BLOCKED or PLEASE REVIEW

  Scenario Outline: .gitignore
    # Target: fixes old bug (the old check missed a CRLF line and the ".tmp/" form, so it wrote a second line)
    # Runs: script
    Given .gitignore is <content>
    Then it <result>

    Examples:
      | content                   | result                                           |
      | missing                   | writes ".tmp/*\n"                                |
      | "node_modules"            | writes "node_modules\n.tmp/*\n"                  |
      | a line ".tmp/*"           | prints ".gitignore: already ignores .tmp/*"      |
      | a line ".tmp/*" with CRLF | prints "already ignores", no second line         |
      | a line ".tmp/"            | prints "already ignores", no second line         |

  Scenario: factory.json is written, never overwritten
    # Carried from: feature_setup_install.md "setup.mjs config never overwrites"
    # Runs: script
    Given factory.json does not exist
    Then it writes factory.json (JSON) with the real board ids and the defaults from feature_config_loading.md
    And it prints "factory.json: written"
    And when the file exists it prints "factory.json: exists, left unchanged"
    And the jira.base_url is a required "--jira-url" flag, and without it the command exits 2

  Scenario: The config is validated after it is written
    # Target: fixes "No check that all stages got an option id"
    # Runs: script
    Then it loads factory.json with the same validation every command uses
    And it exits 2 when validation fails

  Scenario: Self-test card
    # Carried from: feature_setup_install.md "Dummy card test"
    # Runs: script
    When "factory.mjs install --selftest" runs
    Then it creates an issue "factory install test", adds it to the board in Backlog
    And it adds and clears each needs-* label in turn, and checks that a second needs-* label is refused with exit 3
    And it moves the card Backlog -> Ready -> Implement -> Review -> Validate -> Done through the library
    And it closes the issue
    And it prints "ok" or the failing step, and exits 1 on a failure

  Scenario: The self-test card does not stay on the board
    # Target: fixes the old "closed test card stays in Specify"
    # Runs: script
    Then the self-test card ends in Done and is closed
    And audit does not report it

  Scenario: Hard rules
    # Carried from: feature_setup_install.md "Hard rules"
    # Runs: script
    Then install never creates a token, never runs "rm -rf" and never touches a Project it did not create or the user did not name
    And no install step edits .claude/settings.json, neither factory's nor the guardrails apply
    And no board name is hard-coded in the plugin

  Scenario: Summary
    # Target: replaces "set a command for each stage in factory.yml"
    # Runs: AI (not testable by script)
    Then the AI prints what changed, what was in place, and the next step: "factory:import <jira-key>"
    # Review checklist: the summary has three parts (changed, already in place, next step), names the guardrails result, and gives the exact next command
```

## Open questions

- How the plugins `engineering-design`, `engineering-build`, `guardrails` and `atlassian-worker` get enabled in `.claude/settings.json` of a factory worktree, so that a headless run finds them. No install step edits that file. Whether factory install should enable the others is not decided.
- How the factory skill finds the guardrails runner before the repo has a vendored copy (an installed plugin is a copy of its whole tree in the plugin cache, and an agent must not rely on relative paths outside its own file).

## Changes from current

- `setup.mjs` with three steps and a prompt full of `gh` commands becomes one `install` with `--plan`, `--apply` and `--selftest`. Reason: rule 1. The old Project and field steps were AI-run `gh` commands.
- Owner decision 6: install also runs the guardrails install (plan, one consent, apply). Guardrails keeps its own `/guardrails:install`. Config stays JSON. The guardrails runner is vendored into the repo by that apply step.
- Owner decision 9 and the round 2 label fix: the guardrails install creates `baseline-approved`. Factory install creates the other five labels, only checks that this one exists, and calls the guardrails apply with `--linter`, `--move`, `--accept` and `--ci`.
- Round 3: guardrails always creates `baseline-approved` (not only with CI). Factory checks it only after the guardrails apply step finishes, not in the plan step. The "six labels" wording now says six exist, factory creates five, guardrails creates one.
- No install step edits `.claude/settings.json`.
- Stages go from seven to six. Labels go from two to six. The `BLOCKED` and `PLEASE REVIEW` labels are not deleted.
- The final "next step: write a command for each stage in `factory.yml`" is gone. There are no stage commands to write. A fresh install now works.
- The self-test no longer calls `block.mjs` and `clear.mjs`. It tests the label rule instead. It ends the card in `Done`.
- The old "never touch the live POC Marketplace Factory board" rule named one board in a general plugin. Replaced by "never touch a Project it did not create or the user did not name".
- The old template placeholders (`OPTION_ID`, `PROJECT_ID`) are gone. The file is written with real ids or not written.
- `gh label list` paging fixes the old 30-label limit.
- The CRLF and `.tmp/` handling in the `.gitignore` check is a fix of an old bug, not carried code.
- Exit codes follow the one table: a missing `project` scope exits 3, a failed `gh` call exits 4, an invalid config exits 2.

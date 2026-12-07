# Feature: Invocation wiring (target)

# Target: rewritten. The old file described nine skills, four agents, three hooks and prose hand-offs. The target has one skill, two agents, one driver script, one kit script and no hooks. Every edge is either a script call or an explicit tool call. No edge is a prose "hand off to X".

Wiring runs through frontmatter (`description`, `tools`, `disallowedTools`, `model`), Skill and Agent tool calls and Bash calls to the driver. This file lists each edge in the target and the frontmatter that makes it work.

**Carried from:** old `feature_invocation_wiring.md`. Its Observed issues (unprefixed skill names, Bash allow-list, missing inputs to finisher and pr-auditor, the unnamed reviewer, a dead `verify-build` reference) are each closed below.

## Call graph

```mermaid
flowchart TD
  FI["factory:implement (script)"] -->|makes worktree and branch, downloads design files, runs headless| B["skill engineering-build:build"]
  ISS[("GitHub issue comments: engineering-design, decision-log")] -->|factory downloads to run folder| FI
  FI -->|--spec, --product-spec, --branch, --run-dir| B
  B -->|Bash| D["build.mjs (driver script)"]
  B -->|Bash| DL["decision-log.mjs (kit script)"]
  B -->|plan step: AI, then plan-write| D
  B -->|Agent per task| IMP["agent implementer"]
  IMP -->|Bash red / green| D
  B -->|Agent per round| CH["agent challenger (read-only)"]
  CH -->|challenge-write| D
  D -->|git commit fires| HK["guardrails husky pre-commit (medium tier)"]
  D -->|pr runs gate beforeDraftPr --json --out --base origin/base| GF["guardrails gate (full by default)"]
  D -->|git push, gh pr create --draft, gh pr edit, gh pr ready --undo, ci-wait| GH[(GitHub PR and CI)]
  D -->|writes outside the worktree| RF[("run folder repo/.tmp/factory/n/implement/: tasks.json, evidence.json, challenge.json, verify.json, guardrails-result.json, run-result.json")]
  DL -->|appends| LOG[("decision-log.md in run folder")]
  B -->|exit code and run-result.json| FI
  FI -.uploads updated log to issue.-> ISS
  FR["factory:review"] -.reads evidence block in PR body.-> GH
  GR["guardrails guard hook"] -.->|ask or deny on protected edit| IMP
  HP["guardrails headless profile (GUARDRAILS_PROFILE=headless, set by factory)"] -.->|allow and deny for the AI's shell calls| SK
```

```gherkin
Feature: Invocation wiring

  Scenario: The plugin has one skill
    # Target: replaces ground, task list, run tasks, refactor, validate, report, write-pr-summary, install-validate-scripts and build-instructions
    Then "plugins/engineering-build/skills" holds one skill "build"
    And its description names "build from a technical spec with red green tests" and the trigger phrases a person would type
    And its frontmatter names only the driver, the kit script, read tools and Agent, with no broad "git", "gh" or "node" grant
    And it holds no allow list or deny list for headless runs

  Scenario: The headless allow and deny rules belong to guardrails
    # Target: TARGET.md, Headless profile. Build keeps no list of its own, so there is nothing to drift from factory's copy
    Given factory starts the run with "GUARDRAILS_PROFILE=headless"
    Then the "headless" section of "guardrails.json" sets what the AI may run, and its table of commands with expected results is tested in guardrails
    And in plain words the AI gets read-only git, "node *build.mjs*" and "node *decision-log.mjs*", and no "git push", no "gh pr create" and no "gh pr merge"
    And this feature file copies none of the patterns

  Scenario: build.mjs pushes and opens the PR from inside node
    # Target: shell patterns do not see calls made inside node
    Then "build.mjs" runs "git push", "gh pr create", "gh pr edit" and "gh run view" from inside node
    And it uses no "--force" in any of them
    And it is not subject to the shell patterns of the headless profile

  Scenario: The plugin has two agents
    # Target: replaces builder, finisher, pr-auditor and minimal-reviewer
    Then "plugins/engineering-build/agents" holds "implementer" and "challenger"

  Scenario: The implementer frontmatter
    # Target: write access, no commit, no spawn
    Then "implementer" has Read, Edit, Write, Grep, Glob, "Bash(node *build.mjs*)" and "Bash(node *decision-log.mjs*)"
    And it has no "git push" and no "gh" grant
    And it disallows "Agent" and "WebSearch"
    And it sets no "model" key

  Scenario: The challenger frontmatter
    # Target: read-only, fresh
    Then "challenger" has Read, Grep, Glob, "Bash(git diff *)", "Bash(git log *)" and "Bash(node *build.mjs challenge-write*)"
    And it disallows Edit, Write, NotebookEdit, "Agent", "WebSearch" and "WebFetch"

  Scenario: Agents are dispatched by their prefixed name
    # Target: fixes the old prose "the builder agent" that could match a user-level agent
    When the skill dispatches an agent
    Then the Agent call uses "subagent_type" "engineering-build:implementer" or "engineering-build:challenger"

  Scenario: Only the skill dispatches agents
    # Target: an agent cannot start an agent unless its tools allow it, CLAUDE.md plugin fact
    Then neither agent has the Agent tool
    And the skill, which runs in the main thread, makes every dispatch

  Scenario: Factory calls the skill with its prefixed name
    # Target: fixes the old unprefixed skill names in the example command
    Then factory implement names the skill "engineering-build:build"
    And it names no other build skill or agent

  Scenario: Bash grants cover the driver
    # Target: fixes the old gap where scripts/validate-*.sh matched no allowed Bash pattern
    Then every command the skill and agents run is "node <plugin>/scripts/build.mjs ...", "node <kit>/decision-log.mjs ..." or a read-only "git" command
    And only "build.mjs" runs "git push", "gh pr create", "gh pr edit", "gh pr ready --undo" and "gh run view"
    And the repo's test command runs only inside the driver
    And a headless run needs no grant for a "scripts/validate-*.sh" path

  Scenario: The driver path does not use a relative path outside the skill
    # Target: CLAUDE.md, an agent must not rely on relative paths outside its own file
    Then the skill passes the driver's absolute path to the agents in their prompt
    And agents never resolve "_shared" files

  Scenario: The plugin registers no hooks
    # Target: hooks belong to guardrails only
    Then "plugins/engineering-build/hooks" does not exist
    And "plugin.json" has no hooks key

  Scenario: The plugin carries no shared prose docs
    # Target: removes _shared constitution, handoff-artifacts and pr-body-template
    Then the schema of each artifact is in the driver and tested there
    And the kit holds the one design contract and the decision log script

  Scenario: Dependencies are declared
    # Target: no hidden dependency. Owner decision 5, guardrails is a declared dependency
    Then "plugin.json" lists "guardrails" as a dependency
    And it lists the kit plugin that holds the decision log script
    And it no longer lists "standards-validator" unless the challenger uses it
    And "build.mjs init" still exits 3 with "run /guardrails:install" when the repo has no "guardrails.json"
    And the skill and the driver call guardrails only through the gate named by "gate.beforeDraftPr" (in the PR step) and the commit hook

  Scenario: Build is a dependency of factory
    # Target: the other side of the same edge
    Then factory declares "engineering-build" in its "plugin.json"
    And factory is the only caller that passes "--headless"

  Scenario: Exit codes are the shared table everywhere
    # Target: owner bulk fix, no second table
    Then the skill, the driver and the entry point use the codes in the TARGET.md table: 0 ok, 1 failed, 2 bad arguments or an invalid file, 3 a person must act and 4 environment or external
    And no subcommand defines a code outside that set
    And a dirty tree, wrong branch and missing prerequisite are exit 3 with a "needs-input" result

  Scenario: A person can run every step
    # Target: TARGET.md rule 5
    Then each AI step is reached by the skill in a person's session
    And each script step is a "build.mjs" subcommand a person can run alone
```

## Changes from current

- Closed: unprefixed skill names, `Bash(*)` allow-list gap, `finisher` and `pr-auditor` input gaps, the unnamed reviewer, the dead `verify-build` and `autopilot` references, `_shared` relative paths, the two hook sets that ran next to guardrails' hooks.
- Guardrails is now a declared dependency of build (before: not declared). The skill and the driver call guardrails only through the gate named by `gate.beforeDraftPr` (default `full`, in the PR step) and the commit hook.
- The broad `Bash(git *)`, `Bash(gh *)` and `Bash(node *)` grants are gone. Build keeps no headless allow list or deny list. It cites the guardrails `headless` profile (`GUARDRAILS_PROFILE=headless`, set by factory). Only `build.mjs` pushes and runs `gh pr create`, `gh pr edit` and `gh run view`, from inside node.
- The run folder holds `run-result.json` and `guardrails-result.json`. `build-result.json` and `questions.md` are gone.

## Open questions

- Where the kit script (`decision-log.mjs`) lives and which plugin declares it.

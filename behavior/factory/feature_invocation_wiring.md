# Feature: Invocation wiring (frontmatter and call graph)

How the target factory's pieces find and call each other. A person reaches nine skills by slash name. Each skill is a thin wrapper: it runs `node "${CLAUDE_PLUGIN_ROOT}/scripts/factory.mjs <command>"`, and for five commands it adds an AI step. Three script paths start a headless AI session: `refine`, `implement` and agentic `validate`. `import` has a short AI read step in the skill, through `atlassian-worker:jira-reader`. Factory declares its dependencies in `plugin.json`.

**Target:** behavior/TARGET.md design rules 1 and 5, the plugin ownership decisions, and owner decisions 5, 6 and 10.
**Carried from:** feature_invocation_wiring.md (old): frontmatter wiring, `CLAUDE_PLUGIN_ROOT`, scripts reaching siblings, no invocation limits.

## Call graph (target)

```mermaid
flowchart TD
  person([Person])
  subgraph factory [factory plugin]
    sImport["skill import (AI read step)"]
    sRefine["skill refine"]
    sApprove["skill approve"]
    sImpl["skill implement"]
    sReview["skill review (AI walkthrough)"]
    sMerge["skill merge"]
    sValidate["skill validate"]
    sAudit["skill audit (AI walk)"]
    sInstall["skill install (AI consent)"]
    cli["scripts/factory.mjs"]
    lib["scripts/lib: args, gh, board, labels, config, headless, comments"]
    prompts[("prompts/refine.md, prompts/implement.md, prompts/validate.md")]
    cfg[("factory.json")]
  end
  subgraph ek [engineering kit]
    design["engineering-design: retrofit-spec, draft-clarification-questions, verify-spec-against-code"]
    build["engineering-build:build --headless"]
    log[("shared decision log protocol")]
  end
  subgraph gr [guardrails plugin]
    install_g["guardrails runner: install --plan, --apply"]
    gate["guardrails runner: gate full"]
  end
  subgraph aw [atlassian-worker plugin]
    jr["agent jira-reader"]
  end
  mcp[(Atlassian MCP)]
  gh[(gh CLI: Project, issues, PRs, labels, issue comments)]
  git[(git worktrees)]
  agent["validation agent (computer use / claude-in-chrome)"]

  person --> sImport & sRefine & sApprove & sImpl & sReview & sMerge & sValidate & sAudit & sInstall
  sImport -->|"AI read step, writes ticket.json"| jr
  jr --> mcp
  sImport -->|"--check, then --ticket"| cli
  sRefine & sApprove & sImpl & sMerge & sValidate & sAudit & sInstall --> cli
  sReview -->|"--prepare, then --approve or --changes"| cli
  sInstall -->|"plan and apply"| install_g
  cli --> lib
  lib --> cfg
  lib --> gh & git
  cli -->|"headless: claude -p with GUARDRAILS_PROFILE=headless"| prompts
  prompts --> design
  prompts --> build
  prompts -->|validate| agent
  design & build --> log
  build -->|"runs the gate, puts humanAttention and head_sha in factory:build-evidence"| gate
  cli -->|"reads factory:build-evidence in the PR body, no gate run"| gate
```

Solid arrows are code or a plugin call. The `import` edge to `jira-reader` is the one AI step in that command. The headless `validate` agent runs only for an agentic `## Validation`. Build keeps no hooks of its own (TARGET.md). The `gate` edge from the CLI is a read of the PR body only.

```gherkin
Feature: Invocation wiring

  Scenario: One skill per command
    # Target: TARGET.md "Every transition is a command a person can run (L1)"
    # Runs: script
    Then the factory plugin has the skills import, refine, approve, implement, review, merge, validate, audit and install
    And each skill's body is the one script call, plus its AI step where this file names one

  Scenario Outline: Which commands have an AI step
    # Target: TARGET.md commands table and owner decision 10
    # Runs: script
    Then <command> has <ai>

    Examples:
      | command   | ai                                                                                           |
      | import    | one read step in the skill: the atlassian-worker:jira-reader agent writes ticket.json       |
      | refine    | one headless run of engineering design, started by the script                                |
      | approve   | none                                                                                         |
      | implement | one headless run of engineering build, started by the script                                 |
      | review    | the walkthrough in the skill, between two script calls                                       |
      | merge     | none                                                                                         |
      | validate  | a headless run of the validation agent when the section says agentic, started by the script  |
      | audit     | the walk through the list, in the skill, after the script finishes                           |
      | install   | the questions and the consent, in the skill, around the script                               |

  Scenario: Skills that change a card cannot be picked by Claude on its own
    # Target: fixes the old "No invocation limits"
    # Runs: script
    Then the frontmatter of import, refine, approve, implement, review, merge, validate and install sets disable-model-invocation true
    And audit sets disable-model-invocation false, because it only reads
    And each sets argument-hint "<key|n>", or "<jira-key>" for import, or "[owner/repo]" for install

  Scenario: Frontmatter sets the tool fence
    # Target: fixes "none sets allowed-tools"
    # Runs: script
    Then each skill that has no AI step sets allowed-tools to "Bash(node *factory.mjs*)" only
    And review and audit add Read
    And import adds the Agent tool, restricted to atlassian-worker:jira-reader, and Read
    And install adds Read and the Bash call to the guardrails runner
    And no skill allows "gh project" or "gh issue edit" directly

  Scenario: Skills reach the script through CLAUDE_PLUGIN_ROOT
    # Carried from: feature_invocation_wiring.md "Skills and the command reach scripts through CLAUDE_PLUGIN_ROOT"
    # Runs: script
    Then every script call in skill text is node "${CLAUDE_PLUGIN_ROOT}/scripts/factory.mjs" <command>
    And prompt files are found relative to the script, with path.dirname(fileURLToPath(import.meta.url))

  Scenario: Headless runs name the full skill
    # Target: fixes "Unqualified skill names"
    # Runs: script
    Then prompts/refine.md names engineering-design:retrofit-spec, engineering-design:draft-clarification-questions and engineering-design:verify-spec-against-code
    And prompts/implement.md names engineering-build:build with the "--headless" flag
    And a test checks that each name in a prompt file exists in the installed plugins

  Scenario: Plugin manifest declares real dependencies
    # Target: fixes "Undeclared dependencies" (owner decisions 5 and 10)
    # Runs: script
    Then plugin.json dependencies are engineering-design, engineering-build, guardrails and atlassian-worker
    And a test fails when a dependency is listed but no file uses it
    And a test fails when a file names a plugin that is not listed

  Scenario: The plugins are enabled where the headless run happens
    # Target: fixes "agent only found when the plugin is enabled in the worktree"
    # Runs: script
    Given the worktree's .claude/settings.json does not enable engineering-design
    Then "factory.mjs refine" exits 3 before claude starts, with "engineering-design is not enabled in .claude/settings.json"

  Scenario: Factory does not call build's hooks
    # Target: TARGET.md "Hooks belong to guardrails only"
    # Runs: script
    Then no factory file registers a hook
    And factory runs the guardrails runner only for "install --plan" and "install --apply"
    And factory reads the "factory:build-evidence" block in the PR body and never runs "gate"
    And factory keeps no allow list and no deny list for the headless AI
    And every headless launch (refine, implement, agentic validate) sets GUARDRAILS_PROFILE "headless", and the guardrails headless profile decides what the AI may run

  Scenario: Which plugin each factory file names
    # Target: owner decisions 5 and 10 (replaces "Nothing in factory calls atlassian-worker")
    # Runs: script
    Then only the import skill names atlassian-worker, and only as the agent atlassian-worker:jira-reader
    And only the install skill and script name guardrails
    And the script library contains no Jira client and no Jira credential

  Scenario: Skill directory names are unique across plugins
    # Carried from: feature_invocation_wiring.md "Generic skill names" and CLAUDE.md CI rule
    # Runs: script
    Then the CI duplicate-skill check passes for the nine factory skill directory names
    And a clash with another plugin's directory is resolved by renaming the factory directory, for example "factory-import"
```

## Open questions

- Whether the nine skill directory names (`import`, `merge`, `review`, `approve`, `validate`, `audit` and the rest) need a `factory-` prefix. The CI duplicate-skill check decides.
- How the plugins get enabled in a factory worktree (see `feature_setup_install.md`).

## Changes from current

- Old graph: five skills and one command, a watcher, run-phase, ci-gate, move, block, clear, stopped, setup, a worker agent and prose stage commands that named engineering skills. New graph: nine skills, one script, one library, three prompt files.
- Deleted nodes: watcher, watcher-ctl, run-phase, ci-gate, move, block, clear, stopped, setup (merged into `install`), `factory:factory-worker`, and the `factory.yml` command edges.
- The factory-to-engineering edges are now one hop through a prompt file with full names. The old graph had broken edges (finisher without a worktree path, `pr-auditor` with no inputs, unqualified names). Those edges are build's concern now.
- Owner decisions 3 and 13: the guardrails link is a read of the `factory:build-evidence` block in the PR body. Build runs the gate. Factory never runs `gate`. Factory install runs the guardrails install (owner decision 6) and checks `baseline-approved` exists.
- Round 2: `implement` takes `--rebuild` for a card in Review.
- Round 3: factory keeps no headless allow or deny list. It sets `GUARDRAILS_PROFILE=headless` on every headless launch and cites the guardrails headless profile. `run-result/1` has `failure_kind`, and factory derives exit 1 or 4 from it. Factory install checks `baseline-approved` only after the guardrails apply. `implement --rebuild` clears `needs-*`, and build writes no label.
- Owner decision 5: guardrails is a declared dependency of factory and build.
- Owner decision 10: `atlassian-worker` is a declared dependency again. Only `import` uses it. The old `plugin.json` declared it with no user, and an earlier draft of these specs dropped it.
- Skills set `disable-model-invocation` and a tool fence. Before, none did, and Claude could stop the watcher on a loose match.

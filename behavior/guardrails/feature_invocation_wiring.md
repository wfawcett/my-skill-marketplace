# Feature: Invocation wiring (target)

Target behavior. REWRITE. The plugin has one command, one runner and a `hooks.json`. It has no skills and no agents. Every edge between pieces is a command with an exit code. Engineering build and factory reach guardrails only through the CLI contract in `feature_green_gate_contract.md`.

## Pieces

| Piece | File | Kind |
|---|---|---|
| Install command | `commands/install.md` | prompt, `disable-model-invocation: true` |
| Runner | `scripts/guardrails.mjs` (one bundled file; same file is vendored to the repo) | deterministic script, subcommands below |
| Hooks | `hooks/hooks.json` | PreToolUse guard, PostToolUse quick check, SessionStart context |
| Check catalog | `profiles/js.json` | data, read by the install subcommand, schema-validated |
| Config schema | `guardrails.schema.json` | data, read by the loader |
| Git hooks | `.husky/*` or `.githooks/*` in the repo | written by `install --apply` |
| CI workflow | in the repo, optional | written by `install --apply` |

## Runner subcommands

| Subcommand | Purpose | Exit codes |
|---|---|---|
| `install --plan` / `--apply` | detect, plan, apply (feature_install_script.md). Called by `/guardrails:install` and by `factory:install` | 0, 1, 2, 3, 4 |
| `uninstall --plan` / `--apply` | remove what install wrote (feature_hooks_ownership.md) | 0, 2, 4 |
| `gate <tier>` | run checks (feature_run_checks.md, feature_green_gate_contract.md). Exit 3 when guardrails.json is missing | 0, 1, 2, 3, 4 |
| `baseline [--check-ratchet ref] [--approved]` | write or compare the baseline; used by the CI label check | 0, 1, 2, 4 |
| `show --json` | print the validated config, including `gate` and `headless` | 0, 2, 3 |
| `doctor` | check installation health, including the `headless` section and its `cases` | 0, 1, 2 |
| `hook guard` / `hook post-edit` / `hook session-context` | Claude Code hooks, JSON on stdin and stdout. The guard applies the `headless` profile only when `GUARDRAILS_PROFILE=headless` | always 0 |

Exit codes follow the one table in [../TARGET.md](../TARGET.md): 0 ok, 1 failed, 2 usage or config, 3 a person must act or a tool is not ready, 4 environment or external failure. The old guardrails codes (0, 1, 3) map as described in CHANGES.md.

## Call graph

```mermaid
flowchart TD
  subgraph Plugin["guardrails plugin"]
    CMD["/guardrails:install<br/>commands/install.md"]
    HJ["hooks/hooks.json"]
    RUN["scripts/guardrails.mjs<br/>(install, uninstall, gate, baseline, show, doctor, hook)"]
    PROF[("profiles/js.json")]
    SCH[("guardrails.schema.json")]
  end

  subgraph Repo["target repo"]
    GJ[("guardrails.json<br/>the definition of good")]
    BL[(".guardrails/baseline.json")]
    VR["scripts/guardrails/guardrails.mjs<br/>(vendored copy, same file)"]
    GH[(".husky or .githooks<br/>pre-commit, pre-push")]
    CI["CI workflow"]
  end

  CC["Claude Code"]
  GIT["git commit / git push"]
  TOOLS["biome, tsc, knip, secretlint, test runner, audit"]

  subgraph Kit["engineering kit and factory"]
    EB["engineering build"]
    FINST["factory:install"]
    FI["factory implement"]
    FW["factory headless run"]
    FR["factory review"]
    RES[("guardrails-result.json<br/>in the run folder (optional)")]
    EV[("PR block<br/>factory:build-evidence")]
  end

  CMD -->|Bash: install --plan, then --apply with plan hash| RUN
  RUN -.reads.-> PROF
  RUN -.validates with.-> SCH
  RUN -->|writes| GJ
  RUN -->|copies| VR
  RUN -->|writes marker blocks| GH
  RUN -->|writes if chosen| CI

  CC -->|PreToolUse, PostToolUse, SessionStart| HJ
  HJ -->|hook guard / post-edit / session-context| RUN
  RUN -.reads.-> GJ
  RUN -->|post-edit: gate quick --files| RUN

  GIT --> GH
  GH -->|gate medium / gate full| VR
  CI -->|gate full --base origin/main| VR
  VR -.reads.-> GJ
  VR -.reads.-> BL
  RUN -->|spawn argv| TOOLS
  VR -->|spawn argv| TOOLS

  FINST -->|install --plan, install --apply with plan hash| RUN
  FW["factory headless run"] -->|env GUARDRAILS_PROFILE=headless| HJ
  RUN -.reads headless section.-> GJ
  EB -->|guardrails show --json: ladder, standards, gate.test| RUN
  EB -->|task commits run the pre-commit hook (medium)| GH
  EB -->|gate beforeDraftPr tier --json --out --base origin/base, once before the draft PR| VR
  VR -->|writes| RES
  EB -->|copies humanAttention and head_sha| EV
  FI -.reads head_sha, compares with PR head.-> EV
  FR -.reads humanAttention and head_sha.-> EV
  CI -->|baseline --check-ratchet origin/main, --approved when the PR has the label| VR
```

Factory never runs `gate`. Build is the only caller of the gate before the draft PR, and it never calls `gate medium` per task (the commit hook runs medium). Guardrails writes no `.claude/settings.json` and no other install step edits it.

## Wiring scenarios

```gherkin
Feature: Invocation wiring

  # ---------- Plugin components ----------

  Scenario: What the plugin ships
    # Target: replaces the old component list
    Then the plugin has one command file: commands/install.md
    And it has hooks/hooks.json
    And it has no skills folder, no agents folder and no MCP server
    And it declares no LSP server

  Scenario: The command's frontmatter
    # Target: fixes "no allowed-tools; model may start the install"
    Then the command sets "disable-model-invocation: true"
    And it sets "allowed-tools" to Bash for "node ${CLAUDE_PLUGIN_ROOT}/scripts/guardrails.mjs:*" only
    And it has an "argument-hint" of "[--cwd dir]"

  Scenario: Every hook command uses the plugin root
    # Target: replaces hard-coded "$CLAUDE_PROJECT_DIR/scripts/guardrails/..." paths
    Then each hooks.json command is: node "${CLAUDE_PLUGIN_ROOT}/scripts/guardrails.mjs" hook <name>
    And the hooks read the project from the CLAUDE_PROJECT_DIR environment variable

  Scenario: Hook output channels
    # Carried from: old feature_invocation_wiring.md
    Then the guard answers through hookSpecificOutput.permissionDecision
    And post-edit and session-context answer through hookSpecificOutput.additionalContext
    And every hook exits 0, because failures are reported in the output (see feature_guard.md, feature_post_edit_hook.md)

  # ---------- Cross-plugin edges ----------

  Scenario Outline: Edges from other plugins to guardrails
    # Target: new; today there are none
    Then "<caller>" reaches guardrails through "<edge>"

    Examples:
      | caller                    | edge                                                                                 |
      | engineering build         | "guardrails show --json" for ladder, standards and gate.test; "gate <gate.beforeDraftPr> --json --out <run folder>/guardrails-result.json --base origin/<base>" once before it opens the draft PR, then copies "humanAttention" and "head_sha" into the PR block "factory:build-evidence"; medium only through the git commit hook |
      | factory:install           | "install --plan --json" then "install --apply --plan-hash ... --linter ... --move ... --accept ... --ci ..." inside factory's single consent; it only checks that the label "baseline-approved" exists, after the apply step finishes (guardrails install creates it on every apply) |
      | factory implement         | reads "head_sha" from the PR block "factory:build-evidence" and compares it with the PR head sha; never runs the gate |
      | factory review            | reads "humanAttention" and "head_sha" from the same PR block; the result file is optional |
      | repo CI                   | "gate full --base origin/main" and "baseline --check-ratchet origin/main"            |
      | factory (headless runs)   | sets "GUARDRAILS_PROFILE=headless" when it starts a headless run, and cites the "headless" section of guardrails.json; it keeps no allow or deny list |
      | engineering build         | cites the same "headless" section for the commands the AI may run; it keeps no allow or deny list |

  Scenario: The headless profile has one owner
    # Target: OWNER-DECIDED (TARGET.md "Headless profile")
    Then the "headless" section of guardrails.json is the only allow and deny list for headless AI runs
    And factory and build cite it and keep no list
    And the guard reads it only when "GUARDRAILS_PROFILE=headless" is set (see feature_guard.md)
    And "doctor" checks that every row in "headless.cases" matches the patterns (see feature_hooks_ownership.md)

  Scenario: Declared dependencies
    # Target: OWNER-DECIDED (TARGET.md item 5); today "no plugin declares a dependency on guardrails"
    Then the engineering-build plugin lists guardrails as a dependency in its plugin.json
    And the factory plugin lists guardrails as a dependency in its plugin.json
    And guardrails declares no dependency
    And neither plugin warns and continues when guardrails.json is missing; the gate exits 3 and the caller stops with needs-input

  Scenario: Install is called by factory:install
    # Target: OWNER-DECIDED (TARGET.md item 6)
    Then factory:install calls this plugin's "install --plan" and "install --apply", not the slash command
    And guardrails keeps "/guardrails:install" for repos that do not use factory
    And the runner is vendored into the repo by apply, so factory and build call "node scripts/guardrails/guardrails.mjs"

  Scenario: Callers find the runner without parsing paths
    # Target: fixes "a skill loads with a base directory; an agent does not"
    Then callers run "node scripts/guardrails/guardrails.mjs" from the repo root
    And when that file is missing, or guardrails.json is missing, they stop with needs-input and the message "run /guardrails:install"

  Scenario: No other plugin writes an edit, commit or push hook
    # Target: DECIDED in TARGET.md (see feature_hooks_ownership.md)
    Then engineering build has no hooks.json
    And factory has no hooks.json

  # ---------- Edges and whether they resolve ----------

  Scenario Outline: Every call edge resolves
    # Target: the old table, rewritten for the target
    Then the caller "<caller>" reaches "<target>" through "<path>", which <status>

    Examples:
      | caller          | target                         | path                                                 | status                                         |
      | install.md      | runner                         | ${CLAUDE_PLUGIN_ROOT}/scripts/guardrails.mjs          | exists in the plugin                           |
      | hooks.json      | runner                         | ${CLAUDE_PLUGIN_ROOT}/scripts/guardrails.mjs          | exists in the plugin                           |
      | runner          | catalog and schema             | next to the runner inside the bundle                  | embedded at build time, so always present      |
      | git hook        | vendored runner                | scripts/guardrails/guardrails.mjs from the repo root  | exists after install; doctor checks it         |
      | runner          | tools                          | node_modules/.bin on PATH, from the repo up           | exists after dependencies are installed        |
      | CI workflow     | vendored runner                | scripts/guardrails/guardrails.mjs                     | exists when the repo has committed it          |
```

## Changes from current

- Claude Code hooks are no longer written into the repo. They ship in the plugin, so there is no hard-coded `scripts/guardrails/` path for them.
- One bundled runner replaces eleven script files plus five helper libs. One file is vendored for git hooks and CI.
- Cross-plugin edges exist and are declared. Today factory and build never mention guardrails. Build owns the one gate run before the draft PR (the tier in `gate.beforeDraftPr`) and copies `humanAttention` and `head_sha` into `factory:build-evidence`; factory reads that block; `factory:install` calls the install script.
- No LSP server, no skills, no agents. The command is `disable-model-invocation` and limits its tools.
- The call graph above replaces the older one. Old nodes `detect`, `infer-structure`, `vendor`, `husky`, `settings`, `ladder`, `glob`, `kind`, `files`, `args`, `config` and `check-cli` no longer exist as separate pieces. The `structure` check is now an optional builtin inside the runner (see feature_structure_check.md), not a separate script.

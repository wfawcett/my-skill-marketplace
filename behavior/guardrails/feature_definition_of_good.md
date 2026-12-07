# Feature: Definition of good (`guardrails.json`)

Target behavior. This is a new file. It replaces `feature_config_loading.md`, `feature_ladder.md`, and the protected list in `feature_profile_js.md`. The optional `structure` key holds team-written rules for the optional structure check (see `feature_structure_check.md`).

`guardrails.json` is the one place where the team writes down what good looks like. Guardrails hooks enforce it. Engineering build and factory read it and keep no copy. The file is checked in, validated against a JSON Schema (`guardrails.schema.json`, shipped with the plugin), and read by one loader that every script shares. There is no second loader.

**Decisions interpreted from TARGET.md:** the file has three kinds of content. Enforced rules (checks), protected paths (what an agent may not loosen), and written principles (the minimalism ladder and team standards) that the AI reads during build and review. See CHANGES.md for what was decided here.

```gherkin
Feature: Definition of good

  Background:
    Given a git repo with a "guardrails.json" at the repo root

  # ---------- Shape ----------

  Scenario: The file has a fixed set of top-level keys
    # Target: new
    Then the top-level keys are "version", "checks", "protected", "suppressions", "ladder", "standards", "gate", "headless" and "structure"
    And "structure" is optional (see feature_structure_check.md)
    And "headless" is optional for the normal guard but install writes it with the defaults (see "Headless profile" below)
    And "version" is 2
    And an unknown top-level key is a config error, not ignored

  Scenario Outline: A check entry
    # Carried from: feature_config_loading.md (check shape), feature_run_checks.md (tiers)
    Given the check has "<field>"
    Then the rule is "<rule>"

    Examples:
      | field      | rule                                                                                         |
      | id         | required, unique, lower-case letters, digits and hyphens                                     |
      | tier       | required, one of quick, medium, full                                                         |
      | scope      | required, "files" or "project"                                                               |
      | run        | an array of argv arrays, for example [["biome", "check", "{files}"]]; never a shell string  |
      | builtin    | the name of a builtin check; exactly one of "run" or "builtin" is set                        |
      | timeoutSec | optional positive integer; default 120 for quick, 600 for medium and full                    |
      | advisory   | optional boolean, default false; an advisory check never fails the gate                      |
      | network    | optional boolean; only allowed on tier full                                                  |

  Scenario Outline: The builtin check catalog
    # Target: new; the builtin names a check entry may use
    Given a check has "builtin" set to "<builtin>"
    Then it is a known builtin, its default tier is "<tier>", and it is "<default>"

    Examples:
      | builtin         | tier   | default                                                                     |
      | no-suppressions | quick  | on in every plan (see feature_no_suppressions_check.md)                      |
      | gate-test       | medium | on when gate.test is set (see "The tests check runs gate.test" below)        |
      | structure       | quick  | off by default; on only when the team writes "structure" rules (see feature_structure_check.md) |
    And an unknown builtin name fails validation with "unknown builtin: <name>"
    And the "structure" builtin with no "structure" key fails validation with "check structure needs a structure key"

  Scenario: Argv arrays replace shell strings
    # Target: fixes issue 5 (matchers) and the quoting findings in feature_run_checks.md
    Given a check "run" is ["npx biome check {files}"]
    Then validation fails with "run must be an array of argv arrays"
    And no check is ever run through a shell

  Scenario: A files-scope check must use the file placeholder
    # Target: fixes "scope is never read" from feature_run_checks.md
    Given a check has scope "files" and a run argv with no "{files}" element
    Then validation fails with "check <id>: scope files needs {files}"

  Scenario: A project-scope check cannot be in the quick tier
    # Target: fixes "project-scope quick checks run on every edit" from feature_post_edit_hook.md
    Given a check has scope "project" and tier "quick"
    Then validation fails with "check <id>: quick tier needs scope files"

  Scenario: Validation is one JSON Schema pass
    # Target: replaces hand-written checks in lib/config.mjs
    When the loader reads the file
    Then it validates with the shipped JSON Schema through a standard validator
    And it reports every error, each with a JSON pointer path
    And the exit code of any command that hits a config error is 2

  Scenario Outline: The loader never hides a bad file
    # Carried from: feature_config_loading.md; fixes issue 2 (silent failures)
    Given guardrails.json is <state>
    Then every guardrails command prints the error and exits 2 (usage or config error in the TARGET.md exit-code table)
    And the guard and post-edit hooks do not go silent (see feature_guard.md and feature_post_edit_hook.md)

    Examples:
      | state                       |
      | not valid JSON              |
      | missing a required key      |
      | using an unknown tier       |
      | a string where an array is expected |

  # ---------- Protected paths ----------

  Scenario: Built-in protected paths exist without any config
    # Target: fixes issue 1 (a missing config turns every rule off)
    Then these paths are protected by the plugin even when guardrails.json is missing or invalid:
      | path                           |
      | guardrails.json                |
      | .guardrails/**                 |
      | .claude/settings.json          |
      | .claude/settings.local.json    |
      | .husky/**                      |
      | .githooks/**                   |
      | scripts/guardrails/**          |
    And "protected" in guardrails.json only adds paths to this list
    And "protected" cannot remove a built-in path

  Scenario: The install script suggests protected paths for the chosen tools
    # Target: replaces the protected list in profiles/js.json
    Given the repo uses Biome, ESLint, Prettier, TypeScript, knip or secretlint
    Then the plan adds each tool's config file to "protected"
    And the plan adds "package.json" as a guarded-keys entry, not a whole-file entry

  Scenario: package.json is protected by key, not by file
    # Target: fixes "package.json is not protected" from feature_profile_js.md
    Given "protected" has {"file": "package.json", "keys": ["scripts.prepare", "scripts.test", "eslintConfig", "prettier", "knip", "husky"]}
    Then an edit that changes one of those keys asks the person
    And an edit that changes any other key is allowed

  Scenario: Globs use a standard matcher
    # Target: replaces lib/glob.mjs with picomatch
    Then protected globs and all other globs use picomatch semantics with dot files enabled
    And "?", "[a-z]" and "{a,b}" work as wildcards
    And "dir/**" matches "dir" itself and every path under it
    And a glob with no "/" matches only at the repo root; "**/name" matches at any depth
    And all paths are repo-relative with "/" separators on every platform

  # ---------- Suppressions ----------

  Scenario: Suppression markers are data
    # Target: replaces the hard-coded list in checks/no-suppressions.mjs
    Then "suppressions.markers" lists case-insensitive markers
    And the default list is @ts-ignore, @ts-nocheck, @ts-expect-error, eslint-disable, biome-ignore, oxlint-disable, deno-lint-ignore, istanbul ignore, c8 ignore, v8 ignore, prettier-ignore
    And "suppressions.extensions" lists the scanned extensions, default js, jsx, mjs, cjs, ts, tsx, mts, cts, vue, svelte, astro
    And extension matching is case-insensitive

  # ---------- Principles ----------

  Scenario: The minimalism ladder is an ordered list
    # Carried from: feature_ladder.md (six rungs)
    Then "ladder" is an ordered array of short strings
    And the default has six rungs: does it need to exist, standard library or runtime, native platform feature, already-installed dependency, one line, the minimum that works
    And the team can edit, add or remove rungs

  Scenario: Standards link a written rule to its enforcement
    # Target: new
    Then "standards" is an array of {"id", "text", "enforcedBy"} entries
    And "enforcedBy" is a check id or the word "advice"
    And a check id in "enforcedBy" must exist in "checks", else validation fails
    And an "advice" standard is read by engineering build's review step and judged by the AI

  Scenario: Never loosen a guardrail is a built-in rule, not text in CLAUDE.md
    # Carried from: templates/ladder.md ("Never loosen a guardrail ...")
    Then the rule is enforced by the guard and the gate (protected paths, suppression check, protected-change report)
    And the rule is also printed in the session context (next scenario)

  Scenario: The ladder reaches the agent through a session hook, not a marker block in CLAUDE.md
    # Target: replaces ladder.mjs and the marker block
    When a Claude Code session starts in a repo with a valid guardrails.json
    Then the plugin's SessionStart hook prints the ladder, the standards and the never-loosen rule as additional context
    And nothing is written to CLAUDE.md or constitution.md
    And a repo with no guardrails.json gets one line: "guardrails is not installed here. Run /guardrails:install."

  Scenario: Build and factory read the definition through the CLI
    # Target: new; the contract that removes build's constitution protocol
    When a caller runs "guardrails show --json"
    Then stdout is the validated config with defaults filled in
    And the output includes "ladder", "standards", "checks" and the list of protected paths
    And callers do not parse guardrails.json themselves

  # ---------- Gate settings ----------

  Scenario: The gate key holds the test command and the tier for each point
    # Target: OWNER-DECIDED (TARGET.md item 3); see feature_green_gate_contract.md
    Then "gate.test" is an array of argv arrays, for example [["npm", "test"]], and is required when a "tests" check exists
    And "gate.test" is the only place the test command is written; no plugin guesses it from package.json
    And "gate.testTier" is medium or full and defaults to medium
    And "gate.beforeCommit" is a tier and defaults to "medium"
    And "gate.beforePush" is a tier and defaults to "full"
    And "gate.beforeDraftPr" is a tier, defaults to "full", stays configurable, and engineering build reads it instead of hardcoding "gate full"
    And "gate.afterEdit" is a tier and is always "quick" (not configurable)

  Scenario: The tests check runs gate.test
    # Target: OWNER-DECIDED (TARGET.md item 3)
    Given a check "tests" with the builtin "gate-test"
    Then the check runs the argv arrays in "gate.test" in the tier "gate.testTier"
    And a "tests" check with no "gate.test" fails validation with "gate.test is missing"
    And "guardrails show --json" prints "gate" so callers read the test command from there

  Scenario: A repo with no guardrails.json is not a config error
    # Target: OWNER-DECIDED (TARGET.md item 5)
    Given the repo has no guardrails.json
    Then "gate" exits 3 with "guardrails is not installed: run /guardrails:install"
    And "show" exits 3 with the same message
    And a present but invalid file is still exit 2 (see "The loader never hides a bad file")
    And the guard's built-in protected paths and bypass denies still apply (see feature_guard.md)

  # ---------- Headless profile ----------

  Scenario: The headless section is the one allow and deny list for headless AI runs
    # Target: OWNER-DECIDED (TARGET.md "Headless profile")
    Then "headless" has three keys: "allow", "deny" and "cases"
    And "allow" is an array of command patterns, for example "git status*" and "node *build.mjs*"
    And "deny" is an array of command patterns
    And "cases" is an array of {"command", "expect"} rows, where "expect" is "allow" or "deny"
    And factory and build cite this section and keep no allow or deny list of their own
    And "guardrails show --json" prints "headless" so callers read it from there

  Scenario: Deny beats allow
    # Target: OWNER-DECIDED (TARGET.md "Headless profile")
    Given a command matches an "allow" pattern and a "deny" pattern
    Then the result is deny
    And a command that matches no "allow" pattern is deny

  Scenario Outline: The default headless patterns
    # Target: OWNER-DECIDED; install writes these defaults
    Then the default "<list>" list has the pattern "<pattern>" for "<why>"

    Examples:
      | list  | pattern                      | why                                                        |
      | allow | git status*                  | read-only git                                              |
      | allow | git diff*                    | read-only git                                              |
      | allow | git log*                     | read-only git                                              |
      | allow | git show*                    | read-only git                                              |
      | allow | git rev-parse*               | read-only git                                              |
      | allow | git add*                     | stage files; the commit hook runs the medium tier          |
      | allow | git commit*                  | commit with the hook; the bypass denies still apply        |
      | allow | git checkout <task branch>   | switch to the task branch only; install writes the shape "git checkout feature/*" and "git checkout bugfix/*" |
      | allow | node *build.mjs*             | the build entry script                                     |
      | allow | node *decision-log.mjs*      | the decision log script                                    |
      | deny  | git push                     | a bare push                                                |
      | deny  | git * push*                  | any push, including "git -C x push"                        |
      | deny  | git * -f*                    | any short force flag, including "-f" and "-fd"             |
      | deny  | *--force*                    | any long force flag, including "--force-with-lease"        |
      | deny  | gh pr merge*                 | merge is a person's step                                   |
      | deny  | gh pr create*                | build.mjs runs it from inside node                         |
    And "build.mjs" pushes and runs "gh pr create", "gh pr edit" and "gh run view" from inside node, so the AI never needs them

  Scenario: The cases table pins the patterns
    # Target: OWNER-DECIDED; a test the team can read
    Then "cases" has at least 12 rows
    And it includes "git -C x push", "git push", "git clean -fd", "git push --force-with-lease" and "gh pr merge 12" as deny
    And it includes "git status", "git diff", "node scripts/build.mjs pr" and "node scripts/decision-log.mjs add" as allow
    And every row must yield its "expect" result when the patterns are applied (see "doctor" in feature_hooks_ownership.md)

  Scenario Outline: An invalid headless section is a config error
    # Target: OWNER-DECIDED; same rule as the rest of the file
    Given the "headless" section <state>
    Then validation fails and every guardrails command exits 2 (usage or config error in the TARGET.md exit-code table)
    And in headless mode the guard fails closed (see feature_guard.md)

    Examples:
      | state                                              |
      | has a key other than allow, deny and cases         |
      | has an "allow" that is not an array of strings     |
      | has a case whose "expect" is not allow or deny     |
      | has a case that does not match its "expect"        |

  # ---------- Structure rules (optional) ----------

  Scenario: Structure rules are an optional key
    # Target: OWNER-DECIDED (TARGET.md item 9); see feature_structure_check.md
    Then "structure" is an optional top-level key
    And when it is absent the "structure" check is not in the catalog plan and does not run
    And the rules are written by the team; no script infers them from the file tree

  # ---------- Baseline ----------

  Scenario: The baseline is read strictly
    # Carried from: feature_config_loading.md; fixes issue 2
    Given ".guardrails/baseline.json" is missing
    Then the baseline is empty
    Given it exists and is not valid JSON or has an unknown version
    Then every guardrails command exits 2 with "baseline is corrupt"
    And the baseline never reads as an empty object by accident
```

## Changes from current

- One schema file validates the config. Hand-written checks in `lib/config.mjs` go away.
- `run` is an array of argv arrays. Shell strings, `{files}` quoting and `npx` binary guessing go away.
- `scope` is enforced: a files-scope check must use `{files}`, and a project-scope check cannot be in quick.
- A built-in protected list works when `guardrails.json` is missing or invalid. Today every rule turns off in that case.
- `package.json` is protected by key. `.claude/settings.local.json` is protected. Neither is today.
- The ladder is data in `guardrails.json` and reaches the agent through a SessionStart hook. The marker block in CLAUDE.md and `ladder.mjs` are removed.
- `standards` and `gate` are new. They are the contract that lets build drop its constitution protocol. `gate.test` holds the test command so no plugin guesses it.
- `headless` is new. It is the one allow and deny list for headless AI runs, with a `cases` table. Factory and build cite it and keep no list.
- `structure` is an optional key again, off by default, with rules the team writes (see feature_structure_check.md).
- A missing `guardrails.json` makes `gate` exit 3 ("run /guardrails:install"), not 2.
- A corrupt baseline is an error, not `{}`.
- Globs use a standard library. Basename-anywhere matching is gone.

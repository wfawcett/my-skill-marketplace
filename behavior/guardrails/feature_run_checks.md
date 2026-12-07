# Feature: Check runner (`guardrails.mjs gate` engine)

Target behavior. REWRITE. This file covers how the runner picks and runs checks. The result format, exit codes and callers are in `feature_green_gate_contract.md`. The config is in `feature_definition_of_good.md`.

The runner is small on purpose. It spawns each check's argv with a cross-platform spawn library, with a timeout, with the repo's `node_modules/.bin` on `PATH` (the same way `npm run` does it). It never uses a shell. The old file had 32 scenarios, many of which described quoting, `npx` guessing and argument parsing quirks. Those are gone because the design removes the code.

```gherkin
Feature: Check runner

  Background:
    Given a repo with a valid guardrails.json

  # ---------- Arguments ----------

  Scenario: Arguments come from a standard parser
    # Target: replaces lib/args.mjs; fixes "--cwd with no value crashes", "--files=a.ts is ignored"
    Then arguments are parsed with node:util parseArgs in strict mode
    And "--files=a.ts" and "--files a.ts" are the same
    And an unknown option, a missing option value or an unknown tier exits 2 (usage) with a usage message
    And the usage message follows --json (a JSON caller gets JSON)

  Scenario: --files takes repeated flags, not commas
    # Target: fixes "a file name with a comma is split"
    When I run "gate quick --files a,b.ts --files c.ts"
    Then the file list is ["a,b.ts", "c.ts"]
    And a list read from stdin is allowed with "--files-from -", one path per line (NUL-separated with -z)

  Scenario: An unknown --only id is an error
    # Target: fixes "--only with a typo passes 0 checks"
    When I run "gate quick --only zzz"
    Then the exit code is 2 with "unknown check id: zzz"
    And an id that exists but is outside the tier exits 2 with "check <id> is in tier <t>, not <tier>"

  # ---------- Selecting checks ----------

  Scenario Outline: Tiers are cumulative
    # Carried from: old feature_run_checks.md
    Given checks q (quick), m (medium) and f (full)
    When I run "gate <tier>"
    Then the checks run are "<ids>"

    Examples:
      | tier   | ids     |
      | quick  | q       |
      | medium | q, m    |
      | full   | q, m, f |
      | all    | q, m, f |

  Scenario: Checks run in tier order, then config order
    # Target: fixes "checks run in config order, not tier order"
    Then quick checks run first, then medium, then full
    And within a tier, config order is kept

  Scenario: Checks run one at a time
    # Target: DECIDED; parallel run is a later candidate (see open questions)
    Then checks run one at a time, so output stays readable

  Scenario: Scope is honored
    # Target: fixes "scope is ignored"
    Given a check with scope "files" and no --files
    Then the runner passes the files that git lists for the repo, filtered by the check's own file types
    Given a check with scope "project"
    Then the runner ignores --files for that check and runs it once on the project

  # ---------- Running one check ----------

  Scenario: The file placeholder expands to separate arguments
    # Target: fixes the POSIX quoting and Windows findings
    Given the argv is ["biome", "check", "{files}"]
    And the file list is ["src/a b.ts", "it's.ts"]
    Then the process is spawned with argv ["biome", "check", "src/a b.ts", "it's.ts"]
    And no quoting is applied
    And a long list is split into several spawns to stay under the OS argument limit

  Scenario: Each command is spawned with a timeout
    # Target: fixes "no timeout on spawnSync"
    Then each argv has the check's timeoutSec
    And on timeout the process tree is killed and the status is "timeout" (exit code 4 overall, with no retry; see feature_green_gate_contract.md)
    And a tool that crashes (a signal, or an exit the check does not define) gives status "error" (exit code 4 overall)
    And a check that runs and reports a problem is "fail" (exit code 1)

  Scenario: Binaries resolve like npm run
    # Target: fixes "missingTool only checks <repo>/node_modules/.bin"
    Then the runner prepends every node_modules/.bin from the repo root up to the filesystem root to PATH
    And a binary that is not found at spawn time (ENOENT) gives status "not-ready"
    And no "npx" guessing exists

  Scenario: A command failure shows its reason
    # Target: fixes "a spawn error shows as a plain fail with no message"
    Given a spawn fails for a reason other than ENOENT, or output exceeds the buffer
    Then the status is "fail" and "outputTail" holds the error message

  Scenario: Several argv in one check run in order
    # Carried from: old "Shell check commands run in order and stop at the first failure"
    Given a check with run [[a], [b]]
    Then b runs only when a exits 0
    And the first non-zero exit is the check's exit code

  Scenario: Builtin checks use the same result shape
    # Carried from: old "Builtin check"
    Given a check with builtin "no-suppressions"
    Then the runner calls the builtin with the repo root, the file list, the validated config and the baseline
    And each finding becomes an entry in "findings"
    And a builtin that throws gives status "not-ready" with the message

  Scenario: Output is cut to the last 40 lines
    # Carried from: old feature_run_checks.md
    Given a check prints 60 lines and fails
    Then "outputTail" holds lines 21 to 60

  # ---------- Files and git ----------

  Scenario: Files come from git, not a directory walk
    # Target: replaces lib/files.mjs and lib/glob.mjs
    Then the file list is "git ls-files -z --cached --others --exclude-standard" from the repo top level
    And submodule entries and paths that no longer exist are dropped
    And a folder that is not a git repo exits 2, and a git binary that fails to run exits 4
    And the same list is used for every platform, with "/" separators

  # ---------- Baseline ----------

  Scenario: The baseline command rewrites with a guard
    # Carried from: old "Write the baseline"; hardened
    When I run "baseline"
    Then each builtin check writes its snapshot into ".guardrails/baseline.json" with "version" 1
    And two checks that share a builtin are a config error (one key per builtin)
    And the command asks through the guard (see feature_guard.md)
    And the growth rule in feature_no_suppressions_check.md applies
```

## Changes from current

- Fixes issue 3 and 5 in the runner: no shell, no quoting, no `npx` guessing, no `maxBuffer` surprise, no POSIX-only paths.
- Fixes issue 2: unknown `--only` ids fail, spawn errors show a message, timeouts exist, and `--cwd` with no value is a usage error (exit 2), not a stack trace.
- `scope` is read. The quick tier cannot hold project-wide checks.
- `lib/args.mjs`, `lib/files.mjs`, `lib/glob.mjs` and `lib/check-cli.mjs` are removed. A standard parser, git and picomatch replace them. The per-builtin command line is gone; use `gate <tier> --only <id>`.
- The runner is one bundled file. See `feature_install_script.md`.
- Exit codes follow the TARGET.md table: a failing check is 1, a missing tool is 3, a timeout or tool crash is 4. There is no retry.

## Open questions

1. Parallel run of independent checks: a config key `parallel` is a candidate for a later version. Today checks run one at a time.

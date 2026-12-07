# Feature: Build driver script (deterministic spine of the pipeline)

# Target: this is new. Today the pipeline is prose in six skills and three agents, and nothing enforces it. In the target, one Node script owns every gate, every file path and every state change. The AI never edits the ledger, never runs git commit by hand and never decides whether a gate passed.

`build.mjs` (target path `plugins/engineering-build/scripts/build.mjs`) is the build driver. A caller (the `build` skill, or a person) runs one subcommand at a time. Each subcommand reads and writes files in the run folder, prints a short result, and exits with a fixed code. The AI steps (plan, implement one task, challenge) sit between subcommands and talk to the script only through these commands and the files they check.

Exit 2 means bad arguments or an invalid file, and nothing else. Exit 3 means a person must act: a dirty tree, the wrong branch, the main branch, the primary checkout or a missing prerequisite. Each exit 3 writes a `needs-input` run-result that names the fix in `questions`. The table is in `behavior/TARGET.md`.

Owner decisions applied here: the branch name comes from factory and has one of two shapes (decision 1). Exit codes follow the one table for every plugin script (bulk fix). A missing `guardrails.json` is a hard stop (decision 5). The design files are copies in the run folder that factory downloaded from the issue (decision 4).

**Carried from:** `feature_ground_implementation_context.md` (readiness gate, worktree, forbidden branches), `feature_run_build_tasks.md` (task order, commit per task, discard), `feature_handoff_artifacts.md` (artifact roots and statuses).

```gherkin
Feature: Build driver script

  Background:
    Given the caller passes "--worktree <path>" for the build worktree
    And the caller passes "--branch <name>" for the branch name factory created
    And the caller passes "--spec <path>" for the run-folder copy of "engineering-design.md"
    And the caller passes "--product-spec <path>" for the original product spec text
    And the caller passes "--run-dir <path>" for the run folder
    And the run folder holds the downloaded "decision-log.md"

  # ---------- conventions ----------

  Scenario Outline: Exit codes are the shared table
    # Target: the one exit-code table in TARGET.md, the same set for the entry point and every subcommand
    When a subcommand finishes with <outcome>
    Then it exits with code <code>

    Examples:
      | outcome                                                                      | code |
      | the gate passed or the work was done                                         | 0    |
      | a check or finding failed, or the build failed                               | 1    |
      | bad arguments or an invalid file or config                                   | 2    |
      | a person must act (needs-input, refused precondition, tool not ready)        | 3    |
      | an environment or external failure (git, gh, network, rate limit, timeout)   | 4    |

  Scenario: Every subcommand can print machine output
    # Target: scripts are driven by other scripts
    When a subcommand runs with "--json"
    Then it prints one JSON object on stdout
    And it prints nothing else on stdout
    And human text goes to stderr

  Scenario: The run folder is outside the tracked tree
    # Target: fixes the old git clean and git restore damage to workspace files
    Given factory passed "--run-dir"
    Then the run folder is "<repo>/.tmp/factory/<n>/implement/", where "<repo>" is the primary checkout and "<n>" is the issue number
    And the run folder is outside the worktree
    And no "git clean" or "git restore" in the worktree can touch it
    And "git status" in the worktree never shows it, so it never makes "head_sha" dirty

  Scenario: The driver picks a run folder when none is given
    # Target: a person can run build alone (TARGET.md rule 5). Same path as factory uses.
    Given the caller gave no "--run-dir"
    And the caller gave "--issue <n>"
    When the driver picks the run folder
    Then it uses "<repo>/.tmp/factory/<n>/implement/"
    And it reports that it has no downloaded design copies unless the caller put them there

  Scenario: No run folder and no issue number
    # Target: new, the default path needs the issue number
    Given the caller gave neither "--run-dir" nor "--issue"
    When the caller runs a subcommand
    Then it exits 2
    And it says one of the two is required

  Scenario: Run folder contents are artifacts, not state a person must find
    # Target: TARGET.md rule 4, state lives on the board
    Then the run folder holds "tasks.json", "decision-log.md", "evidence.json", "challenge.json", "verify.json", "guardrails-result.json" and "run-result.json"
    And none of these files is the only place a card's stage or label is recorded
    And the driver never writes to the GitHub Project board

  Scenario: Design files are read from the run folder and never committed
    # Target: owner decision 4, design files live on the issue
    Then the driver reads "engineering-design.md" and "decision-log.md" from the run folder
    And the driver appends to the run-folder "decision-log.md" only
    And the driver never runs "git add" on either file
    And the scope check never sees either file, because the run folder is outside the tree

  Scenario: Every subcommand is safe to run twice
    # Target: resume after a crash or a needs-input answer
    Given a subcommand already succeeded for a task
    When it runs again for the same task and the same inputs
    Then it reports "already done" and changes nothing
    And it exits 0

  Scenario: Build never uses a forced push
    # Target: carried from the old finisher rule. What the AI may run is the guardrails headless profile, cited in feature_invocation_wiring.md
    Then only "build.mjs" pushes, from inside node
    And the driver never passes "--force", "--force-with-lease" or "-f" to "git push"
    And a push that is rejected exits 4 with the rejection text

  Scenario: Only the driver runs the PR edit and run view commands
    # Target: they run inside node, so no shell pattern applies to them
    Then only "build.mjs" runs "gh pr edit" and "gh run view"
    And the skill and the agents run neither

  Scenario: A failed run always leaves a result file
    # Target: TARGET.md exit-code table. Factory reads the file, not the exit code alone
    When a subcommand ends with exit 1, 3 or 4
    Then "run-result.json" exists and passes the "run-result/1" schema
    And exit 1 has "failure_kind" "code"
    And exit 4 has "failure_kind" "environment"
    And exit 2 writes no result file, because the input was bad

  # ---------- init and the ready gate ----------

  Scenario Outline: init refuses an unready start
    # Target: replaces the readiness checks of ground-implementation-context
    Given <condition>
    When the caller runs "build.mjs init"
    Then it exits <code>
    And it names the failed check in one line
    And when the code is 3, "run-result.json" has status "needs-input" and "questions" names the fix

    Examples:
      | condition                                                           | code |
      | the spec file does not exist                                        | 2    |
      | the product spec file does not exist                                | 2    |
      | the spec file lacks a section the design contract requires          | 3    |
      | the spec holds a decision row with Source "unknown"                 | 3    |
      | the spec holds an acceptance criteria table with no rows            | 3    |
      | the worktree is on "main", "master" or a "design/" branch           | 3    |
      | the worktree is the primary checkout                                | 3    |
      | the branch name is neither "feature/<KEY>-<slug>" nor "bugfix/<n>-<slug>" | 2 |
      | the worktree branch differs from "--branch"                         | 3    |
      | the worktree has uncommitted changes                                | 3    |

  Scenario Outline: The branch name check is a pattern
    # Target: owner decision 1, deterministic
    When the caller runs "build.mjs init --branch <branch>"
    Then the driver reports the branch as <verdict>

    Examples:
      | branch                    | verdict  |
      | feature/AIP-68-add-gate   | accepted |
      | bugfix/231-fix-gate       | accepted |
      | factory/231               | refused  |
      | hotfix/AIP-68-x           | refused  |
      | feature/add-gate          | refused  |
      | bugfix/AIP-68-fix         | refused  |

  Scenario: init does not read followup-questions.md
    # Target: the board holds blocked state through the needs-input label, so build no longer scans a run folder file
    Given the run folder holds a "followup-questions.md"
    When the caller runs "build.mjs init"
    Then the driver ignores that file

  Scenario: init does not create the worktree or the branch
    # Target: factory:implement makes the worktree and names the branch (TARGET.md step 4)
    When the caller runs "build.mjs init"
    Then it creates no worktree and no branch
    And it only checks the ones it was given

  Scenario: init stops when guardrails is not installed
    # Target: owner decision 5, hard stop, replaces "warn and continue"
    Given the repo has no "guardrails.json"
    When the caller runs "build.mjs init"
    Then it exits 3
    And "run-result.json" has status "needs-input"
    And its "questions" array holds the message "run /guardrails:install"
    And the driver does not fall back to the repo's own test script

  Scenario: init checks that the git hooks will fire
    # Target: the commit gate depends on husky running the guardrails medium tier
    Given the repo has guardrails installed
    And the husky pre-commit hook is not active in this worktree
    When the caller runs "build.mjs init"
    Then it exits 3
    And the "questions" array of "run-result.json" says the hooks are not installed in the worktree and how to install them

  Scenario: init reads the test command from the gate key
    # Target: owner decision 3, no plugin guesses the test command
    Given "guardrails.json" has a "gate" key that holds the test command
    When the caller runs "build.mjs init"
    Then it records that command in "tasks.json"
    And it never reads the repo's "test" script as a fallback

  Scenario: init requires the gate key only when guardrails.json defines a tests check
    # Target: matches guardrails, "gate.test" is required only when a "tests" check exists
    Given "guardrails.json" defines a "tests" check
    And it has no "gate.test" key
    When the caller runs "build.mjs init"
    Then it exits 2
    And it names the missing key

  Scenario: init accepts a guardrails.json with no tests check and no gate key
    # Target: same rule, the other side
    Given "guardrails.json" defines no "tests" check
    And it has no "gate" key
    When the caller runs "build.mjs init"
    Then it does not refuse for the missing key
    And it records no test command in "tasks.json"

  Scenario: init parses the spec into the ledger
    # Target: the design contract tables become the ledger's inputs
    When the caller runs "build.mjs init" on a valid spec
    Then it writes "tasks.json" with the acceptance criteria rows as "acs"
    And each AC gets an id "AC-1", "AC-2" by row order
    And it maps each design decision row to a log source through the decision log mapping table
    And it seeds the run-folder "decision-log.md" with one entry per decision row not already in it
    And it records the spec's file hash and the product spec's file hash

  # ---------- ledger ----------

  Scenario: The ledger is the only task state
    # Target: replaces BUILD-PROGRESS.md and tasks.md with one file
    Then "tasks.json" holds for each task the id, title, kind, acs, files, depends_on, tdd mode, status, attempts and gate records
    And the statuses are "todo", "red", "green", "committed", "blocked" and "replaced"
    And only "build.mjs" writes the file

  Scenario: The status replaced is defined
    # Target: fixes the reviewer finding that "replaced" was used and never defined
    Given a task was split into smaller tasks
    Then the split task has status "replaced" and keeps its attempts and patches
    And the pieces carry its acs between them
    And "next" never prints a "replaced" task
    And "verify" counts a "replaced" task as finished

  Scenario: next picks the next task in dependency order
    # Target: replaces the AI's ordering choice
    When the caller runs "build.mjs next"
    Then it prints the first "todo" task whose depends_on tasks are all "committed"
    And it prints "none left" and exits 0 when every task is "committed", "replaced" or "blocked"

  Scenario: A task cannot skip a status
    # Target: forces the order red, green, commit
    Given a task is "todo"
    When the caller runs "build.mjs commit" for it
    Then the driver exits 1
    And it says the task has no red and green record

  # ---------- commit per task ----------

  Scenario: commit makes one commit per task
    # Target: replaces the AI's git commit
    Given a task has a green record
    When the caller runs "build.mjs commit T3"
    Then the driver stages only the files in the task's "files" list plus the test files the red gate recorded
    And it makes one commit with the message "T3: <title> [AC-1, AC-2]"
    And it adds the Co-Authored-By trailer the tool supplies
    And it sets the task "committed" and stores the commit sha

  Scenario: commit refuses files outside the task
    # Target: scope drift is caught at the commit, not at the end
    Given the worktree holds a changed file that is not in the task's files or recorded tests
    When the caller runs "build.mjs commit T3"
    Then the driver exits 1
    And it lists the extra files
    And it makes no commit

  Scenario: The guardrails medium tier runs only through the commit hook
    # Target: owner decision 3. Guardrails owns the hook, build adds none and never runs "gate medium"
    When the driver runs "git commit"
    Then the repo's husky pre-commit hook runs the guardrails medium tier
    And the driver never runs "guardrails gate medium" itself
    And a failing hook makes the driver exit 1 and leave the task "green"

  Scenario: The driver never uses no-verify
    # Target: guardrails guard denies git commit --no-verify
    Then the driver never passes "--no-verify" or "-n" to git

  Scenario: A discarded attempt keeps the run folder
    # Target: fixes the old git clean deleting workspace files, and diagnosing after the evidence was deleted
    Given a task attempt failed
    When the caller runs "build.mjs discard T3"
    Then the driver first saves the failed diff to "<run-dir>/attempts/T3-<n>.patch"
    And then it restores the worktree to the last commit
    And it does not touch the run folder
    And it increases the task's attempt count

  Scenario: status prints the ledger for a person
    # Target: no hidden state, one command shows it
    When the caller runs "build.mjs status"
    Then it prints each task with status and attempts
    And it prints each AC with its proof state
    And it prints the open questions and warnings
```

## Changes from current

- Replaces `BUILD-PROGRESS.md`, `tasks.md` (as state), `grounding.md` as a handoff file and the worktree-creation step of `ground-implementation-context`.
- Removes the scan of `followup-questions.md`. The board label `needs-input` replaces it.
- Removes `questions.md`. Questions live in the `questions` array of `run-result.json`.
- Removes `git clean -fd` on failure. A saved patch replaces it, and the run folder is outside the tree.
- Run folder is `<repo>/.tmp/factory/<n>/implement/` everywhere. The old `<git-dir>/build-runs/<slug>/` default is gone.
- Refused preconditions: exit 2 only for bad arguments or an invalid file. Exit 3 with a `needs-input` result for a dirty tree, wrong branch, main branch, primary checkout and a missing prerequisite.
- `init` requires `gate.test` only when `guardrails.json` defines a `tests` check.
- Removes the independent AI-run `validate-medium.sh`. The commit hook runs the guardrails medium tier once.
- Removes "warn and continue" for a missing `guardrails.json`. It is exit 3 now.
- Branch names: `factory/<n>` is gone. Only `feature/<KEY>-<slug>` and `bugfix/<n>-<slug>` pass.
- Multi-repo runs: one run covers one repo. See open questions in `CHANGES.md`.

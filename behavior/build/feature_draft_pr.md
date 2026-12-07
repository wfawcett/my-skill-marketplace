# Feature: Draft PR with signal over noise

# Target: this is new. It replaces the `finisher` agent (prepare and publish), `pr-auditor`, `report-build-summary`, `write-pr-summary` and the six-heading `pr-body-template.md`. A script builds the PR body from the ledger, the evidence and the decision log. The AI writes two short fields. A lint script rejects a body that is too long or that lacks required parts. A script pushes, opens the draft PR and waits for CI.

Human attention is the scarce resource. The PR body is for a reviewer who has a few minutes. It puts what needs a decision first, collapses what a script already proved, and leaves out everything the diff, CI or a link already shows. Factory `review` is the only place a human walkthrough happens, so the PR body is input to that walkthrough and not a walkthrough itself.

**Carried from:** `feature_finisher_prepare_publish.md` (push, `gh pr create`, branch name rules, no squash of task commits), `feature_pr_audit.md` (BLOCK on undisclosed drift, "pending human check" for unproven CI claims), `feature_report_build_summary.md` (counts of inferred decisions).

```gherkin
Feature: Draft PR with signal over noise

  Background:
    Given "build.mjs verify" exited 0
    And "guardrails.json" exists in the repo
    And the working tree is clean
    And the challenge rounds are done with no open "block" finding
    And "build.mjs trace --check" exits 0

  # ---------- body shape ----------

  Scenario: The AI writes only two fields
    # Target: everything else is a script
    When the PR step runs
    Then the AI submits "summary" and "review_first" through "build.mjs pr-fields"
    And the driver builds every other part of the body

  Scenario: The summary is short
    # Target: lint rule
    Then "summary" is at most 3 sentences and at most 400 characters
    And "pr-lint" rejects a summary that contains a file path, a task id "T<n>" or a backtick command

  Scenario: The summary says what changed for a user and why
    # Runs: AI (not testable by script)
    # Target: owner bulk fix, a vague rule becomes an AI judgment with a checklist
    When the challenger or a reviewer judges the summary
    Then the checklist is:
      | check                                                              |
      | it names a change a user or caller can see, not an internal step   |
      | it gives the reason, taken from the spec or the decision log       |
      | it claims nothing that no AC or decision supports                  |
    And a failed check is a "note" finding and does not block the PR

  Scenario: Review first lists where a human must look
    # Target: the signal
    Then "review_first" holds at most 5 items
    And each item has a file and line, and one sentence on why a human should look
    And "pr-lint" rejects an item with no file and line
    And an item may be a decision, a risk, an exempt task or a note-level challenge finding

  Scenario Outline: The body has a fixed order
    # Target: one shape so a reviewer knows where to look
    Then the body part number <n> is "<part>"

    Examples:
      | n | part                                                                                 |
      | 1 | "Closes #<n>" as the first line                                                      |
      | 2 | "## Summary"                                                                         |
      | 3 | "## Review first"                                                                    |
      | 4 | "## Differences from ticket"                                                         |
      | 5 | "## Decisions to check"                                                              |
      | 6 | "## Warnings" only when the ledger holds a warning                                   |
      | 7 | "## Acceptance criteria proof"                                                       |
      | 8 | the machine block "<!-- factory:build-evidence {...} -->"                            |
      | 9 | the line "🤖 Generated with [Claude Code](https://claude.com/claude-code)"            |

  Scenario: Differences from ticket comes from the decision log
    # Target: replaces ticket-update.md, a second file for the same fact
    When the driver builds the part
    Then it lists each decision log entry that has a "ticket delta" line
    And it prints "None" in the section when there is none
    And the heading text is exactly "Differences from ticket"

  Scenario: Decisions to check shows only decisions that need a human
    # Target: signal. A decision the spec itself made is not news
    When the driver builds the part
    Then it lists each entry with source "inferred-from-code" or with source "engineer" that is not in the spec
    And it shows for each the title, the ruling and the cost if wrong
    And it counts entries with source "spec" in one line and does not list them

  Scenario: Proof rows collapse when proven
    # Target: a script proved them; a human need not read them
    When the driver builds the proof table
    Then it shows every "unproven" row and every exempt task above the fold
    And it puts the "proven" rows inside a "<details>" block
    And each row holds the AC id, the AC text, the test name and the short commit sha

  Scenario: The machine block is compact JSON
    # Target: factory review reads the proof by script, owner bulk fix "evidence block in the PR body"
    Then the block holds "head_sha", the spec hash, the AC ids with their verdicts, the exempt tasks with their reasons, the retest counts, the warning names and "humanAttention"
    And "head_sha" and "humanAttention" are copied from "guardrails-result.json"
    And it is valid JSON between the markers "<!-- factory:build-evidence" and "-->"
    And it is at most 8 kilobytes
    And factory "review" reads it from the PR body with no other file, because the gate file is optional and may sit on another machine

  Scenario: The block name is the same everywhere
    # Target: owner decision 13, one name. The old name "audit evidence block" is gone
    Then the machine block is called "factory:build-evidence" in every spec and every message
    And no message calls it the "audit evidence block"

  Scenario: The block agrees with the gate file
    # Target: owner decision 3 and 13, one head sha for the PR, the evidence and the gate result
    Then the "head_sha" in the block equals "head_sha" in "guardrails-result.json"
    And the "humanAttention" in the block equals "humanAttention" in "guardrails-result.json"
    And "pr-lint" exits 1 when either differs

  Scenario Outline: The body leaves these out
    # Target: the cut list
    Then the body holds no <cut>

    Examples:
      | cut                                                              |
      | per-task narrative or commit list                                |
      | raw command output or test counts that CI already shows          |
      | a restatement of the diff                                        |
      | model names, turn counts, retry counts or loop counts            |
      | the full decision log                                            |
      | a "Not verified" boilerplate section                             |
      | a "Merge risk" section the AI invented without a cited file      |
      | a detail-level formula or a report of the build process          |

  Scenario: pr-lint gates the body
    # Target: replaces pr-auditor, by rule not by AI
    When the caller runs "build.mjs pr-lint"
    Then it exits 1 when the body is over 6000 characters outside the proof table and the machine block
    And when "Closes #<n>" is not the first line
    And when a required part is missing
    And when the head sha in the block differs from "git rev-parse HEAD"
    And when the block lacks "head_sha" or "humanAttention"
    And when "humanAttention" or "head_sha" in the block differs from "guardrails-result.json"
    And when a "Review first" item cites a file that is not in the diff
    And when the summary or any item breaks its limit
    And when a decision log entry marks a change outside the repo and the body does not mention it

  Scenario: Out-of-repo changes in the decision log appear in the PR body
    # Target: carried from old pr-auditor check 4, which pr-lint had lost
    Given a decision log entry has an "Out of repo" line naming a change in another repo, a ticket or a system
    When the caller runs "build.mjs pr-lint"
    Then the body must contain that entry's id "D-<nnn>" in "Differences from ticket" or "Decisions to check"
    And "pr-lint" exits 1 and names the entry when it does not

  Scenario: Unproven CI claims are banned by a fixed phrase list
    # Target: carried from pr-auditor check 2, made checkable
    Then "pr-lint" rejects a sentence that matches "CI covers", "CI will cover", "CI checks this", "covered by CI", "CI verifies" or "CI tests this" and names an AC id
    And the phrase list lives in one constant in the driver
    And the proof table only cites the driver's own test names

  Scenario: A looser CI claim is left to the reviewer
    # Runs: AI (not testable by script)
    # Target: phrases outside the fixed list cannot be linted
    When a reviewer reads the body
    Then the checklist is:
      | check                                                              |
      | no sentence implies that an AC is met by something other than a driver-recorded test |
      | no sentence promises behavior that the proof table does not show   |

  Scenario: The reproduction audit is dropped
    # Target: CI is the independent run
    Then no agent re-runs the cited commands in a detached worktree
    And CI on the draft PR is the only second run

  # ---------- create ----------

  Scenario: The gate runs before the draft PR
    # Target: owner decisions 3 and 13, build owns the gate before the draft PR and reads which one from config
    When the caller runs "build.mjs pr"
    Then the driver first reads "gate.beforeDraftPr" from "guardrails.json" and runs that gate, which is "full" by default
    And it runs "guardrails gate <tier> --json --out <run>/guardrails-result.json --base origin/<base>"
    And it does not hardcode the tier name
    And the test command comes from the "gate" key of "guardrails.json" and is never guessed
    And it records "head_sha" and "humanAttention" from the result
    And it does not run "guardrails gate medium"

  Scenario Outline: Gate exit codes pass through unchanged
    # Target: Review 2 item 9. Exit priority is 1, then 3, then 4. There is no flaky status and no retry (decision 12)
    Given "guardrails gate" exits <gate_code>
    When the caller runs "build.mjs pr"
    Then "build.mjs pr" exits <gate_code>
    And it opens no PR
    And "run-result.json" has status "<status>"

    And when the status is "failed", "failure_kind" is "<kind>"

    Examples:
      | gate_code | status      | kind        | meaning                                             |
      | 1         | failed      | code        | a check failed                                      |
      | 3         | needs-input | (absent)    | a person must act (for example no guardrails.json)  |
      | 4         | failed      | environment | timeout, tool crash or environment failure          |

  Scenario: Build does not retry a failing gate
    # Target: owner decision 12
    Given a gate check fails
    Then build does not rerun it
    And build does not mark the result "flaky"

  Scenario: The PR is created as a draft
    # Target: factory review converts the draft to ready
    Given the gate passed at HEAD
    When the caller runs "build.mjs pr"
    Then the driver pushes the branch with "git push -u origin <branch>"
    And it runs "gh pr create --draft" with the title "<KEY>: <ticket title>" and the body from "pr-lint"
    And it prints the PR number and URL
    And "run-result.json" gets "pr_url" and "head_sha" and "gate_result_path" in its "evidence" object

  Scenario Outline: pr refuses a bad input
    # Target: carried from the publish refusals
    Given <condition>
    When the caller runs "build.mjs pr"
    Then the driver exits <code>
    And it makes no push

    Examples:
      | condition                                                                 | code |
      | "pr-lint" failed                                                          | 1    |
      | the evidence head sha is not HEAD                                         | 1    |
      | the gate failed (gate exit 1)                                             | 1    |
      | the working tree is dirty                                                 | 3    |
      | the branch is neither "feature/<KEY>-<slug>" nor "bugfix/<n>-<slug>"      | 2    |
      | the branch is "main"                                                      | 3    |
      | "guardrails.json" is missing                                              | 3    |
      | the gate needs a person (gate exit 3)                                     | 3    |
      | "gh" is not signed in                                                     | 4    |
      | the gate timed out or crashed (gate exit 4)                               | 4    |

  Scenario: pr refuses a dirty tree
    # Target: owner decision, Review 2 item 11. A stray file would make head_sha dirty and factory would then fail with "stale"
    Given "git status" in the worktree shows an uncommitted or untracked file
    When the caller runs "build.mjs pr"
    Then the driver exits 3
    And "run-result.json" has status "needs-input" and "questions" names the files and says to commit or remove them
    And it lists the files
    And it runs no gate and makes no push

  Scenario: The per-task commits are kept
    # Target: carried. The merge squashes later
    Then the driver never squashes or amends the task commits
    And it never creates a "leftover" commit, because "commit" refuses stray changes

  Scenario: Build never forces a push
    # Target: carried from the old finisher rule. The AI-side fence is the guardrails headless profile, see feature_invocation_wiring.md
    Then "build.mjs pr" never passes "--force", "--force-with-lease" or "-f" to "git push"
    And a rejected push exits 4 and leaves the remote unchanged

  Scenario: An existing draft PR is updated, not duplicated
    # Target: idempotent
    Given a PR already exists for the stored branch
    And the PR is a draft
    When the caller runs "build.mjs pr"
    Then the driver pushes new commits
    And it replaces the body with "gh pr edit"
    And it exits 0

  Scenario: A ready PR goes back to draft on re-implement
    # Target: owner decision 11. One PR per card. Factory's "is a draft" check runs after this step
    Given a PR already exists for the stored branch
    And the PR is ready for review
    When the caller runs "build.mjs pr"
    Then the driver runs "gh pr ready --undo"
    And it writes no label, because factory clears the labels at "implement --rebuild"
    And it posts one comment on the PR that says the PR went back to draft for a new build
    And it pushes new commits and replaces the body
    And it opens no second PR
    And it exits 0

  Scenario: A PR for another branch is not reused
    # Target: owner decision 11, the match is on the stored branch
    Given a PR exists for a branch other than the stored branch
    When the caller runs "build.mjs pr"
    Then the driver does not touch that PR
    And it opens the PR for the stored branch

  Scenario: A failed draft conversion stops the run
    # Target: owner decision 11
    Given the PR is ready
    And "gh pr ready --undo" fails
    When the caller runs "build.mjs pr"
    Then the driver exits 4
    And it pushes nothing

  # ---------- CI ----------

  Scenario: The driver waits for CI
    # Target: factory:implement must end with CI green (TARGET.md step 4)
    When the caller runs "build.mjs ci-wait"
    Then the driver (not the AI) polls "gh pr checks" and reads failures with "gh run view" until all required checks end or a timeout of 30 minutes
    And it exits 0 when all required checks pass

  Scenario: A failed check gets two fix rounds
    # Target: replaces the factory ci-gate for the build case
    Given a required check failed
    When the driver reads the failure
    Then it saves the failing log excerpt to "<run-dir>/ci-<n>.log"
    And it adds a task of kind "fix" with the excerpt as its reason
    And after two failed rounds it writes "run-result.json" with status "needs-input" and the failure in "questions", and exits 3

  Scenario: CI fixes go through the same gates
    # Target: owner decision 7, CI-fix tasks follow normal red/green
    Then a CI fix task runs the red/green gate
    And it is exempt only when its diff matches "docs", "config" or "delete-dead-code"
    And "build.mjs pr" runs the configured gate again, updates the body and pushes after the fix commit
    And the new head sha appears in the evidence block and in "guardrails-result.json"
```

## Changes from current

- Removed: `finisher`, `pr-auditor`, `report-build-summary`, `write-pr-summary`, `build-report.md`, `pr-summary.md`, `pr-audit.md`, `ticket-update.md`, `pr-body-template.md`, `chg-cicd-todo.md` reference.
- Changed: the body leads with decisions and risks, and the proof is collapsed. The old body led with a summary and ended with "Not verified".
- Changed: the PR is a draft. Today the PR opens ready for review.
- Changed: build waits for CI. Today finisher stops at PR-open and the factory ci-gate waited.
- The repo rules in `CLAUDE.md` (Closes line, "Differences from ticket" heading, footer) are built into the script.
- Added: the guardrails gate named by `gate.beforeDraftPr` (default `full`) runs before the draft PR with `--base origin/<base>`. `head_sha` and `humanAttention` are copied into the `factory:build-evidence` block, so review needs no gate file.
- Added: gate exits 1, 3 and 4 pass through unchanged. No flaky status, no retry.
- Added: `pr` refuses a dirty tree (exit 3, `needs-input`). A ready PR for the stored branch goes back to draft with `gh pr ready --undo` and gets a comment. Build writes no label. Factory clears labels at `implement --rebuild`.
- Added: gate pass-through sets `failure_kind` (`code` for gate exit 1, `environment` for gate exit 4).
- Added: `pr-lint` checks that out-of-repo changes in the decision log appear in the body (old `pr-auditor` check 4). Build never forces a push.
- Changed: the CI phrase rule is a fixed list. Looser claims go to an AI checklist. The summary rule is an AI checklist plus lint limits.
- Changed: CI-fix tasks follow red and green. They are not exempt for being CI fixes.
- Changed: `questions.md` is gone. A failed CI ends with the failure in the `questions` array of `run-result.json`.

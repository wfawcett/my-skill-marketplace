# Feature: factory:refine (L1 command 2)

`factory:refine <key|n>` turns the spec on a Backlog card into a technical spec. A script prepares a fresh worktree and starts engineering design headless. When the run ends, the script reads `run-result.json`. A `done` result with no questions gives `needs-approval`. A `needs-input` result gives `needs-input` and one comment that lists the questions. The AI part is only the design run.

Refine keeps no branch and commits nothing. It posts `engineering-design.md` and the decision log to the issue as marker comments. It also creates the branch name once and stores it on the issue.

**Target:** behavior/TARGET.md command 2 and "Engineering design", owner decisions 1, 2 and 4.
**Carried from:** feature_factory_worker_agent.md (no user present, defaults over questions), feature_invocation_wiring.md (Specify and Ready example commands, now merged into refine).

```gherkin
Feature: factory:refine

  Background:
    Given card 12 is on the board and its issue body first line is "Jira: AIP-68"
    And the issue title is "[AIP-68] Add export"

  Scenario Outline: Preconditions
    # Target: new
    # Runs: script
    Given card 12 is in <stage> with labels <labels>
    When "factory.mjs refine 12" runs
    Then the result is <result>

    Examples:
      | stage    | labels                      | result                                                              |
      | Backlog  | none                        | the run starts                                                      |
      | Backlog  | needs-input                 | the run starts and clears needs-input first (re-run after answers)  |
      | Backlog  | needs-approval              | the run starts and clears needs-approval first (spec is re-refined) |
      | Backlog  | needs-peer-review           | exit 3, "#12 has needs-peer-review"                                 |
      | Ready    | none                        | exit 3, "#12 is in Ready, not Backlog"                              |
      | Backlog  | needs-input, needs-approval | exit 3, "more than one needs-* label"                               |

  Scenario Outline: The branch name is made once and stored on the issue
    # Target: new (owner decision 1)
    # Runs: script
    Given issue <issue> has <identity>
    When the first refine of the card starts
    Then the script computes the branch "<branch>"
    And it posts a comment whose first line is "factory: branch" with the line "branch: <branch>"
    And a later refine or implement reads the branch from that comment and never computes it again

    Examples:
      | issue                                         | identity                          | branch                       |
      | 12, title "[AIP-68] Add export"               | first line "Jira: AIP-68"         | feature/AIP-68-add-export    |
      | 41, title "bug: export button does nothing"   | the label "bug", no Jira line     | bugfix/41-export-button-does-nothing |

  Scenario: The slug rule
    # Target: new
    # Runs: script
    Then the slug is the title without a leading "[KEY]" or "bug:", lower case, every run of non-alphanumeric characters replaced by one "-", with no leading or trailing "-", cut at 40 characters
    And a title that leaves an empty slug gives exit 2 "issue title has no usable slug"

  Scenario: No Jira key and no bug label
    # Target: new
    # Runs: script
    Given the issue has no "Jira:" first line and no "bug" label
    Then refine exits 3 with "#12 has no Jira key and is not a bug. Cannot name the branch." and nothing changes

  Scenario: The old factory/<n> name is never used
    # Target: new (owner decision 1 removes factory/<n>)
    # Runs: script
    Then no branch, worktree path or comment written by factory contains "factory/<n>"
    And a branch that does not match "feature/<KEY>-<slug>" or "bugfix/<n>-<slug>" is refused by the library with exit 2

  Scenario: Fresh worktree
    # Carried from: feature_watcher_loop.md "The worktree is made once per card" (changed to always fresh, and detached)
    # Runs: script
    When the run starts
    Then it runs "git fetch origin"
    And it creates the worktree "<repo>/.tmp/factory-worktrees/12-refine" detached at the default branch head
    And a worktree folder that already exists is removed first with "git worktree remove --force" and made again
    And the issue body is written to "<run folder>/spec.md"
    And the comments after the latest "factory: needs-input" comment are written to "<run folder>/answers.md"

  Scenario: Engineering design runs headless
    # Target: TARGET.md "Run engineering design headless"
    # Runs: AI (not testable by script) (headless, see feature_headless_run.md)
    # Review checklist: prompts/refine.md names the three engineering-design skills, tells the AI to write the files into the run folder, and to write run-result.json last
    When the script starts the headless run with prompts/refine.md
    Then the AI runs retrofit-spec, draft-clarification-questions and verify-spec-against-code from engineering-design
    And it reads spec.md and answers.md
    And it writes engineering-design.md and the decision log into the run folder, not into the repo tree
    And it writes run-result.json with schema "run-result/1" and every question the spec and the code could not answer in "questions"

  Scenario: Clean run posts the design files on the issue
    # Target: new (owner decision 4)
    # Runs: script
    Given run-result.json has status "done" and questions []
    Then the script posts "engineering-design.md" as a comment whose first line is "factory: engineering-design"
    And it posts the decision log as a comment whose first line is "factory: decision-log"
    And each comment holds the whole file text after a blank line
    And it adds the label "needs-approval"
    And it posts a comment "factory: needs-approval" with the summary
    And the card stays in Backlog
    And stdout is "#12: refined, needs-approval" and the exit code is 0

  Scenario Outline: A long file is split
    # Target: new (owner decision 4)
    # Runs: script
    Given the file text is <size> characters
    Then the script posts <comments>
    And every comment is at most 60,000 characters including its first two lines
    And a reader joins the parts by "part: <i>/<n>" and gets the original text byte for byte

    Examples:
      | size    | comments                                                                    |
      | 59,000  | one comment, with "part: 1/1"                                               |
      | 61,000  | two comments, "part: 1/2" and "part: 2/2"                                   |
      | 130,000 | three comments                                                              |

  Scenario: Nothing is committed or pushed
    # Target: new (owner decision 4: refine no longer commits, pushes or keeps a branch)
    # Runs: script
    Then refine runs no "git commit", no "git push" and no "git branch"
    And "git status" in the worktree after the run shows no tracked change
    And a local .git/info/exclude that hides spec.md or decision-log.md has no effect on refine

  Scenario: Open questions
    # Target: TARGET.md command 2
    # Runs: script
    Given run-result.json has status "needs-input" and questions ["Which auth provider?", "Keep v1 route?"]
    Then the script adds the label "needs-input"
    And it posts one comment whose first line is "factory: needs-input" followed by the numbered questions
    And it posts no design file comment
    And the card stays in Backlog
    And stdout is "#12: 2 open questions, needs-input" and the exit code is 3

  Scenario: Answers come back as comments
    # Target: new (TARGET.md does not say how answers return)
    # Runs: script
    Given a person replied to the question comment
    When refine runs again
    Then the replies are passed to the AI as answers.md
    And the decision log records each answer with source "engineer"

  Scenario: The headless run fails
    # Target: TARGET.md command 4 (same rule applied to refine)
    # Runs: script
    Given the verdict is failed with reason "timed out after 60 minutes" (headless.refine_timeout_minutes)
    Then the script adds "needs-input" with a comment "factory: needs-input" and the reason and the log path
    And the exit code is 4 (the label rule is in feature_script_cli_conventions.md)

  Scenario: The worktree is removed after the run
    # Target: new
    # Runs: script
    When the run ends with any verdict
    Then the run folder with the logs already lives at "<repo>/.tmp/factory/12/refine/", outside the worktree, and it stays there
    And the script runs "git worktree remove --force" on the refine worktree
    And no branch is left behind

  Scenario: Refine never changes stage
    # Target: TARGET.md board model
    # Runs: script
    Then the card is in Backlog before and after every refine outcome
    And refine never writes "needs-approval" together with open questions

  Scenario: The decision log source tags follow the build mapping table
    # Target: TARGET.md bulk fixes "Decision-log source tags"
    # Runs: script
    When the script reads the decision log after a run
    Then each entry source is mapped by the table in the build decision log spec (behavior/build/feature_decision_log.md), which is written once and not copied here
    And an entry with source "unknown" ends the run needs-input, with a question for that entry
    And an entry with no source makes the verdict failed with reason "decision log entry without source"
```

## Changes from current

- The old `Specify` stage (retrofit-spec plus a `simple_spec` rule check) and the old `Ready` stage (draft questions, verify against code) are merged into this one command. Reason: TARGET.md "Those move into refine".
- The headless problem the old worker had (design skills asking a user who is not there) is solved in the prompt and in the result file. Open questions are results, not asks.
- Owner decision 4: `engineering-design.md` and the decision log live on the issue as marker comments. Refine no longer commits, pushes or keeps a branch. Before, they were committed to `factory/<n>` and pushed. This removes the clash with build's rule that these files are not committed, and with a local exclude that hides `spec.md`.
- Owner decision 1: refine creates the branch name once and stores it in a `factory: branch` comment. The name is `feature/<KEY>-<slug>`, or `bugfix/<n>-<slug>` for a bug. `factory/<n>` is gone.
- Owner decision 2: the result file is `run-result.json`. `needs-input` with questions replaces `open_questions`.
- Exit codes follow the one table: open questions exit 3, a timeout exits 4.
- Re-running refine on a card with `needs-approval` is allowed. The spec may have changed after a driver "changes" review. A card sent back to Backlog has no label and no marker. Audit finds it by the stuck rule for a Backlog card with no label older than 7 days.
- The "simple spec skips human review" idea is dropped from L1. It is a candidate for L2+.

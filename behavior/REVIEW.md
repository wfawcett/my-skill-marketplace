# Review of the rewritten specs

An independent reviewer checked the three rewritten folders against `TARGET.md`, the old specs (commit `ae068eb`) and plugin source. Nothing below has been fixed yet. The three rewrite agents worked from the old specs only and did not read plugin source, so the "Carried from" labels in section 3 need a correction pass.

## 1. Cross-plugin contradictions (the specs do not fit together yet)

Severity S1 means the pipeline cannot run end to end as specified.

| Sev | Problem | Where |
|---|---|---|
| S1 | **Branch name.** Factory builds on `factory/<n>`. Build `init` and `pr` refuse anything but `<type>/<KEY>-<slug>`. CLAUDE.md wants `feature/AIP-68-<slug>`. Bug cards from `validate` have no Jira key, so they cannot make a valid branch. | factory `feature_cmd_implement.md:34`, build `feature_build_driver.md:77`, `feature_draft_pr.md:135` |
| S1 | **Two result contracts.** Factory reads `result.json` (`open_questions`, `reason`). Build writes `build-result.json` (`questions`, `evidence`, `pr`). Nothing maps one to the other. `needs-input` with empty `open_questions` becomes `failed`. Factory also re-runs tests, re-finds the PR and re-waits CI that build already did. | factory `feature_headless_run.md:8-16,87`, build `feature_headless_contract.md:58,63` |
| S1 | **Run folder and decision log live in two places.** Refine commits `engineering-design.md` and the log to `factory/<n>`. Build keeps them outside the tree and says artifacts are not committed. A committed log looks like scope drift to build's scope check. A local `.git/info/exclude` can hide the files from refine's commit. | factory `feature_cmd_refine.md:53`, build `feature_build_driver.md:43,49` |
| S2 | **Nobody owns `gate full` before the draft PR.** Guardrails says factory calls it. Factory runs "the repo test command" (no such guardrails key). Build runs a guardrails tier command from `guardrails.json`. Guardrails also says build calls `gate medium` per task, while build says medium runs only in the husky hook. | guardrails `feature_green_gate_contract.md:26`, factory `feature_cmd_implement.md:50`, build `feature_validate_and_review_build.md:26` |
| S2 | `humanAttention` never reaches factory review. Implement never writes the result file and `review --prepare` has no such field. | guardrails `feature_green_gate_contract.md:118`, factory `feature_cmd_review_driver.md:49` |
| S2 | Audit evidence: build puts it in the PR body. Factory passes an "audit evidence path". Factory should read the PR body block. | build `feature_draft_pr.md:51,75`, factory `feature_cmd_review_driver.md:10` |
| S2 | **Exit codes collide.** 3 is "refused" in factory, "needs-input" in build, "tool missing" in guardrails. 4 is "needs a person" in factory and "environment broken" in build. Build's entry point has 3 codes, its driver 5. | all three folders |
| S2 | **Dependencies disagree.** Guardrails says build and factory depend on it. Build says it is not a hard dependency. No one says which plugin holds `decision-log.mjs`. | guardrails `feature_invocation_wiring.md:130`, build `feature_invocation_wiring.md:96` |
| S2 | **Decision-log source tags.** The shared log has three values. The design contract still emits five (`unknown`, `AI-inferred`). Refine fails a run on an invalid tag. Build's `retest` logs `inferred-from-code`, but build also says process choices are not logged. | build `feature_decision_log.md:20,88`, `feature_rgr_gate.md:94` |
| S2 | **TDD exemptions.** `TARGET.md` says red/green. Build allows `exempt` tasks, and a CI-fix exemption is outside its three allowed reasons. | build `feature_rgr_gate.md:106-125`, `feature_draft_pr.md:170` |
| S3 | `baseline-approved` label is used by guardrails only. `TARGET.md` and `factory:install` do not know it. | guardrails `feature_green_gate_contract.md:128` |
| S3 | Ledger status `replaced` is used but not defined. | build `feature_validate_and_review_build.md:13` |
| S3 | Factory's headless tool fence allows only `gh pr create` and `gh pr view`. Build needs `gh pr checks`, `git push` and `node build.mjs`. | factory `feature_headless_run.md:63` |
| S3 | `CLAUDE.md` still names `pr-auditor`, `ticket-update.md` and `## Auditor warnings`. Build deletes them. | `CLAUDE.md` |
| S3 | Audit rule `stuck` flags normal waits (new Backlog card, Ready card, Review card after peer approval, every bug card). It becomes noise. | factory `feature_audit.md:15` |
| S3 | Build never sees the original ticket text. `TARGET.md` says build challenges adherence to the original spec. A design-time misreading passes every check. | build `feature_headless_contract.md:127` |

## 2. Gaps and inventions against `TARGET.md`

Every L1 command and audit has a feature file. These additions are not in the brief:

- `import` assigns the issue to the importer; a ticket with no description exits 2.
- `refine` sets `needs-input` on a failed run (brief says that only for `implement`) and allows re-refine from `needs-approval`.
- `approve` also refuses a card without `needs-approval` (brief refuses only on `needs-input`).
- `implement` re-runs tests and checks the PR is a draft.
- `review` picks driver or peer from the issue assignee and has an `--as-driver` override.
- `validate` closes the issue on pass.
- Audit thresholds and rank order are invented (marked DECIDED).

Factory's claim that `TARGET.md` contradicts itself on `needs-input` was a misreading. The table said `approve` clears it while `approve` refuses it. That was a real wording bug in `TARGET.md`, now fixed: the re-running command clears it.

## 3. Wrong "Carried from" labels (new behavior labelled as old)

- guardrails `feature_no_suppressions_check.md:30-36`: oxlint, upper-case and `v8 ignore` markers were not caught before.
- Same file `:48-52`: `.TS` and `.vue` files were not scanned. The same table says the vendored-path skip is removed, then lists it as skipped.
- Same file `:38`: "non-comment text passes" was a documented bug before, not carried behavior.
- Same file `:44-47`: counting was once per line, not once per comment.
- factory `feature_setup_install.md:74-76`: CRLF `.tmp/*` and `.tmp/` handling is a fix, not carried code.
- factory `feature_headless_run.md:46`: the old log was one `claude.log`, overwritten each attempt.
- build `feature_headless_contract.md:125`: the old worker also had a `failed` status.

## 4. Deletions that may be wrong

- **Guardrails structure check: not justified as a silent deletion.** The check itself enforces a team-written allowlist of top-level folders and file placement. Only the inferred default encodes today's tree. Make this an owner decision.
- `minimal-reviewer` skeptic rules ("judge the diff before reading the author's claim") are team-specific and now appear nowhere in factory `review`.
- Old `pr-auditor` check 4 (out-of-repo changes in the decision log must appear in the PR body) is not in `pr-lint`.
- The old "never use `--force`" rule is not restated for the build driver.
- Nothing in L1 notices a PR merged by hand, so the card stays in Review.
- Verified fine: the watcher had no rate-limit code, so the new audit rule is new design. Finisher staleness checks, auditor reproduction and ci-gate restart are reasonably replaced or listed as L2 candidates.

## 5. Scenarios that are vague or cannot be tested

- Review walkthrough scenarios (driver and peer) have no assertable outcome beyond "the AI ran".
- Validate: "non-destructive actions only" is undefined.
- Build PR lint: "rejects any sentence that says CI covers an AC" and "states what changed for a user and why" need a fixed phrase list or must be marked AI judgment. Only the 3-sentence and 400-character limits are lintable.
- Build: "code contradicts the spec" has no script test.
- Guardrails gate "is repeatable" ignores flaky tools.
- Factory: two scenarios have `OPEN` as their result (stronger fence, peer sends back `needs-input`). They are notes, not tests.
- `prompts/refine.md` and `prompts/implement.md` have no specified content.

## 6. Owner decisions, ranked

1. Branch name for factory cards, and for bug cards with no Jira key.
2. One result contract for implement. Who owns the CI wait. Does factory re-verify.
3. Who runs `gate full` before the draft PR. Where the test command lives.
4. Where `engineering-design.md` and the decision log live between refine and implement.
5. Guardrails missing in a repo: `needs-input` or warn and continue. Is guardrails a declared dependency of build.
6. `factory.json` or YAML. One install entry point for factory and guardrails. Bundled runner or npm package.
7. TDD exemptions: never, or allowed with a PR-visible reason.
8. After a peer asks for changes: who clears `needs-input` in Review, how the change reaches refine, and whether audit gets a `needs-refine` marker.
9. Structure check: restore or delete. `baseline-approved` label: allow or not.
10. How `import` reads Jira (REST token, `acli` or MCP). This decides whether `atlassian-worker` stays.

Then: where the shared decision-log script lives, whether Haiku returns for cheap tasks, whether `merge` updates a behind branch itself, a single exit-code table across plugins.

Per-folder detail is in `factory/CHANGES.md`, `build/CHANGES.md` and `guardrails/CHANGES.md`.

---

# Review 2: after the ten owner decisions were applied

A second independent reviewer checked all three folders against `TARGET.md` and against each other. Result: all ten decisions and the bulk fixes are applied wherever they apply. No finding stops the pipeline outright. Scenario counts match the README tables (factory 177, build 183, guardrails 179). Branch name, `run-result.json`, the exit-code table, labels, the `gate` key, `head_sha` and dependencies agree across the three folders. Paths are relative to `behavior/`.

## S2: contradictions to fix

1. **Headless timeout is shorter than build's CI waits.** `factory/feature_headless_run.md:31` and `feature_config_loading.md:85` set 60 minutes. Build allows a 30 minute CI wait and 2 fix rounds on top of the red/green work (`build/feature_draft_pr.md:211,220`). Fix: a separate `headless.implement_timeout_minutes` (about 150) tied to the CI wait.
2. **The implement allow-list blocks a script the skills call.** It permits `Bash(git *)` and `Bash(node *build.mjs*)` only. Skills run `decision-log.mjs` (`build/feature_invocation_wiring.md:75`, `feature_decision_log.md:51,89`). `gh pr edit` and `gh run view` are also missing. Fix: add `Bash(node *decision-log.mjs*)`, and either add the `gh` calls or state that only `build.mjs` runs them.
3. **The "no force push" fence does not work.** `Bash(git *)` and `Bash(git push *)` both match `git push --force`. Build also grants `Bash(gh *)`, which covers `gh pr merge`. Fix: the AI gets no `git push`; `build.mjs` pushes. Add deny patterns for `--force`, `-f` and `gh pr merge`. Rewrite the scenario to test the pattern.
4. **The run folder is inside and outside the worktree.** `factory/feature_headless_run.md:30` puts it in the worktree. Build requires it outside (`build/feature_build_driver.md:44-49`). Implement uses `<repo>/.tmp/factory/12/implement/`. An untracked run folder in the worktree makes `head_sha` "dirty" and implement then fails. Fix: use `<repo>/.tmp/factory/<n>/<command>/` everywhere.
5. **A message tells you to run a command that refuses.** `factory/feature_cmd_review_driver.md:86` says "Run factory:implement again". `feature_cmd_implement.md:26` refuses a Review card. Fix: allow implement from Review with a re-implement rule, or send the card back.
6. **Re-implement on a PR that is already ready is undefined** (`factory/feature_cmd_implement.md:159`). Reachable through driver "changes". Safest fix: `build.mjs pr` runs `gh pr ready --undo` when the PR is ready and the branch matches the stored one.
7. **`humanAttention` is always empty, and read from another machine.** It is filled only when the gate runs with `--base` (`guardrails/feature_green_gate_contract.md:153-173`). Build's call has no `--base`. Review reads the file from the run folder of another machine. Fix: build runs `gate full --json --out ... --base origin/<base>` and copies `humanAttention` into the PR evidence block. Review reads the block. The file becomes optional.
8. **A failed run sets `needs-input` but exits 1 or 4.** The table says `needs-input` is exit 3 (`factory/feature_cmd_implement.md:122-125`, `feature_cmd_refine.md:139-140`, `feature_script_cli_conventions.md:15`). Build's own exit 4 has no row in the implement table. Fix: state once in the CLI conventions file that 1 and 4 may also set the label when a person must re-run.
9. **The flaky rule conflicts with the exit table.** Flaky exits 4, which means "environment or external failure" (`guardrails/feature_green_gate_contract.md:84,194-213`). Build maps "gate full failed" to exit 1 and says nothing about gate exits 3 and 4 (`build/feature_draft_pr.md:182`). Fix: build passes gate codes 1, 3 and 4 through. Add a table entry saying flaky belongs to 4.
10. **Stale header.** `build/feature_validate_and_review_build.md:5` says `verify` runs the guardrails full tier. Its scenarios say it does not. Delete the phrase.
11. **`pr` does not require a clean tree.** Only `verify` checks it. A stray file makes `head_sha` "dirty" and factory then fails with "stale". Fix: add "pr refuses a dirty tree, exit 2" (`build/feature_draft_pr.md:179`).
12. **CLAUDE.md edits** (not made; the file is outside `behavior/`). See the list below.

## S3: cosmetic or stale

- `factory/feature_setup_install.md:140`: change "only the guardrails apply step may edit .claude/settings.json" to "no install step edits it". Guardrails writes no settings.
- `factory/feature_setup_install.md:58`: the apply call omits `--linter`, `--move`, `--accept`, `--ci` that guardrails says factory must pass.
- `baseline-approved` has two creators (`factory/feature_setup_install.md:86`, `guardrails/feature_install_script.md:148`). Say guardrails owns it and factory only checks.
- `guardrails/feature_definition_of_good.md:3` and `feature_invocation_wiring.md:186` still say the structure check is gone. It is now optional.
- `behavior/README.md` lines 3, 16, 18 and 20-25 still describe "today", "# Source:" lines, "Observed issues" and old cross-plugin links. Delete or archive them.
- The same evidence block has two names: "audit evidence block" and `factory:build-evidence`. Pick one.
- Refine writes marker `factory: run-failed`; implement writes `factory: needs-input`. Align.
- The source-tag mapping is written twice and refine's copy lacks the `user` and `code` rows. Refine should cite the build table.
- Build uses exit 2 for refused preconditions (main branch, dirty tree); the table says 3. Pick 2 for bad input and 3 for a missing prerequisite.
- `gate.beforeDraftPr` is configurable but build hardcodes `gate full`.
- Factory headless config has no max-turns key for validate.
- `factory/README.md:34`: "Deleted: 10" and "Rewritten: 5" count `validate_card` twice.

## Edits `CLAUDE.md` needs (not made)

- Replace "`engineering-build:pr-auditor` needs `decision-log.md` and ... `ticket-update.md`". Build deletes the auditor and `ticket-update.md`.
- Replace the PR heading rule. The PR body now has `## Differences from ticket` and `## Warnings`, not `## Auditor warnings`.
- Branch rule: add `bugfix/<n>-<slug>` for bug cards from `validate`. `feature/AIP-68-<slug>` is the Jira form.
- Plugin facts: remove the finisher and auditor dispatch note. The finisher no longer exists.
- Add the label `baseline-approved` to any label list. Add `atlassian-worker` back as a factory dependency.

## Owner questions still open (deduplicated, ranked)

1. After a driver sends a card back, or a PR is already ready: reuse the PR and convert it back to draft, or open a new one?
2. How does review get the gate result when the reviewer is on another machine? Proposal: `humanAttention` in the PR evidence block.
3. Where do `decision-log.mjs` and the single design contract live, and who runs the source mapping?
4. How are the four plugins enabled in a worktree's `.claude/settings.json`, and how does factory find the guardrails runner before it is vendored?
5. Are the build defaults acceptable: 3 task attempts, 2 challenge rounds, 2 CI rounds, 30 minute CI wait, 60 minute headless timeout, 6000 character PR body limit?
6. What is the `## Validation` field name and shape? The specs assume `mode: agentic|manual`.
7. What are the `guardrails.json` keys for test-file and exempt-file globs?
8. When the challenger raises an "ask" finding: stay in `needs-input` or go back to refine?
9. Are generic skill directory names (`import`, `merge`, `review`) acceptable under the CI unique-name rule, or do they need a `factory-` prefix?
10. Multi-repo specs: one card per repo (current) or one build across repos?
11. Should `merge` update a behind branch itself? Is a guardrails hook a second fence on headless board writes? Is auto-merge ever in scope? Should `import` copy Jira attachments, comments and linked tickets?
12. Product choices: runner bundle or npm package, Ultracite, language server, `tsc` in the quick tier, Python and Java scope, hook migration window, Haiku for cheap tasks, `code-review` as a second opinion, and whether the old design source values `user` and `code` are real.

---

# Review 3: after round 2 fixes

Verdict: no S1. The pipeline can run as specified. Review 2 S2 items 1 to 11 are fixed in text. Scenario counts match: factory 180, build 196, guardrails 179, total 555. Six S2 contradictions remain.

## S2 (open)

1. **Dirty-tree exit code.** Build uses 2 (`build/feature_build_driver.md:7,120`, `feature_draft_pr.md:214,226,309`, `guardrails/feature_green_gate_contract.md:123,138`). A dirty tree is a state a person must fix, which the table maps to 3. Exit 2 also has no needs-input result, so factory sees "run-result.json missing" and fails with exit 1. Suggested rule: exit 2 only for bad arguments or an invalid file; dirty tree, wrong branch and missing prerequisite are exit 3. Amend `TARGET.md` line 135.
2. **Allow and deny lists differ.** Factory allows `Bash(git *)` and `Bash(gh pr create *)`; build allows neither. Deny strings differ between `factory/feature_headless_run.md:96` and `build/feature_invocation_wiring.md:48`. The patterns miss `git -C x push`, a bare `git push` and `git clean -fd`. Define one list in `build/feature_headless_contract.md`: read-only git plus `build.mjs` and `decision-log.mjs`. Add a case-table scenario to factory.
3. **Build removes `needs-peer-review`.** Labels live on the issue, and factory does every label write. Delete the label removal from build. Keep `gh pr ready --undo` and the comment. Reword `TARGET.md` decision 11.
4. **`baseline-approved` can be missing or checked too early.** Guardrails install skips it when no CI workflow and no baseline exist. Factory install checks it before guardrails apply runs. Fix: guardrails always creates it, or factory checks only after apply and only when CI was chosen.
5. **Build exit 4 versus factory exit 4.** `run-result/1` has no exit field. Factory cannot tell a build gate exit 4 from exit 1. Add `evidence.exit_code`, or say a build `failed` is always exit 1 to factory.
6. **`TARGET.md` decision 3 text is stale.** Line 98 says factory re-reads the file and checks `head_sha`. Decision 13 says the block. Point line 98 to decision 13.

## S3

- No timeout key for agentic validate. Add `headless.validate_timeout_minutes`.
- `build/feature_validate_and_review_build.md:69` says "three things only" and lists four.
- Several AI-judged build scenarios carry no `Runs: AI (not testable by script)` mark (`feature_validate_and_review_build.md:69,81,88`, `feature_run_build_tasks.md:44`, planner scenarios).
- `factory/feature_cmd_refine.md:146` says the run folder is copied; `feature_headless_run.md:165-170` says it already lives there.
- Message wording for `--rebuild` differs in two files.
- Factory compares `head_sha` from the block only; `build/feature_headless_contract.md:130` says run-result.
- Build `init` always requires the `gate` key; guardrails requires `gate.test` only when a tests check exists.
- "Six labels" reads confusingly: factory install creates five and checks one.

## Open owner questions (8)

1. Exit code for dirty tree and other person-fixable refusals: 2 or 3? Recommend 3.
2. Label removal on a ready PR: factory only? Recommend yes.
3. `run-result/1` exit-code field, or all build failures exit 1 to factory?
4. `baseline-approved`: always created, or only with CI?
5. One shared allow and deny list in build, enforced by factory?
6. How are the four plugins enabled in a worktree's `.claude/settings.json`, and how does factory find the guardrails runner before it is vendored?
7. `## Validation` field name and shape. Where do `decision-log.mjs` and the single design contract live?
8. Challenger "ask" finding: stay in `needs-input` or back to refine? Also open: build defaults (3 / 2 / 2 / 30 / 150 / 6000), generic skill directory names under the CI unique-name rule, multi-repo specs.

---

# Status after round 3 fixes

Reviews 1 to 3 above are history. After Review 3 the owner decided the six remaining contradictions, `TARGET.md` was rewritten as one current-state contract, and all three folders were updated. No fourth review has been run on these final edits. Scenario counts: factory 180, build 200, guardrails 189, total 569.

Resolved: dirty-tree exit code (exit 3), one headless allow and deny list (owned by guardrails), label removal (factory only), `baseline-approved` creation (guardrails always), `failure_kind` on failed results, `TARGET.md` rewrite.

Defaults an agent chose that the owner has not confirmed:
- Crash or timeout status `error` counts toward exit 4.
- Validate timeout and max turns of 60.
- Design source values `user` and `code` mapped to the three kit values, unverified.
- With a missing or invalid `headless` section, the guard denies every command in headless mode.
- A `failed` result with no `failure_kind` is exit 1 on the factory side and an invalid file (exit 2) on the build side.
- `implement --rebuild` on a card not in Review exits 2.
- A failed agentic validate step is `failure_kind` code, and a validate timeout or missing tool exits 3.
- Missing spec or product spec file is exit 2 in build.

Still open: how the four plugins are enabled in a worktree's `.claude/settings.json`; how factory finds the guardrails runner before it is vendored; the `## Validation` field name; where `decision-log.mjs` and the design contract live; generic skill directory names under the CI unique-name rule; multi-repo specs; the challenger "ask" finding.

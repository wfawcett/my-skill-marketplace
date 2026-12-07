# guardrails: changes from the old specs

This file records what happened to every old feature file, what was decided without the owner, and what is still open. The old specs described plugin 0.1.0. The new ones describe the target in [../TARGET.md](../TARGET.md).

## Disposition of every old file

| Old file | Disposition | Where it went | Reason |
|---|---|---|---|
| feature_install_command.md | REWRITE | feature_install_command.md | Most of the 36 scenarios were prose steps. The script enforces them now. The rest is advice the AI already knows (sentence style, one command per call, linter packages). The command keeps only explain, ask, relay. |
| feature_invocation_wiring.md | REWRITE | feature_invocation_wiring.md | The old graph had 13 script nodes and settings written into the repo. The target has one runner, a plugin `hooks.json` and cross-plugin edges. |
| feature_project_detection.md | DELETE (MERGE into feature_install_script.md) | install script, "Plan: read-only detection" | `detect.mjs` becomes the plan step of the install script. A library detects the package manager. Git lists files. Most of its 20 scenarios tested hand-written scans (lock files, config glob lists, text output). |
| feature_profile_js.md | DELETE (MERGE into feature_install_script.md and feature_definition_of_good.md) | catalog section; protected paths | No code read the profile. It now is a schema-checked data file read by the script. Version pins and config file mappings are removed. The protected list moves into the definition of good. |
| feature_run_checks.md | REWRITE | feature_run_checks.md (engine) and feature_green_gate_contract.md (output, exit codes) | Argument parsing, quoting and `npx` guessing quirks go away with the code. Exit codes and JSON became a contract for other plugins. |
| feature_config_loading.md | DELETE (MERGE into feature_definition_of_good.md) | definition of good | One JSON Schema replaces the hand-written validation. The baseline is read strictly. |
| feature_guard.md | REWRITE | feature_guard.md | Regexes replaced by a shell parser. Fails closed. Covers the bypasses the old version missed. |
| feature_post_edit_hook.md | REWRITE | feature_post_edit_hook.md | Loud on exit 2 and 3, on timeout and on crash. Reads every path of MultiEdit. |
| feature_husky_install.md | DELETE (MERGE into feature_hooks_ownership.md) | git hooks scenarios | Husky basics are known to the AI and to husky. A script writes marker blocks and merges `prepare`. |
| feature_claude_settings.md | DELETE | feature_hooks_ownership.md | The plugin ships `hooks.json`. No script writes hook entries into `.claude/settings.json`. This removes `isOurs`, mixed-entry loss, duplicates and the dead `remove` action. |
| feature_vendor_scripts.md | DELETE (MERGE into feature_install_script.md) | "Vendoring is one file" | One bundled file replaces a file list. `--to` is removed. |
| feature_structure_check.md | REWRITE (restored by owner decision) | feature_structure_check.md | Inference stays deleted: it encoded today's file tree as the rule. The check returns as an optional builtin, off by default, with rules the team writes in `guardrails.json` (allowed top-level folders, placement by file kind). Matchers are rebuilt on picomatch and git's file list. |
| feature_no_suppressions_check.md | REWRITE (KEEP the check) | feature_no_suppressions_check.md | Team policy that no standard tool covers. A tokenizer replaces the regex. |
| feature_ladder.md | DELETE (MERGE into feature_definition_of_good.md) | ladder as data plus SessionStart context | The marker block in CLAUDE.md duplicated build's constitution and could drift. The ladder is now data in `guardrails.json` that hooks and build read. |
| feature_file_selection_and_globs.md | DELETE | picomatch and `git ls-files` | A glob library and git replace `files.mjs` and `glob.mjs`. Their quirks (basename match, literal `?`) were bugs. |
| feature_tool_templates.md | DELETE | the tools' own `init` commands | Biome, ESLint, Prettier, knip and secretlint configs are general knowledge. Templates drifted from pinned versions and had unverified settings. |
| feature_language_server.md | DELETE | none | It is not enforcement. It was declared in every repo where the plugin is enabled and fails where the binary is missing. See open question 5. |
| (none) | NEW feature_definition_of_good.md | | The single source of truth that build and factory read. |
| (none) | NEW feature_green_gate_contract.md | | Tier points, exit codes, JSON result, humanAttention. |
| (none) | NEW feature_hooks_ownership.md | | The only-hooks rule, migration, doctor, uninstall. |
| (none) | NEW feature_install_script.md | | The install plan and apply as one tested script. |

Counts: 17 old files. 7 rewritten (the structure feature is restored), 10 deleted, 4 new. 189 scenarios in 11 files (old: 250 in 17).

## Applied owner decisions

These come from the "Owner decisions from the walkthrough" section of [../TARGET.md](../TARGET.md).

| Decision | What changed | Files |
|---|---|---|
| 3. Gate owner | `guardrails.json` has a `gate` key (`test`, `testTier`, `beforeCommit`, `beforePush`, `beforeDraftPr`). `gate full --json --out` writes `guardrails-result.json` with `head_sha`. Build runs it once before the draft PR. Factory re-reads the file and compares `head_sha`. Build runs medium only through the commit hook. The sentence that build calls `gate medium` after each task is removed. | feature_green_gate_contract.md, feature_definition_of_good.md, feature_invocation_wiring.md, README.md |
| 5. No guardrails.json | `gate` and `show` exit 3 with "run /guardrails:install". Guardrails is a declared dependency of factory and build. The guard's built-in protected paths and bypass denies still apply with no config. The post-edit hook stays silent and does not call the gate. | feature_green_gate_contract.md, feature_definition_of_good.md, feature_invocation_wiring.md, feature_post_edit_hook.md |
| 6. Install shape | `factory:install` calls `install --plan` and `--apply` inside its one consent. The plan hash check still applies. `/guardrails:install` stays for repos without factory. | feature_install_script.md, feature_install_command.md, feature_invocation_wiring.md |
| 9. Structure check | Restored as an optional builtin, off by default, with team-written rules. Listed in the builtin catalog. | feature_structure_check.md (new content), feature_definition_of_good.md, feature_install_script.md, README.md |
| 9. `baseline-approved` | CI runs `baseline --check-ratchet origin/main` and fails a growing PR without the label, with an exact message. Install creates the label. | feature_green_gate_contract.md, feature_install_script.md |
| Exit codes (bulk) | All scenarios cite the TARGET.md table. Mapping from the old guardrails codes: 0 stays 0. 1 stays 1. Old 3 for usage or bad config is now 2. Old 3 for a tool not ready is now 3. Old 3 for a timeout is now 4. New: 4 for git or gh failure, a tool crash, or an unreadable `--base` ref. | feature_green_gate_contract.md, feature_run_checks.md, feature_post_edit_hook.md, feature_install_script.md, feature_install_command.md, feature_invocation_wiring.md |
| `humanAttention` | Kept. Factory review reads it from the PR block `factory:build-evidence` (round 2, decision 13). | feature_green_gate_contract.md |
| False "Carried from" labels (bulk) | oxlint, upper-case, `v8 ignore`, `.TS`, `.vue` are labelled new. "Non-comment text passes" and "counted once per comment" are labelled fixes of old bugs. The vendored-path skip contradiction is resolved: there is no path skip, only a `guardrails:generated` header. | feature_no_suppressions_check.md |
| Repeatable gate (bulk) | Determinism rule written: same inputs and tool versions give the same result, with no retry. Tool versions are recorded in the result as `toolVersions`. (The first draft had a retry-once rule and a `flaky` status. Round 2, decision 12, removed both.) | feature_green_gate_contract.md |
| OPEN scenarios (bulk) | Removed from the Gherkin and moved to "Open questions" at the end of the file. | feature_install_script.md, feature_run_checks.md, feature_green_gate_contract.md, feature_structure_check.md, feature_hooks_ownership.md |

## Contradictions and duplicates found

| # | Where | Finding | Resolution in the target |
|---|---|---|---|
| 1 | guardrails tiers vs build validate scripts | Guardrails has quick, medium and full. Build has `validate-quick.sh`, `validate-medium.sh` and `validate-full.sh` with three hooks. Two sets of tiers, two sets of hooks, no link. | Guardrails owns the tiers. Build calls `gate`. See feature_green_gate_contract.md. |
| 2 | both plugins write hooks | Both plugins run a quick check after an edit and a check on commit. In a repo with both, both run. | Guardrails is the only hook writer. Migration warning in doctor. See feature_hooks_ownership.md. |
| 3 | ladder vs constitution | Guardrails writes a ladder block into CLAUDE.md or constitution.md. Build's constitution protocol reads constitution.md and checks a byte-identical copy. The ladder block can sit inside the file that build compares. | One definition in `guardrails.json`. Build reads `guardrails show --json`. No block in any markdown file. |
| 4 | install command vs the README | The README example showed `"advisory": ["deadcode"]`. The command said advisory starts empty. The README said a second run changes nothing, but `vendor.mjs` rewrote every file. | `advisory` is a per-check boolean. Apply is idempotent and tested. |
| 5 | scope vs runner | The catalog set `scope`. The runner never read it. Docs said quick runs on the edited file only. | `scope` is validated and used. Quick cannot hold project checks. |
| 6 | the guard vs its own scripts | The guard did not ask for `run.mjs baseline`, `vendor.mjs` or `settings.mjs remove`, which all write protected files. The ladder text told agents not to edit those files. | `baseline`, `install --apply` and `uninstall --apply` ask. The gate reports protected-file changes. |
| 7 | detect vs infer-structure | Two different `topLevel` lists from two code paths. | Inference is deleted. The team writes the rules. |
| 8 | detect vs files lib | `claudeMd` root only, `constitutionMd` root and `docs/`. Git mode lists `node_modules`, walk mode skips it. | Detection reduced to the plan. Files come only from git. |
| 9 | factory and build vs guardrails | The brief says factory depends on guardrails. No edge existed. | Edges and declared dependencies added. See "Decided without the owner", item 9. |
| 10 | build `minimal-reviewer` vs guardrails ladder | Both hold minimalism rules. | The ladder lives in guardrails. Build review reads it. TARGET.md already makes factory review the human walkthrough. |

## Decided without the owner

These choices fill gaps in TARGET.md. The owner should confirm or reverse each.

1. **The runner is one bundled file** with subcommands (`install`, `uninstall`, `gate`, `baseline`, `show`, `doctor`, `hook`). TARGET.md did not say how scripts are packaged. I chose one bundle so the vendored copy, the plugin copy and CI cannot differ except by `VERSION`, and so libraries can be used without an install step.
2. **Claude Code hooks ship in the plugin's `hooks.json`** and no longer go into `.claude/settings.json`. This follows "guardrails is the only owner of hooks". The cost: the hooks run only where the plugin is enabled. Git hooks and CI cover everyone else.
3. **Git hooks and CI stay in the repo**, because git has no plugin mechanism. I added an optional CI workflow, because git hooks can be skipped and the old docs admitted "v1 has no CI check".
4. **Structure inference stays deleted.** The check itself is restored (see "Applied owner decisions"). Import direction rules are still a `run` check backed by an existing tool; no tool is chosen.
5. **New repos get Biome only.** The ESLint plus Prettier option for repos with no linter is removed. Repos that already have ESLint or Prettier keep them. Ultracite (the old recommended Biome preset) is not decided, see open question 2.
6. **The ladder reaches the agent through a SessionStart hook**, not a block in CLAUDE.md. I assumed SessionStart `additionalContext` is reliable enough. It has not been tested.
7. **`standards` and `gate` are new keys in `guardrails.json`.** TARGET.md only names the ladder and "what good looks like". `standards` (a written rule plus the check that enforces it, or "advice") is my interpretation of how build's reviewer should learn the team's rules.
8. **Exit codes follow the TARGET.md table** (decided by the owner, see "Applied owner decisions").
9. **Engineering build and factory declare a plugin dependency on guardrails.** Confirmed by the owner (decision 5).
10. **`humanAttention`** (protected file changed, baseline grew) is an output that factory review shows first. Kept by the owner. It travels in the PR block `factory:build-evidence`.
11. **The baseline can only shrink without a person.** A CI check fails a growing PR unless it has the `baseline-approved` label. Confirmed by the owner (decision 9). The label lives on PRs.
12. **Plan hash on apply.** Consent is checked by code through a hash, not by trust in the AI. This is my addition.
13. **Libraries named in the specs are examples**, not choices: package-manager-detector, picomatch, a shell parser, a comment tokenizer (oxc-parser or the TypeScript scanner), a JSON Schema validator, esbuild, a cross-platform spawn library. The rebuild may pick others.
14. **Only JavaScript and TypeScript.** Python and Java stay unsupported, as today. The catalog file name `profiles/js.json` leaves room for other languages.
15. **Tier names and the three points stay** (after edit, commit, push). "Before draft PR" and "CI" are callers of `full`. Build runs the full gate once before the draft PR (owner decision 3).
16. **Checks run one at a time.** Parallel run is a candidate, not a decision.
17. **Monorepo and sub-folder install are out of scope.** The script uses the git top level only.

## Interpretations of TARGET.md

- "Hooks belong to guardrails only": I applied it to Claude Code hooks, git hooks and CI. Build's `hook-quick.js`, `hook-medium.js` and `hook-full.js` and the `validate-*.sh` contract are the part that must go.
- "Guardrails owns what good looks like; build reads it": I read this as a CLI (`show --json`), not a shared file path, so build never parses `guardrails.json` itself.
- "Build's rule becomes: run the repo's guardrails": build runs `gate full` once before the draft PR and relies on the commit hook for medium (owner decision 3).
- "Factory and build rely on tiers being green before a draft PR": build runs the gate with the tier in `gate.beforeDraftPr` (default `full`). Factory compares the `head_sha` in the PR block with the PR head.

## Round 2 decisions

From "Owner decisions, round 2" and "Mechanical fixes (AUTO)" in [../TARGET.md](../TARGET.md).

| Decision or fix | What changed | Files |
|---|---|---|
| 12. No gate retry | `flaky` status, `attempts` field, the retry-once scenarios and the retry rules are removed. Every failing check is exit 1. A timeout or tool crash is exit 4 (status `timeout` or `error`). Exit priority stays 1, 3, 4. Determinism scenario: same inputs and tool versions, same result, no retry, `toolVersions` recorded. New scenario: a team that wants retries puts them in the check's own command. Open question 7 (network error retry) removed. | feature_green_gate_contract.md, feature_run_checks.md, feature_post_edit_hook.md, README.md, CHANGES.md |
| 13. `humanAttention` in the evidence block | Build always passes `--base origin/<base>`, then copies `humanAttention` and `head_sha` into the PR block `factory:build-evidence`. Review reads the block, not the file, and checks the block `head_sha`. The result file is optional. The `head_sha` "dirty" rule stays. | feature_green_gate_contract.md, feature_invocation_wiring.md, README.md |
| `gate.beforeDraftPr` | Stays configurable. Build reads it instead of hardcoding `gate full`. Gate exits 1, 3 and 4 pass through build. | feature_definition_of_good.md, feature_green_gate_contract.md, feature_invocation_wiring.md, README.md |
| `pr` refuses a dirty tree | Stated in the contract (build exit 2). | feature_green_gate_contract.md, README.md |
| Structure check optional everywhere | The text that said it is gone was fixed. | feature_definition_of_good.md (line 3), feature_invocation_wiring.md ("Changes from current") |
| `baseline-approved` owner | Only guardrails install creates it. `factory:install` checks it exists and passes `--linter`, `--move`, `--accept`, `--ci`. | feature_green_gate_contract.md, feature_install_script.md, feature_invocation_wiring.md, README.md |
| No build `gate medium` per task | Checked in every file. README flow step 7 now says build never calls it. | README.md, feature_invocation_wiring.md |
| No install step edits `.claude/settings.json` | Stated in the install script, wiring and README. | feature_install_script.md, feature_invocation_wiring.md, README.md |
| `behavior/README.md` | Paragraphs about "today", `# Source:`, `Observed issues` and old cross-plugin links removed. | ../README.md |

## Round 3 decisions

From `REVIEW.md` "Review 3" and [../TARGET.md](../TARGET.md).

| Change | What changed | Files |
|---|---|---|
| Headless profile (OWNER) | New `headless` section in `guardrails.json` with `allow`, `deny` and `cases`. Deny beats allow. The guard applies it only when `GUARDRAILS_PROFILE=headless`. An invalid section is exit 2 in `doctor`, and the guard fails closed in headless mode. `doctor` checks every `cases` row. Factory and build cite it and keep no list. | feature_definition_of_good.md, feature_guard.md, feature_hooks_ownership.md, feature_invocation_wiring.md, README.md |
| `baseline-approved` (OWNER) | Install creates the label on every apply, with or without CI or a baseline. The skip condition is gone. Factory install checks it only after the guardrails apply step. | feature_install_script.md, feature_invocation_wiring.md, README.md |
| Exit codes | A dirty tree is a refused precondition: exit 3 in build. Guardrails `gate` on a dirty tree writes `head_sha: "dirty"`. Build refuses to call it. A timeout or tool crash is exit 4 (status `error`). Priority 1, then 3, then 4. | feature_green_gate_contract.md, README.md |
| S3 items | `gate.test` stays required only when a `tests` check exists. The stray `hasTestScript` bullet is removed. AI-judged scenarios in the install command are marked `Runs: AI (not testable by script)`. | feature_definition_of_good.md, feature_install_script.md, feature_install_command.md |
| Counts | 179 to 189 scenarios (definition of good +5, guard +4, wiring +1). | README.md |

Open question from round 3: exit 4 for a timeout or tool crash is a DEFAULT in TARGET.md. The owner should confirm it.

## Structure check against the old code

The old code is `plugins/guardrails/scripts/checks/structure.mjs` with `lib/kind.mjs`, `lib/glob.mjs` and `lib/files.mjs`. The new spec matches the old code on what it claims is broken. Differences, all intended:

- Config keys: old `structure.topLevel` and `structure.kinds`. New `structure.allowedTopLevel` and `structure.placement` (a list of rules with `id`, `files`, `allowedIn`, `message`).
- Rule names: old `new-top-level` and `misplaced-kind`. New `top-level-folder` and `misplaced-file`.
- Messages changed. The old top-level message named `structure.topLevel`. The new one names `structure.allowedTopLevel`.
- Findings: old one per top-level folder (a map keyed by folder name). New one per file.
- Missing list: old code flagged every folder when `topLevel` was missing. New code does not check top-level folders.
- File kind: old `kindOf` guessed a suffix (`.controller.ts`; `.test.*` and `.spec.*` for any extension; only JS and TS suffixes otherwise). New: a team-written glob on the base name.
- Matching: old `glob.mjs` matched a pattern with no `/` against the last folder name at any depth, so `tests` allowed `src/deep/tests`. New: picomatch on the whole directory.
- Ignore list: old `IGNORED_DIRS` (hand-made). New: only git's file list.
- Baseline: old snapshot stored top-level folder names and misplaced file paths. New stores file paths, and allowances follow renames.
- Not changed: files at the repo root are not checked, and the baseline hides a finding by path.
- Not verified by code: the "files outside the repo" rule (`..`) and the Windows path rule describe fixes of old bugs that the old code does have (`..` becomes a top-level folder, a backslash path has no `/`).

## Questions for the owner

Answered questions were removed (structure check, baseline label, gate owner, no guardrails.json, flaky retry). Still open:

1. **One bundled runner, vendored into each repo, or an npm package?** TARGET.md item 6 says the runner is vendored. The bundle stays unless the owner wants a package.
2. **Ultracite: keep, drop, or let teams choose?** The new default is plain `biome init`.
3. **Language server:** drop it from guardrails, or keep a TypeScript LSP in some plugin? It is deleted because it is not enforcement, but agents may rely on it.
4. **Quick tier never holds project-wide checks.** This forces `tsc` into medium. Is that acceptable for slow feedback on types?
5. **Python and Java:** when are they in scope? The catalog design allows a second profile.
6. **Hook migration window:** how long may engineering-build hooks and guardrails hooks both be enabled? The spec only warns.

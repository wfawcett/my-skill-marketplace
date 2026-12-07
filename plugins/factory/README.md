# factory

Turns a Jira spec into a reviewed PR with little human attention. A GitHub Project board holds the state (six stages, five issue labels). Scripts do every board, label, PR and comment write. AI runs only for judgment: the Jira read in `import`, engineering design in `refine`, engineering build in `implement`, the walkthrough in `review`, agentic `validate`, and the walk through `audit`.

Specs: `behavior/TARGET.md` and `behavior/factory/`. Version 1.0.0 replaces the old 0.1.0 plugin (plan, design, build, test, deploy agents).

## Commands

| Skill | Script call | AI |
|---|---|---|
| `import <jira-key>` | `factory.mjs import KEY --check`, then `--ticket <file>` | `atlassian-worker:jira-reader` writes `ticket.json` |
| `refine <key\|n>` | `factory.mjs refine` | headless engineering design |
| `approve <key\|n>` | `factory.mjs approve` | none |
| `implement <key\|n> [--rebuild]` | `factory.mjs implement` | headless `engineering-build:build --headless` |
| `review <key\|n>` | `--prepare`, then `--approve` or `--changes <file>` | walkthrough between the two calls |
| `merge <key\|n>` | `factory.mjs merge` | none |
| `validate <key\|n>` | `factory.mjs validate [--pass \| --fail <file>]` | headless agent only when the section says `mode: agentic` |
| `audit` | `factory.mjs audit [--json]` | the walk through the list |
| `install [owner/repo]` | `install --plan`, `--apply`, `--selftest` | questions and one consent |

All commands are `node "${CLAUDE_PLUGIN_ROOT}/scripts/factory.mjs" <command> ...`. Exit codes follow the one table: 0 ok, 1 failed, 2 usage or config, 3 a person must act, 4 environment or external.

## Layout

- `scripts/factory.mjs` entry. `scripts/commands/*.mjs` one file per command. `scripts/lib/` args, config, gh/git wrappers (no shell), board model and legal-move table, label rules, comment markers and splitting, headless runner and `run-result/1` verdicts, audit rules, evidence block parser.
- `prompts/refine.md`, `implement.md`, `validate.md` the headless prompts, with full `plugin:skill` names.
- `skills/` nine thin wrappers. `tests/` node:test, `gh`, `git` and `claude` are faked.

Run the tests: `node --test plugins/factory/tests/*.test.mjs`

## Defaults chosen

Where a spec was ambiguous, the TARGET.md default or the smallest reading was used.

- Plugin dependencies are declared as an array of names in `plugin.json` (`engineering-design`, `engineering-build`, `guardrails`, `atlassian-worker`). The manifest has no version constraints.
- Skill directory names are the bare command names (`import`, `refine`, ..., `install`), no `factory-` prefix. TARGET.md marks the CI unique-name rule OPEN. Rename a directory if CI reports a clash.
- Guardrails runner: `install` looks for `scripts/guardrails/guardrails.mjs` in the repo (the vendored path in the guardrails spec) or takes `--guardrails-runner <path>`. Without either it exits 3. TARGET.md leaves the pre-vendoring lookup OPEN. Factory calls it only as `install --plan --json --cwd <repo>` and `install --apply --plan-hash <h> [--linter --move --accept --ci] --cwd <repo>` and expects the plan JSON to carry `plan_hash`.
- `install --apply` does not run the self-test. The skill runs `install --selftest` after a successful apply. A guardrails apply that exits 1 to 4 ends the command with that code.
- `## Validation` field: `mode: agentic|manual` on the section's first line, as the spec assumes. No line means manual, an empty or missing section means "no validation steps" and goes to Done.
- Import run folder is `.tmp/factory/<JIRA-KEY>/import/` (no issue number exists yet). `import --check` prints `ok <path to ticket.json>`.
- Stage moves that the spec words "clear the label, then move" are done as "move, then clear" when the legal-move table requires the label at move time: `approve` (needs `needs-approval`) and driver `review --changes` (needs `needs-driver-review`).
- `Review -> Implement` is added to the legal-move table for `implement --rebuild`, which the board-model table did not list.
- Dedupe of a repeated `needs-input` compares the block text of the newest `factory: needs-input` comment.
- Decision-log check in `refine`: entries are `## D-nnn` blocks with a `Source` bullet. Sources map as in the build spec (`user` to `engineer`; `inferred`, `AI-inferred`, `code` to `inferred-from-code`). `unknown` becomes a `needs-input` question, a missing source is a failed run, an unrecognised value is a failed run. The log is checked, not rewritten.
- Evidence block format is `<!-- factory:build-evidence {json} -->` as in the build draft-PR spec.
- `review --prepare` writes the issue body to `.tmp/factory/<n>/review/spec.md` and reports that path as `spec_path`. `ranked_files` uses `gh pr view --json files` and skips lock files and `linguist-generated` paths from `.gitattributes`.
- The `review` skill allows `Write` in addition to the spec's `Read`, so the AI can write `changes.md`.
- Agentic validate runs `claude` with cwd at the repo root (no worktree). The steps go to `<run folder>/steps.md`. A failed step's text is `reason`, with `evidence.md` as the evidence if the agent wrote one.
- A pass in `validate` closes the issue. A failed validation does not close it (the spec only says Done).
- Worktrees: refine uses `.tmp/factory-worktrees/<n>-refine` (detached, removed after every run). Implement uses `.tmp/factory-worktrees/<n>` on the stored branch.
- Headless runs also get `FACTORY_CONFIG=<absolute path>` in the environment.
- `audit` skips `Done` cards, applies `stalled-build` and `validate-idle` only to cards with no `needs-*` label, and prints age as `Nm`, `Nh` or `Nd`. Merged-by-hand has no suggested command for a card in Implement.

## Not implemented or unverified

- Nothing was run against real GitHub, Jira or `claude -p`. The GraphQL calls for the board read and the `updateProjectV2Field` option replacement in `install --apply` are written from the gh and GraphQL docs and untested.
- Whether `gh project item-add --format json` returns `{id}` on the installed gh version is unverified.
- The headless allow and deny lists are not here by design (guardrails owns the profile).
- Candidates for L2+ (watcher, retries, polling) are not built.

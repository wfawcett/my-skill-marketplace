---
name: setup
description: Set up validate scripts and git hooks in the current repo from fixed templates. Writes validate-quick, validate-medium and validate-full scripts, wires them to git hooks without disturbing an existing hook manager, and warns where the repo's existing standards are weak. Use when the user runs /guardrails:setup or asks to add guardrails to a repo.
---

# guardrails:setup

The plugin owns the files it writes: they must work on the first run and must never silently break or destroy anything. The team owns the repo's own state. Say plainly what the plugin cannot do. CI is out of scope.

Templates are in `../../templates/` relative to this skill's base directory. Measure the repo against `standards.md` in this directory.

## Output files

Node repo (a `package.json` exists):

- `scripts/validate-quick.cjs`, `scripts/validate-medium.cjs`, `scripts/validate-full.cjs` from `templates/node/`.
- package.json scripts `"validate-quick": "node scripts/validate-quick.cjs"`, and the same for medium and full.

Any other repo: say the language is not yet first-class, then use `templates/sh/` to write `scripts/validate-quick.sh`, `validate-medium.sh` and `validate-full.sh`.

## Hook wiring

Look for an existing hook manager: a `.husky` directory, a `husky` dependency or `prepare` script, `lefthook.yml`, or any existing `core.hooksPath` or `prepare`.

- Present: do NOT replace `prepare` or `core.hooksPath`, and do NOT write `.githooks`. Still write the three scripts and three package.json scripts. In the plan and the final summary print the exact lines for the team to add. Husky: `npm run validate-medium` in `.husky/pre-commit` and `npm run validate-full` in `.husky/pre-push`. Lefthook: the equivalent `pre-commit` and `pre-push` entries in `lefthook.yml`. Non-Node repos call the `.sh` scripts. List any existing hook commands the team should keep, for example a pre-commit step that regenerates a file and `git add`s it.
- Absent: write `.githooks/pre-commit` (runs `npm run validate-medium`) and `.githooks/pre-push` (runs `npm run validate-full`), each two lines (`#!/bin/sh`, then the command). Add the package.json script `"prepare": "git config core.hooksPath .githooks || true"` and run `git config core.hooksPath .githooks` once. Non-Node repos: hooks call the `.sh` scripts, and activation for other clones is a Makefile target `hooks` or a README line.

## Filling a template

Copy the template. Change only the values on lines marked `CONFIG` (`// CONFIG` or `# CONFIG`), using the repo's real commands. Do not change the body. Keep the header comment. Unused values stay at the template default, or null or empty to skip that check. A null or empty typecheck or test command is shown as SKIPPED when the script runs, never hidden.

- quick: the repo's format check and lint commands, each a plain command with `{files}`, for example `npx --no-install eslint --max-warnings 0 {files}`. Do NOT wrap lint in nx or turbo: nx forwards the file list to every project's lint target and breaks it. The template runs lint once per package. Pass files as separate arguments, never as one quoted string.
- medium: typecheck and unit test commands scoped to the changed files. Use `nx affected -t <target> --files={csv}` if nx is present, else the test runner's related-files mode (for example `vitest related --run {files}` or `jest --findRelatedTests {files}`), else the whole-suite command plus a `TEST_NOTE` saying so.
- full, COVERAGE, in this order: (1) a `test:coverage` or `coverage` script, so `npm run test:coverage`; else (2) if the test runner config enforces coverage (vitest `coverage.enabled: true` plus `thresholds`, jest `collectCoverage` plus `coverageThreshold`), use `npm test` and cite the config file and line in the plan; else (3) leave it empty and warn that no coverage gate was found. Never claim coverage is enforced without citing the config.
- full, DEFAULT_BASE: take it from `git symbolic-ref --short refs/remotes/origin/HEAD`. If that is unset, say "default branch unknown, DEFAULT_BASE left as <x>, check it". Never hard-code main. The audit stays warn-only.

## Flow

1. Detect. Language, greenfield or brownfield, monorepo (workspaces, `nx.json`, several manifests).
2. Read the repo's real standards: eslint, prettier or biome config, tsconfig strictness, test runner config, coverage thresholds, scripts. Ignore CI. Do not impose a new toolchain on a brownfield repo. A greenfield repo gets the strong defaults from `standards.md` after a brief interview.
3. Check Node. Take the pinned major from `.nvmrc` (resolve `lts/*` with `nvm ls-remote --lts`), `.node-version`, `volta` and `engines`. If an `.nvmrc` alias cannot be resolved (for example `lts/krypton@adobe`), print `Node pin unresolved: <value>`, compare against the `engines` lower bound major instead, say so, and warn that `engines` is a loose range. WARN whenever the running major from `node --version` differs from the pinned major, even if `engines` is satisfied. Never switch Node. Tell the team to run `nvm use` first.
4. Check `git status`: warn if the tree is dirty, because setup edits package.json. Check `git config core.hooksPath`: if set, even stale, show the old value and say it is shared by every worktree.
5. Run the chosen typecheck command once. If it fails, the plan must say, adapting the count: `Typecheck currently fails with N errors. With this setup, medium WILL FAIL on every commit that touches code until those errors are fixed. To defer typecheck, set TYPECHECK = null in scripts/validate-medium.cjs. With null, typecheck is NOT run at commit and NOT run at push. It shows as SKIPPED in the full summary. Nothing else changes. Set it back to the command to turn it on again.` Do not baseline, filter errors or edit the typecheck config. Do not set null yourself; the team decides.
6. Collect warnings, one line each, none blocking:
   - Weak spots against `standards.md`, citing file and setting, for example `tsconfig.json: "strict": false`.
   - The audit is warn-only by default, and the one line to flip.
   - No coverage gate found (set COVERAGE).
   - Unchecked languages: if `composer.json`, `pom.xml`, `build.gradle`, `go.mod`, `pyproject.toml`, `Gemfile` or a `*.csproj` exists, "these files are not checked; add commands to the CONFIG blocks".
   - Two package managers: `package-lock.json` alongside `pnpm-workspace.yaml` or `yarn.lock`.
   - "Get npm ci working first. Private registry auth is your team's job."
7. Show ONE plan: first line the shared git config change (`core.hooksPath`, old value, every-worktree note) or "hook manager found, git config untouched"; then every file to write or change, the value chosen for each CONFIG line, the hook lines for the team, and the warnings. Ask one consent question.
   - Never overwrite an existing validate script or package.json script without a diff and a yes. Merge new package.json keys into the existing ones.
   - If the invoking prompt says to auto-approve (a headless trial), treat consent as given, still print the plan, and leave existing files alone rather than overwriting them.
8. Write the files, `chmod +x` the `.sh` files and any hooks.
9. Run the repo's own formatter and linter with fix on the generated files only (`prettier --write`, `eslint --fix`, or biome). Report whether anything changed. If the repo's lint config cannot lint the generated `.cjs` files, warn and name the one-line config change.
10. Verify. Run each check as its own command and report that command's real exit status. No pipes; redirect output to a temp file and read it separately if needed. Choose files from `git ls-files`: real source files, two from different packages when the repo has several. Pass them as separate arguments.
    - (a) quick on package.json: `npm run validate-quick -- --touched package.json`.
    - (b) quick on the chosen source files.
    - (c) medium with nothing staged. Expect the "nothing staged" message.
    - (d) one line: full not run, it is expensive.
    If a check fails, say whether it looks environmental (missing node_modules, wrong Node, missing generated files) or a script problem, and give the exact fix command. With no `node_modules`, for example in a fresh worktree, say "run npm install here first". Do not commit anything.

## Final summary

Print this LAST, as a compact box, so it cannot scroll away:

- `guardrails <version>`, read from `${CLAUDE_PLUGIN_ROOT}/.claude-plugin/plugin.json`, or `../../.claude-plugin/plugin.json` from this skill's base directory.
- Files written.
- Files NOT touched, and why (for example existing hooks).
- Warnings, one line each.
- What the team must do next, including the hook lines to add. The team owns these files; edit them freely.

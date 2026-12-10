---
name: setup
description: Set up validate scripts and git hooks in the current repo from fixed templates. Writes validate-quick, validate-medium and validate-full scripts, .githooks/pre-commit and pre-push, and warns where the repo's existing standards are weak. Use when the user runs /guardrails:setup or asks to add guardrails to a repo.
---

# guardrails:setup

Leave the repo with three validate scripts, two git hooks and `core.hooksPath` set. The scripts come from fixed templates, so the same inputs give the same files. CI is out of scope.

Templates are in `../../templates/` relative to this skill's base directory. Measure the repo against `standards.md` in this directory.

## Output files

Node repo (a `package.json` exists):

- `scripts/validate-quick.mjs`, `scripts/validate-medium.mjs`, `scripts/validate-full.mjs` from `templates/node/`.
- package.json scripts `"validate-quick": "node scripts/validate-quick.mjs"`, and the same for medium and full.
- package.json script `"prepare": "git config core.hooksPath .githooks || true"`.
- `.githooks/pre-commit` runs `npm run validate-medium`. `.githooks/pre-push` runs `npm run validate-full`.

Any other repo: say the language is not yet first-class, then use `templates/sh/` to write `scripts/validate-quick.sh`, `validate-medium.sh` and `validate-full.sh`. The hooks call those scripts directly. Activation for other clones is a Makefile target `hooks` or a README line running `git config core.hooksPath .githooks`.

Both: hooks are two lines (`#!/bin/sh`, then the command). Run `git config core.hooksPath .githooks` once.

## Filling a template

Copy the template. Change only the values on lines marked `CONFIG` (`// CONFIG` or `# CONFIG`), using the repo's real commands. Do not change anything else in the body. Keep the header comment. Leave every unused value at its template default, or null or empty to skip that check.

- quick: the repo's format check and lint commands, each a plain command with `{files}`, for example `npx --no-install eslint --max-warnings 0 {files}`. Do NOT wrap lint in nx or turbo: nx forwards the file list to every project's lint target, which turned into `eslint . <files>` and failed. The template runs lint once per package, from the nearest package.json directory. Format stays repo-wide on the touched files.
- medium: typecheck and unit test commands scoped to staged files. Use `nx affected -t <target> --files={csv}` if nx is present, else the test runner's related-files mode (for example `vitest related --run {files}` or `jest --findRelatedTests {files}`), else the whole-suite command plus a `TEST_NOTE` saying so.
- full, COVERAGE, chosen in this order: (1) a `test:coverage` or `coverage` script in package.json, so `npm run test:coverage`; else (2) if the test runner config enforces coverage (vitest `coverage.enabled: true` plus `thresholds`, jest `collectCoverage` plus `coverageThreshold`), use `npm test` and cite the config file and line in the plan; else (3) leave it empty and WARN that full will SKIP coverage. Never claim coverage is enforced without citing the config.
- full, the rest: leave the audit warn-only and set `DEFAULT_BASE` from the repo's default branch.

## Flow

1. Detect. Language as above. Greenfield (no lint, test or coverage config) or brownfield. Monorepo if there are workspaces, `nx.json` or several manifests.
2. Read the repo's real standards: eslint, prettier or biome config, tsconfig strictness, test runner config, coverage thresholds, existing scripts. Ignore CI. Do not impose a new toolchain on a brownfield repo. A greenfield repo gets the strong defaults from `standards.md` after a brief interview (test runner, monorepo or not).
3. Check Node. Take the pinned major from `.nvmrc` (resolve `lts/*` with `nvm ls-remote --lts`), `.node-version`, `volta` and `engines`. If an `.nvmrc` alias cannot be resolved (for example `lts/krypton@adobe`), print one line `Node pin unresolved: <value>`, compare against the major of the `engines` lower bound instead and say so, and still warn that `engines` is a loose range. WARN in the plan whenever the running major from `node --version` differs from the pinned major, even if `engines` is satisfied. Example: `engines >=24` passed on Node 25.6.0, then `npm install` failed with EBADENGINE. Never switch Node for the team. Tell them to run `nvm use` (or their equivalent) first.
4. Check `git status`. If the working tree is dirty, WARN in the plan, because setup edits package.json. Check `git config core.hooksPath`. If it is already set, even stale (for example `.husky/_` pointing at a missing folder), show the old value in the plan and say the setting is shared by every worktree of the repo.
5. Warn where the repo is weak against `standards.md`, citing the file and the setting, for example `tsconfig.json: "strict": false`. Warnings never block setup. Also warn that the audit is warn-only by default, and name the one line to flip.
6. Show ONE plan: first line, any shared git config change (`core.hooksPath`, with the old value and the every-worktree note), then every file to write or change, the value chosen for each CONFIG line, and the warnings. The git config line goes in the plan, not only the summary. Ask one consent question.
   - Never overwrite an existing validate script or an existing package.json script (`validate-*`, or `prepare`) without showing a diff and getting a yes. Merge new package.json keys into the existing ones.
   - If the invoking prompt says to auto-approve (a headless trial), treat consent as given, still print the plan, and leave existing files alone rather than overwriting them.
7. Write the files, `chmod +x` any `.sh` scripts and the hooks, run `git config core.hooksPath .githooks`.
8. Fix the generated files only. Run the repo's own formatter and linter with fix on just those files (`prettier --write`, `eslint --fix`, or the biome equivalent). Report whether anything changed.
9. Verify. Run each check as its own separate command and report that command's real exit status. No pipes. If you need the output, redirect it to a temp file and read it separately.
   - (a) quick on package.json: `npm run validate-quick -- --touched package.json`.
   - (b) quick on two real source files from different workspace packages when the repo has more than one package, otherwise on one file, so lint and format both run and multi-project breakage is caught.
   - (c) medium with nothing staged. Expect the "nothing staged" message.
   - (d) one line: full not run, it is expensive.
   If a step fails, say whether it looks environmental (missing node_modules, wrong Node, missing generated files) or a script problem, and give the team the exact command to fix it. If there is no `node_modules`, for example in a fresh git worktree, say "run npm install here first". Do not commit anything.

## Final summary

End with a short summary: the plugin name and version this ran from (read `version` from `${CLAUDE_PLUGIN_ROOT}/.claude-plugin/plugin.json`; if `CLAUDE_PLUGIN_ROOT` is unavailable, use `../../.claude-plugin/plugin.json` from this skill's base directory), so the team can tell which copy loaded, then files written, warnings, the check results, and this sentence: the team owns these files, edit them freely.

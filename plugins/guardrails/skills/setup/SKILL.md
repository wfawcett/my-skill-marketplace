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

What goes in the values:

- quick: the repo's format check and lint commands, ending where the template appends the files.
- medium: typecheck and unit test commands scoped to staged files. Use `nx affected -t <target> --files={csv}` if nx is present, else the test runner's related-files mode (for example `vitest related --run {files}` or `jest --findRelatedTests {files}`), else the whole-suite command plus a `TEST_NOTE` saying so.
- full: the repo's `test:coverage` script or equivalent as the coverage command, or null if none exists. Leave the audit warn-only (`AUDIT_FAILS` false or 0) and set `DEFAULT_BASE` from the repo's default branch.

## Flow

1. Detect. Language as above. Greenfield (no lint, test or coverage config) or brownfield. Monorepo if there are workspaces, `nx.json` or several manifests.
2. Read the repo's real standards: eslint, prettier or biome config, tsconfig strictness, test runner config, coverage thresholds, existing scripts. Ignore CI. Do not impose a new toolchain on a brownfield repo. A greenfield repo gets the strong defaults from `standards.md` after a brief interview (test runner, monorepo or not).
3. Check the Node version. Compare `node --version` with `.nvmrc`, `.node-version`, package.json `engines` and `volta`. If it does not satisfy them, WARN in the plan that `npm ci` and the scripts may fail. Never switch Node for the team.
4. Check `git status`. If the working tree is dirty, WARN in the plan, because setup edits package.json.
5. Warn where the repo is weak against `standards.md`, citing the file and the setting, for example `tsconfig.json: "strict": false`. Warnings never block setup. Also warn that the audit is warn-only by default, and name the one line to flip.
6. Show ONE plan: every file to write or change, with the values chosen for each CONFIG line, and the warnings. Ask one consent question.
   - Never overwrite an existing validate script or an existing package.json script (`validate-*`, or `prepare`) without showing a diff and getting a yes. Merge new package.json keys into the existing ones.
   - If the invoking prompt says to auto-approve (a headless trial), treat consent as given, still print the plan, and leave existing files alone rather than overwriting them.
7. Write the files, `chmod +x` any `.sh` scripts and the hooks, run `git config core.hooksPath .githooks`.
8. Run the quick script once on one existing source file (`npm run validate-quick -- --touched <file>`, or the `.sh` script) and report the exit code and the decisive output lines. Do not commit anything.

## Final summary

End with a short summary: files written, warnings, the quick result, and this sentence: the team owns these files, edit them freely.

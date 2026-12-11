---
name: setup
description: Set up validate scripts in the current repo from fixed templates, print the hook lines the team adds to its own hooks, and warn where the repo's existing standards are weak. Use when the user runs /guardrails:setup or asks to add guardrails to a repo.
---

# guardrails:setup

The plugin owns the files it writes: they must work on the first run and must never silently break or destroy anything. The team owns the repo's own state. Say plainly what the plugin cannot do. Never claim a result setup did not verify. CI is out of scope.

Templates are in `../../templates/` relative to this skill's base directory. Measure the repo against `standards.md` in this directory.

## What setup writes

Node repo (a `package.json` exists): `scripts/validate-quick.cjs`, `scripts/validate-medium.cjs` and `scripts/validate-full.cjs` from `templates/node/`, plus package.json scripts `"validate-quick": "node scripts/validate-quick.cjs"` and the same for medium and full.

Any other repo: write `scripts/validate-quick.sh`, `validate-medium.sh` and `validate-full.sh` from `templates/sh/`. In the plan and the summary say plainly that this language is not first-class yet and the scripts are a generic fallback, and name exactly what they check (only the tools wired below) and what they do not check. Fill a CONFIG line with a tool only if `command -v <tool>` succeeds, or for Python only if `python3 -m <module>` works, in which case the CONFIG uses `python3 -m <module>`. Otherwise leave that line empty; the scripts then print SKIPPED with a reason. Never present the tools in `standards.md` (ruff, mypy, pip-audit, pytest-cov and so on) as wired defaults when they are not installed. List them as "add these when you install them".

Setup NEVER writes or changes git config, `core.hooksPath`, the `prepare` script, or any hook file, in any repo.

## Hook lines

Setup prints these lines for the team. It does not edit any hook file.

- pre-commit runs `npm run validate-medium`. pre-push runs `npm run validate-full`. Non-Node repos run the `.sh` scripts instead.
- Husky present (`.husky` directory, or a `husky` dependency): name `.husky/pre-commit` and `.husky/pre-push`, and say to add the line to each. Lefthook present: name the lefthook config file and the `pre-commit` and `pre-push` entries to add. Also list any existing hook commands the team should keep.
- No hook manager, Node repo: say plainly that no hook runs until the team adds one, and suggest husky, the org default.
- No `package.json`: do not suggest husky. Say "add `scripts/validate-medium.sh` to pre-commit and `scripts/validate-full.sh` to pre-push in your own hook mechanism".
- If `core.hooksPath` is already set (read `.git/config` with the Read tool; never run `git config` for it): say "put the lines in the hooks directory it points to".

## Filling a template

Copy the template. Change only the values on lines marked `CONFIG` (`// CONFIG` or `# CONFIG`), using the repo's real commands. Do not change the body. Keep the header comment. Unused values stay at the template default, or null or empty to skip that check. A null or empty typecheck or test command is shown as SKIPPED when the script runs, never hidden.

- quick: the repo's format check and lint commands, each a plain command with `{files}`, for example `npx --no-install eslint --max-warnings 0 --no-warn-ignored {files}` (the last flag keeps files the repo's eslint ignores from failing the run). Do NOT wrap lint in nx or turbo: nx forwards the file list to every project's lint target and breaks it. The template runs lint once per package. Pass files as separate arguments, never as one quoted string.
- medium: typecheck and unit test commands scoped to the changed files. Use `nx affected -t <target> --files={csv}` if nx is present, else the test runner's related-files mode (for example `vitest related --run {files}` or `jest --findRelatedTests {files}`), else the whole-suite command plus a `TEST_NOTE` saying so.
- full, COVERAGE, in this order: (1) a `test:coverage` or `coverage` script, so `npm run test:coverage`; else (2) if the test runner config enforces coverage (vitest `coverage.enabled: true` plus `thresholds`, jest `collectCoverage` plus `coverageThreshold`), use `npm test` and cite the config file and line in the plan; else (3) leave it empty and warn that no coverage gate was found. Never claim coverage is enforced without citing the config.
- full, DEFAULT_BASE: take it from `git symbolic-ref --short refs/remotes/origin/HEAD`. If that is unset, say "default branch unknown, DEFAULT_BASE left as <x>, check it". Never hard-code main. The audit stays warn-only.

## Flow

1. Detect. Language, greenfield or brownfield, monorepo (workspaces, `nx.json`, several manifests).
2. Read the repo's real standards: eslint, prettier or biome config, tsconfig strictness, test runner config, coverage thresholds, scripts. Ignore CI. Do not impose a new toolchain on a brownfield repo. A greenfield repo gets the strong defaults from `standards.md` after a brief interview.
3. Check Node. Take the pinned major from `.nvmrc` (resolve `lts/*` with `nvm ls-remote --lts`), `.node-version`, `volta` and `engines`. If an `.nvmrc` alias cannot be resolved (for example `lts/krypton@adobe`), print `Node pin unresolved: <value>`, compare against the `engines` lower bound major instead, say so, and warn that `engines` is a loose range. WARN whenever the running major from `node --version` differs from the pinned major, even if `engines` is satisfied. Never switch Node. Tell the team to run `nvm use` first.
4. Warn if `git status` is dirty, because setup edits package.json.
5. Run the chosen typecheck command once. If it fails, the plan must say, adapting the count: `Typecheck currently fails with N errors. With this setup, medium WILL FAIL on every commit that touches code until those errors are fixed. To defer typecheck, set TYPECHECK = null in scripts/validate-medium.cjs. With null, typecheck is NOT run at commit and NOT run at push. It shows as SKIPPED in the full summary. The N type errors stay in the code, unreported, until it is turned back on. Nothing else changes. Set it back to the command to turn it on again.` Do not baseline, filter errors or edit the typecheck config. Do not set null yourself; the team decides.
6. Collect warnings, one line each, none blocking:
   - Weak spots against `standards.md`, citing file and setting, for example `tsconfig.json: "strict": false`.
   - The audit is warn-only by default, and the one line to flip.
   - No coverage gate found (set COVERAGE). When there is one, one line: medium runs tests with coverage off, full runs the coverage command.
   - `composer.json` found: "PHP is not covered by these checks (composer.json found)". For `pom.xml`, `build.gradle`, `go.mod`, `pyproject.toml`, `Gemfile` or a `*.csproj`: "these files are not checked; add commands to the CONFIG blocks".
   - Two package managers: `package-lock.json` alongside `pnpm-workspace.yaml` or `yarn.lock`.
   - `node_modules` is missing: "run npm ci first". Private registry auth is the team's job.
   - The repo's linter or formatter does not cover `scripts/*.cjs` (for example `biome.json` `files.includes` without cjs, an eslint ignore of `scripts/**`, or an eslint config that cannot lint `.cjs`): "the generated scripts are not linted by the repo". Do not edit the team's lint or formatter config.
7. Show ONE plan: every file to write or change, the value chosen for each CONFIG line, the hook lines, and the warnings. Then ask one plain-text yes or no question in normal chat. Do NOT use the interactive AskUserQuestion menu: some environments block agents from answering menus, and plain text reads better in a transcript.
   - Never overwrite an existing validate script or package.json script without a diff and a yes. Merge new package.json keys into the existing ones.
   - If the invoking prompt says to auto-approve (a headless trial), treat consent as given, still print the plan, and leave existing files alone rather than overwriting them.
8. Write the files and `chmod +x` any `.sh` files.
9. If the repo has a linter or formatter that covers the three generated scripts, run it with `--fix` (or `--write`) on ONLY those three files, then re-run it in check mode with the repo's own flags (for example `eslint --max-warnings 0`) and report the result. Then compare each CONFIG line with the value chosen in the plan, and print "CONFIG lines unchanged after formatting" or name the changed lines. If the check still fails, put the exact command and the error count in the plan's warnings and the summary box, and say the team must fix it before committing. If no linter or formatter covers the scripts, say so in one line. Never edit the team's lint or formatter config. If you ran nothing, do not mention formatting anywhere, including the summary.
10. Verify. Run each check as its own command and report that command's real exit status. No pipes; redirect output to a temp file and read it separately if needed. Choose check files only from `git ls-files`, filtered to files the repo's linter covers, and confirm each file exists before use. Two from different packages when the repo has several. Pass them as separate arguments.
    - (a) quick on package.json: `npm run validate-quick -- --touched package.json`.
    - (b) quick on the chosen source files.
    - (c) medium with nothing staged. Expect the "nothing staged" message.
    - (d) one line: full not run, it is expensive.
    If a check fails, say whether it looks environmental (missing node_modules, wrong Node, missing generated files) or a script problem, and give the exact fix command. Do not commit anything.

## Final summary

Print this LAST, as a compact box, so it cannot scroll away:

- `guardrails <version>`, read from `${CLAUDE_PLUGIN_ROOT}/.claude-plugin/plugin.json`, or `../../.claude-plugin/plugin.json` from this skill's base directory.
- Files written.
- Files and settings NOT touched: git config and every hook file.
- Warnings, one line each.
- What the team must do next, including the hook lines to add. Repeat the plan's concrete next step for every check that is missing, one line each, no new standards:
  - No linter or formatter: name eslint plus prettier (or biome) as examples, and say setup installs nothing.
  - No coverage gate: the exact command for the detected runner, for example `node --test --experimental-test-coverage --test-coverage-lines=80 test/*.test.js`. The team owns these files; edit them freely.

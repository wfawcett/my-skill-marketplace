---
name: setup
description: Set up validate scripts and git hooks in the current repo. Writes scripts/validate-quick.sh, validate-medium.sh and validate-full.sh, plus .githooks/pre-commit and pre-push, and warns where the repo's existing standards are weak. Use when the user runs /guardrails:setup or asks to add guardrails to a repo.
---

# guardrails:setup

Leave the repo with three validate scripts, two git hooks, and `core.hooksPath` set. Measure the repo against `standards.md` (next to this file). CI is out of scope.

Target files:

- `scripts/validate-quick.sh`, `scripts/validate-medium.sh`, `scripts/validate-full.sh`
- `.githooks/pre-commit` (runs `scripts/validate-medium.sh`)
- `.githooks/pre-push` (runs `scripts/validate-full.sh`)
- `git config core.hooksPath .githooks`
- An activation line for other clones, because `core.hooksPath` is local config. Node repo: add a `prepare` script to package.json that runs `git config core.hooksPath .githooks`. Merge it into an existing `prepare` with `&&`, never replace one. Other repos: a Makefile target `hooks`, or a README line.

## Script tiers

Every generated script is short plain bash, starts with `#!/usr/bin/env bash`, has a comment header naming its tier, and uses `set -euo pipefail`.

- quick: fast, free, deterministic. Lint and format check on touched files only. Accepts `--touched <files...>`. With no arguments it uses the staged and modified files.
- medium: free and deterministic, may be slower. Runs quick on staged files, then typecheck, then unit tests for changed files.
- full: everything. Runs medium, then the full test run with coverage, the dependency audit, gitleaks on the whole tree, and a code review. If gitleaks is not installed, skip it with a visible warning. The review is `claude -p "/code-review"` on the diff against the default branch. It is the only non-deterministic step and is allowed in full only. If `claude` is not on PATH, skip it with a visible message.

## Flow

### a. Detect

Greenfield: no lint, test, or coverage config anywhere. Brownfield: anything else. Also find the language and whether it is a monorepo (workspaces in package.json, pnpm-workspace.yaml, go.work, several manifests).

### b. Greenfield

Interview briefly: language, test runner, monorepo or not. Pick the strong defaults for the language from `standards.md`. Add the config those defaults need, and list it in the plan.

### c. Brownfield

Read what the repo already uses: eslint, prettier or biome config, tsconfig strictness, the unit test runner config, coverage thresholds, and the scripts in package.json, Makefile or similar. Do not read CI. Wire the validate scripts to the commands the repo already runs. Do not impose a new toolchain.

Then warn where the repo is weak against `standards.md`. Each warning cites the file and the setting, for example `tsconfig.json: "strict": false`. Warnings do not block setup.

Monorepo: discover the workspaces, and have the root scripts run the per-workspace commands from the root. Touched files map to their workspace.

### d. Plan and consent

Show ONE plan: every file to write or change, and the warnings. Ask one consent question. Never overwrite an existing validate script without showing a diff and asking.

If the invoking prompt says to auto-approve (a headless trial), treat consent as given, but still print the full plan first.

### e. Write and check

Write the files, `chmod +x` the scripts and hooks, run `git config core.hooksPath .githooks`, and add the activation line. Then run `scripts/validate-quick.sh --touched <one existing source file>` once and report the exit code and the decisive output lines. Do not commit anything.

## Rules

- No em-dashes or extra modes. Keep each script readable in a minute.
- If a tool a script needs is missing, say so in the report rather than faking a pass.

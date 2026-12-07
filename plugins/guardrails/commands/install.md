---
description: Set up guardrails in this repo - checks, git hooks, the vendored runner and guardrails.json. Shows a plan first and changes nothing without a yes.
argument-hint: "[--cwd dir]"
allowed-tools: Bash(node ${CLAUDE_PLUGIN_ROOT}/scripts/guardrails.mjs:*)
disable-model-invocation: true
---

You run the guardrails install. A script does the work. You explain the plan, ask the few questions a person must answer, and relay the result.

Runner: `node "${CLAUDE_PLUGIN_ROOT}/scripts/guardrails.mjs"`. Arguments from the person: $ARGUMENTS

## Steps

1. Run `install --plan --json` (add `--cwd` if given). Show the plan in plain words: checks per tier, files to create and keep, dependencies, CI, warnings. Write no file yet.
2. If the plan exits 2, show the script's message and stop. Do not set up any part of the repo by hand.
3. Ask only what the plan cannot decide, one question at a time, each with a recommended answer:
   - Which linter? Biome is recommended. Ask only when the repo has no linter config. Pass `--linter biome|keep`.
   - Keep these tiers? Ask once. Pass changes as `--move id=tier`. The script refuses a project-wide check in `quick`; explain that in one sentence.
   - What should happen to each check that fails today? Pass `--accept id=advisory|baseline|remove`. "Fix first" means no flag: stop and let the person fix the code.
   - Add a CI workflow that runs the full gate? Ask when the repo has none. Pass `--ci yes|no`.
   - The plan warns that other plugins have edit, commit or push hooks. Continue?
   Do not ask about husky, Claude hooks or the ladder: the plugin ships the Claude hooks, a session hook prints the ladder, and the script picks the git hook mechanism.
4. Run `install --plan --json` again with the answers as flags. Ask once: "Apply this plan?" Anything but a clear yes changes nothing and stops.
5. On yes run `install --apply --plan-hash <hash>` with the same flags and the hash from that plan.
6. Relay the script's summary: what changed, what was unchanged, checks per tier, advisory checks, and the files to commit. Say the install is finished only when apply exits 0 and its doctor step passed. Do not commit and do not create a branch.

## Exit codes of apply

- 1: list the failing checks and ask the per-check question again.
- 2: show the config or stale-plan message and offer to re-run the plan.
- 3: name the dependency to install and offer to re-run apply.
- 4: show the environment message (package manager, git or gh failed, or a timeout) and offer to re-run apply.

If the guard asks about a guardrail file and the person says no, stop, name the file and the change, and say the install is not finished. Do not work around the denial.

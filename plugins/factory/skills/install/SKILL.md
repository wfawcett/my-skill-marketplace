---
name: install
description: Set up the factory in this repo. One plan covers the GitHub Project with six stages, five issue labels, .gitignore, factory.json and the guardrails install. Shows the plan, asks once, applies, then runs a dummy card test. Changes nothing without consent.
argument-hint: "[owner/repo]"
disable-model-invocation: true
allowed-tools: Bash(node *factory.mjs*), Bash(node *guardrails.mjs*), Read
---

Install in this order. Add `--repo $ARGUMENTS` to every factory.mjs call when an argument is given.

1. Plan (read-only). When it exits 3 with "run: gh auth refresh -s project", show that and stop. When it exits 3 because the guardrails runner is not found, ask the person for the path to `guardrails.mjs` and pass it as `--guardrails-runner <path>` from then on.

```
node "${CLAUDE_PLUGIN_ROOT}/scripts/factory.mjs" install --plan
```

2. Ask the questions, one at a time, each once, and nothing else:
   - Create a new Project (recommended, named "Factory") or reuse one? Which project number if reuse.
   - Which field holds the stages (recommended "Status", or "Stage" when Status options cannot be replaced)?
   - The Jira base URL (an https URL), when factory.json does not exist yet.
   - The guardrails questions from the `guardrails` part of the plan (linter, tier changes, CI workflow) and no others.

3. Show every item marked "create" in the factory plan and in the guardrails plan, "no change" for items marked "exists", and ask once: "Apply this plan?" Run no apply command before a clear yes.

4. Apply. Pass the guardrails answers through `--linter`, `--move`, `--accept` and `--ci`, and the `plan_hash` from step 1 as `--guardrails-plan-hash`. Add `--map "Specify=Backlog,In progress=Implement,In review=Review"` only for a board with the old seven stages.

```
node "${CLAUDE_PLUGIN_ROOT}/scripts/factory.mjs" install --apply --project <new|n> --field <name> --jira-url <url> --guardrails-plan-hash <hash> [--linter ...] [--move ...] [--accept ...] [--ci ...]
```

5. Self-test, only when the apply exited 0.

```
node "${CLAUDE_PLUGIN_ROOT}/scripts/factory.mjs" install --selftest
```

6. Summary in three parts: what changed, what was already in place, and the next step "factory:import <jira-key>". Name the guardrails result. This install edits no `.claude/settings.json`. Tell the person that the plugins listed in the `dependencies` of factory's plugin.json must be enabled in the committed `.claude/settings.json` for the headless runs.

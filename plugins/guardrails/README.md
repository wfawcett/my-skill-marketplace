# guardrails

Fast checks that run while an agent edits, and on commit and push, from scripts your team owns.

## Install

```
claude plugin marketplace add wfawcett/my-skill-marketplace
claude plugin install guardrails@harness-base-marketplace
```

Then run `/guardrails:setup` inside the repo. It shows one plan, asks one question, and writes the files.

## What gets written

- `scripts/validate-quick`, `validate-medium`, `validate-full`: `.cjs` for Node repos, `.sh` otherwise.
  - quick: format and lint on touched files.
  - medium: quick on staged files, typecheck and unit tests scoped to them. Runs on commit.
  - full: medium on the commits being pushed, coverage, audit, gitleaks, and `claude -p "/code-review"`. Runs on push. Every step runs and a summary prints. A skipped step shows as SKIPPED.
- For Node repos, `validate-*` scripts in package.json.
- With no hook manager: `.githooks/pre-commit` and `.githooks/pre-push`, a `prepare` script, and `git config core.hooksPath .githooks`.
- With husky, lefthook or an existing `core.hooksPath`: none of that. Setup prints the lines to add to your existing hooks.

The plugin also installs two hooks. After a file edit it runs the repo's quick script on that file. Before a Bash call it blocks `git commit` or `git push` that uses `--no-verify`.

## What the team owns

The scripts come from fixed templates with one config block each. After setup they are yours. Edit them freely. Setup never overwrites an existing script without a diff and a yes.

## Supported languages

- Node (JavaScript and TypeScript): first class.
- Anything else: a shell fallback you fill in by hand.
- Java and Python: not yet supported.

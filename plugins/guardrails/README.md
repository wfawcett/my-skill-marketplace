# guardrails

The team writes down what good looks like in `guardrails.json`. Hooks enforce it. Built from `behavior/guardrails/*.md` and `behavior/TARGET.md`.

- One command: `/guardrails:install` (a thin prompt over `install --plan` and `install --apply`).
- One runner: `scripts/guardrails.mjs`, a single zero-dependency file built from `src/` by `scripts/build-bundle.mjs`. Install vendors the same file to `scripts/guardrails/guardrails.mjs` for git hooks and CI.
- `hooks/hooks.json`: PreToolUse guard, PostToolUse quick tier on the edited files, SessionStart context (ladder, standards, never-loosen rule). No script writes `.claude/settings.json`.
- No skills, no agents, no AI in any check. The AI explains the install plan and asks questions.

## Runner

```
node scripts/guardrails.mjs gate <quick|medium|full|all> [--json] [--out f] [--base ref] [--only id] [--files p]... [--files-from -] [-z]
node scripts/guardrails.mjs show --json | doctor [--json] | baseline [--allow-increase | --check-ratchet ref [--approved]]
node scripts/guardrails.mjs install --plan|--apply [--plan-hash h] [--linter biome|keep] [--move id=tier] [--accept id=advisory|baseline|remove] [--ci yes|no]
node scripts/guardrails.mjs uninstall --plan|--apply [--purge]
node scripts/guardrails.mjs hook guard|post-edit|session-context
```

Exit codes follow the TARGET.md table: 0 ok, 1 failed, 2 usage or config, 3 a person must act or a tool is not ready, 4 environment (timeout, crash, git or gh down). Priority is 1, then 3, then 4. No retry, no `flaky`. Hooks always exit 0.

## Development

```
node plugins/guardrails/scripts/build-bundle.mjs          # rebuild scripts/guardrails.mjs after editing src/
node --test plugins/guardrails/tests/*.test.mjs
```

A test fails when the committed bundle is older than `src/`. Bump `plugin.json` and the CHANGELOG when you change anything under this plugin (repo CI rule).

## Defaults chosen

Where a spec was ambiguous or asked for a library, this is what was built. The owner has not confirmed these.

1. **Zero dependencies replaces the named libraries.** The specs name picomatch, a shell parser, a JSON Schema validator, package-manager-detector, a JS comment tokenizer and a spawn library. This build ships its own small versions: `src/glob.mjs` (`*`, `**`, `?`, `[a-z]`, `{a,b}`, dot files on), `src/shell.mjs`, a hand-written validator in `src/config.mjs`, a package-manager check on `packageManager` and lock files, a JS/TS comment scanner, and `spawnSync` with argv arrays. `guardrails.schema.json` is shipped for editors only; the loader does not read it.
2. **Bundle without esbuild.** `scripts/build-bundle.mjs` concatenates `src/` (strips relative imports and `export`). The runner version is embedded from `plugin.json`.
3. **Exit 4 for a timeout or tool crash** (TARGET.md DEFAULT 10).
4. **Check field `extensions`** (optional array) filters the files passed to a `files`-scope `run` check ("filtered by the check's own file types"). The install plan sets it for `format-lint`.
5. **`git push*` replaces the bare `git push` deny pattern**, so `git push origin main` is denied too. `git checkout feature/*` and `bugfix/*` are the allowed checkout shapes.
6. **Headless cases count bypass denies.** A case such as `git commit -m x --no-verify` expects deny because the normal bypass rules apply on top of the patterns. "ask" results count as allow when cases are checked. A headless compound command is allowed only when every simple command matches an allow pattern.
7. **Post-edit trigger.** The hook runs the quick tier when the edited path has a `suppressions.extensions` extension or is protected, is not under `node_modules` and is not git-ignored. The hook stops the gate after 50 seconds.
8. **Guard on a key-protected file** (`package.json`): an Edit, Write or MultiEdit is compared key by key before it happens. A Bash writer (`sed -i`, `tee`, redirect) to that file asks, because the keys cannot be known.
9. **Baseline file shape:** `{"version":1,"no-suppressions":{"<path>|<marker>":n},"structure":["<path>"]}`. `baseline` without `--allow-increase` exits 1 when any count would grow, including the first snapshot.
10. **Install plan hash** covers the whole plan (answers, detected tools, `package.json` hash, existing config files, `core.hooksPath`). `--accept id=...` for a check that fails today is required at apply; the plan itself only knows the failing state of `no-suppressions` is unknown until apply, so "checks that fail today" are found by apply's `gate all`.
11. **Existing `guardrails.json` is kept** by apply (reported `unchanged`); install never merges into it, except that `--accept advisory|remove` edits it.
12. **Install status words:** `done`, `unchanged`, `failed`, and `checked` for the gate verification steps (they are never "changes").
13. **`tool configs` step exits 3** when `biome` or `secretlint` is not found after the dependency step (a person must act), not 4.
14. **CI workflow** is written to `.github/workflows/guardrails.yml` (checkout, setup-node 22, install, `gate full --base`, ratchet with `--approved` only when the label is on the PR).
15. **`doctor`:** a missing `guardrails.json` or runner is exit 1 (not installed); an invalid file or headless section is exit 2. The engineering-build warning is read from `enabledPlugins` in `.claude/settings.json` and `settings.local.json`.
16. **Session hook** prints the ladder, standards and the never-loosen rule as `additionalContext`; `startup|resume` only.
17. **Tool versions** come from `<tool> --version` (first line, 10 second timeout) for each binary a check ran, plus `guardrails` and `node`.
18. **Unparsable or unusual files** (`.vue`, `.svelte`, `.astro`, or a file with an unterminated comment) use the loose comment-start scan and the finding ends with `(unparsed file)`.

## Not implemented (see the report of the build)

- `profiles/js.json` as a data file (the catalog is code in `src/install.mjs`).
- The install plan does not run ESLint on a `.ts` file to test TypeScript support, and does not list checks that fail today before apply.
- Process-tree kill on timeout (only the direct child is killed).
- Parallel checks, Windows `.cmd` shims, monorepo per-package configs.

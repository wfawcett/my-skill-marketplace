# Strong standards checklist

The setup skill measures a repo against this list. Each item is a bar, not a toolchain. A brownfield repo keeps its own tools; the skill only warns where the bar is not met.

## The bar

1. Lint is strict. A linter is configured, rules are on, and violations fail the run. A config that only warns does not count.
2. Type checking is strict. Where the language has a type checker, the strictest sensible mode is on.
3. Tests exist and run with one command. No flags to remember, no manual setup.
4. Coverage has a floor. 80% of lines unless the repo states a different number. The run fails below it.
5. Secrets are scanned. A scanner such as gitleaks covers the whole tree.
6. Dependencies are audited. A known-vulnerability check runs on the lockfile.
7. A formatter is present and checked, so style is never a review topic.
8. The Node major is pinned (`.nvmrc`, `.node-version`, `volta`, or an exact `engines` major) and the running Node has the same major. A loose range such as `engines >=24` is weak: it passed on Node 25 while a dependency rejected it.
9. Coverage is enforced by one command. Either a `test:coverage` or `coverage` script, or a test runner config that enables coverage with thresholds. A claim that coverage is enforced must cite the file and line.

## Weak signs to warn on

Cite the file and the setting in each warning.

- Type checking: `"strict": false` or a missing `strict` in tsconfig.json; `noImplicitAny` set to false; `skipLibCheck` is fine, `// @ts-nocheck` in many files is not. Python: no mypy or pyright config, or `ignore_errors = true`.
- Lint: rules set to `"warn"` or `"off"` in bulk; `--max-warnings` set high or missing; broad `eslint-disable` or `# noqa` blankets; lint script that ends in `|| true`.
- Tests: no test script; tests marked skipped (`it.skip`, `xit`, `@pytest.mark.skip`, `t.Skip`); `--passWithNoTests` or `--allow-empty`; a test script that runs only a subset.
- Coverage: no threshold configured; threshold below 80; coverage collected but never enforced; wide `coveragePathIgnorePatterns` or `omit` lists.
- Secrets: no scanner configured or installed.
- Dependencies: no audit script; audit run with the level set so high it never fails.
- Formatter: none configured, or configured but not run by any script.
- Hooks: `--no-verify` used in scripts or docs.

## Per-language examples of strong

TypeScript is wired by the Node templates. The Python, Go and other-language lists below are target tools, not defaults to wire. Setup wires a tool only if it is already installed, and lists the rest as "add these when you install them".

TypeScript
- Lint: ESLint (or Biome) with the recommended-type-checked rules at "error".
- Types: `"strict": true` in tsconfig.json, checked with `tsc --noEmit`.
- Tests: Vitest or Jest with `coverageThreshold` or `thresholds` at 80 lines.
- Format: Prettier or Biome, checked with `--check`.
- Audit: `npm audit --audit-level=high`.

Python
- Lint and format: ruff (`ruff check`, `ruff format --check`).
- Types: mypy `strict = true` or pyright strict.
- Tests: `pytest --cov --cov-fail-under=80`.
- Audit: `pip-audit`.

Go
- Lint: golangci-lint with a committed config; `go vet ./...`.
- Format: `gofmt -l .` must print nothing.
- Tests: `go test ./... -cover` with a coverage check at 80.
- Audit: `govulncheck ./...`.

## Greenfield defaults

When the repo has no lint, test, or coverage config, interview briefly (language, test runner preference, monorepo or not), then use the strong example for that language above. For a non-Node language, that list is the target to name in the plan, not something setup installs.

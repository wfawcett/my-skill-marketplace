# Feature: No-suppressions check (builtin `no-suppressions`)

Target behavior. REWRITE. This is the one builtin check kept, because no standard tool says "this team forbids suppression comments and allows a shrinking list of old ones". Linters can ban inline config (ESLint `noInlineConfig`), but they cannot cover every marker across tools, and the ratchet is team policy.

The check finds suppression comments with a real comment tokenizer, not a regex on the line. Old violations can sit in a baseline that can only shrink.

```gherkin
Feature: No-suppressions check

  Background:
    Given the check "no-suppressions" is builtin, tier quick, scope files
    And markers and extensions come from "suppressions" in guardrails.json (see feature_definition_of_good.md)

  Scenario: Comments come from a parser
    # Target: fixes issue 5 (the comment regex flags URLs and strings and misses block-comment lines)
    Then the check reads comments from a JS and TS tokenizer library, for example oxc-parser or the TypeScript scanner
    And a marker inside a string literal, a template literal or a URL is not a finding
    And a marker on any line of a block comment is a finding
    And a file the tokenizer cannot parse falls back to a comment-start scan and the finding line says "(unparsed file)"

  Scenario Outline: Markers that fail
    # Carried from: old feature_no_suppressions_check.md (first five rows: the old code matched these in a comment line)
    # Target: new (last three rows: oxlint, upper-case and v8 ignore were not matched by the old code)
    Given a comment "<comment>"
    Then the finding is "<path>:<line> no-suppressions <marker> found"

    Examples:
      | comment                                 | marker           |
      | // @ts-ignore                           | @ts-ignore       |
      | // @ts-expect-error                     | @ts-expect-error |
      | /* eslint-disable */                    | eslint-disable   |
      | // eslint-disable-next-line no-console  | eslint-disable   |
      | {/* biome-ignore lint: x */}            | biome-ignore     |
      | // oxlint-disable-next-line             | oxlint-disable   |
      | // ESLINT-DISABLE                       | eslint-disable   |
      | /* v8 ignore next */                    | v8 ignore        |

  Scenario Outline: Text that is not a comment passes
    # Target: fixes old bug (the old regex flagged URLs and strings that contain a marker; its own scenarios documented this as a bug)
    Given the code "<code>"
    Then no finding is reported

    Examples:
      | code                                          |
      | const u = "https://x.com/eslint-disable";     |
      | const s = "// @ts-ignore";                    |
      | const t = `/* biome-ignore */`;               |

  Scenario: A marker is counted once per comment
    # Target: fixes old bug (the old code counted once per line, so a block comment with a marker on two lines gave two findings and a marker on a bare block-comment line was missed)
    Given the comment "// @ts-ignore @ts-ignore"
    Then one finding is reported
    And two different markers in one comment give two findings

  Scenario Outline: Files scanned
    # Target: new for ".TS" and ".vue" (the old code scanned only lower-case js, jsx, mjs, cjs, ts, tsx, mts, cts)
    # Target: replaces the old hard-coded path skips of "scripts/guardrails/" and "node_modules" (see the next scenario)
    Given the file "<file>"
    Then it is scanned is "<scanned>"

    Examples:
      | file                       | scanned | why                                             |
      | src/a.ts                   | yes     | a scanned extension                             |
      | src/a.TS                   | yes     | extension matching is case-insensitive (new)    |
      | src/a.vue                  | yes     | "vue" is a default extension (new)              |
      | node_modules/x/y.js        | no      | git ignores it, so git does not list it         |
      | scripts/guardrails/guardrails.mjs | no | its header marks it generated, not its path   |

  Scenario: Files come from git, and the vendored runner is skipped by its header
    # Target: replaces the hard-coded "scripts/guardrails/" and "node_modules" path skips. There is no path-based skip.
    Then the check scans files that git lists (tracked plus untracked, not ignored)
    And a file whose first lines hold the marker "guardrails:generated" is skipped
    And the vendored runner carries that marker, so it is skipped by its header only
    And a file at "scripts/guardrails/other.ts" with no marker is scanned

  Scenario: An unreadable file is a finding of kind not-ready
    # Target: fixes "an unreadable file is skipped with no message"
    Given a listed file cannot be read
    Then the check reports "<path> cannot be read" and the status is not-ready

  Scenario: The baseline is a per-file, per-marker ratchet that only shrinks
    # Carried from: old "Baseline ratchet" (per-file, per-marker allowance)
    # Target: new (report only the extra occurrences; the old code reported every occurrence in the file; the baseline cannot grow)
    Given the baseline has {"src/a.ts|@ts-ignore": 1}
    And src/a.ts has one @ts-ignore and src/b.ts has one @ts-ignore
    Then src/a.ts is not reported and src/b.ts is reported
    When src/a.ts has two @ts-ignore
    Then only the extra occurrence is reported, not both

  Scenario: The baseline survives a rename
    # Target: fixes "renaming a file drops its allowance"
    Given the gate runs with a base ref and git detects a rename from old.ts to new.ts
    Then the allowance moves with the file

  Scenario: The baseline is written only by the baseline command
    # Carried from: feature_run_checks.md (the baseline command writes the snapshot)
    # Target: new (the growth limit, the "--allow-increase" flag, the guard ask, and the CI label rule in feature_green_gate_contract.md)
    When "guardrails baseline" runs
    Then it writes a count only if it is lower than or equal to the existing count, unless "--allow-increase" is given
    And "--allow-increase" and the command itself ask the person through the guard
    And the gate reports any growth against the base branch as humanAttention

  Scenario: The check has a linter backstop
    # Target: fixes "no other tool is configured as a backstop"
    Given the repo uses ESLint or Biome
    Then the install plan suggests the tool's own setting that rejects inline config or unused disable directives
    And the person decides; the plan does not edit an existing config file
```

## Changes from current

- Fixes issue 5: a tokenizer replaces the regex. Strings and URLs stop giving false positives. Bare lines in block comments are found.
- Markers and extensions are data. The list grows (`oxlint-disable`, `deno-lint-ignore`, `v8 ignore`, `prettier-ignore`) and matching is case-insensitive. Upper-case markers, `.TS` and `.vue` files are new coverage, not carried behavior.
- Counting is once per comment. The old code counted per line.
- Only new occurrences are reported over the baseline. Today every occurrence in the file is reported.
- Renames keep their allowance. The path-based skip of `scripts/guardrails/` is gone; the vendored runner is skipped only by its `guardrails:generated` header.
- Unreadable files are reported. The baseline can only shrink without a person's approval.
- Reasoning for KEEP: it is team policy, it is small, and a library does the hard part (parsing).

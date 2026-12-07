# Feature: Structure check (optional builtin `structure`)

Target behavior. REWRITE of the old structure feature, restored by owner decision (TARGET.md item 9). The check is optional and off by default. The team writes the rules in `guardrails.json`. No script reads today's folders and guesses rules from them. The old `infer-structure.mjs` and `lib/kind.mjs` stay deleted.

What the check enforces: which top-level folders may exist, and in which folders each kind of file may live. It does not check import direction. A team that wants that rule uses a `run` check backed by a dependency tool.

The old check lived in `plugins/guardrails/scripts/checks/structure.mjs`. Its matchers were weak (over-general wildcards, basename-anywhere globs, a missing `topLevel` flagged every folder, a hand-made ignore list). This rewrite keeps the idea and replaces the matchers with picomatch on git's file list.

## Rules schema

```json
{
  "checks": [
    { "id": "structure", "tier": "quick", "scope": "files", "builtin": "structure" }
  ],
  "structure": {
    "allowedTopLevel": ["src", "tests", "docs", "scripts"],
    "placement": [
      { "id": "controllers", "files": "*.controller.ts", "allowedIn": ["src/*/interface"] },
      { "id": "unit-tests", "files": "*.test.ts", "allowedIn": ["tests/**", "src/**/__tests__"] }
    ]
  }
}
```

```gherkin
Feature: Structure check

  Background:
    Given the check "structure" is builtin, tier quick, scope files
    And the rules come from the "structure" key in guardrails.json (see feature_definition_of_good.md)

  # ---------- Off by default ----------

  Scenario: The check is off unless the team turns it on
    # Target: OWNER-DECIDED (TARGET.md item 9)
    Given guardrails.json has no check with builtin "structure"
    Then the check does not run in any tier
    And "install --plan" does not list it and "install --apply" never writes it

  Scenario: Install never infers rules
    # Target: OWNER-DECIDED (TARGET.md item 9); fixes the old "encodes today's tree as the rule" problem
    Then no install step reads the folder layout to write "structure"
    And the plan may mention that the optional check exists, with a link to this feature, and nothing more
    And a person adds the check entry and the "structure" key by hand

  Scenario Outline: The check entry and the rules key must agree
    # Target: new
    Given <state>
    Then the loader <result>

    Examples:
      | state                                                          | result                                                                |
      | a check with builtin "structure" and a "structure" key         | accepts the config and runs the check                                 |
      | a check with builtin "structure" and no "structure" key        | fails with "check structure needs a structure key" (exit 2)           |
      | a "structure" key and no check with builtin "structure"        | accepts the config, prints the warning "structure rules are not enforced: add a check with builtin structure", and the check does not run |
      | two checks with builtin "structure"                            | fails with "one check per builtin" (exit 2)                           |

  # ---------- The rules schema ----------

  Scenario Outline: Fields of the structure key
    # Target: new; the team writes every field
    Given the "structure" key has "<field>"
    Then the rule is "<rule>"

    Examples:
      | field                  | rule                                                                                   |
      | allowedTopLevel        | optional array of folder names, each one segment with no "/"; when absent, top-level folders are not checked |
      | placement              | optional array of placement rules; when absent, placement is not checked                |
      | placement[].id         | required, unique, lower-case letters, digits and hyphens                                |
      | placement[].files      | required picomatch glob matched against the base name only (for example "*.controller.ts") |
      | placement[].allowedIn  | required non-empty array of picomatch globs matched against the whole directory of the file |
      | placement[].message    | optional text appended to the finding                                                   |
    And an unknown field is a config error (exit 2)
    And a key with neither "allowedTopLevel" nor "placement" is a config error

  Scenario: Rules are the team's, with no default
    # Target: OWNER-DECIDED (TARGET.md item 9)
    Then the schema has no default value for "allowedTopLevel" or "placement"
    And "guardrails show --json" prints exactly what the team wrote

  Scenario: Globs are exact, not basename-anywhere
    # Target: fixes old bug (a pattern with no "/" matched the last folder name at any depth, so the rule "tests" allowed "src/deep/tests")
    Then "allowedIn" globs match the full repo-relative directory
    And "tests" allows only "tests", not "src/deep/tests"
    And "tests/**" allows "tests" and everything under it
    And "files" globs match the base name, so "*.controller.ts" matches in any folder
    And all paths use "/" on every platform, with dot files enabled

  # ---------- Top-level folders ----------

  Scenario Outline: Allowed top-level folders
    # Carried from: old structure check (top-level rule); Target: fixes old bugs for "../x.ts", node_modules and a missing list
    Given allowedTopLevel is ["src"]
    And the checked file is "<file>"
    Then the finding is "<finding>"

    Examples:
      | file              | finding                                                                      |
      | src/a.ts          | (none)                                                                       |
      | extra/z.ts        | extra/z.ts top-level-folder "extra" is not in structure.allowedTopLevel      |
      | README.md         | (none; files at the repo root are not checked)                               |
      | node_modules/x.js | (none; git does not list it, so it is never checked)                         |

  Scenario: An empty list is a rule, a missing list is not
    # Target: fixes old bug (the old check flagged every folder when "topLevel" was missing)
    Given allowedTopLevel is []
    Then every file inside a folder is a finding
    Given the key has only "placement"
    Then top-level folders are not checked

  Scenario: One finding per file
    # Target: new; the old check reported one finding per folder, which hid how many files broke the rule
    Given extra/a.ts and extra/b.ts
    Then two findings are reported, one per path
    And the baseline can still allow them by path

  Scenario: Paths outside the repo are dropped
    # Target: fixes old bug (a "../x.ts" path was reported as a new top-level folder ".." when passed with --files)
    Given a file path starts with ".."
    Then it is dropped before the check runs and is never a finding

  # ---------- Placement by file kind ----------

  Scenario Outline: Placement rule
    # Carried from: old structure check (kind rule), with the team-written "files" glob replacing the inferred kind; Target: exact matching
    Given the placement rule is {"id": "controllers", "files": "*.controller.ts", "allowedIn": ["src/*/interface"]}
    And the checked file is "<file>"
    Then the finding is "<finding>"

    Examples:
      | file                            | finding                                                                                              |
      | src/a/interface/x.controller.ts | (none)                                                                                               |
      | src/a/domain/y.controller.ts    | src/a/domain/y.controller.ts misplaced-file rule "controllers": files "*.controller.ts" belong in src/*/interface |
      | src/a/b/interface/z.controller.ts | src/a/b/interface/z.controller.ts misplaced-file rule "controllers": files "*.controller.ts" belong in src/*/interface |
      | src/a/domain/y.service.ts       | (none; no rule matches the file name)                                                                |
      | x.controller.ts                 | x.controller.ts misplaced-file rule "controllers": files "*.controller.ts" belong in src/*/interface |

  Scenario: A file name with no matching rule is never checked for placement
    # Carried from: old structure check ("a kind with no rule is never checked")
    Given no placement rule matches the base name "a.service.ts"
    Then the file may live anywhere that the top-level rule allows

  Scenario: Several rules can match one file
    # Target: new
    Given two placement rules match the same file
    Then the file must satisfy both
    And each broken rule gives its own finding

  Scenario: Finding line format
    # Carried from: old structure check (finding line "<path> <rule> <message>")
    Then each finding is "<path> <rule> <message>"
    And "rule" is "top-level-folder" or "misplaced-file"
    And the "findings" entry in the gate JSON has path, line 0, rule and message

  # ---------- Files checked ----------

  Scenario: Files checked
    # Carried from: old structure check (--files limits the check)
    # Target: git lists the files
    Then with --files only those paths are checked, and a path that no longer exists is checked by name (a deleted file is never a finding)
    And without --files every file that git lists is checked (tracked plus untracked, not ignored)
    And there is no hand-made ignore list for node_modules or dist

  Scenario: Windows paths
    # Target: fixes old bug (a backslash path had no "/", so the top-level rule never fired)
    Given a path is given with backslashes
    Then it is converted to "/" before matching

  # ---------- Baseline ----------

  Scenario: Baseline by path, with renames
    # Carried from: old structure check (baseline by path)
    # Target: new (a rename keeps its allowance; the baseline can only shrink without a person)
    Given ".guardrails/baseline.json" has "structure": ["extra/z.ts"]
    Then the finding for "extra/z.ts" is hidden
    And a finding for "other/y.ts" is still reported
    And a rename detected by git from "extra/z.ts" to "extra/z2.ts" moves the allowance
    And "baseline" writes the current finding paths only when the list is not larger than the stored one, unless "--allow-increase" is given
    And growth is reported as humanAttention and fails CI without the "baseline-approved" label (see feature_green_gate_contract.md)

  Scenario: Exit codes
    # Target: follows the TARGET.md exit-code table
    Then findings give gate exit 1
    And an invalid "structure" key gives exit 2
    And a builtin that throws gives status not-ready (gate exit 3)
```

## Changes from the old structure feature

- Inference is gone. The old `infer-structure.mjs` guessed folders and kinds from today's tree. Now the team writes the rules, and the check is off by default.
- The kind is a team-written glob on the base name (`*.controller.ts`), not a suffix guessed by `lib/kind.mjs`.
- Globs are exact. The old matcher let a pattern without `/` match the last folder name at any depth.
- A missing `allowedTopLevel` means "not checked". The old code flagged every folder.
- `..` paths, `node_modules` and Windows backslash paths are handled by dropping, by git's file list and by normalizing.
- One finding per file, and baseline allowances follow renames.
- Import direction is still not covered.

## Open questions

1. Should `placement[].files` also accept a path glob, not only a base name?
2. Should a placement rule be able to say "must not appear in" (deny list) as well as "allowed in"?

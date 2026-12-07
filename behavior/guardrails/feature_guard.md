# Feature: Guard hook (`guardrails.mjs hook guard`)

Target behavior. REWRITE. The guard is the PreToolUse hook. It asks before an agent edits a protected path, and it denies attempts to skip the git hooks. It is friction, not a security boundary. The real backstops are the CI gate and the protected-change report in the gate (see `feature_green_gate_contract.md`).

Five fixes from the old file are the heart of this rewrite. The guard parses shell commands with a real shell parser instead of regexes. It fails closed on errors. It works with no config. It protects the files that can switch it off. It covers `NotebookEdit` and the bypass flags that the old version missed.

```gherkin
Feature: Guard hook

  Background:
    Given the plugin's hooks.json registers the guard on PreToolUse for "Edit|Write|MultiEdit|NotebookEdit|Bash"
    And the protected paths are the built-in list plus "protected" from guardrails.json (see feature_definition_of_good.md)

  # ---------- Edits ----------

  Scenario Outline: Edit-type tool on a protected path asks
    # Carried from: old feature_guard.md; adds NotebookEdit and settings.local.json
    When Claude calls <tool> on "<path>"
    Then the decision is "ask" with reason "<rel> is a guardrail file. Ask the person before changing it."

    Examples:
      | tool         | path                          | rel                          |
      | Edit         | tsconfig.base.json            | tsconfig.base.json           |
      | Write        | .husky/pre-commit             | .husky/pre-commit            |
      | Edit         | scripts/guardrails/guardrails.mjs | scripts/guardrails/guardrails.mjs |
      | Edit         | .claude/settings.json         | .claude/settings.json        |
      | Edit         | .claude/settings.local.json   | .claude/settings.local.json  |
      | NotebookEdit | .guardrails/baseline.json     | .guardrails/baseline.json    |

  Scenario: MultiEdit checks every target path
    # Carried from: old feature_guard.md
    When Claude calls MultiEdit with several edits
    Then the decision is "ask" if any target path is protected

  Scenario: A guarded key in package.json asks, any other key does not
    # Target: fixes "package.json is not protected"
    Given "package.json" is protected by keys scripts.prepare, scripts.test and eslintConfig
    When Claude edits package.json and the result changes scripts.test
    Then the decision is "ask" and the reason names the key
    When the edit changes only "dependencies"
    Then the guard is silent

  Scenario Outline: Paths outside the repo and unprotected paths are silent
    # Carried from: old feature_guard.md
    When Claude calls Edit on "<path>"
    Then the guard prints nothing and exits 0

    Examples:
      | path                    |
      | src/a.ts                |
      | /tmp/elsewhere.json     |
      | ../sibling/guardrails.json |

  Scenario: Paths are normalized before matching
    # Target: fixes the Windows backslash finding
    Then the guard resolves the path against the project dir, converts it to "/" and matches with picomatch
    And a symlink to a protected file is resolved first

  # ---------- Bash: parsed, not pattern-matched ----------

  Scenario: The command is parsed by a shell parser
    # Target: replaces the regexes; fixes issue 1 and issue 5
    Then the guard parses the command with a shell parser library
    And it walks every simple command, including those after ";", "&&", "||", "|", in "$( )" and in a "bash -c" string
    And a command it cannot parse is treated as a possible bypass and the decision is "ask"

  Scenario Outline: Hook bypass attempts are denied
    # Carried from: old feature_guard.md; adds -n, hooksPath and the other bypass forms
    When Claude calls Bash with "<command>"
    Then the decision is "deny" with reason "Do not bypass the guardrail hooks. Fix the failing check, or ask the person."

    Examples:
      | command                                          |
      | git commit -m x --no-verify                      |
      | git commit -nm x                                 |
      | git commit -n -m x                               |
      | git push --no-verify                             |
      | git -c core.hooksPath=/dev/null commit -m x      |
      | git config core.hooksPath /dev/null              |
      | git config --unset core.hooksPath                |
      | HUSKY=0 git commit -m x                          |
      | export HUSKY=0                                   |
      | env HUSKY=0 git push                             |
      | GIT_CONFIG_COUNT=1 git commit -m x               |
      | git commit --no-gpg-sign --no-verify -m x        |

  Scenario: Short flags are judged per git subcommand
    # Target: new; "-n" means no-verify for commit but dry-run for push
    Then "-n" (alone or inside a group such as -nm) is a bypass for "git commit" only; "--no-verify" is a bypass for commit, push and merge
    And "git push -n" is a dry run and is not denied
    And the guard reads the subcommand from the parsed arguments, after global options such as "-c" and "-C"

  Scenario Outline: Commands that only mention the words are not denied
    # Target: fixes the "git log; npm publish --no-verify" false positive
    When Claude calls Bash with "<command>"
    Then the decision is not "deny"

    Examples:
      | command                              |
      | git log; npm publish --no-verify     |
      | echo "use git commit --no-verify"    |
      | grep -r HUSKY=0 docs                 |

  Scenario Outline: Guardrails commands that change the definition ask
    # Target: fixes "node scripts/guardrails/run.mjs baseline writes protected files with no ask"
    When Claude calls Bash with "<command>"
    Then the decision is "ask" with reason "<reason>"

    Examples:
      | command                                          | reason                                              |
      | node scripts/guardrails/guardrails.mjs baseline  | the baseline accepts today's findings               |
      | node scripts/guardrails/guardrails.mjs install --apply | install changes guardrail files               |
      | node scripts/guardrails/guardrails.mjs uninstall --apply | uninstall removes guardrail files           |
    And "gate", "show" and "doctor" are never asked

  Scenario Outline: Bash writes to protected paths ask
    # Carried from: old feature_guard.md; the path test now uses parsed arguments and redirects
    When Claude calls Bash with "<command>"
    Then the decision is "ask" with reason "<hit> is a guardrail file. Ask the person before changing it."

    Examples:
      | command                                   | hit                |
      | sed -i s/a/b/ tsconfig.json               | tsconfig.json      |
      | sed -E -i s/a/b/ tsconfig.json            | tsconfig.json      |
      | echo x > .husky/pre-commit                | .husky/pre-commit  |
      | echo x 2> tsconfig.json                   | tsconfig.json      |
      | rm -rf scripts/guardrails                 | scripts/guardrails |
      | cp x guardrails.json                      | guardrails.json    |
      | git checkout -- tsconfig.json             | tsconfig.json      |
      | git restore tsconfig.json                 | tsconfig.json      |
      | truncate -s 0 guardrails.json             | guardrails.json    |
      | tee .claude/settings.local.json           | .claude/settings.local.json |

  Scenario: A write is judged from the parsed command, not from any ">" in text
    # Target: fixes the "x=>y" and "--rm" false positives
    Then redirections come from the parser's redirect nodes
    And a command name is a writer only when it is the program name, from a fixed list (sed -i, tee, mv, cp, rm, ln, dd, install, patch, truncate, touch, perl -i, git checkout, git restore, git rm)
    And "--rm" and a ">" inside a quoted string do not count

  Scenario Outline: Interpreters that can write anything ask when they name a protected path
    # Target: fixes "node -e", "python -c" misses
    When Claude calls Bash with "<command>"
    Then the decision is "ask" if the code text or arguments contain a protected path, else silent

    Examples:
      | command                                              |
      | node -e "fs.writeFileSync('guardrails.json','{}')"   |
      | python -c "open('tsconfig.json','w').write('')"      |

  Scenario Outline: Read-only commands are silent
    # Carried from: old feature_guard.md
    When Claude calls Bash with "<command>"
    Then the guard prints nothing

    Examples:
      | command                                    |
      | cat tsconfig.json                          |
      | cat tsconfig.json > /tmp/out               |
      | ls src                                     |

  Scenario: Deny wins over ask
    # Carried from: old feature_guard.md
    When one command both bypasses hooks and writes a protected path
    Then the decision is "deny"

  # ---------- Failure and config ----------

  Scenario Outline: The guard fails closed
    # Target: fixes issue 1 and issue 2 (a bad or missing config turned every rule off)
    Given <state>
    Then the guard still applies the built-in protected paths and the built-in bypass denies
    And the guard adds a one-line notice to the decision reason: "guardrails.json <problem>"

    Examples:
      | state                                |
      | the project has no guardrails.json   |
      | guardrails.json is not valid JSON    |
      | guardrails.json fails the schema     |

  Scenario: An internal error asks, it does not pass
    # Target: fixes "any error prints nothing and the tool call goes on"
    Given the guard throws, or stdin is not JSON
    Then the decision is "ask" with reason "guardrails guard failed: <message>"
    And the exit code is 0

  Scenario: Tools the guard does not watch are silent
    # Carried from: old feature_guard.md
    Given the tool is Read, Glob, Grep or an MCP tool
    Then the guard prints nothing
    And the PreToolUse matcher does not select these tools at all

  Scenario: The guard gives decisions only through JSON on stdout
    # Carried from: old feature_guard.md
    Then the guard exits 0 on every path
    And it uses hookSpecificOutput.permissionDecision "ask" or "deny"

  # ---------- Headless profile ----------

  Scenario: The headless profile applies only when GUARDRAILS_PROFILE is headless
    # Target: OWNER-DECIDED (TARGET.md "Headless profile")
    Given factory starts a headless run with "GUARDRAILS_PROFILE=headless"
    Then the guard applies the "headless" section of guardrails.json to every Bash command, on top of the normal rules
    And when the variable is unset or has any other value, the guard ignores the "headless" section

  Scenario: Normal sessions keep the normal guard rules
    # Target: OWNER-DECIDED
    Given "GUARDRAILS_PROFILE" is not set
    When Claude calls Bash with "git push origin main"
    Then the headless deny does not apply
    And only the normal rules in this file decide (a plain push is not denied)

  Scenario Outline: Every row in cases yields its expected result in headless mode
    # Target: OWNER-DECIDED; these rows are the defaults. The rows in guardrails.json are the ones that run.
    Given "GUARDRAILS_PROFILE" is "headless"
    When Claude calls Bash with "<command>"
    Then the decision is "<result>"

    Examples:
      | command                          | result |
      | git status                       | allow  |
      | git diff HEAD~1                  | allow  |
      | git log --oneline                | allow  |
      | git rev-parse HEAD               | allow  |
      | git add src/a.ts                 | allow  |
      | git commit -m x                  | allow  |
      | node scripts/build.mjs pr        | allow  |
      | node scripts/decision-log.mjs add | allow |
      | git -C x push                    | deny   |
      | git push                         | deny   |
      | git push --force-with-lease      | deny   |
      | git push -f                      | deny   |
      | git clean -fd                    | deny   |
      | git commit -m x --no-verify      | deny   |
      | gh pr merge 12                   | deny   |
      | gh pr create --draft             | deny   |
    And deny beats allow: "git commit -m x --no-verify" matches an allow pattern and is still denied
    And a command that matches no allow pattern is denied
    And the guard answers through hookSpecificOutput.permissionDecision "deny" (an allow is silent, as in a normal session)

  Scenario Outline: A bad headless section fails closed in headless mode
    # Target: OWNER-DECIDED; same rule as "The guard fails closed"
    Given "GUARDRAILS_PROFILE" is "headless" and the "headless" section <state>
    When Claude calls Bash with "git status"
    Then the decision is "deny" with reason "guardrails headless profile <problem>"
    And the built-in protected paths and bypass denies still apply

    Examples:
      | state                                       |
      | is missing                                  |
      | is invalid (fails the schema)               |
      | is in a guardrails.json that is not valid JSON |
    And "doctor" exits 2 for an invalid "headless" section (see feature_hooks_ownership.md)

  Scenario: The guard cannot read a protected file through a rename
    # Target: new; the limit is stated, not hidden
    Given Claude copies a protected file with an unknown program
    Then the guard may miss it
    And the gate reports the changed protected path to the person (see feature_green_gate_contract.md)
```

## Changes from current

- Fixes issue 1 (guard bypasses): `-n`, `-c core.hooksPath`, `git config core.hooksPath`, `git checkout --`, `sed -E -i`, `2>`, `node -e`, `python -c`, `truncate`, `settings.local.json`, `package.json` keys and the baseline command are all covered.
- Fixes issue 5 (imprecise matchers): a shell parser and picomatch replace regexes and the hand-written glob. `git log; npm publish --no-verify` is no longer denied.
- Fixes issue 2 (silent failures): the guard fails closed. A missing or invalid config no longer disables the `--no-verify` deny.
- `NotebookEdit` is added to the matcher.
- The headless profile is new. With `GUARDRAILS_PROFILE=headless` the guard applies the `headless` allow and deny lists, deny first. Normal sessions are unchanged.
- A gate-level report of protected-file changes is the backstop for what the guard cannot see.

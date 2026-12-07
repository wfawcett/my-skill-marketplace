# Behavior specs

These are Gherkin descriptions of the target behavior of three plugins, written as the base for a clean rebuild. The design is in [TARGET.md](TARGET.md). Eval suites and fixtures were left out.

| Folder | Plugin | Feature files | Scenarios |
|---|---|---:|---:|
| [factory/](factory/README.md) | `plugins/factory` | 17 | 180 |
| [build/](build/README.md) | `plugins/engineering-build` | 11 | 200 |
| [guardrails/](guardrails/README.md) | `plugins/guardrails` | 11 | 189 |

**These specs describe the target design in [TARGET.md](TARGET.md).** Read TARGET.md first, including the owner decisions at the end. Each folder has a `CHANGES.md` with the disposition of every old file, every deviation from TARGET.md and the open owner questions. The old count was 49 files and 695 scenarios. The old text is in git history (commit `ae068eb`).

## How to read a feature file

- Each `feature_<slug>.md` covers one feature. A feature is either something the user can do or one self-contained internal mechanism.
- Each scenario has a `# Target:` or `# Carried from:` comment that says whether it is new, fixes an old bug, or keeps old behavior.
- Skills, agents and commands are wired together through their frontmatter, not through imports. The fields that do the wiring are `description` triggers, `tools`/`disallowedTools`, `skills:`, `subagent_type`, Skill tool calls and hook matchers. Each folder has a `feature_invocation_wiring.md` with a mermaid call graph that shows this wiring.

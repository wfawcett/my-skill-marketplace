# my-skill-marketplace

Personal Claude Code plugin marketplace, prototyping a generic engineering
harness (`harness-base` plugin). Public and personal for now — expected to
migrate to an org-owned repo once the harness is further along. See
`docs/harness/README.md` for the design notes behind this.

## Behavior specs

`behavior/` holds Gherkin specs for the target design of three plugins:
`factory`, `engineering-build` and `guardrails`. Start with
`behavior/README.md`, then `behavior/TARGET.md`. They are the base for a clean
rebuild. A copy lives in the `poc-engineering-plugin-marketplace` repo (PR 330).

---
name: audit
description: Check factory board health. A script lists and ranks problems (stuck, old needs-* labels, failed CI, merges by hand, rate limit) and does not flag normal waiting. Use when asked what is stuck or wrong on the board.
argument-hint: "[--json]"
disable-model-invocation: false
allowed-tools: Bash(node *factory.mjs*), Read
---

Run the audit as JSON. It changes nothing.

```
node "${CLAUDE_PLUGIN_ROOT}/scripts/factory.mjs" audit --json
```

Exit 0 means "board is healthy" (an empty list). Exit 1 means findings. Exit 4 means a gh call failed (an `audit-error` finding is in the list).

When there are findings, show the top one only: its kind, card, stage, age and detail. Ask whether to act on it. On yes, print its `suggested_command` exactly as the JSON gives it and run no command that changes a card unless the person says so. Move to the next item only when the person asks. One item per turn.

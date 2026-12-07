---
name: approve
description: Approve the refined spec of a factory card. Clears needs-approval and moves the card from Backlog to Ready. Use when a person says the spec is good.
argument-hint: "<key|n>"
disable-model-invocation: true
allowed-tools: Bash(node *factory.mjs*)
---

Run this one command and show its output. Do nothing else.

```
node "${CLAUDE_PLUGIN_ROOT}/scripts/factory.mjs" approve $ARGUMENTS
```

Exit codes: 0 done, 2 bad arguments or config, 3 a person must act (read the message), 4 a gh call failed.

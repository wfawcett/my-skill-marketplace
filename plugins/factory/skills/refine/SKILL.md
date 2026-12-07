---
name: refine
description: Refine the spec of a Backlog factory card. Runs engineering design with nobody present, posts the design on the issue, and sets needs-approval or needs-input. Use when a person asks to refine a card, or after answering its questions.
argument-hint: "<key|n>"
disable-model-invocation: true
allowed-tools: Bash(node *factory.mjs*)
---

Run this one command and show its output. Do nothing else. It can take up to an hour.

```
node "${CLAUDE_PLUGIN_ROOT}/scripts/factory.mjs" refine $ARGUMENTS
```

Exit codes: 0 refined (needs-approval set), 1 or 4 the run failed (needs-input set with the reason), 3 open questions or a refused precondition, 2 bad arguments or config.

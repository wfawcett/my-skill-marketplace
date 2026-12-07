---
name: merge
description: Squash-merge the PR of a factory card in Review and move the card to Validate. Refuses without approvals and green checks. Notices a PR merged by hand.
argument-hint: "<key|n>"
disable-model-invocation: true
allowed-tools: Bash(node *factory.mjs*)
---

Run this one command and show its output. Do nothing else.

```
node "${CLAUDE_PLUGIN_ROOT}/scripts/factory.mjs" merge $ARGUMENTS
```

Exit codes: 0 merged, 3 refused (read the message), 4 GitHub refused the merge or a write failed, 2 bad arguments or config.

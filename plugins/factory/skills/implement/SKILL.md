---
name: implement
description: Build a Ready factory card. Runs engineering build with nobody present, checks the draft PR once, and moves the card to Review. Use --rebuild for a card already in Review.
argument-hint: "<key|n> [--rebuild]"
disable-model-invocation: true
allowed-tools: Bash(node *factory.mjs*)
---

Run this one command and show its output. Do nothing else. It can take up to two and a half hours.

```
node "${CLAUDE_PLUGIN_ROOT}/scripts/factory.mjs" implement $ARGUMENTS
```

Exit codes: 0 the PR is ready for the driver, 1 or 4 the run failed (needs-input set with the reason), 3 a person must act (read the message), 2 bad arguments or config.

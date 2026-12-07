---
name: validate
description: Validate a merged factory card against the "## Validation" section of its issue. Agentic mode runs an agent, manual mode prints the steps. Pass moves the card to Done, fail files a bug issue.
argument-hint: "<key|n>"
disable-model-invocation: true
allowed-tools: Bash(node *factory.mjs*)
---

Run this one command and show its output.

```
node "${CLAUDE_PLUGIN_ROOT}/scripts/factory.mjs" validate $ARGUMENTS
```

If it exits 3 with "waiting for a result", the steps are printed for the person. Tell them to run the steps and then run one of these themselves, or ask you to run it:

```
node "${CLAUDE_PLUGIN_ROOT}/scripts/factory.mjs" validate $ARGUMENTS --pass
node "${CLAUDE_PLUGIN_ROOT}/scripts/factory.mjs" validate $ARGUMENTS --fail <evidence-file>
```

The evidence file must start with the failed step, then what was seen. Run `--pass` or `--fail` only when the person says which one.

Exit codes: 0 recorded, 3 waiting for a person, 4 a gh call failed, 2 bad arguments or config.

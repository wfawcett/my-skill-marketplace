---
name: review
description: Review the PR of a factory card in Review. A script picks driver or peer mode from the labels. You walk the person through the PR, they decide approve or changes, and a script does every GitHub write.
argument-hint: "<key|n> [--as-driver]"
disable-model-invocation: true
allowed-tools: Bash(node *factory.mjs*), Read, Write
---

Review card `$ARGUMENTS` in three parts. You run no gh command and no label or stage change. Only the script writes.

1. Prepare. It prints JSON with mode, issue, pr, spec_path, build_evidence, human_attention, peer_changes, diff_stat and ranked_files. Stop and show the message if it exits non-zero.

```
node "${CLAUDE_PLUGIN_ROOT}/scripts/factory.mjs" review $ARGUMENTS --prepare
```

2. Walk through the PR with this checklist, in order.
   1. Show `human_attention` first. When it is null, say so and show the warning.
   2. Judge the diff before reading the author's claim. Read the diff (`ranked_files`, highest first) and say what it does. Only then read the PR summary and `build_evidence`.
   3. Take a skeptic stance against the guardrails minimalism ladder. For each new file, function, dependency or abstraction, ask whether a lower rung of the ladder would do. Name each one that fails and give one verdict per item.
   4. For each acceptance criterion in the spec at `spec_path`, show the test the build evidence names. Report a criterion with no test, one line per criterion.
   5. When `peer_changes` is not null, show the peer's comments and give an opinion on each.
   6. End by asking "approve or changes?" and wait.

3. Record the person's answer.
   - Approve: `node "${CLAUDE_PLUGIN_ROOT}/scripts/factory.mjs" review $ARGUMENTS --approve`
   - Changes: write the requested changes (driver: the spec update; peer: the review comments) to the file `changes.md` in the run folder `.tmp/factory/<n>/review/`, then run `node "${CLAUDE_PLUGIN_ROOT}/scripts/factory.mjs" review $ARGUMENTS --changes <that file>`

Exit codes: 0 recorded, 3 refused (wrong stage, wrong person, no label, no evidence block), 2 bad arguments or an empty changes file, 4 a gh call failed.

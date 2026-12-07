---
name: import
description: Import a Jira ticket as a factory card. Reads the ticket through the Atlassian MCP with atlassian-worker:jira-reader, then a script creates the GitHub issue in Backlog.
argument-hint: "<jira-key>"
disable-model-invocation: true
allowed-tools: Bash(node *factory.mjs*), Read, Agent(atlassian-worker:jira-reader)
---

Import Jira ticket `$ARGUMENTS` in three steps. Stop at the first failure and show its message.

1. Check the key and the config. A key that is already imported stops here.

```
node "${CLAUDE_PLUGIN_ROOT}/scripts/factory.mjs" import $ARGUMENTS --check
```

The output is `ok <path>`. Call that path TICKET.

2. Dispatch the `atlassian-worker:jira-reader` agent for `$ARGUMENTS`. Tell it to read the ticket through the Atlassian MCP and write TICKET as JSON:
`{"schema":"jira-ticket/1","status":"ok","key":"<KEY>","summary":"<summary>","description":"<Markdown>","reason":null}`.
It copies the summary and the description without summarising, reordering or dropping a section, converts the description to Markdown and changes no words, and reads and writes nothing else in Jira. When it cannot read the ticket it writes status "unavailable" and a reason ("MCP not connected", "404" or the error). Create the TICKET folder first when it is missing.

3. Create the issue and the board item.

```
node "${CLAUDE_PLUGIN_ROOT}/scripts/factory.mjs" import $ARGUMENTS --ticket TICKET
```

Exit codes: 0 imported, 3 already imported, 4 Jira or the board is not available (nothing imported), 2 bad arguments or config. On exit 4 with "Run: factory.mjs import ... --resume <n>", run that command.

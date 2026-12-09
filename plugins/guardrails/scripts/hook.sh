#!/usr/bin/env bash
# guardrails hook. Reads the hook JSON on stdin.
#   PostToolUse Write|Edit|MultiEdit: run scripts/validate-quick.sh on the touched file.
#   PreToolUse Bash: block git commit/push that skips the git hooks.
# Exit 2 sends stderr back to the agent.
set -uo pipefail

input=$(cat)

# Pull one string field out of the JSON. jq if present, else a rough sed fallback.
field() {
  if command -v jq >/dev/null 2>&1; then
    printf '%s' "$input" | jq -r "$1 // empty"
  else
    printf '%s' "$input" | sed -n "s/.*\"$2\" *: *\"\\([^\"]*\\)\".*/\\1/p" | head -n 1
  fi
}

event=$(field '.hook_event_name' hook_event_name)

if [ "$event" = "PostToolUse" ]; then
  file=$(field '.tool_input.file_path' file_path)
  [ -n "$file" ] && [ -x scripts/validate-quick.sh ] || exit 0
  if ! out=$(scripts/validate-quick.sh --touched "$file" 2>&1); then
    printf 'validate-quick failed for %s:\n%s\n' "$file" "$out" >&2
    exit 2
  fi
elif [ "$event" = "PreToolUse" ]; then
  cmd=$(field '.tool_input.command' command)
  if printf '%s' "$cmd" | grep -Eq 'git +(commit|push).*--no-verify|git +commit.* -[a-zA-Z]*n'; then
    echo "Blocked: do not skip git hooks (--no-verify / -n). Fix the failing check instead." >&2
    exit 2
  fi
fi
exit 0

---
name: build
description: Build from a technical spec with red green tests. Use when asked to build, implement or code an engineering-design.md, to turn a technical spec into a draft PR, or when factory:implement starts a build with --headless. A script gates every step, an implementer agent writes the code, a challenger agent checks minimalism and spec adherence, and the run ends with a draft PR and green CI.
argument-hint: "--worktree <path> --branch <name> --spec <path> --product-spec <path> --run-dir <dir> --issue <n> --key <KEY> --base <branch> [--title <text>] [--headless]"
allowed-tools: Read, Grep, Glob, Agent, Bash(node *build.mjs*), Bash(node *decision-log.mjs*), Bash(git diff *), Bash(git log *), Bash(git status *), Bash(git show *)
---

# build

You run the loop. The driver script decides everything that can be decided by a script. You never judge that a gate passed, never run `git commit`, never edit `tasks.json`, never push, never open a PR, never ask the user a question when `--headless` is set. Any need for a person becomes `ask`, which ends the run `needs-input`.

`DRIVER` is the absolute path `${CLAUDE_PLUGIN_ROOT}/scripts/build.mjs`. `DLOG` is `${CLAUDE_PLUGIN_ROOT}/scripts/decision-log.mjs`. Resolve them to absolute paths once and pass the absolute driver path to every agent prompt. Run the driver as `node DRIVER <command> --run-dir <run-dir> --worktree <path> [--json]`. Exit codes: 0 ok, 1 failed, 2 bad arguments, 3 a person must act, 4 environment. Each exit 1, 3 and 4 has written `run-result.json`.

Stop the whole run and return when a command exits 3 or 4, unless a step below says otherwise. Say what the command printed. Do not retry exit 4.

## 1. Init

`node DRIVER init --spec <spec> --product-spec <product-spec> --branch <branch> --issue <n> --key <KEY> --base <base> --title <title>`

On exit 3, stop. On exit 2, fix the argument. Init is safe to run again after a crash. On a re-run after a person answered, run `node DRIVER answer Q<n> --text "<answer>"` for each answer first, then go on at the first task that is not committed.

## 2. Plan (AI, then plan-check)

Read the spec, the decision log in the run folder, the product spec and the code the spec points at. Write a small-task plan, one behavior per task, and submit it:

`node DRIVER plan-write --stdin` with JSON `{"tasks":[{"id":"T1","title":"...","kind":"feature","acs":["AC-1"],"files":["src/x.mjs","tests/x.test.mjs"],"depends_on":[],"tdd":"required","notes":"src/x.mjs:12"}]}`.

- `kind` is `feature`, `chore`, `fix` or `refactor`. A task with no AC needs a non-feature kind and a `reason` field.
- `files` are exact repo-relative paths, test files included.
- `tdd` is `"required"`. For a task that only changes docs, config or deletes dead code use `"tdd":"exempt","tdd_reason":"docs"` (or `config`, `delete-dead-code`). An exempt task carries no AC.
- `notes` holds `path:line` pointers you found in the code.
- Do not size by a formula and do not split a task only to hit a count.

Then `node DRIVER plan-check`. On exit 1 repair the plan from the listed failures and run `plan-write` and `plan-check` again. The third failed check exits 3: stop.

If the code contradicts a decision row or an AC, run `node DRIVER ask --question "<spec row, code path:line, the clash in one sentence>" --ref "<spec section>"`. It exits 3: stop. Never rule on it yourself.

## 3. Task loop

Repeat:

1. `node DRIVER next --json`. `none left` ends the loop. Exit 3 means a blocked task or an open question: stop.
2. Dispatch the agent with `subagent_type` `engineering-build:implementer`. The prompt holds only: the absolute driver path, the run-dir and worktree, the task object from `next`, the AC rows it proves from `tasks.json`, the decision log path and the spec path. If `next` printed `failure`, add the failure text and the patch path. Add no other context.
3. After the agent returns, run `node DRIVER status`. The task must be `green`. If it is not, treat that as a failed attempt (step 5).
4. `node DRIVER commit <task>`. A failing commit hook exits 1 and leaves the task green: treat it as a failed attempt.
5. Failed attempt: run `node DRIVER discard <task> --reason "<one line from the gate output>"` (it saves the patch first), then go to step 1. The driver counts attempts: the second failure comes back from `next` with `split`. Then plan the smaller pieces and run `node DRIVER plan-write --stdin --replace <task>` with tasks that together carry the same ACs. A piece cannot be split again. The third failure blocks the task and `next` exits 3: stop.

A CI fix task from `ci-wait` has no files yet. Set them with `node DRIVER task-files <task> --file <path>` before you dispatch it.

## 4. Verify and challenge (at most 2 rounds)

1. `node DRIVER verify`. It runs the suite at HEAD, the scope check and the AC trace. Exit 1: read the message, add a task through `plan-write` only if it names a missing behavior, otherwise report and stop with the driver's result.
2. Dispatch `engineering-build:challenger` with: the absolute driver path, run-dir and worktree, the spec path, the product spec path, the decision log path, `<run-dir>/evidence.json`, `<run-dir>/verify.json`, the diff command `git diff <base>...HEAD`, and the guardrails ladder path (the `ladder` section of `guardrails.json`). It must not see the implementation conversation.
3. `node DRIVER challenge-apply`. Block findings become tasks, `ask` findings become open questions, notes create nothing. If it added tasks, return to step 3 (the task loop), then run `verify` again from the start and dispatch the challenger again. After round 2, a remaining block finding exits 3: stop.

## 5. Draft PR

1. Write two fields and submit them: `node DRIVER pr-fields --stdin` with `{"summary":"...","review_first":[{"file":"path","line":12,"why":"one sentence"}]}`. The summary is at most 3 sentences and 400 characters. It names a change a user or caller can see and the reason from the spec or the decision log, and claims nothing that no AC or decision supports. It holds no file path, no task id and no backtick. Review first has at most 5 items, each at a file and line a human must look at (a decision, a risk, an exempt task, a note-level challenge finding).
2. `node DRIVER pr-lint`. Exit 1: fix the fields and run it again.
3. `node DRIVER pr`. It runs the guardrails gate named by `gate.beforeDraftPr`, then pushes and opens the draft PR (or sends a ready PR back to draft). Gate exits 1, 3 and 4 pass through as exits 1, 3 and 4. Do not retry a failing gate.

## 6. CI

`node DRIVER ci-wait`. Exit 0 means CI is green and `run-result.json` says `done`. Exit 1 means a required check failed and a fix task was added (at most 2 rounds): set its files with `task-files`, run the task loop for it, run `verify`, `pr-lint` and `pr` again, then `ci-wait` again. Exit 3 means still red after two rounds. Exit 4 means CI timed out or gh failed: stop.

## Ending

Run `node DRIVER result` and report its status. Factory reads `run-result.json` and the exit code, not your words. In a headless run print nothing but a short status line. Without `--headless` you may show open questions in the session instead of ending `needs-input`.

## Decision log

Only product and technical rulings go in the log, through `node DLOG add --run-dir <dir> --step build --source <spec|engineer|inferred-from-code> --title ... --ruling ... --why ... --cost-if-wrong ... [--ticket-delta ...] [--out-of-repo ...]`. A retry, a split, a retest and the task order are not logged. Never edit the log file.

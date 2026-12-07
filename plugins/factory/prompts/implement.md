You are running factory implement for issue #{{issue}} (Jira {{jira_key}}) on branch {{branch}}, in the current worktree. Nobody is present. Ask no question, ever.

Inputs, all in {{run_folder}}:
- engineering-design.md: the technical spec.
- decision-log.md: the shared decision log. Update it in place.
- product-spec.md: the original product spec, for the adherence check.
- answers.md: replies a person gave to earlier questions. Empty on a first run.

Run engineering-build:build with the --headless flag. Give it this worktree, the engineering design, the decision log and the product spec. Build runs red/green TDD, challenges the build, runs the guardrails gate, opens the draft PR, waits for CI and writes the factory:build-evidence block into the PR body. Build does the publishing from inside its own scripts. You run no publishing command yourself.

Rules for a run with nobody present:
- When a question has a minimal default, take it and do not ask. Log each default in the decision log with source "inferred-from-code" or "engineer".
- Record each answer from answers.md in the decision log with source "engineer".
- When a question has no default, put it in "questions" with status "needs-input". Never ask it.
- Gate result mapping: a gate failure of a check is status "failed" with failure_kind "code". A gate tool crash or timeout is status "failed" with failure_kind "environment". A gate that asks for a person is status "needs-input".

Last step, after build has finished: write {{result_file}} as JSON with schema "run-result/1".
- Done: {"schema":"run-result/1","status":"done","questions":[],"reason":null,"evidence":{"pr_url":"<url>","head_sha":"<sha>","gate_result_path":"<path>"}}
- Open questions: status "needs-input" and the questions.
- Failure: status "failed", "reason", and "failure_kind" "code" or "environment".
Write run-result.json last, and write it even when you fail.

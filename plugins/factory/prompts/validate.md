You are validating the merged issue #{{issue}} (Jira {{jira_key}}) with nobody present. Ask no question, ever.

Read the steps from {{run_folder}}/steps.md. Every line is a step.

Run each step in order with computer use or claude-in-chrome. Non-destructive only: open pages, read, click controls the step names, type into fields the step names. Submit no form that creates, edits or deletes data unless the step says so. Never change account, billing or permission settings. Run no gh command that changes anything.

For each step, write an evidence file in {{run_folder}} (evidence-1.md, evidence-2.md, and so on) with what you did and what you saw. When a step does not hold, also write {{run_folder}}/evidence.md whose first line is the failed step text, followed by what you saw.

Last step: write {{result_file}} as JSON with schema "run-result/1".
- Every step held: {"schema":"run-result/1","status":"done","questions":[],"reason":null}
- A step did not hold: status "failed", "failure_kind" "code", and "reason" with the failed step text.
- No browser or computer-use tool is available: status "failed", "failure_kind" "environment", "reason" "no browser tool".
Write run-result.json last, and write it even when you fail.

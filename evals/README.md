# Agent comprehension evals

A small, cheap check of how well a coding agent answers questions about this codebase.
Used to compare the repo before and after a change to comments or docs.

```bash
node evals/run.mjs --repo <checkout> --label <name> [--reps 3] [--model haiku] [--only id,id]
```

- `tasks.json`: read-only questions. A run passes when the answer matches every `require` group (each group is a list of alternative regexes).
- The agent gets only `Read`, `Grep` and `Glob`, runs headless via `claude -p`, and starts in `--repo`.
- Results go to `evals/results/<label>.json`: pass/fail, turns, tokens and cost per run.
- Evaluate from a clean checkout (`git worktree add --detach <dir> <rev>`) so the agent cannot read stored results.

Limits: 7 tasks, regex grading, one model, and the current tasks all pass, so they only show regressions and cost, not improvement.

---
name: post-merge
description: After a regymin PR is merged, confirm master's own CI is green and report. Use right after any merge into master.
---

# Post-merge check

PR CI does not run everything master's CI does, so look at master's run itself.

1. `git fetch origin && git log --oneline -3 origin/master` to confirm the merge commit.
2. `gh run list --branch master --limit 3` and find the run for that commit.
3. If it is still running: `gh run watch <id>` in the background. Do not poll.
4. Report pass or fail. On failure, show the failing job's log lines and stop; do not start new work.
5. If the merged PR fixed a known-issues item, confirm `docs/known-issues.md` lists it under Fixed with the PR number.
6. Suggest `/clear` before the next task.

---
name: mutation-check
description: Mutation-test a changed function that computes a number or writes to the database. Use after the tests pass and before opening the PR.
---

# Mutation check

For the file and function named in the arguments (or the one just changed):

1. `cp` the source file to the scratchpad as a backup.
2. Break exactly one line (flip a comparison, drop a clause, change a constant, remove a filter) with a short script or `sed -i ''`.
3. Run only the relevant test file: `npx jest --ci <path>`. Quote the path; one path per run.
4. A failing test means the mutation was killed. A passing run means a survivor: write a test that pins that line, then repeat.
5. Restore from the backup and confirm `git diff -- <file>` shows only the intended change.
6. Report a table: mutation, killed or survived, and the test added for each survivor.

Cover at least: each branch condition, each boundary value, and each field written to the database.

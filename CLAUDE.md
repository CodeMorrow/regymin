@AGENTS.md

# Commands

- Typecheck: `npx tsc --noEmit`
- Lint: `npm run lint` (this is `expo lint`)
- All tests: `npx jest --ci`; one timezone: `TZ=Asia/Tokyo npx jest --ci`
- CI runs jest in the default zone, Asia/Tokyo and America/Los_Angeles, plus Pacific/Apia and Pacific/Kiritimati for the date-stepper, linked-day and dates tests. Run date-sensitive changes under more than one.
- Default branch is `main`. Open PRs with `--base main`.

# Scope

iOS only for now. Web and Android leftover files are kept on purpose; do not delete them.

# Workflow rules

- Branch per task. Failing test first, and show it failing. Mutation-test anything that computes a number or writes to the database: back up the file, break one line, run jest, restore, and confirm `git diff` for that file shows only your intended change.
- Every PR gets an independent review before merge: use the `independent-reviewer` agent with a clean brief (see `.claude/agents/independent-reviewer.md`), and tell the user which PRs have one.
- Never merge without the user's explicit "merge PR N into main". Never merge code you wrote on your own review alone. After a merge, check main's CI (`/post-merge`).
- The user decides product trade-offs. Ask with a recommendation; do not assume.
- Add files by name, never `git add -A`. No force-push: resolve conflicts by merging main into the branch.
- No EAS builds or `eas update` publishes unless asked. Publish from up-to-date `main` only (README, Over-the-air updates).
- `docs/handoff.md` and `docs/refactor-plan.md` stay untracked on purpose.

# Where things are

- `docs/known-issues.md` is the source of truth for open work (ranked P1 to P3). Move an item to Fixed, with its PR number, in the same PR that fixes it.
- `docs/device-checklist.md` lists what needs a real device.
- Pure logic lives in `src/lib/` (`calculations.ts` is only a barrel); database code in `src/db/`; all writes go through `serializeWrite`, and reads through `serializeRead` (`src/db/write-queue.ts`).
- `upsertDailyEntry` writes only fields that are `!== undefined`: absent means untouched, null means NULL.

# Shell gotchas

zsh: quote globs (`--include='*.ts'`); use `printf`, not `echo "=== x"`; macOS `sed -i ''`. Do not pass several paths in one unquoted variable to jest.

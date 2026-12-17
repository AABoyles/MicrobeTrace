@AGENTS.md

## Working agreements for Claude

These are standing authorizations from the maintainer. Act on them without asking each time.

- **File what you find.** When you find a real bug or improvement outside the task at hand, search
  the issues (`gh issue list --state all --search "..."`), file it if it isn't there (with evidence
  and one fitting label), and give its number in your summary. Don't fix it in the same change
  unless it blocks the task.
- **Audits file issues.** An audit is read-only: it files an issue per finding and an index issue
  that groups them and suggests an order (like #630). It doesn't change code.
- **Batches.** To work through many issues, follow the `/batch` skill: implementer agents
  (`.claude/agents/implementer.md`) in waves, one themed integration branch, one PR. On a branch
  made for the task, commit and merge agent branches freely.
- **Don't wait idle on slow commands.** Run E2E specs, the full `npm test` and the bundle with
  `run_in_background`, and keep working while they run. Act on the result when you are notified.
- **Ask first** before merging a PR, tagging, releasing, choosing a version number, or force-pushing.
  Pushing a task branch and opening its PR is fine once its tests pass.
- **Releases** follow semver for 0.x: features or removals since the last tag mean a minor bump.
  Check `git log vX.Y.Z..origin/master`, not only the new work. Bump with
  `npm version <minor|patch> --no-git-tag-version`, turn `## Unreleased` into `## X.Y.Z (date)`,
  land it through a PR, then tag the merge commit and run `gh release create` with that section as
  the notes.
- **Module splits:** split where the code calls for it, then raise `shellGzipBytes` in
  `test/size-budget.json` in the same PR and say why. Don't cap a refactor by bytes; the budget
  catches libraries pulled into startup.
- `gh pr edit` fails on this repo (classic Projects). Edit PRs with
  `gh api -X PATCH repos/AABoyles/MicrobeTrace/pulls/<n> -f title=... -F body=@file`.

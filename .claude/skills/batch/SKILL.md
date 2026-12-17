---
name: batch
description: Fix a batch of MicrobeTrace GitHub issues in parallel. Plan waves of implementer agents, merge their branches into one themed integration branch, and open a single PR. Use when asked to work through an audit index issue, a label, or a list of issues.
argument-hint: "<index issue #, label, or issue numbers>"
---

# Batch: many issues, parallel agents, one PR

The input is `$ARGUMENTS`: an index issue (such as an audit's), a label, or issue numbers. The
user has approved the whole procedure by starting it: don't stop to ask between steps. Stop only
for a decision that is really theirs (a breaking change no issue asks for, a version number,
dropping an issue from the batch).

You are the root. Keep your context small: the plan lives on GitHub, agents resolve their own
conflicts, and their reports are short. Don't read agents' diffs in full unless a merge or a test
needs it.

## 1. Plan (written down on GitHub)

1. Read the issues: `gh issue view <n> --comments`, or the index issue's body and the issues it lists.
   Use an Explore agent if finding the code they touch needs a broad search.
2. Group them into work packages, then into waves. A package is one agent's work: related issues
   that touch the same files. Packages in the same wave must not share files. A package that needs
   another's result goes in a later wave. About 3 to 6 packages per wave.
3. Make the integration branch from up-to-date `master`: `git fetch origin && git switch -c
   <theme>-<first>-<last> origin/master` (like `code-quality-612-616`).
4. Post the plan as a comment on the index issue, or on a new tracking issue labelled after the
   theme if there is none. Give the branch, the waves, and for each package its issues and the files
   it owns, as a checklist. Tick items off as branches merge. A later session can resume from the
   comment without this one's context.

## 2. Run each wave

1. Start one `implementer` agent per package, all in one message: `subagent_type: "implementer"`,
   `isolation: "worktree"`, `run_in_background: true`. The agent already knows the setup, the test
   rules and the report form. Its prompt needs only:
   - the issues, and the files or areas it owns (and which belong to others);
   - the integration branch to merge first, and, from wave 2 on, what earlier waves added that it
     will see;
   - any decision already made that it shouldn't reopen.
2. While the agents run, do the work that doesn't depend on them: draft the CHANGELOG and PR body,
   review merged work, plan the next wave. You are notified as each one finishes. Don't poll.
3. As each agent reports, merge its branch: `git merge --no-edit worktree-agent-<id>`. Agents merge
   the integration branch before reporting, so conflicts come only from siblings that landed
   meanwhile. Resolve small ones yourself. For anything larger, send it back to the agent with
   `SendMessage` and the conflicting files.
4. After each merge, run `npm test`, `npm run lint` and `npm run typecheck` in the background, and
   merge the next branch while they run.
5. When a wave is in, tick it off in the plan comment and start the next. Remove the merged
   worktrees and their branches (`git worktree remove <path>`, `git branch -d <branch>`).

## 3. Finish

1. On the integration branch, run in the background: `npm test`, `npm run lint`, `npm run typecheck`,
   and the E2E specs for every area the batch touched (with `@slow` ones only if the batch touched
   what they test). Fix failures, or send them to the agent that owns the area.
2. Check CHANGELOG.md's `## Unreleased` reads as one batch: one line per user-visible change, citing
   its issue. If a startup module was added or split, update `test/size-budget.json` and say why.
3. Push the branch and open one PR to `master`. The subject says what changed for users, ending
   `(Refs #<index>)`. The body has a summary per area, `Fixes #n` for each issue closed, the tests
   run, and anything left open. Edit the PR with `gh api -X PATCH repos/AABoyles/MicrobeTrace/pulls/<n>`
   (`gh pr edit` fails on this repo).
4. Don't merge, tag or release. The user does, or asks.
5. Tell the user, briefly: the PR link, the issues fixed, the issues filed along the way, and
   anything skipped and why.

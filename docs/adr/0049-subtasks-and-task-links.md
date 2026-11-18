# 49. Subtasks and task links

- **Status:** accepted
- **Date:** 2026-11-18
- **In the plan log:** D49 (`docs/ARCHITECTURE_PLAN.md`, section 3)

## Decision

A subtask is an ordinary `Task` with a `parentId` (`onDelete: Cascade`). Nesting is one level: the parent must be in the same project and must not be a subtask, and a task that has subtasks cannot become one. Subtasks appear in lists and on the board like any task; `?parentId=` lists the subtasks of one task. A task carries `subtasks: { done, total }` and `openBlockers`, computed for the ids on the page with one grouped query each.

`TaskLink` is one directed row per fact: `from <type> to` with `BLOCKS`, `DUPLICATES` or `RELATES`. The pair and type are unique, and for `DUPLICATES` and `RELATES` the reverse direction counts as the same fact. Both tasks must be in the same project. `BLOCKS` is refused when it would close a circle: the service walks the tasks that the target blocks and stops at the source. Any project member may add or remove a link, as for any other field of a task. Linking and unlinking are events (`task.linked`, `task.unlinked`) that reach the activity feed and other browsers.

## Alternatives considered and why not

A separate `Subtask` table (a second model with its own status, assignees, comments and permissions to keep in step with `Task`); unlimited nesting (a tree to render, count and keep acyclic); a link stored in both directions (two rows that can disagree); a database trigger for cycles (a hidden rule that is hard to test and to explain); `_count` for progress (Prisma turns it into a GROUP BY over the whole table, see `docs/PERFORMANCE.md`).

## Consequences

- A subtask has everything a task has: status, assignees, comments, priority, due date, and it can be linked.
- Deleting a parent deletes its subtasks and their links; the feed shows one deletion, for the parent.
- "Blocked" counts only blockers that are not done: finishing a blocker unblocks the task without touching the link.
- The cycle check reads one query per level of the chain, which is fine for the chains people write by hand; a project with very long chains would need a recursive query.

## When to revisit

If people want deeper nesting (epics → stories → subtasks), replace `parentId` with a path or a recursive query and decide how progress rolls up. If the link picker has to cover very large projects, give it server-side search instead of the first page of tasks.

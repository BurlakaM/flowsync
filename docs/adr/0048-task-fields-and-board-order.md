# 48. Task fields and board order

- **Status:** accepted
- **Date:** 2026-11-18
- **In the plan log:** D48 (`docs/ARCHITECTURE_PLAN.md`, section 3)

## Decision

`TaskPriority` (`LOW`, `MEDIUM`, `HIGH`, `URGENT`) and `TaskType` (`TASK`, `BUG`, `STORY`) are enums on `Task`. `dueDate` is a whole calendar day: the form sends the last millisecond of the day in UTC and the screen shows the UTC day, so it reads the same everywhere. Board order is `Task.position`, a float with wide gaps: a card dropped between two others gets the midpoint, so `POST /tasks/:id/move` writes one row. Two neighbours closer than 1e-6 trigger one renumbering of that column. A reorder inside a column is announced as `task.moved`, which reaches other browsers over the socket but is not written to the activity feed.

## Alternatives considered and why not

Priority and type as tables (nothing to configure yet; an enum is a column and a filter); a due date as an exact moment (a task due "on the 24th" would turn overdue in the middle of someone's day); integer positions renumbered on every move (a drag would rewrite a whole column); a linked list of `previousId` (two concurrent moves corrupt it); logging every reorder in the feed (a drag is not news).

## Consequences

- Moving a card is one write, guarded by `version` like any other edit: a concurrent change answers 409.
- Existing tasks were backfilled with `position = id * 1024`, so the board kept the creation order.
- A new task, or a task whose status changes through an ordinary update, goes to the bottom of its column.
- "Overdue" is decided in UTC: for someone far from UTC it can flip up to a day away from their local midnight.
- Sorting by due date puts undated tasks last in both directions.

## When to revisit

If people need a time of day or a time zone per project, store a timestamp and the project's zone. If configurable statuses arrive, `position` stays valid per column.

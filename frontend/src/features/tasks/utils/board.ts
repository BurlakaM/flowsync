import { TASK_STATUSES } from '../constants';
import type { Task, TaskStatus } from '../types';

/** Tasks per column, in the order they came from the API. Every status has a column, even an empty one. */
export function groupByStatus(tasks: Task[]): Record<TaskStatus, Task[]> {
  const columns: Record<TaskStatus, Task[]> = {
    TODO: [],
    IN_PROGRESS: [],
    DONE: [],
  };
  for (const task of tasks) columns[task.status].push(task);
  return columns;
}

const asStatus = (id: unknown): TaskStatus | undefined =>
  TASK_STATUSES.find((status) => status === id);

/** Where a dropped card goes: a column and the card it follows (`null` = the top of the column). */
export interface DropTarget {
  status: TaskStatus;
  afterId: number | null;
}

/**
 * Turns "dropped on `overId`" into a place on the board, or null when nothing changes.
 *
 * - On a column: the bottom of that column.
 * - On a card of the same column: the card takes that card's place (after it when moving down, before it when moving up).
 * - On a card of another column: right before that card.
 *
 * `tasks` must be in board order (the API returns them by position).
 */
export function getDropTarget(
  tasks: Task[],
  activeId: number,
  overId: unknown,
): DropTarget | null {
  const active = tasks.find((task) => task.id === activeId);
  if (!active || overId === null || overId === undefined) return null;
  const columns = groupByStatus(tasks);

  const overStatus = asStatus(overId);
  if (overStatus) {
    const others = columns[overStatus].filter((task) => task.id !== activeId);
    const last = others.at(-1);
    // Already the last card of its own column: nothing to do.
    if (
      active.status === overStatus &&
      columns[overStatus].at(-1)?.id === activeId
    ) {
      return null;
    }
    return { status: overStatus, afterId: last?.id ?? null };
  }

  const over = tasks.find((task) => task.id === overId);
  if (!over || over.id === activeId) return null;

  const column = columns[over.status];
  const overIndex = column.findIndex((task) => task.id === over.id);
  const activeIndex = column.findIndex((task) => task.id === activeId);
  const movingDown = active.status === over.status && activeIndex < overIndex;
  const others = column.filter((task) => task.id !== activeId);
  const index = others.findIndex((task) => task.id === over.id);
  // Down: behind the card it was dropped on. Up or from another column: in front of it.
  const afterId = movingDown ? over.id : (others[index - 1]?.id ?? null);

  // Dropped where it already is: right behind the card that is already above it.
  const above = column[activeIndex - 1]?.id ?? null;
  if (active.status === over.status && afterId === above) return null;
  return { status: over.status, afterId };
}

/**
 * The task list after a card was dropped, for the optimistic update: the card changes column and
 * lands after `afterId` (or before the first card of the column when `afterId` is null).
 */
export function applyDrop(
  tasks: Task[],
  activeId: number,
  target: DropTarget,
): Task[] {
  const active = tasks.find((task) => task.id === activeId);
  if (!active) return tasks;
  const moved: Task = { ...active, status: target.status };
  const rest = tasks.filter((task) => task.id !== activeId);

  const insertAt =
    target.afterId === null
      ? rest.findIndex((task) => task.status === target.status)
      : rest.findIndex((task) => task.id === target.afterId) + 1;
  // An empty column (nothing to be before) or an unknown card: the end of the list is as good a place as any.
  const index =
    insertAt === -1 || (target.afterId !== null && insertAt === 0)
      ? rest.length
      : insertAt;
  return [...rest.slice(0, index), moved, ...rest.slice(index)];
}

import type { Task } from '../types';
import { applyDrop, getDropTarget, groupByStatus } from './board';

const task = (id: number, status: Task['status']): Task => ({
  id,
  name: `Task ${id}`,
  description: null,
  status,
  priority: 'MEDIUM',
  type: 'TASK',
  dueDate: null,
  position: id * 1024,
  parentId: null,
  subtasks: { done: 0, total: 0 },
  openBlockers: 0,
  version: 1,
  projectId: 1,
  createdById: 1,
  assignees: [],
  tags: [],
  commentsCount: 0,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
});

const ids = (tasks: Task[]) => tasks.map((item) => item.id);

describe('groupByStatus', () => {
  it('always returns the three columns, keeping the order of the tasks', () => {
    expect(groupByStatus([])).toEqual({ TODO: [], IN_PROGRESS: [], DONE: [] });

    const grouped = groupByStatus([
      task(1, 'DONE'),
      task(2, 'TODO'),
      task(3, 'DONE'),
    ]);

    expect(grouped.DONE.map((item) => item.id)).toEqual([1, 3]);
    expect(grouped.TODO.map((item) => item.id)).toEqual([2]);
    expect(grouped.IN_PROGRESS).toEqual([]);
  });
});

describe('getDropTarget', () => {
  // TODO: 1, 2, 3   IN_PROGRESS: 4   DONE: (empty)
  const tasks = [
    task(1, 'TODO'),
    task(2, 'TODO'),
    task(3, 'TODO'),
    task(4, 'IN_PROGRESS'),
  ];

  it('drops on an empty column: it becomes its only card', () => {
    expect(getDropTarget(tasks, 1, 'DONE')).toEqual({
      status: 'DONE',
      afterId: null,
    });
  });

  it('drops on a column with cards: the bottom of that column', () => {
    expect(getDropTarget(tasks, 1, 'IN_PROGRESS')).toEqual({
      status: 'IN_PROGRESS',
      afterId: 4,
    });
  });

  it('drops on the empty part of its own column: the bottom, unless it is already there', () => {
    expect(getDropTarget(tasks, 1, 'TODO')).toEqual({
      status: 'TODO',
      afterId: 3,
    });
    expect(getDropTarget(tasks, 3, 'TODO')).toBeNull();
  });

  it('moving down inside a column puts the card after the one it was dropped on', () => {
    expect(getDropTarget(tasks, 1, 3)).toEqual({ status: 'TODO', afterId: 3 });
    expect(getDropTarget(tasks, 1, 2)).toEqual({ status: 'TODO', afterId: 2 });
  });

  it('moving up inside a column puts the card in front of the one it was dropped on', () => {
    expect(getDropTarget(tasks, 3, 1)).toEqual({
      status: 'TODO',
      afterId: null,
    });
    expect(getDropTarget(tasks, 3, 2)).toEqual({ status: 'TODO', afterId: 1 });
  });

  it('dropping on a card of another column puts the card in front of it', () => {
    expect(getDropTarget(tasks, 1, 4)).toEqual({
      status: 'IN_PROGRESS',
      afterId: null,
    });
    const crowded = [...tasks, task(5, 'IN_PROGRESS')];
    expect(getDropTarget(crowded, 1, 5)).toEqual({
      status: 'IN_PROGRESS',
      afterId: 4,
    });
  });

  it('returns null for itself, no target or an unknown target', () => {
    expect(getDropTarget(tasks, 2, 2)).toBeNull();
    expect(getDropTarget(tasks, 2, undefined)).toBeNull();
    expect(getDropTarget(tasks, 2, null)).toBeNull();
    expect(getDropTarget(tasks, 2, 'ARCHIVED')).toBeNull();
    expect(getDropTarget(tasks, 2, 99)).toBeNull();
    expect(getDropTarget(tasks, 99, 'DONE')).toBeNull();
  });
});

describe('applyDrop', () => {
  const tasks = [
    task(1, 'TODO'),
    task(2, 'TODO'),
    task(3, 'TODO'),
    task(4, 'IN_PROGRESS'),
  ];

  it('puts the card right after the one it follows', () => {
    expect(ids(applyDrop(tasks, 1, { status: 'TODO', afterId: 3 }))).toEqual([
      2, 3, 1, 4,
    ]);
  });

  it('puts the card in front of the first card of the column when it goes to the top', () => {
    const result = applyDrop(tasks, 3, { status: 'TODO', afterId: null });

    expect(ids(result)).toEqual([3, 1, 2, 4]);
  });

  it('changes the status when the card lands in another column', () => {
    const result = applyDrop(tasks, 1, { status: 'IN_PROGRESS', afterId: 4 });

    expect(groupByStatus(result).IN_PROGRESS.map((item) => item.id)).toEqual([
      4, 1,
    ]);
    expect(groupByStatus(result).TODO.map((item) => item.id)).toEqual([2, 3]);
  });

  it('puts a card at the top of a column that has cards, or into an empty one', () => {
    expect(
      groupByStatus(
        applyDrop(tasks, 1, { status: 'IN_PROGRESS', afterId: null }),
      ).IN_PROGRESS.map((item) => item.id),
    ).toEqual([1, 4]);
    expect(
      groupByStatus(applyDrop(tasks, 1, { status: 'DONE', afterId: null }))
        .DONE,
    ).toHaveLength(1);
  });

  it('does not change the list for an unknown card, and does not mutate its input', () => {
    const before = [...tasks];

    expect(applyDrop(tasks, 99, { status: 'DONE', afterId: null })).toBe(tasks);
    applyDrop(tasks, 1, { status: 'DONE', afterId: null });
    expect(tasks).toEqual(before);
  });
});

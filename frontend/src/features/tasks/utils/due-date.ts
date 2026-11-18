import i18n from '@/i18n';
import type { Task } from '../types';

/**
 * A due date is a calendar day, not a moment: the form picks a day (`2026-12-24`), the API stores it as the
 * last millisecond of that day in UTC, and the screen shows the UTC day again, so it reads the same in every
 * time zone. A task becomes overdue only after the day is over.
 */
export const dueDateFromInput = (day: string): string | null =>
  day ? `${day}T23:59:59.999Z` : null;

/** The day (`YYYY-MM-DD`) of a stored due date, for the date input; empty when there is none. */
export const dueDateToInput = (iso: string | null | undefined): string =>
  iso ? iso.slice(0, 10) : '';

export const formatDueDate = (iso: string): string =>
  new Date(iso).toLocaleDateString(i18n.language, {
    dateStyle: 'medium',
    timeZone: 'UTC',
  });

/** Past its due day and not finished. */
export const isOverdue = (
  task: Pick<Task, 'dueDate' | 'status'>,
  now = Date.now(),
): boolean =>
  task.dueDate !== null &&
  task.status !== 'DONE' &&
  new Date(task.dueDate).getTime() < now;

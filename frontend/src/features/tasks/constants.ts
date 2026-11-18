import { tKey } from '@/i18n/t-key';
import type { LinkKind } from './api/task-links';
import type {
  SortOrder,
  TaskLink,
  TaskPriority,
  TaskSortBy,
  TaskStatus,
  TaskType,
} from './types';

export const TASK_STATUSES: readonly TaskStatus[] = [
  'TODO',
  'IN_PROGRESS',
  'DONE',
];

export const STATUS_LABELS: Record<TaskStatus, string> = {
  TODO: tKey('To do'),
  IN_PROGRESS: tKey('In progress'),
  DONE: tKey('Done'),
};

// Lowest first: the same order the API sorts by.
export const TASK_PRIORITIES: readonly TaskPriority[] = [
  'LOW',
  'MEDIUM',
  'HIGH',
  'URGENT',
];

export const PRIORITY_LABELS: Record<TaskPriority, string> = {
  LOW: tKey('Low'),
  MEDIUM: tKey('Medium'),
  HIGH: tKey('High'),
  URGENT: tKey('Urgent'),
};

export const TASK_TYPES: readonly TaskType[] = ['TASK', 'BUG', 'STORY'];

export const TYPE_LABELS: Record<TaskType, string> = {
  TASK: tKey('Task'),
  BUG: tKey('Bug'),
  STORY: tKey('Story'),
};

/** What a person picks when linking two tasks, from the point of view of the task being edited. */
export const LINK_KIND_LABELS: Record<LinkKind, string> = {
  BLOCKS: tKey('Blocks'),
  BLOCKED_BY: tKey('Is blocked by'),
  DUPLICATES: tKey('Duplicates'),
  RELATES: tKey('Relates to'),
};

const LINK_LABELS: Record<
  TaskLink['type'],
  Record<TaskLink['direction'], string>
> = {
  BLOCKS: { outgoing: tKey('Blocks'), incoming: tKey('Blocked by') },
  DUPLICATES: { outgoing: tKey('Duplicates'), incoming: tKey('Duplicated by') },
  // "Relates to" reads the same from both ends.
  RELATES: { outgoing: tKey('Relates to'), incoming: tKey('Relates to') },
};

/** The word for a link as seen from the task of the page, e.g. "Blocked by". */
export const linkLabel = (
  type: TaskLink['type'],
  direction: TaskLink['direction'],
): string => LINK_LABELS[type][direction];

export const TASKS_PAGE_SIZE = 20;

/** The most tasks one request can return (the API limit): the board shows them all without paging. */
export const BOARD_PAGE_SIZE = 100;

export interface SortOption {
  value: string;
  label: string;
  sortBy: TaskSortBy;
  order: SortOrder;
}

export const SORT_OPTIONS: readonly SortOption[] = [
  {
    value: 'createdAt:desc',
    label: tKey('Newest first'),
    sortBy: 'createdAt',
    order: 'desc',
  },
  {
    value: 'createdAt:asc',
    label: tKey('Oldest first'),
    sortBy: 'createdAt',
    order: 'asc',
  },
  {
    value: 'updatedAt:desc',
    label: tKey('Recently updated'),
    sortBy: 'updatedAt',
    order: 'desc',
  },
  {
    value: 'priority:desc',
    label: tKey('Highest priority'),
    sortBy: 'priority',
    order: 'desc',
  },
  {
    value: 'dueDate:asc',
    label: tKey('Due soonest'),
    sortBy: 'dueDate',
    order: 'asc',
  },
  { value: 'name:asc', label: tKey('Name A–Z'), sortBy: 'name', order: 'asc' },
  {
    value: 'name:desc',
    label: tKey('Name Z–A'),
    sortBy: 'name',
    order: 'desc',
  },
  // Offered only while a search is active (see TaskFiltersBar).
  {
    value: 'relevance:desc',
    label: tKey('Best match'),
    sortBy: 'relevance',
    order: 'desc',
  },
];

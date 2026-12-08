import type { Schemas } from '@/types/api';

export type Task = Schemas['TaskResponseDto'];
export type TaskDetails = Schemas['TaskDetailsDto'];
export type TaskTag = Schemas['TaskTagDto'];
export type Tag = Schemas['TagResponseDto'];
export type TaskStatus = Task['status'];
export type TaskPriority = Task['priority'];
export type TaskType = Task['type'];
export type TaskLink = Schemas['TaskLinkResponseDto'];
export type TaskLinkType = TaskLink['type'];

/** What the task form always sends: every field is set, the API accepts any subset when updating. */
export type TaskInput = Required<
  Pick<
    Schemas['CreateTaskDto'],
    | 'name'
    | 'description'
    | 'status'
    | 'priority'
    | 'type'
    | 'dueDate'
    | 'assigneeIds'
    | 'tagIds'
  >
>;

/** An update names the version it is based on: the API answers 409 when someone saved the task first. */
export type TaskUpdate = Partial<TaskInput> & { version: number };

/** A person a task can be assigned to; the page that composes features supplies them (e.g. project members). */
export interface AssigneeOption {
  id: number;
  name: string;
}

/**
 * `relevance` is only meaningful together with a search. `position` is the order of the board: the board
 * asks for it, but it is not something a person picks, so the URL never carries it.
 */
export type TaskSortBy =
  | 'createdAt'
  | 'updatedAt'
  | 'name'
  | 'priority'
  | 'dueDate'
  | 'position'
  | 'relevance';
export type SortOrder = 'asc' | 'desc';

/** Everything the list of tasks can be narrowed or ordered by; mirrors the query string of the page. */
export interface TaskFilters {
  status?: TaskStatus;
  priority?: TaskPriority;
  type?: TaskType;
  /** Open tasks that are past their due date. */
  overdue?: boolean;
  /** Only the subtasks of this task (used by the task page; the URL never carries it). */
  parentId?: number;
  assigneeId?: number;
  tagId?: number;
  search?: string;
  sortBy: TaskSortBy;
  order: SortOrder;
  page: number;
}

export type AiStatus = Schemas['AiStatusDto'];
export type SubtaskSuggestion = Schemas['SubtaskSuggestionDto'];
export type SubtaskSuggestions = Schemas['SubtaskSuggestionsDto'];
export type NewSubtask = Schemas['NewSubtaskDto'];

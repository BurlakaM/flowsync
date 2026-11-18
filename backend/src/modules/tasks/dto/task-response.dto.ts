import { TaskPriority, TaskStatus, TaskType } from '@prisma/client';
import { UserSummaryDto } from '../../../common/dto/user-summary.dto';
import { PageMetaDto } from '../../../common/pagination/page-meta.dto';

export class TaskTagDto {
  id!: number;
  name!: string;
}

export class TaskParentDto {
  id!: number;
  name!: string;
}

export class TaskProjectDto {
  id!: number;
  name!: string;
}

/** How many subtasks a task has and how many of them are done. */
export class SubtaskProgressDto {
  done!: number;
  total!: number;
}

export class TaskResponseDto {
  id!: number;
  name!: string;
  description!: string | null;
  status!: TaskStatus;
  priority!: TaskPriority;
  type!: TaskType;
  /** Null when the task has no due date. */
  dueDate!: Date | null;
  /** Order inside a board column (ascending). */
  position!: number;
  /** Send it back with every update (optimistic concurrency). */
  version!: number;
  projectId!: number;
  /** Null when the author's account was deleted. */
  createdById!: number | null;
  assignees!: UserSummaryDto[];
  tags!: TaskTagDto[];
  commentsCount!: number;
  /** Null for an ordinary task; the id of the parent for a subtask. */
  parentId!: number | null;
  subtasks!: SubtaskProgressDto;
  /** How many unfinished tasks block this one (a task that blocks it and is not done yet). */
  openBlockers!: number;
  createdAt!: Date;
  updatedAt!: Date;
}

export class TaskDetailsDto extends TaskResponseDto {
  project!: TaskProjectDto;
  /** The task this one is a subtask of. */
  parent!: TaskParentDto | null;
  createdBy!: UserSummaryDto | null;
}

export class TaskPageDto {
  items!: TaskResponseDto[];
  meta!: PageMetaDto;
}

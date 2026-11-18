import { TaskLinkType, TaskStatus } from '@prisma/client';
import { IsEnum, IsInt } from 'class-validator';

export class CreateTaskLinkDto {
  /** The other task; it must be in the same project. */
  @IsInt()
  toTaskId!: number;

  /** "this task <type> the other one": BLOCKS, DUPLICATES or RELATES. */
  @IsEnum(TaskLinkType)
  type!: TaskLinkType;
}

export class LinkedTaskDto {
  id!: number;
  name!: string;
  status!: TaskStatus;
}

export class TaskLinkResponseDto {
  id!: number;
  type!: TaskLinkType;
  /** `outgoing`: the task of the URL is the source ("blocks"); `incoming`: it is the target ("blocked by"). */
  direction!: 'outgoing' | 'incoming';
  /** The task at the other end. */
  task!: LinkedTaskDto;
  createdAt!: Date;
}

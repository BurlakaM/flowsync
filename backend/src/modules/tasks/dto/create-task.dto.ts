import { TaskPriority, TaskStatus, TaskType } from '@prisma/client';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsEnum,
  IsInt,
  IsISO8601,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';
import { Trim } from '../../../common/decorators/transform.decorators';

// The author is taken from the access token and the project from the URL, never from the body.
export class CreateTaskDto {
  @Trim()
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  name!: string;

  @IsOptional()
  @IsString()
  @MaxLength(5000)
  description?: string;

  /** Defaults to TODO. */
  @IsOptional()
  @IsEnum(TaskStatus)
  status?: TaskStatus;

  /** Defaults to MEDIUM. */
  @IsOptional()
  @IsEnum(TaskPriority)
  priority?: TaskPriority;

  /** Defaults to TASK. */
  @IsOptional()
  @IsEnum(TaskType)
  type?: TaskType;

  /** An ISO 8601 date or date-time. On update, `null` clears the due date. */
  @IsOptional()
  @IsISO8601()
  dueDate?: string | null;

  /**
   * Makes the task a subtask of this one (same project; subtasks nest one level only). On update, `null`
   * turns a subtask back into an ordinary task.
   */
  @IsOptional()
  @IsInt()
  parentId?: number | null;

  /** User ids; every assignee must be the owner or a member of the project. */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @ArrayUnique()
  @IsInt({ each: true })
  assigneeIds?: number[];

  /** Tag ids; every tag must belong to the same project. */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @ArrayUnique()
  @IsInt({ each: true })
  tagIds?: number[];
}

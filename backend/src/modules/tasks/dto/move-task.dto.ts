import { TaskStatus } from '@prisma/client';
import { IsEnum, IsInt, IsOptional, Min } from 'class-validator';

/** Puts a task at a place on the board: a column (status) and a position inside it. */
export class MoveTaskDto {
  /** The version the client based the move on (optimistic concurrency, like an update). */
  @IsInt()
  @Min(1)
  version!: number;

  /** The target column. Defaults to the task's current status. */
  @IsOptional()
  @IsEnum(TaskStatus)
  status?: TaskStatus;

  /** Place the task right after this task of the target column; `null` or omitted puts it at the top. */
  @IsOptional()
  @IsInt()
  afterId?: number | null;
}

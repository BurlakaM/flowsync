import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { subject } from '@casl/ability';
import { Prisma, TaskLinkType } from '@prisma/client';
import { authorize } from '../../common/casl/authorize';
import { DomainEventsService } from '../../common/events/domain-events.service';
import { PrismaService } from '../../database/prisma.service';
import { ProjectsService } from '../projects/projects.service';
import { CreateTaskLinkDto, TaskLinkResponseDto } from './dto/task-link.dto';
import { TasksService } from './tasks.service';

const linkSelect = {
  id: true,
  type: true,
  fromTaskId: true,
  toTaskId: true,
  createdAt: true,
  from: { select: { id: true, name: true, status: true } },
  to: { select: { id: true, name: true, status: true } },
} satisfies Prisma.TaskLinkSelect;

type LinkRow = Prisma.TaskLinkGetPayload<{ select: typeof linkSelect }>;

/** The link as seen from the task `taskId`: the task at the other end and which way the link points. */
function toResponse(link: LinkRow, taskId: number): TaskLinkResponseDto {
  const outgoing = link.fromTaskId === taskId;
  return {
    id: link.id,
    type: link.type,
    direction: outgoing ? 'outgoing' : 'incoming',
    task: outgoing ? link.to : link.from,
    createdAt: link.createdAt,
  };
}

/** Links between tasks of one project: "blocks", "duplicates", "relates to". */
@Injectable()
export class TaskLinksService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly projects: ProjectsService,
    private readonly tasks: TasksService,
    private readonly events: DomainEventsService,
  ) {}

  async list(userId: number, taskId: number): Promise<TaskLinkResponseDto[]> {
    await this.tasks.assertTaskAccess(userId, taskId);
    const links = await this.prisma.taskLink.findMany({
      where: { OR: [{ fromTaskId: taskId }, { toTaskId: taskId }] },
      select: linkSelect,
      orderBy: { id: 'asc' },
    });
    return links.map((link) => toResponse(link, taskId));
  }

  async create(
    userId: number,
    taskId: number,
    dto: CreateTaskLinkDto,
  ): Promise<TaskLinkResponseDto> {
    const task = await this.tasks.assertTaskAccess(userId, taskId);
    authorize(
      userId,
      task.project,
      'update',
      subject('Task', { createdById: task.createdById }),
      'You cannot change the links of this task',
    );
    if (dto.toTaskId === taskId) {
      throw new BadRequestException('A task cannot be linked to itself');
    }
    const other = await this.prisma.task.findFirst({
      where: { id: dto.toTaskId, projectId: task.projectId },
      select: { id: true, name: true },
    });
    // A task of another project is "not found" for the same reason it is everywhere else: it may not be visible.
    if (!other) {
      throw new BadRequestException(
        'Tasks can only be linked to tasks of the same project',
      );
    }

    await this.assertNotLinkedYet(taskId, dto);
    if (dto.type === TaskLinkType.BLOCKS) {
      await this.assertNoBlockingCycle(taskId, dto.toTaskId);
    }

    const link = await this.events.transact(async (tx, emit) => {
      const created = await tx.taskLink.create({
        data: {
          fromTaskId: taskId,
          toTaskId: dto.toTaskId,
          type: dto.type,
          createdById: userId,
        },
        select: linkSelect,
      });
      emit({
        type: 'task.linked',
        actorId: userId,
        projectId: task.projectId,
        entityType: 'Task',
        entityId: taskId,
        data: {
          name: task.name,
          link: dto.type,
          other: { id: other.id, name: other.name },
        },
      });
      return created;
    });
    return toResponse(link, taskId);
  }

  async remove(userId: number, linkId: number): Promise<void> {
    const link = await this.prisma.taskLink.findFirst({
      where: {
        id: linkId,
        from: { project: this.projects.accessFilter(userId) },
      },
      select: {
        id: true,
        type: true,
        from: {
          select: {
            id: true,
            name: true,
            projectId: true,
            createdById: true,
            project: { select: { ownerId: true } },
          },
        },
        to: { select: { id: true, name: true } },
      },
    });
    if (!link) throw new NotFoundException('Link not found');
    authorize(
      userId,
      link.from.project,
      'update',
      subject('Task', { createdById: link.from.createdById }),
      'You cannot change the links of this task',
    );
    await this.events.transact(async (tx, emit) => {
      await tx.taskLink.delete({ where: { id: linkId } });
      emit({
        type: 'task.unlinked',
        actorId: userId,
        projectId: link.from.projectId,
        entityType: 'Task',
        entityId: link.from.id,
        data: {
          name: link.from.name,
          link: link.type,
          other: { id: link.to.id, name: link.to.name },
        },
      });
    });
  }

  /**
   * One link per pair and type, whichever task it was made from: "A duplicates B" next to "B duplicates A"
   * (or "A relates to B" next to "B relates to A") says the same thing twice.
   */
  private async assertNotLinkedYet(
    taskId: number,
    dto: CreateTaskLinkDto,
  ): Promise<void> {
    const existing = await this.prisma.taskLink.findFirst({
      where: {
        type: dto.type,
        OR: [
          { fromTaskId: taskId, toTaskId: dto.toTaskId },
          // The other direction is the same fact for these types; for BLOCKS it is a cycle, reported below.
          ...(dto.type === TaskLinkType.BLOCKS
            ? []
            : [{ fromTaskId: dto.toTaskId, toTaskId: taskId }]),
        ],
      },
      select: { id: true },
    });
    if (existing) {
      throw new ConflictException('These tasks are already linked this way');
    }
  }

  /**
   * "A blocks B" is refused when B already blocks A, directly or through other tasks (B blocks C, C blocks A):
   * none of them could ever be started. The blockers of A are walked back until the walk ends or reaches B.
   */
  private async assertNoBlockingCycle(
    fromTaskId: number,
    toTaskId: number,
  ): Promise<void> {
    const seen = new Set<number>([toTaskId]);
    let frontier = [toTaskId];
    while (frontier.length > 0) {
      const edges = await this.prisma.taskLink.findMany({
        where: { type: TaskLinkType.BLOCKS, fromTaskId: { in: frontier } },
        select: { toTaskId: true },
      });
      const next: number[] = [];
      for (const { toTaskId: reached } of edges) {
        if (reached === fromTaskId) {
          throw new BadRequestException(
            'This link would make tasks block each other in a circle',
          );
        }
        if (!seen.has(reached)) {
          seen.add(reached);
          next.push(reached);
        }
      }
      frontier = next;
    }
  }
}

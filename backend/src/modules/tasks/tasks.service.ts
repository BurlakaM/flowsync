import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { subject } from '@casl/ability';
import { Prisma, TaskLinkType, TaskStatus } from '@prisma/client';
import { authorize } from '../../common/casl/authorize';
import {
  paginationArgs,
  toPage,
  type Page,
} from '../../common/pagination/paginate';
import type { DomainEvent } from '../../common/events/domain-event';
import {
  DomainEventsService,
  type EmitEvent,
} from '../../common/events/domain-events.service';
import { PrismaService } from '../../database/prisma.service';
import { ProjectsService } from '../projects/projects.service';
import { TasksSearchService } from './tasks-search.service';
import { CreateSubtasksDto } from './dto/create-subtasks.dto';
import { CreateTaskDto } from './dto/create-task.dto';
import { MoveTaskDto } from './dto/move-task.dto';
import { QueryTasksDto } from './dto/query-tasks.dto';
import { TaskDetailsDto, TaskResponseDto } from './dto/task-response.dto';
import { UpdateTaskDto } from './dto/update-task.dto';

const taskSelect = {
  id: true,
  name: true,
  description: true,
  status: true,
  priority: true,
  type: true,
  dueDate: true,
  position: true,
  version: true,
  projectId: true,
  createdById: true,
  parentId: true,
  createdAt: true,
  updatedAt: true,
  assignees: {
    select: { user: { select: { id: true, name: true } } },
    orderBy: { createdAt: 'asc' },
  },
  tags: { select: { id: true, name: true }, orderBy: { name: 'asc' } },
  // No `_count: { comments }` here on purpose: Prisma turns it into a join with a GROUP BY over the WHOLE
  // comments table, which costs the same whether one task or twenty are listed (see docs/PERFORMANCE.md).
  // The counts are asked for separately, for the ids on the page only (`withCounts`).
} satisfies Prisma.TaskSelect;

const taskDetailsSelect = {
  ...taskSelect,
  project: { select: { id: true, name: true } },
  parent: { select: { id: true, name: true } },
  createdBy: { select: { id: true, name: true } },
} satisfies Prisma.TaskSelect;

type TaskRow = Prisma.TaskGetPayload<{ select: typeof taskSelect }>;
type TaskDetailsRow = Prisma.TaskGetPayload<{
  select: typeof taskDetailsSelect;
}>;
/** What is counted for the tasks of a page, with grouped queries limited to their ids (see `withCounts`). */
type Counted<T> = T & {
  commentsCount: number;
  subtasks: { done: number; total: number };
  openBlockers: number;
};

const NO_COUNTS = {
  commentsCount: 0,
  subtasks: { done: 0, total: 0 },
  openBlockers: 0,
};

/** The gap between neighbours on a board: wide enough that many moves fit before a column needs renumbering. */
const POSITION_STEP = 1024;
/** Below this gap two neighbours are about to collide in floating point, so the column is renumbered first. */
const MIN_POSITION_GAP = 1e-6;

/** How many existing tasks a similarity search returns. */
const SIMILAR_LIMIT = 10;

/** `undefined` leaves the due date alone, `null` clears it. */
function toDueDate(value: string | null | undefined): Date | null | undefined {
  return value === undefined || value === null ? value : new Date(value);
}

function toResponse(task: Counted<TaskRow>): TaskResponseDto {
  const { assignees, ...fields } = task;
  return {
    ...fields,
    assignees: assignees.map((assignee) => assignee.user),
  };
}

function toDetails(task: Counted<TaskDetailsRow>): TaskDetailsDto {
  const { project, parent, createdBy, ...row } = task;
  return { ...toResponse(row), project, parent, createdBy };
}

@Injectable()
export class TasksService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly projects: ProjectsService,
    private readonly search: TasksSearchService,
    private readonly events: DomainEventsService,
  ) {}

  /**
   * Tasks of the projects the user can see. `projectId` (from the URL) narrows the list to one
   * project and makes a foreign project a 404 instead of an empty page.
   */
  async list(
    userId: number,
    query: QueryTasksDto,
    projectId?: number,
  ): Promise<Page<TaskResponseDto>> {
    if (projectId !== undefined) {
      await this.projects.assertAccess(userId, projectId);
    }
    const scopeProjectId = projectId ?? query.projectId;

    const where: Prisma.TaskWhereInput = {
      project: this.projects.accessFilter(userId),
      ...(scopeProjectId !== undefined && { projectId: scopeProjectId }),
      ...(query.status && { status: query.status }),
      ...(query.priority && { priority: query.priority }),
      ...(query.type && { type: query.type }),
      ...(query.parentId !== undefined && { parentId: query.parentId }),
      ...(query.overdue && {
        dueDate: { lt: new Date() },
        status: { not: TaskStatus.DONE },
      }),
      ...(query.assigneeId !== undefined && {
        assignees: { some: { userId: query.assigneeId } },
      }),
      ...(query.tagId !== undefined && {
        tags: { some: { id: query.tagId } },
      }),
    };

    // The search runs first and narrows the list to the matching ids; access and the other
    // filters still apply to them, so a search can never reveal a task of a foreign project.
    const rankedIds = query.search
      ? await this.search.rankedIds(
          query.search,
          // The projects the user may see, by the one rule in ProjectsService: the search then ranks and cuts
          // the top matches among tasks the user can read, not among everyone's.
          scopeProjectId !== undefined
            ? [scopeProjectId]
            : await this.projects.accessibleIds(userId),
        )
      : undefined;
    if (rankedIds) where.id = { in: rankedIds };

    if (rankedIds && query.sortBy === 'relevance') {
      return this.listByRelevance(where, rankedIds, query);
    }

    // Without a search there is nothing to rank: "relevance" then means the default order.
    const sortField = query.sortBy === 'relevance' ? 'createdAt' : query.sortBy;
    // sortField is validated against TASK_SORT_FIELDS, so the computed key is always a real column.
    const sort = (
      sortField === 'dueDate'
        ? // Tasks without a due date go last in either direction: they are never "the most urgent".
          { dueDate: { sort: query.order, nulls: 'last' } }
        : { [sortField]: query.order }
    ) as Prisma.TaskOrderByWithRelationInput;

    const [tasks, total] = await Promise.all([
      this.prisma.task.findMany({
        where,
        select: taskSelect,
        orderBy: [sort, { id: 'desc' }],
        ...paginationArgs(query),
      }),
      this.prisma.task.count({ where }),
    ]);
    return toPage((await this.withCounts(tasks)).map(toResponse), total, query);
  }

  /**
   * Adds to the given tasks the number of comments, the progress of their subtasks and the number of open
   * blockers. Each is ONE grouped query limited to their ids (never `_count`, which Prisma turns into a GROUP BY over
   * the whole table): the indexes on comments(task_id, id), tasks(parent_id) and task_links(to_task_id, type)
   * answer them without reading anything else.
   */
  private async withCounts<T extends { id: number }>(
    rows: T[],
  ): Promise<Counted<T>[]> {
    if (rows.length === 0) return [];
    const ids = rows.map((row) => row.id);
    const [comments, subtasks, blockers] = await Promise.all([
      this.prisma.comment.groupBy({
        by: ['taskId'],
        where: { taskId: { in: ids } },
        _count: { _all: true },
      }),
      this.prisma.task.groupBy({
        by: ['parentId', 'status'],
        where: { parentId: { in: ids } },
        _count: { _all: true },
      }),
      this.prisma.taskLink.groupBy({
        by: ['toTaskId'],
        where: {
          toTaskId: { in: ids },
          type: TaskLinkType.BLOCKS,
          from: { status: { not: TaskStatus.DONE } },
        },
        _count: { _all: true },
      }),
    ]);
    const commentCounts = new Map(
      comments.map((group) => [group.taskId, group._count._all]),
    );
    const progress = new Map<number, { done: number; total: number }>();
    for (const group of subtasks) {
      if (group.parentId === null) continue;
      const entry = progress.get(group.parentId) ?? { done: 0, total: 0 };
      entry.total += group._count._all;
      if (group.status === TaskStatus.DONE) entry.done += group._count._all;
      progress.set(group.parentId, entry);
    }
    const blockerCounts = new Map(
      blockers.map((group) => [group.toTaskId, group._count._all]),
    );
    return rows.map((row) => ({
      ...row,
      commentsCount: commentCounts.get(row.id) ?? 0,
      subtasks: progress.get(row.id) ?? { done: 0, total: 0 },
      openBlockers: blockerCounts.get(row.id) ?? 0,
    }));
  }

  /** Best match first: the order comes from the search, so the page is cut from the ranked ids. */
  private async listByRelevance(
    where: Prisma.TaskWhereInput,
    rankedIds: number[],
    query: QueryTasksDto,
  ): Promise<Page<TaskResponseDto>> {
    const visible = await this.prisma.task.findMany({
      where,
      select: { id: true },
    });
    const visibleIds = new Set(visible.map((task) => task.id));
    const ordered = rankedIds.filter((id) => visibleIds.has(id));
    const { skip, take } = paginationArgs(query);
    const pageIds = ordered.slice(skip, skip + take);

    const rows = await this.prisma.task.findMany({
      where: { id: { in: pageIds } },
      select: taskSelect,
    });
    const byId = new Map(
      (await this.withCounts(rows)).map((row) => [row.id, row]),
    );
    const items = pageIds.flatMap((id) => {
      const row = byId.get(id);
      return row ? [toResponse(row)] : [];
    });
    return toPage(items, ordered.length, query);
  }

  async create(
    userId: number,
    projectId: number,
    dto: CreateTaskDto,
  ): Promise<TaskDetailsDto> {
    await this.projects.assertAccess(userId, projectId);
    await this.assertAssigneesAreMembers(projectId, dto.assigneeIds);
    await this.assertTagsBelongToProject(projectId, dto.tagIds);
    if (dto.parentId) await this.assertCanBeSubtask(projectId, dto.parentId);

    const task = await this.events.transact(async (tx, emit) => {
      const status = dto.status ?? TaskStatus.TODO;
      const created = await tx.task.create({
        data: {
          name: dto.name,
          description: dto.description,
          status,
          priority: dto.priority,
          type: dto.type,
          dueDate: toDueDate(dto.dueDate),
          // A new task goes to the bottom of its column.
          position: await this.endPosition(tx, projectId, status),
          project: { connect: { id: projectId } },
          createdBy: { connect: { id: userId } },
          ...(dto.parentId && { parent: { connect: { id: dto.parentId } } }),
          ...(dto.assigneeIds?.length && {
            assignees: {
              create: dto.assigneeIds.map((assigneeId) => ({
                userId: assigneeId,
              })),
            },
          }),
          ...(dto.tagIds?.length && {
            tags: { connect: dto.tagIds.map((id) => ({ id })) },
          }),
        },
        select: taskDetailsSelect,
      });
      emit({
        type: 'task.created',
        actorId: userId,
        projectId,
        entityType: 'Task',
        entityId: created.id,
        data: {
          name: created.name,
          status: created.status,
          priority: created.priority,
          ...(created.parentId !== null && { parentId: created.parentId }),
          assigneeIds: created.assignees.map((assignee) => assignee.user.id),
        },
      });
      return created;
    });
    // A task that was just made has no comments, subtasks or blockers yet.
    return toDetails({ ...task, ...NO_COUNTS });
  }

  /**
   * Adds several subtasks at once: all of them or none. The author is the caller and everything else is the
   * default of an ordinary new task.
   */
  async createSubtasks(
    userId: number,
    parentId: number,
    dto: CreateSubtasksDto,
  ): Promise<TaskResponseDto[]> {
    const { projectId } = await this.assertTaskAccess(userId, parentId);
    await this.assertCanBeSubtask(projectId, parentId);

    const tasks = await this.events.transact(async (tx, emit) => {
      const first = await this.endPosition(tx, projectId, TaskStatus.TODO);
      const created: TaskRow[] = [];
      // One by one: the order of the list is the order on the board.
      for (const [index, item] of dto.items.entries()) {
        const task = await tx.task.create({
          data: {
            name: item.name,
            description: item.description,
            priority: item.priority,
            position: first + index * POSITION_STEP,
            project: { connect: { id: projectId } },
            createdBy: { connect: { id: userId } },
            parent: { connect: { id: parentId } },
          },
          select: taskSelect,
        });
        emit({
          type: 'task.created',
          actorId: userId,
          projectId,
          entityType: 'Task',
          entityId: task.id,
          data: {
            name: task.name,
            status: task.status,
            priority: task.priority,
            parentId,
            assigneeIds: [],
          },
        });
        created.push(task);
      }
      return created;
    });
    return tasks.map((task) => toResponse({ ...task, ...NO_COUNTS }));
  }

  /**
   * For other modules (AI suggestions): a task that may get subtasks, and the names of those it has.
   */
  async subtaskContext(userId: number, id: number) {
    const task = await this.assertTaskAccess(userId, id);
    if (task.parentId !== null) {
      throw new BadRequestException('A subtask cannot have subtasks');
    }
    const subtasks = await this.prisma.task.findMany({
      where: { parentId: id },
      select: { name: true },
      orderBy: { position: 'asc' },
      take: 50,
    });
    return { task, subtaskNames: subtasks.map((subtask) => subtask.name) };
  }

  /**
   * Tasks of ONE project that match the words, best first. The caller has already checked that the user
   * may see this project.
   */
  async findSimilar(
    projectId: number,
    query: string,
  ): Promise<{ name: string; status: TaskStatus }[]> {
    const ids = (await this.search.rankedIds(query, [projectId])).slice(
      0,
      SIMILAR_LIMIT,
    );
    if (ids.length === 0) return [];
    const tasks = await this.prisma.task.findMany({
      where: { id: { in: ids }, projectId },
      select: { id: true, name: true, status: true },
    });
    return tasks
      .sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id))
      .map(({ name, status }) => ({ name, status }));
  }

  async get(userId: number, id: number): Promise<TaskDetailsDto> {
    const task = await this.prisma.task.findFirst({
      where: { id, project: this.projects.accessFilter(userId) },
      select: taskDetailsSelect,
    });
    if (!task) throw new NotFoundException('Task not found');
    return toDetails((await this.withCounts([task]))[0]);
  }

  async update(
    userId: number,
    id: number,
    dto: UpdateTaskDto,
  ): Promise<TaskDetailsDto> {
    const before = await this.assertTaskAccess(userId, id);
    const { projectId } = before;
    await this.assertAssigneesAreMembers(projectId, dto.assigneeIds);
    await this.assertTagsBelongToProject(projectId, dto.tagIds);
    if (dto.parentId) {
      await this.assertCanBeSubtask(projectId, dto.parentId, id);
    }

    const task = await this.updateIfCurrent(id, async (tx, emit) => {
      // The check and the write are one statement: two concurrent updates cannot both win.
      const updated = await tx.task.update({
        where: { id, version: dto.version },
        data: {
          name: dto.name,
          description: dto.description,
          status: dto.status,
          priority: dto.priority,
          type: dto.type,
          dueDate: toDueDate(dto.dueDate),
          ...(dto.parentId !== undefined && {
            parent:
              dto.parentId === null
                ? { disconnect: true }
                : { connect: { id: dto.parentId } },
          }),
          // Changing the column through an update puts the task at the bottom of the new one.
          ...(dto.status !== undefined &&
            dto.status !== before.status && {
              position: await this.endPosition(tx, projectId, dto.status),
            }),
          version: { increment: 1 },
          // When sent, the lists replace the current ones (the whole update is one transaction).
          ...(dto.assigneeIds !== undefined && {
            assignees: {
              deleteMany: {},
              create: dto.assigneeIds.map((assigneeId) => ({
                userId: assigneeId,
              })),
            },
          }),
          ...(dto.tagIds !== undefined && {
            tags: { set: dto.tagIds.map((tagId) => ({ id: tagId })) },
          }),
        },
        select: taskDetailsSelect,
      });
      emit(this.updatedEvent(userId, before, updated));
      return updated;
    });
    return toDetails((await this.withCounts([task]))[0]);
  }

  /**
   * Runs the update and turns "nothing matched" into the right error: the task is gone (404) or
   * somebody saved it first (409). The lookup happens after the failed transaction, not inside it.
   */
  private async updateIfCurrent(
    id: number,
    work: (
      tx: Prisma.TransactionClient,
      emit: EmitEvent,
    ) => Promise<TaskDetailsRow>,
  ): Promise<TaskDetailsRow> {
    try {
      return await this.events.transact(work);
    } catch (error) {
      if (
        !(error instanceof Prisma.PrismaClientKnownRequestError) ||
        error.code !== 'P2025'
      ) {
        throw error;
      }
      const current = await this.prisma.task.findUnique({
        where: { id },
        select: { version: true },
      });
      if (!current) throw new NotFoundException('Task not found');
      throw new ConflictException(
        'The task was changed by someone else. Review the latest version and apply your change again',
      );
    }
  }

  /**
   * Drops a card at a place on the board: a column and the task it goes after. Only the moved row is
   * written (its position lies between its new neighbours), so a drag never touches the rest of the column.
   */
  async move(
    userId: number,
    id: number,
    dto: MoveTaskDto,
  ): Promise<TaskDetailsDto> {
    const before = await this.assertTaskAccess(userId, id);
    const status = dto.status ?? before.status;
    if (dto.afterId === id) {
      throw new BadRequestException('A task cannot be placed after itself');
    }

    const task = await this.updateIfCurrent(id, async (tx, emit) => {
      const position = await this.positionAfter(
        tx,
        before.projectId,
        status,
        id,
        dto.afterId ?? null,
      );
      const updated = await tx.task.update({
        where: { id, version: dto.version },
        data: { status, position, version: { increment: 1 } },
        select: taskDetailsSelect,
      });
      emit(
        before.status === status
          ? // Reordering inside a column is not news for the activity feed; it only has to reach other browsers.
            {
              type: 'task.moved',
              actorId: userId,
              projectId: before.projectId,
              entityType: 'Task',
              entityId: id,
              data: { name: updated.name },
            }
          : this.updatedEvent(userId, before, updated),
      );
      return updated;
    });
    return toDetails((await this.withCounts([task]))[0]);
  }

  /** The bottom of a column: one step below its last task. */
  private async endPosition(
    tx: Prisma.TransactionClient,
    projectId: number,
    status: TaskStatus,
  ): Promise<number> {
    const last = await tx.task.aggregate({
      where: { projectId, status },
      _max: { position: true },
    });
    return (last._max.position ?? 0) + POSITION_STEP;
  }

  /**
   * A position for the task `id` right after `afterId` in the column (`null` = the top): halfway between
   * the two neighbours. When the gap has shrunk too far the column is renumbered once and the position recomputed.
   */
  private async positionAfter(
    tx: Prisma.TransactionClient,
    projectId: number,
    status: TaskStatus,
    id: number,
    afterId: number | null,
  ): Promise<number> {
    const column = { projectId, status, id: { not: id } };
    if (afterId === null) {
      const first = await tx.task.findFirst({
        where: column,
        orderBy: [{ position: 'asc' }, { id: 'asc' }],
        select: { position: true },
      });
      return first ? first.position - POSITION_STEP : POSITION_STEP;
    }
    for (let attempt = 0; attempt < 2; attempt++) {
      const after = await tx.task.findFirst({
        where: { ...column, id: afterId },
        select: { position: true },
      });
      if (!after) {
        throw new BadRequestException(
          'The task to place after is not in the target column',
        );
      }
      const following = await tx.task.findFirst({
        where: { ...column, position: { gt: after.position } },
        orderBy: [{ position: 'asc' }, { id: 'asc' }],
        select: { position: true },
      });
      if (!following) return after.position + POSITION_STEP;
      if (following.position - after.position > MIN_POSITION_GAP) {
        return (after.position + following.position) / 2;
      }
      await this.renumber(tx, projectId, status);
    }
    throw new ConflictException('The column could not be reordered, try again');
  }

  /** Spreads a column's tasks evenly again, keeping their order. */
  private async renumber(
    tx: Prisma.TransactionClient,
    projectId: number,
    status: TaskStatus,
  ): Promise<void> {
    const tasks = await tx.task.findMany({
      where: { projectId, status },
      orderBy: [{ position: 'asc' }, { id: 'asc' }],
      select: { id: true },
    });
    for (const [index, task] of tasks.entries()) {
      await tx.task.update({
        where: { id: task.id },
        data: { position: (index + 1) * POSITION_STEP },
      });
    }
  }

  /** Only the author or the project owner may delete a task. */
  async remove(userId: number, id: number): Promise<void> {
    const task = await this.assertTaskAccess(userId, id);
    authorize(
      userId,
      task.project,
      'delete',
      subject('Task', { createdById: task.createdById }),
      'Only the author or the project owner can delete a task',
    );
    await this.events.transact(async (tx, emit) => {
      await tx.task.delete({ where: { id } });
      emit({
        type: 'task.deleted',
        actorId: userId,
        projectId: task.projectId,
        entityType: 'Task',
        entityId: id,
        data: { name: task.name },
      });
    });
  }

  /** Describes what an update changed: the feed shows it and notifications use the new assignees. */
  private updatedEvent(
    userId: number,
    before: Awaited<ReturnType<TasksService['assertTaskAccess']>>,
    after: TaskDetailsRow,
  ): DomainEvent {
    const beforeAssignees = before.assignees.map((assignee) => assignee.userId);
    const afterAssignees = after.assignees.map((assignee) => assignee.user.id);
    const assigneesAdded = afterAssignees.filter(
      (assigneeId) => !beforeAssignees.includes(assigneeId),
    );
    const ids = (list: { id: number }[]) =>
      list
        .map((item) => item.id)
        .sort((a, b) => a - b)
        .join(',');

    const changed = [
      before.name !== after.name && 'name',
      before.description !== after.description && 'description',
      before.status !== after.status && 'status',
      before.parentId !== after.parentId && 'parent',
      before.priority !== after.priority && 'priority',
      before.type !== after.type && 'type',
      before.dueDate?.getTime() !== after.dueDate?.getTime() && 'dueDate',
      (assigneesAdded.length > 0 ||
        beforeAssignees.length !== afterAssignees.length) &&
        'assignees',
      ids(before.tags) !== ids(after.tags) && 'tags',
    ].filter(Boolean);

    return {
      type: 'task.updated',
      actorId: userId,
      projectId: after.projectId,
      entityType: 'Task',
      entityId: after.id,
      data: {
        name: after.name,
        changed,
        ...(before.status !== after.status && {
          status: { from: before.status, to: after.status },
        }),
        assigneesAdded,
      },
    };
  }

  /** For other modules (comments): the task, when the user can see its project. */
  async assertTaskAccess(userId: number, id: number) {
    const task = await this.prisma.task.findFirst({
      where: { id, project: this.projects.accessFilter(userId) },
      select: {
        id: true,
        name: true,
        description: true,
        status: true,
        priority: true,
        type: true,
        dueDate: true,
        parentId: true,
        projectId: true,
        createdById: true,
        assignees: { select: { userId: true } },
        tags: { select: { id: true } },
        project: { select: { ownerId: true } },
      },
    });
    if (!task) throw new NotFoundException('Task not found');
    return task;
  }

  /**
   * A task may become a subtask of `parentId` when the parent is in the same project and is not a subtask
   * itself, and the task has no subtasks of its own: nesting stops at one level, so a board and a progress bar
   * never have to follow a tree.
   */
  private async assertCanBeSubtask(
    projectId: number,
    parentId: number,
    taskId?: number,
  ): Promise<void> {
    if (parentId === taskId) {
      throw new BadRequestException('A task cannot be its own subtask');
    }
    const parent = await this.prisma.task.findFirst({
      where: { id: parentId, projectId },
      select: { parentId: true },
    });
    if (!parent) {
      throw new BadRequestException(
        'The parent task must be in the same project',
      );
    }
    if (parent.parentId !== null) {
      throw new BadRequestException('A subtask cannot have subtasks');
    }
    if (
      taskId !== undefined &&
      (await this.prisma.task.count({ where: { parentId: taskId } })) > 0
    ) {
      throw new BadRequestException(
        'A task that has subtasks cannot become a subtask',
      );
    }
  }

  private async assertAssigneesAreMembers(
    projectId: number,
    assigneeIds?: number[],
  ): Promise<void> {
    if (!assigneeIds?.length) return;
    const members = await this.prisma.user.count({
      where: {
        id: { in: assigneeIds },
        OR: [
          { ownedProjects: { some: { id: projectId } } },
          { memberships: { some: { projectId } } },
        ],
      },
    });
    if (members !== assigneeIds.length) {
      throw new BadRequestException('Assignees must be members of the project');
    }
  }

  private async assertTagsBelongToProject(
    projectId: number,
    tagIds?: number[],
  ): Promise<void> {
    if (!tagIds?.length) return;
    const tags = await this.prisma.tag.count({
      where: { id: { in: tagIds }, projectId },
    });
    if (tags !== tagIds.length) {
      throw new BadRequestException('Tags must belong to the project');
    }
  }
}

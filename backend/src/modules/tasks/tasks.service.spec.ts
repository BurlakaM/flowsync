import type { Mock } from 'vitest';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { DeepMockProxy, mockDeep } from 'vitest-mock-extended';
import { DomainEventsService } from '../../common/events/domain-events.service';
import { PrismaService } from '../../database/prisma.service';
import { ProjectsService } from '../projects/projects.service';
import { QueryTasksDto } from './dto/query-tasks.dto';
import { TasksSearchService } from './tasks-search.service';
import { TasksService } from './tasks.service';

const date = new Date('2026-01-01T00:00:00Z');
const ACCESS = { OR: [{ ownerId: 1 }] };

function taskRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 1,
    name: 'T',
    description: null,
    status: 'TODO',
    priority: 'MEDIUM',
    type: 'TASK',
    dueDate: null,
    position: 1024,
    version: 1,
    projectId: 3,
    parentId: null,
    parent: null,
    createdById: 1,
    createdAt: date,
    updatedAt: date,
    assignees: [{ user: { id: 5, name: 'Ann' } }],
    tags: [{ id: 6, name: 'bug' }],
    project: { id: 3, name: 'P' },
    createdBy: { id: 1, name: 'Owner' },
    ...overrides,
  };
}

const publish = vi.fn();

describe('TasksService', () => {
  let prisma: DeepMockProxy<PrismaService>;
  const assertAccess = vi.fn();
  const rankedIds = vi.fn();
  let service: TasksService;

  const query = (extra: Partial<QueryTasksDto> = {}) =>
    Object.assign(new QueryTasksDto(), { page: 1, limit: 20 }, extra);

  beforeEach(() => {
    prisma = mockDeep<PrismaService>();
    // No subtasks and no blockers anywhere unless a test says otherwise.
    (prisma.task.groupBy as unknown as Mock).mockResolvedValue([] as never);
    (prisma.taskLink.groupBy as unknown as Mock).mockResolvedValue([] as never);
    prisma.task.aggregate.mockResolvedValue({
      _max: { position: null },
    } as never);
    // No comments anywhere unless a test says otherwise.
    (prisma.comment.groupBy as unknown as Mock).mockResolvedValue([] as never);
    assertAccess.mockReset().mockResolvedValue({ id: 3, ownerId: 1 });
    const projects = {
      accessFilter: vi.fn().mockReturnValue(ACCESS),
      accessibleIds: vi.fn().mockResolvedValue([3, 8]),
      assertAccess,
    } as unknown as ProjectsService;
    publish.mockReset();
    rankedIds.mockReset().mockResolvedValue([]);
    service = new TasksService(
      prisma,
      projects,
      {
        rankedIds,
      } as unknown as TasksSearchService,
      {
        // The real service runs the work in a transaction; here the mocked client plays the transaction.
        transact: (work: (tx: unknown, emit: unknown) => unknown) =>
          work(prisma, publish),
      } as unknown as DomainEventsService,
    );
  });

  describe('list', () => {
    it('scopes the list to the project of the URL after checking access', async () => {
      prisma.task.findMany.mockResolvedValue([]);
      prisma.task.count.mockResolvedValue(0);

      await service.list(1, query(), 3);

      expect(assertAccess).toHaveBeenCalledWith(1, 3);
      expect(prisma.task.findMany.mock.calls[0][0]?.where).toMatchObject({
        project: ACCESS,
        projectId: 3,
      });
    });

    it('does not run the query for a project the user cannot see', async () => {
      assertAccess.mockRejectedValue(new NotFoundException());

      await expect(service.list(1, query(), 99)).rejects.toBeInstanceOf(
        NotFoundException,
      );
      expect(prisma.task.findMany).not.toHaveBeenCalled();
    });

    it('applies the filters, the search and the sort order', async () => {
      rankedIds.mockResolvedValue([11, 12]);
      prisma.task.findMany.mockResolvedValue([]);
      prisma.task.count.mockResolvedValue(0);

      await service.list(
        1,
        query({
          projectId: 4,
          status: 'DONE',
          assigneeId: 5,
          tagId: 6,
          search: 'login',
          sortBy: 'name',
          order: 'asc',
        }),
      );

      const args = prisma.task.findMany.mock.calls[0][0];
      expect(assertAccess).not.toHaveBeenCalled();
      expect(args?.where).toMatchObject({
        projectId: 4,
        status: 'DONE',
        assignees: { some: { userId: 5 } },
        tags: { some: { id: 6 } },
        id: { in: [11, 12] },
      });
      // Scoped to the project of the filter.
      expect(rankedIds).toHaveBeenCalledWith('login', [4]);
      expect(args?.orderBy).toEqual([{ name: 'asc' }, { id: 'desc' }]);
    });

    it('finds nothing when the search matches nothing, and still checks access', async () => {
      rankedIds.mockResolvedValue([]);
      prisma.task.findMany.mockResolvedValue([]);
      prisma.task.count.mockResolvedValue(0);

      await service.list(1, query({ search: 'zzz' }));

      expect(prisma.task.findMany.mock.calls[0][0]?.where).toMatchObject({
        project: ACCESS,
        id: { in: [] },
      });
    });

    it('orders by relevance and drops matches the user cannot see', async () => {
      rankedIds.mockResolvedValue([30, 20, 10]);
      // Task 20 belongs to a foreign project: access filtering removes it.
      prisma.task.findMany
        .mockResolvedValueOnce([{ id: 10 }, { id: 30 }] as never)
        .mockResolvedValueOnce([
          taskRow({ id: 10 }),
          taskRow({ id: 30 }),
        ] as never);

      const page = await service.list(
        1,
        query({ search: 'login', sortBy: 'relevance' }),
      );

      expect(page.items.map((item) => item.id)).toEqual([30, 10]);
      expect(page.meta.total).toBe(2);
      expect(prisma.task.findMany.mock.calls[0][0]?.where).toMatchObject({
        project: ACCESS,
        id: { in: [30, 20, 10] },
      });
    });

    it('treats relevance without a search as the default order', async () => {
      prisma.task.findMany.mockResolvedValue([]);
      prisma.task.count.mockResolvedValue(0);

      await service.list(1, query({ sortBy: 'relevance', order: 'desc' }));

      expect(prisma.task.findMany.mock.calls[0][0]?.orderBy).toEqual([
        { createdAt: 'desc' },
        { id: 'desc' },
      ]);
      expect(rankedIds).not.toHaveBeenCalled();
    });

    it('flattens assignees and counts comments', async () => {
      prisma.task.findMany.mockResolvedValue([taskRow()] as never);
      prisma.task.count.mockResolvedValue(21);
      (prisma.comment.groupBy as unknown as Mock).mockResolvedValue([
        { taskId: 1, _count: { _all: 2 } },
      ] as never);

      const page = await service.list(1, query({ limit: 10 }));

      expect(page.items[0]).toMatchObject({
        assignees: [{ id: 5, name: 'Ann' }],
        commentsCount: 2,
      });
      expect(page.items[0]).not.toHaveProperty('_count');
      expect(page.meta.totalPages).toBe(3);
    });

    it('counts the comments of the listed tasks only, in one query, not of the whole table', async () => {
      prisma.task.findMany.mockResolvedValue([
        taskRow({ id: 4 }),
        taskRow({ id: 9 }),
      ] as never);
      prisma.task.count.mockResolvedValue(2);
      (prisma.comment.groupBy as unknown as Mock).mockResolvedValue([
        { taskId: 9, _count: { _all: 7 } },
      ] as never);

      const page = await service.list(1, query());

      expect(prisma.comment.groupBy).toHaveBeenCalledTimes(1);
      expect(prisma.comment.groupBy).toHaveBeenCalledWith({
        by: ['taskId'],
        where: { taskId: { in: [4, 9] } },
        _count: { _all: true },
      });
      // A task without comments is not in the grouped result: it has none.
      expect(page.items.map((item) => item.commentsCount)).toEqual([0, 7]);
    });

    it('asks for no counts when the page is empty', async () => {
      prisma.task.findMany.mockResolvedValue([]);
      prisma.task.count.mockResolvedValue(0);

      await service.list(1, query());

      expect(prisma.comment.groupBy).not.toHaveBeenCalled();
    });
  });

  describe('create', () => {
    const dto = { name: 'T', assigneeIds: [5], tagIds: [6] };

    it('rejects assignees who are not members of the project', async () => {
      prisma.user.count.mockResolvedValue(0);

      await expect(service.create(1, 3, dto)).rejects.toBeInstanceOf(
        BadRequestException,
      );
      expect(prisma.task.create).not.toHaveBeenCalled();
    });

    it('rejects tags of another project', async () => {
      prisma.user.count.mockResolvedValue(1);
      prisma.tag.count.mockResolvedValue(0);

      await expect(service.create(1, 3, dto)).rejects.toBeInstanceOf(
        BadRequestException,
      );
    });

    it('creates the task with the author, assignees and tags', async () => {
      prisma.user.count.mockResolvedValue(1);
      prisma.tag.count.mockResolvedValue(1);
      prisma.task.create.mockResolvedValue(taskRow() as never);

      const task = await service.create(1, 3, dto);

      expect(prisma.task.create.mock.calls[0][0].data).toMatchObject({
        name: 'T',
        project: { connect: { id: 3 } },
        createdBy: { connect: { id: 1 } },
        assignees: { create: [{ userId: 5 }] },
        tags: { connect: [{ id: 6 }] },
      });
      expect(task.project).toEqual({ id: 3, name: 'P' });
      expect(task.createdBy).toEqual({ id: 1, name: 'Owner' });
    });

    it('skips assignees and tags when none are sent', async () => {
      prisma.task.create.mockResolvedValue(taskRow() as never);

      await service.create(1, 3, { name: 'T' });

      const { data } = prisma.task.create.mock.calls[0][0];
      expect(data).not.toHaveProperty('assignees');
      expect(data).not.toHaveProperty('tags');
    });
  });

  describe('get', () => {
    it('throws NotFoundException when the task is not visible', async () => {
      prisma.task.findFirst.mockResolvedValue(null);

      await expect(service.get(1, 9)).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('update', () => {
    beforeEach(() => {
      prisma.task.findFirst.mockResolvedValue({
        id: 1,
        name: 'T',
        description: null,
        status: 'TODO',
        priority: 'MEDIUM',
        type: 'TASK',
        dueDate: null,
        parentId: null,
        projectId: 3,
        createdById: 1,
        assignees: [],
        tags: [],
        project: { ownerId: 1 },
      } as never);
      prisma.task.update.mockResolvedValue(taskRow() as never);
    });

    it('publishes what changed, including the new assignees', async () => {
      prisma.user.count.mockResolvedValue(1);
      prisma.tag.count.mockResolvedValue(0);
      prisma.task.update.mockResolvedValue(
        taskRow({ name: 'Renamed', status: 'DONE' }) as never,
      );

      await service.update(1, 1, {
        version: 1,
        name: 'Renamed',
        status: 'DONE',
        assigneeIds: [5],
      });

      expect(publish).toHaveBeenCalledTimes(1);
      expect(publish).toHaveBeenCalledWith({
        type: 'task.updated',
        actorId: 1,
        projectId: 3,
        entityType: 'Task',
        entityId: 1,
        data: {
          name: 'Renamed',
          changed: ['name', 'status', 'assignees', 'tags'],
          status: { from: 'TODO', to: 'DONE' },
          assigneesAdded: [5],
        },
      });
    });

    it('publishes nothing when the update fails', async () => {
      prisma.task.update.mockRejectedValue(new Error('db down'));

      await expect(
        service.update(1, 1, { version: 1, name: 'X' }),
      ).rejects.toThrow();
      expect(publish).not.toHaveBeenCalled();
    });

    it('replaces assignees and tags only when they are sent', async () => {
      prisma.user.count.mockResolvedValue(1);
      prisma.tag.count.mockResolvedValue(0);

      await service.update(1, 1, {
        version: 1,
        status: 'DONE',
        assigneeIds: [5],
        tagIds: [],
      });

      expect(prisma.task.update.mock.calls[0][0].data).toMatchObject({
        status: 'DONE',
        assignees: { deleteMany: {}, create: [{ userId: 5 }] },
        tags: { set: [] },
      });
    });

    it('leaves assignees and tags alone when they are omitted', async () => {
      await service.update(1, 1, { version: 1, name: 'Renamed' });

      const { data } = prisma.task.update.mock.calls[0][0];
      expect(data).not.toHaveProperty('assignees');
      expect(data).not.toHaveProperty('tags');
    });

    it('writes only while the stored version is the one the client saw, and bumps it', async () => {
      await service.update(1, 1, { version: 4, name: 'Renamed' });

      const args = prisma.task.update.mock.calls[0][0];
      expect(args.where).toEqual({ id: 1, version: 4 });
      expect(args.data).toMatchObject({ version: { increment: 1 } });
    });

    it('answers 409 when somebody saved the task first', async () => {
      prisma.task.update.mockRejectedValue(
        new Prisma.PrismaClientKnownRequestError('not found', {
          code: 'P2025',
          clientVersion: 'test',
        }),
      );
      prisma.task.findUnique.mockResolvedValue({ version: 5 } as never);

      await expect(
        service.update(1, 1, { version: 4, name: 'X' }),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(publish).not.toHaveBeenCalled();
    });

    it('answers 404 when the task was deleted in the meantime', async () => {
      prisma.task.update.mockRejectedValue(
        new Prisma.PrismaClientKnownRequestError('not found', {
          code: 'P2025',
          clientVersion: 'test',
        }),
      );
      prisma.task.findUnique.mockResolvedValue(null);

      await expect(
        service.update(1, 1, { version: 1, name: 'X' }),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('validates against the project of the task', async () => {
      prisma.user.count.mockResolvedValue(0);

      await expect(
        service.update(1, 1, { version: 1, assigneeIds: [5] }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(prisma.task.update).not.toHaveBeenCalled();
    });
  });

  describe('the change an update reports', () => {
    const stored = {
      id: 1,
      name: 'T',
      description: null,
      status: 'TODO',
      priority: 'MEDIUM',
      type: 'TASK',
      dueDate: null,
      parentId: null,
      projectId: 3,
      createdById: 1,
      assignees: [{ userId: 5 }],
      tags: [{ id: 6 }],
      project: { ownerId: 1 },
    };

    /** Runs an update whose result differs from the stored task as given, and returns the event data. */
    async function reported(after: Record<string, unknown>, before = stored) {
      prisma.task.findFirst.mockResolvedValue(before as never);
      prisma.task.update.mockResolvedValue(taskRow(after) as never);
      await service.update(1, 1, { version: 1 });
      return publish.mock.calls[0][0].data as {
        changed: string[];
        status?: { from: string; to: string };
        assigneesAdded: number[];
      };
    }

    it('reports nothing when nothing changed', async () => {
      const data = await reported({});

      expect(data.changed).toEqual([]);
      expect(data.assigneesAdded).toEqual([]);
      expect(data).not.toHaveProperty('status');
    });

    it.each([
      ['the name', { name: 'Renamed' }, ['name']],
      ['the description', { description: 'More' }, ['description']],
      ['the status', { status: 'DONE' }, ['status']],
    ])('reports exactly %s', async (_what, after, expected) => {
      expect((await reported(after)).changed).toEqual(expected);
    });

    it('names the old and the new status', async () => {
      const data = await reported({ status: 'IN_PROGRESS' });

      expect(data.status).toEqual({ from: 'TODO', to: 'IN_PROGRESS' });
    });

    it('does not call a reordered set of tags a change, but a removed tag is one', async () => {
      const twoTags = { ...stored, tags: [{ id: 7 }, { id: 6 }] };

      expect(
        (
          await reported(
            {
              tags: [
                { id: 6, name: 'a' },
                { id: 7, name: 'b' },
              ],
            },
            twoTags,
          )
        ).changed,
      ).toEqual([]);

      publish.mockReset();
      expect(
        (await reported({ tags: [{ id: 6, name: 'a' }] }, twoTags)).changed,
      ).toEqual(['tags']);
    });

    it('reports someone removed from a task, without calling them added', async () => {
      const data = await reported({ assignees: [] });

      expect(data.changed).toEqual(['assignees']);
      expect(data.assigneesAdded).toEqual([]);
    });

    it('reports a swapped assignee and names only the newcomer', async () => {
      const data = await reported({
        assignees: [{ user: { id: 9, name: 'New' } }],
      });

      expect(data.changed).toEqual(['assignees']);
      expect(data.assigneesAdded).toEqual([9]);
    });
  });

  describe('events and lookups', () => {
    it('publishes what a created task looks like', async () => {
      prisma.user.count.mockResolvedValue(1);
      prisma.task.create.mockResolvedValue(
        taskRow({ id: 11, name: 'New one', status: 'IN_PROGRESS' }) as never,
      );

      await service.create(1, 3, { name: 'New one', assigneeIds: [5] });

      expect(publish).toHaveBeenCalledWith({
        type: 'task.created',
        actorId: 1,
        projectId: 3,
        entityType: 'Task',
        entityId: 11,
        data: {
          name: 'New one',
          status: 'IN_PROGRESS',
          priority: 'MEDIUM',
          assigneeIds: [5],
        },
      });
    });

    it('looks a task up through the access filter, so a foreign task is not found', async () => {
      prisma.task.findFirst.mockResolvedValue(taskRow() as never);

      await service.get(1, 9);

      expect(prisma.task.findFirst.mock.calls[0][0]?.where).toEqual({
        id: 9,
        project: ACCESS,
      });
    });

    it('publishes the deletion with the name of the task', async () => {
      prisma.task.findFirst.mockResolvedValue({
        id: 1,
        name: 'Doomed',
        projectId: 3,
        createdById: 1,
        project: { ownerId: 1 },
      } as never);

      await service.remove(1, 1);

      expect(prisma.task.delete).toHaveBeenCalledWith({ where: { id: 1 } });
      expect(publish).toHaveBeenCalledWith({
        type: 'task.deleted',
        actorId: 1,
        projectId: 3,
        entityType: 'Task',
        entityId: 1,
        data: { name: 'Doomed' },
      });
    });

    it('counts exactly the tasks it lists', async () => {
      prisma.task.findMany.mockResolvedValue([]);
      prisma.task.count.mockResolvedValue(0);

      await service.list(1, query({ status: 'DONE' }));

      expect(prisma.task.count).toHaveBeenCalledWith({
        where: prisma.task.findMany.mock.calls[0][0]?.where,
      });
    });
  });

  describe('paging a search ranked by relevance', () => {
    it('cuts the page from the ranked ids and reports how many matched', async () => {
      rankedIds.mockResolvedValue([5, 6, 7, 8]);
      prisma.task.findMany
        .mockResolvedValueOnce([
          { id: 5 },
          { id: 6 },
          { id: 7 },
          { id: 8 },
        ] as never)
        .mockResolvedValueOnce([
          taskRow({ id: 8 }),
          taskRow({ id: 7 }),
        ] as never);

      const page = await service.list(
        1,
        query({ search: 'x', sortBy: 'relevance', page: 2, limit: 2 }),
      );

      // Second page of two: the best matches 5 and 6 are on the first page.
      expect(prisma.task.findMany.mock.calls[1][0]?.where).toEqual({
        id: { in: [7, 8] },
      });
      expect(page.items.map((item) => item.id)).toEqual([7, 8]);
      expect(page.meta).toMatchObject({ total: 4, page: 2, totalPages: 2 });
      // The first lookup only needs the ids of what the user may see.
      expect(prisma.task.findMany.mock.calls[0][0]).toMatchObject({
        select: { id: true },
        where: { id: { in: [5, 6, 7, 8] } },
      });
    });
  });

  describe('filtering the list', () => {
    const whereOf = async (extra: Partial<QueryTasksDto>) => {
      prisma.task.findMany.mockResolvedValue([]);
      prisma.task.count.mockResolvedValue(0);
      await service.list(1, query(extra));
      return prisma.task.findMany.mock.calls[0][0]?.where;
    };

    it('adds nothing but the access rule when no filter is given', async () => {
      expect(await whereOf({})).toEqual({ project: ACCESS });
    });

    it.each([
      ['status', { status: 'DONE' }, { status: 'DONE' }],
      ['assignee', { assigneeId: 5 }, { assignees: { some: { userId: 5 } } }],
      ['tag', { tagId: 6 }, { tags: { some: { id: 6 } } }],
      ['project', { projectId: 3 }, { projectId: 3 }],
    ] as const)('filters by %s alone', async (_name, extra, expected) => {
      expect(await whereOf(extra as Partial<QueryTasksDto>)).toEqual({
        project: ACCESS,
        ...expected,
      });
    });

    it('treats an assignee or tag id of 0 as a real filter, not as "no filter"', async () => {
      const where = await whereOf({ assigneeId: 0, tagId: 0 });

      expect(where).toMatchObject({
        assignees: { some: { userId: 0 } },
        tags: { some: { id: 0 } },
      });
    });
  });

  describe('remove', () => {
    const accessible = (createdById: number | null, ownerId: number) =>
      prisma.task.findFirst.mockResolvedValue({
        id: 1,
        projectId: 3,
        createdById,
        project: { ownerId },
      } as never);

    it('lets the author delete the task', async () => {
      accessible(2, 1);

      await service.remove(2, 1);

      expect(prisma.task.delete).toHaveBeenCalledWith({ where: { id: 1 } });
    });

    it('lets the project owner delete any task', async () => {
      accessible(2, 1);

      await service.remove(1, 1);

      expect(prisma.task.delete).toHaveBeenCalled();
    });

    it('forbids other members', async () => {
      accessible(2, 1);

      await expect(service.remove(3, 1)).rejects.toBeInstanceOf(
        ForbiddenException,
      );
      expect(prisma.task.delete).not.toHaveBeenCalled();
    });

    it('treats an invisible task as missing', async () => {
      prisma.task.findFirst.mockResolvedValue(null);

      await expect(service.remove(1, 1)).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });
  });

  describe('task fields', () => {
    it('stores priority, type and due date on create and puts the task at the bottom of its column', async () => {
      prisma.task.aggregate.mockResolvedValue({
        _max: { position: 3072 },
      } as never);
      prisma.task.create.mockResolvedValue(taskRow() as never);

      await service.create(1, 3, {
        name: 'T',
        priority: 'URGENT',
        type: 'BUG',
        dueDate: '2026-12-24T00:00:00.000Z',
      });

      expect(prisma.task.aggregate.mock.calls[0][0].where).toEqual({
        projectId: 3,
        status: 'TODO',
      });
      expect(prisma.task.create.mock.calls[0][0].data).toMatchObject({
        priority: 'URGENT',
        type: 'BUG',
        dueDate: new Date('2026-12-24T00:00:00.000Z'),
        position: 3072 + 1024,
      });
    });

    it('starts an empty column at one step', async () => {
      prisma.task.create.mockResolvedValue(taskRow() as never);

      await service.create(1, 3, { name: 'T' });

      expect(prisma.task.create.mock.calls[0][0].data).toMatchObject({
        position: 1024,
      });
    });

    it('clears the due date when null is sent and leaves it alone when omitted', async () => {
      prisma.task.findFirst.mockResolvedValue({
        id: 1,
        name: 'T',
        description: null,
        status: 'TODO',
        priority: 'MEDIUM',
        type: 'TASK',
        dueDate: date,
        parentId: null,
        projectId: 3,
        createdById: 1,
        assignees: [],
        tags: [],
        project: { ownerId: 1 },
      } as never);
      prisma.task.update.mockResolvedValue(taskRow() as never);

      await service.update(1, 1, { version: 1, dueDate: null });
      await service.update(1, 1, { version: 1, name: 'X' });

      expect(prisma.task.update.mock.calls[0][0].data).toMatchObject({
        dueDate: null,
      });
      expect(prisma.task.update.mock.calls[1][0].data.dueDate).toBeUndefined();
    });

    it('moves a task to the bottom of the new column when an update changes its status', async () => {
      prisma.task.findFirst.mockResolvedValue({
        id: 1,
        name: 'T',
        description: null,
        status: 'TODO',
        priority: 'MEDIUM',
        type: 'TASK',
        dueDate: null,
        parentId: null,
        projectId: 3,
        createdById: 1,
        assignees: [],
        tags: [],
        project: { ownerId: 1 },
      } as never);
      prisma.task.aggregate.mockResolvedValue({
        _max: { position: 5120 },
      } as never);
      prisma.task.update.mockResolvedValue(
        taskRow({ status: 'DONE' }) as never,
      );

      await service.update(1, 1, { version: 1, status: 'DONE' });

      expect(prisma.task.update.mock.calls[0][0].data).toMatchObject({
        status: 'DONE',
        position: 6144,
      });
    });

    it('names the new fields in the activity of an update', async () => {
      prisma.task.findFirst.mockResolvedValue({
        id: 1,
        name: 'T',
        description: null,
        status: 'TODO',
        priority: 'MEDIUM',
        type: 'TASK',
        dueDate: null,
        parentId: null,
        projectId: 3,
        createdById: 1,
        assignees: [{ userId: 5 }],
        tags: [{ id: 6 }],
        project: { ownerId: 1 },
      } as never);
      prisma.task.update.mockResolvedValue(
        taskRow({ priority: 'HIGH', type: 'BUG', dueDate: date }) as never,
      );

      await service.update(1, 1, { version: 1, priority: 'HIGH' });

      expect(publish.mock.calls[0][0].data.changed).toEqual([
        'priority',
        'type',
        'dueDate',
      ]);
    });

    it('filters by priority, type and overdue (open tasks past their due date)', async () => {
      prisma.task.findMany.mockResolvedValue([]);
      prisma.task.count.mockResolvedValue(0);

      await service.list(
        1,
        query({ priority: 'HIGH', type: 'BUG', overdue: true }),
      );

      const where = prisma.task.findMany.mock.calls[0][0]?.where;
      expect(where).toMatchObject({
        priority: 'HIGH',
        type: 'BUG',
        status: { not: 'DONE' },
      });
      expect(where?.dueDate).toEqual({ lt: expect.any(Date) });
    });

    it('sorts tasks without a due date last in both directions', async () => {
      prisma.task.findMany.mockResolvedValue([]);
      prisma.task.count.mockResolvedValue(0);

      await service.list(1, query({ sortBy: 'dueDate', order: 'asc' }));
      await service.list(1, query({ sortBy: 'dueDate', order: 'desc' }));

      expect(prisma.task.findMany.mock.calls[0][0]?.orderBy).toEqual([
        { dueDate: { sort: 'asc', nulls: 'last' } },
        { id: 'desc' },
      ]);
      expect(prisma.task.findMany.mock.calls[1][0]?.orderBy).toEqual([
        { dueDate: { sort: 'desc', nulls: 'last' } },
        { id: 'desc' },
      ]);
    });
  });

  describe('move', () => {
    const before = (status = 'TODO') =>
      ({
        id: 1,
        name: 'T',
        description: null,
        status,
        priority: 'MEDIUM',
        type: 'TASK',
        dueDate: null,
        parentId: null,
        projectId: 3,
        createdById: 1,
        assignees: [],
        tags: [],
        project: { ownerId: 1 },
      }) as never;

    /** The task of the access check first, then the lookups the move makes inside the column. */
    function column(...lookups: ({ position: number } | null)[]) {
      prisma.task.findFirst.mockResolvedValueOnce(before());
      for (const lookup of lookups) {
        prisma.task.findFirst.mockResolvedValueOnce(lookup as never);
      }
    }

    beforeEach(() => {
      prisma.task.update.mockResolvedValue(taskRow() as never);
    });

    const savedPosition = () =>
      prisma.task.update.mock.calls.at(-1)?.[0].data.position;

    it('puts a task at the top of a column by going one step above the first task', async () => {
      column({ position: 2048 });

      await service.move(1, 1, { version: 1, afterId: null });

      expect(savedPosition()).toBe(1024);
    });

    it('puts a task into an empty column at one step', async () => {
      column(null);

      await service.move(1, 1, { version: 1, status: 'DONE' });

      expect(savedPosition()).toBe(1024);
      expect(prisma.task.findFirst.mock.calls[1][0]?.where).toMatchObject({
        projectId: 3,
        status: 'DONE',
        id: { not: 1 },
      });
    });

    it('puts a task halfway between the task it goes after and the next one', async () => {
      column({ position: 1024 }, { position: 2048 });

      await service.move(1, 1, { version: 1, afterId: 7 });

      expect(savedPosition()).toBe(1536);
    });

    it('puts a task at the bottom by going one step below the task it goes after', async () => {
      column({ position: 4096 }, null);

      await service.move(1, 1, { version: 1, afterId: 7 });

      expect(savedPosition()).toBe(5120);
    });

    it('renumbers the column when two neighbours are too close, then places the task', async () => {
      column({ position: 1 }, { position: 1 + 1e-9 });
      // After the renumbering the neighbours are a full step apart again.
      prisma.task.findFirst.mockResolvedValueOnce({ position: 1024 } as never);
      prisma.task.findFirst.mockResolvedValueOnce({ position: 2048 } as never);
      prisma.task.findMany.mockResolvedValue([
        { id: 7 },
        { id: 8 },
        { id: 9 },
      ] as never);

      await service.move(1, 1, { version: 1, afterId: 7 });

      const renumbered = prisma.task.update.mock.calls
        .slice(0, 3)
        .map((call) => call[0].data.position);
      expect(renumbered).toEqual([1024, 2048, 3072]);
      expect(savedPosition()).toBe(1536);
    });

    it('rejects a task to go after that is not in the target column', async () => {
      column(null);

      await expect(
        service.move(1, 1, { version: 1, afterId: 99 }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(prisma.task.update).not.toHaveBeenCalled();
    });

    it('rejects placing a task after itself', async () => {
      prisma.task.findFirst.mockResolvedValueOnce(before());

      await expect(
        service.move(1, 1, { version: 1, afterId: 1 }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('answers 409 when someone changed the task first', async () => {
      column(null);
      prisma.task.update.mockRejectedValue(
        new Prisma.PrismaClientKnownRequestError('x', {
          code: 'P2025',
          clientVersion: 'test',
        }),
      );
      prisma.task.findUnique.mockResolvedValue({ version: 2 } as never);

      await expect(
        service.move(1, 1, { version: 1, afterId: null }),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it('writes only while the stored version is the one the client saw, and bumps it', async () => {
      column(null);

      await service.move(1, 1, { version: 4, afterId: null });

      const args = prisma.task.update.mock.calls[0][0];
      expect(args.where).toEqual({ id: 1, version: 4 });
      expect(args.data.version).toEqual({ increment: 1 });
    });

    it('announces a reorder inside a column as task.moved, which the activity feed ignores', async () => {
      column(null);

      await service.move(1, 1, { version: 1, afterId: null });

      expect(publish).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'task.moved', entityId: 1 }),
      );
    });

    it('announces a move to another column as an ordinary status change', async () => {
      column(null);
      prisma.task.update.mockResolvedValue(
        taskRow({ status: 'DONE' }) as never,
      );

      await service.move(1, 1, { version: 1, status: 'DONE' });

      expect(publish).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'task.updated',
          data: expect.objectContaining({
            status: { from: 'TODO', to: 'DONE' },
          }),
        }),
      );
    });

    it('treats an invisible task as missing', async () => {
      prisma.task.findFirst.mockResolvedValue(null);

      await expect(
        service.move(1, 9, { version: 1, afterId: null }),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('subtasks', () => {
    it('adds the progress of the subtasks and the open blockers, counted for the listed ids only', async () => {
      prisma.task.findMany.mockResolvedValue([taskRow()] as never);
      prisma.task.count.mockResolvedValue(1);
      (prisma.task.groupBy as unknown as Mock).mockResolvedValue([
        { parentId: 1, status: 'DONE', _count: { _all: 2 } },
        { parentId: 1, status: 'TODO', _count: { _all: 1 } },
      ] as never);
      (prisma.taskLink.groupBy as unknown as Mock).mockResolvedValue([
        { toTaskId: 1, _count: { _all: 1 } },
      ] as never);

      const page = await service.list(1, query());

      expect(page.items[0]).toMatchObject({
        subtasks: { done: 2, total: 3 },
        openBlockers: 1,
      });
      const subtaskQuery = (prisma.task.groupBy as unknown as Mock).mock
        .calls[0][0];
      expect(subtaskQuery.where).toEqual({ parentId: { in: [1] } });
      const blockerQuery = (prisma.taskLink.groupBy as unknown as Mock).mock
        .calls[0][0];
      expect(blockerQuery.where).toEqual({
        toTaskId: { in: [1] },
        type: 'BLOCKS',
        // A blocker that is done does not block anything any more.
        from: { status: { not: 'DONE' } },
      });
    });

    it('reports no subtasks and no blockers for a task that has none', async () => {
      prisma.task.findMany.mockResolvedValue([taskRow()] as never);
      prisma.task.count.mockResolvedValue(1);

      const page = await service.list(1, query());

      expect(page.items[0]).toMatchObject({
        subtasks: { done: 0, total: 0 },
        openBlockers: 0,
      });
    });

    it('lists the subtasks of one task', async () => {
      prisma.task.findMany.mockResolvedValue([]);
      prisma.task.count.mockResolvedValue(0);

      await service.list(1, query({ parentId: 5 }));

      expect(prisma.task.findMany.mock.calls[0][0]?.where).toMatchObject({
        parentId: 5,
      });
    });

    it('creates a subtask under a parent of the same project', async () => {
      prisma.task.findFirst.mockResolvedValueOnce({ parentId: null } as never);
      prisma.task.create.mockResolvedValue(taskRow({ parentId: 7 }) as never);

      await service.create(1, 3, { name: 'Sub', parentId: 7 });

      expect(prisma.task.findFirst.mock.calls[0][0]?.where).toEqual({
        id: 7,
        projectId: 3,
      });
      expect(prisma.task.create.mock.calls[0][0].data).toMatchObject({
        parent: { connect: { id: 7 } },
      });
      expect(publish.mock.calls[0][0].data.parentId).toBe(7);
    });

    it('refuses a parent that is in another project or does not exist', async () => {
      prisma.task.findFirst.mockResolvedValueOnce(null);

      await expect(
        service.create(1, 3, { name: 'Sub', parentId: 99 }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(prisma.task.create).not.toHaveBeenCalled();
    });

    it('refuses a parent that is a subtask itself: nesting stops at one level', async () => {
      prisma.task.findFirst.mockResolvedValueOnce({ parentId: 4 } as never);

      await expect(
        service.create(1, 3, { name: 'Sub', parentId: 7 }),
      ).rejects.toThrow('A subtask cannot have subtasks');
    });

    describe('on update', () => {
      beforeEach(() => {
        prisma.task.update.mockResolvedValue(taskRow() as never);
      });
      const access = (parentId: number | null = null) =>
        prisma.task.findFirst.mockResolvedValueOnce({
          id: 1,
          name: 'T',
          description: null,
          status: 'TODO',
          priority: 'MEDIUM',
          type: 'TASK',
          dueDate: null,
          parentId,
          projectId: 3,
          createdById: 1,
          assignees: [],
          tags: [],
          project: { ownerId: 1 },
        } as never);

      it('turns a task into a subtask and says so in the activity', async () => {
        access();
        prisma.task.findFirst.mockResolvedValueOnce({
          parentId: null,
        } as never);
        prisma.task.count.mockResolvedValue(0);
        prisma.task.update.mockResolvedValue(taskRow({ parentId: 7 }) as never);

        await service.update(1, 1, { version: 1, parentId: 7 });

        expect(prisma.task.update.mock.calls[0][0].data).toMatchObject({
          parent: { connect: { id: 7 } },
        });
        expect(publish.mock.calls[0][0].data.changed).toContain('parent');
      });

      it('turns a subtask back into a task when parentId is null', async () => {
        access(7);

        await service.update(1, 1, { version: 1, parentId: null });

        expect(prisma.task.update.mock.calls[0][0].data).toMatchObject({
          parent: { disconnect: true },
        });
      });

      it('leaves the parent alone when parentId is omitted', async () => {
        access(7);

        await service.update(1, 1, { version: 1, name: 'X' });

        expect(prisma.task.update.mock.calls[0][0].data).not.toHaveProperty(
          'parent',
        );
      });

      it('refuses to make a task its own subtask', async () => {
        access();

        await expect(
          service.update(1, 1, { version: 1, parentId: 1 }),
        ).rejects.toThrow('A task cannot be its own subtask');
      });

      it('refuses to make a task that has subtasks a subtask', async () => {
        access();
        prisma.task.findFirst.mockResolvedValueOnce({
          parentId: null,
        } as never);
        prisma.task.count.mockResolvedValue(2);

        await expect(
          service.update(1, 1, { version: 1, parentId: 7 }),
        ).rejects.toThrow('A task that has subtasks cannot become a subtask');
        expect(prisma.task.update).not.toHaveBeenCalled();
      });
    });
  });
});

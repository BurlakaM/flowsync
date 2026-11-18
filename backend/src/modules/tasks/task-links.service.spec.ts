import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { DeepMockProxy, mockDeep } from 'vitest-mock-extended';
import { DomainEventsService } from '../../common/events/domain-events.service';
import { PrismaService } from '../../database/prisma.service';
import { ProjectsService } from '../projects/projects.service';
import { TaskLinksService } from './task-links.service';
import { TasksService } from './tasks.service';

const date = new Date('2026-01-01T00:00:00Z');
const ACCESS = { OR: [{ ownerId: 1 }] };

const task = (overrides: Record<string, unknown> = {}) => ({
  id: 1,
  name: 'A',
  projectId: 3,
  createdById: 1,
  project: { ownerId: 1 },
  ...overrides,
});

const linkRow = (overrides: Record<string, unknown> = {}) => ({
  id: 10,
  type: 'BLOCKS',
  fromTaskId: 1,
  toTaskId: 2,
  createdAt: date,
  from: { id: 1, name: 'A', status: 'TODO' },
  to: { id: 2, name: 'B', status: 'DONE' },
  ...overrides,
});

describe('TaskLinksService', () => {
  let prisma: DeepMockProxy<PrismaService>;
  const assertTaskAccess = vi.fn();
  const publish = vi.fn();
  let service: TaskLinksService;

  beforeEach(() => {
    prisma = mockDeep<PrismaService>();
    assertTaskAccess.mockReset().mockResolvedValue(task());
    publish.mockReset();
    // By default: the other task exists in the project, and nothing is linked yet.
    prisma.task.findFirst.mockResolvedValue({ id: 2, name: 'B' } as never);
    prisma.taskLink.findFirst.mockResolvedValue(null);
    prisma.taskLink.findMany.mockResolvedValue([]);
    prisma.taskLink.create.mockResolvedValue(linkRow() as never);
    service = new TaskLinksService(
      prisma,
      {
        accessFilter: vi.fn().mockReturnValue(ACCESS),
      } as unknown as ProjectsService,
      { assertTaskAccess } as unknown as TasksService,
      {
        transact: (work: (tx: unknown, emit: unknown) => unknown) =>
          work(prisma, publish),
      } as unknown as DomainEventsService,
    );
  });

  describe('list', () => {
    it('shows each link from the point of view of the task', async () => {
      prisma.taskLink.findMany.mockResolvedValue([
        linkRow(),
        linkRow({
          id: 11,
          type: 'RELATES',
          fromTaskId: 5,
          toTaskId: 1,
          from: { id: 5, name: 'E', status: 'TODO' },
          to: { id: 1, name: 'A', status: 'TODO' },
        }),
      ] as never);

      const links = await service.list(1, 1);

      expect(links).toEqual([
        {
          id: 10,
          type: 'BLOCKS',
          direction: 'outgoing',
          task: { id: 2, name: 'B', status: 'DONE' },
          createdAt: date,
        },
        {
          id: 11,
          type: 'RELATES',
          direction: 'incoming',
          task: { id: 5, name: 'E', status: 'TODO' },
          createdAt: date,
        },
      ]);
    });

    it('treats an invisible task as missing', async () => {
      assertTaskAccess.mockRejectedValue(new NotFoundException());

      await expect(service.list(1, 9)).rejects.toBeInstanceOf(
        NotFoundException,
      );
      expect(prisma.taskLink.findMany).not.toHaveBeenCalled();
    });
  });

  describe('create', () => {
    it('links two tasks of the same project and announces it', async () => {
      const link = await service.create(1, 1, { toTaskId: 2, type: 'BLOCKS' });

      expect(link).toMatchObject({ direction: 'outgoing', type: 'BLOCKS' });
      expect(prisma.task.findFirst.mock.calls[0][0]?.where).toEqual({
        id: 2,
        projectId: 3,
      });
      expect(prisma.taskLink.create.mock.calls[0][0].data).toEqual({
        fromTaskId: 1,
        toTaskId: 2,
        type: 'BLOCKS',
        createdById: 1,
      });
      expect(publish).toHaveBeenCalledWith({
        type: 'task.linked',
        actorId: 1,
        projectId: 3,
        entityType: 'Task',
        entityId: 1,
        data: { name: 'A', link: 'BLOCKS', other: { id: 2, name: 'B' } },
      });
    });

    it('refuses a link to itself', async () => {
      await expect(
        service.create(1, 1, { toTaskId: 1, type: 'RELATES' }),
      ).rejects.toThrow('A task cannot be linked to itself');
    });

    it('refuses a task of another project', async () => {
      prisma.task.findFirst.mockResolvedValue(null);

      await expect(
        service.create(1, 1, { toTaskId: 99, type: 'RELATES' }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(prisma.taskLink.create).not.toHaveBeenCalled();
    });

    it('refuses the same link twice', async () => {
      prisma.taskLink.findFirst.mockResolvedValue({ id: 10 } as never);

      await expect(
        service.create(1, 1, { toTaskId: 2, type: 'BLOCKS' }),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it('treats "relates" and "duplicates" as the same fact in both directions, but "blocks" as one-way', async () => {
      await service.create(1, 1, { toTaskId: 2, type: 'RELATES' });
      await service.create(1, 1, { toTaskId: 2, type: 'BLOCKS' });

      expect(prisma.taskLink.findFirst.mock.calls[0][0]?.where?.OR).toEqual([
        { fromTaskId: 1, toTaskId: 2 },
        { fromTaskId: 2, toTaskId: 1 },
      ]);
      expect(prisma.taskLink.findFirst.mock.calls[1][0]?.where?.OR).toEqual([
        { fromTaskId: 1, toTaskId: 2 },
      ]);
    });

    it('refuses "blocks" that would close a circle, directly or through other tasks', async () => {
      // 1 blocks 2 is asked for; 2 blocks 3, and 3 blocks 1.
      prisma.taskLink.findMany
        .mockResolvedValueOnce([{ toTaskId: 3 }] as never)
        .mockResolvedValueOnce([{ toTaskId: 1 }] as never);

      await expect(
        service.create(1, 1, { toTaskId: 2, type: 'BLOCKS' }),
      ).rejects.toThrow(
        'This link would make tasks block each other in a circle',
      );
      expect(prisma.taskLink.create).not.toHaveBeenCalled();
    });

    it('accepts "blocks" when the chain ends without coming back, and stops on a loop elsewhere', async () => {
      // 2 blocks 3, 3 blocks 4, 4 blocks 3 (a loop that does not include 1).
      prisma.taskLink.findMany
        .mockResolvedValueOnce([{ toTaskId: 3 }] as never)
        .mockResolvedValueOnce([{ toTaskId: 4 }] as never)
        .mockResolvedValueOnce([{ toTaskId: 3 }] as never)
        .mockResolvedValue([]);

      await expect(
        service.create(1, 1, { toTaskId: 2, type: 'BLOCKS' }),
      ).resolves.toBeDefined();
    });

    it('does not look for circles for the other link types', async () => {
      await service.create(1, 1, { toTaskId: 2, type: 'DUPLICATES' });

      expect(prisma.taskLink.findMany).not.toHaveBeenCalled();
    });

    it('treats an invisible task as missing and checks the right to edit it', async () => {
      assertTaskAccess.mockRejectedValue(new NotFoundException());
      await expect(
        service.create(1, 9, { toTaskId: 2, type: 'BLOCKS' }),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('remove', () => {
    const stored = {
      id: 10,
      type: 'BLOCKS',
      from: {
        id: 1,
        name: 'A',
        projectId: 3,
        createdById: 1,
        project: { ownerId: 1 },
      },
      to: { id: 2, name: 'B' },
    };

    it('deletes the link through the access filter and announces it', async () => {
      prisma.taskLink.findFirst.mockResolvedValue(stored as never);

      await service.remove(2, 10);

      expect(prisma.taskLink.findFirst.mock.calls[0][0]?.where).toEqual({
        id: 10,
        from: { project: ACCESS },
      });
      expect(prisma.taskLink.delete).toHaveBeenCalledWith({
        where: { id: 10 },
      });
      expect(publish).toHaveBeenCalledWith(
        expect.objectContaining({ type: 'task.unlinked', entityId: 1 }),
      );
    });

    it('treats a link the user cannot see as missing', async () => {
      prisma.taskLink.findFirst.mockResolvedValue(null);

      await expect(service.remove(1, 10)).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });
  });
});

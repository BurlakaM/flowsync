import { INestApplication } from '@nestjs/common';
import { createTestApp } from '../utils/create-test-app';
import { cleanDatabase } from '../utils/db';
import { Api, TestUser, createApi } from '../utils/api';

interface TaskBody {
  id: number;
  name: string;
  status: string;
  priority: string;
  type: string;
  dueDate: string | null;
  position: number;
  version: number;
}

describe('Task fields and board order (e2e)', () => {
  let app: INestApplication;
  let api: Api;
  let owner: TestUser;
  let member: TestUser;
  let outsider: TestUser;
  let projectId: number;

  const DAY = 24 * 60 * 60 * 1000;
  const inDays = (days: number) =>
    new Date(Date.now() + days * DAY).toISOString();

  const create = async (body: object, user: TestUser = owner) =>
    (await api.post(`/api/projects/${projectId}/tasks`, user, body).expect(201))
      .body as TaskBody;

  const list = async (query: string, user: TestUser = owner) =>
    (
      await api
        .get(`/api/projects/${projectId}/tasks?${query}`, user)
        .expect(200)
    ).body.items as TaskBody[];

  const names = (tasks: TaskBody[]) => tasks.map((task) => task.name);

  const move = (
    task: Pick<TaskBody, 'id' | 'version'>,
    body: object,
    user: TestUser = owner,
  ) =>
    api.post(`/api/tasks/${task.id}/move`, user, {
      version: task.version,
      ...body,
    });

  beforeAll(async () => {
    app = await createTestApp();
    api = createApi(app);
    await cleanDatabase(api.prisma);
    owner = await api.signUp('owner');
    member = await api.signUp('member');
    outsider = await api.signUp('outsider');
    projectId = (
      await api.post('/api/projects', owner, { name: 'Board' }).expect(201)
    ).body.id;
    await api
      .post(`/api/projects/${projectId}/members`, owner, {
        email: member.email,
      })
      .expect(201);
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(async () => {
    await api.prisma.task.deleteMany({ where: { projectId } });
  });

  describe('priority, type and due date', () => {
    it('defaults to a medium-priority task without a due date', async () => {
      const task = await create({ name: 'Plain' });

      expect(task).toMatchObject({
        priority: 'MEDIUM',
        type: 'TASK',
        dueDate: null,
      });
    });

    it('stores and returns what was sent, on create and on update', async () => {
      const due = inDays(3);
      const task = await create({
        name: 'Fix login',
        priority: 'URGENT',
        type: 'BUG',
        dueDate: due,
      });
      expect(task).toMatchObject({ priority: 'URGENT', type: 'BUG' });
      expect(new Date(task.dueDate as string).toISOString()).toBe(due);

      const updated = (
        await api
          .patch(`/api/tasks/${task.id}`, member, {
            version: task.version,
            priority: 'LOW',
            type: 'STORY',
          })
          .expect(200)
      ).body as TaskBody;
      expect(updated).toMatchObject({ priority: 'LOW', type: 'STORY' });
      // Omitted fields stay as they were.
      expect(updated.dueDate).toBe(task.dueDate);
    });

    it('clears the due date when null is sent', async () => {
      const task = await create({ name: 'Dated', dueDate: inDays(1) });

      const updated = (
        await api
          .patch(`/api/tasks/${task.id}`, owner, {
            version: task.version,
            dueDate: null,
          })
          .expect(200)
      ).body as TaskBody;

      expect(updated.dueDate).toBeNull();
    });

    it.each([
      ['an unknown priority', { priority: 'ASAP' }],
      ['an unknown type', { type: 'EPIC' }],
      ['a due date that is not a date', { dueDate: 'tomorrow' }],
    ])('rejects %s', async (_what, extra) => {
      await api
        .post(`/api/projects/${projectId}/tasks`, owner, {
          name: 'Bad',
          ...extra,
        })
        .expect(400);
    });

    it('lists the new fields in the activity feed only when they changed', async () => {
      const task = await create({ name: 'Tracked' });
      await api
        .patch(`/api/tasks/${task.id}`, owner, {
          version: task.version,
          priority: 'HIGH',
        })
        .expect(200);

      const feed = (
        await api
          .get(`/api/projects/${projectId}/activity?limit=100`, owner)
          .expect(200)
      ).body.items as { type: string; data: { changed?: string[] } }[];
      const update = feed.find((entry) => entry.type === 'task.updated');

      expect(update?.data.changed).toEqual(['priority']);
    });
  });

  describe('filters and sorting', () => {
    it('filters by priority and type', async () => {
      await create({ name: 'Urgent bug', priority: 'URGENT', type: 'BUG' });
      await create({ name: 'Urgent task', priority: 'URGENT' });
      await create({ name: 'Low bug', priority: 'LOW', type: 'BUG' });

      expect(
        names(await list('priority=URGENT&sortBy=name&order=asc')),
      ).toEqual(['Urgent bug', 'Urgent task']);
      expect(names(await list('type=BUG&sortBy=name&order=asc'))).toEqual([
        'Low bug',
        'Urgent bug',
      ]);
    });

    it('finds overdue tasks: open and past their due date', async () => {
      await create({ name: 'Late', dueDate: inDays(-2) });
      await create({
        name: 'Late but done',
        dueDate: inDays(-2),
        status: 'DONE',
      });
      await create({ name: 'Upcoming', dueDate: inDays(2) });
      await create({ name: 'Undated' });

      expect(names(await list('overdue=true'))).toEqual(['Late']);
    });

    it('sorts by priority, urgent first when descending', async () => {
      await create({ name: 'a-low', priority: 'LOW' });
      await create({ name: 'b-urgent', priority: 'URGENT' });
      await create({ name: 'c-high', priority: 'HIGH' });

      expect(names(await list('sortBy=priority&order=desc'))).toEqual([
        'b-urgent',
        'c-high',
        'a-low',
      ]);
    });

    it('sorts by due date with undated tasks last in both directions', async () => {
      await create({ name: 'later', dueDate: inDays(5) });
      await create({ name: 'undated' });
      await create({ name: 'sooner', dueDate: inDays(1) });

      expect(names(await list('sortBy=dueDate&order=asc'))).toEqual([
        'sooner',
        'later',
        'undated',
      ]);
      expect(names(await list('sortBy=dueDate&order=desc'))).toEqual([
        'later',
        'sooner',
        'undated',
      ]);
    });

    it('rejects an unknown sort field', async () => {
      await api
        .get(`/api/projects/${projectId}/tasks?sortBy=colour`, owner)
        .expect(400);
    });
  });

  describe('board order', () => {
    const board = async (status = 'TODO') =>
      names(await list(`status=${status}&sortBy=position&order=asc`));

    it('puts a new task at the bottom of its column', async () => {
      await create({ name: 'first' });
      await create({ name: 'second' });
      await create({ name: 'in progress', status: 'IN_PROGRESS' });
      await create({ name: 'third' });

      expect(await board()).toEqual(['first', 'second', 'third']);
      expect(await board('IN_PROGRESS')).toEqual(['in progress']);
    });

    it('moves a card to the top and between two others', async () => {
      const a = await create({ name: 'a' });
      const b = await create({ name: 'b' });
      const c = await create({ name: 'c' });

      await move(c, { afterId: null }).expect(200);
      expect(await board()).toEqual(['c', 'a', 'b']);

      const fresh = (await list('sortBy=position&order=asc')).find(
        (task) => task.id === a.id,
      ) as TaskBody;
      await move(fresh, { afterId: b.id }).expect(200);
      expect(await board()).toEqual(['c', 'b', 'a']);
    });

    it('moves a card to another column and into a place in it', async () => {
      const todo = await create({ name: 'todo' });
      const done1 = await create({ name: 'done-1', status: 'DONE' });
      await create({ name: 'done-2', status: 'DONE' });

      const moved = (
        await move(todo, { status: 'DONE', afterId: done1.id }).expect(200)
      ).body as TaskBody;

      expect(moved.status).toBe('DONE');
      expect(await board('DONE')).toEqual(['done-1', 'todo', 'done-2']);
      expect(await board()).toEqual([]);
    });

    it('keeps the order through many moves into the same gap', async () => {
      const first = await create({ name: 'first' });
      await create({ name: 'last' });
      const movers: TaskBody[] = [];
      for (let i = 0; i < 6; i++) movers.push(await create({ name: `m${i}` }));

      // Every mover is dropped right after "first": the gap after it halves each time.
      for (const mover of movers) {
        const current = (await list('sortBy=position&order=asc')).find(
          (task) => task.id === mover.id,
        ) as TaskBody;
        await move(current, { afterId: first.id }).expect(200);
      }

      expect(await board()).toEqual([
        'first',
        'm5',
        'm4',
        'm3',
        'm2',
        'm1',
        'm0',
        'last',
      ]);
    });

    it('lets members move cards and hides the activity noise', async () => {
      const task = await create({ name: 'quiet' });
      await create({ name: 'other' });

      await move(task, { afterId: null }, member).expect(200);

      const types = (
        await api
          .get(`/api/projects/${projectId}/activity?limit=100`, owner)
          .expect(200)
      ).body.items.map((entry: { type: string }) => entry.type);
      expect(types).not.toContain('task.moved');
    });

    it('answers 409 when the card was changed since the client saw it', async () => {
      const task = await create({ name: 'raced' });
      await api
        .patch(`/api/tasks/${task.id}`, owner, {
          version: task.version,
          name: 'raced (edited)',
        })
        .expect(200);

      await move(task, { afterId: null }).expect(409);
    });

    it('rejects a place after a task of another column and after itself', async () => {
      const task = await create({ name: 'a' });
      const other = await create({ name: 'b', status: 'DONE' });

      await move(task, { afterId: other.id }).expect(400);
      await move(task, { afterId: task.id }).expect(400);
    });

    it('rejects an unknown status', async () => {
      const task = await create({ name: 'a' });

      await move(task, { status: 'ARCHIVED' }).expect(400);
    });

    it('needs a token and treats a foreign task as missing', async () => {
      const task = await create({ name: 'private' });

      await api
        .post(`/api/tasks/${task.id}/move`, undefined, {
          version: task.version,
        })
        .expect(401);
      await move(task, { afterId: null }, outsider).expect(404);
    });
  });
});

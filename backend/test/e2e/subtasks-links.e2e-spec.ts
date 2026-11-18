import { INestApplication } from '@nestjs/common';
import { createTestApp } from '../utils/create-test-app';
import { cleanDatabase } from '../utils/db';
import { Api, TestUser, createApi } from '../utils/api';

interface TaskBody {
  id: number;
  name: string;
  status: string;
  version: number;
  parentId: number | null;
  parent?: { id: number; name: string } | null;
  subtasks: { done: number; total: number };
  openBlockers: number;
}

interface LinkBody {
  id: number;
  type: string;
  direction: 'outgoing' | 'incoming';
  task: { id: number; name: string; status: string };
}

describe('Subtasks and task links (e2e)', () => {
  let app: INestApplication;
  let api: Api;
  let owner: TestUser;
  let member: TestUser;
  let outsider: TestUser;
  let projectId: number;
  let otherProjectId: number;

  const create = async (
    body: object,
    user: TestUser = owner,
    project = projectId,
  ) =>
    (await api.post(`/api/projects/${project}/tasks`, user, body).expect(201))
      .body as TaskBody;

  const get = async (id: number, user: TestUser = owner) =>
    (await api.get(`/api/tasks/${id}`, user).expect(200)).body as TaskBody;

  const links = async (id: number, user: TestUser = owner) =>
    (await api.get(`/api/tasks/${id}/links`, user).expect(200))
      .body as LinkBody[];

  const link = (
    from: number,
    to: number,
    type: string,
    user: TestUser = owner,
  ) => api.post(`/api/tasks/${from}/links`, user, { toTaskId: to, type });

  beforeAll(async () => {
    app = await createTestApp();
    api = createApi(app);
    await cleanDatabase(api.prisma);
    owner = await api.signUp('owner');
    member = await api.signUp('member');
    outsider = await api.signUp('outsider');
    projectId = (
      await api.post('/api/projects', owner, { name: 'Main' }).expect(201)
    ).body.id;
    await api
      .post(`/api/projects/${projectId}/members`, owner, {
        email: member.email,
      })
      .expect(201);
    otherProjectId = (
      await api.post('/api/projects', owner, { name: 'Other' }).expect(201)
    ).body.id;
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(async () => {
    await api.prisma.task.deleteMany({
      where: { projectId: { in: [projectId, otherProjectId] } },
    });
  });

  describe('subtasks', () => {
    it('creates a subtask under a parent and shows the parent on both', async () => {
      const parent = await create({ name: 'Parent' });

      const sub = await create({ name: 'Sub', parentId: parent.id }, member);

      expect(sub.parentId).toBe(parent.id);
      expect(sub.parent).toEqual({ id: parent.id, name: 'Parent' });
      expect((await get(parent.id)).parent).toBeNull();
    });

    it('counts the finished subtasks of a parent in lists and in its details', async () => {
      const parent = await create({ name: 'Parent' });
      await create({ name: 'a', parentId: parent.id, status: 'DONE' });
      await create({ name: 'b', parentId: parent.id, status: 'DONE' });
      await create({ name: 'c', parentId: parent.id });
      await create({ name: 'not mine' });

      expect((await get(parent.id)).subtasks).toEqual({ done: 2, total: 3 });
      const page = (
        await api
          .get(`/api/projects/${projectId}/tasks?sortBy=name&order=asc`, owner)
          .expect(200)
      ).body.items as TaskBody[];
      expect(page.find((task) => task.id === parent.id)?.subtasks).toEqual({
        done: 2,
        total: 3,
      });
      expect(page.find((task) => task.name === 'not mine')?.subtasks).toEqual({
        done: 0,
        total: 0,
      });
    });

    it('lists the subtasks of one task with ?parentId=', async () => {
      const parent = await create({ name: 'Parent' });
      await create({ name: 'child', parentId: parent.id });
      await create({ name: 'other' });

      const items = (
        await api
          .get(`/api/projects/${projectId}/tasks?parentId=${parent.id}`, owner)
          .expect(200)
      ).body.items as TaskBody[];

      expect(items.map((task) => task.name)).toEqual(['child']);
    });

    it('refuses a parent from another project, a missing parent and a subtask as a parent', async () => {
      const foreign = await create({ name: 'Foreign' }, owner, otherProjectId);
      const parent = await create({ name: 'Parent' });
      const sub = await create({ name: 'Sub', parentId: parent.id });

      for (const parentId of [foreign.id, 999999, sub.id]) {
        await api
          .post(`/api/projects/${projectId}/tasks`, owner, {
            name: 'Bad',
            parentId,
          })
          .expect(400);
      }
    });

    it('turns a task into a subtask, back into a task, and refuses the impossible', async () => {
      const parent = await create({ name: 'Parent' });
      const other = await create({ name: 'Other' });
      const withChild = await create({ name: 'Has a child' });
      await create({ name: 'child', parentId: withChild.id });

      const moved = (
        await api
          .patch(`/api/tasks/${other.id}`, member, {
            version: other.version,
            parentId: parent.id,
          })
          .expect(200)
      ).body as TaskBody;
      expect(moved.parentId).toBe(parent.id);

      const freed = (
        await api
          .patch(`/api/tasks/${other.id}`, member, {
            version: moved.version,
            parentId: null,
          })
          .expect(200)
      ).body as TaskBody;
      expect(freed.parentId).toBeNull();

      // Its own subtask, and a task with subtasks becoming a subtask: both would make a tree.
      await api
        .patch(`/api/tasks/${parent.id}`, owner, {
          version: parent.version,
          parentId: parent.id,
        })
        .expect(400);
      await api
        .patch(`/api/tasks/${withChild.id}`, owner, {
          version: withChild.version,
          parentId: parent.id,
        })
        .expect(400);
    });

    it('deletes the subtasks together with their parent', async () => {
      const parent = await create({ name: 'Parent' });
      const sub = await create({ name: 'Sub', parentId: parent.id });

      await api.del(`/api/tasks/${parent.id}`, owner).expect(204);

      await api.get(`/api/tasks/${sub.id}`, owner).expect(404);
    });

    it('does not let an outsider create a subtask in the project', async () => {
      const parent = await create({ name: 'Parent' });

      await api
        .post(`/api/projects/${projectId}/tasks`, outsider, {
          name: 'Sub',
          parentId: parent.id,
        })
        .expect(404);
    });
  });

  describe('links', () => {
    it('needs a token, and an outsider sees nothing', async () => {
      const a = await create({ name: 'A' });
      const b = await create({ name: 'B' });
      const made = (await link(a.id, b.id, 'BLOCKS').expect(201)).body;

      await api.get(`/api/tasks/${a.id}/links`).expect(401);
      await api
        .post(`/api/tasks/${a.id}/links`, undefined, {
          toTaskId: b.id,
          type: 'BLOCKS',
        })
        .expect(401);
      await api.del(`/api/links/${made.id}`).expect(401);
      await api.get(`/api/tasks/${a.id}/links`, outsider).expect(404);
      await link(a.id, b.id, 'RELATES', outsider).expect(404);
      await api.del(`/api/links/${made.id}`, outsider).expect(404);
    });

    it('shows a link from both ends, each from its own point of view', async () => {
      const a = await create({ name: 'A' });
      const b = await create({ name: 'B' });

      await link(a.id, b.id, 'BLOCKS', member).expect(201);

      expect(await links(a.id)).toMatchObject([
        { type: 'BLOCKS', direction: 'outgoing', task: { id: b.id } },
      ]);
      expect(await links(b.id)).toMatchObject([
        { type: 'BLOCKS', direction: 'incoming', task: { id: a.id } },
      ]);
    });

    it('rejects a task of another project, itself, an unknown type and a repeat', async () => {
      const a = await create({ name: 'A' });
      const b = await create({ name: 'B' });
      const foreign = await create({ name: 'F' }, owner, otherProjectId);

      await link(a.id, foreign.id, 'RELATES').expect(400);
      await link(a.id, a.id, 'RELATES').expect(400);
      await link(a.id, b.id, 'LOVES').expect(400);
      await link(a.id, b.id, 'DUPLICATES').expect(201);
      await link(a.id, b.id, 'DUPLICATES').expect(409);
      // "B duplicates A" says the same thing as "A duplicates B".
      await link(b.id, a.id, 'DUPLICATES').expect(409);
      // Another type for the same pair is another fact.
      await link(a.id, b.id, 'RELATES').expect(201);
    });

    it('refuses "blocks" that would close a circle, directly or through other tasks', async () => {
      const a = await create({ name: 'A' });
      const b = await create({ name: 'B' });
      const c = await create({ name: 'C' });
      await link(a.id, b.id, 'BLOCKS').expect(201);
      await link(b.id, c.id, 'BLOCKS').expect(201);

      const direct = await link(b.id, a.id, 'BLOCKS').expect(400);
      expect(direct.body.message).toMatch(/circle/);
      await link(c.id, a.id, 'BLOCKS').expect(400);
      // The chain itself and a shortcut along it are fine.
      await link(a.id, c.id, 'BLOCKS').expect(201);
    });

    it('marks a task as blocked until its blockers are done', async () => {
      const blocker = await create({ name: 'Blocker' });
      const blocked = await create({ name: 'Blocked' });
      await link(blocker.id, blocked.id, 'BLOCKS').expect(201);

      expect((await get(blocked.id)).openBlockers).toBe(1);
      expect((await get(blocker.id)).openBlockers).toBe(0);

      await api
        .patch(`/api/tasks/${blocker.id}`, owner, {
          version: blocker.version,
          status: 'DONE',
        })
        .expect(200);

      expect((await get(blocked.id)).openBlockers).toBe(0);
    });

    it('removes a link, which any member may do, and the task loses its mark', async () => {
      const a = await create({ name: 'A' });
      const b = await create({ name: 'B' });
      const made = (await link(a.id, b.id, 'BLOCKS', owner).expect(201)).body;

      await api.del(`/api/links/${made.id}`, member).expect(204);

      expect(await links(a.id)).toEqual([]);
      expect((await get(b.id)).openBlockers).toBe(0);
      await api.del(`/api/links/${made.id}`, member).expect(404);
    });

    it('removes the links of a task that is deleted', async () => {
      const a = await create({ name: 'A' });
      const b = await create({ name: 'B' });
      await link(a.id, b.id, 'RELATES').expect(201);

      await api.del(`/api/tasks/${a.id}`, owner).expect(204);

      expect(await links(b.id)).toEqual([]);
    });

    it('records linking and unlinking in the activity feed', async () => {
      const a = await create({ name: 'A' });
      const b = await create({ name: 'B' });
      const made = (await link(a.id, b.id, 'BLOCKS').expect(201)).body;
      await api.del(`/api/links/${made.id}`, owner).expect(204);

      const feed = (
        await api
          .get(`/api/projects/${projectId}/activity?limit=100`, owner)
          .expect(200)
      ).body.items as {
        type: string;
        entityId: number;
        data: { link?: string };
      }[];
      // The feed also holds what earlier tests did in this project: only this task's entries count.
      const mine = feed.filter((entry) => entry.entityId === a.id);

      expect(mine.map((entry) => entry.type)).toEqual(
        expect.arrayContaining(['task.linked', 'task.unlinked']),
      );
      expect(
        mine.find((entry) => entry.type === 'task.linked')?.data.link,
      ).toBe('BLOCKS');
    });
  });
});

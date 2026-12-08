import { INestApplication } from '@nestjs/common';
import {
  LlmError,
  type LlmAdapter,
  type LlmCompletion,
  type LlmCompletionRequest,
} from '../../src/common/llm/llm.types';
import { createApi, type Api, type TestUser } from '../utils/api';
import { createTestApp } from '../utils/create-test-app';
import { cleanDatabase } from '../utils/db';

/** Stands in for a model: searches the project once, then answers with fixed suggestions. */
class FakeModel implements LlmAdapter {
  readonly provider = 'fake';
  readonly model = 'fake-1';
  failure: LlmError | null = null;
  requests: LlmCompletionRequest[] = [];

  complete(request: LlmCompletionRequest): Promise<LlmCompletion> {
    this.requests.push(request);
    if (this.failure) return Promise.reject(this.failure);
    const searching = request.tools && request.messages.length === 1;
    return Promise.resolve({
      text: JSON.stringify({
        subtasks: [
          { name: 'Design the form', description: 'd', priority: 'HIGH' },
          { name: 'design the FORM', description: 'again', priority: 'LOW' },
          { name: 'Write tests', description: 'd', priority: 'MEDIUM' },
        ],
      }),
      toolCalls: searching
        ? [
            {
              id: '1',
              name: 'search_project_tasks',
              input: { query: 'login' },
            },
          ]
        : [],
      replay: null,
      usage: { inputTokens: 100, outputTokens: 20 },
    });
  }
}

describe('AI subtask suggestions (e2e)', () => {
  let app: INestApplication;
  let api: Api;
  const model = new FakeModel();
  let owner: TestUser;
  let member: TestUser;
  let outsider: TestUser;
  let projectId: number;
  let taskId: number;

  beforeAll(async () => {
    app = await createTestApp({ llmAdapter: model });
    api = createApi(app);
    await cleanDatabase(api.prisma);
    owner = await api.signUp('ai-owner');
    member = await api.signUp('ai-member');
    outsider = await api.signUp('ai-outsider');

    const project = async (user: TestUser, name: string) =>
      (await api.post('/api/projects', user, { name }).expect(201)).body
        .id as number;
    projectId = await project(owner, 'Mine');
    await api
      .post(`/api/projects/${projectId}/members`, owner, {
        email: member.email,
      })
      .expect(201);
    const foreign = await project(outsider, 'Theirs');
    const task = async (user: TestUser, id: number, name: string) =>
      (await api.post(`/api/projects/${id}/tasks`, user, { name }).expect(201))
        .body.id as number;
    taskId = await task(owner, projectId, 'Build the login page');
    await task(outsider, foreign, 'Secret login plan');
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(() => {
    model.failure = null;
    model.requests = [];
  });

  const suggest = (user?: TestUser, id = taskId) =>
    api.post(`/api/tasks/${id}/subtask-suggestions`, user);

  it('tells that suggestions are on', async () => {
    await api
      .get('/api/ai/status', owner)
      .expect(200, { enabled: true, provider: 'fake' });
    await api.get('/api/ai/status').expect(401);
  });

  it('suggests without saving anything and without repeats', async () => {
    const res = await suggest(member).expect(200);

    expect(res.body.items.map((item: { name: string }) => item.name)).toEqual([
      'Design the form',
      'Write tests',
    ]);
    expect(await api.prisma.task.count({ where: { parentId: taskId } })).toBe(
      0,
    );
    expect(await api.prisma.aiUsage.findFirst()).toMatchObject({
      userId: member.id,
      taskId,
      outcome: 'ok',
      inputTokens: 300,
      toolCalls: 1,
    });
  });

  it('lets the model search only the project of the task', async () => {
    await suggest(owner).expect(200);

    const toolResult = JSON.stringify(model.requests[1].messages);
    expect(toolResult).toContain('Build the login page');
    expect(toolResult).not.toContain('Secret login plan');
  });

  it('refuses a stranger and a missing token before calling the model', async () => {
    await suggest(outsider).expect(404);
    await suggest().expect(401);
    expect(model.requests).toHaveLength(0);
  });

  it.each([
    ['refused', 422],
    ['rate_limited', 503],
    ['auth', 503],
    ['timeout', 504],
    ['invalid_output', 502],
  ] as const)('answers %s with %i', async (kind, status) => {
    model.failure = new LlmError(kind, 'provider says: secret detail');

    const res = await suggest(owner).expect(status);

    expect(JSON.stringify(res.body)).not.toContain('secret detail');
  });

  it('creates the chosen subtasks in order', async () => {
    const res = await api
      .post(`/api/tasks/${taskId}/subtasks`, member, {
        items: [{ name: 'First', priority: 'HIGH' }, { name: 'Second' }],
      })
      .expect(201);

    expect(res.body).toMatchObject([
      { name: 'First', priority: 'HIGH', parentId: taskId },
      { name: 'Second', priority: 'MEDIUM', parentId: taskId },
    ]);
    expect(res.body[0].position).toBeLessThan(res.body[1].position);

    // A subtask cannot be split further.
    await suggest(owner, res.body[0].id).expect(400);
    await api
      .post(`/api/tasks/${res.body[0].id}/subtasks`, owner, {
        items: [{ name: 'deeper' }],
      })
      .expect(400);
  });

  it('checks access and input when creating', async () => {
    const path = `/api/tasks/${taskId}/subtasks`;
    const body = { items: [{ name: 'x' }] };

    await api.post(path, outsider, body).expect(404);
    await api.post(path, undefined, body).expect(401);
    await api.post(path, owner, { items: [] }).expect(400);
    await api.post(path, owner, { items: [{ name: '  ' }] }).expect(400);
    await api
      .post(path, owner, { items: [{ name: 'x', createdById: 1 }] })
      .expect(400);
  });

  it('stops at the daily limit', async () => {
    await api.prisma.aiUsage.createMany({
      data: Array.from({ length: 20 }, () => ({
        userId: owner.id,
        taskId,
        provider: 'fake',
        model: 'fake-1',
      })),
    });

    await suggest(owner).expect(429);
    expect(model.requests).toHaveLength(0);
  });
});

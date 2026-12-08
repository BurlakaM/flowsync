import { z } from 'zod';
import { LlmService, type LlmTool } from './llm.service';
import {
  LlmError,
  type LlmCompletion,
  type LlmCompletionRequest,
} from './llm.types';

const schema = z.object({ answer: z.string() });

const reply = (patch: Partial<LlmCompletion> = {}): LlmCompletion => ({
  text: '{"answer":"ok"}',
  toolCalls: [],
  replay: 'turn',
  usage: { inputTokens: 10, outputTokens: 5 },
  ...patch,
});

function setup(...replies: (LlmCompletion | LlmError)[]) {
  const requests: LlmCompletionRequest[] = [];
  const service = new LlmService({
    provider: 'fake',
    model: 'fake-1',
    complete: (request) => {
      requests.push(structuredClone({ ...request, signal: undefined! }));
      const next = replies.shift()!;
      return next instanceof LlmError
        ? Promise.reject(next)
        : Promise.resolve(next);
    },
  });
  return { service, requests };
}

const request = {
  system: 'system',
  prompt: 'prompt',
  schemaName: 'result',
  schema,
  signal: new AbortController().signal,
};

const search: LlmTool = {
  name: 'search',
  description: 'search',
  parameters: { type: 'object' },
  execute: () => Promise.resolve('found: nothing'),
};

describe('LlmService', () => {
  it('asks once for a schema-shaped answer when there are no tools', async () => {
    const { service, requests } = setup(reply());

    await expect(service.generate(request)).resolves.toEqual({
      data: { answer: 'ok' },
      usage: { inputTokens: 10, outputTokens: 5 },
      toolCalls: 0,
    });
    expect(requests).toHaveLength(1);
    expect(requests[0].jsonSchema?.schema).toMatchObject({
      type: 'object',
      required: ['answer'],
      additionalProperties: false,
    });
  });

  it('runs the tools first and gives their results to a separate final request', async () => {
    const { service, requests } = setup(
      reply({ toolCalls: [{ id: '1', name: 'search', input: { q: 'a' } }] }),
      reply({ text: '' }),
      reply(),
    );

    const result = await service.generate({ ...request, tools: [search] });

    expect(result.toolCalls).toBe(1);
    expect(result.usage).toEqual({ inputTokens: 30, outputTokens: 15 });
    expect(requests[1].messages).toEqual([
      { role: 'user', content: 'prompt' },
      { role: 'assistant', replay: 'turn' },
      {
        role: 'tool',
        results: [{ id: '1', content: 'found: nothing', isError: false }],
      },
    ]);
    // Never tools and a schema in one request.
    expect(requests[0].jsonSchema).toBeUndefined();
    expect(requests[2].tools).toBeUndefined();
    expect(requests[2].messages[0]).toMatchObject({
      content: expect.stringContaining('found: nothing'),
    });
  });

  it('tells the model to look things up first, only while it has the tools', async () => {
    const { service, requests } = setup(reply({ text: '' }), reply());

    await service.generate({ ...request, tools: [search] });

    expect(requests[0].system).toContain('research step');
    expect(requests[1].system).toBe('system');
  });

  it('stops the tool loop after two rounds', async () => {
    const again = () =>
      reply({ toolCalls: [{ id: '1', name: 'search', input: {} }] });
    const { service, requests } = setup(again(), again(), reply());

    await service.generate({ ...request, tools: [search] });

    expect(requests).toHaveLength(3);
  });

  it('answers without tools when the model produces a broken tool call', async () => {
    const { service } = setup(new LlmError('invalid_output', 'bad'), reply());

    await expect(
      service.generate({ ...request, tools: [search] }),
    ).resolves.toMatchObject({ toolCalls: 0 });
  });

  it('asks again when the answer does not match the schema', async () => {
    const { service, requests } = setup(
      reply({ text: '{"wrong":1}' }),
      reply({ text: '```json\n{"answer":"fixed"}\n```' }),
    );

    const result = await service.generate(request);

    expect(result.data).toEqual({ answer: 'fixed' });
    expect(requests[1].messages[0]).toMatchObject({
      content: expect.stringContaining('rejected'),
    });
  });

  it('gives up with the tokens already spent', async () => {
    const { service } = setup(
      reply({ text: 'no' }),
      reply({ text: 'still no' }),
    );

    await expect(service.generate(request)).rejects.toMatchObject({
      kind: 'invalid_output',
      usage: { inputTokens: 20, outputTokens: 10 },
    });
  });

  it('reports that no provider is configured', async () => {
    const service = new LlmService(null);

    expect(service.enabled).toBe(false);
    await expect(service.generate(request)).rejects.toMatchObject({
      kind: 'unavailable',
    });
  });
});

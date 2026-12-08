import { OpenAiCompatibleAdapter } from './openai-compatible.adapter';
import type { LlmCompletionRequest } from './llm.types';

const adapter = new OpenAiCompatibleAdapter({
  provider: 'groq',
  baseUrl: 'https://llm.test/v1/',
  model: 'model-1',
  apiKey: 'secret-key',
  maxTokensParam: 'max_completion_tokens',
  maxOutputTokens: 100,
  reasoningEffort: 'low',
  jsonMode: 'schema',
});

const request = (
  patch: Partial<LlmCompletionRequest> = {},
): LlmCompletionRequest => ({
  system: 'system',
  messages: [{ role: 'user', content: 'hi' }],
  signal: new AbortController().signal,
  ...patch,
});

const ok = (message: object, finish_reason = 'stop') =>
  Response.json({
    choices: [{ finish_reason, message }],
    usage: { prompt_tokens: 7, completion_tokens: 3 },
  });

const fetchMock = vi.fn<typeof fetch>();
const sentBody = () =>
  JSON.parse(fetchMock.mock.calls[0][1]!.body as string) as Record<
    string,
    unknown
  >;

describe('OpenAiCompatibleAdapter', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock);
    fetchMock.mockReset();
  });
  afterEach(() => vi.unstubAllGlobals());

  it('sends a strict JSON schema and reads the answer and the usage', async () => {
    fetchMock.mockResolvedValue(ok({ content: '{}' }));

    const result = await adapter.complete(
      request({ jsonSchema: { name: 'r', schema: { type: 'object' } } }),
    );

    expect(result).toMatchObject({
      text: '{}',
      toolCalls: [],
      usage: { inputTokens: 7, outputTokens: 3 },
    });
    expect(fetchMock.mock.calls[0][0]).toBe(
      'https://llm.test/v1/chat/completions',
    );
    expect(sentBody()).toMatchObject({
      model: 'model-1',
      max_completion_tokens: 100,
      reasoning_effort: 'low',
      response_format: { type: 'json_schema', json_schema: { strict: true } },
    });
  });

  it('translates tool calls in both directions', async () => {
    fetchMock.mockResolvedValue(
      ok(
        {
          content: null,
          tool_calls: [
            {
              id: 'c1',
              function: { name: 'search', arguments: '{"query":"x"}' },
            },
          ],
        },
        'tool_calls',
      ),
    );

    const first = await adapter.complete(
      request({
        tools: [{ name: 'search', description: 'd', parameters: {} }],
      }),
    );
    expect(first.toolCalls).toEqual([
      { id: 'c1', name: 'search', input: { query: 'x' } },
    ]);

    fetchMock.mockClear();
    fetchMock.mockResolvedValue(ok({ content: 'done' }));
    await adapter.complete(
      request({
        messages: [
          { role: 'assistant', replay: first.replay },
          {
            role: 'tool',
            results: [{ id: 'c1', content: 'r', isError: false }],
          },
        ],
      }),
    );
    expect(sentBody().messages).toMatchObject([
      { role: 'system' },
      { role: 'assistant', tool_calls: [{ id: 'c1', type: 'function' }] },
      { role: 'tool', tool_call_id: 'c1', content: 'r' },
    ]);
  });

  it.each([
    [401, '', 'auth'],
    [413, '', 'rate_limited'],
    [404, 'model not found', 'bad_request'],
    [400, '{"error":{"failed_generation":"{"}}', 'invalid_output'],
  ])('maps HTTP %i to %s', async (status, body, kind) => {
    fetchMock.mockResolvedValue(new Response(body, { status }));

    await expect(adapter.complete(request())).rejects.toMatchObject({ kind });
  });

  it('retries a short rate limit once', async () => {
    fetchMock
      .mockResolvedValueOnce(
        new Response('', { status: 429, headers: { 'retry-after': '0' } }),
      )
      .mockResolvedValueOnce(ok({ content: 'x' }));

    await expect(adapter.complete(request())).resolves.toMatchObject({
      text: 'x',
    });
  });

  it('does not wait for a long rate limit', async () => {
    fetchMock.mockResolvedValue(
      new Response('', { status: 429, headers: { 'retry-after': '3600' } }),
    );

    await expect(adapter.complete(request())).rejects.toMatchObject({
      kind: 'rate_limited',
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('reports a timeout when the deadline has passed', async () => {
    fetchMock.mockRejectedValue(new Error('aborted'));

    await expect(
      adapter.complete(request({ signal: AbortSignal.abort() })),
    ).rejects.toMatchObject({ kind: 'timeout' });
  });

  it('reports a cut-off answer', async () => {
    fetchMock.mockResolvedValue(ok({ content: '{' }, 'length'));

    await expect(adapter.complete(request())).rejects.toMatchObject({
      kind: 'invalid_output',
    });
  });
});

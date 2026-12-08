import Anthropic from '@anthropic-ai/sdk';
import { AnthropicAdapter } from './anthropic.adapter';
import { createLlmAdapter } from './providers';
import type { LlmCompletionRequest } from './llm.types';

const request: LlmCompletionRequest = {
  system: 'system',
  messages: [{ role: 'user', content: 'hi' }],
  jsonSchema: { name: 'r', schema: { type: 'object' } },
  signal: new AbortController().signal,
};

function setup(model: string, response: object | Error) {
  const create = vi.fn<(params: object, options: object) => Promise<object>>(
    () =>
      response instanceof Error
        ? Promise.reject(response)
        : Promise.resolve(response),
  );
  const adapter = new AnthropicAdapter(
    { apiKey: 'k', model, maxOutputTokens: 16000, effort: 'low' },
    { beta: { messages: { create } } } as unknown as Anthropic,
  );
  return { adapter, create };
}

const message = (patch: object = {}) => ({
  stop_reason: 'end_turn',
  content: [{ type: 'text', text: '{}' }],
  usage: { input_tokens: 4, output_tokens: 2 },
  ...patch,
});

describe('AnthropicAdapter', () => {
  it('asks for structured output and turns on the server fallback where it exists', async () => {
    const { adapter, create } = setup('claude-opus-5-5', message());

    await expect(adapter.complete(request)).resolves.toMatchObject({
      text: '{}',
      usage: { inputTokens: 4, outputTokens: 2 },
    });
    expect(create.mock.calls[0][0]).toMatchObject({
      output_config: { effort: 'low', format: { type: 'json_schema' } },
      fallbacks: 'default',
      betas: ['server-side-fallback-2026-07-01'],
    });
  });

  it('sends no fallback for a model without it', async () => {
    const { adapter, create } = setup('claude-haiku-5-5', message());

    await adapter.complete(request);

    expect(create.mock.calls[0][0]).not.toHaveProperty('fallbacks');
  });

  it('reads tool calls and keeps the turn for replay', async () => {
    const content = [
      { type: 'tool_use', id: 't1', name: 'search', input: { query: 'x' } },
    ];
    const { adapter } = setup('claude-opus-5-5', message({ content }));

    await expect(adapter.complete(request)).resolves.toMatchObject({
      toolCalls: [{ id: 't1', name: 'search', input: { query: 'x' } }],
      replay: content,
    });
  });

  it.each([
    ['refusal', 'refused'],
    ['max_tokens', 'invalid_output'],
  ])('maps stop_reason %s to %s', async (stop_reason, kind) => {
    const { adapter } = setup('claude-opus-5-5', message({ stop_reason }));

    await expect(adapter.complete(request)).rejects.toMatchObject({ kind });
  });

  it('maps SDK errors', async () => {
    const error = new Anthropic.RateLimitError(429, {}, 'slow', new Headers());
    const { adapter } = setup('claude-opus-5-5', error);

    await expect(adapter.complete(request)).rejects.toMatchObject({
      kind: 'rate_limited',
    });
  });

  it('is chosen by configuration alone', () => {
    const settings = {
      model: 'm',
      apiKey: 'k',
      maxOutputTokens: 100,
      jsonMode: 'schema' as const,
    };

    expect(
      createLlmAdapter({ ...settings, provider: 'anthropic' }),
    ).toBeInstanceOf(AnthropicAdapter);
    expect(
      createLlmAdapter({
        ...settings,
        provider: 'groq',
        baseUrl: 'https://x.test',
      })?.provider,
    ).toBe('groq');
    expect(createLlmAdapter(null)).toBeNull();
  });
});

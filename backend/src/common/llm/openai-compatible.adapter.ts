import { z } from 'zod';
import {
  LlmError,
  type LlmAdapter,
  type LlmCompletion,
  type LlmCompletionRequest,
  type LlmMessage,
} from './llm.types';

export interface OpenAiCompatibleOptions {
  provider: string;
  baseUrl: string;
  model: string;
  apiKey?: string;
  /** Vendors disagree on the name of the output limit. */
  maxTokensParam: 'max_tokens' | 'max_completion_tokens';
  maxOutputTokens: number;
  reasoningEffort?: 'low' | 'medium' | 'high';
  /** `object` is for servers that cannot enforce a JSON schema: the schema is then described in the prompt. */
  jsonMode: 'schema' | 'object';
}

const toolCallSchema = z.object({
  id: z.string(),
  type: z.string().optional(),
  function: z.object({ name: z.string(), arguments: z.string() }),
});

const responseSchema = z.object({
  choices: z
    .array(
      z.object({
        finish_reason: z.string().nullish(),
        message: z.object({
          content: z.string().nullish(),
          refusal: z.string().nullish(),
          tool_calls: z.array(toolCallSchema).nullish(),
        }),
      }),
    )
    .min(1),
  usage: z
    .object({ prompt_tokens: z.number(), completion_tokens: z.number() })
    .nullish(),
});

/** The longest `retry-after` worth waiting for while a person looks at a spinner. */
const MAX_RETRY_WAIT_S = 10;

function toolInput(raw: string): unknown {
  try {
    return JSON.parse(raw || '{}') as unknown;
  } catch {
    return null; // the tool's own validation rejects it and tells the model
  }
}

function toError(status: number, body: string): LlmError {
  // The body may quote the prompt, so only its start is kept, for the log.
  const message = `HTTP ${status}: ${body.slice(0, 300)}`;
  if (status === 401 || status === 403) return new LlmError('auth', message);
  // Groq answers 413 when one request is bigger than the tokens-per-minute limit.
  if (status === 429 || status === 413) {
    return new LlmError('rate_limited', message);
  }
  if (/failed_generation|does not match the expected schema/i.test(body)) {
    return new LlmError('invalid_output', message);
  }
  if (status >= 500 || status === 498) {
    return new LlmError('unavailable', message);
  }
  return new LlmError('bad_request', message);
}

/**
 * The OpenAI "chat completions" protocol, spoken by Groq, OpenRouter, Ollama, Gemini, OpenAI and most
 * self-hosted servers. Plain `fetch`: one endpoint does not justify another SDK.
 */
export class OpenAiCompatibleAdapter implements LlmAdapter {
  readonly provider: string;
  readonly model: string;

  constructor(private readonly options: OpenAiCompatibleOptions) {
    this.provider = options.provider;
    this.model = options.model;
  }

  async complete(request: LlmCompletionRequest): Promise<LlmCompletion> {
    const response = await this.send(this.body(request), request.signal);
    const parsed = responseSchema.safeParse(response);
    if (!parsed.success) {
      throw new LlmError(
        'unavailable',
        'Unexpected response from the provider',
      );
    }
    const [choice] = parsed.data.choices;
    const usage = {
      inputTokens: parsed.data.usage?.prompt_tokens ?? 0,
      outputTokens: parsed.data.usage?.completion_tokens ?? 0,
    };
    if (choice.message.refusal || choice.finish_reason === 'content_filter') {
      throw new LlmError('refused', 'The model declined', usage);
    }
    if (choice.finish_reason === 'length') {
      throw new LlmError('invalid_output', 'The answer was cut off', usage);
    }

    const toolCalls = choice.message.tool_calls ?? [];
    return {
      text: choice.message.content ?? '',
      toolCalls: toolCalls.map((call) => ({
        id: call.id,
        name: call.function.name,
        input: toolInput(call.function.arguments),
      })),
      // Only the standard fields: reasoning fields differ per vendor and some reject them on the way back.
      replay: {
        role: 'assistant',
        content: choice.message.content ?? null,
        tool_calls: toolCalls.map((call) => ({
          id: call.id,
          type: 'function',
          function: call.function,
        })),
      },
      usage,
    };
  }

  private body(request: LlmCompletionRequest): Record<string, unknown> {
    const { maxTokensParam, maxOutputTokens, reasoningEffort, jsonMode } =
      this.options;
    const json = request.jsonSchema;
    const system =
      json && jsonMode === 'object'
        ? `${request.system}\n\nAnswer with one JSON object that matches this JSON Schema:\n${JSON.stringify(json.schema)}`
        : request.system;

    return {
      model: this.model,
      messages: [
        { role: 'system', content: system },
        ...request.messages.flatMap((message) => this.toWire(message)),
      ],
      [maxTokensParam]: maxOutputTokens,
      ...(reasoningEffort && { reasoning_effort: reasoningEffort }),
      ...(request.tools?.length && {
        tools: request.tools.map((tool) => ({
          type: 'function',
          function: tool,
        })),
        tool_choice: 'auto',
      }),
      ...(json && {
        response_format:
          jsonMode === 'object'
            ? { type: 'json_object' }
            : {
                type: 'json_schema',
                json_schema: {
                  name: json.name,
                  strict: true,
                  schema: json.schema,
                },
              },
      }),
    };
  }

  private toWire(message: LlmMessage): unknown[] {
    switch (message.role) {
      case 'user':
        return [{ role: 'user', content: message.content }];
      case 'assistant':
        return [message.replay];
      case 'tool':
        return message.results.map((result) => ({
          role: 'tool',
          tool_call_id: result.id,
          content: result.content,
        }));
    }
  }

  /** One retry for the failures that usually pass: a short rate limit or a server error. */
  private async send(
    body: Record<string, unknown>,
    signal: AbortSignal,
    retry = true,
  ): Promise<unknown> {
    const url = `${this.options.baseUrl.replace(/\/$/, '')}/chat/completions`;
    let response: Response;
    try {
      response = await fetch(url, {
        method: 'POST',
        signal,
        headers: {
          'Content-Type': 'application/json',
          ...(this.options.apiKey && {
            Authorization: `Bearer ${this.options.apiKey}`,
          }),
        },
        body: JSON.stringify(body),
      });
      if (response.ok) return await response.json();
    } catch (error) {
      if (signal.aborted) {
        throw new LlmError('timeout', 'The provider did not answer in time');
      }
      throw new LlmError('unavailable', `Request failed: ${String(error)}`);
    }

    const wait = Number(response.headers.get('retry-after') ?? 1);
    const transient = response.status === 429 || response.status >= 500;
    if (retry && transient && wait <= MAX_RETRY_WAIT_S) {
      await new Promise((resolve) => setTimeout(resolve, wait * 1000));
      return this.send(body, signal, false);
    }
    throw toError(response.status, await response.text());
  }
}

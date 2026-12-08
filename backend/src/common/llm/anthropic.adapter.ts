import Anthropic from '@anthropic-ai/sdk';
import {
  LlmError,
  type LlmAdapter,
  type LlmCompletion,
  type LlmCompletionRequest,
  type LlmMessage,
} from './llm.types';

export interface AnthropicOptions {
  apiKey: string;
  baseUrl?: string;
  model: string;
  maxOutputTokens: number;
  effort?: 'low' | 'medium' | 'high';
}

/** Models for which the API can retry a declined request on another model by itself. */
const SERVER_FALLBACK = /^claude-(opus-5|sonnet-5-5|fable-5)/;

function toError(error: unknown, signal: AbortSignal): unknown {
  if (signal.aborted) {
    return new LlmError('timeout', 'The provider did not answer in time');
  }
  // Most specific first: every class below extends APIError.
  if (
    error instanceof Anthropic.AuthenticationError ||
    error instanceof Anthropic.PermissionDeniedError
  ) {
    return new LlmError('auth', error.message);
  }
  if (error instanceof Anthropic.RateLimitError) {
    return new LlmError('rate_limited', error.message);
  }
  if (
    error instanceof Anthropic.BadRequestError ||
    error instanceof Anthropic.NotFoundError
  ) {
    return new LlmError('bad_request', error.message);
  }
  if (error instanceof Anthropic.APIError) {
    return new LlmError('unavailable', error.message);
  }
  return error;
}

function toWire(message: LlmMessage): Anthropic.Beta.BetaMessageParam {
  switch (message.role) {
    case 'user':
      return { role: 'user', content: message.content };
    case 'assistant':
      // Returned unchanged, thinking blocks included, as the API requires.
      return {
        role: 'assistant',
        content: message.replay as Anthropic.Beta.BetaContentBlockParam[],
      };
    case 'tool':
      return {
        role: 'user',
        content: message.results.map((result) => ({
          type: 'tool_result',
          tool_use_id: result.id,
          content: result.content,
          is_error: result.isError,
        })),
      };
  }
}

/** Claude through the official SDK, which brings typed errors and its own retries. */
export class AnthropicAdapter implements LlmAdapter {
  readonly provider = 'anthropic';
  readonly model: string;
  private readonly client: Anthropic;

  constructor(
    private readonly options: AnthropicOptions,
    client?: Anthropic,
  ) {
    this.model = options.model;
    this.client =
      client ??
      new Anthropic({
        apiKey: options.apiKey,
        baseURL: options.baseUrl,
        maxRetries: 1,
      });
  }

  async complete(request: LlmCompletionRequest): Promise<LlmCompletion> {
    const { effort, maxOutputTokens } = this.options;
    const format = request.jsonSchema && {
      type: 'json_schema' as const,
      schema: request.jsonSchema.schema,
    };

    let response: Anthropic.Beta.BetaMessage;
    try {
      response = await this.client.beta.messages.create(
        {
          model: this.model,
          max_tokens: maxOutputTokens,
          system: request.system,
          messages: request.messages.map(toWire),
          ...((effort || format) && {
            output_config: { ...(effort && { effort }), format },
          }),
          // No forced tool_choice: current models reject it. The default is "auto".
          ...(request.tools?.length && {
            tools: request.tools.map((tool) => ({
              name: tool.name,
              description: tool.description,
              input_schema:
                tool.parameters as Anthropic.Beta.BetaTool.InputSchema,
              strict: true,
            })),
          }),
          ...(SERVER_FALLBACK.test(this.model) && {
            betas: ['server-side-fallback-2026-07-01'],
            fallbacks: 'default' as const,
          }),
        },
        { signal: request.signal },
      );
    } catch (error) {
      throw toError(error, request.signal);
    }

    const usage = {
      inputTokens: response.usage.input_tokens,
      outputTokens: response.usage.output_tokens,
    };
    if (response.stop_reason === 'refusal') {
      throw new LlmError('refused', 'The model declined', usage);
    }
    if (response.stop_reason === 'max_tokens') {
      throw new LlmError('invalid_output', 'The answer was cut off', usage);
    }

    return {
      text: response.content
        .map((block) => (block.type === 'text' ? block.text : ''))
        .join(''),
      toolCalls: response.content.flatMap((block) =>
        block.type === 'tool_use'
          ? [{ id: block.id, name: block.name, input: block.input }]
          : [],
      ),
      replay: response.content,
      usage,
    };
  }
}

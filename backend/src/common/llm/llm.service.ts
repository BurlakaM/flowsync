import { Inject, Injectable, Logger } from '@nestjs/common';
import { z } from 'zod';
import {
  LLM_ADAPTER,
  LlmError,
  type LlmAdapter,
  type LlmCompletion,
  type LlmCompletionRequest,
  type LlmMessage,
  type LlmToolCall,
  type LlmToolResult,
  type LlmToolSpec,
  type LlmUsage,
} from './llm.types';

export interface LlmTool extends LlmToolSpec {
  /** Gets the raw input from the model and must validate it itself. */
  execute(input: unknown): Promise<string>;
}

export interface GenerateRequest<T> {
  system: string;
  prompt: string;
  schemaName: string;
  schema: z.ZodType<T>;
  tools?: LlmTool[];
  signal: AbortSignal;
}

export interface GenerateResult<T> {
  data: T;
  usage: LlmUsage;
  toolCalls: number;
}

/** The model may look something up this many times before it must answer. */
const MAX_TOOL_ROUNDS = 2;
/**
 * Without this a model reads the instructions of the final answer and writes it at once, never looking
 * anything up.
 */
const RESEARCH_STEP =
  'This is the research step. Call the available tools now to look up what you need. Do not write the final answer: it is requested separately.';
/** One more attempt when the answer does not match the schema. */
const MAX_ANSWER_ATTEMPTS = 2;

/** Some models wrap JSON in a Markdown fence even when asked not to. */
function parseJson(text: string): unknown {
  const body = text.trim().replace(/^```(?:json)?\s*|\s*```$/g, '');
  try {
    return JSON.parse(body) as unknown;
  } catch {
    return undefined; // not JSON: the schema check below reports it
  }
}

/**
 * Everything about talking to a model that does not depend on the vendor: the tool loop, the structured
 * answer, validation, retries and counting tokens.
 */
@Injectable()
export class LlmService {
  private readonly logger = new Logger(LlmService.name);

  constructor(
    @Inject(LLM_ADAPTER) private readonly adapter: LlmAdapter | null,
  ) {}

  get enabled(): boolean {
    return this.adapter !== null;
  }

  get description(): { provider: string; model: string } | null {
    if (!this.adapter) return null;
    return { provider: this.adapter.provider, model: this.adapter.model };
  }

  async generate<T>(request: GenerateRequest<T>): Promise<GenerateResult<T>> {
    const adapter = this.adapter;
    if (!adapter) throw new LlmError('unavailable', 'No LLM provider is set');

    const usage: LlmUsage = { inputTokens: 0, outputTokens: 0 };
    const add = (spent: LlmUsage) => {
      usage.inputTokens += spent.inputTokens;
      usage.outputTokens += spent.outputTokens;
    };
    const call = async (
      completion: LlmCompletionRequest,
    ): Promise<LlmCompletion> => {
      const result = await adapter.complete(completion);
      add(result.usage);
      return result;
    };

    try {
      const findings = request.tools?.length
        ? await this.research(request, request.tools, call, add)
        : [];
      const data = await this.answer(request, findings, call, add);
      return { data, usage, toolCalls: findings.length };
    } catch (error) {
      if (error instanceof LlmError) error.usage = usage;
      throw error;
    }
  }

  /**
   * Lets the model use the tools and keeps what they returned as text. The final answer is a separate
   * request without tools, because some vendors cannot combine tools with a JSON schema.
   */
  private async research(
    request: GenerateRequest<unknown>,
    tools: LlmTool[],
    call: (r: LlmCompletionRequest) => Promise<LlmCompletion>,
    add: (usage: LlmUsage) => void,
  ): Promise<string[]> {
    const messages: LlmMessage[] = [{ role: 'user', content: request.prompt }];
    const findings: string[] = [];
    const specs = tools.map(({ name, description, parameters }) => ({
      name,
      description,
      parameters,
    }));

    for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
      let completion: LlmCompletion;
      try {
        completion = await call({
          system: `${request.system}\n\n${RESEARCH_STEP}`,
          messages,
          tools: specs,
          signal: request.signal,
        });
      } catch (error) {
        // Small models sometimes produce a broken tool call. The tools only help, so go on without them.
        if (
          error instanceof LlmError &&
          (error.kind === 'invalid_output' || error.kind === 'bad_request')
        ) {
          add(error.usage);
          this.logger.warn(`Skipping tools: ${error.message}`);
          break;
        }
        throw error;
      }
      if (completion.toolCalls.length === 0) break;

      const results = await Promise.all(
        completion.toolCalls.map((toolCall) => this.run(tools, toolCall)),
      );
      messages.push(
        { role: 'assistant', replay: completion.replay },
        { role: 'tool', results },
      );
      completion.toolCalls.forEach((toolCall, index) => {
        findings.push(
          `${toolCall.name}(${JSON.stringify(toolCall.input)}) -> ${results[index].content}`,
        );
      });
    }
    return findings;
  }

  private async run(
    tools: LlmTool[],
    call: LlmToolCall,
  ): Promise<LlmToolResult> {
    const tool = tools.find((candidate) => candidate.name === call.name);
    if (!tool) {
      return { id: call.id, content: 'Unknown tool', isError: true };
    }
    try {
      return {
        id: call.id,
        content: await tool.execute(call.input),
        isError: false,
      };
    } catch (error) {
      // The model is told and carries on; the cause goes to our log, not to the vendor.
      this.logger.warn(`Tool ${call.name} failed: ${String(error)}`);
      return { id: call.id, content: 'The tool failed', isError: true };
    }
  }

  private async answer<T>(
    request: GenerateRequest<T>,
    findings: string[],
    call: (r: LlmCompletionRequest) => Promise<LlmCompletion>,
    add: (usage: LlmUsage) => void,
  ): Promise<T> {
    const schema = z.toJSONSchema(request.schema) as Record<string, unknown>;
    delete schema.$schema;
    const prompt = findings.length
      ? `${request.prompt}\n\n<tool_results>\n${findings.join('\n')}\n</tool_results>`
      : request.prompt;

    let problem = '';
    for (let attempt = 1; attempt <= MAX_ANSWER_ATTEMPTS; attempt++) {
      let text: string;
      try {
        ({ text } = await call({
          system: request.system,
          messages: [
            {
              role: 'user',
              content: problem
                ? `${prompt}\n\nYour previous answer was rejected: ${problem}. Return only JSON that matches the schema.`
                : prompt,
            },
          ],
          jsonSchema: { name: request.schemaName, schema },
          signal: request.signal,
        }));
      } catch (error) {
        if (
          error instanceof LlmError &&
          error.kind === 'invalid_output' &&
          attempt < MAX_ANSWER_ATTEMPTS
        ) {
          add(error.usage);
          problem = error.message;
          continue;
        }
        throw error;
      }
      const parsed = request.schema.safeParse(parseJson(text));
      if (parsed.success) return parsed.data;
      problem = parsed.error.issues
        .slice(0, 3)
        .map((issue) => `${issue.path.join('.') || 'root'}: ${issue.message}`)
        .join('; ');
    }
    throw new LlmError('invalid_output', `Invalid answer: ${problem}`);
  }
}

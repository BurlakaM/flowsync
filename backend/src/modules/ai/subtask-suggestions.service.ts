import {
  BadGatewayException,
  GatewayTimeoutException,
  HttpException,
  Injectable,
  Logger,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { z } from 'zod';
import { LlmService, type LlmTool } from '../../common/llm/llm.service';
import { LlmError } from '../../common/llm/llm.types';
import { AppConfigService } from '../../config/app-config.service';
import { TasksService } from '../tasks/tasks.service';
import { AiUsageService } from './ai-usage.service';
import { AiStatusDto, SubtaskSuggestionsDto } from './dto/ai-response.dto';
import { buildPrompt, suggestionSchema, SYSTEM_PROMPT } from './subtask-prompt';

const MAX_SUGGESTIONS = 7;
const searchInput = z.object({ query: z.string().min(1).max(100) });

/** What the person sees. Details of the provider's failure stay in the log. */
function toHttpError(error: LlmError): HttpException {
  switch (error.kind) {
    case 'refused':
      return new UnprocessableEntityException(
        'The AI model declined to answer for this task',
      );
    case 'invalid_output':
      return new BadGatewayException(
        'The AI answer could not be read, please try again',
      );
    case 'timeout':
      return new GatewayTimeoutException(
        'The AI provider took too long, please try again',
      );
    case 'rate_limited':
      return new ServiceUnavailableException(
        'The AI provider is busy, please try again in a minute',
      );
    default:
      return new ServiceUnavailableException(
        'AI suggestions are not available right now',
      );
  }
}

/**
 * Suggests subtasks and writes nothing to the project: a person reviews the suggestions and creates the
 * ones they want with the ordinary task endpoint.
 */
@Injectable()
export class SubtaskSuggestionsService {
  private readonly logger = new Logger(SubtaskSuggestionsService.name);

  constructor(
    private readonly tasks: TasksService,
    private readonly llm: LlmService,
    private readonly usage: AiUsageService,
    private readonly config: AppConfigService,
  ) {}

  status(): AiStatusDto {
    return {
      enabled: this.llm.enabled,
      provider: this.llm.description?.provider ?? null,
    };
  }

  async suggest(
    userId: number,
    taskId: number,
  ): Promise<SubtaskSuggestionsDto> {
    const { task, subtaskNames } = await this.tasks.subtaskContext(
      userId,
      taskId,
    );
    const llm = this.llm.description;
    if (!llm) {
      throw new ServiceUnavailableException('AI suggestions are switched off');
    }

    const reservation = await this.usage.reserve(userId, taskId, llm);
    const startedAt = Date.now();
    const finish = (
      outcome: string,
      usage = { inputTokens: 0, outputTokens: 0 },
      toolCalls = 0,
    ) =>
      this.usage.finish(reservation, {
        outcome,
        ...usage,
        toolCalls,
        durationMs: Date.now() - startedAt,
      });

    try {
      const result = await this.llm.generate({
        system: SYSTEM_PROMPT,
        prompt: buildPrompt(task, subtaskNames),
        schemaName: 'subtasks',
        schema: suggestionSchema,
        tools: this.config.aiTools
          ? [this.searchTool(task.projectId)]
          : undefined,
        signal: AbortSignal.timeout(this.config.aiTimeoutMs),
      });
      await finish('ok', result.usage, result.toolCalls);
      return { items: this.clean(result.data.subtasks, subtaskNames) };
    } catch (error) {
      if (!(error instanceof LlmError)) {
        await finish('error');
        throw error;
      }
      await finish(error.kind, error.usage);
      // The task text is never logged; the provider's message is, to find a wrong key or model name.
      this.logger.warn(`${llm.provider}: ${error.kind}: ${error.message}`);
      throw toHttpError(error);
    }
  }

  /**
   * Read-only, and bound to one project here: the model chooses only the words to search for, so it can
   * never reach a project the user cannot see.
   */
  private searchTool(projectId: number): LlmTool {
    return {
      name: 'search_project_tasks',
      description:
        'Finds tasks that already exist in this project. Use one or two keywords; every word must match.',
      parameters: {
        type: 'object',
        properties: { query: { type: 'string' } },
        required: ['query'],
        additionalProperties: false,
      },
      execute: async (input) => {
        const { query } = searchInput.parse(input);
        const found = await this.tasks.findSimilar(projectId, query);
        return found.length ? JSON.stringify(found) : 'No matching tasks';
      },
    };
  }

  /** The limits the schema cannot express, and no repeats of what already exists. */
  private clean(
    suggestions: z.infer<typeof suggestionSchema>['subtasks'],
    existing: string[],
  ): SubtaskSuggestionsDto['items'] {
    const seen = new Set(existing.map((name) => name.trim().toLowerCase()));
    return suggestions
      .map((item) => ({
        name: item.name.trim().slice(0, 200),
        description: item.description.trim().slice(0, 5000),
        priority: item.priority,
      }))
      .filter(({ name }) => {
        const key = name.toLowerCase();
        if (!name || seen.has(key)) return false;
        seen.add(key);
        return true;
      })
      .slice(0, MAX_SUGGESTIONS);
  }
}

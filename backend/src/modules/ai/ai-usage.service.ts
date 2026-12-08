import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { Counter, Histogram } from 'prom-client';
import { AppConfigService } from '../../config/app-config.service';
import { PrismaService } from '../../database/prisma.service';
import { MetricsService } from '../../metrics/metrics.service';

const DAY_MS = 24 * 60 * 60 * 1000;

export interface AiCallResult {
  outcome: string;
  inputTokens: number;
  outputTokens: number;
  toolCalls: number;
  durationMs: number;
}

/** What AI features cost: one row per request, the per-user limit and the metrics. */
@Injectable()
export class AiUsageService {
  private readonly requests: Counter<'outcome'>;
  private readonly tokens: Counter<'direction'>;
  private readonly duration: Histogram;

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: AppConfigService,
    metrics: MetricsService,
  ) {
    const registers = [metrics.registry];
    this.requests = new Counter({
      name: 'ai_requests_total',
      help: 'AI requests by outcome',
      labelNames: ['outcome'] as const,
      registers,
    });
    this.tokens = new Counter({
      name: 'ai_tokens_total',
      help: 'Tokens spent on AI requests',
      labelNames: ['direction'] as const,
      registers,
    });
    this.duration = new Histogram({
      name: 'ai_request_duration_seconds',
      help: 'Duration of AI requests, all model calls together',
      buckets: [0.5, 1, 2.5, 5, 10, 20, 45, 90],
      registers,
    });
  }

  /**
   * Takes one place of the user's limit BEFORE the model is called, so parallel requests cannot all pass.
   * The count lives in the database, so the limit also holds with several API instances.
   */
  async reserve(
    userId: number,
    taskId: number,
    llm: { provider: string; model: string },
  ): Promise<number> {
    const { id } = await this.prisma.aiUsage.create({
      data: { userId, taskId, ...llm },
      select: { id: true },
    });
    const used = await this.prisma.aiUsage.count({
      where: { userId, createdAt: { gte: new Date(Date.now() - DAY_MS) } },
    });
    if (used > this.config.aiDailyLimit) {
      await this.prisma.aiUsage.delete({ where: { id } });
      throw new HttpException(
        'You have reached the daily limit of AI suggestions',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    return id;
  }

  async finish(id: number, result: AiCallResult): Promise<void> {
    this.requests.inc({ outcome: result.outcome });
    this.tokens.inc({ direction: 'input' }, result.inputTokens);
    this.tokens.inc({ direction: 'output' }, result.outputTokens);
    this.duration.observe(result.durationMs / 1000);
    await this.prisma.aiUsage.update({ where: { id }, data: result });
  }
}

import { HttpException } from '@nestjs/common';
import { mockDeep } from 'vitest-mock-extended';
import type { AppConfigService } from '../../config/app-config.service';
import type { PrismaService } from '../../database/prisma.service';
import { MetricsService } from '../../metrics/metrics.service';
import { AiUsageService } from './ai-usage.service';

function setup(used: number) {
  const prisma = mockDeep<PrismaService>();
  prisma.aiUsage.create.mockResolvedValue({ id: 3 } as never);
  prisma.aiUsage.count.mockResolvedValue(used);
  const metrics = new MetricsService();
  const service = new AiUsageService(
    prisma,
    { aiDailyLimit: 2 } as AppConfigService,
    metrics,
  );
  return { service, prisma, metrics };
}

const llm = { provider: 'p', model: 'm' };

describe('AiUsageService', () => {
  it('reserves a place within the limit', async () => {
    const { service } = setup(2);

    await expect(service.reserve(1, 2, llm)).resolves.toBe(3);
  });

  it('gives the place back and refuses above the limit', async () => {
    const { service, prisma } = setup(3);

    await expect(service.reserve(1, 2, llm)).rejects.toBeInstanceOf(
      HttpException,
    );
    expect(prisma.aiUsage.delete).toHaveBeenCalledWith({ where: { id: 3 } });
  });

  it('stores the result and counts the tokens', async () => {
    const { service, prisma, metrics } = setup(1);
    const result = {
      outcome: 'ok',
      inputTokens: 10,
      outputTokens: 4,
      toolCalls: 1,
      durationMs: 1200,
    };

    await service.finish(3, result);

    expect(prisma.aiUsage.update).toHaveBeenCalledWith({
      where: { id: 3 },
      data: result,
    });
    const text = await metrics.registry.metrics();
    expect(text).toContain('ai_tokens_total{direction="input"} 10');
    expect(text).toContain('ai_requests_total{outcome="ok"} 1');
  });
});

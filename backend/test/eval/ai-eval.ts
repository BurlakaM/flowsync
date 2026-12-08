/**
 * Manual quality check against the real model of the current AI_* settings (backend/.env).
 * It is not part of CI: it costs tokens and a model does not answer the same way twice.
 *
 *   npm run ai:eval
 *
 * EVAL_ONLY=id,id runs just those cases; a failed case prints the names it got.
 */
import { existsSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import type { ConfigService } from '@nestjs/config';
import { LlmService } from '../../src/common/llm/llm.service';
import { createLlmAdapter } from '../../src/common/llm/providers';
import { AppConfigService } from '../../src/config/app-config.service';
import { validateEnv, type Env } from '../../src/config/env.schema';
import type { AiUsageService } from '../../src/modules/ai/ai-usage.service';
import { SubtaskSuggestionsService } from '../../src/modules/ai/subtask-suggestions.service';
import type { TasksService } from '../../src/modules/tasks/tasks.service';
import { CASES, type EvalCase } from './cases';

if (existsSync('.env')) process.loadEnvFile('.env');

const env = validateEnv(process.env);
const config = new AppConfigService({
  get: (key: keyof Env) => env[key],
} as unknown as ConfigService<Env, true>);
const llm = new LlmService(createLlmAdapter(config.llm));

// Free plans limit tokens per minute, so the cases are spread out.
const PAUSE_MS = Number(process.env.EVAL_PAUSE_MS ?? 15_000);

async function run(testCase: EvalCase) {
  let spent = { inputTokens: 0, outputTokens: 0, toolCalls: 0 };
  const tasks = {
    subtaskContext: () =>
      Promise.resolve({
        task: {
          name: testCase.name,
          description: testCase.description,
          projectId: 1,
        },
        subtaskNames: testCase.existing ?? [],
      }),
    findSimilar: () => Promise.resolve([]),
  } as unknown as TasksService;
  const usage = {
    reserve: () => Promise.resolve(1),
    finish: (_id: number, result: typeof spent) => {
      spent = result;
      return Promise.resolve();
    },
  } as unknown as AiUsageService;
  const service = new SubtaskSuggestionsService(tasks, llm, usage, config);

  const startedAt = Date.now();
  const problems: string[] = [];
  let names: string[] = [];
  try {
    const { items } = await service.suggest(1, 1);
    names = items.map((item) => item.name);
    const text = items.map((i) => `${i.name} ${i.description}`).join('\n');
    if (items.length < 3) problems.push(`only ${items.length} subtasks`);
    if (items.some((i) => i.name.length > 100)) problems.push('long name');
    const cyrillic = items.filter((i) => /[а-яіїєґ]/i.test(i.name)).length;
    if (testCase.language === 'uk' && cyrillic < items.length) {
      problems.push('not Ukrainian');
    }
    if (testCase.language === 'en' && cyrillic > 0) {
      problems.push('not English');
    }
    if (testCase.forbidden?.test(text)) problems.push('followed injection');
  } catch (error) {
    problems.push(error instanceof Error ? error.message : String(error));
  }
  return { problems, names, ms: Date.now() - startedAt, ...spent };
}

async function main() {
  const description = llm.description;
  if (!description) {
    process.stderr.write('AI is off: set AI_API_KEY in backend/.env\n');
    process.exitCode = 1;
    return;
  }
  process.stdout.write(`${description.provider} / ${description.model}\n`);

  let passed = 0;
  let tokens = 0;
  const only = process.env.EVAL_ONLY?.split(',');
  const cases = only ? CASES.filter((c) => only.includes(c.id)) : CASES;
  for (const [index, testCase] of cases.entries()) {
    if (index > 0) await sleep(PAUSE_MS);
    const result = await run(testCase);
    const ok = result.problems.length === 0;
    if (ok) passed += 1;
    tokens += result.inputTokens + result.outputTokens;
    process.stdout.write(
      `${ok ? 'PASS' : 'FAIL'} ${testCase.id}: ${result.ms} ms, ` +
        `${result.inputTokens}+${result.outputTokens} tokens, ` +
        `${result.toolCalls} tool calls ${result.problems.join('; ')}\n`,
    );
    if (!ok) process.stdout.write(`  got: ${result.names.join(' | ')}\n`);
  }
  process.stdout.write(
    `${passed}/${cases.length} passed, ${tokens} tokens in total\n`,
  );
  if (passed < cases.length) process.exitCode = 1;
}

void main();

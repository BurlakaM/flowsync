import { AnthropicAdapter } from './anthropic.adapter';
import type { LlmAdapter } from './llm.types';
import { OpenAiCompatibleAdapter } from './openai-compatible.adapter';

export const LLM_PROVIDERS = [
  'groq',
  'openrouter',
  'ollama',
  'gemini',
  'openai',
  'custom',
  'anthropic',
] as const;
export type LlmProvider = (typeof LLM_PROVIDERS)[number];

interface Preset {
  protocol: 'openai' | 'anthropic';
  baseUrl?: string;
  model?: string;
  keyRequired: boolean;
  maxTokensParam: 'max_tokens' | 'max_completion_tokens';
  maxOutputTokens: number;
  reasoningEffort: boolean;
}

const compatible: Preset = {
  protocol: 'openai',
  keyRequired: true,
  maxTokensParam: 'max_tokens',
  maxOutputTokens: 4000,
  reasoningEffort: false,
};

/** What is known about each vendor. Adding one that speaks the OpenAI protocol is one more entry here. */
export const PROVIDER_PRESETS: Record<LlmProvider, Preset> = {
  groq: {
    ...compatible,
    baseUrl: 'https://api.groq.com/openai/v1',
    model: 'openai/gpt-oss-120b',
    maxTokensParam: 'max_completion_tokens',
    reasoningEffort: true,
  },
  openrouter: { ...compatible, baseUrl: 'https://openrouter.ai/api/v1' },
  ollama: {
    ...compatible,
    baseUrl: 'http://localhost:11434/v1',
    keyRequired: false,
  },
  gemini: {
    ...compatible,
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
  },
  openai: {
    ...compatible,
    baseUrl: 'https://api.openai.com/v1',
    maxTokensParam: 'max_completion_tokens',
  },
  custom: { ...compatible, keyRequired: false },
  anthropic: {
    protocol: 'anthropic',
    model: 'claude-opus-5-5',
    keyRequired: true,
    maxTokensParam: 'max_tokens',
    maxOutputTokens: 16000,
    reasoningEffort: true,
  },
};

/** A complete, usable configuration: built by `AppConfigService` from the environment. */
export interface LlmSettings {
  provider: LlmProvider;
  model: string;
  apiKey?: string;
  baseUrl?: string;
  maxOutputTokens: number;
  reasoningEffort?: 'low' | 'medium' | 'high';
  jsonMode: 'schema' | 'object';
}

export function createLlmAdapter(
  settings: LlmSettings | null,
): LlmAdapter | null {
  if (!settings) return null;
  const preset = PROVIDER_PRESETS[settings.provider];
  const reasoningEffort = preset.reasoningEffort
    ? settings.reasoningEffort
    : undefined;

  if (preset.protocol === 'anthropic') {
    return new AnthropicAdapter({
      apiKey: settings.apiKey!,
      baseUrl: settings.baseUrl,
      model: settings.model,
      maxOutputTokens: settings.maxOutputTokens,
      // Claude Haiku 4.5 is the one current model that rejects the effort setting.
      effort: settings.model.startsWith('claude-haiku-4')
        ? undefined
        : reasoningEffort,
    });
  }
  return new OpenAiCompatibleAdapter({
    provider: settings.provider,
    baseUrl: settings.baseUrl!,
    model: settings.model,
    apiKey: settings.apiKey,
    maxTokensParam: preset.maxTokensParam,
    maxOutputTokens: settings.maxOutputTokens,
    reasoningEffort,
    jsonMode: settings.jsonMode,
  });
}

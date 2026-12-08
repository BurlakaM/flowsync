/**
 * The provider-neutral contract. Features and `LlmService` know only these types; everything that differs
 * between vendors (wire format, error codes, stop reasons) stays inside an adapter.
 */

export type JsonSchema = Record<string, unknown>;

export interface LlmToolSpec {
  name: string;
  description: string;
  parameters: JsonSchema;
}

export interface LlmToolCall {
  id: string;
  name: string;
  /** Whatever the model produced: the tool must validate it. */
  input: unknown;
}

export interface LlmToolResult {
  id: string;
  content: string;
  isError: boolean;
}

export type LlmMessage =
  | { role: 'user'; content: string }
  // `replay` is the vendor's own form of the assistant turn. Some vendors require it back unchanged,
  // so only the adapter that produced it ever looks inside.
  | { role: 'assistant'; replay: unknown }
  | { role: 'tool'; results: LlmToolResult[] };

export interface LlmUsage {
  inputTokens: number;
  outputTokens: number;
}

export interface LlmCompletionRequest {
  system: string;
  messages: LlmMessage[];
  /** Never sent together with `jsonSchema`: not every vendor can combine them. */
  tools?: LlmToolSpec[];
  jsonSchema?: { name: string; schema: JsonSchema };
  signal: AbortSignal;
}

export interface LlmCompletion {
  text: string;
  toolCalls: LlmToolCall[];
  replay: unknown;
  usage: LlmUsage;
}

export interface LlmAdapter {
  readonly provider: string;
  readonly model: string;
  /** One request to the vendor. Failures are reported as `LlmError` only. */
  complete(request: LlmCompletionRequest): Promise<LlmCompletion>;
}

export type LlmErrorKind =
  | 'auth'
  | 'bad_request'
  | 'rate_limited'
  | 'unavailable'
  | 'timeout'
  | 'refused'
  | 'invalid_output';

export class LlmError extends Error {
  constructor(
    readonly kind: LlmErrorKind,
    message: string,
    /** Tokens already paid for before the failure. */
    public usage: LlmUsage = { inputTokens: 0, outputTokens: 0 },
  ) {
    super(message);
    this.name = 'LlmError';
  }
}

/** `LlmAdapter | null`: null means that no provider is configured. */
export const LLM_ADAPTER = Symbol('LLM_ADAPTER');

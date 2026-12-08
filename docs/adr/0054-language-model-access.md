# 54. Language model access

- **Status:** accepted
- **Date:** 2026-12-08
- **In the plan log:** D54 (`docs/ARCHITECTURE_PLAN.md`, section 3)

## Decision

Features use a language model through `LlmService.generate` in `common/llm`: a system prompt, a user prompt, a zod schema for the answer and optional tools. Everything that does not depend on a vendor lives there: at most two rounds of tool calls, then a separate request for the answer with a JSON schema and no tools, validation, one repair attempt, token counting.

A vendor is an `LlmAdapter` with one method, `complete()`. There are two: the OpenAI "chat completions" protocol over plain `fetch` (presets for Groq, OpenRouter, Ollama, Gemini, OpenAI, and `custom`) and the Claude API through the official `@anthropic-ai/sdk`. `AI_PROVIDER`, `AI_MODEL`, `AI_BASE_URL` and `AI_API_KEY` choose between them. The default is Groq, which has a free plan. Without a key the feature is off.

The first feature, suggested subtasks, saves nothing: a person edits the suggestions and creates the chosen ones through an ordinary endpoint.

## Alternatives considered and why not

One vendor's SDK called from the feature (changing the provider means rewriting the feature); an LLM framework (a large, fast-moving dependency for two kinds of request); Claude through an OpenAI-compatible shim (loses structured outputs and strict tools); tools and a JSON schema in one request (Groq does not support the combination); creating subtasks directly (a model's mistake or an injected instruction would become data).

## Consequences

- A new OpenAI-compatible provider is a preset entry; a new protocol is one adapter and its tests.
- The abstraction offers what the vendors share. Vendor features such as prompt caching or streaming are not exposed.
- A request with tools costs two or three model calls instead of one; `AI_TOOLS=false` turns them off.
- Answer quality differs between models and cannot be tested in CI; `npm run ai:eval` is run by hand when the model or the prompt changes.

## When to revisit

If a feature needs streaming or a conversation of several turns, extend the port rather than reaching around it. If the tool loop grows beyond a lookup or two, consider the vendors' agent tooling.

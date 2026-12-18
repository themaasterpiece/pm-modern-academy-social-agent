import Anthropic from "@anthropic-ai/sdk";
import type { BetaContentBlock, BetaMessageParam } from "@anthropic-ai/sdk/resources/beta/messages/messages.js";
import { extractJson, toStrictJsonSchema } from "../jsonSchema.js";
import { ProviderError, type ProviderContext, type TextProvider, type TextRequest, type TextResult } from "../types.js";

// USD per 1M tokens (input, output). Used for usage/cost display; update when pricing changes.
const PRICING: Record<string, [number, number]> = {
  "claude-opus-5-5": [4, 20],
  "claude-sonnet-5-5": [2, 10],
  "claude-haiku-5-5": [0.1, 0.5],
  "claude-fable-5-2": [8, 40],
};
export const DEFAULT_ANTHROPIC_MODEL = "claude-opus-5-5";
const WEB_SEARCH_COST_PER_USE = 0.01;

export function anthropicCost(model: string, inTok = 0, outTok = 0, searches = 0): number {
  const [i, o] = PRICING[model] ?? PRICING[DEFAULT_ANTHROPIC_MODEL];
  return (inTok * i + outTok * o) / 1_000_000 + searches * WEB_SEARCH_COST_PER_USE;
}

export const anthropicProvider: TextProvider = {
  name: "anthropic",
  supportsWebSearch: true,
  supportsVision: true,
  async generate<T>(req: TextRequest<T>, ctx: ProviderContext): Promise<TextResult<T>> {
    if (!ctx.apiKey) throw new ProviderError("anthropic", "API key not configured", false);
    const client = new Anthropic({ apiKey: ctx.apiKey, maxRetries: 2, baseURL: (ctx.extra?.baseUrl as string) || undefined });
    const model = ctx.model || DEFAULT_ANTHROPIC_MODEL;
    const useNativeSchema = !!req.schema && !req.webSearch;
    const messages: BetaMessageParam[] = [{
      role: "user",
      content: req.images?.length
        ? [...req.images.map((im) => ({ type: "image" as const, source: { type: "base64" as const, media_type: im.mimeType as "image/jpeg", data: im.data.toString("base64") } })), { type: "text" as const, text: req.prompt }]
        : req.prompt,
    }];
    let inputTokens = 0;
    let outputTokens = 0;
    let searches = 0;
    const citations: { url: string; title?: string }[] = [];
    const textParts: string[] = [];

    try {
      for (let turn = 0; turn < 6; turn++) {
        const stream = client.beta.messages.stream({
          model,
          max_tokens: req.maxTokens ?? 16000,
          betas: ["server-side-fallback-2026-07-01"],
          fallbacks: "default",
          thinking: { type: "adaptive" },
          output_config: {
            effort: req.effort ?? "medium",
            ...(useNativeSchema ? { format: { type: "json_schema", schema: toStrictJsonSchema(req.schema!) } } : {}),
          },
          system: req.system,
          messages,
          ...(req.webSearch ? { tools: [{ type: "web_search_20260318", name: "web_search", max_uses: 15 }] } : {}),
        });
        const msg = await stream.finalMessage();
        inputTokens += msg.usage.input_tokens ?? 0;
        outputTokens += msg.usage.output_tokens ?? 0;
        searches += (msg.usage.server_tool_use as { web_search_requests?: number } | null | undefined)?.web_search_requests ?? 0;
        collect(msg.content, textParts, citations);
        if (msg.stop_reason === "refusal") {
          throw new ProviderError("anthropic", `Request declined (${msg.stop_details?.category ?? "policy"})`, false);
        }
        if (msg.stop_reason === "pause_turn") {
          messages.push({ role: "assistant", content: msg.content as unknown as Exclude<BetaMessageParam["content"], undefined> });
          continue;
        }
        if (msg.stop_reason === "max_tokens") throw new ProviderError("anthropic", "Output truncated (max_tokens)", true);
        break;
      }
    } catch (err) {
      if (err instanceof ProviderError) throw err;
      if (err instanceof Anthropic.AuthenticationError) throw new ProviderError("anthropic", "Invalid API key", false, 401);
      if (err instanceof Anthropic.PermissionDeniedError) throw new ProviderError("anthropic", "Permission denied", false, 403);
      if (err instanceof Anthropic.BadRequestError) throw new ProviderError("anthropic", `Bad request: ${err.message}`, false, 400);
      if (err instanceof Anthropic.RateLimitError) throw new ProviderError("anthropic", "Rate limited", true, 429);
      if (err instanceof Anthropic.APIError) throw new ProviderError("anthropic", err.message, true, err.status);
      throw new ProviderError("anthropic", (err as Error).message, true);
    }

    const text = textParts.join("").trim();
    let json: T | undefined;
    if (req.schema) {
      const raw = useNativeSchema ? JSON.parse(text) : extractJson(text);
      const parsed = req.schema.safeParse(raw);
      if (!parsed.success) throw new ProviderError("anthropic", `Output failed validation: ${parsed.error.message.slice(0, 300)}`, true);
      json = parsed.data;
    }
    return { text, json, model, inputTokens, outputTokens, costUsd: anthropicCost(model, inputTokens, outputTokens, searches), citations };
  },
};

function collect(content: BetaContentBlock[], text: string[], citations: { url: string; title?: string }[]) {
  for (const block of content) {
    if (block.type === "text") {
      text.push(block.text);
      for (const c of block.citations ?? []) {
        if ("url" in c && c.url) citations.push({ url: c.url, title: "title" in c ? (c.title ?? undefined) : undefined });
      }
    } else if (block.type === "web_search_tool_result" && Array.isArray(block.content)) {
      for (const r of block.content) if (r.type === "web_search_result") citations.push({ url: r.url, title: r.title });
    }
  }
}

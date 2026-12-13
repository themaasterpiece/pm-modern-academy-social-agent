import { ProviderError, type ProviderContext, type TextProvider, type TextRequest, type TextResult } from "../types.js";

/** Offline deterministic provider. Uses the caller's template fallback so the system keeps working without any AI key. */
export const templateTextProvider: TextProvider = {
  name: "template",
  async generate<T>(req: TextRequest<T>, _ctx: ProviderContext): Promise<TextResult<T>> {
    if (!req.templateFallback) throw new ProviderError("template", `No template available for "${req.purpose}"`, false);
    const json = req.templateFallback();
    return { text: typeof json === "string" ? json : JSON.stringify(json), json, model: "template-v1", costUsd: 0 };
  },
};

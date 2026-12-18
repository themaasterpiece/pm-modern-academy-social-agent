import { describe, it, expect, beforeAll, afterAll } from "vitest";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { z } from "zod";
import { openaiCompatText, listModels } from "../src/ai/providers/more.js";

let server: http.Server;
let baseUrl = "";
const seen: any[] = [];
let replies: string[] = [];

beforeAll(async () => {
  server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      if (req.headers.authorization !== "Bearer test-key-123") { res.writeHead(401).end("{}"); return; }
      if (req.url === "/v1/models") { res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ data: [{ id: "zeta" }, { id: "alpha" }] })); return; }
      seen.push(JSON.parse(body));
      const content = replies.shift() ?? "{}";
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ choices: [{ message: { content } }], usage: { prompt_tokens: 5, completion_tokens: 3 } }));
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
});
afterAll(() => new Promise<void>((r) => server.close(() => r())));

describe("Other provider (OpenAI-compatible)", () => {
  const p = openaiCompatText("custom_text");
  const ctx = () => ({ apiKey: "test-key-123", model: "my-model", extra: { baseUrl } });

  it("sends name/model/key to the typed address and validates JSON with one repair", async () => {
    replies = ["not json", '{"caption":"Hello"}'];
    const r = await p.generate({ purpose: "t", system: "sys", prompt: "write", schema: z.object({ caption: z.string() }) }, ctx());
    expect(r.json).toEqual({ caption: "Hello" });
    expect(seen.at(-1).model).toBe("my-model");
    expect(seen).toHaveLength(2);
    expect(r.inputTokens).toBe(5);
  });

  it("sends pictures as image parts", async () => {
    replies = ["ok"];
    await p.generate({ purpose: "t", system: "s", prompt: "look", images: [{ mimeType: "image/png", data: Buffer.from([1, 2, 3]) }] }, ctx());
    const content = seen.at(-1).messages[1].content;
    expect(content[0].type).toBe("image_url");
    expect(content[0].image_url.url).toMatch(/^data:image\/png;base64,/);
  });

  it("refuses without a model and lists models", async () => {
    await expect(p.generate({ purpose: "t", system: "s", prompt: "x" }, { ...ctx(), model: undefined })).rejects.toThrow(/Model not set/);
    expect(await listModels(ctx())).toEqual(["alpha", "zeta"]);
  });
});

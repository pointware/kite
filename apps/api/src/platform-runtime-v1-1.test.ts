import vm from "node:vm";
import { describe, expect, it, vi } from "vitest";
import { PLATFORM_RUNTIME_V1_1_SOURCE } from "./platform-runtime-v1-1.js";

describe("platform runtime SDK 1.1.0", () => {
  it("forwards LLM requests without applying the general SDK timeout", async () => {
    const fetchImpl = vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({
        object: "list",
        data: [{ id: "model-a", object: "model" }]
      }), { status: 200, headers: { "content-type": "application/json" } }))
      .mockResolvedValueOnce(new Response(JSON.stringify({
        id: "resp_1",
        object: "response",
        output: []
      }), { status: 200, headers: { "content-type": "application/json" } }));
    const setTimeoutImpl = vi.fn();
    const windowObject: Record<string, unknown> = {
      location: { pathname: "/" },
      crypto: { randomUUID: () => "browser-request" },
      setTimeout: setTimeoutImpl,
      clearTimeout: vi.fn()
    };
    vm.runInNewContext(PLATFORM_RUNTIME_V1_1_SOURCE, {
      window: windowObject,
      fetch: fetchImpl,
      Headers,
      AbortController,
      URLSearchParams,
      encodeURIComponent,
      Math,
      Date
    });
    const platform = await (windowObject.Platform as {
      connect(options: object): Promise<{
        llm: {
          models: { list(): Promise<unknown> };
          responses: { create(body: object): Promise<unknown> };
        };
      }>;
    }).connect({
      context: { appId: "11111111-1111-4111-8111-111111111111" },
      timeoutMs: 1
    });

    await platform.llm.models.list();
    await platform.llm.responses.create({ model: "model-a", input: "hello", max_output_tokens: 1000000 });

    expect(setTimeoutImpl).not.toHaveBeenCalled();
    expect(fetchImpl).toHaveBeenNthCalledWith(
      2,
      "/v1/runtime/apps/11111111-1111-4111-8111-111111111111/llm/responses",
      expect.objectContaining({ method: "POST", credentials: "same-origin" })
    );
    const request = fetchImpl.mock.calls[1][1] as RequestInit;
    expect(JSON.parse(String(request.body))).toEqual({
      model: "model-a",
      input: "hello",
      max_output_tokens: 1000000
    });
  });

  it("retains explicit AbortSignal cancellation for LLM requests", async () => {
    let requestSignal: AbortSignal | undefined;
    const fetchImpl = vi.fn((_path: string, request: RequestInit) => {
      requestSignal = request.signal ?? undefined;
      return new Promise<Response>((_resolve, reject) => {
        requestSignal?.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
      });
    });
    const setTimeoutImpl = vi.fn();
    const windowObject: Record<string, unknown> = {
      location: { pathname: "/" },
      crypto: { randomUUID: () => "browser-request" },
      setTimeout: setTimeoutImpl,
      clearTimeout: vi.fn()
    };
    vm.runInNewContext(PLATFORM_RUNTIME_V1_1_SOURCE, {
      window: windowObject,
      fetch: fetchImpl,
      Headers,
      AbortController,
      URLSearchParams,
      encodeURIComponent,
      Math,
      Date
    });
    const controller = new AbortController();
    const platform = await (windowObject.Platform as {
      connect(options: object): Promise<{ llm: { models: { list(): Promise<unknown> } } }>;
    }).connect({
      context: { appId: "11111111-1111-4111-8111-111111111111" },
      signal: controller.signal
    });

    const pending = platform.llm.models.list();
    controller.abort();

    await expect(pending).rejects.toMatchObject({ code: "PLATFORM_REQUEST_ABORTED" });
    expect(requestSignal?.aborted).toBe(true);
    expect(setTimeoutImpl).not.toHaveBeenCalled();
  });
});

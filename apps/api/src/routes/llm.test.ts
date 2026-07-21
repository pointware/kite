import Fastify from "fastify";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Config } from "../config.js";
import { ApiProblem } from "../errors.js";
import type { PgRepository } from "../repository.js";
import { registerLlmRoutes } from "./llm.js";

const appId = "11111111-1111-4111-8111-111111111111";
const baseConfig: Config = {
  PORT: 3000,
  HOST: "127.0.0.1",
  DATABASE_URL: "postgres://unused",
  MINIO_ENDPOINT: "unused",
  MINIO_PORT: 9000,
  MINIO_USE_SSL: false,
  MINIO_ACCESS_KEY: "unused",
  MINIO_SECRET_KEY: "unused",
  MINIO_BUCKET: "unused",
  PUBLIC_BASE_URL: "http://localhost:3000",
  LLM_GATEWAY_BASE_URL: "https://llm.internal.example/v1",
  LLM_GATEWAY_API_TOKEN: "server-secret",
  LLM_GATEWAY_ALLOWED_MODELS: "model-a, model-b,model-a"
};

const servers: ReturnType<typeof Fastify>[] = [];

afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => server.close()));
});

async function createServer(input: {
  config?: Config;
  fetchImpl?: typeof fetch;
  getApp?: ReturnType<typeof vi.fn>;
} = {}) {
  const server = Fastify({ logger: false });
  server.setErrorHandler((error, _request, reply) => {
    if (error instanceof ApiProblem) {
      return reply.status(error.statusCode).send({ code: error.code, message: error.message, details: error.details });
    }
    return reply.status(500).send({ code: "INTERNAL_ERROR", message: "서버 내부 오류" });
  });
  const repository = {
    getApp: input.getApp ?? vi.fn().mockResolvedValue({ id: appId })
  } as unknown as PgRepository;
  registerLlmRoutes(server, {
    config: input.config ?? baseConfig,
    repository,
    fetchImpl: input.fetchImpl ?? vi.fn()
  });
  servers.push(server);
  return server;
}

describe("LLM runtime routes", () => {
  it("lists only the configured unique model IDs", async () => {
    const getApp = vi.fn().mockResolvedValue({ id: appId });
    const server = await createServer({ getApp });

    const response = await server.inject({ method: "GET", url: `/v1/runtime/apps/${appId}/llm/models` });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      object: "list",
      data: [
        { id: "model-a", object: "model" },
        { id: "model-b", object: "model" }
      ]
    });
    expect(getApp).toHaveBeenCalledWith(appId);
  });

  it("returns an empty model list when gateway configuration is incomplete", async () => {
    const server = await createServer({
      config: { ...baseConfig, LLM_GATEWAY_API_TOKEN: undefined }
    });

    const response = await server.inject({ method: "GET", url: `/v1/runtime/apps/${appId}/llm/models` });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ object: "list", data: [] });
  });

  it("forwards a stateless function-call request with server-only credentials", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      id: "resp_1",
      object: "response",
      output: [{ type: "message", role: "assistant", content: [{ type: "output_text", text: "done" }] }],
      usage: { input_tokens: 10, output_tokens: 2, total_tokens: 12 }
    }), {
      status: 200,
      headers: { "content-type": "application/json", "x-request-id": "upstream-request" }
    }));
    const server = await createServer({ fetchImpl });

    const response = await server.inject({
      method: "POST",
      url: `/v1/runtime/apps/${appId}/llm/responses`,
      headers: { "x-request-id": "browser-request" },
      payload: {
        model: "model-a",
        input: [
          { type: "reasoning", id: "rs_1", summary: [] },
          { type: "function_call", id: "fc_1", call_id: "call_1", name: "lookup", arguments: "{}" },
          { type: "function_call_output", id: "fco_1", call_id: "call_1", output: "{\"ok\":true}", status: "completed" }
        ],
        max_output_tokens: 1000000,
        tools: [{
          type: "function",
          name: "lookup",
          description: "Looks up a value",
          parameters: { type: "object", properties: {}, additionalProperties: false },
          strict: true
        }],
        tool_choice: "auto"
      }
    });

    expect(response.statusCode).toBe(200);
    expect(response.headers["x-request-id"]).toBe("upstream-request");
    expect(response.json()).toMatchObject({ id: "resp_1", object: "response" });
    expect(fetchImpl).toHaveBeenCalledOnce();
    const [url, request] = fetchImpl.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://llm.internal.example/v1/responses");
    expect(request.signal).toBeUndefined();
    expect(request.headers).toMatchObject({
      Authorization: "Bearer server-secret",
      "Content-Type": "application/json",
      Accept: "application/json",
      "X-Request-ID": "browser-request"
    });
    expect(JSON.parse(String(request.body))).toMatchObject({
      model: "model-a",
      max_output_tokens: 1000000,
      store: false,
      stream: false,
      parallel_tool_calls: true
    });
  });

  it("rejects unsupported request fields and models before calling the gateway", async () => {
    const fetchImpl = vi.fn();
    const server = await createServer({ fetchImpl });

    const unsupportedField = await server.inject({
      method: "POST",
      url: `/v1/runtime/apps/${appId}/llm/responses`,
      payload: { model: "model-a", input: "hello", stream: true }
    });
    const unsupportedModel = await server.inject({
      method: "POST",
      url: `/v1/runtime/apps/${appId}/llm/responses`,
      payload: { model: "model-c", input: "hello" }
    });

    expect(unsupportedField.statusCode).toBe(400);
    expect(unsupportedField.json()).toMatchObject({ code: "INVALID_LLM_REQUEST" });
    expect(unsupportedModel.statusCode).toBe(403);
    expect(unsupportedModel.json()).toMatchObject({
      code: "LLM_MODEL_NOT_ALLOWED",
      details: { model: "model-c", allowedModels: ["model-a", "model-b"] }
    });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("maps upstream errors without exposing the server credential and never retries", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      error: { message: "too many requests", type: "rate_limit_error", code: "rate_limit_exceeded", param: "model" }
    }), { status: 429, headers: { "content-type": "application/json" } }));
    const server = await createServer({ fetchImpl });

    const response = await server.inject({
      method: "POST",
      url: `/v1/runtime/apps/${appId}/llm/responses`,
      payload: { model: "model-a", input: "hello" }
    });

    expect(response.statusCode).toBe(429);
    expect(response.json()).toEqual({
      code: "LLM_GATEWAY_ERROR",
      message: "LLM gateway 요청에 실패함",
      details: { upstream: { type: "rate_limit_error", code: "rate_limit_exceeded", param: "model" } }
    });
    expect(JSON.stringify(response.json())).not.toContain("server-secret");
    expect(fetchImpl).toHaveBeenCalledOnce();
  });

  it("fails closed when gateway configuration is incomplete", async () => {
    const fetchImpl = vi.fn();
    const server = await createServer({
      fetchImpl,
      config: { ...baseConfig, LLM_GATEWAY_API_TOKEN: undefined }
    });

    const response = await server.inject({
      method: "POST",
      url: `/v1/runtime/apps/${appId}/llm/responses`,
      payload: { model: "model-a", input: "hello" }
    });

    expect(response.statusCode).toBe(503);
    expect(response.json()).toMatchObject({ code: "LLM_GATEWAY_UNAVAILABLE" });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("maps a network failure once without applying a timeout or retry", async () => {
    const fetchImpl = vi.fn().mockRejectedValue(new Error("network unavailable"));
    const server = await createServer({ fetchImpl });

    const response = await server.inject({
      method: "POST",
      url: `/v1/runtime/apps/${appId}/llm/responses`,
      payload: { model: "model-a", input: "hello" }
    });

    expect(response.statusCode).toBe(502);
    expect(response.json()).toMatchObject({ code: "LLM_GATEWAY_ERROR" });
    expect(fetchImpl).toHaveBeenCalledOnce();
  });
});

import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import type { Config } from "../config.js";
import { ApiProblem } from "../errors.js";
import type { PgRepository } from "../repository.js";

const idParams = z.object({ appId: z.string().uuid() });
const textContentPart = z.object({
  type: z.enum(["input_text", "output_text"]),
  text: z.string(),
  annotations: z.array(z.unknown()).optional(),
  logprobs: z.array(z.unknown()).optional()
}).strict();
const messageInput = z.object({
  type: z.literal("message").optional(),
  id: z.string().optional(),
  status: z.string().optional(),
  role: z.enum(["user", "assistant", "developer", "system"]),
  content: z.union([z.string(), z.array(textContentPart)])
}).strict();
const functionCallInput = z.object({
  type: z.literal("function_call"),
  id: z.string().optional(),
  call_id: z.string(),
  name: z.string(),
  arguments: z.string(),
  status: z.string().optional()
}).strict();
const functionCallOutputInput = z.object({
  type: z.literal("function_call_output"),
  id: z.string().optional(),
  call_id: z.string(),
  output: z.string(),
  status: z.string().optional()
}).strict();
const reasoningInput = z.object({
  type: z.literal("reasoning"),
  id: z.string().optional(),
  summary: z.array(z.unknown()).optional(),
  content: z.array(z.unknown()).optional(),
  encrypted_content: z.string().optional(),
  status: z.string().optional()
}).strict();
const functionTool = z.object({
  type: z.literal("function"),
  name: z.string(),
  description: z.string().optional(),
  parameters: z.record(z.string(), z.unknown()),
  strict: z.boolean().optional()
}).strict();
const toolChoice = z.union([
  z.enum(["auto", "none", "required"]),
  z.object({ type: z.literal("function"), name: z.string() }).strict()
]);

export const llmResponseRequestSchema = z.object({
  model: z.string().min(1),
  input: z.union([
    z.string(),
    z.array(z.union([messageInput, functionCallInput, functionCallOutputInput, reasoningInput]))
  ]),
  instructions: z.string().optional(),
  max_output_tokens: z.number().int().positive().optional(),
  temperature: z.number().optional(),
  tools: z.array(functionTool).optional(),
  tool_choice: toolChoice.optional()
}).strict();

type LlmRouteInput = {
  config: Config;
  repository: PgRepository;
  fetchImpl?: typeof fetch;
};

export function registerLlmRoutes(app: FastifyInstance, input: LlmRouteInput) {
  const fetchImpl = input.fetchImpl ?? globalThis.fetch;

  app.get("/v1/runtime/apps/:appId/llm/models", async (request) => {
    const appId = idParams.parse(request.params).appId;
    await input.repository.getApp(appId);
    return {
      object: "list",
      data: readAvailableModels(input.config).map((id) => ({ id, object: "model" }))
    };
  });

  app.post("/v1/runtime/apps/:appId/llm/responses", async (request, reply) => {
    const appId = idParams.parse(request.params).appId;
    await input.repository.getApp(appId);
    const gateway = readGatewayConfig(input.config);
    const body = parseRequestBody(request.body);
    if (!gateway.models.includes(body.model)) {
      throw new ApiProblem(403, "LLM_MODEL_NOT_ALLOWED", "허용되지 않은 LLM 모델임", {
        model: body.model,
        allowedModels: gateway.models
      });
    }

    const requestId = readRequestId(request);
    const startedAt = Date.now();
    let upstreamResponse: Response;
    try {
      upstreamResponse = await fetchImpl(`${gateway.baseUrl}/responses`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${gateway.apiToken}`,
          "Content-Type": "application/json",
          Accept: "application/json",
          "X-Request-ID": requestId
        },
        body: JSON.stringify({
          ...body,
          store: false,
          stream: false,
          parallel_tool_calls: true
        })
      });
    } catch {
      request.log.info({ appId, model: body.model, status: 502, durationMs: Date.now() - startedAt, requestId }, "LLM gateway request failed");
      throw new ApiProblem(502, "LLM_GATEWAY_ERROR", "LLM gateway 요청에 실패함");
    }

    const upstreamRequestId = upstreamResponse.headers.get("x-request-id") ?? requestId;
    let responseBody: unknown;
    try {
      responseBody = await readJsonResponse(upstreamResponse);
    } catch (error) {
      request.log.info({
        appId,
        model: body.model,
        status: 502,
        durationMs: Date.now() - startedAt,
        requestId: upstreamRequestId
      }, "LLM gateway response was invalid");
      throw error;
    }
    request.log.info({
      appId,
      model: body.model,
      status: upstreamResponse.status,
      durationMs: Date.now() - startedAt,
      requestId: upstreamRequestId,
      usage: readUsage(responseBody)
    }, "LLM gateway request completed");

    reply.header("X-Request-ID", upstreamRequestId);
    if (!upstreamResponse.ok) {
      throw new ApiProblem(
        upstreamResponse.status,
        "LLM_GATEWAY_ERROR",
        "LLM gateway 요청에 실패함",
        { upstream: readUpstreamError(responseBody) }
      );
    }
    return reply.status(upstreamResponse.status).send(responseBody);
  });
}

function readGatewayConfig(config: Config) {
  const models = readAllowedModels(config);
  if (!config.LLM_GATEWAY_BASE_URL || !config.LLM_GATEWAY_API_TOKEN || models.length === 0) {
    throw new ApiProblem(503, "LLM_GATEWAY_UNAVAILABLE", "LLM gateway 설정이 완료되지 않음");
  }
  return {
    baseUrl: config.LLM_GATEWAY_BASE_URL.replace(/\/+$/, ""),
    apiToken: config.LLM_GATEWAY_API_TOKEN,
    models
  };
}

function readAllowedModels(config: Config) {
  return [...new Set((config.LLM_GATEWAY_ALLOWED_MODELS ?? "")
    .split(",")
    .map((model) => model.trim())
    .filter(Boolean))];
}

function readAvailableModels(config: Config) {
  if (!config.LLM_GATEWAY_BASE_URL || !config.LLM_GATEWAY_API_TOKEN) return [];
  return readAllowedModels(config);
}

function parseRequestBody(body: unknown) {
  const parsed = llmResponseRequestSchema.safeParse(body);
  if (!parsed.success) {
    throw new ApiProblem(400, "INVALID_LLM_REQUEST", "지원하지 않는 LLM 요청 형식임", {
      issues: parsed.error.issues.map((issue) => ({ path: issue.path.join("."), message: issue.message }))
    });
  }
  return parsed.data;
}

function readRequestId(request: FastifyRequest) {
  const header = request.headers["x-request-id"];
  return typeof header === "string" && header.length > 0 ? header : request.id;
}

async function readJsonResponse(response: Response): Promise<unknown> {
  try {
    return JSON.parse(await response.text());
  } catch {
    throw new ApiProblem(502, "LLM_GATEWAY_ERROR", "LLM gateway가 JSON이 아닌 응답을 반환함");
  }
}

function readUsage(body: unknown) {
  if (!body || typeof body !== "object" || !("usage" in body)) return undefined;
  const usage = body.usage;
  if (!usage || typeof usage !== "object") return undefined;
  const value = usage as Record<string, unknown>;
  return {
    inputTokens: typeof value.input_tokens === "number" ? value.input_tokens : undefined,
    outputTokens: typeof value.output_tokens === "number" ? value.output_tokens : undefined,
    totalTokens: typeof value.total_tokens === "number" ? value.total_tokens : undefined
  };
}

function readUpstreamError(body: unknown) {
  const root = body && typeof body === "object" && "error" in body ? body.error : body;
  if (!root || typeof root !== "object") return {};
  const error = root as Record<string, unknown>;
  return Object.fromEntries(
    ["type", "code", "param"]
      .filter((key) => typeof error[key] === "string" || error[key] === null)
      .map((key) => [key, error[key]])
  );
}

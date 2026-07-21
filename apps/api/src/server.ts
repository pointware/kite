import cors from "@fastify/cors";
import Fastify, { type FastifyInstance } from "fastify";
import { z } from "zod";
import type { Config } from "./config.js";
import { ApiProblem } from "./errors.js";
import { PLATFORM_RUNTIMES } from "./platform-runtimes.js";
import { PgRepository } from "./repository.js";
import { registerAppRoutes } from "./routes/apps.js";
import { registerDeploymentRoutes } from "./routes/deployments.js";
import { registerFileRoutes } from "./routes/files.js";
import { registerLlmRoutes } from "./routes/llm.js";
import { registerRecordRoutes } from "./routes/records.js";
import { registerResourceRoutes } from "./routes/resources.js";
import type { ObjectStorage } from "./storage.js";

export async function buildServer(input: { config: Config; repository: PgRepository; storage: ObjectStorage }): Promise<FastifyInstance> {
  const { config, repository, storage } = input;
  const app = Fastify({ logger: true, bodyLimit: 12 * 1024 * 1024 });
  await app.register(cors, { origin: false });
  app.addContentTypeParser("text/markdown", { parseAs: "buffer" }, (_request, body, done) => done(null, body));
  app.addContentTypeParser("application/zip", { parseAs: "buffer" }, (_request, body, done) => done(null, body));

  app.setErrorHandler((error, _request, reply) => {
    if (error instanceof ApiProblem) return reply.status(error.statusCode).send({ code: error.code, message: error.message, details: error.details });
    if (error instanceof z.ZodError) return reply.status(400).send({ code: "INVALID_REQUEST", message: "요청 형식이 올바르지 않음", details: error.flatten() });
    if ((error as { validation?: unknown }).validation) return reply.status(400).send({ code: "INVALID_REQUEST", message: "요청 형식이 올바르지 않음", details: (error as { validation: unknown }).validation });
    app.log.error(error);
    return reply.status(500).send({ code: "INTERNAL_ERROR", message: "서버 내부 오류" });
  });

  app.get("/health", async (_request, reply) => {
    await Promise.all([repository.health(), storage.health()]);
    return reply.send({ status: "ok", checks: { postgres: "ok", minio: "ok" } });
  });
  for (const runtime of PLATFORM_RUNTIMES) {
    app.get(runtime.path, async (_request, reply) => reply
      .header("Cache-Control", "public, max-age=31536000, immutable")
      .type("text/javascript; charset=utf-8")
      .send(runtime.source));
  }

  registerAppRoutes(app, { config, repository, storage });
  registerDeploymentRoutes(app, { repository, storage });
  registerFileRoutes(app, { repository, storage });
  registerLlmRoutes(app, { config, repository });
  registerResourceRoutes(app, { repository, storage });
  registerRecordRoutes(app, { repository });

  return app;
}

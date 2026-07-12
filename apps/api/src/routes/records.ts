import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { ApiProblem } from "../errors.js";
import { validateRecord } from "../records.js";
import type { PgRepository } from "../repository.js";

const idParams = z.object({ appId: z.string().uuid() });
const recordParams = idParams.extend({ recordId: z.string().uuid() });

export function registerRecordRoutes(app: FastifyInstance, input: { repository: PgRepository }) {
  const { repository } = input;

  app.get("/v1/runtime/apps/:appId/records", async (request) => {
    const { appId } = idParams.parse(request.params);
    const query = z.object({ page: z.coerce.number().int().positive().default(1), pageSize: z.coerce.number().int().min(1).max(100).default(20), q: z.string().optional(), sort: z.string().optional(), direction: z.enum(["asc", "desc"]).default("asc") }).parse(request.query);
    return repository.listRecords(appId, query);
  });
  app.get("/v1/runtime/sites/:slug", async (request) => {
    const { slug } = z.object({ slug: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/) }).parse(request.params);
    return repository.getRuntimeAppBySlug(slug);
  });
  app.post("/v1/runtime/apps/:appId/records", async (request, reply) => {
    const { appId } = idParams.parse(request.params);
    const target = await repository.getApp(appId);
    if (!target.capabilities?.records?.enabled) throw new ApiProblem(409, "CAPABILITY_DISABLED", "레코드 기능이 비활성화됨");
    return reply.status(201).send(await repository.createRecord(appId, validateRecord(target.recordSchema, request.body)));
  });
  app.get("/v1/runtime/apps/:appId/records/:recordId", async (request) => {
    const { appId, recordId } = recordParams.parse(request.params);
    return repository.getRecord(appId, recordId);
  });
  app.patch("/v1/runtime/apps/:appId/records/:recordId", async (request) => {
    const { appId, recordId } = recordParams.parse(request.params);
    const target = await repository.getApp(appId);
    const current = await repository.getRecord(appId, recordId);
    const patch = z.record(z.unknown()).parse(request.body);
    return repository.updateRecord(appId, recordId, validateRecord(target.recordSchema, { ...current.data, ...patch }));
  });
  app.delete("/v1/runtime/apps/:appId/records/:recordId", async (request, reply) => {
    const { appId, recordId } = recordParams.parse(request.params);
    await repository.deleteRecord(appId, recordId);
    return reply.status(204).send();
  });
}

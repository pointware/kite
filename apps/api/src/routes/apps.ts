import { randomUUID } from "node:crypto";
import { createAppSchema, uploadVersionSchema } from "@site-platform/contracts";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { Config } from "../config.js";
import { ApiProblem } from "../errors.js";
import { PLATFORM_RUNTIME_PATH, PLATFORM_RUNTIME_VERSION } from "../platform-runtime.js";
import { parseCsv } from "../records.js";
import type { PgRepository } from "../repository.js";
import type { ObjectStorage } from "../storage.js";
import { MAX_ARTIFACT_FILE_BYTES, assertSafePath } from "../validation.js";

const idParams = z.object({ appId: z.string().uuid() });
const versionParams = idParams.extend({ versionId: z.string().uuid() });

export function registerAppRoutes(
  app: FastifyInstance,
  input: { config: Config; repository: PgRepository; storage: ObjectStorage }
) {
  const { config, repository, storage } = input;

  app.post("/v1/apps", async (request, reply) => {
    const body = createAppSchema.parse(request.body);
    if (body.capabilities.records.enabled && !body.recordSchema) throw new ApiProblem(422, "RECORD_SCHEMA_REQUIRED", "records 기능에는 recordSchema가 필요함");
    return reply.status(201).send(await repository.createApp(body));
  });
  app.get("/v1/apps", async () => repository.listApps());
  app.get("/v1/apps/:appId", async (request) => repository.getApp(idParams.parse(request.params).appId));

  app.post("/v1/apps/:appId/versions", async (request, reply) => {
    const { appId } = idParams.parse(request.params);
    const body = uploadVersionSchema.parse(request.body);
    const target = await repository.getApp(appId);
    if (body.manifest.slug !== target.slug) throw new ApiProblem(422, "MANIFEST_MISMATCH", "manifest slug가 앱 slug와 일치하지 않음");
    const declared = new Set(body.manifest.files.map((path) => assertSafePath(path)));
    const uploaded = new Set(body.files.map((file) => assertSafePath(file.path)));
    if (declared.size !== uploaded.size || [...declared].some((path) => !uploaded.has(path)) || !declared.has(body.manifest.entrypoint)) {
      throw new ApiProblem(422, "ARTIFACT_MISMATCH", "manifest 파일 목록·entrypoint와 업로드 파일이 일치해야 함");
    }
    if (body.manifest.capabilities.records.enabled || body.manifest.capabilities.resources.enabled || body.manifest.capabilities.files.enabled) {
      const entrypoint = body.files.find((file) => file.path === body.manifest.entrypoint);
      const html = entrypoint ? Buffer.from(entrypoint.contentBase64, "base64").toString("utf8") : "";
      if (body.manifest.runtime?.sdkVersion !== PLATFORM_RUNTIME_VERSION || !html.includes(PLATFORM_RUNTIME_PATH)) {
        throw new ApiProblem(422, "RUNTIME_SDK_REQUIRED", `runtime capability에는 ${PLATFORM_RUNTIME_PATH} embedding이 필요함`);
      }
    }

    const versionId = randomUUID();
    const keys: string[] = [];
    try {
      for (const file of body.files) {
        const bytes = Buffer.from(file.contentBase64, "base64");
        if (bytes.byteLength > MAX_ARTIFACT_FILE_BYTES) throw new ApiProblem(413, "ARTIFACT_TOO_LARGE", "정적 파일은 각각 10MB 이하여야 함");
        const key = `apps/${appId}/versions/${versionId}/${assertSafePath(file.path)}`;
        await storage.put(key, bytes, file.contentType);
        keys.push(key);
      }
      const version = await repository.createVersion(appId, versionId, body.manifest);
      return reply.status(201).send({ ...version, draftUrl: `${config.PUBLIC_BASE_URL}/drafts/${appId}/${versionId}/` });
    } catch (error) {
      await Promise.allSettled(keys.map((key) => storage.remove(key)));
      await repository.deleteVersion(versionId).catch(() => undefined);
      throw error;
    }
  });
  app.get("/v1/apps/:appId/versions", async (request) => repository.listVersions(idParams.parse(request.params).appId));
  app.post("/v1/apps/:appId/versions/:versionId/publish", async (request) => {
    const { appId, versionId } = versionParams.parse(request.params);
    const result = await repository.publishVersion(appId, versionId);
    return { ...result, siteUrl: `${config.PUBLIC_BASE_URL}/sites/${result.slug}/` };
  });
  app.post("/v1/apps/:appId/rollback", async (request) => {
    const { appId } = idParams.parse(request.params);
    const { versionId } = z.object({ versionId: z.string().uuid() }).parse(request.body);
    return repository.publishVersion(appId, versionId);
  });

  app.post("/v1/apps/:appId/records/import", async (request, reply) => {
    const { appId } = idParams.parse(request.params);
    const target = await repository.getApp(appId);
    if (!target.capabilities?.records?.enabled) throw new ApiProblem(409, "CAPABILITY_DISABLED", "레코드 기능이 비활성화됨");
    const { csv } = z.object({ csv: z.string() }).parse(request.body);
    const rows = parseCsv(csv, target.recordSchema);
    const imported = await repository.importRecords(appId, rows);
    return reply.status(201).send({ imported });
  });
}

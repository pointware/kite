import { randomUUID } from "node:crypto";
import { runtimeFileUploadSchema } from "@site-platform/contracts";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { ApiProblem } from "../errors.js";
import type { PgRepository } from "../repository.js";
import type { ObjectStorage } from "../storage.js";

const idParams = z.object({ appId: z.string().uuid() });
const fileParams = idParams.extend({ fileId: z.string().uuid() });

export function registerFileRoutes(
  app: FastifyInstance,
  input: { repository: PgRepository; storage: ObjectStorage }
) {
  const { repository, storage } = input;

  app.get("/v1/runtime/apps/:appId/files", async (request) => {
    const { appId } = idParams.parse(request.params);
    await fileCapability(repository, appId);
    return repository.listRuntimeFiles(appId);
  });

  app.post("/v1/runtime/apps/:appId/files", async (request, reply) => {
    const { appId } = idParams.parse(request.params);
    const capability = await fileCapability(repository, appId);
    const body = runtimeFileUploadSchema.parse(request.body);
    const contentType = body.contentType.split(";")[0].trim().toLowerCase();
    if (!capability.allowedContentTypes.includes(contentType)) {
      throw new ApiProblem(415, "UNSUPPORTED_FILE_TYPE", "허용되지 않은 파일 MIME type임");
    }
    const bytes = Buffer.from(body.contentBase64, "base64");
    if (bytes.byteLength > capability.maxFileBytes) {
      throw new ApiProblem(413, "FILE_TOO_LARGE", `파일 크기는 ${capability.maxFileBytes} bytes 이하여야 함`);
    }
    const id = randomUUID();
    const objectKey = `runtime-files/${appId}/${id}`;
    await storage.put(objectKey, bytes, contentType);
    try {
      const file = await repository.createRuntimeFile({
        id, appId, objectKey, name: body.name, contentType, sizeBytes: bytes.byteLength
      });
      return reply.status(201).send(file);
    } catch (error) {
      await storage.remove(objectKey).catch(() => undefined);
      throw error;
    }
  });

  app.get("/v1/runtime/apps/:appId/files/:fileId", async (request, reply) => {
    const { appId, fileId } = fileParams.parse(request.params);
    await fileCapability(repository, appId);
    const file = await repository.getRuntimeFile(appId, fileId);
    const body = await storage.get(file.objectKey);
    return reply
      .header("Cache-Control", "private, no-store")
      .header("Content-Disposition", `attachment; filename*=UTF-8''${encodeURIComponent(file.name)}`)
      .header("X-Content-Type-Options", "nosniff")
      .header("X-File-Name", encodeURIComponent(file.name))
      .type(file.contentType)
      .send(body);
  });
}

async function fileCapability(repository: PgRepository, appId: string) {
  const target = await repository.getApp(appId);
  const capability = target.capabilities?.files as {
    enabled?: boolean; maxFileBytes?: number; allowedContentTypes?: string[];
  } | undefined;
  if (!capability?.enabled) throw new ApiProblem(409, "CAPABILITY_DISABLED", "파일 기능이 비활성화됨");
  return {
    maxFileBytes: capability.maxFileBytes ?? 5 * 1024 * 1024,
    allowedContentTypes: capability.allowedContentTypes ?? ["image/png", "image/jpeg", "application/pdf", "text/plain"]
  };
}

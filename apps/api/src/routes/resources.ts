import { randomUUID } from "node:crypto";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { ApiProblem } from "../errors.js";
import type { PgRepository } from "../repository.js";
import type { ObjectStorage } from "../storage.js";
import { assertSafePath, strongEtag, validateResource } from "../validation.js";

type Params = Record<string, string>;

const idParams = z.object({ appId: z.string().uuid() });
const resourceParams = idParams.extend({ path: z.string().min(1) });
const revisionParams = resourceParams.extend({ revisionId: z.string().uuid() });

export function registerResourceRoutes(
  app: FastifyInstance,
  input: { repository: PgRepository; storage: ObjectStorage }
) {
  const { repository, storage } = input;

  app.get("/v1/apps/:appId/resources", async (request) => repository.listResources(idParams.parse(request.params).appId));
  app.get("/v1/apps/:appId/resources/:path", async (request, reply) => {
    const { appId, path } = parseResourceParams(request.params);
    return readResource(reply, repository, storage, appId, path);
  });
  app.put("/v1/apps/:appId/resources/:path", async (request, reply) => {
    const { appId, path } = parseResourceParams(request.params);
    return writeResource(request, reply, repository, storage, appId, path);
  });
  app.get("/v1/apps/:appId/resources/:path/revisions", async (request) => {
    const { appId, path } = parseResourceParams(request.params);
    return repository.listResourceRevisions(appId, path);
  });
  app.post("/v1/apps/:appId/resources/:path/revisions/:revisionId/restore", async (request) => {
    const { appId, path: rawPath, revisionId } = revisionParams.parse(request.params);
    return restoreResource(request, repository, appId, assertSafePath(rawPath, [".json", ".md"]), revisionId);
  });

  // Fastify params do not preserve nested paths in named segments, so wildcard aliases own that transport detail.
  app.get("/v1/apps/:appId/resources/*", async (request, reply) => {
    const params = request.params as Params;
    const { appId } = idParams.parse(params);
    const tail = params["*"];
    if (tail.endsWith("/revisions")) {
      return repository.listResourceRevisions(appId, assertSafePath(tail.slice(0, -"/revisions".length), [".json", ".md"]));
    }
    return readResource(reply, repository, storage, appId, assertSafePath(tail, [".json", ".md"]));
  });
  app.put("/v1/apps/:appId/resources/*", async (request, reply) => {
    const params = request.params as Params;
    const { appId } = idParams.parse(params);
    return writeResource(request, reply, repository, storage, appId, assertSafePath(params["*"], [".json", ".md"]));
  });
  app.post("/v1/apps/:appId/resources/*", async (request) => {
    const params = request.params as Params;
    const { appId } = idParams.parse(params);
    const match = /^(.*)\/revisions\/([0-9a-f-]{36})\/restore$/i.exec(params["*"]);
    if (!match) throw new ApiProblem(404, "NOT_FOUND", "리소스 작업을 찾을 수 없음");
    return restoreResource(request, repository, appId, assertSafePath(match[1], [".json", ".md"]), z.string().uuid().parse(match[2]));
  });

  app.get("/v1/runtime/apps/:appId/resources/*", async (request, reply) => {
    const params = request.params as Params;
    const { appId } = idParams.parse(params);
    const target = await repository.getApp(appId);
    if (!target.capabilities?.resources?.enabled) throw new ApiProblem(409, "CAPABILITY_DISABLED", "리소스 기능이 비활성화됨");
    return readResource(reply, repository, storage, appId, assertSafePath(params["*"], [".json", ".md"]));
  });
}

function restoreResource(request: FastifyRequest, repository: PgRepository, appId: string, path: string, revisionId: string) {
  const ifMatch = request.headers["if-match"];
  if (!ifMatch) throw new ApiProblem(428, "PRECONDITION_REQUIRED", "리소스 복원에는 If-Match가 필요함");
  return repository.restoreResourceRevision(appId, path, revisionId, String(ifMatch));
}

function parseResourceParams(params: unknown) {
  const { appId, path } = resourceParams.parse(params);
  return { appId, path: assertSafePath(path, [".json", ".md"]) };
}

async function readResource(
  reply: FastifyReply,
  repository: PgRepository,
  storage: ObjectStorage,
  appId: string,
  path: string
) {
  const resource = await repository.getResource(appId, path);
  if (!resource) throw new ApiProblem(404, "NOT_FOUND", "리소스를 찾을 수 없음");
  const body = await storage.get(resource.objectKey);
  return reply.header("ETag", resource.etag).header("Cache-Control", "no-cache, must-revalidate").type(resource.contentType).send(body);
}

async function writeResource(
  request: FastifyRequest,
  reply: FastifyReply,
  repository: PgRepository,
  storage: ObjectStorage,
  appId: string,
  path: string
) {
  const body = Buffer.isBuffer(request.body) ? request.body : Buffer.from(JSON.stringify(request.body));
  const contentType = validateResource(request.headers["content-type"], body);
  const existing = await repository.getResource(appId, path);
  const ifMatch = request.headers["if-match"];
  if (!existing && request.headers["if-none-match"] !== "*") throw new ApiProblem(428, "PRECONDITION_REQUIRED", "신규 리소스에는 If-None-Match: *가 필요함");
  if (existing && !ifMatch) throw new ApiProblem(428, "PRECONDITION_REQUIRED", "리소스 변경에는 If-Match가 필요함");
  const revisionId = randomUUID();
  const objectKey = `resources/${appId}/${path}/${revisionId}`;
  const etag = strongEtag(body);
  await storage.put(objectKey, body, contentType);
  try {
    const resource = await repository.createResourceRevision({ appId, path, revisionId, objectKey, contentType, etag, sizeBytes: body.byteLength, expectedEtag: existing ? String(ifMatch) : null });
    return reply.status(existing ? 200 : 201).header("ETag", etag).send(resource);
  } catch (error) {
    await storage.remove(objectKey).catch(() => undefined);
    throw error;
  }
}

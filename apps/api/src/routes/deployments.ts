import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { ApiProblem } from "../errors.js";
import type { PgRepository } from "../repository.js";
import type { ObjectStorage } from "../storage.js";
import { assertSafePath } from "../validation.js";

type Params = Record<string, string>;

const versionParams = z.object({ appId: z.string().uuid(), versionId: z.string().uuid() });
const slugParams = z.object({ slug: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/) });

export function registerDeploymentRoutes(
  app: FastifyInstance,
  input: { repository: PgRepository; storage: ObjectStorage }
) {
  const { repository, storage } = input;

  app.get("/drafts/:appId/:versionId/__platform/context", async (request) => {
    const { appId, versionId } = versionParams.parse(request.params);
    const [target] = await Promise.all([repository.getApp(appId), repository.getVersion(appId, versionId)]);
    return { appId: target.id, slug: target.slug, environment: "draft", versionId, capabilities: target.capabilities, recordSchema: target.recordSchema };
  });
  app.get("/sites/:slug/__platform/context", async (request) => {
    const { slug } = slugParams.parse(request.params);
    const [target, version] = await Promise.all([repository.getRuntimeAppBySlug(slug), repository.getPublishedVersionBySlug(slug)]);
    return { appId: target.id, slug, environment: "production", versionId: version.id, capabilities: target.capabilities, recordSchema: target.recordSchema };
  });
  app.get("/drafts/:appId/:versionId/*", async (request, reply) => {
    const params = request.params as Params;
    const { appId, versionId } = versionParams.parse(params);
    const version = await repository.getVersion(appId, versionId);
    const path = assertSafePath(params["*"] || version.manifest.entrypoint);
    if (!version.manifest.files.includes(path)) throw new ApiProblem(404, "NOT_FOUND", "정적 파일을 찾을 수 없음");
    const file = await storage.get(`apps/${appId}/versions/${versionId}/${path}`);
    return reply.header("Cache-Control", "no-store").type(contentTypeFor(path)).send(file);
  });
  app.get("/sites/:slug/*", async (request, reply) => {
    const params = request.params as Params;
    const { slug } = slugParams.parse(params);
    const version = await repository.getPublishedVersionBySlug(slug);
    const path = assertSafePath(params["*"] || version.manifest.entrypoint);
    if (!version.manifest.files.includes(path)) throw new ApiProblem(404, "NOT_FOUND", "정적 파일을 찾을 수 없음");
    const file = await storage.get(`apps/${version.appId}/versions/${version.id}/${path}`);
    return reply.header("Content-Security-Policy", "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'")
      .header("Cache-Control", "no-cache").type(contentTypeFor(path)).send(file);
  });
}

function contentTypeFor(path: string): string {
  if (path.endsWith(".html")) return "text/html; charset=utf-8";
  if (path.endsWith(".css")) return "text/css; charset=utf-8";
  if (path.endsWith(".js") || path.endsWith(".mjs")) return "text/javascript; charset=utf-8";
  if (path.endsWith(".json")) return "application/json";
  if (path.endsWith(".svg")) return "image/svg+xml";
  if (path.endsWith(".png")) return "image/png";
  if (path.endsWith(".jpg") || path.endsWith(".jpeg")) return "image/jpeg";
  return "application/octet-stream";
}

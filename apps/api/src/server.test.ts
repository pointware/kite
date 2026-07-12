import { afterEach, describe, expect, it, vi } from "vitest";
import type { Config } from "./config.js";
import { PgRepository } from "./repository.js";
import { buildServer } from "./server.js";
import type { ObjectStorage } from "./storage.js";

const config: Config = {
  PORT: 3000,
  HOST: "127.0.0.1",
  DATABASE_URL: "postgres://unused",
  MINIO_ENDPOINT: "unused",
  MINIO_PORT: 9000,
  MINIO_USE_SSL: false,
  MINIO_ACCESS_KEY: "unused",
  MINIO_SECRET_KEY: "unused",
  MINIO_BUCKET: "unused",
  PUBLIC_BASE_URL: "http://localhost:3000"
};

const servers: Awaited<ReturnType<typeof buildServer>>[] = [];
afterEach(async () => Promise.all(servers.splice(0).map((server) => server.close())));

async function createServer(repositoryOverrides: Record<string, unknown> = {}, storageOverrides: Record<string, unknown> = {}) {
  const repository = { health: vi.fn(), ...repositoryOverrides } as unknown as PgRepository;
  const storage = { ensureBucket: vi.fn(), health: vi.fn(), put: vi.fn(), get: vi.fn(), remove: vi.fn(), ...storageOverrides } as unknown as ObjectStorage;
  const server = await buildServer({ config, repository, storage });
  servers.push(server);
  return server;
}

describe("platform API", () => {
  it("reports health only after checking PostgreSQL", async () => {
    const health = vi.fn();
    const server = await createServer({ health });
    const response = await server.inject({ method: "GET", url: "/health" });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ status: "ok", checks: { postgres: "ok", minio: "ok" } });
    expect(health).toHaveBeenCalledOnce();
  });

  it("returns the common error shape for invalid app input", async () => {
    const server = await createServer();
    const response = await server.inject({ method: "POST", url: "/v1/apps", payload: { name: "Bad", slug: "Bad Slug" } });
    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({ code: "INVALID_REQUEST", message: expect.any(String) });
  });

  it("requires a record schema when records are enabled", async () => {
    const server = await createServer();
    const response = await server.inject({
      method: "POST", url: "/v1/apps",
      payload: { name: "Records", slug: "records", capabilities: { records: { enabled: true }, resources: { enabled: false } } }
    });
    expect(response.statusCode).toBe(422);
    expect(response.json()).toMatchObject({ code: "RECORD_SCHEMA_REQUIRED" });
  });

  it("requires conditional headers before writing a JSON resource", async () => {
    const put = vi.fn();
    const server = await createServer({ getResource: vi.fn().mockResolvedValue(null) }, { put });
    const response = await server.inject({
      method: "PUT",
      url: "/v1/apps/11111111-1111-4111-8111-111111111111/resources/catalog.json",
      headers: { "content-type": "application/json" },
      payload: { items: [] }
    });
    expect(response.statusCode).toBe(428);
    expect(response.json()).toMatchObject({ code: "PRECONDITION_REQUIRED" });
    expect(put).not.toHaveBeenCalled();
  });

  it("routes nested POSIX resource paths through the wildcard endpoint", async () => {
    const getResource = vi.fn().mockResolvedValue(null);
    const server = await createServer({ getResource });
    const response = await server.inject({
      method: "PUT",
      url: "/v1/apps/11111111-1111-4111-8111-111111111111/resources/docs/guide.md",
      headers: { "content-type": "text/markdown" },
      payload: "# Guide"
    });
    expect(response.statusCode).toBe(428);
    expect(getResource).toHaveBeenCalledWith("11111111-1111-4111-8111-111111111111", "docs/guide.md");
  });

  it("resolves a published site's runtime app identity by slug", async () => {
    const getRuntimeAppBySlug = vi.fn().mockResolvedValue({
      id: "11111111-1111-4111-8111-111111111111",
      slug: "request-tracker",
      capabilities: { records: { enabled: true }, resources: { enabled: false } },
      recordSchema: { type: "object" }
    });
    const server = await createServer({ getRuntimeAppBySlug });
    const response = await server.inject({ method: "GET", url: "/v1/runtime/sites/request-tracker" });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ id: "11111111-1111-4111-8111-111111111111", slug: "request-tracker" });
    expect(getRuntimeAppBySlug).toHaveBeenCalledWith("request-tracker");
  });

  it("serves the immutable platform runtime SDK", async () => {
    const server = await createServer();
    const response = await server.inject({ method: "GET", url: "/__platform/sdk/1.0.0/platform-runtime.js" });
    expect(response.statusCode).toBe(200);
    expect(response.headers["cache-control"]).toBe("public, max-age=31536000, immutable");
    expect(response.body).toContain("global.Platform");
  });

  it("provides deployment context without exposing management app discovery", async () => {
    const appId = "11111111-1111-4111-8111-111111111111";
    const versionId = "22222222-2222-4222-8222-222222222222";
    const target = { id: appId, slug: "request-tracker", capabilities: { records: { enabled: true }, resources: { enabled: false } }, recordSchema: { type: "object" } };
    const server = await createServer({ getApp: vi.fn().mockResolvedValue(target), getVersion: vi.fn().mockResolvedValue({ id: versionId }) });
    const response = await server.inject({ method: "GET", url: `/drafts/${appId}/${versionId}/__platform/context` });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ appId, versionId, environment: "draft", slug: "request-tracker" });
  });

  it("serves runtime resources through the runtime boundary", async () => {
    const appId = "11111111-1111-4111-8111-111111111111";
    const getResource = vi.fn().mockResolvedValue({ objectKey: "resources/catalog.json", etag: "\"etag\"", contentType: "application/json" });
    const get = vi.fn().mockResolvedValue(Buffer.from('{"items":[]}'));
    const server = await createServer({
      getApp: vi.fn().mockResolvedValue({ capabilities: { resources: { enabled: true } } }),
      getResource
    }, { get });
    const response = await server.inject({ method: "GET", url: `/v1/runtime/apps/${appId}/resources/catalog.json` });
    expect(response.statusCode).toBe(200);
    expect(response.headers.etag).toBe('"etag"');
    expect(getResource).toHaveBeenCalledWith(appId, "catalog.json");
    expect(response.json()).toEqual({ items: [] });
  });
});

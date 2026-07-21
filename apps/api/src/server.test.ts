import { afterEach, describe, expect, it, vi } from "vitest";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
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
  const storage = {
    ensureBucket: vi.fn().mockResolvedValue(undefined),
    health: vi.fn().mockResolvedValue(undefined),
    put: vi.fn().mockResolvedValue(undefined),
    get: vi.fn(),
    remove: vi.fn().mockResolvedValue(undefined),
    ...storageOverrides
  } as unknown as ObjectStorage;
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

  it("requires If-Match before restoring a resource revision", async () => {
    const restoreResourceRevision = vi.fn();
    const server = await createServer({ restoreResourceRevision });
    const response = await server.inject({
      method: "POST",
      url: "/v1/apps/11111111-1111-4111-8111-111111111111/resources/catalog.json/revisions/22222222-2222-4222-8222-222222222222/restore"
    });

    expect(response.statusCode).toBe(428);
    expect(response.json()).toMatchObject({ code: "PRECONDITION_REQUIRED" });
    expect(restoreResourceRevision).not.toHaveBeenCalled();
  });

  it("passes the current ETag into resource restore", async () => {
    const restoreResourceRevision = vi.fn().mockResolvedValue({ revisionId: "restored" });
    const server = await createServer({ restoreResourceRevision });
    const response = await server.inject({
      method: "POST",
      url: "/v1/apps/11111111-1111-4111-8111-111111111111/resources/docs/guide.md/revisions/22222222-2222-4222-8222-222222222222/restore",
      headers: { "if-match": '"current-etag"' }
    });

    expect(response.statusCode).toBe(200);
    expect(restoreResourceRevision).toHaveBeenCalledWith(
      "11111111-1111-4111-8111-111111111111",
      "docs/guide.md",
      "22222222-2222-4222-8222-222222222222",
      '"current-etag"'
    );
  });

  it("removes a newly stored resource object when the database write fails", async () => {
    const put = vi.fn().mockResolvedValue(undefined);
    const remove = vi.fn().mockResolvedValue(undefined);
    const server = await createServer({
      getResource: vi.fn().mockResolvedValue(null),
      createResourceRevision: vi.fn().mockRejectedValue(new Error("database unavailable"))
    }, { put, remove });
    const response = await server.inject({
      method: "PUT",
      url: "/v1/apps/11111111-1111-4111-8111-111111111111/resources/catalog.json",
      headers: { "content-type": "application/json", "if-none-match": "*" },
      payload: { items: [] }
    });

    expect(response.statusCode).toBe(500);
    expect(put).toHaveBeenCalledOnce();
    expect(remove).toHaveBeenCalledWith(expect.stringMatching(/^resources\/11111111-1111-4111-8111-111111111111\/catalog\.json\//));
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
    const versionOne = await server.inject({ method: "GET", url: "/__platform/sdk/1.0.0/platform-runtime.js" });
    const versionOneOne = await server.inject({ method: "GET", url: "/__platform/sdk/1.1.0/platform-runtime.js" });
    expect(versionOne.statusCode).toBe(200);
    expect(versionOne.headers["cache-control"]).toBe("public, max-age=31536000, immutable");
    expect(versionOne.body).toContain('var VERSION = "1.0.0"');
    expect(versionOne.body).not.toContain("llm: Object.freeze");
    expect(versionOneOne.statusCode).toBe(200);
    expect(versionOneOne.headers["cache-control"]).toBe("public, max-age=31536000, immutable");
    expect(versionOneOne.body).toContain('var VERSION = "1.1.0"');
    expect(versionOneOne.body).toContain("llm: Object.freeze");
  });

  it("accepts an LLM artifact that embeds its manifest-declared SDK 1.1.0 path", async () => {
    const appId = "11111111-1111-4111-8111-111111111111";
    const createVersion = vi.fn(async (_appId: string, id: string, manifest: unknown) => ({
      id,
      appId,
      manifest,
      status: "draft"
    }));
    const put = vi.fn();
    const server = await createServer({
      getApp: vi.fn().mockResolvedValue({ id: appId, slug: "llm-app" }),
      createVersion,
      deleteVersion: vi.fn()
    }, { put });
    const html = '<script src="/__platform/sdk/1.1.0/platform-runtime.js" defer></script>';

    const response = await server.inject({
      method: "POST",
      url: `/v1/apps/${appId}/versions`,
      payload: {
        manifest: {
          contractVersion: "1",
          name: "LLM App",
          slug: "llm-app",
          entrypoint: "index.html",
          files: ["index.html"],
          capabilities: {},
          runtime: { sdkVersion: "1.1.0" }
        },
        files: [{
          path: "index.html",
          contentBase64: Buffer.from(html).toString("base64"),
          contentType: "text/html"
        }]
      }
    });

    expect(response.statusCode).toBe(201);
    expect(createVersion).toHaveBeenCalledOnce();
    expect(put).toHaveBeenCalledOnce();
  });

  it("rejects an artifact whose embedded SDK path differs from its manifest version", async () => {
    const appId = "11111111-1111-4111-8111-111111111111";
    const put = vi.fn();
    const createVersion = vi.fn();
    const server = await createServer({
      getApp: vi.fn().mockResolvedValue({ id: appId, slug: "llm-app" }),
      createVersion
    }, { put });

    const response = await server.inject({
      method: "POST",
      url: `/v1/apps/${appId}/versions`,
      payload: {
        manifest: {
          contractVersion: "1",
          name: "LLM App",
          slug: "llm-app",
          entrypoint: "index.html",
          files: ["index.html"],
          capabilities: {},
          runtime: { sdkVersion: "1.1.0" }
        },
        files: [{
          path: "index.html",
          contentBase64: Buffer.from('<script src="/__platform/sdk/1.0.0/platform-runtime.js"></script>').toString("base64"),
          contentType: "text/html"
        }]
      }
    });

    expect(response.statusCode).toBe(422);
    expect(response.json()).toMatchObject({ code: "RUNTIME_SDK_REQUIRED" });
    expect(createVersion).not.toHaveBeenCalled();
    expect(put).not.toHaveBeenCalled();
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

  it("stores and exposes a user file only when the capability allows its MIME type", async () => {
    const appId = "11111111-1111-4111-8111-111111111111";
    const createRuntimeFile = vi.fn().mockImplementation((input) => Promise.resolve({
      id: input.id,
      name: input.name,
      contentType: input.contentType,
      sizeBytes: input.sizeBytes,
      createdAt: "2026-07-12T00:00:00.000Z"
    }));
    const put = vi.fn();
    const server = await createServer({
      getApp: vi.fn().mockResolvedValue({
        capabilities: { files: { enabled: true, maxFileBytes: 1024, allowedContentTypes: ["image/png"] } }
      }),
      createRuntimeFile
    }, { put });
    const response = await server.inject({
      method: "POST",
      url: `/v1/runtime/apps/${appId}/files`,
      payload: { name: "avatar.png", contentType: "image/png", contentBase64: Buffer.from("png").toString("base64") }
    });

    expect(response.statusCode).toBe(201);
    expect(response.json()).toMatchObject({ name: "avatar.png", contentType: "image/png", sizeBytes: 3 });
    expect(put).toHaveBeenCalledWith(expect.stringMatching(new RegExp(`^runtime-files/${appId}/[0-9a-f-]{36}$`)), Buffer.from("png"), "image/png");
    expect(createRuntimeFile).toHaveBeenCalledWith(expect.objectContaining({ appId, name: "avatar.png", contentType: "image/png", sizeBytes: 3 }));
  });

  it("rejects a user file outside the app MIME allowlist", async () => {
    const appId = "11111111-1111-4111-8111-111111111111";
    const put = vi.fn().mockResolvedValue(undefined);
    const server = await createServer({
      getApp: vi.fn().mockResolvedValue({
        capabilities: { files: { enabled: true, maxFileBytes: 1024, allowedContentTypes: ["image/png"] } }
      })
    }, { put });
    const response = await server.inject({
      method: "POST",
      url: `/v1/runtime/apps/${appId}/files`,
      payload: { name: "note.txt", contentType: "text/plain", contentBase64: Buffer.from("note").toString("base64") }
    });

    expect(response.statusCode).toBe(415);
    expect(response.json()).toMatchObject({ code: "UNSUPPORTED_FILE_TYPE" });
    expect(put).not.toHaveBeenCalled();
  });

  it("lists only metadata from the app-scoped file repository query", async () => {
    const appId = "11111111-1111-4111-8111-111111111111";
    const listRuntimeFiles = vi.fn().mockResolvedValue([{ id: "file-1", name: "note.txt", contentType: "text/plain", sizeBytes: 4 }]);
    const server = await createServer({
      getApp: vi.fn().mockResolvedValue({ capabilities: { files: { enabled: true } } }),
      listRuntimeFiles
    });
    const response = await server.inject({ method: "GET", url: `/v1/runtime/apps/${appId}/files` });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual([{ id: "file-1", name: "note.txt", contentType: "text/plain", sizeBytes: 4 }]);
    expect(listRuntimeFiles).toHaveBeenCalledWith(appId);
  });

  it("removes a newly stored user file when its metadata write fails", async () => {
    const appId = "11111111-1111-4111-8111-111111111111";
    const remove = vi.fn().mockResolvedValue(undefined);
    const server = await createServer({
      getApp: vi.fn().mockResolvedValue({
        capabilities: { files: { enabled: true, maxFileBytes: 1024, allowedContentTypes: ["text/plain"] } }
      }),
      createRuntimeFile: vi.fn().mockRejectedValue(new Error("database unavailable"))
    }, { put: vi.fn().mockResolvedValue(undefined), remove });
    const response = await server.inject({
      method: "POST",
      url: `/v1/runtime/apps/${appId}/files`,
      payload: { name: "note.txt", contentType: "text/plain", contentBase64: Buffer.from("note").toString("base64") }
    });

    expect(response.statusCode).toBe(500);
    expect(remove).toHaveBeenCalledWith(expect.stringMatching(new RegExp(`^runtime-files/${appId}/[0-9a-f-]{36}$`)));
  });

  it("downloads an app-scoped user file", async () => {
    const appId = "11111111-1111-4111-8111-111111111111";
    const fileId = "22222222-2222-4222-8222-222222222222";
    const getRuntimeFile = vi.fn().mockResolvedValue({ objectKey: `runtime-files/${appId}/${fileId}`, contentType: "text/plain" });
    const server = await createServer({
      getApp: vi.fn().mockResolvedValue({ capabilities: { files: { enabled: true } } }),
      getRuntimeFile
    }, { get: vi.fn().mockResolvedValue(Buffer.from("hello")) });
    const response = await server.inject({ method: "GET", url: `/v1/runtime/apps/${appId}/files/${fileId}` });

    expect(response.statusCode).toBe(200);
    expect(response.headers["content-type"]).toContain("text/plain");
    expect(response.headers["content-disposition"]).toContain("attachment");
    expect(response.headers["x-content-type-options"]).toBe("nosniff");
    expect(response.body).toBe("hello");
    expect(getRuntimeFile).toHaveBeenCalledWith(appId, fileId);
  });

  it("downloads an immutable app version as an editable ZIP artifact", async () => {
    const appId = "11111111-1111-4111-8111-111111111111";
    const versionId = "22222222-2222-4222-8222-222222222222";
    const getVersion = vi.fn().mockResolvedValue({
      id: versionId,
      appId,
      manifest: {
        contractVersion: "1",
        name: "Catalog",
        slug: "catalog",
        entrypoint: "index.html",
        files: ["index.html", "assets/app.js"],
        capabilities: { records: { enabled: false }, resources: { enabled: false }, files: { enabled: false } }
      }
    });
    const get = vi.fn(async (key: string) => Buffer.from(key.endsWith("index.html") ? "<h1>Catalog</h1>" : "console.log('catalog')"));
    const server = await createServer({ getVersion }, { get });

    const response = await server.inject({ method: "GET", url: `/v1/apps/${appId}/versions/${versionId}/artifact` });

    expect(response.statusCode).toBe(200);
    expect(response.headers["content-type"]).toContain("application/zip");
    expect(response.headers["content-disposition"]).toContain(`catalog-${versionId}.zip`);
    const files = unzipSync(new Uint8Array(response.rawPayload));
    expect(strFromU8(files["index.html"])).toBe("<h1>Catalog</h1>");
    expect(strFromU8(files["assets/app.js"])).toBe("console.log('catalog')");
  });

  it("uploads a modified ZIP as a new draft based on an existing version manifest", async () => {
    const appId = "11111111-1111-4111-8111-111111111111";
    const baseVersionId = "22222222-2222-4222-8222-222222222222";
    const manifest = {
      contractVersion: "1",
      name: "Catalog",
      slug: "catalog",
      entrypoint: "index.html",
      files: ["index.html"],
      capabilities: { records: { enabled: false }, resources: { enabled: false }, files: { enabled: false } }
    };
    const createVersion = vi.fn(async (_appId: string, id: string, nextManifest: unknown) => ({
      id,
      appId,
      manifest: nextManifest,
      status: "draft",
      createdAt: "2026-07-13T00:00:00.000Z",
      publishedAt: null
    }));
    const put = vi.fn();
    const server = await createServer({
      getApp: vi.fn().mockResolvedValue({ id: appId, slug: "catalog" }),
      getVersion: vi.fn().mockResolvedValue({ id: baseVersionId, appId, manifest }),
      createVersion,
      deleteVersion: vi.fn()
    }, { put });
    const archive = zipSync({
      "index.html": strToU8("<h1>Modified</h1>"),
      "assets/styles.css": strToU8("h1 { color: red; }")
    });

    const response = await server.inject({
      method: "POST",
      url: `/v1/apps/${appId}/versions?baseVersionId=${baseVersionId}`,
      headers: { "content-type": "application/zip" },
      payload: Buffer.from(archive)
    });

    expect(response.statusCode).toBe(201);
    expect(response.json()).toMatchObject({ appId, status: "draft", draftUrl: expect.stringContaining("/drafts/") });
    expect(response.json().id).not.toBe(baseVersionId);
    expect(createVersion).toHaveBeenCalledWith(
      appId,
      expect.not.stringMatching(baseVersionId),
      expect.objectContaining({ files: ["assets/styles.css", "index.html"] })
    );
    expect(put).toHaveBeenCalledTimes(2);
  });

  it("rejects a ZIP without the manifest entrypoint before storing files", async () => {
    const appId = "11111111-1111-4111-8111-111111111111";
    const baseVersionId = "22222222-2222-4222-8222-222222222222";
    const put = vi.fn();
    const createVersion = vi.fn();
    const server = await createServer({
      getApp: vi.fn().mockResolvedValue({ id: appId, slug: "catalog" }),
      getVersion: vi.fn().mockResolvedValue({
        id: baseVersionId,
        manifest: {
          contractVersion: "1",
          name: "Catalog",
          slug: "catalog",
          entrypoint: "index.html",
          files: ["index.html"],
          capabilities: { records: { enabled: false }, resources: { enabled: false }, files: { enabled: false } }
        }
      })
    }, { put });

    const response = await server.inject({
      method: "POST",
      url: `/v1/apps/${appId}/versions?baseVersionId=${baseVersionId}`,
      headers: { "content-type": "application/zip" },
      payload: Buffer.from(zipSync({ "assets/app.js": strToU8("console.log('missing index')") }))
    });

    expect(response.statusCode).toBe(422);
    expect(response.json()).toMatchObject({ code: "INVALID_ARTIFACT" });
    expect(put).not.toHaveBeenCalled();
    expect(createVersion).not.toHaveBeenCalled();
  });
});

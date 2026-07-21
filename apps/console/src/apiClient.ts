import type {
  AppVersion,
  ContentResource,
  ResourceDocument,
  ResourceRevision,
  SiteApp
} from "./types";

type FetchLike = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

export class PlatformApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "PlatformApiError";
    this.status = status;
    this.code = code;
  }
}

function unwrapList<T>(value: unknown, keys: string[]): T[] {
  if (Array.isArray(value)) return value as T[];
  if (value && typeof value === "object") {
    for (const key of keys) {
      const candidate = (value as Record<string, unknown>)[key];
      if (Array.isArray(candidate)) return candidate as T[];
    }
  }
  return [];
}

export function encodeResourcePath(path: string): string {
  return path.split("/").map(encodeURIComponent).join("/");
}

export function createApiClient(
  baseUrl = import.meta.env.VITE_API_BASE_URL ?? "",
  fetcher: FetchLike = fetch
) {
  async function requestJson<T>(path: string, init?: RequestInit): Promise<T> {
    const response = await fetcher(`${baseUrl}${path}`, {
      ...init,
      headers: { Accept: "application/json", ...init?.headers }
    });
    if (!response.ok) {
      let body: { code?: string; message?: string } = {};
      try {
        body = (await response.json()) as typeof body;
      } catch {
        body = {};
      }
      throw new PlatformApiError(
        response.status,
        body.code ?? "REQUEST_FAILED",
        body.message ?? `요청을 완료하지 못했습니다. (${response.status})`
      );
    }
    if (response.status === 204) return undefined as T;
    return response.json() as Promise<T>;
  }

  return {
    async listApps(): Promise<SiteApp[]> {
      return unwrapList<SiteApp>(await requestJson<unknown>("/v1/apps"), ["items", "apps"]);
    },

    getApp(appId: string): Promise<SiteApp> {
      return requestJson(`/v1/apps/${encodeURIComponent(appId)}`);
    },

    async listVersions(appId: string): Promise<AppVersion[]> {
      return unwrapList<AppVersion>(
        await requestJson<unknown>(`/v1/apps/${encodeURIComponent(appId)}/versions`),
        ["items", "versions"]
      );
    },

    uploadArtifact(appId: string, baseVersionId: string, archive: Blob): Promise<AppVersion> {
      return requestJson(
        `/v1/apps/${encodeURIComponent(appId)}/versions?baseVersionId=${encodeURIComponent(baseVersionId)}`,
        { method: "POST", headers: { "Content-Type": "application/zip" }, body: archive }
      );
    },

    publishVersion(appId: string, versionId: string): Promise<AppVersion> {
      return requestJson(
        `/v1/apps/${encodeURIComponent(appId)}/versions/${encodeURIComponent(versionId)}/publish`,
        { method: "POST" }
      );
    },

    rollback(appId: string, versionId: string): Promise<AppVersion> {
      return requestJson(`/v1/apps/${encodeURIComponent(appId)}/rollback`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ versionId })
      });
    },

    async listResources(appId: string): Promise<ContentResource[]> {
      return unwrapList<ContentResource>(
        await requestJson<unknown>(`/v1/apps/${encodeURIComponent(appId)}/resources`),
        ["items", "resources"]
      );
    },

    async getResource(appId: string, resource: ContentResource): Promise<ResourceDocument> {
      const response = await fetcher(
        `${baseUrl}/v1/apps/${encodeURIComponent(appId)}/resources/${encodeResourcePath(resource.path)}`,
        { headers: { Accept: "application/json, text/markdown, text/plain" } }
      );
      if (!response.ok) {
        throw new PlatformApiError(response.status, "RESOURCE_READ_FAILED", "리소스 원문을 불러오지 못했습니다.");
      }
      const content = await response.text();
      return {
        ...resource,
        content: resource.contentType.includes("json") ? formatJson(content) : content,
        etag: response.headers.get("etag") ?? resource.etag
      };
    },

    async listResourceRevisions(appId: string, resourcePath: string, currentRevisionId?: string): Promise<ResourceRevision[]> {
      const revisions = unwrapList<ResourceRevision>(
        await requestJson<unknown>(
          `/v1/apps/${encodeURIComponent(appId)}/resources/${encodeResourcePath(resourcePath)}/revisions`
        ),
        ["items", "revisions"]
      );
      return revisions.map((revision) => ({
        ...revision,
        resourcePath,
        isCurrent: revision.isCurrent ?? revision.id === currentRevisionId
      }));
    },

    restoreResourceRevision(appId: string, resourcePath: string, revisionId: string, currentEtag: string): Promise<ContentResource> {
      return requestJson(
        `/v1/apps/${encodeURIComponent(appId)}/resources/${encodeResourcePath(resourcePath)}/revisions/${encodeURIComponent(revisionId)}/restore`,
        { method: "POST", headers: { "If-Match": currentEtag } }
      );
    },

    liveUrl(app: SiteApp): string {
      return `${baseUrl}/sites/${encodeURIComponent(app.slug)}/`;
    },

    draftUrl(appId: string, versionId: string): string {
      return `${baseUrl}/drafts/${encodeURIComponent(appId)}/${encodeURIComponent(versionId)}/`;
    },

    artifactUrl(appId: string, versionId: string): string {
      return `${baseUrl}/v1/apps/${encodeURIComponent(appId)}/versions/${encodeURIComponent(versionId)}/artifact`;
    }
  };
}

function formatJson(content: string): string {
  try {
    return JSON.stringify(JSON.parse(content), null, 2);
  } catch {
    return content;
  }
}

export type PlatformApi = ReturnType<typeof createApiClient>;
export const api = createApiClient();

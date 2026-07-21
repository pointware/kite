import { describe, expect, it, vi } from "vitest";
import { createApiClient, encodeResourcePath, PlatformApiError } from "./apiClient";

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" }
  });
}

describe("platform API adapter", () => {
  it("목록 응답을 정규화하고 URL 세그먼트를 안전하게 인코딩함", async () => {
    const fetcher = vi.fn(async () => jsonResponse({ items: [{ id: "app-1", name: "Catalog" }] }));
    const client = createApiClient("http://platform.test", fetcher);

    await expect(client.listApps()).resolves.toEqual([{ id: "app-1", name: "Catalog" }]);
    expect(fetcher).toHaveBeenCalledWith("http://platform.test/v1/apps", expect.objectContaining({ headers: expect.any(Object) }));
    expect(encodeResourcePath("docs/분기 보고.md")).toBe("docs/%EB%B6%84%EA%B8%B0%20%EB%B3%B4%EA%B3%A0.md");
  });

  it("롤백 대상 버전 ID를 JSON 본문으로 전달함", async () => {
    const fetcher = vi.fn(async () => jsonResponse({ id: "version-2" }));
    const client = createApiClient("", fetcher);

    await client.rollback("app-1", "version-2");

    expect(fetcher).toHaveBeenCalledWith(
      "/v1/apps/app-1/rollback",
      expect.objectContaining({ method: "POST", body: JSON.stringify({ versionId: "version-2" }) })
    );
  });

  it("플랫폼 오류 형식을 화면용 오류로 보존함", async () => {
    const fetcher = vi.fn(async () => jsonResponse({ code: "VERSION_CONFLICT", message: "현재 버전이 변경되었습니다." }, 409));
    const client = createApiClient("", fetcher);

    const request = client.publishVersion("app-1", "version-2");
    await expect(request).rejects.toBeInstanceOf(PlatformApiError);
    await expect(request).rejects.toMatchObject({ status: 409, code: "VERSION_CONFLICT", message: "현재 버전이 변경되었습니다." });
  });

  it("JSON 리소스 원문을 보기 좋게 정렬하고 ETag를 갱신함", async () => {
    const fetcher = vi.fn(async () => new Response('{"name":"Q3","active":true}', { headers: { "Content-Type": "application/json", ETag: '"rev-2"' } }));
    const client = createApiClient("", fetcher);
    const resource = {
      path: "data/catalog.json",
      contentType: "application/json",
      etag: '"rev-1"',
      sizeBytes: 27,
      revisionId: "rev-1",
      updatedAt: "2026-07-11T00:00:00.000Z"
    };

    const document = await client.getResource("app-1", resource);

    expect(document.etag).toBe('"rev-2"');
    expect(document.content).toContain('\n  "name": "Q3"');
  });

  it("중첩 리소스의 현재 리비전을 API 응답 메타데이터로 보정함", async () => {
    const fetcher = vi.fn(async () => jsonResponse([
      { id: "rev-2", etag: '"rev-2"', sizeBytes: 30, createdAt: "2026-07-11T01:00:00.000Z" },
      { id: "rev-1", etag: '"rev-1"', sizeBytes: 20, createdAt: "2026-07-11T00:00:00.000Z" }
    ]));
    const client = createApiClient("", fetcher);

    const revisions = await client.listResourceRevisions("app-1", "docs/guide.md", "rev-2");

    expect(fetcher).toHaveBeenCalledWith(
      "/v1/apps/app-1/resources/docs/guide.md/revisions",
      expect.any(Object)
    );
    expect(revisions.map(({ id, isCurrent, resourcePath }) => ({ id, isCurrent, resourcePath }))).toEqual([
      { id: "rev-2", isCurrent: true, resourcePath: "docs/guide.md" },
      { id: "rev-1", isCurrent: false, resourcePath: "docs/guide.md" }
    ]);
  });

  it("리소스 복원 요청에 현재 ETag를 전달함", async () => {
    const fetcher = vi.fn(async () => jsonResponse({ revisionId: "rev-3" }));
    const client = createApiClient("", fetcher);

    await client.restoreResourceRevision("app-1", "docs/guide.md", "rev-1", '"rev-2"');

    expect(fetcher).toHaveBeenCalledWith(
      "/v1/apps/app-1/resources/docs/guide.md/revisions/rev-1/restore",
      expect.objectContaining({ method: "POST", headers: expect.objectContaining({ "If-Match": '"rev-2"' }) })
    );
  });

  it("ZIP 수정본을 기준 버전과 함께 새 버전으로 업로드함", async () => {
    const fetcher = vi.fn(async () => jsonResponse({ id: "version-3", status: "draft" }, 201));
    const client = createApiClient("", fetcher);
    const archive = new Blob(["zip"], { type: "application/zip" });

    await client.uploadArtifact("app-1", "version-2", archive);

    expect(fetcher).toHaveBeenCalledWith(
      "/v1/apps/app-1/versions?baseVersionId=version-2",
      expect.objectContaining({ method: "POST", body: archive, headers: expect.objectContaining({ "Content-Type": "application/zip" }) })
    );
    expect(client.artifactUrl("app-1", "version-2")).toBe("/v1/apps/app-1/versions/version-2/artifact");
  });
});

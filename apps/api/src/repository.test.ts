import { describe, expect, it, vi } from "vitest";
import type { Pool } from "pg";
import { PgRepository } from "./repository.js";

describe("PgRepository resource restore", () => {
  it("creates a new immutable revision instead of reusing the historical pointer", async () => {
    const query = vi.fn()
      .mockResolvedValueOnce({})
      .mockResolvedValueOnce({
        rowCount: 1,
        rows: [{ resourceId: "resource-1", objectKey: "objects/rev-1", contentType: "application/json", etag: '"etag-1"', sizeBytes: 12, currentEtag: '"current-etag"' }]
      })
      .mockResolvedValueOnce({ rows: [{ id: "restored-revision" }] })
      .mockResolvedValueOnce({})
      .mockResolvedValueOnce({});
    const client = { query, release: vi.fn() };
    const pool = { connect: vi.fn().mockResolvedValue(client) } as unknown as Pool;
    const repository = new PgRepository(pool);
    vi.spyOn(repository, "getResource").mockResolvedValue({ revisionId: "restored-revision" });

    const result = await repository.restoreResourceRevision("app-1", "content/data.json", "historical-revision", '"current-etag"');

    expect(result).toEqual({ revisionId: "restored-revision" });
    expect(query.mock.calls.some(([sql]) => String(sql).includes("INSERT INTO resource_revisions"))).toBe(true);
    expect(query).toHaveBeenCalledWith(
      "UPDATE resources SET current_revision_id = $2, updated_at = now() WHERE id = $1",
      ["resource-1", "restored-revision"]
    );
  });

  it("rejects a restore when the expected ETag is stale", async () => {
    const query = vi.fn()
      .mockResolvedValueOnce({})
      .mockResolvedValueOnce({
        rowCount: 1,
        rows: [{ resourceId: "resource-1", currentEtag: '"new-etag"' }]
      })
      .mockResolvedValueOnce({});
    const client = { query, release: vi.fn() };
    const pool = { connect: vi.fn().mockResolvedValue(client) } as unknown as Pool;
    const repository = new PgRepository(pool);

    await expect(repository.restoreResourceRevision(
      "app-1",
      "content/data.json",
      "historical-revision",
      '"stale-etag"'
    )).rejects.toMatchObject({ statusCode: 412, code: "PRECONDITION_FAILED" });

    expect(query.mock.calls.some(([sql]) => String(sql).includes("INSERT INTO resource_revisions"))).toBe(false);
  });
});

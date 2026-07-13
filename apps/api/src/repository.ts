import type { Pool } from "pg";
import { ApiProblem, notFound } from "./errors.js";

const appSelect = `
  SELECT id, name, slug, capabilities, record_schema AS "recordSchema",
         current_version_id AS "currentVersionId", created_at AS "createdAt", updated_at AS "updatedAt"
  FROM apps`;
const versionSelect = `
  SELECT id, app_id AS "appId", manifest, status, created_at AS "createdAt", published_at AS "publishedAt"
  FROM app_versions`;

export class PgRepository {
  constructor(private readonly pool: Pool) {}

  async health() {
    await this.pool.query("SELECT 1");
  }

  async createApp(input: { name: string; slug: string; capabilities: unknown; recordSchema?: unknown }) {
    try {
      const result = await this.pool.query(
        `INSERT INTO apps(name, slug, capabilities, record_schema)
         VALUES ($1, $2, $3, $4)
         RETURNING id, name, slug, capabilities, record_schema AS "recordSchema",
           current_version_id AS "currentVersionId", created_at AS "createdAt", updated_at AS "updatedAt"`,
        [input.name, input.slug, input.capabilities, input.recordSchema ?? null]
      );
      return result.rows[0];
    } catch (error) {
      throw this.translateConflict(error);
    }
  }

  async listApps() {
    return (await this.pool.query(`${appSelect} ORDER BY created_at DESC`)).rows;
  }

  async getApp(id: string) {
    const row = (await this.pool.query(`${appSelect} WHERE id = $1`, [id])).rows[0];
    if (!row) throw notFound("앱");
    return row;
  }

  async getRuntimeAppBySlug(slug: string) {
    const row = (await this.pool.query(
      `SELECT id, slug, capabilities, record_schema AS "recordSchema"
       FROM apps WHERE slug = $1 AND current_version_id IS NOT NULL`,
      [slug]
    )).rows[0];
    if (!row) throw notFound("배포된 앱");
    return row;
  }

  async createVersion(appId: string, id: string, manifest: unknown) {
    await this.getApp(appId);
    return (await this.pool.query(
      `INSERT INTO app_versions(id, app_id, manifest) VALUES ($1, $2, $3)
       RETURNING id, app_id AS "appId", manifest, status, created_at AS "createdAt", published_at AS "publishedAt"`,
      [id, appId, manifest]
    )).rows[0];
  }

  async deleteVersion(id: string) {
    await this.pool.query("DELETE FROM app_versions WHERE id = $1 AND status = 'draft'", [id]);
  }

  async listVersions(appId: string) {
    await this.getApp(appId);
    return (await this.pool.query(`${versionSelect} WHERE app_id = $1 ORDER BY created_at DESC`, [appId])).rows;
  }

  async getVersion(appId: string, versionId: string) {
    const row = (await this.pool.query(`${versionSelect} WHERE app_id = $1 AND id = $2`, [appId, versionId])).rows[0];
    if (!row) throw notFound("앱 버전");
    return row;
  }

  async publishVersion(appId: string, versionId: string) {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const version = await client.query("SELECT id FROM app_versions WHERE app_id = $1 AND id = $2 FOR UPDATE", [appId, versionId]);
      if (!version.rowCount) throw notFound("앱 버전");
      await client.query("UPDATE app_versions SET status = 'published', published_at = COALESCE(published_at, now()) WHERE id = $1", [versionId]);
      const result = await client.query(
        `UPDATE apps SET current_version_id = $2, updated_at = now() WHERE id = $1
         RETURNING id, name, slug, capabilities, record_schema AS "recordSchema",
           current_version_id AS "currentVersionId", created_at AS "createdAt", updated_at AS "updatedAt"`,
        [appId, versionId]
      );
      if (!result.rowCount) throw notFound("앱");
      await client.query("COMMIT");
      return result.rows[0];
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  async getPublishedVersionBySlug(slug: string) {
    const row = (await this.pool.query(
      `SELECT v.id, v.app_id AS "appId", v.manifest, v.status, v.created_at AS "createdAt", v.published_at AS "publishedAt"
       FROM app_versions v JOIN apps a ON a.current_version_id = v.id WHERE a.slug = $1`, [slug]
    )).rows[0];
    if (!row) throw notFound("배포된 앱");
    return row;
  }

  async listResources(appId: string) {
    await this.getApp(appId);
    return (await this.pool.query(
      `SELECT r.path, rr.content_type AS "contentType", rr.etag, rr.size_bytes AS "sizeBytes",
              rr.id AS "revisionId", r.updated_at AS "updatedAt"
       FROM resources r JOIN resource_revisions rr ON rr.id = r.current_revision_id
       WHERE r.app_id = $1 ORDER BY r.path`, [appId]
    )).rows;
  }

  async getResource(appId: string, path: string) {
    const row = (await this.pool.query(
      `SELECT r.id AS "resourceId", r.path, rr.id AS "revisionId", rr.object_key AS "objectKey",
              rr.content_type AS "contentType", rr.etag, rr.size_bytes AS "sizeBytes", r.updated_at AS "updatedAt"
       FROM resources r JOIN resource_revisions rr ON rr.id = r.current_revision_id
       WHERE r.app_id = $1 AND r.path = $2`, [appId, path]
    )).rows[0];
    return row ?? null;
  }

  async createResourceRevision(input: {
    appId: string; path: string; revisionId: string; objectKey: string;
    contentType: string; etag: string; sizeBytes: number; expectedEtag: string | null;
  }) {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const app = await client.query("SELECT capabilities FROM apps WHERE id = $1", [input.appId]);
      if (!app.rowCount) throw notFound("앱");
      if (!app.rows[0].capabilities?.resources?.enabled) throw new ApiProblem(409, "CAPABILITY_DISABLED", "리소스 기능이 비활성화됨");
      let resource = await client.query("SELECT id, current_revision_id FROM resources WHERE app_id = $1 AND path = $2 FOR UPDATE", [input.appId, input.path]);
      if (!resource.rowCount) {
        if (input.expectedEtag !== null) throw new ApiProblem(412, "PRECONDITION_FAILED", "리소스가 존재하지 않음");
        resource = await client.query("INSERT INTO resources(app_id, path) VALUES ($1, $2) RETURNING id, current_revision_id", [input.appId, input.path]);
      } else {
        const current = await client.query("SELECT etag FROM resource_revisions WHERE id = $1", [resource.rows[0].current_revision_id]);
        if (input.expectedEtag === null || current.rows[0]?.etag !== input.expectedEtag) {
          throw new ApiProblem(412, "PRECONDITION_FAILED", "ETag가 최신 리비전과 일치하지 않음");
        }
      }
      await client.query(
        `INSERT INTO resource_revisions(id, resource_id, object_key, content_type, etag, size_bytes)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [input.revisionId, resource.rows[0].id, input.objectKey, input.contentType, input.etag, input.sizeBytes]
      );
      await client.query("UPDATE resources SET current_revision_id = $2, updated_at = now() WHERE id = $1", [resource.rows[0].id, input.revisionId]);
      await client.query("COMMIT");
      return this.getResource(input.appId, input.path);
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  async listResourceRevisions(appId: string, path: string) {
    const resource = await this.pool.query("SELECT id FROM resources WHERE app_id = $1 AND path = $2", [appId, path]);
    if (!resource.rowCount) throw notFound("리소스");
    return (await this.pool.query(
      `SELECT id, content_type AS "contentType", etag, size_bytes AS "sizeBytes", created_at AS "createdAt"
       FROM resource_revisions WHERE resource_id = $1 ORDER BY created_at DESC`, [resource.rows[0].id]
    )).rows;
  }

  async restoreResourceRevision(appId: string, path: string, revisionId: string, expectedEtag: string) {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const target = await client.query(
        `SELECT r.id AS "resourceId", rr.object_key AS "objectKey", rr.content_type AS "contentType",
                rr.etag, rr.size_bytes AS "sizeBytes", current.etag AS "currentEtag"
         FROM resources r JOIN resource_revisions rr ON rr.resource_id = r.id
         JOIN resource_revisions current ON current.id = r.current_revision_id
         WHERE r.app_id = $1 AND r.path = $2 AND rr.id = $3
         FOR UPDATE OF r`,
        [appId, path, revisionId]
      );
      if (!target.rowCount) throw notFound("리소스 리비전");
      const source = target.rows[0];
      if (source.currentEtag !== expectedEtag) {
        throw new ApiProblem(412, "PRECONDITION_FAILED", "ETag가 최신 리비전과 일치하지 않음");
      }
      const restored = await client.query(
        `INSERT INTO resource_revisions(resource_id, object_key, content_type, etag, size_bytes)
         VALUES ($1, $2, $3, $4, $5) RETURNING id`,
        [source.resourceId, source.objectKey, source.contentType, source.etag, source.sizeBytes]
      );
      await client.query(
        "UPDATE resources SET current_revision_id = $2, updated_at = now() WHERE id = $1",
        [source.resourceId, restored.rows[0].id]
      );
      await client.query("COMMIT");
      return this.getResource(appId, path);
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  async createRuntimeFile(input: {
    id: string; appId: string; objectKey: string; name: string; contentType: string; sizeBytes: number;
  }) {
    return (await this.pool.query(
      `INSERT INTO runtime_files(id, app_id, object_key, name, content_type, size_bytes)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING id, name, content_type AS "contentType", size_bytes AS "sizeBytes", created_at AS "createdAt"`,
      [input.id, input.appId, input.objectKey, input.name, input.contentType, input.sizeBytes]
    )).rows[0];
  }

  async listRuntimeFiles(appId: string) {
    return (await this.pool.query(
      `SELECT id, name, content_type AS "contentType", size_bytes AS "sizeBytes", created_at AS "createdAt"
       FROM runtime_files WHERE app_id = $1 ORDER BY created_at DESC`,
      [appId]
    )).rows;
  }

  async getRuntimeFile(appId: string, id: string) {
    const row = (await this.pool.query(
      `SELECT id, object_key AS "objectKey", name, content_type AS "contentType",
              size_bytes AS "sizeBytes", created_at AS "createdAt"
       FROM runtime_files WHERE app_id = $1 AND id = $2`,
      [appId, id]
    )).rows[0];
    if (!row) throw notFound("파일");
    return row;
  }

  async countRecords(appId: string) {
    return Number((await this.pool.query("SELECT count(*) AS count FROM records WHERE app_id = $1", [appId])).rows[0].count);
  }

  async importRecords(appId: string, rows: Record<string, unknown>[]) {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const app = await client.query("SELECT id FROM apps WHERE id = $1 FOR UPDATE", [appId]);
      if (!app.rowCount) throw notFound("앱");
      const count = await client.query("SELECT count(*) AS count FROM records WHERE app_id = $1", [appId]);
      if (Number(count.rows[0].count) !== 0) throw new ApiProblem(409, "RECORDS_ALREADY_EXIST", "CSV 최초 가져오기는 빈 앱에서만 가능함");
      for (const row of rows) await client.query("INSERT INTO records(app_id, data) VALUES ($1, $2)", [appId, row]);
      await client.query("COMMIT");
      return rows.length;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  async listRecords(appId: string, input: { page: number; pageSize: number; q?: string; sort?: string; direction: "asc" | "desc" }) {
    const app = await this.getApp(appId);
    if (!app.capabilities?.records?.enabled) throw new ApiProblem(409, "CAPABILITY_DISABLED", "레코드 기능이 비활성화됨");
    const params: unknown[] = [appId];
    let where = "app_id = $1";
    if (input.q) { params.push(`%${input.q}%`); where += ` AND data::text ILIKE $${params.length}`; }
    const allowed = Object.keys((app.recordSchema as { properties?: object } | null)?.properties ?? {});
    let order = "created_at DESC";
    if (input.sort && allowed.includes(input.sort)) {
      params.push(input.sort);
      order = `data ->> $${params.length} ${input.direction.toUpperCase()}`;
    }
    const count = Number((await this.pool.query(`SELECT count(*) AS count FROM records WHERE ${where}`, params)).rows[0].count);
    params.push(input.pageSize, (input.page - 1) * input.pageSize);
    const rows = (await this.pool.query(
      `SELECT id, data, created_at AS "createdAt", updated_at AS "updatedAt"
       FROM records WHERE ${where} ORDER BY ${order} LIMIT $${params.length - 1} OFFSET $${params.length}`, params
    )).rows;
    return { items: rows, page: input.page, pageSize: input.pageSize, total: count };
  }

  async createRecord(appId: string, data: unknown) {
    return (await this.pool.query(
      `INSERT INTO records(app_id, data) VALUES ($1, $2)
       RETURNING id, data, created_at AS "createdAt", updated_at AS "updatedAt"`, [appId, data]
    )).rows[0];
  }

  async getRecord(appId: string, id: string) {
    const row = (await this.pool.query(
      `SELECT id, data, created_at AS "createdAt", updated_at AS "updatedAt" FROM records WHERE app_id = $1 AND id = $2`, [appId, id]
    )).rows[0];
    if (!row) throw notFound("레코드");
    return row;
  }

  async updateRecord(appId: string, id: string, data: unknown) {
    const row = (await this.pool.query(
      `UPDATE records SET data = $3, updated_at = now() WHERE app_id = $1 AND id = $2
       RETURNING id, data, created_at AS "createdAt", updated_at AS "updatedAt"`, [appId, id, data]
    )).rows[0];
    if (!row) throw notFound("레코드");
    return row;
  }

  async deleteRecord(appId: string, id: string) {
    const result = await this.pool.query("DELETE FROM records WHERE app_id = $1 AND id = $2", [appId, id]);
    if (!result.rowCount) throw notFound("레코드");
  }

  private translateConflict(error: unknown) {
    if ((error as { code?: string }).code === "23505") return new ApiProblem(409, "SLUG_CONFLICT", "이미 사용 중인 앱 slug임");
    return error;
  }
}

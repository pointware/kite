import { Client } from "minio";
import type { Config } from "./config.js";
import { ApiProblem } from "./errors.js";

export interface ObjectStorage {
  ensureBucket(): Promise<void>;
  health(): Promise<void>;
  put(key: string, body: Buffer, contentType: string): Promise<void>;
  get(key: string): Promise<Buffer>;
  remove(key: string): Promise<void>;
}

export class MinioObjectStorage implements ObjectStorage {
  private readonly client: Client;
  constructor(private readonly config: Config) {
    this.client = new Client({
      endPoint: config.MINIO_ENDPOINT,
      port: config.MINIO_PORT,
      useSSL: config.MINIO_USE_SSL,
      accessKey: config.MINIO_ACCESS_KEY,
      secretKey: config.MINIO_SECRET_KEY
    });
  }

  async ensureBucket() {
    if (!(await this.client.bucketExists(this.config.MINIO_BUCKET))) {
      await this.client.makeBucket(this.config.MINIO_BUCKET);
    }
  }

  async health() {
    if (!(await this.client.bucketExists(this.config.MINIO_BUCKET))) {
      throw new ApiProblem(503, "STORAGE_UNAVAILABLE", "MinIO bucket을 찾을 수 없음");
    }
  }

  async put(key: string, body: Buffer, contentType: string) {
    await this.client.putObject(this.config.MINIO_BUCKET, key, body, body.byteLength, { "Content-Type": contentType });
  }

  async get(key: string) {
    try {
      const stream = await this.client.getObject(this.config.MINIO_BUCKET, key);
      const chunks: Buffer[] = [];
      for await (const chunk of stream) chunks.push(Buffer.from(chunk));
      return Buffer.concat(chunks);
    } catch (error) {
      throw new ApiProblem(404, "OBJECT_NOT_FOUND", "저장된 객체를 찾을 수 없음", error instanceof Error ? error.message : undefined);
    }
  }

  async remove(key: string) {
    await this.client.removeObject(this.config.MINIO_BUCKET, key);
  }
}

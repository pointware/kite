import { z } from "zod";

const envSchema = z.object({
  PORT: z.coerce.number().int().positive().default(3000),
  HOST: z.string().default("0.0.0.0"),
  DATABASE_URL: z.string().default("postgres://site:site@localhost:5432/site_platform"),
  MINIO_ENDPOINT: z.string().default("localhost"),
  MINIO_PORT: z.coerce.number().int().positive().default(9000),
  MINIO_USE_SSL: z.enum(["true", "false"]).default("false").transform((v) => v === "true"),
  MINIO_ACCESS_KEY: z.string().default("minioadmin"),
  MINIO_SECRET_KEY: z.string().default("minioadmin"),
  MINIO_BUCKET: z.string().default("site-platform"),
  PUBLIC_BASE_URL: z.string().url().default("http://localhost:3000"),
  LLM_GATEWAY_BASE_URL: z.string().url().optional(),
  LLM_GATEWAY_API_TOKEN: z.string().min(1).optional(),
  LLM_GATEWAY_ALLOWED_MODELS: z.string().optional()
});

export type Config = z.infer<typeof envSchema>;
export const loadConfig = (env: NodeJS.ProcessEnv = process.env): Config => envSchema.parse(env);

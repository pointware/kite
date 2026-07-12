import pg from "pg";
import { loadConfig } from "./config.js";
import { PgRepository } from "./repository.js";
import { buildServer } from "./server.js";
import { MinioObjectStorage } from "./storage.js";

const config = loadConfig();
const pool = new pg.Pool({ connectionString: config.DATABASE_URL });
const storage = new MinioObjectStorage(config);
await storage.ensureBucket();
const server = await buildServer({ config, repository: new PgRepository(pool), storage });

const shutdown = async () => {
  await server.close();
  await pool.end();
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

await server.listen({ host: config.HOST, port: config.PORT });

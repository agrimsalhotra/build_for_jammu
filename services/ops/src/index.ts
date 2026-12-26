import { Redis } from "ioredis";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import { publishEvent, type RedisStreamClient } from "@jammu/contracts";
import * as schema from "./db/schema.js";
import { DrizzleOpsRepository } from "./db/repository.js";
import { OpsService } from "./services/ops-service.js";
import { startOpsStreamConsumers } from "./streams/ops-stream-consumer.js";
import { buildOpsApp } from "./app.js";

const PORT = Number(process.env.PORT ?? 4004);
const DATABASE_URL =
  process.env.DATABASE_URL ??
  "postgresql://jammu:jammu_dev@localhost:5432/jammu_transit";
const REDIS_URL = process.env.REDIS_URL ?? "redis://localhost:6379";
const TELEMETRY_URL = process.env.TELEMETRY_URL ?? "http://localhost:4002";

async function main(): Promise<void> {
  const pool = new pg.Pool({ connectionString: DATABASE_URL });
  const db = drizzle(pool, { schema });
  const repo = new DrizzleOpsRepository(db);

  const redisPub = new Redis(REDIS_URL);
  const redisSub = new Redis(REDIS_URL);

  const opsService = new OpsService(
    repo,
    async (stream, event) =>
      publishEvent(
        redisPub as unknown as RedisStreamClient,
        stream,
        event as unknown as Parameters<typeof publishEvent>[2],
      ),
    {
      port: PORT,
      telemetryUrl: TELEMETRY_URL,
      cashVarianceThresholdRatio: 0.25,
      missedTapoutThresholdRatio: 0.2,
    },
  );

  const consumer = await startOpsStreamConsumers(
    redisSub as unknown as RedisStreamClient,
    opsService,
    {
      onError: (err) => console.error("[ops-stream-error]", err),
    },
  );

  const app = await buildOpsApp({
    opsService,
    telemetryUrl: TELEMETRY_URL,
  });

  await app.listen({ port: PORT, host: "0.0.0.0" });
  console.log(`Ops service listening on port ${PORT}`);

  const shutdown = async (): Promise<void> => {
    consumer.stop();
    await app.close();
    await redisPub.quit();
    await redisSub.quit();
    await pool.end();
    process.exit(0);
  };

  process.on("SIGINT", () => void shutdown());
  process.on("SIGTERM", () => void shutdown());
}

void main();

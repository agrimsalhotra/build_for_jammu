import { Redis } from "ioredis";
import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import type { RedisStreamClient } from "@jammu/contracts";
import type { ConnectionOptions } from "bullmq";
import * as schema from "./db/schema.js";
import { DrizzleLedgerRepository } from "./db/repository.js";
import { LedgerService } from "./services/ledger-service.js";
import { startLedgerStreamConsumers } from "./streams/ledger-stream-consumer.js";
import { BullMqSettlementScheduler } from "./queue/settlement-queue.js";
import { buildLedgerApp } from "./app.js";

const PORT = Number(process.env.PORT ?? 4003);
const HOST = process.env.HOST ?? "0.0.0.0";
const REDIS_URL = process.env.REDIS_URL ?? "redis://localhost:6379";
const DATABASE_URL =
  process.env.DATABASE_URL ??
  "postgresql://jammu:jammu_dev@localhost:5432/jammu_transit";

async function main(): Promise<void> {
  const pool = new Pool({ connectionString: DATABASE_URL });
  const db = drizzle(pool, { schema });

  const redisStreams = new Redis(REDIS_URL, { maxRetriesPerRequest: null });
  const redisQueue = new Redis(REDIS_URL, { maxRetriesPerRequest: null });

  const repo = new DrizzleLedgerRepository(db);
  const ledgerService = new LedgerService(repo);

  const streamConsumer = await startLedgerStreamConsumers(
    redisStreams as unknown as RedisStreamClient,
    ledgerService,
    {
      onError: (err) => {
        console.error("[ledger] stream consumer error:", err);
      },
    },
  );

  const settlementScheduler = new BullMqSettlementScheduler(
    redisQueue as unknown as ConnectionOptions,
    ledgerService,
  );

  const app = await buildLedgerApp({ ledgerService });

  const shutdown = async (): Promise<void> => {
    streamConsumer.stop();
    await settlementScheduler.close();
    await app.close();
    redisStreams.disconnect();
    redisQueue.disconnect();
    await pool.end();
  };

  process.on("SIGINT", () => {
    void shutdown().then(() => process.exit(0));
  });
  process.on("SIGTERM", () => {
    void shutdown().then(() => process.exit(0));
  });

  await app.listen({ port: PORT, host: HOST });
  console.log(`[ledger] listening on http://${HOST}:${PORT}`);
}

const isEntrypoint =
  process.argv[1] &&
  import.meta.url.endsWith(process.argv[1].replace(/\\/g, "/"));

if (isEntrypoint) {
  main().catch((err) => {
    console.error("[ledger] fatal startup error:", err);
    process.exit(1);
  });
}

export * from "./types.js";
export * from "./db/schema.js";
export * from "./db/repository.js";
export * from "./services/ledger-service.js";
export * from "./streams/ledger-stream-consumer.js";
export * from "./queue/settlement-queue.js";
export * from "./app.js";

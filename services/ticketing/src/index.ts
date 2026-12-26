import { drizzle } from "drizzle-orm/node-postgres";
import { Redis } from "ioredis";
import { Pool } from "pg";
import { generateKeyPair } from "@jammu/crypto-qr";
import type { RedisStreamClient } from "@jammu/contracts";
import { buildTicketingApp } from "./app.js";
import { DrizzleTicketingRepository } from "./db/repository.js";
import { BullMqFallbackScheduler } from "./queue/fallback-queue.js";
import { TicketingService } from "./services/ticketing-service.js";

async function main() {
  const port = Number(process.env.PORT ?? 4001);
  const databaseUrl =
    process.env.DATABASE_URL ??
    "postgresql://jammu:jammu_dev@localhost:5432/jammu_transit";
  const redisUrl = process.env.REDIS_URL ?? "redis://localhost:6379";

  const fallbackKeys = generateKeyPair();
  const masterPrivateKey =
    process.env.MASTER_SIGNING_PRIVATE_KEY ??
    process.env.MASTER_PRIVATE_KEY ??
    fallbackKeys.privateKey;
  const masterPublicKey =
    process.env.MASTER_SIGNING_PUBLIC_KEY ??
    process.env.MASTER_PUBLIC_KEY ??
    fallbackKeys.publicKey;
  const opsServiceUrl = process.env.OPS_SERVICE_URL ?? "http://localhost:4004";

  const pool = new Pool({ connectionString: databaseUrl });
  const db = drizzle(pool);
  const repo = new DrizzleTicketingRepository(db);

  const redis = new Redis(redisUrl, { maxRetriesPerRequest: null });

  let service!: TicketingService;
  const scheduler = new BullMqFallbackScheduler(
    redis as never,
    async (data) => {
      await service.closeTripFallback(data.tripId, data.reason);
    },
  );

  service = new TicketingService({
    repo,
    scheduler,
    redis: redis as unknown as RedisStreamClient,
    masterPrivateKey,
    masterPublicKey,
    opsServiceUrl,
  });

  const app = buildTicketingApp(service);
  await app.listen({ port, host: "0.0.0.0" });
  console.log(`Ticketing service listening on port ${port}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

import { Redis } from "ioredis";
import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import type { RedisStreamClient } from "@jammu/contracts";
import * as schema from "./db/schema.js";
import { CorridorMatcher } from "./geo/corridor-matcher.js";
import { EtaPredictor, RedisEtaSpeedStore } from "./eta/eta-predictor.js";
import {
  HybridOccupancyEstimator,
  RedisOccupancyStore,
  startOccupancyStreamConsumer,
} from "./occupancy/occupancy-estimator.js";
import { RedisVehicleStateStore } from "./state/vehicle-state-store.js";
import {
  DrizzleTrackArchiveRepository,
  TrackArchiver,
} from "./archive/track-archiver.js";
import { CorridorFanoutHub } from "./realtime/corridor-fanout.js";
import { TelemetryService } from "./services/telemetry-service.js";
import { buildTelemetryApp } from "./app.js";

const PORT = Number(process.env.PORT ?? 4002);
const HOST = process.env.HOST ?? "0.0.0.0";
const REDIS_URL = process.env.REDIS_URL ?? "redis://localhost:6379";
const DATABASE_URL =
  process.env.DATABASE_URL ??
  "postgresql://jammu:jammu_dev@localhost:5432/jammu_transit";

async function main(): Promise<void> {
  const pool = new Pool({ connectionString: DATABASE_URL });
  const db = drizzle(pool, { schema });

  const redisMain = new Redis(REDIS_URL);
  const redisPub = new Redis(REDIS_URL);
  const redisSub = new Redis(REDIS_URL);
  const redisStreams = new Redis(REDIS_URL);

  const matcher = new CorridorMatcher();
  const stateStore = new RedisVehicleStateStore(redisMain);
  const etaPredictor = new EtaPredictor(
    new RedisEtaSpeedStore(redisMain),
    matcher,
  );
  const occupancyEstimator = new HybridOccupancyEstimator(
    new RedisOccupancyStore(redisMain),
  );
  const trackArchiver = new TrackArchiver(
    new DrizzleTrackArchiveRepository(db),
  );
  const fanoutHub = CorridorFanoutHub.fromRedis(redisPub, redisSub);

  const telemetryService = new TelemetryService(
    matcher,
    stateStore,
    etaPredictor,
    occupancyEstimator,
    trackArchiver,
    fanoutHub,
  );

  trackArchiver.start();

  const streamConsumer = await startOccupancyStreamConsumer(
    redisStreams as unknown as RedisStreamClient,
    occupancyEstimator,
    {
      onError: (err) => {
        console.error("[telemetry] stream consumer error:", err);
      },
    },
  );

  const app = await buildTelemetryApp({ telemetryService, fanoutHub });

  const shutdown = async (): Promise<void> => {
    streamConsumer.stop();
    trackArchiver.stop();
    await trackArchiver.flush();
    await app.close();
    redisMain.disconnect();
    redisPub.disconnect();
    redisSub.disconnect();
    redisStreams.disconnect();
    await pool.end();
  };

  process.on("SIGINT", () => {
    void shutdown().then(() => process.exit(0));
  });
  process.on("SIGTERM", () => {
    void shutdown().then(() => process.exit(0));
  });

  await app.listen({ port: PORT, host: HOST });
  console.log(`[telemetry] listening on http://${HOST}:${PORT}`);
}

const isEntrypoint =
  process.argv[1] &&
  import.meta.url.endsWith(process.argv[1].replace(/\\/g, "/"));

if (isEntrypoint) {
  main().catch((err) => {
    console.error("[telemetry] fatal startup error:", err);
    process.exit(1);
  });
}

export * from "./types.js";
export * from "./db/schema.js";
export * from "./geo/corridor-matcher.js";
export * from "./eta/eta-predictor.js";
export * from "./occupancy/occupancy-estimator.js";
export * from "./state/vehicle-state-store.js";
export * from "./archive/track-archiver.js";
export * from "./realtime/corridor-fanout.js";
export * from "./services/telemetry-service.js";
export * from "./app.js";

import { describe, it, expect, beforeEach } from "vitest";
import { randomUUID } from "node:crypto";
import WebSocket from "ws";
import type { DomainEvent } from "@jammu/contracts";
import { CorridorMatcher } from "./geo/corridor-matcher.js";
import { EtaPredictor, InMemoryEtaSpeedStore } from "./eta/eta-predictor.js";
import {
  HybridOccupancyEstimator,
  InMemoryOccupancyStore,
} from "./occupancy/occupancy-estimator.js";
import { InMemoryVehicleStateStore } from "./state/vehicle-state-store.js";
import {
  InMemoryTrackArchiveRepository,
  TrackArchiver,
} from "./archive/track-archiver.js";
import {
  CorridorFanoutHub,
  InMemoryPubSubBroker,
} from "./realtime/corridor-fanout.js";
import { TelemetryService } from "./services/telemetry-service.js";
import { buildTelemetryApp } from "./app.js";

describe("Geospatial Corridor Map-Matching & Dead-Reckoning", () => {
  const matcher = new CorridorMatcher();

  it("snaps raw GPS coordinates onto the Janipur–Bikram Chowk corridor polyline", () => {
    // Midpoint between Janipur Colony (32.7536, 74.8471) and Roop Nagar (32.7501, 74.8422)
    // with a slight lateral GPS jitter
    const result = matcher.snapToCorridor("corr-jnp-bkc", 32.7519, 74.8449);

    expect(result.corridorId).toBe("corr-jnp-bkc");
    expect(result.segmentIndex).toBe(0);
    expect(result.lastPassedStopId).toBe("stop-jnp-01");
    expect(result.nextStopId).toBe("stop-jnp-02");
    expect(result.distanceAlongCorridorMeters).toBeGreaterThan(200);
    expect(result.distanceAlongCorridorMeters).toBeLessThan(500);
    expect(result.distanceToCorridorMeters).toBeLessThan(40);
  });

  it("projects dead-reckoned position along corridor when silent 15-120s inside a dead-zone", () => {
    // Place vehicle at 1000m along corr-jnp-bkc (inside default dead-zone 900..2100m)
    const startPos = matcher.interpolateAtDistance("corr-jnp-bkc", 1000);
    const t0 = Date.parse("2026-12-26T10:00:00.000Z");

    const state = {
      vehicleId: "JK02-MAT-101",
      shiftId: randomUUID(),
      corridorId: "corr-jnp-bkc",
      rawLat: startPos.lat,
      rawLon: startPos.lon,
      lat: startPos.lat,
      lon: startPos.lon,
      speedKmh: 36, // 10 m/s
      heading: 165,
      distanceAlongCorridorMeters: 1000,
      distanceToCorridorMeters: 0,
      segmentIndex: startPos.segmentIndex,
      lastPassedStopId: startPos.lastPassedStopId,
      nextStopId: startPos.nextStopId,
      status: "LIVE" as const,
      lastPingAt: new Date(t0).toISOString(),
      updatedAt: new Date(t0).toISOString(),
    };

    // 30 seconds later -> +300m -> 1300m, status becomes ESTIMATED
    const dr30 = matcher.projectDeadReckoning(state, t0 + 30_000);
    expect(dr30.expired).toBe(false);
    expect(dr30.isDeadReckoned).toBe(true);
    expect(dr30.state.status).toBe("ESTIMATED");
    expect(dr30.state.distanceAlongCorridorMeters).toBeCloseTo(1300, 1);

    // Outside dead-zone (e.g. 200m) -> NOT dead-reckoned
    const outsideState = {
      ...state,
      distanceAlongCorridorMeters: 200,
    };
    const drOutside = matcher.projectDeadReckoning(outsideState, t0 + 30_000);
    expect(drOutside.isDeadReckoned).toBe(false);
    expect(drOutside.state.status).toBe("LIVE");

    // Silent > 120s -> expired
    const drExpired = matcher.projectDeadReckoning(state, t0 + 125_000);
    expect(drExpired.expired).toBe(true);
  });
});

describe("Hybrid Occupancy Estimator", () => {
  it("combines digital trips, cash boardings, and conductor quick-tap deterministically", async () => {
    const estimator = new HybridOccupancyEstimator(
      new InMemoryOccupancyStore(),
      20, // capacity 20 for clean percentage math
    );
    const vehicleId = "JK02-MAT-202";
    const shiftId = randomUUID();
    const now = "2026-12-26T10:05:00.000Z";

    const events: DomainEvent[] = [
      {
        eventId: randomUUID(),
        occurredAt: now,
        schemaVersion: "1.0",
        type: "TripBoarded",
        payload: {
          tripId: randomUUID(),
          passengerId: "pax-1",
          vehicleId,
          shiftId,
          corridorId: "corr-jnp-bkc",
          originStopId: "stop-jnp-01",
          passengerCount: 6,
          ruleVersionId: "v1-2026-12",
          maxHoldPaise: 2000,
        },
      },
      {
        eventId: randomUUID(),
        occurredAt: now,
        schemaVersion: "1.0",
        type: "CashFareLogged",
        payload: {
          cashTicketId: randomUUID(),
          shiftId,
          vehicleId,
          corridorId: "corr-jnp-bkc",
          conductorId: "cond-1",
          originStopId: "stop-jnp-01",
          destinationStopId: "stop-jnp-04",
          passengerCount: 4,
          farePaise: 6000,
          ruleVersionId: "v1-2026-12",
        },
      },
    ];

    for (const ev of events) {
      await estimator.handleDomainEvent(ev);
    }

    // 10 / 20 = 50% -> STANDING
    const mid = await estimator.getVehicleOccupancy(vehicleId);
    expect(mid.digitalHeadcount).toBe(6);
    expect(mid.cashHeadcount).toBe(4);
    expect(mid.estimatedHeadcount).toBe(10);
    expect(mid.occupancyScore).toBe(50);
    expect(mid.badge).toBe("STANDING");

    // 2 digital passengers alight, 1 fallback closes for 2 passengers -> digital = 2, total = 6 (30%)
    await estimator.handleDomainEvent({
      eventId: randomUUID(),
      occurredAt: now,
      schemaVersion: "1.0",
      type: "TripAlighted",
      payload: {
        tripId: randomUUID(),
        passengerId: "pax-1",
        vehicleId,
        shiftId,
        corridorId: "corr-jnp-bkc",
        originStopId: "stop-jnp-01",
        destinationStopId: "stop-jnp-03",
        passengerCount: 2,
        finalFarePaise: 2000,
        ruleVersionId: "v1-2026-12",
      },
    });
    await estimator.handleDomainEvent({
      eventId: randomUUID(),
      occurredAt: now,
      schemaVersion: "1.0",
      type: "TripFallbackClosed",
      payload: {
        tripId: randomUUID(),
        passengerId: "pax-2",
        vehicleId,
        shiftId,
        corridorId: "corr-jnp-bkc",
        originStopId: "stop-jnp-01",
        passengerCount: 2,
        fallbackFarePaise: 4000,
        reason: "TIMEOUT",
        ruleVersionId: "v1-2026-12",
      },
    });

    // Conductor taps PACKED (anchor 95): 0.6 * 30 + 0.4 * 95 = 18 + 38 = 56 -> STANDING
    await estimator.setManualCrowdLevel(vehicleId, "PACKED", now);
    const blended = await estimator.getVehicleOccupancy(vehicleId);
    expect(blended.digitalHeadcount).toBe(2);
    expect(blended.cashHeadcount).toBe(4);
    expect(blended.occupancyScore).toBe(56);
    expect(blended.badge).toBe("STANDING");

    // ShiftEnded resets occupancy to 0
    await estimator.handleDomainEvent({
      eventId: randomUUID(),
      occurredAt: now,
      schemaVersion: "1.0",
      type: "ShiftEnded",
      payload: {
        shiftId,
        vehicleId,
        corridorId: "corr-jnp-bkc",
        endedBy: "cond-1",
        totalCashPaise: 6000,
        totalDigitalPaise: 6000,
      },
    });

    const reset = await estimator.getVehicleOccupancy(vehicleId);
    expect(reset.estimatedHeadcount).toBe(0);
    expect(reset.occupancyScore).toBe(0);
    expect(reset.badge).toBe("SEATS_AVAILABLE");
  });
});

describe("Telemetry Service, HTTP Routes & WebSocket Fan-Out", () => {
  let service: TelemetryService;
  let fanoutHub: CorridorFanoutHub;
  let archiveRepo: InMemoryTrackArchiveRepository;

  beforeEach(() => {
    const matcher = new CorridorMatcher();
    const stateStore = new InMemoryVehicleStateStore();
    const etaPredictor = new EtaPredictor(new InMemoryEtaSpeedStore(), matcher);
    const occupancyEstimator = new HybridOccupancyEstimator(
      new InMemoryOccupancyStore(),
    );
    archiveRepo = new InMemoryTrackArchiveRepository();
    const trackArchiver = new TrackArchiver(archiveRepo, {
      downsampleMinIntervalMs: 15_000,
      downsampleMinDistanceMeters: 50,
    });
    const pubsub = new InMemoryPubSubBroker();
    fanoutHub = new CorridorFanoutHub(pubsub, pubsub);

    service = new TelemetryService(
      matcher,
      stateStore,
      etaPredictor,
      occupancyEstimator,
      trackArchiver,
      fanoutHub,
    );
  });

  it("ingests pings via HTTP, downsamples archives, and serves /corridors/:corridorId/live & /health", async () => {
    const app = await buildTelemetryApp({ telemetryService: service, fanoutHub });

    const healthRes = await app.inject({ method: "GET", url: "/health" });
    expect(healthRes.statusCode).toBe(200);
    expect(healthRes.json().service).toBe("telemetry");

    const shiftId = randomUUID();
    const t0 = new Date(Date.now() - 25_000).toISOString();
    const t1 = new Date(Date.now() - 20_000).toISOString(); // 5s later, same spot -> downsampled out
    const t2 = new Date().toISOString(); // 25s later -> kept

    const ping1 = await app.inject({
      method: "POST",
      url: "/telemetry/ping",
      payload: {
        vehicleId: "JK02-MAT-303",
        shiftId,
        corridorId: "corr-tlt-jwl",
        lat: 32.7294,
        lon: 74.8245,
        speedKmh: 25,
        heading: 85,
        timestamp: t0,
        manualCrowdLevel: "SEATS_AVAILABLE",
      },
    });
    expect(ping1.statusCode).toBe(200);
    expect(ping1.json().matchedStopId).toBe("stop-tlt-01");

    await app.inject({
      method: "POST",
      url: "/telemetry/ping",
      payload: {
        vehicleId: "JK02-MAT-303",
        shiftId,
        corridorId: "corr-tlt-jwl",
        lat: 32.7294,
        lon: 74.8245,
        speedKmh: 25,
        heading: 85,
        timestamp: t1,
      },
    });

    await app.inject({
      method: "POST",
      url: "/telemetry/ping",
      payload: {
        vehicleId: "JK02-MAT-303",
        shiftId,
        corridorId: "corr-tlt-jwl",
        lat: 32.7318,
        lon: 74.8312,
        speedKmh: 28,
        heading: 80,
        timestamp: t2,
      },
    });

    const flushedCount = await service.flushArchives();
    expect(flushedCount).toBe(1);
    expect(archiveRepo.batches[0]!.pointCount).toBe(2);

    const liveRes = await app.inject({
      method: "GET",
      url: "/corridors/corr-tlt-jwl/live",
    });
    expect(liveRes.statusCode).toBe(200);
    const liveBody = liveRes.json();
    expect(liveBody.activeVehicleCount).toBe(1);
    expect(liveBody.vehicles[0].vehicleId).toBe("JK02-MAT-303");
    expect(liveBody.vehicles[0].etas.length).toBeGreaterThan(0);

    await app.close();
  });

  it("fans out crew WebSocket pings to corridor rider WebSocket subscribers", async () => {
    const app = await buildTelemetryApp({ telemetryService: service, fanoutHub });
    const address = await app.listen({ port: 0, host: "127.0.0.1" });
    const wsBase = address.replace("http://", "ws://");

    const riderMessages: Array<{ type: string; vehicle?: { vehicleId: string } }> =
      [];

    const riderWs = new WebSocket(`${wsBase}/ws/corridors/corr-gdn-rws`);
    await new Promise<void>((resolve, reject) => {
      riderWs.once("open", () => resolve());
      riderWs.once("error", reject);
    });

    riderWs.on("message", (data) => {
      riderMessages.push(JSON.parse(data.toString()));
    });

    // Wait for initial CORRIDOR_SNAPSHOT
    await new Promise((r) => setTimeout(r, 50));

    const crewWs = new WebSocket(`${wsBase}/ws/crew-telemetry`);
    await new Promise<void>((resolve, reject) => {
      crewWs.once("open", () => resolve());
      crewWs.once("error", reject);
    });

    const ackPromise = new Promise<{ type: string; vehicleId: string }>(
      (resolve) => {
        crewWs.once("message", (data) => resolve(JSON.parse(data.toString())));
      },
    );

    crewWs.send(
      JSON.stringify({
        vehicleId: "JK02-MAT-404",
        shiftId: randomUUID(),
        corridorId: "corr-gdn-rws",
        lat: 32.7058,
        lon: 74.8614,
        speedKmh: 30,
        heading: 140,
        timestamp: new Date().toISOString(),
      }),
    );

    const ack = await ackPromise;
    expect(ack.type).toBe("PING_ACK");
    expect(ack.vehicleId).toBe("JK02-MAT-404");

    await new Promise((r) => setTimeout(r, 50));
    const positionUpdate = riderMessages.find(
      (m) => m.type === "VEHICLE_POSITION_UPDATED",
    );
    expect(positionUpdate).toBeDefined();
    expect(positionUpdate?.vehicle?.vehicleId).toBe("JK02-MAT-404");

    crewWs.close();
    riderWs.close();
    await app.close();
  });
});

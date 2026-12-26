import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  type RedisStreamClient,
  type ShiftCertificate,
  type SyncEnvelope,
} from "@jammu/contracts";
import { generateKeyPair, signRotatingQr } from "@jammu/crypto-qr";
import { buildTicketingApp } from "./app.js";
import { InMemoryTicketingRepository } from "./db/repository.js";
import { InMemoryFallbackScheduler } from "./queue/fallback-queue.js";
import { TicketingService } from "./services/ticketing-service.js";

interface EmittedEvent {
  stream: string;
  type: string;
  payload: Record<string, unknown>;
}

function createMockRedis(emitted: EmittedEvent[]): RedisStreamClient {
  return {
    xadd: vi.fn(async (stream, _id, ...args) => {
      const record: Record<string, string> = {};
      for (let i = 0; i < args.length; i += 2) {
        record[String(args[i])] = String(args[i + 1]);
      }
      emitted.push({
        stream,
        type: record.type ?? "",
        payload: JSON.parse(record.payload ?? "{}") as Record<string, unknown>,
      });
      return `${Date.now()}-0`;
    }),
    xgroup: vi.fn(async () => "OK"),
    xreadgroup: vi.fn(async () => null),
    xack: vi.fn(async () => 1),
  };
}

describe("Ticketing Service Integration", () => {
  const masterKeys = generateKeyPair();
  const crewKeys = generateKeyPair();

  let repo: InMemoryTicketingRepository;
  let scheduler: InMemoryFallbackScheduler;
  let emitted: EmittedEvent[];
  let service: TicketingService;
  let app: ReturnType<typeof buildTicketingApp>;

  beforeEach(() => {
    repo = new InMemoryTicketingRepository();
    scheduler = new InMemoryFallbackScheduler();
    emitted = [];
    const redis = createMockRedis(emitted);
    service = new TicketingService({
      repo,
      scheduler,
      redis,
      masterPrivateKey: masterKeys.privateKey,
      masterPublicKey: masterKeys.publicKey,
      maxClockSkewSeconds: 120,
      fallbackTimeoutMs: 60_000,
    });
    scheduler.setHandler(async (data) => {
      await service.closeTripFallback(data.tripId, data.reason);
    });
    app = buildTicketingApp(service);
  });

  async function startTestShift(): Promise<{ shiftId: string; shiftCert: ShiftCertificate }> {
    const res = await app.inject({
      method: "POST",
      url: "/shifts/start",
      payload: {
        vehicleId: "JK02-AB-1234",
        corridorId: "corr-jnp-bkc",
        driverId: "drv-1",
        conductorId: "cond-1",
        crewPublicKey: crewKeys.publicKey,
      },
    });
    expect(res.statusCode).toBe(201);
    const body = res.json() as { shift: { id: string }; shiftCert: ShiftCertificate };
    return { shiftId: body.shift.id, shiftCert: body.shiftCert };
  }

  it("exposes GET /health", async () => {
    const res = await app.inject({ method: "GET", url: "/health" });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      status: "ok",
      service: "ticketing",
      schema: "ticketing",
    });
  });

  it("(a) reconciles offline TAP_IN and TAP_OUT arriving out of order across batches", async () => {
    const { shiftId, shiftCert } = await startTestShift();
    const tripId = randomUUID();
    const nowSec = Math.floor(Date.now() / 1000);

    const tapOutTime = shiftCert.issuedAt + 5;
    const tapInTime = shiftCert.issuedAt;

    const tapOutQr = signRotatingQr(
      {
        vehicleId: "JK02-AB-1234",
        shiftId,
        lastKnownStopId: "stop-jnp-04", // sequenceOrder 3 -> 3 stops from stop-01 = 1500 paise
        timestamp: tapOutTime,
        nonce: "nonce-out-01",
        crewPubKeyId: shiftCert.crewPubKeyId,
      },
      crewKeys.privateKey,
    );

    const tapInQr = signRotatingQr(
      {
        vehicleId: "JK02-AB-1234",
        shiftId,
        lastKnownStopId: "stop-jnp-01", // sequenceOrder 0
        timestamp: tapInTime,
        nonce: "nonce-in-01",
        crewPubKeyId: shiftCert.crewPubKeyId,
      },
      crewKeys.privateKey,
    );

    // Batch 1: TAP_OUT arrives BEFORE TAP_IN
    const tapOutEnvelope: SyncEnvelope = {
      eventId: randomUUID(),
      deviceId: "passenger-dev-1",
      seqNum: 2,
      occurredAt: new Date(tapOutTime * 1000).toISOString(),
      type: "TAP_OUT",
      payload: {
        tripId,
        passengerId: "pass-1",
        qrPayload: tapOutQr,
        shiftCert,
      },
      signature: "device-sig-2",
      schemaVersion: "1.0",
    };

    const res1 = await app.inject({
      method: "POST",
      url: "/sync/batch",
      payload: { deviceId: "passenger-dev-1", envelopes: [tapOutEnvelope] },
    });
    expect(res1.statusCode).toBe(200);
    expect(res1.json().acceptedEventIds).toEqual([tapOutEnvelope.eventId]);

    // Batch 2: TAP_IN arrives later
    const tapInEnvelope: SyncEnvelope = {
      eventId: randomUUID(),
      deviceId: "passenger-dev-1",
      seqNum: 1,
      occurredAt: new Date(tapInTime * 1000).toISOString(),
      type: "TAP_IN",
      payload: {
        tripId,
        passengerId: "pass-1",
        passengerCount: 2,
        qrPayload: tapInQr,
        shiftCert,
      },
      signature: "device-sig-1",
      schemaVersion: "1.0",
    };

    const res2 = await app.inject({
      method: "POST",
      url: "/sync/batch",
      payload: { deviceId: "passenger-dev-1", envelopes: [tapInEnvelope] },
    });
    expect(res2.statusCode).toBe(200);
    expect(res2.json().acceptedEventIds).toEqual([tapInEnvelope.eventId]);

    // Trip should now be ALIGHTED with 2 * 1500 = 3000 paise and timeout job cancelled
    const tripRes = await app.inject({ method: "GET", url: `/trips/${tripId}` });
    expect(tripRes.statusCode).toBe(200);
    const trip = tripRes.json();
    expect(trip.status).toBe("ALIGHTED");
    expect(trip.finalFarePaise).toBe(3000);
    expect(scheduler.cancelledJobIds).toContain(`fallback-${tripId}`);

    const types = emitted.map((e) => e.type);
    expect(types).toContain("ShiftStarted");
    expect(types).toContain("TripBoarded");
    expect(types).toContain("LedgerHoldRequested");
    expect(types).toContain("TripAlighted");
    expect(types).toContain("LedgerCaptureRequested");
  });

  it("(b) enforces strict eventId idempotency on duplicate batch retries without double event emission", async () => {
    const { shiftId, shiftCert } = await startTestShift();
    const tripId = randomUUID();
    const nowSec = Math.floor(Date.now() / 1000);

    const qr = signRotatingQr(
      {
        vehicleId: "JK02-AB-1234",
        shiftId,
        lastKnownStopId: "stop-jnp-01",
        timestamp: shiftCert.issuedAt,
        nonce: "nonce-idem-01",
        crewPubKeyId: shiftCert.crewPubKeyId,
      },
      crewKeys.privateKey,
    );

    const envelope: SyncEnvelope = {
      eventId: randomUUID(),
      deviceId: "passenger-dev-2",
      seqNum: 1,
      occurredAt: new Date((shiftCert.issuedAt + 2) * 1000).toISOString(),
      type: "TAP_IN",
      payload: {
        tripId,
        passengerId: "pass-2",
        passengerCount: 1,
        qrPayload: qr,
        shiftCert,
      },
      signature: "sig",
      schemaVersion: "1.0",
    };

    const first = await app.inject({
      method: "POST",
      url: "/sync/batch",
      payload: { deviceId: "passenger-dev-2", envelopes: [envelope] },
    });
    expect(first.statusCode).toBe(200);
    const countAfterFirst = emitted.length;

    // Duplicate retry of the exact same batch
    const retry = await app.inject({
      method: "POST",
      url: "/sync/batch",
      payload: { deviceId: "passenger-dev-2", envelopes: [envelope] },
    });
    expect(retry.statusCode).toBe(200);
    expect(retry.json()).toEqual(first.json());
    expect(emitted.length).toBe(countAfterFirst);

    // Tampered QR signature with a NEW eventId is rejected
    const tamperedEnvelope: SyncEnvelope = {
      ...envelope,
      eventId: randomUUID(),
      seqNum: 2,
      payload: {
        tripId: randomUUID(),
        passengerId: "pass-2",
        passengerCount: 1,
        qrPayload: { ...qr, lastKnownStopId: "stop-jnp-06" },
        shiftCert,
      },
    };
    const tamperedRes = await app.inject({
      method: "POST",
      url: "/sync/batch",
      payload: { deviceId: "passenger-dev-2", envelopes: [tamperedEnvelope] },
    });
    expect(tamperedRes.statusCode).toBe(200);
    expect(tamperedRes.json().rejectedEvents).toHaveLength(1);
    expect(tamperedRes.json().rejectedEvents[0].reason).toContain("INVALID_QR_SIGNATURE");
  });

  it("(c) triggers fallback max-fare on missed TAP_OUT, supports dispute, cash logs, and shift end sweep", async () => {
    const { shiftId, shiftCert } = await startTestShift();
    const tripId = randomUUID();
    const nowSec = Math.floor(Date.now() / 1000);

    const qr = signRotatingQr(
      {
        vehicleId: "JK02-AB-1234",
        shiftId,
        lastKnownStopId: "stop-jnp-02",
        timestamp: shiftCert.issuedAt,
        nonce: "nonce-fb-01",
        crewPubKeyId: shiftCert.crewPubKeyId,
      },
      crewKeys.privateKey,
    );

    const tapInEnv: SyncEnvelope = {
      eventId: randomUUID(),
      deviceId: "passenger-dev-3",
      seqNum: 1,
      occurredAt: new Date((shiftCert.issuedAt + 2) * 1000).toISOString(),
      type: "TAP_IN",
      payload: {
        tripId,
        passengerId: "pass-3",
        passengerCount: 1,
        qrPayload: qr,
        shiftCert,
      },
      signature: "sig",
      schemaVersion: "1.0",
    };

    const cashEnv: SyncEnvelope = {
      eventId: randomUUID(),
      deviceId: "conductor-dev-1",
      seqNum: 1,
      occurredAt: new Date(nowSec * 1000).toISOString(),
      type: "CASH_FARE_LOG",
      payload: {
        shiftId,
        vehicleId: "JK02-AB-1234",
        corridorId: "corr-jnp-bkc",
        conductorId: "cond-1",
        originStopId: "stop-jnp-01",
        destinationStopId: "stop-jnp-03",
        passengerCount: 2,
        ruleVersionId: "v1-2026-12",
      },
      signature: "cond-sig",
      schemaVersion: "1.0",
    };

    await app.inject({
      method: "POST",
      url: "/sync/batch",
      payload: { deviceId: "passenger-dev-3", envelopes: [tapInEnv] },
    });
    await app.inject({
      method: "POST",
      url: "/sync/batch",
      payload: { deviceId: "conductor-dev-1", envelopes: [cashEnv] },
    });

    // Simulate BullMQ delayed job firing
    const jobId = `fallback-${tripId}`;
    expect(scheduler.scheduledJobs.has(jobId)).toBe(true);
    await scheduler.triggerJob(jobId);

    const afterFallback = await app.inject({ method: "GET", url: `/trips/${tripId}` });
    expect(afterFallback.json().status).toBe("TIMEOUT_FALLBACK");
    expect(afterFallback.json().finalFarePaise).toBe(2000);

    // Rider disputes the fallback charge
    const disputeRes = await app.inject({
      method: "POST",
      url: `/trips/${tripId}/dispute`,
      payload: {
        passengerId: "pass-3",
        claimedFarePaise: 1000,
        reason: "Alighted at High Court, phone battery died",
        gpsProof: { lat: 32.7445, lng: 74.8505 },
      },
    });
    expect(disputeRes.statusCode).toBe(201);
    expect(disputeRes.json().status).toBe("OPEN");

    const afterDispute = await app.inject({ method: "GET", url: `/trips/${tripId}` });
    expect(afterDispute.json().status).toBe("DISPUTED");

    // End shift
    const endRes = await app.inject({
      method: "POST",
      url: "/shifts/end",
      payload: { shiftId, endedBy: "cond-1" },
    });
    expect(endRes.statusCode).toBe(200);
    expect(endRes.json().shift.status).toBe("ENDED");

    const emittedTypes = emitted.map((e) => e.type);
    expect(emittedTypes).toContain("TripFallbackClosed");
    expect(emittedTypes).toContain("DisputeOpened");
    expect(emittedTypes).toContain("CashFareLogged");
    expect(emittedTypes).toContain("ShiftEnded");
  });
});

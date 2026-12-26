import { describe, expect, it, vi } from "vitest";
import {
  DomainEventSchema,
  RotatingQrPayloadSchema,
  SEED_CORRIDORS,
  SEED_FARE_SNAPSHOTS,
  SEED_SLABS,
  SEED_STOPS,
  STREAM_NAMES,
  SyncEnvelopeSchema,
  ensureConsumerGroup,
  parseStreamEntry,
  pollStreamEvents,
  publishEvent,
  type RedisStreamClient,
} from "./index.js";

describe("@jammu/contracts", () => {
  it("validates seed corridors, stops, slabs, and snapshots", () => {
    expect(SEED_CORRIDORS).toHaveLength(3);
    expect(SEED_STOPS).toHaveLength(18);
    expect(SEED_SLABS).toHaveLength(9);
    expect(SEED_FARE_SNAPSHOTS).toHaveLength(3);
  });

  it("validates RotatingQrPayload and SyncEnvelope schemas", () => {
    const qr = RotatingQrPayloadSchema.parse({
      vehicleId: "JK02-AB-1234",
      shiftId: "11111111-1111-4111-8111-111111111111",
      lastKnownStopId: "stop-jnp-01",
      timestamp: 1766750000,
      nonce: "nonce1234",
      crewPubKeyId: "crew-key-1",
      signature: "deadbeef",
    });
    expect(qr.vehicleId).toBe("JK02-AB-1234");

    const env = SyncEnvelopeSchema.parse({
      eventId: "22222222-2222-4222-8222-222222222222",
      deviceId: "dev-01",
      seqNum: 42,
      occurredAt: "2026-12-26T10:00:00.000Z",
      type: "CashFareLogged",
      payload: { farePaise: 1500 },
      signature: "sig-hex",
    });
    expect(env.seqNum).toBe(42);
  });

  it("publishes and consumes DomainEvents via EventBus helpers", async () => {
    const storedFields: string[] = [];
    const mockRedis: RedisStreamClient = {
      xadd: vi.fn(async (_key, _id, ...args) => {
        for (const a of args) storedFields.push(String(a));
        return "1766750000000-0";
      }),
      xgroup: vi.fn(async () => "OK"),
      xreadgroup: vi.fn(async () => [[STREAM_NAMES.TICKETING, [["1766750000000-0", storedFields]]]]),
      xack: vi.fn(async () => 1),
    };

    const event = DomainEventSchema.parse({
      eventId: "33333333-3333-4333-8333-333333333333",
      occurredAt: "2026-12-26T10:05:00.000Z",
      type: "TripBoarded",
      payload: {
        tripId: "44444444-4444-4444-8444-444444444444",
        passengerId: "pass-1",
        vehicleId: "JK02-AB-1234",
        shiftId: "11111111-1111-4111-8111-111111111111",
        corridorId: "corr-jnp-bkc",
        originStopId: "stop-jnp-01",
        passengerCount: 2,
        ruleVersionId: "v1-2026-12",
        maxHoldPaise: 4000,
      },
    });

    const entryId = await publishEvent(mockRedis, STREAM_NAMES.TICKETING, event);
    expect(entryId).toBe("1766750000000-0");

    await ensureConsumerGroup(mockRedis, STREAM_NAMES.TICKETING, "ledger-group");
    const received: unknown[] = [];
    const count = await pollStreamEvents(mockRedis, {
      stream: STREAM_NAMES.TICKETING,
      group: "ledger-group",
      consumer: "worker-1",
      onEvent: async (ev) => {
        received.push(ev);
      },
    });

    expect(count).toBe(1);
    expect(received).toEqual([event]);
    expect(mockRedis.xack).toHaveBeenCalledWith(
      STREAM_NAMES.TICKETING,
      "ledger-group",
      "1766750000000-0",
    );

    expect(() => parseStreamEntry(["eventId", "bad"])).toThrow();
  });
});

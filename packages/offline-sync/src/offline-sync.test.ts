import { describe, expect, it, vi } from "vitest";
import {
  ExpoSqliteStorageAdapter,
  InMemorySyncStorage,
  OfflineSyncClient,
  computeBackoffDelayMs,
  type ExpoSqliteDatabaseLike,
} from "./index.js";

function makeEvent(eventId: string, deviceId = "dev-crew-01", seqNum?: number) {
  return {
    eventId,
    deviceId,
    ...(seqNum !== undefined ? { seqNum } : {}),
    occurredAt: "2026-12-26T10:00:00.000Z",
    type: "CASH_FARE_LOG",
    payload: { farePaise: 1500, passengerCount: 1 },
    signature: "sig-hex-1234",
  };
}

describe("packages/offline-sync", () => {
  it("enqueues events with monotonic seqNum and deduplicates by eventId", async () => {
    const storage = new InMemorySyncStorage();
    const client = new OfflineSyncClient(storage);
    await client.init();

    const id1 = "11111111-1111-4111-8111-111111111111";
    const id2 = "22222222-2222-4222-8222-222222222222";

    const first = await client.enqueueEvent(makeEvent(id1));
    const duplicate = await client.enqueueEvent(makeEvent(id1));
    const second = await client.enqueueEvent(makeEvent(id2));

    expect(first.seqNum).toBe(0);
    expect(duplicate.eventId).toBe(first.eventId);
    expect(duplicate.seqNum).toBe(0);
    expect(second.seqNum).toBe(1);
    expect(client.getStatusSnapshot().pendingCount).toBe(2);

    const all = await storage.getAllEvents();
    expect(all).toHaveLength(2);
    expect(all.every((e) => e.status === "PENDING")).toBe(true);
  });

  it("flushes queue with jittered exponential backoff on transient failures and marks SYNCED", async () => {
    const storage = new InMemorySyncStorage();
    const client = new OfflineSyncClient(storage);
    await client.init();

    const id1 = "33333333-3333-4333-8333-333333333333";
    const id2 = "44444444-4444-4444-8444-444444444444";
    await client.enqueueEvent(makeEvent(id1));
    await client.enqueueEvent(makeEvent(id2));

    const sleepDelays: number[] = [];
    let attempt = 0;

    const fetchMock = vi.fn(async () => {
      attempt += 1;
      if (attempt === 1) {
        throw new Error("ECONNRESET tunnel dead zone");
      }
      if (attempt === 2) {
        return new Response("Service Unavailable", { status: 503 });
      }
      return new Response(
        JSON.stringify({
          acceptedEventIds: [id1],
          rejectedEvents: [{ eventId: id2, reason: "INVALID_NONCE" }],
          lastAckedSeqNum: 1,
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    });

    const result = await client.flushQueue(
      "http://localhost:4001/api/ticketing/sync/batch",
      "crew-jwt",
      {
        maxRetries: 3,
        baseDelayMs: 100,
        maxDelayMs: 1000,
        jitterRatio: 0.2,
        fetchImpl: fetchMock as unknown as typeof fetch,
        sleepImpl: async (ms) => {
          sleepDelays.push(ms);
        },
        randomImpl: () => 0.5, // zero jitter offset -> exact exponential
      },
    );

    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(sleepDelays).toEqual([100, 200]);
    expect(result.acceptedEventIds).toEqual([id1]);
    expect(result.rejectedEvents).toEqual([{ eventId: id2, reason: "INVALID_NONCE" }]);
    expect(result.pendingRemaining).toBe(0);
    expect(client.getStatusSnapshot().isOnline).toBe(true);

    const all = await storage.getAllEvents();
    const rec1 = all.find((r) => r.eventId === id1);
    const rec2 = all.find((r) => r.eventId === id2);
    expect(rec1?.status).toBe("SYNCED");
    expect(rec1?.retryCount).toBe(2);
    expect(rec2?.status).toBe("REJECTED");
    expect(rec2?.lastError).toBe("INVALID_NONCE");
  });

  it("computes bounded jittered backoff delays", () => {
    const low = computeBackoffDelayMs(2, 100, 1000, 0.25, () => 0);
    const high = computeBackoffDelayMs(2, 100, 1000, 0.25, () => 1);
    const capped = computeBackoffDelayMs(10, 100, 500, 0, () => 0.5);

    expect(low).toBe(300); // 400 - 25%
    expect(high).toBe(500); // 400 + 25%
    expect(capped).toBe(500);
  });

  it("caches and refreshes Jammu corridor bundle with offline fallback", async () => {
    const storage = new InMemorySyncStorage();
    const client = new OfflineSyncClient(storage);
    await client.init();

    const bundle = await client.getCachedCorridorBundle();
    expect(bundle.corridors.length).toBeGreaterThanOrEqual(3);
    expect(bundle.stops.length).toBeGreaterThan(0);
    expect(bundle.slabs.length).toBeGreaterThan(0);

    const offlineRefresh = await client.refreshCorridorBundle(
      "http://localhost:4004/api/ops/corridors",
      undefined,
      (async () => {
        throw new Error("Network offline");
      }) as unknown as typeof fetch,
    );

    expect(offlineRefresh.corridors).toHaveLength(bundle.corridors.length);
  });

  it("executes expected SQL statements on ExpoSqliteStorageAdapter", async () => {
    const calls: string[] = [];
    const mockDb: ExpoSqliteDatabaseLike = {
      async execAsync(sql) {
        calls.push(sql);
      },
      async runAsync(sql) {
        calls.push(sql);
        return { changes: 1, lastInsertRowId: 1 };
      },
      async getAllAsync() {
        return [];
      },
      async getFirstAsync<T>() {
        return null as T | null;
      },
    };

    const adapter = new ExpoSqliteStorageAdapter(mockDb);
    const client = new OfflineSyncClient(adapter);
    await client.init();
    await client.enqueueEvent(makeEvent("55555555-5555-4555-8555-555555555555"));

    expect(calls.some((sql) => sql.includes("CREATE TABLE IF NOT EXISTS outbox_events"))).toBe(
      true,
    );
    expect(calls.some((sql) => sql.includes("INSERT INTO outbox_events"))).toBe(true);
  });
});

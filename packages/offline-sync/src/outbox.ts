import {
  CONTRACT_VERSION,
  CorridorSchema,
  FareRuleSnapshotSchema,
  FareSlabRuleSchema,
  HubStopSchema,
  SyncBatchResponseSchema,
  SyncEnvelopeSchema,
  type SyncEnvelope,
} from "@jammu/contracts";
import {
  SEED_CORRIDORS,
  SEED_FARE_SNAPSHOTS,
  SEED_SLABS,
  SEED_STOPS,
} from "@jammu/contracts/fixtures";
import { z } from "zod";
import { InMemorySyncStorage } from "./storage.js";
import type {
  CorridorBundle,
  EnqueueEnvelopeInput,
  FlushQueueOptions,
  FlushQueueResult,
  OutboxRecord,
  SyncStatusSnapshot,
  SyncStorageAdapter,
} from "./types.js";

const CorridorBundlePayloadSchema = z.object({
  corridors: z.array(CorridorSchema),
  stops: z.array(HubStopSchema),
  slabs: z.array(FareSlabRuleSchema),
  fareSnapshots: z.array(FareRuleSnapshotSchema).optional(),
  updatedAt: z.string().datetime().optional(),
});

const META_LAST_SYNCED_AT = "last_synced_at";

export function computeBackoffDelayMs(
  attempt: number,
  baseDelayMs = 500,
  maxDelayMs = 30_000,
  jitterRatio = 0.25,
  randomImpl: () => number = Math.random,
): number {
  const safeAttempt = Math.max(0, attempt);
  const exponential = Math.min(maxDelayMs, baseDelayMs * 2 ** safeAttempt);
  const jitterSpan = exponential * Math.max(0, Math.min(1, jitterRatio));
  const jitterOffset = (randomImpl() * 2 - 1) * jitterSpan;
  return Math.max(0, Math.round(exponential + jitterOffset));
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function createSeedCorridorBundle(): CorridorBundle {
  return {
    corridors: SEED_CORRIDORS,
    stops: SEED_STOPS,
    slabs: SEED_SLABS,
    fareSnapshots: SEED_FARE_SNAPSHOTS,
    updatedAt: new Date().toISOString(),
  };
}

function buildSnapshotsFromParts(
  corridors: CorridorBundle["corridors"],
  stops: CorridorBundle["stops"],
  slabs: CorridorBundle["slabs"],
): CorridorBundle["fareSnapshots"] {
  return corridors.map((corridor) => {
    const cStops = stops.filter((s) => s.corridorId === corridor.id);
    const cSlabs = slabs.filter((r) => r.corridorId === corridor.id);
    const firstSlab = cSlabs[0];
    return {
      schemaVersion: CONTRACT_VERSION,
      ruleVersionId: firstSlab?.ruleVersionId ?? "v1-2026-12",
      corridorId: corridor.id,
      effectiveFrom: firstSlab?.effectiveFrom ?? new Date(0).toISOString(),
      stops: cStops,
      slabs: cSlabs,
    };
  });
}

function isRetryableStatus(status: number): boolean {
  return status === 408 || status === 429 || status >= 500;
}

export class OfflineSyncClient {
  private isOnlineState = true;
  private isSyncingState = false;
  private lastSyncedAtCache: string | null = null;
  private pendingCountCache = 0;
  private readonly listeners = new Set<(snapshot: SyncStatusSnapshot) => void>();

  constructor(private readonly storage: SyncStorageAdapter) {}

  async init(): Promise<void> {
    await this.storage.init();
    this.pendingCountCache = await this.storage.getPendingCount();
    this.lastSyncedAtCache = await this.storage.getMeta(META_LAST_SYNCED_AT);
    this.emit();
  }

  getStatusSnapshot(): SyncStatusSnapshot {
    return {
      isOnline: this.isOnlineState,
      pendingCount: this.pendingCountCache,
      lastSyncedAt: this.lastSyncedAtCache,
      isSyncing: this.isSyncingState,
    };
  }

  setOnline(isOnline: boolean): void {
    if (this.isOnlineState === isOnline) return;
    this.isOnlineState = isOnline;
    this.emit();
  }

  subscribe(listener: (snapshot: SyncStatusSnapshot) => void): () => void {
    this.listeners.add(listener);
    listener(this.getStatusSnapshot());
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(): void {
    const snap = this.getStatusSnapshot();
    for (const listener of this.listeners) {
      listener(snap);
    }
  }

  /**
   * Persists a signed SyncEnvelope locally with monotonic seqNum and PENDING status.
   * Deduplicates on eventId so repeated calls for the same eventId are idempotent.
   */
  async enqueueEvent(input: EnqueueEnvelopeInput): Promise<OutboxRecord> {
    await this.storage.init();
    const seqNum =
      input.seqNum !== undefined
        ? input.seqNum
        : await this.storage.getNextSeqNum(input.deviceId);

    const validated: SyncEnvelope = SyncEnvelopeSchema.parse({
      ...input,
      seqNum,
      schemaVersion: input.schemaVersion ?? CONTRACT_VERSION,
    });

    const record: OutboxRecord = {
      eventId: validated.eventId,
      deviceId: validated.deviceId,
      seqNum: validated.seqNum,
      occurredAt: validated.occurredAt,
      type: validated.type,
      payload: validated.payload,
      signature: validated.signature,
      schemaVersion: validated.schemaVersion,
      status: "PENDING",
      retryCount: 0,
      lastError: null,
      createdAt: new Date().toISOString(),
      syncedAt: null,
    };

    const result = await this.storage.insertOutboxEvent(record);
    this.pendingCountCache = await this.storage.getPendingCount();
    this.emit();
    return result.record;
  }

  /**
   * Flushes pending outbox events to POST /api/ticketing/sync/batch with
   * jittered exponential backoff on transient failures.
   */
  async flushQueue(
    syncEndpointUrl: string,
    authToken: string,
    options: FlushQueueOptions = {},
  ): Promise<FlushQueueResult> {
    await this.storage.init();
    const batchSize = Math.min(200, Math.max(1, options.batchSize ?? 50));
    const maxRetries = Math.max(0, options.maxRetries ?? 3);
    const baseDelayMs = options.baseDelayMs ?? 500;
    const maxDelayMs = options.maxDelayMs ?? 30_000;
    const jitterRatio = options.jitterRatio ?? 0.25;
    const fetchImpl = options.fetchImpl ?? fetch;
    const sleepImpl = options.sleepImpl ?? defaultSleep;
    const randomImpl = options.randomImpl ?? Math.random;

    const pending = await this.storage.getPendingEvents(batchSize);
    if (pending.length === 0) {
      this.pendingCountCache = await this.storage.getPendingCount();
      this.emit();
      return {
        attemptedCount: 0,
        acceptedEventIds: [],
        rejectedEvents: [],
        pendingRemaining: this.pendingCountCache,
        syncedAt: this.lastSyncedAtCache,
      };
    }

    this.isSyncingState = true;
    this.emit();

    const acceptedAll: string[] = [];
    const rejectedAll: FlushQueueResult["rejectedEvents"] = [];
    let latestSyncedAt = this.lastSyncedAtCache;

    try {
      // Group by deviceId so each SyncBatchRequest matches a single deviceId.
      const byDevice = new Map<string, OutboxRecord[]>();
      for (const rec of pending) {
        const list = byDevice.get(rec.deviceId) ?? [];
        list.push(rec);
        byDevice.set(rec.deviceId, list);
      }

      for (const [deviceId, records] of byDevice.entries()) {
        const envelopes: SyncEnvelope[] = records.map((r) => ({
          eventId: r.eventId,
          deviceId: r.deviceId,
          seqNum: r.seqNum,
          occurredAt: r.occurredAt,
          type: r.type,
          payload: r.payload,
          signature: r.signature,
          schemaVersion: CONTRACT_VERSION,
        }));

        const response = await this.postWithBackoff(
          syncEndpointUrl,
          authToken,
          { deviceId, envelopes },
          records.map((r) => r.eventId),
          { maxRetries, baseDelayMs, maxDelayMs, jitterRatio, fetchImpl, sleepImpl, randomImpl },
        );

        const nowIso = new Date().toISOString();
        if (response.acceptedEventIds.length > 0) {
          await this.storage.markEventsSynced(response.acceptedEventIds, nowIso);
          acceptedAll.push(...response.acceptedEventIds);
          latestSyncedAt = nowIso;
          await this.storage.setMeta(META_LAST_SYNCED_AT, nowIso);
          this.lastSyncedAtCache = nowIso;
        }
        if (response.rejectedEvents.length > 0) {
          await this.storage.markEventsRejected(response.rejectedEvents);
          rejectedAll.push(...response.rejectedEvents);
        }
      }

      this.isOnlineState = true;
    } finally {
      this.isSyncingState = false;
      this.pendingCountCache = await this.storage.getPendingCount();
      this.emit();
    }

    return {
      attemptedCount: pending.length,
      acceptedEventIds: acceptedAll,
      rejectedEvents: rejectedAll,
      pendingRemaining: this.pendingCountCache,
      syncedAt: latestSyncedAt,
    };
  }

  private async postWithBackoff(
    url: string,
    authToken: string,
    body: { deviceId: string; envelopes: SyncEnvelope[] },
    eventIds: readonly string[],
    cfg: {
      maxRetries: number;
      baseDelayMs: number;
      maxDelayMs: number;
      jitterRatio: number;
      fetchImpl: typeof fetch;
      sleepImpl: (ms: number) => Promise<void>;
      randomImpl: () => number;
    },
  ) {
    let lastErr: Error | null = null;

    for (let attempt = 0; attempt <= cfg.maxRetries; attempt++) {
      try {
        const res = await cfg.fetchImpl(url, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            ...(authToken ? { authorization: `Bearer ${authToken}` } : {}),
          },
          body: JSON.stringify(body),
        });

        if (res.ok) {
          const json = await res.json();
          return SyncBatchResponseSchema.parse(json);
        }

        const errText = await res.text().catch(() => res.statusText);
        const error = new Error(`Sync HTTP ${res.status}: ${errText || res.statusText}`);
        if (!isRetryableStatus(res.status) || attempt === cfg.maxRetries) {
          await this.storage.incrementRetryCount(eventIds, error.message);
          throw error;
        }
        lastErr = error;
        await this.storage.incrementRetryCount(eventIds, error.message);
      } catch (err) {
        const error = err instanceof Error ? err : new Error(String(err));
        lastErr = error;
        if (error.message.startsWith("Sync HTTP 4") && !error.message.startsWith("Sync HTTP 429") && !error.message.startsWith("Sync HTTP 408")) {
          throw error;
        }
        await this.storage.incrementRetryCount(eventIds, error.message);
        if (attempt === cfg.maxRetries) {
          this.isOnlineState = false;
          throw error;
        }
      }

      const delay = computeBackoffDelayMs(
        attempt,
        cfg.baseDelayMs,
        cfg.maxDelayMs,
        cfg.jitterRatio,
        cfg.randomImpl,
      );
      await cfg.sleepImpl(delay);
    }

    throw lastErr ?? new Error("Sync failed after retries");
  }

  /**
   * Returns the locally cached Jammu corridor bundle, seeding from
   * @jammu/contracts/fixtures if no bundle has been cached yet.
   */
  async getCachedCorridorBundle(): Promise<CorridorBundle> {
    await this.storage.init();
    const cached = await this.storage.getCorridorBundle();
    if (cached) {
      return cached;
    }
    const seed = createSeedCorridorBundle();
    await this.storage.saveCorridorBundle(seed);
    return seed;
  }

  /**
   * Refreshes the cached corridor bundle from a remote endpoint if provided,
   * falling back cleanly to the cached/seed bundle when offline.
   */
  async refreshCorridorBundle(
    endpointUrl?: string,
    authToken?: string,
    fetchImpl: typeof fetch = fetch,
  ): Promise<CorridorBundle> {
    await this.storage.init();
    if (!endpointUrl) {
      const seed = createSeedCorridorBundle();
      await this.storage.saveCorridorBundle(seed);
      return seed;
    }

    try {
      const res = await fetchImpl(endpointUrl, {
        method: "GET",
        headers: authToken ? { authorization: `Bearer ${authToken}` } : undefined,
      });
      if (!res.ok) {
        return this.getCachedCorridorBundle();
      }
      const raw = await res.json();
      const parsed = CorridorBundlePayloadSchema.parse(raw);
      const bundle: CorridorBundle = {
        corridors: parsed.corridors,
        stops: parsed.stops,
        slabs: parsed.slabs,
        fareSnapshots:
          parsed.fareSnapshots ??
          buildSnapshotsFromParts(parsed.corridors, parsed.stops, parsed.slabs),
        updatedAt: parsed.updatedAt ?? new Date().toISOString(),
      };
      await this.storage.saveCorridorBundle(bundle);
      this.isOnlineState = true;
      this.emit();
      return bundle;
    } catch {
      return this.getCachedCorridorBundle();
    }
  }
}

let defaultClient = new OfflineSyncClient(new InMemorySyncStorage());

export function setDefaultSyncStorage(storage: SyncStorageAdapter): OfflineSyncClient {
  defaultClient = new OfflineSyncClient(storage);
  return defaultClient;
}

export function getDefaultSyncClient(): OfflineSyncClient {
  return defaultClient;
}

export function enqueueEvent(envelope: EnqueueEnvelopeInput): Promise<OutboxRecord> {
  return defaultClient.enqueueEvent(envelope);
}

export function flushQueue(
  syncEndpointUrl: string,
  authToken: string,
  options?: FlushQueueOptions,
): Promise<FlushQueueResult> {
  return defaultClient.flushQueue(syncEndpointUrl, authToken, options);
}

export function getCachedCorridorBundle(): Promise<CorridorBundle> {
  return defaultClient.getCachedCorridorBundle();
}

export function refreshCorridorBundle(
  endpointUrl?: string,
  authToken?: string,
  fetchImpl?: typeof fetch,
): Promise<CorridorBundle> {
  return defaultClient.refreshCorridorBundle(endpointUrl, authToken, fetchImpl);
}

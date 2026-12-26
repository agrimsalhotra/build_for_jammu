import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { SEED_CORRIDORS, SEED_FARE_SNAPSHOTS, SEED_STOPS } from "@jammu/contracts/fixtures";
import type { Corridor, FareRuleSnapshot, HubStop } from "@jammu/contracts";
import {
  ExpoSqliteStorageAdapter,
  InMemorySyncStorage,
  OfflineSyncClient,
  type EnqueueEnvelopeInput,
  type ExpoSqliteDatabaseLike,
  type OutboxRecord,
  type SyncStorageAdapter,
} from "@jammu/offline-sync";

export {
  ExpoSqliteStorageAdapter,
  InMemorySyncStorage,
  OfflineSyncClient,
  type EnqueueEnvelopeInput,
  type OutboxRecord,
  type SyncStorageAdapter,
};

/**
 * Lazy-opening wrapper around @jammu/offline-sync's ExpoSqliteStorageAdapter.
 */
export class ExpoSqliteSyncStorage implements SyncStorageAdapter {
  private inner: ExpoSqliteStorageAdapter | null = null;

  constructor(private readonly dbName = "jammu-rider-outbox.db") {}

  private async getAdapter(): Promise<ExpoSqliteStorageAdapter> {
    if (!this.inner) {
      const sqlite = await import("expo-sqlite");
      const db = await sqlite.openDatabaseAsync(this.dbName);
      this.inner = new ExpoSqliteStorageAdapter(db as unknown as ExpoSqliteDatabaseLike);
    }
    return this.inner;
  }

  async init(): Promise<void> {
    await (await this.getAdapter()).init();
  }
  async getNextSeqNum(deviceId: string) {
    return (await this.getAdapter()).getNextSeqNum(deviceId);
  }
  async insertOutboxEvent(record: OutboxRecord) {
    return (await this.getAdapter()).insertOutboxEvent(record);
  }
  async getPendingEvents(limit: number) {
    return (await this.getAdapter()).getPendingEvents(limit);
  }
  async getPendingCount() {
    return (await this.getAdapter()).getPendingCount();
  }
  async markEventsSynced(eventIds: readonly string[], syncedAt: string) {
    return (await this.getAdapter()).markEventsSynced(eventIds, syncedAt);
  }
  async markEventsRejected(rejected: readonly { eventId: string; reason: string }[]) {
    return (await this.getAdapter()).markEventsRejected(rejected);
  }
  async incrementRetryCount(eventIds: readonly string[], errorMessage: string) {
    return (await this.getAdapter()).incrementRetryCount(eventIds, errorMessage);
  }
  async getMeta(key: string) {
    return (await this.getAdapter()).getMeta(key);
  }
  async setMeta(key: string, value: string) {
    return (await this.getAdapter()).setMeta(key, value);
  }
  async getCorridorBundle() {
    return (await this.getAdapter()).getCorridorBundle();
  }
  async saveCorridorBundle(bundle: Parameters<SyncStorageAdapter["saveCorridorBundle"]>[0]) {
    return (await this.getAdapter()).saveCorridorBundle(bundle);
  }
}

export interface FlushQueueResult {
  sentCount: number;
  acceptedEventIds: string[];
  rejectedEvents: Array<{ eventId: string; reason: string }>;
  pendingCount: number;
  skippedReason?: string;
}

export interface SyncStatusSnapshot {
  isOnline: boolean;
  pendingCount: number;
  lastSyncedAt: string | null;
  isSyncing: boolean;
  lastError: string | null;
  syncNow: () => Promise<FlushQueueResult>;
}

export interface CorridorBundle {
  corridors: Corridor[];
  stops: HubStop[];
  fareSnapshots: FareRuleSnapshot[];
}

export type EnqueueInput = EnqueueEnvelopeInput;

export function getCachedCorridorBundle(): CorridorBundle {
  return {
    corridors: SEED_CORRIDORS,
    stops: SEED_STOPS,
    fareSnapshots: SEED_FARE_SNAPSHOTS,
  };
}

/**
 * Thin rider-app adapter delegating directly to @jammu/offline-sync's OfflineSyncClient.
 */
export class RiderSyncAdapter {
  private readonly client: OfflineSyncClient;
  private lastError: string | null = null;
  private initialized = false;

  constructor(
    storage: SyncStorageAdapter = new InMemorySyncStorage(),
    private readonly fetchImpl: typeof fetch = fetch,
  ) {
    this.client = new OfflineSyncClient(storage);
  }

  private async ensureInit(): Promise<void> {
    if (!this.initialized) {
      await this.client.init();
      this.initialized = true;
    }
  }

  subscribe(listener: () => void): () => void {
    return this.client.subscribe(() => listener());
  }

  setOnline(online: boolean): void {
    this.client.setOnline(online);
  }

  getOnline(): boolean {
    return this.client.getStatusSnapshot().isOnline;
  }

  getLastSyncedAt(): string | null {
    return this.client.getStatusSnapshot().lastSyncedAt;
  }

  getIsSyncing(): boolean {
    return this.client.getStatusSnapshot().isSyncing;
  }

  getLastError(): string | null {
    return this.lastError;
  }

  async getPendingCount(): Promise<number> {
    await this.ensureInit();
    return this.client.getStatusSnapshot().pendingCount;
  }

  async enqueueEvent(input: EnqueueInput): Promise<OutboxRecord> {
    await this.ensureInit();
    return this.client.enqueueEvent(input);
  }

  async flushQueue(syncEndpointUrl: string, authToken = ""): Promise<FlushQueueResult> {
    await this.ensureInit();
    const snap = this.client.getStatusSnapshot();
    if (!snap.isOnline) {
      return {
        sentCount: 0,
        acceptedEventIds: [],
        rejectedEvents: [],
        pendingCount: snap.pendingCount,
        skippedReason: "OFFLINE",
      };
    }
    try {
      const res = await this.client.flushQueue(syncEndpointUrl, authToken, {
        fetchImpl: this.fetchImpl,
        maxRetries: 0,
      });
      this.lastError = null;
      return {
        sentCount: res.attemptedCount,
        acceptedEventIds: res.acceptedEventIds,
        rejectedEvents: res.rejectedEvents,
        pendingCount: res.pendingRemaining,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Unknown sync error";
      this.lastError = msg;
      return {
        sentCount: 0,
        acceptedEventIds: [],
        rejectedEvents: [],
        pendingCount: this.client.getStatusSnapshot().pendingCount,
        skippedReason: msg,
      };
    }
  }
}

export async function enqueueEvent(
  adapter: RiderSyncAdapter,
  envelope: EnqueueInput,
): Promise<OutboxRecord> {
  return adapter.enqueueEvent(envelope);
}

export async function flushQueue(
  adapter: RiderSyncAdapter,
  syncEndpointUrl: string,
  authToken?: string,
): Promise<FlushQueueResult> {
  return adapter.flushQueue(syncEndpointUrl, authToken);
}

interface SyncContextValue {
  adapter: RiderSyncAdapter;
  syncEndpointUrl: string;
  authToken?: string;
}

const SyncContext = createContext<SyncContextValue | null>(null);

export const SyncProvider: React.FC<{
  adapter: RiderSyncAdapter;
  syncEndpointUrl: string;
  authToken?: string;
  children: React.ReactNode;
}> = ({ adapter, syncEndpointUrl, authToken, children }) => {
  const value = useMemo(
    () => ({ adapter, syncEndpointUrl, authToken }),
    [adapter, syncEndpointUrl, authToken],
  );
  return React.createElement(SyncContext.Provider, { value }, children);
};

export function useSyncStatus(): SyncStatusSnapshot {
  const ctx = useContext(SyncContext);
  if (!ctx) {
    throw new Error("useSyncStatus must be used inside SyncProvider");
  }
  const { adapter, syncEndpointUrl, authToken } = ctx;
  const [pendingCount, setPendingCount] = useState(0);
  const [isOnline, setIsOnline] = useState(adapter.getOnline());
  const [lastSyncedAt, setLastSyncedAt] = useState(adapter.getLastSyncedAt());
  const [isSyncing, setIsSyncing] = useState(adapter.getIsSyncing());
  const [lastError, setLastError] = useState(adapter.getLastError());

  const refresh = useCallback(async () => {
    const count = await adapter.getPendingCount();
    setPendingCount(count);
    setIsOnline(adapter.getOnline());
    setLastSyncedAt(adapter.getLastSyncedAt());
    setIsSyncing(adapter.getIsSyncing());
    setLastError(adapter.getLastError());
  }, [adapter]);

  useEffect(() => {
    void refresh();
    return adapter.subscribe(() => {
      void refresh();
    });
  }, [adapter, refresh]);

  const syncNow = useCallback(
    () => adapter.flushQueue(syncEndpointUrl, authToken),
    [adapter, syncEndpointUrl, authToken],
  );

  return {
    isOnline,
    pendingCount,
    lastSyncedAt,
    isSyncing,
    lastError,
    syncNow,
  };
}

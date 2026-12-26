import type {
  Corridor,
  FareRuleSnapshot,
  FareSlabRule,
  HubStop,
  SyncBatchResponse,
  SyncEnvelope,
} from "@jammu/contracts";

export type OutboxStatus = "PENDING" | "SYNCED" | "REJECTED";

export interface OutboxRecord {
  eventId: string;
  deviceId: string;
  seqNum: number;
  occurredAt: string;
  type: string;
  payload: Record<string, unknown>;
  signature: string;
  schemaVersion: string;
  status: OutboxStatus;
  retryCount: number;
  lastError: string | null;
  createdAt: string;
  syncedAt: string | null;
}

export type EnqueueEnvelopeInput = Omit<SyncEnvelope, "seqNum" | "schemaVersion"> & {
  seqNum?: number;
  schemaVersion?: SyncEnvelope["schemaVersion"];
};

export interface CorridorBundle {
  corridors: Corridor[];
  stops: HubStop[];
  slabs: FareSlabRule[];
  fareSnapshots: FareRuleSnapshot[];
  updatedAt: string;
}

export interface FlushQueueOptions {
  batchSize?: number;
  maxRetries?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  jitterRatio?: number;
  fetchImpl?: typeof fetch;
  sleepImpl?: (ms: number) => Promise<void>;
  randomImpl?: () => number;
}

export interface FlushQueueResult {
  attemptedCount: number;
  acceptedEventIds: string[];
  rejectedEvents: SyncBatchResponse["rejectedEvents"];
  pendingRemaining: number;
  syncedAt: string | null;
}

export interface SyncStatusSnapshot {
  isOnline: boolean;
  pendingCount: number;
  lastSyncedAt: string | null;
  isSyncing: boolean;
}

export interface SyncStorageAdapter {
  init(): Promise<void>;
  getNextSeqNum(deviceId: string): Promise<number>;
  insertOutboxEvent(record: OutboxRecord): Promise<{ inserted: boolean; record: OutboxRecord }>;
  getPendingEvents(limit: number): Promise<OutboxRecord[]>;
  getPendingCount(): Promise<number>;
  markEventsSynced(eventIds: readonly string[], syncedAt: string): Promise<void>;
  markEventsRejected(
    rejected: readonly { eventId: string; reason: string }[],
  ): Promise<void>;
  incrementRetryCount(eventIds: readonly string[], errorMessage: string): Promise<void>;
  getMeta(key: string): Promise<string | null>;
  setMeta(key: string, value: string): Promise<void>;
  getCorridorBundle(): Promise<CorridorBundle | null>;
  saveCorridorBundle(bundle: CorridorBundle): Promise<void>;
  getAllEvents?(): Promise<OutboxRecord[]>;
}

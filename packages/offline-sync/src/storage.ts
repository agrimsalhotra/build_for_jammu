import type {
  CorridorBundle,
  OutboxRecord,
  OutboxStatus,
  SyncStorageAdapter,
} from "./types.js";

export interface ExpoSqliteDatabaseLike {
  execAsync(source: string): Promise<void>;
  runAsync(
    source: string,
    ...params: unknown[]
  ): Promise<{ changes: number; lastInsertRowId: number }>;
  getAllAsync<T>(source: string, ...params: unknown[]): Promise<T[]>;
  getFirstAsync<T>(source: string, ...params: unknown[]): Promise<T | null>;
}

export const OUTBOX_SCHEMA_SQL = `
  CREATE TABLE IF NOT EXISTS outbox_events (
    event_id TEXT PRIMARY KEY NOT NULL,
    device_id TEXT NOT NULL,
    seq_num INTEGER NOT NULL,
    occurred_at TEXT NOT NULL,
    type TEXT NOT NULL,
    payload_json TEXT NOT NULL,
    signature TEXT NOT NULL,
    schema_version TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'PENDING',
    retry_count INTEGER NOT NULL DEFAULT 0,
    last_error TEXT,
    created_at TEXT NOT NULL,
    synced_at TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_outbox_status_seq
    ON outbox_events (status, seq_num ASC);
  CREATE TABLE IF NOT EXISTS sync_meta (
    key TEXT PRIMARY KEY NOT NULL,
    value TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS corridor_bundles (
    id TEXT PRIMARY KEY NOT NULL,
    bundle_json TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
`;

interface OutboxRow {
  event_id: string;
  device_id: string;
  seq_num: number;
  occurred_at: string;
  type: string;
  payload_json: string;
  signature: string;
  schema_version: string;
  status: OutboxStatus;
  retry_count: number;
  last_error: string | null;
  created_at: string;
  synced_at: string | null;
}

function rowToRecord(row: OutboxRow): OutboxRecord {
  return {
    eventId: row.event_id,
    deviceId: row.device_id,
    seqNum: row.seq_num,
    occurredAt: row.occurred_at,
    type: row.type,
    payload: JSON.parse(row.payload_json) as Record<string, unknown>,
    signature: row.signature,
    schemaVersion: row.schema_version,
    status: row.status,
    retryCount: row.retry_count,
    lastError: row.last_error,
    createdAt: row.created_at,
    syncedAt: row.synced_at,
  };
}

/**
 * SQLite-backed storage adapter compatible with `expo-sqlite` v15+ async API.
 */
export class ExpoSqliteStorageAdapter implements SyncStorageAdapter {
  private initialized = false;

  constructor(private readonly db: ExpoSqliteDatabaseLike) {}

  async init(): Promise<void> {
    if (this.initialized) return;
    await this.db.execAsync(OUTBOX_SCHEMA_SQL);
    this.initialized = true;
  }

  async getNextSeqNum(deviceId: string): Promise<number> {
    await this.init();
    const metaKey = `seq:${deviceId}`;
    const row = await this.db.getFirstAsync<{ value: string }>(
      "SELECT value FROM sync_meta WHERE key = ?",
      metaKey,
    );
    const maxRow = await this.db.getFirstAsync<{ max_seq: number | null }>(
      "SELECT MAX(seq_num) AS max_seq FROM outbox_events WHERE device_id = ?",
      deviceId,
    );
    const lastFromMeta = row ? Number.parseInt(row.value, 10) : -1;
    const lastFromEvents = maxRow?.max_seq ?? -1;
    return Math.max(lastFromMeta, lastFromEvents) + 1;
  }

  async insertOutboxEvent(
    record: OutboxRecord,
  ): Promise<{ inserted: boolean; record: OutboxRecord }> {
    await this.init();
    const existing = await this.db.getFirstAsync<OutboxRow>(
      "SELECT * FROM outbox_events WHERE event_id = ?",
      record.eventId,
    );
    if (existing) {
      return { inserted: false, record: rowToRecord(existing) };
    }

    await this.db.runAsync(
      `INSERT INTO outbox_events (
        event_id, device_id, seq_num, occurred_at, type, payload_json,
        signature, schema_version, status, retry_count, last_error, created_at, synced_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      record.eventId,
      record.deviceId,
      record.seqNum,
      record.occurredAt,
      record.type,
      JSON.stringify(record.payload),
      record.signature,
      record.schemaVersion,
      record.status,
      record.retryCount,
      record.lastError,
      record.createdAt,
      record.syncedAt,
    );
    await this.setMeta(`seq:${record.deviceId}`, String(record.seqNum));
    return { inserted: true, record };
  }

  async getPendingEvents(limit: number): Promise<OutboxRecord[]> {
    await this.init();
    const rows = await this.db.getAllAsync<OutboxRow>(
      "SELECT * FROM outbox_events WHERE status = 'PENDING' ORDER BY seq_num ASC LIMIT ?",
      limit,
    );
    return rows.map(rowToRecord);
  }

  async getPendingCount(): Promise<number> {
    await this.init();
    const row = await this.db.getFirstAsync<{ cnt: number }>(
      "SELECT COUNT(*) AS cnt FROM outbox_events WHERE status = 'PENDING'",
    );
    return row?.cnt ?? 0;
  }

  async markEventsSynced(eventIds: readonly string[], syncedAt: string): Promise<void> {
    if (eventIds.length === 0) return;
    await this.init();
    const placeholders = eventIds.map(() => "?").join(",");
    await this.db.runAsync(
      `UPDATE outbox_events SET status = 'SYNCED', synced_at = ?, last_error = NULL WHERE event_id IN (${placeholders})`,
      syncedAt,
      ...eventIds,
    );
  }

  async markEventsRejected(
    rejected: readonly { eventId: string; reason: string }[],
  ): Promise<void> {
    if (rejected.length === 0) return;
    await this.init();
    for (const item of rejected) {
      await this.db.runAsync(
        "UPDATE outbox_events SET status = 'REJECTED', last_error = ? WHERE event_id = ?",
        item.reason,
        item.eventId,
      );
    }
  }

  async incrementRetryCount(
    eventIds: readonly string[],
    errorMessage: string,
  ): Promise<void> {
    if (eventIds.length === 0) return;
    await this.init();
    const placeholders = eventIds.map(() => "?").join(",");
    await this.db.runAsync(
      `UPDATE outbox_events SET retry_count = retry_count + 1, last_error = ? WHERE event_id IN (${placeholders})`,
      errorMessage,
      ...eventIds,
    );
  }

  async getMeta(key: string): Promise<string | null> {
    await this.init();
    const row = await this.db.getFirstAsync<{ value: string }>(
      "SELECT value FROM sync_meta WHERE key = ?",
      key,
    );
    return row?.value ?? null;
  }

  async setMeta(key: string, value: string): Promise<void> {
    await this.init();
    await this.db.runAsync(
      `INSERT INTO sync_meta (key, value) VALUES (?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
      key,
      value,
    );
  }

  async getCorridorBundle(): Promise<CorridorBundle | null> {
    await this.init();
    const row = await this.db.getFirstAsync<{ bundle_json: string }>(
      "SELECT bundle_json FROM corridor_bundles WHERE id = 'active'",
    );
    if (!row) return null;
    return JSON.parse(row.bundle_json) as CorridorBundle;
  }

  async saveCorridorBundle(bundle: CorridorBundle): Promise<void> {
    await this.init();
    await this.db.runAsync(
      `INSERT INTO corridor_bundles (id, bundle_json, updated_at) VALUES ('active', ?, ?)
       ON CONFLICT(id) DO UPDATE SET bundle_json = excluded.bundle_json, updated_at = excluded.updated_at`,
      JSON.stringify(bundle),
      bundle.updatedAt,
    );
  }
}

/**
 * In-memory storage adapter for Vitest unit tests and non-SQLite environments.
 */
export class InMemorySyncStorage implements SyncStorageAdapter {
  private readonly events = new Map<string, OutboxRecord>();
  private readonly meta = new Map<string, string>();
  private readonly seqByDevice = new Map<string, number>();
  private bundle: CorridorBundle | null = null;

  async init(): Promise<void> {
    // No-op for in-memory store
  }

  async getNextSeqNum(deviceId: string): Promise<number> {
    const current = this.seqByDevice.get(deviceId) ?? -1;
    return current + 1;
  }

  async insertOutboxEvent(
    record: OutboxRecord,
  ): Promise<{ inserted: boolean; record: OutboxRecord }> {
    const existing = this.events.get(record.eventId);
    if (existing) {
      return { inserted: false, record: { ...existing } };
    }
    const currentSeq = this.seqByDevice.get(record.deviceId) ?? -1;
    if (record.seqNum > currentSeq) {
      this.seqByDevice.set(record.deviceId, record.seqNum);
    }
    const stored = { ...record, payload: { ...record.payload } };
    this.events.set(record.eventId, stored);
    return { inserted: true, record: { ...stored } };
  }

  async getPendingEvents(limit: number): Promise<OutboxRecord[]> {
    return Array.from(this.events.values())
      .filter((e) => e.status === "PENDING")
      .sort((a, b) => a.seqNum - b.seqNum)
      .slice(0, limit)
      .map((e) => ({ ...e }));
  }

  async getPendingCount(): Promise<number> {
    let count = 0;
    for (const e of this.events.values()) {
      if (e.status === "PENDING") count++;
    }
    return count;
  }

  async markEventsSynced(eventIds: readonly string[], syncedAt: string): Promise<void> {
    for (const id of eventIds) {
      const existing = this.events.get(id);
      if (existing) {
        existing.status = "SYNCED";
        existing.syncedAt = syncedAt;
        existing.lastError = null;
      }
    }
  }

  async markEventsRejected(
    rejected: readonly { eventId: string; reason: string }[],
  ): Promise<void> {
    for (const item of rejected) {
      const existing = this.events.get(item.eventId);
      if (existing) {
        existing.status = "REJECTED";
        existing.lastError = item.reason;
      }
    }
  }

  async incrementRetryCount(
    eventIds: readonly string[],
    errorMessage: string,
  ): Promise<void> {
    for (const id of eventIds) {
      const existing = this.events.get(id);
      if (existing) {
        existing.retryCount += 1;
        existing.lastError = errorMessage;
      }
    }
  }

  async getMeta(key: string): Promise<string | null> {
    return this.meta.get(key) ?? null;
  }

  async setMeta(key: string, value: string): Promise<void> {
    this.meta.set(key, value);
  }

  async getCorridorBundle(): Promise<CorridorBundle | null> {
    return this.bundle ? structuredClone(this.bundle) : null;
  }

  async saveCorridorBundle(bundle: CorridorBundle): Promise<void> {
    this.bundle = structuredClone(bundle);
  }

  async getAllEvents(): Promise<OutboxRecord[]> {
    return Array.from(this.events.values())
      .sort((a, b) => a.seqNum - b.seqNum)
      .map((e) => ({ ...e }));
  }
}

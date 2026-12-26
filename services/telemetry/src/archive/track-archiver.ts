import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import { vehicleTracks, type ArchivedBreadcrumb } from "../db/schema.js";
import type * as schema from "../db/schema.js";
import type { LiveVehicleState } from "../types.js";

export interface TrackArchiveBatch {
  vehicleId: string;
  shiftId: string;
  corridorId: string;
  bucketStart: Date;
  bucketEnd: Date;
  pointCount: number;
  breadcrumbs: ArchivedBreadcrumb[];
}

export interface TrackArchiveRepository {
  insertBatches(batches: TrackArchiveBatch[]): Promise<void>;
}

export class DrizzleTrackArchiveRepository implements TrackArchiveRepository {
  constructor(private readonly db: NodePgDatabase<typeof schema>) {}

  async insertBatches(batches: TrackArchiveBatch[]): Promise<void> {
    if (batches.length === 0) return;
    await this.db.insert(vehicleTracks).values(batches);
  }
}

export class InMemoryTrackArchiveRepository implements TrackArchiveRepository {
  public readonly batches: TrackArchiveBatch[] = [];

  async insertBatches(batches: TrackArchiveBatch[]): Promise<void> {
    this.batches.push(...batches);
  }
}

interface BufferedVehicleTrack {
  vehicleId: string;
  shiftId: string;
  corridorId: string;
  points: ArchivedBreadcrumb[];
  lastKeptMs: number;
  lastKeptDistanceMeters: number;
}

export class TrackArchiver {
  private readonly buffer = new Map<string, BufferedVehicleTrack>();
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly repo: TrackArchiveRepository,
    private readonly options: {
      downsampleMinIntervalMs?: number;
      downsampleMinDistanceMeters?: number;
      flushIntervalMs?: number;
    } = {},
  ) {}

  private get minIntervalMs(): number {
    return this.options.downsampleMinIntervalMs ?? 15_000;
  }

  private get minDistanceMeters(): number {
    return this.options.downsampleMinDistanceMeters ?? 50;
  }

  private get flushIntervalMs(): number {
    return this.options.flushIntervalMs ?? 60_000;
  }

  recordPoint(state: LiveVehicleState): boolean {
    const key = `${state.vehicleId}:${state.shiftId}`;
    const pointMs = Date.parse(state.lastPingAt);
    const breadcrumb: ArchivedBreadcrumb = {
      lat: state.lat,
      lon: state.lon,
      speedKmh: state.speedKmh,
      heading: state.heading,
      distanceAlongCorridorMeters: state.distanceAlongCorridorMeters,
      status: state.status,
      recordedAt: state.lastPingAt,
    };

    const existing = this.buffer.get(key);
    if (!existing) {
      this.buffer.set(key, {
        vehicleId: state.vehicleId,
        shiftId: state.shiftId,
        corridorId: state.corridorId,
        points: [breadcrumb],
        lastKeptMs: pointMs,
        lastKeptDistanceMeters: state.distanceAlongCorridorMeters,
      });
      return true;
    }

    const elapsedMs = pointMs - existing.lastKeptMs;
    const movedMeters = Math.abs(
      state.distanceAlongCorridorMeters - existing.lastKeptDistanceMeters,
    );

    if (
      elapsedMs >= this.minIntervalMs ||
      movedMeters >= this.minDistanceMeters
    ) {
      existing.points.push(breadcrumb);
      existing.lastKeptMs = pointMs;
      existing.lastKeptDistanceMeters = state.distanceAlongCorridorMeters;
      return true;
    }

    return false;
  }

  async flush(): Promise<number> {
    if (this.buffer.size === 0) {
      return 0;
    }

    const snapshot = Array.from(this.buffer.values());
    this.buffer.clear();

    const batches: TrackArchiveBatch[] = snapshot.map((entry) => {
      const first = entry.points[0]!;
      const last = entry.points[entry.points.length - 1]!;
      return {
        vehicleId: entry.vehicleId,
        shiftId: entry.shiftId,
        corridorId: entry.corridorId,
        bucketStart: new Date(first.recordedAt),
        bucketEnd: new Date(last.recordedAt),
        pointCount: entry.points.length,
        breadcrumbs: entry.points,
      };
    });

    await this.repo.insertBatches(batches);
    return batches.length;
  }

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => {
      void this.flush();
    }, this.flushIntervalMs);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }
}

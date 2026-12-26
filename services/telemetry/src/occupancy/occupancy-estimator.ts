import {
  STREAM_NAMES,
  ensureConsumerGroup,
  pollStreamEvents,
  type DomainEvent,
  type RedisStreamClient,
} from "@jammu/contracts";
import type { Redis } from "ioredis";
import type {
  ManualCrowdLevel,
  OccupancyBadge,
  VehicleOccupancySummary,
} from "../types.js";

const DEFAULT_VEHICLE_CAPACITY = 24;

const CROWD_LEVEL_ANCHOR: Record<ManualCrowdLevel, number> = {
  SEATS_AVAILABLE: 25,
  STANDING: 65,
  PACKED: 95,
};

export interface VehicleOccupancyRecord {
  digitalHeadcount: number;
  cashHeadcount: number;
  manualCrowdLevel: ManualCrowdLevel | null;
  manualUpdatedAt: string | null;
}

export interface OccupancyStore {
  getRecord(vehicleId: string): Promise<VehicleOccupancyRecord>;
  saveRecord(vehicleId: string, record: VehicleOccupancyRecord): Promise<void>;
  resetVehicle(vehicleId: string): Promise<void>;
}

const EMPTY_RECORD: VehicleOccupancyRecord = {
  digitalHeadcount: 0,
  cashHeadcount: 0,
  manualCrowdLevel: null,
  manualUpdatedAt: null,
};

export class InMemoryOccupancyStore implements OccupancyStore {
  private readonly records = new Map<string, VehicleOccupancyRecord>();

  async getRecord(vehicleId: string): Promise<VehicleOccupancyRecord> {
    return this.records.get(vehicleId) ?? { ...EMPTY_RECORD };
  }

  async saveRecord(
    vehicleId: string,
    record: VehicleOccupancyRecord,
  ): Promise<void> {
    this.records.set(vehicleId, { ...record });
  }

  async resetVehicle(vehicleId: string): Promise<void> {
    this.records.delete(vehicleId);
  }
}

export class RedisOccupancyStore implements OccupancyStore {
  constructor(private readonly redis: Redis) {}

  private key(vehicleId: string): string {
    return `telemetry:occupancy:${vehicleId}`;
  }

  async getRecord(vehicleId: string): Promise<VehicleOccupancyRecord> {
    const raw = await this.redis.hgetall(this.key(vehicleId));
    if (!raw || Object.keys(raw).length === 0) {
      return { ...EMPTY_RECORD };
    }

    const manual = raw.manualCrowdLevel;
    return {
      digitalHeadcount: Math.max(0, Number(raw.digitalHeadcount ?? 0) || 0),
      cashHeadcount: Math.max(0, Number(raw.cashHeadcount ?? 0) || 0),
      manualCrowdLevel:
        manual === "SEATS_AVAILABLE" ||
        manual === "STANDING" ||
        manual === "PACKED"
          ? manual
          : null,
      manualUpdatedAt: raw.manualUpdatedAt || null,
    };
  }

  async saveRecord(
    vehicleId: string,
    record: VehicleOccupancyRecord,
  ): Promise<void> {
    const key = this.key(vehicleId);
    await this.redis.hset(key, {
      digitalHeadcount: String(Math.max(0, record.digitalHeadcount)),
      cashHeadcount: String(Math.max(0, record.cashHeadcount)),
      manualCrowdLevel: record.manualCrowdLevel ?? "",
      manualUpdatedAt: record.manualUpdatedAt ?? "",
    });
    await this.redis.expire(key, 60 * 60 * 12);
  }

  async resetVehicle(vehicleId: string): Promise<void> {
    await this.redis.del(this.key(vehicleId));
  }
}

export function computeOccupancyBadge(score: number): OccupancyBadge {
  if (score >= 80) return "PACKED";
  if (score >= 50) return "STANDING";
  return "SEATS_AVAILABLE";
}

export class HybridOccupancyEstimator {
  constructor(
    private readonly store: OccupancyStore,
    private readonly defaultCapacity = DEFAULT_VEHICLE_CAPACITY,
  ) {}

  async handleDomainEvent(event: DomainEvent): Promise<void> {
    switch (event.type) {
      case "TripBoarded": {
        const rec = await this.store.getRecord(event.payload.vehicleId);
        rec.digitalHeadcount += event.payload.passengerCount;
        await this.store.saveRecord(event.payload.vehicleId, rec);
        break;
      }
      case "TripAlighted":
      case "TripFallbackClosed": {
        const rec = await this.store.getRecord(event.payload.vehicleId);
        rec.digitalHeadcount = Math.max(
          0,
          rec.digitalHeadcount - event.payload.passengerCount,
        );
        await this.store.saveRecord(event.payload.vehicleId, rec);
        break;
      }
      case "CashFareLogged": {
        const rec = await this.store.getRecord(event.payload.vehicleId);
        rec.cashHeadcount += event.payload.passengerCount;
        await this.store.saveRecord(event.payload.vehicleId, rec);
        break;
      }
      case "ShiftEnded": {
        await this.store.resetVehicle(event.payload.vehicleId);
        break;
      }
      default:
        break;
    }
  }

  async setManualCrowdLevel(
    vehicleId: string,
    level: ManualCrowdLevel,
    updatedAt: string,
  ): Promise<void> {
    const rec = await this.store.getRecord(vehicleId);
    rec.manualCrowdLevel = level;
    rec.manualUpdatedAt = updatedAt;
    await this.store.saveRecord(vehicleId, rec);
  }

  async getVehicleOccupancy(
    vehicleId: string,
    capacity = this.defaultCapacity,
  ): Promise<VehicleOccupancySummary> {
    const rec = await this.store.getRecord(vehicleId);
    const estimatedHeadcount = rec.digitalHeadcount + rec.cashHeadcount;
    const safeCap = Math.max(1, capacity);
    const headcountScore = Math.min(
      100,
      Math.round((estimatedHeadcount / safeCap) * 100),
    );

    const occupancyScore = rec.manualCrowdLevel
      ? Math.min(
          100,
          Math.round(
            0.6 * headcountScore + 0.4 * CROWD_LEVEL_ANCHOR[rec.manualCrowdLevel],
          ),
        )
      : headcountScore;

    return {
      vehicleId,
      digitalHeadcount: rec.digitalHeadcount,
      cashHeadcount: rec.cashHeadcount,
      estimatedHeadcount,
      capacity: safeCap,
      manualCrowdLevel: rec.manualCrowdLevel,
      occupancyScore,
      badge: computeOccupancyBadge(occupancyScore),
    };
  }
}

export async function startOccupancyStreamConsumer(
  redis: RedisStreamClient,
  estimator: HybridOccupancyEstimator,
  options?: {
    group?: string;
    consumer?: string;
    onError?: (err: unknown) => void;
  },
): Promise<{ stop: () => void }> {
  const group = options?.group ?? "telemetry-occupancy";
  const consumer = options?.consumer ?? `telemetry-${process.pid}`;
  let running = true;

  await ensureConsumerGroup(redis, STREAM_NAMES.TICKETING, group, "$");

  const loop = async (): Promise<void> => {
    while (running) {
      try {
        await pollStreamEvents(redis, {
          stream: STREAM_NAMES.TICKETING,
          group,
          consumer,
          count: 50,
          blockMs: 1000,
          onEvent: async (event) => {
            await estimator.handleDomainEvent(event);
          },
          onError: options?.onError,
        });
      } catch (err) {
        if (running) {
          options?.onError?.(err);
          await new Promise((r) => setTimeout(r, 500));
        }
      }
    }
  };

  void loop();

  return {
    stop: () => {
      running = false;
    },
  };
}

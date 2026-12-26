import type { Redis } from "ioredis";
import type { LiveVehicleState } from "../types.js";

const DEFAULT_VEHICLE_TTL_SECONDS = 180;

export interface VehicleStateStore {
  upsertVehicleState(state: LiveVehicleState): Promise<void>;
  getVehicleState(vehicleId: string): Promise<LiveVehicleState | null>;
  listCorridorVehicles(corridorId: string): Promise<LiveVehicleState[]>;
  removeVehicle(corridorId: string, vehicleId: string): Promise<void>;
}

export class InMemoryVehicleStateStore implements VehicleStateStore {
  private readonly vehicles = new Map<string, LiveVehicleState>();
  private readonly corridorVehicles = new Map<string, Set<string>>();

  async upsertVehicleState(state: LiveVehicleState): Promise<void> {
    this.vehicles.set(state.vehicleId, { ...state });
    let set = this.corridorVehicles.get(state.corridorId);
    if (!set) {
      set = new Set();
      this.corridorVehicles.set(state.corridorId, set);
    }
    set.add(state.vehicleId);
  }

  async getVehicleState(vehicleId: string): Promise<LiveVehicleState | null> {
    const v = this.vehicles.get(vehicleId);
    return v ? { ...v } : null;
  }

  async listCorridorVehicles(corridorId: string): Promise<LiveVehicleState[]> {
    const set = this.corridorVehicles.get(corridorId);
    if (!set) return [];
    const out: LiveVehicleState[] = [];
    for (const id of set) {
      const v = this.vehicles.get(id);
      if (v && v.corridorId === corridorId) {
        out.push({ ...v });
      }
    }
    return out;
  }

  async removeVehicle(corridorId: string, vehicleId: string): Promise<void> {
    this.vehicles.delete(vehicleId);
    this.corridorVehicles.get(corridorId)?.delete(vehicleId);
  }
}

export class RedisVehicleStateStore implements VehicleStateStore {
  constructor(
    private readonly redis: Redis,
    private readonly ttlSeconds = DEFAULT_VEHICLE_TTL_SECONDS,
  ) {}

  private vehicleKey(vehicleId: string): string {
    return `telemetry:vehicle:${vehicleId}`;
  }

  private corridorGeoKey(corridorId: string): string {
    return `telemetry:corridor:${corridorId}:geo`;
  }

  async upsertVehicleState(state: LiveVehicleState): Promise<void> {
    const vKey = this.vehicleKey(state.vehicleId);
    const geoKey = this.corridorGeoKey(state.corridorId);

    const pipeline = this.redis.pipeline();
    pipeline.geoadd(geoKey, state.lon, state.lat, state.vehicleId);
    pipeline.expire(geoKey, this.ttlSeconds);
    pipeline.hset(vKey, {
      vehicleId: state.vehicleId,
      shiftId: state.shiftId,
      corridorId: state.corridorId,
      rawLat: String(state.rawLat),
      rawLon: String(state.rawLon),
      lat: String(state.lat),
      lon: String(state.lon),
      speedKmh: String(state.speedKmh),
      heading: String(state.heading),
      distanceAlongCorridorMeters: String(state.distanceAlongCorridorMeters),
      distanceToCorridorMeters: String(state.distanceToCorridorMeters),
      segmentIndex: String(state.segmentIndex),
      lastPassedStopId: state.lastPassedStopId,
      nextStopId: state.nextStopId ?? "",
      status: state.status,
      lastPingAt: state.lastPingAt,
      updatedAt: state.updatedAt,
      manualCrowdLevel: state.manualCrowdLevel ?? "",
    });
    pipeline.expire(vKey, this.ttlSeconds);
    await pipeline.exec();
  }

  private parseHash(raw: Record<string, string>): LiveVehicleState | null {
    if (!raw.vehicleId || !raw.corridorId) {
      return null;
    }
    const manual = raw.manualCrowdLevel;
    return {
      vehicleId: raw.vehicleId,
      shiftId: raw.shiftId ?? "",
      corridorId: raw.corridorId,
      rawLat: Number(raw.rawLat),
      rawLon: Number(raw.rawLon),
      lat: Number(raw.lat),
      lon: Number(raw.lon),
      speedKmh: Number(raw.speedKmh),
      heading: Number(raw.heading),
      distanceAlongCorridorMeters: Number(raw.distanceAlongCorridorMeters),
      distanceToCorridorMeters: Number(raw.distanceToCorridorMeters),
      segmentIndex: Number(raw.segmentIndex),
      lastPassedStopId: raw.lastPassedStopId ?? "",
      nextStopId: raw.nextStopId ? raw.nextStopId : null,
      status: raw.status === "ESTIMATED" ? "ESTIMATED" : "LIVE",
      lastPingAt: raw.lastPingAt ?? new Date().toISOString(),
      updatedAt: raw.updatedAt ?? new Date().toISOString(),
      ...(manual === "SEATS_AVAILABLE" ||
      manual === "STANDING" ||
      manual === "PACKED"
        ? { manualCrowdLevel: manual }
        : {}),
    };
  }

  async getVehicleState(vehicleId: string): Promise<LiveVehicleState | null> {
    const raw = await this.redis.hgetall(this.vehicleKey(vehicleId));
    return this.parseHash(raw);
  }

  async listCorridorVehicles(corridorId: string): Promise<LiveVehicleState[]> {
    const geoKey = this.corridorGeoKey(corridorId);
    const vehicleIds = await this.redis.zrange(geoKey, 0, -1);
    if (vehicleIds.length === 0) {
      return [];
    }

    const pipeline = this.redis.pipeline();
    for (const id of vehicleIds) {
      pipeline.hgetall(this.vehicleKey(id));
    }
    const results = await pipeline.exec();
    if (!results) return [];

    const states: LiveVehicleState[] = [];
    const staleIds: string[] = [];

    for (let i = 0; i < vehicleIds.length; i++) {
      const id = vehicleIds[i]!;
      const [err, raw] = results[i] ?? [];
      if (err || !raw || typeof raw !== "object") {
        staleIds.push(id);
        continue;
      }
      const parsed = this.parseHash(raw as Record<string, string>);
      if (parsed && parsed.corridorId === corridorId) {
        states.push(parsed);
      } else {
        staleIds.push(id);
      }
    }

    if (staleIds.length > 0) {
      await this.redis.zrem(geoKey, ...staleIds);
    }

    return states;
  }

  async removeVehicle(corridorId: string, vehicleId: string): Promise<void> {
    await this.redis.zrem(this.corridorGeoKey(corridorId), vehicleId);
    await this.redis.del(this.vehicleKey(vehicleId));
  }
}

import type { Redis } from "ioredis";
import type { CorridorMatcher } from "../geo/corridor-matcher.js";
import type { StopEta } from "../types.js";

const DEFAULT_SPEED_KMH = 22;
const MIN_SPEED_KMH = 5;
const MAX_SPEED_KMH = 80;
const EMA_ALPHA = 0.3;

export interface EtaSpeedStore {
  getSegmentSpeeds(
    corridorId: string,
    hourOfDay: number,
  ): Promise<Record<number, number>>;
  setSegmentSpeed(
    corridorId: string,
    hourOfDay: number,
    segmentIndex: number,
    speedKmh: number,
  ): Promise<void>;
}

export class InMemoryEtaSpeedStore implements EtaSpeedStore {
  private readonly speeds = new Map<string, Map<number, number>>();

  private key(corridorId: string, hourOfDay: number): string {
    return `${corridorId}:${hourOfDay}`;
  }

  async getSegmentSpeeds(
    corridorId: string,
    hourOfDay: number,
  ): Promise<Record<number, number>> {
    const map = this.speeds.get(this.key(corridorId, hourOfDay));
    if (!map) return {};
    const out: Record<number, number> = {};
    for (const [k, v] of map.entries()) {
      out[k] = v;
    }
    return out;
  }

  async setSegmentSpeed(
    corridorId: string,
    hourOfDay: number,
    segmentIndex: number,
    speedKmh: number,
  ): Promise<void> {
    const k = this.key(corridorId, hourOfDay);
    let map = this.speeds.get(k);
    if (!map) {
      map = new Map();
      this.speeds.set(k, map);
    }
    map.set(segmentIndex, speedKmh);
  }
}

export class RedisEtaSpeedStore implements EtaSpeedStore {
  constructor(private readonly redis: Redis) {}

  private key(corridorId: string, hourOfDay: number): string {
    return `telemetry:ema:${corridorId}:${hourOfDay}`;
  }

  async getSegmentSpeeds(
    corridorId: string,
    hourOfDay: number,
  ): Promise<Record<number, number>> {
    const raw = await this.redis.hgetall(this.key(corridorId, hourOfDay));
    const out: Record<number, number> = {};
    for (const [seg, val] of Object.entries(raw)) {
      const idx = Number(seg);
      const num = Number(val);
      if (Number.isFinite(idx) && Number.isFinite(num) && num > 0) {
        out[idx] = num;
      }
    }
    return out;
  }

  async setSegmentSpeed(
    corridorId: string,
    hourOfDay: number,
    segmentIndex: number,
    speedKmh: number,
  ): Promise<void> {
    const key = this.key(corridorId, hourOfDay);
    await this.redis.hset(key, String(segmentIndex), speedKmh.toFixed(2));
    await this.redis.expire(key, 60 * 60 * 24 * 7);
  }
}

export class EtaPredictor {
  constructor(
    private readonly store: EtaSpeedStore,
    private readonly matcher: CorridorMatcher,
  ) {}

  async recordSpeedSample(
    corridorId: string,
    segmentIndex: number,
    speedKmh: number,
    timestampIso: string,
  ): Promise<number> {
    if (speedKmh <= 0) {
      return DEFAULT_SPEED_KMH;
    }
    const hourOfDay = new Date(timestampIso).getUTCHours();
    const clamped = Math.max(MIN_SPEED_KMH, Math.min(MAX_SPEED_KMH, speedKmh));
    const current = await this.store.getSegmentSpeeds(corridorId, hourOfDay);
    const prev = current[segmentIndex];
    const nextEma =
      prev !== undefined
        ? EMA_ALPHA * clamped + (1 - EMA_ALPHA) * prev
        : clamped;

    await this.store.setSegmentSpeed(
      corridorId,
      hourOfDay,
      segmentIndex,
      nextEma,
    );
    return Math.round(nextEma * 100) / 100;
  }

  async predictUpcomingStopEtas(
    corridorId: string,
    distanceAlongCorridorMeters: number,
    nowIso: string,
    currentSpeedKmh?: number,
  ): Promise<StopEta[]> {
    const polyline = this.matcher.getCorridor(corridorId);
    if (!polyline) {
      return [];
    }

    const hourOfDay = new Date(nowIso).getUTCHours();
    const emaSpeeds = await this.store.getSegmentSpeeds(corridorId, hourOfDay);
    const fallbackSpeed =
      currentSpeedKmh && currentSpeedKmh >= MIN_SPEED_KMH
        ? Math.min(MAX_SPEED_KMH, currentSpeedKmh)
        : DEFAULT_SPEED_KMH;

    const { stops, stopDistancesMeters } = polyline;
    const etas: StopEta[] = [];

    let cumulativeSeconds = 0;
    let cursorMeters = Math.max(0, distanceAlongCorridorMeters);

    for (let i = 0; i < stops.length; i++) {
      const stop = stops[i]!;
      const stopDist = stopDistancesMeters[i]!;
      if (stopDist <= distanceAlongCorridorMeters) {
        continue;
      }

      const segIdx = Math.max(0, i - 1);
      const segStart = Math.max(cursorMeters, stopDistancesMeters[segIdx]!);
      const segMeters = Math.max(0, stopDist - segStart);
      const segSpeedKmh = emaSpeeds[segIdx] ?? fallbackSpeed;
      const segSpeedMps = segSpeedKmh / 3.6;

      cumulativeSeconds += segSpeedMps > 0 ? segMeters / segSpeedMps : 0;
      cursorMeters = stopDist;

      const remainingMeters = Math.round(
        stopDist - distanceAlongCorridorMeters,
      );
      const etaSeconds = Math.round(cumulativeSeconds);

      etas.push({
        stopId: stop.id,
        stopCode: stop.code,
        stopName: stop.name,
        distanceMeters: remainingMeters,
        etaSeconds,
        etaMinutes: Math.max(0, Math.round(etaSeconds / 60)),
      });
    }

    return etas;
  }
}

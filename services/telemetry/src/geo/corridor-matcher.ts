import {
  SEED_CORRIDORS,
  SEED_STOPS,
  type Corridor,
  type HubStop,
} from "@jammu/contracts";
import type { LiveVehicleState } from "../types.js";

const EARTH_RADIUS_METERS = 6_371_000;
const DEG_TO_RAD = Math.PI / 180;

export interface DeadZoneSegment {
  corridorId: string;
  name: string;
  startMeters: number;
  endMeters: number;
}

export interface CorridorPolyline {
  corridor: Corridor;
  stops: HubStop[];
  stopDistancesMeters: number[];
  segmentLengthsMeters: number[];
  totalLengthMeters: number;
}

export interface MapMatchResult {
  corridorId: string;
  snappedLat: number;
  snappedLon: number;
  distanceAlongCorridorMeters: number;
  distanceToCorridorMeters: number;
  segmentIndex: number;
  lastPassedStopId: string;
  nextStopId: string | null;
}

export interface DeadReckoningResult {
  state: LiveVehicleState;
  isDeadReckoned: boolean;
  expired: boolean;
}

export const DEFAULT_DEAD_ZONES: DeadZoneSegment[] = [
  {
    corridorId: "corr-jnp-bkc",
    name: "Janipur–High Court Ridge Shadow",
    startMeters: 900,
    endMeters: 2100,
  },
  {
    corridorId: "corr-tlt-jwl",
    name: "Canal Road Culvert Underpass",
    startMeters: 1600,
    endMeters: 2800,
  },
  {
    corridorId: "corr-gdn-rws",
    name: "Satwari–Bahu Flyover Dead Zone",
    startMeters: 1500,
    endMeters: 3100,
  },
];

export function haversineDistanceMeters(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number,
): number {
  const dLat = (lat2 - lat1) * DEG_TO_RAD;
  const dLon = (lon2 - lon1) * DEG_TO_RAD;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1 * DEG_TO_RAD) *
      Math.cos(lat2 * DEG_TO_RAD) *
      Math.sin(dLon / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return EARTH_RADIUS_METERS * c;
}

function buildCorridorMap(
  corridors: Corridor[] = SEED_CORRIDORS,
  stops: HubStop[] = SEED_STOPS,
): Map<string, CorridorPolyline> {
  const map = new Map<string, CorridorPolyline>();

  for (const corridor of corridors) {
    const corridorStops = stops
      .filter((s) => s.corridorId === corridor.id)
      .sort((a, b) => a.sequenceOrder - b.sequenceOrder);

    if (corridorStops.length < 2) {
      continue;
    }

    const stopDistancesMeters: number[] = [0];
    const segmentLengthsMeters: number[] = [];
    let cumulative = 0;

    for (let i = 0; i < corridorStops.length - 1; i++) {
      const a = corridorStops[i]!;
      const b = corridorStops[i + 1]!;
      const segLen = haversineDistanceMeters(
        a.latitude,
        a.longitude,
        b.latitude,
        b.longitude,
      );
      segmentLengthsMeters.push(segLen);
      cumulative += segLen;
      stopDistancesMeters.push(cumulative);
    }

    map.set(corridor.id, {
      corridor,
      stops: corridorStops,
      stopDistancesMeters,
      segmentLengthsMeters,
      totalLengthMeters: cumulative,
    });
  }

  return map;
}

export class CorridorMatcher {
  private readonly corridors: Map<string, CorridorPolyline>;
  private readonly deadZones: DeadZoneSegment[];

  constructor(options?: {
    corridors?: Corridor[];
    stops?: HubStop[];
    deadZones?: DeadZoneSegment[];
  }) {
    this.corridors = buildCorridorMap(
      options?.corridors ?? SEED_CORRIDORS,
      options?.stops ?? SEED_STOPS,
    );
    this.deadZones = options?.deadZones ?? DEFAULT_DEAD_ZONES;
  }

  getCorridor(corridorId: string): CorridorPolyline | undefined {
    return this.corridors.get(corridorId);
  }

  getStopIndexByDistance(
    polyline: CorridorPolyline,
    distanceMeters: number,
  ): { segmentIndex: number; lastPassedStopId: string; nextStopId: string | null } {
    const clamped = Math.max(0, Math.min(distanceMeters, polyline.totalLengthMeters));
    const { stops, stopDistancesMeters } = polyline;

    if (clamped >= polyline.totalLengthMeters - 1e-3) {
      const lastIdx = stops.length - 1;
      return {
        segmentIndex: Math.max(0, lastIdx - 1),
        lastPassedStopId: stops[lastIdx]!.id,
        nextStopId: null,
      };
    }

    for (let i = 0; i < stops.length - 1; i++) {
      const nextDist = stopDistancesMeters[i + 1]!;
      if (clamped < nextDist) {
        return {
          segmentIndex: i,
          lastPassedStopId: stops[i]!.id,
          nextStopId: stops[i + 1]!.id,
        };
      }
    }

    const lastIdx = stops.length - 1;
    return {
      segmentIndex: Math.max(0, lastIdx - 1),
      lastPassedStopId: stops[lastIdx]!.id,
      nextStopId: null,
    };
  }

  snapToCorridor(corridorId: string, lat: number, lon: number): MapMatchResult {
    const polyline = this.corridors.get(corridorId);
    if (!polyline) {
      throw new Error(`Unknown corridor: ${corridorId}`);
    }

    const { stops, stopDistancesMeters, segmentLengthsMeters } = polyline;
    let bestDistanceToCorridor = Number.POSITIVE_INFINITY;
    let bestSnappedLat = stops[0]!.latitude;
    let bestSnappedLon = stops[0]!.longitude;
    let bestDistanceAlong = 0;
    let bestSegmentIndex = 0;

    for (let i = 0; i < stops.length - 1; i++) {
      const a = stops[i]!;
      const b = stops[i + 1]!;
      const midLatRad = ((a.latitude + b.latitude) / 2) * DEG_TO_RAD;
      const metersPerDegLat = 111_132.92;
      const metersPerDegLon = 111_412.84 * Math.cos(midLatRad);

      const ax = 0;
      const ay = 0;
      const bx = (b.longitude - a.longitude) * metersPerDegLon;
      const by = (b.latitude - a.latitude) * metersPerDegLat;
      const px = (lon - a.longitude) * metersPerDegLon;
      const py = (lat - a.latitude) * metersPerDegLat;

      const abLenSq = bx * bx + by * by;
      const t =
        abLenSq > 0
          ? Math.max(0, Math.min(1, ((px - ax) * bx + (py - ay) * by) / abLenSq))
          : 0;

      const projLat = a.latitude + t * (b.latitude - a.latitude);
      const projLon = a.longitude + t * (b.longitude - a.longitude);
      const distToSegment = haversineDistanceMeters(lat, lon, projLat, projLon);

      if (distToSegment < bestDistanceToCorridor) {
        bestDistanceToCorridor = distToSegment;
        bestSnappedLat = projLat;
        bestSnappedLon = projLon;
        bestSegmentIndex = i;
        bestDistanceAlong =
          stopDistancesMeters[i]! + t * segmentLengthsMeters[i]!;
      }
    }

    const stopState = this.getStopIndexByDistance(polyline, bestDistanceAlong);

    return {
      corridorId,
      snappedLat: bestSnappedLat,
      snappedLon: bestSnappedLon,
      distanceAlongCorridorMeters: Math.round(bestDistanceAlong * 100) / 100,
      distanceToCorridorMeters: Math.round(bestDistanceToCorridor * 100) / 100,
      segmentIndex: bestSegmentIndex,
      lastPassedStopId: stopState.lastPassedStopId,
      nextStopId: stopState.nextStopId,
    };
  }

  interpolateAtDistance(
    corridorId: string,
    distanceMeters: number,
  ): {
    lat: number;
    lon: number;
    distanceAlongCorridorMeters: number;
    segmentIndex: number;
    lastPassedStopId: string;
    nextStopId: string | null;
  } {
    const polyline = this.corridors.get(corridorId);
    if (!polyline) {
      throw new Error(`Unknown corridor: ${corridorId}`);
    }

    const clamped = Math.max(0, Math.min(distanceMeters, polyline.totalLengthMeters));
    const { stops, stopDistancesMeters, segmentLengthsMeters } = polyline;
    const stopState = this.getStopIndexByDistance(polyline, clamped);
    const segIdx = stopState.segmentIndex;
    const a = stops[segIdx]!;
    const b = stops[segIdx + 1]!;
    const segLen = segmentLengthsMeters[segIdx] ?? 0;
    const t =
      segLen > 0
        ? Math.max(0, Math.min(1, (clamped - stopDistancesMeters[segIdx]!) / segLen))
        : 0;

    return {
      lat: a.latitude + t * (b.latitude - a.latitude),
      lon: a.longitude + t * (b.longitude - a.longitude),
      distanceAlongCorridorMeters: Math.round(clamped * 100) / 100,
      segmentIndex: segIdx,
      lastPassedStopId: stopState.lastPassedStopId,
      nextStopId: stopState.nextStopId,
    };
  }

  isInsideDeadZone(corridorId: string, distanceMeters: number): boolean {
    return this.deadZones.some(
      (dz) =>
        dz.corridorId === corridorId &&
        distanceMeters >= dz.startMeters &&
        distanceMeters <= dz.endMeters,
    );
  }

  projectDeadReckoning(
    state: LiveVehicleState,
    nowMs: number = Date.now(),
  ): DeadReckoningResult {
    const lastPingMs = Date.parse(state.lastPingAt);
    const elapsedSeconds = Math.max(0, (nowMs - lastPingMs) / 1000);

    if (elapsedSeconds > 120) {
      return { state, isDeadReckoned: false, expired: true };
    }

    if (
      elapsedSeconds < 15 ||
      !this.isInsideDeadZone(state.corridorId, state.distanceAlongCorridorMeters)
    ) {
      return { state, isDeadReckoned: false, expired: false };
    }

    const speedMetersPerSec = Math.max(0, state.speedKmh) / 3.6;
    const projectedDistance =
      state.distanceAlongCorridorMeters + speedMetersPerSec * elapsedSeconds;
    const interpolated = this.interpolateAtDistance(
      state.corridorId,
      projectedDistance,
    );

    return {
      isDeadReckoned: true,
      expired: false,
      state: {
        ...state,
        lat: interpolated.lat,
        lon: interpolated.lon,
        distanceAlongCorridorMeters: interpolated.distanceAlongCorridorMeters,
        segmentIndex: interpolated.segmentIndex,
        lastPassedStopId: interpolated.lastPassedStopId,
        nextStopId: interpolated.nextStopId,
        status: "ESTIMATED",
        updatedAt: new Date(nowMs).toISOString(),
      },
    };
  }
}

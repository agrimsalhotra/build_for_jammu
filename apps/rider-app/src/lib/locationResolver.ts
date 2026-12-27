import type { Corridor, HubStop } from "@jammu/contracts";

export function haversineMeters(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number,
): number {
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function detectRouteFromQr(params: {
  qrLastKnownStopId: string;
  shiftCertCorridorId: string;
  stops: readonly HubStop[];
  corridors: readonly Corridor[];
}): {
  corridorId: string;
  corridor: Corridor | null;
  stop: HubStop | null;
} {
  const matchedStop = params.stops.find((s) => s.id === params.qrLastKnownStopId) ?? null;
  const corridorId = matchedStop?.corridorId ?? params.shiftCertCorridorId;
  const corridor = params.corridors.find((c) => c.id === corridorId) ?? null;
  return {
    corridorId,
    corridor,
    stop: matchedStop,
  };
}

export type GetCurrentPositionFn = () => Promise<{ latitude: number; longitude: number } | null>;

export async function defaultGetCurrentPosition(
  timeoutMs = 1500,
): Promise<{ latitude: number; longitude: number } | null> {
  if (typeof navigator === "undefined" || !("geolocation" in navigator)) {
    return null;
  }
  return new Promise((resolve) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        resolve(null);
      }
    }, timeoutMs);

    try {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          if (!settled) {
            settled = true;
            clearTimeout(timer);
            resolve({
              latitude: pos.coords.latitude,
              longitude: pos.coords.longitude,
            });
          }
        },
        () => {
          if (!settled) {
            settled = true;
            clearTimeout(timer);
            resolve(null);
          }
        },
        { enableHighAccuracy: true, timeout: timeoutMs, maximumAge: 10000 },
      );
    } catch {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        resolve(null);
      }
    }
  });
}

export async function resolveExitLocation(params: {
  corridorId: string;
  fallbackStopId: string;
  stops: readonly HubStop[];
  getCurrentPosition?: GetCurrentPositionFn;
}): Promise<{
  stopId: string;
  stopName: string;
  source: "GPS_SNAPPED" | "QR_HUB";
  coords: { latitude: number; longitude: number } | null;
}> {
  const corridorStops = params.stops.filter((s) => s.corridorId === params.corridorId);
  const getPos = params.getCurrentPosition ?? (() => defaultGetCurrentPosition(1500));
  const coords = await getPos();

  if (coords && corridorStops.length > 0) {
    let nearest = corridorStops[0]!;
    let minDist = Infinity;
    for (const stop of corridorStops) {
      const dist = haversineMeters(coords.latitude, coords.longitude, stop.latitude, stop.longitude);
      if (dist < minDist) {
        minDist = dist;
        nearest = stop;
      }
    }
    // Snap to GPS nearest hub if within 3 km of the corridor
    if (minDist <= 3000) {
      return {
        stopId: nearest.id,
        stopName: nearest.name,
        source: "GPS_SNAPPED",
        coords,
      };
    }
  }

  const fallbackStop = corridorStops.find((s) => s.id === params.fallbackStopId);
  return {
    stopId: params.fallbackStopId,
    stopName: fallbackStop?.name ?? params.fallbackStopId,
    source: "QR_HUB",
    coords,
  };
}

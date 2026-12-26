import { useEffect, useRef, useState } from "react";

export type CrowdLevel = "SEATS_AVAILABLE" | "STANDING" | "PACKED";

export interface TelemetryPingPayload {
  vehicleId: string;
  shiftId: string;
  corridorId: string;
  lat: number;
  lon: number;
  speedKmh: number;
  heading: number;
  timestamp: string;
  manualCrowdLevel: CrowdLevel;
}

export interface SendTelemetryPingOptions {
  endpointUrl: string;
  authToken?: string;
  isOnline: boolean;
  fetchImpl?: typeof fetch;
}

/**
 * Sends a single GPS telemetry ping to /api/telemetry/ping.
 * Silently drops pings when offline or on network failure so QR & cash logging
 * continue uninterrupted inside Jammu tunnel/highway dead zones.
 */
export async function sendTelemetryPing(
  ping: TelemetryPingPayload,
  options: SendTelemetryPingOptions,
): Promise<boolean> {
  if (!options.isOnline) {
    return false;
  }

  const fetchImpl = options.fetchImpl ?? fetch;
  try {
    const res = await fetchImpl(options.endpointUrl, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(options.authToken ? { authorization: `Bearer ${options.authToken}` } : {}),
      },
      body: JSON.stringify(ping),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export interface UseBackgroundTelemetryOptions {
  enabled: boolean;
  isOnline: boolean;
  endpointUrl: string;
  authToken?: string;
  vehicleId: string | null;
  shiftId: string | null;
  corridorId: string | null;
  crowdLevel: CrowdLevel;
  intervalMs?: number;
  getCoordinates?: () => Promise<{
    lat: number;
    lon: number;
    speedKmh?: number;
    heading?: number;
  }>;
  fetchImpl?: typeof fetch;
}

export function useBackgroundTelemetry(options: UseBackgroundTelemetryOptions) {
  const [lastPingSentAt, setLastPingSentAt] = useState<string | null>(null);
  const [droppedWhileOffline, setDroppedWhileOffline] = useState(0);
  const latestRef = useRef(options);
  latestRef.current = options;

  const intervalMs = Math.min(10_000, Math.max(5_000, options.intervalMs ?? 8_000));

  useEffect(() => {
    if (!options.enabled || !options.vehicleId || !options.shiftId || !options.corridorId) {
      return;
    }

    const tick = async () => {
      const cur = latestRef.current;
      if (!cur.enabled || !cur.vehicleId || !cur.shiftId || !cur.corridorId) {
        return;
      }

      if (!cur.isOnline) {
        setDroppedWhileOffline((n) => n + 1);
        return;
      }

      const coords = cur.getCoordinates
        ? await cur.getCoordinates()
        : { lat: 32.7266, lon: 74.857, speedKmh: 24, heading: 180 };

      const timestamp = new Date().toISOString();
      const ok = await sendTelemetryPing(
        {
          vehicleId: cur.vehicleId,
          shiftId: cur.shiftId,
          corridorId: cur.corridorId,
          lat: coords.lat,
          lon: coords.lon,
          speedKmh: coords.speedKmh ?? 0,
          heading: coords.heading ?? 0,
          timestamp,
          manualCrowdLevel: cur.crowdLevel,
        },
        {
          endpointUrl: cur.endpointUrl,
          authToken: cur.authToken,
          isOnline: cur.isOnline,
          fetchImpl: cur.fetchImpl,
        },
      );

      if (ok) {
        setLastPingSentAt(timestamp);
      } else {
        setDroppedWhileOffline((n) => n + 1);
      }
    };

    void tick();
    const timer = setInterval(() => {
      void tick();
    }, intervalMs);

    return () => clearInterval(timer);
  }, [options.enabled, options.vehicleId, options.shiftId, options.corridorId, intervalMs]);

  return { lastPingSentAt, droppedWhileOffline };
}

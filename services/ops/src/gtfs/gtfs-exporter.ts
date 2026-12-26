import {
  SEED_CORRIDORS,
  SEED_STOPS,
  type Corridor,
  type HubStop,
} from "@jammu/contracts";
import {
  GtfsRtFeedMessageSchema,
  type GtfsRtFeedMessage,
} from "../types.js";

// ============================================================================
// Minimal Pure-TS Uncompressed (STORE) PKZIP Archive Builder
// ============================================================================

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let j = 0; j < 8; j++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Buffer): number {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc = CRC32_TABLE[(crc ^ buf[i]!) & 0xff]! ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

export function buildZipArchive(
  files: Array<{ name: string; content: string }>,
): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const file of files) {
    const nameBuf = Buffer.from(file.name, "utf8");
    const dataBuf = Buffer.from(file.content, "utf8");
    const crc = crc32(dataBuf);

    // Local file header (30 bytes + name)
    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4); // version needed
    localHeader.writeUInt16LE(0, 6); // flags
    localHeader.writeUInt16LE(0, 8); // compression: STORE
    localHeader.writeUInt16LE(0, 10); // mod time
    localHeader.writeUInt16LE(0x5421, 12); // mod date
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(dataBuf.length, 18);
    localHeader.writeUInt32LE(dataBuf.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28); // extra len

    localParts.push(localHeader, nameBuf, dataBuf);

    // Central directory header (46 bytes + name)
    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4); // version made by
    centralHeader.writeUInt16LE(20, 6); // version needed
    centralHeader.writeUInt16LE(0, 8); // flags
    centralHeader.writeUInt16LE(0, 10); // compression: STORE
    centralHeader.writeUInt16LE(0, 12); // mod time
    centralHeader.writeUInt16LE(0x5421, 14); // mod date
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(dataBuf.length, 20);
    centralHeader.writeUInt32LE(dataBuf.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30); // extra len
    centralHeader.writeUInt16LE(0, 32); // comment len
    centralHeader.writeUInt16LE(0, 34); // disk number
    centralHeader.writeUInt16LE(0, 36); // internal attrs
    centralHeader.writeUInt32LE(0, 38); // external attrs
    centralHeader.writeUInt32LE(offset, 42);

    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + dataBuf.length;
  }

  const centralDir = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(centralDir.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralDir, eocd]);
}

function csvEscape(value: string | number): string {
  const s = String(value);
  if (s.includes(",") || s.includes('"') || s.includes("\n")) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

function toCsv(headers: string[], rows: Array<Array<string | number>>): string {
  return [
    headers.join(","),
    ...rows.map((row) => row.map(csvEscape).join(",")),
  ].join("\n");
}

export function buildGtfsStaticZip(
  corridors: Corridor[] = SEED_CORRIDORS,
  stops: HubStop[] = SEED_STOPS,
): Buffer {
  const agencyTxt = toCsv(
    ["agency_id", "agency_name", "agency_url", "agency_timezone"],
    [
      [
        "jammu-matador-union",
        "Jammu Matador Transit Union",
        "https://jammu-transit.local",
        "Asia/Kolkata",
      ],
    ],
  );

  const routesTxt = toCsv(
    ["route_id", "agency_id", "route_short_name", "route_long_name", "route_type"],
    corridors.map((c) => [
      c.id,
      "jammu-matador-union",
      c.code,
      c.name,
      3, // GTFS Bus / Matador
    ]),
  );

  const stopsTxt = toCsv(
    ["stop_id", "stop_code", "stop_name", "stop_lat", "stop_lon"],
    stops.map((s) => [s.id, s.code, s.name, s.latitude, s.longitude]),
  );

  const calendarTxt = toCsv(
    [
      "service_id",
      "monday",
      "tuesday",
      "wednesday",
      "thursday",
      "friday",
      "saturday",
      "sunday",
      "start_date",
      "end_date",
    ],
    [["DAILY", 1, 1, 1, 1, 1, 1, 1, "20260101", "20271231"]],
  );

  const tripsTxt = toCsv(
    ["route_id", "service_id", "trip_id", "trip_headsign"],
    corridors.map((c) => [c.id, "DAILY", `${c.id}-trip-01`, c.destinationName]),
  );

  const stopTimeRows: Array<Array<string | number>> = [];
  for (const corridor of corridors) {
    const corridorStops = stops
      .filter((s) => s.corridorId === corridor.id)
      .sort((a, b) => a.sequenceOrder - b.sequenceOrder);
    corridorStops.forEach((stop, idx) => {
      const totalMins = 7 * 60 + idx * 7;
      const hh = String(Math.floor(totalMins / 60)).padStart(2, "0");
      const mm = String(totalMins % 60).padStart(2, "0");
      const timeStr = `${hh}:${mm}:00`;
      stopTimeRows.push([
        `${corridor.id}-trip-01`,
        timeStr,
        timeStr,
        stop.id,
        stop.sequenceOrder,
      ]);
    });
  }

  const stopTimesTxt = toCsv(
    ["trip_id", "arrival_time", "departure_time", "stop_id", "stop_sequence"],
    stopTimeRows,
  );

  const feedInfoTxt = toCsv(
    ["feed_publisher_name", "feed_publisher_url", "feed_lang", "feed_version"],
    [
      [
        "Jammu Matador Transit Companion",
        "https://jammu-transit.local",
        "en",
        "1.0",
      ],
    ],
  );

  return buildZipArchive([
    { name: "agency.txt", content: agencyTxt },
    { name: "routes.txt", content: routesTxt },
    { name: "stops.txt", content: stopsTxt },
    { name: "calendar.txt", content: calendarTxt },
    { name: "trips.txt", content: tripsTxt },
    { name: "stop_times.txt", content: stopTimesTxt },
    { name: "feed_info.txt", content: feedInfoTxt },
  ]);
}

interface TelemetryLiveVehicle {
  vehicleId: string;
  shiftId?: string;
  corridorId: string;
  lat: number;
  lon: number;
  speedKmh?: number;
  heading?: number;
  lastPassedStopId?: string;
  occupancyBadge?: string;
  updatedAt?: string;
}

function mapOccupancyBadge(
  badge?: string,
): "MANY_SEATS_AVAILABLE" | "STANDING_ROOM_ONLY" | "FULL" | "FEW_SEATS_AVAILABLE" {
  switch (badge) {
    case "SEATS_AVAILABLE":
      return "MANY_SEATS_AVAILABLE";
    case "STANDING":
      return "STANDING_ROOM_ONLY";
    case "PACKED":
      return "FULL";
    default:
      return "FEW_SEATS_AVAILABLE";
  }
}

export async function fetchGtfsRtVehiclePositions(
  telemetryBaseUrl: string,
  fetchImpl: typeof fetch = fetch,
): Promise<GtfsRtFeedMessage> {
  const nowEpoch = Math.floor(Date.now() / 1000);
  const entities: GtfsRtFeedMessage["entity"] = [];
  let degraded = false;

  for (const corridor of SEED_CORRIDORS) {
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 1500);
      const res = await fetchImpl(
        `${telemetryBaseUrl.replace(/\/$/, "")}/corridors/${corridor.id}/live`,
        { signal: controller.signal },
      );
      clearTimeout(timeout);

      if (!res.ok) {
        degraded = true;
        continue;
      }

      const body = (await res.json()) as {
        vehicles?: TelemetryLiveVehicle[];
        activeVehicles?: TelemetryLiveVehicle[];
      };
      const vehicles = body.vehicles ?? body.activeVehicles ?? [];
      for (const v of vehicles) {
        const ts = v.updatedAt
          ? Math.floor(Date.parse(v.updatedAt) / 1000)
          : nowEpoch;
        entities.push({
          id: `veh-${v.vehicleId}`,
          vehicle: {
            trip: {
              trip_id: v.shiftId ?? `${corridor.id}-live`,
              route_id: v.corridorId || corridor.id,
            },
            vehicle: {
              id: v.vehicleId,
              label: v.vehicleId,
            },
            position: {
              latitude: v.lat,
              longitude: v.lon,
              bearing: v.heading,
              speed:
                v.speedKmh !== undefined
                  ? Number((v.speedKmh / 3.6).toFixed(2))
                  : undefined,
            },
            stop_id: v.lastPassedStopId,
            current_status: "IN_TRANSIT_TO",
            timestamp: Number.isFinite(ts) ? ts : nowEpoch,
            occupancy_status: mapOccupancyBadge(v.occupancyBadge),
          },
        });
      }
    } catch {
      degraded = true;
    }
  }

  return GtfsRtFeedMessageSchema.parse({
    header: {
      gtfs_realtime_version: "2.0",
      incrementality: "FULL_DATASET",
      timestamp: nowEpoch,
    },
    entity: entities,
    ...(degraded ? { degraded: true } : {}),
  });
}

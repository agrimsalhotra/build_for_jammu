import { pgSchema, uuid, text, integer, timestamp, jsonb, index } from "drizzle-orm/pg-core";

export const telemetrySchema = pgSchema("telemetry");

export interface ArchivedBreadcrumb {
  lat: number;
  lon: number;
  speedKmh: number;
  heading: number;
  distanceAlongCorridorMeters: number;
  status: "LIVE" | "ESTIMATED";
  recordedAt: string;
}

export const vehicleTracks = telemetrySchema.table(
  "vehicle_tracks",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    vehicleId: text("vehicle_id").notNull(),
    shiftId: uuid("shift_id").notNull(),
    corridorId: text("corridor_id").notNull(),
    bucketStart: timestamp("bucket_start", { withTimezone: true }).notNull(),
    bucketEnd: timestamp("bucket_end", { withTimezone: true }).notNull(),
    pointCount: integer("point_count").notNull(),
    breadcrumbs: jsonb("breadcrumbs").$type<ArchivedBreadcrumb[]>().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("idx_vehicle_tracks_vehicle_bucket").on(table.vehicleId, table.bucketStart),
    index("idx_vehicle_tracks_corridor_bucket").on(table.corridorId, table.bucketStart),
  ],
);

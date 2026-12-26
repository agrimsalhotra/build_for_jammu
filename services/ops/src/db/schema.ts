import {
  boolean,
  integer,
  pgSchema,
  primaryKey,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";

export const opsSchema = pgSchema("ops");

export const processedEvents = opsSchema.table("processed_events", {
  eventId: uuid("event_id").primaryKey(),
  eventType: text("event_type").notNull(),
  processedAt: timestamp("processed_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const shiftSummaries = opsSchema.table("shift_summaries", {
  shiftId: uuid("shift_id").primaryKey(),
  vehicleId: text("vehicle_id").notNull(),
  corridorId: text("corridor_id").notNull(),
  driverId: text("driver_id").notNull(),
  conductorId: text("conductor_id").notNull(),
  status: text("status").notNull().default("ACTIVE"),
  startedAt: timestamp("started_at", { withTimezone: true }).notNull(),
  endedAt: timestamp("ended_at", { withTimezone: true }),
  tripCount: integer("trip_count").notNull().default(0),
  completedTripCount: integer("completed_trip_count").notNull().default(0),
  missedTapOuts: integer("missed_tap_outs").notNull().default(0),
  digitalPassengers: integer("digital_passengers").notNull().default(0),
  digitalRevenuePaise: integer("digital_revenue_paise").notNull().default(0),
  cashTicketCount: integer("cash_ticket_count").notNull().default(0),
  cashPassengers: integer("cash_passengers").notNull().default(0),
  cashRevenuePaise: integer("cash_revenue_paise").notNull().default(0),
  anomalyFlag: boolean("anomaly_flag").notNull().default(false),
  anomalyReason: text("anomaly_reason"),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const corridorDemandHourly = opsSchema.table(
  "corridor_demand_hourly",
  {
    corridorId: text("corridor_id").notNull(),
    stopId: text("stop_id").notNull(),
    hourBucketIso: text("hour_bucket_iso").notNull(),
    boardingsCount: integer("boardings_count").notNull().default(0),
    alightingsCount: integer("alightings_count").notNull().default(0),
    fallbackCount: integer("fallback_count").notNull().default(0),
    cashBoardingsCount: integer("cash_boardings_count").notNull().default(0),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    primaryKey({
      columns: [table.corridorId, table.stopId, table.hourBucketIso],
    }),
  ],
);

export const vehicleCompliance = opsSchema.table("vehicle_compliance", {
  vehicleId: text("vehicle_id").primaryKey(),
  registrationNumber: text("registration_number").notNull(),
  corridorId: text("corridor_id").notNull(),
  driverId: text("driver_id").notNull(),
  conductorId: text("conductor_id").notNull(),
  fitnessExpiry: timestamp("fitness_expiry", { withTimezone: true }).notNull(),
  insuranceExpiry: timestamp("insurance_expiry", {
    withTimezone: true,
  }).notNull(),
  routePermitExpiry: timestamp("route_permit_expiry", {
    withTimezone: true,
  }).notNull(),
  crewKycExpiry: timestamp("crew_kyc_expiry", { withTimezone: true }).notNull(),
  notes: text("notes"),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const disputes = opsSchema.table("disputes", {
  disputeId: uuid("dispute_id").primaryKey(),
  tripId: uuid("trip_id").notNull(),
  passengerId: text("passenger_id").notNull(),
  claimedFarePaise: integer("claimed_fare_paise").notNull(),
  chargedFarePaise: integer("charged_fare_paise").notNull(),
  reason: text("reason").notNull(),
  status: text("status").notNull().default("OPEN"),
  refundPaise: integer("refund_paise").notNull().default(0),
  resolutionNotes: text("resolution_notes"),
  resolvedBy: text("resolved_by"),
  openedAt: timestamp("opened_at", { withTimezone: true }).notNull(),
  resolvedAt: timestamp("resolved_at", { withTimezone: true }),
});

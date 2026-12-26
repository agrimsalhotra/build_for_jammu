import {
  integer,
  jsonb,
  pgSchema,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";
import type { ShiftCertificate } from "@jammu/contracts";

export const ticketingSchema = pgSchema("ticketing");

export const shiftsTable = ticketingSchema.table("shifts", {
  id: uuid("id").primaryKey(),
  vehicleId: text("vehicle_id").notNull(),
  corridorId: text("corridor_id").notNull(),
  driverId: text("driver_id").notNull(),
  conductorId: text("conductor_id").notNull(),
  crewPubKeyId: text("crew_pub_key_id").notNull(),
  crewPublicKey: text("crew_public_key").notNull(),
  shiftCert: jsonb("shift_cert").$type<ShiftCertificate>().notNull(),
  status: text("status").$type<"ACTIVE" | "ENDED" | "SUSPENDED">().notNull(),
  startedAt: timestamp("started_at", { withTimezone: true }).notNull(),
  endedAt: timestamp("ended_at", { withTimezone: true }),
});

export type TripStatus =
  | "BOARDED"
  | "ALIGHTED"
  | "SETTLED"
  | "TIMEOUT_FALLBACK"
  | "DISPUTED"
  | "RESOLVED";

export const tripsTable = ticketingSchema.table("trips", {
  id: uuid("id").primaryKey(),
  passengerId: text("passenger_id").notNull(),
  vehicleId: text("vehicle_id").notNull(),
  shiftId: uuid("shift_id").notNull(),
  corridorId: text("corridor_id").notNull(),
  originStopId: text("origin_stop_id").notNull(),
  destinationStopId: text("destination_stop_id"),
  passengerCount: integer("passenger_count").notNull(),
  alightedCount: integer("alighted_count").notNull().default(0),
  ruleVersionId: text("rule_version_id").notNull(),
  maxHoldPaise: integer("max_hold_paise").notNull(),
  finalFarePaise: integer("final_fare_paise"),
  status: text("status").$type<TripStatus>().notNull(),
  fallbackReason: text("fallback_reason"),
  timeoutJobId: text("timeout_job_id"),
  boardedAt: timestamp("boarded_at", { withTimezone: true }).notNull(),
  alightedAt: timestamp("alighted_at", { withTimezone: true }),
  closedAt: timestamp("closed_at", { withTimezone: true }),
});

export const processedEventsTable = ticketingSchema.table("processed_events", {
  eventId: uuid("event_id").primaryKey(),
  deviceId: text("device_id").notNull(),
  seqNum: integer("seq_num").notNull(),
  type: text("type").notNull(),
  status: text("status").$type<"ACCEPTED" | "REJECTED">().notNull(),
  reason: text("reason"),
  result: jsonb("result").$type<Record<string, unknown>>(),
  processedAt: timestamp("processed_at", { withTimezone: true }).notNull(),
});

export const cashFareLogsTable = ticketingSchema.table("cash_fare_logs", {
  id: uuid("id").primaryKey(),
  shiftId: uuid("shift_id").notNull(),
  vehicleId: text("vehicle_id").notNull(),
  corridorId: text("corridor_id").notNull(),
  conductorId: text("conductor_id").notNull(),
  originStopId: text("origin_stop_id").notNull(),
  destinationStopId: text("destination_stop_id").notNull(),
  passengerCount: integer("passenger_count").notNull(),
  farePaise: integer("fare_paise").notNull(),
  ruleVersionId: text("rule_version_id").notNull(),
  loggedAt: timestamp("logged_at", { withTimezone: true }).notNull(),
});

export const tripDisputesTable = ticketingSchema.table("trip_disputes", {
  id: uuid("id").primaryKey(),
  tripId: uuid("trip_id").notNull(),
  passengerId: text("passenger_id").notNull(),
  claimedFarePaise: integer("claimed_fare_paise").notNull(),
  chargedFarePaise: integer("charged_fare_paise").notNull(),
  reason: text("reason").notNull(),
  gpsProof: jsonb("gps_proof").$type<Record<string, unknown> | null>(),
  status: text("status").$type<"OPEN" | "AUTO_RESOLVED" | "REJECTED">().notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull(),
});

export const pendingTapOutsTable = ticketingSchema.table("pending_tap_outs", {
  tripId: uuid("trip_id").primaryKey(),
  payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
  occurredAt: timestamp("occurred_at", { withTimezone: true }).notNull(),
});

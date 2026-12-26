import { z } from "zod";
import { CONTRACT_VERSION } from "@jammu/contracts";

export const UpsertVehicleComplianceSchema = z.object({
  registrationNumber: z.string().min(1),
  corridorId: z.string().min(1),
  driverId: z.string().min(1),
  conductorId: z.string().min(1),
  fitnessExpiry: z.string().datetime(),
  insuranceExpiry: z.string().datetime(),
  routePermitExpiry: z.string().datetime(),
  crewKycExpiry: z.string().datetime(),
  notes: z.string().optional(),
});
export type UpsertVehicleComplianceInput = z.infer<
  typeof UpsertVehicleComplianceSchema
>;

export const PatchVehicleComplianceSchema =
  UpsertVehicleComplianceSchema.partial();
export type PatchVehicleComplianceInput = z.infer<
  typeof PatchVehicleComplianceSchema
>;

export const ComplianceCheckResponseSchema = z.object({
  vehicleId: z.string().min(1),
  eligibleToStartShift: z.boolean(),
  blockingReasons: z.array(z.string()),
  checkedAt: z.string().datetime(),
});
export type ComplianceCheckResponse = z.infer<
  typeof ComplianceCheckResponseSchema
>;

export const ResolveDisputeRequestSchema = z.object({
  decision: z.enum(["APPROVE", "REJECT"]),
  refundPaise: z.number().int().nonnegative().optional(),
  resolutionNotes: z.string().optional(),
  resolvedBy: z.string().min(1).default("ops-admin"),
  ownerId: z.string().min(1).optional(),
});
export type ResolveDisputeRequest = z.infer<typeof ResolveDisputeRequestSchema>;

export const DisputeResolvedEventSchema = z.object({
  eventId: z.string().uuid(),
  occurredAt: z.string().datetime(),
  schemaVersion: z.literal(CONTRACT_VERSION).default(CONTRACT_VERSION),
  type: z.literal("DisputeResolved"),
  payload: z.object({
    disputeId: z.string().uuid(),
    tripId: z.string().uuid(),
    passengerId: z.string().min(1),
    refundPaise: z.number().int().nonnegative(),
    ownerId: z.string().min(1).optional(),
    idempotencyKey: z.string().min(1),
  }),
});
export type DisputeResolvedEvent = z.infer<typeof DisputeResolvedEventSchema>;

export const GtfsRtOccupancyStatusSchema = z.enum([
  "EMPTY",
  "MANY_SEATS_AVAILABLE",
  "FEW_SEATS_AVAILABLE",
  "STANDING_ROOM_ONLY",
  "CRUSHED_STANDING_ROOM_ONLY",
  "FULL",
]);

export const GtfsRtFeedMessageSchema = z.object({
  header: z.object({
    gtfs_realtime_version: z.literal("2.0"),
    incrementality: z.literal("FULL_DATASET"),
    timestamp: z.number().int().nonnegative(),
  }),
  entity: z.array(
    z.object({
      id: z.string().min(1),
      vehicle: z.object({
        trip: z.object({
          trip_id: z.string().min(1),
          route_id: z.string().min(1),
        }),
        vehicle: z.object({
          id: z.string().min(1),
          label: z.string().min(1),
        }),
        position: z.object({
          latitude: z.number().min(-90).max(90),
          longitude: z.number().min(-180).max(180),
          bearing: z.number().min(0).max(360).optional(),
          speed: z.number().nonnegative().optional(),
        }),
        current_stop_sequence: z.number().int().nonnegative().optional(),
        stop_id: z.string().optional(),
        current_status: z.enum(["INCOMING_AT", "STOPPED_AT", "IN_TRANSIT_TO"]),
        timestamp: z.number().int().nonnegative(),
        occupancy_status: GtfsRtOccupancyStatusSchema.optional(),
      }),
    }),
  ),
  degraded: z.boolean().optional(),
});
export type GtfsRtFeedMessage = z.infer<typeof GtfsRtFeedMessageSchema>;

export interface ShiftSummaryRecord {
  shiftId: string;
  vehicleId: string;
  corridorId: string;
  driverId: string;
  conductorId: string;
  status: string;
  startedAt: string;
  endedAt: string | null;
  tripCount: number;
  completedTripCount: number;
  missedTapOuts: number;
  digitalPassengers: number;
  digitalRevenuePaise: number;
  cashTicketCount: number;
  cashPassengers: number;
  cashRevenuePaise: number;
  anomalyFlag: boolean;
  anomalyReason: string | null;
  updatedAt: string;
}

export interface CorridorDemandHourlyRecord {
  corridorId: string;
  stopId: string;
  hourBucketIso: string;
  boardingsCount: number;
  alightingsCount: number;
  fallbackCount: number;
  cashBoardingsCount: number;
  updatedAt: string;
}

export interface VehicleComplianceRecord {
  vehicleId: string;
  registrationNumber: string;
  corridorId: string;
  driverId: string;
  conductorId: string;
  fitnessExpiry: string;
  insuranceExpiry: string;
  routePermitExpiry: string;
  crewKycExpiry: string;
  notes: string | null;
  updatedAt: string;
}

export interface DisputeRecord {
  disputeId: string;
  tripId: string;
  passengerId: string;
  claimedFarePaise: number;
  chargedFarePaise: number;
  reason: string;
  status: "OPEN" | "APPROVED" | "REJECTED";
  refundPaise: number;
  resolutionNotes: string | null;
  resolvedBy: string | null;
  openedAt: string;
  resolvedAt: string | null;
}

export interface OpsConfig {
  port: number;
  telemetryUrl: string;
  cashVarianceThresholdRatio: number;
  missedTapoutThresholdRatio: number;
}

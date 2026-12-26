import { z } from "zod";
import {
  CorridorSchema,
  FareRuleSnapshotSchema,
  FareSlabRuleSchema,
  HubStopSchema,
  ShiftSchema,
  VehicleSchema,
} from "./domain.js";
import { RotatingQrPayloadSchema, ShiftCertificateSchema, SyncEnvelopeSchema } from "./crypto.js";

// ============================================================================
// Ticketing Service DTOs (Port 4001)
// ============================================================================

export const BoardTripRequestSchema = z.object({
  passengerId: z.string().min(1),
  passengerCount: z.number().int().positive().max(20).default(1),
  qrPayload: RotatingQrPayloadSchema,
  shiftCert: ShiftCertificateSchema,
  scannedAt: z.string().datetime(),
});
export type BoardTripRequest = z.infer<typeof BoardTripRequestSchema>;

export const BoardTripResponseSchema = z.object({
  tripId: z.string().uuid(),
  status: z.literal("BOARDED"),
  originStopId: z.string().min(1),
  corridorId: z.string().min(1),
  ruleVersionId: z.string().min(1),
  maxHoldPaise: z.number().int().nonnegative(),
  boardedAt: z.string().datetime(),
});
export type BoardTripResponse = z.infer<typeof BoardTripResponseSchema>;

export const AlightTripRequestSchema = z.object({
  tripId: z.string().uuid(),
  passengerId: z.string().min(1),
  qrPayload: RotatingQrPayloadSchema,
  shiftCert: ShiftCertificateSchema,
  scannedAt: z.string().datetime(),
});
export type AlightTripRequest = z.infer<typeof AlightTripRequestSchema>;

export const AlightTripResponseSchema = z.object({
  tripId: z.string().uuid(),
  status: z.literal("ALIGHTED"),
  originStopId: z.string().min(1),
  destinationStopId: z.string().min(1),
  stopsTraveled: z.number().int().nonnegative(),
  finalFarePaise: z.number().int().nonnegative(),
  alightedAt: z.string().datetime(),
});
export type AlightTripResponse = z.infer<typeof AlightTripResponseSchema>;

export const FallbackCloseTripRequestSchema = z.object({
  tripId: z.string().uuid(),
  reason: z.enum(["TIMEOUT", "SHIFT_ENDED", "NO_ALIGHT_SCAN"]),
});
export type FallbackCloseTripRequest = z.infer<typeof FallbackCloseTripRequestSchema>;

export const FallbackCloseTripResponseSchema = z.object({
  tripId: z.string().uuid(),
  status: z.literal("FALLBACK_CLOSED"),
  fallbackFarePaise: z.number().int().nonnegative(),
  closedAt: z.string().datetime(),
});
export type FallbackCloseTripResponse = z.infer<typeof FallbackCloseTripResponseSchema>;

export const LogCashFareRequestSchema = z.object({
  shiftId: z.string().uuid(),
  vehicleId: z.string().min(1),
  corridorId: z.string().min(1),
  conductorId: z.string().min(1),
  originStopId: z.string().min(1),
  destinationStopId: z.string().min(1),
  passengerCount: z.number().int().positive().max(20).default(1),
  ruleVersionId: z.string().min(1),
});
export type LogCashFareRequest = z.infer<typeof LogCashFareRequestSchema>;

export const LogCashFareResponseSchema = z.object({
  cashTicketId: z.string().uuid(),
  farePaise: z.number().int().nonnegative(),
  loggedAt: z.string().datetime(),
});
export type LogCashFareResponse = z.infer<typeof LogCashFareResponseSchema>;

export const SyncBatchRequestSchema = z.object({
  deviceId: z.string().min(1),
  envelopes: z.array(SyncEnvelopeSchema).min(1).max(200),
});
export type SyncBatchRequest = z.infer<typeof SyncBatchRequestSchema>;

export const SyncBatchResponseSchema = z.object({
  acceptedEventIds: z.array(z.string().uuid()),
  rejectedEvents: z.array(
    z.object({
      eventId: z.string().uuid(),
      reason: z.string().min(1),
    }),
  ),
  lastAckedSeqNum: z.number().int().nonnegative(),
});
export type SyncBatchResponse = z.infer<typeof SyncBatchResponseSchema>;

// ============================================================================
// Telemetry & Shift Service DTOs (Port 4002)
// ============================================================================

export const IngestGpsPingRequestSchema = z.object({
  vehicleId: z.string().min(1),
  shiftId: z.string().uuid(),
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  speedKmh: z.number().nonnegative().optional(),
  headingDeg: z.number().min(0).max(360).optional(),
  recordedAt: z.string().datetime(),
});
export type IngestGpsPingRequest = z.infer<typeof IngestGpsPingRequestSchema>;

export const IngestGpsPingResponseSchema = z.object({
  accepted: z.boolean(),
  matchedStopId: z.string().nullable(),
  distanceToStopMeters: z.number().nonnegative().nullable(),
});
export type IngestGpsPingResponse = z.infer<typeof IngestGpsPingResponseSchema>;

export const VehicleLocationResponseSchema = z.object({
  vehicleId: z.string().min(1),
  shiftId: z.string().uuid().nullable(),
  corridorId: z.string().min(1),
  latitude: z.number(),
  longitude: z.number(),
  lastKnownStopId: z.string().nullable(),
  updatedAt: z.string().datetime(),
});
export type VehicleLocationResponse = z.infer<typeof VehicleLocationResponseSchema>;

export const StartShiftRequestSchema = z.object({
  vehicleId: z.string().min(1),
  corridorId: z.string().min(1),
  driverId: z.string().min(1),
  conductorId: z.string().min(1),
  crewPublicKey: z.string().min(1),
});
export type StartShiftRequest = z.infer<typeof StartShiftRequestSchema>;

export const StartShiftResponseSchema = z.object({
  shift: ShiftSchema,
  shiftCert: ShiftCertificateSchema,
});
export type StartShiftResponse = z.infer<typeof StartShiftResponseSchema>;

export const EndShiftRequestSchema = z.object({
  shiftId: z.string().uuid(),
  endedBy: z.string().min(1),
});
export type EndShiftRequest = z.infer<typeof EndShiftRequestSchema>;

export const EndShiftResponseSchema = z.object({
  shift: ShiftSchema,
});
export type EndShiftResponse = z.infer<typeof EndShiftResponseSchema>;

// ============================================================================
// Ledger Service DTOs (Port 4003)
// ============================================================================

export const HoldFundsRequestSchema = z.object({
  tripId: z.string().uuid(),
  passengerId: z.string().min(1),
  amountPaise: z.number().int().nonnegative(),
  idempotencyKey: z.string().min(1),
});
export type HoldFundsRequest = z.infer<typeof HoldFundsRequestSchema>;

export const HoldFundsResponseSchema = z.object({
  holdId: z.string().uuid(),
  status: z.enum(["HELD", "INSUFFICIENT_FUNDS"]),
  availableBalancePaise: z.number().int().nonnegative(),
});
export type HoldFundsResponse = z.infer<typeof HoldFundsResponseSchema>;

export const CaptureFundsRequestSchema = z.object({
  holdId: z.string().uuid(),
  tripId: z.string().uuid(),
  captureAmountPaise: z.number().int().nonnegative(),
  idempotencyKey: z.string().min(1),
});
export type CaptureFundsRequest = z.infer<typeof CaptureFundsRequestSchema>;

export const CaptureFundsResponseSchema = z.object({
  holdId: z.string().uuid(),
  capturedPaise: z.number().int().nonnegative(),
  refundedPaise: z.number().int().nonnegative(),
  status: z.literal("CAPTURED"),
});
export type CaptureFundsResponse = z.infer<typeof CaptureFundsResponseSchema>;

export const WalletBalanceResponseSchema = z.object({
  passengerId: z.string().min(1),
  availablePaise: z.number().int().nonnegative(),
  heldPaise: z.number().int().nonnegative(),
  currency: z.literal("INR"),
});
export type WalletBalanceResponse = z.infer<typeof WalletBalanceResponseSchema>;

export const OpenDisputeRequestSchema = z.object({
  tripId: z.string().uuid(),
  passengerId: z.string().min(1),
  claimedFarePaise: z.number().int().nonnegative(),
  reason: z.string().min(1),
});
export type OpenDisputeRequest = z.infer<typeof OpenDisputeRequestSchema>;

export const OpenDisputeResponseSchema = z.object({
  disputeId: z.string().uuid(),
  status: z.enum(["OPEN", "AUTO_RESOLVED", "REJECTED"]),
});
export type OpenDisputeResponse = z.infer<typeof OpenDisputeResponseSchema>;

// ============================================================================
// Ops Service DTOs (Port 4004)
// ============================================================================

export const GetCorridorCatalogResponseSchema = z.object({
  corridors: z.array(CorridorSchema),
  stops: z.array(HubStopSchema),
  fareSnapshots: z.array(FareRuleSnapshotSchema),
});
export type GetCorridorCatalogResponse = z.infer<typeof GetCorridorCatalogResponseSchema>;

export const PublishFareRuleSnapshotRequestSchema = z.object({
  corridorId: z.string().min(1),
  ruleVersionId: z.string().min(1),
  effectiveFrom: z.string().datetime(),
  slabs: z.array(FareSlabRuleSchema).min(1),
});
export type PublishFareRuleSnapshotRequest = z.infer<typeof PublishFareRuleSnapshotRequestSchema>;

export const ListVehiclesResponseSchema = z.object({
  vehicles: z.array(VehicleSchema),
});
export type ListVehiclesResponse = z.infer<typeof ListVehiclesResponseSchema>;

export const ShiftReconciliationResponseSchema = z.object({
  shiftId: z.string().uuid(),
  vehicleId: z.string().min(1),
  digitalTripsCount: z.number().int().nonnegative(),
  digitalTotalPaise: z.number().int().nonnegative(),
  cashTicketsCount: z.number().int().nonnegative(),
  cashTotalPaise: z.number().int().nonnegative(),
  discrepancyPaise: z.number().int(),
});
export type ShiftReconciliationResponse = z.infer<typeof ShiftReconciliationResponseSchema>;

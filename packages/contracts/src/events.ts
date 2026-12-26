import { z } from "zod";
import { CONTRACT_VERSION } from "./domain.js";

export const STREAM_NAMES = {
  TICKETING: "jammu:stream:ticketing",
  TELEMETRY: "jammu:stream:telemetry",
  LEDGER: "jammu:stream:ledger",
  OPS: "jammu:stream:ops",
} as const;

export type StreamName = (typeof STREAM_NAMES)[keyof typeof STREAM_NAMES];

const BaseEventSchema = z.object({
  eventId: z.string().uuid(),
  occurredAt: z.string().datetime(),
  schemaVersion: z.literal(CONTRACT_VERSION).default(CONTRACT_VERSION),
});

export const TripBoardedEventSchema = BaseEventSchema.extend({
  type: z.literal("TripBoarded"),
  payload: z.object({
    tripId: z.string().uuid(),
    passengerId: z.string().min(1),
    vehicleId: z.string().min(1),
    shiftId: z.string().uuid(),
    corridorId: z.string().min(1),
    originStopId: z.string().min(1),
    passengerCount: z.number().int().positive(),
    ruleVersionId: z.string().min(1),
    maxHoldPaise: z.number().int().nonnegative(),
  }),
});
export type TripBoardedEvent = z.infer<typeof TripBoardedEventSchema>;

export const TripAlightedEventSchema = BaseEventSchema.extend({
  type: z.literal("TripAlighted"),
  payload: z.object({
    tripId: z.string().uuid(),
    passengerId: z.string().min(1),
    vehicleId: z.string().min(1),
    shiftId: z.string().uuid(),
    corridorId: z.string().min(1),
    originStopId: z.string().min(1),
    destinationStopId: z.string().min(1),
    passengerCount: z.number().int().positive(),
    finalFarePaise: z.number().int().nonnegative(),
    ruleVersionId: z.string().min(1),
  }),
});
export type TripAlightedEvent = z.infer<typeof TripAlightedEventSchema>;

export const TripFallbackClosedEventSchema = BaseEventSchema.extend({
  type: z.literal("TripFallbackClosed"),
  payload: z.object({
    tripId: z.string().uuid(),
    passengerId: z.string().min(1),
    vehicleId: z.string().min(1),
    shiftId: z.string().uuid(),
    corridorId: z.string().min(1),
    originStopId: z.string().min(1),
    passengerCount: z.number().int().positive(),
    fallbackFarePaise: z.number().int().nonnegative(),
    reason: z.enum(["TIMEOUT", "SHIFT_ENDED", "NO_ALIGHT_SCAN"]),
    ruleVersionId: z.string().min(1),
  }),
});
export type TripFallbackClosedEvent = z.infer<typeof TripFallbackClosedEventSchema>;

export const CashFareLoggedEventSchema = BaseEventSchema.extend({
  type: z.literal("CashFareLogged"),
  payload: z.object({
    cashTicketId: z.string().uuid(),
    shiftId: z.string().uuid(),
    vehicleId: z.string().min(1),
    corridorId: z.string().min(1),
    conductorId: z.string().min(1),
    originStopId: z.string().min(1),
    destinationStopId: z.string().min(1),
    passengerCount: z.number().int().positive(),
    farePaise: z.number().int().nonnegative(),
    ruleVersionId: z.string().min(1),
  }),
});
export type CashFareLoggedEvent = z.infer<typeof CashFareLoggedEventSchema>;

export const ShiftStartedEventSchema = BaseEventSchema.extend({
  type: z.literal("ShiftStarted"),
  payload: z.object({
    shiftId: z.string().uuid(),
    vehicleId: z.string().min(1),
    corridorId: z.string().min(1),
    driverId: z.string().min(1),
    conductorId: z.string().min(1),
    crewPubKeyId: z.string().min(1),
  }),
});
export type ShiftStartedEvent = z.infer<typeof ShiftStartedEventSchema>;

export const ShiftEndedEventSchema = BaseEventSchema.extend({
  type: z.literal("ShiftEnded"),
  payload: z.object({
    shiftId: z.string().uuid(),
    vehicleId: z.string().min(1),
    corridorId: z.string().min(1),
    endedBy: z.string().min(1),
    totalCashPaise: z.number().int().nonnegative(),
    totalDigitalPaise: z.number().int().nonnegative(),
  }),
});
export type ShiftEndedEvent = z.infer<typeof ShiftEndedEventSchema>;

export const LedgerHoldRequestedEventSchema = BaseEventSchema.extend({
  type: z.literal("LedgerHoldRequested"),
  payload: z.object({
    holdId: z.string().uuid(),
    tripId: z.string().uuid(),
    passengerId: z.string().min(1),
    amountPaise: z.number().int().nonnegative(),
    idempotencyKey: z.string().min(1),
  }),
});
export type LedgerHoldRequestedEvent = z.infer<typeof LedgerHoldRequestedEventSchema>;

export const LedgerCaptureRequestedEventSchema = BaseEventSchema.extend({
  type: z.literal("LedgerCaptureRequested"),
  payload: z.object({
    holdId: z.string().uuid(),
    tripId: z.string().uuid(),
    passengerId: z.string().min(1),
    vehicleId: z.string().min(1),
    shiftId: z.string().uuid(),
    captureAmountPaise: z.number().int().nonnegative(),
    idempotencyKey: z.string().min(1),
  }),
});
export type LedgerCaptureRequestedEvent = z.infer<typeof LedgerCaptureRequestedEventSchema>;

export const DisputeOpenedEventSchema = BaseEventSchema.extend({
  type: z.literal("DisputeOpened"),
  payload: z.object({
    disputeId: z.string().uuid(),
    tripId: z.string().uuid(),
    passengerId: z.string().min(1),
    claimedFarePaise: z.number().int().nonnegative(),
    chargedFarePaise: z.number().int().nonnegative(),
    reason: z.string().min(1),
  }),
});
export type DisputeOpenedEvent = z.infer<typeof DisputeOpenedEventSchema>;

export const DomainEventSchema = z.discriminatedUnion("type", [
  TripBoardedEventSchema,
  TripAlightedEventSchema,
  TripFallbackClosedEventSchema,
  CashFareLoggedEventSchema,
  ShiftStartedEventSchema,
  ShiftEndedEventSchema,
  LedgerHoldRequestedEventSchema,
  LedgerCaptureRequestedEventSchema,
  DisputeOpenedEventSchema,
]);
export type DomainEvent = z.infer<typeof DomainEventSchema>;
export type DomainEventType = DomainEvent["type"];

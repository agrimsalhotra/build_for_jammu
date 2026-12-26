import { z } from "zod";

export const CONTRACT_VERSION = "1.0" as const;

export const CorridorSchema = z.object({
  id: z.string().min(1),
  code: z.string().min(1),
  name: z.string().min(1),
  originName: z.string().min(1),
  destinationName: z.string().min(1),
  isActive: z.boolean().default(true),
  schemaVersion: z.literal(CONTRACT_VERSION).default(CONTRACT_VERSION),
});
export type Corridor = z.infer<typeof CorridorSchema>;

export const HubStopSchema = z.object({
  id: z.string().min(1),
  corridorId: z.string().min(1),
  code: z.string().min(1),
  name: z.string().min(1),
  sequenceOrder: z.number().int().nonnegative(),
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  isMajorHub: z.boolean().default(false),
  schemaVersion: z.literal(CONTRACT_VERSION).default(CONTRACT_VERSION),
});
export type HubStop = z.infer<typeof HubStopSchema>;

export const FareSlabRuleSchema = z.object({
  id: z.string().min(1),
  corridorId: z.string().min(1),
  ruleVersionId: z.string().min(1),
  effectiveFrom: z.string().datetime(),
  effectiveTo: z.string().datetime().nullable().optional(),
  minStops: z.number().int().nonnegative(),
  maxStops: z.number().int().positive(),
  farePaise: z.number().int().nonnegative(),
  schemaVersion: z.literal(CONTRACT_VERSION).default(CONTRACT_VERSION),
});
export type FareSlabRule = z.infer<typeof FareSlabRuleSchema>;

export const FareRuleSnapshotSchema = z.object({
  ruleVersionId: z.string().min(1),
  corridorId: z.string().min(1),
  effectiveFrom: z.string().datetime(),
  stops: z.array(HubStopSchema).min(2),
  slabs: z.array(FareSlabRuleSchema).min(1),
  schemaVersion: z.literal(CONTRACT_VERSION).default(CONTRACT_VERSION),
});
export type FareRuleSnapshot = z.infer<typeof FareRuleSnapshotSchema>;

export const VehicleSchema = z.object({
  id: z.string().min(1),
  registrationNumber: z.string().min(1),
  corridorId: z.string().min(1),
  capacity: z.number().int().positive(),
  deviceId: z.string().min(1),
  isActive: z.boolean().default(true),
  schemaVersion: z.literal(CONTRACT_VERSION).default(CONTRACT_VERSION),
});
export type Vehicle = z.infer<typeof VehicleSchema>;

export const ShiftStatusSchema = z.enum(["ACTIVE", "ENDED", "SUSPENDED"]);
export type ShiftStatus = z.infer<typeof ShiftStatusSchema>;

export const ShiftSchema = z.object({
  id: z.string().uuid(),
  vehicleId: z.string().min(1),
  corridorId: z.string().min(1),
  driverId: z.string().min(1),
  conductorId: z.string().min(1),
  crewPubKeyId: z.string().min(1),
  crewPublicKey: z.string().min(1),
  status: ShiftStatusSchema,
  startedAt: z.string().datetime(),
  endedAt: z.string().datetime().nullable().optional(),
  schemaVersion: z.literal(CONTRACT_VERSION).default(CONTRACT_VERSION),
});
export type Shift = z.infer<typeof ShiftSchema>;

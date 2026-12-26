import { z } from "zod";
import { CONTRACT_VERSION } from "./domain.js";

/**
 * Rotating QR payload generated on the conductor/vehicle device and scanned by passengers.
 */
export const RotatingQrPayloadSchema = z.object({
  vehicleId: z.string().min(1),
  shiftId: z.string().uuid(),
  lastKnownStopId: z.string().min(1),
  timestamp: z.number().int().positive(),
  nonce: z.string().min(8),
  crewPubKeyId: z.string().min(1),
  signature: z.string().min(1),
});
export type RotatingQrPayload = z.infer<typeof RotatingQrPayloadSchema>;

/**
 * Backend-signed certificate binding a crew shift ephemeral Ed25519 public key to a shift & vehicle.
 */
export const ShiftCertificateSchema = z.object({
  shiftId: z.string().uuid(),
  vehicleId: z.string().min(1),
  corridorId: z.string().min(1),
  crewPubKeyId: z.string().min(1),
  crewPublicKey: z.string().min(1),
  issuedAt: z.number().int().positive(),
  expiresAt: z.number().int().positive(),
  signature: z.string().min(1),
});
export type ShiftCertificate = z.infer<typeof ShiftCertificateSchema>;

/**
 * Offline-first sync envelope for ordered, signed device events.
 */
export const SyncEnvelopeSchema = z.object({
  eventId: z.string().uuid(),
  deviceId: z.string().min(1),
  seqNum: z.number().int().nonnegative(),
  occurredAt: z.string().datetime(),
  type: z.string().min(1),
  payload: z.record(z.unknown()),
  signature: z.string().min(1),
  schemaVersion: z.literal(CONTRACT_VERSION).default(CONTRACT_VERSION),
});
export type SyncEnvelope = z.infer<typeof SyncEnvelopeSchema>;

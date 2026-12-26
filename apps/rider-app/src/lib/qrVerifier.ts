import {
  RotatingQrPayloadSchema,
  ShiftCertificateSchema,
  type RotatingQrPayload,
  type ShiftCertificate,
} from "@jammu/contracts";
import { verifyRotatingQr, type VerificationResult } from "@jammu/crypto-qr";

export const DEFAULT_MAX_QR_SKEW_SECONDS = 45;

export type QrScanVerificationResult =
  | {
      ok: true;
      qrPayload: RotatingQrPayload;
      shiftCert: ShiftCertificate;
    }
  | {
      ok: false;
      reason: string;
      message: string;
    };

function mapFailureMessage(reason: string): string {
  switch (reason) {
    case "QR_TIMESTAMP_SKEW_EXCEEDED":
      return "QR code expired or looks like an old screenshot. Ask conductor for a fresh QR.";
    case "EXPIRED_SHIFT_CERT":
      return "Conductor shift certificate has expired.";
    case "INVALID_QR_SIGNATURE":
    case "INVALID_SHIFT_CERT_SIGNATURE":
      return "QR signature verification failed. Do not board with an unverified QR.";
    case "SHIFT_ID_MISMATCH":
    case "VEHICLE_ID_MISMATCH":
    case "CREW_KEY_ID_MISMATCH":
      return "QR payload does not match vehicle shift certificate.";
    case "QR_TIMESTAMP_OUTSIDE_SHIFT":
      return "QR timestamp is outside the active shift window.";
    default:
      return `QR verification failed (${reason}).`;
  }
}

export interface VerifyScannedQrOptions {
  rawQrData: string;
  masterPublicKeyHex: string;
  cachedShiftCerts?: Record<string, ShiftCertificate>;
  maxSkewSeconds?: number;
  nowSeconds?: number;
}

/**
 * Parses and cryptographically verifies a scanned conductor rotating QR code
 * completely offline against the cached backend master public key.
 */
export function verifyScannedQrOffline(options: VerifyScannedQrOptions): QrScanVerificationResult {
  const {
    rawQrData,
    masterPublicKeyHex,
    cachedShiftCerts = {},
    maxSkewSeconds = DEFAULT_MAX_QR_SKEW_SECONDS,
    nowSeconds = Math.floor(Date.now() / 1000),
  } = options;

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(rawQrData);
  } catch {
    return {
      ok: false,
      reason: "MALFORMED_QR_JSON",
      message: "Scanned QR is not a valid Jammu Matador boarding code.",
    };
  }

  let qrCandidate: unknown = parsedJson;
  let certCandidate: unknown = null;

  if (
    typeof parsedJson === "object" &&
    parsedJson !== null &&
    "qrPayload" in parsedJson
  ) {
    const wrapped = parsedJson as { qrPayload: unknown; shiftCert?: unknown };
    qrCandidate = wrapped.qrPayload;
    certCandidate = wrapped.shiftCert ?? null;
  }

  const qrResult = RotatingQrPayloadSchema.safeParse(qrCandidate);
  if (!qrResult.success) {
    return {
      ok: false,
      reason: "INVALID_QR_SCHEMA",
      message: "QR code is missing required vehicle or signature fields.",
    };
  }
  const qrPayload = qrResult.data;

  const fallbackCert = cachedShiftCerts[qrPayload.shiftId] ?? null;
  const certResult = ShiftCertificateSchema.safeParse(certCandidate ?? fallbackCert);
  if (!certResult.success) {
    return {
      ok: false,
      reason: "MISSING_SHIFT_CERT",
      message: "No valid shift certificate found for this Matador.",
    };
  }
  const shiftCert = certResult.data;

  const verification: VerificationResult = verifyRotatingQr(
    qrPayload,
    shiftCert,
    masterPublicKeyHex,
    maxSkewSeconds,
    nowSeconds,
  );

  if (!verification.valid) {
    const reason = verification.reason ?? "VERIFICATION_FAILED";
    return {
      ok: false,
      reason,
      message: mapFailureMessage(reason),
    };
  }

  return {
    ok: true,
    qrPayload,
    shiftCert,
  };
}

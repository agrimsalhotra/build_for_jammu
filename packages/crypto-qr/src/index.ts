import * as ed from "@noble/ed25519";
import { sha512 } from "@noble/hashes/sha512";

// Configure synchronous SHA-512 so @noble/ed25519 works identically in
// Node.js, browsers, and React Native (Hermes) without WebCrypto subtle.
ed.etc.sha512Sync = (...messages: Uint8Array[]): Uint8Array => {
  return sha512(ed.etc.concatBytes(...messages));
};

const textEncoder = new TextEncoder();

export interface Ed25519KeyPair {
  privateKey: string;
  publicKey: string;
}

export interface UnsignedShiftCertificate {
  shiftId: string;
  vehicleId: string;
  corridorId: string;
  crewPubKeyId: string;
  crewPublicKey: string;
  issuedAt: number;
  expiresAt: number;
}

export interface ShiftCertificate extends UnsignedShiftCertificate {
  signature: string;
}

export interface UnsignedRotatingQrPayload {
  vehicleId: string;
  shiftId: string;
  lastKnownStopId: string;
  timestamp: number;
  nonce: string;
  crewPubKeyId: string;
}

export interface RotatingQrPayload extends UnsignedRotatingQrPayload {
  signature: string;
}

export type VerificationFailureReason =
  | "INVALID_SKEW_CONFIG"
  | "INVALID_SHIFT_CERT_WINDOW"
  | "EXPIRED_SHIFT_CERT"
  | "INVALID_SHIFT_CERT_SIGNATURE"
  | "SHIFT_ID_MISMATCH"
  | "VEHICLE_ID_MISMATCH"
  | "CREW_KEY_ID_MISMATCH"
  | "QR_TIMESTAMP_SKEW_EXCEEDED"
  | "QR_TIMESTAMP_OUTSIDE_SHIFT"
  | "INVALID_QR_SIGNATURE";

export type VerificationResult =
  | { valid: true }
  | { valid: false; reason: VerificationFailureReason };

function canonicalizeShiftCert(cert: UnsignedShiftCertificate): Uint8Array {
  const canonical = [
    "shiftCert:v1",
    cert.shiftId,
    cert.vehicleId,
    cert.corridorId,
    cert.crewPubKeyId,
    cert.crewPublicKey,
    String(cert.issuedAt),
    String(cert.expiresAt),
  ].join("|");
  return textEncoder.encode(canonical);
}

function canonicalizeQrPayload(payload: UnsignedRotatingQrPayload): Uint8Array {
  const canonical = [
    "qr:v1",
    payload.vehicleId,
    payload.shiftId,
    payload.lastKnownStopId,
    String(payload.timestamp),
    payload.nonce,
    payload.crewPubKeyId,
  ].join("|");
  return textEncoder.encode(canonical);
}

function safeVerifyHex(
  signatureHex: string,
  message: Uint8Array,
  publicKeyHex: string,
): boolean {
  try {
    return ed.verify(signatureHex, message, publicKeyHex);
  } catch {
    return false;
  }
}

/**
 * Generates an Ed25519 keypair encoded as lowercase hex strings.
 */
export function generateKeyPair(): Ed25519KeyPair {
  const privBytes = ed.utils.randomPrivateKey();
  const pubBytes = ed.getPublicKey(privBytes);
  return {
    privateKey: ed.etc.bytesToHex(privBytes),
    publicKey: ed.etc.bytesToHex(pubBytes),
  };
}

/**
 * Signs a shift certificate with the backend master Ed25519 private key.
 */
export function signShiftCertificate(
  claims: UnsignedShiftCertificate,
  masterPrivateKeyHex: string,
): ShiftCertificate {
  const message = canonicalizeShiftCert(claims);
  const sigBytes = ed.sign(message, masterPrivateKeyHex);
  return {
    ...claims,
    signature: ed.etc.bytesToHex(sigBytes),
  };
}

/**
 * Verifies a shift certificate offline against the backend master public key.
 */
export function verifyShiftCertificate(
  shiftCert: ShiftCertificate,
  masterPublicKeyHex: string,
  nowSeconds = Math.floor(Date.now() / 1000),
): VerificationResult {
  if (shiftCert.expiresAt <= shiftCert.issuedAt) {
    return { valid: false, reason: "INVALID_SHIFT_CERT_WINDOW" };
  }
  if (nowSeconds > shiftCert.expiresAt) {
    return { valid: false, reason: "EXPIRED_SHIFT_CERT" };
  }
  const message = canonicalizeShiftCert(shiftCert);
  if (!safeVerifyHex(shiftCert.signature, message, masterPublicKeyHex)) {
    return { valid: false, reason: "INVALID_SHIFT_CERT_SIGNATURE" };
  }
  return { valid: true };
}

/**
 * Signs a rotating QR payload with the conductor/crew shift private key.
 */
export function signRotatingQr(
  payload: UnsignedRotatingQrPayload,
  crewPrivateKeyHex: string,
): RotatingQrPayload {
  const message = canonicalizeQrPayload(payload);
  const sigBytes = ed.sign(message, crewPrivateKeyHex);
  return {
    ...payload,
    signature: ed.etc.bytesToHex(sigBytes),
  };
}

/**
 * Verifies a rotating QR payload offline using the shift certificate, backend
 * master public key, and maximum allowed clock skew in seconds.
 */
export function verifyRotatingQr(
  payload: RotatingQrPayload,
  shiftCert: ShiftCertificate,
  masterPublicKey: string,
  maxSkewSeconds: number,
  nowSeconds = Math.floor(Date.now() / 1000),
): VerificationResult {
  if (!Number.isFinite(maxSkewSeconds) || maxSkewSeconds < 0) {
    return { valid: false, reason: "INVALID_SKEW_CONFIG" };
  }

  const certCheck = verifyShiftCertificate(shiftCert, masterPublicKey, nowSeconds);
  if (!certCheck.valid) {
    return certCheck;
  }

  if (payload.shiftId !== shiftCert.shiftId) {
    return { valid: false, reason: "SHIFT_ID_MISMATCH" };
  }
  if (payload.vehicleId !== shiftCert.vehicleId) {
    return { valid: false, reason: "VEHICLE_ID_MISMATCH" };
  }
  if (payload.crewPubKeyId !== shiftCert.crewPubKeyId) {
    return { valid: false, reason: "CREW_KEY_ID_MISMATCH" };
  }

  if (Math.abs(nowSeconds - payload.timestamp) > maxSkewSeconds) {
    return { valid: false, reason: "QR_TIMESTAMP_SKEW_EXCEEDED" };
  }

  if (payload.timestamp < shiftCert.issuedAt || payload.timestamp > shiftCert.expiresAt) {
    return { valid: false, reason: "QR_TIMESTAMP_OUTSIDE_SHIFT" };
  }

  const message = canonicalizeQrPayload(payload);
  if (!safeVerifyHex(payload.signature, message, shiftCert.crewPublicKey)) {
    return { valid: false, reason: "INVALID_QR_SIGNATURE" };
  }

  return { valid: true };
}

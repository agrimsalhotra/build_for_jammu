import {
  signRotatingQr,
  type RotatingQrPayload,
  type ShiftCertificate,
} from "@jammu/crypto-qr";
import QRCode from "qrcode";

export const QR_ROTATION_SECONDS = 20;

export function generateNonce(length = 12): string {
  const bytes = new Uint8Array(Math.ceil(length / 2));
  if (typeof globalThis.crypto !== "undefined" && globalThis.crypto.getRandomValues) {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0"))
    .join("")
    .slice(0, length);
}

export interface CreateSignedRotatingQrInput {
  shiftCert: ShiftCertificate;
  crewPrivateKey: string;
  lastKnownStopId: string;
  nowSeconds?: number;
  nonce?: string;
}

/**
 * Generates a fresh Ed25519-signed rotating QR payload 100% offline.
 */
export function createSignedRotatingQr(
  input: CreateSignedRotatingQrInput,
): RotatingQrPayload {
  const timestamp = input.nowSeconds ?? Math.floor(Date.now() / 1000);
  const nonce = input.nonce ?? generateNonce(12);

  return signRotatingQr(
    {
      vehicleId: input.shiftCert.vehicleId,
      shiftId: input.shiftCert.shiftId,
      lastKnownStopId: input.lastKnownStopId,
      timestamp,
      nonce,
      crewPubKeyId: input.shiftCert.crewPubKeyId,
    },
    input.crewPrivateKey,
  );
}

export interface QrMatrix {
  size: number;
  modules: boolean[];
}

/**
 * Builds a deterministic 2D boolean QR module matrix for SVG rendering.
 */
export function buildQrMatrix(payload: RotatingQrPayload): QrMatrix {
  const encoded = JSON.stringify(payload);
  const qr = QRCode.create(encoded, { errorCorrectionLevel: "M" });
  const size = qr.modules.size;
  const modules: boolean[] = new Array(size * size);
  for (let i = 0; i < size * size; i++) {
    modules[i] = Boolean(qr.modules.data[i]);
  }
  return { size, modules };
}

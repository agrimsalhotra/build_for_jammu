import { describe, expect, it } from "vitest";
import {
  generateKeyPair,
  signRotatingQr,
  signShiftCertificate,
  verifyRotatingQr,
  verifyShiftCertificate,
} from "./index.js";

describe("@jammu/crypto-qr", () => {
  const masterKeys = generateKeyPair();
  const crewKeys = generateKeyPair();
  const now = 1766750000;

  const shiftCert = signShiftCertificate(
    {
      shiftId: "11111111-1111-4111-8111-111111111111",
      vehicleId: "JK02-AB-1234",
      corridorId: "corr-jnp-bkc",
      crewPubKeyId: "crew-key-1",
      crewPublicKey: crewKeys.publicKey,
      issuedAt: now - 600,
      expiresAt: now + 36000,
    },
    masterKeys.privateKey,
  );

  const validQr = signRotatingQr(
    {
      vehicleId: "JK02-AB-1234",
      shiftId: "11111111-1111-4111-8111-111111111111",
      lastKnownStopId: "stop-jnp-01",
      timestamp: now - 5,
      nonce: "nonce-abc-123",
      crewPubKeyId: "crew-key-1",
    },
    crewKeys.privateKey,
  );

  it("verifies a valid rotating QR offline", () => {
    expect(verifyRotatingQr(validQr, shiftCert, masterKeys.publicKey, 30, now)).toEqual({
      valid: true,
    });
  });

  it("supports default nowSeconds parameter", () => {
    const current = Math.floor(Date.now() / 1000);
    const liveCert = signShiftCertificate(
      {
        shiftId: "11111111-1111-4111-8111-111111111111",
        vehicleId: "JK02-AB-1234",
        corridorId: "corr-jnp-bkc",
        crewPubKeyId: "crew-key-1",
        crewPublicKey: crewKeys.publicKey,
        issuedAt: current - 60,
        expiresAt: current + 3600,
      },
      masterKeys.privateKey,
    );
    const liveQr = signRotatingQr(
      {
        vehicleId: "JK02-AB-1234",
        shiftId: "11111111-1111-4111-8111-111111111111",
        lastKnownStopId: "stop-jnp-01",
        timestamp: current,
        nonce: "nonce-live-1",
        crewPubKeyId: "crew-key-1",
      },
      crewKeys.privateKey,
    );
    expect(verifyShiftCertificate(liveCert, masterKeys.publicKey)).toEqual({ valid: true });
    expect(verifyRotatingQr(liveQr, liveCert, masterKeys.publicKey, 30)).toEqual({ valid: true });
  });

  it("rejects invalid skew config", () => {
    expect(verifyRotatingQr(validQr, shiftCert, masterKeys.publicKey, -1, now)).toEqual({
      valid: false,
      reason: "INVALID_SKEW_CONFIG",
    });
  });

  it("rejects invalid shift certificate window, expiry, and signature", () => {
    expect(
      verifyShiftCertificate(
        { ...shiftCert, expiresAt: shiftCert.issuedAt },
        masterKeys.publicKey,
        now,
      ),
    ).toEqual({ valid: false, reason: "INVALID_SHIFT_CERT_WINDOW" });

    expect(
      verifyRotatingQr(validQr, shiftCert, masterKeys.publicKey, 30, shiftCert.expiresAt + 1),
    ).toEqual({ valid: false, reason: "EXPIRED_SHIFT_CERT" });

    const otherMaster = generateKeyPair();
    expect(
      verifyShiftCertificate(shiftCert, otherMaster.publicKey, now),
    ).toEqual({ valid: false, reason: "INVALID_SHIFT_CERT_SIGNATURE" });

    expect(
      verifyShiftCertificate({ ...shiftCert, signature: "not-hex" }, masterKeys.publicKey, now),
    ).toEqual({ valid: false, reason: "INVALID_SHIFT_CERT_SIGNATURE" });
  });

  it("rejects mismatched shiftId, vehicleId, or crewPubKeyId", () => {
    expect(
      verifyRotatingQr(
        { ...validQr, shiftId: "22222222-2222-4222-8222-222222222222" },
        shiftCert,
        masterKeys.publicKey,
        30,
        now,
      ),
    ).toEqual({ valid: false, reason: "SHIFT_ID_MISMATCH" });

    expect(
      verifyRotatingQr(
        { ...validQr, vehicleId: "JK02-ZZ-9999" },
        shiftCert,
        masterKeys.publicKey,
        30,
        now,
      ),
    ).toEqual({ valid: false, reason: "VEHICLE_ID_MISMATCH" });

    expect(
      verifyRotatingQr(
        { ...validQr, crewPubKeyId: "wrong-key-id" },
        shiftCert,
        masterKeys.publicKey,
        30,
        now,
      ),
    ).toEqual({ valid: false, reason: "CREW_KEY_ID_MISMATCH" });
  });

  it("rejects QR payloads outside skew window or shift window, or with tampered signature", () => {
    expect(
      verifyRotatingQr(validQr, shiftCert, masterKeys.publicKey, 2, now),
    ).toEqual({ valid: false, reason: "QR_TIMESTAMP_SKEW_EXCEEDED" });

    const preShiftQr = signRotatingQr(
      {
        vehicleId: "JK02-AB-1234",
        shiftId: "11111111-1111-4111-8111-111111111111",
        lastKnownStopId: "stop-jnp-01",
        timestamp: shiftCert.issuedAt - 10,
        nonce: "nonce-pre",
        crewPubKeyId: "crew-key-1",
      },
      crewKeys.privateKey,
    );
    expect(
      verifyRotatingQr(preShiftQr, shiftCert, masterKeys.publicKey, 1000, shiftCert.issuedAt),
    ).toEqual({ valid: false, reason: "QR_TIMESTAMP_OUTSIDE_SHIFT" });

    expect(
      verifyRotatingQr(
        { ...validQr, lastKnownStopId: "stop-jnp-06" },
        shiftCert,
        masterKeys.publicKey,
        30,
        now,
      ),
    ).toEqual({ valid: false, reason: "INVALID_QR_SIGNATURE" });
  });
});

import React, { useEffect, useRef, useState } from "react";
import { SEED_CORRIDORS, SEED_STOPS } from "@jammu/contracts/fixtures";
import { generateKeyPair, signRotatingQr, signShiftCertificate } from "@jammu/crypto-qr";

export function useCameraPermissions(): [
  { granted: boolean },
  () => Promise<{ granted: boolean }>,
] {
  return [{ granted: true }, async () => ({ granted: true })];
}

// Dev-only keypair matching main.web.tsx so 1-click browser QR simulation works offline
export const WEB_DEMO_MASTER_KEYS = generateKeyPair();
const WEB_DEMO_CREW_KEYS = generateKeyPair();

export function createDemoQrJson(stopIndex = 0): string {
  const corridor = SEED_CORRIDORS[0]!;
  const stops = SEED_STOPS.filter((s) => s.corridorId === corridor.id).sort(
    (a, b) => a.sequenceOrder - b.sequenceOrder,
  );
  const stop = stops[Math.min(stopIndex, stops.length - 1)]!;
  const nowSec = Math.floor(Date.now() / 1000);
  const shiftId = "11111111-1111-4111-8111-111111111111";

  const shiftCert = signShiftCertificate(
    {
      shiftId,
      vehicleId: "veh-jk02-101",
      corridorId: corridor.id,
      crewPubKeyId: "crew-demo-01",
      crewPublicKey: WEB_DEMO_CREW_KEYS.publicKey,
      issuedAt: nowSec - 60,
      expiresAt: nowSec + 8 * 3600,
    },
    WEB_DEMO_MASTER_KEYS.privateKey,
  );

  const payload = signRotatingQr(
    {
      vehicleId: "veh-jk02-101",
      shiftId,
      lastKnownStopId: stop.id,
      timestamp: nowSec,
      nonce: `web-nonce-${nowSec}`,
      crewPubKeyId: "crew-demo-01",
    },
    WEB_DEMO_CREW_KEYS.privateKey,
  );

  return JSON.stringify({ payload, shiftCert });
}

export const CameraView: React.FC<{
  onBarcodeScanned?: (event: { data: string }) => void;
  onSkip?: () => void;
  style?: unknown;
  barcodeScannerSettings?: unknown;
}> = ({ onBarcodeScanned, onSkip }) => {
  const [cameraOpen, setCameraOpen] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const stopCamera = () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    setCameraOpen(false);
  };

  useEffect(() => {
    return () => {
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((track) => track.stop());
        streamRef.current = null;
      }
    };
  }, []);

  const handleOpenCamera = async () => {
    setCameraError(null);
    if (cameraOpen) {
      stopCamera();
      return;
    }

    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      setCameraError("Camera API is not available in this browser.");
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "environment" },
      });
      streamRef.current = stream;
      setCameraOpen(true);
      requestAnimationFrame(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
        }
      });
    } catch {
      setCameraError("Camera permission denied or no camera device found.");
    }
  };

  return (
    <div
      style={{
        backgroundColor: "#F3F4F6",
        color: "#111827",
        borderRadius: 14,
        padding: 16,
        border: "1px solid #D1D5DB",
        display: "flex",
        flexDirection: "column",
        gap: 12,
      }}
    >
      <div style={{ fontSize: 15, fontWeight: 800, color: "#111827" }}>
        Scan Matador QR
      </div>
      <div style={{ fontSize: 12, color: "#4B5563", lineHeight: "18px" }}>
        Open your device camera to scan the conductor&apos;s QR, or skip for demo.
      </div>

      {cameraOpen ? (
        <video
          ref={videoRef}
          autoPlay
          playsInline
          muted
          style={{
            width: "100%",
            height: 200,
            objectFit: "cover",
            borderRadius: 10,
            backgroundColor: "#020617",
          }}
        />
      ) : null}

      {cameraError ? (
        <div
          style={{
            backgroundColor: "rgba(242, 84, 61, 0.16)",
            border: "1px solid rgba(242, 84, 61, 0.45)",
            color: "#FCA5A5",
            borderRadius: 8,
            padding: "8px 10px",
            fontSize: 12,
            fontWeight: 600,
          }}
        >
          {cameraError}
        </div>
      ) : null}

      <button
        type="button"
        data-testid="web-open-camera-btn"
        onClick={() => void handleOpenCamera()}
        style={{
          width: "100%",
          minHeight: 46,
          backgroundColor: "#E5E7EB",
          color: "#111827",
          border: "1px solid #D1D5DB",
          borderRadius: 12,
          padding: "10px 14px",
          fontSize: 14,
          fontWeight: 700,
          cursor: "pointer",
        }}
      >
        {cameraOpen ? "Close Camera" : "Open Camera"}
      </button>

      <button
        type="button"
        data-testid="web-qr-skip-btn"
        onClick={() => {
          stopCamera();
          if (onSkip) {
            onSkip();
          } else {
            onBarcodeScanned?.({ data: createDemoQrJson(0) });
          }
        }}
        style={{
          width: "100%",
          minHeight: 54,
          backgroundColor: "#F5B400",
          color: "#0C233C",
          border: "none",
          borderRadius: 12,
          padding: "12px 16px",
          fontSize: 16,
          fontWeight: 800,
          cursor: "pointer",
          boxShadow: "0 4px 12px rgba(245, 180, 0, 0.25)",
        }}
      >
        Skip QR Scan →
      </button>
    </div>
  );
};

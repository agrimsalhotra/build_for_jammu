import React, { useState } from "react";
import { StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { CameraView, useCameraPermissions } from "expo-camera";

const TypedCameraView = CameraView as unknown as React.ComponentType<{
  style?: unknown;
  barcodeScannerSettings?: { barcodeTypes: string[] };
  onBarcodeScanned?: (event: { data: string }) => void;
}>;
import type { FareRuleSnapshot, HubStop, ShiftCertificate } from "@jammu/contracts";
import { checkLocalBoardingBalance, computeTapOutEstimate } from "../lib/fareGuardrails.js";
import { verifyScannedQrOffline } from "../lib/qrVerifier.js";
import type { ActiveTrip } from "../lib/walletAndTrips.js";
import { formatRupees, RIDER_THEME } from "../theme.js";

export interface QrScannerFlowProps {
  riderId: string;
  deviceId: string;
  masterPublicKeyHex: string;
  cachedShiftCerts?: Record<string, ShiftCertificate>;
  stops: readonly HubStop[];
  fareSnapshots: readonly FareRuleSnapshot[];
  availablePaise: number;
  groupSize: number;
  activeTrip: ActiveTrip | null;
  onConfirmTapIn: (params: {
    vehicleId: string;
    shiftId: string;
    corridorId: string;
    originStopId: string;
    passengerCount: number;
    heldPaise: number;
    ruleVersionId: string;
    qrSignature: string;
  }) => Promise<void>;
  onConfirmTapOut: (params: {
    tripId: string;
    destinationStopId: string;
    exitingCount: number;
    estimatedFarePaise: number;
    qrSignature: string;
  }) => Promise<void>;
}

export const QrScannerFlow: React.FC<QrScannerFlowProps> = ({
  masterPublicKeyHex,
  cachedShiftCerts,
  stops,
  fareSnapshots,
  availablePaise,
  groupSize,
  activeTrip,
  onConfirmTapIn,
  onConfirmTapOut,
}) => {
  const [permission, requestPermission] = useCameraPermissions();
  const [scannerOpen, setScannerOpen] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [exitingCount, setExitingCount] = useState<number>(activeTrip?.remainingCount ?? 1);

  const handleRawQr = async (rawData: string) => {
    setErrorMessage(null);
    setStatusMessage(null);

    const verified = verifyScannedQrOffline({
      rawQrData: rawData,
      masterPublicKeyHex,
      cachedShiftCerts,
    });

    if (!verified.ok) {
      setErrorMessage(verified.message);
      return;
    }

    const { qrPayload, shiftCert } = verified;

    if (!activeTrip) {
      const balanceCheck = checkLocalBoardingBalance({
        availablePaise,
        corridorId: shiftCert.corridorId,
        originStopId: qrPayload.lastKnownStopId,
        passengerCount: groupSize,
        snapshots: fareSnapshots,
      });

      if (!balanceCheck.allowed) {
        setErrorMessage(balanceCheck.reason ?? "Insufficient wallet balance for boarding.");
        return;
      }

      await onConfirmTapIn({
        vehicleId: qrPayload.vehicleId,
        shiftId: qrPayload.shiftId,
        corridorId: shiftCert.corridorId,
        originStopId: qrPayload.lastKnownStopId,
        passengerCount: groupSize,
        heldPaise: balanceCheck.requiredHoldPaise,
        ruleVersionId: balanceCheck.ruleVersionId,
        qrSignature: qrPayload.signature,
      });
      setScannerOpen(false);
      setStatusMessage(`Boarded ${qrPayload.vehicleId} (${groupSize} rider${groupSize > 1 ? "s" : ""}).`);
      return;
    }

    const countToExit = Math.min(Math.max(1, exitingCount), activeTrip.remainingCount);
    const estimate = computeTapOutEstimate({
      corridorId: activeTrip.corridorId,
      originStopId: activeTrip.originStopId,
      destinationStopId: qrPayload.lastKnownStopId,
      exitingCount: countToExit,
      snapshots: fareSnapshots,
    });

    await onConfirmTapOut({
      tripId: activeTrip.tripId,
      destinationStopId: qrPayload.lastKnownStopId,
      exitingCount: countToExit,
      estimatedFarePaise: estimate.totalFarePaise,
      qrSignature: qrPayload.signature,
    });
    setScannerOpen(false);
    const stopName =
      stops.find((s) => s.id === qrPayload.lastKnownStopId)?.name ?? qrPayload.lastKnownStopId;
    setStatusMessage(
      `Exited ${countToExit} rider(s) at ${stopName} · Estimated fare ${formatRupees(estimate.totalFarePaise)}`,
    );
  };

  return (
    <View style={styles.container}>
      {activeTrip ? (
        <View style={styles.activeTripCard} testID="active-trip-card">
          <Text style={styles.activeTripTitle}>
            Onboard Matador {activeTrip.registrationNumber} · Tap out before leaving
          </Text>
          <Text style={styles.activeTripMeta}>
            Boarded at {activeTrip.originStopName} · {activeTrip.remainingCount} of{" "}
            {activeTrip.totalBoardedCount} rider(s) onboard · Hold {formatRupees(activeTrip.heldPaise)}
          </Text>

          {activeTrip.remainingCount > 1 ? (
            <View style={styles.partialExitRow}>
              <Text style={styles.partialLabel}>Riders exiting now (Partial Exit):</Text>
              <View style={styles.countRow}>
                {Array.from({ length: activeTrip.remainingCount }, (_, i) => i + 1).map((cnt) => (
                  <TouchableOpacity
                    key={`exit-${cnt}`}
                    onPress={() => setExitingCount(cnt)}
                    style={[styles.exitChip, exitingCount === cnt && styles.exitChipActive]}
                  >
                    <Text
                      style={[
                        styles.exitChipText,
                        exitingCount === cnt && styles.exitChipTextActive,
                      ]}
                    >
                      {cnt}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>
            </View>
          ) : null}
        </View>
      ) : null}

      <TouchableOpacity
        onPress={async () => {
          if (!permission?.granted) {
            await requestPermission();
          }
          setScannerOpen((prev) => !prev);
        }}
        style={styles.scanPrimaryBtn}
      >
        <Text style={styles.scanPrimaryBtnText}>
          {scannerOpen
            ? "Close QR Camera"
            : activeTrip
              ? "Scan Conductor QR to Tap Out"
              : `Scan Matador QR to Board (${groupSize} Rider${groupSize > 1 ? "s" : ""})`}
        </Text>
      </TouchableOpacity>

      {scannerOpen ? (
        <View style={styles.cameraBox}>
          <TypedCameraView
            style={styles.camera}
            barcodeScannerSettings={{ barcodeTypes: ["qr"] }}
            onBarcodeScanned={(result) => {
              void handleRawQr(result.data);
            }}
          />
          <Text style={styles.cameraHint}>Point camera at the conductor&apos;s rotating QR</Text>
        </View>
      ) : null}

      {errorMessage ? (
        <View style={styles.errorBox} testID="qr-error-banner">
          <Text style={styles.errorText}>{errorMessage}</Text>
        </View>
      ) : null}

      {statusMessage ? (
        <View style={styles.successBox} testID="qr-success-banner">
          <Text style={styles.successText}>{statusMessage}</Text>
        </View>
      ) : null}
    </View>
  );
};

const styles = StyleSheet.create({
  container: { padding: RIDER_THEME.spacing.md, gap: 12 },
  activeTripCard: {
    backgroundColor: RIDER_THEME.colors.primarySoft,
    borderRadius: RIDER_THEME.radius.md,
    padding: RIDER_THEME.spacing.md,
    borderWidth: 1,
    borderColor: RIDER_THEME.colors.primary,
    gap: 8,
  },
  activeTripTitle: { fontSize: 15, fontWeight: "800", color: RIDER_THEME.colors.primaryDark },
  activeTripMeta: { fontSize: 13, color: RIDER_THEME.colors.text },
  partialExitRow: { gap: 6, marginTop: 4 },
  partialLabel: { fontSize: 12, fontWeight: "700", color: RIDER_THEME.colors.primaryDark },
  countRow: { flexDirection: "row", gap: 8 },
  exitChip: {
    width: 36,
    height: 36,
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: RIDER_THEME.colors.white,
  },
  exitChipActive: { backgroundColor: RIDER_THEME.colors.primary },
  exitChipText: { fontWeight: "700", color: RIDER_THEME.colors.text },
  exitChipTextActive: { color: RIDER_THEME.colors.white },
  scanPrimaryBtn: {
    backgroundColor: RIDER_THEME.colors.primary,
    paddingVertical: 16,
    borderRadius: RIDER_THEME.radius.md,
    alignItems: "center",
  },
  scanPrimaryBtnText: { color: RIDER_THEME.colors.white, fontSize: 16, fontWeight: "800" },
  cameraBox: {
    height: 240,
    borderRadius: RIDER_THEME.radius.md,
    overflow: "hidden",
    backgroundColor: "#000000",
    justifyContent: "flex-end",
  },
  camera: { ...StyleSheet.absoluteFillObject },
  cameraHint: {
    backgroundColor: "rgba(15, 23, 42, 0.75)",
    color: "#FFFFFF",
    textAlign: "center",
    paddingVertical: 8,
    fontSize: 12,
    fontWeight: "600",
  },
  errorBox: {
    backgroundColor: RIDER_THEME.colors.dangerSoft,
    padding: 12,
    borderRadius: RIDER_THEME.radius.sm,
  },
  errorText: { color: RIDER_THEME.colors.danger, fontSize: 13, fontWeight: "600" },
  successBox: {
    backgroundColor: RIDER_THEME.colors.successSoft,
    padding: 12,
    borderRadius: RIDER_THEME.radius.sm,
  },
  successText: { color: RIDER_THEME.colors.success, fontSize: 13, fontWeight: "600" },
});

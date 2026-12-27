import React, { useEffect, useState } from "react";
import { Modal, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { CameraView, useCameraPermissions } from "expo-camera";
import type {
  Corridor,
  FareRuleSnapshot,
  HubStop,
  RotatingQrPayload,
  ShiftCertificate,
} from "@jammu/contracts";
import { checkLocalBoardingBalance, computeTapOutEstimate } from "../lib/fareGuardrails.js";
import {
  detectRouteFromQr,
  resolveExitLocation,
  type GetCurrentPositionFn,
} from "../lib/locationResolver.js";
import { verifyScannedQrOffline } from "../lib/qrVerifier.js";
import type { ActiveTrip } from "../lib/walletAndTrips.js";
import { formatRupees, RIDER_THEME } from "../theme.js";

const TypedCameraView = CameraView as unknown as React.ComponentType<{
  style?: unknown;
  barcodeScannerSettings?: { barcodeTypes: string[] };
  onBarcodeScanned?: (event: { data: string }) => void;
  onSkip?: () => void;
}>;

export interface QrScannerFlowProps {
  riderId: string;
  deviceId: string;
  masterPublicKeyHex: string;
  cachedShiftCerts?: Record<string, ShiftCertificate>;
  corridors: readonly Corridor[];
  stops: readonly HubStop[];
  fareSnapshots: readonly FareRuleSnapshot[];
  availablePaise: number;
  groupSize: number;
  onChangeGroupSize?: (count: number) => void;
  onRouteDetected?: (corridorId: string) => void;
  getCurrentPosition?: GetCurrentPositionFn;
  activeTrip: ActiveTrip | null;
  scanTrigger?: number;
  onSkip?: () => void;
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

interface PendingBoarding {
  qrPayload: RotatingQrPayload;
  corridorId: string;
  corridorLabel: string;
  originStopId: string;
  originStopName: string;
}

interface ExitSummary {
  exitStopName: string;
  locationSource: "GPS_SNAPPED" | "QR_HUB";
  boardedAt: string;
  exitedAt: string;
  durationMinutes: number;
  exitingCount: number;
  farePaise: number;
}

export const QrScannerFlow: React.FC<QrScannerFlowProps> = ({
  masterPublicKeyHex,
  cachedShiftCerts,
  corridors,
  stops,
  fareSnapshots,
  availablePaise,
  groupSize,
  onChangeGroupSize,
  onRouteDetected,
  getCurrentPosition,
  activeTrip,
  scanTrigger,
  onSkip,
  onConfirmTapIn,
  onConfirmTapOut,
}) => {
  const [permission, requestPermission] = useCameraPermissions();
  const [scannerOpen, setScannerOpen] = useState(true);
  const [pendingBoarding, setPendingBoarding] = useState<PendingBoarding | null>(null);
  const [riderCount, setRiderCount] = useState<number>(groupSize);
  const [exitSummary, setExitSummary] = useState<ExitSummary | null>(null);
  const [completionOverlayVisible, setCompletionOverlayVisible] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [exitingCount, setExitingCount] = useState<number>(activeTrip?.remainingCount ?? 1);

  useEffect(() => {
    if (!completionOverlayVisible) return;
    const timer = setTimeout(() => {
      setCompletionOverlayVisible(false);
    }, 2500);
    return () => clearTimeout(timer);
  }, [completionOverlayVisible]);

  useEffect(() => {
    if (scanTrigger !== undefined && scanTrigger > 0) {
      setScannerOpen(true);
      setPendingBoarding(null);
      setExitSummary(null);
      setCompletionOverlayVisible(false);
      setErrorMessage(null);
      setStatusMessage(null);
    }
  }, [scanTrigger]);

  useEffect(() => {
    if (scannerOpen && !permission?.granted) {
      void requestPermission();
    }
  }, [scannerOpen, permission?.granted, requestPermission]);

  const handleRawQr = async (rawData: string) => {
    setErrorMessage(null);
    setStatusMessage(null);
    setExitSummary(null);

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
    const detected = detectRouteFromQr({
      qrLastKnownStopId: qrPayload.lastKnownStopId,
      shiftCertCorridorId: shiftCert.corridorId,
      stops,
      corridors,
    });
    onRouteDetected?.(detected.corridorId);

    if (!activeTrip) {
      setScannerOpen(false);
      setPendingBoarding({
        qrPayload,
        corridorId: detected.corridorId,
        corridorLabel: detected.corridor
          ? `${detected.corridor.code} · ${detected.corridor.name}`
          : detected.corridorId,
        originStopId: qrPayload.lastKnownStopId,
        originStopName: detected.stop?.name ?? qrPayload.lastKnownStopId,
      });
      return;
    }

    // Tap-out: recognize exit scan timestamp + check location automatically
    const exitTime = new Date();
    const exitLocation = await resolveExitLocation({
      corridorId: activeTrip.corridorId,
      fallbackStopId: qrPayload.lastKnownStopId,
      stops,
      getCurrentPosition,
    });

    const countToExit = Math.min(Math.max(1, exitingCount), activeTrip.remainingCount);
    const estimate = computeTapOutEstimate({
      corridorId: activeTrip.corridorId,
      originStopId: activeTrip.originStopId,
      destinationStopId: exitLocation.stopId,
      exitingCount: countToExit,
      snapshots: fareSnapshots,
    });

    await onConfirmTapOut({
      tripId: activeTrip.tripId,
      destinationStopId: exitLocation.stopId,
      exitingCount: countToExit,
      estimatedFarePaise: estimate.totalFarePaise,
      qrSignature: qrPayload.signature,
    });

    const boardedMs = Date.parse(activeTrip.boardedAt);
    const durationMinutes = Math.max(
      1,
      Math.round((exitTime.getTime() - (Number.isFinite(boardedMs) ? boardedMs : exitTime.getTime())) / 60000),
    );

    setScannerOpen(false);
    setExitSummary({
      exitStopName: exitLocation.stopName,
      locationSource: exitLocation.source,
      boardedAt: activeTrip.boardedAt,
      exitedAt: exitTime.toISOString(),
      durationMinutes,
      exitingCount: countToExit,
      farePaise: estimate.totalFarePaise,
    });
    setCompletionOverlayVisible(true);
    setStatusMessage(
      `Exited ${countToExit} rider(s) at ${exitLocation.stopName} · Fare ${formatRupees(estimate.totalFarePaise)}`,
    );
  };

  const handleSkipCamera = async () => {
    setErrorMessage(null);
    setStatusMessage(null);
    setExitSummary(null);
    setCompletionOverlayVisible(false);

    if (onSkip) {
      onSkip();
      return;
    }

    if (!activeTrip) {
      const corridor = corridors[0];
      if (!corridor) {
        setScannerOpen(false);
        return;
      }
      const corridorStops = stops
        .filter((s) => s.corridorId === corridor.id)
        .sort((a, b) => a.sequenceOrder - b.sequenceOrder);
      const originStop = corridorStops[0];
      const originStopId = originStop?.id ?? "stop-0";

      const balanceCheck = checkLocalBoardingBalance({
        availablePaise,
        corridorId: corridor.id,
        originStopId,
        passengerCount: riderCount,
        snapshots: fareSnapshots,
      });

      onRouteDetected?.(corridor.id);
      setScannerOpen(false);

      if (!balanceCheck.allowed) {
        setErrorMessage(balanceCheck.reason ?? "Insufficient wallet balance for boarding.");
        return;
      }

      await onConfirmTapIn({
        vehicleId: "veh-jk02-101",
        shiftId: "11111111-1111-4111-8111-111111111111",
        corridorId: corridor.id,
        originStopId,
        passengerCount: riderCount,
        heldPaise: balanceCheck.requiredHoldPaise,
        ruleVersionId: balanceCheck.ruleVersionId,
        qrSignature: "demo-skip-signature",
      });
      setStatusMessage(
        `Boarded veh-jk02-101 on ${corridor.code} · ${corridor.name} (${riderCount} rider${riderCount > 1 ? "s" : ""}).`,
      );
      return;
    }

    // Demo tap-out when skipping camera while onboard
    const corridorStops = stops
      .filter((s) => s.corridorId === activeTrip.corridorId)
      .sort((a, b) => a.sequenceOrder - b.sequenceOrder);
    const fallbackExitStop =
      corridorStops[Math.min(3, Math.max(0, corridorStops.length - 1))] ?? corridorStops[0];
    const exitTime = new Date();
    const exitLocation = await resolveExitLocation({
      corridorId: activeTrip.corridorId,
      fallbackStopId: fallbackExitStop?.id ?? activeTrip.originStopId,
      stops,
      getCurrentPosition,
    });

    const countToExit = Math.min(Math.max(1, exitingCount), activeTrip.remainingCount);
    const estimate = computeTapOutEstimate({
      corridorId: activeTrip.corridorId,
      originStopId: activeTrip.originStopId,
      destinationStopId: exitLocation.stopId,
      exitingCount: countToExit,
      snapshots: fareSnapshots,
    });

    await onConfirmTapOut({
      tripId: activeTrip.tripId,
      destinationStopId: exitLocation.stopId,
      exitingCount: countToExit,
      estimatedFarePaise: estimate.totalFarePaise,
      qrSignature: "demo-skip-signature",
    });

    const boardedMs = Date.parse(activeTrip.boardedAt);
    const durationMinutes = Math.max(
      1,
      Math.round((exitTime.getTime() - (Number.isFinite(boardedMs) ? boardedMs : exitTime.getTime())) / 60000),
    );

    setScannerOpen(false);
    setExitSummary({
      exitStopName: exitLocation.stopName,
      locationSource: exitLocation.source,
      boardedAt: activeTrip.boardedAt,
      exitedAt: exitTime.toISOString(),
      durationMinutes,
      exitingCount: countToExit,
      farePaise: estimate.totalFarePaise,
    });
    setCompletionOverlayVisible(true);
    setStatusMessage(
      `Exited ${countToExit} rider(s) at ${exitLocation.stopName} · Fare ${formatRupees(estimate.totalFarePaise)}`,
    );
  };

  const pendingBalanceCheck = pendingBoarding
    ? checkLocalBoardingBalance({
        availablePaise,
        corridorId: pendingBoarding.corridorId,
        originStopId: pendingBoarding.originStopId,
        passengerCount: riderCount,
        snapshots: fareSnapshots,
      })
    : null;

  const handleConfirmPendingBoarding = async () => {
    if (!pendingBoarding || !pendingBalanceCheck) return;
    setErrorMessage(null);

    if (!pendingBalanceCheck.allowed) {
      setErrorMessage(
        pendingBalanceCheck.reason ?? "Insufficient wallet balance for boarding.",
      );
      return;
    }

    onChangeGroupSize?.(riderCount);
    await onConfirmTapIn({
      vehicleId: pendingBoarding.qrPayload.vehicleId,
      shiftId: pendingBoarding.qrPayload.shiftId,
      corridorId: pendingBoarding.corridorId,
      originStopId: pendingBoarding.originStopId,
      passengerCount: riderCount,
      heldPaise: pendingBalanceCheck.requiredHoldPaise,
      ruleVersionId: pendingBalanceCheck.ruleVersionId,
      qrSignature: pendingBoarding.qrPayload.signature,
    });
    setStatusMessage(
      `Boarded ${pendingBoarding.qrPayload.vehicleId} on ${pendingBoarding.corridorLabel} (${riderCount} rider${riderCount > 1 ? "s" : ""}).`,
    );
    setPendingBoarding(null);
  };

  return (
    <View style={styles.container}>
      {activeTrip ? (
        <View style={styles.activeTripCard} testID="active-trip-card">
          <Text style={styles.activeTripTitle}>
            Onboard Matador {activeTrip.registrationNumber} · Tap out before leaving
          </Text>
          <View style={styles.tripProgressBar} testID="active-trip-progress-bar">
            <Text style={styles.progressStopText}>{activeTrip.originStopName}</Text>
            <Text style={styles.progressTrack}>●━━🚌━━○</Text>
            <Text style={styles.progressStopText}>Tap Out Hub</Text>
          </View>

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

      {/* Next Screen after QR Scan: Auto-detected Route + Add Number of Riders */}
      {pendingBoarding && !activeTrip ? (
        <View style={styles.boardingStepCard} testID="boarding-rider-count-screen">
          <Text style={styles.stepTitle}>Route Auto-Detected from QR</Text>
          <View style={styles.routeBadge} testID="detected-route-badge">
            <Text style={styles.routeBadgeText}>{pendingBoarding.corridorLabel}</Text>
          </View>
          <Text style={styles.stepMeta}>
            Matador {pendingBoarding.qrPayload.vehicleId} · Boarding at{" "}
            {pendingBoarding.originStopName}
          </Text>

          <Text style={styles.riderCountLabel}>Number of Riders</Text>
          <View style={styles.riderCounterRow}>
            <TouchableOpacity
              testID="rider-count-minus"
              onPress={() => setRiderCount((c) => Math.max(1, c - 1))}
              style={styles.stepperBtn}
            >
              <Text style={styles.stepperBtnText}>−</Text>
            </TouchableOpacity>
            <Text style={styles.riderCountValue} testID="boarding-rider-count-value">
              {riderCount}
            </Text>
            <TouchableOpacity
              testID="rider-count-plus"
              onPress={() => setRiderCount((c) => Math.min(6, c + 1))}
              style={styles.stepperBtn}
            >
              <Text style={styles.stepperBtnText}>+</Text>
            </TouchableOpacity>
          </View>

          <View style={styles.countRow}>
            {[1, 2, 3, 4, 5, 6].map((cnt) => (
              <TouchableOpacity
                key={`board-${cnt}`}
                testID={`boarding-rider-chip-${cnt}`}
                onPress={() => setRiderCount(cnt)}
                style={[styles.exitChip, riderCount === cnt && styles.exitChipActive]}
              >
                <Text
                  style={[styles.exitChipText, riderCount === cnt && styles.exitChipTextActive]}
                >
                  {cnt}
                </Text>
              </TouchableOpacity>
            ))}
          </View>

          {pendingBalanceCheck ? (
            <Text style={styles.holdPreviewText}>
              Max Hold: {formatRupees(pendingBalanceCheck.requiredHoldPaise)} · Wallet:{" "}
              {formatRupees(availablePaise)}
            </Text>
          ) : null}

          <View style={styles.stepActions}>
            <TouchableOpacity
              testID="cancel-pending-boarding-btn"
              onPress={() => setPendingBoarding(null)}
              style={styles.cancelBtn}
            >
              <Text style={styles.cancelBtnText}>Rescan</Text>
            </TouchableOpacity>
            <TouchableOpacity
              testID="confirm-boarding-btn"
              onPress={() => void handleConfirmPendingBoarding()}
              style={styles.confirmBtn}
            >
              <Text style={styles.confirmBtnText}>
                Confirm Boarding ({riderCount} Rider{riderCount > 1 ? "s" : ""})
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      ) : null}

      {scannerOpen && !pendingBoarding ? (
        <View style={styles.cameraBox}>
          <TypedCameraView
            style={styles.camera}
            barcodeScannerSettings={{ barcodeTypes: ["qr"] }}
            onBarcodeScanned={(result) => {
              void handleRawQr(result.data);
            }}
            onSkip={() => void handleSkipCamera()}
          />
          <View style={styles.cameraFooter}>
            <Text style={styles.cameraHint}>Point camera at the conductor&apos;s rotating QR</Text>
            <TouchableOpacity
              testID="qr-skip-btn"
              onPress={() => void handleSkipCamera()}
              style={styles.skipBtn}
            >
              <Text style={styles.skipBtnText}>Skip →</Text>
            </TouchableOpacity>
          </View>
        </View>
      ) : null}

      <Modal
        visible={Boolean(exitSummary && completionOverlayVisible)}
        transparent={false}
        animationType="fade"
        onRequestClose={() => setCompletionOverlayVisible(false)}
      >
        <TouchableOpacity
          testID="trip-completed-fullscreen"
          style={styles.fullscreenOverlay}
          onPress={() => setCompletionOverlayVisible(false)}
        >
          <View style={styles.fullscreenTickCircle} testID="trip-completed-fullscreen-tick">
            <Text style={styles.fullscreenTickText}>✓</Text>
          </View>
          <Text style={styles.fullscreenTitle}>Trip Completed</Text>
          {exitSummary ? (
            <>
              <Text style={styles.fullscreenFare}>{formatRupees(exitSummary.farePaise)}</Text>
              <Text style={styles.fullscreenSub}>
                {exitSummary.exitStopName} · {exitSummary.exitingCount} rider(s)
              </Text>
            </>
          ) : null}
          <Text style={styles.fullscreenHint}>Tap anywhere to continue</Text>
        </TouchableOpacity>
      </Modal>

      {exitSummary ? (
        <View style={styles.exitSummaryCard} testID="exit-fare-summary-card">
          <View style={styles.exitSummaryHeader}>
            <View style={styles.greenTickCircle} testID="trip-completed-tick">
              <Text style={styles.greenTickText}>✓</Text>
            </View>
            <Text style={styles.exitSummaryTitle}>
              Trip Completed · {formatRupees(exitSummary.farePaise)}
            </Text>
          </View>
          <Text style={styles.exitSummaryMeta}>
            Exit Hub: {exitSummary.exitStopName} (
            {exitSummary.locationSource === "GPS_SNAPPED" ? "GPS Location Checked" : "QR Hub"})
          </Text>
          <Text style={styles.exitSummaryMeta}>
            Exit Time: {new Date(exitSummary.exitedAt).toLocaleTimeString()} · Duration:{" "}
            {exitSummary.durationMinutes} min · {exitSummary.exitingCount} rider(s)
          </Text>
        </View>
      ) : null}

      {errorMessage ? (
        <View style={styles.errorBox} testID="qr-error-box">
          <Text style={styles.errorText}>{errorMessage}</Text>
        </View>
      ) : null}

      {statusMessage && !exitSummary ? (
        <View style={styles.successBox} testID="qr-status-box">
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
    borderColor: RIDER_THEME.colors.primary,
    borderWidth: 1,
    borderRadius: RIDER_THEME.radius.lg,
    padding: RIDER_THEME.spacing.md,
    gap: 8,
  },
  activeTripTitle: { fontSize: 16, fontWeight: "800", color: RIDER_THEME.colors.primaryDark },
  tripProgressBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    backgroundColor: "rgba(255,255,255,0.8)",
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: RIDER_THEME.radius.sm,
    gap: 6,
  },
  progressStopText: { fontSize: 11, fontWeight: "800", color: RIDER_THEME.colors.text },
  progressTrack: { fontSize: 13, fontWeight: "800", color: RIDER_THEME.colors.primary },
  activeTripMeta: { fontSize: 13, color: RIDER_THEME.colors.text },
  partialExitRow: { marginTop: 4, gap: 6 },
  partialLabel: { fontSize: 12, fontWeight: "700", color: RIDER_THEME.colors.primaryDark },
  countRow: { flexDirection: "row", gap: 8, flexWrap: "wrap" },
  exitChip: {
    minWidth: 40,
    minHeight: 40,
    borderRadius: RIDER_THEME.radius.sm,
    borderWidth: 1,
    borderColor: RIDER_THEME.colors.primary,
    backgroundColor: RIDER_THEME.colors.white,
    alignItems: "center",
    justifyContent: "center",
  },
  exitChipActive: { backgroundColor: RIDER_THEME.colors.primary },
  exitChipText: { fontWeight: "700", color: RIDER_THEME.colors.primaryDark },
  exitChipTextActive: { color: RIDER_THEME.colors.white },
  boardingStepCard: {
    backgroundColor: RIDER_THEME.colors.surface,
    borderRadius: RIDER_THEME.radius.lg,
    padding: RIDER_THEME.spacing.md,
    borderWidth: 1,
    borderColor: RIDER_THEME.colors.primary,
    gap: 10,
  },
  stepTitle: { fontSize: 16, fontWeight: "800", color: RIDER_THEME.colors.text },
  routeBadge: {
    backgroundColor: RIDER_THEME.colors.primarySoft,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: RIDER_THEME.radius.sm,
    alignSelf: "flex-start",
  },
  routeBadgeText: { fontSize: 13, fontWeight: "800", color: RIDER_THEME.colors.primaryDark },
  stepMeta: { fontSize: 13, color: RIDER_THEME.colors.textMuted },
  riderCountLabel: { fontSize: 14, fontWeight: "700", color: RIDER_THEME.colors.text, marginTop: 4 },
  riderCounterRow: { flexDirection: "row", alignItems: "center", gap: 16 },
  stepperBtn: {
    width: 44,
    height: 44,
    borderRadius: RIDER_THEME.radius.md,
    backgroundColor: RIDER_THEME.colors.surfaceMuted,
    borderWidth: 1,
    borderColor: RIDER_THEME.colors.border,
    alignItems: "center",
    justifyContent: "center",
  },
  stepperBtnText: { fontSize: 22, fontWeight: "800", color: RIDER_THEME.colors.text },
  riderCountValue: { fontSize: 24, fontWeight: "800", color: RIDER_THEME.colors.primaryDark },
  holdPreviewText: { fontSize: 12, fontWeight: "600", color: RIDER_THEME.colors.textMuted },
  stepActions: { flexDirection: "row", gap: 8, marginTop: 4 },
  cancelBtn: {
    paddingHorizontal: 14,
    minHeight: 48,
    borderRadius: RIDER_THEME.radius.md,
    borderWidth: 1,
    borderColor: RIDER_THEME.colors.border,
    alignItems: "center",
    justifyContent: "center",
  },
  cancelBtnText: { fontWeight: "700", color: RIDER_THEME.colors.textMuted },
  confirmBtn: {
    flex: 1,
    minHeight: 48,
    borderRadius: RIDER_THEME.radius.md,
    backgroundColor: RIDER_THEME.colors.primary,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 12,
  },
  confirmBtnText: { color: RIDER_THEME.colors.white, fontSize: 15, fontWeight: "800" },
  scanPrimaryBtn: {
    backgroundColor: RIDER_THEME.colors.primary,
    borderRadius: RIDER_THEME.radius.md,
    minHeight: 54,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 16,
  },
  scanPrimaryBtnText: { color: RIDER_THEME.colors.white, fontSize: 16, fontWeight: "800" },
  cameraBox: {
    minHeight: 260,
    borderRadius: RIDER_THEME.radius.lg,
    overflow: "hidden",
    backgroundColor: "#F3F4F6",
    borderWidth: 1,
    borderColor: RIDER_THEME.colors.border,
  },
  camera: { flex: 1 },
  cameraFooter: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 12,
    paddingVertical: 8,
    backgroundColor: "#E5E7EB",
    gap: 8,
  },
  cameraHint: {
    flex: 1,
    color: "#374151",
    fontSize: 12,
  },
  skipBtn: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: RIDER_THEME.radius.pill,
    backgroundColor: "#FFFFFF",
    borderWidth: 1,
    borderColor: "#D1D5DB",
  },
  skipBtnText: {
    color: "#111827",
    fontSize: 12,
    fontWeight: "700",
  },
  exitSummaryCard: {
    backgroundColor: RIDER_THEME.colors.successSoft,
    borderRadius: RIDER_THEME.radius.md,
    padding: RIDER_THEME.spacing.md,
    borderWidth: 1,
    borderColor: RIDER_THEME.colors.success,
    gap: 6,
  },
  exitSummaryHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  greenTickCircle: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: RIDER_THEME.colors.success,
    alignItems: "center",
    justifyContent: "center",
  },
  greenTickText: {
    color: RIDER_THEME.colors.white,
    fontSize: 16,
    fontWeight: "800",
    lineHeight: 18,
  },
  exitSummaryTitle: { fontSize: 16, fontWeight: "800", color: RIDER_THEME.colors.success, flex: 1 },
  fullscreenOverlay: {
    flex: 1,
    width: "100%",
    height: "100%",
    backgroundColor: RIDER_THEME.colors.success,
    alignItems: "center",
    justifyContent: "center",
    padding: 32,
    gap: 14,
  },
  fullscreenTickCircle: {
    width: 120,
    height: 120,
    borderRadius: 60,
    backgroundColor: RIDER_THEME.colors.white,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 8,
  },
  fullscreenTickText: {
    fontSize: 64,
    fontWeight: "900",
    color: RIDER_THEME.colors.success,
    lineHeight: 72,
  },
  fullscreenTitle: {
    fontSize: 28,
    fontWeight: "800",
    color: RIDER_THEME.colors.white,
    textAlign: "center",
  },
  fullscreenFare: {
    fontSize: 36,
    fontWeight: "900",
    color: RIDER_THEME.colors.white,
    textAlign: "center",
  },
  fullscreenSub: {
    fontSize: 15,
    fontWeight: "600",
    color: "rgba(255,255,255,0.92)",
    textAlign: "center",
  },
  fullscreenHint: {
    marginTop: 18,
    fontSize: 13,
    fontWeight: "600",
    color: "rgba(255,255,255,0.75)",
  },
  exitSummaryMeta: { fontSize: 12, color: RIDER_THEME.colors.text, fontWeight: "600" },
  errorBox: {
    backgroundColor: RIDER_THEME.colors.dangerSoft,
    borderRadius: RIDER_THEME.radius.md,
    padding: RIDER_THEME.spacing.md,
  },
  errorText: { color: RIDER_THEME.colors.danger, fontWeight: "700", fontSize: 13 },
  successBox: {
    backgroundColor: RIDER_THEME.colors.successSoft,
    borderRadius: RIDER_THEME.radius.md,
    padding: RIDER_THEME.spacing.md,
  },
  successText: { color: RIDER_THEME.colors.success, fontWeight: "700", fontSize: 13 },
});

import type { HubStop } from "@jammu/contracts";
import type { RotatingQrPayload, ShiftCertificate } from "@jammu/crypto-qr";
import React, { useEffect, useMemo, useRef, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import Svg, { Circle, Path, Rect } from "react-native-svg";
import {
  QR_ROTATION_SECONDS,
  buildQrMatrix,
  createSignedRotatingQr,
} from "../services/qrGenerator.js";
import { THEME } from "../theme.js";

export interface RotatingQrDisplayProps {
  shiftCert: ShiftCertificate;
  crewPrivateKey: string;
  stops: readonly HubStop[];
  selectedStopId: string;
  onSelectStop: (stopId: string) => void;
  nowSecondsProvider?: () => number;
  onPayloadGenerated?: (payload: RotatingQrPayload) => void;
}

const RING_SIZE = 76;
const RING_STROKE = 7;
const RING_RADIUS = (RING_SIZE - RING_STROKE) / 2;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

export function RotatingQrDisplay({
  shiftCert,
  crewPrivateKey,
  stops,
  selectedStopId,
  onSelectStop,
  nowSecondsProvider = () => Math.floor(Date.now() / 1000),
  onPayloadGenerated,
}: RotatingQrDisplayProps) {
  const nowProviderRef = useRef(nowSecondsProvider);
  nowProviderRef.current = nowSecondsProvider;
  const onPayloadRef = useRef(onPayloadGenerated);
  onPayloadRef.current = onPayloadGenerated;

  const [secondsRemaining, setSecondsRemaining] = useState<number>(QR_ROTATION_SECONDS);
  const [payload, setPayload] = useState<RotatingQrPayload>(() =>
    createSignedRotatingQr({
      shiftCert,
      crewPrivateKey,
      lastKnownStopId: selectedStopId,
      nowSeconds: nowProviderRef.current(),
    }),
  );

  // Regenerate immediately when stop or shift changes
  useEffect(() => {
    const fresh = createSignedRotatingQr({
      shiftCert,
      crewPrivateKey,
      lastKnownStopId: selectedStopId,
      nowSeconds: nowProviderRef.current(),
    });
    setPayload(fresh);
    setSecondsRemaining(QR_ROTATION_SECONDS);
    onPayloadRef.current?.(fresh);
  }, [shiftCert, crewPrivateKey, selectedStopId]);

  // 1-second countdown timer rotating every 20 seconds
  useEffect(() => {
    const timer = setInterval(() => {
      setSecondsRemaining((prev) => {
        if (prev <= 1) {
          const fresh = createSignedRotatingQr({
            shiftCert,
            crewPrivateKey,
            lastKnownStopId: selectedStopId,
            nowSeconds: nowProviderRef.current(),
          });
          setPayload(fresh);
          onPayloadRef.current?.(fresh);
          return QR_ROTATION_SECONDS;
        }
        return prev - 1;
      });
    }, 1000);

    return () => clearInterval(timer);
  }, [shiftCert, crewPrivateKey, selectedStopId]);

  const qrBoxSize = 220;
  const qrPathD = useMemo(() => {
    const matrix = buildQrMatrix(payload);
    const cellSize = qrBoxSize / matrix.size;
    const cmds: string[] = [];
    for (let idx = 0; idx < matrix.modules.length; idx++) {
      if (!matrix.modules[idx]) continue;
      const row = Math.floor(idx / matrix.size);
      const col = idx % matrix.size;
      const x = (col * cellSize).toFixed(2);
      const y = (row * cellSize).toFixed(2);
      const w = (cellSize + 0.35).toFixed(2);
      cmds.push(`M${x},${y}h${w}v${w}h-${w}z`);
    }
    return cmds.join("");
  }, [payload]);

  const stopIndex = Math.max(
    0,
    stops.findIndex((s) => s.id === selectedStopId),
  );
  const currentStop = stops[stopIndex];

  const handleStepStop = (delta: -1 | 1) => {
    if (stops.length === 0) return;
    const nextIdx = (stopIndex + delta + stops.length) % stops.length;
    const nextStop = stops[nextIdx];
    if (nextStop) {
      onSelectStop(nextStop.id);
    }
  };

  const progressRatio = secondsRemaining / QR_ROTATION_SECONDS;
  const strokeDashoffset = RING_CIRCUMFERENCE * (1 - progressRatio);

  return (
    <View testID="rotating-qr-card" style={styles.card}>
      <View style={styles.headerRow}>
        <View>
          <Text style={styles.title}>BOARDING / ALIGHTING QR</Text>
          <Text style={styles.subtitle}>
            Vehicle {shiftCert.vehicleId} • 100% Offline Signed
          </Text>
        </View>

        <View style={styles.ringWrap}>
          <Svg width={RING_SIZE} height={RING_SIZE} viewBox={`0 0 ${RING_SIZE} ${RING_SIZE}`}>
            <Circle
              cx={RING_SIZE / 2}
              cy={RING_SIZE / 2}
              r={RING_RADIUS}
              stroke={THEME.colors.ringTrack}
              strokeWidth={RING_STROKE}
              fill="none"
            />
            <Circle
              cx={RING_SIZE / 2}
              cy={RING_SIZE / 2}
              r={RING_RADIUS}
              stroke={THEME.colors.ringProgress}
              strokeWidth={RING_STROKE}
              strokeDasharray={`${RING_CIRCUMFERENCE}`}
              strokeDashoffset={strokeDashoffset}
              strokeLinecap="round"
              fill="none"
            />
          </Svg>
          <Text testID="qr-countdown-text" style={styles.ringLabel}>
            {secondsRemaining}s
          </Text>
        </View>
      </View>

      <View style={styles.qrFrame}>
        <Svg
          testID="qr-matrix-svg"
          width={qrBoxSize}
          height={qrBoxSize}
          viewBox={`0 0 ${qrBoxSize} ${qrBoxSize}`}
        >
          <Rect x={0} y={0} width={qrBoxSize} height={qrBoxSize} fill={THEME.colors.surface} />
          <Path d={qrPathD} fill={THEME.colors.ink} />
        </Svg>
        <Text testID="qr-payload-json" style={styles.payloadMeta}>
          Stop: {currentStop?.name ?? selectedStopId} • Nonce: {payload.nonce}
        </Text>
      </View>

      <View style={styles.stopControls}>
        <Pressable
          testID="prev-stop-btn"
          accessibilityRole="button"
          accessibilityLabel="Previous hub stop"
          onPress={() => handleStepStop(-1)}
          style={({ pressed }) => [styles.stopBtn, pressed && styles.pressed]}
        >
          <Text style={styles.stopBtnText}>◀ PREV STOP</Text>
        </Pressable>

        <View style={styles.stopBadge}>
          <Text style={styles.stopBadgeLabel}>CURRENT STOP</Text>
          <Text testID="current-stop-name" style={styles.stopBadgeValue}>
            {currentStop?.name ?? selectedStopId}
          </Text>
        </View>

        <Pressable
          testID="next-stop-btn"
          accessibilityRole="button"
          accessibilityLabel="Next hub stop"
          onPress={() => handleStepStop(1)}
          style={({ pressed }) => [styles.stopBtn, pressed && styles.pressed]}
        >
          <Text style={styles.stopBtnText}>NEXT STOP ▶</Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: THEME.colors.surface,
    borderWidth: THEME.borderWidth,
    borderColor: THEME.colors.border,
    borderRadius: THEME.radius,
    padding: 14,
    gap: 12,
  },
  headerRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  title: {
    fontSize: 17,
    fontWeight: "900",
    color: THEME.colors.ink,
  },
  subtitle: {
    fontSize: 13,
    fontWeight: "700",
    color: THEME.colors.success,
  },
  ringWrap: {
    width: RING_SIZE,
    height: RING_SIZE,
    justifyContent: "center",
    alignItems: "center",
  },
  ringLabel: {
    position: "absolute",
    fontSize: 18,
    fontWeight: "900",
    color: THEME.colors.ink,
  },
  qrFrame: {
    alignItems: "center",
    justifyContent: "center",
    padding: 10,
    backgroundColor: "#FFFFFF",
    borderRadius: 12,
    borderWidth: 2,
    borderColor: THEME.colors.ink,
    gap: 8,
  },
  payloadMeta: {
    fontSize: 12,
    fontWeight: "700",
    color: THEME.colors.inkMuted,
  },
  stopControls: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  stopBtn: {
    minHeight: THEME.tapTargetMinHeight,
    paddingHorizontal: 12,
    borderRadius: 10,
    backgroundColor: THEME.colors.surfaceAlt,
    borderWidth: THEME.borderWidth,
    borderColor: THEME.colors.border,
    justifyContent: "center",
    alignItems: "center",
  },
  stopBtnText: {
    fontSize: 13,
    fontWeight: "900",
    color: THEME.colors.ink,
  },
  stopBadge: {
    flex: 1,
    alignItems: "center",
    paddingHorizontal: 6,
  },
  stopBadgeLabel: {
    fontSize: 11,
    fontWeight: "800",
    color: THEME.colors.inkMuted,
  },
  stopBadgeValue: {
    fontSize: 15,
    fontWeight: "900",
    color: THEME.colors.ink,
    textAlign: "center",
  },
  pressed: {
    opacity: 0.8,
  },
});

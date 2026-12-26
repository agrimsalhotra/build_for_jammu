import type { Corridor } from "@jammu/contracts";
import { StartShiftResponseSchema } from "@jammu/contracts";
import { generateKeyPair } from "@jammu/crypto-qr";
import React, { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import type { ShiftCredentials } from "../storage/shiftStore.js";
import { THEME } from "../theme.js";

export interface ShiftControlProps {
  corridors: readonly Corridor[];
  activeShift: ShiftCredentials | null;
  apiBaseUrl: string;
  authToken?: string;
  driverId: string;
  conductorId: string;
  onShiftStarted: (creds: ShiftCredentials) => Promise<void> | void;
  onShiftEnded: () => Promise<void> | void;
  fetchImpl?: typeof fetch;
}

const VEHICLES = [
  { id: "JK02-AB-1042", label: "JK02-AB-1042" },
  { id: "JK02-CD-2218", label: "JK02-CD-2218" },
  { id: "JK02-EF-3390", label: "JK02-EF-3390" },
];

export function ShiftControl({
  corridors,
  activeShift,
  apiBaseUrl,
  authToken,
  driverId,
  conductorId,
  onShiftStarted,
  onShiftEnded,
  fetchImpl = fetch,
}: ShiftControlProps) {
  const [selectedVehicleId, setSelectedVehicleId] = useState(VEHICLES[0]!.id);
  const [selectedCorridorId, setSelectedCorridorId] = useState(
    corridors[0]?.id ?? "corr-jnp-bkc",
  );
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleStartShift = async () => {
    setBusy(true);
    setErrorMsg(null);
    try {
      const keyPair = generateKeyPair();
      const res = await fetchImpl(`${apiBaseUrl}/api/ticketing/shifts/start`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...(authToken ? { authorization: `Bearer ${authToken}` } : {}),
        },
        body: JSON.stringify({
          vehicleId: selectedVehicleId,
          corridorId: selectedCorridorId,
          driverId,
          conductorId,
          crewPublicKey: keyPair.publicKey,
        }),
      });

      if (!res.ok) {
        const text = await res.text().catch(() => res.statusText);
        throw new Error(`Shift start failed (${res.status}): ${text}`);
      }

      const parsed = StartShiftResponseSchema.parse(await res.json());
      await onShiftStarted({
        shift: parsed.shift,
        shiftCert: parsed.shiftCert,
        crewPrivateKey: keyPair.privateKey,
        crewPubKeyId: parsed.shiftCert.crewPubKeyId,
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Could not start shift");
    } finally {
      setBusy(false);
    }
  };

  const handleEndShift = async () => {
    if (!activeShift) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      await fetchImpl(`${apiBaseUrl}/api/ticketing/shifts/end`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...(authToken ? { authorization: `Bearer ${authToken}` } : {}),
        },
        body: JSON.stringify({
          shiftId: activeShift.shift.id,
          endedBy: conductorId,
        }),
      }).catch(() => undefined);

      await onShiftEnded();
    } finally {
      setBusy(false);
    }
  };

  if (activeShift) {
    const corridorName =
      corridors.find((c) => c.id === activeShift.shift.corridorId)?.name ??
      activeShift.shift.corridorId;

    return (
      <View testID="active-shift-bar" style={styles.activeCard}>
        <View style={styles.activeInfo}>
          <Text style={styles.activeTitle}>
            ACTIVE SHIFT • {activeShift.shift.vehicleId}
          </Text>
          <Text style={styles.activeSub}>{corridorName}</Text>
        </View>
        <Pressable
          testID="end-shift-btn"
          accessibilityRole="button"
          accessibilityLabel="End current shift"
          disabled={busy}
          onPress={() => void handleEndShift()}
          style={({ pressed }) => [styles.endBtn, pressed && styles.pressed]}
        >
          <Text style={styles.endBtnText}>{busy ? "ENDING..." : "END SHIFT"}</Text>
        </Pressable>
      </View>
    );
  }

  return (
    <View testID="shift-start-card" style={styles.card}>
      <Text style={styles.heading}>START MATADOR SHIFT</Text>

      <Text style={styles.label}>1. SELECT VEHICLE</Text>
      <View style={styles.optionWrap}>
        {VEHICLES.map((v) => {
          const active = v.id === selectedVehicleId;
          return (
            <Pressable
              key={v.id}
              testID={`vehicle-opt-${v.id}`}
              accessibilityRole="button"
              onPress={() => setSelectedVehicleId(v.id)}
              style={({ pressed }) => [
                styles.optionBtn,
                active && styles.optionBtnActive,
                pressed && styles.pressed,
              ]}
            >
              <Text style={[styles.optionText, active && styles.optionTextActive]}>
                {v.label}
              </Text>
            </Pressable>
          );
        })}
      </View>

      <Text style={styles.label}>2. SELECT CORRIDOR</Text>
      <View style={styles.corridorList}>
        {corridors.map((c) => {
          const active = c.id === selectedCorridorId;
          return (
            <Pressable
              key={c.id}
              testID={`corridor-opt-${c.id}`}
              accessibilityRole="button"
              onPress={() => setSelectedCorridorId(c.id)}
              style={({ pressed }) => [
                styles.corridorBtn,
                active && styles.optionBtnActive,
                pressed && styles.pressed,
              ]}
            >
              <Text style={[styles.optionText, active && styles.optionTextActive]}>
                {c.code} — {c.name}
              </Text>
            </Pressable>
          );
        })}
      </View>

      {errorMsg ? <Text style={styles.errorText}>{errorMsg}</Text> : null}

      <Pressable
        testID="start-shift-btn"
        accessibilityRole="button"
        accessibilityLabel="Start shift and provision offline QR key"
        disabled={busy}
        onPress={() => void handleStartShift()}
        style={({ pressed }) => [styles.startBtn, pressed && styles.pressed]}
      >
        <Text style={styles.startBtnText}>
          {busy ? "PROVISIONING SHIFT KEY..." : "START SHIFT & ISSUE QR KEY"}
        </Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: THEME.colors.surface,
    borderWidth: THEME.borderWidth,
    borderColor: THEME.colors.border,
    borderRadius: THEME.radius,
    padding: 16,
    gap: 12,
  },
  heading: {
    fontSize: 20,
    fontWeight: "900",
    color: THEME.colors.ink,
  },
  label: {
    fontSize: 13,
    fontWeight: "900",
    color: THEME.colors.inkMuted,
    letterSpacing: 0.6,
  },
  optionWrap: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
  },
  optionBtn: {
    minHeight: THEME.tapTargetMinHeight,
    paddingHorizontal: 14,
    borderRadius: 10,
    borderWidth: THEME.borderWidth,
    borderColor: THEME.colors.border,
    backgroundColor: THEME.colors.surfaceAlt,
    justifyContent: "center",
    alignItems: "center",
  },
  corridorList: {
    gap: 8,
  },
  corridorBtn: {
    minHeight: THEME.tapTargetMinHeight,
    paddingHorizontal: 14,
    borderRadius: 10,
    borderWidth: THEME.borderWidth,
    borderColor: THEME.colors.border,
    backgroundColor: THEME.colors.surfaceAlt,
    justifyContent: "center",
  },
  optionBtnActive: {
    backgroundColor: THEME.colors.ink,
    borderColor: THEME.colors.ink,
  },
  optionText: {
    fontSize: 15,
    fontWeight: "800",
    color: THEME.colors.ink,
  },
  optionTextActive: {
    color: THEME.colors.primaryText,
  },
  startBtn: {
    minHeight: THEME.largeTapTargetHeight,
    borderRadius: 12,
    backgroundColor: THEME.colors.success,
    justifyContent: "center",
    alignItems: "center",
    marginTop: 4,
  },
  startBtnText: {
    fontSize: 17,
    fontWeight: "900",
    color: THEME.colors.primaryText,
  },
  activeCard: {
    backgroundColor: THEME.colors.surface,
    borderWidth: THEME.borderWidth,
    borderColor: THEME.colors.border,
    borderRadius: THEME.radius,
    padding: 12,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
  },
  activeInfo: {
    flex: 1,
  },
  activeTitle: {
    fontSize: 15,
    fontWeight: "900",
    color: THEME.colors.ink,
  },
  activeSub: {
    fontSize: 13,
    fontWeight: "700",
    color: THEME.colors.inkMuted,
  },
  endBtn: {
    minHeight: THEME.tapTargetMinHeight,
    paddingHorizontal: 14,
    borderRadius: 10,
    backgroundColor: THEME.colors.danger,
    justifyContent: "center",
    alignItems: "center",
  },
  endBtnText: {
    fontSize: 14,
    fontWeight: "900",
    color: THEME.colors.primaryText,
  },
  errorText: {
    fontSize: 14,
    fontWeight: "700",
    color: THEME.colors.danger,
  },
  pressed: {
    opacity: 0.8,
  },
});

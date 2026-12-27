import type { Corridor, HubStop } from "@jammu/contracts";
import { SEED_CORRIDORS, SEED_STOPS } from "@jammu/contracts/fixtures";
import type { RotatingQrPayload } from "@jammu/crypto-qr";
import {
  InMemorySyncStorage,
  OfflineSyncClient,
  useSyncStatus,
} from "@jammu/offline-sync";
import React, { useEffect, useMemo, useState } from "react";
import { Pressable, SafeAreaView, ScrollView, StyleSheet, Text, View } from "react-native";
import { CashAndHeadcountLogger } from "./components/CashAndHeadcountLogger.js";
import { CrowdLevelToggle } from "./components/CrowdLevelToggle.js";
import { OfflineQueueBanner } from "./components/OfflineQueueBanner.js";
import { RotatingQrDisplay } from "./components/RotatingQrDisplay.js";
import { ShiftControl } from "./components/ShiftControl.js";
import {
  useBackgroundTelemetry,
  type CrowdLevel,
} from "./services/telemetrySender.js";
import {
  ShiftCredentialStore,
  type ShiftCredentials,
} from "./storage/shiftStore.js";
import { THEME } from "./theme.js";

function createUuidV4(): string {
  if (typeof globalThis.crypto !== "undefined" && typeof globalThis.crypto.randomUUID === "function") {
    return globalThis.crypto.randomUUID();
  }
  const hex = () => Math.floor(Math.random() * 16).toString(16);
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = Math.floor(Math.random() * 16);
    const v = c === "x" ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  }) || `${hex()}`;
}

export interface CrewAppProps {
  apiBaseUrl?: string;
  deviceId?: string;
  driverId?: string;
  conductorId?: string;
  authToken?: string;
  syncClient?: OfflineSyncClient;
  shiftStore?: ShiftCredentialStore;
  initialShift?: ShiftCredentials | null;
  initialOnline?: boolean;
  fetchImpl?: typeof fetch;
  nowSecondsProvider?: () => number;
  onQrPayloadGenerated?: (payload: RotatingQrPayload) => void;
}

export function CrewApp({
  apiBaseUrl = "http://localhost:8080",
  deviceId = "crew-handheld-01",
  driverId = "drv-jammu-01",
  conductorId = "cnd-jammu-01",
  authToken = "",
  syncClient: providedSyncClient,
  shiftStore: providedShiftStore,
  initialShift = null,
  initialOnline = true,
  fetchImpl = fetch,
  nowSecondsProvider,
  onQrPayloadGenerated,
}: CrewAppProps) {
  const syncClient = useMemo(
    () => providedSyncClient ?? new OfflineSyncClient(new InMemorySyncStorage()),
    [providedSyncClient],
  );
  const shiftStore = useMemo(
    () => providedShiftStore ?? new ShiftCredentialStore(),
    [providedShiftStore],
  );

  const [activeShift, setActiveShift] = useState<ShiftCredentials | null>(initialShift);
  const [corridors, setCorridors] = useState<Corridor[]>(SEED_CORRIDORS);
  const [stops, setStops] = useState<HubStop[]>(SEED_STOPS);
  const [selectedStopId, setSelectedStopId] = useState<string>(
    SEED_STOPS[0]?.id ?? "stop-jnp-01",
  );
  const [crowdLevel, setCrowdLevel] = useState<CrowdLevel>("SEATS_AVAILABLE");
  const [onboardCount, setOnboardCount] = useState(0);
  const [cashTodayPaise, setCashTodayPaise] = useState(0);
  const [cockpitMode, setCockpitMode] = useState<"ALL" | "QR" | "CASH" | "SHIFT">("ALL");

  const syncEndpointUrl = `${apiBaseUrl}/api/ticketing/sync/batch`;
  const telemetryEndpointUrl = `${apiBaseUrl}/api/telemetry/ping`;

  const syncStatus = useSyncStatus({
    client: syncClient,
    syncEndpointUrl,
    authToken,
    flushOptions: { fetchImpl },
  });

  useEffect(() => {
    syncClient.setOnline(initialOnline);
    void syncClient.init();
    void syncClient.getCachedCorridorBundle().then((bundle) => {
      setCorridors(bundle.corridors);
      setStops(bundle.stops);
    });
    if (!initialShift) {
      void shiftStore.load().then((loaded) => {
        if (loaded) setActiveShift(loaded);
      });
    }
  }, [syncClient, shiftStore, initialOnline, initialShift]);

  const corridorStops = useMemo(() => {
    if (!activeShift) return stops;
    const filtered = stops
      .filter((s) => s.corridorId === activeShift.shift.corridorId)
      .sort((a, b) => a.sequenceOrder - b.sequenceOrder);
    return filtered.length > 0 ? filtered : stops;
  }, [stops, activeShift]);

  useEffect(() => {
    if (
      corridorStops.length > 0 &&
      !corridorStops.some((s) => s.id === selectedStopId)
    ) {
      setSelectedStopId(corridorStops[0]!.id);
    }
  }, [corridorStops, selectedStopId]);

  useBackgroundTelemetry({
    enabled: Boolean(activeShift),
    isOnline: syncStatus.isOnline,
    endpointUrl: telemetryEndpointUrl,
    authToken,
    vehicleId: activeShift?.shift.vehicleId ?? null,
    shiftId: activeShift?.shift.id ?? null,
    corridorId: activeShift?.shift.corridorId ?? null,
    crowdLevel,
    intervalMs: 8_000,
    fetchImpl,
  });

  const handleShiftStarted = async (creds: ShiftCredentials) => {
    await shiftStore.save(creds);
    setActiveShift(creds);
    setOnboardCount(0);
    setCashTodayPaise(0);
  };

  const handleShiftEnded = async () => {
    await shiftStore.clear();
    setActiveShift(null);
  };

  const handleLogCashFare = async (farePaise: number, passengerCount: number) => {
    if (!activeShift) return;
    await syncClient.enqueueEvent({
      eventId: createUuidV4(),
      deviceId,
      occurredAt: new Date().toISOString(),
      type: "CASH_FARE_LOG",
      payload: {
        shiftId: activeShift.shift.id,
        vehicleId: activeShift.shift.vehicleId,
        corridorId: activeShift.shift.corridorId,
        conductorId,
        originStopId: selectedStopId,
        farePaise,
        passengerCount,
      },
      signature: `crew:${activeShift.crewPubKeyId}:cash`,
    });
    setCashTodayPaise((prev) => prev + farePaise);
    setOnboardCount((prev) => prev + passengerCount);
  };

  const handleAdjustHeadcount = async (delta: number) => {
    if (!activeShift) return;
    await syncClient.enqueueEvent({
      eventId: createUuidV4(),
      deviceId,
      occurredAt: new Date().toISOString(),
      type: "GROUP_HEADCOUNT_UPDATE",
      payload: {
        shiftId: activeShift.shift.id,
        vehicleId: activeShift.shift.vehicleId,
        stopId: selectedStopId,
        delta,
      },
      signature: `crew:${activeShift.crewPubKeyId}:headcount`,
    });
    setOnboardCount((prev) => Math.max(0, prev + delta));
  };

  return (
    <SafeAreaView style={styles.safeArea}>
      <ScrollView contentContainerStyle={styles.scrollContent}>
        <View style={styles.topBar}>
          <View style={styles.brandRow}>
            <View style={styles.logoBadge}>
              <Text style={styles.logoBadgeText}>JM</Text>
            </View>
            <View>
              <Text style={styles.brandTitle}>Jammu Matador Crew</Text>
              <Text style={styles.brandSub}>
                {activeShift
                  ? `${activeShift.shift.vehicleId} · Shift Active`
                  : "Conductor & Driver Cockpit"}
              </Text>
            </View>
          </View>
          {activeShift ? (
            <View style={styles.kpiRow} testID="crew-header-kpis">
              <View style={styles.kpiPill}>
                <Text style={styles.kpiLabel}>ONBOARD</Text>
                <Text style={styles.kpiValue}>{onboardCount}</Text>
              </View>
              <View style={[styles.kpiPill, styles.kpiPillCash]}>
                <Text style={styles.kpiLabel}>CASH</Text>
                <Text style={styles.kpiValue}>₹{Math.round(cashTodayPaise / 100)}</Text>
              </View>
            </View>
          ) : null}
        </View>

        {activeShift ? (
          <View style={styles.modeBar} testID="crew-mode-bar">
            {(
              [
                { id: "ALL", label: "Cockpit" },
                { id: "QR", label: "QR Pass" },
                { id: "CASH", label: "Cash" },
                { id: "SHIFT", label: "Shift" },
              ] as const
            ).map((mode) => {
              const active = cockpitMode === mode.id;
              return (
                <Pressable
                  key={mode.id}
                  testID={`crew-mode-${mode.id.toLowerCase()}`}
                  accessibilityRole="button"
                  onPress={() => setCockpitMode(mode.id)}
                  style={[styles.modePill, active && styles.modePillActive]}
                >
                  <Text style={[styles.modePillText, active && styles.modePillTextActive]}>
                    {mode.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        ) : null}

        <OfflineQueueBanner
          isOnline={syncStatus.isOnline}
          pendingCount={syncStatus.pendingCount}
          isSyncing={syncStatus.isSyncing}
          lastSyncedAt={syncStatus.lastSyncedAt}
          onSyncNow={() => void syncStatus.syncNow()}
          onToggleAirplaneMode={() => syncClient.setOnline(!syncStatus.isOnline)}
        />

        {!activeShift || cockpitMode === "ALL" || cockpitMode === "SHIFT" ? (
          <ShiftControl
            corridors={corridors}
            activeShift={activeShift}
            apiBaseUrl={apiBaseUrl}
            authToken={authToken}
            driverId={driverId}
            conductorId={conductorId}
            onShiftStarted={handleShiftStarted}
            onShiftEnded={handleShiftEnded}
            fetchImpl={fetchImpl}
          />
        ) : null}

        {activeShift && (cockpitMode === "ALL" || cockpitMode === "QR") ? (
          <RotatingQrDisplay
            shiftCert={activeShift.shiftCert}
            crewPrivateKey={activeShift.crewPrivateKey}
            stops={corridorStops}
            selectedStopId={selectedStopId}
            onSelectStop={setSelectedStopId}
            nowSecondsProvider={nowSecondsProvider}
            onPayloadGenerated={onQrPayloadGenerated}
          />
        ) : null}

        {activeShift && (cockpitMode === "ALL" || cockpitMode === "QR" || cockpitMode === "CASH") ? (
          <CrowdLevelToggle value={crowdLevel} onChange={setCrowdLevel} />
        ) : null}

        {activeShift && (cockpitMode === "ALL" || cockpitMode === "CASH") ? (
          <CashAndHeadcountLogger
            onLogCashFare={handleLogCashFare}
            onAdjustHeadcount={handleAdjustHeadcount}
            currentOnboardCount={onboardCount}
            cashCollectedTodayPaise={cashTodayPaise}
          />
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}

export default CrewApp;

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: THEME.colors.background,
  },
  scrollContent: {
    padding: 14,
    gap: 14,
    paddingBottom: 32,
  },
  topBar: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    backgroundColor: THEME.colors.surface,
    padding: 12,
    borderRadius: THEME.radius,
    borderWidth: THEME.borderWidth,
    borderColor: THEME.colors.border,
    gap: 10,
  },
  brandRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    flex: 1,
  },
  logoBadge: {
    width: 32,
    height: 32,
    borderRadius: 9,
    backgroundColor: THEME.colors.primary,
    alignItems: "center",
    justifyContent: "center",
  },
  logoBadgeText: {
    color: THEME.colors.primaryText,
    fontSize: 12,
    fontWeight: "800",
    fontFamily: THEME.fonts.mono,
  },
  brandTitle: {
    fontSize: 16,
    fontWeight: "800",
    color: THEME.colors.ink,
  },
  brandSub: {
    fontSize: 11,
    fontWeight: "700",
    color: THEME.colors.inkMuted,
  },
  kpiRow: {
    flexDirection: "row",
    gap: 6,
  },
  kpiPill: {
    backgroundColor: THEME.colors.surfaceAlt,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
    alignItems: "center",
  },
  kpiPillCash: {
    backgroundColor: THEME.colors.successBg,
  },
  kpiLabel: {
    fontSize: 9,
    fontWeight: "800",
    color: THEME.colors.inkMuted,
  },
  kpiValue: {
    fontSize: 14,
    fontWeight: "800",
    color: THEME.colors.ink,
    fontFamily: THEME.fonts.mono,
  },
  modeBar: {
    flexDirection: "row",
    gap: 8,
  },
  modePill: {
    flex: 1,
    minHeight: 44,
    borderRadius: 10,
    backgroundColor: THEME.colors.surface,
    borderWidth: 1,
    borderColor: THEME.colors.border,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 6,
  },
  modePillActive: {
    backgroundColor: THEME.colors.ink,
    borderColor: THEME.colors.ink,
  },
  modePillText: {
    fontSize: 13,
    fontWeight: "800",
    color: THEME.colors.ink,
  },
  modePillTextActive: {
    color: "#FFFFFF",
  },
});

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
import Svg, { Path } from "react-native-svg";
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

  const fallbackSub = activeShift
    ? `${activeShift.shift.vehicleId} · Shift Active`
    : "Crew Cockpit";

  return (
    <SafeAreaView style={styles.safeArea}>
      <View style={styles.header}>
        <View style={styles.brandRow}>
          <View style={styles.logoBadge} testID="crew-logo-badge">
            <Svg width={17} height={17} viewBox="0 0 24 24">
              <Path
                d="M12 2.2L13.8 6.4L16.2 5.4L15.4 8.6L19.8 7.5L18.4 10.6L21.4 11.6L17.6 13.8L19.2 15.8L15.2 15.8L14.4 17.6L12.6 16.9V21.8H11.4V16.9L9.6 17.6L8.8 15.8H4.8L6.4 13.8L2.6 11.6L5.6 10.6L4.2 7.5L8.6 8.6L7.8 5.4L10.2 6.4L12 2.2Z"
                fill="#FFFFFF"
              />
            </Svg>
          </View>
          <View>
            <Text style={styles.brandTitle}>Jammu Matador</Text>
            <Text style={styles.brandSub}>{fallbackSub}</Text>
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
        ) : (
          <View style={styles.statusChip}>
            <Text style={styles.statusChipText}>
              {syncStatus.isOnline ? "Online" : "Offline"}
            </Text>
          </View>
        )}
      </View>

      {activeShift ? (
        <View style={styles.topActionWrap} testID="crew-mode-bar">
          <Pressable
            testID="crew-hero-qr-btn"
            accessibilityRole="button"
            onPress={() => setCockpitMode(cockpitMode === "QR" ? "ALL" : "QR")}
            style={({ pressed }) => [
              styles.topHeroBtn,
              cockpitMode === "QR" && styles.topHeroBtnActive,
              pressed && { opacity: 0.9 },
            ]}
          >
            <View style={styles.heroBtnInner}>
              <View style={styles.heroIconBox}>
                <Text style={styles.heroIconText}>QR</Text>
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.topHeroText}>
                  {cockpitMode === "QR" ? "Showing Rotating QR Pass" : "Open Rotating QR Pass"}
                </Text>
                <Text style={styles.topHeroSub}>
                  Auto-rotates every 20s · Works offline
                </Text>
              </View>
            </View>
          </Pressable>

          <View style={styles.secondaryTabRow}>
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
                  style={[styles.tabBtn, active && styles.tabBtnActive]}
                >
                  <Text style={[styles.tabText, active && styles.tabTextActive]}>
                    {mode.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>
      ) : null}

      <ScrollView style={styles.body} contentContainerStyle={styles.scrollContent}>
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

      {activeShift ? (
        <View style={styles.bottomTabBar} testID="crew-bottom-tab-bar">
          {(
            [
              { id: "ALL", label: "Cockpit", code: "ALL" },
              { id: "QR", label: "QR Pass", code: "QR" },
              { id: "CASH", label: "Cash Log", code: "₹" },
            ] as const
          ).map((tab) => {
            const active = cockpitMode === tab.id;
            return (
              <Pressable
                key={`bottom-${tab.id}`}
                testID={`crew-bottom-tab-${tab.id.toLowerCase()}`}
                accessibilityRole="button"
                onPress={() => setCockpitMode(tab.id)}
                style={[styles.bottomTabBtn, active && styles.bottomTabBtnActive]}
              >
                <Text
                  style={[
                    styles.bottomTabCode,
                    active && styles.bottomTabCodeActive,
                  ]}
                >
                  {tab.code}
                </Text>
                <Text
                  style={[
                    styles.bottomTabLabel,
                    active && styles.bottomTabLabelActive,
                  ]}
                >
                  {tab.label}
                </Text>
              </Pressable>
            );
          })}
        </View>
      ) : null}
    </SafeAreaView>
  );
}

export default CrewApp;

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: THEME.colors.background,
  },
  header: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingHorizontal: 16,
    paddingTop: 8,
    paddingBottom: 6,
    backgroundColor: THEME.colors.surface,
    borderBottomWidth: 1,
    borderBottomColor: THEME.colors.border,
  },
  brandRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    flex: 1,
  },
  logoBadge: {
    width: 28,
    height: 28,
    borderRadius: 8,
    backgroundColor: THEME.colors.accent,
    alignItems: "center",
    justifyContent: "center",
  },
  logoBadgeText: {
    color: THEME.colors.ink,
    fontSize: 13,
    fontWeight: "800",
  },
  brandTitle: {
    fontSize: 15,
    fontWeight: "800",
    color: "#E5A800",
  },
  brandSub: {
    fontSize: 10,
    color: THEME.colors.inkMuted,
  },
  statusChip: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    backgroundColor: THEME.colors.surfaceMuted,
    borderWidth: 1,
    borderColor: THEME.colors.border,
  },
  statusChipText: {
    fontSize: 11,
    fontWeight: "700",
    color: THEME.colors.ink,
  },
  kpiRow: {
    flexDirection: "row",
    gap: 6,
  },
  kpiPill: {
    backgroundColor: THEME.colors.surfaceAlt,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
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
    fontSize: 13,
    fontWeight: "800",
    color: THEME.colors.ink,
    fontFamily: THEME.fonts.mono,
  },
  topActionWrap: {
    backgroundColor: THEME.colors.surface,
    borderBottomWidth: 1,
    borderBottomColor: THEME.colors.border,
    paddingHorizontal: 16,
    paddingTop: 10,
    paddingBottom: 10,
    gap: 8,
  },
  topHeroBtn: {
    minHeight: 62,
    borderRadius: 14,
    backgroundColor: THEME.colors.accent,
    justifyContent: "center",
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  topHeroBtnActive: {
    backgroundColor: "#E5B522",
  },
  heroBtnInner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  heroIconBox: {
    width: 38,
    height: 38,
    borderRadius: 10,
    backgroundColor: "rgba(28,28,28,0.1)",
    borderWidth: 1,
    borderColor: "rgba(28,28,28,0.22)",
    alignItems: "center",
    justifyContent: "center",
  },
  heroIconText: {
    color: THEME.colors.ink,
    fontSize: 13,
    fontWeight: "800",
    fontFamily: THEME.fonts.mono,
  },
  topHeroText: {
    color: THEME.colors.ink,
    fontSize: 17,
    fontWeight: "800",
  },
  topHeroSub: {
    color: "rgba(28,28,28,0.78)",
    fontSize: 11,
    fontWeight: "600",
    marginTop: 2,
  },
  secondaryTabRow: {
    flexDirection: "row",
    gap: 8,
  },
  tabBtn: {
    flex: 1,
    paddingVertical: 9,
    borderRadius: 10,
    alignItems: "center",
    backgroundColor: THEME.colors.surfaceMuted,
  },
  tabBtnActive: {
    backgroundColor: THEME.colors.surfaceAlt,
  },
  tabText: {
    fontSize: 13,
    fontWeight: "700",
    color: THEME.colors.inkMuted,
  },
  tabTextActive: {
    color: THEME.colors.primaryDark,
  },
  body: {
    flex: 1,
  },
  scrollContent: {
    padding: 14,
    gap: 14,
    paddingBottom: 24,
  },
  bottomTabBar: {
    flexDirection: "row",
    backgroundColor: THEME.colors.surface,
    borderTopWidth: 1,
    borderTopColor: THEME.colors.border,
    paddingHorizontal: 10,
    paddingVertical: 8,
    gap: 8,
  },
  bottomTabBtn: {
    flex: 1,
    minHeight: 50,
    borderRadius: 14,
    backgroundColor: THEME.colors.background,
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 6,
    gap: 2,
  },
  bottomTabBtnActive: {
    backgroundColor: THEME.colors.accent,
  },
  bottomTabCode: {
    fontSize: 10,
    fontWeight: "800",
    color: THEME.colors.inkMuted,
    letterSpacing: 0.6,
  },
  bottomTabCodeActive: {
    color: THEME.colors.ink,
  },
  bottomTabLabel: {
    fontSize: 12,
    fontWeight: "700",
    color: THEME.colors.ink,
  },
  bottomTabLabelActive: {
    color: THEME.colors.ink,
  },
});

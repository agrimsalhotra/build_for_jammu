import React, { useEffect, useMemo, useState } from "react";
import { Platform, SafeAreaView, ScrollView, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { CorridorExplorerScreen } from "./components/CorridorExplorerScreen.js";
import { ProfileScreen, type RiderProfile } from "./components/ProfileScreen.js";
import { QrScannerFlow } from "./components/QrScannerFlow.js";
import { TripHistoryScreen } from "./components/TripHistoryScreen.js";
import { WalletAndGroupBar } from "./components/WalletAndGroupBar.js";
import {
  ExpoSqliteSyncStorage,
  getCachedCorridorBundle,
  RiderSyncAdapter,
  SyncProvider,
} from "./lib/syncAdapter.js";
import {
  fetchWalletBalance,
  submitTripDispute,
  topUpWallet,
  type ActiveTrip,
  type LiveMatadorArrival,
  type TripHistoryItem,
} from "./lib/walletAndTrips.js";
import { RIDER_THEME } from "./theme.js";

type RiderTab = "EXPLORE" | "SCAN" | "TRIPS" | "PROFILE";

export interface RiderAppProps {
  riderId?: string;
  deviceId?: string;
  apiBaseUrl?: string;
  wsBaseUrl?: string;
  masterPublicKeyHex?: string;
  syncAdapter?: RiderSyncAdapter;
  initialAvailablePaise?: number;
  initialTrips?: TripHistoryItem[];
  initialArrivals?: LiveMatadorArrival[];
}

function generateUuidV4(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return "00000000-0000-4000-8000-000000000001";
}

export const App: React.FC<RiderAppProps> = ({
  riderId = "rider-jammu-001",
  deviceId = "rider-device-001",
  apiBaseUrl = "http://localhost:8080",
  wsBaseUrl = "ws://localhost:8080",
  masterPublicKeyHex = "0".repeat(64),
  syncAdapter: providedAdapter,
  initialAvailablePaise = 15000,
  initialTrips = [],
  initialArrivals = [],
}) => {
  const adapter = useMemo(
    () => providedAdapter ?? new RiderSyncAdapter(new ExpoSqliteSyncStorage()),
    [providedAdapter],
  );
  const bundle = useMemo(() => getCachedCorridorBundle(), []);

  const [activeTab, setActiveTab] = useState<RiderTab>("EXPLORE");
  const [tabHistory, setTabHistory] = useState<RiderTab[]>([]);
  const [scanTrigger, setScanTrigger] = useState<number>(0);
  const [riderProfile, setRiderProfile] = useState<RiderProfile | null>(null);
  const activeRiderId = riderProfile?.riderId ?? riderId;

  const navigateTo = (nextTab: RiderTab) => {
    if (nextTab === "SCAN") {
      setScanTrigger((prev) => prev + 1);
    }
    if (nextTab === activeTab) return;
    setTabHistory((prev) => [...prev, activeTab]);
    setActiveTab(nextTab);
  };

  const goBack = () => {
    setTabHistory((prev) => {
      if (prev.length === 0) return prev;
      const previous = prev[prev.length - 1]!;
      setActiveTab(previous);
      return prev.slice(0, -1);
    });
  };
  const [selectedCorridorId, setSelectedCorridorId] = useState<string>(
    bundle.corridors[0]?.id ?? "corr-jnp-bkc",
  );
  const [groupSize, setGroupSize] = useState<number>(1);
  const [availablePaise, setAvailablePaise] = useState<number>(initialAvailablePaise);
  const [heldPaise, setHeldPaise] = useState<number>(0);
  const [isTopUpLoading, setIsTopUpLoading] = useState(false);
  const [activeTrip, setActiveTrip] = useState<ActiveTrip | null>(null);
  const [trips, setTrips] = useState<TripHistoryItem[]>(initialTrips);

  const syncEndpointUrl = `${apiBaseUrl}/api/ticketing/sync/batch`;

  useEffect(() => {
    let mounted = true;
    fetchWalletBalance(apiBaseUrl, activeRiderId)
      .then((wallet) => {
        if (!mounted) return;
        setAvailablePaise(wallet.availablePaise);
        setHeldPaise(wallet.heldPaise);
      })
      .catch(() => {
        // Offline fallback: retain cached available/held balances
      });
    return () => {
      mounted = false;
    };
  }, [apiBaseUrl, activeRiderId]);

  const handleTopUp = async (amountPaise: number) => {
    setIsTopUpLoading(true);
    try {
      const updated = await topUpWallet(apiBaseUrl, activeRiderId, amountPaise);
      setAvailablePaise(updated.availablePaise);
      setHeldPaise(updated.heldPaise);
    } catch {
      // Optimistic local demo fallback when offline
      setAvailablePaise((prev) => prev + amountPaise);
    } finally {
      setIsTopUpLoading(false);
    }
  };

  const handleConfirmTapIn = async (params: {
    vehicleId: string;
    shiftId: string;
    corridorId: string;
    originStopId: string;
    passengerCount: number;
    heldPaise: number;
    ruleVersionId: string;
    qrSignature: string;
  }) => {
    const tripId = generateUuidV4();
    const nowIso = new Date().toISOString();

    await adapter.enqueueEvent({
      eventId: generateUuidV4(),
      deviceId,
      occurredAt: nowIso,
      type: "TAP_IN",
      payload: {
        tripId,
        passengerId: riderId,
        vehicleId: params.vehicleId,
        shiftId: params.shiftId,
        corridorId: params.corridorId,
        originStopId: params.originStopId,
        passengerCount: params.passengerCount,
        ruleVersionId: params.ruleVersionId,
      },
      signature: params.qrSignature,
    });

    const originStopName =
      bundle.stops.find((s) => s.id === params.originStopId)?.name ?? params.originStopId;

    setAvailablePaise((prev) => Math.max(0, prev - params.heldPaise));
    setHeldPaise((prev) => prev + params.heldPaise);
    setActiveTrip({
      tripId,
      vehicleId: params.vehicleId,
      registrationNumber: params.vehicleId,
      shiftId: params.shiftId,
      corridorId: params.corridorId,
      originStopId: params.originStopId,
      originStopName,
      totalBoardedCount: params.passengerCount,
      remainingCount: params.passengerCount,
      heldPaise: params.heldPaise,
      ruleVersionId: params.ruleVersionId,
      boardedAt: nowIso,
    });

    void adapter.flushQueue(syncEndpointUrl);
  };

  const handleConfirmTapOut = async (params: {
    tripId: string;
    destinationStopId: string;
    exitingCount: number;
    estimatedFarePaise: number;
    qrSignature: string;
  }) => {
    if (!activeTrip) return;
    const nowIso = new Date().toISOString();

    await adapter.enqueueEvent({
      eventId: generateUuidV4(),
      deviceId,
      occurredAt: nowIso,
      type: "TAP_OUT",
      payload: {
        tripId: activeTrip.tripId,
        passengerId: riderId,
        vehicleId: activeTrip.vehicleId,
        shiftId: activeTrip.shiftId,
        corridorId: activeTrip.corridorId,
        originStopId: activeTrip.originStopId,
        destinationStopId: params.destinationStopId,
        exitingCount: params.exitingCount,
        estimatedFarePaise: params.estimatedFarePaise,
      },
      signature: params.qrSignature,
    });

    const destStopName =
      bundle.stops.find((s) => s.id === params.destinationStopId)?.name ?? params.destinationStopId;

    const remainingAfter = activeTrip.remainingCount - params.exitingCount;
    const flushResult = await adapter.flushQueue(syncEndpointUrl);
    const synced = flushResult.acceptedEventIds.length > 0 && flushResult.pendingCount === 0;

    setTrips((prev) => [
      {
        tripId: remainingAfter > 0 ? generateUuidV4() : activeTrip.tripId,
        vehicleId: activeTrip.vehicleId,
        registrationNumber: activeTrip.registrationNumber,
        corridorId: activeTrip.corridorId,
        originStopName: activeTrip.originStopName,
        destinationStopName: destStopName,
        passengerCount: params.exitingCount,
        chargedPaise: params.estimatedFarePaise,
        status: synced ? "SETTLED" : "PENDING_SYNC",
        boardedAt: activeTrip.boardedAt,
        endedAt: nowIso,
      },
      ...prev,
    ]);

    if (remainingAfter > 0) {
      setActiveTrip({
        ...activeTrip,
        remainingCount: remainingAfter,
      });
    } else {
      const releaseDelta = Math.max(0, activeTrip.heldPaise - params.estimatedFarePaise);
      setHeldPaise((prev) => Math.max(0, prev - activeTrip.heldPaise));
      setAvailablePaise((prev) => prev + releaseDelta);
      setActiveTrip(null);
    }
  };

  const handleDisputeTrip = async (trip: TripHistoryItem) => {
    const res = await submitTripDispute(apiBaseUrl, {
      tripId: trip.tripId,
      passengerId: riderId,
      claimedFarePaise: Math.min(1000 * trip.passengerCount, trip.chargedPaise),
      reason: "Forgot to tap out — requesting stretch fare review",
    });

    setTrips((prev) =>
      prev.map((item) =>
        item.tripId === trip.tripId
          ? { ...item, status: "DISPUTED", disputeId: res.disputeId }
          : item,
      ),
    );
  };

  const fallbackCount = trips.filter((t) => t.status === "TIMEOUT_FALLBACK").length;

  return (
    <SyncProvider adapter={adapter} syncEndpointUrl={syncEndpointUrl}>
      <SafeAreaView style={styles.root}>
        <View style={styles.header}>
          <View style={styles.brandRow}>
            {tabHistory.length > 0 ? (
              <TouchableOpacity
                testID="header-back-btn"
                onPress={goBack}
                style={styles.backBtn}
              >
                <Text style={styles.backBtnText}>← Back</Text>
              </TouchableOpacity>
            ) : null}
            <View style={styles.logoBadge} testID="app-logo-badge">
              {Platform.OS === "web" ? (
                <svg
                  width="17"
                  height="17"
                  viewBox="0 0 24 24"
                  fill="none"
                  aria-label="Chinar Leaf Logo"
                >
                  <path
                    d="M12 2.2L13.8 6.4L16.2 5.4L15.4 8.6L19.8 7.5L18.4 10.6L21.4 11.6L17.6 13.8L19.2 15.8L15.2 15.8L14.4 17.6L12.6 16.9V21.8H11.4V16.9L9.6 17.6L8.8 15.8H4.8L6.4 13.8L2.6 11.6L5.6 10.6L4.2 7.5L8.6 8.6L7.8 5.4L10.2 6.4L12 2.2Z"
                    fill="#FFFFFF"
                  />
                </svg>
              ) : (
                <Text style={styles.logoText}>✦</Text>
              )}
            </View>
            <View>
              <Text style={styles.headerTitle}>Jammu Matador</Text>
              <Text style={styles.headerSub}>Smart Corridor Transit</Text>
            </View>
          </View>
          <View style={styles.headerRight}>
            {activeTrip ? (
              <TouchableOpacity
                testID="header-active-trip-pill"
                onPress={() => navigateTo("SCAN")}
                style={styles.headerOnboardPill}
              >
                <Text style={styles.headerOnboardText}>Onboard · Tap Out →</Text>
              </TouchableOpacity>
            ) : null}
            <TouchableOpacity
              testID="header-profile-btn"
              onPress={() => navigateTo("PROFILE")}
              style={[
                styles.profileBtn,
                activeTab === "PROFILE" && styles.profileBtnActive,
              ]}
            >
              <Text
                style={[
                  styles.profileBtnText,
                  activeTab === "PROFILE" && styles.profileBtnTextActive,
                ]}
              >
                {riderProfile ? riderProfile.name.split(" ")[0] : "Login / Profile"}
              </Text>
            </TouchableOpacity>
          </View>
        </View>

        {!(activeTab === "SCAN" && activeTrip) ? (
          <View style={styles.topScanWrap} testID="top-nav-bar">
            <TouchableOpacity
              testID="top-tab-scan"
              onPress={() => navigateTo("SCAN")}
              style={[
                styles.topScanHeroBtn,
                activeTab === "SCAN" && styles.topScanHeroBtnActive,
              ]}
            >
              <View style={styles.scanBtnInner}>
                <View style={styles.qrIconBox}>
                  <Text style={styles.qrIconText}>QR</Text>
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.topScanHeroText}>
                    {activeTrip ? "Scan QR to Tap Out" : "Scan Matador QR"}
                  </Text>
                  <Text style={styles.topScanHeroSub}>
                    {activeTrip
                      ? `Onboard ${activeTrip.registrationNumber} · Auto-calculate exit fare`
                      : "Auto-detect route & select riders"}
                  </Text>
                </View>
              </View>
            </TouchableOpacity>

            <View style={styles.secondaryTabRow}>
              {(
                [
                  { id: "EXPLORE", label: "Map & Fares" },
                  {
                    id: "TRIPS",
                    label: fallbackCount > 0 ? `Trips (${fallbackCount}!)` : `Trips (${trips.length})`,
                  },
                ] as const
              ).map((tab) => {
                const active = activeTab === tab.id;
                return (
                  <TouchableOpacity
                    key={tab.id}
                    testID={`top-tab-${tab.id.toLowerCase()}`}
                    onPress={() => navigateTo(tab.id)}
                    style={[styles.tabBtn, active && styles.tabBtnActive]}
                  >
                    <Text style={[styles.tabText, active && styles.tabTextActive]}>
                      {tab.label}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>
          </View>
        ) : null}

        {(activeTab === "SCAN" && !activeTrip) || activeTab === "PROFILE" ? (
          <WalletAndGroupBar
            availablePaise={availablePaise}
            heldPaise={heldPaise}
            groupSize={groupSize}
            onChangeGroupSize={setGroupSize}
            onTopUp={handleTopUp}
            isTopUpLoading={isTopUpLoading}
          />
        ) : null}

        {activeTrip && activeTab !== "SCAN" ? (
          <TouchableOpacity
            testID="global-active-trip-banner"
            onPress={() => navigateTo("SCAN")}
            style={styles.activeBanner}
          >
            <View style={{ flex: 1 }}>
              <Text style={styles.activeBannerTitle}>
                Onboard {activeTrip.registrationNumber} · {activeTrip.remainingCount} rider(s)
              </Text>
              <Text style={styles.activeBannerSub}>
                Boarded at {activeTrip.originStopName} · Hold {activeTrip.heldPaise / 100} INR
              </Text>
            </View>
            <Text style={styles.activeBannerAction}>Tap Out →</Text>
          </TouchableOpacity>
        ) : null}

        <View style={styles.body}>
          {activeTab === "EXPLORE" ? (
            <CorridorExplorerScreen
              apiBaseUrl={apiBaseUrl}
              wsBaseUrl={wsBaseUrl}
              corridors={bundle.corridors}
              stops={bundle.stops}
              fareSnapshots={bundle.fareSnapshots}
              selectedCorridorId={selectedCorridorId}
              onSelectCorridor={setSelectedCorridorId}
              groupSize={groupSize}
              onChangeGroupSize={setGroupSize}
              isOnline={adapter.getOnline()}
              initialArrivals={initialArrivals}
              onPressScanQr={() => navigateTo("SCAN")}
            />
          ) : null}

          {activeTab === "SCAN" ? (
            <ScrollView style={{ flex: 1 }}>
              <QrScannerFlow
                riderId={activeRiderId}
                deviceId={deviceId}
                masterPublicKeyHex={masterPublicKeyHex}
                corridors={bundle.corridors}
                stops={bundle.stops}
                fareSnapshots={bundle.fareSnapshots}
                availablePaise={availablePaise}
                groupSize={groupSize}
                onChangeGroupSize={setGroupSize}
                onRouteDetected={setSelectedCorridorId}
                activeTrip={activeTrip}
                scanTrigger={scanTrigger}
                onConfirmTapIn={handleConfirmTapIn}
                onConfirmTapOut={handleConfirmTapOut}
              />
            </ScrollView>
          ) : null}

          {activeTab === "TRIPS" ? (
            <TripHistoryScreen trips={trips} onDisputeTrip={handleDisputeTrip} />
          ) : null}

          {activeTab === "PROFILE" ? (
            <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: RIDER_THEME.spacing.md }}>
              <ProfileScreen
                profile={riderProfile}
                onLoginSuccess={(nextProfile) => setRiderProfile(nextProfile)}
                onLogout={() => setRiderProfile(null)}
              />
            </ScrollView>
          ) : null}
        </View>

        <View style={styles.bottomTabBar} testID="bottom-tab-bar">
          {(
            [
              { id: "EXPLORE", label: "Explore", code: "MAP" },
              { id: "SCAN", label: activeTrip ? "Tap Out" : "Scan QR", code: "QR" },
              {
                id: "TRIPS",
                label: fallbackCount > 0 ? `Trips (${fallbackCount}!)` : `Trips (${trips.length})`,
                code: "LOG",
              },
            ] as const
          ).map((tab) => {
            const active = activeTab === tab.id;
            return (
              <TouchableOpacity
                key={`bottom-${tab.id}`}
                testID={`bottom-tab-${tab.id.toLowerCase()}`}
                onPress={() => navigateTo(tab.id)}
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
              </TouchableOpacity>
            );
          })}
        </View>

        <View style={styles.crewFooterBar}>
          <Text style={styles.crewFooterLabel}>Conductor or Driver?</Text>
          <TouchableOpacity
            testID="crew-app-link"
            accessibilityRole="link"
            onPress={() => {
              if (typeof globalThis !== "undefined" && "open" in globalThis && typeof globalThis.open === "function") {
                globalThis.open("https://jammu-crew-app.vercel.app", "_blank", "noopener,noreferrer");
              }
            }}
            style={styles.crewFooterBtn}
          >
            <Text style={styles.crewFooterBtnText}>Open Crew App ↗</Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    </SyncProvider>
  );
};

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: RIDER_THEME.colors.bg },
  header: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingHorizontal: RIDER_THEME.spacing.md,
    paddingTop: 8,
    paddingBottom: 6,
    backgroundColor: RIDER_THEME.colors.surface,
    borderBottomWidth: 1,
    borderBottomColor: RIDER_THEME.colors.border,
  },
  brandRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  logoBadge: {
    width: 28,
    height: 28,
    borderRadius: 8,
    backgroundColor: RIDER_THEME.colors.accent,
    alignItems: "center",
    justifyContent: "center",
  },
  logoText: { color: RIDER_THEME.colors.white, fontSize: 13, fontWeight: "800" },
  headerTitle: { fontSize: 15, fontWeight: "800", color: "#E5A800" },
  headerSub: { fontSize: 10, color: RIDER_THEME.colors.textMuted },
  headerRight: { flexDirection: "row", alignItems: "center", gap: 6 },
  backBtn: {
    paddingHorizontal: 8,
    paddingVertical: 5,
    borderRadius: RIDER_THEME.radius.sm,
    backgroundColor: RIDER_THEME.colors.surfaceMuted,
    borderWidth: 1,
    borderColor: RIDER_THEME.colors.border,
  },
  backBtnText: { fontSize: 12, fontWeight: "800", color: RIDER_THEME.colors.text },
  profileBtn: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: RIDER_THEME.radius.pill,
    backgroundColor: RIDER_THEME.colors.surfaceMuted,
    borderWidth: 1,
    borderColor: RIDER_THEME.colors.border,
  },
  profileBtnActive: {
    backgroundColor: RIDER_THEME.colors.primary,
    borderColor: RIDER_THEME.colors.primary,
  },
  profileBtnText: { fontSize: 12, fontWeight: "700", color: RIDER_THEME.colors.text },
  profileBtnTextActive: { color: RIDER_THEME.colors.white },
  topScanWrap: {
    backgroundColor: RIDER_THEME.colors.surface,
    borderBottomWidth: 1,
    borderBottomColor: RIDER_THEME.colors.border,
    paddingHorizontal: RIDER_THEME.spacing.md,
    paddingTop: 10,
    paddingBottom: 10,
    gap: 8,
  },
  topScanHeroBtn: {
    minHeight: 62,
    borderRadius: RIDER_THEME.radius.md,
    backgroundColor: RIDER_THEME.colors.accent,
    justifyContent: "center",
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  scanBtnInner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  qrIconBox: {
    width: 38,
    height: 38,
    borderRadius: 10,
    backgroundColor: "rgba(28,28,28,0.1)",
    borderWidth: 1,
    borderColor: "rgba(28,28,28,0.22)",
    alignItems: "center",
    justifyContent: "center",
  },
  qrIconText: {
    color: RIDER_THEME.colors.text,
    fontSize: 13,
    fontWeight: "800",
    fontFamily: RIDER_THEME.fonts.mono,
  },
  topScanHeroBtnActive: {
    backgroundColor: "#E5B522",
  },
  topScanHeroText: {
    color: RIDER_THEME.colors.text,
    fontSize: 17,
    fontWeight: "800",
  },
  topScanHeroSub: {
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
    borderRadius: RIDER_THEME.radius.sm,
    alignItems: "center",
    backgroundColor: RIDER_THEME.colors.surfaceMuted,
  },
  tabBtnActive: { backgroundColor: RIDER_THEME.colors.primarySoft },
  tabText: { fontSize: 13, fontWeight: "700", color: RIDER_THEME.colors.textMuted },
  tabTextActive: { color: RIDER_THEME.colors.primaryDark },
  headerOnboardPill: {
    backgroundColor: RIDER_THEME.colors.primarySoft,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: RIDER_THEME.radius.pill,
  },
  headerOnboardText: { fontSize: 12, fontWeight: "800", color: RIDER_THEME.colors.primaryDark },
  activeBanner: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: RIDER_THEME.colors.primary,
    marginHorizontal: RIDER_THEME.spacing.md,
    marginTop: RIDER_THEME.spacing.xs,
    paddingHorizontal: RIDER_THEME.spacing.md,
    paddingVertical: 10,
    borderRadius: RIDER_THEME.radius.md,
    gap: 8,
  },
  activeBannerTitle: { color: RIDER_THEME.colors.white, fontSize: 13, fontWeight: "800" },
  activeBannerSub: { color: "rgba(255,255,255,0.85)", fontSize: 11 },
  activeBannerAction: { color: RIDER_THEME.colors.white, fontSize: 13, fontWeight: "800" },
  body: { flex: 1 },
  bottomTabBar: {
    flexDirection: "row",
    backgroundColor: RIDER_THEME.colors.surface,
    borderTopWidth: 1,
    borderTopColor: RIDER_THEME.colors.border,
    paddingHorizontal: 10,
    paddingVertical: 8,
    gap: 8,
  },
  bottomTabBtn: {
    flex: 1,
    minHeight: 50,
    borderRadius: RIDER_THEME.radius.md,
    backgroundColor: RIDER_THEME.colors.bg,
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 6,
    gap: 2,
  },
  bottomTabBtnActive: {
    backgroundColor: RIDER_THEME.colors.primary,
  },
  bottomTabCode: {
    fontSize: 10,
    fontWeight: "800",
    color: RIDER_THEME.colors.textMuted,
    letterSpacing: 0.6,
  },
  bottomTabCodeActive: {
    color: RIDER_THEME.colors.accent,
  },
  bottomTabLabel: {
    fontSize: 12,
    fontWeight: "700",
    color: RIDER_THEME.colors.text,
  },
  bottomTabLabelActive: {
    color: RIDER_THEME.colors.white,
  },
  crewFooterBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 14,
    paddingVertical: 6,
    backgroundColor: RIDER_THEME.colors.primary,
  },
  crewFooterLabel: {
    fontSize: 11,
    fontWeight: "600",
    color: "rgba(255,255,255,0.8)",
  },
  crewFooterBtn: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: RIDER_THEME.radius.pill,
    backgroundColor: RIDER_THEME.colors.accent,
  },
  crewFooterBtnText: {
    fontSize: 11,
    fontWeight: "800",
    color: RIDER_THEME.colors.primary,
  },
});

export default App;

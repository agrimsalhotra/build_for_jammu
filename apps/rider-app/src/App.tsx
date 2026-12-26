import React, { useEffect, useMemo, useState } from "react";
import { SafeAreaView, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { CorridorExplorerScreen } from "./components/CorridorExplorerScreen.js";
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
  type TripHistoryItem,
} from "./lib/walletAndTrips.js";
import { RIDER_THEME } from "./theme.js";

type RiderTab = "EXPLORE" | "SCAN" | "TRIPS";

export interface RiderAppProps {
  riderId?: string;
  deviceId?: string;
  apiBaseUrl?: string;
  wsBaseUrl?: string;
  masterPublicKeyHex?: string;
  syncAdapter?: RiderSyncAdapter;
  initialAvailablePaise?: number;
  initialTrips?: TripHistoryItem[];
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
}) => {
  const adapter = useMemo(
    () => providedAdapter ?? new RiderSyncAdapter(new ExpoSqliteSyncStorage()),
    [providedAdapter],
  );
  const bundle = useMemo(() => getCachedCorridorBundle(), []);

  const [activeTab, setActiveTab] = useState<RiderTab>("EXPLORE");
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
    fetchWalletBalance(apiBaseUrl, riderId)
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
  }, [apiBaseUrl, riderId]);

  const handleTopUp = async (amountPaise: number) => {
    setIsTopUpLoading(true);
    try {
      const updated = await topUpWallet(apiBaseUrl, riderId, amountPaise);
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

  return (
    <SyncProvider adapter={adapter} syncEndpointUrl={syncEndpointUrl}>
      <SafeAreaView style={styles.root}>
        <View style={styles.header}>
          <Text style={styles.headerTitle}>Jammu Matador Rider</Text>
          <Text style={styles.headerSub}>Smart Corridor Transit</Text>
        </View>

        <WalletAndGroupBar
          availablePaise={availablePaise}
          heldPaise={heldPaise}
          groupSize={groupSize}
          onChangeGroupSize={setGroupSize}
          onTopUp={handleTopUp}
          isTopUpLoading={isTopUpLoading}
        />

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
            />
          ) : null}

          {activeTab === "SCAN" ? (
            <QrScannerFlow
              riderId={riderId}
              deviceId={deviceId}
              masterPublicKeyHex={masterPublicKeyHex}
              stops={bundle.stops}
              fareSnapshots={bundle.fareSnapshots}
              availablePaise={availablePaise}
              groupSize={groupSize}
              activeTrip={activeTrip}
              onConfirmTapIn={handleConfirmTapIn}
              onConfirmTapOut={handleConfirmTapOut}
            />
          ) : null}

          {activeTab === "TRIPS" ? (
            <TripHistoryScreen trips={trips} onDisputeTrip={handleDisputeTrip} />
          ) : null}
        </View>

        <View style={styles.tabBar}>
          {(
            [
              { id: "EXPLORE", label: "Corridors" },
              { id: "SCAN", label: activeTrip ? "Tap Out" : "Scan QR" },
              { id: "TRIPS", label: "Trips" },
            ] as const
          ).map((tab) => {
            const active = activeTab === tab.id;
            return (
              <TouchableOpacity
                key={tab.id}
                onPress={() => setActiveTab(tab.id)}
                style={[styles.tabBtn, active && styles.tabBtnActive]}
              >
                <Text style={[styles.tabText, active && styles.tabTextActive]}>{tab.label}</Text>
              </TouchableOpacity>
            );
          })}
        </View>
      </SafeAreaView>
    </SyncProvider>
  );
};

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: RIDER_THEME.colors.bg },
  header: {
    paddingHorizontal: RIDER_THEME.spacing.md,
    paddingTop: RIDER_THEME.spacing.sm,
    paddingBottom: RIDER_THEME.spacing.xs,
    backgroundColor: RIDER_THEME.colors.surface,
    borderBottomWidth: 1,
    borderBottomColor: RIDER_THEME.colors.border,
  },
  headerTitle: { fontSize: 18, fontWeight: "800", color: RIDER_THEME.colors.text },
  headerSub: { fontSize: 12, color: RIDER_THEME.colors.textMuted },
  body: { flex: 1 },
  tabBar: {
    flexDirection: "row",
    backgroundColor: RIDER_THEME.colors.surface,
    borderTopWidth: 1,
    borderTopColor: RIDER_THEME.colors.border,
    padding: 8,
    gap: 8,
  },
  tabBtn: {
    flex: 1,
    paddingVertical: 12,
    borderRadius: RIDER_THEME.radius.sm,
    alignItems: "center",
  },
  tabBtnActive: { backgroundColor: RIDER_THEME.colors.primarySoft },
  tabText: { fontSize: 14, fontWeight: "700", color: RIDER_THEME.colors.textMuted },
  tabTextActive: { color: RIDER_THEME.colors.primaryDark },
});

export default App;

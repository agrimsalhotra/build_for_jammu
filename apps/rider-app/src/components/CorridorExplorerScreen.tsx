import React, { useEffect, useMemo, useState } from "react";
import { ScrollView, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import type { Corridor, FareRuleSnapshot, HubStop } from "@jammu/contracts";
import { computePreBoardingEstimate } from "../lib/fareGuardrails.js";
import {
  mapOccupancyToBadge,
  type LiveMatadorArrival,
  type OccupancyBadge,
} from "../lib/walletAndTrips.js";
import { formatRupees, RIDER_THEME } from "../theme.js";
import { CorridorMapView } from "./CorridorMapView.js";

export interface CorridorExplorerProps {
  apiBaseUrl: string;
  wsBaseUrl: string;
  corridors: readonly Corridor[];
  stops: readonly HubStop[];
  fareSnapshots: readonly FareRuleSnapshot[];
  selectedCorridorId: string;
  onSelectCorridor: (corridorId: string) => void;
  groupSize: number;
  onChangeGroupSize: (count: number) => void;
  isOnline: boolean;
  initialArrivals?: LiveMatadorArrival[];
  onPressScanQr?: () => void;
}

function getBadgeColors(badge: OccupancyBadge): { bg: string; fg: string } {
  switch (badge) {
    case "Packed":
      return { bg: RIDER_THEME.colors.dangerSoft, fg: RIDER_THEME.colors.danger };
    case "Standing":
      return { bg: RIDER_THEME.colors.warningSoft, fg: RIDER_THEME.colors.warning };
    default:
      return { bg: RIDER_THEME.colors.successSoft, fg: RIDER_THEME.colors.success };
  }
}

export const CorridorExplorerScreen: React.FC<CorridorExplorerProps> = ({
  apiBaseUrl,
  wsBaseUrl,
  corridors,
  stops,
  fareSnapshots,
  selectedCorridorId,
  onSelectCorridor,
  groupSize,
  onChangeGroupSize: _onChangeGroupSize,
  isOnline,
  initialArrivals = [],
  onPressScanQr,
}) => {
  const [showStopPicker, setShowStopPicker] = useState(false);
  const corridorStops = useMemo(
    () =>
      stops
        .filter((s) => s.corridorId === selectedCorridorId)
        .sort((a, b) => a.sequenceOrder - b.sequenceOrder),
    [stops, selectedCorridorId],
  );

  const [originStopId, setOriginStopId] = useState<string>(corridorStops[0]?.id ?? "");
  const [destinationStopId, setDestinationStopId] = useState<string>(
    corridorStops[corridorStops.length - 1]?.id ?? "",
  );
  const [arrivals, setArrivals] = useState<LiveMatadorArrival[]>(initialArrivals);
  const [nearbyArrivals, setNearbyArrivals] = useState<LiveMatadorArrival[]>(initialArrivals);
  const [feedMode, setFeedMode] = useState<"WS" | "POLLING" | "OFFLINE">(
    isOnline ? "WS" : "OFFLINE",
  );

  useEffect(() => {
    setOriginStopId(corridorStops[0]?.id ?? "");
    setDestinationStopId(corridorStops[corridorStops.length - 1]?.id ?? "");
  }, [corridorStops]);

  useEffect(() => {
    if (!isOnline) {
      setFeedMode("OFFLINE");
      return;
    }

    let cancelled = false;
    let pollTimer: ReturnType<typeof setInterval> | null = null;
    let ws: WebSocket | null = null;

    const pollAllNearby = async () => {
      try {
        const results = await Promise.all(
          corridors.map(async (c) => {
            const res = await fetch(
              `${apiBaseUrl}/api/telemetry/corridors/${encodeURIComponent(c.id)}/live`,
            );
            if (!res.ok) return [];
            const data = (await res.json()) as {
              vehicles?: Array<{
                vehicleId: string;
                registrationNumber?: string;
                shiftId?: string;
                lat?: number;
                lon?: number;
                distanceAlongCorridorMeters?: number;
                lastPassedStopId?: string;
                nextStopId?: string;
                etaMinutes?: number;
                occupancyBadge?: string;
                status?: string;
              }>;
            };
            if (!Array.isArray(data.vehicles)) return [];
            return data.vehicles.map((v) => ({
              vehicleId: v.vehicleId,
              registrationNumber: v.registrationNumber ?? v.vehicleId,
              corridorId: c.id,
              shiftId: v.shiftId ?? "",
              lat: v.lat,
              lon: v.lon,
              distanceAlongCorridorMeters: v.distanceAlongCorridorMeters,
              lastPassedStopId: v.lastPassedStopId ?? "",
              lastPassedStopName:
                stops.find((s) => s.id === v.lastPassedStopId)?.name ?? "En route",
              nextStopId: v.nextStopId ?? "",
              nextStopName:
                stops.find((s) => s.id === v.nextStopId)?.name ?? "Next Hub",
              etaMinutes: v.etaMinutes ?? 5,
              occupancyBadge: mapOccupancyToBadge(v.occupancyBadge),
              isEstimatedDeadReckoning: v.status === "ESTIMATED",
            }));
          }),
        );
        const flat = results.flat();
        if (!cancelled && flat.length > 0) {
          setNearbyArrivals(flat);
        }
      } catch {
        // Keep last known nearby arrivals when backend is offline
      }
    };

    const pollLive = async () => {
      try {
        const res = await fetch(
          `${apiBaseUrl}/api/telemetry/corridors/${encodeURIComponent(selectedCorridorId)}/live`,
        );
        if (!res.ok) return;
        const data = (await res.json()) as {
          vehicles?: Array<{
            vehicleId: string;
            registrationNumber?: string;
            shiftId?: string;
            lat?: number;
            lon?: number;
            distanceAlongCorridorMeters?: number;
            lastPassedStopId?: string;
            nextStopId?: string;
            etaMinutes?: number;
            occupancyBadge?: string;
            status?: string;
          }>;
        };
        if (cancelled || !Array.isArray(data.vehicles)) return;
        setArrivals(
          data.vehicles.map((v) => ({
            vehicleId: v.vehicleId,
            registrationNumber: v.registrationNumber ?? v.vehicleId,
            corridorId: selectedCorridorId,
            shiftId: v.shiftId ?? "",
            lat: v.lat,
            lon: v.lon,
            distanceAlongCorridorMeters: v.distanceAlongCorridorMeters,
            lastPassedStopId: v.lastPassedStopId ?? "",
            lastPassedStopName:
              corridorStops.find((s) => s.id === v.lastPassedStopId)?.name ?? "En route",
            nextStopId: v.nextStopId ?? "",
            nextStopName:
              corridorStops.find((s) => s.id === v.nextStopId)?.name ?? "Next Hub",
            etaMinutes: v.etaMinutes ?? 5,
            occupancyBadge: mapOccupancyToBadge(v.occupancyBadge),
            isEstimatedDeadReckoning: v.status === "ESTIMATED",
          })),
        );
      } catch {
        // Keep last cached arrivals when network drops
      }
    };

    try {
      if (typeof WebSocket !== "undefined") {
        ws = new WebSocket(
          `${wsBaseUrl}/api/telemetry/ws/corridors/${encodeURIComponent(selectedCorridorId)}`,
        );
        setFeedMode("WS");
        ws.onmessage = (event) => {
          try {
            const msg = JSON.parse(String(event.data)) as { vehicles?: LiveMatadorArrival[] };
            if (!cancelled && Array.isArray(msg.vehicles)) {
              setArrivals(
                msg.vehicles.map((v) => ({
                  ...v,
                  occupancyBadge: mapOccupancyToBadge(v.occupancyBadge),
                })),
              );
            }
          } catch {
            // ignore malformed frame
          }
        };
        ws.onerror = () => {
          if (!cancelled) {
            setFeedMode("POLLING");
            void pollLive();
          }
        };
      } else {
        setFeedMode("POLLING");
      }
    } catch {
      setFeedMode("POLLING");
    }

    void pollLive();
    void pollAllNearby();
    pollTimer = setInterval(() => {
      void pollLive();
      void pollAllNearby();
    }, 10000);

    return () => {
      cancelled = true;
      if (pollTimer) clearInterval(pollTimer);
      if (ws && ws.readyState <= 1) ws.close();
    };
  }, [apiBaseUrl, wsBaseUrl, selectedCorridorId, isOnline, corridorStops]);

  const fareEstimate = useMemo(() => {
    if (!originStopId) return null;
    try {
      return computePreBoardingEstimate({
        corridorId: selectedCorridorId,
        originStopId,
        destinationStopId: destinationStopId || null,
        passengerCount: groupSize,
        snapshots: fareSnapshots,
      });
    } catch {
      return null;
    }
  }, [selectedCorridorId, originStopId, destinationStopId, groupSize, fareSnapshots]);

  const sortedArrivals = useMemo(
    () => [...arrivals].sort((a, b) => a.etaMinutes - b.etaMinutes),
    [arrivals],
  );
  const originStopName =
    corridorStops.find((s) => s.id === originStopId)?.name ?? "Select start";
  const destStopName =
    corridorStops.find((s) => s.id === destinationStopId)?.name ?? "Select end";

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      <View style={styles.pillRow}>
        {corridors.map((corridor) => {
          const active = corridor.id === selectedCorridorId;
          return (
            <TouchableOpacity
              key={corridor.id}
              accessibilityRole="button"
              onPress={() => onSelectCorridor(corridor.id)}
              style={[styles.pill, active && styles.pillActive]}
            >
              <Text style={[styles.pillText, active && styles.pillTextActive]}>
                {corridor.code} · {corridor.name}
              </Text>
            </TouchableOpacity>
          );
        })}
      </View>

      <CorridorMapView
        corridor={corridors.find((c) => c.id === selectedCorridorId)}
        allCorridors={corridors}
        stops={corridorStops}
        allStops={stops}
        arrivals={sortedArrivals}
        nearbyArrivals={nearbyArrivals}
        originStopId={originStopId}
        destinationStopId={destinationStopId}
        onSelectOriginStop={setOriginStopId}
        onSelectDestinationStop={setDestinationStopId}
        isOnline={isOnline}
      />

      <View style={styles.bottomSheet} testID="uber-rapido-bottom-sheet">
        <View style={styles.sheetHandle} />

        {/* Uber/Rapido-style "Where to?" Hub Stretch Pill */}
        <TouchableOpacity
          testID="hub-stretch-pill"
          onPress={() => setShowStopPicker((prev) => !prev)}
          style={styles.whereToPill}
        >
          <View style={styles.whereToDots}>
            <View style={styles.dotOrigin} />
            <View style={styles.dotLine} />
            <View style={styles.dotDest} />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={styles.whereToLabel}>BOARDING → DESTINATION HUB</Text>
            <Text style={styles.whereToValue}>
              {originStopName} → {destStopName}
            </Text>
          </View>
          <Text style={styles.editStopsText}>
            {showStopPicker ? "Done" : "Change"}
          </Text>
        </TouchableOpacity>

        {showStopPicker ? (
          <View style={styles.stopPickerWrap}>
            <Text style={styles.label}>Boarding Hub</Text>
            <View style={styles.pillRow}>
              {corridorStops.map((stop) => {
                const active = stop.id === originStopId;
                return (
                  <TouchableOpacity
                    key={`orig-${stop.id}`}
                    onPress={() => setOriginStopId(stop.id)}
                    style={[styles.stopChip, active && styles.stopChipActive]}
                  >
                    <Text style={[styles.stopChipText, active && styles.stopChipTextActive]}>
                      {stop.name}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>

            <Text style={styles.label}>Destination Hub</Text>
            <View style={styles.pillRow}>
              {corridorStops.map((stop) => {
                const active = stop.id === destinationStopId;
                return (
                  <TouchableOpacity
                    key={`dest-${stop.id}`}
                    onPress={() => setDestinationStopId(stop.id)}
                    style={[styles.stopChip, active && styles.stopChipActive]}
                  >
                    <Text style={[styles.stopChipText, active && styles.stopChipTextActive]}>
                      {stop.name}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>
          </View>
        ) : null}

        {fareEstimate ? (
          <View style={styles.estimateRow} testID="fare-estimate-box">
            <View>
              <Text style={styles.estimateAmount}>
                {formatRupees(fareEstimate.totalFarePaise)}
              </Text>
              <Text style={styles.metaText}>
                {fareEstimate.stopsTraveled} stop(s) · {formatRupees(fareEstimate.unitFarePaise)} ×{" "}
                {fareEstimate.passengerCount} rider(s)
              </Text>
            </View>
            {onPressScanQr ? (
              <TouchableOpacity
                testID="explore-scan-cta"
                onPress={onPressScanQr}
                style={styles.boardCtaBtn}
              >
                <Text style={styles.boardCtaText}>Scan QR to Board</Text>
              </TouchableOpacity>
            ) : null}
          </View>
        ) : null}

        <View style={styles.sheetSectionHeader}>
          <Text style={styles.cardTitle}>Approaching Matadors</Text>
          <Text style={styles.metaText}>
            {feedMode === "OFFLINE" ? "Offline Cache" : feedMode === "WS" ? "Live WS" : "Polling"}
          </Text>
        </View>

        {sortedArrivals.length === 0 ? (
          <Text style={styles.emptyText}>
            No live Matadors reported on this corridor yet. You can still scan a conductor QR to board offline.
          </Text>
        ) : (
          sortedArrivals.map((matador, idx) => {
            const badgeStyle = getBadgeColors(matador.occupancyBadge);
            return (
              <View
                key={matador.vehicleId}
                testID={`matador-ride-card-${matador.vehicleId}`}
                style={[styles.rideCard, idx === 0 && styles.rideCardSelected]}
              >
                <View style={styles.rideIconBox}>
                  <Text style={styles.rideIconCode}>MAT</Text>
                </View>
                <View style={{ flex: 1 }}>
                  <View style={styles.vehicleHeaderRow}>
                    <Text style={styles.vehicleTitle}>{matador.registrationNumber}</Text>
                    <View style={[styles.badge, { backgroundColor: badgeStyle.bg }]}>
                      <Text style={[styles.badgeText, { color: badgeStyle.fg }]}>
                        {matador.occupancyBadge}
                      </Text>
                    </View>
                  </View>
                  <Text style={styles.metaText}>
                    {matador.etaMinutes} min away · Next: {matador.nextStopName}
                    {matador.isEstimatedDeadReckoning ? " (Est.)" : ""}
                  </Text>
                </View>
                <View style={styles.rideFareCol}>
                  <Text style={styles.rideFareText}>
                    {fareEstimate ? formatRupees(fareEstimate.totalFarePaise) : "₹15"}
                  </Text>
                  <Text style={styles.rideEtaTag}>
                    {idx === 0 ? "Fastest" : `${matador.etaMinutes}m`}
                  </Text>
                </View>
              </View>
            );
          })
        )}
      </View>
    </ScrollView>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: RIDER_THEME.colors.bg },
  content: { padding: RIDER_THEME.spacing.md, gap: RIDER_THEME.spacing.md },
  sectionTitle: { fontSize: 16, fontWeight: "700", color: RIDER_THEME.colors.text },
  pillRow: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  pill: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: RIDER_THEME.radius.pill,
    backgroundColor: RIDER_THEME.colors.surface,
    borderWidth: 1,
    borderColor: RIDER_THEME.colors.border,
  },
  pillActive: {
    backgroundColor: RIDER_THEME.colors.primary,
    borderColor: RIDER_THEME.colors.primary,
  },
  pillText: { fontSize: 13, fontWeight: "600", color: RIDER_THEME.colors.text },
  pillTextActive: { color: RIDER_THEME.colors.white },
  card: {
    backgroundColor: RIDER_THEME.colors.surface,
    borderRadius: RIDER_THEME.radius.md,
    padding: RIDER_THEME.spacing.md,
    borderWidth: 1,
    borderColor: RIDER_THEME.colors.border,
    gap: 10,
  },
  bottomSheet: {
    backgroundColor: RIDER_THEME.colors.surface,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderBottomLeftRadius: RIDER_THEME.radius.lg,
    borderBottomRightRadius: RIDER_THEME.radius.lg,
    padding: RIDER_THEME.spacing.md,
    borderWidth: 1,
    borderColor: RIDER_THEME.colors.border,
    gap: 12,
    marginTop: -6,
  },
  sheetHandle: {
    alignSelf: "center",
    width: 40,
    height: 4,
    borderRadius: 2,
    backgroundColor: RIDER_THEME.colors.border,
    marginBottom: 2,
  },
  whereToPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    backgroundColor: RIDER_THEME.colors.surfaceMuted,
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: RIDER_THEME.colors.border,
  },
  whereToDots: {
    alignItems: "center",
    gap: 2,
  },
  dotOrigin: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: RIDER_THEME.colors.primary,
  },
  dotLine: {
    width: 2,
    height: 10,
    backgroundColor: RIDER_THEME.colors.textMuted,
  },
  dotDest: {
    width: 8,
    height: 8,
    borderRadius: 2,
    backgroundColor: "#7C3AED",
  },
  whereToLabel: {
    fontSize: 10,
    fontWeight: "800",
    color: RIDER_THEME.colors.textMuted,
  },
  whereToValue: {
    fontSize: 14,
    fontWeight: "800",
    color: RIDER_THEME.colors.text,
    marginTop: 1,
  },
  sheetSectionHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginTop: 4,
  },
  rideCard: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    padding: 12,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: RIDER_THEME.colors.border,
    backgroundColor: RIDER_THEME.colors.surface,
  },
  rideCardSelected: {
    borderWidth: 2,
    borderColor: RIDER_THEME.colors.primary,
    backgroundColor: RIDER_THEME.colors.primarySoft,
  },
  rideIconBox: {
    width: 42,
    height: 42,
    borderRadius: 11,
    backgroundColor: RIDER_THEME.colors.text,
    alignItems: "center",
    justifyContent: "center",
  },
  rideIconCode: {
    fontSize: 11,
    fontWeight: "800",
    color: RIDER_THEME.colors.white,
    fontFamily: RIDER_THEME.fonts.mono,
  },
  rideFareCol: {
    alignItems: "flex-end",
  },
  rideFareText: {
    fontSize: 16,
    fontWeight: "800",
    color: RIDER_THEME.colors.text,
  },
  rideEtaTag: {
    fontSize: 11,
    fontWeight: "700",
    color: RIDER_THEME.colors.success,
    marginTop: 2,
  },
  rowBetween: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  cardTitle: { fontSize: 15, fontWeight: "700", color: RIDER_THEME.colors.text },
  metaText: { fontSize: 12, color: RIDER_THEME.colors.textMuted },
  emptyText: { fontSize: 13, color: RIDER_THEME.colors.textMuted },
  arrivalRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: 8,
    borderTopWidth: 1,
    borderTopColor: RIDER_THEME.colors.surfaceMuted,
  },
  vehicleTitle: { fontSize: 14, fontWeight: "700", color: RIDER_THEME.colors.text },
  badge: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: RIDER_THEME.radius.pill },
  badgeText: { fontSize: 12, fontWeight: "700" },
  label: { fontSize: 13, fontWeight: "600", color: RIDER_THEME.colors.text, marginTop: 4 },
  stopChip: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: RIDER_THEME.radius.sm,
    backgroundColor: RIDER_THEME.colors.surfaceMuted,
  },
  stopChipActive: { backgroundColor: RIDER_THEME.colors.primarySoft },
  stopChipText: { fontSize: 12, color: RIDER_THEME.colors.text },
  stopChipTextActive: { fontWeight: "700", color: RIDER_THEME.colors.primaryDark },
  editStopsBtn: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: RIDER_THEME.radius.sm,
    backgroundColor: RIDER_THEME.colors.surfaceMuted,
  },
  editStopsText: { fontSize: 12, fontWeight: "700", color: RIDER_THEME.colors.primaryDark },
  stopPickerWrap: { gap: 6, paddingTop: 4 },
  estimateRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    backgroundColor: RIDER_THEME.colors.primarySoft,
    padding: 12,
    borderRadius: RIDER_THEME.radius.sm,
    gap: 8,
  },
  boardCtaBtn: {
    backgroundColor: RIDER_THEME.colors.primary,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: RIDER_THEME.radius.sm,
  },
  boardCtaText: { color: RIDER_THEME.colors.white, fontSize: 13, fontWeight: "800" },
  vehicleHeaderRow: { flexDirection: "row", alignItems: "center", gap: 6 },
  nextBadge: {
    backgroundColor: RIDER_THEME.colors.primarySoft,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: RIDER_THEME.radius.pill,
  },
  nextBadgeText: { fontSize: 10, fontWeight: "800", color: RIDER_THEME.colors.primaryDark },
  countButton: {
    width: 40,
    height: 40,
    borderRadius: RIDER_THEME.radius.sm,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: RIDER_THEME.colors.surfaceMuted,
  },
  countButtonActive: { backgroundColor: RIDER_THEME.colors.primary },
  countButtonText: { fontSize: 14, fontWeight: "700", color: RIDER_THEME.colors.text },
  countButtonTextActive: { color: RIDER_THEME.colors.white },
  estimateBox: {
    marginTop: 6,
    padding: 12,
    borderRadius: RIDER_THEME.radius.sm,
    backgroundColor: RIDER_THEME.colors.primarySoft,
  },
  estimateAmount: { fontSize: 22, fontWeight: "800", color: RIDER_THEME.colors.primaryDark },
});

import React, { useState } from "react";
import { ScrollView, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import type { TripHistoryItem, TripHistoryStatus } from "../lib/walletAndTrips.js";
import { formatRupees, RIDER_THEME } from "../theme.js";

export interface TripHistoryScreenProps {
  trips: readonly TripHistoryItem[];
  onDisputeTrip: (trip: TripHistoryItem) => Promise<void>;
}

function getStatusBadge(status: TripHistoryStatus): { label: string; bg: string; fg: string } {
  switch (status) {
    case "TIMEOUT_FALLBACK":
      return {
        label: "Max Slab Fallback",
        bg: RIDER_THEME.colors.dangerSoft,
        fg: RIDER_THEME.colors.danger,
      };
    case "PENDING_SYNC":
      return {
        label: "Pending Offline Sync",
        bg: RIDER_THEME.colors.warningSoft,
        fg: RIDER_THEME.colors.warning,
      };
    case "DISPUTED":
      return {
        label: "Dispute Submitted",
        bg: RIDER_THEME.colors.primarySoft,
        fg: RIDER_THEME.colors.primaryDark,
      };
    default:
      return {
        label: "Settled",
        bg: RIDER_THEME.colors.successSoft,
        fg: RIDER_THEME.colors.success,
      };
  }
}

export const TripHistoryScreen: React.FC<TripHistoryScreenProps> = ({
  trips,
  onDisputeTrip,
}) => {
  const [submittingTripId, setSubmittingTripId] = useState<string | null>(null);

  const handleDispute = async (trip: TripHistoryItem) => {
    setSubmittingTripId(trip.tripId);
    try {
      await onDisputeTrip(trip);
    } finally {
      setSubmittingTripId(null);
    }
  };

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      <Text style={styles.sectionTitle}>Trip History & Receipts</Text>
      {trips.length === 0 ? (
        <View style={styles.emptyCard}>
          <Text style={styles.emptyText}>No trips yet. Scan a Matador QR code to ride.</Text>
        </View>
      ) : (
        trips.map((trip) => {
          const badge = getStatusBadge(trip.status);
          return (
            <View key={trip.tripId} style={styles.card} testID={`trip-card-${trip.tripId}`}>
              <View style={styles.rowBetween}>
                <Text style={styles.vehicleText}>{trip.registrationNumber}</Text>
                <View style={[styles.badge, { backgroundColor: badge.bg }]}>
                  <Text style={[styles.badgeText, { color: badge.fg }]}>{badge.label}</Text>
                </View>
              </View>

              <Text style={styles.routeText}>
                {trip.originStopName} → {trip.destinationStopName ?? "No tap-out recorded"}
              </Text>

              <View style={styles.rowBetween}>
                <Text style={styles.metaText}>
                  {trip.passengerCount} rider(s)
                </Text>
                <Text style={styles.fareText}>{formatRupees(trip.chargedPaise)}</Text>
              </View>

              {trip.status === "TIMEOUT_FALLBACK" ? (
                <View style={styles.fallbackBox}>
                  <Text style={styles.fallbackReason}>
                    Forgot to tap out — charged max slab
                  </Text>
                  <TouchableOpacity
                    onPress={() => void handleDispute(trip)}
                    disabled={submittingTripId === trip.tripId}
                    style={styles.disputeBtn}
                  >
                    <Text style={styles.disputeBtnText}>
                      {submittingTripId === trip.tripId ? "Submitting..." : "Dispute Fare"}
                    </Text>
                  </TouchableOpacity>
                </View>
              ) : null}
            </View>
          );
        })
      )}
    </ScrollView>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: RIDER_THEME.colors.bg },
  content: { padding: RIDER_THEME.spacing.md, gap: 12 },
  sectionTitle: { fontSize: 16, fontWeight: "700", color: RIDER_THEME.colors.text },
  emptyCard: {
    backgroundColor: RIDER_THEME.colors.surface,
    padding: RIDER_THEME.spacing.lg,
    borderRadius: RIDER_THEME.radius.md,
    borderWidth: 1,
    borderColor: RIDER_THEME.colors.border,
  },
  emptyText: { color: RIDER_THEME.colors.textMuted, fontSize: 14 },
  card: {
    backgroundColor: RIDER_THEME.colors.surface,
    padding: RIDER_THEME.spacing.md,
    borderRadius: RIDER_THEME.radius.md,
    borderWidth: 1,
    borderColor: RIDER_THEME.colors.border,
    gap: 8,
  },
  rowBetween: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  vehicleText: { fontSize: 15, fontWeight: "700", color: RIDER_THEME.colors.text },
  badge: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: RIDER_THEME.radius.pill },
  badgeText: { fontSize: 11, fontWeight: "700" },
  routeText: { fontSize: 14, color: RIDER_THEME.colors.text, fontWeight: "600" },
  metaText: { fontSize: 12, color: RIDER_THEME.colors.textMuted },
  fareText: { fontSize: 16, fontWeight: "800", color: RIDER_THEME.colors.text },
  fallbackBox: {
    marginTop: 4,
    padding: 10,
    borderRadius: RIDER_THEME.radius.sm,
    backgroundColor: RIDER_THEME.colors.dangerSoft,
    gap: 8,
  },
  fallbackReason: { fontSize: 13, fontWeight: "600", color: RIDER_THEME.colors.danger },
  disputeBtn: {
    backgroundColor: RIDER_THEME.colors.danger,
    paddingVertical: 10,
    borderRadius: RIDER_THEME.radius.sm,
    alignItems: "center",
  },
  disputeBtnText: { color: RIDER_THEME.colors.white, fontSize: 13, fontWeight: "700" },
});

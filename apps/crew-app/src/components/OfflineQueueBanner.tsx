import React from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { THEME } from "../theme.js";

export interface OfflineQueueBannerProps {
  isOnline: boolean;
  pendingCount: number;
  isSyncing: boolean;
  lastSyncedAt: string | null;
  onSyncNow: () => void;
  onToggleAirplaneMode?: () => void;
}

export function OfflineQueueBanner({
  isOnline,
  pendingCount,
  isSyncing,
  lastSyncedAt,
  onSyncNow,
  onToggleAirplaneMode,
}: OfflineQueueBannerProps) {
  const bannerBg = !isOnline
    ? THEME.colors.dangerBg
    : pendingCount > 0
      ? THEME.colors.warningBg
      : THEME.colors.successBg;

  const statusColor = !isOnline
    ? THEME.colors.danger
    : pendingCount > 0
      ? THEME.colors.warning
      : THEME.colors.success;

  const statusTitle = !isOnline
    ? "OFFLINE / TUNNEL MODE"
    : pendingCount > 0
      ? "SYNC PENDING"
      : null;

  return (
    <View
      testID="offline-queue-banner"
      style={[styles.container, { backgroundColor: bannerBg, borderColor: statusColor }]}
    >
      <View style={styles.leftColumn}>
        {statusTitle ? (
          <Text style={[styles.statusText, { color: statusColor }]}>{statusTitle}</Text>
        ) : null}
        <Text testID="queued-receipts-count" style={styles.countText}>
          {pendingCount} {pendingCount === 1 ? "receipt" : "receipts"} queued for tunnel-exit sync
        </Text>
        {lastSyncedAt ? (
          <Text style={styles.metaText}>Last sync: {lastSyncedAt.slice(11, 19)}</Text>
        ) : null}
      </View>

      <View style={styles.actions}>
        {onToggleAirplaneMode ? (
          <Pressable
            testID="toggle-airplane-btn"
            accessibilityRole="button"
            accessibilityLabel={isOnline ? "Simulate Offline" : "Go Online"}
            onPress={onToggleAirplaneMode}
            style={({ pressed }) => [
              styles.secondaryBtn,
              pressed && styles.pressed,
            ]}
          >
            <Text style={styles.secondaryBtnText}>
              {isOnline ? "Go Offline" : "Go Online"}
            </Text>
          </Pressable>
        ) : null}

        <Pressable
          testID="sync-now-btn"
          accessibilityRole="button"
          accessibilityLabel="Sync queued receipts now"
          disabled={isSyncing || pendingCount === 0}
          onPress={onSyncNow}
          style={({ pressed }) => [
            styles.syncBtn,
            (isSyncing || pendingCount === 0) && styles.syncBtnDisabled,
            pressed && styles.pressed,
          ]}
        >
          <Text style={styles.syncBtnText}>
            {isSyncing ? "SYNCING..." : "SYNC NOW"}
          </Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    borderWidth: THEME.borderWidth,
    borderRadius: THEME.radius,
    padding: 12,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
  },
  leftColumn: {
    flex: 1,
    gap: 2,
  },
  statusText: {
    fontSize: 14,
    fontWeight: "900",
    letterSpacing: 0.6,
  },
  countText: {
    fontSize: 15,
    fontWeight: "700",
    color: THEME.colors.ink,
  },
  metaText: {
    fontSize: 12,
    fontWeight: "600",
    color: THEME.colors.inkMuted,
  },
  actions: {
    flexDirection: "row",
    gap: 8,
    alignItems: "center",
  },
  secondaryBtn: {
    minHeight: THEME.tapTargetMinHeight,
    paddingHorizontal: 12,
    borderRadius: 10,
    borderWidth: 2,
    borderColor: THEME.colors.border,
    backgroundColor: THEME.colors.surface,
    justifyContent: "center",
    alignItems: "center",
  },
  secondaryBtnText: {
    fontSize: 13,
    fontWeight: "800",
    color: THEME.colors.ink,
  },
  syncBtn: {
    minHeight: THEME.tapTargetMinHeight,
    paddingHorizontal: 16,
    borderRadius: 10,
    backgroundColor: THEME.colors.accent,
    justifyContent: "center",
    alignItems: "center",
  },
  syncBtnDisabled: {
    opacity: 0.45,
  },
  syncBtnText: {
    fontSize: 14,
    fontWeight: "900",
    color: THEME.colors.ink,
  },
  pressed: {
    opacity: 0.8,
  },
});

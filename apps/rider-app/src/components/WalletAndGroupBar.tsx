import React, { useState } from "react";
import { StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { useSyncStatus } from "../lib/syncAdapter.js";
import { formatRupees, RIDER_THEME } from "../theme.js";

export interface WalletAndGroupBarProps {
  availablePaise: number;
  heldPaise: number;
  groupSize: number;
  onChangeGroupSize: (count: number) => void;
  onTopUp: (amountPaise: number) => Promise<void>;
  isTopUpLoading?: boolean;
}

export const WalletAndGroupBar: React.FC<WalletAndGroupBarProps> = ({
  availablePaise,
  heldPaise,
  groupSize,
  onChangeGroupSize,
  onTopUp,
  isTopUpLoading = false,
}) => {
  const { isOnline, pendingCount, syncNow } = useSyncStatus();
  const [showTopUp, setShowTopUp] = useState(false);

  return (
    <View style={styles.card}>
      <View style={styles.rowBetween}>
        <View style={styles.balanceGroup}>
          <View>
            <Text style={styles.label}>Wallet</Text>
            <Text style={styles.balance} testID="wallet-available">
              {formatRupees(availablePaise)}
            </Text>
          </View>
          <View style={styles.heldPill}>
            <Text style={styles.heldText} testID="wallet-held">
              Held: {formatRupees(heldPaise)}
            </Text>
          </View>
        </View>

        <View style={styles.actionsRow}>
          {pendingCount > 0 ? (
            <TouchableOpacity onPress={() => void syncNow()} style={styles.syncChip}>
              <Text style={styles.syncChipText}>
                {isOnline ? `Sync (${pendingCount})` : `Offline (${pendingCount})`}
              </Text>
            </TouchableOpacity>
          ) : (
            <View style={[styles.statusPill, isOnline ? styles.onlinePill : styles.offlinePill]}>
              <Text style={[styles.statusText, isOnline ? styles.onlineText : styles.offlineText]}>
                {isOnline ? "Online" : "Offline"}
              </Text>
            </View>
          )}
          <TouchableOpacity
            onPress={() => setShowTopUp((prev) => !prev)}
            style={styles.topUpBtn}
            disabled={isTopUpLoading}
          >
            <Text style={styles.topUpBtnText}>
              {showTopUp ? "Close" : "+ Top Up"}
            </Text>
          </TouchableOpacity>
        </View>
      </View>

      {showTopUp ? (
        <View style={styles.topUpRow}>
          {[10000, 20000, 50000].map((paise) => (
            <TouchableOpacity
              key={paise}
              onPress={() => void onTopUp(paise)}
              style={styles.presetBtn}
              disabled={isTopUpLoading}
            >
              <Text style={styles.presetBtnText}>+{formatRupees(paise)}</Text>
            </TouchableOpacity>
          ))}
        </View>
      ) : null}

      <View style={styles.groupRow}>
        <Text style={styles.groupLabel}>Riders:</Text>
        <View style={styles.groupChips}>
          {[1, 2, 3, 4, 5, 6].map((cnt) => (
            <TouchableOpacity
              key={cnt}
              onPress={() => onChangeGroupSize(cnt)}
              style={[styles.groupChip, groupSize === cnt && styles.groupChipActive]}
            >
              <Text style={[styles.groupChipText, groupSize === cnt && styles.groupChipTextActive]}>
                {cnt}
              </Text>
            </TouchableOpacity>
          ))}
        </View>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  card: {
    backgroundColor: RIDER_THEME.colors.surface,
    marginHorizontal: RIDER_THEME.spacing.md,
    marginTop: RIDER_THEME.spacing.xs,
    paddingHorizontal: RIDER_THEME.spacing.md,
    paddingVertical: 10,
    borderRadius: RIDER_THEME.radius.md,
    borderWidth: 1,
    borderColor: RIDER_THEME.colors.border,
    gap: 8,
  },
  rowBetween: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 8 },
  balanceGroup: { flexDirection: "row", alignItems: "center", gap: 8 },
  label: { fontSize: 11, fontWeight: "600", color: RIDER_THEME.colors.textMuted },
  balance: { fontSize: 20, fontWeight: "800", color: RIDER_THEME.colors.text },
  heldPill: {
    backgroundColor: RIDER_THEME.colors.surfaceMuted,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: RIDER_THEME.radius.pill,
  },
  heldText: { fontSize: 11, fontWeight: "600", color: RIDER_THEME.colors.textMuted },
  actionsRow: { flexDirection: "row", alignItems: "center", gap: 6 },
  statusPill: { paddingHorizontal: 8, paddingVertical: 4, borderRadius: RIDER_THEME.radius.pill },
  onlinePill: { backgroundColor: RIDER_THEME.colors.successSoft },
  offlinePill: { backgroundColor: RIDER_THEME.colors.warningSoft },
  statusText: { fontSize: 11, fontWeight: "700" },
  onlineText: { color: RIDER_THEME.colors.success },
  offlineText: { color: RIDER_THEME.colors.warning },
  topUpBtn: {
    backgroundColor: RIDER_THEME.colors.primary,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: RIDER_THEME.radius.pill,
  },
  topUpBtnText: { color: RIDER_THEME.colors.white, fontWeight: "700", fontSize: 12 },
  syncChip: {
    backgroundColor: RIDER_THEME.colors.warningSoft,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: RIDER_THEME.radius.pill,
  },
  syncChipText: { color: RIDER_THEME.colors.warning, fontSize: 11, fontWeight: "700" },
  topUpRow: { flexDirection: "row", gap: 8 },
  presetBtn: {
    flex: 1,
    paddingVertical: 8,
    borderRadius: RIDER_THEME.radius.sm,
    backgroundColor: RIDER_THEME.colors.primarySoft,
    alignItems: "center",
  },
  presetBtnText: { color: RIDER_THEME.colors.primaryDark, fontWeight: "700", fontSize: 13 },
  groupRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  groupLabel: { fontSize: 12, fontWeight: "700", color: RIDER_THEME.colors.textMuted },
  groupChips: { flexDirection: "row", gap: 6 },
  groupChip: {
    width: 30,
    height: 28,
    borderRadius: 8,
    backgroundColor: RIDER_THEME.colors.surfaceMuted,
    alignItems: "center",
    justifyContent: "center",
  },
  groupChipActive: { backgroundColor: RIDER_THEME.colors.primary },
  groupChipText: { fontSize: 12, fontWeight: "700", color: RIDER_THEME.colors.text },
  groupChipTextActive: { color: RIDER_THEME.colors.white },
});

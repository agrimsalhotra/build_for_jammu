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
        <View>
          <Text style={styles.label}>Available Wallet</Text>
          <Text style={styles.balance} testID="wallet-available">
            {formatRupees(availablePaise)}
          </Text>
          <Text style={styles.subText} testID="wallet-held">
            Held: {formatRupees(heldPaise)}
          </Text>
        </View>
        <View style={styles.actionsCol}>
          <TouchableOpacity
            onPress={() => setShowTopUp((prev) => !prev)}
            style={styles.topUpBtn}
            disabled={isTopUpLoading}
          >
            <Text style={styles.topUpBtnText}>
              {showTopUp ? "Close Top-Up" : "+ Top Up"}
            </Text>
          </TouchableOpacity>
          {pendingCount > 0 ? (
            <TouchableOpacity onPress={() => void syncNow()} style={styles.syncChip}>
              <Text style={styles.syncChipText}>
                {isOnline ? `Sync (${pendingCount})` : `Offline (${pendingCount} queued)`}
              </Text>
            </TouchableOpacity>
          ) : (
            <Text style={styles.subText}>{isOnline ? "Synced" : "Offline mode"}</Text>
          )}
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
        <Text style={styles.groupLabel}>Boarding Group:</Text>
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
  );
};

const styles = StyleSheet.create({
  card: {
    backgroundColor: RIDER_THEME.colors.surface,
    marginHorizontal: RIDER_THEME.spacing.md,
    marginTop: RIDER_THEME.spacing.sm,
    padding: RIDER_THEME.spacing.md,
    borderRadius: RIDER_THEME.radius.md,
    borderWidth: 1,
    borderColor: RIDER_THEME.colors.border,
    gap: 10,
  },
  rowBetween: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  label: { fontSize: 12, fontWeight: "600", color: RIDER_THEME.colors.textMuted },
  balance: { fontSize: 22, fontWeight: "800", color: RIDER_THEME.colors.text },
  subText: { fontSize: 12, color: RIDER_THEME.colors.textMuted },
  actionsCol: { alignItems: "flex-end", gap: 6 },
  topUpBtn: {
    backgroundColor: RIDER_THEME.colors.primary,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: RIDER_THEME.radius.pill,
  },
  topUpBtnText: { color: RIDER_THEME.colors.white, fontWeight: "700", fontSize: 13 },
  syncChip: {
    backgroundColor: RIDER_THEME.colors.warningSoft,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: RIDER_THEME.radius.pill,
  },
  syncChipText: { color: RIDER_THEME.colors.warning, fontWeight: "700", fontSize: 11 },
  topUpRow: { flexDirection: "row", gap: 8 },
  presetBtn: {
    flex: 1,
    paddingVertical: 10,
    alignItems: "center",
    borderRadius: RIDER_THEME.radius.sm,
    backgroundColor: RIDER_THEME.colors.primarySoft,
  },
  presetBtnText: { color: RIDER_THEME.colors.primaryDark, fontWeight: "700", fontSize: 13 },
  groupRow: { flexDirection: "row", alignItems: "center", gap: 6 },
  groupLabel: { fontSize: 12, fontWeight: "600", color: RIDER_THEME.colors.textMuted, marginRight: 4 },
  groupChip: {
    width: 30,
    height: 30,
    borderRadius: 6,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: RIDER_THEME.colors.surfaceMuted,
  },
  groupChipActive: { backgroundColor: RIDER_THEME.colors.primary },
  groupChipText: { fontSize: 12, fontWeight: "700", color: RIDER_THEME.colors.text },
  groupChipTextActive: { color: RIDER_THEME.colors.white },
});

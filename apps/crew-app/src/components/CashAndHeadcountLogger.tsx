import React, { useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { THEME } from "../theme.js";

export interface CashAndHeadcountLoggerProps {
  onLogCashFare: (farePaise: number, passengerCount: number) => Promise<void> | void;
  onAdjustHeadcount: (delta: number) => Promise<void> | void;
  currentOnboardCount: number;
  cashCollectedTodayPaise: number;
}

const CASH_SLABS_RUPEES = [10, 15, 20, 25] as const;

export function CashAndHeadcountLogger({
  onLogCashFare,
  onAdjustHeadcount,
  currentOnboardCount,
  cashCollectedTodayPaise,
}: CashAndHeadcountLoggerProps) {
  const [lastActionLabel, setLastActionLabel] = useState<string | null>(null);

  const handleCashTap = async (rupees: number) => {
    await onLogCashFare(rupees * 100, 1);
    setLastActionLabel(`Logged ₹${rupees} cash fare`);
  };

  const handleHeadcountTap = async (delta: number) => {
    await onAdjustHeadcount(delta);
    setLastActionLabel(
      delta > 0 ? `Added +${delta} passenger(s)` : `Marked ${delta} exit`,
    );
  };

  return (
    <View testID="cash-headcount-logger" style={styles.card}>
      <View style={styles.headerRow}>
        <Text style={styles.title}>1-TAP CASH & HEADCOUNT</Text>
        <Text testID="cash-total-text" style={styles.totalBadge}>
          Cash: ₹{Math.round(cashCollectedTodayPaise / 100)}
        </Text>
      </View>

      <View style={styles.slabGrid}>
        {CASH_SLABS_RUPEES.map((rupees) => (
          <Pressable
            key={rupees}
            testID={`cash-slab-${rupees}`}
            accessibilityRole="button"
            accessibilityLabel={`Log ${rupees} rupee cash fare`}
            onPress={() => void handleCashTap(rupees)}
            style={({ pressed }) => [styles.slabBtn, pressed && styles.pressed]}
          >
            <Text style={styles.slabBtnText}>₹{rupees}</Text>
            <Text style={styles.slabSubText}>CASH</Text>
          </Pressable>
        ))}
      </View>

      <View style={styles.headcountRow}>
        <Pressable
          testID="headcount-minus-1"
          accessibilityRole="button"
          accessibilityLabel="Mark 1 passenger exit"
          onPress={() => void handleHeadcountTap(-1)}
          style={({ pressed }) => [styles.deltaBtn, styles.minusBtn, pressed && styles.pressed]}
        >
          <Text style={styles.deltaBtnText}>-1 EXIT</Text>
        </Pressable>

        <View style={styles.onboardBox}>
          <Text style={styles.onboardLabel}>ONBOARD</Text>
          <Text testID="onboard-count-text" style={styles.onboardValue}>
            {currentOnboardCount}
          </Text>
        </View>

        <Pressable
          testID="headcount-plus-1"
          accessibilityRole="button"
          accessibilityLabel="Add 1 passenger"
          onPress={() => void handleHeadcountTap(1)}
          style={({ pressed }) => [styles.deltaBtn, styles.plusBtn, pressed && styles.pressed]}
        >
          <Text style={styles.deltaBtnText}>+1 BOARD</Text>
        </Pressable>

        <Pressable
          testID="headcount-plus-2"
          accessibilityRole="button"
          accessibilityLabel="Add 2 passengers"
          onPress={() => void handleHeadcountTap(2)}
          style={({ pressed }) => [styles.deltaBtn, styles.plusBtn, pressed && styles.pressed]}
        >
          <Text style={styles.deltaBtnText}>+2 GRP</Text>
        </Pressable>
      </View>

      {lastActionLabel ? (
        <Text testID="last-logger-action" style={styles.feedbackText}>
          ✓ {lastActionLabel} (queued offline)
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: THEME.colors.surface,
    borderWidth: THEME.borderWidth,
    borderColor: THEME.colors.border,
    borderRadius: THEME.radius,
    padding: 14,
    gap: 12,
  },
  headerRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  title: {
    fontSize: 16,
    fontWeight: "900",
    color: THEME.colors.ink,
  },
  totalBadge: {
    fontSize: 15,
    fontWeight: "900",
    color: THEME.colors.success,
    backgroundColor: THEME.colors.successBg,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 8,
  },
  slabGrid: {
    flexDirection: "row",
    gap: 10,
  },
  slabBtn: {
    flex: 1,
    minHeight: THEME.largeTapTargetHeight,
    borderRadius: 12,
    borderWidth: THEME.borderWidth,
    borderColor: THEME.colors.border,
    backgroundColor: THEME.colors.surfaceAlt,
    justifyContent: "center",
    alignItems: "center",
  },
  slabBtnText: {
    fontSize: 22,
    fontWeight: "900",
    color: THEME.colors.ink,
  },
  slabSubText: {
    fontSize: 11,
    fontWeight: "800",
    color: THEME.colors.inkMuted,
  },
  headcountRow: {
    flexDirection: "row",
    gap: 8,
    alignItems: "center",
  },
  deltaBtn: {
    flex: 1,
    minHeight: THEME.tapTargetMinHeight,
    borderRadius: 12,
    borderWidth: THEME.borderWidth,
    borderColor: THEME.colors.border,
    justifyContent: "center",
    alignItems: "center",
    paddingHorizontal: 6,
  },
  minusBtn: {
    backgroundColor: THEME.colors.dangerBg,
  },
  plusBtn: {
    backgroundColor: THEME.colors.successBg,
  },
  deltaBtnText: {
    fontSize: 14,
    fontWeight: "900",
    color: THEME.colors.ink,
  },
  onboardBox: {
    minWidth: 68,
    alignItems: "center",
    justifyContent: "center",
  },
  onboardLabel: {
    fontSize: 10,
    fontWeight: "800",
    color: THEME.colors.inkMuted,
  },
  onboardValue: {
    fontSize: 22,
    fontWeight: "900",
    color: THEME.colors.ink,
  },
  feedbackText: {
    fontSize: 13,
    fontWeight: "800",
    color: THEME.colors.success,
  },
  pressed: {
    opacity: 0.8,
  },
});

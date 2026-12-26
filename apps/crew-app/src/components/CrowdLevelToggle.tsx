import React from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import type { CrowdLevel } from "../services/telemetrySender.js";
import { THEME } from "../theme.js";

export interface CrowdLevelToggleProps {
  value: CrowdLevel;
  onChange: (level: CrowdLevel) => void;
}

const OPTIONS: { id: CrowdLevel; label: string; activeBg: string }[] = [
  { id: "SEATS_AVAILABLE", label: "Seats", activeBg: THEME.colors.success },
  { id: "STANDING", label: "Standing", activeBg: THEME.colors.warning },
  { id: "PACKED", label: "Packed", activeBg: THEME.colors.danger },
];

export function CrowdLevelToggle({ value, onChange }: CrowdLevelToggleProps) {
  return (
    <View style={styles.container}>
      <Text style={styles.heading}>MATADOR CROWD LEVEL</Text>
      <View style={styles.row}>
        {OPTIONS.map((opt) => {
          const active = opt.id === value;
          return (
            <Pressable
              key={opt.id}
              testID={`crowd-btn-${opt.id}`}
              accessibilityRole="button"
              accessibilityState={{ selected: active }}
              accessibilityLabel={`Set crowd level to ${opt.label}`}
              onPress={() => onChange(opt.id)}
              style={({ pressed }) => [
                styles.pill,
                active
                  ? { backgroundColor: opt.activeBg, borderColor: opt.activeBg }
                  : styles.pillInactive,
                pressed && styles.pressed,
              ]}
            >
              <Text
                style={[
                  styles.pillText,
                  active ? styles.pillTextActive : styles.pillTextInactive,
                ]}
              >
                {opt.label}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    gap: 8,
  },
  heading: {
    fontSize: 13,
    fontWeight: "900",
    color: THEME.colors.inkMuted,
    letterSpacing: 0.8,
  },
  row: {
    flexDirection: "row",
    gap: 10,
  },
  pill: {
    flex: 1,
    minHeight: THEME.largeTapTargetHeight,
    borderRadius: 999,
    borderWidth: THEME.borderWidth,
    justifyContent: "center",
    alignItems: "center",
    paddingHorizontal: 10,
  },
  pillInactive: {
    backgroundColor: THEME.colors.surface,
    borderColor: THEME.colors.border,
  },
  pillText: {
    fontSize: 16,
    fontWeight: "900",
  },
  pillTextActive: {
    color: THEME.colors.primaryText,
  },
  pillTextInactive: {
    color: THEME.colors.ink,
  },
  pressed: {
    opacity: 0.8,
  },
});

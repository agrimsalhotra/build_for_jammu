export const RIDER_THEME = {
  colors: {
    bg: "#F7F7F7",          // Crisp neutral off-white (Rapido canvas)
    surface: "#FFFFFF",     // Pure white card / bottom sheet
    surfaceMuted: "#F1F2F4",// Soft cool grey surface
    border: "#E5E7EB",      // Subtle neutral hairline
    text: "#1C1C1C",        // Rapido charcoal black ink
    textMuted: "#6B7280",   // Cool slate grey
    primary: "#1C1C1C",     // Charcoal dark CTA / active pill
    primaryDark: "#000000", // Pure black
    primarySoft: "#FFF6CC", // Warm Rapido yellow tint
    accent: "#F9C935",      // Signature Rapido yellow
    success: "#16A34A",     // Fresh green
    successSoft: "#DCFCE7",
    warning: "#EA580C",     // Warm orange
    warningSoft: "#FFEDD5",
    danger: "#DC2626",      // Crisp red
    dangerSoft: "#FEE2E2",
    white: "#FFFFFF",
  },
  fonts: {
    sans: "'Plus Jakarta Sans', system-ui, -apple-system, sans-serif",
    mono: "'Plus Jakarta Sans', ui-monospace, monospace",
  },
  spacing: {
    xs: 6,
    sm: 10,
    md: 16,
    lg: 20,
  },
  radius: {
    sm: 10,
    md: 14,
    lg: 20,
    pill: 999,
  },
} as const;

export function formatRupees(paise: number): string {
  const rupees = paise / 100;
  return Number.isInteger(rupees) ? `₹${rupees}` : `₹${rupees.toFixed(2)}`;
}

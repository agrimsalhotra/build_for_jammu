/**
 * Plus Jakarta Sans + Rapido Yellow & Charcoal theme designed for bumpy Jammu
 * Matador rides and one-handed operation (minimum 56dp tap targets).
 */
export const THEME = {
  colors: {
    background: "#F7F7F7", // Crisp neutral off-white
    surface: "#FFFFFF", // Pure white card
    surfaceMuted: "#F1F2F4", // Soft cool grey surface
    surfaceAlt: "#FFF6CC", // Warm Rapido yellow tint
    ink: "#1C1C1C", // Rapido charcoal black ink
    inkMuted: "#6B7280", // Cool slate grey
    border: "#E5E7EB", // Subtle neutral hairline
    primary: "#1C1C1C", // Charcoal primary CTA
    primaryDark: "#000000", // Pure black
    primaryText: "#FFFFFF",
    accent: "#F9C935", // Signature Rapido yellow
    success: "#16A34A", // Fresh green
    successBg: "#DCFCE7",
    warning: "#EA580C", // Warm orange
    warningBg: "#FFEDD5",
    danger: "#DC2626", // Crisp red
    dangerBg: "#FEE2E2",
    ringTrack: "#E5E7EB",
    ringProgress: "#16A34A",
  },
  fonts: {
    sans: "'Plus Jakarta Sans', system-ui, -apple-system, sans-serif",
    mono: "'Plus Jakarta Sans', ui-monospace, monospace",
  },
  tapTargetMinHeight: 56,
  largeTapTargetHeight: 64,
  borderWidth: 1,
  radius: 16,
} as const;

/**
 * Tawi & Saffron daylight-readable theme designed for bumpy Jammu Matador rides
 * and one-handed operation (minimum 56dp tap targets).
 */
export const THEME = {
  colors: {
    background: "#F6F3EC", // Warm Himalayan sandstone paper
    surface: "#FFFDF9", // Crisp warm ivory
    surfaceAlt: "#FFEDD5", // Soft saffron tint
    ink: "#1C1917", // Espresso charcoal ink
    inkMuted: "#57534E", // Warm stone muted text
    border: "#DDD5C7", // Warm hairline border
    primary: "#C2410C", // Jammu terracotta / burnt saffron
    primaryText: "#FFFFFF",
    success: "#15803D", // Pine green
    successBg: "#DCFCE7",
    warning: "#B45309", // Marigold amber
    warningBg: "#FEF3C7",
    danger: "#B91C1C",
    dangerBg: "#FEE2E2",
    ringTrack: "#DDD5C7",
    ringProgress: "#15803D",
  },
  fonts: {
    sans: "'Plus Jakarta Sans', system-ui, -apple-system, sans-serif",
    mono: "'JetBrains Mono', ui-monospace, monospace",
  },
  tapTargetMinHeight: 56,
  largeTapTargetHeight: 64,
  borderWidth: 1,
  radius: 16,
} as const;

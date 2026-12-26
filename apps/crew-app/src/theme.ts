/**
 * Sunlight-readable, high-contrast theme designed for bumpy Jammu Matador rides
 * and one-handed operation (minimum 56dp tap targets).
 */
export const THEME = {
  colors: {
    background: "#FFFBEB", // warm high-contrast off-white
    surface: "#FFFFFF",
    surfaceAlt: "#FEF3C7",
    ink: "#0F172A", // deep slate for maximum sunlight legibility
    inkMuted: "#334155",
    border: "#0F172A",
    primary: "#B45309", // deep amber
    primaryText: "#FFFFFF",
    success: "#047857", // deep emerald
    successBg: "#D1FAE5",
    warning: "#B45309",
    warningBg: "#FEF3C7",
    danger: "#B91C1C", // deep crimson
    dangerBg: "#FEE2E2",
    ringTrack: "#CBD5E1",
    ringProgress: "#047857",
  },
  tapTargetMinHeight: 56,
  largeTapTargetHeight: 64,
  borderWidth: 2,
  radius: 14,
} as const;

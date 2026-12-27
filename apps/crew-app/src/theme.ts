/**
 * Sunlight-readable, high-contrast theme designed for bumpy Jammu Matador rides
 * and one-handed operation (minimum 56dp tap targets).
 */
export const THEME = {
  colors: {
    background: "#F1F5F9", // crisp daylight slate-tint
    surface: "#FFFFFF",
    surfaceAlt: "#FEF3C7",
    ink: "#0F172A", // deep slate for maximum sunlight legibility
    inkMuted: "#475569",
    border: "#CBD5E1",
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
  borderWidth: 1,
  radius: 16,
} as const;

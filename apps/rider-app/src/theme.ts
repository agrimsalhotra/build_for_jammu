export const RIDER_THEME = {
  colors: {
    bg: "#F4F6F9",
    surface: "#FFFFFF",
    surfaceMuted: "#EEF2F6",
    border: "#D9E1EB",
    text: "#0F172A",
    textMuted: "#475569",
    primary: "#1D4ED8",
    primaryDark: "#1E40AF",
    primarySoft: "#DBEAFE",
    success: "#047857",
    successSoft: "#D1FAE5",
    warning: "#B45309",
    warningSoft: "#FEF3C7",
    danger: "#B91C1C",
    dangerSoft: "#FEE2E2",
    white: "#FFFFFF",
  },
  spacing: {
    xs: 6,
    sm: 10,
    md: 16,
    lg: 20,
  },
  radius: {
    sm: 8,
    md: 12,
    lg: 16,
    pill: 999,
  },
} as const;

export function formatRupees(paise: number): string {
  const rupees = paise / 100;
  return Number.isInteger(rupees) ? `₹${rupees}` : `₹${rupees.toFixed(2)}`;
}

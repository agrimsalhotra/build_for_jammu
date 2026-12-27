export const RIDER_THEME = {
  colors: {
    bg: "#F6F3EC",          // Warm Himalayan sandstone paper
    surface: "#FFFDF9",     // Crisp warm ivory
    surfaceMuted: "#EDE8DD",// Warm stone pill
    border: "#DDD5C7",      // Warm hairline border
    text: "#1C1917",        // Espresso charcoal ink
    textMuted: "#57534E",   // Warm stone secondary text
    primary: "#C2410C",     // Jammu terracotta / burnt saffron
    primaryDark: "#9A3412", // Deep terracotta
    primarySoft: "#FFEDD5", // Soft saffron tint
    success: "#15803D",     // Pine green
    successSoft: "#DCFCE7",
    warning: "#B45309",     // Marigold amber
    warningSoft: "#FEF3C7",
    danger: "#B91C1C",
    dangerSoft: "#FEE2E2",
    white: "#FFFFFF",
  },
  fonts: {
    sans: "'Plus Jakarta Sans', system-ui, -apple-system, sans-serif",
    mono: "'JetBrains Mono', ui-monospace, monospace",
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

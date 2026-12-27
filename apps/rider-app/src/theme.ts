export const RIDER_THEME = {
  colors: {
    bg: "#F5F8FB",          // Soft cloud white
    surface: "#FFFFFF",     // Crisp white card
    surfaceMuted: "#E5EDF5",// Powder sky tint
    border: "#D5E0EC",      // Clean sky hairline
    text: "#0C233C",        // Deep maritime navy ink
    textMuted: "#5B6E82",   // Muted slate-navy
    primary: "#0C233C",     // Deep navy primary CTA
    primaryDark: "#081729", // Darker navy
    primarySoft: "#DCE6F0", // Powder sky backdrop
    accent: "#F5B400",      // Taxi marigold yellow
    success: "#4B9B5B",     // Leaf green
    successSoft: "#E3F4E6",
    warning: "#E5A400",     // Marigold amber
    warningSoft: "#FEF6D8",
    danger: "#F2543D",      // Coral red
    dangerSoft: "#FDE7E3",
    white: "#FFFFFF",
  },
  fonts: {
    sans: "'Montserrat', system-ui, -apple-system, sans-serif",
    mono: "'Montserrat', ui-monospace, monospace",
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

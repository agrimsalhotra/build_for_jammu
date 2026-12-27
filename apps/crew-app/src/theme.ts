/**
 * Montserrat + Deep Navy & Taxi Marigold theme designed for bumpy Jammu Matador rides
 * and one-handed operation (minimum 56dp tap targets).
 */
export const THEME = {
  colors: {
    background: "#F5F8FB", // Soft cloud white
    surface: "#FFFFFF", // Crisp white card
    surfaceAlt: "#FEF6D8", // Soft taxi marigold tint
    ink: "#0C233C", // Deep maritime navy ink
    inkMuted: "#5B6E82", // Muted slate-navy
    border: "#D5E0EC", // Clean sky hairline
    primary: "#0C233C", // Deep navy primary CTA
    primaryText: "#FFFFFF",
    accent: "#F5B400", // Taxi marigold yellow
    success: "#4B9B5B", // Leaf green
    successBg: "#E3F4E6",
    warning: "#E5A400", // Marigold amber
    warningBg: "#FEF6D8",
    danger: "#F2543D", // Coral red
    dangerBg: "#FDE7E3",
    ringTrack: "#D5E0EC",
    ringProgress: "#4B9B5B",
  },
  fonts: {
    sans: "'Montserrat', system-ui, -apple-system, sans-serif",
    mono: "'Montserrat', ui-monospace, monospace",
  },
  tapTargetMinHeight: 56,
  largeTapTargetHeight: 64,
  borderWidth: 1,
  radius: 16,
} as const;

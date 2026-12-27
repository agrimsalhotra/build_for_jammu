import type { Metadata } from "next";
import { Plus_Jakarta_Sans } from "next/font/google";
import "./globals.css";

const plusJakartaSans = Plus_Jakarta_Sans({
  subsets: ["latin"],
  weight: ["500", "600", "700", "800"],
});

export const metadata: Metadata = {
  title: "Jammu Matador Transit — Owner & Union Portal",
  description:
    "Live fleet telemetry, shift reconciliation, compliance permits, and dispute resolution for Jammu Matador operations.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className={plusJakartaSans.className}>
      <body className="min-h-screen antialiased">{children}</body>
    </html>
  );
}

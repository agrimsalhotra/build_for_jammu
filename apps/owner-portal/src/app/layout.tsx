import type { Metadata } from "next";
import { Montserrat } from "next/font/google";
import "./globals.css";

const montserrat = Montserrat({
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
    <html lang="en" className={montserrat.className}>
      <body className="min-h-screen antialiased">{children}</body>
    </html>
  );
}

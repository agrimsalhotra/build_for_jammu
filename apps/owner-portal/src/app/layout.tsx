import type { Metadata } from "next";
import "./globals.css";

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
    <html lang="en">
      <body className="min-h-screen antialiased">{children}</body>
    </html>
  );
}

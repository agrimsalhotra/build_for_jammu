import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  env: {
    NEXT_PUBLIC_MOCK_MODE:
      process.env.MOCK_MODE ?? process.env.NEXT_PUBLIC_MOCK_MODE ?? "true",
    NEXT_PUBLIC_OPS_URL:
      process.env.NEXT_PUBLIC_OPS_URL ?? "http://localhost:4004",
    NEXT_PUBLIC_TELEMETRY_URL:
      process.env.NEXT_PUBLIC_TELEMETRY_URL ?? "http://localhost:4002",
    NEXT_PUBLIC_LEDGER_URL:
      process.env.NEXT_PUBLIC_LEDGER_URL ?? "http://localhost:4003",
  },
};

export default nextConfig;

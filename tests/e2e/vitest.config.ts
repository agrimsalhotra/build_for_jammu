import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "../..");

export default defineConfig({
  resolve: {
    alias: {
      "@jammu/contracts/fixtures": path.join(rootDir, "packages/contracts/src/fixtures/index.ts"),
      "@jammu/contracts": path.join(rootDir, "packages/contracts/src/index.ts"),
      "@jammu/crypto-qr": path.join(rootDir, "packages/crypto-qr/src/index.ts"),
      "@jammu/fare-engine": path.join(rootDir, "packages/fare-engine/src/index.ts"),
    },
  },
  test: {
    environment: "node",
    testTimeout: 20000,
  },
});

import path from "node:path";
import react from "@vitejs/plugin-react";

const rootDir = path.resolve(__dirname, "../..");

export default {
  plugins: [react()],
  resolve: {
    alias: {
      "react-native": path.resolve(__dirname, "src/web/react-native-web.tsx"),
      "react-native-svg": path.resolve(__dirname, "src/test/react-native-svg-shim.tsx"),
      "@jammu/contracts/fixtures": path.join(rootDir, "packages/contracts/src/fixtures/index.ts"),
      "@jammu/contracts": path.join(rootDir, "packages/contracts/src/index.ts"),
      "@jammu/crypto-qr": path.join(rootDir, "packages/crypto-qr/src/index.ts"),
      "@jammu/fare-engine": path.join(rootDir, "packages/fare-engine/src/index.ts"),
      "@jammu/offline-sync": path.join(rootDir, "packages/offline-sync/src/index.ts"),
    },
  },
};

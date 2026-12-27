import path from "node:path";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

const rootDir = path.resolve(__dirname, "../..");

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      "react-native": path.resolve(__dirname, "src/web/react-native-web.tsx"),
      "react-native-maps": path.resolve(__dirname, "src/web/react-native-maps-web.tsx"),
      "react-native-webview": path.resolve(__dirname, "src/web/react-native-webview-web.tsx"),
      "expo-camera": path.resolve(__dirname, "src/web/expo-camera-web.tsx"),
      "expo-sqlite": path.resolve(__dirname, "src/test/expo-sqlite-shim.ts"),
      "@jammu/contracts/fixtures": path.join(rootDir, "packages/contracts/src/fixtures/index.ts"),
      "@jammu/contracts": path.join(rootDir, "packages/contracts/src/index.ts"),
      "@jammu/crypto-qr": path.join(rootDir, "packages/crypto-qr/src/index.ts"),
      "@jammu/fare-engine": path.join(rootDir, "packages/fare-engine/src/index.ts"),
      "@jammu/offline-sync": path.join(rootDir, "packages/offline-sync/src/index.ts"),
    },
  },
});

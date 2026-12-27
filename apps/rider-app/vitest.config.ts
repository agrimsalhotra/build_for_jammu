import path from "node:path";
import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      "react-native": path.resolve(__dirname, "src/test/react-native-shim.tsx"),
      "react-native-maps": path.resolve(
        __dirname,
        "src/test/react-native-maps-shim.tsx",
      ),
      "react-native-webview": path.resolve(
        __dirname,
        "src/test/react-native-webview-shim.tsx",
      ),
      "expo-camera": path.resolve(__dirname, "src/test/expo-camera-shim.tsx"),
      "expo-sqlite": path.resolve(__dirname, "src/test/expo-sqlite-shim.ts"),
    },
  },
  test: {
    environment: "jsdom",
    globals: true,
    include: ["src/**/*.test.ts", "src/**/*.test.tsx"],
  },
});

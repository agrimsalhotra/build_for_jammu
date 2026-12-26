import { defineConfig } from "vitest/config";
import path from "node:path";

export default defineConfig({
  resolve: {
    alias: {
      "react-native": path.resolve(__dirname, "src/test/react-native-shim.tsx"),
      "react-native-svg": path.resolve(__dirname, "src/test/react-native-svg-shim.tsx"),
    },
  },
  test: {
    environment: "jsdom",
    include: ["src/**/*.test.ts", "src/**/*.test.tsx"],
  },
});

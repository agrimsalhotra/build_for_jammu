import React from "react";

let lastOnBarcodeScanned: ((event: { data: string }) => void) | null = null;

export function useCameraPermissions(): [
  { granted: boolean },
  () => Promise<{ granted: boolean }>,
] {
  return [{ granted: true }, async () => ({ granted: true })];
}

export const CameraView: React.FC<{
  onBarcodeScanned?: (event: { data: string }) => void;
  style?: unknown;
  barcodeScannerSettings?: unknown;
}> = ({ onBarcodeScanned }) => {
  lastOnBarcodeScanned = onBarcodeScanned ?? null;
  return <div data-testid="mock-camera-view" />;
};

export function simulateBarcodeScan(data: string): void {
  if (!lastOnBarcodeScanned) {
    throw new Error("CameraView is not mounted");
  }
  lastOnBarcodeScanned({ data });
}

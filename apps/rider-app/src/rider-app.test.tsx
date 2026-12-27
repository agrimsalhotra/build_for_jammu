import React from "react";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { SEED_FARE_SNAPSHOTS, SEED_STOPS } from "@jammu/contracts/fixtures";
import { generateKeyPair, signRotatingQr, signShiftCertificate } from "@jammu/crypto-qr";
import { calculateFare } from "@jammu/fare-engine";
import { verifyScannedQrOffline } from "./lib/qrVerifier.js";
import {
  checkLocalBoardingBalance,
  computePreBoardingEstimate,
  computeTapOutEstimate,
} from "./lib/fareGuardrails.js";
import { InMemorySyncStorage, RiderSyncAdapter } from "./lib/syncAdapter.js";
import { QrScannerFlow } from "./components/QrScannerFlow.js";
import { TripHistoryScreen } from "./components/TripHistoryScreen.js";
import { CorridorExplorerScreen } from "./components/CorridorExplorerScreen.js";
import { App } from "./App.js";
import { SEED_CORRIDORS } from "@jammu/contracts/fixtures";
import { simulateBarcodeScan } from "./test/expo-camera-shim.js";

function createSignedTestQr(overrides?: {
  qrTimestamp?: number;
  certExpiresAt?: number;
  tamperSignature?: boolean;
}) {
  const masterKeys = generateKeyPair();
  const crewKeys = generateKeyPair();
  const nowSec = Math.floor(Date.now() / 1000);
  const shiftId = "11111111-1111-4111-8111-111111111111";

  const shiftCert = signShiftCertificate(
    {
      shiftId,
      vehicleId: "JK02-AB-1234",
      corridorId: "corr-jnp-bkc",
      crewPubKeyId: "crew-key-1",
      crewPublicKey: crewKeys.publicKey,
      issuedAt: nowSec - 600,
      expiresAt: overrides?.certExpiresAt ?? nowSec + 3600,
    },
    masterKeys.privateKey,
  );

  const qrPayload = signRotatingQr(
    {
      vehicleId: "JK02-AB-1234",
      shiftId,
      lastKnownStopId: "stop-jnp-01",
      timestamp: overrides?.qrTimestamp ?? nowSec,
      nonce: "nonce-12345678",
      crewPubKeyId: "crew-key-1",
    },
    crewKeys.privateKey,
  );

  if (overrides?.tamperSignature) {
    qrPayload.signature = "0".repeat(128);
  }

  return {
    masterPublicKeyHex: masterKeys.publicKey,
    rawQrData: JSON.stringify({ qrPayload, shiftCert }),
    qrPayload,
    shiftCert,
    nowSec,
  };
}

describe("Offline QR Verification", () => {
  it("rejects stale or screenshotted QR codes exceeding max clock skew", () => {
    const nowSec = Math.floor(Date.now() / 1000);
    const { masterPublicKeyHex, rawQrData } = createSignedTestQr({
      qrTimestamp: nowSec - 180,
    });

    const result = verifyScannedQrOffline({
      rawQrData,
      masterPublicKeyHex,
      maxSkewSeconds: 45,
      nowSeconds: nowSec,
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toBe("QR_TIMESTAMP_SKEW_EXCEEDED");
      expect(result.message).toContain("screenshot");
    }
  });

  it("rejects tampered QR signatures offline", () => {
    const { masterPublicKeyHex, rawQrData, nowSec } = createSignedTestQr({
      tamperSignature: true,
    });

    const result = verifyScannedQrOffline({
      rawQrData,
      masterPublicKeyHex,
      nowSeconds: nowSec,
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toBe("INVALID_QR_SIGNATURE");
    }
  });

  it("rejects expired shift certificates", () => {
    const nowSec = Math.floor(Date.now() / 1000);
    const { masterPublicKeyHex, rawQrData } = createSignedTestQr({
      certExpiresAt: nowSec - 60,
      qrTimestamp: nowSec - 120,
    });

    const result = verifyScannedQrOffline({
      rawQrData,
      masterPublicKeyHex,
      nowSeconds: nowSec,
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toBe("EXPIRED_SHIFT_CERT");
    }
  });

  it("accepts a fresh, validly signed rotating QR offline", () => {
    const { masterPublicKeyHex, rawQrData, nowSec } = createSignedTestQr();
    const result = verifyScannedQrOffline({
      rawQrData,
      masterPublicKeyHex,
      nowSeconds: nowSec,
    });
    expect(result.ok).toBe(true);
  });
});

describe("Local Balance Guardrails & Fare Preview Accuracy", () => {
  it("blocks offline boarding when wallet balance is below max corridor slab * groupSize", () => {
    // Janipur-Bikram Chowk max slab is ₹20 (2000 paise). Group of 3 needs ₹60 (6000 paise).
    const check = checkLocalBoardingBalance({
      availablePaise: 5000,
      corridorId: "corr-jnp-bkc",
      originStopId: "stop-jnp-01",
      passengerCount: 3,
      snapshots: SEED_FARE_SNAPSHOTS,
    });

    expect(check.allowed).toBe(false);
    expect(check.requiredHoldPaise).toBe(6000);
    expect(check.shortfallPaise).toBe(1000);
  });

  it("allows offline boarding when wallet balance covers max corridor slab * groupSize", () => {
    const check = checkLocalBoardingBalance({
      availablePaise: 6000,
      corridorId: "corr-jnp-bkc",
      originStopId: "stop-jnp-01",
      passengerCount: 3,
      snapshots: SEED_FARE_SNAPSHOTS,
    });

    expect(check.allowed).toBe(true);
    expect(check.shortfallPaise).toBe(0);
  });

  it("matches @jammu/fare-engine exactly for pre-boarding preview and partial group exit", () => {
    const preview = computePreBoardingEstimate({
      corridorId: "corr-jnp-bkc",
      originStopId: "stop-jnp-01",
      destinationStopId: "stop-jnp-03",
      passengerCount: 4,
      snapshots: SEED_FARE_SNAPSHOTS,
    });

    const engineExpected = calculateFare({
      corridorId: "corr-jnp-bkc",
      originStopId: "stop-jnp-01",
      destinationStopId: "stop-jnp-03",
      passengerCount: 4,
      ruleSnapshot: SEED_FARE_SNAPSHOTS[0]!,
    });

    expect(preview.totalFarePaise).toBe(engineExpected.totalFarePaise);
    expect(preview.totalFarePaise).toBe(4000); // 2 stops -> ₹10 * 4 = ₹40

    const partialExit = computeTapOutEstimate({
      corridorId: "corr-jnp-bkc",
      originStopId: "stop-jnp-01",
      destinationStopId: "stop-jnp-04", // 3 stops -> ₹15
      exitingCount: 2,
      snapshots: SEED_FARE_SNAPSHOTS,
    });
    expect(partialExit.totalFarePaise).toBe(3000); // ₹15 * 2 = ₹30
  });
});

describe("Offline Sync Adapter & Rider UI Flows", () => {
  it("deduplicates queued events and flushes when online", async () => {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        acceptedEventIds: ["22222222-2222-4222-8222-222222222222"],
        rejectedEvents: [],
        lastAckedSeqNum: 0,
      }),
    })) as unknown as typeof fetch;

    const adapter = new RiderSyncAdapter(new InMemorySyncStorage(), fetchMock);
    adapter.setOnline(false);

    const eventId = "22222222-2222-4222-8222-222222222222";
    await adapter.enqueueEvent({
      eventId,
      deviceId: "rider-dev-1",
      occurredAt: new Date().toISOString(),
      type: "TAP_IN",
      payload: { tripId: "33333333-3333-4333-8333-333333333333" },
      signature: "sig-abc",
    });
    await adapter.enqueueEvent({
      eventId,
      deviceId: "rider-dev-1",
      occurredAt: new Date().toISOString(),
      type: "TAP_IN",
      payload: { tripId: "33333333-3333-4333-8333-333333333333" },
      signature: "sig-abc",
    });

    expect(await adapter.getPendingCount()).toBe(1);
    const offlineFlush = await adapter.flushQueue("http://localhost:8080/api/ticketing/sync/batch");
    expect(offlineFlush.skippedReason).toBe("OFFLINE");

    adapter.setOnline(true);
    const onlineFlush = await adapter.flushQueue("http://localhost:8080/api/ticketing/sync/batch");
    expect(onlineFlush.acceptedEventIds).toEqual([eventId]);
    expect(onlineFlush.pendingCount).toBe(0);
  });

  it("renders CorridorExplorerScreen offline estimator and updates on group size", () => {
    render(
      <CorridorExplorerScreen
        apiBaseUrl="http://localhost:8080"
        wsBaseUrl="ws://localhost:8080"
        corridors={SEED_CORRIDORS}
        stops={SEED_STOPS}
        fareSnapshots={SEED_FARE_SNAPSHOTS}
        selectedCorridorId="corr-jnp-bkc"
        onSelectCorridor={() => {}}
        groupSize={2}
        onChangeGroupSize={() => {}}
        isOnline={false}
      />,
    );

    expect(screen.getByTestId("fare-estimate-box").textContent).toContain("₹40");
  });

  it("auto-detects route from QR, lets rider add rider count on next screen, and blocks insufficient balance", async () => {
    const { masterPublicKeyHex, rawQrData } = createSignedTestQr();
    const onConfirmTapIn = vi.fn(async () => {});
    const onRouteDetected = vi.fn();

    const { rerender } = render(
      <QrScannerFlow
        riderId="rider-1"
        deviceId="dev-1"
        masterPublicKeyHex={masterPublicKeyHex}
        corridors={SEED_CORRIDORS}
        stops={SEED_STOPS}
        fareSnapshots={SEED_FARE_SNAPSHOTS}
        availablePaise={1000} // ₹10 < ₹20 max slab
        groupSize={1}
        onRouteDetected={onRouteDetected}
        activeTrip={null}
        onConfirmTapIn={onConfirmTapIn}
        onConfirmTapOut={async () => {}}
      />,
    );

    expect(screen.queryByTestId("scan-qr-action-btn")).toBeNull();
    simulateBarcodeScan(rawQrData);

    await waitFor(() => {
      expect(screen.getByTestId("boarding-rider-count-screen")).toBeTruthy();
    });
    expect(onRouteDetected).toHaveBeenCalledWith("corr-jnp-bkc");
    expect(screen.getByTestId("detected-route-badge").textContent).toContain("Janipur");

    fireEvent.click(screen.getByTestId("confirm-boarding-btn"));
    await waitFor(() => {
      expect(screen.getByTestId("qr-error-box").textContent).toContain("Insufficient");
    });
    expect(onConfirmTapIn).not.toHaveBeenCalled();

    rerender(
      <QrScannerFlow
        riderId="rider-1"
        deviceId="dev-1"
        masterPublicKeyHex={masterPublicKeyHex}
        corridors={SEED_CORRIDORS}
        stops={SEED_STOPS}
        fareSnapshots={SEED_FARE_SNAPSHOTS}
        availablePaise={5000}
        groupSize={1}
        onRouteDetected={onRouteDetected}
        activeTrip={null}
        onConfirmTapIn={onConfirmTapIn}
        onConfirmTapOut={async () => {}}
      />,
    );

    // Add 2 riders on the next screen and confirm boarding
    fireEvent.click(screen.getByTestId("rider-count-plus"));
    expect(screen.getByTestId("boarding-rider-count-value").textContent).toBe("2");
    fireEvent.click(screen.getByTestId("confirm-boarding-btn"));

    await waitFor(() => {
      expect(onConfirmTapIn).toHaveBeenCalledTimes(1);
    });
    expect(onConfirmTapIn).toHaveBeenCalledWith(
      expect.objectContaining({
        corridorId: "corr-jnp-bkc",
        passengerCount: 2,
      }),
    );
  });

  it("calculates exit fare automatically by checking exit scan location and time", async () => {
    const { masterPublicKeyHex, rawQrData } = createSignedTestQr();
    const corrStops = SEED_STOPS.filter((s) => s.corridorId === "corr-jnp-bkc").sort(
      (a, b) => a.sequenceOrder - b.sequenceOrder,
    );
    const originStop = corrStops[0]!;
    const exitStop = corrStops[2]!;
    const onConfirmTapOut = vi.fn(async () => {});

    render(
      <QrScannerFlow
        riderId="rider-1"
        deviceId="dev-1"
        masterPublicKeyHex={masterPublicKeyHex}
        corridors={SEED_CORRIDORS}
        stops={SEED_STOPS}
        fareSnapshots={SEED_FARE_SNAPSHOTS}
        availablePaise={5000}
        groupSize={1}
        getCurrentPosition={async () => ({
          latitude: exitStop.latitude,
          longitude: exitStop.longitude,
        })}
        activeTrip={{
          tripId: "trip-exit-1",
          vehicleId: "JK02-AB-1234",
          registrationNumber: "JK02-AB-1234",
          shiftId: "shift-1",
          corridorId: "corr-jnp-bkc",
          originStopId: originStop.id,
          originStopName: originStop.name,
          totalBoardedCount: 1,
          remainingCount: 1,
          heldPaise: 2500,
          ruleVersionId: "v1-2026-12",
          boardedAt: new Date(Date.now() - 10 * 60 * 1000).toISOString(),
        }}
        onConfirmTapIn={async () => {}}
        onConfirmTapOut={onConfirmTapOut}
      />,
    );

    expect(screen.queryByTestId("scan-qr-action-btn")).toBeNull();
    simulateBarcodeScan(rawQrData);

    await waitFor(() => {
      expect(onConfirmTapOut).toHaveBeenCalledTimes(1);
    });
    expect(onConfirmTapOut).toHaveBeenCalledWith(
      expect.objectContaining({
        destinationStopId: exitStop.id,
        exitingCount: 1,
      }),
    );
    expect(screen.getByTestId("exit-fare-summary-card").textContent).toContain("GPS Location Checked");
  });

  it("renders fallback trip explanation and triggers one-tap Dispute Fare", async () => {
    const onDisputeTrip = vi.fn(async () => {});
    render(
      <TripHistoryScreen
        trips={[
          {
            tripId: "44444444-4444-4444-8444-444444444444",
            vehicleId: "JK02-AB-1234",
            registrationNumber: "JK02-AB-1234",
            corridorId: "corr-jnp-bkc",
            originStopName: "Janipur Colony",
            destinationStopName: null,
            passengerCount: 1,
            chargedPaise: 2000,
            status: "TIMEOUT_FALLBACK",
            boardedAt: new Date().toISOString(),
            endedAt: new Date().toISOString(),
          },
        ]}
        onDisputeTrip={onDisputeTrip}
      />,
    );

    expect(screen.getByText("Forgot to tap out — charged max slab")).toBeTruthy();
    fireEvent.click(screen.getByText("Dispute Fare"));
    await waitFor(() => {
      expect(onDisputeTrip).toHaveBeenCalledTimes(1);
    });
  });

  it("renders visible Jammu Corridor Map with hub stops, live Matador markers, and interactive stop selection", () => {
    const corrStops = SEED_STOPS.filter((s) => s.corridorId === "corr-jnp-bkc").sort(
      (a, b) => a.sequenceOrder - b.sequenceOrder,
    );
    const firstStop = corrStops[0]!;
    const secondStop = corrStops[1]!;

    render(
      <CorridorExplorerScreen
        apiBaseUrl="http://localhost:8080"
        wsBaseUrl="ws://localhost:8080"
        corridors={SEED_CORRIDORS}
        stops={SEED_STOPS}
        fareSnapshots={SEED_FARE_SNAPSHOTS}
        selectedCorridorId="corr-jnp-bkc"
        onSelectCorridor={() => {}}
        groupSize={1}
        onChangeGroupSize={() => {}}
        isOnline={false}
        initialArrivals={[
          {
            vehicleId: "veh-map-1",
            registrationNumber: "JK02-AB-4321",
            corridorId: "corr-jnp-bkc",
            shiftId: "shift-1",
            lastPassedStopId: firstStop.id,
            lastPassedStopName: firstStop.name,
            nextStopId: secondStop.id,
            nextStopName: secondStop.name,
            etaMinutes: 3,
            occupancyBadge: "Seats",
            lat: firstStop.latitude,
            lon: firstStop.longitude,
          },
        ]}
      />,
    );

    expect(screen.getByTestId("corridor-map-card")).toBeTruthy();
    expect(screen.getByTestId("corridor-map-canvas")).toBeTruthy();
    expect(screen.getByTestId(`map-stop-${firstStop.id}`)).toBeTruthy();
    expect(screen.getByTestId("map-vehicle-veh-map-1").textContent).toContain("4321");

    // Tap Set Start -> tap secondStop on map to update origin stop
    fireEvent.click(screen.getByTestId("map-tap-mode-origin"));
    fireEvent.click(screen.getByTestId(`map-stop-${secondStop.id}`));
    expect(screen.getByTestId("fare-estimate-box")).toBeTruthy();
  });

  it("renders Leaflet + OpenStreetMap by default when online and toggles to Google Maps", () => {
    const corrStops = SEED_STOPS.filter((s) => s.corridorId === "corr-jnp-bkc").sort(
      (a, b) => a.sequenceOrder - b.sequenceOrder,
    );
    const firstStop = corrStops[0]!;
    const secondStop = corrStops[1]!;

    render(
      <CorridorExplorerScreen
        apiBaseUrl="http://localhost:8080"
        wsBaseUrl="ws://localhost:8080"
        corridors={SEED_CORRIDORS}
        stops={SEED_STOPS}
        fareSnapshots={SEED_FARE_SNAPSHOTS}
        selectedCorridorId="corr-jnp-bkc"
        onSelectCorridor={() => {}}
        groupSize={1}
        onChangeGroupSize={() => {}}
        isOnline={true}
        initialArrivals={[
          {
            vehicleId: "veh-gmap-1",
            registrationNumber: "JK02-AB-8888",
            corridorId: "corr-jnp-bkc",
            shiftId: "shift-g1",
            lastPassedStopId: firstStop.id,
            lastPassedStopName: firstStop.name,
            nextStopId: secondStop.id,
            nextStopName: secondStop.name,
            etaMinutes: 2,
            occupancyBadge: "Standing",
            lat: firstStop.latitude,
            lon: firstStop.longitude,
          },
        ]}
      />,
    );

    const webview = screen.getByTestId("corridor-osm-webview");
    expect(webview.getAttribute("data-has-leaflet")).toBe("true");
    expect(webview.getAttribute("data-has-osm")).toBe("true");

    expect(screen.getByTestId("map-routes-legend").textContent).toContain("JNP-BKC");
    expect(screen.getByTestId("map-routes-legend").textContent).toContain("TLT-JWL");
    expect(screen.getByTestId("map-routes-legend").textContent).toContain("GDN-RWS");

    fireEvent.click(screen.getByTestId("map-engine-toggle"));
    const gmap = screen.getByTestId("corridor-google-map");
    expect(gmap.getAttribute("data-provider")).toBe("google");
    expect(screen.getAllByTestId("google-map-polyline").length).toBe(4);
    expect(screen.getByTestId(`google-stop-${firstStop.id}`)).toBeTruthy();
    expect(screen.getByTestId("google-vehicle-veh-gmap-1").textContent).toContain("8888");
  });

  it("supports back button navigation between pages and OTP login on user profile", () => {
    const adapter = new RiderSyncAdapter(new InMemorySyncStorage());
    adapter.setOnline(false);

    render(<App syncAdapter={adapter} />);

    // Back button hidden on initial page
    expect(screen.queryByTestId("header-back-btn")).toBeNull();

    // Navigate to Trips -> Profile -> use Back button to return
    fireEvent.click(screen.getByTestId("top-tab-trips"));
    expect(screen.getByTestId("header-back-btn")).toBeTruthy();

    fireEvent.click(screen.getByTestId("header-profile-btn"));
    expect(screen.getByTestId("profile-login-card")).toBeTruthy();

    // Enter mobile number and request OTP
    fireEvent.change(screen.getByTestId("profile-name-input"), {
      target: { value: "Aarav Sharma" },
    });
    fireEvent.change(screen.getByTestId("profile-phone-input"), {
      target: { value: "9876543210" },
    });
    fireEvent.click(screen.getByTestId("send-otp-btn"));
    expect(screen.getByTestId("otp-prompt-box")).toBeTruthy();

    // Verify OTP and log in
    fireEvent.change(screen.getByTestId("profile-otp-input"), {
      target: { value: "123456" },
    });
    fireEvent.click(screen.getByTestId("verify-otp-btn"));
    expect(screen.getByTestId("profile-logged-in-card")).toBeTruthy();
    expect(screen.getByTestId("profile-name").textContent).toBe("Aarav Sharma");
    expect(screen.getByTestId("profile-phone").textContent).toBe("+91 9876543210");

    // Back button returns from Profile -> Trips -> Explore
    fireEvent.click(screen.getByTestId("header-back-btn"));
    expect(screen.queryByTestId("profile-logged-in-card")).toBeNull();
    fireEvent.click(screen.getByTestId("header-back-btn"));
    expect(screen.queryByTestId("header-back-btn")).toBeNull();
  });
});

import { SEED_STOPS } from "@jammu/contracts/fixtures";
import {
  generateKeyPair,
  signShiftCertificate,
  verifyRotatingQr,
  type RotatingQrPayload,
} from "@jammu/crypto-qr";
import { InMemorySyncStorage, OfflineSyncClient } from "@jammu/offline-sync";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CrewApp } from "./App.js";
import { RotatingQrDisplay } from "./components/RotatingQrDisplay.js";
import { sendTelemetryPing } from "./services/telemetrySender.js";
import { InMemorySecureStorage, ShiftCredentialStore } from "./storage/shiftStore.js";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function createSignedShiftFixture(nowSeconds: number) {
  const master = generateKeyPair();
  const crew = generateKeyPair();
  const shiftId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const vehicleId = "JK02-AB-1042";
  const corridorId = "corr-jnp-bkc";
  const crewPubKeyId = "crew-key-01";

  const shiftCert = signShiftCertificate(
    {
      shiftId,
      vehicleId,
      corridorId,
      crewPubKeyId,
      crewPublicKey: crew.publicKey,
      issuedAt: nowSeconds - 60,
      expiresAt: nowSeconds + 8 * 3600,
    },
    master.privateKey,
  );

  return {
    masterPublicKey: master.publicKey,
    creds: {
      shift: {
        id: shiftId,
        schemaVersion: "1.0" as const,
        vehicleId,
        corridorId,
        driverId: "drv-01",
        conductorId: "cnd-01",
        crewPubKeyId,
        crewPublicKey: crew.publicKey,
        status: "ACTIVE" as const,
        startedAt: new Date(nowSeconds * 1000).toISOString(),
        endedAt: null,
      },
      shiftCert,
      crewPrivateKey: crew.privateKey,
      crewPubKeyId,
    },
  };
}

describe("apps/crew-app", () => {
  it("generates rotating QR payloads in simulated airplane mode that pass verifyRotatingQr", async () => {
    vi.useFakeTimers();
    let nowSeconds = 1_760_000_000;
    const { masterPublicKey, creds } = createSignedShiftFixture(nowSeconds);
    const corridorStops = SEED_STOPS.filter((s) => s.corridorId === "corr-jnp-bkc");
    const generated: RotatingQrPayload[] = [];

    // Simulate airplane mode: fetch throws network error if anything tries to call network
    const originalFetch = globalThis.fetch;
    globalThis.fetch = vi.fn(async () => {
      throw new Error("Airplane mode: network disabled");
    }) as unknown as typeof fetch;

    try {
      render(
        <RotatingQrDisplay
          shiftCert={creds.shiftCert}
          crewPrivateKey={creds.crewPrivateKey}
          stops={corridorStops}
          selectedStopId={corridorStops[0]!.id}
          onSelectStop={() => {}}
          nowSecondsProvider={() => nowSeconds}
          onPayloadGenerated={(p) => generated.push(p)}
        />,
      );

      expect(generated.length).toBeGreaterThanOrEqual(1);
      const firstPayload = generated[generated.length - 1]!;
      const firstCheck = verifyRotatingQr(
        firstPayload,
        creds.shiftCert,
        masterPublicKey,
        30,
        nowSeconds,
      );
      expect(firstCheck).toEqual({ valid: true });
      expect(screen.getByTestId("qr-countdown-text").textContent).toBe("20s");

      // Advance 20 seconds in airplane mode -> QR must rotate with a fresh nonce and still verify
      await act(async () => {
        nowSeconds += 20;
        vi.advanceTimersByTime(20_000);
      });

      expect(generated.length).toBeGreaterThanOrEqual(2);
      const rotatedPayload = generated[generated.length - 1]!;
      expect(rotatedPayload.nonce).not.toBe(firstPayload.nonce);
      const rotatedCheck = verifyRotatingQr(
        rotatedPayload,
        creds.shiftCert,
        masterPublicKey,
        30,
        nowSeconds,
      );
      expect(rotatedCheck).toEqual({ valid: true });
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("queues 1-tap cash fares & headcount updates offline and shows exact banner count", async () => {
    const nowSeconds = Math.floor(Date.now() / 1000);
    const { masterPublicKey, creds } = createSignedShiftFixture(nowSeconds);
    const syncStorage = new InMemorySyncStorage();
    const syncClient = new OfflineSyncClient(syncStorage);
    const shiftStore = new ShiftCredentialStore(new InMemorySecureStorage());
    const qrPayloads: RotatingQrPayload[] = [];

    const fetchMock = vi.fn(async (url: RequestInfo | URL) => {
      if (String(url).includes("/api/ticketing/sync/batch")) {
        const events = await syncStorage.getPendingEvents(50);
        return new Response(
          JSON.stringify({
            acceptedEventIds: events.map((e) => e.eventId),
            rejectedEvents: [],
            lastAckedSeqNum: events[events.length - 1]?.seqNum ?? 0,
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      throw new Error("Airplane mode");
    });

    render(
      <CrewApp
        syncClient={syncClient}
        shiftStore={shiftStore}
        initialShift={creds}
        initialOnline={false}
        fetchImpl={fetchMock as unknown as typeof fetch}
        nowSecondsProvider={() => nowSeconds}
        onQrPayloadGenerated={(p) => qrPayloads.push(p)}
      />,
    );

    // Wait for initial effect
    await act(async () => {
      await Promise.resolve();
    });

    // Verify CrewApp's rotating QR passes offline verification
    expect(qrPayloads.length).toBeGreaterThanOrEqual(1);
    expect(
      verifyRotatingQr(
        qrPayloads[qrPayloads.length - 1]!,
        creds.shiftCert,
        masterPublicKey,
        30,
        nowSeconds,
      ),
    ).toEqual({ valid: true });

    // Tap ₹15 cash slab, ₹20 cash slab, and +2 group headcount while offline
    await act(async () => {
      fireEvent.click(screen.getByTestId("cash-slab-15"));
    });
    await act(async () => {
      fireEvent.click(screen.getByTestId("cash-slab-20"));
    });
    await act(async () => {
      fireEvent.click(screen.getByTestId("headcount-plus-2"));
    });

    expect(screen.getByTestId("queued-receipts-count").textContent).toContain(
      "3 receipts queued",
    );
    expect(screen.getByTestId("cash-total-text").textContent).toContain("₹35");
    expect(screen.getByTestId("onboard-count-text").textContent).toBe("4");

    // Exit tunnel -> trigger manual sync
    await act(async () => {
      fireEvent.click(screen.getByTestId("sync-now-btn"));
    });

    expect(screen.getByTestId("queued-receipts-count").textContent).toContain(
      "0 receipts queued",
    );
  });

  it("silently drops background telemetry pings when offline without throwing", async () => {
    const fetchMock = vi.fn();
    const sent = await sendTelemetryPing(
      {
        vehicleId: "JK02-AB-1042",
        shiftId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        corridorId: "corr-jnp-bkc",
        lat: 32.73,
        lon: 74.86,
        speedKmh: 28,
        heading: 90,
        timestamp: new Date().toISOString(),
        manualCrowdLevel: "STANDING",
      },
      {
        endpointUrl: "http://localhost:8080/api/telemetry/ping",
        isOnline: false,
        fetchImpl: fetchMock as unknown as typeof fetch,
      },
    );

    expect(sent).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

import React from "react";
import { createRoot } from "react-dom/client";
import { generateKeyPair, signShiftCertificate } from "@jammu/crypto-qr";
import { CrewApp } from "./App.js";

const devMasterKeys = generateKeyPair();

/**
 * Web preview fetch wrapper: tries the live API gateway first, and falls back
 * to a local signed ShiftCertificate if the backend isn't booted yet.
 */
const webDemoFetch: typeof fetch = async (input, init) => {
  const url = typeof input === "string" ? input : input.toString();
  try {
    const res = await fetch(input, init);
    return res;
  } catch {
    if (url.endsWith("/shifts/start") && init?.body) {
      const body = JSON.parse(String(init.body)) as {
        vehicleId: string;
        corridorId: string;
        driverId: string;
        conductorId: string;
        crewPublicKey: string;
      };
      const nowSec = Math.floor(Date.now() / 1000);
      const shiftId = crypto.randomUUID();
      const crewPubKeyId = `crew-${shiftId.slice(0, 8)}`;
      const shiftCert = signShiftCertificate(
        {
          shiftId,
          vehicleId: body.vehicleId,
          corridorId: body.corridorId,
          crewPubKeyId,
          crewPublicKey: body.crewPublicKey,
          issuedAt: nowSec,
          expiresAt: nowSec + 12 * 3600,
        },
        devMasterKeys.privateKey,
      );
      return new Response(
        JSON.stringify({
          shift: {
            id: shiftId,
            vehicleId: body.vehicleId,
            corridorId: body.corridorId,
            driverId: body.driverId,
            conductorId: body.conductorId,
            crewPubKeyId,
            crewPublicKey: body.crewPublicKey,
            status: "ACTIVE",
            startedAt: new Date(nowSec * 1000).toISOString(),
            endedAt: null,
            schemaVersion: "1.0",
          },
          shiftCert,
        }),
        { status: 201, headers: { "Content-Type": "application/json" } },
      );
    }
    return new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  }
};

const rootEl = document.getElementById("root");
if (rootEl) {
  createRoot(rootEl).render(
    <React.StrictMode>
      <div
        style={{
          minHeight: "100vh",
          backgroundColor: "#E7E2D8",
          display: "flex",
          justifyContent: "center",
          padding: "16px 8px",
          fontFamily: "'Plus Jakarta Sans', system-ui, -apple-system, sans-serif",
        }}
      >
        <div
          style={{
            width: "100%",
            maxWidth: 440,
            borderRadius: 24,
            overflow: "hidden",
            boxShadow: "0 20px 50px rgba(28, 25, 23, 0.16)",
            backgroundColor: "#F6F3EC",
          }}
        >
          <CrewApp fetchImpl={webDemoFetch} initialOnline={true} />
        </div>
      </div>
    </React.StrictMode>,
  );
}

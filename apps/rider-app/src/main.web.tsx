import React from "react";
import { createRoot } from "react-dom/client";
import { SEED_STOPS } from "@jammu/contracts/fixtures";
import { App } from "./App.js";
import { InMemorySyncStorage, RiderSyncAdapter } from "./lib/syncAdapter.js";
import { WEB_DEMO_MASTER_KEYS } from "./web/expo-camera-web.js";

const syncAdapter = new RiderSyncAdapter(new InMemorySyncStorage());
const jnpStops = SEED_STOPS.filter((s) => s.corridorId === "corr-jnp-bkc");
const ttStops = SEED_STOPS.filter((s) => s.corridorId === "corr-tt-jwl");
const gdnStops = SEED_STOPS.filter((s) => s.corridorId === "corr-gdn-rws");

const rootEl = document.getElementById("root");
if (rootEl) {
  createRoot(rootEl).render(
    <React.StrictMode>
      <div
        style={{
          width: "100%",
          height: "100vh",
          minHeight: "100vh",
          backgroundColor: "#DCE6F0",
          display: "flex",
          justifyContent: "center",
          padding: 0,
          fontFamily: "'Montserrat', system-ui, -apple-system, sans-serif",
        }}
      >
        <div
          style={{
            width: "100%",
            maxWidth: 430,
            height: "100%",
            display: "flex",
            flexDirection: "column",
            overflow: "hidden",
            boxShadow: "0 0 40px rgba(12, 35, 60, 0.16)",
            backgroundColor: "#FFFFFF",
          }}
        >
          <App
            syncAdapter={syncAdapter}
            masterPublicKeyHex={WEB_DEMO_MASTER_KEYS.publicKey}
            initialAvailablePaise={15000}
            initialArrivals={[
              {
                vehicleId: "veh-jk02-1101",
                registrationNumber: "JK02-AB-1101",
                corridorId: "corr-jnp-bkc",
                shiftId: "shift-demo-1",
                lastPassedStopId: jnpStops[0]?.id ?? "",
                lastPassedStopName: jnpStops[0]?.name ?? "Janipur",
                nextStopId: jnpStops[1]?.id ?? "",
                nextStopName: jnpStops[1]?.name ?? "New Plot",
                etaMinutes: 3,
                occupancyBadge: "Seats",
                lat: jnpStops[1]?.latitude,
                lon: jnpStops[1]?.longitude,
              },
              {
                vehicleId: "veh-jk02-2202",
                registrationNumber: "JK02-CD-2202",
                corridorId: "corr-tt-jwl",
                shiftId: "shift-demo-2",
                lastPassedStopId: ttStops[0]?.id ?? "",
                lastPassedStopName: ttStops[0]?.name ?? "Talab Tillo",
                nextStopId: ttStops[1]?.id ?? "",
                nextStopName: ttStops[1]?.name ?? "Jewel Chowk",
                etaMinutes: 4,
                occupancyBadge: "Standing",
                lat: ttStops[1]?.latitude,
                lon: ttStops[1]?.longitude,
              },
              {
                vehicleId: "veh-jk02-3303",
                registrationNumber: "JK02-EF-3303",
                corridorId: "corr-gdn-rws",
                shiftId: "shift-demo-3",
                lastPassedStopId: gdnStops[0]?.id ?? "",
                lastPassedStopName: gdnStops[0]?.name ?? "Gandhi Nagar",
                nextStopId: gdnStops[1]?.id ?? "",
                nextStopName: gdnStops[1]?.name ?? "Railway Station",
                etaMinutes: 6,
                occupancyBadge: "Seats",
                lat: gdnStops[1]?.latitude,
                lon: gdnStops[1]?.longitude,
              },
            ]}
            initialTrips={[
              {
                tripId: "trip-demo-fallback-01",
                vehicleId: "veh-jk02-101",
                registrationNumber: "JK02-AB-1101",
                corridorId: "corr-jnp-bkc",
                originStopName: "Janipur High Court",
                destinationStopName: "Bikram Chowk",
                passengerCount: 1,
                chargedPaise: 2500,
                status: "TIMEOUT_FALLBACK",
                boardedAt: new Date(Date.now() - 4200 * 1000).toISOString(),
                endedAt: new Date(Date.now() - 3600 * 1000).toISOString(),
              },
            ]}
          />
        </div>
      </div>
    </React.StrictMode>,
  );
}

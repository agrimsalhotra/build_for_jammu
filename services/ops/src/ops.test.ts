import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { CONTRACT_VERSION, STREAM_NAMES } from "@jammu/contracts";
import { InMemoryOpsRepository } from "./db/repository.js";
import { OpsService } from "./services/ops-service.js";
import { buildOpsApp } from "./app.js";
import { GtfsRtFeedMessageSchema, type DisputeResolvedEvent } from "./types.js";

describe("Ops Service — CQRS, Compliance, Disputes & GTFS", () => {
  it("projects domain events idempotently into shift_summaries, corridor_demand_hourly, and detects anomalies", async () => {
    const repo = new InMemoryOpsRepository();
    const service = new OpsService(repo);
    const shiftId = randomUUID();
    const vehicleId = "veh-jk02-101";
    const corridorId = "corr-jnp-bkc";

    const shiftStarted = {
      eventId: randomUUID(),
      occurredAt: "2026-12-26T08:00:00.000Z",
      schemaVersion: CONTRACT_VERSION,
      type: "ShiftStarted" as const,
      payload: {
        shiftId,
        vehicleId,
        corridorId,
        driverId: "drv-01",
        conductorId: "cnd-01",
        crewPubKeyId: "key-01",
      },
    };

    expect(await service.handleDomainEvent(shiftStarted)).toBe(true);
    // Replay same eventId -> ignored
    expect(await service.handleDomainEvent(shiftStarted)).toBe(false);

    // 4 digital boardings, 2 alighted, 2 fallback -> 50% missed tap-out (> 20% threshold)
    for (let i = 0; i < 4; i++) {
      await service.handleDomainEvent({
        eventId: randomUUID(),
        occurredAt: "2026-12-26T08:15:00.000Z",
        schemaVersion: CONTRACT_VERSION,
        type: "TripBoarded",
        payload: {
          tripId: randomUUID(),
          passengerId: `rider-${i}`,
          vehicleId,
          shiftId,
          corridorId,
          originStopId: "stop-jnp-01",
          passengerCount: 1,
          ruleVersionId: "v1-2026-12",
          maxHoldPaise: 2500,
        },
      });
    }

    for (let i = 0; i < 2; i++) {
      await service.handleDomainEvent({
        eventId: randomUUID(),
        occurredAt: "2026-12-26T08:30:00.000Z",
        schemaVersion: CONTRACT_VERSION,
        type: "TripAlighted",
        payload: {
          tripId: randomUUID(),
          passengerId: `rider-${i}`,
          vehicleId,
          shiftId,
          corridorId,
          originStopId: "stop-jnp-01",
          destinationStopId: "stop-jnp-04",
          passengerCount: 1,
          finalFarePaise: 1500,
          ruleVersionId: "v1-2026-12",
        },
      });
    }

    for (let i = 2; i < 4; i++) {
      await service.handleDomainEvent({
        eventId: randomUUID(),
        occurredAt: "2026-12-26T08:45:00.000Z",
        schemaVersion: CONTRACT_VERSION,
        type: "TripFallbackClosed",
        payload: {
          tripId: randomUUID(),
          passengerId: `rider-${i}`,
          vehicleId,
          shiftId,
          corridorId,
          originStopId: "stop-jnp-01",
          passengerCount: 1,
          fallbackFarePaise: 2500,
          reason: "TIMEOUT",
          ruleVersionId: "v1-2026-12",
        },
      });
    }

    // Cash fare logged with abnormally low fare per passenger (₹5 for 3 passengers = 500p vs expected 4500p)
    await service.handleDomainEvent({
      eventId: randomUUID(),
      occurredAt: "2026-12-26T08:50:00.000Z",
      schemaVersion: CONTRACT_VERSION,
      type: "CashFareLogged",
      payload: {
        cashTicketId: randomUUID(),
        shiftId,
        vehicleId,
        corridorId,
        conductorId: "cnd-01",
        originStopId: "stop-jnp-02",
        destinationStopId: "stop-jnp-05",
        passengerCount: 3,
        farePaise: 500,
        ruleVersionId: "v1-2026-12",
      },
    });

    const summaries = await service.listShiftSummaries(corridorId);
    expect(summaries).toHaveLength(1);
    const s = summaries[0]!;
    expect(s.tripCount).toBe(4);
    expect(s.completedTripCount).toBe(4);
    expect(s.missedTapOuts).toBe(2);
    expect(s.digitalRevenuePaise).toBe(2 * 1500 + 2 * 2500);
    expect(s.cashPassengers).toBe(3);
    expect(s.cashRevenuePaise).toBe(500);
    expect(s.anomalyFlag).toBe(true);
    expect(s.anomalyReason).toContain("Missed tap-out rate");
    expect(s.anomalyReason).toContain("Cash-to-headcount variance");

    const demand = await service.listCorridorDemand(corridorId);
    const originDemand = demand.find((d) => d.stopId === "stop-jnp-01");
    expect(originDemand?.boardingsCount).toBe(4);
    expect(originDemand?.fallbackCount).toBe(2);
    expect(originDemand?.hourBucketIso).toBe("2026-12-26T08:00:00.000Z");
  });

  it("enforces compliance expiry blocking logic across CRUD endpoints", async () => {
    const repo = new InMemoryOpsRepository();
    const service = new OpsService(repo);
    const app = await buildOpsApp({ opsService: service });

    // Missing record -> blocked
    const missingRes = await app.inject({
      method: "GET",
      url: "/compliance/check/veh-jk02-999",
    });
    expect(missingRes.statusCode).toBe(200);
    expect(missingRes.json()).toMatchObject({
      vehicleId: "veh-jk02-999",
      eligibleToStartShift: false,
      blockingReasons: ["MISSING_COMPLIANCE_RECORD"],
    });

    // Create record with expired insurance & crew KYC
    const createRes = await app.inject({
      method: "POST",
      url: "/compliance/vehicles/veh-jk02-101",
      payload: {
        registrationNumber: "JK02-AB-4411",
        corridorId: "corr-jnp-bkc",
        driverId: "drv-01",
        conductorId: "cnd-01",
        fitnessExpiry: "2027-06-01T00:00:00.000Z",
        insuranceExpiry: "2026-11-01T00:00:00.000Z",
        routePermitExpiry: "2027-03-01T00:00:00.000Z",
        crewKycExpiry: "2026-12-01T00:00:00.000Z",
      },
    });
    expect(createRes.statusCode).toBe(201);

    const checkExpired = await app.inject({
      method: "GET",
      url: "/compliance/check/veh-jk02-101?asOf=2026-12-26T10:00:00.000Z",
    });
    expect(checkExpired.json()).toMatchObject({
      eligibleToStartShift: false,
      blockingReasons: ["INSURANCE_EXPIRED", "CREW_KYC_EXPIRED"],
    });

    // Renew via PATCH
    const patchRes = await app.inject({
      method: "PATCH",
      url: "/compliance/vehicles/veh-jk02-101",
      payload: {
        insuranceExpiry: "2027-11-01T00:00:00.000Z",
        crewKycExpiry: "2027-12-01T00:00:00.000Z",
      },
    });
    expect(patchRes.statusCode).toBe(200);

    const checkValid = await app.inject({
      method: "GET",
      url: "/compliance/check/veh-jk02-101?asOf=2026-12-26T10:00:00.000Z",
    });
    expect(checkValid.json()).toMatchObject({
      eligibleToStartShift: true,
      blockingReasons: [],
    });

    await app.close();
  });

  it("queues opened disputes and emits DisputeResolved on approval", async () => {
    const emitted: Array<{ stream: string; event: DisputeResolvedEvent }> = [];
    const repo = new InMemoryOpsRepository();
    const service = new OpsService(repo, async (stream, event) => {
      emitted.push({ stream, event });
      return "1-0";
    });
    const app = await buildOpsApp({ opsService: service });

    const disputeId = randomUUID();
    const tripId = randomUUID();
    await service.handleDomainEvent({
      eventId: randomUUID(),
      occurredAt: "2026-12-26T09:00:00.000Z",
      schemaVersion: CONTRACT_VERSION,
      type: "DisputeOpened",
      payload: {
        disputeId,
        tripId,
        passengerId: "rider-77",
        claimedFarePaise: 1000,
        chargedFarePaise: 2500,
        reason: "Alighted at Jewel Chowk, NFC failed to scan",
      },
    });

    const listRes = await app.inject({
      method: "GET",
      url: "/disputes?status=OPEN",
    });
    expect(listRes.statusCode).toBe(200);
    expect(listRes.json().disputes).toHaveLength(1);

    const resolveRes = await app.inject({
      method: "POST",
      url: `/disputes/${disputeId}/resolve`,
      payload: {
        decision: "APPROVE",
        ownerId: "owner-jammu-01",
        resolvedBy: "ops-lead",
        resolutionNotes: "Verified GPS breadcrumb at Jewel Chowk",
      },
    });
    expect(resolveRes.statusCode).toBe(200);
    expect(resolveRes.json().dispute.status).toBe("APPROVED");
    expect(resolveRes.json().dispute.refundPaise).toBe(1500);

    expect(emitted).toHaveLength(1);
    expect(emitted[0]!.stream).toBe(STREAM_NAMES.OPS);
    expect(emitted[0]!.event.type).toBe("DisputeResolved");
    expect(emitted[0]!.event.payload.refundPaise).toBe(1500);

    await app.close();
  });

  it("exports valid GTFS static.zip and GTFS-RT vehicle-positions with graceful fallback", async () => {
    const repo = new InMemoryOpsRepository();
    const service = new OpsService(repo);

    // 1. Live telemetry mock
    const liveApp = await buildOpsApp({
      opsService: service,
      telemetryUrl: "http://telemetry.mock",
      fetchImpl: (async (url: string | URL) => {
        if (String(url).includes("corr-jnp-bkc")) {
          return new Response(
            JSON.stringify({
              vehicles: [
                {
                  vehicleId: "veh-jk02-101",
                  shiftId: "shift-1",
                  corridorId: "corr-jnp-bkc",
                  lat: 32.735,
                  lon: 74.855,
                  speedKmh: 28,
                  heading: 165,
                  lastPassedStopId: "stop-jnp-02",
                  occupancyBadge: "STANDING",
                  updatedAt: "2026-12-26T10:00:00.000Z",
                },
              ],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        return new Response(JSON.stringify({ vehicles: [] }), { status: 200 });
      }) as typeof fetch,
    });

    const zipRes = await liveApp.inject({
      method: "GET",
      url: "/gtfs/static.zip",
    });
    expect(zipRes.statusCode).toBe(200);
    expect(zipRes.headers["content-type"]).toContain("application/zip");
    // PKZIP local file header signature PK\x03\x04
    expect(zipRes.rawPayload.subarray(0, 4).toString("hex")).toBe("504b0304");
    expect(zipRes.rawPayload.toString("utf8")).toContain("routes.txt");
    expect(zipRes.rawPayload.toString("utf8")).toContain("stops.txt");

    const rtRes = await liveApp.inject({
      method: "GET",
      url: "/gtfs/rt/vehicle-positions",
    });
    expect(rtRes.statusCode).toBe(200);
    const parsedRt = GtfsRtFeedMessageSchema.parse(rtRes.json());
    expect(parsedRt.header.gtfs_realtime_version).toBe("2.0");
    expect(parsedRt.entity).toHaveLength(1);
    expect(parsedRt.entity[0]!.vehicle.occupancy_status).toBe(
      "STANDING_ROOM_ONLY",
    );
    await liveApp.close();

    // 2. Fallback when telemetry is down
    const degradedApp = await buildOpsApp({
      opsService: service,
      telemetryUrl: "http://telemetry.down",
      fetchImpl: (async () => {
        throw new Error("ECONNREFUSED");
      }) as typeof fetch,
    });

    const fallbackRes = await degradedApp.inject({
      method: "GET",
      url: "/gtfs/rt/vehicle-positions",
    });
    expect(fallbackRes.statusCode).toBe(200);
    const parsedFallback = GtfsRtFeedMessageSchema.parse(fallbackRes.json());
    expect(parsedFallback.degraded).toBe(true);
    expect(parsedFallback.entity).toEqual([]);
    await degradedApp.close();
  });
});

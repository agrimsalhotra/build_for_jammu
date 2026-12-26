import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  CONTRACT_VERSION,
  parseStreamEntry,
  type RedisStreamClient,
  type SyncEnvelope,
} from "@jammu/contracts";
import { SEED_CORRIDORS, SEED_FARE_SNAPSHOTS, SEED_STOPS } from "@jammu/contracts/fixtures";
import { generateKeyPair, signRotatingQr, verifyRotatingQr } from "@jammu/crypto-qr";
import { calculateFallbackMaxFare, calculateFare } from "@jammu/fare-engine";
import { buildTicketingApp } from "../../services/ticketing/src/app.js";
import { InMemoryTicketingRepository } from "../../services/ticketing/src/db/repository.js";
import { InMemoryFallbackScheduler } from "../../services/ticketing/src/queue/fallback-queue.js";
import { TicketingService } from "../../services/ticketing/src/services/ticketing-service.js";
import { buildLedgerApp } from "../../services/ledger/src/app.js";
import { InMemoryLedgerRepository } from "../../services/ledger/src/db/repository.js";
import {
  LedgerService,
  signMockUpiWebhook,
} from "../../services/ledger/src/services/ledger-service.js";
import { parseLedgerStreamMessage } from "../../services/ledger/src/streams/ledger-stream-consumer.js";
import { buildOpsApp } from "../../services/ops/src/app.js";
import { InMemoryOpsRepository } from "../../services/ops/src/db/repository.js";
import { OpsService } from "../../services/ops/src/services/ops-service.js";
import { buildTelemetryApp } from "../../services/telemetry/src/app.js";
import {
  InMemoryTrackArchiveRepository,
  TrackArchiver,
} from "../../services/telemetry/src/archive/track-archiver.js";
import {
  EtaPredictor,
  InMemoryEtaSpeedStore,
} from "../../services/telemetry/src/eta/eta-predictor.js";
import { CorridorMatcher } from "../../services/telemetry/src/geo/corridor-matcher.js";
import {
  HybridOccupancyEstimator,
  InMemoryOccupancyStore,
} from "../../services/telemetry/src/occupancy/occupancy-estimator.js";
import {
  CorridorFanoutHub,
  InMemoryPubSubBroker,
} from "../../services/telemetry/src/realtime/corridor-fanout.js";
import { TelemetryService } from "../../services/telemetry/src/services/telemetry-service.js";
import { InMemoryVehicleStateStore } from "../../services/telemetry/src/state/vehicle-state-store.js";

/**
 * In-process Redis Streams bridge that delivers every published domain event
 * to Ledger, Ops, and Telemetry consumers using the exact wire format from @jammu/contracts.
 */
class InProcessStreamBus implements RedisStreamClient {
  private seq = 0;
  private listeners: Array<(stream: string, fields: string[]) => Promise<void>> = [];

  onPublish(fn: (stream: string, fields: string[]) => Promise<void>) {
    this.listeners.push(fn);
  }

  async xadd(stream: string, _id: string, ...args: string[]): Promise<string> {
    const id = `${Date.now()}-${++this.seq}`;
    for (const listener of this.listeners) {
      await listener(stream, args);
    }
    return id;
  }

  async xgroup(): Promise<unknown> {
    return "OK";
  }

  async xreadgroup(): Promise<null> {
    return null;
  }

  async xack(): Promise<number> {
    return 1;
  }
}

describe("Jammu Matador Transit Companion - End-to-End Integration Suite", () => {
  const masterKeys = generateKeyPair();
  const corridor = SEED_CORRIDORS[0]!; // corr-jnp-bkc
  const snapshot = SEED_FARE_SNAPSHOTS.find((s) => s.corridorId === corridor.id)!;
  const stops = SEED_STOPS.filter((s) => s.corridorId === corridor.id).sort(
    (a, b) => a.sequenceOrder - b.sequenceOrder,
  );
  const stop1 = stops[0]!;
  const stop4 = stops[3]!;

  let ticketingBaseUrl = "";
  let telemetryBaseUrl = "";
  let ledgerBaseUrl = "";
  let opsBaseUrl = "";

  let ticketingScheduler!: InMemoryFallbackScheduler;
  let ticketingService!: TicketingService;
  let ledgerRepo!: InMemoryLedgerRepository;
  let opsService!: OpsService;

  let closeAll: () => Promise<void>;

  beforeAll(async () => {
    const bus = new InProcessStreamBus();

    // 1. Ledger Service
    ledgerRepo = new InMemoryLedgerRepository();
    const ledgerService = new LedgerService(ledgerRepo);
    const ledgerApp = await buildLedgerApp({ ledgerService });
    await ledgerApp.listen({ port: 0, host: "127.0.0.1" });
    const ledgerAddr = ledgerApp.server.address();
    ledgerBaseUrl = `http://127.0.0.1:${typeof ledgerAddr === "object" && ledgerAddr ? ledgerAddr.port : 4003}`;

    // 2. Telemetry Service
    const pubSub = new InMemoryPubSubBroker();
    const fanoutHub = new CorridorFanoutHub(pubSub, pubSub);
    const matcher = new CorridorMatcher({
      corridors: SEED_CORRIDORS,
      stops: SEED_STOPS,
    });
    const stateStore = new InMemoryVehicleStateStore();
    const etaPredictor = new EtaPredictor(new InMemoryEtaSpeedStore(), matcher);
    const occupancyEstimator = new HybridOccupancyEstimator(new InMemoryOccupancyStore());
    const trackArchiver = new TrackArchiver(new InMemoryTrackArchiveRepository());
    const telemetryService = new TelemetryService(
      matcher,
      stateStore,
      etaPredictor,
      occupancyEstimator,
      trackArchiver,
      fanoutHub,
    );
    const telemetryApp = await buildTelemetryApp({ telemetryService, fanoutHub });
    await telemetryApp.listen({ port: 0, host: "127.0.0.1" });
    const telemetryAddr = telemetryApp.server.address();
    telemetryBaseUrl = `http://127.0.0.1:${typeof telemetryAddr === "object" && telemetryAddr ? telemetryAddr.port : 4002}`;

    // 3. Ops Service
    const opsRepo = new InMemoryOpsRepository();
    opsService = new OpsService(opsRepo, async (stream, event) => {
      const fields = [
        "eventId",
        String((event as { eventId?: string }).eventId ?? randomUUID()),
        "occurredAt",
        String((event as { occurredAt?: string }).occurredAt ?? new Date().toISOString()),
        "schemaVersion",
        CONTRACT_VERSION,
        "type",
        String((event as { type: string }).type),
        "payload",
        JSON.stringify((event as { payload: unknown }).payload),
      ];
      await bus.xadd(stream, "*", ...fields);
    });
    const opsApp = await buildOpsApp({ opsService, telemetryUrl: telemetryBaseUrl });
    await opsApp.listen({ port: 0, host: "127.0.0.1" });
    const opsAddr = opsApp.server.address();
    opsBaseUrl = `http://127.0.0.1:${typeof opsAddr === "object" && opsAddr ? opsAddr.port : 4004}`;

    // 4. Ticketing Service (wired to Ops Compliance Gate!)
    const ticketingRepo = new InMemoryTicketingRepository();
    ticketingScheduler = new InMemoryFallbackScheduler();
    ticketingService = new TicketingService({
      repo: ticketingRepo,
      scheduler: ticketingScheduler,
      redis: bus,
      masterPrivateKey: masterKeys.privateKey,
      masterPublicKey: masterKeys.publicKey,
      opsServiceUrl: opsBaseUrl,
      complianceTimeoutMs: 2000,
    });
    const ticketingApp = buildTicketingApp(ticketingService);
    await ticketingApp.listen({ port: 0, host: "127.0.0.1" });
    const ticketingAddr = ticketingApp.server.address();
    ticketingBaseUrl = `http://127.0.0.1:${typeof ticketingAddr === "object" && ticketingAddr ? ticketingAddr.port : 4001}`;

    // Wire Redis Streams consumers across services
    bus.onPublish(async (_stream, fields) => {
      const ledgerEvent = parseLedgerStreamMessage(fields);
      await ledgerService.handleEvent(ledgerEvent);
      const typeIdx = fields.indexOf("type");
      const eventType = typeIdx >= 0 ? fields[typeIdx + 1] : undefined;
      if (eventType !== "DisputeResolved") {
        const domainEvent = parseStreamEntry(fields);
        await opsService.handleDomainEvent(domainEvent);
        await occupancyEstimator.handleDomainEvent(domainEvent);
      }
    });

    closeAll = async () => {
      await Promise.all([
        ticketingApp.close(),
        telemetryApp.close(),
        ledgerApp.close(),
        opsApp.close(),
      ]);
    };
  });

  afterAll(async () => {
    await closeAll?.();
  });

  async function startShiftHelper(vehicleId = "veh-jk02-101") {
    const validExpiry = new Date(Date.now() + 90 * 24 * 60 * 60 * 1000).toISOString();
    await fetch(`${opsBaseUrl}/compliance/vehicles/${vehicleId}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        registrationNumber: vehicleId.toUpperCase(),
        corridorId: corridor.id,
        driverId: "drv-e2e-1",
        conductorId: "cond-e2e-1",
        fitnessExpiry: validExpiry,
        insuranceExpiry: validExpiry,
        routePermitExpiry: validExpiry,
        crewKycExpiry: validExpiry,
      }),
    });

    const crewKeys = generateKeyPair();
    const res = await fetch(`${ticketingBaseUrl}/shifts/start`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        vehicleId,
        corridorId: corridor.id,
        driverId: "drv-e2e-1",
        conductorId: "cond-e2e-1",
        crewPublicKey: crewKeys.publicKey,
        schemaVersion: CONTRACT_VERSION,
      }),
    });
    expect(res.status).toBe(201);
    const data = (await res.json()) as {
      shift: { id: string };
      shiftCert: Parameters<typeof verifyRotatingQr>[1];
    };
    return { crewKeys, shiftId: data.shift.id, shiftCert: data.shiftCert };
  }

  async function topUpRider(riderId: string, amountPaise: number) {
    const ref = `upi-${randomUUID()}`;
    const res = await fetch(`${ledgerBaseUrl}/wallets/${riderId}/topup`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        amountPaise,
        upiTransactionRef: ref,
        webhookSignature: signMockUpiWebhook(riderId, amountPaise, ref),
        idempotencyKey: `topup-${ref}`,
      }),
    });
    expect(res.status).toBe(200);
  }

  async function getWalletBalance(riderId: string) {
    const res = await fetch(`${ledgerBaseUrl}/wallets/${riderId}/balance`);
    expect(res.status).toBe(200);
    return (await res.json()) as { availablePaise: number; heldPaise: number };
  }

  it("1. Happy Path Stretch Fare: charges exact stretch slab, releases RIDER_HOLD to 0, and preserves ledger invariant", async () => {
    const { crewKeys, shiftId, shiftCert } = await startShiftHelper("veh-jk02-e2e-1");
    const riderId = `rider-${randomUUID()}`;
    await topUpRider(riderId, 10000); // ₹100

    const tripId = randomUUID();
    const nowSec = Math.floor(Date.now() / 1000);
    const qrIn = signRotatingQr(
      {
        vehicleId: "veh-jk02-e2e-1",
        shiftId,
        lastKnownStopId: stop1.id,
        timestamp: nowSec,
        nonce: "nonce-e2e-1a",
        crewPubKeyId: shiftCert.crewPubKeyId,
      },
      crewKeys.privateKey,
    );
    const qrOut = signRotatingQr(
      {
        vehicleId: "veh-jk02-e2e-1",
        shiftId,
        lastKnownStopId: stop4.id,
        timestamp: nowSec + 10,
        nonce: "nonce-e2e-1b",
        crewPubKeyId: shiftCert.crewPubKeyId,
      },
      crewKeys.privateKey,
    );

    const expectedStretch = calculateFare({
      corridorId: corridor.id,
      originStopId: stop1.id,
      destinationStopId: stop4.id,
      passengerCount: 1,
      ruleSnapshot: snapshot,
    });
    const maxSlab = calculateFallbackMaxFare({
      corridorId: corridor.id,
      originStopId: stop1.id,
      passengerCount: 1,
      ruleSnapshot: snapshot,
    });
    expect(expectedStretch.totalFarePaise).toBeLessThan(maxSlab.totalFarePaise);

    const tapInEnv: SyncEnvelope = {
      eventId: randomUUID(),
      deviceId: "rider-dev-e2e-1",
      seqNum: 1,
      occurredAt: new Date(nowSec * 1000).toISOString(),
      type: "TAP_IN",
      payload: { tripId, passengerId: riderId, passengerCount: 1, qrPayload: qrIn, shiftCert },
      signature: "sig-1",
      schemaVersion: CONTRACT_VERSION,
    };
    const tapOutEnv: SyncEnvelope = {
      eventId: randomUUID(),
      deviceId: "rider-dev-e2e-1",
      seqNum: 2,
      occurredAt: new Date((nowSec + 10) * 1000).toISOString(),
      type: "TAP_OUT",
      payload: { tripId, passengerId: riderId, qrPayload: qrOut, shiftCert },
      signature: "sig-2",
      schemaVersion: CONTRACT_VERSION,
    };

    const syncRes = await fetch(`${ticketingBaseUrl}/sync/batch`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ deviceId: "rider-dev-e2e-1", envelopes: [tapInEnv, tapOutEnv] }),
    });
    expect(syncRes.status).toBe(200);
    const syncBody = (await syncRes.json()) as { acceptedEventIds: string[] };
    expect(syncBody.acceptedEventIds).toHaveLength(2);

    const wallet = await getWalletBalance(riderId);
    expect(wallet.heldPaise).toBe(0);
    expect(wallet.availablePaise).toBe(10000 - expectedStretch.totalFarePaise);

    const invRes = await fetch(`${ledgerBaseUrl}/ledger/invariant`);
    expect(invRes.status).toBe(200);
    const inv = (await invRes.json()) as { isBalanced: boolean; totalDebitsPaise: number; totalCreditsPaise: number };
    expect(inv.isBalanced).toBe(true);
    expect(inv.totalDebitsPaise).toBe(inv.totalCreditsPaise);
  });

  it("2. Tunnel Dead-Zone Replay (Idempotency): concurrent duplicate sync/batch settles once with zero double-charging", async () => {
    const { crewKeys, shiftId, shiftCert } = await startShiftHelper("veh-jk02-e2e-2");
    const riderId = `rider-${randomUUID()}`;
    await topUpRider(riderId, 10000);

    const tripId = randomUUID();
    const nowSec = Math.floor(Date.now() / 1000);
    const qrIn = signRotatingQr(
      {
        vehicleId: "veh-jk02-e2e-2",
        shiftId,
        lastKnownStopId: stop1.id,
        timestamp: nowSec,
        nonce: "nonce-e2e-2a",
        crewPubKeyId: shiftCert.crewPubKeyId,
      },
      crewKeys.privateKey,
    );
    const qrOut = signRotatingQr(
      {
        vehicleId: "veh-jk02-e2e-2",
        shiftId,
        lastKnownStopId: stop4.id,
        timestamp: nowSec + 5,
        nonce: "nonce-e2e-2b",
        crewPubKeyId: shiftCert.crewPubKeyId,
      },
      crewKeys.privateKey,
    );

    const batchPayload = {
      deviceId: "rider-dev-e2e-2",
      envelopes: [
        {
          eventId: randomUUID(),
          deviceId: "rider-dev-e2e-2",
          seqNum: 1,
          occurredAt: new Date(nowSec * 1000).toISOString(),
          type: "TAP_IN",
          payload: { tripId, passengerId: riderId, passengerCount: 1, qrPayload: qrIn, shiftCert },
          signature: "sig-a",
          schemaVersion: CONTRACT_VERSION,
        },
        {
          eventId: randomUUID(),
          deviceId: "rider-dev-e2e-2",
          seqNum: 2,
          occurredAt: new Date((nowSec + 5) * 1000).toISOString(),
          type: "TAP_OUT",
          payload: { tripId, passengerId: riderId, qrPayload: qrOut, shiftCert },
          signature: "sig-b",
          schemaVersion: CONTRACT_VERSION,
        },
      ],
    };

    const [res1, res2] = await Promise.all([
      fetch(`${ticketingBaseUrl}/sync/batch`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(batchPayload),
      }),
      fetch(`${ticketingBaseUrl}/sync/batch`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(batchPayload),
      }),
    ]);

    expect(res1.status).toBe(200);
    expect(res2.status).toBe(200);

    const expectedStretch = calculateFare({
      corridorId: corridor.id,
      originStopId: stop1.id,
      destinationStopId: stop4.id,
      passengerCount: 1,
      ruleSnapshot: snapshot,
    });

    const wallet = await getWalletBalance(riderId);
    expect(wallet.heldPaise).toBe(0);
    expect(wallet.availablePaise).toBe(10000 - expectedStretch.totalFarePaise);
  });

  it("3. Screenshot Fraud Block: rejects valid crew QR payload with timestamp 45 seconds in the past", async () => {
    const { crewKeys, shiftId, shiftCert } = await startShiftHelper("veh-jk02-e2e-3");
    const nowSec = Math.floor(Date.now() / 1000);
    const staleQr = signRotatingQr(
      {
        vehicleId: "veh-jk02-e2e-3",
        shiftId,
        lastKnownStopId: stop1.id,
        timestamp: nowSec - 45,
        nonce: "nonce-stale-45s",
        crewPubKeyId: shiftCert.crewPubKeyId,
      },
      crewKeys.privateKey,
    );

    const verification = verifyRotatingQr(staleQr, shiftCert, masterKeys.publicKey, 30, nowSec);
    expect(verification.valid).toBe(false);
    expect(verification.reason).toBe("QR_TIMESTAMP_SKEW_EXCEEDED");
  });

  it("4. Last-Stop Fallback & Dispute Refund: closes at max slab, opens dispute, resolves in ops, and refunds RIDER_AVAILABLE", async () => {
    const { crewKeys, shiftId, shiftCert } = await startShiftHelper("veh-jk02-e2e-4");
    const riderId = `rider-${randomUUID()}`;
    await topUpRider(riderId, 10000);

    const tripId = randomUUID();
    const nowSec = Math.floor(Date.now() / 1000);
    const qrIn = signRotatingQr(
      {
        vehicleId: "veh-jk02-e2e-4",
        shiftId,
        lastKnownStopId: stop1.id,
        timestamp: nowSec,
        nonce: "nonce-e2e-4a",
        crewPubKeyId: shiftCert.crewPubKeyId,
      },
      crewKeys.privateKey,
    );

    await fetch(`${ticketingBaseUrl}/sync/batch`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        deviceId: "rider-dev-e2e-4",
        envelopes: [
          {
            eventId: randomUUID(),
            deviceId: "rider-dev-e2e-4",
            seqNum: 1,
            occurredAt: new Date(nowSec * 1000).toISOString(),
            type: "TAP_IN",
            payload: { tripId, passengerId: riderId, passengerCount: 1, qrPayload: qrIn, shiftCert },
            signature: "sig-4a",
            schemaVersion: CONTRACT_VERSION,
          },
        ],
      }),
    });

    // Trigger fallback timeout job
    await ticketingService.closeTripFallback(tripId, "TIMEOUT");

    const maxSlab = calculateFallbackMaxFare({
      corridorId: corridor.id,
      originStopId: stop1.id,
      passengerCount: 1,
      ruleSnapshot: snapshot,
    });
    const stretchFare = calculateFare({
      corridorId: corridor.id,
      originStopId: stop1.id,
      destinationStopId: stop4.id,
      passengerCount: 1,
      ruleSnapshot: snapshot,
    });

    const afterFallback = await getWalletBalance(riderId);
    expect(afterFallback.heldPaise).toBe(0);
    expect(afterFallback.availablePaise).toBe(10000 - maxSlab.totalFarePaise);

    // Rider opens dispute in ticketing
    const disputeRes = await fetch(`${ticketingBaseUrl}/trips/${tripId}/dispute`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        passengerId: riderId,
        claimedFarePaise: stretchFare.totalFarePaise,
        reason: "Alighted at stop 4, app lost signal",
      }),
    });
    expect(disputeRes.status).toBe(201);
    const { disputeId } = (await disputeRes.json()) as { disputeId: string };

    // Admin resolves dispute in ops
    const refundPaise = maxSlab.totalFarePaise - stretchFare.totalFarePaise;
    const resolveRes = await fetch(`${opsBaseUrl}/disputes/${disputeId}/resolve`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        decision: "APPROVE",
        refundPaise,
        resolvedBy: "admin-jammu-01",
        resolutionNotes: "Verified stop 4 exit",
      }),
    });
    if (resolveRes.status !== 200) {
      throw new Error(`Resolve failed ${resolveRes.status}: ${await resolveRes.text()}`);
    }
    expect(resolveRes.status).toBe(200);

    const afterRefund = await getWalletBalance(riderId);
    expect(afterRefund.availablePaise).toBe(10000 - stretchFare.totalFarePaise);
  });

  it("5. Mixed Cash + Owner Settlement Audit: 2 digital + 3 cash rides, accurate split, and valid GTFS-RT feed", async () => {
    const { crewKeys, shiftId, shiftCert } = await startShiftHelper("veh-jk02-e2e-5");
    const nowSec = Math.floor(Date.now() / 1000);

    // Ping telemetry so GTFS-RT feed has live position
    const pingRes = await fetch(`${telemetryBaseUrl}/telemetry/ping`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        vehicleId: "veh-jk02-e2e-5",
        shiftId,
        corridorId: corridor.id,
        lat: stop1.latitude,
        lon: stop1.longitude,
        speedKmh: 28,
        heading: 180,
        timestamp: new Date(nowSec * 1000).toISOString(),
        manualCrowdLevel: "STANDING",
      }),
    });
    if (pingRes.status !== 200) {
      throw new Error(`Telemetry ping failed ${pingRes.status}: ${await pingRes.text()}`);
    }
    expect(pingRes.status).toBe(200);

    // 2 digital trips
    for (let i = 0; i < 2; i++) {
      const riderId = `rider-e2e5-${i}-${randomUUID()}`;
      await topUpRider(riderId, 5000);
      const tripId = randomUUID();
      const qrIn = signRotatingQr(
        {
          vehicleId: "veh-jk02-e2e-5",
          shiftId,
          lastKnownStopId: stop1.id,
          timestamp: nowSec + i,
          nonce: `nonce-5-in-${i}`,
          crewPubKeyId: shiftCert.crewPubKeyId,
        },
        crewKeys.privateKey,
      );
      const qrOut = signRotatingQr(
        {
          vehicleId: "veh-jk02-e2e-5",
          shiftId,
          lastKnownStopId: stop4.id,
          timestamp: nowSec + 10 + i,
          nonce: `nonce-5-out-${i}`,
          crewPubKeyId: shiftCert.crewPubKeyId,
        },
        crewKeys.privateKey,
      );
      await fetch(`${ticketingBaseUrl}/sync/batch`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          deviceId: `rider-dev-5-${i}`,
          envelopes: [
            {
              eventId: randomUUID(),
              deviceId: `rider-dev-5-${i}`,
              seqNum: 1,
              occurredAt: new Date((nowSec + i) * 1000).toISOString(),
              type: "TAP_IN",
              payload: { tripId, passengerId: riderId, passengerCount: 1, qrPayload: qrIn, shiftCert },
              signature: `sig-5a-${i}`,
              schemaVersion: CONTRACT_VERSION,
            },
            {
              eventId: randomUUID(),
              deviceId: `rider-dev-5-${i}`,
              seqNum: 2,
              occurredAt: new Date((nowSec + 10 + i) * 1000).toISOString(),
              type: "TAP_OUT",
              payload: { tripId, passengerId: riderId, qrPayload: qrOut, shiftCert },
              signature: `sig-5b-${i}`,
              schemaVersion: CONTRACT_VERSION,
            },
          ],
        }),
      });
    }

    // 3 conductor CASH_FARE_LOG entries
    const cashEnvelopes: SyncEnvelope[] = [0, 1, 2].map((i) => ({
      eventId: randomUUID(),
      deviceId: "crew-dev-5",
      seqNum: i + 1,
      occurredAt: new Date((nowSec + 20 + i) * 1000).toISOString(),
      type: "CASH_FARE_LOG",
      payload: {
        cashTicketId: randomUUID(),
        shiftId,
        vehicleId: "veh-jk02-e2e-5",
        corridorId: corridor.id,
        conductorId: "cond-e2e-1",
        originStopId: stop1.id,
        destinationStopId: stop4.id,
        passengerCount: 1,
        ruleVersionId: snapshot.ruleVersionId,
      },
      signature: `sig-cash-${i}`,
      schemaVersion: CONTRACT_VERSION,
    }));

    const cashRes = await fetch(`${ticketingBaseUrl}/sync/batch`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ deviceId: "crew-dev-5", envelopes: cashEnvelopes }),
    });
    expect(cashRes.status).toBe(200);

    // End shift
    const endRes = await fetch(`${ticketingBaseUrl}/shifts/end`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ shiftId, endedBy: "cond-e2e-1", schemaVersion: CONTRACT_VERSION }),
    });
    expect(endRes.status).toBe(200);

    // Run ledger settlement
    const settleRes = await fetch(`${ledgerBaseUrl}/settlements/run`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        shiftId,
        vehicleId: "veh-jk02-e2e-5",
        ownerId: "owner-e2e-1",
        idempotencyKey: `settle-${shiftId}`,
      }),
    });
    expect(settleRes.status).toBe(200);
    const settleBody = (await settleRes.json()) as {
      batch: {
        grossDigitalPaise: number;
        ownerPayablePaise: number;
        driverSharePaise: number;
        conductorSharePaise: number;
        unionLevyPaise: number;
        platformFeePaise: number;
      };
    };

    const singleFare = calculateFare({
      corridorId: corridor.id,
      originStopId: stop1.id,
      destinationStopId: stop4.id,
      passengerCount: 1,
      ruleSnapshot: snapshot,
    }).totalFarePaise;

    expect(settleBody.batch.grossDigitalPaise).toBe(singleFare * 2);
    expect(
      settleBody.batch.ownerPayablePaise +
        settleBody.batch.driverSharePaise +
        settleBody.batch.conductorSharePaise +
        settleBody.batch.unionLevyPaise +
        settleBody.batch.platformFeePaise,
    ).toBe(settleBody.batch.grossDigitalPaise);

    // Assert Ops shift summary: 2 digital + 3 cash = 5 total rides
    const summariesRes = await fetch(`${opsBaseUrl}/shifts/summaries`);
    expect(summariesRes.status).toBe(200);
    const { summaries } = (await summariesRes.json()) as {
      summaries: Array<{
        shiftId: string;
        tripCount: number;
        cashTicketCount: number;
        cashRevenuePaise: number;
        digitalRevenuePaise: number;
      }>;
    };
    const summary = summaries.find((s) => s.shiftId === shiftId)!;
    expect(summary).toBeDefined();
    expect(summary.tripCount + summary.cashTicketCount).toBe(5);
    expect(summary.cashRevenuePaise).toBe(singleFare * 3);
    expect(summary.digitalRevenuePaise).toBe(singleFare * 2);

    // Assert GTFS-RT vehicle positions feed
    const gtfsRes = await fetch(`${opsBaseUrl}/gtfs/rt/vehicle-positions`);
    expect(gtfsRes.status).toBe(200);
    const gtfs = (await gtfsRes.json()) as {
      header: { gtfs_realtime_version: string; timestamp: number };
      entity: Array<{ id: string; vehicle: { vehicle: { id: string } } }>;
    };
    expect(gtfs.header.gtfs_realtime_version).toBe("2.0");
    expect(gtfs.entity.some((e) => e.vehicle.vehicle.id === "veh-jk02-e2e-5")).toBe(true);
  });
});

import { describe, it, expect, beforeEach } from "vitest";
import { randomUUID } from "node:crypto";
import { InMemoryLedgerRepository } from "./db/repository.js";
import { LedgerService, signMockUpiWebhook } from "./services/ledger-service.js";
import { buildLedgerApp } from "./app.js";

describe("Core Financial Ledger — Concurrency, Idempotency & Invariants", () => {
  let repo: InMemoryLedgerRepository;
  let service: LedgerService;

  beforeEach(() => {
    repo = new InMemoryLedgerRepository();
    service = new LedgerService(repo);
  });

  it("enforces strict concurrency on parallel hold/capture requests for the same wallet", async () => {
    const riderId = "rider-concurrent-1";
    const upiRef = "UPI-TXN-100";
    await service.topupWallet(riderId, {
      amountPaise: 5000,
      upiTransactionRef: upiRef,
      webhookSignature: signMockUpiWebhook(riderId, 5000, upiRef),
      idempotencyKey: "topup-conc-1",
    });

    // Fire 10 parallel holds of 2000 paise each against 5000 paise balance
    // Only 2 should succeed (4000 held, 1000 available), 8 must fail with INSUFFICIENT_FUNDS
    const holdAttempts = Array.from({ length: 10 }, (_, idx) => {
      const holdId = randomUUID();
      const tripId = randomUUID();
      return repo.holdFunds({
        holdId,
        tripId,
        riderId,
        amountPaise: 2000,
        idempotencyKey: `hold-conc-${idx}`,
      });
    });

    const results = await Promise.all(holdAttempts);
    const held = results.filter((r) => r.status === "HELD");
    const insufficient = results.filter((r) => r.status === "INSUFFICIENT_FUNDS");

    expect(held).toHaveLength(2);
    expect(insufficient).toHaveLength(8);

    const balance = await service.getWalletBalance(riderId);
    expect(balance.availablePaise).toBe(1000);
    expect(balance.heldPaise).toBe(4000);

    // Parallel captures on the 2 successful holds
    const shiftId = randomUUID();
    await Promise.all(
      held.map((h, i) =>
        repo.captureFunds({
          holdId: h.holdId,
          tripId: randomUUID(),
          riderId,
          vehicleId: "JK02-MAT-101",
          shiftId,
          captureAmountPaise: i === 0 ? 1500 : 1000,
          idempotencyKey: `capture-conc-${i}`,
        }),
      ),
    );

    const afterCapture = await service.getWalletBalance(riderId);
    // 1000 + (2000-1500) + (2000-1000) = 2500 available, 0 held
    expect(afterCapture.availablePaise).toBe(2500);
    expect(afterCapture.heldPaise).toBe(0);

    const inv = await service.getInvariantReport();
    expect(inv.isBalanced).toBe(true);
    expect(inv.totalDebitsPaise).toBe(inv.totalCreditsPaise);
  });

  it("prevents duplicate postings on idempotency replay across topup, hold, capture, refund, and settlement", async () => {
    const riderId = "rider-idem-1";
    const upiRef = "UPI-IDEM-1";
    const sig = signMockUpiWebhook(riderId, 10000, upiRef);

    const t1 = await service.topupWallet(riderId, {
      amountPaise: 10000,
      upiTransactionRef: upiRef,
      webhookSignature: sig,
      idempotencyKey: "idem-topup-1",
    });
    const t2 = await service.topupWallet(riderId, {
      amountPaise: 10000,
      upiTransactionRef: upiRef,
      webhookSignature: sig,
      idempotencyKey: "idem-topup-1",
    });
    expect(t1.replayed).toBe(false);
    expect(t2.replayed).toBe(true);
    expect(t2.availablePaise).toBe(10000);

    const holdId = randomUUID();
    const tripId = randomUUID();
    const shiftId = randomUUID();

    await service.handleEvent({
      eventId: randomUUID(),
      occurredAt: new Date().toISOString(),
      schemaVersion: "1.0",
      type: "LedgerHoldRequested",
      payload: {
        holdId,
        tripId,
        passengerId: riderId,
        amountPaise: 2500,
        idempotencyKey: "idem-hold-1",
      },
    });
    // Replay hold
    await service.handleEvent({
      eventId: randomUUID(),
      occurredAt: new Date().toISOString(),
      schemaVersion: "1.0",
      type: "LedgerHoldRequested",
      payload: {
        holdId,
        tripId,
        passengerId: riderId,
        amountPaise: 2500,
        idempotencyKey: "idem-hold-1",
      },
    });

    await service.handleEvent({
      eventId: randomUUID(),
      occurredAt: new Date().toISOString(),
      schemaVersion: "1.0",
      type: "LedgerCaptureRequested",
      payload: {
        holdId,
        tripId,
        passengerId: riderId,
        vehicleId: "JK02-MAT-101",
        shiftId,
        captureAmountPaise: 1500,
        idempotencyKey: "idem-capture-1",
      },
    });
    // Replay capture
    await service.handleEvent({
      eventId: randomUUID(),
      occurredAt: new Date().toISOString(),
      schemaVersion: "1.0",
      type: "LedgerCaptureRequested",
      payload: {
        holdId,
        tripId,
        passengerId: riderId,
        vehicleId: "JK02-MAT-101",
        shiftId,
        captureAmountPaise: 1500,
        idempotencyKey: "idem-capture-1",
      },
    });

    // Cash mirror event (does not affect digital escrow)
    await service.handleEvent({
      eventId: randomUUID(),
      occurredAt: new Date().toISOString(),
      schemaVersion: "1.0",
      type: "CashFareLogged",
      payload: {
        cashTicketId: randomUUID(),
        shiftId,
        vehicleId: "JK02-MAT-101",
        corridorId: "corr-jnp-bkc",
        conductorId: "cond-1",
        originStopId: "stop-jnp-01",
        destinationStopId: "stop-jnp-04",
        passengerCount: 2,
        farePaise: 3000,
        ruleVersionId: "v1-2026-12",
      },
    });

    const settle1 = await service.runShiftSettlement({
      shiftId,
      vehicleId: "JK02-MAT-101",
      ownerId: "owner-1",
      idempotencyKey: "idem-settle-1",
    });
    const settle2 = await service.runShiftSettlement({
      shiftId,
      vehicleId: "JK02-MAT-101",
      ownerId: "owner-1",
      idempotencyKey: "idem-settle-1",
    });
    expect(settle1.replayed).toBe(false);
    expect(settle2.replayed).toBe(true);
    expect(settle1.batch.grossDigitalPaise).toBe(1500);
    expect(settle1.batch.cashCollectedPaise).toBe(3000);

    const balance = await service.getWalletBalance(riderId);
    expect(balance.availablePaise).toBe(8500);
    expect(balance.heldPaise).toBe(0);

    const inv = await service.getInvariantReport();
    expect(inv.isBalanced).toBe(true);
  });

  it("maintains SUM(debit) === SUM(credit) across 100 randomized trip, refund, and settlement cycles", async () => {
    // Deterministic PRNG for reproducible test
    let seed = 42;
    const nextInt = (max: number) => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed % max;
    };

    const riders = ["rider-a", "rider-b", "rider-c", "rider-d"];
    for (const r of riders) {
      const ref = `UPI-INIT-${r}`;
      await service.topupWallet(r, {
        amountPaise: 500_000,
        upiTransactionRef: ref,
        webhookSignature: signMockUpiWebhook(r, 500_000, ref),
        idempotencyKey: `init-topup-${r}`,
      });
    }

    const shiftIds = [randomUUID(), randomUUID(), randomUUID()];

    for (let i = 0; i < 100; i++) {
      const riderId = riders[i % riders.length]!;
      const shiftId = shiftIds[i % shiftIds.length]!;
      const holdId = randomUUID();
      const tripId = randomUUID();
      const maxHold = 1500 + nextInt(1500);
      const actualFare = 500 + nextInt(maxHold - 500);

      const holdRes = await repo.holdFunds({
        holdId,
        tripId,
        riderId,
        amountPaise: maxHold,
        idempotencyKey: `rand-hold-${i}`,
      });
      expect(holdRes.status).toBe("HELD");

      await service.handleEvent({
        eventId: randomUUID(),
        occurredAt: new Date().toISOString(),
        schemaVersion: "1.0",
        type: "LedgerCaptureRequested",
        payload: {
          holdId,
          tripId,
          passengerId: riderId,
          vehicleId: `JK02-MAT-${i % 3}`,
          shiftId,
          captureAmountPaise: actualFare,
          idempotencyKey: `rand-cap-${i}`,
        },
      });

      // 20% chance of partial dispute refund
      if (i % 5 === 0) {
        const refundPaise = Math.floor(actualFare / 2);
        await service.handleEvent({
          eventId: randomUUID(),
          occurredAt: new Date().toISOString(),
          schemaVersion: "1.0",
          type: "DisputeResolved",
          payload: {
            disputeId: randomUUID(),
            tripId,
            passengerId: riderId,
            refundPaise,
            ownerId: "owner-rand-1",
            idempotencyKey: `rand-refund-${i}`,
          },
        });
      }

      // Log cash fare every 3rd trip
      if (i % 3 === 0) {
        await service.handleEvent({
          eventId: randomUUID(),
          occurredAt: new Date().toISOString(),
          schemaVersion: "1.0",
          type: "CashFareLogged",
          payload: {
            cashTicketId: randomUUID(),
            shiftId,
            vehicleId: `JK02-MAT-${i % 3}`,
            corridorId: "corr-jnp-bkc",
            conductorId: "cond-rand",
            originStopId: "stop-jnp-01",
            destinationStopId: "stop-jnp-03",
            passengerCount: 1,
            farePaise: 1000,
            ruleVersionId: "v1-2026-12",
          },
        });
      }
    }

    for (let s = 0; s < shiftIds.length; s++) {
      await service.runShiftSettlement({
        shiftId: shiftIds[s]!,
        vehicleId: `JK02-MAT-${s}`,
        ownerId: "owner-rand-1",
        idempotencyKey: `rand-settle-${s}`,
      });
    }

    const report = await service.getInvariantReport();
    expect(report.isBalanced).toBe(true);
    expect(report.totalDebitsPaise).toBeGreaterThan(0);
    expect(report.totalDebitsPaise).toBe(report.totalCreditsPaise);

    const ownerStatement =
      await service.getOwnerSettlementStatement("owner-rand-1");
    expect(ownerStatement.batches).toHaveLength(3);
    expect(ownerStatement.totalDigitalNetPayablePaise).toBeGreaterThan(0);
    expect(ownerStatement.totalCashCollectedByCrewPaise).toBe(34_000);
  });

  it("exposes Fastify REST endpoints for health, wallet topup/balance, and settlements", async () => {
    const app = await buildLedgerApp({ ledgerService: service });

    const health = await app.inject({ method: "GET", url: "/health" });
    expect(health.statusCode).toBe(200);
    expect(health.json().service).toBe("ledger");

    const badSig = await app.inject({
      method: "POST",
      url: "/wallets/rider-http-1/topup",
      payload: {
        amountPaise: 5000,
        upiTransactionRef: "UPI-HTTP-1",
        webhookSignature: "invalid-sig",
        idempotencyKey: "http-topup-1",
      },
    });
    expect(badSig.statusCode).toBe(401);

    const goodTopup = await app.inject({
      method: "POST",
      url: "/wallets/rider-http-1/topup",
      payload: {
        amountPaise: 5000,
        upiTransactionRef: "UPI-HTTP-1",
        webhookSignature: signMockUpiWebhook(
          "rider-http-1",
          5000,
          "UPI-HTTP-1",
        ),
        idempotencyKey: "http-topup-1",
      },
    });
    expect(goodTopup.statusCode).toBe(200);
    expect(goodTopup.json().availablePaise).toBe(5000);

    const bal = await app.inject({
      method: "GET",
      url: "/wallets/rider-http-1/balance",
    });
    expect(bal.statusCode).toBe(200);
    expect(bal.json().availablePaise).toBe(5000);
    expect(bal.json().recentStatement).toHaveLength(1);

    const inv = await app.inject({ method: "GET", url: "/ledger/invariant" });
    expect(inv.statusCode).toBe(200);
    expect(inv.json().isBalanced).toBe(true);

    await app.close();
  });
});

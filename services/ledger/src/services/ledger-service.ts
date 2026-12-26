import { createHmac, timingSafeEqual } from "node:crypto";
import type { DomainEvent } from "@jammu/contracts";
import type { LedgerRepository } from "../db/repository.js";
import {
  DisputeResolvedEventSchema,
  SettlementSplitConfigSchema,
  type DisputeResolvedEvent,
  type LedgerInvariantReport,
  type OwnerSettlementStatement,
  type RunSettlementRequest,
  type SettlementBatchRecord,
  type TopupWalletRequest,
  type WalletBalanceView,
} from "../types.js";

const DEFAULT_WEBHOOK_SECRET =
  process.env.UPI_WEBHOOK_SECRET ?? "jammu-upi-dev-secret";

export function signMockUpiWebhook(
  riderId: string,
  amountPaise: number,
  upiTransactionRef: string,
  secret = DEFAULT_WEBHOOK_SECRET,
): string {
  return createHmac("sha256", secret)
    .update(`${riderId}:${amountPaise}:${upiTransactionRef}`)
    .digest("hex");
}

export function verifyMockUpiWebhook(
  riderId: string,
  amountPaise: number,
  upiTransactionRef: string,
  signature: string,
  secret = DEFAULT_WEBHOOK_SECRET,
): boolean {
  const expected = signMockUpiWebhook(
    riderId,
    amountPaise,
    upiTransactionRef,
    secret,
  );
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(signature, "utf8");
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export class LedgerService {
  constructor(
    private readonly repo: LedgerRepository,
    private readonly options: {
      webhookSecret?: string;
      defaultOverdraftCeilingPaise?: number;
    } = {},
  ) {}

  async topupWallet(riderId: string, req: TopupWalletRequest) {
    const validSig = verifyMockUpiWebhook(
      riderId,
      req.amountPaise,
      req.upiTransactionRef,
      req.webhookSignature,
      this.options.webhookSecret ?? DEFAULT_WEBHOOK_SECRET,
    );
    if (!validSig) {
      throw new Error("INVALID_UPI_WEBHOOK_SIGNATURE");
    }

    return this.repo.topupWallet({
      riderId,
      amountPaise: req.amountPaise,
      upiTransactionRef: req.upiTransactionRef,
      idempotencyKey: req.idempotencyKey,
    });
  }

  async getWalletBalance(riderId: string): Promise<WalletBalanceView> {
    return this.repo.getWalletBalance(riderId);
  }

  async handleEvent(
    event: DomainEvent | DisputeResolvedEvent | unknown,
  ): Promise<void> {
    if (
      typeof event === "object" &&
      event !== null &&
      "type" in event &&
      (event as { type: unknown }).type === "DisputeResolved"
    ) {
      const parsed = DisputeResolvedEventSchema.parse(event);
      await this.repo.refundDispute({
        disputeId: parsed.payload.disputeId,
        tripId: parsed.payload.tripId,
        riderId: parsed.payload.passengerId,
        refundPaise: parsed.payload.refundPaise,
        ownerId: parsed.payload.ownerId,
        idempotencyKey: parsed.payload.idempotencyKey,
      });
      return;
    }

    const domainEvent = event as DomainEvent;
    switch (domainEvent.type) {
      case "LedgerHoldRequested": {
        await this.repo.holdFunds({
          holdId: domainEvent.payload.holdId,
          tripId: domainEvent.payload.tripId,
          riderId: domainEvent.payload.passengerId,
          amountPaise: domainEvent.payload.amountPaise,
          idempotencyKey: domainEvent.payload.idempotencyKey,
          overdraftCeilingPaise: this.options.defaultOverdraftCeilingPaise ?? 0,
        });
        break;
      }
      case "LedgerCaptureRequested": {
        await this.repo.captureFunds({
          holdId: domainEvent.payload.holdId,
          tripId: domainEvent.payload.tripId,
          riderId: domainEvent.payload.passengerId,
          vehicleId: domainEvent.payload.vehicleId,
          shiftId: domainEvent.payload.shiftId,
          captureAmountPaise: domainEvent.payload.captureAmountPaise,
          idempotencyKey: domainEvent.payload.idempotencyKey,
        });
        break;
      }
      case "CashFareLogged": {
        await this.repo.recordCashAudit({
          cashTicketId: domainEvent.payload.cashTicketId,
          shiftId: domainEvent.payload.shiftId,
          vehicleId: domainEvent.payload.vehicleId,
          corridorId: domainEvent.payload.corridorId,
          conductorId: domainEvent.payload.conductorId,
          originStopId: domainEvent.payload.originStopId,
          destinationStopId: domainEvent.payload.destinationStopId,
          passengerCount: domainEvent.payload.passengerCount,
          farePaise: domainEvent.payload.farePaise,
          ruleVersionId: domainEvent.payload.ruleVersionId,
          loggedAt: domainEvent.occurredAt,
        });
        break;
      }
      default:
        break;
    }
  }

  async runShiftSettlement(req: RunSettlementRequest): Promise<{
    batch: SettlementBatchRecord;
    replayed: boolean;
  }> {
    const splitConfig = SettlementSplitConfigSchema.parse(
      req.splitConfig ?? {},
    );
    return this.repo.runShiftSettlement({
      shiftId: req.shiftId,
      vehicleId: req.vehicleId,
      ownerId: req.ownerId,
      idempotencyKey: req.idempotencyKey,
      splitConfig,
    });
  }

  async getOwnerSettlementStatement(
    ownerId: string,
  ): Promise<OwnerSettlementStatement> {
    return this.repo.getOwnerSettlementStatement(ownerId);
  }

  async getInvariantReport(): Promise<LedgerInvariantReport> {
    return this.repo.getInvariantReport();
  }
}

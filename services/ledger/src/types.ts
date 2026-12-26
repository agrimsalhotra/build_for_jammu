import { z } from "zod";
import { CONTRACT_VERSION } from "@jammu/contracts";

export const TopupWalletRequestSchema = z.object({
  amountPaise: z.number().int().positive(),
  upiTransactionRef: z.string().min(1),
  webhookSignature: z.string().min(1),
  idempotencyKey: z.string().min(1),
});
export type TopupWalletRequest = z.infer<typeof TopupWalletRequestSchema>;

export const DisputeResolvedEventSchema = z.object({
  eventId: z.string().uuid(),
  occurredAt: z.string().datetime(),
  schemaVersion: z.literal(CONTRACT_VERSION).default(CONTRACT_VERSION),
  type: z.literal("DisputeResolved"),
  payload: z.object({
    disputeId: z.string().uuid(),
    tripId: z.string().uuid(),
    passengerId: z.string().min(1),
    refundPaise: z.number().int().nonnegative(),
    ownerId: z.string().min(1).optional(),
    idempotencyKey: z.string().min(1),
  }),
});
export type DisputeResolvedEvent = z.infer<typeof DisputeResolvedEventSchema>;

export const SettlementSplitConfigSchema = z.object({
  ownerBps: z.number().int().nonnegative().default(5500), // 55.00%
  driverBps: z.number().int().nonnegative().default(2000), // 20.00%
  conductorBps: z.number().int().nonnegative().default(1500), // 15.00%
  unionLevyBps: z.number().int().nonnegative().default(500), // 5.00%
  platformFeeBps: z.number().int().nonnegative().default(500), // 5.00%
});
export type SettlementSplitConfig = z.infer<typeof SettlementSplitConfigSchema>;

export const RunSettlementRequestSchema = z.object({
  shiftId: z.string().uuid(),
  vehicleId: z.string().min(1),
  ownerId: z.string().min(1),
  idempotencyKey: z.string().min(1),
  splitConfig: SettlementSplitConfigSchema.optional(),
});
export type RunSettlementRequest = z.infer<typeof RunSettlementRequestSchema>;

export interface JournalLineInput {
  accountCode: string;
  accountType:
    | "RIDER_AVAILABLE"
    | "RIDER_HOLD"
    | "TRIP_ESCROW"
    | "OWNER_PAYABLE"
    | "CREW_SHARE"
    | "UNION_LEVY"
    | "PLATFORM_FEE"
    | "EXTERNAL_UPI_CLEARING";
  ownerEntityId: string;
  debitPaise: number;
  creditPaise: number;
}

export interface StatementEntry {
  journalEntryId: string;
  entryType: string;
  referenceId: string;
  description: string;
  debitPaise: number;
  creditPaise: number;
  accountType: string;
  createdAt: string;
}

export interface WalletBalanceView {
  riderId: string;
  availablePaise: number;
  heldPaise: number;
  overdraftCeilingPaise: number;
  currency: "INR";
  recentStatement: StatementEntry[];
}

export interface SettlementBatchRecord {
  id: string;
  idempotencyKey: string;
  shiftId: string;
  vehicleId: string;
  ownerId: string;
  grossDigitalPaise: number;
  ownerPayablePaise: number;
  driverSharePaise: number;
  conductorSharePaise: number;
  unionLevyPaise: number;
  platformFeePaise: number;
  cashCollectedPaise: number;
  journalEntryId: string;
  settledAt: string;
}

export interface OwnerSettlementStatement {
  ownerId: string;
  totalDigitalNetPayablePaise: number;
  totalCashCollectedByCrewPaise: number;
  batches: SettlementBatchRecord[];
}

export interface LedgerInvariantReport {
  totalDebitsPaise: number;
  totalCreditsPaise: number;
  isBalanced: boolean;
  journalEntryCount: number;
  journalLineCount: number;
}

export function assertPositiveInt(value: number, label: string): void {
  if (!Number.isInteger(value) || value < 0) {
    throw new Error(`${label} must be a non-negative integer in paise`);
  }
}

export function assertBalancedJournalLines(lines: JournalLineInput[]): void {
  if (lines.length < 2) {
    throw new Error("A double-entry journal must contain at least 2 lines");
  }
  let totalDebit = 0;
  let totalCredit = 0;
  for (const line of lines) {
    assertPositiveInt(line.debitPaise, "debitPaise");
    assertPositiveInt(line.creditPaise, "creditPaise");
    if (line.debitPaise === 0 && line.creditPaise === 0) {
      throw new Error("Journal line cannot have both debitPaise and creditPaise = 0");
    }
    if (line.debitPaise > 0 && line.creditPaise > 0) {
      throw new Error("Journal line cannot have both debitPaise > 0 and creditPaise > 0");
    }
    totalDebit += line.debitPaise;
    totalCredit += line.creditPaise;
  }
  if (totalDebit <= 0 || totalDebit !== totalCredit) {
    throw new Error(
      `Unbalanced journal entry: SUM(debit)=${totalDebit} !== SUM(credit)=${totalCredit}`,
    );
  }
}

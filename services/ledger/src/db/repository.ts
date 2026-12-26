import { randomUUID } from "node:crypto";
import { and, desc, eq, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import type * as schema from "./schema.js";
import {
  accounts,
  cashAuditLog,
  holds,
  journalEntries,
  journalLines,
  settlementBatches,
  tripEscrows,
  walletBalances,
  type AccountType,
} from "./schema.js";
import {
  assertBalancedJournalLines,
  assertPositiveInt,
  type JournalLineInput,
  type LedgerInvariantReport,
  type OwnerSettlementStatement,
  type SettlementBatchRecord,
  type SettlementSplitConfig,
  type StatementEntry,
  type WalletBalanceView,
} from "../types.js";

export interface TopupInput {
  riderId: string;
  amountPaise: number;
  upiTransactionRef: string;
  idempotencyKey: string;
}

export interface TopupResult {
  journalEntryId: string;
  availablePaise: number;
  heldPaise: number;
  replayed: boolean;
}

export interface HoldInput {
  holdId: string;
  tripId: string;
  riderId: string;
  amountPaise: number;
  idempotencyKey: string;
  overdraftCeilingPaise?: number;
}

export interface HoldResult {
  holdId: string;
  status: "HELD" | "INSUFFICIENT_FUNDS";
  availableBalancePaise: number;
  heldBalancePaise: number;
  replayed: boolean;
}

export interface CaptureInput {
  holdId: string;
  tripId: string;
  riderId: string;
  vehicleId: string;
  shiftId: string;
  captureAmountPaise: number;
  idempotencyKey: string;
}

export interface CaptureResult {
  holdId: string;
  capturedPaise: number;
  refundedPaise: number;
  status: "CAPTURED";
  replayed: boolean;
}

export interface RefundInput {
  disputeId: string;
  tripId: string;
  riderId: string;
  refundPaise: number;
  ownerId?: string;
  idempotencyKey: string;
}

export interface RefundResult {
  journalEntryId: string;
  refundedPaise: number;
  availableBalancePaise: number;
  replayed: boolean;
}

export interface CashAuditInput {
  cashTicketId: string;
  shiftId: string;
  vehicleId: string;
  corridorId: string;
  conductorId: string;
  originStopId: string;
  destinationStopId: string;
  passengerCount: number;
  farePaise: number;
  ruleVersionId: string;
  loggedAt: string;
}

export interface SettlementInput {
  shiftId: string;
  vehicleId: string;
  ownerId: string;
  idempotencyKey: string;
  splitConfig: SettlementSplitConfig;
}

export interface LedgerRepository {
  topupWallet(input: TopupInput): Promise<TopupResult>;
  holdFunds(input: HoldInput): Promise<HoldResult>;
  captureFunds(input: CaptureInput): Promise<CaptureResult>;
  refundDispute(input: RefundInput): Promise<RefundResult>;
  recordCashAudit(input: CashAuditInput): Promise<void>;
  runShiftSettlement(input: SettlementInput): Promise<{
    batch: SettlementBatchRecord;
    replayed: boolean;
  }>;
  getWalletBalance(riderId: string): Promise<WalletBalanceView>;
  getOwnerSettlementStatement(ownerId: string): Promise<OwnerSettlementStatement>;
  getInvariantReport(): Promise<LedgerInvariantReport>;
}

function computeSplits(
  grossPaise: number,
  split: SettlementSplitConfig,
): {
  ownerPayablePaise: number;
  driverSharePaise: number;
  conductorSharePaise: number;
  unionLevyPaise: number;
  platformFeePaise: number;
} {
  const totalBps =
    split.ownerBps +
    split.driverBps +
    split.conductorBps +
    split.unionLevyBps +
    split.platformFeeBps;
  if (totalBps !== 10_000) {
    throw new Error(`Split basis points must sum to 10000, got ${totalBps}`);
  }
  const driverSharePaise = Math.floor((grossPaise * split.driverBps) / 10_000);
  const conductorSharePaise = Math.floor(
    (grossPaise * split.conductorBps) / 10_000,
  );
  const unionLevyPaise = Math.floor((grossPaise * split.unionLevyBps) / 10_000);
  const platformFeePaise = Math.floor(
    (grossPaise * split.platformFeeBps) / 10_000,
  );
  const ownerPayablePaise =
    grossPaise -
    (driverSharePaise +
      conductorSharePaise +
      unionLevyPaise +
      platformFeePaise);
  return {
    ownerPayablePaise,
    driverSharePaise,
    conductorSharePaise,
    unionLevyPaise,
    platformFeePaise,
  };
}

export class DrizzleLedgerRepository implements LedgerRepository {
  constructor(private readonly db: NodePgDatabase<typeof schema>) {}

  private async ensureAccount(
    tx: NodePgDatabase<typeof schema>,
    code: string,
    accountType: AccountType,
    ownerEntityId: string,
  ): Promise<string> {
    const existing = await tx
      .select({ id: accounts.id })
      .from(accounts)
      .where(eq(accounts.code, code))
      .limit(1);
    if (existing[0]) {
      return existing[0].id;
    }
    const inserted = await tx
      .insert(accounts)
      .values({ code, accountType, ownerEntityId })
      .onConflictDoNothing({ target: accounts.code })
      .returning({ id: accounts.id });
    if (inserted[0]) {
      return inserted[0].id;
    }
    const retry = await tx
      .select({ id: accounts.id })
      .from(accounts)
      .where(eq(accounts.code, code))
      .limit(1);
    return retry[0]!.id;
  }

  private async postJournal(
    tx: NodePgDatabase<typeof schema>,
    idempotencyKey: string,
    entryType: string,
    referenceId: string,
    description: string,
    lines: JournalLineInput[],
  ): Promise<string> {
    assertBalancedJournalLines(lines);

    const [entry] = await tx
      .insert(journalEntries)
      .values({
        idempotencyKey,
        entryType,
        referenceId,
        description,
      })
      .returning({ id: journalEntries.id });

    const entryId = entry!.id;
    for (const line of lines) {
      const accountId = await this.ensureAccount(
        tx,
        line.accountCode,
        line.accountType,
        line.ownerEntityId,
      );
      await tx.insert(journalLines).values({
        journalEntryId: entryId,
        accountId,
        debitPaise: line.debitPaise,
        creditPaise: line.creditPaise,
      });
    }

    return entryId;
  }

  private async lockOrCreateWallet(
    tx: NodePgDatabase<typeof schema>,
    riderId: string,
    defaultOverdraft = 0,
  ) {
    await tx
      .insert(walletBalances)
      .values({
        riderId,
        availablePaise: 0,
        heldPaise: 0,
        overdraftCeilingPaise: defaultOverdraft,
      })
      .onConflictDoNothing({ target: walletBalances.riderId });

    const rows = await tx.execute(
      sql`SELECT rider_id, available_paise, held_paise, overdraft_ceiling_paise FROM ledger.wallet_balances WHERE rider_id = ${riderId} FOR UPDATE`,
    );
    const row = rows.rows[0] as {
      rider_id: string;
      available_paise: number;
      held_paise: number;
      overdraft_ceiling_paise: number;
    };
    return {
      riderId: row.rider_id,
      availablePaise: Number(row.available_paise),
      heldPaise: Number(row.held_paise),
      overdraftCeilingPaise: Number(row.overdraft_ceiling_paise),
    };
  }

  async topupWallet(input: TopupInput): Promise<TopupResult> {
    assertPositiveInt(input.amountPaise, "amountPaise");
    return this.db.transaction(async (tx) => {
      const existing = await tx
        .select()
        .from(journalEntries)
        .where(eq(journalEntries.idempotencyKey, input.idempotencyKey))
        .limit(1);

      const wallet = await this.lockOrCreateWallet(tx, input.riderId);
      if (existing[0]) {
        return {
          journalEntryId: existing[0].id,
          availablePaise: wallet.availablePaise,
          heldPaise: wallet.heldPaise,
          replayed: true,
        };
      }

      const journalEntryId = await this.postJournal(
        tx,
        input.idempotencyKey,
        "TOPUP",
        input.upiTransactionRef,
        `UPI topup for ${input.riderId}`,
        [
          {
            accountCode: "EXTERNAL_UPI_CLEARING:SYSTEM",
            accountType: "EXTERNAL_UPI_CLEARING",
            ownerEntityId: "SYSTEM",
            debitPaise: input.amountPaise,
            creditPaise: 0,
          },
          {
            accountCode: `RIDER_AVAILABLE:${input.riderId}`,
            accountType: "RIDER_AVAILABLE",
            ownerEntityId: input.riderId,
            debitPaise: 0,
            creditPaise: input.amountPaise,
          },
        ],
      );

      const nextAvailable = wallet.availablePaise + input.amountPaise;
      await tx
        .update(walletBalances)
        .set({ availablePaise: nextAvailable, updatedAt: new Date() })
        .where(eq(walletBalances.riderId, input.riderId));

      return {
        journalEntryId,
        availablePaise: nextAvailable,
        heldPaise: wallet.heldPaise,
        replayed: false,
      };
    });
  }

  async holdFunds(input: HoldInput): Promise<HoldResult> {
    assertPositiveInt(input.amountPaise, "amountPaise");
    return this.db.transaction(async (tx) => {
      const existing = await tx
        .select()
        .from(journalEntries)
        .where(eq(journalEntries.idempotencyKey, input.idempotencyKey))
        .limit(1);

      const wallet = await this.lockOrCreateWallet(
        tx,
        input.riderId,
        input.overdraftCeilingPaise ?? 0,
      );

      if (existing[0]) {
        return {
          holdId: input.holdId,
          status: "HELD",
          availableBalancePaise: wallet.availablePaise,
          heldBalancePaise: wallet.heldPaise,
          replayed: true,
        };
      }

      const ceiling = input.overdraftCeilingPaise ?? wallet.overdraftCeilingPaise;
      if (wallet.availablePaise + ceiling < input.amountPaise) {
        return {
          holdId: input.holdId,
          status: "INSUFFICIENT_FUNDS",
          availableBalancePaise: wallet.availablePaise,
          heldBalancePaise: wallet.heldPaise,
          replayed: false,
        };
      }

      if (input.amountPaise > 0) {
        await this.postJournal(
          tx,
          input.idempotencyKey,
          "HOLD",
          input.holdId,
          `Hold funds for trip ${input.tripId}`,
          [
            {
              accountCode: `RIDER_AVAILABLE:${input.riderId}`,
              accountType: "RIDER_AVAILABLE",
              ownerEntityId: input.riderId,
              debitPaise: input.amountPaise,
              creditPaise: 0,
            },
            {
              accountCode: `RIDER_HOLD:${input.riderId}`,
              accountType: "RIDER_HOLD",
              ownerEntityId: input.riderId,
              debitPaise: 0,
              creditPaise: input.amountPaise,
            },
          ],
        );
      }

      const nextAvailable = wallet.availablePaise - input.amountPaise;
      const nextHeld = wallet.heldPaise + input.amountPaise;

      await tx
        .update(walletBalances)
        .set({
          availablePaise: nextAvailable,
          heldPaise: nextHeld,
          updatedAt: new Date(),
        })
        .where(eq(walletBalances.riderId, input.riderId));

      await tx.insert(holds).values({
        holdId: input.holdId,
        tripId: input.tripId,
        riderId: input.riderId,
        heldPaise: input.amountPaise,
        status: "HELD",
      });

      return {
        holdId: input.holdId,
        status: "HELD",
        availableBalancePaise: nextAvailable,
        heldBalancePaise: nextHeld,
        replayed: false,
      };
    });
  }

  async captureFunds(input: CaptureInput): Promise<CaptureResult> {
    assertPositiveInt(input.captureAmountPaise, "captureAmountPaise");
    return this.db.transaction(async (tx) => {
      const existing = await tx
        .select()
        .from(journalEntries)
        .where(eq(journalEntries.idempotencyKey, input.idempotencyKey))
        .limit(1);

      const holdRows = await tx
        .select()
        .from(holds)
        .where(eq(holds.holdId, input.holdId))
        .limit(1);
      const hold = holdRows[0];
      if (!hold) {
        throw new Error(`Hold not found: ${input.holdId}`);
      }

      if (existing[0] || hold.status === "CAPTURED") {
        return {
          holdId: hold.holdId,
          capturedPaise: hold.capturedPaise,
          refundedPaise: hold.releasedPaise,
          status: "CAPTURED",
          replayed: true,
        };
      }

      const wallet = await this.lockOrCreateWallet(tx, input.riderId);
      const captured = Math.min(hold.heldPaise, input.captureAmountPaise);
      const released = hold.heldPaise - captured;

      const lines: JournalLineInput[] = [
        {
          accountCode: `RIDER_HOLD:${input.riderId}`,
          accountType: "RIDER_HOLD",
          ownerEntityId: input.riderId,
          debitPaise: hold.heldPaise,
          creditPaise: 0,
        },
      ];
      if (captured > 0) {
        lines.push({
          accountCode: `TRIP_ESCROW:${input.shiftId}`,
          accountType: "TRIP_ESCROW",
          ownerEntityId: input.shiftId,
          debitPaise: 0,
          creditPaise: captured,
        });
      }
      if (released > 0) {
        lines.push({
          accountCode: `RIDER_AVAILABLE:${input.riderId}`,
          accountType: "RIDER_AVAILABLE",
          ownerEntityId: input.riderId,
          debitPaise: 0,
          creditPaise: released,
        });
      }

      if (hold.heldPaise > 0) {
        await this.postJournal(
          tx,
          input.idempotencyKey,
          "CAPTURE",
          input.tripId,
          `Capture ${captured} paise, release ${released} paise for trip ${input.tripId}`,
          lines,
        );
      }

      await tx
        .update(walletBalances)
        .set({
          heldPaise: wallet.heldPaise - hold.heldPaise,
          availablePaise: wallet.availablePaise + released,
          updatedAt: new Date(),
        })
        .where(eq(walletBalances.riderId, input.riderId));

      await tx
        .update(holds)
        .set({
          vehicleId: input.vehicleId,
          shiftId: input.shiftId,
          capturedPaise: captured,
          releasedPaise: released,
          status: "CAPTURED",
          updatedAt: new Date(),
        })
        .where(eq(holds.holdId, input.holdId));

      await tx.insert(tripEscrows).values({
        tripId: input.tripId,
        holdId: input.holdId,
        riderId: input.riderId,
        vehicleId: input.vehicleId,
        shiftId: input.shiftId,
        escrowPaise: captured,
        status: "ESCROWED",
      });

      return {
        holdId: input.holdId,
        capturedPaise: captured,
        refundedPaise: released,
        status: "CAPTURED",
        replayed: false,
      };
    });
  }

  async refundDispute(input: RefundInput): Promise<RefundResult> {
    assertPositiveInt(input.refundPaise, "refundPaise");
    return this.db.transaction(async (tx) => {
      const existing = await tx
        .select()
        .from(journalEntries)
        .where(eq(journalEntries.idempotencyKey, input.idempotencyKey))
        .limit(1);

      const wallet = await this.lockOrCreateWallet(tx, input.riderId);
      if (existing[0]) {
        return {
          journalEntryId: existing[0].id,
          refundedPaise: input.refundPaise,
          availableBalancePaise: wallet.availablePaise,
          replayed: true,
        };
      }

      const escrowRows = await tx
        .select()
        .from(tripEscrows)
        .where(eq(tripEscrows.tripId, input.tripId))
        .limit(1);
      const escrow = escrowRows[0];
      if (!escrow) {
        throw new Error(`Trip escrow not found for refund: ${input.tripId}`);
      }

      const isSettled = escrow.status === "SETTLED";
      const debitSource =
        isSettled && input.ownerId
          ? {
              accountCode: `OWNER_PAYABLE:${input.ownerId}`,
              accountType: "OWNER_PAYABLE" as const,
              ownerEntityId: input.ownerId,
            }
          : {
              accountCode: `TRIP_ESCROW:${escrow.shiftId}`,
              accountType: "TRIP_ESCROW" as const,
              ownerEntityId: escrow.shiftId,
            };

      const journalEntryId = await this.postJournal(
        tx,
        input.idempotencyKey,
        "REFUND",
        input.disputeId,
        `Dispute refund for trip ${input.tripId}`,
        [
          {
            ...debitSource,
            debitPaise: input.refundPaise,
            creditPaise: 0,
          },
          {
            accountCode: `RIDER_AVAILABLE:${input.riderId}`,
            accountType: "RIDER_AVAILABLE",
            ownerEntityId: input.riderId,
            debitPaise: 0,
            creditPaise: input.refundPaise,
          },
        ],
      );

      const nextAvailable = wallet.availablePaise + input.refundPaise;
      await tx
        .update(walletBalances)
        .set({ availablePaise: nextAvailable, updatedAt: new Date() })
        .where(eq(walletBalances.riderId, input.riderId));

      await tx
        .update(tripEscrows)
        .set({
          refundedPaise: escrow.refundedPaise + input.refundPaise,
          status:
            escrow.refundedPaise + input.refundPaise >= escrow.escrowPaise
              ? "REFUNDED"
              : escrow.status,
          updatedAt: new Date(),
        })
        .where(eq(tripEscrows.tripId, input.tripId));

      return {
        journalEntryId,
        refundedPaise: input.refundPaise,
        availableBalancePaise: nextAvailable,
        replayed: false,
      };
    });
  }

  async recordCashAudit(input: CashAuditInput): Promise<void> {
    await this.db
      .insert(cashAuditLog)
      .values({
        cashTicketId: input.cashTicketId,
        shiftId: input.shiftId,
        vehicleId: input.vehicleId,
        corridorId: input.corridorId,
        conductorId: input.conductorId,
        originStopId: input.originStopId,
        destinationStopId: input.destinationStopId,
        passengerCount: input.passengerCount,
        farePaise: input.farePaise,
        ruleVersionId: input.ruleVersionId,
        loggedAt: new Date(input.loggedAt),
      })
      .onConflictDoNothing({ target: cashAuditLog.cashTicketId });
  }

  async runShiftSettlement(input: SettlementInput): Promise<{
    batch: SettlementBatchRecord;
    replayed: boolean;
  }> {
    return this.db.transaction(async (tx) => {
      const existing = await tx
        .select()
        .from(settlementBatches)
        .where(eq(settlementBatches.idempotencyKey, input.idempotencyKey))
        .limit(1);

      if (existing[0]) {
        const b = existing[0];
        return {
          replayed: true,
          batch: {
            ...b,
            settledAt: b.settledAt.toISOString(),
          },
        };
      }

      const escrows = await tx
        .select()
        .from(tripEscrows)
        .where(
          and(
            eq(tripEscrows.shiftId, input.shiftId),
            eq(tripEscrows.status, "ESCROWED"),
          ),
        );

      const grossDigitalPaise = escrows.reduce(
        (sum, e) => sum + Math.max(0, e.escrowPaise - e.refundedPaise),
        0,
      );

      const cashRows = await tx
        .select()
        .from(cashAuditLog)
        .where(eq(cashAuditLog.shiftId, input.shiftId));
      const cashCollectedPaise = cashRows.reduce((s, r) => s + r.farePaise, 0);

      const splits = computeSplits(grossDigitalPaise, input.splitConfig);

      let journalEntryId: string = randomUUID();
      if (grossDigitalPaise > 0) {
        const lines: JournalLineInput[] = [
          {
            accountCode: `TRIP_ESCROW:${input.shiftId}`,
            accountType: "TRIP_ESCROW",
            ownerEntityId: input.shiftId,
            debitPaise: grossDigitalPaise,
            creditPaise: 0,
          },
        ];
        if (splits.ownerPayablePaise > 0) {
          lines.push({
            accountCode: `OWNER_PAYABLE:${input.ownerId}`,
            accountType: "OWNER_PAYABLE",
            ownerEntityId: input.ownerId,
            debitPaise: 0,
            creditPaise: splits.ownerPayablePaise,
          });
        }
        if (splits.driverSharePaise > 0) {
          lines.push({
            accountCode: `CREW_SHARE:${input.shiftId}:DRIVER`,
            accountType: "CREW_SHARE",
            ownerEntityId: `${input.shiftId}:DRIVER`,
            debitPaise: 0,
            creditPaise: splits.driverSharePaise,
          });
        }
        if (splits.conductorSharePaise > 0) {
          lines.push({
            accountCode: `CREW_SHARE:${input.shiftId}:CONDUCTOR`,
            accountType: "CREW_SHARE",
            ownerEntityId: `${input.shiftId}:CONDUCTOR`,
            debitPaise: 0,
            creditPaise: splits.conductorSharePaise,
          });
        }
        if (splits.unionLevyPaise > 0) {
          lines.push({
            accountCode: "UNION_LEVY:SYSTEM",
            accountType: "UNION_LEVY",
            ownerEntityId: "SYSTEM",
            debitPaise: 0,
            creditPaise: splits.unionLevyPaise,
          });
        }
        if (splits.platformFeePaise > 0) {
          lines.push({
            accountCode: "PLATFORM_FEE:SYSTEM",
            accountType: "PLATFORM_FEE",
            ownerEntityId: "SYSTEM",
            debitPaise: 0,
            creditPaise: splits.platformFeePaise,
          });
        }

        journalEntryId = await this.postJournal(
          tx,
          input.idempotencyKey,
          "SETTLEMENT",
          input.shiftId,
          `Shift ${input.shiftId} settlement`,
          lines,
        );
      }

      const [batch] = await tx
        .insert(settlementBatches)
        .values({
          idempotencyKey: input.idempotencyKey,
          shiftId: input.shiftId,
          vehicleId: input.vehicleId,
          ownerId: input.ownerId,
          grossDigitalPaise,
          ...splits,
          cashCollectedPaise,
          journalEntryId,
        })
        .returning();

      for (const e of escrows) {
        await tx
          .update(tripEscrows)
          .set({
            status: "SETTLED",
            settledBatchId: batch!.id,
            updatedAt: new Date(),
          })
          .where(eq(tripEscrows.tripId, e.tripId));
      }

      return {
        replayed: false,
        batch: {
          ...batch!,
          settledAt: batch!.settledAt.toISOString(),
        },
      };
    });
  }

  async getWalletBalance(riderId: string): Promise<WalletBalanceView> {
    const rows = await this.db
      .select()
      .from(walletBalances)
      .where(eq(walletBalances.riderId, riderId))
      .limit(1);
    const wallet = rows[0] ?? {
      riderId,
      availablePaise: 0,
      heldPaise: 0,
      overdraftCeilingPaise: 0,
    };

    const statementRows = await this.db
      .select({
        journalEntryId: journalEntries.id,
        entryType: journalEntries.entryType,
        referenceId: journalEntries.referenceId,
        description: journalEntries.description,
        debitPaise: journalLines.debitPaise,
        creditPaise: journalLines.creditPaise,
        accountType: accounts.accountType,
        createdAt: journalLines.createdAt,
      })
      .from(journalLines)
      .innerJoin(
        journalEntries,
        eq(journalLines.journalEntryId, journalEntries.id),
      )
      .innerJoin(accounts, eq(journalLines.accountId, accounts.id))
      .where(eq(accounts.ownerEntityId, riderId))
      .orderBy(desc(journalLines.createdAt))
      .limit(20);

    return {
      riderId,
      availablePaise: wallet.availablePaise,
      heldPaise: wallet.heldPaise,
      overdraftCeilingPaise: wallet.overdraftCeilingPaise,
      currency: "INR",
      recentStatement: statementRows.map((r) => ({
        ...r,
        createdAt: r.createdAt.toISOString(),
      })),
    };
  }

  async getOwnerSettlementStatement(
    ownerId: string,
  ): Promise<OwnerSettlementStatement> {
    const rows = await this.db
      .select()
      .from(settlementBatches)
      .where(eq(settlementBatches.ownerId, ownerId))
      .orderBy(desc(settlementBatches.settledAt));

    const batches: SettlementBatchRecord[] = rows.map((r) => ({
      ...r,
      settledAt: r.settledAt.toISOString(),
    }));

    return {
      ownerId,
      totalDigitalNetPayablePaise: batches.reduce(
        (s, b) => s + b.ownerPayablePaise,
        0,
      ),
      totalCashCollectedByCrewPaise: batches.reduce(
        (s, b) => s + b.cashCollectedPaise,
        0,
      ),
      batches,
    };
  }

  async getInvariantReport(): Promise<LedgerInvariantReport> {
    const rows = await this.db
      .select({
        totalDebits: sql<number>`COALESCE(SUM(${journalLines.debitPaise}), 0)`,
        totalCredits: sql<number>`COALESCE(SUM(${journalLines.creditPaise}), 0)`,
        lineCount: sql<number>`COUNT(*)`,
      })
      .from(journalLines);
    const entryCountRows = await this.db
      .select({ count: sql<number>`COUNT(*)` })
      .from(journalEntries);

    const totalDebitsPaise = Number(rows[0]?.totalDebits ?? 0);
    const totalCreditsPaise = Number(rows[0]?.totalCredits ?? 0);
    return {
      totalDebitsPaise,
      totalCreditsPaise,
      isBalanced: totalDebitsPaise === totalCreditsPaise,
      journalEntryCount: Number(entryCountRows[0]?.count ?? 0),
      journalLineCount: Number(rows[0]?.lineCount ?? 0),
    };
  }
}

export class InMemoryLedgerRepository implements LedgerRepository {
  private readonly accounts = new Map<
    string,
    { id: string; code: string; accountType: AccountType; ownerEntityId: string }
  >();
  private readonly entries = new Map<
    string,
    {
      id: string;
      idempotencyKey: string;
      entryType: string;
      referenceId: string;
      description: string;
      createdAt: string;
    }
  >();
  private readonly lines: Array<{
    id: string;
    journalEntryId: string;
    accountId: string;
    accountType: AccountType;
    ownerEntityId: string;
    debitPaise: number;
    creditPaise: number;
    createdAt: string;
  }> = [];
  private readonly wallets = new Map<
    string,
    { availablePaise: number; heldPaise: number; overdraftCeilingPaise: number }
  >();
  private readonly holds = new Map<
    string,
    {
      holdId: string;
      tripId: string;
      riderId: string;
      vehicleId?: string;
      shiftId?: string;
      heldPaise: number;
      capturedPaise: number;
      releasedPaise: number;
      status: "HELD" | "CAPTURED" | "RELEASED";
    }
  >();
  private readonly escrows = new Map<
    string,
    {
      tripId: string;
      holdId: string;
      riderId: string;
      vehicleId: string;
      shiftId: string;
      escrowPaise: number;
      refundedPaise: number;
      settledBatchId?: string;
      status: "ESCROWED" | "SETTLED" | "REFUNDED";
    }
  >();
  private readonly cashLogs = new Map<string, CashAuditInput>();
  private readonly settlements = new Map<string, SettlementBatchRecord>();
  private readonly riderLocks = new Map<string, Promise<void>>();

  private async withRiderLock<T>(
    riderId: string,
    fn: () => Promise<T>,
  ): Promise<T> {
    const prev = this.riderLocks.get(riderId) ?? Promise.resolve();
    let release!: () => void;
    const next = new Promise<void>((res) => {
      release = res;
    });
    this.riderLocks.set(riderId, next);
    await prev;
    try {
      return await fn();
    } finally {
      release();
    }
  }

  private ensureAccount(
    code: string,
    accountType: AccountType,
    ownerEntityId: string,
  ): string {
    const existing = this.accounts.get(code);
    if (existing) return existing.id;
    const id = randomUUID();
    this.accounts.set(code, { id, code, accountType, ownerEntityId });
    return id;
  }

  private postJournal(
    idempotencyKey: string,
    entryType: string,
    referenceId: string,
    description: string,
    lines: JournalLineInput[],
  ): string {
    assertBalancedJournalLines(lines);
    const id = randomUUID();
    const createdAt = new Date().toISOString();
    this.entries.set(idempotencyKey, {
      id,
      idempotencyKey,
      entryType,
      referenceId,
      description,
      createdAt,
    });
    for (const line of lines) {
      const accountId = this.ensureAccount(
        line.accountCode,
        line.accountType,
        line.ownerEntityId,
      );
      this.lines.push({
        id: randomUUID(),
        journalEntryId: id,
        accountId,
        accountType: line.accountType,
        ownerEntityId: line.ownerEntityId,
        debitPaise: line.debitPaise,
        creditPaise: line.creditPaise,
        createdAt,
      });
    }
    return id;
  }

  private getOrCreateWallet(riderId: string, overdraftCeilingPaise = 0) {
    let w = this.wallets.get(riderId);
    if (!w) {
      w = { availablePaise: 0, heldPaise: 0, overdraftCeilingPaise };
      this.wallets.set(riderId, w);
    }
    return w;
  }

  async topupWallet(input: TopupInput): Promise<TopupResult> {
    assertPositiveInt(input.amountPaise, "amountPaise");
    return this.withRiderLock(input.riderId, async () => {
      const wallet = this.getOrCreateWallet(input.riderId);
      const existing = this.entries.get(input.idempotencyKey);
      if (existing) {
        return {
          journalEntryId: existing.id,
          availablePaise: wallet.availablePaise,
          heldPaise: wallet.heldPaise,
          replayed: true,
        };
      }

      const journalEntryId = this.postJournal(
        input.idempotencyKey,
        "TOPUP",
        input.upiTransactionRef,
        `UPI topup for ${input.riderId}`,
        [
          {
            accountCode: "EXTERNAL_UPI_CLEARING:SYSTEM",
            accountType: "EXTERNAL_UPI_CLEARING",
            ownerEntityId: "SYSTEM",
            debitPaise: input.amountPaise,
            creditPaise: 0,
          },
          {
            accountCode: `RIDER_AVAILABLE:${input.riderId}`,
            accountType: "RIDER_AVAILABLE",
            ownerEntityId: input.riderId,
            debitPaise: 0,
            creditPaise: input.amountPaise,
          },
        ],
      );

      wallet.availablePaise += input.amountPaise;
      return {
        journalEntryId,
        availablePaise: wallet.availablePaise,
        heldPaise: wallet.heldPaise,
        replayed: false,
      };
    });
  }

  async holdFunds(input: HoldInput): Promise<HoldResult> {
    assertPositiveInt(input.amountPaise, "amountPaise");
    return this.withRiderLock(input.riderId, async () => {
      const wallet = this.getOrCreateWallet(
        input.riderId,
        input.overdraftCeilingPaise ?? 0,
      );
      const existing = this.entries.get(input.idempotencyKey);
      if (existing) {
        return {
          holdId: input.holdId,
          status: "HELD",
          availableBalancePaise: wallet.availablePaise,
          heldBalancePaise: wallet.heldPaise,
          replayed: true,
        };
      }

      const ceiling = input.overdraftCeilingPaise ?? wallet.overdraftCeilingPaise;
      if (wallet.availablePaise + ceiling < input.amountPaise) {
        return {
          holdId: input.holdId,
          status: "INSUFFICIENT_FUNDS",
          availableBalancePaise: wallet.availablePaise,
          heldBalancePaise: wallet.heldPaise,
          replayed: false,
        };
      }

      if (input.amountPaise > 0) {
        this.postJournal(
          input.idempotencyKey,
          "HOLD",
          input.holdId,
          `Hold funds for trip ${input.tripId}`,
          [
            {
              accountCode: `RIDER_AVAILABLE:${input.riderId}`,
              accountType: "RIDER_AVAILABLE",
              ownerEntityId: input.riderId,
              debitPaise: input.amountPaise,
              creditPaise: 0,
            },
            {
              accountCode: `RIDER_HOLD:${input.riderId}`,
              accountType: "RIDER_HOLD",
              ownerEntityId: input.riderId,
              debitPaise: 0,
              creditPaise: input.amountPaise,
            },
          ],
        );
      }

      wallet.availablePaise -= input.amountPaise;
      wallet.heldPaise += input.amountPaise;
      this.holds.set(input.holdId, {
        holdId: input.holdId,
        tripId: input.tripId,
        riderId: input.riderId,
        heldPaise: input.amountPaise,
        capturedPaise: 0,
        releasedPaise: 0,
        status: "HELD",
      });

      return {
        holdId: input.holdId,
        status: "HELD",
        availableBalancePaise: wallet.availablePaise,
        heldBalancePaise: wallet.heldPaise,
        replayed: false,
      };
    });
  }

  async captureFunds(input: CaptureInput): Promise<CaptureResult> {
    assertPositiveInt(input.captureAmountPaise, "captureAmountPaise");
    return this.withRiderLock(input.riderId, async () => {
      const hold = this.holds.get(input.holdId);
      if (!hold) {
        throw new Error(`Hold not found: ${input.holdId}`);
      }
      if (this.entries.has(input.idempotencyKey) || hold.status === "CAPTURED") {
        return {
          holdId: hold.holdId,
          capturedPaise: hold.capturedPaise,
          refundedPaise: hold.releasedPaise,
          status: "CAPTURED",
          replayed: true,
        };
      }

      const wallet = this.getOrCreateWallet(input.riderId);
      const captured = Math.min(hold.heldPaise, input.captureAmountPaise);
      const released = hold.heldPaise - captured;

      const lines: JournalLineInput[] = [
        {
          accountCode: `RIDER_HOLD:${input.riderId}`,
          accountType: "RIDER_HOLD",
          ownerEntityId: input.riderId,
          debitPaise: hold.heldPaise,
          creditPaise: 0,
        },
      ];
      if (captured > 0) {
        lines.push({
          accountCode: `TRIP_ESCROW:${input.shiftId}`,
          accountType: "TRIP_ESCROW",
          ownerEntityId: input.shiftId,
          debitPaise: 0,
          creditPaise: captured,
        });
      }
      if (released > 0) {
        lines.push({
          accountCode: `RIDER_AVAILABLE:${input.riderId}`,
          accountType: "RIDER_AVAILABLE",
          ownerEntityId: input.riderId,
          debitPaise: 0,
          creditPaise: released,
        });
      }

      if (hold.heldPaise > 0) {
        this.postJournal(
          input.idempotencyKey,
          "CAPTURE",
          input.tripId,
          `Capture ${captured} paise, release ${released} paise`,
          lines,
        );
      }

      wallet.heldPaise -= hold.heldPaise;
      wallet.availablePaise += released;
      hold.capturedPaise = captured;
      hold.releasedPaise = released;
      hold.vehicleId = input.vehicleId;
      hold.shiftId = input.shiftId;
      hold.status = "CAPTURED";

      this.escrows.set(input.tripId, {
        tripId: input.tripId,
        holdId: input.holdId,
        riderId: input.riderId,
        vehicleId: input.vehicleId,
        shiftId: input.shiftId,
        escrowPaise: captured,
        refundedPaise: 0,
        status: "ESCROWED",
      });

      return {
        holdId: hold.holdId,
        capturedPaise: captured,
        refundedPaise: released,
        status: "CAPTURED",
        replayed: false,
      };
    });
  }

  async refundDispute(input: RefundInput): Promise<RefundResult> {
    assertPositiveInt(input.refundPaise, "refundPaise");
    return this.withRiderLock(input.riderId, async () => {
      const wallet = this.getOrCreateWallet(input.riderId);
      const existing = this.entries.get(input.idempotencyKey);
      if (existing) {
        return {
          journalEntryId: existing.id,
          refundedPaise: input.refundPaise,
          availableBalancePaise: wallet.availablePaise,
          replayed: true,
        };
      }

      const escrow = this.escrows.get(input.tripId);
      if (!escrow) {
        throw new Error(`Trip escrow not found for refund: ${input.tripId}`);
      }

      const isSettled = escrow.status === "SETTLED";
      const debitSource =
        isSettled && input.ownerId
          ? {
              accountCode: `OWNER_PAYABLE:${input.ownerId}`,
              accountType: "OWNER_PAYABLE" as const,
              ownerEntityId: input.ownerId,
            }
          : {
              accountCode: `TRIP_ESCROW:${escrow.shiftId}`,
              accountType: "TRIP_ESCROW" as const,
              ownerEntityId: escrow.shiftId,
            };

      const journalEntryId = this.postJournal(
        input.idempotencyKey,
        "REFUND",
        input.disputeId,
        `Dispute refund for trip ${input.tripId}`,
        [
          { ...debitSource, debitPaise: input.refundPaise, creditPaise: 0 },
          {
            accountCode: `RIDER_AVAILABLE:${input.riderId}`,
            accountType: "RIDER_AVAILABLE",
            ownerEntityId: input.riderId,
            debitPaise: 0,
            creditPaise: input.refundPaise,
          },
        ],
      );

      wallet.availablePaise += input.refundPaise;
      escrow.refundedPaise += input.refundPaise;
      if (escrow.refundedPaise >= escrow.escrowPaise) {
        escrow.status = "REFUNDED";
      }

      return {
        journalEntryId,
        refundedPaise: input.refundPaise,
        availableBalancePaise: wallet.availablePaise,
        replayed: false,
      };
    });
  }

  async recordCashAudit(input: CashAuditInput): Promise<void> {
    if (!this.cashLogs.has(input.cashTicketId)) {
      this.cashLogs.set(input.cashTicketId, { ...input });
    }
  }

  async runShiftSettlement(input: SettlementInput): Promise<{
    batch: SettlementBatchRecord;
    replayed: boolean;
  }> {
    const existing = this.settlements.get(input.idempotencyKey);
    if (existing) {
      return { batch: { ...existing }, replayed: true };
    }

    const escrows = Array.from(this.escrows.values()).filter(
      (e) => e.shiftId === input.shiftId && e.status === "ESCROWED",
    );
    const grossDigitalPaise = escrows.reduce(
      (sum, e) => sum + Math.max(0, e.escrowPaise - e.refundedPaise),
      0,
    );

    const cashCollectedPaise = Array.from(this.cashLogs.values())
      .filter((c) => c.shiftId === input.shiftId)
      .reduce((sum, c) => sum + c.farePaise, 0);

    const splits = computeSplits(grossDigitalPaise, input.splitConfig);

    let journalEntryId: string = randomUUID();
    if (grossDigitalPaise > 0) {
      const lines: JournalLineInput[] = [
        {
          accountCode: `TRIP_ESCROW:${input.shiftId}`,
          accountType: "TRIP_ESCROW",
          ownerEntityId: input.shiftId,
          debitPaise: grossDigitalPaise,
          creditPaise: 0,
        },
      ];
      if (splits.ownerPayablePaise > 0) {
        lines.push({
          accountCode: `OWNER_PAYABLE:${input.ownerId}`,
          accountType: "OWNER_PAYABLE",
          ownerEntityId: input.ownerId,
          debitPaise: 0,
          creditPaise: splits.ownerPayablePaise,
        });
      }
      if (splits.driverSharePaise > 0) {
        lines.push({
          accountCode: `CREW_SHARE:${input.shiftId}:DRIVER`,
          accountType: "CREW_SHARE",
          ownerEntityId: `${input.shiftId}:DRIVER`,
          debitPaise: 0,
          creditPaise: splits.driverSharePaise,
        });
      }
      if (splits.conductorSharePaise > 0) {
        lines.push({
          accountCode: `CREW_SHARE:${input.shiftId}:CONDUCTOR`,
          accountType: "CREW_SHARE",
          ownerEntityId: `${input.shiftId}:CONDUCTOR`,
          debitPaise: 0,
          creditPaise: splits.conductorSharePaise,
        });
      }
      if (splits.unionLevyPaise > 0) {
        lines.push({
          accountCode: "UNION_LEVY:SYSTEM",
          accountType: "UNION_LEVY",
          ownerEntityId: "SYSTEM",
          debitPaise: 0,
          creditPaise: splits.unionLevyPaise,
        });
      }
      if (splits.platformFeePaise > 0) {
        lines.push({
          accountCode: "PLATFORM_FEE:SYSTEM",
          accountType: "PLATFORM_FEE",
          ownerEntityId: "SYSTEM",
          debitPaise: 0,
          creditPaise: splits.platformFeePaise,
        });
      }

      journalEntryId = this.postJournal(
        input.idempotencyKey,
        "SETTLEMENT",
        input.shiftId,
        `Shift ${input.shiftId} settlement`,
        lines,
      );
    }

    const batch: SettlementBatchRecord = {
      id: randomUUID(),
      idempotencyKey: input.idempotencyKey,
      shiftId: input.shiftId,
      vehicleId: input.vehicleId,
      ownerId: input.ownerId,
      grossDigitalPaise,
      ...splits,
      cashCollectedPaise,
      journalEntryId,
      settledAt: new Date().toISOString(),
    };
    this.settlements.set(input.idempotencyKey, batch);

    for (const e of escrows) {
      e.status = "SETTLED";
      e.settledBatchId = batch.id;
    }

    return { batch: { ...batch }, replayed: false };
  }

  async getWalletBalance(riderId: string): Promise<WalletBalanceView> {
    const w = this.getOrCreateWallet(riderId);
    const entryById = new Map<
      string,
      { entryType: string; referenceId: string; description: string }
    >();
    for (const e of this.entries.values()) {
      entryById.set(e.id, e);
    }

    const recentStatement: StatementEntry[] = this.lines
      .filter((l) => l.ownerEntityId === riderId)
      .slice(-20)
      .reverse()
      .map((l) => {
        const e = entryById.get(l.journalEntryId)!;
        return {
          journalEntryId: l.journalEntryId,
          entryType: e.entryType,
          referenceId: e.referenceId,
          description: e.description,
          debitPaise: l.debitPaise,
          creditPaise: l.creditPaise,
          accountType: l.accountType,
          createdAt: l.createdAt,
        };
      });

    return {
      riderId,
      availablePaise: w.availablePaise,
      heldPaise: w.heldPaise,
      overdraftCeilingPaise: w.overdraftCeilingPaise,
      currency: "INR",
      recentStatement,
    };
  }

  async getOwnerSettlementStatement(
    ownerId: string,
  ): Promise<OwnerSettlementStatement> {
    const batches = Array.from(this.settlements.values()).filter(
      (b) => b.ownerId === ownerId,
    );
    return {
      ownerId,
      totalDigitalNetPayablePaise: batches.reduce(
        (s, b) => s + b.ownerPayablePaise,
        0,
      ),
      totalCashCollectedByCrewPaise: batches.reduce(
        (s, b) => s + b.cashCollectedPaise,
        0,
      ),
      batches,
    };
  }

  async getInvariantReport(): Promise<LedgerInvariantReport> {
    let totalDebitsPaise = 0;
    let totalCreditsPaise = 0;
    for (const l of this.lines) {
      totalDebitsPaise += l.debitPaise;
      totalCreditsPaise += l.creditPaise;
    }
    return {
      totalDebitsPaise,
      totalCreditsPaise,
      isBalanced: totalDebitsPaise === totalCreditsPaise,
      journalEntryCount: this.entries.size,
      journalLineCount: this.lines.length,
    };
  }
}

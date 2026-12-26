import {
  pgSchema,
  uuid,
  text,
  integer,
  timestamp,
  uniqueIndex,
  index,
} from "drizzle-orm/pg-core";

export const ledgerSchema = pgSchema("ledger");

export const ACCOUNT_TYPES = [
  "RIDER_AVAILABLE",
  "RIDER_HOLD",
  "TRIP_ESCROW",
  "OWNER_PAYABLE",
  "CREW_SHARE",
  "UNION_LEVY",
  "PLATFORM_FEE",
  "EXTERNAL_UPI_CLEARING",
] as const;

export type AccountType = (typeof ACCOUNT_TYPES)[number];

export const accounts = ledgerSchema.table(
  "accounts",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    code: text("code").notNull(),
    accountType: text("account_type").$type<AccountType>().notNull(),
    ownerEntityId: text("owner_entity_id").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [uniqueIndex("uq_ledger_accounts_code").on(table.code)],
);

export const journalEntries = ledgerSchema.table(
  "journal_entries",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    idempotencyKey: text("idempotency_key").notNull(),
    entryType: text("entry_type").notNull(),
    referenceId: text("reference_id").notNull(),
    description: text("description").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex("uq_ledger_journal_entries_idempotency").on(
      table.idempotencyKey,
    ),
  ],
);

export const journalLines = ledgerSchema.table(
  "journal_lines",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    journalEntryId: uuid("journal_entry_id")
      .notNull()
      .references(() => journalEntries.id),
    accountId: uuid("account_id")
      .notNull()
      .references(() => accounts.id),
    debitPaise: integer("debit_paise").notNull().default(0),
    creditPaise: integer("credit_paise").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("idx_ledger_journal_lines_entry").on(table.journalEntryId),
    index("idx_ledger_journal_lines_account").on(table.accountId),
  ],
);

export const walletBalances = ledgerSchema.table("wallet_balances", {
  riderId: text("rider_id").primaryKey(),
  availablePaise: integer("available_paise").notNull().default(0),
  heldPaise: integer("held_paise").notNull().default(0),
  overdraftCeilingPaise: integer("overdraft_ceiling_paise")
    .notNull()
    .default(0),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .defaultNow()
    .notNull(),
});

export const holds = ledgerSchema.table(
  "holds",
  {
    holdId: uuid("hold_id").primaryKey(),
    tripId: uuid("trip_id").notNull(),
    riderId: text("rider_id").notNull(),
    vehicleId: text("vehicle_id"),
    shiftId: uuid("shift_id"),
    heldPaise: integer("held_paise").notNull(),
    capturedPaise: integer("captured_paise").notNull().default(0),
    releasedPaise: integer("released_paise").notNull().default(0),
    status: text("status")
      .$type<"HELD" | "CAPTURED" | "RELEASED">()
      .notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [index("idx_ledger_holds_trip").on(table.tripId)],
);

export const tripEscrows = ledgerSchema.table(
  "trip_escrows",
  {
    tripId: uuid("trip_id").primaryKey(),
    holdId: uuid("hold_id").notNull(),
    riderId: text("rider_id").notNull(),
    vehicleId: text("vehicle_id").notNull(),
    shiftId: uuid("shift_id").notNull(),
    escrowPaise: integer("escrow_paise").notNull(),
    refundedPaise: integer("refunded_paise").notNull().default(0),
    settledBatchId: uuid("settled_batch_id"),
    status: text("status")
      .$type<"ESCROWED" | "SETTLED" | "REFUNDED">()
      .notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [index("idx_ledger_trip_escrows_shift").on(table.shiftId)],
);

export const cashAuditLog = ledgerSchema.table(
  "cash_audit_log",
  {
    cashTicketId: uuid("cash_ticket_id").primaryKey(),
    shiftId: uuid("shift_id").notNull(),
    vehicleId: text("vehicle_id").notNull(),
    corridorId: text("corridor_id").notNull(),
    conductorId: text("conductor_id").notNull(),
    originStopId: text("origin_stop_id").notNull(),
    destinationStopId: text("destination_stop_id").notNull(),
    passengerCount: integer("passenger_count").notNull(),
    farePaise: integer("fare_paise").notNull(),
    ruleVersionId: text("rule_version_id").notNull(),
    loggedAt: timestamp("logged_at", { withTimezone: true }).notNull(),
  },
  (table) => [index("idx_ledger_cash_audit_shift").on(table.shiftId)],
);

export const settlementBatches = ledgerSchema.table(
  "settlement_batches",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    idempotencyKey: text("idempotency_key").notNull(),
    shiftId: uuid("shift_id").notNull(),
    vehicleId: text("vehicle_id").notNull(),
    ownerId: text("owner_id").notNull(),
    grossDigitalPaise: integer("gross_digital_paise").notNull(),
    ownerPayablePaise: integer("owner_payable_paise").notNull(),
    driverSharePaise: integer("driver_share_paise").notNull(),
    conductorSharePaise: integer("conductor_share_paise").notNull(),
    unionLevyPaise: integer("union_levy_paise").notNull(),
    platformFeePaise: integer("platform_fee_paise").notNull(),
    cashCollectedPaise: integer("cash_collected_paise").notNull(),
    journalEntryId: uuid("journal_entry_id").notNull(),
    settledAt: timestamp("settled_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex("uq_ledger_settlement_idempotency").on(table.idempotencyKey),
    index("idx_ledger_settlement_owner").on(table.ownerId),
    index("idx_ledger_settlement_shift").on(table.shiftId),
  ],
);

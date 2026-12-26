import { and, desc, eq, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import * as schema from "./schema.js";
import type {
  CorridorDemandHourlyRecord,
  DisputeRecord,
  PatchVehicleComplianceInput,
  ShiftSummaryRecord,
  UpsertVehicleComplianceInput,
  VehicleComplianceRecord,
} from "../types.js";

export interface OpsRepository {
  markEventProcessed(eventId: string, eventType: string): Promise<boolean>;

  upsertShiftStarted(input: {
    shiftId: string;
    vehicleId: string;
    corridorId: string;
    driverId: string;
    conductorId: string;
    startedAt: string;
  }): Promise<ShiftSummaryRecord>;

  updateShiftEnded(input: {
    shiftId: string;
    endedAt: string;
    totalCashPaise: number;
    totalDigitalPaise: number;
  }): Promise<ShiftSummaryRecord | null>;

  recordTripBoarded(input: {
    shiftId: string;
    vehicleId: string;
    corridorId: string;
    originStopId: string;
    passengerCount: number;
    occurredAt: string;
  }): Promise<ShiftSummaryRecord>;

  recordTripAlighted(input: {
    shiftId: string;
    vehicleId: string;
    corridorId: string;
    destinationStopId: string;
    passengerCount: number;
    finalFarePaise: number;
    occurredAt: string;
  }): Promise<ShiftSummaryRecord>;

  recordTripFallbackClosed(input: {
    shiftId: string;
    vehicleId: string;
    corridorId: string;
    originStopId: string;
    passengerCount: number;
    fallbackFarePaise: number;
    occurredAt: string;
  }): Promise<ShiftSummaryRecord>;

  recordCashFareLogged(input: {
    shiftId: string;
    vehicleId: string;
    corridorId: string;
    originStopId: string;
    passengerCount: number;
    farePaise: number;
    occurredAt: string;
  }): Promise<ShiftSummaryRecord>;

  updateShiftAnomaly(
    shiftId: string,
    anomalyFlag: boolean,
    anomalyReason: string | null,
  ): Promise<void>;

  listShiftSummaries(corridorId?: string): Promise<ShiftSummaryRecord[]>;

  listCorridorDemand(corridorId?: string): Promise<CorridorDemandHourlyRecord[]>;

  listVehicleCompliance(): Promise<VehicleComplianceRecord[]>;
  getVehicleCompliance(
    vehicleId: string,
  ): Promise<VehicleComplianceRecord | null>;
  upsertVehicleCompliance(
    vehicleId: string,
    input: UpsertVehicleComplianceInput,
  ): Promise<VehicleComplianceRecord>;
  patchVehicleCompliance(
    vehicleId: string,
    input: PatchVehicleComplianceInput,
  ): Promise<VehicleComplianceRecord | null>;

  upsertDisputeOpened(input: {
    disputeId: string;
    tripId: string;
    passengerId: string;
    claimedFarePaise: number;
    chargedFarePaise: number;
    reason: string;
    openedAt: string;
  }): Promise<DisputeRecord>;

  listDisputes(status?: "OPEN" | "APPROVED" | "REJECTED"): Promise<DisputeRecord[]>;

  resolveDispute(input: {
    disputeId: string;
    status: "APPROVED" | "REJECTED";
    refundPaise: number;
    resolutionNotes: string | null;
    resolvedBy: string;
    resolvedAt: string;
  }): Promise<DisputeRecord | null>;
}

function toHourBucketIso(isoTimestamp: string): string {
  const date = new Date(isoTimestamp);
  date.setUTCMinutes(0, 0, 0);
  return date.toISOString();
}

export class InMemoryOpsRepository implements OpsRepository {
  private readonly processed = new Set<string>();
  private readonly shifts = new Map<string, ShiftSummaryRecord>();
  private readonly demand = new Map<string, CorridorDemandHourlyRecord>();
  private readonly compliance = new Map<string, VehicleComplianceRecord>();
  private readonly disputes = new Map<string, DisputeRecord>();

  async markEventProcessed(
    eventId: string,
    _eventType: string,
  ): Promise<boolean> {
    if (this.processed.has(eventId)) return false;
    this.processed.add(eventId);
    return true;
  }

  private getOrCreateShift(
    shiftId: string,
    vehicleId: string,
    corridorId: string,
    occurredAt: string,
  ): ShiftSummaryRecord {
    const existing = this.shifts.get(shiftId);
    if (existing) return existing;
    const created: ShiftSummaryRecord = {
      shiftId,
      vehicleId,
      corridorId,
      driverId: "unknown",
      conductorId: "unknown",
      status: "ACTIVE",
      startedAt: occurredAt,
      endedAt: null,
      tripCount: 0,
      completedTripCount: 0,
      missedTapOuts: 0,
      digitalPassengers: 0,
      digitalRevenuePaise: 0,
      cashTicketCount: 0,
      cashPassengers: 0,
      cashRevenuePaise: 0,
      anomalyFlag: false,
      anomalyReason: null,
      updatedAt: occurredAt,
    };
    this.shifts.set(shiftId, created);
    return created;
  }

  private bumpDemand(
    corridorId: string,
    stopId: string,
    occurredAt: string,
    deltas: {
      boardings?: number;
      alightings?: number;
      fallbacks?: number;
      cashBoardings?: number;
    },
  ): void {
    const hourBucketIso = toHourBucketIso(occurredAt);
    const key = `${corridorId}::${stopId}::${hourBucketIso}`;
    const existing = this.demand.get(key) ?? {
      corridorId,
      stopId,
      hourBucketIso,
      boardingsCount: 0,
      alightingsCount: 0,
      fallbackCount: 0,
      cashBoardingsCount: 0,
      updatedAt: occurredAt,
    };
    existing.boardingsCount += deltas.boardings ?? 0;
    existing.alightingsCount += deltas.alightings ?? 0;
    existing.fallbackCount += deltas.fallbacks ?? 0;
    existing.cashBoardingsCount += deltas.cashBoardings ?? 0;
    existing.updatedAt = occurredAt;
    this.demand.set(key, existing);
  }

  async upsertShiftStarted(input: {
    shiftId: string;
    vehicleId: string;
    corridorId: string;
    driverId: string;
    conductorId: string;
    startedAt: string;
  }): Promise<ShiftSummaryRecord> {
    const record = this.getOrCreateShift(
      input.shiftId,
      input.vehicleId,
      input.corridorId,
      input.startedAt,
    );
    record.vehicleId = input.vehicleId;
    record.corridorId = input.corridorId;
    record.driverId = input.driverId;
    record.conductorId = input.conductorId;
    record.status = "ACTIVE";
    record.startedAt = input.startedAt;
    record.updatedAt = input.startedAt;
    return { ...record };
  }

  async updateShiftEnded(input: {
    shiftId: string;
    endedAt: string;
    totalCashPaise: number;
    totalDigitalPaise: number;
  }): Promise<ShiftSummaryRecord | null> {
    const record = this.shifts.get(input.shiftId);
    if (!record) return null;
    record.status = "ENDED";
    record.endedAt = input.endedAt;
    if (record.digitalRevenuePaise === 0 && input.totalDigitalPaise > 0) {
      record.digitalRevenuePaise = input.totalDigitalPaise;
    }
    if (record.cashRevenuePaise === 0 && input.totalCashPaise > 0) {
      record.cashRevenuePaise = input.totalCashPaise;
    }
    record.updatedAt = input.endedAt;
    return { ...record };
  }

  async recordTripBoarded(input: {
    shiftId: string;
    vehicleId: string;
    corridorId: string;
    originStopId: string;
    passengerCount: number;
    occurredAt: string;
  }): Promise<ShiftSummaryRecord> {
    const record = this.getOrCreateShift(
      input.shiftId,
      input.vehicleId,
      input.corridorId,
      input.occurredAt,
    );
    record.tripCount += 1;
    record.digitalPassengers += input.passengerCount;
    record.updatedAt = input.occurredAt;
    this.bumpDemand(input.corridorId, input.originStopId, input.occurredAt, {
      boardings: input.passengerCount,
    });
    return { ...record };
  }

  async recordTripAlighted(input: {
    shiftId: string;
    vehicleId: string;
    corridorId: string;
    destinationStopId: string;
    passengerCount: number;
    finalFarePaise: number;
    occurredAt: string;
  }): Promise<ShiftSummaryRecord> {
    const record = this.getOrCreateShift(
      input.shiftId,
      input.vehicleId,
      input.corridorId,
      input.occurredAt,
    );
    record.completedTripCount += 1;
    record.digitalRevenuePaise += input.finalFarePaise;
    record.updatedAt = input.occurredAt;
    this.bumpDemand(
      input.corridorId,
      input.destinationStopId,
      input.occurredAt,
      { alightings: input.passengerCount },
    );
    return { ...record };
  }

  async recordTripFallbackClosed(input: {
    shiftId: string;
    vehicleId: string;
    corridorId: string;
    originStopId: string;
    passengerCount: number;
    fallbackFarePaise: number;
    occurredAt: string;
  }): Promise<ShiftSummaryRecord> {
    const record = this.getOrCreateShift(
      input.shiftId,
      input.vehicleId,
      input.corridorId,
      input.occurredAt,
    );
    record.missedTapOuts += 1;
    record.completedTripCount += 1;
    record.digitalRevenuePaise += input.fallbackFarePaise;
    record.updatedAt = input.occurredAt;
    this.bumpDemand(input.corridorId, input.originStopId, input.occurredAt, {
      fallbacks: input.passengerCount,
    });
    return { ...record };
  }

  async recordCashFareLogged(input: {
    shiftId: string;
    vehicleId: string;
    corridorId: string;
    originStopId: string;
    passengerCount: number;
    farePaise: number;
    occurredAt: string;
  }): Promise<ShiftSummaryRecord> {
    const record = this.getOrCreateShift(
      input.shiftId,
      input.vehicleId,
      input.corridorId,
      input.occurredAt,
    );
    record.cashTicketCount += 1;
    record.cashPassengers += input.passengerCount;
    record.cashRevenuePaise += input.farePaise;
    record.updatedAt = input.occurredAt;
    this.bumpDemand(input.corridorId, input.originStopId, input.occurredAt, {
      cashBoardings: input.passengerCount,
    });
    return { ...record };
  }

  async updateShiftAnomaly(
    shiftId: string,
    anomalyFlag: boolean,
    anomalyReason: string | null,
  ): Promise<void> {
    const record = this.shifts.get(shiftId);
    if (!record) return;
    record.anomalyFlag = anomalyFlag;
    record.anomalyReason = anomalyReason;
  }

  async listShiftSummaries(corridorId?: string): Promise<ShiftSummaryRecord[]> {
    const rows = Array.from(this.shifts.values()).map((r) => ({ ...r }));
    const filtered = corridorId
      ? rows.filter((r) => r.corridorId === corridorId)
      : rows;
    return filtered.sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  }

  async listCorridorDemand(
    corridorId?: string,
  ): Promise<CorridorDemandHourlyRecord[]> {
    const rows = Array.from(this.demand.values()).map((r) => ({ ...r }));
    const filtered = corridorId
      ? rows.filter((r) => r.corridorId === corridorId)
      : rows;
    return filtered.sort((a, b) =>
      a.hourBucketIso.localeCompare(b.hourBucketIso),
    );
  }

  async listVehicleCompliance(): Promise<VehicleComplianceRecord[]> {
    return Array.from(this.compliance.values())
      .map((r) => ({ ...r }))
      .sort((a, b) => a.vehicleId.localeCompare(b.vehicleId));
  }

  async getVehicleCompliance(
    vehicleId: string,
  ): Promise<VehicleComplianceRecord | null> {
    const rec = this.compliance.get(vehicleId);
    return rec ? { ...rec } : null;
  }

  async upsertVehicleCompliance(
    vehicleId: string,
    input: UpsertVehicleComplianceInput,
  ): Promise<VehicleComplianceRecord> {
    const rec: VehicleComplianceRecord = {
      vehicleId,
      registrationNumber: input.registrationNumber,
      corridorId: input.corridorId,
      driverId: input.driverId,
      conductorId: input.conductorId,
      fitnessExpiry: input.fitnessExpiry,
      insuranceExpiry: input.insuranceExpiry,
      routePermitExpiry: input.routePermitExpiry,
      crewKycExpiry: input.crewKycExpiry,
      notes: input.notes ?? null,
      updatedAt: new Date().toISOString(),
    };
    this.compliance.set(vehicleId, rec);
    return { ...rec };
  }

  async patchVehicleCompliance(
    vehicleId: string,
    input: PatchVehicleComplianceInput,
  ): Promise<VehicleComplianceRecord | null> {
    const existing = this.compliance.get(vehicleId);
    if (!existing) return null;
    const updated: VehicleComplianceRecord = {
      ...existing,
      registrationNumber:
        input.registrationNumber ?? existing.registrationNumber,
      corridorId: input.corridorId ?? existing.corridorId,
      driverId: input.driverId ?? existing.driverId,
      conductorId: input.conductorId ?? existing.conductorId,
      fitnessExpiry: input.fitnessExpiry ?? existing.fitnessExpiry,
      insuranceExpiry: input.insuranceExpiry ?? existing.insuranceExpiry,
      routePermitExpiry: input.routePermitExpiry ?? existing.routePermitExpiry,
      crewKycExpiry: input.crewKycExpiry ?? existing.crewKycExpiry,
      notes: input.notes !== undefined ? input.notes : existing.notes,
      updatedAt: new Date().toISOString(),
    };
    this.compliance.set(vehicleId, updated);
    return { ...updated };
  }

  async upsertDisputeOpened(input: {
    disputeId: string;
    tripId: string;
    passengerId: string;
    claimedFarePaise: number;
    chargedFarePaise: number;
    reason: string;
    openedAt: string;
  }): Promise<DisputeRecord> {
    const existing = this.disputes.get(input.disputeId);
    if (existing) return { ...existing };
    const created: DisputeRecord = {
      disputeId: input.disputeId,
      tripId: input.tripId,
      passengerId: input.passengerId,
      claimedFarePaise: input.claimedFarePaise,
      chargedFarePaise: input.chargedFarePaise,
      reason: input.reason,
      status: "OPEN",
      refundPaise: 0,
      resolutionNotes: null,
      resolvedBy: null,
      openedAt: input.openedAt,
      resolvedAt: null,
    };
    this.disputes.set(input.disputeId, created);
    return { ...created };
  }

  async listDisputes(
    status?: "OPEN" | "APPROVED" | "REJECTED",
  ): Promise<DisputeRecord[]> {
    const rows = Array.from(this.disputes.values()).map((r) => ({ ...r }));
    const filtered = status ? rows.filter((r) => r.status === status) : rows;
    return filtered.sort((a, b) => b.openedAt.localeCompare(a.openedAt));
  }

  async resolveDispute(input: {
    disputeId: string;
    status: "APPROVED" | "REJECTED";
    refundPaise: number;
    resolutionNotes: string | null;
    resolvedBy: string;
    resolvedAt: string;
  }): Promise<DisputeRecord | null> {
    const existing = this.disputes.get(input.disputeId);
    if (!existing) return null;
    existing.status = input.status;
    existing.refundPaise = input.refundPaise;
    existing.resolutionNotes = input.resolutionNotes;
    existing.resolvedBy = input.resolvedBy;
    existing.resolvedAt = input.resolvedAt;
    return { ...existing };
  }
}

function mapShiftRow(
  row: typeof schema.shiftSummaries.$inferSelect,
): ShiftSummaryRecord {
  return {
    shiftId: row.shiftId,
    vehicleId: row.vehicleId,
    corridorId: row.corridorId,
    driverId: row.driverId,
    conductorId: row.conductorId,
    status: row.status,
    startedAt: row.startedAt.toISOString(),
    endedAt: row.endedAt ? row.endedAt.toISOString() : null,
    tripCount: row.tripCount,
    completedTripCount: row.completedTripCount,
    missedTapOuts: row.missedTapOuts,
    digitalPassengers: row.digitalPassengers,
    digitalRevenuePaise: row.digitalRevenuePaise,
    cashTicketCount: row.cashTicketCount,
    cashPassengers: row.cashPassengers,
    cashRevenuePaise: row.cashRevenuePaise,
    anomalyFlag: row.anomalyFlag,
    anomalyReason: row.anomalyReason,
    updatedAt: row.updatedAt.toISOString(),
  };
}

function mapComplianceRow(
  row: typeof schema.vehicleCompliance.$inferSelect,
): VehicleComplianceRecord {
  return {
    vehicleId: row.vehicleId,
    registrationNumber: row.registrationNumber,
    corridorId: row.corridorId,
    driverId: row.driverId,
    conductorId: row.conductorId,
    fitnessExpiry: row.fitnessExpiry.toISOString(),
    insuranceExpiry: row.insuranceExpiry.toISOString(),
    routePermitExpiry: row.routePermitExpiry.toISOString(),
    crewKycExpiry: row.crewKycExpiry.toISOString(),
    notes: row.notes,
    updatedAt: row.updatedAt.toISOString(),
  };
}

function mapDisputeRow(
  row: typeof schema.disputes.$inferSelect,
): DisputeRecord {
  return {
    disputeId: row.disputeId,
    tripId: row.tripId,
    passengerId: row.passengerId,
    claimedFarePaise: row.claimedFarePaise,
    chargedFarePaise: row.chargedFarePaise,
    reason: row.reason,
    status: row.status as DisputeRecord["status"],
    refundPaise: row.refundPaise,
    resolutionNotes: row.resolutionNotes,
    resolvedBy: row.resolvedBy,
    openedAt: row.openedAt.toISOString(),
    resolvedAt: row.resolvedAt ? row.resolvedAt.toISOString() : null,
  };
}

export class DrizzleOpsRepository implements OpsRepository {
  constructor(private readonly db: NodePgDatabase<typeof schema>) {}

  async markEventProcessed(
    eventId: string,
    eventType: string,
  ): Promise<boolean> {
    const inserted = await this.db
      .insert(schema.processedEvents)
      .values({ eventId, eventType })
      .onConflictDoNothing()
      .returning({ eventId: schema.processedEvents.eventId });
    return inserted.length > 0;
  }

  private async ensureShiftRow(
    shiftId: string,
    vehicleId: string,
    corridorId: string,
    occurredAt: string,
  ): Promise<void> {
    await this.db
      .insert(schema.shiftSummaries)
      .values({
        shiftId,
        vehicleId,
        corridorId,
        driverId: "unknown",
        conductorId: "unknown",
        status: "ACTIVE",
        startedAt: new Date(occurredAt),
        updatedAt: new Date(occurredAt),
      })
      .onConflictDoNothing();
  }

  private async bumpDemand(
    corridorId: string,
    stopId: string,
    occurredAt: string,
    deltas: {
      boardings?: number;
      alightings?: number;
      fallbacks?: number;
      cashBoardings?: number;
    },
  ): Promise<void> {
    const hourBucketIso = toHourBucketIso(occurredAt);
    const now = new Date(occurredAt);
    await this.db
      .insert(schema.corridorDemandHourly)
      .values({
        corridorId,
        stopId,
        hourBucketIso,
        boardingsCount: deltas.boardings ?? 0,
        alightingsCount: deltas.alightings ?? 0,
        fallbackCount: deltas.fallbacks ?? 0,
        cashBoardingsCount: deltas.cashBoardings ?? 0,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: [
          schema.corridorDemandHourly.corridorId,
          schema.corridorDemandHourly.stopId,
          schema.corridorDemandHourly.hourBucketIso,
        ],
        set: {
          boardingsCount: sql`${schema.corridorDemandHourly.boardingsCount} + ${deltas.boardings ?? 0}`,
          alightingsCount: sql`${schema.corridorDemandHourly.alightingsCount} + ${deltas.alightings ?? 0}`,
          fallbackCount: sql`${schema.corridorDemandHourly.fallbackCount} + ${deltas.fallbacks ?? 0}`,
          cashBoardingsCount: sql`${schema.corridorDemandHourly.cashBoardingsCount} + ${deltas.cashBoardings ?? 0}`,
          updatedAt: now,
        },
      });
  }

  async upsertShiftStarted(input: {
    shiftId: string;
    vehicleId: string;
    corridorId: string;
    driverId: string;
    conductorId: string;
    startedAt: string;
  }): Promise<ShiftSummaryRecord> {
    const started = new Date(input.startedAt);
    const [row] = await this.db
      .insert(schema.shiftSummaries)
      .values({
        shiftId: input.shiftId,
        vehicleId: input.vehicleId,
        corridorId: input.corridorId,
        driverId: input.driverId,
        conductorId: input.conductorId,
        status: "ACTIVE",
        startedAt: started,
        updatedAt: started,
      })
      .onConflictDoUpdate({
        target: schema.shiftSummaries.shiftId,
        set: {
          vehicleId: input.vehicleId,
          corridorId: input.corridorId,
          driverId: input.driverId,
          conductorId: input.conductorId,
          status: "ACTIVE",
          startedAt: started,
          updatedAt: started,
        },
      })
      .returning();
    return mapShiftRow(row!);
  }

  async updateShiftEnded(input: {
    shiftId: string;
    endedAt: string;
    totalCashPaise: number;
    totalDigitalPaise: number;
  }): Promise<ShiftSummaryRecord | null> {
    const ended = new Date(input.endedAt);
    const [row] = await this.db
      .update(schema.shiftSummaries)
      .set({
        status: "ENDED",
        endedAt: ended,
        updatedAt: ended,
      })
      .where(eq(schema.shiftSummaries.shiftId, input.shiftId))
      .returning();
    return row ? mapShiftRow(row) : null;
  }

  async recordTripBoarded(input: {
    shiftId: string;
    vehicleId: string;
    corridorId: string;
    originStopId: string;
    passengerCount: number;
    occurredAt: string;
  }): Promise<ShiftSummaryRecord> {
    await this.ensureShiftRow(
      input.shiftId,
      input.vehicleId,
      input.corridorId,
      input.occurredAt,
    );
    const [row] = await this.db
      .update(schema.shiftSummaries)
      .set({
        tripCount: sql`${schema.shiftSummaries.tripCount} + 1`,
        digitalPassengers: sql`${schema.shiftSummaries.digitalPassengers} + ${input.passengerCount}`,
        updatedAt: new Date(input.occurredAt),
      })
      .where(eq(schema.shiftSummaries.shiftId, input.shiftId))
      .returning();
    await this.bumpDemand(input.corridorId, input.originStopId, input.occurredAt, {
      boardings: input.passengerCount,
    });
    return mapShiftRow(row!);
  }

  async recordTripAlighted(input: {
    shiftId: string;
    vehicleId: string;
    corridorId: string;
    destinationStopId: string;
    passengerCount: number;
    finalFarePaise: number;
    occurredAt: string;
  }): Promise<ShiftSummaryRecord> {
    await this.ensureShiftRow(
      input.shiftId,
      input.vehicleId,
      input.corridorId,
      input.occurredAt,
    );
    const [row] = await this.db
      .update(schema.shiftSummaries)
      .set({
        completedTripCount: sql`${schema.shiftSummaries.completedTripCount} + 1`,
        digitalRevenuePaise: sql`${schema.shiftSummaries.digitalRevenuePaise} + ${input.finalFarePaise}`,
        updatedAt: new Date(input.occurredAt),
      })
      .where(eq(schema.shiftSummaries.shiftId, input.shiftId))
      .returning();
    await this.bumpDemand(
      input.corridorId,
      input.destinationStopId,
      input.occurredAt,
      { alightings: input.passengerCount },
    );
    return mapShiftRow(row!);
  }

  async recordTripFallbackClosed(input: {
    shiftId: string;
    vehicleId: string;
    corridorId: string;
    originStopId: string;
    passengerCount: number;
    fallbackFarePaise: number;
    occurredAt: string;
  }): Promise<ShiftSummaryRecord> {
    await this.ensureShiftRow(
      input.shiftId,
      input.vehicleId,
      input.corridorId,
      input.occurredAt,
    );
    const [row] = await this.db
      .update(schema.shiftSummaries)
      .set({
        missedTapOuts: sql`${schema.shiftSummaries.missedTapOuts} + 1`,
        completedTripCount: sql`${schema.shiftSummaries.completedTripCount} + 1`,
        digitalRevenuePaise: sql`${schema.shiftSummaries.digitalRevenuePaise} + ${input.fallbackFarePaise}`,
        updatedAt: new Date(input.occurredAt),
      })
      .where(eq(schema.shiftSummaries.shiftId, input.shiftId))
      .returning();
    await this.bumpDemand(input.corridorId, input.originStopId, input.occurredAt, {
      fallbacks: input.passengerCount,
    });
    return mapShiftRow(row!);
  }

  async recordCashFareLogged(input: {
    shiftId: string;
    vehicleId: string;
    corridorId: string;
    originStopId: string;
    passengerCount: number;
    farePaise: number;
    occurredAt: string;
  }): Promise<ShiftSummaryRecord> {
    await this.ensureShiftRow(
      input.shiftId,
      input.vehicleId,
      input.corridorId,
      input.occurredAt,
    );
    const [row] = await this.db
      .update(schema.shiftSummaries)
      .set({
        cashTicketCount: sql`${schema.shiftSummaries.cashTicketCount} + 1`,
        cashPassengers: sql`${schema.shiftSummaries.cashPassengers} + ${input.passengerCount}`,
        cashRevenuePaise: sql`${schema.shiftSummaries.cashRevenuePaise} + ${input.farePaise}`,
        updatedAt: new Date(input.occurredAt),
      })
      .where(eq(schema.shiftSummaries.shiftId, input.shiftId))
      .returning();
    await this.bumpDemand(input.corridorId, input.originStopId, input.occurredAt, {
      cashBoardings: input.passengerCount,
    });
    return mapShiftRow(row!);
  }

  async updateShiftAnomaly(
    shiftId: string,
    anomalyFlag: boolean,
    anomalyReason: string | null,
  ): Promise<void> {
    await this.db
      .update(schema.shiftSummaries)
      .set({ anomalyFlag, anomalyReason })
      .where(eq(schema.shiftSummaries.shiftId, shiftId));
  }

  async listShiftSummaries(corridorId?: string): Promise<ShiftSummaryRecord[]> {
    const rows = corridorId
      ? await this.db
          .select()
          .from(schema.shiftSummaries)
          .where(eq(schema.shiftSummaries.corridorId, corridorId))
          .orderBy(desc(schema.shiftSummaries.startedAt))
      : await this.db
          .select()
          .from(schema.shiftSummaries)
          .orderBy(desc(schema.shiftSummaries.startedAt));
    return rows.map(mapShiftRow);
  }

  async listCorridorDemand(
    corridorId?: string,
  ): Promise<CorridorDemandHourlyRecord[]> {
    const rows = corridorId
      ? await this.db
          .select()
          .from(schema.corridorDemandHourly)
          .where(eq(schema.corridorDemandHourly.corridorId, corridorId))
      : await this.db.select().from(schema.corridorDemandHourly);
    return rows.map((r) => ({
      corridorId: r.corridorId,
      stopId: r.stopId,
      hourBucketIso: r.hourBucketIso,
      boardingsCount: r.boardingsCount,
      alightingsCount: r.alightingsCount,
      fallbackCount: r.fallbackCount,
      cashBoardingsCount: r.cashBoardingsCount,
      updatedAt: r.updatedAt.toISOString(),
    }));
  }

  async listVehicleCompliance(): Promise<VehicleComplianceRecord[]> {
    const rows = await this.db.select().from(schema.vehicleCompliance);
    return rows.map(mapComplianceRow);
  }

  async getVehicleCompliance(
    vehicleId: string,
  ): Promise<VehicleComplianceRecord | null> {
    const [row] = await this.db
      .select()
      .from(schema.vehicleCompliance)
      .where(eq(schema.vehicleCompliance.vehicleId, vehicleId));
    return row ? mapComplianceRow(row) : null;
  }

  async upsertVehicleCompliance(
    vehicleId: string,
    input: UpsertVehicleComplianceInput,
  ): Promise<VehicleComplianceRecord> {
    const now = new Date();
    const [row] = await this.db
      .insert(schema.vehicleCompliance)
      .values({
        vehicleId,
        registrationNumber: input.registrationNumber,
        corridorId: input.corridorId,
        driverId: input.driverId,
        conductorId: input.conductorId,
        fitnessExpiry: new Date(input.fitnessExpiry),
        insuranceExpiry: new Date(input.insuranceExpiry),
        routePermitExpiry: new Date(input.routePermitExpiry),
        crewKycExpiry: new Date(input.crewKycExpiry),
        notes: input.notes ?? null,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: schema.vehicleCompliance.vehicleId,
        set: {
          registrationNumber: input.registrationNumber,
          corridorId: input.corridorId,
          driverId: input.driverId,
          conductorId: input.conductorId,
          fitnessExpiry: new Date(input.fitnessExpiry),
          insuranceExpiry: new Date(input.insuranceExpiry),
          routePermitExpiry: new Date(input.routePermitExpiry),
          crewKycExpiry: new Date(input.crewKycExpiry),
          notes: input.notes ?? null,
          updatedAt: now,
        },
      })
      .returning();
    return mapComplianceRow(row!);
  }

  async patchVehicleCompliance(
    vehicleId: string,
    input: PatchVehicleComplianceInput,
  ): Promise<VehicleComplianceRecord | null> {
    const existing = await this.getVehicleCompliance(vehicleId);
    if (!existing) return null;
    return this.upsertVehicleCompliance(vehicleId, {
      registrationNumber:
        input.registrationNumber ?? existing.registrationNumber,
      corridorId: input.corridorId ?? existing.corridorId,
      driverId: input.driverId ?? existing.driverId,
      conductorId: input.conductorId ?? existing.conductorId,
      fitnessExpiry: input.fitnessExpiry ?? existing.fitnessExpiry,
      insuranceExpiry: input.insuranceExpiry ?? existing.insuranceExpiry,
      routePermitExpiry: input.routePermitExpiry ?? existing.routePermitExpiry,
      crewKycExpiry: input.crewKycExpiry ?? existing.crewKycExpiry,
      notes: input.notes ?? existing.notes ?? undefined,
    });
  }

  async upsertDisputeOpened(input: {
    disputeId: string;
    tripId: string;
    passengerId: string;
    claimedFarePaise: number;
    chargedFarePaise: number;
    reason: string;
    openedAt: string;
  }): Promise<DisputeRecord> {
    const [row] = await this.db
      .insert(schema.disputes)
      .values({
        disputeId: input.disputeId,
        tripId: input.tripId,
        passengerId: input.passengerId,
        claimedFarePaise: input.claimedFarePaise,
        chargedFarePaise: input.chargedFarePaise,
        reason: input.reason,
        status: "OPEN",
        refundPaise: 0,
        openedAt: new Date(input.openedAt),
      })
      .onConflictDoNothing()
      .returning();
    if (row) return mapDisputeRow(row);
    const [existing] = await this.db
      .select()
      .from(schema.disputes)
      .where(eq(schema.disputes.disputeId, input.disputeId));
    return mapDisputeRow(existing!);
  }

  async listDisputes(
    status?: "OPEN" | "APPROVED" | "REJECTED",
  ): Promise<DisputeRecord[]> {
    const rows = status
      ? await this.db
          .select()
          .from(schema.disputes)
          .where(and(eq(schema.disputes.status, status)))
          .orderBy(desc(schema.disputes.openedAt))
      : await this.db
          .select()
          .from(schema.disputes)
          .orderBy(desc(schema.disputes.openedAt));
    return rows.map(mapDisputeRow);
  }

  async resolveDispute(input: {
    disputeId: string;
    status: "APPROVED" | "REJECTED";
    refundPaise: number;
    resolutionNotes: string | null;
    resolvedBy: string;
    resolvedAt: string;
  }): Promise<DisputeRecord | null> {
    const [row] = await this.db
      .update(schema.disputes)
      .set({
        status: input.status,
        refundPaise: input.refundPaise,
        resolutionNotes: input.resolutionNotes,
        resolvedBy: input.resolvedBy,
        resolvedAt: new Date(input.resolvedAt),
      })
      .where(eq(schema.disputes.disputeId, input.disputeId))
      .returning();
    return row ? mapDisputeRow(row) : null;
  }
}

import { and, eq } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";
import type { ShiftCertificate } from "@jammu/contracts";
import {
  cashFareLogsTable,
  pendingTapOutsTable,
  processedEventsTable,
  shiftsTable,
  tripDisputesTable,
  tripsTable,
  type TripStatus,
} from "./schema.js";

export interface ShiftRecord {
  id: string;
  vehicleId: string;
  corridorId: string;
  driverId: string;
  conductorId: string;
  crewPubKeyId: string;
  crewPublicKey: string;
  shiftCert: ShiftCertificate;
  status: "ACTIVE" | "ENDED" | "SUSPENDED";
  startedAt: Date;
  endedAt: Date | null;
}

export interface TripRecord {
  id: string;
  passengerId: string;
  vehicleId: string;
  shiftId: string;
  corridorId: string;
  originStopId: string;
  destinationStopId: string | null;
  passengerCount: number;
  alightedCount: number;
  ruleVersionId: string;
  maxHoldPaise: number;
  finalFarePaise: number | null;
  status: TripStatus;
  fallbackReason: string | null;
  timeoutJobId: string | null;
  boardedAt: Date;
  alightedAt: Date | null;
  closedAt: Date | null;
}

export interface ProcessedEventRecord {
  eventId: string;
  deviceId: string;
  seqNum: number;
  type: string;
  status: "ACCEPTED" | "REJECTED";
  reason: string | null;
  result: Record<string, unknown> | null;
  processedAt: Date;
}

export interface CashFareLogRecord {
  id: string;
  shiftId: string;
  vehicleId: string;
  corridorId: string;
  conductorId: string;
  originStopId: string;
  destinationStopId: string;
  passengerCount: number;
  farePaise: number;
  ruleVersionId: string;
  loggedAt: Date;
}

export interface TripDisputeRecord {
  id: string;
  tripId: string;
  passengerId: string;
  claimedFarePaise: number;
  chargedFarePaise: number;
  reason: string;
  gpsProof: Record<string, unknown> | null;
  status: "OPEN" | "AUTO_RESOLVED" | "REJECTED";
  createdAt: Date;
}

export interface PendingTapOutRecord {
  tripId: string;
  payload: Record<string, unknown>;
  occurredAt: Date;
}

export interface TicketingRepository {
  createShift(shift: ShiftRecord): Promise<ShiftRecord>;
  getShiftById(shiftId: string): Promise<ShiftRecord | null>;
  endShift(shiftId: string, endedAt: Date): Promise<ShiftRecord | null>;
  getLastAckedSeqNum(deviceId: string): Promise<number>;
  getProcessedEvent(eventId: string): Promise<ProcessedEventRecord | null>;
  saveProcessedEvent(event: ProcessedEventRecord): Promise<void>;
  hasSeenNonce(shiftId: string, nonce: string): Promise<boolean>;
  markNonceSeen(shiftId: string, nonce: string): Promise<void>;
  createTrip(trip: TripRecord): Promise<TripRecord>;
  getTripById(tripId: string): Promise<TripRecord | null>;
  listBoardedTripsByShift(shiftId: string): Promise<TripRecord[]>;
  updateTrip(tripId: string, patch: Partial<TripRecord>): Promise<TripRecord | null>;
  savePendingTapOut(record: PendingTapOutRecord): Promise<void>;
  consumePendingTapOut(tripId: string): Promise<PendingTapOutRecord | null>;
  createCashFareLog(log: CashFareLogRecord): Promise<CashFareLogRecord>;
  listCashFareLogsByShift(shiftId: string): Promise<CashFareLogRecord[]>;
  listSettledTripsByShift(shiftId: string): Promise<TripRecord[]>;
  createDispute(dispute: TripDisputeRecord): Promise<TripDisputeRecord>;
}

export class DrizzleTicketingRepository implements TicketingRepository {
  private readonly seenNonces = new Set<string>();

  constructor(private readonly db: NodePgDatabase) {}

  async createShift(shift: ShiftRecord): Promise<ShiftRecord> {
    await this.db.insert(shiftsTable).values(shift);
    return shift;
  }

  async getShiftById(shiftId: string): Promise<ShiftRecord | null> {
    const rows = await this.db
      .select()
      .from(shiftsTable)
      .where(eq(shiftsTable.id, shiftId))
      .limit(1);
    return rows[0] ?? null;
  }

  async endShift(shiftId: string, endedAt: Date): Promise<ShiftRecord | null> {
    const rows = await this.db
      .update(shiftsTable)
      .set({ status: "ENDED", endedAt })
      .where(eq(shiftsTable.id, shiftId))
      .returning();
    return rows[0] ?? null;
  }

  async getLastAckedSeqNum(deviceId: string): Promise<number> {
    const rows = await this.db
      .select({ seqNum: processedEventsTable.seqNum })
      .from(processedEventsTable)
      .where(
        and(
          eq(processedEventsTable.deviceId, deviceId),
          eq(processedEventsTable.status, "ACCEPTED"),
        ),
      );
    let maxSeq = 0;
    for (const r of rows) {
      if (r.seqNum > maxSeq) maxSeq = r.seqNum;
    }
    return maxSeq;
  }

  async getProcessedEvent(eventId: string): Promise<ProcessedEventRecord | null> {
    const rows = await this.db
      .select()
      .from(processedEventsTable)
      .where(eq(processedEventsTable.eventId, eventId))
      .limit(1);
    return rows[0] ?? null;
  }

  async saveProcessedEvent(event: ProcessedEventRecord): Promise<void> {
    await this.db
      .insert(processedEventsTable)
      .values(event)
      .onConflictDoNothing({ target: processedEventsTable.eventId });
  }

  async hasSeenNonce(shiftId: string, nonce: string): Promise<boolean> {
    return this.seenNonces.has(`${shiftId}:${nonce}`);
  }

  async markNonceSeen(shiftId: string, nonce: string): Promise<void> {
    this.seenNonces.add(`${shiftId}:${nonce}`);
  }

  async createTrip(trip: TripRecord): Promise<TripRecord> {
    await this.db.insert(tripsTable).values(trip);
    return trip;
  }

  async getTripById(tripId: string): Promise<TripRecord | null> {
    const rows = await this.db
      .select()
      .from(tripsTable)
      .where(eq(tripsTable.id, tripId))
      .limit(1);
    return rows[0] ?? null;
  }

  async listBoardedTripsByShift(shiftId: string): Promise<TripRecord[]> {
    return this.db
      .select()
      .from(tripsTable)
      .where(and(eq(tripsTable.shiftId, shiftId), eq(tripsTable.status, "BOARDED")));
  }

  async updateTrip(tripId: string, patch: Partial<TripRecord>): Promise<TripRecord | null> {
    const rows = await this.db
      .update(tripsTable)
      .set(patch)
      .where(eq(tripsTable.id, tripId))
      .returning();
    return rows[0] ?? null;
  }

  async savePendingTapOut(record: PendingTapOutRecord): Promise<void> {
    await this.db
      .insert(pendingTapOutsTable)
      .values(record)
      .onConflictDoUpdate({
        target: pendingTapOutsTable.tripId,
        set: { payload: record.payload, occurredAt: record.occurredAt },
      });
  }

  async consumePendingTapOut(tripId: string): Promise<PendingTapOutRecord | null> {
    const rows = await this.db
      .delete(pendingTapOutsTable)
      .where(eq(pendingTapOutsTable.tripId, tripId))
      .returning();
    return rows[0] ?? null;
  }

  async createCashFareLog(log: CashFareLogRecord): Promise<CashFareLogRecord> {
    await this.db.insert(cashFareLogsTable).values(log);
    return log;
  }

  async listCashFareLogsByShift(shiftId: string): Promise<CashFareLogRecord[]> {
    return this.db
      .select()
      .from(cashFareLogsTable)
      .where(eq(cashFareLogsTable.shiftId, shiftId));
  }

  async listSettledTripsByShift(shiftId: string): Promise<TripRecord[]> {
    return this.db
      .select()
      .from(tripsTable)
      .where(eq(tripsTable.shiftId, shiftId));
  }

  async createDispute(dispute: TripDisputeRecord): Promise<TripDisputeRecord> {
    await this.db.insert(tripDisputesTable).values(dispute);
    return dispute;
  }
}

export class InMemoryTicketingRepository implements TicketingRepository {
  private readonly shifts = new Map<string, ShiftRecord>();
  private readonly trips = new Map<string, TripRecord>();
  private readonly processedEvents = new Map<string, ProcessedEventRecord>();
  private readonly seenNonces = new Set<string>();
  private readonly pendingTapOuts = new Map<string, PendingTapOutRecord>();
  private readonly cashFareLogs: CashFareLogRecord[] = [];
  private readonly disputes = new Map<string, TripDisputeRecord>();

  async createShift(shift: ShiftRecord): Promise<ShiftRecord> {
    this.shifts.set(shift.id, { ...shift });
    return shift;
  }

  async getShiftById(shiftId: string): Promise<ShiftRecord | null> {
    return this.shifts.get(shiftId) ?? null;
  }

  async endShift(shiftId: string, endedAt: Date): Promise<ShiftRecord | null> {
    const existing = this.shifts.get(shiftId);
    if (!existing) return null;
    const updated: ShiftRecord = { ...existing, status: "ENDED", endedAt };
    this.shifts.set(shiftId, updated);
    return updated;
  }

  async getLastAckedSeqNum(deviceId: string): Promise<number> {
    let maxSeq = 0;
    for (const ev of this.processedEvents.values()) {
      if (ev.deviceId === deviceId && ev.status === "ACCEPTED" && ev.seqNum > maxSeq) {
        maxSeq = ev.seqNum;
      }
    }
    return maxSeq;
  }

  async getProcessedEvent(eventId: string): Promise<ProcessedEventRecord | null> {
    return this.processedEvents.get(eventId) ?? null;
  }

  async saveProcessedEvent(event: ProcessedEventRecord): Promise<void> {
    if (!this.processedEvents.has(event.eventId)) {
      this.processedEvents.set(event.eventId, event);
    }
  }

  async hasSeenNonce(shiftId: string, nonce: string): Promise<boolean> {
    return this.seenNonces.has(`${shiftId}:${nonce}`);
  }

  async markNonceSeen(shiftId: string, nonce: string): Promise<void> {
    this.seenNonces.add(`${shiftId}:${nonce}`);
  }

  async createTrip(trip: TripRecord): Promise<TripRecord> {
    this.trips.set(trip.id, { ...trip });
    return trip;
  }

  async getTripById(tripId: string): Promise<TripRecord | null> {
    return this.trips.get(tripId) ?? null;
  }

  async listBoardedTripsByShift(shiftId: string): Promise<TripRecord[]> {
    return Array.from(this.trips.values()).filter(
      (t) => t.shiftId === shiftId && t.status === "BOARDED",
    );
  }

  async updateTrip(tripId: string, patch: Partial<TripRecord>): Promise<TripRecord | null> {
    const existing = this.trips.get(tripId);
    if (!existing) return null;
    const updated: TripRecord = { ...existing, ...patch };
    this.trips.set(tripId, updated);
    return updated;
  }

  async savePendingTapOut(record: PendingTapOutRecord): Promise<void> {
    this.pendingTapOuts.set(record.tripId, record);
  }

  async consumePendingTapOut(tripId: string): Promise<PendingTapOutRecord | null> {
    const existing = this.pendingTapOuts.get(tripId) ?? null;
    if (existing) this.pendingTapOuts.delete(tripId);
    return existing;
  }

  async createCashFareLog(log: CashFareLogRecord): Promise<CashFareLogRecord> {
    this.cashFareLogs.push({ ...log });
    return log;
  }

  async listCashFareLogsByShift(shiftId: string): Promise<CashFareLogRecord[]> {
    return this.cashFareLogs.filter((l) => l.shiftId === shiftId);
  }

  async listSettledTripsByShift(shiftId: string): Promise<TripRecord[]> {
    return Array.from(this.trips.values()).filter((t) => t.shiftId === shiftId);
  }

  async createDispute(dispute: TripDisputeRecord): Promise<TripDisputeRecord> {
    this.disputes.set(dispute.id, { ...dispute });
    return dispute;
  }
}

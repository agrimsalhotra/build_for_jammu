import { randomUUID } from "node:crypto";
import { z } from "zod";
import {
  EndShiftRequestSchema,
  RotatingQrPayloadSchema,
  SEED_FARE_SNAPSHOTS,
  STREAM_NAMES,
  ShiftCertificateSchema,
  StartShiftRequestSchema,
  SyncBatchRequestSchema,
  publishEvent,
  type EndShiftResponse,
  type FareRuleSnapshot,
  type OpenDisputeResponse,
  type RedisStreamClient,
  type StartShiftResponse,
  type SyncBatchResponse,
  type SyncEnvelope,
} from "@jammu/contracts";
import { signShiftCertificate, verifyRotatingQr } from "@jammu/crypto-qr";
import { calculateFallbackMaxFare, calculateFare } from "@jammu/fare-engine";
import type { TicketingRepository, TripRecord } from "../db/repository.js";
import type { FallbackScheduler } from "../queue/fallback-queue.js";

const TapInPayloadSchema = z.object({
  tripId: z.string().uuid(),
  passengerId: z.string().min(1),
  passengerCount: z.number().int().positive().max(20).default(1),
  qrPayload: RotatingQrPayloadSchema,
  shiftCert: ShiftCertificateSchema,
});

const TapOutPayloadSchema = z.object({
  tripId: z.string().uuid(),
  passengerId: z.string().min(1),
  exitCount: z.number().int().positive().max(20).optional(),
  qrPayload: RotatingQrPayloadSchema,
  shiftCert: ShiftCertificateSchema,
});

const GroupHeadcountUpdatePayloadSchema = z.object({
  tripId: z.string().uuid(),
  passengerCount: z.number().int().positive().max(20),
  qrPayload: RotatingQrPayloadSchema,
  shiftCert: ShiftCertificateSchema,
});

const CashFareLogPayloadSchema = z.object({
  cashTicketId: z.string().uuid().optional(),
  shiftId: z.string().uuid(),
  vehicleId: z.string().min(1),
  corridorId: z.string().min(1),
  conductorId: z.string().min(1),
  originStopId: z.string().min(1),
  destinationStopId: z.string().min(1),
  passengerCount: z.number().int().positive().max(20).default(1),
  ruleVersionId: z.string().min(1),
});

export const TripDisputeBodySchema = z.object({
  passengerId: z.string().min(1),
  claimedFarePaise: z.number().int().nonnegative(),
  reason: z.string().min(1),
  gpsProof: z.record(z.unknown()).optional(),
});

export class ComplianceBlockedError extends Error {
  constructor(
    public readonly vehicleId: string,
    public readonly blockingReasons: string[],
  ) {
    super(
      `Vehicle ${vehicleId} blocked from starting shift: ${blockingReasons.join("; ") || "compliance check failed"}`,
    );
    this.name = "ComplianceBlockedError";
  }
}

export interface TicketingServiceConfig {
  repo: TicketingRepository;
  scheduler: FallbackScheduler;
  redis: RedisStreamClient;
  masterPrivateKey: string;
  masterPublicKey: string;
  fareSnapshots?: FareRuleSnapshot[];
  maxClockSkewSeconds?: number;
  fallbackTimeoutMs?: number;
  shiftDurationSeconds?: number;
  opsServiceUrl?: string;
  complianceTimeoutMs?: number;
  complianceFetchImpl?: typeof fetch;
}

export class TicketingService {
  private readonly snapshotsByCorridor = new Map<string, FareRuleSnapshot>();
  private readonly maxClockSkewSeconds: number;
  private readonly fallbackTimeoutMs: number;
  private readonly shiftDurationSeconds: number;

  constructor(private readonly config: TicketingServiceConfig) {
    const snapshots = config.fareSnapshots ?? SEED_FARE_SNAPSHOTS;
    for (const snap of snapshots) {
      this.snapshotsByCorridor.set(snap.corridorId, snap);
    }
    this.maxClockSkewSeconds = config.maxClockSkewSeconds ?? 120;
    this.fallbackTimeoutMs = config.fallbackTimeoutMs ?? 90 * 60 * 1000;
    this.shiftDurationSeconds = config.shiftDurationSeconds ?? 12 * 60 * 60;
  }

  private getSnapshot(corridorId: string): FareRuleSnapshot {
    const snap = this.snapshotsByCorridor.get(corridorId);
    if (!snap) {
      throw new Error(`No fare rule snapshot configured for corridor ${corridorId}`);
    }
    return snap;
  }

  private async checkComplianceGate(vehicleId: string): Promise<void> {
    const opsUrl = this.config.opsServiceUrl;
    if (!opsUrl) return;

    const timeoutMs = this.config.complianceTimeoutMs ?? 2000;
    const fetchImpl = this.config.complianceFetchImpl ?? fetch;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const res = await fetchImpl(
        `${opsUrl.replace(/\/$/, "")}/compliance/check/${encodeURIComponent(vehicleId)}`,
        { signal: controller.signal },
      );
      if (!res.ok) {
        console.warn(
          `[ticketing] Compliance check returned HTTP ${res.status} for ${vehicleId}; failing open.`,
        );
        return;
      }
      const data = (await res.json()) as {
        eligibleToStartShift?: boolean;
        blockingReasons?: string[];
      };
      if (data.eligibleToStartShift === false) {
        throw new ComplianceBlockedError(
          vehicleId,
          Array.isArray(data.blockingReasons) ? data.blockingReasons : [],
        );
      }
    } catch (err) {
      if (err instanceof ComplianceBlockedError) {
        throw err;
      }
      const msg = err instanceof Error ? err.message : String(err);
      console.warn(
        `[ticketing] Compliance check unavailable/timed out for ${vehicleId} (${msg}); failing open.`,
      );
    } finally {
      clearTimeout(timer);
    }
  }

  async startShift(rawReq: unknown): Promise<StartShiftResponse> {
    const req = StartShiftRequestSchema.parse(rawReq);
    this.getSnapshot(req.corridorId);
    await this.checkComplianceGate(req.vehicleId);

    const shiftId = randomUUID();
    const crewPubKeyId = `crew-${shiftId.slice(0, 8)}`;
    const nowSec = Math.floor(Date.now() / 1000);
    const issuedAt = nowSec;
    const expiresAt = nowSec + this.shiftDurationSeconds;

    const shiftCert = signShiftCertificate(
      {
        shiftId,
        vehicleId: req.vehicleId,
        corridorId: req.corridorId,
        crewPubKeyId,
        crewPublicKey: req.crewPublicKey,
        issuedAt,
        expiresAt,
      },
      this.config.masterPrivateKey,
    );

    const startedAt = new Date(nowSec * 1000);
    const shift = await this.config.repo.createShift({
      id: shiftId,
      vehicleId: req.vehicleId,
      corridorId: req.corridorId,
      driverId: req.driverId,
      conductorId: req.conductorId,
      crewPubKeyId,
      crewPublicKey: req.crewPublicKey,
      shiftCert,
      status: "ACTIVE",
      startedAt,
      endedAt: null,
    });

    await publishEvent(this.config.redis, STREAM_NAMES.TICKETING, {
      eventId: randomUUID(),
      occurredAt: startedAt.toISOString(),
      schemaVersion: "1.0",
      type: "ShiftStarted",
      payload: {
        shiftId,
        vehicleId: req.vehicleId,
        corridorId: req.corridorId,
        driverId: req.driverId,
        conductorId: req.conductorId,
        crewPubKeyId,
      },
    });

    return {
      shift: {
        id: shift.id,
        vehicleId: shift.vehicleId,
        corridorId: shift.corridorId,
        driverId: shift.driverId,
        conductorId: shift.conductorId,
        crewPubKeyId: shift.crewPubKeyId,
        crewPublicKey: shift.crewPublicKey,
        status: shift.status,
        startedAt: shift.startedAt.toISOString(),
        endedAt: null,
        schemaVersion: "1.0",
      },
      shiftCert,
    };
  }

  async endShift(rawReq: unknown): Promise<EndShiftResponse> {
    const req = EndShiftRequestSchema.parse(rawReq);
    const existing = await this.config.repo.getShiftById(req.shiftId);
    if (!existing) {
      throw new Error(`Shift ${req.shiftId} not found`);
    }

    const boardedTrips = await this.config.repo.listBoardedTripsByShift(req.shiftId);
    for (const trip of boardedTrips) {
      await this.closeTripFallback(trip.id, "SHIFT_ENDED");
    }

    const endedAt = new Date();
    const updated = await this.config.repo.endShift(req.shiftId, endedAt);
    if (!updated) {
      throw new Error(`Failed to close shift ${req.shiftId}`);
    }

    const allTrips = await this.config.repo.listSettledTripsByShift(req.shiftId);
    const totalDigitalPaise = allTrips.reduce(
      (sum, t) => sum + (t.finalFarePaise ?? 0),
      0,
    );
    const cashLogs = await this.config.repo.listCashFareLogsByShift(req.shiftId);
    const totalCashPaise = cashLogs.reduce((sum, l) => sum + l.farePaise, 0);

    await publishEvent(this.config.redis, STREAM_NAMES.TICKETING, {
      eventId: randomUUID(),
      occurredAt: endedAt.toISOString(),
      schemaVersion: "1.0",
      type: "ShiftEnded",
      payload: {
        shiftId: updated.id,
        vehicleId: updated.vehicleId,
        corridorId: updated.corridorId,
        endedBy: req.endedBy,
        totalCashPaise,
        totalDigitalPaise,
      },
    });

    return {
      shift: {
        id: updated.id,
        vehicleId: updated.vehicleId,
        corridorId: updated.corridorId,
        driverId: updated.driverId,
        conductorId: updated.conductorId,
        crewPubKeyId: updated.crewPubKeyId,
        crewPublicKey: updated.crewPublicKey,
        status: updated.status,
        startedAt: updated.startedAt.toISOString(),
        endedAt: updated.endedAt ? updated.endedAt.toISOString() : null,
        schemaVersion: "1.0",
      },
    };
  }

  async syncBatch(rawReq: unknown): Promise<SyncBatchResponse> {
    const req = SyncBatchRequestSchema.parse(rawReq);
    const sorted = [...req.envelopes].sort((a, b) => a.seqNum - b.seqNum);

    const acceptedEventIds: string[] = [];
    const rejectedEvents: Array<{ eventId: string; reason: string }> = [];

    for (const envelope of sorted) {
      const existing = await this.config.repo.getProcessedEvent(envelope.eventId);
      if (existing) {
        if (existing.status === "ACCEPTED") {
          acceptedEventIds.push(envelope.eventId);
        } else {
          rejectedEvents.push({
            eventId: envelope.eventId,
            reason: existing.reason ?? "PREVIOUSLY_REJECTED",
          });
        }
        continue;
      }

      try {
        const result = await this.processEnvelope(envelope);
        await this.config.repo.saveProcessedEvent({
          eventId: envelope.eventId,
          deviceId: envelope.deviceId,
          seqNum: envelope.seqNum,
          type: envelope.type,
          status: "ACCEPTED",
          reason: null,
          result,
          processedAt: new Date(),
        });
        acceptedEventIds.push(envelope.eventId);
      } catch (err) {
        const reason = err instanceof Error ? err.message : String(err);
        await this.config.repo.saveProcessedEvent({
          eventId: envelope.eventId,
          deviceId: envelope.deviceId,
          seqNum: envelope.seqNum,
          type: envelope.type,
          status: "REJECTED",
          reason,
          result: null,
          processedAt: new Date(),
        });
        rejectedEvents.push({ eventId: envelope.eventId, reason });
      }
    }

    const lastAckedSeqNum = await this.config.repo.getLastAckedSeqNum(req.deviceId);
    return {
      acceptedEventIds,
      rejectedEvents,
      lastAckedSeqNum,
    };
  }

  private async verifyQrForEnvelope(
    qrPayload: z.infer<typeof RotatingQrPayloadSchema>,
    shiftCert: z.infer<typeof ShiftCertificateSchema>,
    occurredAtIso: string,
  ): Promise<void> {
    const occurredAtSec = Math.floor(Date.parse(occurredAtIso) / 1000);
    const serverNowSec = Math.floor(Date.now() / 1000);

    if (occurredAtSec > serverNowSec + this.maxClockSkewSeconds) {
      throw new Error("EVENT_OCCURRED_IN_FUTURE");
    }

    const verification = verifyRotatingQr(
      qrPayload,
      shiftCert,
      this.config.masterPublicKey,
      this.maxClockSkewSeconds,
      occurredAtSec,
    );

    if (!verification.valid) {
      throw new Error(`QR_VERIFICATION_FAILED:${verification.reason}`);
    }

    const nonceUsed = await this.config.repo.hasSeenNonce(
      qrPayload.shiftId,
      qrPayload.nonce,
    );
    if (nonceUsed) {
      throw new Error("QR_NONCE_REPLAYED");
    }
    await this.config.repo.markNonceSeen(qrPayload.shiftId, qrPayload.nonce);
  }

  private async processEnvelope(envelope: SyncEnvelope): Promise<Record<string, unknown>> {
    switch (envelope.type) {
      case "TAP_IN":
        return this.handleTapIn(envelope);
      case "TAP_OUT":
        return this.handleTapOut(envelope);
      case "GROUP_HEADCOUNT_UPDATE":
        return this.handleGroupHeadcountUpdate(envelope);
      case "CASH_FARE_LOG":
        return this.handleCashFareLog(envelope);
      default:
        throw new Error(`UNSUPPORTED_ENVELOPE_TYPE:${envelope.type}`);
    }
  }

  private async handleTapIn(envelope: SyncEnvelope): Promise<Record<string, unknown>> {
    const payload = TapInPayloadSchema.parse(envelope.payload);
    await this.verifyQrForEnvelope(payload.qrPayload, payload.shiftCert, envelope.occurredAt);

    const snapshot = this.getSnapshot(payload.shiftCert.corridorId);
    const maxFare = calculateFallbackMaxFare({
      corridorId: payload.shiftCert.corridorId,
      originStopId: payload.qrPayload.lastKnownStopId,
      passengerCount: payload.passengerCount,
      ruleSnapshot: snapshot,
    });

    const timeoutJobId = await this.config.scheduler.scheduleFallbackTimeout(
      payload.tripId,
      payload.qrPayload.shiftId,
      this.fallbackTimeoutMs,
    );

    const trip = await this.config.repo.createTrip({
      id: payload.tripId,
      passengerId: payload.passengerId,
      vehicleId: payload.qrPayload.vehicleId,
      shiftId: payload.qrPayload.shiftId,
      corridorId: payload.shiftCert.corridorId,
      originStopId: payload.qrPayload.lastKnownStopId,
      destinationStopId: null,
      passengerCount: payload.passengerCount,
      alightedCount: 0,
      ruleVersionId: snapshot.ruleVersionId,
      maxHoldPaise: maxFare.totalFarePaise,
      finalFarePaise: null,
      status: "BOARDED",
      fallbackReason: null,
      timeoutJobId,
      boardedAt: new Date(envelope.occurredAt),
      alightedAt: null,
      closedAt: null,
    });

    await publishEvent(this.config.redis, STREAM_NAMES.TICKETING, {
      eventId: randomUUID(),
      occurredAt: envelope.occurredAt,
      schemaVersion: "1.0",
      type: "TripBoarded",
      payload: {
        tripId: trip.id,
        passengerId: trip.passengerId,
        vehicleId: trip.vehicleId,
        shiftId: trip.shiftId,
        corridorId: trip.corridorId,
        originStopId: trip.originStopId,
        passengerCount: trip.passengerCount,
        ruleVersionId: trip.ruleVersionId,
        maxHoldPaise: trip.maxHoldPaise,
      },
    });

    await publishEvent(this.config.redis, STREAM_NAMES.LEDGER, {
      eventId: randomUUID(),
      occurredAt: envelope.occurredAt,
      schemaVersion: "1.0",
      type: "LedgerHoldRequested",
      payload: {
        holdId: trip.id,
        tripId: trip.id,
        passengerId: trip.passengerId,
        amountPaise: trip.maxHoldPaise,
        idempotencyKey: `hold:${trip.id}:${trip.passengerCount}`,
      },
    });

    // Reconcile if a TAP_OUT arrived out of order before this TAP_IN
    const pendingTapOut = await this.config.repo.consumePendingTapOut(trip.id);
    if (pendingTapOut) {
      return this.applyTapOut(
        trip,
        TapOutPayloadSchema.parse(pendingTapOut.payload),
        pendingTapOut.occurredAt.toISOString(),
      );
    }

    return { tripId: trip.id, status: trip.status, maxHoldPaise: trip.maxHoldPaise };
  }

  private async handleTapOut(envelope: SyncEnvelope): Promise<Record<string, unknown>> {
    const payload = TapOutPayloadSchema.parse(envelope.payload);
    await this.verifyQrForEnvelope(payload.qrPayload, payload.shiftCert, envelope.occurredAt);

    const trip = await this.config.repo.getTripById(payload.tripId);
    if (!trip) {
      await this.config.repo.savePendingTapOut({
        tripId: payload.tripId,
        payload: envelope.payload,
        occurredAt: new Date(envelope.occurredAt),
      });
      return { tripId: payload.tripId, status: "PENDING_TAP_IN" };
    }

    return this.applyTapOut(trip, payload, envelope.occurredAt);
  }

  private async applyTapOut(
    trip: TripRecord,
    payload: z.infer<typeof TapOutPayloadSchema>,
    occurredAtIso: string,
  ): Promise<Record<string, unknown>> {
    if (trip.status !== "BOARDED") {
      throw new Error(`TRIP_NOT_BOARDED:${trip.status}`);
    }

    const remaining = trip.passengerCount - trip.alightedCount;
    const exitCount = payload.exitCount ?? remaining;
    if (exitCount < 1 || exitCount > remaining) {
      throw new Error(`INVALID_EXIT_COUNT:${exitCount}_OF_${remaining}`);
    }

    const snapshot = this.getSnapshot(trip.corridorId);
    const fare = calculateFare({
      corridorId: trip.corridorId,
      originStopId: trip.originStopId,
      destinationStopId: payload.qrPayload.lastKnownStopId,
      passengerCount: exitCount,
      ruleSnapshot: snapshot,
    });

    const newAlightedCount = trip.alightedCount + exitCount;
    const isFullExit = newAlightedCount >= trip.passengerCount;
    const totalFinalFare = (trip.finalFarePaise ?? 0) + fare.totalFarePaise;

    if (isFullExit && trip.timeoutJobId) {
      await this.config.scheduler.cancelFallbackTimeout(trip.timeoutJobId);
    }

    const updated = await this.config.repo.updateTrip(trip.id, {
      destinationStopId: payload.qrPayload.lastKnownStopId,
      alightedCount: newAlightedCount,
      finalFarePaise: totalFinalFare,
      status: isFullExit ? "ALIGHTED" : "BOARDED",
      alightedAt: new Date(occurredAtIso),
      closedAt: isFullExit ? new Date(occurredAtIso) : null,
    });

    await publishEvent(this.config.redis, STREAM_NAMES.TICKETING, {
      eventId: randomUUID(),
      occurredAt: occurredAtIso,
      schemaVersion: "1.0",
      type: "TripAlighted",
      payload: {
        tripId: trip.id,
        passengerId: trip.passengerId,
        vehicleId: trip.vehicleId,
        shiftId: trip.shiftId,
        corridorId: trip.corridorId,
        originStopId: trip.originStopId,
        destinationStopId: payload.qrPayload.lastKnownStopId,
        passengerCount: exitCount,
        finalFarePaise: fare.totalFarePaise,
        ruleVersionId: trip.ruleVersionId,
      },
    });

    await publishEvent(this.config.redis, STREAM_NAMES.LEDGER, {
      eventId: randomUUID(),
      occurredAt: occurredAtIso,
      schemaVersion: "1.0",
      type: "LedgerCaptureRequested",
      payload: {
        holdId: trip.id,
        tripId: trip.id,
        passengerId: trip.passengerId,
        vehicleId: trip.vehicleId,
        shiftId: trip.shiftId,
        captureAmountPaise: fare.totalFarePaise,
        idempotencyKey: `capture:${trip.id}:${newAlightedCount}`,
      },
    });

    return {
      tripId: trip.id,
      status: updated?.status ?? "ALIGHTED",
      finalFarePaise: totalFinalFare,
      alightedCount: newAlightedCount,
    };
  }

  private async handleGroupHeadcountUpdate(
    envelope: SyncEnvelope,
  ): Promise<Record<string, unknown>> {
    const payload = GroupHeadcountUpdatePayloadSchema.parse(envelope.payload);
    await this.verifyQrForEnvelope(payload.qrPayload, payload.shiftCert, envelope.occurredAt);

    const trip = await this.config.repo.getTripById(payload.tripId);
    if (!trip || trip.status !== "BOARDED") {
      throw new Error("TRIP_NOT_ELIGIBLE_FOR_HEADCOUNT_UPDATE");
    }
    if (payload.passengerCount < trip.alightedCount) {
      throw new Error("HEADCOUNT_BELOW_ALIGHTED_COUNT");
    }

    const snapshot = this.getSnapshot(trip.corridorId);
    const updatedMaxFare = calculateFallbackMaxFare({
      corridorId: trip.corridorId,
      originStopId: trip.originStopId,
      passengerCount: payload.passengerCount,
      ruleSnapshot: snapshot,
    });

    await this.config.repo.updateTrip(trip.id, {
      passengerCount: payload.passengerCount,
      maxHoldPaise: updatedMaxFare.totalFarePaise,
    });

    if (updatedMaxFare.totalFarePaise > trip.maxHoldPaise) {
      await publishEvent(this.config.redis, STREAM_NAMES.LEDGER, {
        eventId: randomUUID(),
        occurredAt: envelope.occurredAt,
        schemaVersion: "1.0",
        type: "LedgerHoldRequested",
        payload: {
          holdId: randomUUID(),
          tripId: trip.id,
          passengerId: trip.passengerId,
          amountPaise: updatedMaxFare.totalFarePaise - trip.maxHoldPaise,
          idempotencyKey: `hold:${trip.id}:headcount:${payload.passengerCount}`,
        },
      });
    }

    return {
      tripId: trip.id,
      passengerCount: payload.passengerCount,
      maxHoldPaise: updatedMaxFare.totalFarePaise,
    };
  }

  private async handleCashFareLog(envelope: SyncEnvelope): Promise<Record<string, unknown>> {
    const payload = CashFareLogPayloadSchema.parse(envelope.payload);
    const snapshot = this.getSnapshot(payload.corridorId);

    const fare = calculateFare({
      corridorId: payload.corridorId,
      originStopId: payload.originStopId,
      destinationStopId: payload.destinationStopId,
      passengerCount: payload.passengerCount,
      ruleSnapshot: snapshot,
    });

    const cashTicketId = payload.cashTicketId ?? randomUUID();
    await this.config.repo.createCashFareLog({
      id: cashTicketId,
      shiftId: payload.shiftId,
      vehicleId: payload.vehicleId,
      corridorId: payload.corridorId,
      conductorId: payload.conductorId,
      originStopId: payload.originStopId,
      destinationStopId: payload.destinationStopId,
      passengerCount: payload.passengerCount,
      farePaise: fare.totalFarePaise,
      ruleVersionId: payload.ruleVersionId,
      loggedAt: new Date(envelope.occurredAt),
    });

    await publishEvent(this.config.redis, STREAM_NAMES.TICKETING, {
      eventId: randomUUID(),
      occurredAt: envelope.occurredAt,
      schemaVersion: "1.0",
      type: "CashFareLogged",
      payload: {
        cashTicketId,
        shiftId: payload.shiftId,
        vehicleId: payload.vehicleId,
        corridorId: payload.corridorId,
        conductorId: payload.conductorId,
        originStopId: payload.originStopId,
        destinationStopId: payload.destinationStopId,
        passengerCount: payload.passengerCount,
        farePaise: fare.totalFarePaise,
        ruleVersionId: payload.ruleVersionId,
      },
    });

    return { cashTicketId, farePaise: fare.totalFarePaise };
  }

  async closeTripFallback(
    tripId: string,
    reason: "TIMEOUT" | "SHIFT_ENDED" | "NO_ALIGHT_SCAN",
  ): Promise<TripRecord | null> {
    const trip = await this.config.repo.getTripById(tripId);
    if (!trip || trip.status !== "BOARDED") {
      return trip;
    }

    const remaining = trip.passengerCount - trip.alightedCount;
    const snapshot = this.getSnapshot(trip.corridorId);
    const fallbackFare = calculateFallbackMaxFare({
      corridorId: trip.corridorId,
      originStopId: trip.originStopId,
      passengerCount: remaining,
      ruleSnapshot: snapshot,
    });

    const totalFare = (trip.finalFarePaise ?? 0) + fallbackFare.totalFarePaise;
    const now = new Date();
    const updated = await this.config.repo.updateTrip(trip.id, {
      finalFarePaise: totalFare,
      status: "TIMEOUT_FALLBACK",
      fallbackReason: reason,
      closedAt: now,
    });

    await publishEvent(this.config.redis, STREAM_NAMES.TICKETING, {
      eventId: randomUUID(),
      occurredAt: now.toISOString(),
      schemaVersion: "1.0",
      type: "TripFallbackClosed",
      payload: {
        tripId: trip.id,
        passengerId: trip.passengerId,
        vehicleId: trip.vehicleId,
        shiftId: trip.shiftId,
        corridorId: trip.corridorId,
        originStopId: trip.originStopId,
        passengerCount: remaining,
        fallbackFarePaise: fallbackFare.totalFarePaise,
        reason,
        ruleVersionId: trip.ruleVersionId,
      },
    });

    await publishEvent(this.config.redis, STREAM_NAMES.LEDGER, {
      eventId: randomUUID(),
      occurredAt: now.toISOString(),
      schemaVersion: "1.0",
      type: "LedgerCaptureRequested",
      payload: {
        holdId: trip.id,
        tripId: trip.id,
        passengerId: trip.passengerId,
        vehicleId: trip.vehicleId,
        shiftId: trip.shiftId,
        captureAmountPaise: fallbackFare.totalFarePaise,
        idempotencyKey: `capture:${trip.id}:fallback`,
      },
    });

    return updated;
  }

  async openDispute(tripId: string, rawBody: unknown): Promise<OpenDisputeResponse> {
    const body = TripDisputeBodySchema.parse(rawBody);
    const trip = await this.config.repo.getTripById(tripId);
    if (!trip) {
      throw new Error(`Trip ${tripId} not found`);
    }
    if (trip.passengerId !== body.passengerId) {
      throw new Error("PASSENGER_MISMATCH");
    }
    if (trip.status !== "TIMEOUT_FALLBACK" && trip.status !== "ALIGHTED" && trip.status !== "SETTLED") {
      throw new Error(`TRIP_NOT_DISPUTABLE:${trip.status}`);
    }

    const chargedFarePaise = trip.finalFarePaise ?? trip.maxHoldPaise;
    const disputeId = randomUUID();
    const now = new Date();

    await this.config.repo.createDispute({
      id: disputeId,
      tripId: trip.id,
      passengerId: body.passengerId,
      claimedFarePaise: body.claimedFarePaise,
      chargedFarePaise,
      reason: body.reason,
      gpsProof: body.gpsProof ?? null,
      status: "OPEN",
      createdAt: now,
    });

    await this.config.repo.updateTrip(trip.id, { status: "DISPUTED" });

    await publishEvent(this.config.redis, STREAM_NAMES.LEDGER, {
      eventId: randomUUID(),
      occurredAt: now.toISOString(),
      schemaVersion: "1.0",
      type: "DisputeOpened",
      payload: {
        disputeId,
        tripId: trip.id,
        passengerId: body.passengerId,
        claimedFarePaise: body.claimedFarePaise,
        chargedFarePaise,
        reason: body.reason,
      },
    });

    return { disputeId, status: "OPEN" };
  }

  async getTrip(tripId: string): Promise<TripRecord | null> {
    return this.config.repo.getTripById(tripId);
  }
}
